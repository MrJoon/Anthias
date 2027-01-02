import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile as cpExecFile, spawn as cpSpawn } from 'node:child_process';

export const LIMITS = Object.freeze({
  maxPathLength: 512,
  maxFileBytes: 256 * 1024,
  maxTextChars: 256 * 1024,
  maxBranchNameLength: 100,
  maxBranches: 200,
  maxCommitFiles: 100,
  maxCommitMessageChars: 2000,
  maxPrTitleChars: 200,
  maxPrBodyChars: 8000,
  maxGitOutputBytes: 2 * 1024 * 1024,
  maxCommandOutputBytes: 64 * 1024,
  maxPreviewLogBytes: 16 * 1024,
  maxPreviewServers: 3,
  gitTimeoutMs: 5000,
  remoteTimeoutMs: 15000,
  previewStartTimeoutMs: 10000,
  previewStopTimeoutMs: 3000,
});

const MESSAGES = Object.freeze({
  invalidRoot: '유효한 저장소 디렉터리 경로가 아닙니다.',
  notGitRepo: 'Git 저장소 루트 디렉터리가 아닙니다.',
  invalidBody: '요청 본문은 JSON 객체여야 합니다.',
  invalidAction: '지원하지 않는 개발 도구 작업입니다.',
  unexpectedField: '허용되지 않는 요청 필드가 포함되어 있습니다.',
  invalidPathType: '파일 경로는 문자열이어야 합니다.',
  invalidPath: '허용되지 않는 경로입니다.',
  hiddenPath: '숨김 파일이나 디렉터리는 접근할 수 없습니다.',
  secretPath: '민감한 파일이나 디렉터리는 접근할 수 없습니다.',
  symlinkPath: '심볼릭 링크는 허용되지 않습니다.',
  notTracked: 'Git에서 추적 중인 일반 파일이 아닙니다.',
  notFound: '파일을 찾을 수 없습니다.',
  notRegularFile: '일반 파일만 처리할 수 있습니다.',
  fileTooLarge: '파일 크기가 허용 한도를 초과했습니다.',
  notTextFile: 'UTF-8 텍스트 파일만 처리할 수 있습니다.',
  invalidText: '파일 내용은 NUL 문자가 없는 문자열이어야 합니다.',
  invalidHash: '유효한 SHA-256 해시(64자리 소문자 16진수)가 필요합니다.',
  hashMismatch: '파일이 다른 곳에서 변경되었습니다. 최신 내용을 다시 불러온 뒤 저장하세요.',
  invalidBranchName: '허용되지 않는 브랜치 이름입니다.',
  branchExists: '이미 존재하는 브랜치 이름입니다.',
  branchNotFound: '존재하지 않는 로컬 브랜치입니다.',
  detachedHead: '분리된 HEAD 상태에서는 이 작업을 실행할 수 없습니다.',
  invalidFiles: '커밋할 추적 파일 목록은 1개 이상의 문자열 배열이어야 합니다.',
  tooManyFiles: '한 번에 커밋할 수 있는 파일 수를 초과했습니다.',
  invalidCommitMessage: '커밋 메시지는 비어 있지 않은 유효한 문자열이어야 합니다.',
  nothingToCommit: '선택한 파일에 커밋할 변경 사항이 없습니다.',
  invalidRemote: '허용되지 않는 원격 저장소 이름입니다.',
  remoteNotFound: '지정한 원격 저장소를 찾을 수 없습니다.',
  invalidBoolean: '불리언(true/false) 값이 필요합니다.',
  invalidPrTitle: 'PR 제목은 줄바꿈 없는 1~200자 문자열이어야 합니다.',
  invalidPrBody: 'PR 본문은 허용 길이 이내의 유효한 문자열이어야 합니다.',
  samePrBase: 'PR 대상 브랜치는 현재 브랜치와 달라야 합니다.',
  invalidPort: '포트 번호는 1024~65535 사이의 정수여야 합니다.',
  missingPackageJson: '프로젝트 루트에 package.json 파일이 없습니다.',
  invalidPackageJson: 'package.json을 올바르게 읽을 수 없습니다.',
  missingDevScript: 'package.json에 dev 스크립트가 정의되어 있지 않습니다.',
  previewAlreadyRunning: '이미 이 프로젝트의 개발 서버가 실행 중입니다.',
  previewLimitReached: '동시에 실행할 수 있는 개발 서버 수 한도에 도달했습니다.',
  previewTimeout: '개발 서버에서 로컬 미리보기 URL을 제한 시간 내에 확인하지 못했습니다.',
  previewStartFailed: '개발 서버 시작에 실패했습니다.',
  commandTimeout: '명령 실행 시간이 초과되었습니다.',
  commandOutputLimit: '명령 출력이 허용 크기를 초과했습니다.',
  gitFailed: 'Git 명령 실행에 실패했습니다.',
  ghFailed: 'GitHub CLI(gh) 실행에 실패했습니다.',
});

const ALLOWED_KEYS = Object.freeze({
  read: new Set(['action', 'path']),
  edit: new Set(['action', 'path', 'text', 'expectedHash']),
  'branch.create': new Set(['action', 'name', 'checkout']),
  'branch.switch': new Set(['action', 'name']),
  'git.commit': new Set(['action', 'files', 'message']),
  'git.push': new Set(['action', 'remote', 'setUpstream']),
  'git.check': new Set(['action']),
  'git.pr': new Set(['action', 'title', 'body', 'base', 'draft']),
  'preview.start': new Set(['action', 'port']),
  'preview.stop': new Set(['action']),
  'preview.status': new Set(['action']),
});

const SECRET_EXTENSIONS = new Set([
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.jks',
  '.keystore',
  '.kdbx',
  '.ppk',
  '.ovpn',
  '.der',
  '.crt',
  '.cer',
  '.gpg',
  '.asc',
  '.env',
  '.secret',
  '.secrets',
  '.tfvars',
]);

const SECRET_EXACT_NAMES = new Set([
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'htpasswd',
  'shadow',
  'master.key',
  'credentials',
  'secret',
  'secrets',
]);

const SECRET_SEGMENT_PATTERN =
  /(?:^|[._-])(secret|secrets|credential|credentials|apikey|api[-_]?key|private[-_]?key|access[-_]?key|auth[-_]?token|passwd|password)(?:[._-]|$)/i;

const SECRET_PREFIX_PATTERN = /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:\..+)?|service[-_]?account.*\.json)$/i;

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const BRANCH_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const REMOTE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ANSI_PATTERN = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;
const LOOPBACK_URL_PATTERN = /https?:\/\/(?:\[::1\]|127\.0\.0\.1|localhost)(?::\d{1,5})(?:\/[^\s"'<>`]*)?/gi;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

const previewRegistry = new Map();

let exitHookRegistered = false;

function registerExitHook() {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once('exit', () => {
    for (const entry of previewRegistry.values()) {
      if (entry.running && entry.child) {
        try {
          if (process.platform !== 'win32' && Number.isInteger(entry.child.pid) && entry.child.pid > 0) {
            process.kill(-entry.child.pid, 'SIGKILL');
          } else {
            entry.child.kill('SIGKILL');
          }
        } catch {
          try {
            entry.child.kill('SIGKILL');
          } catch {
            // ignore cleanup errors on exit
          }
        }
      }
    }
  });
}

function createDevError(message, code, status = 400, details) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  if (details !== undefined) {
    err.details = details;
  }
  return err;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertAllowedKeys(body, action) {
  const allowed = ALLOWED_KEYS[action];
  if (!allowed) {
    throw createDevError(MESSAGES.invalidAction, 'INVALID_ACTION', 400);
  }
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      throw createDevError(`${MESSAGES.unexpectedField} (${key})`, 'UNEXPECTED_FIELD', 400);
    }
  }
}

function getEffectiveLimits(deps) {
  if (!deps || !isPlainObject(deps.limits)) {
    return LIMITS;
  }
  return { ...LIMITS, ...deps.limits };
}

function defaultExecFile(cmd, args, options) {
  return new Promise((resolve, reject) => {
    cpExecFile(cmd, args, options, (err, stdout, stderr) => {
      if (err) {
        err.stdout = typeof stdout === 'string' ? stdout : String(stdout ?? '');
        err.stderr = typeof stderr === 'string' ? stderr : String(stderr ?? '');
        reject(err);
        return;
      }
      resolve({
        stdout: typeof stdout === 'string' ? stdout : String(stdout ?? ''),
        stderr: typeof stderr === 'string' ? stderr : String(stderr ?? ''),
      });
    });
  });
}

function truncateUtf8Tail(text, maxBytes) {
  if (!text) return '';
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return text;
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) {
    start++;
  }
  return buf.subarray(start).toString('utf8');
}

function truncateUtf8Head(text, maxBytes) {
  if (!text) return '';
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end--;
  }
  return buf.subarray(0, end).toString('utf8');
}

async function runCommand(cmd, args, cwd, deps, { timeoutMs, maxBuffer, extraEnv, errorMessage, errorCode }) {
  const execFn = typeof deps?.execFile === 'function' ? deps.execFile : defaultExecFile;
  const options = {
    cwd,
    shell: false,
    encoding: 'utf8',
    maxBuffer,
    timeout: timeoutMs,
    windowsHide: true,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GH_PROMPT_DISABLED: '1',
      LC_ALL: 'C',
      ...extraEnv,
    },
  };

  try {
    const res = await execFn(cmd, args, options);
    const stdout = typeof res?.stdout === 'string' ? res.stdout : '';
    const stderr = typeof res?.stderr === 'string' ? res.stderr : '';
    return { stdout, stderr };
  } catch (err) {
    if (err && (err.killed || err.signal === 'SIGTERM' || err.code === 'ETIMEDOUT')) {
      throw createDevError(MESSAGES.commandTimeout, 'COMMAND_TIMEOUT', 504);
    }
    if (err && err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw createDevError(MESSAGES.commandOutputLimit, 'OUTPUT_TOO_LARGE', 422);
    }
    const detail = truncateUtf8Head(
      [err?.stderr, err?.stdout].filter((s) => typeof s === 'string' && s.trim()).join('\n').trim(),
      1024
    );
    const wrapped = createDevError(errorMessage, errorCode, 422, detail || undefined);
    wrapped.rawStderr = typeof err?.stderr === 'string' ? err.stderr : '';
    wrapped.rawStdout = typeof err?.stdout === 'string' ? err.stdout : '';
    throw wrapped;
  }
}

// Equivalent to `git -c core.hooksPath=/dev/null -c core.fsmonitor=false`, passed via
// GIT_CONFIG_COUNT so argv stays unchanged for callers/tests that inspect it.
const GIT_SAFE_CONFIG_ENV = Object.freeze({
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'core.hooksPath',
  GIT_CONFIG_VALUE_0: '/dev/null',
  GIT_CONFIG_KEY_1: 'core.fsmonitor',
  GIT_CONFIG_VALUE_1: 'false',
});
// Commands that legitimately need the user's global identity/credential config.
const GIT_USER_CONFIG_COMMANDS = new Set(['commit', 'push', 'var']);

function gitSubcommand(args) {
  return args.find((a) => typeof a === 'string' && !a.startsWith('-')) || '';
}

async function runGit(cwd, args, deps, limits, timeoutMs = limits.gitTimeoutMs, maxBuffer = limits.maxGitOutputBytes) {
  const extraEnv = { ...GIT_SAFE_CONFIG_ENV };
  if (!GIT_USER_CONFIG_COMMANDS.has(gitSubcommand(args))) {
    extraEnv.GIT_CONFIG_NOSYSTEM = '1';
    extraEnv.GIT_CONFIG_GLOBAL = '/dev/null';
  }
  return runCommand('git', args, cwd, deps, {
    timeoutMs,
    maxBuffer,
    extraEnv,
    errorMessage: MESSAGES.gitFailed,
    errorCode: 'GIT_FAILED',
  });
}

async function runGh(cwd, args, deps, limits) {
  return runCommand('gh', args, cwd, deps, {
    timeoutMs: limits.remoteTimeoutMs,
    maxBuffer: limits.maxCommandOutputBytes,
    errorMessage: MESSAGES.ghFailed,
    errorCode: 'GH_FAILED',
  });
}

async function resolveRepoRoot(root, deps, limits) {
  if (typeof root !== 'string' || root.trim() === '' || root.includes('\0')) {
    throw createDevError(MESSAGES.invalidRoot, 'INVALID_ROOT', 400);
  }

  let realRoot;
  try {
    realRoot = fs.realpathSync(root);
    const stat = fs.statSync(realRoot);
    if (!stat.isDirectory()) {
      throw createDevError(MESSAGES.invalidRoot, 'INVALID_ROOT', 400);
    }
  } catch (err) {
    if (err?.code === 'INVALID_ROOT') throw err;
    throw createDevError(MESSAGES.invalidRoot, 'INVALID_ROOT', 400);
  }

  let inside;
  let topLevel;
  try {
    inside = (await runGit(realRoot, ['rev-parse', '--is-inside-work-tree'], deps, limits)).stdout.trim();
    topLevel = (await runGit(realRoot, ['rev-parse', '--show-toplevel'], deps, limits)).stdout.trim();
  } catch {
    throw createDevError(MESSAGES.notGitRepo, 'NOT_GIT_REPO', 400);
  }

  if (inside !== 'true' || !topLevel) {
    throw createDevError(MESSAGES.notGitRepo, 'NOT_GIT_REPO', 400);
  }

  let realTopLevel;
  try {
    realTopLevel = fs.realpathSync(topLevel);
  } catch {
    throw createDevError(MESSAGES.notGitRepo, 'NOT_GIT_REPO', 400);
  }

  if (realTopLevel !== realRoot) {
    throw createDevError(MESSAGES.notGitRepo, 'NOT_GIT_REPO', 400);
  }

  return realRoot;
}

function isInsideRoot(realRoot, targetPath) {
  const rel = path.relative(realRoot, targetPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return false;
  }
  const prefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  return targetPath.startsWith(prefix);
}

function isHiddenSegment(segment) {
  return segment.startsWith('.');
}

function isSecretSegment(segment) {
  const lower = segment.toLowerCase();
  if (SECRET_EXACT_NAMES.has(lower)) {
    return true;
  }
  if (SECRET_PREFIX_PATTERN.test(lower)) {
    return true;
  }
  if (SECRET_SEGMENT_PATTERN.test(lower)) {
    return true;
  }
  const ext = path.extname(lower);
  if (ext && SECRET_EXTENSIONS.has(ext)) {
    return true;
  }
  return false;
}

function parseAndValidateRelativePath(rawPath, limits) {
  if (typeof rawPath !== 'string') {
    throw createDevError(MESSAGES.invalidPathType, 'INVALID_PATH_TYPE', 400);
  }
  if (
    rawPath.length === 0 ||
    rawPath.length > limits.maxPathLength ||
    rawPath.includes('\0') ||
    rawPath.includes('\\') ||
    rawPath.startsWith('/') ||
    path.isAbsolute(rawPath) ||
    /^[a-zA-Z]:/.test(rawPath)
  ) {
    throw createDevError(MESSAGES.invalidPath, 'INVALID_PATH', 400);
  }

  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw createDevError(MESSAGES.invalidPath, 'INVALID_PATH', 400);
    }
    if (isHiddenSegment(seg)) {
      throw createDevError(MESSAGES.hiddenPath, 'HIDDEN_PATH', 400);
    }
    if (isSecretSegment(seg)) {
      throw createDevError(MESSAGES.secretPath, 'SECRET_PATH', 400);
    }
  }

  return segments;
}

function assertNoSymlinkPath(realRoot, segments, { allowMissingLeaf = false } = {}) {
  let current = realRoot;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isLast = i === segments.length - 1;
    current = path.join(current, seg);
    if (!isInsideRoot(realRoot, current)) {
      throw createDevError(MESSAGES.invalidPath, 'INVALID_PATH', 400);
    }
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      if (isLast && allowMissingLeaf && err?.code === 'ENOENT') {
        return { fullPath: current, exists: false };
      }
      throw createDevError(MESSAGES.notFound, 'NOT_FOUND', 404);
    }
    if (stat.isSymbolicLink()) {
      throw createDevError(MESSAGES.symlinkPath, 'SYMLINK_PATH', 400);
    }
    if (!isLast && !stat.isDirectory()) {
      throw createDevError(MESSAGES.invalidPath, 'INVALID_PATH', 400);
    }
  }

  let resolved;
  try {
    resolved = fs.realpathSync(current);
  } catch {
    throw createDevError(MESSAGES.notFound, 'NOT_FOUND', 404);
  }

  if (!isInsideRoot(realRoot, resolved) || resolved !== current) {
    throw createDevError(MESSAGES.invalidPath, 'INVALID_PATH', 400);
  }

  return { fullPath: current, exists: true };
}

function parseLsFilesStage(output) {
  const entries = new Map();
  if (!output) return entries;
  const records = output.split('\0');
  for (const record of records) {
    if (!record) continue;
    const tabIdx = record.indexOf('\t');
    if (tabIdx === -1) continue;
    const meta = record.slice(0, tabIdx);
    const filePath = record.slice(tabIdx + 1);
    const mode = meta.slice(0, 6);
    if (!entries.has(filePath)) {
      entries.set(filePath, mode);
    }
  }
  return entries;
}

function isRegularGitMode(mode) {
  return mode === '100644' || mode === '100755';
}

async function assertTrackedRegularFiles(realRoot, relPaths, deps, limits) {
  const { stdout } = await runGit(
    realRoot,
    ['--literal-pathspecs', 'ls-files', '-z', '--stage', '--', ...relPaths],
    deps,
    limits
  );
  const tracked = parseLsFilesStage(stdout);
  for (const relPath of relPaths) {
    const mode = tracked.get(relPath);
    if (!mode) {
      throw createDevError(`${MESSAGES.notTracked} (${relPath})`, 'NOT_TRACKED', 400);
    }
    if (mode === '120000') {
      throw createDevError(MESSAGES.symlinkPath, 'SYMLINK_PATH', 400);
    }
    if (!isRegularGitMode(mode)) {
      throw createDevError(`${MESSAGES.notTracked} (${relPath})`, 'NOT_TRACKED', 400);
    }
  }
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function readBoundedTextFileWithMeta(fullPath, limits) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  let fd;
  try {
    fd = fs.openSync(fullPath, flags);
  } catch (err) {
    if (err && (err.code === 'ELOOP' || err.code === 'EMLINK')) {
      throw createDevError(MESSAGES.symlinkPath, 'SYMLINK_PATH', 400);
    }
    throw createDevError(MESSAGES.notFound, 'NOT_FOUND', 404);
  }

  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      throw createDevError(MESSAGES.notRegularFile, 'NOT_REGULAR_FILE', 400);
    }
    if (stat.size > limits.maxFileBytes) {
      throw createDevError(MESSAGES.fileTooLarge, 'FILE_TOO_LARGE', 400);
    }

    const chunks = [];
    let totalBytes = 0;
    const chunkSize = Math.min(64 * 1024, limits.maxFileBytes + 1);
    const buffer = Buffer.allocUnsafe(chunkSize);

    while (true) {
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > limits.maxFileBytes) {
        throw createDevError(MESSAGES.fileTooLarge, 'FILE_TOO_LARGE', 400);
      }
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }

    const data = Buffer.concat(chunks, totalBytes);
    if (data.includes(0)) {
      throw createDevError(MESSAGES.notTextFile, 'NOT_TEXT_FILE', 400);
    }

    let text;
    try {
      text = utf8Decoder.decode(data);
    } catch {
      throw createDevError(MESSAGES.notTextFile, 'NOT_TEXT_FILE', 400);
    }

    if (text.length > limits.maxTextChars) {
      throw createDevError(MESSAGES.fileTooLarge, 'FILE_TOO_LARGE', 400);
    }

    return {
      text,
      bytes: data.length,
      hash: sha256Hex(data),
      stat,
    };
  } finally {
    fs.closeSync(fd);
  }
}

function writeAtomicNoSymlink(realRoot, segments, fullPath, origStat, newBuffer) {
  const parentDir = path.dirname(fullPath);
  const parentSegments = segments.slice(0, -1);
  if (parentSegments.length > 0) {
    assertNoSymlinkPath(realRoot, parentSegments);
  }

  const realParent = fs.realpathSync(parentDir);
  if (realParent !== parentDir) {
    throw createDevError(MESSAGES.invalidPath, 'INVALID_PATH', 400);
  }
  if (parentDir !== realRoot && !isInsideRoot(realRoot, realParent)) {
    throw createDevError(MESSAGES.invalidPath, 'INVALID_PATH', 400);
  }

  const tmpName = `.anthias-edit-${process.pid}-${crypto.randomBytes(8).toString('hex')}.tmp`;
  const tmpPath = path.join(parentDir, tmpName);
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW ?? 0);
  const mode = (origStat.mode & 0o777) || 0o644;

  let fd;
  try {
    fd = fs.openSync(tmpPath, flags, mode);
    let offset = 0;
    while (offset < newBuffer.length) {
      const written = fs.writeSync(fd, newBuffer, offset, newBuffer.length - offset);
      offset += written;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;

    const currentStat = fs.lstatSync(fullPath);
    if (currentStat.isSymbolicLink()) {
      throw createDevError(MESSAGES.symlinkPath, 'SYMLINK_PATH', 400);
    }
    if (!currentStat.isFile() || currentStat.ino !== origStat.ino || currentStat.dev !== origStat.dev) {
      throw createDevError(MESSAGES.hashMismatch, 'HASH_MISMATCH', 409);
    }

    fs.renameSync(tmpPath, fullPath);
  } catch (err) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function validateBranchNameSyntax(name, limits) {
  if (typeof name !== 'string') {
    throw createDevError(MESSAGES.invalidBranchName, 'INVALID_BRANCH_NAME', 400);
  }
  if (
    name.length === 0 ||
    name.length > limits.maxBranchNameLength ||
    !BRANCH_NAME_PATTERN.test(name) ||
    name === 'HEAD' ||
    name.startsWith('-') ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.startsWith('.') ||
    name.endsWith('.') ||
    name.includes('..') ||
    name.includes('//') ||
    name.includes('@{') ||
    name.includes('/.') ||
    name.includes('./') ||
    name.endsWith('.lock') ||
    name.includes('.lock/')
  ) {
    throw createDevError(MESSAGES.invalidBranchName, 'INVALID_BRANCH_NAME', 400);
  }
}

async function validateBranchName(realRoot, name, deps, limits) {
  validateBranchNameSyntax(name, limits);
  try {
    await runGit(realRoot, ['check-ref-format', '--branch', name], deps, limits);
  } catch {
    throw createDevError(MESSAGES.invalidBranchName, 'INVALID_BRANCH_NAME', 400);
  }
}

async function getCurrentBranchOrThrow(realRoot, deps, limits) {
  try {
    const { stdout } = await runGit(realRoot, ['symbolic-ref', '--short', 'HEAD'], deps, limits);
    const branch = stdout.trim();
    if (!branch) {
      throw createDevError(MESSAGES.detachedHead, 'DETACHED_HEAD', 409);
    }
    return branch;
  } catch (err) {
    if (err?.code === 'DETACHED_HEAD') throw err;
    throw createDevError(MESSAGES.detachedHead, 'DETACHED_HEAD', 409);
  }
}

async function getCurrentBranchDisplay(realRoot, deps, limits) {
  try {
    const { stdout } = await runGit(realRoot, ['symbolic-ref', '--short', 'HEAD'], deps, limits);
    return stdout.trim();
  } catch {
    return '';
  }
}

async function listLocalBranches(realRoot, deps, limits) {
  const { stdout } = await runGit(
    realRoot,
    ['for-each-ref', '--format=%(refname:short)', 'refs/heads'],
    deps,
    limits
  );
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, limits.maxBranches);
}

async function localBranchExists(realRoot, name, deps, limits) {
  try {
    await runGit(realRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`], deps, limits);
    return true;
  } catch {
    return false;
  }
}

async function handleRead(realRoot, body, deps, limits) {
  const segments = parseAndValidateRelativePath(body.path, limits);
  const normalizedRel = segments.join('/');
  await assertTrackedRegularFiles(realRoot, [normalizedRel], deps, limits);
  const { fullPath } = assertNoSymlinkPath(realRoot, segments);
  const { text, hash, bytes } = readBoundedTextFileWithMeta(fullPath, limits);

  return {
    ok: true,
    action: 'read',
    path: normalizedRel,
    text,
    hash,
    bytes,
  };
}

async function handleEdit(realRoot, body, deps, limits) {
  const segments = parseAndValidateRelativePath(body.path, limits);
  const normalizedRel = segments.join('/');

  if (typeof body.text !== 'string' || body.text.includes('\0')) {
    throw createDevError(MESSAGES.invalidText, 'INVALID_TEXT', 400);
  }
  if (body.text.length > limits.maxTextChars) {
    throw createDevError(MESSAGES.fileTooLarge, 'FILE_TOO_LARGE', 400);
  }
  const newBuffer = Buffer.from(body.text, 'utf8');
  if (newBuffer.length > limits.maxFileBytes) {
    throw createDevError(MESSAGES.fileTooLarge, 'FILE_TOO_LARGE', 400);
  }

  if (typeof body.expectedHash !== 'string' || !SHA256_HEX_PATTERN.test(body.expectedHash)) {
    throw createDevError(MESSAGES.invalidHash, 'INVALID_HASH', 400);
  }

  await assertTrackedRegularFiles(realRoot, [normalizedRel], deps, limits);
  const { fullPath } = assertNoSymlinkPath(realRoot, segments);
  const current = readBoundedTextFileWithMeta(fullPath, limits);

  const expectedBuf = Buffer.from(body.expectedHash, 'hex');
  const currentBuf = Buffer.from(current.hash, 'hex');
  if (expectedBuf.length !== currentBuf.length || !crypto.timingSafeEqual(expectedBuf, currentBuf)) {
    throw createDevError(MESSAGES.hashMismatch, 'HASH_MISMATCH', 409, {
      currentHash: current.hash,
    });
  }

  const newHash = sha256Hex(newBuffer);
  if (newHash === current.hash) {
    return {
      ok: true,
      action: 'edit',
      path: normalizedRel,
      hash: newHash,
      bytes: newBuffer.length,
      changed: false,
    };
  }

  writeAtomicNoSymlink(realRoot, segments, fullPath, current.stat, newBuffer);

  return {
    ok: true,
    action: 'edit',
    path: normalizedRel,
    hash: newHash,
    bytes: newBuffer.length,
    changed: true,
  };
}

async function handleBranchCreate(realRoot, body, deps, limits) {
  const checkout = body.checkout === undefined ? true : body.checkout;
  if (typeof checkout !== 'boolean') {
    throw createDevError(MESSAGES.invalidBoolean, 'INVALID_BOOLEAN', 400);
  }

  await validateBranchName(realRoot, body.name, deps, limits);
  if (await localBranchExists(realRoot, body.name, deps, limits)) {
    throw createDevError(MESSAGES.branchExists, 'BRANCH_EXISTS', 409);
  }

  if (checkout) {
    await runGit(realRoot, ['switch', '-c', body.name], deps, limits);
  } else {
    await runGit(realRoot, ['branch', '--', body.name], deps, limits);
  }

  const [branch, branches] = await Promise.all([
    getCurrentBranchDisplay(realRoot, deps, limits),
    listLocalBranches(realRoot, deps, limits),
  ]);

  return {
    ok: true,
    action: 'branch.create',
    name: body.name,
    branch,
    branches,
    checkedOut: checkout,
  };
}

async function handleBranchSwitch(realRoot, body, deps, limits) {
  await validateBranchName(realRoot, body.name, deps, limits);
  if (!(await localBranchExists(realRoot, body.name, deps, limits))) {
    throw createDevError(MESSAGES.branchNotFound, 'BRANCH_NOT_FOUND', 404);
  }

  await runGit(realRoot, ['switch', body.name], deps, limits);

  const [branch, branches] = await Promise.all([
    getCurrentBranchDisplay(realRoot, deps, limits),
    listLocalBranches(realRoot, deps, limits),
  ]);

  return {
    ok: true,
    action: 'branch.switch',
    name: body.name,
    branch,
    branches,
  };
}

async function handleGitCommit(realRoot, body, deps, limits) {
  if (!Array.isArray(body.files) || body.files.length === 0) {
    throw createDevError(MESSAGES.invalidFiles, 'INVALID_FILES', 400);
  }
  if (body.files.length > limits.maxCommitFiles) {
    throw createDevError(MESSAGES.tooManyFiles, 'TOO_MANY_FILES', 400);
  }

  if (typeof body.message !== 'string' || body.message.includes('\0')) {
    throw createDevError(MESSAGES.invalidCommitMessage, 'INVALID_COMMIT_MESSAGE', 400);
  }
  const message = body.message.trim();
  if (message.length === 0 || message.length > limits.maxCommitMessageChars) {
    throw createDevError(MESSAGES.invalidCommitMessage, 'INVALID_COMMIT_MESSAGE', 400);
  }

  const normalizedSet = new Set();
  const parsedList = [];
  for (const rawFile of body.files) {
    const segments = parseAndValidateRelativePath(rawFile, limits);
    const normalized = segments.join('/');
    if (!normalizedSet.has(normalized)) {
      normalizedSet.add(normalized);
      parsedList.push({ normalized, segments });
    }
  }
  const normalizedFiles = parsedList.map((item) => item.normalized);

  const branch = await getCurrentBranchOrThrow(realRoot, deps, limits);
  await assertTrackedRegularFiles(realRoot, normalizedFiles, deps, limits);

  for (const item of parsedList) {
    const checked = assertNoSymlinkPath(realRoot, item.segments, { allowMissingLeaf: true });
    if (checked.exists) {
      const stat = fs.lstatSync(checked.fullPath);
      if (!stat.isFile()) {
        throw createDevError(MESSAGES.notRegularFile, 'NOT_REGULAR_FILE', 400);
      }
    }
  }

  try {
    await runGit(
      realRoot,
      ['--literal-pathspecs', 'commit', '--only', '-m', message, '--', ...normalizedFiles],
      deps,
      limits
    );
  } catch (err) {
    const combined = `${err?.rawStdout || ''}\n${err?.rawStderr || ''}\n${err?.details || ''}`;
    if (/nothing to commit|no changes added to commit|nothing added to commit/i.test(combined)) {
      throw createDevError(MESSAGES.nothingToCommit, 'NOTHING_TO_COMMIT', 409);
    }
    throw err;
  }

  const [shortRes, fullRes] = await Promise.all([
    runGit(realRoot, ['rev-parse', '--short', 'HEAD'], deps, limits),
    runGit(realRoot, ['rev-parse', 'HEAD'], deps, limits),
  ]);

  return {
    ok: true,
    action: 'git.commit',
    branch,
    commit: shortRes.stdout.trim(),
    fullCommit: fullRes.stdout.trim(),
    files: normalizedFiles,
    message,
  };
}

async function handleGitPush(realRoot, body, deps, limits) {
  const remote = body.remote === undefined ? 'origin' : body.remote;
  if (typeof remote !== 'string' || !REMOTE_NAME_PATTERN.test(remote) || remote.startsWith('-')) {
    throw createDevError(MESSAGES.invalidRemote, 'INVALID_REMOTE', 400);
  }

  const setUpstream = body.setUpstream === undefined ? false : body.setUpstream;
  if (typeof setUpstream !== 'boolean') {
    throw createDevError(MESSAGES.invalidBoolean, 'INVALID_BOOLEAN', 400);
  }

  const branch = await getCurrentBranchOrThrow(realRoot, deps, limits);
  validateBranchNameSyntax(branch, limits);

  try {
    await runGit(realRoot, ['remote', 'get-url', '--', remote], deps, limits);
  } catch {
    throw createDevError(MESSAGES.remoteNotFound, 'REMOTE_NOT_FOUND', 404);
  }

  const refspec = `refs/heads/${branch}:refs/heads/${branch}`;
  const args = ['push'];
  if (setUpstream) {
    args.push('-u');
  }
  args.push('--', remote, refspec);

  const res = await runGit(
    realRoot,
    args,
    deps,
    limits,
    limits.remoteTimeoutMs,
    limits.maxCommandOutputBytes
  );
  const output = truncateUtf8Head(
    [res.stdout, res.stderr].filter(Boolean).join('\n').trim(),
    limits.maxCommandOutputBytes
  );

  return {
    ok: true,
    action: 'git.push',
    remote,
    branch,
    setUpstream,
    output,
  };
}

function extractHttpsUrl(text) {
  if (!text) return null;
  const matches = text.match(/https:\/\/[^\s"'<>`]+/g);
  if (!matches) return null;
  for (const raw of matches) {
    const cleaned = raw.replace(/[),.;]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
        return parsed.toString();
      }
    } catch {
      // ignore invalid URL candidates
    }
  }
  return null;
}

async function handleGitPr(realRoot, body, deps, limits) {
  if (
    typeof body.title !== 'string' ||
    body.title.includes('\0') ||
    body.title.includes('\r') ||
    body.title.includes('\n')
  ) {
    throw createDevError(MESSAGES.invalidPrTitle, 'INVALID_PR_TITLE', 400);
  }
  const title = body.title.trim();
  if (title.length === 0 || title.length > limits.maxPrTitleChars) {
    throw createDevError(MESSAGES.invalidPrTitle, 'INVALID_PR_TITLE', 400);
  }

  const prBody = body.body === undefined ? '' : body.body;
  if (typeof prBody !== 'string' || prBody.includes('\0') || prBody.length > limits.maxPrBodyChars) {
    throw createDevError(MESSAGES.invalidPrBody, 'INVALID_PR_BODY', 400);
  }

  const draft = body.draft === undefined ? false : body.draft;
  if (typeof draft !== 'boolean') {
    throw createDevError(MESSAGES.invalidBoolean, 'INVALID_BOOLEAN', 400);
  }

  const branch = await getCurrentBranchOrThrow(realRoot, deps, limits);
  validateBranchNameSyntax(branch, limits);

  let base = '';
  if (body.base !== undefined && body.base !== '') {
    await validateBranchName(realRoot, body.base, deps, limits);
    if (body.base === branch) {
      throw createDevError(MESSAGES.samePrBase, 'SAME_PR_BASE', 400);
    }
    base = body.base;
  }

  const args = ['pr', 'create', '--title', title, '--body', prBody, '--head', branch];
  if (base) {
    args.push('--base', base);
  }
  if (draft) {
    args.push('--draft');
  }

  const res = await runGh(realRoot, args, deps, limits);
  const combined = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
  const output = truncateUtf8Head(combined, limits.maxCommandOutputBytes);
  const url = extractHttpsUrl(res.stdout) || extractHttpsUrl(res.stderr);

  return {
    ok: true,
    action: 'git.pr',
    branch,
    base,
    title,
    draft,
    url,
    output,
  };
}

function extractExplicitLoopbackUrl(rawText) {
  if (!rawText) return null;
  const clean = rawText.replace(ANSI_PATTERN, '');
  const matches = clean.match(LOOPBACK_URL_PATTERN);
  if (!matches) return null;

  for (const raw of matches) {
    const cleaned = raw.replace(/[),.;]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        continue;
      }
      if (parsed.username || parsed.password) {
        continue;
      }
      if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
        continue;
      }
      const portMatch = /^https?:\/\/(?:\[::1\]|127\.0\.0\.1|localhost):(\d{1,5})(?:\/|$|\?|#)/i.exec(cleaned);
      if (!portMatch) {
        continue;
      }
      const portNum = Number(portMatch[1]);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        continue;
      }
      return parsed.toString();
    } catch {
      // ignore invalid URL candidates
    }
  }
  return null;
}

function assertHasDevScript(realRoot, limits) {
  let pkgCheck;
  try {
    pkgCheck = assertNoSymlinkPath(realRoot, ['package.json']);
  } catch (err) {
    if (err?.code === 'NOT_FOUND') {
      throw createDevError(MESSAGES.missingPackageJson, 'MISSING_PACKAGE_JSON', 400);
    }
    throw err;
  }

  const { text } = readBoundedTextFileWithMeta(pkgCheck.fullPath, limits);
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    throw createDevError(MESSAGES.invalidPackageJson, 'INVALID_PACKAGE_JSON', 400);
  }

  if (
    !isPlainObject(pkg) ||
    !isPlainObject(pkg.scripts) ||
    typeof pkg.scripts.dev !== 'string' ||
    !pkg.scripts.dev.trim()
  ) {
    throw createDevError(MESSAGES.missingDevScript, 'MISSING_DEV_SCRIPT', 400);
  }
}

function terminateChildProcess(child, detached, timeoutMs) {
  return new Promise((resolve) => {
    // child.killed only means a signal was delivered, not that the process exited.
    if (!child || child.exitCode !== null || child.signalCode != null) {
      resolve();
      return;
    }

    let done = false;
    let killTimer = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (killTimer !== null) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      resolve();
    };

    const sendSignal = (sig) => {
      if (detached && process.platform !== 'win32' && Number.isInteger(child.pid) && child.pid > 0) {
        try {
          process.kill(-child.pid, sig);
          return;
        } catch {
          // fallback to direct child.kill
        }
      }
      try {
        child.kill(sig);
      } catch {
        // ignore if already exited
      }
    };

    child.once('close', finish);
    child.once('exit', finish);

    sendSignal('SIGTERM');

    if (!done) {
      killTimer = setTimeout(() => {
        sendSignal('SIGKILL');
        finish();
      }, timeoutMs);
      if (typeof killTimer.unref === 'function') {
        killTimer.unref();
      }
    }
  });
}

async function handlePreviewStart(realRoot, body, deps, limits) {
  let port;
  if (body.port !== undefined) {
    if (!Number.isInteger(body.port) || body.port < 1024 || body.port > 65535) {
      throw createDevError(MESSAGES.invalidPort, 'INVALID_PORT', 400);
    }
    port = body.port;
  }

  const existing = previewRegistry.get(realRoot);
  if (existing && existing.running) {
    if (!deps?.previewOwned) existing.usedByUser = true;
    throw createDevError(MESSAGES.previewAlreadyRunning, 'PREVIEW_ALREADY_RUNNING', 409, {
      url: existing.url,
    });
  }

  let activeCount = 0;
  for (const entry of previewRegistry.values()) {
    if (entry.running) activeCount++;
  }
  if (activeCount >= limits.maxPreviewServers) {
    throw createDevError(MESSAGES.previewLimitReached, 'PREVIEW_LIMIT_REACHED', 409);
  }

  assertHasDevScript(realRoot, limits);
  registerExitHook();

  const spawnFn = typeof deps?.spawn === 'function' ? deps.spawn : cpSpawn;
  const useDetached = typeof deps?.spawn !== 'function' && process.platform !== 'win32';
  const childEnv = {
    ...Object.fromEntries(['PATH','HOME','USER','LANG','TMPDIR','SHELL'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])),
    HOST: '127.0.0.1',
    BROWSER: 'none',
    CI: '1',
  };
  if (port !== undefined) {
    childEnv.PORT = String(port);
  }

  const child = spawnFn('npm', ['run', 'dev'], {
    cwd: realRoot,
    shell: false,
    detached: useDetached,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: childEnv,
  });

  const startedAt = Date.now();
  let logBuffer = '';
  let scanWindow = '';

  const appendLog = (chunk) => {
    const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    logBuffer = truncateUtf8Tail(logBuffer + str, limits.maxPreviewLogBytes);
    scanWindow = truncateUtf8Tail(scanWindow + str, 4096);
    return scanWindow;
  };

  const entry = {
    child,
    url: null,
    pid: Number.isInteger(child?.pid) ? child.pid : null,
    startedAt,
    running: true,
    usedByUser: !deps?.previewOwned,
    exitCode: null,
    getLogs: () => logBuffer,
    stop: async (stopTimeoutMs) => {
      await terminateChildProcess(child, useDetached, stopTimeoutMs);
      entry.running = false;
    },
  };

  previewRegistry.set(realRoot, entry);

  const detectedUrl = await new Promise((resolve, reject) => {
    let settled = false;
    let startTimer = null;

    const cleanupStartupListeners = () => {
      if (startTimer !== null) {
        clearTimeout(startTimer);
        startTimer = null;
      }
      child.off?.('error', onError);
      // Keep a persistent listener: a later 'error' with no listener would crash the server.
      child.on?.('error', onLateError);
    };

    const onLateError = () => {
      entry.running = false;
    };

    const fail = async (err) => {
      if (settled) return;
      settled = true;
      cleanupStartupListeners();
      entry.running = false;
      if (previewRegistry.get(realRoot) === entry) previewRegistry.delete(realRoot);
      await terminateChildProcess(child, useDetached, limits.previewStopTimeoutMs);
      reject(err);
    };

    const succeed = (url) => {
      if (settled) return;
      settled = true;
      cleanupStartupListeners();
      entry.url = url;
      resolve(url);
    };

    const onChunk = (chunk) => {
      const windowText = appendLog(chunk);
      if (!settled) {
        const found = extractExplicitLoopbackUrl(windowText);
        if (found) {
          succeed(found);
        }
      }
    };

    const onError = () => {
      void fail(createDevError(MESSAGES.previewStartFailed, 'PREVIEW_START_FAILED', 422, logBuffer || undefined));
    };

    const onClose = (code) => {
      entry.running = false;
      entry.exitCode = typeof code === 'number' ? code : null;
      if (!settled) {
        void fail(createDevError(MESSAGES.previewStartFailed, 'PREVIEW_START_FAILED', 422, logBuffer || undefined));
      }
    };

    child.stdout?.on('data', onChunk);
    child.stderr?.on('data', onChunk);
    child.once('error', onError);
    child.once('close', onClose);
    child.once('exit', (code) => {
      entry.running = false;
      if (entry.exitCode === null && typeof code === 'number') {
        entry.exitCode = code;
      }
    });

    if (!settled) {
      startTimer = setTimeout(() => {
        void fail(createDevError(MESSAGES.previewTimeout, 'PREVIEW_TIMEOUT', 504, logBuffer || undefined));
      }, limits.previewStartTimeoutMs);
      if (typeof startTimer.unref === 'function') {
        startTimer.unref();
      }
    }
  });

  return {
    ok: true,
    action: 'preview.start',
    running: true,
    url: detectedUrl,
    pid: entry.pid,
    startedAt: entry.startedAt,
    logs: entry.getLogs(),
  };
}

async function handlePreviewStop(realRoot, deps, limits) {
  const entry = previewRegistry.get(realRoot);
  if (!entry) {
    return {
      ok: true,
      action: 'preview.stop',
      running: false,
      stopped: false,
      url: null,
      logs: '',
    };
  }
  if (deps?.ifUnused && entry.running && entry.usedByUser) {
    return {
      ok: true,
      action: 'preview.stop',
      running: true,
      stopped: false,
      url: entry.url,
      logs: entry.getLogs(),
    };
  }

  const wasRunning = entry.running;
  await entry.stop(limits.previewStopTimeoutMs);
  const logs = entry.getLogs();
  // A newer preview may have been registered while we awaited stop().
  if (previewRegistry.get(realRoot) === entry) previewRegistry.delete(realRoot);

  return {
    ok: true,
    action: 'preview.stop',
    running: false,
    stopped: wasRunning,
    url: null,
    logs,
  };
}

function handlePreviewStatus(realRoot) {
  const entry = previewRegistry.get(realRoot);
  if (!entry) {
    return {
      ok: true,
      action: 'preview.status',
      running: false,
      url: null,
      pid: null,
      startedAt: null,
      exitCode: null,
      logs: '',
    };
  }

  return {
    ok: true,
    action: 'preview.status',
    running: entry.running,
    url: entry.url,
    pid: entry.pid,
    startedAt: entry.startedAt,
    exitCode: entry.exitCode,
    logs: entry.getLogs(),
  };
}

export async function stopAllPreviews(timeoutMs = LIMITS.previewStopTimeoutMs) {
  const entries = Array.from(previewRegistry.entries());
  for (const [rootKey, entry] of entries) {
    await entry.stop(timeoutMs);
    if (previewRegistry.get(rootKey) === entry) previewRegistry.delete(rootKey);
  }
}

export async function devAction(root, body, deps = {}) {
  if (!isPlainObject(body)) {
    throw createDevError(MESSAGES.invalidBody, 'INVALID_BODY', 400);
  }
  if (typeof body.action !== 'string' || !Object.hasOwn(ALLOWED_KEYS, body.action)) {
    throw createDevError(MESSAGES.invalidAction, 'INVALID_ACTION', 400);
  }

  assertAllowedKeys(body, body.action);

  const limits = getEffectiveLimits(deps);
  const realRoot = await resolveRepoRoot(root, deps, limits);

  switch (body.action) {
    case 'read':
      return handleRead(realRoot, body, deps, limits);
    case 'edit':
      return handleEdit(realRoot, body, deps, limits);
    case 'branch.create':
      return handleBranchCreate(realRoot, body, deps, limits);
    case 'branch.switch':
      return handleBranchSwitch(realRoot, body, deps, limits);
    case 'git.commit':
      return handleGitCommit(realRoot, body, deps, limits);
    case 'git.push':
      return handleGitPush(realRoot, body, deps, limits);
    case 'git.check': {
      const branch = await getCurrentBranchOrThrow(realRoot, deps, limits);
      const result = await runGh(realRoot, ['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef,viewerPermission'], deps, limits);
      const repo = JSON.parse(result.stdout);
      const user = await runGh(realRoot, ['api', 'user', '--jq', '.login'], deps, limits);
      const author = await runGit(realRoot, ['var', 'GIT_AUTHOR_IDENT'], deps, limits);
      return {
        ok: true, action: 'git.check', branch,
        repository: repo.nameWithOwner, base: repo.defaultBranchRef?.name || '',
        permission: repo.viewerPermission, login: user.stdout.trim(),
        author: author.stdout.split('<')[0].trim(),
      };
    }
    case 'git.pr':
      return handleGitPr(realRoot, body, deps, limits);
    case 'preview.start':
      return handlePreviewStart(realRoot, body, deps, limits);
    case 'preview.stop':
      return handlePreviewStop(realRoot, deps, limits);
    case 'preview.status':
      return handlePreviewStatus(realRoot);
    default:
      throw createDevError(MESSAGES.invalidAction, 'INVALID_ACTION', 400);
  }
}
