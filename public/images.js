const MAX_IMAGE_BYTES = 1024 * 1024
const MAX_BASE64_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png'])
const SUPPORTED_MODES = new Set(['Gemini', 'Codex'])
const DATA_URL_RE = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

let mountedForm = null
let lastProjectId
let currentState = null
let attachment = null
let errorMessage = ''
let loadSeq = 0

let ui = null

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  return kb >= 100 ? `${Math.round(kb)} KB` : `${kb.toFixed(1)} KB`
}

function decodedByteLength(b64) {
  let padding = 0
  if (b64.endsWith('==')) padding = 2
  else if (b64.endsWith('=')) padding = 1
  return (b64.length * 3) / 4 - padding
}

function hasValidMagic(mime, b64) {
  const decodeFn = typeof globalThis.atob === 'function'
    ? globalThis.atob
    : typeof window !== 'undefined' && typeof window.atob === 'function'
      ? window.atob.bind(window)
      : null
  if (!decodeFn) return false
  let head
  try {
    head = decodeFn(b64.slice(0, 16))
  } catch {
    return false
  }
  if (mime === 'image/png') {
    if (head.length < PNG_MAGIC.length) return false
    for (let i = 0; i < PNG_MAGIC.length; i++) {
      if (head.charCodeAt(i) !== PNG_MAGIC[i]) return false
    }
    return true
  }
  if (mime === 'image/jpeg') {
    return (
      head.length >= 4 &&
      head.charCodeAt(0) === 0xff &&
      head.charCodeAt(1) === 0xd8 &&
      head.charCodeAt(2) === 0xff
    )
  }
  return false
}

function validateDataURL(dataUrl) {
  if (typeof dataUrl !== 'string') return null
  const match = DATA_URL_RE.exec(dataUrl)
  if (!match) return null
  const [, mime, b64] = match
  if (b64.length === 0 || b64.length % 4 !== 0 || b64.length > MAX_BASE64_LENGTH) return null
  const bytes = decodedByteLength(b64)
  if (bytes <= 0 || bytes > MAX_IMAGE_BYTES) return null
  if (!hasValidMagic(mime, b64)) return null
  return { mime, bytes }
}

function currentMode() {
  if (typeof document === 'undefined') return ''
  return document.querySelector('#mode')?.value || ''
}

function isSupported() {
  if (!currentState || currentState.remote) return false
  const mode = currentMode()
  if (!SUPPORTED_MODES.has(mode)) return false
  if (Array.isArray(currentState.available) && !currentState.available.includes(mode)) return false
  return true
}

function clearAttachment(clearError = true) {
  loadSeq += 1
  attachment = null
  if (clearError) errorMessage = ''
  if (ui?.input) ui.input.value = ''
  render()
}

function render() {
  if (!ui) return
  const remote = Boolean(currentState?.remote)
  ui.section.hidden = remote
  if (remote) return

  const supported = isSupported()
  const mode = currentMode()
  ui.input.disabled = !supported
  ui.chooseBtn.disabled = !supported
  ui.removeBtn.hidden = !attachment

  if (errorMessage) {
    ui.status.textContent = errorMessage
    return
  }

  if (attachment) {
    const kind = attachment.mime === 'image/png' ? 'PNG' : 'JPEG'
    const summary = `${attachment.name} (${kind} · ${formatSize(attachment.size)})`
    ui.status.textContent = supported
      ? `첨부됨 · ${summary} · ${mode}에 전달됩니다.`
      : `선택됨 · ${summary} · Gemini 또는 Codex를 직접 선택해야 함께 전달됩니다.`
    return
  }

  ui.status.textContent = supported
    ? `${mode} 작업에 로컬 이미지를 첨부할 수 있습니다. (JPEG · PNG, 최대 1MiB)`
    : '이미지 첨부는 로컬 환경에서 Gemini 또는 Codex를 직접 선택했을 때만 지원됩니다. (JPEG · PNG, 최대 1MiB)'
}

function handleFile(file) {
  if (!file) return
  if (!isSupported()) {
    errorMessage = 'Gemini 또는 Codex를 직접 선택한 상태에서만 이미지를 첨부할 수 있습니다.'
    if (ui?.input) ui.input.value = ''
    render()
    return
  }
  if (!ALLOWED_MIMES.has(file.type)) {
    clearAttachment(false)
    errorMessage = 'JPEG 또는 PNG 이미지만 첨부할 수 있습니다.'
    render()
    return
  }
  if (!file.size) {
    clearAttachment(false)
    errorMessage = '빈 이미지 파일은 첨부할 수 없습니다.'
    render()
    return
  }
  if (file.size > MAX_IMAGE_BYTES) {
    clearAttachment(false)
    errorMessage = '이미지는 최대 1MiB까지 첨부할 수 있습니다.'
    render()
    return
  }

  const Reader =
    (typeof window !== 'undefined' && window.FileReader) || globalThis.FileReader
  if (!Reader) {
    clearAttachment(false)
    errorMessage = '이 브라우저에서는 이미지를 읽을 수 없습니다.'
    render()
    return
  }

  const seq = ++loadSeq
  const reader = new Reader()
  reader.onload = () => {
    if (seq !== loadSeq) return
    const result = typeof reader.result === 'string' ? reader.result : ''
    const parsed = validateDataURL(result)
    if (!parsed) {
      attachment = null
      errorMessage = '올바른 JPEG 또는 PNG 이미지 파일이 아닙니다.'
      if (ui?.input) ui.input.value = ''
      render()
      return
    }
    attachment = {
      dataUrl: result,
      mime: parsed.mime,
      name: file.name || 'image',
      size: parsed.bytes
    }
    errorMessage = ''
    render()
  }
  reader.onerror = () => {
    if (seq !== loadSeq) return
    attachment = null
    errorMessage = '이미지 파일을 읽지 못했습니다.'
    if (ui?.input) ui.input.value = ''
    render()
  }
  reader.readAsDataURL(file)
}

function ensureMounted(compose) {
  if (mountedForm === compose && ui && compose.contains(ui.section)) return

  const existing = compose.querySelector('#imageAttachment')
  if (existing) existing.remove()

  const section = document.createElement('section')
  section.id = 'imageAttachment'
  section.setAttribute('aria-label', '로컬 이미지 첨부')

  const controls = document.createElement('div')
  controls.className = 'actions'

  const input = document.createElement('input')
  input.id = 'imageInput'
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,.jpg,.jpeg,.png'
  input.hidden = true
  input.setAttribute('aria-label', '첨부할 이미지 선택')

  const chooseBtn = document.createElement('button')
  chooseBtn.id = 'imageAttachBtn'
  chooseBtn.type = 'button'
  chooseBtn.className = 'light'
  chooseBtn.textContent = '이미지 첨부'

  const removeBtn = document.createElement('button')
  removeBtn.id = 'imageRemoveBtn'
  removeBtn.type = 'button'
  removeBtn.className = 'light'
  removeBtn.textContent = '첨부 제거'
  removeBtn.hidden = true

  const status = document.createElement('p')
  status.id = 'imageStatus'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')

  controls.append(input, chooseBtn, removeBtn)
  section.append(controls, status)

  const choices = compose.querySelector('.choices')
  const footer = compose.querySelector('footer')
  if (choices?.nextSibling) compose.insertBefore(section, choices.nextSibling)
  else if (footer) compose.insertBefore(section, footer)
  else compose.append(section)

  chooseBtn.addEventListener('click', () => {
    if (!input.disabled) input.click()
  })
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    if (file) handleFile(file)
  })
  removeBtn.addEventListener('click', () => {
    clearAttachment(true)
  })

  const modeSelect = compose.querySelector('#mode')
  if (modeSelect) {
    modeSelect.addEventListener('change', () => {
      errorMessage = ''
      render()
    })
  }

  compose.addEventListener('anthias:submitted', () => {
    clearAttachment(true)
  })
  compose.addEventListener('reset', () => {
    clearAttachment(true)
  })

  mountedForm = compose
  lastProjectId = undefined
  attachment = null
  errorMessage = ''
  loadSeq = 0
  ui = { section, input, chooseBtn, removeBtn, status }
}

export function mountImages(state) {
  if (typeof document === 'undefined') return
  const compose = document.querySelector('#compose')
  if (!compose) return

  ensureMounted(compose)

  const nextState = state && typeof state === 'object' ? state : {}
  const prevProjectId = lastProjectId
  currentState = nextState

  if (nextState.remote) {
    attachment = null
    errorMessage = ''
    if (ui?.input) ui.input.value = ''
  } else if (
    prevProjectId !== undefined &&
    nextState.projectId !== undefined &&
    prevProjectId !== nextState.projectId
  ) {
    attachment = null
    errorMessage = ''
    if (ui?.input) ui.input.value = ''
  }

  if (nextState.projectId !== undefined) {
    lastProjectId = nextState.projectId
  }

  render()
}

export function imagePayload() {
  if (!attachment || !isSupported()) return null
  return validateDataURL(attachment.dataUrl) ? attachment.dataUrl : null
}
