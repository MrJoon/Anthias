import assert from 'node:assert/strict';
import { execFile as cpExecFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, afterEach, before, describe, test } from 'node:test';
import { LIMITS, devAction, stopAllPreviews } from '../server/projects/devtools.js';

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

function realExecFile(cmd, args, options) {
  return new Promise((resolve, reject) => {
    cpExecFile(cmd, args, options, (err, stdout, stderr) => {
      if (err) {
        err.stdout = String(stdout ?? '');
        err.stderr = String(stderr ?? '');
        reject(err);
        return;
      }
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

function writeFile(root, relPath, content) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function createFakeChild(pid = 42424) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.killed = false;
  child.signals = [];
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = (sig = 'SIGTERM') => {
    child.signals.push(sig);
    child.killed = true;
    child.exitCode = 0;
    queueMicrotask(() => {
      child.emit('exit', 0, sig);
      child.emit('close', 0, sig);
    });
    return true;
  };
  return child;
}

describe('devtools.js 개발 도구 백엔드 테스트', () => {
  let tmpBase;
  let repoDir;
  let outsideDir;

  before(() => {
    tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'devtools-test-'));
    repoDir = path.join(tmpBase, 'repo');
    outsideDir = path.join(tmpBase, 'outside');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    writeFile(outsideDir, 'outside.txt', '외부 파일\n');

    git(repoDir, ['init', '-b', 'main']);
    git(repoDir, ['config', 'user.name', '테스터']);
    git(repoDir, ['config', 'user.email', 'tester@example.com']);
    git(repoDir, ['remote', 'add', 'origin', 'https://example.invalid/org/repo.git']);

    writeFile(
      repoDir,
      'package.json',
      JSON.stringify({ name: 'sample-app', scripts: { dev: 'node server.js' } }, null, 2) + '\n'
    );
    writeFile(repoDir, 'README.md', '# 테스트 저장소\n초기 본문\n');
    writeFile(repoDir, 'src/app.js', 'export const version = 1;\n');
    writeFile(repoDir, 'src/other.js', 'export const other = 1;\n');
    writeFile(repoDir, '.env', 'API_KEY=secret\n');
    writeFile(repoDir, '.hidden/note.txt', '숨김\n');
    writeFile(repoDir, 'config/secrets.json', '{"key":"value"}\n');
    writeFile(repoDir, 'keys/server.pem', 'PRIVATE\n');
    writeFile(repoDir, 'assets/bin.dat', Buffer.from([0x00, 0x01, 0x02]));
    writeFile(repoDir, 'assets/bad-utf8.txt', Buffer.from([0xc3, 0x28]));
    writeFile(repoDir, 'assets/large.txt', 'x'.repeat(LIMITS.maxFileBytes + 16));

    fs.symlinkSync(path.join(repoDir, 'README.md'), path.join(repoDir, 'link-readme.md'));
    fs.symlinkSync(path.join(outsideDir, 'outside.txt'), path.join(repoDir, 'link-outside.txt'));

    git(repoDir, ['add', '-A']);
    git(repoDir, ['commit', '-m', '초기 커밋']);

    writeFile(repoDir, 'untracked.txt', '미추적 파일\n');
  });

  afterEach(async () => {
    await stopAllPreviews(200);
  });

  after(async () => {
    await stopAllPreviews(200);
    if (tmpBase) {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  test('입력 검증: 잘못된 본문, 알 수 없는 action, 허용되지 않는 필드를 거부한다', async () => {
    await assert.rejects(() => devAction(repoDir, null), /JSON 객체/);
    await assert.rejects(() => devAction(repoDir, []), /JSON 객체/);
    await assert.rejects(() => devAction(repoDir, { action: 'exec' }), /지원하지 않는/);
    await assert.rejects(
      () => devAction(repoDir, { action: 'git.push', force: true }),
      /허용되지 않는 요청 필드/
    );
    await assert.rejects(
      () => devAction(repoDir, { action: 'preview.start', command: 'rm -rf /' }),
      /허용되지 않는 요청 필드/
    );
    await assert.rejects(() => devAction(outsideDir, { action: 'preview.status' }), /Git 저장소 루트/);
    await assert.rejects(
      () => devAction(path.join(repoDir, 'src'), { action: 'preview.status' }),
      /Git 저장소 루트/
    );
  });

  test('3.2 read/edit: 추적 텍스트 읽기 및 해시 CAS 편집이 동작한다', async () => {
    const readRes = await devAction(repoDir, { action: 'read', path: 'src/app.js' });
    assert.equal(readRes.ok, true);
    assert.equal(readRes.action, 'read');
    assert.equal(readRes.path, 'src/app.js');
    assert.equal(readRes.text, 'export const version = 1;\n');
    assert.equal(readRes.hash, sha256('export const version = 1;\n'));
    assert.equal(readRes.bytes, Buffer.byteLength('export const version = 1;\n', 'utf8'));

    const nextText = 'export const version = 2;\n';
    const editRes = await devAction(repoDir, {
      action: 'edit',
      path: 'src/app.js',
      text: nextText,
      expectedHash: readRes.hash,
    });
    assert.equal(editRes.ok, true);
    assert.equal(editRes.action, 'edit');
    assert.equal(editRes.changed, true);
    assert.equal(editRes.hash, sha256(nextText));

    const sameEdit = await devAction(repoDir, {
      action: 'edit',
      path: 'src/app.js',
      text: nextText,
      expectedHash: editRes.hash,
    });
    assert.equal(sameEdit.changed, false);

    await assert.rejects(
      () =>
        devAction(repoDir, {
          action: 'edit',
          path: 'src/app.js',
          text: 'export const version = 3;\n',
          expectedHash: readRes.hash,
        }),
      (err) => err.code === 'HASH_MISMATCH' && err.status === 409 && /다른 곳에서 변경/.test(err.message)
    );

    await assert.rejects(
      () =>
        devAction(repoDir, {
          action: 'edit',
          path: 'src/app.js',
          text: 'bad',
          expectedHash: 'not-a-hash',
        }),
      /SHA-256/
    );

    await assert.rejects(
      () =>
        devAction(repoDir, {
          action: 'edit',
          path: 'src/app.js',
          text: 'bad\0null',
          expectedHash: editRes.hash,
        }),
      /NUL/
    );
  });

  test('3.2 보안 차단: 경로 탈출, 숨김, 민감 파일, 심볼릭 링크, 미추적, 바이너리/초과 크기를 거부한다', async () => {
    const blocked = [
      ['../outside/outside.txt', /허용되지 않는 경로/],
      ['/etc/passwd', /허용되지 않는 경로/],
      ['src\\app.js', /허용되지 않는 경로/],
      ['.env', /숨김/],
      ['.hidden/note.txt', /숨김/],
      ['config/secrets.json', /민감한/],
      ['keys/server.pem', /민감한/],
      ['link-readme.md', /심볼릭 링크/],
      ['link-outside.txt', /심볼릭 링크/],
      ['untracked.txt', /추적 중인/],
      ['assets/bin.dat', /UTF-8 텍스트/],
      ['assets/bad-utf8.txt', /UTF-8 텍스트/],
      ['assets/large.txt', /허용 한도/],
    ];

    for (const [p, pattern] of blocked) {
      await assert.rejects(() => devAction(repoDir, { action: 'read', path: p }), pattern);
    }
  });

  test('3.3 branch.create/branch.switch: 브랜치 생성·전환 및 엄격한 이름 검증', async () => {
    const createdNoSwitch = await devAction(repoDir, {
      action: 'branch.create',
      name: 'feature/no-switch',
      checkout: false,
    });
    assert.equal(createdNoSwitch.ok, true);
    assert.equal(createdNoSwitch.checkedOut, false);
    assert.equal(createdNoSwitch.branch, 'main');
    assert.ok(createdNoSwitch.branches.includes('feature/no-switch'));

    const createdSwitch = await devAction(repoDir, {
      action: 'branch.create',
      name: 'feature/editor',
    });
    assert.equal(createdSwitch.ok, true);
    assert.equal(createdSwitch.checkedOut, true);
    assert.equal(createdSwitch.branch, 'feature/editor');

    await assert.rejects(
      () => devAction(repoDir, { action: 'branch.create', name: 'feature/editor' }),
      (err) => err.code === 'BRANCH_EXISTS' && err.status === 409
    );

    const switched = await devAction(repoDir, { action: 'branch.switch', name: 'main' });
    assert.equal(switched.ok, true);
    assert.equal(switched.branch, 'main');

    await assert.rejects(
      () => devAction(repoDir, { action: 'branch.switch', name: 'missing-branch' }),
      (err) => err.code === 'BRANCH_NOT_FOUND' && err.status === 404
    );

    const badNames = ['-f', '--force', 'HEAD', 'bad..name', 'bad//name', 'bad.lock', '../escape', 'bad name'];
    for (const name of badNames) {
      await assert.rejects(() => devAction(repoDir, { action: 'branch.create', name }), /브랜치 이름/);
      await assert.rejects(() => devAction(repoDir, { action: 'branch.switch', name }), /브랜치 이름/);
    }
  });

  test('3.4 git.commit: 선택한 추적 파일만 커밋하고 다른 변경 파일은 유지한다', async () => {
    const appBefore = await devAction(repoDir, { action: 'read', path: 'src/app.js' });
    const otherBefore = await devAction(repoDir, { action: 'read', path: 'src/other.js' });

    await devAction(repoDir, {
      action: 'edit',
      path: 'src/app.js',
      text: 'export const version = 10;\n',
      expectedHash: appBefore.hash,
    });
    await devAction(repoDir, {
      action: 'edit',
      path: 'src/other.js',
      text: 'export const other = 10;\n',
      expectedHash: otherBefore.hash,
    });

    const commitRes = await devAction(repoDir, {
      action: 'git.commit',
      files: ['src/app.js'],
      message: '앱 버전 업데이트',
    });
    assert.equal(commitRes.ok, true);
    assert.equal(commitRes.action, 'git.commit');
    assert.equal(commitRes.branch, 'main');
    assert.deepEqual(commitRes.files, ['src/app.js']);
    assert.match(commitRes.commit, /^[0-9a-f]{7,}$/);

    const statusAfter = git(repoDir, ['status', '--porcelain']);
    assert.ok(!statusAfter.includes('src/app.js'));
    assert.ok(statusAfter.includes('src/other.js'));

    await assert.rejects(
      () =>
        devAction(repoDir, {
          action: 'git.commit',
          files: ['src/app.js'],
          message: '변경 없음',
        }),
      (err) => err.code === 'NOTHING_TO_COMMIT' && err.status === 409
    );

    await assert.rejects(
      () => devAction(repoDir, { action: 'git.commit', files: ['untracked.txt'], message: '미추적' }),
      /추적 중인/
    );
    await assert.rejects(
      () => devAction(repoDir, { action: 'git.commit', files: ['.env'], message: '비밀' }),
      /숨김/
    );
    await assert.rejects(
      () => devAction(repoDir, { action: 'git.commit', files: [], message: '빈 목록' }),
      /1개 이상/
    );
    await assert.rejects(
      () => devAction(repoDir, { action: 'git.commit', files: ['src/other.js'], message: '   ' }),
      /커밋 메시지/
    );
  });

  test('3.4 git.push: 모의 execFile로 강제 옵션 없이 현재 브랜치만 푸시한다', async () => {
    const calls = [];
    const mockExecFile = async (cmd, args, options) => {
      if (cmd === 'git' && args[0] === 'push') {
        calls.push({ cmd, args, options });
        return { stdout: '', stderr: 'To origin\n   abc1234..def5678  main -> main\n' };
      }
      return realExecFile(cmd, args, options);
    };

    const res = await devAction(
      repoDir,
      { action: 'git.push', remote: 'origin', setUpstream: true },
      { execFile: mockExecFile }
    );
    assert.equal(res.ok, true);
    assert.equal(res.action, 'git.push');
    assert.equal(res.remote, 'origin');
    assert.equal(res.branch, 'main');
    assert.equal(res.setUpstream, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].args, ['push', '-u', '--', 'origin', 'refs/heads/main:refs/heads/main']);
    assert.equal(calls[0].options.shell, false);
    assert.equal(
      calls[0].args.some((a) => a.includes('force') || a === '-f' || a.startsWith('+')),
      false
    );

    await assert.rejects(
      () => devAction(repoDir, { action: 'git.push', remote: '--upload-pack=evil' }, { execFile: mockExecFile }),
      /원격 저장소 이름/
    );
    await assert.rejects(
      () => devAction(repoDir, { action: 'git.push', remote: 'nonexistent' }, { execFile: mockExecFile }),
      (err) => err.code === 'REMOTE_NOT_FOUND' && err.status === 404
    );

    const timeoutExecFile = async (cmd, args, options) => {
      if (cmd === 'git' && args[0] === 'push') {
        const err = new Error('timed out');
        err.killed = true;
        err.signal = 'SIGTERM';
        throw err;
      }
      return realExecFile(cmd, args, options);
    };
    await assert.rejects(
      () => devAction(repoDir, { action: 'git.push' }, { execFile: timeoutExecFile }),
      (err) => err.code === 'COMMAND_TIMEOUT' && err.status === 504
    );
  });

  test('GitHub 연결 확인은 조회만 수행하고 작성자 이메일은 반환하지 않는다', async () => {
    const calls = [];
    const res = await devAction(repoDir, {action:'git.check'}, {execFile: async (cmd,args,opts)=>{
      if(cmd !== 'gh')return realExecFile(cmd,args,opts);
      calls.push(args.slice(0,2));
      return {stdout:args[0]==='api'?'example':JSON.stringify({nameWithOwner:'example/demo',defaultBranchRef:{name:'main'},viewerPermission:'WRITE'})};
    }});
    assert.deepEqual(calls,[['repo','view'],['api','user']]);
    assert.equal(res.base,'main');
    assert.equal(res.login,'example');
    assert(!res.author.includes('@'));
  });

  test('3.4 git.pr: 모의 gh 실행으로 PR 생성 및 입력 검증을 확인한다', async () => {
    await devAction(repoDir, { action: 'branch.switch', name: 'feature/editor' });

    const calls = [];
    const mockExecFile = async (cmd, args, options) => {
      if (cmd === 'gh') {
        calls.push({ cmd, args, options });
        return {
          stdout: 'https://github.com/example/repo/pull/42\n',
          stderr: '',
        };
      }
      return realExecFile(cmd, args, options);
    };

    const res = await devAction(
      repoDir,
      {
        action: 'git.pr',
        title: '편집기 백엔드 추가',
        body: '해시 CAS 편집과 브랜치 관리를 추가합니다.',
        base: 'main',
        draft: true,
      },
      { execFile: mockExecFile }
    );

    assert.equal(res.ok, true);
    assert.equal(res.action, 'git.pr');
    assert.equal(res.branch, 'feature/editor');
    assert.equal(res.base, 'main');
    assert.equal(res.draft, true);
    assert.equal(res.url, 'https://github.com/example/repo/pull/42');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].args, [
      'pr',
      'create',
      '--title',
      '편집기 백엔드 추가',
      '--body',
      '해시 CAS 편집과 브랜치 관리를 추가합니다.',
      '--head',
      'feature/editor',
      '--base',
      'main',
      '--draft',
    ]);
    assert.equal(calls[0].options.shell, false);

    await assert.rejects(
      () => devAction(repoDir, { action: 'git.pr', title: '줄바꿈\n불가' }, { execFile: mockExecFile }),
      /PR 제목/
    );
    await assert.rejects(
      () => devAction(repoDir, { action: 'git.pr', title: '정상 제목', base: 'feature/editor' }, { execFile: mockExecFile }),
      /현재 브랜치와 달라야/
    );
    await assert.rejects(
      () => devAction(repoDir, { action: 'git.pr', title: '정상 제목', base: '--force' }, { execFile: mockExecFile }),
      /브랜치 이름/
    );

    await devAction(repoDir, { action: 'branch.switch', name: 'main' });
  });

  test('3.5 preview: 모의 npm run dev로 루프백 URL 감지, 상태 조회, 로그 제한, 종료를 검증한다', async () => {
    const spawnCalls = [];
    let activeChild = null;
    const mockSpawn = (cmd, args, options) => {
      spawnCalls.push({ cmd, args, options });
      const child = createFakeChild(51515);
      activeChild = child;
      setTimeout(() => {
        child.stdout.write('Starting server...\n');
        child.stdout.write('Network: http://192.168.0.10:5173/\n');
        child.stdout.write('\x1B[32mLocal:\x1B[0m http://127.0.0.1:5173/\n');
      }, 10);
      return child;
    };

    const startRes = await devAction(
      repoDir,
      { action: 'preview.start', port: 5173 },
      { spawn: mockSpawn, limits: { maxPreviewLogBytes: 256, previewStartTimeoutMs: 1000 } }
    );
    assert.equal(startRes.ok, true);
    assert.equal(startRes.running, true);
    assert.equal(startRes.url, 'http://127.0.0.1:5173/');
    assert.equal(spawnCalls.length, 1);
    assert.equal(spawnCalls[0].cmd, 'npm');
    assert.deepEqual(spawnCalls[0].args, ['run', 'dev']);
    assert.equal(spawnCalls[0].options.shell, false);
    assert.equal(spawnCalls[0].options.env.HOST, '127.0.0.1');
    assert.equal(spawnCalls[0].options.env.PORT, '5173');

    await assert.rejects(
      () => devAction(repoDir, { action: 'preview.start' }, { spawn: mockSpawn }),
      (err) => err.code === 'PREVIEW_ALREADY_RUNNING' && err.status === 409
    );

    activeChild.stdout.write('A'.repeat(1000));
    const statusRes = await devAction(repoDir, { action: 'preview.status' });
    assert.equal(statusRes.running, true);
    assert.equal(statusRes.url, 'http://127.0.0.1:5173/');
    assert.ok(Buffer.byteLength(statusRes.logs, 'utf8') <= 256);

    const stopRes = await devAction(repoDir, { action: 'preview.stop' });
    assert.equal(stopRes.ok, true);
    assert.equal(stopRes.running, false);
    assert.equal(stopRes.stopped, true);
    assert.ok(activeChild.signals.includes('SIGTERM'));

    const stopAgain = await devAction(repoDir, { action: 'preview.stop' });
    assert.equal(stopAgain.ok, true);
    assert.equal(stopAgain.stopped, false);
  });

  test('3.5 preview 보안: 비루프백 URL만 출력하거나 제한 시간 초과 시 종료 후 오류를 반환한다', async () => {
    let spawnedChild = null;
    const nonLoopbackSpawn = () => {
      spawnedChild = createFakeChild(61616);
      setTimeout(() => {
        spawnedChild.stdout.write('Listening on http://0.0.0.0:3000/\n');
        spawnedChild.stdout.write('Public: http://example.com:3000/\n');
      }, 10);
      return spawnedChild;
    };

    await assert.rejects(
      () =>
        devAction(
          repoDir,
          { action: 'preview.start' },
          { spawn: nonLoopbackSpawn, limits: { previewStartTimeoutMs: 120, previewStopTimeoutMs: 100 } }
        ),
      (err) => err.code === 'PREVIEW_TIMEOUT' && err.status === 504
    );
    assert.equal(spawnedChild.killed, true);

    await assert.rejects(
      () => devAction(repoDir, { action: 'preview.start', port: 80 }),
      /포트 번호/
    );
    await assert.rejects(
      () => devAction(repoDir, { action: 'preview.start', port: 70000 }),
      /포트 번호/
    );
  });
});
