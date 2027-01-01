import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {EventEmitter} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {allowedUrl, cloudflaredFile, installCloudflared, manualGuide} from '../server/remote/cloudflared.js'
import {createTunnel} from '../server/remote/tunnel.js'
import {translate} from '../public/language.js'

const releases = 'https://github.com/cloudflare/cloudflared/releases'
const storage = 'https://release-assets.githubusercontent.com/file?token=x'
const sha256 = data => createHash('sha256').update(data).digest('hex')
const redirect = location => new Response(null, {status: 302, headers: {location}})

// A release server without a network. `changes` replaces fields of the release file.
function fixture(t, {platform = 'win32', arch = 'x64', body = 'new program', changes = {}, replies} = {}) {
  const home = fs.mkdtempSync(join(tmpdir(), 'anthias-cloudflared-'))
  t.after(() => fs.rmSync(home, {recursive: true, force: true}))
  const folder = join(home, '.anthias')
  const name = cloudflaredFile(platform, arch)
  const asset = {
    name, state: 'uploaded', size: body.length, digest: 'sha256:' + sha256(body),
    browser_download_url: `${releases}/download/2026.12.0/${name}`, ...changes,
  }
  const asked = []
  const queue = replies ?? [redirect(storage), new Response(body)]
  const fetchImpl = async (url, options) => {
    asked.push(url)
    if (url.startsWith('https://api.github.com/')) {
      assert.equal(options.redirect, 'error')
      return Response.json({tag_name: '2026.12.0', assets: [{name: 'other', state: 'uploaded'}, asset]})
    }
    assert.equal(options.redirect, 'manual')
    options.signal.throwIfAborted()
    return queue.shift()
  }
  const extracted = []
  const extractImpl = async (archive, out) => {
    extracted.push(fs.readFileSync(archive, 'utf8'))
    fs.writeFileSync(join(out, 'cloudflared'), 'from archive')
  }
  const target = join(folder, platform === 'win32' ? 'cloudflared.exe' : 'cloudflared')
  const old = () => {
    fs.mkdirSync(folder, {recursive: true})
    fs.writeFileSync(target, 'old program')
  }
  return {
    home, folder, target, asked, extracted, old,
    install: options => installCloudflared({home, platform, arch, fetchImpl, extractImpl, ...options}),
    // The old file is as it was and nothing temporary is left.
    untouched() {
      assert.equal(fs.readFileSync(target, 'utf8'), 'old program')
      assert.equal(fs.readdirSync(folder).length, 1)
      assert.deepEqual(extracted, [])
    },
  }
}

test('운영체제와 CPU에 맞는 cloudflared 파일을 고르고 나머지는 자동 설치하지 않는다', () => {
  assert.equal(cloudflaredFile('darwin', 'arm64'), 'cloudflared-darwin-arm64.tgz')
  assert.equal(cloudflaredFile('darwin', 'x64'), 'cloudflared-darwin-amd64.tgz')
  for (const arch of ['x64', 'arm64']) assert.equal(cloudflaredFile('win32', arch), 'cloudflared-windows-amd64.exe')
  for (const [platform, arch] of [['linux', 'x64'], ['freebsd', 'arm64'], ['win32', 'ia32'], ['darwin', 'ppc64']])
    assert.equal(cloudflaredFile(platform, arch), null)
})

test('다운로드는 공식 저장소의 릴리스와 GitHub 파일 저장소 리디렉션만 허용한다', () => {
  assert.equal(allowedUrl(releases + '/download/1/a'), true)
  assert.equal(allowedUrl(storage, true), true)
  for (const url of [storage, releases + '/latest', 'http://github.com/cloudflare/cloudflared/releases/download/1/a',
    'https://github.com/other/cloudflared/releases/download/1/a', 'https://a@github.com/cloudflare/cloudflared/releases/download/1/a',
    'https://github.com:444/cloudflare/cloudflared/releases/download/1/a', 'bad']) assert.equal(allowedUrl(url), false, url)
  for (const url of ['https://example.org/a', 'https://release-assets.githubusercontent.com.example.org/a', 'http://objects.githubusercontent.com/a'])
    assert.equal(allowedUrl(url, true), false, url)
})

test('체크섬이 맞는 파일만 제자리에 놓고 기존 파일을 바꾼다', async t => {
  const win = fixture(t)
  win.old()
  assert.equal(await win.install(), win.target)
  assert.equal(fs.readFileSync(win.target, 'utf8'), 'new program')
  assert.deepEqual(fs.readdirSync(win.folder), ['cloudflared.exe'])
  assert.deepEqual(win.asked, ['https://api.github.com/repos/cloudflare/cloudflared/releases/latest',
    releases + '/download/2026.12.0/cloudflared-windows-amd64.exe', storage])

  const mac = fixture(t, {platform: 'darwin', arch: 'arm64'})
  await mac.install()
  assert.deepEqual(mac.extracted, ['new program'])
  assert.equal(fs.readFileSync(mac.target, 'utf8'), 'from archive')
  if (process.platform !== 'win32') assert.equal(fs.statSync(mac.target).mode & 0o777, 0o755)
  assert.deepEqual(fs.readdirSync(mac.folder), ['cloudflared'])
})

test('Mac 압축 파일에서는 cloudflared만 꺼낸다', {skip: process.platform !== 'darwin'}, async t => {
  const {execFileSync} = await import('node:child_process')
  const source = fs.mkdtempSync(join(tmpdir(), 'anthias-archive-'))
  t.after(() => fs.rmSync(source, {recursive: true, force: true}))
  fs.writeFileSync(join(source, 'cloudflared'), 'real archive')
  fs.writeFileSync(join(source, 'extra'), 'extra')
  execFileSync('/usr/bin/tar', ['-czf', join(source, 'a.tgz'), '-C', source, 'cloudflared', 'extra'])
  const mac = fixture(t, {platform: 'darwin', arch: 'arm64', body: fs.readFileSync(join(source, 'a.tgz'))})
  await mac.install({extractImpl: undefined})
  assert.equal(fs.readFileSync(mac.target, 'utf8'), 'real archive')
  assert.deepEqual(fs.readdirSync(mac.folder), ['cloudflared'])
})

test('검사에 실패하면 압축을 풀지 않고 임시 파일을 지우며 기존 파일을 둔다', async t => {
  const big = 'x'.repeat(200)
  // Made anew for each platform, because a response can be read only once.
  const cases = () => [
    [{changes: {digest: 'sha256:' + '0'.repeat(64)}}, /체크섬과 달라/],
    [{changes: {digest: null}}, /체크섬이 공개되지/],
    [{changes: {digest: 'sha512:' + '0'.repeat(128)}}, /체크섬이 공개되지/],
    [{replies: [redirect('https://example.org/cloudflared')]}, /허용된 곳이 아니어서/],
    [{changes: {browser_download_url: 'https://example.org/cloudflared'}}, /허용된 곳이 아니어서/],
    [{replies: Array.from({length: 7}, () => redirect(storage))}, /허용된 곳이 아니어서/],
    [{body: big}, /너무 커서/],
    [{body: big, changes: {size: 1}}, /너무 커서/],
    [{body: big, changes: {size: 1}, replies: [new Response(big, {headers: {'content-length': '200'}})]}, /너무 커서/],
    [{replies: [new Response('', {status: 500})]}, /내려받지 못했습니다/],
    [{changes: {name: 'renamed'}}, /찾지 못했습니다/],
    [{changes: {state: 'starter'}}, /찾지 못했습니다/],
  ]
  for (const platform of ['win32', 'darwin']) for (const [options, message] of cases()) {
    const f = fixture(t, {platform, ...options})
    f.old()
    await assert.rejects(f.install({limit: 100}), error => {
      assert.match(error.message, message)
      assert.doesNotMatch(translate(error.message + ' ' + manualGuide(platform)), /[가-힣]/)
      return true
    })
    f.untouched()
  }
  const offline = fixture(t)
  offline.old()
  await assert.rejects(offline.install({fetchImpl: async () => { throw TypeError('offline') }}), /인터넷 연결/)
  offline.untouched()

  const broken = fixture(t, {platform: 'darwin'})
  broken.old()
  await assert.rejects(broken.install({extractImpl: async () => { throw Error('tar') }}), /저장하지 못했습니다/)
  broken.untouched()
  await assert.rejects(fixture(t).install({platform: 'linux'}), /찾지 못했습니다/)
})

test('내려받는 중 취소하면 설치하지 않고 임시 파일을 지운다', async t => {
  const stopper = new AbortController()
  const body = new ReadableStream({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('new program'))
      stopper.abort()
      controller.close()
    },
  }, {highWaterMark: 0})
  const f = fixture(t, {replies: [new Response(body)]})
  f.old()
  await assert.rejects(f.install({signal: stopper.signal}), {name: 'AbortError'})
  f.untouched()
})

function tunnelFixture({installImpl, ...options}) {
  let installed = false
  const spawned = []
  const tunnel = createTunnel({
    remotePort: 4318, home: '/tmp/none', platform: 'win32', arch: 'x64',
    existsSyncImpl: () => installed,
    execFileSyncImpl: () => { throw Error('not found') },
    installImpl: async given => {
      await installImpl(given)
      installed = true
    },
    spawnImpl: bin => {
      const proc = new EventEmitter()
      proc.stderr = new EventEmitter()
      proc.stdout = new EventEmitter()
      proc.kill = () => proc.emit('close', null)
      spawned.push(bin)
      setImmediate(() => proc.stderr.emit('data', 'https://fake-1.trycloudflare.com'))
      return proc
    },
    ...options,
  })
  return {tunnel, spawned}
}

test('설치가 끝나면 터널을 켜고 동시 요청은 한 번만 설치한다', async () => {
  let release, count = 0
  const states = []
  const {tunnel, spawned} = tunnelFixture({
    installImpl: () => {
      count++
      return new Promise(resolve => { release = resolve })
    },
    onChange: status => states.push([status.installing, status.state]),
  })
  assert.deepEqual([tunnel.status().installable, tunnel.status().installing], [true, false])
  assert.equal((await tunnel.start()).state, 'error')
  assert.equal(count, 0, '켜기만으로 내려받았다')
  const requests = [tunnel.install(), tunnel.install(), tunnel.start()]
  assert.deepEqual([tunnel.status().installing, tunnel.status().error], [true, ''])
  release()
  for (const status of await Promise.all(requests)) assert.equal(status.state, 'running')
  assert.equal(count, 1)
  assert.equal(spawned.length, 1)
  assert.deepEqual(states, [[true, 'stopped'], [false, 'starting']])
  assert.equal(tunnel.status().installing, false)
  // Already there: nothing is downloaded again.
  await tunnel.install()
  assert.equal(count, 1)
  tunnel.stop()
})

test('외부 접속을 끄거나 종료하면 내려받기를 멈추고 터널을 켜지 않는다', async () => {
  for (const end of ['stop', 'close']) for (const late of [false, true]) {
    let signal, release
    const {tunnel, spawned} = tunnelFixture({
      installImpl: given => new Promise((resolve, reject) => {
        signal = given.signal
        release = resolve
        if (!late) signal.addEventListener('abort', () => reject(signal.reason))
      }),
    })
    const running = tunnel.install()
    assert.equal(tunnel[end]().installing, false)
    assert.equal(signal.aborted, true)
    // The last step may finish just as it is turned off.
    release()
    const status = await running
    assert.deepEqual([status.state, status.error, spawned.length], ['stopped', '', 0])
  }
})

test('설치에 실패하면 이유와 직접 설치 방법을 알리고 다시 시도할 수 있다', async () => {
  let fail = true
  const {tunnel} = tunnelFixture({installImpl: async () => {
    if (fail) throw Error('cloudflared 파일이 너무 커서 설치하지 않았습니다.')
  }})
  const failed = await tunnel.install()
  assert.deepEqual([failed.state, failed.installing, failed.installed], ['error', false, false])
  assert.match(failed.error, /너무 커서 .*winget install --id Cloudflare\.cloudflared/)
  fail = false
  assert.equal((await tunnel.install()).state, 'running')
  tunnel.stop()
})

test('직접 설치 안내는 운영체제마다 다르고 자동 설치가 안 되는 곳에서는 내려받지 않는다', async () => {
  for (const [platform, guide] of [['darwin', /brew install cloudflared/], ['win32', /winget install --id Cloudflare\.cloudflared/], ['linux', /developers\.cloudflare\.com/]]) {
    const {tunnel} = tunnelFixture({platform, installImpl: async () => assert.fail('must not install')})
    const {error} = await tunnel.start()
    assert.match(error, guide)
    assert.doesNotMatch(translate(error), /[가-힣]/)
    assert.match(translate(error), guide)
    assert.match(tunnel.status().guide, guide)
  }
  const {tunnel} = tunnelFixture({platform: 'linux', installImpl: async () => assert.fail('must not install')})
  assert.equal(tunnel.status().installable, false)
  assert.equal((await tunnel.install()).state, 'error')
  // A configured program elsewhere would not be found after an installation.
  assert.equal(tunnelFixture({binary: '/opt/cloudflared', installImpl: assert.fail}).tunnel.status().installable, false)
})
