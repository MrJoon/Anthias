import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {chmodSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync} from 'node:fs'
import {open} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'

// Installs Cloudflare's cloudflared for remote access. The caller asks the user first.
// The download follows the same rules as the desktop updater in desktop/updates.mjs.

const repository = 'cloudflare/cloudflared'
const endpoint = 'https://api.github.com/repos/' + repository + '/releases/latest'
const assetHosts = ['release-assets.githubusercontent.com', 'objects.githubusercontent.com']
const maxFile = 200 * 1024 * 1024

const NETWORK = 'cloudflared를 내려받지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.'
const UNAVAILABLE = '이 컴퓨터에 맞는 cloudflared 파일을 찾지 못했습니다.'
const ADDRESS = 'cloudflared 다운로드 주소가 허용된 곳이 아니어서 설치하지 않았습니다.'
const TOO_LARGE = 'cloudflared 파일이 너무 커서 설치하지 않았습니다.'
const NO_CHECKSUM = 'cloudflared 파일의 체크섬이 공개되지 않아 설치하지 않았습니다.'
const MISMATCH = '내려받은 cloudflared 파일이 공개된 체크섬과 달라 설치하지 않았습니다.'
const SAVE = 'cloudflared 파일을 설치 위치에 저장하지 못했습니다.'

// The message is shown on screen, so every failure has one of the sentences above.
class InstallError extends Error {}

export const installedName = platform => platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'

// How to install it by hand, as shown after an error and where Anthias cannot do it.
export function manualGuide(platform) {
  if (platform === 'darwin') return '직접 설치하려면 터미널에서 brew install cloudflared를 실행한 뒤 다시 확인하세요.'
  if (platform === 'win32') return '직접 설치하려면 터미널에서 winget install --id Cloudflare.cloudflared를 실행한 뒤 다시 확인하세요.'
  return '직접 설치하려면 Cloudflare 공식 안내(https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)를 따른 뒤 다시 확인하세요.'
}

// The release file for this computer, or null where automatic installation is not supported.
export function cloudflaredFile(platform, arch) {
  if (!['arm64', 'x64'].includes(arch)) return null
  if (platform === 'darwin') return `cloudflared-darwin-${arch === 'x64' ? 'amd64' : 'arm64'}.tgz`
  // Windows on Arm runs the x64 program.
  return platform === 'win32' ? 'cloudflared-windows-amd64.exe' : null
}

export function allowedUrl(value, redirected = false) {
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
  if (url.hostname === 'github.com') return url.pathname.startsWith(`/${repository}/releases/download/`)
  return redirected && assetHosts.includes(url.hostname)
}

async function latestFile(file, {fetchImpl, signal, limit}) {
  const response = await fetchImpl(endpoint, {
    headers: {accept: 'application/vnd.github+json'},
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (!response.ok) throw new InstallError(NETWORK)
  const release = await response.json()
  const asset = Array.isArray(release?.assets) &&
    release.assets.find(item => item?.name === file && item.state === 'uploaded')
  if (!asset || release.draft || release.prerelease) throw new InstallError(UNAVAILABLE)
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest)?.[1].toLowerCase()
  if (!sha256) throw new InstallError(NO_CHECKSUM)
  if (asset.size > limit) throw new InstallError(TOO_LARGE)
  return {url: asset.browser_download_url, sha256}
}

// Redirects are followed by hand so that every address is checked before it is requested.
async function request(url, {fetchImpl, signal}) {
  let address = url
  for (let hop = 0; hop <= 5; hop++) {
    if (!allowedUrl(address, hop > 0)) throw new InstallError(ADDRESS)
    const response = await fetchImpl(address, {redirect: 'manual', signal})
    if (response.ok && response.body) return response
    await response.body?.cancel()
    const location = response.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) throw new InstallError(NETWORK)
    address = new URL(location, address).href
  }
  throw new InstallError(ADDRESS)
}

async function download({url, sha256}, path, {fetchImpl, signal, limit}) {
  const response = await request(url, {fetchImpl, signal: AbortSignal.any([signal, AbortSignal.timeout(30 * 60_000)])})
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel()
    throw new InstallError(TOO_LARGE)
  }
  const hash = createHash('sha256')
  const file = await open(path, 'wx', 0o600)
  let size = 0
  try {
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > limit) throw new InstallError(TOO_LARGE)
      hash.update(chunk)
      await file.writeFile(chunk)
    }
  } finally {
    await file.close()
  }
  if (hash.digest('hex') !== sha256) throw new InstallError(MISMATCH)
}

// Takes only the program out of the archive.
const untar = (archive, folder, signal) =>
  promisify(execFile)('/usr/bin/tar', ['-xzf', archive, '-C', folder, 'cloudflared'], {signal, timeout: 60_000})

// Resolves to the installed path. Nothing is extracted or moved into place before the SHA-256
// matches, and an existing file stays as it was if any step fails.
export async function installCloudflared({
  home = homedir(),
  platform = process.platform,
  arch = process.arch,
  fetchImpl = (...args) => globalThis.fetch(...args),
  extractImpl = untar,
  signal = new AbortController().signal,
  limit = maxFile,
} = {}) {
  const file = cloudflaredFile(platform, arch)
  if (!file) throw new InstallError(UNAVAILABLE)
  const folder = join(home, '.anthias')
  const target = join(folder, installedName(platform))
  let temporary
  let failure = NETWORK
  try {
    const asset = await latestFile(file, {fetchImpl, signal, limit})
    failure = SAVE
    mkdirSync(folder, {recursive: true, mode: 0o700})
    // Next to the target, so that the last step is a single rename on the same disk.
    temporary = mkdtempSync(join(folder, 'cloudflared-'))
    const downloaded = join(temporary, file)
    failure = NETWORK
    await download(asset, downloaded, {fetchImpl, signal, limit})
    failure = SAVE
    let program = downloaded
    if (platform === 'darwin') {
      await extractImpl(downloaded, temporary, signal)
      program = join(temporary, 'cloudflared')
      if (!lstatSync(program).isFile()) throw new InstallError(SAVE)
      chmodSync(program, 0o755)
    }
    signal.throwIfAborted()
    renameSync(program, target)
    return target
  } catch (cause) {
    signal.throwIfAborted()
    throw cause instanceof InstallError ? cause : new InstallError(failure, {cause})
  } finally {
    if (temporary) {
      try {
        rmSync(temporary, {recursive: true, force: true})
      } catch {}
    }
  }
}
