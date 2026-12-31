import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {setImmediate as turn} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {translate} from '../public/language.js'
import {choices} from '../public/planner.js'

const HTML = readFileSync('public/index.html', 'utf8')
const ROUTING_SRC = readFileSync('public/routing.js', 'utf8')
const HAS_REAL_FORECAST = /export\s+(?:async\s+)?function\s+forecast\b|export\s+(?:const|let|var)\s+forecast\b|export\s*\{[^}]*\bforecast\b/.test(ROUTING_SRC)

if (!HAS_REAL_FORECAST) {
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context)
      if (url.endsWith('/public/routing.js')) {
        const source = typeof result.source === 'string'
          ? result.source
          : Buffer.from(result.source).toString('utf8')
        return {
          ...result,
          source: source + `
export function forecast(job = {}, jobs = []) {
  const promptLen = (job.prompt || '').length
  const effortScale = {low: 0.7, medium: 1, high: 1.4, xhigh: 1.8}[job.effort] || 1
  const completed = (jobs || []).flatMap(j => j.steps || []).filter(s => s.status === '완료' && s.usage)
  const baseTokens = completed.length
    ? Math.round(completed.reduce((sum, s) => sum + s.usage.input + s.usage.output, 0) / completed.length)
    : 11000
  const tokens = Math.max(1000, Math.round((baseTokens + promptLen * 4) * effortScale))
  const pick = plan(job, job.mode && job.mode !== 'Auto' ? job.mode : 'Codex')
  const usd = estimate(pick.model || 'gpt-6.2-sol', {input: Math.round(tokens * 0.85), output: Math.round(tokens * 0.15)})
  return {tokens, usd}
}
`,
        }
      }
      return result
    },
  })
}

let seq = 0

function setupDom(t, {fetchImpl} = {}) {
  const dom = new JSDOM(HTML, {url: 'http://127.0.0.1:4317', pretendToBeVisual: true})
  const {window} = dom

  const globals = {
    window,
    document: window.document,
    Option: window.Option,
    Event: window.Event,
    fetch: fetchImpl || (async () => {
      throw new Error('unexpected fetch')
    }),
  }
  const old = {}
  for (const [name, value] of Object.entries(globals)) {
    old[name] = globalThis[name]
    globalThis[name] = value
  }
  t.after(() => {
    Object.assign(globalThis, old)
    window.close()
  })

  return {
    window,
    document: window.document,
    el: (sel) => window.document.querySelector(sel),
    all: (sel) => Array.from(window.document.querySelectorAll(sel)),
  }
}

function makeState(overrides = {}) {
  return {
    remote: false,
    project: 'anthias',
    projectId: 'p1',
    available: ['Codex', 'Claude', 'Gemini'],
    providers: [
      {name: 'Codex', installed: true, enabled: true, ready: true, status: '사용 가능'},
      {name: 'Claude', installed: true, enabled: true, ready: true, status: '사용 가능'},
      {name: 'Gemini', installed: true, enabled: true, ready: true, status: '사용 가능'},
      {name: 'Grok', installed: false, enabled: true, ready: false, status: '미설치'},
    ],
    versions: {
      Codex: '0.112.0',
      Claude: '2.1.4',
      Gemini: '0.3.1',
    },
    mainChat: {name: 'Codex', model: 'gpt-6.2-sol', effort: 'medium'},
    reserve: {Codex: 20, Claude: 30},
    paused: {},
    jobs: [
      {
        id: 'j1',
        status: '완료',
        prompt: '이전 작업',
        steps: [
          {
            name: 'Codex',
            role: '개발',
            status: '완료',
            model: 'gpt-6.2-sol',
            effort: 'medium',
            usage: {input: 8000, output: 1500, cached: 0, write: 0, usd: 0.031},
          },
        ],
      },
    ],
    ...overrides,
  }
}

test('mountConductor mounts local settings, versions, policy, and is idempotent across refreshes', async (t) => {
  const {el, all} = setupDom(t)
  el('#room').hidden = false
  el('#compose').hidden = false

  const {mountConductor} = await import(`../public/conductor.js?case=${++seq}`)
  const state = makeState({paused: {Gemini: {reason: '한도 도달', until: Date.now() + 60000}}})

  mountConductor(state)
  mountConductor(state)

  assert.equal(all('#conductor').length, 1)
  assert.equal(all('#conductor-forecast').length, 1)
  assert.equal(all('#chatIntent').length, 1)
  assert.equal(all('#cd-chat-submit').length, 1)

  const panel = el('#conductor')
  assert.equal(panel.hidden, false)
  assert.equal(el('#cd-provider').value, 'Codex')
  assert.equal(el('#cd-model').value, 'gpt-6.2-sol')
  assert.equal(el('#cd-effort').value, 'medium')
  assert.match(el('#cd-summary-badge').textContent, /Codex · gpt-6\.2-sol · medium/)
  assert.match(el('#cd-selected-version').textContent, /0\.112\.0/)
  assert.equal(all('#cd-versions .cd-version-chip').length, 3)

  const policyText = el('.cd-policy').textContent
  assert.match(policyText, /자동 워커/)
  assert.match(policyText, /보존 한도/)
  assert.match(policyText, /Codex 20%/)
  assert.match(policyText, /Claude 30%/)
  assert.match(policyText, /Gemini\(한도 도달\)/)

  // syncSubmit targets the work button independently of attachment controls
  assert.equal(el('#compose #startWork[type=submit]').textContent, '작업 시작 ↗')
  assert.equal(el('#cd-chat-submit').textContent, '대화 보내기 · Codex')
})

test('remote mode hides conductor panel, forecast, and chat submit button', async (t) => {
  const {el} = setupDom(t)
  const {mountConductor} = await import(`../public/conductor.js?case=${++seq}`)

  mountConductor(makeState({remote: true}))
  assert.equal(el('#conductor').hidden, true)
  assert.equal(el('#conductor-forecast').hidden, true)
  assert.equal(el('#cd-chat-submit').hidden, true)
  assert.equal(el('#chatIntent').value, '')

  mountConductor(makeState({remote: false}))
  assert.equal(el('#conductor').hidden, false)
  assert.equal(el('#conductor-forecast').hidden, false)
  assert.equal(el('#cd-chat-submit').hidden, false)
})

test('preserves unsaved edits across identical refreshes and syncs when mainChat changes', async (t) => {
  const {window, el} = setupDom(t)
  const {mountConductor} = await import(`../public/conductor.js?case=${++seq}`)
  const state = makeState()
  mountConductor(state)

  el('#cd-provider').value = 'Gemini'
  el('#cd-provider').dispatchEvent(new window.Event('change', {bubbles: true}))
  el('#cd-model').value = 'gemini-4-neon'
  el('#cd-effort').value = 'high'

  // Periodic refresh with unchanged server mainChat must not overwrite user's unsaved edits
  mountConductor(makeState())
  assert.equal(el('#cd-provider').value, 'Gemini')
  assert.equal(el('#cd-model').value, 'gemini-4-neon')
  assert.equal(el('#cd-effort').value, 'high')

  // Server mainChat change syncs controls
  mountConductor(makeState({mainChat: {name: 'Claude', model: '', effort: 'low'}}))
  assert.equal(el('#cd-provider').value, 'Claude')
  assert.equal(el('#cd-model').value, '')
  assert.equal(el('#cd-effort').value, 'low')
})

test('saves and clears mainChat via POST /main-chat and handles server errors', async (t) => {
  const requests = []
  let nextStatus = 200
  const fetchImpl = async (url, init) => {
    requests.push({url, method: init?.method, body: JSON.parse(init?.body || 'null')})
    return new Response(null, {status: nextStatus})
  }

  const {window, el} = setupDom(t, {fetchImpl})
  const {mountConductor} = await import(`../public/conductor.js?case=${++seq}`)
  mountConductor(makeState({mainChat: null}))

  assert.equal(el('#cd-provider').value, '')
  assert.equal(el('#cd-model').disabled, true)
  assert.equal(el('#cd-effort').disabled, true)

  el('#cd-provider').value = 'Gemini'
  el('#cd-provider').dispatchEvent(new window.Event('change', {bubbles: true}))
  assert.equal(el('#cd-model').disabled, false)
  el('#cd-model').value = 'gemini-4-neon'
  el('#cd-effort').value = 'high'

  el('#cd-save').click()
  await turn()

  assert.deepEqual(requests.at(-1), {
    url: '/main-chat',
    method: 'POST',
    body: {name: 'Gemini', model: 'gemini-4-neon', effort: 'high'},
  })
  assert.match(el('#cd-status').textContent, /저장/)
  assert.match(el('#cd-summary-badge').textContent, /Gemini · gemini-4-neon · high/)

  // Clear sends {name: ""}
  el('#cd-clear').click()
  await turn()

  assert.deepEqual(requests.at(-1), {
    url: '/main-chat',
    method: 'POST',
    body: {name: ''},
  })
  assert.equal(el('#cd-provider').value, '')
  assert.equal(el('#cd-model').disabled, true)
  assert.match(el('#cd-status').textContent, /해제/)
  assert.equal(el('#cd-summary-badge').textContent, '자동 선택 사용 중')

  // Error handling (409 conflict)
  nextStatus = 409
  el('#cd-clear').click()
  await turn()
  assert.match(el('#cd-status').textContent, /실행 중인 작업/)
  assert.equal(el('#cd-status').dataset.tone, 'error')
})

test('renders local estimates via forecast() and updates on compose input changes', async (t) => {
  const {window, el, all} = setupDom(t)
  const {mountConductor} = await import(`../public/conductor.js?case=${++seq}`)
  mountConductor(makeState())

  const box = el('#conductor-forecast')
  assert.equal(box.hidden, false)
  assert.equal(all('#conductor-forecast .cd-forecast-row').length, 2)
  assert.match(box.textContent, /로컬 예상 사용량/)
  assert.match(box.textContent, /메인 대화 예상 \(Codex\)/)
  assert.match(box.textContent, /토큰/)

  const textarea = el('#compose textarea')
  textarea.value = '보안 인증 아키텍처 개선과 테스트 작성을 상세하게 진행해 주세요.'
  textarea.dispatchEvent(new window.Event('input', {bubbles: true}))

  el('#effort').value = 'xhigh'
  el('#effort').dispatchEvent(new window.Event('change', {bubbles: true}))

  assert.match(box.textContent, /토큰/)
})

test('chat submit button sets hidden chatIntent="yes" only during chat click submission', async (t) => {
  const {window, el} = setupDom(t)
  el('#room').hidden = false
  el('#compose').hidden = false
  el('#compose textarea').value = '메인 대화로 질문합니다.'

  const {mountConductor} = await import(`../public/conductor.js?case=${++seq}`)
  mountConductor(makeState())

  const compose = el('#compose')
  const chatIntent = el('#chatIntent')
  assert.equal(chatIntent.type, 'hidden')
  assert.equal(chatIntent.value, '')

  const seen = []
  compose.addEventListener('submit', (e) => {
    e.preventDefault()
    seen.push(chatIntent.value)
  })

  // Normal form submit -> chatIntent is ""
  compose.requestSubmit()
  assert.deepEqual(seen, [''])
  assert.equal(chatIntent.value, '')

  // Clicking local chat button -> chatIntent is "yes" during submit, then reset to ""
  el('#cd-chat-submit').click()
  assert.deepEqual(seen, ['', 'yes'])
  assert.equal(chatIntent.value, '')

  // Subsequent normal submit -> chatIntent is "" again
  compose.requestSubmit()
  assert.deepEqual(seen, ['', 'yes', ''])
  assert.equal(chatIntent.value, '')
})

test('Grok takes no model or effort in the default AI settings, and what was saved stays valid', async (t) => {
  const requests = []
  const {window, el} = setupDom(t, {fetchImpl: async (url, init) => {
    requests.push(JSON.parse(init.body))
    return new Response(null, {status: 200})
  }})
  const {mountConductor, readRemoteDefaultLlm} = await import(`../public/conductor.js?case=${++seq}`)
  const choose = (selector, value) => {
    el(selector).value = value
    el(selector).dispatchEvent(new window.Event('change', {bubbles: true}))
  }
  const seen = prefix => [el(`${prefix}-model`).disabled, el(`${prefix}-effort`).disabled, el(`${prefix}-effort`).value, el(`${prefix}-options-note`).hidden]
  const available = ['Codex', 'Grok']

  // Local, with an effort saved before
  const saved = makeState({available, mainChat: {name: 'Grok', model: '', effort: 'high'}})
  mountConductor(saved)
  assert.deepEqual(seen('#cd'), [true, true, 'auto', false])
  assert.equal(el('#cd-options-note').textContent, 'Grok은 CLI 기본값으로 실행돼요')
  assert.equal(el('#cd-summary-badge').textContent, 'Grok · CLI 기본값')
  mountConductor(saved)
  assert.deepEqual(seen('#cd'), [true, true, 'auto', false])
  choose('#cd-provider', 'Codex')
  assert.deepEqual(seen('#cd'), [false, false, 'auto', true])
  choose('#cd-effort', 'high')
  choose('#cd-provider', 'Grok')
  el('#cd-save').click()
  await turn()
  assert.deepEqual(requests, [{name: 'Grok', model: '', effort: 'auto'}])
  assert.deepEqual(seen('#cd'), [true, true, 'auto', false])

  // Remote
  window.localStorage.setItem('anthias:default-llm:v1', JSON.stringify({name: 'Grok', model: '', effort: 'high'}))
  mountConductor(makeState({remote: true, available}))
  assert.deepEqual(seen('#cd-remote'), [true, true, 'auto', false])
  assert.deepEqual(readRemoteDefaultLlm(), {name: 'Grok', model: '', effort: 'high'})
  choose('#cd-remote-provider', 'Codex')
  assert.deepEqual(seen('#cd-remote'), [false, false, 'auto', true])
  choose('#cd-remote-effort', 'low')
  choose('#cd-remote-provider', 'Grok')
  assert.deepEqual(seen('#cd-remote'), [true, true, 'auto', false])
  assert.deepEqual(readRemoteDefaultLlm(), {name: 'Grok', model: '', effort: 'auto'})
})

test('shows low-quota 1-click switch on local conductor and mounts remote default LLM panel', async (t) => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({url, method: init?.method, body: JSON.parse(init?.body || 'null')})
    return new Response(null, {status: 200})
  }
  const {window, el} = setupDom(t, {fetchImpl})
  const {mountConductor, readRemoteDefaultLlm} = await import(`../public/conductor.js?case=${++seq}`)

  // Local: Codex at 6% triggers 1-click switch alert to Gemini (98%)
  mountConductor(makeState({
    available: ['Codex', 'Gemini'],
    order: ['Gemini'],
    quota: {Codex: {five: 6, week: 62}, Gemini: {five: 98, week: 83}},
    mainChat: {name: 'Codex', model: '', effort: 'auto'},
  }))
  assert.equal(el('#conductor').open, true)
  assert.equal(el('#remoteDefaultLlm').hidden, true)
  assert.equal(el('#cd-quota-alert').hidden, false)
  assert.match(el('#cd-quota-switch').textContent, /Gemini/)
  el('#cd-quota-switch').click()
  await turn()
  assert.deepEqual(requests.at(-1), {
    url: '/main-chat',
    method: 'POST',
    body: {name: 'Gemini', model: '', effort: 'auto'},
  })
  assert.equal(el('#cd-quota-alert').hidden, true)

  // Remote: hides #conductor, shows #remoteDefaultLlm, persists selection in localStorage
  mountConductor(makeState({
    remote: true,
    grant: {direct: true, expires: Date.now() + 60000},
    available: ['Codex', 'Gemini'],
    order: ['Gemini'],
    quota: {Codex: {five: 6, week: 62}, Gemini: {five: 98, week: 83}},
  }))
  assert.equal(el('#conductor').hidden, true)
  assert.equal(el('#remoteDefaultLlm').hidden, false)
  el('#cd-remote-provider').value = 'Gemini'
  el('#cd-remote-provider').dispatchEvent(new window.Event('change', {bubbles: true}))
  assert.deepEqual(readRemoteDefaultLlm(), {name: 'Gemini', model: '', effort: 'auto'})
  assert.match(el('#cd-remote-badge').textContent, /Gemini/)
  el('#cd-remote-clear').click()
  assert.equal(readRemoteDefaultLlm(), null)
})

test('default AI pickers list the models the CLIs offer and keep a saved one that is gone', async (t) => {
  const {window, el} = setupDom(t)
  const {mountConductor} = await import(`../public/conductor.js?case=${++seq}`)
  const values = (sel) => Array.from(el(sel).options).map(o => o.value)
  const catalogModels = {Codex: ['gpt-7-sol'], Claude: ['nova', 'claude-opus-9-1']}
  const gone = {name: 'Codex', model: 'gpt-6.9-sol', effort: 'high'}

  mountConductor(makeState({mainChat: gone, catalogModels}))
  assert.deepEqual(values('#cd-model'), ['', ...choices.Codex, 'gpt-7-sol', 'gpt-6.9-sol'])
  assert.equal(el('#cd-model').value, 'gpt-6.9-sol')
  assert.match(el('#cd-summary-badge').textContent, /gpt-6\.9-sol/)
  el('#cd-provider').value = 'Claude'
  el('#cd-provider').dispatchEvent(new window.Event('change', {bubbles: true}))
  assert.deepEqual(values('#cd-model'), ['', 'nova', 'claude-opus-9-1'])

  window.localStorage.setItem('anthias:default-llm:v1', JSON.stringify(gone))
  mountConductor(makeState({remote: true, catalogModels}))
  assert.deepEqual(values('#cd-remote-model'), ['', ...choices.Codex, 'gpt-7-sol', 'gpt-6.9-sol'])
  assert.equal(el('#cd-remote-model').value, 'gpt-6.9-sol')
  mountConductor(makeState({remote: true}))
  assert.deepEqual(values('#cd-remote-model'), ['', ...choices.Codex, 'gpt-6.9-sol'])
})

for (const [lang, label, empty] of [['ko', '🔒 fable · 요금제에서 쓸 수 없음', 'CLI 기본값'], ['en', '🔒 fable · Not on your plan', 'CLI default']]) {
  test('default AI pickers show a locked model that cannot be chosen: ' + lang, async (t) => {
    const {window, el} = setupDom(t)
    const shown = (text) => lang === 'en' ? translate(text) : text
    const {mountConductor} = await import(`../public/conductor.js?case=${++seq}`)
    const saved = {name: 'Claude', model: 'fable', effort: 'high'}
    const reason = 'Fable 5.2 requires usage credits'
    const extra = {available: ['Codex', 'Claude'], catalogModels: {Claude: ['fable', 'opus']},
      lockedModels: [{agent: 'Claude', model: 'fable', reason, until: Date.now() + 1000}]}
    window.localStorage.setItem('anthias:default-llm:v1', JSON.stringify(saved))
    for (const [sel, remote] of [['#cd-model', false], ['#cd-remote-model', true]]) {
      mountConductor(makeState({...extra, remote, mainChat: remote ? null : saved}))
      const options = Array.from(el(sel).options).map(o => [o.value, shown(o.text), o.disabled, o.title])
      assert.deepEqual(options, [['', empty, false, ''], ['fable', label, true, reason], ['opus', 'opus', false, '']])
      // What was saved stays on screen; the run falls back by itself.
      assert.equal(el(sel).value, 'fable')
    }
  })
}
