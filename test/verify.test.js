import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { verifyChanges } from '../server/review/verify.js';

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    shell: false,
  }).trim();
}

async function createTempRepo() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'verify-test-'));
  git(dir, ['init']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Tester']);
  git(dir, ['config', 'core.autocrlf', 'false']);

  await writeFile(path.join(dir, 'tracked.js'), 'export const value = 1;\n', 'utf8');
  git(dir, ['add', 'tracked.js']);
  git(dir, ['commit', '-m', 'initial']);
  const baseCommit = git(dir, ['rev-parse', 'HEAD']);

  return {
    dir,
    baseCommit,
    async cleanup() {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

describe('verifyChanges', () => {
  test('변경 및 미추적 JS/MJS/CJS/JSON 구문 검사를 통과하고 코드를 실행하지 않는다', async () => {
    const repo = await createTempRepo();
    try {
      const markerPath = path.join(repo.dir, 'executed.txt');
      await writeFile(
        path.join(repo.dir, 'tracked.js'),
        `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(markerPath)}, 'ran');\nexport const value = 2;\n`,
        'utf8',
      );
      await writeFile(path.join(repo.dir, 'mod.mjs'), 'export function add(a, b) { return a + b; }\n', 'utf8');
      await writeFile(path.join(repo.dir, 'legacy.cjs'), 'module.exports = { ok: true };\n', 'utf8');
      await writeFile(path.join(repo.dir, 'data.json'), '{"name": "테스트", "count": 3}\n', 'utf8');
      await writeFile(path.join(repo.dir, 'notes.txt'), 'not a script file\n', 'utf8');

      const result = await verifyChanges(repo.dir, repo.baseCommit);

      assert.equal(result.ok, true);
      assert.equal(result.checked, 4);
      assert.match(result.summary, /검증 통과/);
      assert.equal(existsSync(markerPath), false);
    } finally {
      await repo.cleanup();
    }
  });

  test('JS 및 JSON 구문 오류를 감지한다', async () => {
    const repo = await createTempRepo();
    try {
      await writeFile(path.join(repo.dir, 'broken.mjs'), 'export const x = (;\n', 'utf8');
      await writeFile(path.join(repo.dir, 'broken.json'), '{"bad": true,}\n', 'utf8');

      const result = await verifyChanges(repo.dir, repo.baseCommit);

      assert.equal(result.ok, false);
      assert.equal(result.checked, 2);
      assert.match(result.summary, /검증 실패/);
      assert.match(result.summary, /broken\.mjs/);
      assert.match(result.summary, /broken\.json/);
    } finally {
      await repo.cleanup();
    }
  });

  test('git diff --check 공백 오류를 감지한다', async () => {
    const repo = await createTempRepo();
    try {
      await writeFile(path.join(repo.dir, 'tracked.js'), 'export const value = 2;   \n', 'utf8');

      const result = await verifyChanges(repo.dir, repo.baseCommit);

      assert.equal(result.ok, false);
      assert.equal(result.checked, 1);
      assert.match(result.summary, /git diff --check/);
    } finally {
      await repo.cleanup();
    }
  });

  test('심볼릭 링크 및 외부 경로를 따라가지 않고 건너뛴다', async () => {
    const repo = await createTempRepo();
    const outsideDir = await mkdtemp(path.join(os.tmpdir(), 'verify-outside-'));
    try {
      const outsideBroken = path.join(outsideDir, 'outside.json');
      await writeFile(outsideBroken, '{ invalid json', 'utf8');

      await symlink(outsideBroken, path.join(repo.dir, 'link.json'));
      await symlink(outsideDir, path.join(repo.dir, 'linked-dir'));

      const result = await verifyChanges(repo.dir, repo.baseCommit);

      assert.equal(result.ok, true);
      assert.equal(result.checked, 0);
      assert.match(result.summary, /심볼릭 링크/);
    } finally {
      await repo.cleanup();
      await rm(outsideDir, { recursive: true, force: true });
    }
  });

  test('민감 파일은 검사하지 않고 건너뛴다', async () => {
    const repo = await createTempRepo();
    try {
      await mkdir(path.join(repo.dir, 'secrets'), { recursive: true });
      await writeFile(path.join(repo.dir, 'secrets', 'config.json'), '{ broken', 'utf8');
      await writeFile(path.join(repo.dir, 'service-account.json'), '{ broken', 'utf8');
      await writeFile(path.join(repo.dir, 'api_key.js'), 'const = ;', 'utf8');

      const result = await verifyChanges(repo.dir, repo.baseCommit);

      assert.equal(result.ok, true);
      assert.equal(result.checked, 0);
      assert.match(result.summary, /민감 파일 3개/);
    } finally {
      await repo.cleanup();
    }
  });

  test('올바르지 않은 기준 커밋을 거부한다', async () => {
    const repo = await createTempRepo();
    try {
      const injected = await verifyChanges(repo.dir, '--help');
      assert.equal(injected.ok, false);
      assert.equal(injected.checked, 0);
      assert.match(injected.summary, /기준 커밋 형식/);

      const missing = await verifyChanges(repo.dir, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef');
      assert.equal(missing.ok, false);
      assert.equal(missing.checked, 0);
      assert.match(missing.summary, /기준 커밋을 찾을 수 없습니다/);
    } finally {
      await repo.cleanup();
    }
  });

  test('취소된 AbortSignal이면 즉시 중단한다', async () => {
    const repo = await createTempRepo();
    try {
      const controller = new AbortController();
      controller.abort();

      const result = await verifyChanges(repo.dir, repo.baseCommit, controller.signal);

      assert.equal(result.ok, false);
      assert.equal(result.checked, 0);
      assert.match(result.summary, /취소/);
    } finally {
      await repo.cleanup();
    }
  });

  test('검사 파일 개수가 상한선으로 제한된다', async () => {
    const repo = await createTempRepo();
    try {
      for (let i = 0; i < 105; i += 1) {
        await writeFile(path.join(repo.dir, `file-${i}.json`), '{"ok": true}\n', 'utf8');
      }

      const result = await verifyChanges(repo.dir, repo.baseCommit);

      assert.equal(result.ok, true);
      assert.equal(result.checked, 100);
      assert.match(result.summary, /최대 검사 개수/);
    } finally {
      await repo.cleanup();
    }
  });

  test('검사 대상이 아닌 파일만 변경되고 테스트가 미실행이면 ok=true와 unverified=true를 반환한다', async () => {
    const repo = await createTempRepo();
    try {
      const clean = await verifyChanges(repo.dir, repo.baseCommit);
      assert.equal(clean.ok, true);
      assert.equal(clean.checked, 0);
      assert.equal(clean.unverified, undefined);
      assert.match(clean.summary, /^검증 통과/);

      await writeFile(path.join(repo.dir, 'notes.md'), '# Updated\n', 'utf8');
      const unverified = await verifyChanges(repo.dir, repo.baseCommit);
      assert.equal(unverified.ok, true);
      assert.equal(unverified.checked, 0);
      assert.equal(unverified.unverified, true);
      assert.match(unverified.summary, /^미검증/);
    } finally {
      await repo.cleanup();
    }
  });
});

test('import·export를 쓰는 깨진 .js 파일을 구문 오류로 잡는다',async t=>{
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs')
  const {tmpdir}=await import('node:os')
  const {execFileSync}=await import('node:child_process')
  const dir=mkdtempSync(tmpdir()+'/anthias-esm-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const git=(...a)=>execFileSync('git',a,{cwd:dir})
  git('init','-q');git('config','user.email','t@example.invalid');git('config','user.name','t')
  writeFileSync(dir+'/keep.txt','x\n');git('add','.');git('commit','-qm','base')
  const base=execFileSync('git',['rev-parse','HEAD'],{cwd:dir,encoding:'utf8'}).trim()
  writeFileSync(dir+'/good.js','export const ok = 1;\n')
  writeFileSync(dir+'/cjs.js','module.exports = { ok: 1 };\n')
  writeFileSync(dir+'/bad.js','export const broken = (;\n')
  const {verifyChanges}=await import('../server/review/verify.js')
  const result=await verifyChanges(dir,base)
  assert.equal(result.ok,false)
  assert.match(result.summary,/bad\.js/)
  assert.doesNotMatch(result.summary,/good\.js|cjs\.js/)
})
