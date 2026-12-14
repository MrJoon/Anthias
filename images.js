import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'

const MAX_IMAGE_BYTES = 1024 * 1024
const MAX_BASE64_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4
const DATA_URL_RE = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/

const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png'
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function isWithin(target, parent) {
  return target === parent || target.startsWith(parent + sep)
}

function hasValidMagic(mime, buf) {
  if (mime === 'image/png') {
    if (buf.length < PNG_MAGIC.length) return false
    for (let i = 0; i < PNG_MAGIC.length; i++) {
      if (buf[i] !== PNG_MAGIC[i]) return false
    }
    return true
  }
  if (mime === 'image/jpeg') {
    return buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  }
  return false
}

function parseImageDataURL(dataURL) {
  if (typeof dataURL !== 'string') {
    throw new Error('이미지 데이터 형식이 올바르지 않습니다.')
  }
  const match = DATA_URL_RE.exec(dataURL)
  if (!match) {
    throw new Error('JPEG 또는 PNG base64 데이터 URL만 허용됩니다.')
  }
  const [, mime, b64] = match
  if (b64.length === 0 || b64.length % 4 !== 0 || b64.length > MAX_BASE64_LENGTH) {
    throw new Error('이미지 크기가 허용 범위를 초과했거나 형식이 손상되었습니다.')
  }
  const buf = Buffer.from(b64, 'base64')
  if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
    throw new Error('이미지는 최대 1MiB까지 첨부할 수 있습니다.')
  }
  if (buf.toString('base64') !== b64) {
    throw new Error('이미지 base64 인코딩이 올바르지 않습니다.')
  }
  if (!hasValidMagic(mime, buf)) {
    throw new Error('이미지 파일 서명이 선언된 형식과 일치하지 않습니다.')
  }
  return { mime, ext: EXTENSIONS[mime], buf }
}

function isValidImagePath(path) {
  return typeof path === 'string' && path.length > 0 && isAbsolute(path) && !/[\0\r\n]/.test(path)
}

export function saveImage(dir, dataURL) {
  if (typeof dir !== 'string' || !dir || !isAbsolute(dir) || dir.includes('\0')) {
    throw new Error('유효한 절대 임시 폴더 경로가 필요합니다.')
  }

  const cwdResolved = resolve(process.cwd())
  const cwdReal = realpathSync(cwdResolved)
  const dirResolved = resolve(dir)
  if (isWithin(dirResolved, cwdResolved) || isWithin(dirResolved, cwdReal)) {
    throw new Error('이미지는 저장소 외부의 임시 폴더에만 저장할 수 있습니다.')
  }

  const { ext, buf } = parseImageDataURL(dataURL)

  mkdirSync(dirResolved, { recursive: true, mode: 0o700 })
  const root = realpathSync(dirResolved)
  if (isWithin(root, cwdResolved) || isWithin(root, cwdReal)) {
    throw new Error('이미지는 저장소 외부의 임시 폴더에만 저장할 수 있습니다.')
  }
  if (!lstatSync(root).isDirectory()) {
    throw new Error('유효한 임시 폴더가 아닙니다.')
  }

  const filename = `anthias-img-${randomBytes(16).toString('hex')}.${ext}`
  const filePath = join(root, filename)
  writeFileSync(filePath, buf, { mode: 0o600, flag: 'wx' })
  return filePath
}

export function imageArgs(name, path) {
  if (name !== 'Codex' || !isValidImagePath(path)) return []
  return ['--image', path]
}

export function imagePrompt(name, path) {
  if (!isValidImagePath(path)) return ''
  if (name === 'Gemini') {
    return `\n첨부 이미지 파일 경로: ${path}\n이 경로의 이미지 파일을 먼저 읽어 시각적 내용을 확인한 뒤 요청을 처리하세요.`
  }
  if (name === 'Codex') {
    return `\n첨부된 이미지를 참고하여 요청을 처리하세요. (첨부 이미지: ${path})`
  }
  return ''
}
