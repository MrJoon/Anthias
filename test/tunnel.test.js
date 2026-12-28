import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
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
