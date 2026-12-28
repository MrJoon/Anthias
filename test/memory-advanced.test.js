import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { clearMemoryCaches, contextFor } from '../server/memory/memory.js';

function git(dir, args) {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function createTempRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-adv-test-'));
  git(dir, ['init']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test User']);

  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }

  git(dir, ['add', '.']);
  git(dir, ['commit', '--no-gpg-sign', '-m', 'initial commit']);
  return dir;
}

test('2.1 심볼 및 내부 의존성 인덱싱, 심볼 기반 파일 탐색, 시크릿/리터럴 미노출 검증', () => {
  clearMemoryCaches();
  const hiddenValue = 'DO_NOT_EXPOSE_LITERAL_VALUE_774411';
  const dir = createTempRepo({
    'src/core/taxEngine.js': [
      "import { roundCurrency } from './mathUtil.js';",
      `export const INTERNAL_NOTE = "${hiddenValue}";`,
      'export function calculateRegionalTax(amount) {',
      '  return roundCurrency(amount * 0.1);',
      '}',
    ].join('\n'),
    'src/core/mathUtil.js': 'export function roundCurrency(n) { return Math.round(n); }\n',
    'src/api/checkout.js': [
      "import { calculateRegionalTax } from '../core/taxEngine.js';",
      'export function runCheckout(total) { return calculateRegionalTax(total); }',
    ].join('\n'),
    'config/service-account-prod.json': '{"private_key":"secret"}',
    'infra/prod.tfvars': 'db_password = "supersecret"',
  });

  try {
    const out = contextFor(dir, 'calculateRegionalTax 반올림 로직 확인', []);
    assert.ok(out.length <= 3500);
    assert.match(out, /구조 색인 3개/);
    assert.match(out, /src\/core\/taxEngine\.js \[심볼: .*calculateRegionalTax/);
    assert.match(out, /의존: src\/core\/mathUtil\.js/);
    assert.match(out, /참조: src\/api\/checkout\.js/);
    assert.match(out, /src\/core\/mathUtil\.js/);
    assert.match(out, /src\/api\/checkout\.js/);
    assert.doesNotMatch(out, new RegExp(hiddenValue));
    assert.doesNotMatch(out, /service-account-prod\.json/);
    assert.doesNotMatch(out, /prod\.tfvars/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('2.2 일반 개발 요청 및 기준 커밋 대비 변경 파일 우선순위 반영과 시크릿 변경 제외', () => {
  clearMemoryCaches();
  const dir = createTempRepo({
    'src/alpha.js': 'export function alpha() { return 1; }\n',
    'src/beta.js': 'export function beta() { return 2; }\n',
    'src/gamma.js': 'export function gamma() { return 3; }\n',
    '.env': 'TOKEN=old\n',
  });

  try {
    const baseCommit = git(dir, ['rev-parse', 'HEAD']).trim();

    fs.writeFileSync(
      path.join(dir, 'src/beta.js'),
      'export function beta() { return 20; }\nexport function betaExtra() { return 21; }\n',
      'utf8',
    );
    git(dir, ['add', 'src/beta.js']);
    git(dir, ['commit', '--no-gpg-sign', '-m', 'update beta']);

    // 작업트리에서 gamma.js와 .env를 수정
    fs.writeFileSync(
      path.join(dir, 'src/gamma.js'),
      'export function gamma() { return 300; }\n// changed line\n',
      'utf8',
    );
    fs.writeFileSync(path.join(dir, '.env'), 'TOKEN=new_secret_value\n', 'utf8');

    const out = contextFor(dir, '일반 기능 개선 작업 진행', [], { baseCommit });
    assert.ok(out.length <= 3500);
    assert.match(out, /\[변경 파일 우선\]/);
    assert.match(out, /src\/gamma\.js \(수정 중, \+\d+\/-\d+\)/);
    assert.match(out, /src\/beta\.js \(기준 대비 변경, \+\d+\/-\d+\)/);
    assert.doesNotMatch(out, /\.env/);
    assert.doesNotMatch(out, /new_secret_value/);

    const idxGamma = out.indexOf('src/gamma.js');
    const idxBeta = out.indexOf('src/beta.js');
    assert.ok(idxGamma !== -1 && idxBeta !== -1 && idxGamma < idxBeta);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('2.3 세션 간 프로젝트 장기 결정사항 영속화 및 원격 프라이버시 격리(교차 금지)', () => {
  clearMemoryCaches();
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-store-'));
  const dir = createTempRepo({
    'src/server.js': 'export function startServer() {}\n',
  });

  try {
    const localSessionA = [
      {
        session: 'session-a',
        remote: false,
        prompt: '아키텍처 정책 수립',
        steps: [
          {
            status: '완료',
            text: '외부 패키지 금지 및 Node 24 ESM 표준 유지 결정. postgres://admin:topsecret99@db.local/app',
          },
        ],
      },
      {
        session: 'session-a',
        remote: true,
        prompt: '원격 요청 정책',
        steps: [
          {
            status: '완료',
            text: '원격 전용 임시 결정사항은 로컬에 섞이면 안 됨 확정',
          },
        ],
      },
    ];

    const outA = contextFor(dir, '서버 구조 확인', localSessionA, {
      session: 'session-a',
      remote: false,
      storeDir,
    });
    assert.match(outA, /외부 패키지 금지 및 Node 24 ESM 표준 유지 결정/);
    assert.doesNotMatch(outA, /topsecret99/);
    assert.doesNotMatch(outA, /원격 전용 임시 결정사항/);

    // 메모리 캐시를 비우고 새 세션(빈 priorJobs)에서 디스크 영속 결정사항 복원 확인
    clearMemoryCaches();
    const outB = contextFor(dir, '새 세션 개발 시작', [], {
      session: 'session-b',
      remote: false,
      storeDir,
    });
    assert.match(outB, /\[장기 결정사항\]/);
    assert.match(outB, /외부 패키지 금지 및 Node 24 ESM 표준 유지 결정/);

    // 원격 요청은 로컬 장기 결정사항을 읽지 못하고 로컬 priorJobs도 교차하지 않음
    const remoteOut = contextFor(dir, '원격 세션 작업', localSessionA, {
      session: 'session-remote',
      remote: true,
      storeDir,
    });
    assert.doesNotMatch(remoteOut, /외부 패키지 금지 및 Node 24 ESM 표준 유지 결정/);
    assert.match(remoteOut, /원격 전용 임시 결정사항은 로컬에 섞이면 안 됨 확정/);

    // 원격 요청이 로컬 저장소를 오염시키지 않았는지 재확인
    clearMemoryCaches();
    const outLocalAgain = contextFor(dir, '로컬 재확인', [], {
      session: 'session-c',
      remote: false,
      storeDir,
    });
    assert.match(outLocalAgain, /외부 패키지 금지 및 Node 24 ESM 표준 유지 결정/);
    assert.doesNotMatch(outLocalAgain, /원격 전용 임시 결정사항/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});

test('2.4 동일·유사 분석 요청 감지, 중복 제거 재사용, 변경 시 캐시 무효화 및 원격 격리', () => {
  clearMemoryCaches();
  const dir = createTempRepo({
    'src/workflow/planner.js': 'export function buildPlan() { return []; }\n',
  });

  try {
    const priorAnalysis = [
      {
        session: 's1',
        remote: false,
        prompt: 'src/workflow/planner.js 아키텍처 구조 분석',
        steps: [
          {
            status: '완료',
            text: 'buildPlan은 단일 진입점이며 외부 의존성 없이 DAG를 생성함',
          },
        ],
      },
    ];

    // 1) 유사 분석 요청 시 [기존 분석 재사용] 노출 및 [최근 작업 요약] 중복 제거
    const reused = contextFor(dir, 'planner.js 아키텍처 구조 분석 요약', priorAnalysis, {
      session: 's1',
      remote: false,
    });
    assert.match(reused, /\[기존 분석 재사용\]/);
    assert.match(reused, /buildPlan은 단일 진입점/);
    assert.doesNotMatch(reused, /\[최근 작업 요약\][\s\S]*buildPlan은 단일 진입점/);

    // 2) 같은 HEAD의 다른 에이전트 호출(빈 priorJobs)에서도 로컬 캐시 재사용
    const reusedFromCache = contextFor(dir, 'src/workflow/planner.js 아키텍처 구조 분석', [], {
      session: 's2',
      remote: false,
    });
    assert.match(reusedFromCache, /\[기존 분석 재사용\]/);
    assert.match(reusedFromCache, /buildPlan은 단일 진입점/);

    // 3) 원격 요청은 로컬 분석 캐시를 재사용하지 못함
    const remoteNoReuse = contextFor(dir, 'src/workflow/planner.js 아키텍처 구조 분석', [], {
      session: 's2',
      remote: true,
    });
    assert.doesNotMatch(remoteNoReuse, /\[기존 분석 재사용\]/);
    assert.doesNotMatch(remoteNoReuse, /buildPlan은 단일 진입점/);

    // 4) 참조된 파일이 작업트리에서 수정되면 캐시된 분석은 오래된 것으로 간주해 재사용 중단
    fs.writeFileSync(
      path.join(dir, 'src/workflow/planner.js'),
      'export function buildPlan(x) { return [x]; }\n',
      'utf8',
    );
    const staleSkipped = contextFor(dir, 'src/workflow/planner.js 아키텍처 구조 분석', [], {
      session: 's2',
      remote: false,
    });
    assert.doesNotMatch(staleSkipped, /\[기존 분석 재사용\]/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('모든 섹션 동시 활성화 시 3500자 예산 준수 및 확장 민감정보 마스킹 검증', () => {
  clearMemoryCaches();
  const files = {};
  for (let i = 0; i < 40; i++) {
    files[`src/mod/service_${i}.js`] = `export function handleService${i}() { return ${i}; }\n`;
  }
  const dir = createTempRepo(files);

  try {
    fs.writeFileSync(
      path.join(dir, 'src/mod/service_0.js'),
      'export function handleService0() { return 999; }\n',
      'utf8',
    );
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturevalue12345';
    const priorJobs = [];
    for (let i = 0; i < 20; i++) {
      priorJobs.push({
        prompt: `service_${i} 구조 분석 및 성능 점검`,
        steps: [
          {
            status: '완료',
            text: `규칙 ${i}: 모든 서비스는 비동기 원칙을 유지하기로 확정. token=${jwt} client_secret=my_hidden_client_secret`,
          },
        ],
      });
    }

    const out = contextFor(dir, 'service_0 구조 분석 및 성능 점검 수정', priorJobs);
    assert.ok(out.length <= 3500, `Expected <= 3500 chars, got ${out.length}`);
    assert.match(out, /\[저장소 개요\]/);
    assert.match(out, /\[변경 파일 우선\]/);
    assert.match(out, /\[관련 파일\]/);
    assert.match(out, /\[기존 분석 재사용\]/);
    assert.match(out, /\[장기 결정사항\]/);
    assert.doesNotMatch(out, /signaturevalue12345/);
    assert.doesNotMatch(out, /my_hidden_client_secret/);
    assert.match(out, /\[민감정보 제외\]/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('같은 파일의 바꿔 쓴 분석 요청만 재사용하고 범위 변경과 새 커밋은 제외한다',()=>{
  clearMemoryCaches()
  const dir=createTempRepo({'src/main.js':'export const x=1','src/other.js':'export const y=2'})
  try{
    const prior=[{baseCommit:git(dir,['rev-parse','HEAD']).trim(),prompt:'src/main.js 아키텍처 분석',steps:[{status:'완료',text:'구조 확인 완료'}]}]
    const marker=/\[기존 분석 재사용\]/
    assert.match(contextFor(dir,'src/main.js의 구성을 자세하게 설명해 줘',prior),marker)
    for(const prompt of ['src/main.js 성능 분석','src/other.js 아키텍처 분석','src/main.js 아키텍처 새로 분석']){
      assert.doesNotMatch(contextFor(dir,prompt,prior),marker)
    }
    git(dir,['commit','--allow-empty','--no-gpg-sign','-m','new'])
    assert.doesNotMatch(contextFor(dir,prior[0].prompt,prior),marker)
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
})
