import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const LIMITS = Object.freeze({
  maxFiles: 1000,
  maxFileBytes: 256 * 1024,
  maxTextChars: 256 * 1024,
  maxBranches: 200,
  maxChanges: 200,
  maxStatusLineLength: 512,
  maxGitOutputBytes: 2 * 1024 * 1024,
  gitTimeoutMs: 5000,
});

const MESSAGES = Object.freeze({
  invalidRoot: '유효한 저장소 디렉터리 경로가 아닙니다.',
  notGitRepo: 'Git 저장소가 아닙니다.',
  invalidPathType: '파일 경로는 문자열이어야 합니다.',
  invalidPath: '허용되지 않는 경로입니다.',
  hiddenPath: '숨김 파일이나 디렉터리는 접근할 수 없습니다.',
  secretPath: '민감한 파일이나 디렉터리는 접근할 수 없습니다.',
  symlinkPath: '심볼릭 링크는 허용되지 않습니다.',
  notTracked: 'Git에서 추적 중인 일반 파일이 아닙니다.',
  notFound: '파일을 찾을 수 없습니다.',
  notRegularFile: '일반 파일만 읽을 수 있습니다.',
  fileTooLarge: '파일 크기가 허용 한도를 초과했습니다.',
  notTextFile: '텍스트 파일만 읽을 수 있습니다.',
  gitFailed: 'Git 명령 실행에 실패했습니다.',
  detachedHead: '분리된 HEAD',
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

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

// Minimal environment: user/system git config can carry command hooks
// (fsmonitor, filters, credential helpers), so neither is loaded here.
function gitEnv() {
  const env = {
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    LC_ALL: 'C',
  };
  for (const key of ['PATH', 'HOME', 'LANG', 'TMPDIR', 'SYSTEMROOT']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function runGit(cwd, args) {
  try {
    return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
      cwd,
      shell: false,
      encoding: 'utf8',
      maxBuffer: LIMITS.maxGitOutputBytes,
      timeout: LIMITS.gitTimeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: gitEnv(),
    });
  } catch {
    throw new Error(MESSAGES.gitFailed);
  }
}

function resolveRepoRoot(root) {
  if (typeof root !== 'string' || root.trim() === '' || root.includes('\0')) {
    throw new Error(MESSAGES.invalidRoot);
  }

  let realRoot;
  try {
    realRoot = fs.realpathSync(root);
    const stat = fs.statSync(realRoot);
    if (!stat.isDirectory()) {
      throw new Error(MESSAGES.invalidRoot);
    }
  } catch {
    throw new Error(MESSAGES.invalidRoot);
  }

  let inside;
  try {
    inside = runGit(realRoot, ['rev-parse', '--is-inside-work-tree']).trim();
  } catch {
    throw new Error(MESSAGES.notGitRepo);
  }

  if (inside !== 'true') {
    throw new Error(MESSAGES.notGitRepo);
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

function parseAndValidateRelativePath(rawPath) {
  if (typeof rawPath !== 'string') {
    throw new TypeError(MESSAGES.invalidPathType);
  }
  if (
    rawPath.length === 0 ||
    rawPath.includes('\0') ||
    rawPath.includes('\\') ||
    rawPath.startsWith('/') ||
    path.isAbsolute(rawPath) ||
    /^[a-zA-Z]:/.test(rawPath)
  ) {
    throw new Error(MESSAGES.invalidPath);
  }

  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new Error(MESSAGES.invalidPath);
    }
    if (isHiddenSegment(seg)) {
      throw new Error(MESSAGES.hiddenPath);
    }
    if (isSecretSegment(seg)) {
      throw new Error(MESSAGES.secretPath);
    }
  }

  return segments;
}

function assertNoSymlinkPath(realRoot, segments) {
  let current = realRoot;
  for (let i = 0; i < segments.length; i++) {
    current = path.join(current, segments[i]);
    if (!isInsideRoot(realRoot, current)) {
      throw new Error(MESSAGES.invalidPath);
    }
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      throw new Error(MESSAGES.notFound);
    }
    if (stat.isSymbolicLink()) {
      throw new Error(MESSAGES.symlinkPath);
    }
    const isLeaf = i === segments.length - 1;
    // Intermediate segments must be directories; the leaf must be a regular file
    // or directory so FIFOs, sockets and device nodes can never be opened.
    if (isLeaf ? !(stat.isFile() || stat.isDirectory()) : !stat.isDirectory()) {
      throw new Error(MESSAGES.notRegularFile);
    }
  }

  let resolved;
  try {
    resolved = fs.realpathSync(current);
  } catch {
    throw new Error(MESSAGES.notFound);
  }

  if (!isInsideRoot(realRoot, resolved) || resolved !== current) {
    throw new Error(MESSAGES.invalidPath);
  }

  return current;
}

function isSafeListFile(realRoot, relPath, dirCache) {
  let segments;
  try {
    segments = parseAndValidateRelativePath(relPath);
  } catch {
    return false;
  }

  let current = realRoot;
  for (let i = 0; i < segments.length; i++) {
    current = path.join(current, segments[i]);
    if (!isInsideRoot(realRoot, current)) {
      return false;
    }

    const isLast = i === segments.length - 1;
    if (!isLast && dirCache.has(current)) {
      if (!dirCache.get(current)) {
        return false;
      }
      continue;
    }

    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      if (!isLast) dirCache.set(current, false);
      return false;
    }

    if (stat.isSymbolicLink()) {
      if (!isLast) dirCache.set(current, false);
      return false;
    }

    if (isLast) {
      if (!stat.isFile()) {
        return false;
      }
    } else {
      const ok = stat.isDirectory();
      dirCache.set(current, ok);
      if (!ok) return false;
    }
  }

  try {
    const resolved = fs.realpathSync(current);
    return isInsideRoot(realRoot, resolved) && resolved === current;
  } catch {
    return false;
  }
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

function readBoundedTextFile(fullPath) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  let fd;
  try {
    fd = fs.openSync(fullPath, flags);
  } catch (err) {
    if (err && (err.code === 'ELOOP' || err.code === 'EMLINK')) {
      throw new Error(MESSAGES.symlinkPath);
    }
    throw new Error(MESSAGES.notFound);
  }

  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error(MESSAGES.notRegularFile);
    }
    if (stat.size > LIMITS.maxFileBytes) {
      throw new Error(MESSAGES.fileTooLarge);
    }

    const chunks = [];
    let totalBytes = 0;
    const chunkSize = Math.min(64 * 1024, LIMITS.maxFileBytes + 1);
    const buffer = Buffer.allocUnsafe(chunkSize);

    while (true) {
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > LIMITS.maxFileBytes) {
        throw new Error(MESSAGES.fileTooLarge);
      }
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }

    const data = Buffer.concat(chunks, totalBytes);
    if (data.includes(0)) {
      throw new Error(MESSAGES.notTextFile);
    }

    let text;
    try {
      text = utf8Decoder.decode(data);
    } catch {
      throw new Error(MESSAGES.notTextFile);
    }

    if (text.length > LIMITS.maxTextChars) {
      throw new Error(MESSAGES.fileTooLarge);
    }

    return text;
  } finally {
    fs.closeSync(fd);
  }
}

function isSafeStatusPath(rawPath) {
  const cleaned = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  if (!cleaned) return false;
  try {
    parseAndValidateRelativePath(cleaned);
    return true;
  } catch {
    return false;
  }
}

export function browse(root, reqPath = '') {
  const realRoot = resolveRepoRoot(root);

  if (reqPath === undefined || reqPath === null || reqPath === '') {
    const output = runGit(realRoot, ['--literal-pathspecs', 'ls-files', '-z', '--stage']);
    const tracked = parseLsFilesStage(output);
    const dirCache = new Map();
    const files = [];

    for (const [relPath, mode] of tracked.entries()) {
      if (!isRegularGitMode(mode)) continue;
      if (!isSafeListFile(realRoot, relPath, dirCache)) continue;
      files.push(relPath);
    }

    files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (files.length > LIMITS.maxFiles) {
      files.length = LIMITS.maxFiles;
    }

    return { files };
  }

  const segments = parseAndValidateRelativePath(reqPath);
  const normalizedRel = segments.join('/');

  const trackedOutput = runGit(realRoot, [
    '--literal-pathspecs',
    'ls-files',
    '-z',
    '--stage',
    '--',
    normalizedRel,
  ]);
  const tracked = parseLsFilesStage(trackedOutput);
  const mode = tracked.get(normalizedRel);

  if (!mode) {
    throw new Error(MESSAGES.notTracked);
  }
  if (mode === '120000') {
    throw new Error(MESSAGES.symlinkPath);
  }
  if (!isRegularGitMode(mode)) {
    throw new Error(MESSAGES.notTracked);
  }

  const fullPath = assertNoSymlinkPath(realRoot, segments);
  const text = readBoundedTextFile(fullPath);

  return { path: normalizedRel, text };
}

export function repoInfo(root) {
  const realRoot = resolveRepoRoot(root);

  let branch = '';
  try {
    branch = runGit(realRoot, ['symbolic-ref', '--short', 'HEAD']).trim();
  } catch {
    try {
      const shortSha = runGit(realRoot, ['rev-parse', '--short', 'HEAD']).trim();
      branch = shortSha ? `${MESSAGES.detachedHead} (${shortSha})` : MESSAGES.detachedHead;
    } catch {
      branch = MESSAGES.detachedHead;
    }
  }

  const branchesRaw = runGit(realRoot, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  const branches = branchesRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, LIMITS.maxBranches);

  const statusRaw = runGit(realRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const tokens = statusRaw.split('\0');
  const changes = [];

  for (let i = 0; i < tokens.length && changes.length < LIMITS.maxChanges; i++) {
    const entry = tokens[i];
    if (!entry || entry.length < 4) continue;

    const xy = entry.slice(0, 2);
    const filePath = entry.slice(3);
    let line;

    if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
      const origPath = tokens[++i] ?? '';
      if (!isSafeStatusPath(filePath) || !isSafeStatusPath(origPath)) {
        continue;
      }
      line = `${xy} ${origPath} -> ${filePath}`;
    } else {
      if (!isSafeStatusPath(filePath)) {
        continue;
      }
      line = `${xy} ${filePath}`;
    }

    if (line.length > LIMITS.maxStatusLineLength) {
      line = line.slice(0, LIMITS.maxStatusLineLength);
    }
    changes.push(line);
  }

  return { branch, branches, changes };
}
