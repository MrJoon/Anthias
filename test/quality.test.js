import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { AgentHealth, run } from '../server/jobs/runner.js';
import { evaluateQuality, verifyChanges } from '../server/review/verify.js';
import { selectAgentCount, shouldPlan, workflow } from '../server/jobs/workflow.js';
import { git, prepare } from '../server/projects/workspace.js';

function gitSync(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    shell: false,
  }).trim();
}

async function createTempRepo(files = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'quality-test-'));
  gitSync(dir, ['init']);
  gitSync(dir, ['config', 'user.email', 'test@example.com']);
  gitSync(dir, ['config', 'user.name', 'Tester']);
  gitSync(dir, ['config', 'core.autocrlf', 'false']);

  await writeFile(path.join(dir, 'index.js'), 'export function add(a, b) { return a + b; }\n', 'utf8');
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(dir, name), content, 'utf8');
  }
  gitSync(dir, ['add', '.']);
  gitSync(dir, ['-c', 'commit.gpgsign=false', 'commit', '-m', 'initial']);
  const baseCommit = gitSync(dir, ['rev-parse', 'HEAD']);

  return {
    dir,
    baseCommit,
    async cleanup() {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

function setupWorkflowRepo() {
  const base = mkdtempSync(path.join(os.tmpdir(), 'wf-quality-'));
  const root = path.join(base, 'repo');
  const work = path.join(base, 'work');
  git(base, ['init', root]);
  writeFileSync(path.join(root, 'base.txt'), 'init\n');
  git(root, ['add', '.']);
  git(root, ['-c', 'commit.gpgsign=false', '-c', 'user.name=test', '-c', 'user.email=test@local', 'commit', '-m', 'init']);
  const job = { dir: work, mode: 'Auto', effort: 'medium', prompt: '', steps: [] };
  prepare(job, root);
  return { base, root, job, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

const okUsage = { input: 100, output: 50, usd: 0.01 };

describe('verifyChanges opt-in project npm test', () => {
  test('기본값(runTests=false)에서는 npm test를 실행하지 않고 건너뜀 근거를 남긴다', async () => {
    const repo = await createTempRepo({
      'package.json': JSON.stringify({
        name: 'sample',
        type: 'module',
        scripts: { test: 'node -e "require(\'node:fs\').writeFileSync(\'ran.txt\', \'1\')"' },
      }),
    });
    try {
      await writeFile(path.join(repo.dir, 'index.js'), 'export function add(a, b) { return a + b + 0; }\n', 'utf8');
      const result = await verifyChanges(repo.dir, repo.baseCommit);

      assert.equal(result.ok, true);
      assert.equal(result.syntaxOk, true);
      assert.equal(result.tests.ran, false);
      assert.equal(result.tests.skipped, true);
      assert.equal(result.tests.ok, null);
      assert.equal(result.tests.reason, 'not_enabled');
      assert.equal(existsSync(path.join(repo.dir, 'ran.txt')), false);
    } finally {
      await repo.cleanup();
    }
  });

  test('runTests=true이면 구문 검증 후 고정 npm test를 실행하고 실패 로그를 경계 내에서 반환한다', async () => {
    const repo = await createTempRepo({
      'package.json': JSON.stringify({
        name: 'sample',
        type: 'module',
        scripts: { test: 'node --test sample.test.js' },
      }),
      'sample.test.js': [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { add } from './index.js';",
        "test('adds two numbers', () => { assert.equal(add(2, 3), 5); });",
      ].join('\n') + '\n',
    });
    try {
      await writeFile(path.join(repo.dir, 'index.js'), 'export function add(a, b) { return a - b; }\n', 'utf8');
      const failed = await verifyChanges(repo.dir, repo.baseCommit, undefined, { runTests: true });

      assert.equal(failed.ok, false);
      assert.equal(failed.syntaxOk, true);
      assert.equal(failed.tests.ran, true);
      assert.equal(failed.tests.ok, false);
      assert.equal(failed.tests.reason, 'failed');
      assert.match(failed.summary, /프로젝트 테스트\(npm test\) 실패/);
      assert.ok(failed.tests.output.length <= 1200);

      // Simulate feeding failure summary to repair path and retesting
      const job = {
        dir: repo.dir,
        baseCommit: repo.baseCommit,
        mode: 'Codex',
        effort: 'medium',
        prompt: 'add 함수를 올바르게 수정',
        repair: true,
        remote: false,
        steps: [],
      };
      let receivedFailureSummary = false;
      const repairCall = async (_name, prompt, dir) => {
        receivedFailureSummary = prompt.includes('프로젝트 테스트(npm test) 실패');
        writeFileSync(path.join(dir, 'index.js'), 'export function add(a, b) { return a + b; }\n', 'utf8');
        return { ok: true, text: 'add 함수 수정 완료', usage: okUsage };
      };
      const repairJob = {
        ...job,
        prompt: `${job.prompt}\n\n자동 검증 실패 — 아래 문제를 수정하세요:\n${failed.summary}`,
        steps: job.steps,
      };
      const repairStatus = await run(repairJob, () => {}, ['Codex'], repairCall, new AgentHealth(), {});
      assert.equal(repairStatus, '완료');
      assert.equal(receivedFailureSummary, true);

      const retested = await verifyChanges(repo.dir, repo.baseCommit, undefined, { runTests: true });
      assert.equal(retested.ok, true);
      assert.equal(retested.tests.ran, true);
      assert.equal(retested.tests.ok, true);
      assert.match(retested.summary, /프로젝트 테스트\(npm test\)를 통과했습니다/);

      job.status = '완료';
      job.validation = { ...retested, repaired: true, retested: true };
      const quality = evaluateQuality(job);
      assert.equal(quality.score, 90);
      assert.equal(quality.evidence.testsOk, true);
      assert.equal(quality.evidence.repaired, true);
      assert.equal(quality.evidence.retested, true);
      assert.match(quality.summary, /자동 수정 수정 후 재검증 통과/);
    } finally {
      await repo.cleanup();
    }
  });

  test('구문 오류가 있으면 npm test를 실행하지 않고 syntax_failed로 기록한다', async () => {
    const repo = await createTempRepo({
      'package.json': JSON.stringify({
        name: 'sample',
        type: 'module',
        scripts: { test: 'node -e "process.exit(0)"' },
      }),
    });
    try {
      await writeFile(path.join(repo.dir, 'index.js'), 'export const broken = (;\n', 'utf8');
      const result = await verifyChanges(repo.dir, repo.baseCommit, undefined, { runTests: true });

      assert.equal(result.ok, false);
      assert.equal(result.syntaxOk, false);
      assert.equal(result.tests.ran, false);
      assert.equal(result.tests.reason, 'syntax_failed');
    } finally {
      await repo.cleanup();
    }
  });

  test('실행 가능한 test 스크립트가 없으면 가짜 통과 없이 건너뜀으로 기록한다', async () => {
    const repo = await createTempRepo({
      'package.json': JSON.stringify({
        name: 'sample',
        scripts: { test: 'echo "Error: no test specified" && exit 1' },
      }),
    });
    try {
      const result = await verifyChanges(repo.dir, repo.baseCommit, undefined, { runTests: true });
      assert.equal(result.ok, true);
      assert.equal(result.tests.ran, false);
      assert.equal(result.tests.skipped, true);
      assert.equal(result.tests.ok, null);
      assert.equal(result.tests.reason, 'no_test_script');
    } finally {
      await repo.cleanup();
    }
  });

  test('느린 npm test는 제한 시간 초과 시 안전하게 종료된다', async () => {
    const repo = await createTempRepo({
      'package.json': JSON.stringify({
        name: 'sample',
        scripts: { test: 'node -e "setTimeout(() => {}, 10000)"' },
      }),
    });
    try {
      const result = await verifyChanges(repo.dir, repo.baseCommit, undefined, {
        runTests: true,
        testTimeoutMs: 1000,
      });
      assert.equal(result.ok, false);
      assert.equal(result.tests.ran, true);
      assert.equal(result.tests.timedOut, true);
      assert.equal(result.tests.reason, 'timeout');
    } finally {
      await repo.cleanup();
    }
  });
});

describe('evaluateQuality deterministic evidence', () => {
  test('동일 입력에 결정적 결과를 반환하며 건너뛴 항목에 가짜 점수를 부여하지 않는다', () => {
    const skippedJob = {
      status: '완료',
      steps: [{ name: 'Codex', role: '개발', status: '완료' }],
      validation: {
        ok: true,
        checked: 2,
        syntaxOk: true,
        tests: { ran: false, skipped: true, ok: null, reason: 'not_enabled' },
      },
    };
    const q1 = evaluateQuality(skippedJob);
    const q2 = evaluateQuality(skippedJob);
    assert.deepEqual(q1, q2);
    assert.equal(q1.score, 65);
    assert.equal(q1.evidence.testsSkipped, true);
    assert.match(q1.summary, /프로젝트 테스트 건너뜀/);
    assert.match(q1.summary, /상호 검토 미실행/);

    const fullJob = {
      status: '완료',
      steps: [
        { name: 'Codex', role: '개발', status: '완료' },
        { name: 'Claude', role: '검토', independent: true, status: '완료' },
      ],
      validation: {
        ok: true,
        checked: 3,
        syntaxOk: true,
        tests: { ran: true, skipped: false, ok: true, reason: 'passed' },
      },
    };
    const qFull = evaluateQuality(fullJob);
    assert.equal(qFull.score, 100);
    assert.equal(qFull.grade, '우수');
    assert.match(qFull.summary, /독립 교차 검토 완료/);

    const failedTestJob = {
      status: '검증 실패',
      steps: [{ name: 'Codex', role: '개발', status: '완료' }],
      validation: {
        ok: false,
        checked: 1,
        syntaxOk: true,
        tests: { ran: true, skipped: false, ok: false, reason: 'failed' },
      },
    };
    const qFail = evaluateQuality(failedTestJob);
    assert.ok(qFail.score <= 45);
    assert.match(qFail.summary, /프로젝트 테스트 실패/);

    const emptyJob = { status: '중단', steps: [] };
    assert.equal(evaluateQuality(emptyJob).score, 0);

    const unverifiedJob = {
      status: '완료',
      steps: [{ name: 'Codex', role: '개발', status: '완료' }],
      validation: {
        ok: true,
        unverified: true,
        checked: 0,
        syntaxOk: true,
        tests: { ran: false, skipped: true, ok: null, reason: 'not_enabled' },
      },
    };
    const qUnverified = evaluateQuality(unverifiedJob);
    assert.equal(qUnverified.score, 40);
    assert.equal(qUnverified.evidence.unverified, true);
    assert.equal(qUnverified.checks.find((c) => c.name === '구문·패치 검증').status, 'skipped');
    assert.match(qUnverified.summary, /미검증/);
  });
});

describe('workflow planning, concurrency sizing, and integrated cross-review', () => {
  test('shouldPlan detects short-but-complex multi-file, multi-domain, and multi-phase prompts', () => {
    assert.equal(shouldPlan({ mode: 'Auto', prompt: '인증 API 추가하고 UI 로그인 화면과 테스트 작성' }), 'complex');
    assert.equal(shouldPlan({ mode: 'Auto', prompt: 'server.js와 verify.js 수정해줘' }), 'complex');
    assert.equal(shouldPlan({ mode: 'Auto', prompt: '먼저 구조를 분리하고 그 다음 테스트를 추가해줘' }), 'complex');
    assert.equal(shouldPlan({ mode: 'Auto', prompt: '단일 파일 오타 수정' }), false);
    assert.equal(shouldPlan({ mode: 'Auto', prompt: '버튼 색상 변경' }), false);
  });

  test('selectAgentCount adjusts concurrency by scale, effort, and budget', () => {
    const threeIndependent = [
      { prompt: '모듈 A 구현 및 예외 처리 보강'.repeat(3), dependsOn: [] },
      { prompt: '모듈 B 구현 및 예외 처리 보강'.repeat(3), dependsOn: [] },
      { prompt: '모듈 C 구현 및 예외 처리 보강'.repeat(3), dependsOn: [] },
    ];
    assert.equal(selectAgentCount(threeIndependent, 3, { mode: 'Auto', effort: 'medium' }), 3);
    assert.equal(selectAgentCount(threeIndependent, 3, { mode: 'Auto', effort: 'low' }), 2);
    assert.equal(selectAgentCount(threeIndependent, 3, { mode: 'Auto', tokens: 1200 }), 1);
    assert.equal(selectAgentCount(threeIndependent, 3, { mode: 'Auto', usd: 0.03 }), 2);
    assert.equal(selectAgentCount(threeIndependent, 3, { mode: 'Parallel', effort: 'low' }), 3);
  });

  test('runs independent cross-review on integrated parallel result using non-author agent', async () => {
    const { job, cleanup } = setupWorkflowRepo();
    try {
      job.mode = 'Parallel';
      job.prompt = 'a.txt와 b.txt 구현';
      let reviewerUsed = null;
      let sawDiffInReview = false;

      const call = async (name, prompt, dir) => {
        if (prompt.includes('작업 DAG')) {
          return {
            ok: true,
            text: JSON.stringify([
              { title: '모듈 A', prompt: 'a.txt 작성', dependsOn: [] },
              { title: '모듈 B', prompt: 'b.txt 작성', dependsOn: [] },
            ]),
            usage: okUsage,
          };
        }
        if (prompt.includes('독립적으로 교차 검토')) {
          reviewerUsed = name;
          sawDiffInReview = prompt.includes('모듈 A') && prompt.includes('모듈 B');
          return { ok: true, text: '통합 결과 교차 검토 통과', usage: okUsage };
        }
        if (prompt.includes('a.txt 작성')) writeFileSync(path.join(dir, 'a.txt'), 'A\n');
        if (prompt.includes('b.txt 작성')) writeFileSync(path.join(dir, 'b.txt'), 'B\n');
        return { ok: true, text: `${name} 완료`, usage: okUsage };
      };

      const route = (lane) => {
        if (lane.category === 'architecture') {
          return [{ name: 'claude', score: 1 }, { name: 'codex', score: 0.8 }, { name: 'gemini', score: 0.7 }];
        }
        if (lane.category === 'review') {
          return [{ name: 'claude', score: 0.9 }, { name: 'gemini', score: 0.85 }, { name: 'codex', score: 0.8 }];
        }
        if (lane.prompt.includes('a.txt')) {
          return [{ name: 'claude', score: 0.95 }, { name: 'codex', score: 0.5 }, { name: 'gemini', score: 0.4 }];
        }
        return [{ name: 'codex', score: 0.95 }, { name: 'claude', score: 0.5 }, { name: 'gemini', score: 0.4 }];
      };

      const status = await workflow(job, () => {}, ['claude', 'codex', 'gemini'], new AgentHealth(), new AbortController().signal, '', call, route);
      assert.equal(status, '완료');
      assert.equal(job.merged, true);
      assert.equal(reviewerUsed, 'gemini');
      assert.equal(sawDiffInReview, true);
      const reviewStep = job.steps.find((s) => s.role === '검토');
      assert.equal(reviewStep.name, 'gemini');
      assert.equal(reviewStep.independent, true);
      assert.equal(readFileSync(path.join(job.dir, 'a.txt'), 'utf8'), 'A\n');
      assert.equal(readFileSync(path.join(job.dir, 'b.txt'), 'utf8'), 'B\n');
    } finally {
      cleanup();
    }
  });

  test('skips integrated cross-review when budget is already reached', async () => {
    const { job, cleanup } = setupWorkflowRepo();
    try {
      job.mode = 'Parallel';
      job.prompt = '예산 내 병렬 실행';
      job.tokens = 400;
      let reviewCalled = false;

      const call = async (name, prompt, dir) => {
        if (prompt.includes('작업 DAG')) {
          return {
            ok: true,
            text: JSON.stringify(['a.txt 생성', 'b.txt 생성']),
            usage: { input: 50, output: 50, usd: 0.01 },
          };
        }
        if (prompt.includes('독립적으로 교차 검토')) {
          reviewCalled = true;
          return { ok: true, text: 'review', usage: okUsage };
        }
        if (prompt.includes('a.txt 생성')) writeFileSync(path.join(dir, 'a.txt'), 'A\n');
        if (prompt.includes('b.txt 생성')) writeFileSync(path.join(dir, 'b.txt'), 'B\n');
        return { ok: true, text: 'ok', usage: { input: 100, output: 100, usd: 0.01 } };
      };

      const route = () => [{ name: 'claude', score: 1 }, { name: 'codex', score: 0.9 }, { name: 'gemini', score: 0.8 }];
      const status = await workflow(job, () => {}, ['claude', 'codex', 'gemini'], new AgentHealth(), new AbortController().signal, '', call, route);
      assert.equal(status, '완료');
      assert.equal(job.merged, true);
      assert.equal(reviewCalled, false);
      assert.match(job.note, /예산/);
    } finally {
      cleanup();
    }
  });
});

test('검토자의 미충족 판정은 점수를 제한하고 이후 수정 시 재검토 전까지 미충족을 유지한다',()=>{
  const job={status:'완료',validation:{ok:true},steps:[
    {role:'개발',status:'완료'},
    {role:'검토',status:'완료',text:'[충족] 저장 구현\n- [미충족] 삭제 누락\n[미확인] 모바일'}
  ]}
  const q=evaluateQuality(job)
  assert.equal(q.evidence.verdicts.length,3)
  assert.equal(q.evidence.reviewOk,false)
  assert(q.score<=49)
  job.steps.push({role:'개발',status:'완료'})
  const stale=evaluateQuality(job)
  assert.deepEqual(stale.evidence.verdicts.map(v=>v.status),['미확인','미충족','미확인'])
  assert.equal(stale.evidence.reviewOk,false)
  assert(stale.score<=49)
})
