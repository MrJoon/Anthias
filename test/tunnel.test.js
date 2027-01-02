import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {EventEmitter} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createTunnel, findCloudflared} from '../server/remote/tunnel.js'

function fakeProc() {
  const proc = new EventEmitter()
  proc.stdout = new EventEmitter()
  proc.stderr = new EventEmitter()
  proc.stdout.setEncoding = () => {}
  proc.stderr.setEncoding = () => {}
  proc.exitCode = null
  proc.signalCode = null
  proc.killedSignals = []
  proc.kill = signal => {
    proc.killedSignals.push(signal)
    proc.signalCode = signal
    proc.emit('close', null)
  }
  return proc
}

test('findCloudflared는 ~/.anthias/cloudflared를 우선 찾고 없으면 which를 조회한다', () => {
  const bundled = findCloudflared({
    home: '/tmp/home',
    existsSyncImpl: p => p === '/tmp/home/.anthias/cloudflared',
    execFileSyncImpl: () => assert.fail('should not call which'),
  })
  assert.equal(bundled, '/tmp/home/.anthias/cloudflared')

  const fromPath = findCloudflared({
    home: '/tmp/home',
    existsSyncImpl: () => false,
    execFileSyncImpl: () => '/opt/homebrew/bin/cloudflared\n',
  })
  assert.equal(fromPath, '/opt/homebrew/bin/cloudflared')

  const missing = findCloudflared({
    home: '/tmp/home',
    existsSyncImpl: () => false,
    execFileSyncImpl: () => { throw new Error('not found') },
  })
  assert.equal(missing, null)
})

test('createTunnel은 선택 실행으로 원격 포트만 연결하고 임시 HTTPS 주소와 중지를 관리한다', async () => {
  const spawned = []
  const proc = fakeProc()
  const tunnel = createTunnel({
    remotePort: 4318,
    binary: '/usr/local/bin/cloudflared',
    existsSyncImpl: () => true,
    spawnImpl: (bin, args) => {
      spawned.push({bin, args})
      setImmediate(() => {
        proc.stderr.emit('data', 'INF |  https://anthias-demo-123.trycloudflare.com  |\n')
      })
      return proc
    },
  })

  // 자동 시작하지 않음
  assert.equal(tunnel.status().state, 'stopped')
  assert.equal(tunnel.status().target, 'http://127.0.0.1:4318')
  assert.equal(spawned.length, 0)

  const running = await tunnel.start()
  assert.equal(running.state, 'running')
  assert.equal(running.url, 'https://anthias-demo-123.trycloudflare.com')
  assert.equal(spawned.length, 1)
  assert.deepEqual(spawned[0].args, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', 'http://127.0.0.1:4318'])

  const stopped = tunnel.stop()
  assert.equal(stopped.state, 'stopped')
  assert.equal(stopped.url, '')
  assert.deepEqual(proc.killedSignals, ['SIGTERM'])
})

test('cloudflared 미설치와 주소 발급 시간 초과를 안전하게 처리한다', async () => {
  const missing = createTunnel({
    remotePort: 4318,
    existsSyncImpl: () => false,
    execFileSyncImpl: () => { throw new Error('not found') },
    spawnImpl: () => assert.fail('must not spawn'),
  })
  const failed = await missing.start()
  assert.equal(failed.installed, false)
  assert.equal(failed.state, 'error')
  assert.match(failed.error, /cloudflared/)

  const proc = fakeProc()
  const timedOut = createTunnel({
    remotePort: 4318,
    binary: '/usr/local/bin/cloudflared',
    existsSyncImpl: () => true,
    spawnImpl: () => proc,
    timeoutMs: 30,
  })
  const res = await timedOut.start()
  assert.equal(res.state, 'error')
  assert.match(res.error, /시간/)
  assert.deepEqual(proc.killedSignals, ['SIGTERM'])
})

test('Windows에서 where 조회와 dataDir 없는 cloudflared 실행은 windowsHide를 켜고 winget 폴더도 찾는다', async () => {
  let whereOpts, spawnOpts
  const foundPath = findCloudflared({
    home: 'C:\\Users\\demo',
    platform: 'win32',
    existsSyncImpl: () => false,
    execFileSyncImpl: (cmd, args, opts) => {
      assert.equal(cmd, 'where')
      assert.deepEqual(args, ['cloudflared'])
      whereOpts = opts
      return 'C:\\Tools\\cloudflared.exe\r\n'
    },
  })
  assert.equal(foundPath, 'C:\\Tools\\cloudflared.exe')
  assert.equal(whereOpts.windowsHide, true)

  for (const expected of [
    'D:\\Program Files\\cloudflared\\cloudflared.exe',
    'D:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
  ]) {
    const winget = findCloudflared({
      home: 'C:\\Users\\demo',
      platform: 'win32',
      env: {ProgramFiles: 'D:\\Program Files', 'ProgramFiles(x86)': 'D:\\Program Files (x86)'},
      existsSyncImpl: p => p === expected,
      execFileSyncImpl: () => { throw new Error('not found') },
    })
    assert.equal(winget, expected)
  }

  const proc = fakeProc()
  const tunnel = createTunnel({
    remotePort: 4318,
    binary: 'C:\\Tools\\cloudflared.exe',
    platform: 'win32',
    existsSyncImpl: () => true,
    spawnImpl: (_bin, _args, opts) => {
      spawnOpts = opts
      setImmediate(() => proc.stderr.emit('data', 'https://win-hide-123.trycloudflare.com\n'))
      return proc
    },
  })
  await tunnel.start()
  assert.equal(spawnOpts.windowsHide, true)
  tunnel.stop()
})

test('tunnel refresh는 설치가 확인되면 미설치·설치 오류를 지우고 실제 실행 오류는 유지한다', async () => {
  let installed = false
  const missing = createTunnel({
    remotePort: 4318,
    platform: 'win32',
    arch: 'x64',
    existsSyncImpl: () => installed,
    execFileSyncImpl: () => { throw new Error('not found') },
    installImpl: async () => { throw new Error('cloudflared를 내려받지 못했습니다.') },
  })
  assert.equal((await missing.start()).state, 'error')
  installed = true
  const afterMissing = missing.refresh()
  assert.deepEqual([afterMissing.installed, afterMissing.state, afterMissing.error], [true, 'stopped', ''])

  installed = false
  missing.refresh()
  assert.equal((await missing.install()).state, 'error')
  installed = true
  const afterInstallError = missing.refresh()
  assert.deepEqual([afterInstallError.installed, afterInstallError.state, afterInstallError.error], [true, 'stopped', ''])

  const runtime = createTunnel({
    remotePort: 4318,
    binary: '/usr/local/bin/cloudflared',
    existsSyncImpl: () => true,
    spawnImpl: () => { throw new Error('EACCES') },
  })
  const failed = await runtime.start()
  assert.equal(failed.state, 'error')
  const refreshed = runtime.refresh()
  assert.equal(refreshed.installed, true)
  assert.equal(refreshed.state, 'error')
  assert.match(refreshed.error, /EACCES/)
})

test('POST /tunnel은 라우트에서도 외부 접속(소유자 기기 포함)이면 403으로 거절한다', t => {
  const home = fs.mkdtempSync(join(tmpdir(), 'anthias-tunnel-route-'))
  t.after(() => fs.rmSync(home, {recursive: true, force: true, maxRetries: 5}))
  const routeUrl = new URL('../server/routes/remote.js', import.meta.url).href
  const stateUrl = new URL('../server/state.js', import.meta.url).href
  const script = `
    import assert from 'node:assert/strict'
    import {handleRemoteRoutes} from ${JSON.stringify(routeUrl)}
    import {state} from ${JSON.stringify(stateUrl)}
    let called = 0
    const status = () => ({state: 'stopped'})
    state.tunnel.start = async () => { called++; return {state: 'running'} }
    state.tunnel.stop = async () => { called++; return {state: 'stopped'} }
    state.tunnel.install = async () => { called++; return {state: 'running'} }
    state.tunnel.refresh = () => { called++; return status() }
    for (const action of ['refresh', 'start', 'stop', 'install']) {
      let code = 0
      const handled = await handleRemoteRoutes({url: '/tunnel'}, c => { code = c; return true }, {external: true, trusted: true, remote: false}, {action})
      assert.equal(handled, true)
      assert.equal(code, 403, action)
    }
    assert.equal(called, 0)
    let localCode = 0
    await handleRemoteRoutes({url: '/tunnel'}, c => { localCode = c; return true }, {external: false, trusted: false, remote: false}, {action: 'refresh'})
    assert.equal(localCode, 200)
    assert.equal(called, 1)
    process.exit(0)
  `
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: home,
    env: {...process.env, HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, ANTHIAS_CLI_CHECK: 'off'},
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  })
  assert.equal(run.status, 0, run.stderr || run.stdout)
})
