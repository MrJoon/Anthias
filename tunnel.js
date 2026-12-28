import {spawn, execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {cliEnv} from './server/platform/platform.js'
import {tunnelClient} from './desktop/tunnel.mjs'

const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i

export function findCloudflared({
  binary,
  existsSyncImpl = existsSync,
  execFileSyncImpl = execFileSync,
  home = homedir(),
} = {}) {
  if (binary) return existsSyncImpl(binary) ? binary : null
  const bundled = join(home, '.anthias', process.platform==='win32'?'cloudflared.exe':'cloudflared')
  if (existsSyncImpl(bundled)) return bundled
  try {
    const found = execFileSyncImpl(process.platform==='win32'?'where':'which', ['cloudflared'], {
      env: cliEnv(),
      encoding: 'utf8',
      timeout: 3000,
    }).trim()
    return found.split(/\r?\n/)[0] || null
  } catch {
    return null
  }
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
} = {}) {
  const target = 'http://127.0.0.1:' + Number(remotePort)
  if(process.env.ANTHIAS_DESKTOP==='1'&&process.send)return tunnelClient(process,target)
  let binPath = findCloudflared({binary, existsSyncImpl, execFileSyncImpl, home})
  let child = null
  let state = 'stopped'
  let url = ''
  let startedAt = 0
  let error = ''
  let starting = null

  function status() {
    return {
      installed: Boolean(binPath),
      state,
      url,
      startedAt: startedAt || null,
      error,
      target,
    }
  }

  function refresh() {
    binPath = findCloudflared({binary, existsSyncImpl, execFileSyncImpl, home})
    if (!binPath && state === 'error') error = ''
    return status()
  }

  function stop(nextState = 'stopped', nextError = '') {
    const proc = child
    child = null
    starting = null
    url = ''
    startedAt = 0
    error = nextError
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

  async function start() {
    if (state === 'running' && child) return status()
    if (starting) return starting
    binPath = findCloudflared({binary, existsSyncImpl, execFileSyncImpl, home})
    if (!binPath) {
      state = 'error'
      url = ''
      error = 'cloudflared가 설치되어 있지 않습니다. brew install cloudflared 후 다시 확인하세요.'
      return status()
    }

    state = 'starting'
    url = ''
    error = ''
    startedAt = 0

    const args = ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', target]
    let proc
    try {
      proc = spawnImpl(binPath, args, {
        env: cliEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (err) {
      // Synchronous spawn failures (EACCES, ENOENT, ...) must not become unhandled rejections.
      child = null
      state = 'error'
      url = ''
      startedAt = 0
      error = err?.message || 'cloudflared 실행에 실패했습니다.'
      return {...status(), state: 'error', error}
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
          url = ''
          startedAt = 0
          error = err?.message || 'cloudflared 실행에 실패했습니다.'
        }
        done()
      })

      proc.on('close', code => {
        if (child !== proc) return done()
        child = null
        url = ''
        startedAt = 0
        if (state === 'starting' || (code && code !== 0)) {
          state = 'error'
          error = '터널이 종료되었습니다.' + (code ? ` (코드 ${code})` : '')
        } else {
          state = 'stopped'
          error = ''
        }
        onChange(status())
        done()
      })
    })
    if (!settled) starting = current

    return current
  }

  return {status, refresh, start, stop, close:stop}
}
