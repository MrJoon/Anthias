import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_CHARS = 3500;
const MAX_CACHE_ENTRIES = 32;
const MAX_INDEXED_FILES = 20000;
const MAX_SYMBOL_INDEX_FILES = 350;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_SYMBOLS_PER_FILE = 12;
const MAX_DEPS_PER_FILE = 16;
const MAX_PROJECT_DECISIONS = 40;
const MAX_ANALYSIS_ENTRIES = 20;
const GIT_TIMEOUT_MS = 3000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;

const indexCache = new Map();
const projectDecisionCache = new Map();
const analysisCache = new Map();

const CODE_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.jsx',
  '.tsx',
  '.py',
  '.go',
  '.rs',
]);

const SKIP_INDEX_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'vendor',
  '.next',
  '.nuxt',
  'out',
  'target',
  '__pycache__',
]);

const SECRET_EXTS = new Set([
  '.pem',
  '.key',
  '.p8',
  '.p12',
  '.pfx',
  '.jks',
  '.keystore',
  '.kdbx',
  '.secret',
  '.secrets',
  '.credentials',
  '.gpg',
  '.asc',
  '.ovpn',
  '.tfvars',
]);

const SECRET_DIRS = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.docker', 'secrets']);

const SECRET_BASENAME_RE =
  /^(?:\.env(?:\..+)?|\.envrc|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|\.(?:npmrc|netrc|pypirc|htpasswd|pgpass|dockercfg|git-credentials|terraformrc)|master\.key|kubeconfig|credentials\.json|secrets?\.(?:json|ya?ml|toml|ini|txt|js|ts|env)|service[-_]?account.*\.json)$/i;

const SECRET_SEGMENT_RE =
  /(?:^|[._-])(?:secret|secrets|credential|credentials|apikey|api_key|api-key|private[-_]?key|service[-_]?account|auth[-_]?token|access[-_]?token|refresh[-_]?token|client[-_]?secret|passwd|password)(?:[._-]|$)/i;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'your',
  'have',
  'will',
  'when',
  'where',
  'what',
  'only',
  'using',
  'make',
  'code',
  'file',
  'files',
  'fix',
  'add',
  'update',
  'change',
  'please',
  '파일',
  '코드',
  '작업',
  '수정',
  '추가',
  '변경',
  '확인',
  '요청',
  '해줘',
  '해주세요',
  '관련',
  '부분',
  '기능',
  '처리',
  '구현',
]);

const DECISION_RE =
  /(?:결정|확정|채택|유지|금지|제외|원칙|정책|규칙|표준|통일|전환|대신|불가|필수|고정|사용하지\s*않|쓰지\s*않|없이|기반으로|로\s*통일|하기로|으로\s*제한|<=|>=|\b(?:decid(?:e|ed|ing)|decision|adopt(?:ed)?|policy|rule|standard|convention|always|never|must|avoid|instead\s+of|no\s+external|no\s+shell|esm|readonly|immutable)\b)/i;

const ANALYSIS_INTENT_RE =
  /(?:분석|조사|구조|파악|검토|리뷰|진단|요약|설명|탐색|점검|아키텍처|의존성|\b(?:analy[sz](?:e|is)|inspect|review|audit|explain|investigate|summary|summarize|overview|architecture|structure|trace)\b)/i;

const CHANGE_INTENT_RE =
  /(?:변경|수정|리뷰|검토|버그|오류|테스트|회귀|차이|diff|patch|review|bug|fix|change|changed|regression|refactor)/i;

const VALID_IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]{1,60}$/;
const IDENT_STOP_WORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'new',
  'default',
  'function',
  'class',
  'const',
  'let',
  'var',
  'import',
  'export',
  'from',
  'async',
  'await',
  'true',
  'false',
  'null',
  'undefined',
]);

function setBounded(map, key, value, maxSize) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
  map.set(key, value);
}

function isSecretPath(filePath) {
  if (typeof filePath !== 'string' || !filePath) return true;
  const normalized = filePath.replaceAll('\\', '/');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return true;

  for (let i = 0; i < segments.length - 1; i++) {
    const segLower = segments[i].toLowerCase();
    if (SECRET_DIRS.has(segLower)) return true;
  }

  const base = segments[segments.length - 1];
  if (SECRET_BASENAME_RE.test(base)) return true;

  const dotIdx = base.lastIndexOf('.');
  if (dotIdx > 0) {
    const ext = base.slice(dotIdx).toLowerCase();
    if (SECRET_EXTS.has(ext)) return true;
  }

  for (const seg of segments) {
    if (SECRET_SEGMENT_RE.test(seg)) return true;
  }

  return false;
}

function redactSecrets(text) {
  if (typeof text !== 'string' || !text) return '';
  return text
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      '[민감정보 제외]',
    )
    .replace(
      /\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
      '[민감정보 제외]',
    )
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]{12,}=*/gi, '$1 [민감정보 제외]')
    .replace(
      /\b([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+):([^@\s/]+)@/gi,
      '$1:[민감정보 제외]@',
    )
    .replace(
      /\b(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key)\s*[:=]\s*(['"]?)[^\s,'";]{4,}\2/gi,
      '$1=[민감정보 제외]',
    );
}

function cleanText(value, maxLen = 140) {
  if (typeof value !== 'string') return '';
  const collapsed = redactSecrets(value).replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function normalizeKey(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function tokenize(text) {
  if (typeof text !== 'string' || !text) return [];
  const expanded = text.replace(/([\p{Ll}\p{N}])([\p{Lu}])/gu, '$1 $2');
  const matches = expanded.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!matches) return [];
  const seen = new Set();
  const tokens = [];
  for (const raw of matches) {
    if (raw.length < 2 || STOP_WORDS.has(raw)) continue;
    if (!seen.has(raw)) {
      seen.add(raw);
      tokens.push(raw);
      if (tokens.length >= 40) break;
    }
  }
  return tokens;
}

function tokenSimilarity(a, b) {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let intersect = 0;
  for (const t of ta) {
    if (tb.has(t)) intersect++;
  }
  const union = ta.size + tb.size - intersect;
  return union === 0 ? 0 : intersect / union;
}

// Runs inside agent-written checkouts: disable hooks/fsmonitor and system/global config.
function runGit(dir, args) {
  const env = { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  for (const key of ['PATH', 'HOME', 'LANG', 'TMPDIR', 'SYSTEMROOT']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd: dir,
    encoding: 'utf8',
    shell: false,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
    env,
  });
}

function getProjectKey(resolvedDir) {
  let canonical = resolvedDir;
  try {
    const commonDir = runGit(resolvedDir, ['rev-parse', '--git-common-dir']).trim();
    if (commonDir) {
      canonical = path.resolve(resolvedDir, commonDir);
    }
  } catch {
    try {
      const top = runGit(resolvedDir, ['rev-parse', '--show-toplevel']).trim();
      if (top) canonical = path.resolve(top);
    } catch {
      canonical = resolvedDir;
    }
  }
  try {
    canonical = fs.realpathSync(canonical);
  } catch {
    // Keep resolved path when realpath is unavailable
  }
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24);
}

function isTempPath(resolvedDir) {
  try {
    const tmpRoot = fs.realpathSync(os.tmpdir());
    const target = fs.existsSync(resolvedDir) ? fs.realpathSync(resolvedDir) : resolvedDir;
    return target === tmpRoot || target.startsWith(tmpRoot + path.sep);
  } catch {
    const tmpDir = os.tmpdir();
    return resolvedDir === tmpDir || resolvedDir.startsWith(tmpDir + path.sep);
  }
}

function resolveStorePath(resolvedDir, projectKey, options) {
  let baseDir = '';
  if (typeof options?.storeDir === 'string' && options.storeDir.trim()) {
    baseDir = path.resolve(options.storeDir.trim());
  } else if (
    typeof process.env.ANTHIAS_MEMORY_DIR === 'string' &&
    process.env.ANTHIAS_MEMORY_DIR.trim()
  ) {
    baseDir = path.resolve(process.env.ANTHIAS_MEMORY_DIR.trim());
  } else if (!isTempPath(resolvedDir)) {
    baseDir = path.join(os.homedir(), '.anthias', 'memory');
  }
  if (!baseDir) return null;
  return path.join(baseDir, `${projectKey}.json`);
}

function loadPersistedDecisions(storePath) {
  if (!storePath) return [];
  try {
    if (!fs.existsSync(storePath)) return [];
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.decisions)) return [];
    const out = [];
    for (const item of parsed.decisions) {
      if (typeof item !== 'string') continue;
      const cleaned = cleanText(item, 110);
      if (cleaned && cleaned.length >= 4) out.push(cleaned);
      if (out.length >= MAX_PROJECT_DECISIONS) break;
    }
    return out;
  } catch {
    return [];
  }
}

function savePersistedDecisions(storePath, decisions) {
  if (!storePath || !Array.isArray(decisions)) return;
  try {
    const dir = path.dirname(storePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const sanitized = decisions
      .map((d) => cleanText(d, 110))
      .filter((d) => d && d.length >= 4)
      .slice(0, MAX_PROJECT_DECISIONS);
    const payload = JSON.stringify({ version: 1, updatedAt: Date.now(), decisions: sanitized });
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, storePath);
  } catch {
    // Fallback gracefully to in-memory cache when disk is read-only or sandboxed
  }
}

function getFileExt(filePath) {
  const slash = filePath.lastIndexOf('/');
  const base = slash === -1 ? filePath : filePath.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

function shouldIndexCodeFile(filePath) {
  if (isSecretPath(filePath)) return false;
  const ext = getFileExt(filePath);
  if (!CODE_EXTS.has(ext)) return false;
  if (filePath.endsWith('.min.js') || filePath.endsWith('.d.ts')) return false;
  const parts = filePath.split('/');
  for (let i = 0; i < parts.length - 1; i++) {
    if (SKIP_INDEX_DIRS.has(parts[i].toLowerCase())) return false;
  }
  return true;
}

function addSymbol(list, seen, raw) {
  if (list.length >= MAX_SYMBOLS_PER_FILE) return;
  if (typeof raw !== 'string') return;
  const name = raw.trim();
  if (!VALID_IDENT_RE.test(name) || IDENT_STOP_WORDS.has(name) || seen.has(name)) return;
  seen.add(name);
  list.push(name);
}

function stripBlockComments(source, ext) {
  if (ext === '.py') return source;
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function resolveImportSpecifier(fromFile, spec, ext, filesSet) {
  if (typeof spec !== 'string' || !spec) return null;
  const fromDir = path.posix.dirname(fromFile);

  if (ext === '.py') {
    let baseRel = '';
    if (spec.startsWith('.')) {
      const m = spec.match(/^(\.+)(.*)$/);
      if (!m) return null;
      const dots = m[1].length;
      const rest = m[2].replaceAll('.', '/');
      let dir = fromDir === '.' ? '' : fromDir;
      for (let i = 1; i < dots; i++) {
        dir = dir ? path.posix.dirname(dir) : '';
        if (dir === '.') dir = '';
      }
      baseRel = dir ? (rest ? path.posix.join(dir, rest) : dir) : rest;
    } else {
      baseRel = spec.replaceAll('.', '/');
    }
    const candidates = [`${baseRel}.py`, path.posix.join(baseRel, '__init__.py')];
    for (const c of candidates) {
      const norm = path.posix.normalize(c);
      if (norm !== fromFile && !isSecretPath(norm) && filesSet.has(norm)) return norm;
    }
    return null;
  }

  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;
  const joined = path.posix.normalize(path.posix.join(fromDir === '.' ? '' : fromDir, spec));
  if (joined.startsWith('../') || joined === '..') return null;

  const candidates = [
    joined,
    `${joined}.js`,
    `${joined}.mjs`,
    `${joined}.cjs`,
    `${joined}.ts`,
    `${joined}.mts`,
    `${joined}.tsx`,
    `${joined}.jsx`,
    `${joined}/index.js`,
    `${joined}/index.mjs`,
    `${joined}/index.ts`,
    `${joined}/index.tsx`,
  ];

  if (joined.endsWith('.js')) {
    const stem = joined.slice(0, -3);
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.jsx`);
  }

  for (const c of candidates) {
    if (c !== fromFile && !isSecretPath(c) && filesSet.has(c)) return c;
  }
  return null;
}

function extractSymbolsAndDeps(source, filePath, filesSet) {
  const ext = getFileExt(filePath);
  const cleaned = stripBlockComments(source, ext);
  const symbols = [];
  const seenSymbols = new Set();
  const deps = [];
  const seenDeps = new Set();

  const addDep = (spec) => {
    if (deps.length >= MAX_DEPS_PER_FILE) return;
    const resolved = resolveImportSpecifier(filePath, spec, ext, filesSet);
    if (resolved && !seenDeps.has(resolved)) {
      seenDeps.add(resolved);
      deps.push(resolved);
    }
  };

  if (ext === '.py') {
    const lines = cleaned.split('\n');
    for (const rawLine of lines) {
      const line = rawLine.replace(/#.*$/, '');
      let m = line.match(/^(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(/);
      if (m && !m[1].startsWith('__')) addSymbol(symbols, seenSymbols, m[1]);
      m = line.match(/^class\s+([A-Za-z_][\w]*)\b/);
      if (m) addSymbol(symbols, seenSymbols, m[1]);
      m = line.match(/^\s*from\s+(\.{1,3}[\w.]*|[\w.]+)\s+import\b/);
      if (m) addDep(m[1]);
      m = line.match(/^\s*import\s+([\w.]+)/);
      if (m) addDep(m[1]);
    }
    return { symbols, deps };
  }

  if (ext === '.go') {
    const lines = cleaned.split('\n');
    for (const rawLine of lines) {
      const line = rawLine.replace(/\/\/.*$/, '');
      let m = line.match(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)\s*\(/);
      if (m) addSymbol(symbols, seenSymbols, m[1]);
      m = line.match(/^type\s+([A-Za-z_][\w]*)\b/);
      if (m) addSymbol(symbols, seenSymbols, m[1]);
    }
    return { symbols, deps };
  }

  if (ext === '.rs') {
    const lines = cleaned.split('\n');
    for (const rawLine of lines) {
      const line = rawLine.replace(/\/\/.*$/, '');
      const m = line.match(
        /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|type)\s+([A-Za-z_][\w]*)\b/,
      );
      if (m) addSymbol(symbols, seenSymbols, m[1]);
    }
    return { symbols, deps };
  }

  const exportDeclRe =
    /\bexport\s+(?:default\s+)?(?:(?:async\s+)?function\s*\*?|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
  for (const m of cleaned.matchAll(exportDeclRe)) {
    addSymbol(symbols, seenSymbols, m[1]);
  }

  const exportListRe = /\bexport\s*\{([^}]{1,300})\}/g;
  for (const m of cleaned.matchAll(exportListRe)) {
    const items = m[1].split(',');
    for (const item of items) {
      const parts = item.trim().split(/\s+as\s+/);
      addSymbol(symbols, seenSymbols, parts[parts.length - 1]);
    }
  }

  const cjsExportRe = /\bexports\.([A-Za-z_$][\w$]*)\s*=/g;
  for (const m of cleaned.matchAll(cjsExportRe)) {
    addSymbol(symbols, seenSymbols, m[1]);
  }

  const topLevelLines = cleaned.split('\n');
  for (const rawLine of topLevelLines) {
    const line = rawLine.replace(/(?:^|\s)\/\/.*$/, '');
    const m = line.match(/^(?:async\s+)?(?:function\s*\*?|class)\s+([A-Za-z_$][\w$]*)\b/);
    if (m) addSymbol(symbols, seenSymbols, m[1]);
  }

  const importExportFromRe =
    /(?:^|[\s;])(?:import|export)\s+(?:[^'"\n;]*?\s+from\s+)?['"]([^'"\n]+)['"]/g;
  for (const m of cleaned.matchAll(importExportFromRe)) {
    addDep(m[1]);
  }

  const dynamicImportRe = /\b(?:require|import)\(\s*['"]([^'"\n]+)['"]\s*\)/g;
  for (const m of cleaned.matchAll(dynamicImportRe)) {
    addDep(m[1]);
  }

  return { symbols, deps };
}

function buildCodeIndex(resolvedDir, files, filesSet) {
  const codeFiles = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (shouldIndexCodeFile(f)) {
      codeFiles.push(f);
    }
  }

  if (codeFiles.length > MAX_SYMBOL_INDEX_FILES) {
    codeFiles.sort((a, b) => {
      const aTest = /(?:^|\/|\.)(?:test|spec)\b/i.test(a) ? 1 : 0;
      const bTest = /(?:^|\/|\.)(?:test|spec)\b/i.test(b) ? 1 : 0;
      if (aTest !== bTest) return aTest - bTest;
      const aDepth = a.split('/').length;
      const bDepth = b.split('/').length;
      return aDepth - bDepth || a.localeCompare(b);
    });
  }

  const toIndex = codeFiles.slice(0, MAX_SYMBOL_INDEX_FILES);
  const fileMeta = new Map();
  const importers = new Map();
  const symbolIndex = new Map();
  let totalSymbols = 0;
  let totalEdges = 0;

  let realRoot = null;
  try {
    realRoot = fs.realpathSync(resolvedDir);
  } catch {
    realRoot = null;
  }

  for (let i = 0; i < toIndex.length; i++) {
    const relPath = toIndex[i];
    const absPath = path.join(resolvedDir, relPath);
    let source = '';
    try {
      const st = fs.lstatSync(absPath);
      if (!st.isFile() || st.isSymbolicLink() || st.size === 0 || st.size > MAX_FILE_BYTES) continue;
      // A symlinked parent directory could still point outside the repository.
      if (!realRoot) continue;
      const realFile = fs.realpathSync(absPath);
      const rel = path.relative(realRoot, realFile);
      if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) continue;
      source = fs.readFileSync(absPath, 'utf8');
    } catch {
      continue;
    }

    const { symbols, deps } = extractSymbolsAndDeps(source, relPath, filesSet);
    if (symbols.length === 0 && deps.length === 0) continue;

    fileMeta.set(relPath, { symbols, deps });
    totalSymbols += symbols.length;
    totalEdges += deps.length;

    for (const sym of symbols) {
      const exactKey = sym.toLowerCase();
      if (!symbolIndex.has(exactKey)) symbolIndex.set(exactKey, new Set());
      symbolIndex.get(exactKey).add(relPath);

      for (const tok of tokenize(sym)) {
        if (!symbolIndex.has(tok)) symbolIndex.set(tok, new Set());
        symbolIndex.get(tok).add(relPath);
      }
    }

    for (const dep of deps) {
      if (!importers.has(dep)) importers.set(dep, []);
      const list = importers.get(dep);
      if (list.length < MAX_DEPS_PER_FILE) {
        list.push(relPath);
      }
    }
  }

  return {
    fileMeta,
    importers,
    symbolIndex,
    indexedCount: fileMeta.size,
    totalSymbols,
    totalEdges,
  };
}

function getRecentCommitChanged(resolvedDir, filesSet) {
  const recent = [];
  const seen = new Set();
  try {
    const out = runGit(resolvedDir, [
      '-c',
      'core.quotePath=false',
      'diff',
      '--name-only',
      '--no-renames',
      'HEAD~1',
      'HEAD',
    ]);
    for (const line of out.split('\n')) {
      const p = line.trim();
      if (!p || seen.has(p) || isSecretPath(p) || !filesSet.has(p)) continue;
      seen.add(p);
      recent.push(p);
      if (recent.length >= 30) break;
    }
  } catch {
    // Single-commit repo or unavailable history
  }
  return recent;
}

function buildDirSummary(files) {
  if (files.length === 0) return '';
  const counts = new Map();
  for (const file of files) {
    const slash = file.indexOf('/');
    const top = slash === -1 ? '루트' : `${file.slice(0, slash)}/`;
    counts.set(top, (counts.get(top) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const topParts = sorted.slice(0, 8).map(([name, count]) => `${name}(${count})`);
  if (sorted.length > 8) {
    topParts.push(`외 ${sorted.length - 8}개`);
  }
  return `총 ${files.length}개 파일 | ${topParts.join(', ')}`;
}

function getRepoIndex(dir) {
  if (typeof dir !== 'string' || !dir.trim()) return null;
  let resolvedDir;
  try {
    resolvedDir = path.resolve(dir);
  } catch {
    return null;
  }

  let head = '';
  try {
    head = runGit(resolvedDir, ['rev-parse', 'HEAD']).trim();
  } catch {
    head = '';
  }

  if (head) {
    const cached = indexCache.get(resolvedDir);
    if (cached && cached.head === head) {
      return cached;
    }
  }

  let rawOutput;
  try {
    rawOutput = runGit(resolvedDir, ['-c', 'core.quotePath=false', 'ls-files', '-z']);
  } catch {
    return null;
  }

  const allPaths = rawOutput.split('\0');
  const files = [];
  const filesSet = new Set();
  for (let i = 0; i < allPaths.length; i++) {
    const p = allPaths[i];
    if (!p || isSecretPath(p) || filesSet.has(p)) continue;
    files.push(p);
    filesSet.add(p);
    if (files.length >= MAX_INDEXED_FILES) break;
  }

  const codeIndex = buildCodeIndex(resolvedDir, files, filesSet);
  const recentChanged = head ? getRecentCommitChanged(resolvedDir, filesSet) : [];
  const projectKey = getProjectKey(resolvedDir);

  const entry = {
    dir: resolvedDir,
    projectKey,
    head,
    files,
    filesSet,
    codeIndex,
    recentChanged,
    summary: buildDirSummary(files),
  };

  if (head) {
    setBounded(indexCache, resolvedDir, entry, MAX_CACHE_ENTRIES);
  }

  return entry;
}

function parseNumstatOutput(raw, filesSet) {
  const map = new Map();
  if (!raw) return map;
  for (const line of raw.split('\n')) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const added = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0;
    const deleted = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0;
    const filePath = parts.slice(2).join('\t').trim();
    if (!filePath || isSecretPath(filePath) || !filesSet.has(filePath)) continue;
    const stat = parts[0] === '-' && parts[1] === '-' ? '바이너리' : `+${added}/-${deleted}`;
    map.set(filePath, { added, deleted, churn: added + deleted, stat });
  }
  return map;
}

function getChangedFiles(repo, options) {
  const working = new Map();
  const baseDiff = new Map();
  const recentSet = new Set(repo?.recentChanged || []);

  if (!repo || !repo.head) {
    return { working, baseDiff, recentSet, entries: [] };
  }

  try {
    const raw = runGit(repo.dir, [
      '-c',
      'core.quotePath=false',
      'diff',
      '--numstat',
      '--no-renames',
      'HEAD',
    ]);
    for (const [file, info] of parseNumstatOutput(raw, repo.filesSet)) {
      working.set(file, info);
    }
  } catch {
    // Ignore diff errors on unusual git states
  }

  const baseCommit = typeof options?.baseCommit === 'string' ? options.baseCommit.trim() : '';
  if (/^[0-9a-f]{7,64}$/i.test(baseCommit) && baseCommit !== repo.head) {
    try {
      const raw = runGit(repo.dir, [
        '-c',
        'core.quotePath=false',
        'diff',
        '--numstat',
        '--no-renames',
        baseCommit,
        'HEAD',
      ]);
      for (const [file, info] of parseNumstatOutput(raw, repo.filesSet)) {
        if (!working.has(file)) {
          baseDiff.set(file, info);
        }
      }
    } catch {
      // Ignore invalid or unreachable baseCommit
    }
  }

  const entries = [];
  for (const [file, info] of working) {
    entries.push({ file, kind: '수정 중', stat: info.stat, churn: info.churn, priority: 3 });
  }
  for (const [file, info] of baseDiff) {
    entries.push({ file, kind: '기준 대비 변경', stat: info.stat, churn: info.churn, priority: 2 });
  }
  for (const file of recentSet) {
    if (!working.has(file) && !baseDiff.has(file)) {
      entries.push({ file, kind: '최근 커밋', stat: '', churn: 0, priority: 1 });
    }
  }

  return { working, baseDiff, recentSet, entries };
}

function rankRelevantPaths(repo, prompt, changedInfo, limit = 25) {
  const files = repo?.files;
  if (!Array.isArray(files) || files.length === 0) return [];
  const promptText = typeof prompt === 'string' ? prompt : '';
  const queryTokens = tokenize(promptText);
  const lowerPrompt = promptText.toLowerCase();
  const hasChangeIntent = CHANGE_INTENT_RE.test(promptText);

  const symbolIndex = repo.codeIndex?.symbolIndex;
  const fileMeta = repo.codeIndex?.fileMeta;
  const importers = repo.codeIndex?.importers;
  const working = changedInfo?.working || new Map();
  const baseDiff = changedInfo?.baseDiff || new Map();
  const recentSet = changedInfo?.recentSet || new Set();

  const symbolMatchedFiles = new Map();
  if (symbolIndex && queryTokens.length > 0) {
    for (let i = 0; i < queryTokens.length; i++) {
      const tok = queryTokens[i];
      const hitFiles = symbolIndex.get(tok);
      if (!hitFiles) continue;
      for (const f of hitFiles) {
        symbolMatchedFiles.set(f, (symbolMatchedFiles.get(f) || 0) + 1);
      }
    }
  }

  const rawScores = new Map();

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const lowerPath = file.toLowerCase();
    const slashIdx = lowerPath.lastIndexOf('/');
    const base = slashIdx === -1 ? lowerPath : lowerPath.slice(slashIdx + 1);
    const dotIdx = base.lastIndexOf('.');
    const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;

    const pathTokens = new Set(tokenize(file));
    const stemTokens = new Set(tokenize(stem));

    let score = 0;
    let matchedCount = 0;

    if (queryTokens.length > 0) {
      if (lowerPath.length >= 4 && lowerPrompt.includes(lowerPath)) {
        score += 12;
      } else if (base.length >= 4 && lowerPrompt.includes(base)) {
        score += 9;
      }

      for (let j = 0; j < queryTokens.length; j++) {
        const token = queryTokens[j];
        if (stemTokens.has(token)) {
          score += 5;
          matchedCount++;
        } else if (pathTokens.has(token)) {
          score += 3;
          matchedCount++;
        } else if (base.includes(token)) {
          score += 2.5;
          matchedCount++;
        } else if (token.length >= 3 && lowerPath.includes(token)) {
          score += 1.5;
          matchedCount++;
        }
      }

      const symHits = symbolMatchedFiles.get(file) || 0;
      if (symHits > 0) {
        score += Math.min(12, symHits * 4.5);
        matchedCount += symHits;
      }

      const meta = fileMeta?.get(file);
      if (meta && meta.symbols.length > 0) {
        for (const sym of meta.symbols) {
          if (sym.length >= 4 && lowerPrompt.includes(sym.toLowerCase())) {
            score += 8;
            matchedCount++;
            break;
          }
        }
      }

      if (matchedCount > 1) {
        score += matchedCount * 2;
      }
    }

    if (working.has(file)) {
      score += matchedCount > 0 ? 8 : hasChangeIntent ? 6 : 4;
    } else if (baseDiff.has(file)) {
      score += matchedCount > 0 ? 6 : hasChangeIntent ? 4.5 : 3;
    } else if (recentSet.has(file)) {
      if (matchedCount > 0) {
        score += 3;
      } else if (hasChangeIntent) {
        score += 2;
      }
    }

    if (score > 0) {
      rawScores.set(file, score);
    }
  }

  if (rawScores.size > 0 && (fileMeta?.size || importers?.size)) {
    const seeds = [...rawScores.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 6);

    for (const [seedFile, seedScore] of seeds) {
      if (seedScore < 4) continue;
      const boost = Math.min(3.5, seedScore * 0.25);
      const meta = fileMeta?.get(seedFile);
      if (meta) {
        for (const dep of meta.deps) {
          if (dep !== seedFile && !isSecretPath(dep)) {
            rawScores.set(dep, (rawScores.get(dep) || 0) + boost);
          }
        }
      }
      const rev = importers?.get(seedFile);
      if (rev) {
        for (const imp of rev) {
          if (imp !== seedFile && !isSecretPath(imp)) {
            rawScores.set(imp, (rawScores.get(imp) || 0) + boost * 0.85);
          }
        }
      }
    }
  }

  const scored = [...rawScores.entries()].map(([file, score]) => ({ file, score }));
  scored.sort(
    (a, b) => b.score - a.score || a.file.length - b.file.length || a.file.localeCompare(b.file),
  );
  return scored.slice(0, limit).map((item) => item.file);
}

function formatRelevantFileLine(file, repo, annotate) {
  if (!annotate || !repo?.codeIndex) return `- ${file}`;
  const meta = repo.codeIndex.fileMeta.get(file);
  const rev = repo.codeIndex.importers.get(file) || [];
  const parts = [];
  if (meta && meta.symbols.length > 0) {
    parts.push(`심볼: ${meta.symbols.slice(0, 4).join(', ')}`);
  }
  if (meta && meta.deps.length > 0) {
    parts.push(`의존: ${meta.deps.slice(0, 2).join(', ')}`);
  }
  if (rev.length > 0) {
    parts.push(`참조: ${rev.slice(0, 2).join(', ')}`);
  }
  if (parts.length === 0) return `- ${file}`;
  return `- ${file} [${parts.join(' | ')}]`;
}

function formatChangedLines(changedInfo, relevantPaths, prompt) {
  if (!changedInfo || changedInfo.entries.length === 0) return [];
  const relevantRank = new Map();
  for (let i = 0; i < relevantPaths.length; i++) {
    relevantRank.set(relevantPaths[i], i);
  }
  const hasChangeIntent = CHANGE_INTENT_RE.test(typeof prompt === 'string' ? prompt : '');

  const filtered = changedInfo.entries.filter((entry) => {
    if (entry.priority >= 2) return true;
    return hasChangeIntent || relevantRank.has(entry.file);
  });

  if (filtered.length === 0) return [];

  filtered.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const ra = relevantRank.has(a.file) ? relevantRank.get(a.file) : 9999;
    const rb = relevantRank.has(b.file) ? relevantRank.get(b.file) : 9999;
    if (ra !== rb) return ra - rb;
    if (b.churn !== a.churn) return b.churn - a.churn;
    return a.file.localeCompare(b.file);
  });

  return filtered.slice(0, 10).map((entry) => {
    const statPart = entry.stat ? `, ${entry.stat}` : '';
    return `- ${entry.file} (${entry.kind}${statPart})`;
  });
}

function filterJobsByPrivacy(priorJobs, isRemote) {
  if (!Array.isArray(priorJobs) || priorJobs.length === 0) return [];
  return priorJobs.filter((job) => {
    if (!job || typeof job !== 'object') return false;
    const jobRemote = job.remote === true;
    return isRemote ? jobRemote : !jobRemote;
  });
}

function getCompletedStepTexts(job) {
  if (!job || typeof job !== 'object' || !Array.isArray(job.steps)) return [];
  const seen = new Set();
  const results = [];
  for (const step of job.steps) {
    if (!step || typeof step !== 'object' || step.status !== '완료') continue;
    const text = cleanText(step.text, 160);
    if (!text) continue;
    const key = normalizeKey(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    results.push(text);
  }
  return results;
}

function isDuplicateText(candidate, seenKeys, keptTexts) {
  const key = normalizeKey(candidate);
  if (!key || seenKeys.has(key)) return true;
  for (const existing of keptTexts) {
    if (tokenSimilarity(candidate, existing) >= 0.85) {
      return true;
    }
  }
  return false;
}

function extractRecentSummaries(priorJobs, maxItems = 8, options = {}, excludeKeys = null) {
  if (!Array.isArray(priorJobs) || priorJobs.length === 0) return [];
  const currentSession =
    typeof options?.session === 'string' && options.session.trim() ? options.session.trim() : '';
  const summaries = [];
  const seenKeys = new Set();
  const keptTexts = [];

  for (const job of priorJobs) {
    if (summaries.length >= maxItems) break;
    if (!job || typeof job !== 'object') continue;
    if (
      currentSession &&
      typeof job.session === 'string' &&
      job.session.trim() &&
      job.session.trim() !== currentSession
    ) {
      continue;
    }

    const promptPart = cleanText(job.prompt, 80);
    const completedSteps = getCompletedStepTexts(job);
    const stepSnippet = completedSteps
      .slice(0, 3)
      .map((s) => cleanText(s, 65))
      .join('; ');

    let line = '';
    if (promptPart && stepSnippet) {
      line = `${promptPart} -> ${stepSnippet}`;
    } else if (promptPart) {
      line = promptPart;
    } else if (stepSnippet) {
      line = stepSnippet;
    } else {
      continue;
    }

    const lineKey = normalizeKey(line);
    const promptKey = promptPart ? normalizeKey(promptPart) : '';
    if (excludeKeys && (excludeKeys.has(lineKey) || (promptKey && excludeKeys.has(promptKey)))) {
      continue;
    }
    if (isDuplicateText(line, seenKeys, keptTexts)) continue;
    seenKeys.add(lineKey);
    keptTexts.push(line);
    summaries.push(`- ${line}`);
  }

  return summaries;
}

function extractDecisionsFromJobs(priorJobs, maxItems = 12) {
  if (!Array.isArray(priorJobs) || priorJobs.length === 0) return [];
  const decisions = [];
  const seenKeys = new Set();
  const keptTexts = [];

  for (const job of priorJobs) {
    if (decisions.length >= maxItems) break;
    const completedSteps = getCompletedStepTexts(job);
    for (const stepText of completedSteps) {
      if (decisions.length >= maxItems) break;
      const clauses = stepText
        .split(/(?:[.;]\s+|\n+)/)
        .map((c) => c.trim())
        .filter(Boolean);

      for (const clause of clauses) {
        if (decisions.length >= maxItems) break;
        if (!DECISION_RE.test(clause)) continue;
        const compact = cleanText(clause, 110);
        if (!compact || compact.length < 4) continue;
        if (isDuplicateText(compact, seenKeys, keptTexts)) continue;
        seenKeys.add(normalizeKey(compact));
        keptTexts.push(compact);
        decisions.push(compact);
      }
    }
  }

  return decisions;
}

function mergeProjectDecisions(repo, scopedPriorJobs, isRemote, options, maxItems = 12) {
  const freshDecisions = extractDecisionsFromJobs(scopedPriorJobs, MAX_PROJECT_DECISIONS);

  if (isRemote || !repo) {
    return freshDecisions.slice(0, maxItems).map((d) => `- ${d}`);
  }

  const projectKey = repo.projectKey;
  const storePath = resolveStorePath(repo.dir, projectKey, options);
  let stored = projectDecisionCache.get(projectKey);
  if (!stored) {
    stored = loadPersistedDecisions(storePath);
    if (stored.length > 0) {
      setBounded(projectDecisionCache, projectKey, stored, MAX_CACHE_ENTRIES);
    }
  }

  const merged = [];
  const seenKeys = new Set();
  const keptTexts = [];

  const pushUnique = (text) => {
    if (merged.length >= MAX_PROJECT_DECISIONS) return;
    const compact = cleanText(text, 110);
    if (!compact || compact.length < 4) return;
    if (isDuplicateText(compact, seenKeys, keptTexts)) return;
    seenKeys.add(normalizeKey(compact));
    keptTexts.push(compact);
    merged.push(compact);
  };

  for (const d of freshDecisions) pushUnique(d);
  for (const d of stored) pushUnique(d);

  if (merged.length > 0 && freshDecisions.length > 0) {
    setBounded(projectDecisionCache, projectKey, merged, MAX_CACHE_ENTRIES);
    savePersistedDecisions(storePath, merged);
  }

  return merged.slice(0, maxItems).map((d) => `- ${d}`);
}

function extractMentionedFiles(text, repo) {
  if (!repo || typeof text !== 'string' || !text) return [];
  const lower = text.toLowerCase();
  const hits = [];
  for (let i = 0; i < repo.files.length; i++) {
    const f = repo.files[i];
    if (f.length >= 4 && lower.includes(f.toLowerCase())) {
      hits.push(f);
      if (hits.length >= 8) break;
    }
  }
  return hits;
}

// Only expand synonyms for an explicit subject, never for a whole project.
function analysisTopic(text) {
  const topics = [
    /아키텍처|구조|구성|설계|architecture|structure/i,
    /성능|병목|속도|performance|bottleneck/i,
    /의존성|의존 관계|종속성|dependencies/i,
    /보안|취약점|security/i,
  ];
  return topics.map(re => re.test(text) ? '1' : '0').join('');
}

function buildAnalysisRecord(job, repo) {
  if (job.baseCommit && job.baseCommit !== repo?.head) return null;
  const promptPart = cleanText(job?.prompt, 100);
  if (!promptPart) return null;
  const completedSteps = getCompletedStepTexts(job);
  if (completedSteps.length === 0) return null;
  const findings = completedSteps
    .slice(0, 3)
    .map((s) => cleanText(s, 85))
    .join('; ');
  if (!findings) return null;
  const files = extractMentionedFiles(`${job.prompt}\n${completedSteps.join('\n')}`, repo);
  return {
    head: repo?.head || '',
    prompt: promptPart,
    promptKey: normalizeKey(promptPart),
    findings,
    line: `${promptPart} -> ${findings}`,
    files,
    isAnalysis: ANALYSIS_INTENT_RE.test(promptPart),
  };
}

function findAndCacheReusableAnalysis(
  repo,
  prompt,
  scopedPriorJobs,
  relevantPaths,
  changedInfo,
  isRemote,
  options = {},
) {
  const promptText = cleanText(prompt, 240);
  if (!promptText) return { lines: [], matchedKeys: new Set() };

  const currentPromptKey = normalizeKey(promptText);
  const currentIsAnalysis = ANALYSIS_INTENT_RE.test(promptText);
  const currentFiles = new Set(relevantPaths.slice(0, 8));
  const workingChanged = changedInfo?.working || new Map();

  // Remote sessions are isolated from each other: key by session, and never share a
  // cache bucket when the session is unknown.
  const session = options?.session;
  const hasSession = session !== undefined && session !== null && session !== '';
  const cacheKey = !repo || (isRemote && !hasSession)
    ? ''
    : isRemote ? `${repo.projectKey}:remote:${String(session)}` : `${repo.projectKey}:local`;
  const cachedList = cacheKey ? analysisCache.get(cacheKey) || [] : [];

  const jobRecords = [];
  for (const job of scopedPriorJobs) {
    const rec = buildAnalysisRecord(job, repo);
    if (rec && !rec.files.some(f => workingChanged.has(f))) jobRecords.push(rec);
  }

  if (cacheKey && repo?.head && jobRecords.length > 0) {
    const updated = [];
    const seen = new Set();
    const addRec = (rec) => {
      if (updated.length >= MAX_ANALYSIS_ENTRIES) return;
      if (!rec.promptKey || seen.has(rec.promptKey)) return;
      seen.add(rec.promptKey);
      updated.push(rec);
    };
    for (const rec of jobRecords) addRec(rec);
    for (const rec of cachedList) {
      if (rec.head === repo.head) addRec(rec);
    }
    setBounded(analysisCache, cacheKey, updated, MAX_CACHE_ENTRIES);
  }

  const candidates = [];
  const seenCandidateKeys = new Set();
  for (const rec of jobRecords) {
    if (!seenCandidateKeys.has(rec.promptKey)) {
      seenCandidateKeys.add(rec.promptKey);
      candidates.push({ rec, fromCache: false });
    }
  }
  for (const rec of cachedList) {
    if (repo?.head && rec.head !== repo.head) continue;
    if (rec.files.some((f) => workingChanged.has(f))) continue;
    if (!seenCandidateKeys.has(rec.promptKey)) {
      seenCandidateKeys.add(rec.promptKey);
      candidates.push({ rec, fromCache: true });
    }
  }

  const explicit = extractMentionedFiles(promptText, repo);
  const topic = analysisTopic(promptText);
  const exclude = /말고|제외|하지\s*마|하지\s*않|다시\s*분석|재분석|새로\s*분석|\b(?:not|ignore|except|recheck)\b/i;
  const scored = [];
  for (const { rec } of candidates) {
    if (exclude.test(promptText) || exclude.test(rec.prompt)) continue;
    const previousTopic = analysisTopic(rec.prompt);
    if (topic !== '0000' && previousTopic !== '0000' && previousTopic !== topic) continue;
    if (explicit.length && rec.files.length && !explicit.every(f => rec.files.includes(f))) continue;
    const exact = Boolean(currentPromptKey && rec.promptKey === currentPromptKey);
    const sim = exact ? 1 : tokenSimilarity(promptText, rec.prompt);

    let fileOverlap = 0;
    if (currentFiles.size > 0 && rec.files.length > 0) {
      let shared = 0;
      for (const f of rec.files) {
        if (currentFiles.has(f)) shared++;
      }
      fileOverlap = shared / Math.min(currentFiles.size, rec.files.length);
    }

    const bothAnalysis = currentIsAnalysis && rec.isAnalysis;
    const isMatch =
      exact ||
      (bothAnalysis && topic !== '0000' && previousTopic === topic &&
        explicit.length === 1 && rec.files.length === 1 && explicit[0] === rec.files[0]) ||
      sim >= 0.45 ||
      (bothAnalysis && sim >= 0.3 && fileOverlap > 0) ||
      (sim >= 0.35 && fileOverlap >= 0.5);

    if (isMatch) {
      scored.push({ rec, score: sim + fileOverlap * 0.3 + (exact ? 1 : 0) });
    }
  }

  if (scored.length === 0) return { lines: [], matchedKeys: new Set() };

  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  const seenKeys = new Set();
  const keptTexts = [];
  const matchedKeys = new Set();

  for (const { rec } of scored) {
    if (picked.length >= 2) break;
    if (isDuplicateText(rec.line, seenKeys, keptTexts)) continue;
    seenKeys.add(normalizeKey(rec.line));
    keptTexts.push(rec.line);
    matchedKeys.add(rec.promptKey);
    matchedKeys.add(normalizeKey(rec.line));
    picked.push(`- ${rec.line}`);
  }

  if (picked.length === 0) return { lines: [], matchedKeys: new Set() };
  return {
    lines: ['- 동일·유사 분석 결과가 있어 중복 탐색을 생략하고 아래 요약을 재사용하세요:', ...picked],
    matchedKeys,
  };
}

function formatSection(title, lines, maxChars) {
  if (!lines || lines.length === 0 || maxChars < title.length + 4) return '';
  const out = [title];
  let used = title.length;

  for (const line of lines) {
    const addition = line.length + 1;
    if (used + addition > maxChars) {
      const remaining = maxChars - used - 1;
      if (remaining >= 20 && out.length === 1) {
        out.push(`${line.slice(0, remaining - 1).trimEnd()}…`);
      }
      break;
    }
    out.push(line);
    used += addition;
  }

  return out.length > 1 ? out.join('\n') : '';
}

export function clearMemoryCaches() {
  indexCache.clear();
  projectDecisionCache.clear();
  analysisCache.clear();
}

export function contextFor(dir, prompt, priorJobs, options = {}) {
  try {
    const opts = options && typeof options === 'object' ? options : {};
    const isRemote = opts.remote === true;
    const index = getRepoIndex(dir);
    const repo = index && opts.projectRoot ? {...index,projectKey:getProjectKey(opts.projectRoot)} : index;
    const changedInfo = repo ? getChangedFiles(repo, opts) : null;
    const relevantPaths = repo ? rankRelevantPaths(repo, prompt, changedInfo, 25) : [];
    const scopedPriorJobs = filterJobsByPrivacy(priorJobs, isRemote);
    const reusable = findAndCacheReusableAnalysis(
      repo,
      prompt,
      scopedPriorJobs,
      relevantPaths,
      changedInfo,
      isRemote,
      opts,
    );
    const decisions = mergeProjectDecisions(repo, scopedPriorJobs, isRemote, opts, 12);
    const recentSummaries = extractRecentSummaries(scopedPriorJobs, 8, opts, reusable.matchedKeys);
    const changedLines = formatChangedLines(changedInfo, relevantPaths, prompt);

    const header = '[코딩 에이전트 컨텍스트]';
    const sections = [];
    let remaining = MAX_CHARS - header.length;

    const addSection = (title, lines, cap) => {
      if (!lines || lines.length === 0 || remaining <= 0) return;
      const budget = Math.min(cap, remaining - 2);
      const block = formatSection(title, lines, budget);
      if (block) {
        sections.push(block);
        remaining -= block.length + 2;
      }
    };

    if (repo && repo.summary) {
      const indexStat =
        repo.codeIndex && repo.codeIndex.indexedCount > 0
          ? ` | 구조 색인 ${repo.codeIndex.indexedCount}개(심볼 ${repo.codeIndex.totalSymbols}, 의존 ${repo.codeIndex.totalEdges})`
          : '';
      const headPart = repo.head ? ` (HEAD ${repo.head.slice(0, 7)})` : '';
      addSection('[저장소 개요]', [`${repo.summary}${indexStat}${headPart}`], 300);
    }

    if (changedLines.length > 0) {
      addSection('[변경 파일 우선]', changedLines, 550);
    }

    if (relevantPaths.length > 0) {
      addSection(
        '[관련 파일]',
        relevantPaths.map((p, idx) => formatRelevantFileLine(p, repo, idx < 8)),
        950,
      );
    }

    if (reusable.lines.length > 0) {
      addSection('[기존 분석 재사용]', reusable.lines, 650);
    }

    if (decisions.length > 0) {
      addSection('[장기 결정사항]', decisions, 750);
    }

    if (recentSummaries.length > 0) {
      addSection('[최근 작업 요약]', recentSummaries, 750);
    }

    if (sections.length === 0) {
      return `${header}\n사용 가능한 저장소 또는 이전 작업 정보가 없습니다.`;
    }

    const result = `${header}\n\n${sections.join('\n\n')}`;
    if (result.length > MAX_CHARS) {
      return `${result.slice(0, MAX_CHARS - 1).trimEnd()}…`;
    }
    return result;
  } catch {
    return '[코딩 에이전트 컨텍스트]\n컨텍스트를 생성하지 못했습니다.';
  }
}
