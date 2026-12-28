import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { LIMITS, browse, repoInfo } from '../server/projects/explorer.js';

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    shell: false,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C',
    },
  });
}

function writeFile(root, relPath, content) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

describe('explorer.js 저장소 탐색기 테스트', () => {
  let tmpBase;
  let repoDir;
  let outsideDir;

  before(() => {
    tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-test-'));
    repoDir = path.join(tmpBase, 'repo');
    outsideDir = path.join(tmpBase, 'outside');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    writeFile(outsideDir, 'outside.txt', '외부 파일 내용');
    writeFile(outsideDir, 'target.txt', '심볼릭 대상');

    git(repoDir, ['init', '-b', 'main']);
    git(repoDir, ['config', 'user.name', '테스터']);
    git(repoDir, ['config', 'user.email', 'tester@example.com']);

    writeFile(repoDir, 'README.md', '# 프로젝트 안내\n안녕하세요.\n');
    writeFile(repoDir, 'src/index.js', 'export const answer = 42;\n');
    writeFile(repoDir, 'docs/한글.txt', '한글 텍스트 파일입니다.\n');

    writeFile(repoDir, '.env', 'API_KEY=super-secret\n');
    writeFile(repoDir, '.hidden/note.txt', '숨김 디렉터리 파일\n');
    writeFile(repoDir, 'src/.dotfile', '숨김 파일\n');

    writeFile(repoDir, 'config/secrets.json', '{"token":"abc"}\n');
    writeFile(repoDir, 'keys/server.pem', '-----BEGIN PRIVATE KEY-----\n');
    writeFile(repoDir, 'keys/my_api_key.txt', 'secret-value\n');
    writeFile(repoDir, 'secrets/db.txt', 'db-pass\n');

    writeFile(repoDir, 'assets/bin.dat', Buffer.from([0x00, 0x01, 0x02, 0xff]));
    writeFile(repoDir, 'assets/invalid-utf8.txt', Buffer.from([0xc3, 0x28]));
    writeFile(repoDir, 'assets/large.txt', 'a'.repeat(LIMITS.maxFileBytes + 10));

    fs.symlinkSync(path.join(repoDir, 'README.md'), path.join(repoDir, 'link-readme.md'));
    fs.symlinkSync(path.join(outsideDir, 'outside.txt'), path.join(repoDir, 'link-outside.txt'));
    fs.symlinkSync(outsideDir, path.join(repoDir, 'linkdir'));

    git(repoDir, ['add', '-A']);
    git(repoDir, ['commit', '-m', '초기 커밋']);

    git(repoDir, ['branch', 'feature/ui']);
    git(repoDir, ['branch', 'develop']);

    writeFile(repoDir, 'untracked.txt', '추적되지 않은 파일\n');
    writeFile(repoDir, 'src/index.js', 'export const answer = 43;\n');
    writeFile(repoDir, '.env.local', 'LOCAL_SECRET=123\n');
    writeFile(repoDir, 'new_secret.key', 'SECRET_KEY\n');
  });

  after(() => {
    if (tmpBase) {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  test('browse(root)는 추적 중인 안전한 파일 목록만 정렬하여 반환한다', () => {
    const res1 = browse(repoDir);
    const res2 = browse(repoDir, '');

    assert.deepEqual(res1, res2);
    assert.deepEqual(res1.files, [
      'README.md',
      'assets/bin.dat',
      'assets/invalid-utf8.txt',
      'assets/large.txt',
      'docs/한글.txt',
      'src/index.js',
    ]);
  });

  test('browse(root, path)는 추적 중인 텍스트 파일 내용을 반환한다', () => {
    const readme = browse(repoDir, 'README.md');
    assert.deepEqual(readme, {
      path: 'README.md',
      text: '# 프로젝트 안내\n안녕하세요.\n',
    });

    const korean = browse(repoDir, 'docs/한글.txt');
    assert.deepEqual(korean, {
      path: 'docs/한글.txt',
      text: '한글 텍스트 파일입니다.\n',
    });
  });

  test('추적되지 않은 파일은 거부한다', () => {
    assert.throws(() => browse(repoDir, 'untracked.txt'), /추적 중인/);
  });

  test('숨김 파일 및 숨김 디렉터리는 차단한다', () => {
    assert.throws(() => browse(repoDir, '.env'), /숨김/);
    assert.throws(() => browse(repoDir, '.hidden/note.txt'), /숨김/);
    assert.throws(() => browse(repoDir, 'src/.dotfile'), /숨김/);
  });

  test('민감한 파일 및 비밀 디렉터리는 차단한다', () => {
    assert.throws(() => browse(repoDir, 'config/secrets.json'), /민감한/);
    assert.throws(() => browse(repoDir, 'keys/server.pem'), /민감한/);
    assert.throws(() => browse(repoDir, 'keys/my_api_key.txt'), /민감한/);
    assert.throws(() => browse(repoDir, 'secrets/db.txt'), /민감한/);
  });

  test('모든 단계의 심볼릭 링크를 차단한다', () => {
    assert.throws(() => browse(repoDir, 'link-readme.md'), /심볼릭 링크/);
    assert.throws(() => browse(repoDir, 'link-outside.txt'), /심볼릭 링크/);
    assert.throws(() => browse(repoDir, 'linkdir/target.txt'), /추적 중인|심볼릭 링크/);

    const subSymlinkRepo = path.join(tmpBase, 'symlink-dir-repo');
    fs.mkdirSync(subSymlinkRepo, { recursive: true });
    git(subSymlinkRepo, ['init', '-b', 'main']);
    git(subSymlinkRepo, ['config', 'user.name', '테스터']);
    git(subSymlinkRepo, ['config', 'user.email', 'tester@example.com']);
    writeFile(subSymlinkRepo, 'nested/file.txt', '원본\n');
    git(subSymlinkRepo, ['add', 'nested/file.txt']);
    git(subSymlinkRepo, ['commit', '-m', 'add nested']);

    fs.rmSync(path.join(subSymlinkRepo, 'nested'), { recursive: true, force: true });
    fs.symlinkSync(outsideDir, path.join(subSymlinkRepo, 'nested'));
    writeFile(outsideDir, 'file.txt', '외부 교체 파일\n');

    assert.deepEqual(browse(subSymlinkRepo).files, []);
    assert.throws(() => browse(subSymlinkRepo, 'nested/file.txt'), /심볼릭 링크/);
  });

  test('경로 순회 및 비정상 경로 입력을 엄격하게 차단한다', () => {
    const badPaths = [
      '../outside/outside.txt',
      'src/../../outside/outside.txt',
      '/etc/passwd',
      'src\\index.js',
      './README.md',
      'src//index.js',
      'README.md/',
      'README.md\0',
      'C:/Windows/win.ini',
    ];

    for (const p of badPaths) {
      assert.throws(() => browse(repoDir, p), /허용되지 않는 경로/);
    }

    assert.throws(() => browse(repoDir, 123), /문자열/);
  });

  test('바이너리 파일, 잘못된 UTF-8, 크기 초과 파일을 차단한다', () => {
    assert.throws(() => browse(repoDir, 'assets/bin.dat'), /텍스트 파일/);
    assert.throws(() => browse(repoDir, 'assets/invalid-utf8.txt'), /텍스트 파일/);
    assert.throws(() => browse(repoDir, 'assets/large.txt'), /크기가 허용 한도/);
  });

  test('repoInfo(root)는 브랜치 목록과 안전한 변경 내역을 반환한다', () => {
    const info = repoInfo(repoDir);

    assert.equal(info.branch, 'main');
    assert.deepEqual(info.branches, ['develop', 'feature/ui', 'main']);
    assert.ok(info.changes.includes(' M src/index.js'));
    assert.ok(info.changes.includes('?? untracked.txt'));
    assert.equal(
      info.changes.some((line) => line.includes('.env') || line.includes('secret')),
      false
    );
  });

  test('Git 저장소가 아닌 경로는 오류를 발생시킨다', () => {
    assert.throws(() => browse(outsideDir), /Git 저장소가 아닙니다/);
    assert.throws(() => repoInfo(outsideDir), /Git 저장소가 아닙니다/);
    assert.throws(() => browse(path.join(tmpBase, 'missing')), /유효한 저장소/);
  });
});
