import {command as cliCommand,cliEnv} from '../platform/platform.js'
import { execFile, spawn } from 'node:child_process'
import { open, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve as resolvePath } from 'node:path'
import { promisify } from 'node:util'
import { agents } from '../../providers/index.js'
import { EFFORT_SUFFIX, isLocked, plan } from '../../public/planner.js'
import { claudeLogs, claudeRoots } from './cli-logs.js'

const defaultExec = promisify(execFile)
const DEFAULT_TIMEOUT_MS = 5000
const MAX_BUFFER = 512 * 1024
const AUTO_MODES = new Set(['Auto', 'Review', 'Parallel'])
const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g
const UNSTABLE_SEGMENT = /^(?:alpha|beta|rc|preview|exp|experimental|nightly|canary|dev|devel|test|testing|staging|internal|draft|unofficial|labs|early|next|edge|insiders|snapshot|latest)(?:\d.*)?$/i
const MODEL_PATTERN = /^([a-z][a-z0-9]*)-(\d+(?:\.\d+){0,2})(?:-([a-z0-9]+(?:-[a-z0-9]+)*))?$/i
const CLAUDE_MODEL = /^[a-z0-9][a-z0-9.\-\[\]]*$/
const LOG_FILES = 50
const LOG_TAIL = 256 * 1024
const MODEL_TOKEN = /^[a-z][a-z0-9._-]*\d[a-z0-9._-]*$/i

function cleanText(value) {
  return String(value ?? '').replace(ANSI_RE, '').trim()
}

function parseVersion(output) {
  const first = cleanText(output).split(/\r?\n/).map(line => line.trim()).find(Boolean)
  if (!first) return null
  const match = first.match(/\bv?(\d+\.\d+(?:\.\d+)?(?:-[0-9a-z.-]+)?)\b/i)
  return match ? match[1] : first.slice(0, 64)
}

function uniqueStrings(list) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function extractModelsFromJson(value) {
  const entries = Array.isArray(value)
    ? value
    : Array.isArray(value?.data)
      ? value.data
      : Array.isArray(value?.models)
        ? value.models
        : Array.isArray(value?.items)
          ? value.items
          : []
  const ids = []
  for (const entry of entries) {
    if (typeof entry === 'string') {
      ids.push(entry)
      continue
    }
    if (!entry || typeof entry !== 'object') continue
    if (entry.hidden === true || entry.disabled === true || entry.deprecated === true || entry.available === false || entry.enabled === false) {
      continue
    }
    const id = entry.id ?? entry.model ?? entry.slug ?? entry.name
    if (typeof id === 'string') ids.push(id)
  }
  return uniqueStrings(ids)
}

function parseCliModelsOutput(output) {
  const text = cleanText(output)
  if (!text) return []
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      return extractModelsFromJson(JSON.parse(text))
    } catch {}
  }
  const ids = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[*•>-]+\s*/, '')
    if (!line) continue
    const token = line.split(/[\s,:()—]+/)[0]
    if (token && MODEL_TOKEN.test(token)) ids.push(token)
  }
  return uniqueStrings(ids)
}

async function runExec(execFn, cmd, args, timeoutMs, stdoutOnly = false) {
  try {
    const res = await execFn(cmd, args, {
      env: cliEnv(),
      timeout: timeoutMs,
      maxBuffer: MAX_BUFFER,
      killSignal: 'SIGKILL'
    })
    return cleanText(res?.stdout) || (stdoutOnly ? null : cleanText(res?.stderr))
  } catch {
    return null
  }
}

function terminateChild(child) {
  if (!child) return
  try { child.stdin?.end() } catch {}
  if (child.pid && process.platform !== 'win32') {
    try { process.kill(-child.pid, 'SIGKILL') } catch {}
  }
  try { child.kill('SIGKILL') } catch {}
}

function queryCodexModels(spawnFn, cmd, timeoutMs) {
  return new Promise(resolve => {
    let settled = false
    let child
    let timer
    let buffer = ''
    let listRequested = false

    const finish = models => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      terminateChild(child)
      resolve(models)
    }

    const send = payload => {
      try {
        child?.stdin?.write(JSON.stringify(payload) + '\n')
      } catch {
        finish([])
      }
    }

    const requestList = () => {
      if (listRequested) return
      listRequested = true
      send({ jsonrpc: '2.0', method: 'initialized', params: {} })
      send({ jsonrpc: '2.0', id: 2, method: 'model/list', params: {} })
    }

    try {
      child = spawnFn(cmd, ['app-server'], {
        env: cliEnv(),
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe']
      })
    } catch {
      finish([])
      return
    }

    timer = setTimeout(() => finish([]), timeoutMs)
    timer.unref?.()

    child.stdin?.on('error', () => {})
    child.stderr?.on('data', () => {})
    child.on('error', () => finish([]))
    child.on('close', () => finish([]))

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', chunk => {
      if (settled) return
      buffer += chunk
      if (buffer.length > MAX_BUFFER) {
        finish([])
        return
      }
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const raw of lines) {
        const line = raw.trim()
        if (!line) continue
        let msg
        try { msg = JSON.parse(line) } catch { continue }
        if (msg?.id === 1) {
          requestList()
        } else if (msg?.id === 2) {
          if (msg.error) finish([])
          else finish(extractModelsFromJson(msg.result))
          return
        }
      }
    })

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'anthias', version: '1.0.0' } }
    })
  })
}

// The aliases `claude --help` quotes as examples for --model, such as 'opus'.
function helpAliases(help) {
  const about = String(help ?? '').match(/^\s*(?:-\w,\s*)?--model\b.*(?:\n(?![ \t]*(?:-|$)).*)*/m)?.[0] ?? ''
  return [...about.matchAll(/'([a-z]+)'/g)].map(match => match[1])
}

// The models Claude Code used lately, from the end of its newest logs. Nothing but the model id is kept.
async function loggedModels({ home, env, openFile }, limit) {
  const files = []
  for (const root of new Set(claudeRoots(home, env).map(dir => resolvePath(dir)))) {
    for (const path of await claudeLogs(root).catch(() => [])) {
      if (limit.passed) return []
      const info = await stat(path).catch(() => null)
      if (info?.isFile()) files.push({ path, size: info.size, mtime: info.mtimeMs })
    }
  }
  const ids = new Set()
  for (const { path, size } of files.sort((a, b) => b.mtime - a.mtime).slice(0, LOG_FILES)) {
    if (limit.passed) return []
    let handle
    try {
      handle = await openFile(path, 'r')
      const buffer = Buffer.alloc(Math.min(size, LOG_TAIL))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, size - buffer.length)
      for (const line of buffer.toString('utf8', 0, bytesRead).split('\n')) {
        if (!line.includes('"claude-')) continue
        // The first line is usually cut off and does not parse.
        try {
          const id = JSON.parse(line)?.message?.model
          if (typeof id === 'string' && id.startsWith('claude-') && CLAUDE_MODEL.test(id)) ids.add(id)
        } catch {}
      }
    } catch {} finally { await handle?.close().catch(() => {}) }
  }
  return [...ids].sort()
}

async function within(timeoutMs, read) {
  const limit = { passed: false }
  let timer
  const late = new Promise(resolve => {
    timer = setTimeout(() => { limit.passed = true; resolve([]) }, timeoutMs)
    timer.unref?.()
  })
  try { return await Promise.race([read(limit), late]) } catch { return [] } finally { clearTimeout(timer) }
}

// Claude Code has no command that lists its models.
async function queryClaudeModels(cmd, execFn, timeoutMs, source) {
  const [help, logged] = await Promise.all([
    runExec(execFn, cmd, ['--help'], timeoutMs),
    within(timeoutMs, limit => loggedModels(source, limit))
  ])
  return uniqueStrings([...helpAliases(help), ...logged])
}

async function queryModels(name, cmd, execFn, spawnFn, timeoutMs, source) {
  if (name === 'Claude') return queryClaudeModels(cmd, execFn, timeoutMs, source)
  if (name === 'Codex') return queryCodexModels(spawnFn, cmd, timeoutMs)
  if (name === 'Gemini') {
    // Its log lines on stderr would read like model names.
    const output = await runExec(execFn, cmd, ['models'], timeoutMs, true)
    return output ? parseCliModelsOutput(output) : []
  }
  return []
}

export async function discoverCatalog(available, options = {}) {
  const versions = {}
  const models = {}
  if (!available || typeof available[Symbol.iterator] !== 'function') {
    return { versions, models }
  }
  const names = uniqueStrings([...available]).filter(name => Object.hasOwn(agents, name))
  if (!names.length) return { versions, models }

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_TIMEOUT_MS
  const execFn = options.exec ?? ((cmd,args,opts)=>defaultExec(...cliCommand(cmd,args),opts))
  const spawnFn = options.spawn ?? ((cmd,args,opts)=>spawn(...cliCommand(cmd,args),opts))
  const commands = options.commands ?? {}
  const source = { home: options.home ?? homedir(), env: options.env ?? process.env, openFile: options.open ?? open }

  await Promise.all(names.map(async name => {
    const cmd = commands[name] ?? agents[name][0]
    const [versionOut, modelList] = await Promise.all([
      runExec(execFn, cmd, ['--version'], timeoutMs),
      queryModels(name, cmd, execFn, spawnFn, timeoutMs, source)
    ])
    const version = parseVersion(versionOut)
    if (version) versions[name] = version
    if (Array.isArray(modelList) && modelList.length) models[name] = modelList
  }))

  return { versions, models }
}

function parseModel(id) {
  if (typeof id !== 'string') return null
  const trimmed = id.trim()
  const match = trimmed.match(MODEL_PATTERN)
  if (!match) return null
  const family = match[1].toLowerCase()
  const version = match[2].split('.').map(part => Number.parseInt(part, 10))
  if (version.some(n => !Number.isSafeInteger(n) || n < 0 || n >= 1000)) return null
  const tier = (match[3] ?? '').toLowerCase()
  if (tier) {
    const segments = tier.split('-')
    if (segments.some(seg => UNSTABLE_SEGMENT.test(seg) || /^\d+$/.test(seg))) return null
  }
  return { id: trimmed, family, version, tier }
}

function compareVersions(a, b) {
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0
    const bv = b[i] ?? 0
    if (av !== bv) return av > bv ? 1 : -1
  }
  return 0
}

function candidateIdsFor(name, rawModels, effort) {
  const normalized = uniqueStrings(rawModels)
  if (name !== 'Gemini') return normalized

  const lowerSet = new Set(normalized.map(m => m.toLowerCase()))
  const effortSuffix = typeof effort === 'string' && effort ? `-${effort.toLowerCase()}` : ''
  const bases = []
  for (const item of normalized) {
    if (!EFFORT_SUFFIX.test(item)) {
      bases.push(item)
      continue
    }
    const base = item.replace(EFFORT_SUFFIX, '')
    if (!effortSuffix || lowerSet.has(base.toLowerCase()) || lowerSet.has(base.toLowerCase() + effortSuffix)) {
      bases.push(base)
    }
  }
  return uniqueStrings(bases)
}

export function adapt(job, name, catalog, reviewer = false, chosen = null) {
  const copy = job && typeof job === 'object' ? { ...job } : {}
  if (!AUTO_MODES.has(copy.mode)) return copy
  if (typeof copy.model === 'string' && copy.model.trim() && copy.model.trim() !== 'auto') {
    return copy
  }

  const rawModels = catalog?.models?.[name]
  if (!Array.isArray(rawModels) || !rawModels.length) return copy

  const selection = chosen || plan({ ...copy, prompt: typeof copy.prompt === 'string' ? copy.prompt : '' }, name, reviewer)
  const baseline = parseModel(selection?.model)
  if (!baseline) return copy

  const candidates = candidateIdsFor(name, rawModels, selection.effort)
  let best = null
  let ambiguous = false

  for (const rawId of candidates) {
    const parsed = parseModel(rawId)
    if (!parsed) continue
    if (parsed.family !== baseline.family || parsed.tier !== baseline.tier) continue
    if (compareVersions(parsed.version, baseline.version) <= 0) continue
    if (isLocked(copy, name, parsed.id)) continue

    if (!best) {
      best = parsed
      ambiguous = false
      continue
    }
    const cmp = compareVersions(parsed.version, best.version)
    if (cmp > 0) {
      best = parsed
      ambiguous = false
    } else if (cmp === 0 && parsed.id.toLowerCase() !== best.id.toLowerCase()) {
      ambiguous = true
    }
  }

  if (!best || ambiguous) return copy
  return { ...copy, model: best.id }
}
