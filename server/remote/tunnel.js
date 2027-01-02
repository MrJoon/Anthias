import {spawn, execFileSync} from 'node:child_process'
import {closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join, win32} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {cliEnv, processCommand} from '../platform/platform.js'
import {tunnelClient} from '../../desktop/tunnel.mjs'
import {cloudflaredFile, installCloudflared, installedName, manualGuide} from './cloudflared.js'

const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i
const SAVED_URL_RE = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i
const ARGS = ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url']
const OWN_RE = new RegExp(`(?:^|[\\\\/])cloudflared(?:\\.exe)?"? ${ARGS.join(' ')} (http://127\\.0\\.0\\.1:\\d+)$`, 'i')

// The local address a cloudflared started by Anthias connects to, or '' for any other command.
export const tunnelTarget = command => OWN_RE.exec(command)?.[1] || ''

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function envValue(env, name) {
  if (!env) return ''
  if (Object.hasOwn(env, name)) return env[name] || ''
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === target) return value || ''
  }
  return ''
}

export function findCloudflared({
  binary,
  existsSyncImpl = existsSync,
  execFileSyncImpl = execFileSync,
  home = homedir(),
  platform = process.platform,
  env = process.env,
} = {}) {
  if (binary) return existsSyncImpl(binary) ? binary : null
  const bundled = join(home, '.anthias', installedName(platform))
  if (existsSyncImpl(bundled)) return bundled
  try {
    const found = execFileSyncImpl(platform === 'win32' ? 'where' : 'which', ['cloudflared'], {
      env: cliEnv(),
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    }).trim()
    if (found) return found.split(/\r?\n/)[0] || null
  } catch {}
  if (platform === 'win32') {
    const roots = [...new Set([
      envValue(env, 'ProgramFiles') || 'C:\\Program Files',
      envValue(env, 'ProgramFiles(x86)') || 'C:\\Program Files (x86)',
    ])]
    for (const root of roots) {
      const candidate = win32.join(root, 'cloudflared', 'cloudflared.exe')
      if (existsSyncImpl(candidate)) return candidate
    }
  }
  return null
}

export function createTunnel({
  remotePort,
  binary,
  spawnImpl = spawn,
  existsSyncImpl = existsSync,
  execFileSyncImpl = execFileSync,
  home = homedir(),
  timeoutMs = 15000,
  onChange = () => {},
  // With a data folder, cloudflared outlives this process and the next server takes it over.
  // Without one it stops with its owner, as in the desktop app.
  dataDir,
  commandImpl = processCommand,
  fetchImpl = (...args) => globalThis.fetch(...args),
  answerMs = 8000,
  pollMs = 2000,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  installImpl = installCloudflared,
} = {}) {
  const target = 'http://127.0.0.1:' + Number(remotePort)
  if(process.env.ANTHIAS_DESKTOP==='1'&&process.send)return tunnelClient(process,target)
  const find = () => findCloudflared({binary, existsSyncImpl, execFileSyncImpl, home, platform, env})
  const installable = !binary && Boolean(cloudflaredFile(platform, arch))
  const guide = manualGuide(platform)
  let binPath = find()
  let child = null
  let state = 'stopped'
  let url = ''
  let startedAt = 0
  let error = ''
  let errorKind = ''
  let starting = null
  // The installation in progress and what stops it.
  let installing = null
  let installStop = null
  // The process the next server can recognize. Any other one stops with this server.
  let keepable = null
  let closed = false
  // Changes on every stop, so a takeover that is still being checked gives up.
  let turn = 0
  let probe = null
  const recordPath = dataDir && join(dataDir, 'tunnel.json')
  const logPath = dataDir && join(dataDir, 'tunnel.log')

  function readRecord() {
    try {
      const {on, pid, url, port, startedAt} = JSON.parse(readFileSync(recordPath, 'utf8'))
      if (typeof on !== 'boolean' || !Number.isInteger(pid) || pid < 2 || !Number.isInteger(port)) return null
      return {on, pid, url: SAVED_URL_RE.test(url) ? url : '', port, startedAt: Number(startedAt) || 0}
    } catch {
      return null
    }
  }

  function writeRecord({on, pid, url, port, startedAt}) {
    try {
      writeFileSync(recordPath + '.tmp', JSON.stringify({on, pid, url, port, startedAt}), {mode: 0o600})
      renameSync(recordPath + '.tmp', recordPath)
      return true
    } catch {
      return false
    }
  }

  // A newer tunnel may already have replaced the record.
  function forget(pid) {
    if (!dataDir || readRecord()?.pid !== pid) return
    try {
      rmSync(recordPath, {force: true})
    } catch {}
  }

  function keep(proc) {
    keepable = writeRecord({on: true, pid: proc.pid, url, port: Number(remotePort), startedAt: startedAt || Date.now()}) ? proc : null
  }

  function status() {
    return {
      installed: Boolean(binPath),
      installable,
      installing: Boolean(installing),
      guide,
      state,
      url,
      startedAt: startedAt || null,
      error,
      target,
    }
  }

  function refresh() {
    binPath = find()
    if (state === 'error' && (!binPath || errorKind !== 'runtime')) {
      state = 'stopped'
      error = ''
      errorKind = ''
    }
    return status()
  }

  function stopInstall() {
    installStop?.abort()
    installStop = null
    installing = null
  }

  function stop(nextState = 'stopped', nextError = '') {
    const proc = child
    turn++
    probe?.abort()
    stopInstall()
    child = null
    starting = null
    // Written before the signal: if this server dies now, the next one finishes the job.
    const saved = dataDir && readRecord()
    if (saved) writeRecord({...saved, on: false})
    url = ''
    startedAt = 0
    error = nextError
    errorKind = nextState === 'error' ? 'runtime' : ''
    state = nextState
    if (proc) {
      try {
        proc.kill('SIGTERM')
      } catch {}
      const timer = setTimeout(() => {
        try {
          if (proc.exitCode == null && proc.signalCode == null) proc.kill('SIGKILL')
        } catch {}
      }, 1500)
      timer.unref?.()
    }
    return status()
  }

  function ended(proc, code, adopted = false) {
    // After close() the process and its record belong to the next server.
    if (closed) return
    forget(proc.pid)
    if (child !== proc) return
    child = null
    url = ''
    startedAt = 0
    // The exit code of an adopted process is unknown.
    if (adopted || state === 'starting' || (code && code !== 0)) {
      state = 'error'
      errorKind = 'runtime'
      error = '터널이 종료되었습니다.' + (code ? ` (코드 ${code})` : '')
    } else {
      state = 'stopped'
      error = ''
      errorKind = ''
    }
    onChange(status())
  }

  // cloudflared writes to a file: a pipe would break, and stop it, when this server exits.
  async function followLog(proc, inspect) {
    if (proc.pid && tunnelTarget(await commandImpl(proc.pid)) === target && child === proc) keep(proc)
    while (child === proc && state === 'starting' && !closed) {
      try {
        inspect(readFileSync(logPath, 'utf8'))
      } catch {}
      if (state === 'starting') await delay(100)
    }
  }

  async function answers(address, signal) {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(answerMs)])
    while (!limit.aborted) {
      try {
        const res = await fetchImpl(address + '/', {redirect: 'manual', signal: limit})
        await res.body?.cancel()
        if (res.status === 200) return true
      } catch {}
      await delay(500, undefined, {signal: limit}).catch(() => {})
    }
    return false
  }

  async function end(pid) {
    try {
      process.kill(pid, 'SIGTERM')
      for (let i = 0; i < 15 && alive(pid); i++) await delay(100)
      if (alive(pid)) process.kill(pid, 'SIGKILL')
    } catch {}
  }

  function adopt({pid, url: address, startedAt: since}) {
    const proc = {pid, kill: signal => process.kill(pid, signal)}
    child = keepable = proc
    url = address
    startedAt = since
    state = 'running'
    error = ''
    errorKind = ''
    starting = null
    const watch = setInterval(() => {
      if (alive(pid)) return
      clearInterval(watch)
      ended(proc, null, true)
    }, pollMs)
    watch.unref()
    onChange(status())
  }

  async function takeOver(saved) {
    const mine = turn
    probe = new AbortController()
    // Only a command line that matches what Anthias starts is ever adopted or stopped.
    const ours = tunnelTarget(await commandImpl(saved.pid)) === 'http://127.0.0.1:' + saved.port
    const usable = ours && saved.on && saved.port === Number(remotePort) && saved.url &&
      await answers(saved.url, probe.signal)
    if (closed) return status()
    if (usable && turn === mine && alive(saved.pid)) {
      adopt(saved)
      return status()
    }
    if (ours) await end(saved.pid)
    if (closed) return status()
    forget(saved.pid)
    if (!saved.on || turn !== mine) return status()
    starting = null
    state = 'stopped'
    return start()
  }

  // Called once this server is listening, because the address has to answer through it.
  async function resume() {
    const saved = dataDir && !child && !starting && readRecord()
    if (!saved) return status()
    const current = takeOver(saved)
    if (saved.on) {
      state = 'starting'
      starting = current
    }
    return current
  }

  function close() {
    if (closed) return status()
    if (!dataDir || (child && child !== keepable)) return stop()
    closed = true
    probe?.abort()
    stopInstall()
    // Without an address there is nothing to keep, but the next server still turns access on.
    if (child && state === 'starting') {
      try {
        child.kill('SIGTERM')
      } catch {}
    }
    child?.unref?.()
    return status()
  }

  async function start() {
    if (closed || (state === 'running' && child)) return status()
    if (starting) return starting
    if (installing) return installing
    binPath = find()
    if (!binPath) {
      state = 'error'
      errorKind = 'missing'
      url = ''
      error = 'cloudflared가 설치되어 있지 않습니다. ' + guide
      return status()
    }

    state = 'starting'
    url = ''
    error = ''
    errorKind = ''
    startedAt = 0

    const args = [...ARGS, target]
    let proc
    let log
    try {
      if (dataDir) {
        rmSync(logPath, {force: true})
        log = openSync(logPath, 'wx', 0o600)
      }
      proc = spawnImpl(binPath, args, {
        env: cliEnv(),
        windowsHide: true,
        ...(dataDir
          ? {cwd: dataDir, detached: true, stdio: ['ignore', log, log]}
          : {stdio: ['ignore', 'pipe', 'pipe']}),
      })
    } catch (err) {
      // Synchronous spawn failures (EACCES, ENOENT, ...) must not become unhandled rejections.
      child = null
      state = 'error'
      errorKind = 'runtime'
      url = ''
      startedAt = 0
      error = err?.message || 'cloudflared 실행에 실패했습니다.'
      return {...status(), state: 'error', error}
    } finally {
      if (log !== undefined) closeSync(log)
    }
    child = proc

    let current = null
    let settled = false
    current = new Promise(resolve => {
      let output = ''

      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        // stop() followed by a new start() installs a newer promise; never clobber it.
        if (current && starting === current) starting = null
        resolve(status())
      }

      const timer = setTimeout(() => {
        if (child === proc && state === 'starting') {
          stop('error', '임시 주소를 받는 데 시간이 초과되었습니다. 네트워크 연결을 확인하세요.')
        }
        done()
      }, timeoutMs)
      timer.unref?.()

      const inspect = chunk => {
        const text = String(chunk || '')
        output = (output + text).slice(-8000)
        if (child !== proc || state !== 'starting') return
        const match = output.match(URL_RE)
        if (match) {
          url = match[0]
          state = 'running'
          startedAt = Date.now()
          error = ''
          if (keepable === proc) keep(proc)
          done()
        }
      }

      proc.stdout?.setEncoding?.('utf8')
      proc.stderr?.setEncoding?.('utf8')
      proc.stdout?.on('data', inspect)
      proc.stderr?.on('data', inspect)

      proc.on('error', err => {
        if (child === proc) {
          child = null
          state = 'error'
          errorKind = 'runtime'
          url = ''
          startedAt = 0
          error = err?.message || 'cloudflared 실행에 실패했습니다.'
        }
        done()
      })

      proc.on('close', code => {
        ended(proc, code)
        done()
      })
      if (dataDir) void followLog(proc, inspect)
    })
    if (!settled) starting = current

    return current
  }

  // Downloads cloudflared after the user agreed to it, then turns remote access on.
  // Requests made meanwhile share one installation.
  async function install() {
    if (closed) return status()
    if (installing) return installing
    binPath = find()
    if (binPath || child || starting || !installable) return start()
    const stopper = installStop = new AbortController()
    state = 'stopped'
    error = ''
    errorKind = ''
    const current = installing = (async () => {
      try {
        await installImpl({home, platform, arch, signal: stopper.signal})
      } catch (err) {
        // Turning remote access off is not an error.
        if (installStop === stopper) {
          stopInstall()
          state = 'error'
          errorKind = 'install'
          error = err.message + ' ' + guide
          onChange(status())
        }
        return status()
      }
      if (installStop !== stopper) return status()
      installStop = installing = null
      const started = start()
      onChange(status())
      return started
    })()
    onChange(status())
    return current
  }

  return {status, refresh, start, stop, install, resume, close}
}
