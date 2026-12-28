import { spawn, spawnSync } from 'node:child_process';
import { constants as fsConstants, realpathSync } from 'node:fs';
import { lstat, open, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { hasIndependentReview } from '../../public/planner.js';
import { aboutTestsOnly, lowerUntested, onlyUntested } from './review-validation.js';

const SUPPORTED_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.json']);
// Source files without a built-in syntax check. Without a test run they stay unverified.
const UNCHECKED_CODE = new Set('.ts .tsx .jsx .mts .cts .vue .svelte .py .rb .go .rs .java .kt .kts .swift .c .cc .cpp .h .hpp .m .cs .php .scala .dart .lua .sh .bash .zsh .ps1 .sql'.split(' '));
const MAX_FILES = 100;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_SUMMARY_CHARS = 2000;
const MAX_ISSUES = 20;
const CMD_TIMEOUT_MS = 5000;
const TOTAL_TIMEOUT_MS = 30000;
// Real suites, including this repository's own (about 30 s), take well over 20 s; a test run cut short
// fails the task for reasons that have nothing to do with the change.
const DEFAULT_TEST_TIMEOUT_MS = 180000;
const MIN_TEST_TIMEOUT_MS = 1000;
const MAX_TEST_TIMEOUT_MS = 600000;
const MAX_TEST_LOG_CHARS = 1200;
const NO_TEST_SPECIFIED_PATTERN = /no test specified/i;

const BASE_COMMIT_PATTERN = /^[0-9A-Za-z._/@^{}~-]+$/;
const SECRET_DIR_PATTERN = /^(\.git|\.ssh|\.aws|\.gnupg|\.kube|\.secrets?|secrets?)$/i;
const SECRET_FILE_PATTERNS = [
  /^\.env(\.|$)/i,
  /^\.(npmrc|netrc|pypirc|htpasswd|pgpass)$/i,
  /^(id_rsa|id_ed25519|id_ecdsa|id_dsa)(\.|$)/i,
  /\.(pem|key|p12|pfx|jks|keystore|kdbx)$/i,
  /(^|[._-])(secret|secrets|credential|credentials|private[_-]?key|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|service[_-]?account|serviceaccount|passwd|password|keystore|firebase-adminsdk)([._-]|$)/i,
];

function buildSafeEnv() {
  const nodeBinDir = path.dirname(process.execPath);
  const currentPath = process.env.PATH ?? '';
  const pathParts = currentPath ? currentPath.split(path.delimiter) : [];
  const safePath = pathParts.includes(nodeBinDir)
    ? currentPath
    : [nodeBinDir, ...pathParts].filter(Boolean).join(path.delimiter);
  const env = {
    PATH: safePath,
    LC_ALL: 'C',
    LANG: 'C',
    GIT_TERMINAL_PROMPT: '0',
    CI: 'true',
    npm_config_update_notifier: 'false',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
  };
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  if (process.env.SYSTEMROOT) env.SYSTEMROOT = process.env.SYSTEMROOT;
  return env;
}

function truncateText(text, maxChars) {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 3))}...`;
}

function sanitizeMessage(text, maxChars = 240) {
  const cleaned = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
  return truncateText(cleaned, maxChars);
}

function isValidBaseCommit(baseCommit) {
  if (typeof baseCommit !== 'string') return false;
  if (baseCommit.length === 0 || baseCommit.length > 256) return false;
  if (baseCommit.startsWith('-')) return false;
  if (baseCommit.includes('..')) return false;
  return BASE_COMMIT_PATTERN.test(baseCommit);
}

export function isSecretPath(relPath) {
  const segments = relPath.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) return true;
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (SECRET_DIR_PATTERN.test(segments[i])) return true;
  }
  const baseName = segments[segments.length - 1];
  return SECRET_FILE_PATTERNS.some((pattern) => pattern.test(baseName));
}

const GIT_SAFE_ARGS = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];

// Git runs in agent-written checkouts: disable hooks/fsmonitor and ignore system/global
// config. Only git gets this env; `npm test` keeps the normal safe env.
function runGit(args, options) {
  return runCommand('git', [...GIT_SAFE_ARGS, ...args], {
    ...options,
    extraEnv: { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
}

function runCommand(command, args, { cwd, timeoutMs, signal, killProcessGroup = false, extraEnv, input }) {
  if (signal?.aborted) {
    return Promise.resolve({
      aborted: true,
      timedOut: false,
      code: null,
      stdout: '',
      stderr: '',
      truncated: false,
      error: null,
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    let aborted = false;
    let timedOut = false;
    let truncated = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const stdoutChunks = [];
    const stderrChunks = [];
    let killTimer = null;

    const useGroup = killProcessGroup && process.platform !== 'win32';
    const child = spawn(command, args, {
      cwd,
      shell: false,
      detached: useGroup,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      env: { ...buildSafeEnv(), ...extraEnv },
    });
    if (input !== undefined) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }

    const killTarget = (sig) => {
      if (useGroup && child.pid) {
        try {
          process.kill(-child.pid, sig);
          return;
        } catch {
          // fallback to direct kill
        }
      }
      try {
        child.kill(sig);
      } catch {
        // ignore
      }
    };

    let terminating = false;
    const terminateChild = () => {
      if (settled || terminating || child.exitCode !== null || child.signalCode !== null) return;
      terminating = true;
      killTarget('SIGTERM');
      if (killTimer) clearTimeout(killTimer);
      killTimer = setTimeout(() => {
        killTimer = null;
        // Never signal after exit: the PID (or process group) may have been reused.
        if (!settled && child.exitCode === null && child.signalCode === null) {
          killTarget('SIGKILL');
        }
      }, 500);
      killTimer.unref();
    };

    const onAbort = () => {
      aborted = true;
      terminateChild();
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      terminateChild();
    }, Math.max(1, timeoutMs));
    timer.unref();

    const finish = (code, error = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve({
        aborted,
        timedOut,
        code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        truncated,
        error,
      });
    };

    child.stdout.on('data', (chunk) => {
      if (stdoutBytes >= MAX_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const remaining = MAX_OUTPUT_BYTES - stdoutBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      if (chunk.length > remaining) truncated = true;
      stdoutChunks.push(slice);
      stdoutBytes += slice.length;
    });

    child.stderr.on('data', (chunk) => {
      if (stderrBytes >= MAX_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const remaining = MAX_OUTPUT_BYTES - stderrBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      if (chunk.length > remaining) truncated = true;
      stderrChunks.push(slice);
      stderrBytes += slice.length;
    });

    child.on('error', (error) => {
      finish(null, error);
    });

    child.on('close', (code) => {
      finish(code, null);
    });
  });
}

async function resolveSafeFile(rootRealPath, relPath) {
  if (!relPath || relPath.includes('\0') || path.isAbsolute(relPath)) {
    return { status: 'outside' };
  }

  const rawSegments = relPath.split(/[\\/]/);
  const segments = [];
  for (const seg of rawSegments) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') return { status: 'outside' };
    segments.push(seg);
  }
  if (segments.length === 0) return { status: 'outside' };

  let current = rootRealPath;
  for (let i = 0; i < segments.length; i += 1) {
    current = path.join(current, segments[i]);
    let st;
    try {
      st = await lstat(current);
    } catch (err) {
      if (err && err.code === 'ENOENT') return { status: 'missing' };
      return { status: 'skip' };
    }

    if (st.isSymbolicLink()) {
      return { status: 'symlink' };
    }

    const isLast = i === segments.length - 1;
    if (!isLast && !st.isDirectory()) {
      return { status: 'skip' };
    }
    if (isLast) {
      if (!st.isFile()) return { status: 'skip' };
      if (st.size > MAX_FILE_BYTES) return { status: 'too_large' };
    }
  }

  let fileRealPath;
  try {
    fileRealPath = await realpath(current);
  } catch {
    return { status: 'missing' };
  }

  const relativeFromRoot = path.relative(rootRealPath, fileRealPath);
  if (
    !relativeFromRoot ||
    relativeFromRoot.startsWith('..') ||
    path.isAbsolute(relativeFromRoot)
  ) {
    return { status: 'outside' };
  }

  return { status: 'ok', absPath: fileRealPath };
}

async function validateJsonFile(absPath) {
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  let handle;
  try {
    handle = await open(absPath, flags);
  } catch (err) {
    if (err && err.code === 'ELOOP') {
      return { ok: true, skipped: 'symlink' };
    }
    if (err && err.code === 'ENOENT') {
      return { ok: true, skipped: 'missing' };
    }
    return { ok: false, message: sanitizeMessage(err?.message ?? '파일을 열 수 없습니다.') };
  }

  try {
    const st = await handle.stat();
    if (!st.isFile()) return { ok: true, skipped: 'other' };
    if (st.size > MAX_FILE_BYTES) return { ok: true, skipped: 'too_large' };
    const text = await handle.readFile({ encoding: 'utf8' });
    JSON.parse(text);
    return { ok: true };
  } catch (err) {
    return { ok: false, message: sanitizeMessage(err?.message ?? 'JSON 구문 오류') };
  } finally {
    await handle.close();
  }
}

// Node 24 module detection lets `node --check` accept a broken .js file that uses
// import or export outside a "type": "module" package. Check those files strictly.
async function checkJs(absPath, rootRealPath, timeoutMs, signal) {
  const options = { cwd: rootRealPath, timeoutMs, signal };
  const res = await runCommand(process.execPath, ['--check', absPath], options);
  if (res.code !== 0 || !absPath.endsWith('.js')) return res;
  const strict = await runCommand(process.execPath, ['--no-experimental-detect-module', '--check', absPath], options);
  if (strict.code === 0 || strict.aborted || strict.timedOut || strict.error) return strict;
  let source;
  try { source = await readFile(absPath, 'utf8'); } catch { return res; }
  return runCommand(process.execPath, ['--input-type=module', '--check'], { ...options, input: source });
}

async function validateJsFile(absPath, rootRealPath, timeoutMs, signal) {
  const res = await checkJs(absPath, rootRealPath, timeoutMs, signal);

  if (res.aborted) return { aborted: true };
  if (res.timedOut) return { timedOut: true };
  if (res.error) {
    return { ok: false, message: sanitizeMessage(res.error.message) };
  }
  if (res.code !== 0) {
    const rawDetail = res.stderr || res.stdout || `종료 코드 ${res.code}`;
    const firstLines = rawDetail.split('\n').filter(Boolean).slice(0, 3).join(' | ');
    return { ok: false, message: sanitizeMessage(firstLines, 240) };
  }
  return { ok: true };
}

function formatSkipNotes(skips) {
  const parts = [];
  if (skips.symlink > 0) parts.push(`심볼릭 링크 ${skips.symlink}개`);
  if (skips.secret > 0) parts.push(`민감 파일 ${skips.secret}개`);
  if (skips.outside > 0) parts.push(`외부 경로 ${skips.outside}개`);
  if (skips.tooLarge > 0) parts.push(`대용량 파일 ${skips.tooLarge}개`);
  if (skips.limitReached) parts.push(`최대 검사 개수(${MAX_FILES}개) 초과분`);
  if (parts.length === 0) return '';
  return ` (생략: ${parts.join(', ')})`;
}

function makeSkippedTests(reason, summary) {
  return {
    ran: false,
    skipped: true,
    ok: null,
    command: 'npm test',
    code: null,
    timedOut: false,
    truncated: false,
    durationMs: 0,
    reason,
    summary,
    output: '',
  };
}

function formatTestOutput(stdout, stderr, rootRealPath) {
  const combined = [stdout, stderr].filter(Boolean).join('\n');
  let cleaned = combined
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
  if (rootRealPath) cleaned = cleaned.replaceAll(rootRealPath, '.');
  if (process.env.HOME) cleaned = cleaned.replaceAll(process.env.HOME, '~');
  if (cleaned.length <= MAX_TEST_LOG_CHARS) return cleaned;
  return `...${cleaned.slice(-(MAX_TEST_LOG_CHARS - 3))}`;
}

async function readPackageTestScript(rootRealPath) {
  const resolved = await resolveSafeFile(rootRealPath, 'package.json');
  if (resolved.status !== 'ok') {
    return {
      eligible: false,
      reason: 'no_package_json',
      summary: 'package.json이 없거나 읽을 수 없어 프로젝트 테스트를 건너뛰었습니다.',
    };
  }
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  let handle;
  try {
    handle = await open(resolved.absPath, flags);
    const st = await handle.stat();
    if (!st.isFile() || st.size > MAX_FILE_BYTES) {
      return {
        eligible: false,
        reason: 'no_package_json',
        summary: 'package.json을 읽을 수 없어 프로젝트 테스트를 건너뛰었습니다.',
      };
    }
    const text = await handle.readFile({ encoding: 'utf8' });
    const pkg = JSON.parse(text);
    const script = typeof pkg?.scripts?.test === 'string' ? pkg.scripts.test.trim() : '';
    if (!script || NO_TEST_SPECIFIED_PATTERN.test(script)) {
      return {
        eligible: false,
        reason: 'no_test_script',
        summary: 'package.json에 실행 가능한 test 스크립트가 없어 프로젝트 테스트를 건너뛰었습니다.',
      };
    }
    return { eligible: true };
  } catch {
    return {
      eligible: false,
      reason: 'invalid_package_json',
      summary: 'package.json 구문을 해석할 수 없어 프로젝트 테스트를 건너뛰었습니다.',
    };
  } finally {
    if (handle) await handle.close();
  }
}

// Project tests may contain code an AI just wrote. On macOS, keep them away from the local
// control port and its key. Other systems rely on the key alone (see SECURITY.md).
let sandboxWorks;
export function isolatedCommand(command, { port = Number(process.env.PORT) || 4317, home = process.env.HOME } = {}) {
  if (process.platform !== 'darwin' || !home) return command;
  const tool = '/usr/bin/sandbox-exec';
  // A sandbox cannot be nested; when already inside one, its limits still apply.
  sandboxWorks ??= spawnSync(tool, ['-p', '(version 1)(allow default)', '/usr/bin/true'], { timeout: 5000 }).status === 0;
  if (!sandboxWorks) return command;
  let root = home;
  try { root = realpathSync(home); } catch { /* use the given path */ }
  const quote = (value) => JSON.stringify(String(value));
  const profile = `(version 1)(allow default)(deny file-read* file-write* (literal ${quote(path.join(root, '.anthias', 'local-key'))}))` +
    `(deny network-outbound (remote ip ${quote(`localhost:${port}`)}))`;
  return [tool, '-p', profile, ...command];
}

async function runProjectTests(rootRealPath, { timeoutMs, signal }) {
  if (signal?.aborted) {
    return {
      ...makeSkippedTests('aborted', '요청이 취소되어 프로젝트 테스트를 중단했습니다.'),
      skipped: false,
      ok: false,
    };
  }
  const pkgCheck = await readPackageTestScript(rootRealPath);
  if (!pkgCheck.eligible) {
    return makeSkippedTests(pkgCheck.reason, pkgCheck.summary);
  }
  const startedAt = Date.now();
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const [testCmd, ...testArgs] = isolatedCommand([npmCmd, 'test']);
  const res = await runCommand(testCmd, testArgs, {
    cwd: rootRealPath,
    timeoutMs,
    signal,
    killProcessGroup: true,
  });
  const durationMs = Math.max(0, Date.now() - startedAt);
  const output = formatTestOutput(res.stdout, res.stderr, rootRealPath);

  if (res.aborted) {
    return {
      ran: true,
      skipped: false,
      ok: false,
      command: 'npm test',
      code: res.code,
      timedOut: false,
      truncated: res.truncated,
      durationMs,
      reason: 'aborted',
      summary: '프로젝트 테스트(npm test)가 취소되었습니다.',
      output,
    };
  }
  if (res.timedOut) {
    return {
      ran: true,
      skipped: false,
      ok: false,
      command: 'npm test',
      code: res.code,
      timedOut: true,
      truncated: res.truncated,
      durationMs,
      reason: 'timeout',
      summary: `프로젝트 테스트(npm test) 제한 시간(${Math.round(timeoutMs / 1000)}초)을 초과했습니다.`,
      output,
    };
  }
  if (res.error) {
    return {
      ran: true,
      skipped: false,
      ok: false,
      command: 'npm test',
      code: null,
      timedOut: false,
      truncated: res.truncated,
      durationMs,
      reason: 'error',
      summary: `프로젝트 테스트(npm test) 실행 오류: ${sanitizeMessage(res.error.message)}`,
      output,
    };
  }
  if (res.code !== 0) {
    return {
      ran: true,
      skipped: false,
      ok: false,
      command: 'npm test',
      code: res.code,
      timedOut: false,
      truncated: res.truncated,
      durationMs,
      reason: 'failed',
      summary: `프로젝트 테스트(npm test) 실패 (종료 코드 ${res.code})`,
      output,
    };
  }
  return {
    ran: true,
    skipped: false,
    ok: true,
    command: 'npm test',
    code: 0,
    timedOut: false,
    truncated: res.truncated,
    durationMs,
    reason: 'passed',
    summary: '프로젝트 테스트(npm test)를 통과했습니다.',
    output,
  };
}

export async function verifyChanges(dir, baseCommit, signal, options = {}) {
  const runTests = options?.runTests === true;
  const rawTestTimeout = Number(options?.testTimeoutMs);
  const testTimeoutMs = Number.isFinite(rawTestTimeout)
    ? Math.min(MAX_TEST_TIMEOUT_MS, Math.max(MIN_TEST_TIMEOUT_MS, Math.trunc(rawTestTimeout)))
    : DEFAULT_TEST_TIMEOUT_MS;
  const startedAt = Date.now();
  const getRemainingMs = () => TOTAL_TIMEOUT_MS - (Date.now() - startedAt);
  let checked = 0;

  if (signal?.aborted) {
    return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked: 0 };
  }

  if (typeof dir !== 'string' || dir.trim() === '' || dir.includes('\0')) {
    return { ok: false, summary: '검증 실패: 유효한 대상 디렉터리가 아닙니다.', checked: 0 };
  }

  let rootRealPath;
  try {
    const dirStat = await lstat(dir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return { ok: false, summary: '검증 실패: 대상 경로가 일반 디렉터리가 아닙니다.', checked: 0 };
    }
    rootRealPath = await realpath(dir);
  } catch {
    return { ok: false, summary: '검증 실패: 대상 디렉터리에 접근할 수 없습니다.', checked: 0 };
  }

  const hasBaseCommit = baseCommit !== undefined && baseCommit !== null && baseCommit !== '';
  if (hasBaseCommit && !isValidBaseCommit(baseCommit)) {
    return { ok: false, summary: '검증 실패: 올바르지 않은 기준 커밋 형식입니다.', checked: 0 };
  }

  const gitCheck = await runGit(['rev-parse', '--is-inside-work-tree'], {
    cwd: rootRealPath,
    timeoutMs: Math.min(CMD_TIMEOUT_MS, getRemainingMs()),
    signal,
  });
  if (gitCheck.aborted) {
    return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked: 0 };
  }
  if (gitCheck.timedOut) {
    return { ok: false, summary: '검증 실패: Git 저장소 확인 중 제한 시간을 초과했습니다.', checked: 0 };
  }
  if (gitCheck.error || gitCheck.code !== 0 || gitCheck.stdout.trim() !== 'true') {
    return { ok: false, summary: '검증 실패: 대상 디렉터리가 Git 저장소가 아닙니다.', checked: 0 };
  }

  let resolvedBase = null;
  if (hasBaseCommit) {
    const verifyRef = await runGit(
      ['rev-parse', '--verify', '--end-of-options', `${baseCommit}^{commit}`],
      {
        cwd: rootRealPath,
        timeoutMs: Math.min(CMD_TIMEOUT_MS, getRemainingMs()),
        signal,
      },
    );
    if (verifyRef.aborted) {
      return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked: 0 };
    }
    if (verifyRef.timedOut) {
      return { ok: false, summary: '검증 실패: 기준 커밋 확인 중 제한 시간을 초과했습니다.', checked: 0 };
    }
    if (verifyRef.error || verifyRef.code !== 0) {
      return { ok: false, summary: '검증 실패: 기준 커밋을 찾을 수 없습니다.', checked: 0 };
    }
    resolvedBase = verifyRef.stdout.trim();
  }

  const issues = [];
  const diffCheckArgs = resolvedBase
    ? ['diff', '--check', '--relative', resolvedBase, '--', '.']
    : ['diff', '--check', '--relative', '--', '.'];

  const diffCheckRes = await runGit(diffCheckArgs, {
    cwd: rootRealPath,
    timeoutMs: Math.min(CMD_TIMEOUT_MS, getRemainingMs()),
    signal,
  });
  if (diffCheckRes.aborted) {
    return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked: 0 };
  }
  if (diffCheckRes.timedOut) {
    return { ok: false, summary: '검증 실패: git diff --check 실행 중 제한 시간을 초과했습니다.', checked: 0 };
  }
  if (diffCheckRes.error) {
    return {
      ok: false,
      summary: `검증 실패: git diff --check 실행 오류 (${sanitizeMessage(diffCheckRes.error.message)})`,
      checked: 0,
    };
  }
  if (diffCheckRes.code !== 0) {
    const detail = sanitizeMessage(diffCheckRes.stdout || diffCheckRes.stderr || '공백 또는 충돌 마커 오류', 400);
    issues.push(`git diff --check 실패: ${detail}`);
  }

  const candidateSet = new Set();
  const collectChanged = async (args) => {
    const res = await runGit(args, {
      cwd: rootRealPath,
      timeoutMs: Math.min(CMD_TIMEOUT_MS, getRemainingMs()),
      signal,
    });
    if (res.aborted) return 'aborted';
    if (res.timedOut) return 'timedOut';
    if (res.error || res.code !== 0) return 'error';
    for (const entry of res.stdout.split('\0')) {
      if (entry) candidateSet.add(entry);
    }
    return 'ok';
  };

  const changedStatus = resolvedBase
    ? await collectChanged(['diff', '--name-only', '--relative', '-z', '--diff-filter=ACMR', resolvedBase, '--', '.'])
    : await collectChanged(['diff', '--name-only', '--relative', '-z', '--diff-filter=ACMR', '--', '.']);

  if (changedStatus === 'aborted') {
    return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked: 0 };
  }
  if (changedStatus === 'timedOut') {
    return { ok: false, summary: '검증 실패: 변경 파일 목록 조회 중 제한 시간을 초과했습니다.', checked: 0 };
  }
  if (changedStatus === 'error') {
    return { ok: false, summary: '검증 실패: 변경 파일 목록을 조회할 수 없습니다.', checked: 0 };
  }

  if (!resolvedBase) {
    const cachedStatus = await collectChanged([
      'diff',
      '--cached',
      '--name-only',
      '--relative',
      '-z',
      '--diff-filter=ACMR',
      '--',
      '.',
    ]);
    if (cachedStatus === 'aborted') {
      return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked: 0 };
    }
    if (cachedStatus === 'timedOut') {
      return { ok: false, summary: '검증 실패: 스테이징 파일 목록 조회 중 제한 시간을 초과했습니다.', checked: 0 };
    }
  }

  const untrackedStatus = await collectChanged(['ls-files', '--others', '--exclude-standard', '-z']);
  if (untrackedStatus === 'aborted') {
    return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked: 0 };
  }
  if (untrackedStatus === 'timedOut') {
    return { ok: false, summary: '검증 실패: 추적되지 않은 파일 목록 조회 중 제한 시간을 초과했습니다.', checked: 0 };
  }
  if (untrackedStatus === 'error') {
    return { ok: false, summary: '검증 실패: 추적되지 않은 파일 목록을 조회할 수 없습니다.', checked: 0 };
  }

  let hasChangedFiles = candidateSet.size > 0;
  if (!hasChangedFiles) {
    const deletedArgs = resolvedBase
      ? ['diff', '--name-only', '--relative', '-z', '--diff-filter=D', resolvedBase, '--', '.']
      : ['diff', '--name-only', '--relative', '-z', '--diff-filter=D', '--', '.'];
    const deletedRes = await runGit(deletedArgs, {
      cwd: rootRealPath,
      timeoutMs: Math.min(CMD_TIMEOUT_MS, Math.max(1, getRemainingMs())),
      signal,
    });
    if (deletedRes.aborted) {
      return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked: 0 };
    }
    if (!deletedRes.error && !deletedRes.timedOut && deletedRes.code === 0 && deletedRes.stdout.split('\0').some(Boolean)) {
      hasChangedFiles = true;
    }
    if (!hasChangedFiles && !resolvedBase) {
      const cachedDel = await runGit(['diff', '--cached', '--name-only', '--relative', '-z', '--diff-filter=D', '--', '.'], {
        cwd: rootRealPath,
        timeoutMs: Math.min(CMD_TIMEOUT_MS, Math.max(1, getRemainingMs())),
        signal,
      });
      if (cachedDel.aborted) {
        return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked: 0 };
      }
      if (!cachedDel.error && !cachedDel.timedOut && cachedDel.code === 0 && cachedDel.stdout.split('\0').some(Boolean)) {
        hasChangedFiles = true;
      }
    }
  }

  let unchecked = 0;
  const skips = {
    symlink: 0,
    secret: 0,
    outside: 0,
    tooLarge: 0,
    limitReached: false,
  };

  for (const relPath of candidateSet) {
    if (signal?.aborted) {
      return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked };
    }
    if (getRemainingMs() <= 0) {
      return { ok: false, summary: '검증 실패: 전체 검증 제한 시간을 초과했습니다.', checked };
    }

    const ext = path.extname(relPath).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.has(ext)) {
      if (UNCHECKED_CODE.has(ext)) unchecked++;
      continue;
    }

    if (isSecretPath(relPath)) {
      skips.secret += 1;
      continue;
    }

    const resolved = await resolveSafeFile(rootRealPath, relPath);
    if (resolved.status === 'symlink') {
      skips.symlink += 1;
      continue;
    }
    if (resolved.status === 'outside') {
      skips.outside += 1;
      continue;
    }
    if (resolved.status === 'too_large') {
      skips.tooLarge += 1;
      continue;
    }
    if (resolved.status !== 'ok') {
      continue;
    }

    if (checked >= MAX_FILES) {
      skips.limitReached = true;
      break;
    }

    if (ext === '.json') {
      const jsonRes = await validateJsonFile(resolved.absPath);
      if (jsonRes.skipped === 'symlink') {
        skips.symlink += 1;
        continue;
      }
      if (jsonRes.skipped === 'too_large') {
        skips.tooLarge += 1;
        continue;
      }
      if (jsonRes.skipped) continue;
      checked += 1;
      if (!jsonRes.ok && issues.length < MAX_ISSUES) {
        issues.push(`JSON 구문 오류 (${relPath}): ${jsonRes.message}`);
      }
    } else {
      const jsRes = await validateJsFile(
        resolved.absPath,
        rootRealPath,
        Math.min(CMD_TIMEOUT_MS, Math.max(1, getRemainingMs())),
        signal,
      );
      if (jsRes.aborted) {
        return { ok: false, summary: '검증 중단: 요청이 취소되었습니다.', checked };
      }
      if (jsRes.timedOut) {
        return { ok: false, summary: `검증 실패: 구문 검사 제한 시간 초과 (${relPath})`, checked };
      }
      checked += 1;
      if (!jsRes.ok && issues.length < MAX_ISSUES) {
        issues.push(`구문 오류 (${relPath}): ${jsRes.message}`);
      }
    }
  }

  const skipNotes = formatSkipNotes(skips);

  if (issues.length === 0) {
    const baseSummary =
      checked === 0
        ? `검증 통과: 검사 대상 변경 파일이 없으며 git diff --check를 통과했습니다.${skipNotes}`
        : `검증 통과: 총 ${checked}개 파일의 구문 검사 및 git diff --check를 통과했습니다.${skipNotes}`;
    const partial = skips.limitReached || (checked > 0 && unchecked > 0);
    const unverifiedSummary = partial
      ? `미검증: ${checked}개 파일만 검사했습니다.${unchecked ? ` 구문 검사를 지원하지 않는 코드 파일 ${unchecked}개는 확인하지 못했습니다.` : ''}${skipNotes}`
      : `미검증: 변경 파일이 있지만 구문 검사 대상(JS/JSON)이 없고 프로젝트 테스트도 실행되지 않았습니다.${skipNotes}`;

    if (!runTests) {
      const tests = makeSkippedTests('not_enabled', '프로젝트 테스트 미실행(선택 기능 비활성화)');
      const unverified = partial || (checked === 0 && hasChangedFiles);
      return {
        ok: true,
        ...(unverified ? { unverified: true } : {}),
        summary: truncateText(unverified ? unverifiedSummary : baseSummary, MAX_SUMMARY_CHARS),
        checked,
        syntaxOk: true,
        tests,
      };
    }

    const tests = await runProjectTests(rootRealPath, { timeoutMs: testTimeoutMs, signal });
    if (tests.reason === 'aborted') {
      return {
        ok: false,
        summary: '검증 중단: 요청이 취소되었습니다.',
        checked,
        syntaxOk: true,
        tests,
      };
    }
    if (tests.ran && !tests.ok) {
      const detail = tests.output ? `\n${tests.output}` : '';
      const failSummary = `검증 실패: ${tests.summary}${detail}`;
      return {
        ok: false,
        summary: truncateText(failSummary, MAX_SUMMARY_CHARS),
        checked,
        syntaxOk: true,
        tests,
      };
    }
    const unverified = !tests.ran && (partial || (checked === 0 && hasChangedFiles));
    const suffix = tests.ran ? ` ${tests.summary}` : ` (${tests.summary})`;
    return {
      ok: true,
      ...(unverified ? { unverified: true } : {}),
      summary: truncateText(`${unverified ? unverifiedSummary : baseSummary}${suffix}`, MAX_SUMMARY_CHARS),
      checked,
      syntaxOk: true,
      tests,
    };
  }

  const tests = makeSkippedTests(
    runTests ? 'syntax_failed' : 'not_enabled',
    runTests
      ? '구문 검증 실패로 프로젝트 테스트를 실행하지 않았습니다.'
      : '프로젝트 테스트 미실행(선택 기능 비활성화)',
  );
  const header = `검증 실패: 총 ${checked}개 파일 검사 중 ${issues.length}건의 문제가 발견되었습니다.${skipNotes}`;
  const summary = truncateText(`${header}\n- ${issues.join('\n- ')}`, MAX_SUMMARY_CHARS);
  return {
    ok: false,
    summary,
    checked,
    syntaxOk: false,
    tests,
  };
}

function qualityGrade(score) {
  if (score >= 90) return '우수';
  if (score >= 75) return '양호';
  if (score >= 60) return '보통';
  if (score >= 40) return '미흡';
  return '실패';
}

const TAG = /\[\s*(충족|미충족|미확인)\s*\]/g;
// Markdown that may precede a verdict: quote, heading, bullet, checkbox.
const LEAD = /^(?:(?:>|#{1,6}(?=\s)|[-*+•·▪●○◦–—]|\[[ xX]?\])\s*)+/;
const NUMBER = /^(?:#(\d+)|(\d+)[.:)](?=\s|$))[\s:.)·–—-]*/;
const EMPTY = '세부 내용 없음';
// "[미충족] 없음" and similar report that nothing is open; "테스트 없음" is still a finding.
const NOTHING_OPEN = /^(?:(?:새로|추가로)\s*(?:발견(?:한|된)\s*)?|추가\s*|신규\s*)?(?:(?:문제점?|항목|사항|이슈|결함)\s*(?:은|는|이|가)?\s*)?없(?:음|습니다|다)\.?$/;

// One line, one verdict. A tag inside running prose ("[미충족] 표시는 없었다고 …") is not a verdict,
// but "요구사항 1: [미충족] …", "… — [미충족]" and table rows are.
function readVerdict(raw) {
  const table = /^\|.*\|$/.test(raw);
  const line = raw.replace(/\*\*|__|`/g, '').replace(LEAD, '').trim();
  const tags = [...line.matchAll(TAG)];
  if (tags.length !== 1) return null;
  const [{ 0: tag, 1: status, index }] = tags;
  let before = line.slice(0, index).trim(), after = line.slice(index + tag.length).trim();
  if (table) {
    before = before.replace(/\|/g, ' ').trim();
    after = after.replace(/\|/g, ' ').trim();
  }
  let id = 0;
  const own = /^#?(\d+)[.:)]?$/.exec(before) || /^(?:항목|번호)?\s*#(\d+)\s*[.:)：|–—-]*$/.exec(before);
  if (own) { id = Number(own[1]); before = ''; }
  else if (before && !table && after && !/[:：|–—-]$/.test(before)) return null;
  before = before.replace(/[\s:：|–—-]+$/, '');
  if (!before) after = after.replace(/^[:：]\s*/, '');
  const number = !id && NUMBER.exec(after);
  if (number) { id = Number(number[1] || number[2]); after = after.slice(number[0].length); }
  const reason = [before, after.trim()].filter(Boolean).join(': ').slice(0, 250);
  return { status, reason, ...(id ? { id } : {}) };
}

// Limits what is shown without ever dropping an open item.
function cap(rows, limit) {
  let others = 0;
  return rows.filter((v) => v.status === '미충족' || ++others <= limit).slice(0, 300);
}

export function parseVerdicts(text) {
  const source = String(text || '').split(/\r?\n/);
  const lines = source.map((line) => line.trim());
  const rows = [];
  // Quoted code is an example, not a verdict, unless the whole answer sits in one block.
  let quoted = false;
  const fenced = lines.map((line) => { const mark = /^(?:```|~~~)/.test(line); if (mark) quoted = !quoted; return mark || quoted; });
  if (!lines.some((line, i) => !fenced[i] && readVerdict(line))) fenced.fill(false);
  // Only the tagged line becomes the reason. Note when the lines under it add another finding, so
  // the reason alone is not mistaken for the whole complaint.
  const saysMore = (from) => {
    for (let i = from, gap = false; i < lines.length; i++) {
      if (!lines[i]) { gap = true; continue; }
      if (!fenced[i] && (readVerdict(lines[i]) || /^#{1,6}\s/.test(lines[i])) || gap && !/^\s/.test(source[i])) return false;
      if (!aboutTestsOnly(lines[i].replace(LEAD, ''))) return true;
    }
    return false;
  };
  lines.forEach((line, i) => {
    const verdict = !fenced[i] && readVerdict(line);
    if (!verdict) return;
    let from = i + 1;
    if (verdict.status === '미충족' && !verdict.id) {
      if (NOTHING_OPEN.test(verdict.reason)) return;
      if (!verdict.reason) {
        // A bare tag may be a heading for the next line.
        const next = lines.slice(i + 1).find(Boolean) || '';
        const detail = readVerdict(next) ? '' : next.replace(/\*\*|`/g, '').replace(LEAD, '').trim();
        if (NOTHING_OPEN.test(detail)) return;
        if (detail) from = lines.indexOf(next, i + 1) + 1;
        verdict.reason = detail.slice(0, 250) || EMPTY;
      }
    }
    if (verdict.status === '미충족' && saysMore(from)) verdict.more = true;
    if (verdict.reason || verdict.id) rows.push(verdict);
  });
  return cap(rows, 50);
}

// Merge a numbered re-review into the earlier verdicts. An open item is released only by an
// evidenced [충족] for the same number; omissions, downgrades and conflicts keep it open.
export function mergeVerdicts(prior, text) {
  const answers = parseVerdicts(text);
  const merged = prior.map((old, i) => {
    const title = old.item || old.reason;
    const rows = answers.filter((a) => a.id === i + 1);
    const unmet = rows.filter((a) => a.status === '미충족');
    const failed = unmet[0];
    if (failed) {
      const more = unmet.some((a) => a.more || (a !== failed && !onlyUntested(a.reason))) || (!failed.reason && old.more);
      return { status: '미충족', reason: failed.reason || old.reason, item: title, ...(more ? { more: true } : {}) };
    }
    const met = rows.length > 0 && rows.every((a) => a.status === '충족' && a.reason);
    if (met) return { status: '충족', reason: rows[0].reason, item: title };
    const open = old.status === '미충족';
    return { status: open ? '미충족' : '미확인', reason: old.reason, item: title, ...(open && old.more ? { more: true } : {}) };
  });
  // Problems the reviewer found outside the numbered list are new open items.
  const extra = answers.filter((a) => a.status === '미충족' && !(a.id >= 1 && a.id <= prior.length))
    .map(({ status, reason, more }) => ({ status, reason: reason || EMPTY, ...(more ? { more } : {}) }));
  return cap([...merged, ...extra], 60);
}

const plainRows = (rows) => rows.map(({ status, reason, more }) => ({ status, reason, ...(more ? { more } : {}) }));

// Verdicts of one review step. `open` lists items still unmet when the task was resumed with a
// new instruction; a review of the new work releases them only by number.
export function stepVerdicts(step, open = []) {
  if (Array.isArray(step?.verdicts)) return step.verdicts;
  const rows = parseVerdicts(step?.text);
  if (open.length) {
    const fresh = rows.filter((v) => v.status !== '미충족' && !(v.id >= 1 && v.id <= open.length));
    return [...mergeVerdicts(open, step?.text), ...plainRows(fresh)];
  }
  // A finished review without a readable verdict confirmed nothing.
  if (!rows.length && step?.status === '완료' && String(step.text || '').trim()) {
    return [{ status: '미확인', reason: '검토 답변에서 요구사항별 판정을 찾지 못했습니다.' }];
  }
  return plainRows(rows);
}

export const openPrompt = (open) => open?.length
  ? '\n이전 검토에서 해결이 확인되지 않은 항목입니다. 새 요청과 별도로 번호마다 한 줄씩 "[충족] #번호 근거" 형식으로 다시 판정하세요. 근거가 없으면 [미충족] 또는 [미확인]으로 쓰세요.\n'+
    open.map((v, i) => '#' + (i + 1) + ' [미충족] ' + (v.item || v.reason)).join('\n') + '\n'
  : '';

export function evaluateQuality(job) {
  const status = typeof job?.status === 'string' ? job.status : '알 수 없음';
  const steps = Array.isArray(job?.steps) ? job.steps : [];
  const validation = job?.validation && typeof job.validation === 'object' ? job.validation : null;
  const tests = validation?.tests && typeof validation.tests === 'object' ? validation.tests : null;

  const devSteps = steps.filter((s) => s && s.role !== '계획' && s.role !== '검토' && s.role !== '재검토');
  const completedDevSteps = devSteps.filter((s) => s.status === '완료');
  // A lane review saw one lane before the merge, so it says nothing about the merged result.
  const reviewSteps = steps.filter((s) => s && s.lane == null && (s.role === '검토' || s.role === '재검토'));
  const completedReviewSteps = reviewSteps.filter((s) => s.status === '완료');
  const reviewRan = reviewSteps.length > 0;
  const latest = completedReviewSteps.at(-1);
  const reviewIndex = steps.lastIndexOf(latest);
  const fresh = latest && reviewIndex >= (job.portedFrom || 0) && reviewIndex > steps.lastIndexOf(completedDevSteps.at(-1));
  // Code changed after the last completed review: earlier passes are no longer proven, but an
  // open [미충족] must survive so that a failed or skipped re-review cannot unlock publishing.
  const open = Array.isArray(job?.openVerdicts) ? job.openVerdicts : [];
  const resumed = open.length > 0 && reviewIndex < (job.openFrom || 0);
  const own = stepVerdicts(latest, resumed ? [] : open);
  // The final check can finish after the last review, for example when a repair followed it.
  const verdicts = lowerUntested(!latest || resumed
    ? [...open, ...own.filter((v) => v.status !== '미충족').map((v) => ({ ...v, status: '미확인' }))]
    : fresh ? own : own.map((v) => v.status === '미충족' ? v : { ...v, status: '미확인' }), validation);
  const unmet = verdicts.filter(v=>v.status==='미충족').length;
  const unknown = verdicts.filter(v=>v.status==='미확인').length;
  const reviewOk = Boolean(fresh && !unmet && !unknown);
  const reviewIndependent = hasIndependentReview(job);

  const checkedFiles = Number.isInteger(validation?.checked) ? validation.checked : 0;
  const unverified = validation?.unverified === true;
  const syntaxOk = validation
    ? typeof validation.syntaxOk === 'boolean'
      ? validation.syntaxOk
      : validation.ok === true
    : null;
  const testsRan = tests?.ran === true;
  const testsOk = testsRan ? tests.ok === true : null;
  const testsSkipped = !testsRan;
  const testsReason = typeof tests?.reason === 'string' ? tests.reason : 'not_run';
  const repaired = validation?.repaired === true;
  const retested = validation?.retested === true;

  const checks = [];
  let score = 0;

  if (status === '완료' && completedDevSteps.length > 0) {
    score += 40;
    checks.push({
      name: '실행',
      status: 'pass',
      detail: `완료(단계 ${completedDevSteps.length}건)`,
    });
  } else if (completedDevSteps.length > 0) {
    score += 20;
    checks.push({
      name: '실행',
      status: 'partial',
      detail: `부분 완료(${status})`,
    });
  } else {
    checks.push({
      name: '실행',
      status: 'fail',
      detail: `미완료(${status})`,
    });
  }

  if (unverified) {
    checks.push({
      name: '구문·패치 검증',
      status: 'skipped',
      detail: '미검증(검사 대상 없음)',
    });
  } else if (syntaxOk === true) {
    score += 25;
    checks.push({
      name: '구문·패치 검증',
      status: 'pass',
      detail: `통과(파일 ${checkedFiles}개)`,
    });
  } else if (syntaxOk === false) {
    checks.push({
      name: '구문·패치 검증',
      status: 'fail',
      detail: '실패',
    });
  } else {
    checks.push({
      name: '구문·패치 검증',
      status: 'skipped',
      detail: '미실행',
    });
  }

  if (testsRan && testsOk === true) {
    score += 25;
    checks.push({
      name: '프로젝트 테스트',
      status: 'pass',
      detail: '통과(npm test)',
    });
  } else if (testsRan && testsOk === false) {
    checks.push({
      name: '프로젝트 테스트',
      status: 'fail',
      detail: tests?.timedOut ? '시간 초과(npm test)' : '실패(npm test)',
    });
  } else {
    const skipLabel =
      testsReason === 'no_test_script'
        ? '건너뜀(test 스크립트 없음)'
        : testsReason === 'no_package_json'
          ? '건너뜀(package.json 없음)'
          : testsReason === 'syntax_failed'
            ? '미실행(구문 검증 실패)'
            : '건너뜀(미활성화)';
    checks.push({
      name: '프로젝트 테스트',
      status: 'skipped',
      detail: skipLabel,
    });
  }

  if (verdicts.length) {
    checks.push({name:'요구사항',status:unmet?'fail':unknown?'partial':'pass',
      detail:'충족 '+(verdicts.length-unmet-unknown)+'개 · 미충족 '+unmet+'개 · 미확인 '+unknown+'개'});
  }
  if (reviewOk) {
    score += 10;
    checks.push({
      name: '상호 검토',
      status: 'pass',
      detail: reviewIndependent ? '독립 교차 검토 완료' : '교차 검토 완료',
    });
  } else if (reviewRan) {
    checks.push({
      name: '상호 검토',
      status: 'fail',
      detail: '미완료',
    });
  } else {
    checks.push({
      name: '상호 검토',
      status: 'skipped',
      detail: '미실행',
    });
  }

  if (repaired) {
    checks.push({
      name: '자동 수정',
      status: validation?.ok === true && !unverified ? 'pass' : unverified ? 'partial' : 'fail',
      detail: validation?.ok === true && !unverified ? '수정 후 재검증 통과' : unverified ? '수정 후 미검증' : '수정 후 재검증 실패',
    });
  }

  if (status === '검증 실패' || syntaxOk === false || (testsRan && testsOk === false)) {
    score = Math.min(score, syntaxOk === true ? 45 : 30);
  } else if (status === '검토 미완료') {
    score = Math.min(score, 55);
  } else if (status === '통합 보류') {
    score = Math.min(score, 35);
  } else if (status !== '완료') {
    score = Math.min(score, completedDevSteps.length > 0 ? 30 : 0);
  } else if (completedDevSteps.length === 0) {
    score = 0;
  }

  if (unmet) score = Math.min(score, 49);
  if (unknown) score = Math.min(score, 79);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const grade = qualityGrade(score);
  const parts = checks.map((c) => `${c.name} ${c.detail}`);
  const summary = truncateText(`품질 점수 ${score}/100 (${grade}) · ${parts.join(', ')}`, 400);

  return {
    score,
    grade,
    summary,
    checks,
    evidence: {
      status,
      checkedFiles,
      unverified,
      syntaxOk,
      testsRan,
      testsOk,
      testsSkipped,
      testsReason,
      verdicts,
      reviewRan,
      reviewOk,
      reviewIndependent,
      repaired,
      retested,
    },
  };
}
