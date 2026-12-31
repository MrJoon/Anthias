import {authorized} from './auth.js'
import {LOCKED, efforts, modelEntries, noModelLabel, pickedModels, takesOptions} from './planner.js'
import {forecast} from './routing.js'
import {label as tr} from './language.js'

const CLI_DEFAULTS_NOTE = 'Grok은 CLI 기본값으로 실행돼요'
const REMOTE_DEFAULT_KEY = 'anthias:default-llm:v1'
let memoryRemoteDefault = null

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
  optionsNote: null,
  selectedVersion: null,
  quotaAlert: null,
  quotaAlertText: null,
  quotaSwitchBtn: null,
  saveBtn: null,
  clearBtn: null,
  statusEl: null,
  policyLive: null,
  remotePanel: null,
  remoteBadge: null,
  remoteProvider: null,
  remoteModel: null,
  remoteEffort: null,
  remoteOptionsNote: null,
  remoteAlert: null,
  remoteAlertText: null,
  remoteSwitchBtn: null,
  remoteClearBtn: null,
  remoteStatus: null,
  remoteNote: null,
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

export function slotBlockReason(state, {session = '기본', chat = false, includeQueued = true} = {}) {
  if (!state || !Array.isArray(state.jobs)) return null
  const lim = {session: 1, project: 3, server: 4, provider: 2, ...(state.limits || {})}
  const targetSession = (session || '기본').trim() || '기본'
  let sessionCount = 0
  let projectCount = 0
  let serverCount = 0
  for (const j of state.jobs) {
    if (includeQueued && j.status === '대기열' && (j.session || '기본') === targetSession) return 'session'
    if (j.status !== '실행 중') continue
    serverCount++
    if ((j.session || '기본') === targetSession) sessionCount++
    if (!j.chat) projectCount++
  }
  // The job list covers this project only; the summary knows about the others.
  const everywhere = (state.projectSummary || []).reduce((n, p) => n + (p.active || 0), 0)
  serverCount = Math.max(serverCount, everywhere)
  if (sessionCount >= lim.session) return 'session'
  if (!chat && projectCount >= lim.project) return 'project'
  if (serverCount >= lim.server) return 'server'
  return null
}

export function formatLocalTime(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return ''
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function restartBannerText(restart) {
  if (!restart || typeof restart !== 'object') return ''
  const running = typeof restart.running === 'number' && Number.isFinite(restart.running) ? Math.max(0, Math.round(restart.running)) : 0
  const clock = formatLocalTime(restart.deadline)
  return clock
    ? `재시작 예약됨 · 작업 ${running}개 끝나면 재시작(최대 ${clock})`
    : `재시작 예약됨 · 작업 ${running}개 끝나면 재시작`
}

const LIMIT_WINDOWS = {five: '5시간', week: '주간', plan: '요금제'}
const windowNames = limit => [...new Set((Array.isArray(limit?.windows) ? limit.windows : [])
  .map(w => LIMIT_WINDOWS[w?.window]).filter(Boolean))].join('·')
const agentOf = limit => typeof limit?.agent === 'string' ? limit.agent.trim() : ''

// A weekly reset can be days away, so any day but today is shown with its date.
export function resetTime(ms, now = Date.now()) {
  const clock = formatLocalTime(ms)
  if (!clock) return ''
  const date = new Date(ms)
  return date.toDateString() === new Date(now).toDateString()
    ? clock
    : `${date.getMonth() + 1}월 ${date.getDate()}일 ${clock}`
}

// Reads the server's pauseMessage when present, or formats window + end time from pause fields.
// Returns '' when no window is known or for sign-in pauses.
export function pauseWindowText(pause, now = Date.now()) {
  if (!pause || pause.reason === '인증 필요' || pause.reason === 'auth') return ''
  const message = typeof pause.message === 'string' ? pause.message.trim() : ''
  if (message) return message
  const names = windowNames(pause)
  if (!names) return ''
  const until = Number.isFinite(pause.until) && pause.until > 0 ? Math.ceil(pause.until) : null
  const tail = pause.recheck ? '재확인 필요' : until ? resetTime(until, now) + '까지' : ''
  return tail ? `${names} 한도 · ${tail}` : `${names} 한도`
}

function limitName(limit) {
  const windows = windowNames(limit)
  const kind = limit.reason === 'reserved' ? '보존 한도' : windows ? '한도' : '사용 한도'
  return [agentOf(limit), windows, kind].filter(Boolean).join(' ')
}

// Why a queued task is still waiting for quota, built from the values the server sends.
export function limitWaitText(wait, now = Date.now()) {
  if (!wait || typeof wait !== 'object') return tr('사용량 리셋 대기')
  // The first check can be later than the reset, when the user chose the start time.
  const late = wait.attempts === 0 && wait.nextCheckAt > wait.resetAt && Number.isFinite(wait.resetAt)
  const reset = resetTime(late ? wait.nextCheckAt : wait.resetAt, now)
  const when = !reset ? '리셋 시각 미확인 · 5분마다 확인'
    // A later reading can move the reset past the next check.
    : wait.nextCheckAt < wait.resetAt ? `${reset} 리셋 예정 · 5분마다 확인`
      : `${reset} 이후 5분마다 확인`
  return ['사용량 리셋 대기', limitName(wait), ...when.split(' · ')].map(tr).join(' · ')
}

function limitSentence(limit) {
  const agent = agentOf(limit), windows = windowNames(limit)
  if (!agent) return ''
  return tr(limit.reason === 'reserved'
    ? `${agent}의 ${windows ? windows + ' ' : ''}잔여량이 보존 한도에 도달했습니다.`
    : `${agent}의 ${windows || '사용'} 한도가 소진되었습니다.`)
}

const futureTime = (ms, now) => ms > now ? resetTime(ms, now) : ''
const agentNames = list => [...new Set((Array.isArray(list) ? list : []).filter(n => typeof n === 'string' && n.trim()))]

// What to show for a request the server refused because of quota.
export function limitRefusal(answer, now = Date.now()) {
  const limits = (Array.isArray(answer?.exhausted) ? answer.exhausted : []).filter(agentOf)
  const reservable = answer?.reservable === true
  const alternatives = agentNames(answer?.alternatives)
  const lines = limits.map(limit => {
    const reset = futureTime(limit.resetAt, now)
    return [
      limitSentence(limit),
      tr(reset ? `${reset} 이후 다시 쓸 수 있습니다.` : '리셋 시각을 알 수 없습니다.'),
      !reset && reservable ? tr('예약하면 5분마다 확인합니다.') : '',
    ].filter(Boolean).join(' ')
  })
  lines.push(tr(alternatives.length
    ? '지금 쓸 수 있는 다른 AI: ' + alternatives.join(', ')
    : '지금 쓸 수 있는 다른 AI가 없습니다.'))
  return {
    title: tr(limits.length && limits.every(l => l.reason === 'reserved')
      ? '보존 한도 때문에 요청을 시작하지 못했습니다.'
      : '사용량이 소진되어 요청을 시작하지 못했습니다.'),
    lines,
    alternatives,
    reservable,
  }
}

// What to show for a request that was accepted but waits for quota.
export function limitReservation(reserved, now = Date.now()) {
  const first = futureTime(reserved?.nextCheckAt, now)
  // The first check can be later than the reset, when the user chose the start time.
  const reset = futureTime(reserved?.resetAt, now) && (reserved.nextCheckAt > reserved.resetAt ? first : resetTime(reserved.resetAt, now))
  return {
    title: tr('사용량이 리셋되면 시작하도록 예약했습니다.'),
    lines: [
      limitSentence(reserved),
      reset ? tr(`${reset} 이후 5분마다 확인합니다.`)
        : [tr('리셋 시각을 알 수 없어 5분마다 확인합니다.'), first && tr(`첫 확인은 ${first}입니다.`)].filter(Boolean).join(' '),
    ].filter(Boolean),
  }
}

// The refused request again, for another AI or to wait for the reset. The model and the expected
// assignee belonged to the first choice, and a new request needs its own ID.
export function limitRetryBody(body, {agent = '', reserve = false} = {}) {
  const {requestId, reserveOnLimit, expected, ...rest} = body
  return {
    ...rest,
    ...(agent ? {mode: agent, model: ''} : {}),
    ...(reserve ? {reserveOnLimit: true} : {}),
  }
}

// AIs that could work again after a reset. Remote sessions see quota readings but not the provider list.
export function exhaustedAgents(state) {
  if (Array.isArray(state?.providers)) {
    return state.providers.filter(p => p?.installed !== false && p?.enabled !== false && p?.status === '한도 소진').map(p => p.name)
  }
  const available = Array.isArray(state?.available) ? state.available : []
  return Object.entries(state?.quota || {})
    .filter(([name, q]) => !available.includes(name) &&
      [q?.five, q?.week, q?.planRemaining].some(v => Number.isFinite(v) && v <= 0))
    .map(([name]) => name)
}

export function isQueuedForRestart(job, restart) {
  if (!restart || job?.status !== '대기열' || job.waiting === 'limit') return false
  if (Number.isFinite(job.date) && Number.isFinite(restart.scheduledAt) && job.date >= restart.scheduledAt) return true
  return !job.waiting && !(job.when > Date.now())
}

export function waitReasonText(reason, limits, job, restart) {
  const lim = {session: 1, project: 3, server: 4, ...(limits || {})}
  const en = globalThis.document?.documentElement?.lang === 'en'
  if (reason === 'limit') return job?.limitWait ? limitWaitText(job.limitWait) : tr(job?.waitingText || '사용량 리셋 대기')
  if (isQueuedForRestart(job, restart)) return en ? 'Starts after restart' : '재시작 후 시작'
  if (reason === 'session') return en ? 'Earlier task in this chat' : '이 대화의 앞 작업'
  if (reason === 'project') return en ? `${lim.project} running in project` : `프로젝트 ${lim.project}개 실행 중`
  if (reason === 'server') return en ? `${lim.server} running on server` : `전체 ${lim.server}개 실행 중`
  if (job?.when && job.when > Date.now()) return en ? 'Scheduled time' : '예약 시각 대기'
  return en ? 'Waiting in queue' : '순서 대기'
}

export function normalizeMainChat(mainChat) {
  if (!mainChat || typeof mainChat !== 'object' || !mainChat.name) return null
  const name = String(mainChat.name).trim()
  if (!name) return null
  const model = mainChat.model ? String(mainChat.model).trim() : ''
  const effort = efforts.includes(mainChat.effort) ? String(mainChat.effort) : 'auto'
  return {
    name,
    // Kept even when the CLI no longer offers it, so the screen shows what was saved.
    model,
    effort,
  }
}

export function quotaInfo(quota, name) {
  const q = quota && name ? quota[name] : null
  const five = Number.isFinite(q?.five) ? Math.max(0, Math.min(100, Math.round(q.five))) : null
  const week = Number.isFinite(q?.week) ? Math.max(0, Math.min(100, Math.round(q.week))) : null
  const plan = Number.isFinite(q?.planRemaining) ? Math.max(0, Math.min(100, Math.round(q.planRemaining))) : null
  const known = [five, week, plan].filter(v => v != null)
  const min = known.length ? Math.min(...known) : null
  const exhausted = min === 0
  const low = min != null && min <= 15
  const parts = []
  if (five != null) parts.push(`5시간 ${five}%`)
  if (week != null) parts.push(`주간 ${week}%`)
  const planLabel=plan==null?'':(globalThis.document?.documentElement?.lang==='en'?'Plan ':'구독 ')+plan+'%'
  if (planLabel) parts.push(planLabel)
  return {
    five,
    week,
    min,
    low,
    exhausted,
    short: five != null ? `${five}%` : week != null ? `주간 ${week}%` : planLabel,
    label: parts.join(' · '),
  }
}

export function bestAlternativeProvider(state, currentName) {
  const available = Array.isArray(state?.available) ? state.available : []
  const order = Array.isArray(state?.order) ? state.order : []
  const candidates = [...new Set([...order, ...available])].filter(n => n && n !== currentName && available.includes(n))
  if (!candidates.length) return null
  const scored = candidates.map((name, idx) => {
    const info = quotaInfo(state?.quota, name)
    return {name, idx, min: info.min ?? 60, exhausted: info.exhausted}
  }).filter(c => !c.exhausted)
  if (!scored.length) return null
  scored.sort((a, b) => (b.min - a.min) || (a.idx - b.idx))
  return scored[0].name
}

export function readRemoteDefaultLlm() {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(REMOTE_DEFAULT_KEY) : null
    if (raw) {
      const parsed = normalizeMainChat(JSON.parse(raw))
      memoryRemoteDefault = parsed
      return parsed
    }
  } catch {}
  return memoryRemoteDefault
}

export function writeRemoteDefaultLlm(next) {
  const normalized = normalizeMainChat(next)
  memoryRemoteDefault = normalized
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (normalized) window.localStorage.setItem(REMOTE_DEFAULT_KEY, JSON.stringify(normalized))
      else window.localStorage.removeItem(REMOTE_DEFAULT_KEY)
    }
  } catch {}
  notifyDefaultLlmChange(normalized)
  return normalized
}

export function notifyDefaultLlmChange(next) {
  if (typeof window === 'undefined') return
  try {
    const EventCtor = window.CustomEvent || window.Event
    window.dispatchEvent(new EventCtor('anthias:default-llm-change', {detail: next || null}))
  } catch {}
}

// How the default AI runs: its model and effort, or that its CLI decides both.
export function defaultSpec({name, model, effort}) {
  if (!takesOptions(name)) return ['CLI 기본값']
  return [model || '자동 모델', effort === 'auto' ? '자동 추론' : effort]
}

function formatMainChatSummary(mainChat) {
  if (!mainChat) return '자동 선택 사용 중'
  return [mainChat.name, ...defaultSpec(mainChat)].join(' · ')
}

// An AI whose CLI takes no effort shows the automatic value, whatever was saved for it.
function effortFor(name, effort) {
  return takesOptions(name) && efforts.includes(effort) ? effort : 'auto'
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

// Adds the entries of a model list. One the account cannot use is shown but cannot be chosen, and its hint says why.
export function addModels(select, entries) {
  for (const {model, text, reason} of entries) {
    const option = new Option(text, model)
    if (reason !== undefined) {
      option.disabled = true
      option.title = reason
    }
    select.add(option)
  }
}

function populateModelSelect(select, providerName, preferredModel = '', disabled = false) {
  if (!select) return
  select.replaceChildren(new Option(noModelLabel(providerName), ''))
  // A saved model that is locked stays selected, so the screen shows what was saved.
  if (providerName) addModels(select, modelEntries(providerName, ui.lastState, preferredModel))
  select.value = preferredModel && providerName ? preferredModel : ''
  select.disabled = disabled || !providerName || !takesOptions(providerName)
}

function populateModels(providerName, preferredModel = '') {
  populateModelSelect(ui.modelSelect, providerName, preferredModel, ui.saving)
}

function renderQuotaAlert(alertBox, textEl, switchBtn, state, current, onSwitch) {
  if (!alertBox || !textEl || !switchBtn) return
  if (!current?.name) {
    alertBox.hidden = true
    return
  }
  const available = Array.isArray(state?.available) ? state.available : []
  const info = quotaInfo(state?.quota, current.name)
  const unavailable = !available.includes(current.name)
  const providerStatus = state?.providers?.find(p => p.name === current.name)?.status || ''
  if (!unavailable && !info.low) {
    alertBox.hidden = true
    return
  }
  const alt = bestAlternativeProvider(state, current.name)
  const reason = unavailable
    ? `${current.name} ${providerStatus || '사용 불가'}`
    : `${current.name} 잔여 한도 부족 (${info.label})`
  textEl.textContent = alt
    ? `${reason} · ${alt}로 전환할 수 있어요.`
    : `${reason} · 다른 사용 가능한 CLI를 확인하세요.`
  switchBtn.hidden = !alt
  if (alt) {
    switchBtn.textContent = `${alt}로 바로 전환`
    switchBtn.onclick = () => onSwitch(alt)
  }
  alertBox.hidden = false
}

function updateSelectedVersionNote() {
  if (!ui.selectedVersion || !ui.providerSelect) return
  const name = ui.providerSelect.value
  if (!name) {
    ui.selectedVersion.textContent = '기본 LLM을 지정하지 않으면 대화·작업 모두 자동 선택 정책을 따릅니다.'
    return
  }
  const versions = ui.lastState?.versions && typeof ui.lastState.versions === 'object' ? ui.lastState.versions : {}
  const version = versions[name]
  const q = quotaInfo(ui.lastState?.quota, name)
  const parts = [version ? `${name} 현재 CLI 버전: ${version}` : `${name} CLI 버전: 미확인`]
  if (q.label) parts.push(`잔여 한도 ${q.label}`)
  ui.selectedVersion.textContent = parts.join(' · ')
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
    parts.push('보존 한도 미설정 (고급 → 배정 · 검토 세부 설정에서 AI별로 설정 가능)')
  }

  const paused = state?.paused && typeof state.paused === 'object' ? state.paused : {}
  const pausedEntries = Object.entries(paused)
  if (pausedEntries.length) {
    parts.push('일시정지: ' + pausedEntries.map(([name, info]) => `${name}(${info?.reason || '제한'})`).join(', '))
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

  const locks = {[LOCKED]: () => state.lockedModels}
  const workEstimate = safeForecast({prompt, mode, model, effort, depth: state.depth, ...pickedModels({mode, model}), ...locks,
    crossReview: state.order?.length < 2 ? false : state.routingPolicy?.crossReview || undefined}, jobs)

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
        ...pickedModels({mode: selectedMainName, model: selectedMainModel}),
        ...locks,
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
  const name = ui.providerSelect?.value || ''
  const pickable = Boolean(name) && takesOptions(name)
  if (ui.providerSelect) ui.providerSelect.disabled = disabled
  if (ui.modelSelect) ui.modelSelect.disabled = disabled || !pickable
  if (ui.effortSelect) ui.effortSelect.disabled = disabled || !pickable
  if (ui.optionsNote) ui.optionsNote.hidden = takesOptions(name)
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
    const response = await authorized('/main-chat', {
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
    if (ui.effortSelect) ui.effortSelect.value = effortFor(nextMainChat?.name, nextMainChat?.effort)
    if (ui.summaryBadge) ui.summaryBadge.textContent = formatMainChatSummary(nextMainChat)
    updateSelectedVersionNote()
    renderVersions(ui.lastState)
    renderQuotaAlert(ui.quotaAlert, ui.quotaAlertText, ui.quotaSwitchBtn, ui.lastState, nextMainChat, alt => {
      void submitMainChat({name: alt, model: '', effort: nextMainChat?.effort || 'auto'}, false)
    })
    updateChatButton(ui.lastState)
    renderForecast()
    notifyDefaultLlmChange(nextMainChat)
    if (ui.statusEl) {
      ui.statusEl.textContent = nextMainChat
        ? '기본 LLM 설정이 저장되었습니다.'
        : '기본 LLM 설정이 해제되었습니다.'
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
  const sessionName = document.getElementById('session')?.value?.trim() || '기본'
  const reason = slotBlockReason(state, {session: sessionName, chat: true})
  const available = Array.isArray(state.available) ? state.available : []
  // With its quota used up the server answers with the reason and the choices, so sending stays possible.
  const hasAnyProvider = Boolean(mainChat?.name && (available.includes(mainChat.name) || exhaustedAgents(state).includes(mainChat.name)))
  ui.chatBtn.disabled = !hasAnyProvider
  if (reason || state.restart) {
    ui.chatBtn.textContent = mainChat ? `대기열에 추가 · ${mainChat.name}` : '대기열에 추가'
    ui.chatBtn.setAttribute('aria-label', '대기열에 추가')
  } else {
    ui.chatBtn.textContent = mainChat
      ? `대화 보내기 · ${mainChat.name}`
      : '대화 보내기'
    ui.chatBtn.setAttribute('aria-label', '메시지 보내기')
  }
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
  panel.open = true
  panel.hidden = true

  const summary = el('summary', 'cd-summary')
  const titleSpan = el('span', 'cd-summary-title', '기본 LLM · 메인 대화 설정')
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

  const providerLabel = el('label', 'cd-field', '기본 LLM (메인 대화)')
  const providerSelect = el('select')
  providerSelect.id = 'cd-provider'
  providerSelect.setAttribute('aria-label', '기본 LLM 에이전트')
  providerLabel.append(providerSelect)

  const modelLabel = el('label', 'cd-field', '모델')
  const modelSelect = el('select')
  modelSelect.id = 'cd-model'
  modelSelect.setAttribute('aria-label', '기본 LLM 모델')
  modelLabel.append(modelSelect)

  const effortLabel = el('label', 'cd-field', '추론 강도')
  const effortSelect = el('select')
  effortSelect.id = 'cd-effort'
  effortSelect.setAttribute('aria-label', '기본 LLM 추론 강도')
  for (const level of efforts) {
    effortSelect.add(new Option(EFFORT_LABELS[level] || level, level))
  }
  effortLabel.append(effortSelect)

  grid.append(providerLabel, modelLabel, effortLabel)
  const optionsNote = el('p', 'cd-version-note', CLI_DEFAULTS_NOTE)
  optionsNote.id = 'cd-options-note'
  optionsNote.hidden = true

  const selectedVersion = el('p', 'cd-version-note')
  selectedVersion.id = 'cd-selected-version'

  const quotaAlert = el('div', 'cd-alert')
  quotaAlert.id = 'cd-quota-alert'
  quotaAlert.hidden = true
  const quotaAlertText = el('span', 'cd-alert-text', '')
  const quotaSwitchBtn = el('button', 'light cd-switch-btn', '')
  quotaSwitchBtn.type = 'button'
  quotaSwitchBtn.id = 'cd-quota-switch'
  quotaAlert.append(quotaAlertText, quotaSwitchBtn)

  const actions = el('div', 'cd-actions')
  const saveBtn = el('button', 'cd-save-btn', '기본 LLM 저장')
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
  formBox.append(grid, optionsNote, selectedVersion, quotaAlert, actions)

  const policy = el('section', 'cd-policy')
  policy.setAttribute('aria-label', '자동 워커 및 할당량 보호 정책')
  policy.append(el('h3', 'cd-policy-title', '기본 LLM 가중치 · 자동 워커 정책'))
  const list = el('ul', 'cd-policy-list')
  list.append(
    el('li', '', document.documentElement?.lang==='en'?'Chat uses your default AI. Switching when its limit is reached requires automatic routing and fallback.':'대화는 기본 LLM을 사용합니다. 한도에 도달하면 자동 배정과 전환을 모두 켠 경우에만 다른 AI로 전환합니다.'),
    el('li', '', '자동 워커는 품질·평가가 비슷하고 잔여 한도가 충분하면 기본 LLM에 가중치를 주며, 평가가 낮거나 한도가 부족하면 다른 CLI를 우선합니다.'),
    el('li', '', '5시간·주간 잔여 한도가 자동 모드 보존 한도 이하이거나 한도 도달·인증 오류가 발생한 CLI는 자동 워커에서 제외·일시정지하여 쿼터를 보호합니다.'),
  )
  const policyLive = el('p', 'cd-policy-live')
  policyLive.id = 'cd-policy-live'
  policy.append(list, policyLive)

  body.append(versionList, formBox, policy)
  panel.append(summary, body)

  const remotePanel = el('section', 'panel cd-remote-panel')
  remotePanel.id = 'remoteDefaultLlm'
  remotePanel.hidden = true
  const remoteHead = el('div', 'cd-summary')
  const remoteTitle = el('span', 'cd-summary-title', '기본 LLM 설정')
  const remoteBadge = el('span', 'cd-badge', '자동 선택 사용 중')
  remoteBadge.id = 'cd-remote-badge'
  remoteHead.append(remoteTitle, remoteBadge)

  const remoteGrid = el('div', 'cd-grid')
  const remoteProviderLabel = el('label', 'cd-field', '기본 LLM')
  const remoteProvider = el('select')
  remoteProvider.id = 'cd-remote-provider'
  remoteProvider.setAttribute('aria-label', '원격 기본 LLM')
  remoteProviderLabel.append(remoteProvider)

  const remoteModelLabel = el('label', 'cd-field', '모델')
  const remoteModel = el('select')
  remoteModel.id = 'cd-remote-model'
  remoteModel.setAttribute('aria-label', '원격 기본 LLM 모델')
  remoteModelLabel.append(remoteModel)

  const remoteEffortLabel = el('label', 'cd-field', '추론 강도')
  const remoteEffort = el('select')
  remoteEffort.id = 'cd-remote-effort'
  remoteEffort.setAttribute('aria-label', '원격 기본 LLM 추론 강도')
  for (const level of efforts) {
    remoteEffort.add(new Option(EFFORT_LABELS[level] || level, level))
  }
  remoteEffortLabel.append(remoteEffort)
  remoteGrid.append(remoteProviderLabel, remoteModelLabel, remoteEffortLabel)
  const remoteOptionsNote = el('p', 'cd-version-note', CLI_DEFAULTS_NOTE)
  remoteOptionsNote.id = 'cd-remote-options-note'
  remoteOptionsNote.hidden = true

  const remoteAlert = el('div', 'cd-alert')
  remoteAlert.id = 'cd-remote-alert'
  remoteAlert.hidden = true
  const remoteAlertText = el('span', 'cd-alert-text', '')
  const remoteSwitchBtn = el('button', 'light cd-switch-btn', '')
  remoteSwitchBtn.type = 'button'
  remoteSwitchBtn.id = 'cd-remote-switch'
  remoteAlert.append(remoteAlertText, remoteSwitchBtn)

  const remoteActions = el('div', 'cd-actions')
  const remoteClearBtn = el('button', 'light cd-clear-btn', '자동 선택으로 초기화')
  remoteClearBtn.type = 'button'
  remoteClearBtn.id = 'cd-remote-clear'
  const remoteStatus = el('span', 'cd-status')
  remoteStatus.id = 'cd-remote-status'
  remoteStatus.setAttribute('role', 'status')
  remoteStatus.setAttribute('aria-live', 'polite')
  remoteActions.append(remoteClearBtn, remoteStatus)

  const remoteNote = el('p', 'cd-version-note')
  remoteNote.id = 'cd-remote-note'

  remotePanel.append(remoteHead, remoteGrid, remoteOptionsNote, remoteAlert, remoteActions, remoteNote)

  const providersPanel = document.getElementById('providers')
  const room = document.getElementById('room')
  if (providersPanel?.parentNode) {
    // The default LLM is behind 더 보기. The remote screen has nothing else in this group, so its panel stays out.
    const more = document.getElementById('aiMore')
    if (more) more.append(panel)
    else providersPanel.parentNode.insertBefore(panel, providersPanel)
    providersPanel.parentNode.insertBefore(remotePanel, providersPanel)
  } else if (room) {
    room.append(panel, remotePanel)
  } else {
    document.body.append(panel, remotePanel)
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
    document.getElementById('session')?.addEventListener('change', () => {
      if (ui.lastState) updateChatButton(ui.lastState)
    })
  }

  providerSelect.addEventListener('change', () => {
    populateModels(providerSelect.value, '')
    effortSelect.value = providerSelect.value ? effortFor(providerSelect.value, effortSelect.value) : 'auto'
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

  const applyRemoteSelection = (next, message) => {
    const saved = writeRemoteDefaultLlm(next)
    if (ui.remoteStatus) {
      ui.remoteStatus.textContent = message || (saved ? `기본 LLM을 ${saved.name}(으)로 저장했습니다.` : '자동 선택으로 설정했습니다.')
      ui.remoteStatus.dataset.tone = 'ok'
    }
    if (ui.lastState) renderRemotePanel(ui.lastState)
  }

  remoteProvider.addEventListener('change', () => {
    const name = remoteProvider.value
    populateModelSelect(remoteModel, name, '', false)
    remoteEffort.value = name ? effortFor(name, remoteEffort.value) : 'auto'
    applyRemoteSelection(name ? {name, model: remoteModel.value || '', effort: remoteEffort.value || 'auto'} : null)
  })
  remoteModel.addEventListener('change', () => {
    if (!remoteProvider.value) return
    applyRemoteSelection({name: remoteProvider.value, model: remoteModel.value || '', effort: remoteEffort.value || 'auto'})
  })
  remoteEffort.addEventListener('change', () => {
    if (!remoteProvider.value) return
    applyRemoteSelection({name: remoteProvider.value, model: remoteModel.value || '', effort: remoteEffort.value || 'auto'})
  })
  remoteClearBtn.addEventListener('click', () => {
    applyRemoteSelection(null, '기본 LLM을 자동 선택으로 초기화했습니다.')
  })

  if (typeof window !== 'undefined') {
    window.addEventListener('anthias:default-llm-change', () => {
      if (ui.lastState?.remote) renderRemotePanel(ui.lastState)
    })
  }

  chatBtn?.addEventListener('click', handleChatClick)

  ui.mounted = true
  ui.panel = panel
  ui.summaryBadge = summaryBadge
  ui.versionList = versionList
  ui.providerSelect = providerSelect
  ui.modelSelect = modelSelect
  ui.effortSelect = effortSelect
  ui.optionsNote = optionsNote
  ui.selectedVersion = selectedVersion
  ui.quotaAlert = quotaAlert
  ui.quotaAlertText = quotaAlertText
  ui.quotaSwitchBtn = quotaSwitchBtn
  ui.saveBtn = saveBtn
  ui.clearBtn = clearBtn
  ui.statusEl = statusEl
  ui.policyLive = policyLive
  ui.remotePanel = remotePanel
  ui.remoteBadge = remoteBadge
  ui.remoteProvider = remoteProvider
  ui.remoteModel = remoteModel
  ui.remoteEffort = remoteEffort
  ui.remoteOptionsNote = remoteOptionsNote
  ui.remoteAlert = remoteAlert
  ui.remoteAlertText = remoteAlertText
  ui.remoteSwitchBtn = remoteSwitchBtn
  ui.remoteClearBtn = remoteClearBtn
  ui.remoteStatus = remoteStatus
  ui.remoteNote = remoteNote
  ui.forecastBox = forecastBox
  ui.chatIntent = chatIntent
  ui.chatBtn = chatBtn
}

function renderRemotePanel(state) {
  if (!ui.remotePanel) return
  const isRemote = Boolean(state?.remote)
  ui.remotePanel.hidden = !isRemote
  if (!isRemote) return
  const current = readRemoteDefaultLlm()
  const available = Array.isArray(state.available) ? state.available : []
  const currentName = current?.name || ''
  ui.remoteProvider.replaceChildren(new Option('자동 선택', ''))
  for (const name of available) {
    const q = quotaInfo(state.quota, name)
    const label = q.label ? `${name} · ${q.label}` : name
    ui.remoteProvider.add(new Option(label, name))
  }
  if (currentName && !available.includes(currentName)) {
    ui.remoteProvider.add(new Option(`${currentName} · 현재 사용 불가`, currentName))
  }
  ui.remoteProvider.value = currentName
  populateModelSelect(ui.remoteModel, currentName, current?.model || '', false)
  ui.remoteEffort.value = effortFor(currentName, current?.effort)
  ui.remoteEffort.disabled = !currentName || !takesOptions(currentName)
  ui.remoteOptionsNote.hidden = takesOptions(currentName)
  ui.remoteBadge.textContent = formatMainChatSummary(current)
  renderQuotaAlert(ui.remoteAlert, ui.remoteAlertText, ui.remoteSwitchBtn, state, current, alt => {
    const saved = writeRemoteDefaultLlm({name: alt, model: '', effort: current?.effort || 'auto'})
    if (ui.remoteStatus) {
      ui.remoteStatus.textContent = saved ? `기본 LLM을 ${saved.name}(으)로 전환했습니다.` : ''
      ui.remoteStatus.dataset.tone = 'ok'
    }
    renderRemotePanel(state)
  })
  ui.remoteNote.textContent = state.grant
    ? '이 기기에서 보내는 자동 작업에 기본 LLM 가중치를 적용합니다. 평가가 낮거나 잔여 한도가 부족하면 다른 CLI를 우선합니다.'
    : '조회 전용 연결입니다. 요청 키로 연결하면 설정한 기본 LLM 가중치가 요청에 반영됩니다.'
}

export function mountConductor(state) {
  if (typeof document === 'undefined') return
  ensureDom()
  ui.lastState = state || null

  const isLocal = Boolean(state && !state.remote)
  if (ui.panel) ui.panel.hidden = !isLocal
  renderRemotePanel(state)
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
    const q = quotaInfo(state.quota, entry.name)
    if (q.label) labelParts.push(q.label)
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
  ui.effortSelect.value = effortFor(ui.providerSelect.value, currentEffortValue)

  if (shouldSyncSelection) {
    ui.lastMainChatKey = mainChatKey
  }

  if (ui.summaryBadge) {
    ui.summaryBadge.textContent = formatMainChatSummary(mainChat)
  }

  syncControlStates()
  renderVersions(state)
  updateSelectedVersionNote()
  renderQuotaAlert(ui.quotaAlert, ui.quotaAlertText, ui.quotaSwitchBtn, state, mainChat, alt => {
    void submitMainChat({name: alt, model: '', effort: mainChat?.effort || 'auto'}, false)
  })
  renderPolicyLive(state)
  updateChatButton(state)
  renderForecast()
}
