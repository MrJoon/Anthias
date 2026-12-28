import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { contextFor } from '../server/memory/memory.js';

function git(dir, args) {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function createTempRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-test-'));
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

test('관련 파일 어휘 매칭, 시크릿 제외, 파일 내용 미포함 검증', () => {
  const secretMarker = 'UNIQUE_FILE_CONTENT_DO_NOT_LEAK_998877';
  const dir = createTempRepo({
    'src/auth/loginHandler.js': `export const marker = "${secretMarker}";`,
    'src/billing/invoice.js': 'export const invoice = 1;',
    'docs/한글가이드.md': '문서 내용 비밀문구',
    '.env': 'DB_PASS=supersecret',
    '.env.production': 'API_KEY=prodsecret',
    'config/secrets.json': '{"token":"abc"}',
    'certs/private.key': 'PRIVATE KEY DATA',
    '.ssh/id_rsa': 'SSH KEY DATA',
    'credentials.json': '{"client_secret":"xyz"}',
  });

  try {
    const out = contextFor(dir, 'loginHandler 인증 로그인 수정 및 한글가이드 확인', []);
    assert.ok(out.length <= 3500);
    assert.match(out, /\[코딩 에이전트 컨텍스트\]/);
    assert.match(out, /\[관련 파일\]/);
    assert.match(out, /src\/auth\/loginHandler\.js/);
    assert.match(out, /docs\/한글가이드\.md/);

    assert.doesNotMatch(out, /\.env/);
    assert.doesNotMatch(out, /secrets\.json/);
    assert.doesNotMatch(out, /private\.key/);
    assert.doesNotMatch(out, /id_rsa/);
    assert.doesNotMatch(out, /credentials\.json/);
    assert.doesNotMatch(out, new RegExp(secretMarker));
    assert.doesNotMatch(out, /문서 내용 비밀문구/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HEAD 기준 git ls-files 인덱스 캐시 및 커밋 시 갱신 검증', () => {
  const dir = createTempRepo({
    'src/alpha.js': 'export const a = 1;',
  });

  try {
    const first = contextFor(dir, 'alpha beta', []);
    assert.match(first, /src\/alpha\.js/);
    assert.doesNotMatch(first, /src\/beta\.js/);

    // 스테이징만 하고 HEAD는 변경하지 않으면 캐시된 인덱스를 재사용해야 함
    fs.writeFileSync(path.join(dir, 'src/beta.js'), 'export const b = 2;', 'utf8');
    git(dir, ['add', 'src/beta.js']);

    const cached = contextFor(dir, 'beta', []);
    assert.doesNotMatch(cached, /src\/beta\.js/);

    // 커밋하여 HEAD가 바뀌면 캐시가 갱신되어 새 파일이 반영되어야 함
    git(dir, ['commit', '--no-gpg-sign', '-m', 'add beta']);
    const refreshed = contextFor(dir, 'beta', []);
    assert.match(refreshed, /src\/beta\.js/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('최근 작업 요약 중복 제거, 완료 단계 필터링, 장기 결정사항 추출 및 민감정보 마스킹', () => {
  const dir = createTempRepo({
    'src/memory.js': 'export {};',
  });

  try {
    const priorJobs = [
      {
        prompt: '메모리 모듈 개선',
        steps: [
          { status: '완료', text: '외부 의존성 금지 및 Node 24 ESM 유지 결정' },
          { status: '진행중', text: '미완료 단계는 제외되어야 함' },
          { status: '실패', text: '실패 단계도 제외되어야 함' },
        ],
      },
      {
        prompt: '메모리 모듈 개선',
        steps: [
          { status: '완료', text: '외부 의존성 금지 및 Node 24 ESM 유지 결정' },
        ],
      },
      {
        prompt: '보안 점검 및 API 연동',
        steps: [
          {
            status: '완료',
            text: '쉘 실행 금지 정책 확정. API_KEY=super_secret_value_12345 및 Bearer abcdefghijklmnop1234',
          },
        ],
      },
    ];

    const out = contextFor(dir, 'memory 모듈 테스트', priorJobs);
    assert.ok(out.length <= 3500);
    assert.match(out, /\[최근 작업 요약\]/);
    assert.match(out, /\[장기 결정사항\]/);

    // 중복된 최근 작업 요약은 1회만 포함
    const summaryMatches = out.match(/메모리 모듈 개선/g) || [];
    assert.equal(summaryMatches.length, 1);

    // 완료가 아닌 단계는 제외
    assert.doesNotMatch(out, /미완료 단계/);
    assert.doesNotMatch(out, /실패 단계/);

    // 장기 결정사항 최신순 포함 및 중복 제거
    const idxNewest = out.indexOf('외부 의존성 금지');
    const idxOlder = out.indexOf('쉘 실행 금지 정책 확정');
    assert.ok(idxNewest !== -1 && idxOlder !== -1);
    assert.ok(idxNewest < idxOlder);

    // 민감정보 마스킹 확인
    assert.doesNotMatch(out, /super_secret_value_12345/);
    assert.doesNotMatch(out, /abcdefghijklmnop1234/);
    assert.match(out, /\[민감정보 제외\]/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('대용량 입력에서도 항상 3500자 이하 반환', () => {
  const files = {};
  for (let i = 0; i < 80; i++) {
    files[`src/feature/module_${i}_handler_service.js`] = 'export {};';
  }
  const dir = createTempRepo(files);

  try {
    const priorJobs = [];
    for (let i = 0; i < 60; i++) {
      priorJobs.push({
        prompt: `대규모 작업 프롬프트 번호 ${i} `.repeat(8),
        steps: [
          {
            status: '완료',
            text: `작업 ${i}에서 아키텍처 표준 원칙을 확정하고 성능을 유지하기로 결정함 `.repeat(5),
          },
        ],
      });
    }

    const out = contextFor(dir, 'feature module handler service '.repeat(50), priorJobs);
    assert.equal(typeof out, 'string');
    assert.ok(out.length > 0);
    assert.ok(out.length <= 3500, `Expected <= 3500 chars, got ${out.length}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('비정상 입력 및 비-git 디렉터리에서 예외 없이 안전하게 동작', () => {
  const nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'non-git-'));
  try {
    const cases = [
      contextFor(nonGitDir, '테스트 프롬프트', null),
      contextFor('/non/existent/path/xyz_12345', undefined, 'invalid'),
      contextFor(null, 12345, [null, {}, { prompt: 42, steps: 'bad' }, { steps: [null] }]),
      contextFor('', '', []),
    ];

    for (const out of cases) {
      assert.equal(typeof out, 'string');
      assert.ok(out.length > 0);
      assert.ok(out.length <= 3500);
      assert.match(out, /\[코딩 에이전트 컨텍스트\]/);
    }
  } finally {
    fs.rmSync(nonGitDir, { recursive: true, force: true });
  }
});
