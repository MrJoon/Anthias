import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'
import {setImmediate as turn} from 'node:timers/promises'

const HTML = readFileSync('public/index.html', 'utf8')
let seq = 0

function setupDom(t, {blocked = false, darkMedia = false, fetchImpl} = {}) {
  const dom = new JSDOM(HTML, {url: 'https://example.org', pretendToBeVisual: true})
  const {window} = dom

  if (darkMedia) {
    window.matchMedia = (query) => ({
      matches: query === '(prefers-color-scheme: dark)',
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })
  }

  if (blocked) {
    for (const name of ['sessionStorage', 'localStorage']) {
      Object.defineProperty(window, name, {
        configurable: true,
        get() {
          throw new Error('blocked')
        },
      })
    }
  }

  const globals = {
    window,
    document: window.document,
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

test('index.html loads extras.css and browser.css after style.css', () => {
  const {window} = new JSDOM(HTML)
  try {
    const hrefs = Array.from(
      window.document.querySelectorAll('head link[rel="stylesheet"]'),
      (link) => link.getAttribute('href')
    )
    const styleIdx = hrefs.indexOf('/style.css')
    const extrasIdx = hrefs.indexOf('/extras.css')
    const browserIdx = hrefs.indexOf('/browser.css')
    assert.ok(styleIdx >= 0, 'style.css link should exist')
    assert.ok(extrasIdx > styleIdx, 'extras.css should come after style.css')
    assert.ok(browserIdx > styleIdx, 'browser.css should come after style.css')
  } finally {
    window.close()
  }
})

test('dark mode toggle persists preference and respects system preference', async (t) => {
  const {window, document, el} = setupDom(t, {darkMedia: true})
  const {mountExtras} = await import(`../public/extras.js?case=${++seq}`)
  mountExtras()

  const root = document.documentElement
  const toggle = el('.x-theme-toggle')
  assert.ok(toggle, 'theme toggle button should be mounted')
  assert.equal(root.dataset.theme, 'dark')
  assert.equal(root.dataset.themeSource, 'system')
  assert.equal(toggle.getAttribute('aria-pressed'), 'true')

  toggle.click()
  assert.equal(root.dataset.theme, 'light')
  assert.equal(root.dataset.themeSource, 'user')
  assert.equal(toggle.getAttribute('aria-pressed'), 'false')
  assert.equal(window.localStorage.getItem('anthias:theme'), 'light')

  toggle.click()
  assert.equal(root.dataset.theme, 'dark')
  assert.equal(root.dataset.themeSource, 'user')
  assert.equal(toggle.getAttribute('aria-pressed'), 'true')
  assert.equal(window.localStorage.getItem('anthias:theme'), 'dark')
})

test('dark mode restores stored localStorage preference on mount', async (t) => {
  const {window, document, el} = setupDom(t)
  window.localStorage.setItem('anthias:theme', 'dark')
  const {mountExtras} = await import(`../public/extras.js?case=${++seq}`)
  mountExtras()

  assert.equal(document.documentElement.dataset.theme, 'dark')
  assert.equal(document.documentElement.dataset.themeSource, 'user')
  assert.equal(el('.x-theme-toggle').getAttribute('aria-pressed'), 'true')
})

test('blocked localStorage and sessionStorage getters do not break extras', async (t) => {
  const {window, document, el} = setupDom(t, {blocked: true})
  el('#room').hidden = false
  el('#compose').hidden = false

  const {mountExtras} = await import(`../public/extras.js?case=${++seq}`)
  assert.doesNotThrow(() => mountExtras())

  // Dark mode still toggles light -> dark -> light in memory when localStorage getter throws
  const toggle = el('.x-theme-toggle')
  assert.ok(toggle)
  assert.equal(document.documentElement.dataset.theme, 'light')
  toggle.click()
  assert.equal(document.documentElement.dataset.theme, 'dark')
  assert.equal(toggle.getAttribute('aria-pressed'), 'true')
  toggle.click()
  assert.equal(document.documentElement.dataset.theme, 'light')
  assert.equal(toggle.getAttribute('aria-pressed'), 'false')

  // Compose tools work without throwing when sessionStorage getter throws
  const tools = el('.x-compose-tools')
  const textarea = el('#compose textarea')
  const templateSelect = el('.x-template-select')
  assert.ok(tools && !tools.hidden)

  templateSelect.value = 'bugfix'
  templateSelect.dispatchEvent(new window.Event('change', {bubbles: true}))
  assert.match(textarea.value, /\[목표\] 버그 원인 파악 및 수정/)
  assert.match(el('.x-char-count').textContent, /\/ 4,000자/)

  // Session switch saves and restores draft in memory fallback
  const sessionInput = el('#session')
  const savedBugfix = textarea.value
  sessionInput.value = '세션2'
  sessionInput.dispatchEvent(new window.Event('change', {bubbles: true}))
  textarea.value = ''
  textarea.dispatchEvent(new window.Event('input', {bubbles: true}))
  sessionInput.value = '기본'
  sessionInput.dispatchEvent(new window.Event('change', {bubbles: true}))
  assert.equal(textarea.value, savedBugfix)

  // Clear and submit do not throw
  el('.x-tool-btn-ghost').click()
  assert.equal(textarea.value, '')
  el('#compose').dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}))
  await turn()
})

test('project explorer loads mock local files, previews file modal, inserts reference, and shows git status', async (t) => {
  const calls = []
  const mockRepo = {
    files: ['README.md', 'public/app.js', 'public/extras.js'],
    branch: 'main',
    branches: ['feature/ui', 'main'],
    changes: [' M public/extras.js', ' D old.txt'],
  }
  const mockFileContents = {
    'public/extras.js': 'const theme = "dark";\nexport function mountExtras() {}\n',
    'README.md': '# Anthias\n',
  }

  const fetchImpl = async (url) => {
    calls.push(url)
    if (url === '/files') {
      return Response.json(mockRepo)
    }
    if (url.startsWith('/files?path=')) {
      const filePath = decodeURIComponent(url.slice('/files?path='.length))
      if (Object.hasOwn(mockFileContents, filePath)) {
        return Response.json({path: filePath, text: mockFileContents[filePath]})
      }
      return Response.json({error: 'not found'}, {status: 404})
    }
    return Response.json({error: 'unknown'}, {status: 404})
  }

  const {window, el, all} = setupDom(t, {fetchImpl})
  el('#room').hidden = false
  el('#projects').hidden = false
  el('#compose').hidden = false

  const {mountExtras} = await import(`../public/extras.js?case=${++seq}`)
  const {showBrowser} = await import(`../public/browser.js?case=${++seq}`)
  mountExtras()
  showBrowser({remote: false, projectId: 'proj-1'})

  const panel = el('#explorer')
  assert.ok(panel, 'explorer panel should mount')
  assert.ok(el('#projectToolsDetails #projectFiles').contains(panel))
  assert.equal(panel.hidden, false)
  assert.equal(calls.length, 0, 'should not fetch before expanding')

  // Expand explorer -> loads /files
  el('#explorer .exp-toggle').click()
  await turn()
  assert.deepEqual(calls, ['/files'])
  assert.equal(el('#explorer .exp-branch-badge').textContent, 'main')
  assert.equal(all('#explorer .exp-file-item').length, 3)

  // Search filter and clear
  const search = el('#explorer .exp-search-input')
  search.value = 'extras'
  search.dispatchEvent(new window.Event('input', {bubbles: true}))
  assert.equal(all('#explorer .exp-file-item').length, 1)
  assert.equal(el('#explorer .exp-file-open').textContent, 'public/extras.js')
  assert.equal(el('#explorer .exp-clear-btn').hidden, false)

  el('#explorer .exp-clear-btn').click()
  assert.equal(all('#explorer .exp-file-item').length, 3)

  // Open file modal and verify code lines
  const openExtrasBtn = all('#explorer .exp-file-open').find(
    (btn) => btn.textContent === 'public/extras.js'
  )
  openExtrasBtn.click()
  await turn()
  assert.equal(calls.at(-1), '/files?path=public%2Fextras.js')

  const modal = el('#explorer-modal')
  assert.equal(modal.hidden, false)
  assert.equal(el('#explorer-modal-title').textContent, 'public/extras.js')
  const lineTexts = all('#explorer-modal .exp-line-text').map((node) => node.textContent)
  assert.equal(lineTexts[0], 'const theme = "dark";')
  assert.equal(lineTexts[1], 'export function mountExtras() {}')

  // Insert path reference from modal -> updates #compose textarea and extras char counter
  el('#explorer-modal .exp-modal-insert-btn').click()
  assert.equal(el('#compose textarea').value, '@public/extras.js')
  assert.match(el('.x-char-count').textContent, /^17 \/ 4,000자$/)

  // Close modal with Escape
  window.document.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape'}))
  assert.equal(modal.hidden, true)

  // Switch to Git tab
  const gitTab = all('#explorer .exp-tab')[1]
  gitTab.click()
  assert.equal(el('#explorer-git-panel').hidden, false)
  assert.equal(el('#explorer-files-panel').hidden, true)
  assert.equal(el('#explorer .exp-current-branch').textContent, 'main')
  assert.deepEqual(
    all('#explorer .exp-branch-name').map((n) => n.textContent),
    ['feature/ui', 'main']
  )
  assert.equal(all('#explorer .exp-change-item').length, 2)
  assert.equal(all('#explorer .exp-change-path-btn').length, 1)
  assert.equal(el('#explorer .exp-change-path-text').textContent, 'old.txt')

  // Changing projectId resets and refetches when expanded
  showBrowser({remote: false, projectId: 'proj-2'})
  await turn()
  assert.equal(calls.filter((u) => u === '/files').length, 2)
})

test('project explorer is disabled in remote mode and closes when switching to remote', async (t) => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (url === '/files') {
      return Response.json({files: ['a.js'], branch: 'main', branches: ['main'], changes: []})
    }
    return Response.json({path: 'a.js', text: 'console.log(1)\n'})
  }

  const {el} = setupDom(t, {fetchImpl})
  const {showBrowser} = await import(`../public/browser.js?case=${++seq}`)

  // Start in remote mode
  showBrowser({remote: true, projectId: 'proj-1'})
  const panel = el('#explorer')
  assert.ok(panel)
  assert.equal(panel.hidden, true)

  // Clicking toggle or refresh in remote mode does not fetch
  el('#explorer .exp-toggle').click()
  el('#explorer .exp-refresh-btn').click()
  await turn()
  assert.equal(calls.length, 0)

  // Switch to local mode -> now visible and fetches (panel was expanded)
  showBrowser({remote: false, projectId: 'proj-1'})
  await turn()
  assert.equal(panel.hidden, false)
  assert.deepEqual(calls, ['/files'])

  // Open modal, then switch back to remote -> hides panel and closes modal
  el('#explorer .exp-file-open').click()
  await turn()
  assert.equal(el('#explorer-modal').hidden, false)

  showBrowser({remote: true, projectId: 'proj-1'})
  assert.equal(panel.hidden, true)
  assert.equal(el('#explorer-modal').hidden, true)

  const countBefore = calls.length
  el('#explorer .exp-refresh-btn').click()
  await turn()
  assert.equal(calls.length, countBefore)
})
