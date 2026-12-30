import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, open, rm, symlink, utimes, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { discoverCatalog, adapt } from '../server/ai/catalog.js'
import { choices, estimate, pickable } from '../public/planner.js'

async function makeCli(dir, name, body) {
  const path = join(dir, name)
  await writeFile(path, `#!${process.execPath}\n${body}\n`, 'utf8')
  await chmod(path, 0o755)
  return path
}

test('discoverCatalog는 로컬 CLI 버전과 지원 모델 목록을 조회한다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'anthias-catalog-'))
  try {
    const codex = await makeCli(dir, 'codex', `
      if (process.argv[2] === '--version') {
        console.log('codex-cli 0.112.0')
        process.exit(0)
      }
      if (process.argv[2] === 'app-server') {
        let buf = ''
        process.stdin.setEncoding('utf8')
        process.stdin.on('data', chunk => {
          buf += chunk
          const lines = buf.split('\\n')
          buf = lines.pop()
          for (const line of lines) {
            if (!line.trim()) continue
            const msg = JSON.parse(line)
            if (msg.method === 'initialize') {
              console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { serverInfo: { name: 'codex' } } }))
            } else if (msg.method === 'model/list') {
              console.log(JSON.stringify({
                jsonrpc: '2.0',
                id: msg.id,
                result: {
                  data: [
                    { id: 'gpt-6.2-sol' },
                    { id: 'gpt-6.4-sol' },
                    { id: 'gpt-6.5-sol-preview' },
                    { id: 'gpt-6.9-sol', hidden: true },
                    { id: 'gpt-6.8-sol', deprecated: true }
                  ]
                }
              }))
            }
          }
        })
      }
    `)
    const agy = await makeCli(dir, 'agy', `
      if (process.argv[2] === '--version') {
        console.log('1.5.30')
        process.exit(0)
      }
      if (process.argv[2] === 'models') {
        console.log('\\x1b[1mMODEL\\x1b[0m                 DESCRIPTION')
        console.log('* gemini-4-neon       (default)')
        console.log('- gemini-4.1-neon     Gemini 4.1 Neon')
        console.log('- gemini-4.2-neon-exp Experimental')
      }
    `)
    const claude = await makeCli(dir, 'claude', `
      if (process.argv[2] === '--version') console.log('2.1.50 (Claude Code)')
    `)
    const grok = await makeCli(dir, 'grok', `
      if (process.argv[2] === '--version') console.log('grok v0.4.2')
    `)

    const catalog = await discoverCatalog(['Codex', 'Gemini', 'Claude', 'Grok'], {
      commands: { Codex: codex, Gemini: agy, Claude: claude, Grok: grok },
      timeoutMs: 10000,
      home: dir,
      env: {}
    })

    assert.deepEqual(catalog.versions, {
      Codex: '0.112.0',
      Gemini: '1.5.30',
      Claude: '2.1.50',
      Grok: '0.4.2'
    })
    assert.deepEqual(catalog.models, {
      Codex: ['gpt-6.2-sol', 'gpt-6.4-sol', 'gpt-6.5-sol-preview'],
      Gemini: ['gemini-4-neon', 'gemini-4.1-neon', 'gemini-4.2-neon-exp']
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('discoverCatalog는 응답 없는 CLI를 안전 시간 내에 중단한다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'anthias-catalog-timeout-'))
  try {
    const slowCodex = await makeCli(dir, 'codex', `
      if (process.argv[2] === '--version') {
        console.log('0.100.0')
        process.exit(0)
      }
      setTimeout(() => {}, 60000)
    `)
    const slowAgy = await makeCli(dir, 'agy', `
      setTimeout(() => {}, 60000)
    `)

    const started = Date.now()
    const catalog = await discoverCatalog(['Codex', 'Gemini'], {
      commands: { Codex: slowCodex, Gemini: slowAgy },
      timeoutMs: 6000
    })
    const elapsed = Date.now() - started

    assert(elapsed < 20000, `expected bounded timeout, got ${elapsed}ms`)
    assert.deepEqual(catalog.versions, { Codex: '0.100.0' })
    assert.deepEqual(catalog.models, {})
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('discoverCatalog는 빈 목록과 미지원 CLI 이름을 안전하게 처리한다', async () => {
  assert.deepEqual(await discoverCatalog([]), { versions: {}, models: {} })
  assert.deepEqual(await discoverCatalog(null), { versions: {}, models: {} })
  assert.deepEqual(await discoverCatalog(['Unknown']), { versions: {}, models: {} })
})

test('adapt는 자동 작업에서만 같은 계열·동일 등급의 최신 안정 모델로 갱신한다', () => {
  const catalog = {
    versions: { Codex: '0.112.0', Gemini: '1.5.30' },
    models: {
      Codex: [
        'gpt-6.1-terra',
        'gpt-6.2-terra',
        'gpt-6.2-sol',
        'gpt-6.3-sol',
        'gpt-6.4-sol',
        'gpt-6.5-sol-preview',
        'gpt-6.6-sol-rc1',
        'gpt-6.3-astra',
        'gpt-6.5-astra'
      ],
      Gemini: [
        'gemini-4-hydrogen',
        'gemini-4.1-hydrogen',
        'gemini-4-neon',
        'gemini-4.1-neon',
        'gemini-4.2-neon-beta'
      ]
    }
  }

  const simple = { mode: 'Auto', prompt: '문구 오타 수정' }
  const simpleAdapted = adapt(simple, 'Codex', catalog)
  assert.notEqual(simpleAdapted, simple)
  assert.equal(simple.model, undefined)
  assert.equal(simpleAdapted.model, 'gpt-6.2-terra')

  const normal = { mode: 'Auto', prompt: '일반 기능 구현' }
  assert.equal(adapt(normal, 'Codex', catalog).model, 'gpt-6.4-sol')
  assert.equal(adapt({ mode: 'Review', prompt: '일반 기능 구현' }, 'Codex', catalog).model, 'gpt-6.4-sol')
  assert.equal(adapt({ mode: 'Parallel', prompt: '일반 기능 구현' }, 'Codex', catalog).model, 'gpt-6.4-sol')

  const complex = { mode: 'Auto', prompt: '보안 아키텍처 개선' }
  assert.equal(adapt(complex, 'Codex', catalog).model, 'gpt-6.5-astra')

  const geminiNormal = adapt({ mode: 'Auto', prompt: '일반 기능 구현' }, 'Gemini', catalog)
  assert.equal(geminiNormal.model, 'gemini-4.1-neon')
  assert.equal(adapt({ mode: 'Auto', prompt: '색상 수정' }, 'Gemini', catalog).model, 'gemini-4.1-hydrogen')
})

test('adapt는 수동 작업과 명시적 모델 선택을 변경하지 않는다', () => {
  const catalog = {
    versions: { Codex: '0.112.0' },
    models: { Codex: ['gpt-6.4-sol'] }
  }

  const manual = { mode: 'Codex', prompt: '일반 기능 구현' }
  const manualCopy = adapt(manual, 'Codex', catalog)
  assert.notEqual(manualCopy, manual)
  assert.equal(manualCopy.model, undefined)

  const pinned = { mode: 'Auto', prompt: '일반 기능 구현', model: 'gpt-6.1-terra' }
  const pinnedCopy = adapt(pinned, 'Codex', catalog)
  assert.notEqual(pinnedCopy, pinned)
  assert.equal(pinnedCopy.model, 'gpt-6.1-terra')
})

test('adapt는 다른 계열·다른 등급·구버전·불안정·모호한 후보를 채택하지 않는다', () => {
  const job = { mode: 'Auto', prompt: '일반 기능 구현' }

  assert.equal(adapt(job, 'Codex', {
    models: {
      Codex: [
        'gpt-6.1-sol',
        'gpt-6.2-sol',
        'gpt-6.2.0-sol',
        'gpt-6.3-astra',
        'gpt-6.4-terra',
        'gpt-6.4-sol-preview',
        'gpt-6.4-sol-exp',
        'gpt-6.4-sol-2026-12-01',
        'o4-7.0-sol'
      ]
    }
  }).model, undefined)

  assert.equal(adapt(job, 'Codex', {
    models: { Codex: ['gpt-6.3-sol', 'gpt-6.3.0-sol'] }
  }).model, undefined)

  assert.equal(adapt(job, 'Gemini', {
    models: { Gemini: ['gemini-4.2-neon-low'] }
  }).model, undefined)

  assert.equal(adapt(job, 'Gemini', {
    models: { Gemini: ['gemini-4.2-neon-low', 'gemini-4.2-neon-medium'] }
  }).model, 'gemini-4.2-neon')

  assert.equal(adapt(job, 'Grok', { models: { Grok: ['grok-5-fast'] } }).model, undefined)
})

test('갱신된 신규 모델의 미등록 단가는 null을 유지한다', () => {
  const adapted = adapt(
    { mode: 'Auto', prompt: '일반 기능 구현' },
    'Codex',
    { models: { Codex: ['gpt-6.4-sol'] } }
  )
  assert.equal(adapted.model, 'gpt-6.4-sol')
  assert.equal(estimate(adapted.model, { input: 1000, output: 200 }), null)
})

const HELP = `Usage: claude [options] [command] [prompt]

Options:
  --fallback-model <model>              Used when 'overloaded' is returned
  --model <model>                       Model for the current session. Use an
                                        alias for the latest model (e.g.
                                        'fable', 'opus', or 'nova') or a
                                        model's full name ('claude-nova-9').
  -n, --name <name>                     Set a name such as 'draft'

Commands:
  mcp                                   Manage 'servers'
`
const answer = (model, type = 'assistant') => JSON.stringify({ type, message: { model, content: [{ type: 'text', text: '"model":"claude-from-text"' }] } })

// Claude Code is mocked: `claude --help` through exec, and its logs as files in a temporary home folder.
async function claudeHome(t, files) {
  const home = await mkdtemp(join(tmpdir(), 'anthias-claude-models-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(home, path)), { recursive: true })
    await writeFile(join(home, path), text)
  }
  const opened = []
  const discover = (options = {}) => discoverCatalog(['Claude'], {
    home, env: {}, timeoutMs: 10000,
    exec: async (cmd, args) => ({ stdout: args[0] === '--help' ? HELP : '2.1.358 (Claude Code)' }),
    open: (path, flags) => { opened.push([path.slice(home.length + 1), flags]); return open(path, flags) },
    ...options
  })
  return { home, opened, discover }
}

test('Claude 모델은 도움말의 별칭과 최근 로그의 모델 ID에서 찾고 인증 파일은 열지 않는다', async t => {
  const { home, opened, discover } = await claudeHome(t, {
    '.claude/.credentials.json': answer('claude-secret-1'),
    '.claude/projects/.credentials.json': answer('claude-secret-2'),
    '.claude/projects/p/auth.json': answer('claude-secret-3'),
    '.claude/projects/p/a.jsonl': ['cut off "claude-broken"}', answer('claude-opus-9-1'), answer('<synthetic>'), answer('gpt-9'),
      answer('claude-Bad_Id'), answer('claude-opus-9-1[1m]'), answer('claude-opus-9-1')].join('\n') + '\n',
    '.claude/projects/p/s/subagents/b.jsonl': answer('claude-haiku-9')
  })
  if (process.platform !== 'win32') await symlink(join(home, '.claude/.credentials.json'), join(home, '.claude/projects/p/link.jsonl'))
  const { models } = await discover()
  assert.deepEqual(models.Claude, ['fable', 'opus', 'nova', 'claude-haiku-9', 'claude-opus-9-1', 'claude-opus-9-1[1m]'])
  assert.deepEqual(opened.map(([path, flags]) => [path.replaceAll('\\', '/'), flags]).sort(),
    [['.claude/projects/p/a.jsonl', 'r'], ['.claude/projects/p/s/subagents/b.jsonl', 'r']])
  assert.deepEqual(pickable('Claude', { models }), [...choices.Claude, 'nova', 'claude-haiku-9', 'claude-opus-9-1', 'claude-opus-9-1[1m]'])
})

test('Claude 로그는 최근 50개 파일의 마지막 256KB만 읽는다', async t => {
  const files = Object.fromEntries(Array.from({ length: 52 }, (_, i) => [`.claude/projects/p/${i}.jsonl`, answer('claude-m-' + i)]))
  files['.claude/projects/p/51.jsonl'] = answer('claude-early') + '\n' + 'x'.repeat(256 * 1024) + '\n' + answer('claude-late')
  const { home, opened, discover } = await claudeHome(t, files)
  for (let i = 0; i < 52; i++) await utimes(join(home, `.claude/projects/p/${i}.jsonl`), 1000 + i, 1000 + i)
  const { models } = await discover()
  assert.equal(opened.length, 50)
  for (const id of ['claude-m-0', 'claude-m-1', 'claude-early']) assert.ok(!models.Claude.includes(id), id)
  for (const id of ['claude-m-2', 'claude-m-50', 'claude-late']) assert.ok(models.Claude.includes(id), id)
})

test('Claude 모델을 찾지 못하면 고정 목록만 남고, 한쪽 실패는 다른 쪽을 막지 않는다', async t => {
  const { discover } = await claudeHome(t, { '.claude/projects/p/a.jsonl': answer('claude-opus-9-1') })
  const broken = async () => { throw Error('failed') }
  const nothing = await discover({ exec: broken, open: broken })
  assert.deepEqual(nothing, { versions: {}, models: {} })
  assert.deepEqual(pickable('Claude', nothing), choices.Claude)
  // Reading that never ends is given up on.
  const slow = await discover({ exec: broken, open: () => new Promise(() => {}), timeoutMs: 50 })
  assert.deepEqual(slow.models, {})
  assert.deepEqual((await discover({ exec: broken })).models.Claude, ['claude-opus-9-1'])
  assert.deepEqual((await discover({ open: broken })).models.Claude, ['fable', 'opus', 'nova'])
})

test('Gemini CLI가 오류 출력에만 남긴 로그는 모델 이름으로 읽지 않는다', async () => {
  const exec = async (cmd, args) => args[0] === 'models' ? { stdout: '', stderr: 'I1230 21:10:39 server.go] started' } : { stdout: '1.6.6' }
  assert.deepEqual((await discoverCatalog(['Gemini'], { exec })).models, {})
})
