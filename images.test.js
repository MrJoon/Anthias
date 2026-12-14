import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, dirname } from 'node:path'
import { JSDOM } from 'jsdom'
import { saveImage, imageArgs, imagePrompt } from './images.js'

const HTML = readFileSync('public/index.html', 'utf8')
let seq = 0

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
])
const VALID_PNG_URL = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`

const VALID_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9
])
const VALID_JPEG_URL = `data:image/jpeg;base64,${VALID_JPEG_BYTES.toString('base64')}`

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'anthias-img-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function setupDom(t) {
  const dom = new JSDOM(HTML, { url: 'http://127.0.0.1:4317', pretendToBeVisual: true })
  const { window } = dom
  const globals = {
    window,
    document: window.document,
    FileReader: window.FileReader,
    File: window.File,
  }
  const old = {}
  for (const [key, value] of Object.entries(globals)) {
    old[key] = globalThis[key]
    globalThis[key] = value
  }
  t.after(() => {
    Object.assign(globalThis, old)
    window.close()
  })

  const mode = window.document.querySelector('#mode')
  for (const name of ['Codex', 'Gemini', 'Claude', 'Grok']) {
    mode.add(new window.Option(name, name))
  }
  window.document.querySelector('#room').hidden = false
  window.document.querySelector('#compose').hidden = false

  return {
    window,
    document: window.document,
    el: (sel) => window.document.querySelector(sel),
    all: (sel) => Array.from(window.document.querySelectorAll(sel))
  }
}

function setInputFile(input, file) {
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [file]
  })
  input.dispatchEvent(new input.ownerDocument.defaultView.Event('change', { bubbles: true }))
}

async function waitForFileLoad() {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

test('saveImage persists valid PNG and JPEG in private randomized files outside repo', (t) => {
  const dir = makeTempDir(t)

  const pngPath = saveImage(dir, VALID_PNG_URL)
  const jpegPath = saveImage(dir, VALID_JPEG_URL)
  const pngPath2 = saveImage(dir, VALID_PNG_URL)

  assert.ok(isAbsolute(pngPath))
  assert.ok(pngPath.endsWith('.png'))
  assert.ok(jpegPath.endsWith('.jpg'))
  assert.notEqual(pngPath, pngPath2)
  assert.deepEqual(readFileSync(pngPath), VALID_PNG_BYTES)
  assert.deepEqual(readFileSync(jpegPath), VALID_JPEG_BYTES)
  assert.equal(statSync(pngPath).mode & 0o777, 0o600)
  assert.equal(statSync(jpegPath).mode & 0o777, 0o600)
})

test('saveImage accepts exact 1MiB image and rejects over 1MiB', (t) => {
  const dir = makeTempDir(t)

  const exact = Buffer.alloc(1024 * 1024, 0x00)
  VALID_PNG_BYTES.copy(exact)
  const exactUrl = `data:image/png;base64,${exact.toString('base64')}`
  const saved = saveImage(dir, exactUrl)
  assert.equal(readFileSync(saved).length, 1024 * 1024)

  const tooBig = Buffer.alloc(1024 * 1024 + 1, 0x00)
  VALID_PNG_BYTES.copy(tooBig)
  const tooBigUrl = `data:image/png;base64,${tooBig.toString('base64')}`
  assert.throws(() => saveImage(dir, tooBigUrl))
})

test('saveImage strictly rejects invalid MIME, spoofed magic bytes, malformed base64, and repo dirs', (t) => {
  const dir = makeTempDir(t)

  assert.throws(() => saveImage(dir, null))
  assert.throws(() => saveImage(dir, ''))
  assert.throws(() => saveImage(dir, 'data:image/gif;base64,R0lGODlhAQABAAAAACw='))
  assert.throws(() => saveImage(dir, 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='))
  assert.throws(() => saveImage(dir, `data:image/jpeg;base64,${VALID_PNG_BYTES.toString('base64')}`))
  assert.throws(() => saveImage(dir, `data:image/png;base64,${VALID_JPEG_BYTES.toString('base64')}`))
  assert.throws(() => saveImage(dir, `data:image/png;base64,${Buffer.from('not-an-image').toString('base64')}`))
  assert.throws(() => saveImage(dir, `data:image/png;base64, ${VALID_PNG_BYTES.toString('base64')}`))
  assert.throws(() => saveImage(dir, 'data:image/png;base64,!!!'))
  assert.throws(() => saveImage('relative/dir', VALID_PNG_URL))
  assert.throws(() => saveImage(`${dir}\0evil`, VALID_PNG_URL))
  assert.throws(() => saveImage(process.cwd(), VALID_PNG_URL))
  assert.throws(() => saveImage(join(process.cwd(), 'tmp-sub'), VALID_PNG_URL))

  const linkPath = join(dir, 'repo-link')
  symlinkSync(process.cwd(), linkPath)
  assert.throws(() => saveImage(linkPath, VALID_PNG_URL))
})

test('imageArgs returns Codex --image flag for index 1 insertion and empty array otherwise', () => {
  const samplePath = '/tmp/anthias-img-sample.png'
  const codexArgs = ['exec', '--ephemeral', '--sandbox', 'workspace-write']
  codexArgs.splice(1, 0, ...imageArgs('Codex', samplePath))

  assert.deepEqual(codexArgs, [
    'exec',
    '--image',
    samplePath,
    '--ephemeral',
    '--sandbox',
    'workspace-write'
  ])
  assert.deepEqual(imageArgs('Gemini', samplePath), [])
  assert.deepEqual(imageArgs('Claude', samplePath), [])
  assert.deepEqual(imageArgs('Grok', samplePath), [])
  assert.deepEqual(imageArgs('Auto', samplePath), [])
  assert.deepEqual(imageArgs('Codex', ''), [])
  assert.deepEqual(imageArgs('Codex', 'relative.png'), [])
  assert.deepEqual(imageArgs('Codex', '/tmp/a\nb.png'), [])
})

test('imagePrompt returns Korean read instruction for Gemini and attachment note for Codex only', () => {
  const samplePath = '/tmp/anthias-img-sample.png'

  const geminiText = imagePrompt('Gemini', samplePath)
  assert.ok(geminiText.includes(samplePath))
  assert.ok(geminiText.includes('읽어'))

  const codexText = imagePrompt('Codex', samplePath)
  assert.ok(codexText.includes(samplePath))
  assert.ok(codexText.includes('이미지'))

  assert.equal(imagePrompt('Claude', samplePath), '')
  assert.equal(imagePrompt('Grok', samplePath), '')
  assert.equal(imagePrompt('Auto', samplePath), '')
  assert.equal(imagePrompt('Gemini', ''), '')
  assert.equal(imagePrompt('Gemini', 'relative.png'), '')
})

test('mountImages is idempotent across refreshes and hides UI in remote mode', async (t) => {
  const { el, all } = setupDom(t)
  const { mountImages, imagePayload } = await import(`./public/images.js?case=${++seq}`)

  const localState = { remote: false, projectId: 'p1', available: ['Codex', 'Gemini', 'Claude'] }
  mountImages(localState)
  mountImages(localState)
  mountImages(localState)

  assert.equal(all('#imageAttachment').length, 1)
  assert.equal(el('#imageAttachment').hidden, false)
  assert.equal(el('#imageAttachBtn').disabled, true)
  assert.equal(imagePayload(), null)

  mountImages({ remote: true, projectId: 'p1', available: ['Codex', 'Gemini'] })
  assert.equal(el('#imageAttachment').hidden, true)
  assert.equal(imagePayload(), null)
})

test('mountImages enables upload only for explicit local Gemini or Codex and returns payload on submit', async (t) => {
  const { window, el } = setupDom(t)
  const { mountImages, imagePayload } = await import(`./public/images.js?case=${++seq}`)
  const state = { remote: false, projectId: 'p1', available: ['Codex', 'Gemini', 'Claude'] }

  mountImages(state)
  const mode = el('#mode')
  const input = el('#imageInput')
  const attachBtn = el('#imageAttachBtn')

  mode.value = 'Claude'
  mode.dispatchEvent(new window.Event('change', { bubbles: true }))
  assert.equal(attachBtn.disabled, true)

  mode.value = 'Gemini'
  mode.dispatchEvent(new window.Event('change', { bubbles: true }))
  assert.equal(attachBtn.disabled, false)

  const pngFile = new window.File([VALID_PNG_BYTES], 'shot.png', { type: 'image/png' })
  setInputFile(input, pngFile)
  await waitForFileLoad()

  assert.equal(imagePayload(), VALID_PNG_URL)
  assert.ok(el('#imageStatus').textContent.includes('shot.png'))
  assert.equal(el('#imageRemoveBtn').hidden, false)

  mode.value = 'Auto'
  mode.dispatchEvent(new window.Event('change', { bubbles: true }))
  assert.equal(imagePayload(), null)
  assert.equal(attachBtn.disabled, true)

  mode.value = 'Codex'
  mode.dispatchEvent(new window.Event('change', { bubbles: true }))
  assert.equal(imagePayload(), VALID_PNG_URL)

  el('#compose').dispatchEvent(new window.Event('anthias:submitted'))
  assert.equal(imagePayload(), null)
  assert.equal(el('#imageRemoveBtn').hidden, true)
})

test('public/images.js rejects invalid type, >1MiB file, and spoofed bytes and clears on remove or project switch', async (t) => {
  const { window, el } = setupDom(t)
  const { mountImages, imagePayload } = await import(`./public/images.js?case=${++seq}`)
  const state = { remote: false, projectId: 'p1', available: ['Codex', 'Gemini'] }

  mountImages(state)
  const mode = el('#mode')
  mode.value = 'Codex'
  mode.dispatchEvent(new window.Event('change', { bubbles: true }))

  const input = el('#imageInput')

  setInputFile(input, new window.File([Buffer.from('hello')], 'note.txt', { type: 'text/plain' }))
  await waitForFileLoad()
  assert.equal(imagePayload(), null)
  assert.ok(el('#imageStatus').textContent.includes('JPEG 또는 PNG'))

  const huge = new Uint8Array(1024 * 1024 + 1)
  huge.set(VALID_JPEG_BYTES)
  setInputFile(input, new window.File([huge], 'huge.jpg', { type: 'image/jpeg' }))
  await waitForFileLoad()
  assert.equal(imagePayload(), null)
  assert.ok(el('#imageStatus').textContent.includes('1MiB'))

  setInputFile(input, new window.File([Buffer.from('fake png data')], 'fake.png', { type: 'image/png' }))
  await waitForFileLoad()
  assert.equal(imagePayload(), null)
  assert.ok(el('#imageStatus').textContent.includes('올바른'))

  setInputFile(input, new window.File([VALID_JPEG_BYTES], 'photo.jpg', { type: 'image/jpeg' }))
  await waitForFileLoad()
  assert.equal(imagePayload(), VALID_JPEG_URL)

  el('#imageRemoveBtn').click()
  assert.equal(imagePayload(), null)

  setInputFile(input, new window.File([VALID_JPEG_BYTES], 'photo2.jpg', { type: 'image/jpeg' }))
  await waitForFileLoad()
  assert.equal(imagePayload(), VALID_JPEG_URL)

  mountImages({ ...state, projectId: 'p2' })
  assert.equal(imagePayload(), null)
})
