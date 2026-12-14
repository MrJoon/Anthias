import {models, efforts} from './planner.js'
import {forecast} from './routing.js'

const EFFORT_LABELS = {
  auto: '자동 선택',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
}

const ui = {
  mounted: false,
  panel: null,
  summaryBadge: null,
  versionList: null,
  providerSelect: null,
  modelSelect: null,
  effortSelect: null,
  selectedVersion: null,
  saveBtn: null,
  clearBtn: null,
  statusEl: null,
  policyLive: null,
  forecastBox: null,
  chatIntent: null,
  chatBtn: null,
  lastState: null,
  lastMainChatKey: null,
  saving: false,
}

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function formatTokens(n) {
  if (!Number.isFinite(n)) return null
  return `${Math.round(n).toLocaleString('ko')} 토큰`
}

function formatUsd(n) {
  if (!Number.isFinite(n)) return '비용 미제공'
  return `≈ $${n.toFixed(4)}`
}

function formatForecast(result) {
  if (!result || typeof result !== 'object') return '측정 불가'
  const tokens = formatTokens(result.tokens)
  const usd = Number.isFinite(result.usd) ? formatUsd(result.usd) : null
  if (tokens && usd) return `${tokens} · ${usd}`
  if (tokens) return `${tokens} · 비용 미제공`
  if (usd) return usd
  return '측정 불가'
}

function normalizeMainChat(mainChat) {
  if (!mainChat || typeof mainChat !== 'object' || !mainChat.name) return null
  return {
    name: String(mainChat.name),
    model: mainChat.model ? String(mainChat.model) : '',
    effort: mainChat.effort ? String(mainChat.effort) : 'auto',
  }
}

function formatMainChatSummary(mainChat) {
  if (!mainChat) return '자동 선택 사용 중'
  const parts = [mainChat.name]
  parts.push(mainChat.model || '자동 모델')
  parts.push(mainChat.effort === 'auto' ? '자동 추론' : mainChat.effort)
  return parts.join(' · ')
}

function safeForecast(spec, jobs) {
  try {
    return forecast(spec, Array.isArray(jobs) ? jobs : [])
  } catch {
    return null
  }
}

function getProviderEntries(state) {
  const map = new Map()
  const versions = state?.versions && typeof state.versions === 'object' ? state.versions : {}

  if (Array.isArray(state?.providers)) {
    for (const p of state.providers) {
      if (!p?.name) continue
      map.set(p.name, {
        name: p.name,
        ready: Boolean(p.ready),
        status: p.status || '',
        version: versions[p.name] || '',
      })
    }
  }

  if (Array.isArray(state?.available)) {
    for (const name of state.available) {
      if (!name) continue
      const existing = map.get(name)
      if (existing) {
        existing.ready = true
      } else {
        map.set(name, {
          name,
          ready: true,
          status: '사용 가능',
          version: versions[name] || '',
        })
      }
    }
  }

  for (const [name, version] of Object.entries(versions)) {
    if (!name) continue
    const existing = map.get(name)
    if (existing) {
      if (!existing.version && version) existing.version = String(version)
    } else {
      map.set(name, {
        name,
        ready: true,
        status: '',
        version: version ? String(version) : '',
      })
    }
  }

  const saved = normalizeMainChat(state?.mainChat)
  if (saved && !map.has(saved.name)) {
    map.set(saved.name, {
      name: saved.name,
      ready: false,
      status: '비활성',
      version: versions[saved.name] || '',
    })
  }

  return Array.from(map.values())
}

function populateModels(providerName, preferredModel = '') {
  const select = ui.modelSelect
  if (!select) return
  const list = providerName ? Array.from(new Set(models[providerName] || [])) : []
  select.replaceChildren(new Option('자동 선택', ''))
  for (const m of list) {
    select.add(new Option(m, m))
  }
  if (preferredModel && !list.includes(preferredModel)) {
    select.add(new Option(preferredModel, preferredModel))
  }
  select.value = preferredModel && providerName ? preferredModel : ''
  select.disabled = ui.saving || !providerName
}

function updateSelectedVersionNote() {
  if (!ui.selectedVersion || !ui.providerSelect) return
  const name = ui.providerSelect.value
  if (!name) {
    ui.selectedVersion.textContent = '메인 대화 에이전트를 지정하지 않으면 자동 선택 정책을 따릅니다.'
    return
  }
  const versions = ui.lastState?.versions && typeof ui.lastState.versions === 'object' ? ui.lastState.versions : {}
  const version = versions[name]
  ui.selectedVersion.textContent = version
    ? `${name} 현재 CLI 버전: ${version}`
    : `${name} CLI 버전: 미확인`
}

function renderVersions(state) {
  if (!ui.versionList) return
  ui.versionList.replaceChildren()
  const versions = state?.versions && typeof state.versions === 'object' ? state.versions : {}
  const entries = Object.entries(versions).filter(([name, ver]) => name && ver)
  if (!entries.length) {
    ui.versionList.hidden = true
    return
  }
  ui.versionList.hidden = false
  const activeName = normalizeMainChat(state?.mainChat)?.name || ''
  for (const [name, ver] of entries) {
    const chip = el('span', 'cd-version-chip' + (name === activeName ? ' is-active' : ''))
    const nameEl = el('strong', '', name)
    const verEl = el('code', '', String(ver))
    chip.append(nameEl, ' ', verEl)
    ui.versionList.append(chip)
  }
}

function renderPolicyLive(state) {
  if (!ui.policyLive) return
  const parts = []
  const reserve = state?.reserve && typeof state.reserve === 'object' ? state.reserve : {}
  const reservedEntries = Object.entries(reserve).filter(([, pct]) => Number(pct) > 0)
  if (reservedEntries.length) {
    parts.push('보존 한도 적용: ' + reservedEntries.map(([name, pct]) => `${name} ${pct}%`).join(', '))
  } else {
    parts.push('보존 한도 미설정 (에이전트 연결 패널에서 CLI별 보존 비율 설정 가능)')
  }

  const paused = state?.paused && typeof state.paused === 'object' ? state.paused : {}
  const pausedEntries = Object.entries(paused)
  if (pausedEntries.length) {
    parts.push('일시 중지: ' + pausedEntries.map(([name, info]) => `${name}(${info?.reason || '제한'})`).join(', '))
  }

  ui.policyLive.textContent = parts.join(' · ')
}

function renderForecast() {
  if (!ui.forecastBox) return
  const state = ui.lastState
  if (!state || state.remote) {
    ui.forecastBox.hidden = true
    return
  }

  const compose = document.getElementById('compose')
  const prompt = compose?.querySelector('textarea')?.value || ''
  const mode = document.getElementById('mode')?.value || 'Auto'
  const model = document.getElementById('model')?.value || ''
  const effort = document.getElementById('effort')?.value || 'auto'
  const jobs = Array.isArray(state.jobs) ? state.jobs : []

  const workEstimate = safeForecast({prompt, mode, model, effort}, jobs)

  const savedMain = normalizeMainChat(state.mainChat)
  const selectedMainName = ui.providerSelect?.value || savedMain?.name || ''
  const selectedMainModel = ui.providerSelect?.value
    ? (ui.modelSelect?.value || '')
    : (savedMain?.model || '')
  const selectedMainEffort = ui.providerSelect?.value
    ? (ui.effortSelect?.value || 'auto')
    : (savedMain?.effort || 'auto')

  const mainEstimate = selectedMainName
    ? safeForecast({
        prompt,
        mode: selectedMainName,
        model: selectedMainModel,
        effort: selectedMainEffort,
      }, jobs)
    : null

  ui.forecastBox.hidden = false
  ui.forecastBox.replaceChildren()

  const workRow = el('div', 'cd-forecast-row')
  workRow.append(
    el('span', 'cd-forecast-label', '로컬 예상 사용량'),
    el('strong', 'cd-forecast-value', formatForecast(workEstimate)),
  )
  ui.forecastBox.append(workRow)

  if (selectedMainName) {
    const mainRow = el('div', 'cd-forecast-row cd-forecast-main')
    mainRow.append(
      el('span', 'cd-forecast-label', `메인 대화 예상 (${selectedMainName})`),
      el('strong', 'cd-forecast-value', formatForecast(mainEstimate)),
    )
    ui.forecastBox.append(mainRow)
  }
}

function syncControlStates() {
  const disabled = ui.saving
  const hasProvider = Boolean(ui.providerSelect?.value)
  if (ui.providerSelect) ui.providerSelect.disabled = disabled
  if (ui.modelSelect) ui.modelSelect.disabled = disabled || !hasProvider
  if (ui.effortSelect) ui.effortSelect.disabled = disabled || !hasProvider
  if (ui.saveBtn) ui.saveBtn.disabled = disabled
  if (ui.clearBtn) ui.clearBtn.disabled = disabled
}

async function submitMainChat(body, isClear) {
  if (ui.saving) return false
  ui.saving = true
  syncControlStates()
  if (ui.statusEl) {
    ui.statusEl.textContent = isClear ? '설정 해제 중…' : '저장 중…'
    ui.statusEl.dataset.tone = 'info'
  }
  try {
    const response = await fetch('/main-chat', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      const message = ({
        400: '유효하지 않은 설정입니다. 에이전트와 모델을 확인해 주세요.',
        403: '로컬 환경에서만 메인 대화 설정을 변경할 수 있습니다.',
        409: '실행 중인 작업이 있어 설정을 변경할 수 없습니다.',
      })[response.status] || '메인 대화 설정을 저장하지 못했습니다.'
      if (ui.statusEl) {
        ui.statusEl.textContent = message
        ui.statusEl.dataset.tone = 'error'
      }
      return false
    }

    const nextMainChat = body.name
      ? {name: body.name, model: body.model || '', effort: body.effort || 'auto'}
      : null
    if (ui.lastState) {
      ui.lastState = {...ui.lastState, mainChat: nextMainChat}
    }
    ui.lastMainChatKey = JSON.stringify(nextMainChat)
    if (ui.providerSelect) ui.providerSelect.value = nextMainChat?.name || ''
    populateModels(nextMainChat?.name || '', nextMainChat?.model || '')
    if (ui.effortSelect) ui.effortSelect.value = nextMainChat?.effort || 'auto'
    if (ui.summaryBadge) ui.summaryBadge.textContent = formatMainChatSummary(nextMainChat)
    updateSelectedVersionNote()
    renderVersions(ui.lastState)
    updateChatButton(ui.lastState)
    renderForecast()
    if (ui.statusEl) {
      ui.statusEl.textContent = nextMainChat
        ? '메인 대화 설정이 저장되었습니다.'
        : '메인 대화 설정이 해제되었습니다.'
      ui.statusEl.dataset.tone = 'ok'
    }
    return true
  } catch {
    if (ui.statusEl) {
      ui.statusEl.textContent = '서버 연결을 확인해 주세요.'
      ui.statusEl.dataset.tone = 'error'
    }
    return false
  } finally {
    ui.saving = false
    syncControlStates()
  }
}

function updateChatButton(state) {
  if (!ui.chatBtn || !ui.chatIntent) return
  if (!state || state.remote) {
    ui.chatBtn.hidden = true
    ui.chatIntent.value = ''
    return
  }
  ui.chatBtn.hidden = false
  const mainChat = normalizeMainChat(state.mainChat)
  const running = Array.isArray(state.jobs) && state.jobs.some(j => j.chat && j.status === '실행 중')
  const available = Array.isArray(state.available) ? state.available : []
  const hasAnyProvider = Boolean(mainChat?.name && available.includes(mainChat.name))
  ui.chatBtn.disabled = running || !hasAnyProvider
  ui.chatBtn.textContent = mainChat
    ? `대화 보내기 · ${mainChat.name}`
    : '대화 보내기'
}

function handleChatClick() {
  const compose = document.getElementById('compose')
  if (!compose || !ui.chatIntent || ui.chatBtn?.disabled) return
  ui.chatIntent.value = 'yes'
  try {
    if (typeof compose.requestSubmit === 'function') {
      compose.requestSubmit()
    } else {
      compose.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}))
    }
  } finally {
    ui.chatIntent.value = ''
  }
}

function ensureDom() {
  if (ui.mounted && ui.panel?.isConnected) return

  const panel = el('details', 'panel cd-panel')
  panel.id = 'conductor'
  panel.hidden = true

  const summary = el('summary', 'cd-summary')
  const titleSpan = el('span', 'cd-summary-title', '메인 대화 설정 · 자동 워커 정책')
  const summaryBadge = el('span', 'cd-badge', '자동 선택 사용 중')
  summaryBadge.id = 'cd-summary-badge'
  summary.append(titleSpan, summaryBadge)

  const body = el('div', 'cd-body')

  const versionList = el('div', 'cd-version-list')
  versionList.id = 'cd-versions'
  versionList.setAttribute('aria-label', '설치된 CLI 버전')
  versionList.hidden = true

  const formBox = el('div', 'cd-form')
  const grid = el('div', 'cd-grid')

  const providerLabel = el('label', 'cd-field', '메인 대화 에이전트')
  const providerSelect = el('select')
  providerSelect.id = 'cd-provider'
  providerSelect.setAttribute('aria-label', '메인 대화 에이전트')
  providerLabel.append(providerSelect)

  const modelLabel = el('label', 'cd-field', '모델')
  const modelSelect = el('select')
  modelSelect.id = 'cd-model'
  modelSelect.setAttribute('aria-label', '메인 대화 모델')
  modelLabel.append(modelSelect)

  const effortLabel = el('label', 'cd-field', '추론 강도')
  const effortSelect = el('select')
  effortSelect.id = 'cd-effort'
  effortSelect.setAttribute('aria-label', '메인 대화 추론 강도')
  for (const level of efforts) {
    effortSelect.add(new Option(EFFORT_LABELS[level] || level, level))
  }
  effortLabel.append(effortSelect)

  grid.append(providerLabel, modelLabel, effortLabel)

  const selectedVersion = el('p', 'cd-version-note')
  selectedVersion.id = 'cd-selected-version'

  const actions = el('div', 'cd-actions')
  const saveBtn = el('button', 'cd-save-btn', '메인 대화 저장')
  saveBtn.type = 'button'
  saveBtn.id = 'cd-save'

  const clearBtn = el('button', 'light cd-clear-btn', '설정 해제')
  clearBtn.type = 'button'
  clearBtn.id = 'cd-clear'

  const statusEl = el('span', 'cd-status')
  statusEl.id = 'cd-status'
  statusEl.setAttribute('role', 'status')
  statusEl.setAttribute('aria-live', 'polite')

  actions.append(saveBtn, clearBtn, statusEl)
  formBox.append(grid, selectedVersion, actions)

  const policy = el('section', 'cd-policy')
  policy.setAttribute('aria-label', '자동 워커 및 할당량 보호 정책')
  policy.append(el('h3', 'cd-policy-title', '자동 워커 및 할당량 보호 정책'))
  const list = el('ul', 'cd-policy-list')
  list.append(
    el('li', '', '대화는 지정한 모델이 맡습니다. 자동 작업은 품질이 비슷하면 다른 CLI를 우선해 대화 한도를 아낍니다.'),
    el('li', '', '자동 워커는 작업 유형별 성공률·평가·예상 비용과 잔여 한도를 종합해 적합한 CLI를 선택합니다.'),
    el('li', '', '5시간·주간 잔여 한도가 자동 모드 보존 한도 이하이거나 한도 도달·인증 오류가 발생한 CLI는 자동 워커에서 제외·일시 중지하여 쿼터를 보호합니다.'),
  )
  const policyLive = el('p', 'cd-policy-live')
  policyLive.id = 'cd-policy-live'
  policy.append(list, policyLive)

  body.append(versionList, formBox, policy)
  panel.append(summary, body)

  const providersPanel = document.getElementById('providers')
  const room = document.getElementById('room')
  if (providersPanel?.parentNode) {
    providersPanel.parentNode.insertBefore(panel, providersPanel)
  } else if (room) {
    room.append(panel)
  } else {
    document.body.append(panel)
  }

  const compose = document.getElementById('compose')
  let forecastBox = document.getElementById('conductor-forecast')
  let chatIntent = document.getElementById('chatIntent')
  let chatBtn = document.getElementById('cd-chat-submit')

  if (compose) {
    if (!forecastBox) {
      forecastBox = el('section', 'cd-forecast')
      forecastBox.id = 'conductor-forecast'
      forecastBox.setAttribute('aria-label', '로컬 예상 사용량')
      forecastBox.hidden = true
      const previewEl = document.getElementById('preview')
      const compareEl = document.getElementById('compare')
      const footerEl = compose.querySelector('footer')
      if (previewEl?.parentNode === compose) {
        previewEl.insertAdjacentElement('afterend', forecastBox)
      } else if (compareEl?.parentNode === compose) {
        compose.insertBefore(forecastBox, compareEl)
      } else if (footerEl?.parentNode === compose) {
        compose.insertBefore(forecastBox, footerEl)
      } else {
        compose.append(forecastBox)
      }
    }

    if (!chatIntent) {
      chatIntent = document.createElement('input')
      chatIntent.type = 'hidden'
      chatIntent.id = 'chatIntent'
      chatIntent.name = 'chatIntent'
      chatIntent.value = ''
      compose.append(chatIntent)
    }

    const footer = compose.querySelector('footer')
    if (footer && !chatBtn) {
      chatBtn = el('button', 'light cd-chat-btn', '대화 보내기')
      chatBtn.type = 'button'
      chatBtn.id = 'cd-chat-submit'
      chatBtn.hidden = true
      footer.append(chatBtn)
    }

    const textarea = compose.querySelector('textarea')
    textarea?.addEventListener('input', renderForecast)
    document.getElementById('mode')?.addEventListener('change', renderForecast)
    document.getElementById('model')?.addEventListener('change', renderForecast)
    document.getElementById('effort')?.addEventListener('change', renderForecast)
  }

  providerSelect.addEventListener('change', () => {
    populateModels(providerSelect.value, '')
    if (!providerSelect.value) {
      effortSelect.value = 'auto'
    }
    syncControlStates()
    updateSelectedVersionNote()
    renderForecast()
  })

  modelSelect.addEventListener('change', renderForecast)
  effortSelect.addEventListener('change', renderForecast)

  saveBtn.addEventListener('click', () => {
    const name = providerSelect.value
    const payload = name
      ? {name, model: modelSelect.value || '', effort: effortSelect.value || 'auto'}
      : {name: ''}
    void submitMainChat(payload, !name)
  })

  clearBtn.addEventListener('click', () => {
    void submitMainChat({name: ''}, true)
  })

  chatBtn?.addEventListener('click', handleChatClick)

  ui.mounted = true
  ui.panel = panel
  ui.summaryBadge = summaryBadge
  ui.versionList = versionList
  ui.providerSelect = providerSelect
  ui.modelSelect = modelSelect
  ui.effortSelect = effortSelect
  ui.selectedVersion = selectedVersion
  ui.saveBtn = saveBtn
  ui.clearBtn = clearBtn
  ui.statusEl = statusEl
  ui.policyLive = policyLive
  ui.forecastBox = forecastBox
  ui.chatIntent = chatIntent
  ui.chatBtn = chatBtn
}

export function mountConductor(state) {
  if (typeof document === 'undefined') return
  ensureDom()
  ui.lastState = state || null

  const isLocal = Boolean(state && !state.remote)
  if (ui.panel) ui.panel.hidden = !isLocal
  if (!isLocal) {
    if (ui.forecastBox) ui.forecastBox.hidden = true
    updateChatButton(state)
    return
  }

  const mainChat = normalizeMainChat(state.mainChat)
  const mainChatKey = JSON.stringify(mainChat)
  const shouldSyncSelection = ui.lastMainChatKey !== mainChatKey

  const currentProviderValue = shouldSyncSelection
    ? (mainChat?.name || '')
    : (ui.providerSelect?.value ?? '')
  const currentModelValue = shouldSyncSelection
    ? (mainChat?.model || '')
    : (ui.modelSelect?.value ?? '')
  const currentEffortValue = shouldSyncSelection
    ? (mainChat?.effort || 'auto')
    : (ui.effortSelect?.value || 'auto')

  const entries = getProviderEntries(state)
  ui.providerSelect.replaceChildren(new Option('지정 안 함 (자동 선택)', ''))
  for (const entry of entries) {
    const labelParts = [entry.name]
    if (entry.version) labelParts.push(`v${entry.version}`)
    if (!entry.ready && entry.status) labelParts.push(entry.status)
    const option = new Option(labelParts.join(' · '), entry.name)
    if (!entry.ready && entry.name !== currentProviderValue && entry.name !== mainChat?.name) {
      option.disabled = true
    }
    ui.providerSelect.add(option)
  }

  const hasCurrentOption = Array.from(ui.providerSelect.options).some(o => o.value === currentProviderValue)
  if (currentProviderValue && !hasCurrentOption) {
    ui.providerSelect.add(new Option(currentProviderValue, currentProviderValue))
  }
  ui.providerSelect.value = currentProviderValue

  populateModels(ui.providerSelect.value, currentModelValue)
  ui.effortSelect.value = efforts.includes(currentEffortValue) ? currentEffortValue : 'auto'

  if (shouldSyncSelection) {
    ui.lastMainChatKey = mainChatKey
  }

  if (ui.summaryBadge) {
    ui.summaryBadge.textContent = formatMainChatSummary(mainChat)
  }

  syncControlStates()
  renderVersions(state)
  updateSelectedVersionNote()
  renderPolicyLive(state)
  updateChatButton(state)
  renderForecast()
}
