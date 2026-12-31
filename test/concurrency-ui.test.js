import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {readFileSync} from 'node:fs'
import {threadState} from '../public/conversation.js'
import {DIRTY_SKIP_KEY} from '../public/detail.js'

function bootDom(t, state, fetchImpl, url = 'http://localhost:4317') {
  const {window} = new JSDOM(readFileSync('public/index.html', 'utf8'), {url})
  window.localStorage.setItem('anthias.intro.v1', 'done')
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  window.HTMLDialogElement.prototype.close = function () { this.open = false }
  const saved = {}
  const fetchFn = fetchImpl || (async () => Response.json(state))
  for (const [key, value] of Object.entries({
    window,
    document: window.document,
    Option: window.Option,
    File: window.File,
    FileReader: window.FileReader,
    CustomEvent: window.CustomEvent,
    Event: window.Event,
    setInterval: () => 0,
    fetch: fetchFn,
  })) {
    saved[key] = globalThis[key]
    globalThis[key] = value
  }
  t.after(() => {
    Object.assign(globalThis, saved)
    window.close()
  })
  return {window, el: s => window.document.querySelector(s)}
}

test('대화 상태 우선순위: 승인 대기 > 실행 중 > 대기 > 보완·검토·미검증 > 반영 대기 > 최근 발췌', () => {
  const limits = {session: 1, project: 3, server: 4, provider: 2}
  const approval = {id: '1', status: '승인 대기', steps: []}
  const running = {id: '2', status: '실행 중', steps: [{name: 'Gemini', role: '개발', status: '실행 중'}]}
  const queuedSession = {id: '3', status: '대기열', waiting: 'session', steps: []}
  const queuedProject = {id: '4', status: '대기열', waiting: 'project', steps: []}
  const queuedServer = {id: '5', status: '대기열', waiting: 'server', steps: []}
  const needsFix = {
    id: '6', status: '완료', changed: true, steps: [],
    quality: {evidence: {verdicts: [{status: '미충족', reason: '누락'}]}},
  }
  const unverified = {id: '7', status: '완료', validation: {ok: true, unverified: true}, steps: []}
  const readyApply = {id: '8', status: '완료', changed: true, applied: false, steps: []}
  const legacyDone = {id: '9', status: '완료', steps: []}
  const alreadyApplied = {id: '10', status: '완료', changed: true, applied: true, steps: []}

  assert.equal(threadState([running, approval], limits).kind, 'approval')
  assert.equal(threadState([queuedProject, running], limits).label, '실행 중 · Gemini · 개발')
  assert.equal(threadState([needsFix, queuedSession], limits).label, '대기 · 이 대화의 앞 작업')
  assert.equal(threadState([queuedProject], limits).label, '대기 · 프로젝트 3개 실행 중')
  assert.equal(threadState([queuedServer], limits).label, '대기 · 전체 4개 실행 중')
  assert.equal(threadState([readyApply, needsFix], limits).label, '반영 대기')
  assert.equal(threadState([needsFix, readyApply], limits).label, '보완 필요')
  assert.equal(threadState([unverified, readyApply], limits).label, '미검증')
  assert.equal(threadState([readyApply], limits).label, '반영 대기')
  assert.equal(threadState([readyApply], limits).attention, true)
  assert.equal(threadState([legacyDone], limits).kind, 'idle')
  assert.equal(threadState([legacyDone], limits).attention, false)
  assert.equal(threadState([alreadyApplied], limits).kind, 'idle')
  assert.equal(threadState([alreadyApplied], limits).attention, false)
})

test('두 대화 동시 실행 중 전송 가능, 상한 시 대기열 전환, 대기 이유·취소, 승인 버튼 상한 규칙', async t => {
  const requests = []
  const state = {
    limits: {session: 1, project: 3, server: 4, provider: 2},
    jobs: [
      {id: 'r1', session: '대화 A', status: '실행 중', mode: 'Auto', date: 300, prompt: 'A 작업', steps: [{name: 'Codex', role: '개발', status: '실행 중'}]},
      {id: 'q1', session: '대화 A', status: '대기열', waiting: 'session', mode: 'Auto', date: 250, prompt: 'A 후속', steps: []},
      {id: 'p1', session: '대화 B', status: '승인 대기', mode: 'Auto', date: 200, prompt: 'B 승인 요청', steps: []},
      {id: 'd1', session: '대화 B', status: '완료', mode: 'Auto', date: 100, prompt: 'B 이전', steps: [{name: 'Codex', role: '개발', status: '완료', text: '끝'}]},
    ],
    remote: false,
    available: ['Codex', 'Gemini'],
    order: ['Codex', 'Gemini'],
    quota: {},
    projectId: 'p',
    project: 'demo',
    projects: [],
    providers: [{name: 'Codex', installed: true, enabled: true, ready: true, status: '사용 가능'}],
    preferred: {},
    stats: {},
    slack: {},
    mainChat: {name: 'Codex', model: '', effort: 'auto'},
  }
  const {window, el} = bootDom(t, state, async (url, init) => {
    if (init?.method === 'POST') {
      requests.push({url, body: JSON.parse(init.body)})
      return Response.json({id: 'new1', status: '대기열'}, {status: 202})
    }
    return Response.json(state)
  })
  await import('../public/app.js?concurrency1')
  await new Promise(r => setImmediate(r))

  // 대화 A는 실행 중 + 대기열이 있으므로 입력창이 대기열에 추가 모드로 전환되고 취소 버튼이 노출된다
  assert.equal(el('#session').value, '대화 A')
  assert.equal(el('#startWork').disabled, false)
  assert.equal(el('#startWork').textContent, '대기열에 추가 ↗')
  assert.equal(el('#cd-chat-submit').disabled, false)
  assert.match(el('#cd-chat-submit').textContent, /대기열에 추가/)
  assert.equal(el('#composeQueueHint').hidden, false)
  assert.match(el('#composeQueueHint').textContent, /이 대화의 앞 작업/)
  assert.match(el('#messages').textContent, /대기열에 등록됨 · 이 대화의 앞 작업 대기 중/)

  // 대기 취소 버튼 클릭 시 /queue/cancel 호출
  const cancelBtn = el('#messages .cancelQueue')
  assert(cancelBtn)
  await cancelBtn.onclick()
  assert.deepEqual(requests.at(-1), {url: '/queue/cancel', body: {id: 'q1'}})

  // 대화 B로 전환하면 세 번째 작업을 바로 시작할 수 있다.
  const threadB = [...window.document.querySelectorAll('#threadList button')].find(b => b.dataset.name === '대화 B')
  threadB.click()
  assert.equal(el('#session').value, '대화 B')
  assert.equal(el('#startWork').disabled, false)
  assert.equal(el('#startWork').textContent, '작업 시작 ↗')
  assert.equal(el('#composeQueueHint').hidden, true)

  const approveBtn = [...window.document.querySelectorAll('#jobs article')].find(a => a.textContent.includes('B 승인 요청')).querySelector('.actions button')
  assert.equal(approveBtn.disabled, false)

  // 세 번째 작업이 실행되면 대화 B의 전송은 대기열로 전환되고 승인은 비활성화된다.
  state.jobs.unshift({id: 'r2', session: '대화 C', status: '실행 중', mode: 'Auto', date: 400, prompt: 'C 작업', steps: [{name: 'Gemini', role: '개발', status: '실행 중'}]})
  state.jobs.unshift({id: 'r3', session: '대화 D', status: '실행 중', mode: 'Auto', date: 500, prompt: 'D 작업', steps: [{name: 'Claude', role: '개발', status: '실행 중'}]})
  // A refresh already in flight ignores the event, so ask again until the new state is drawn.
  for(let i = 0; i < 50 && !el('#startWork').textContent.startsWith('대기열'); i++){
    window.dispatchEvent(new window.Event('online'))
    await new Promise(r => setTimeout(r, 10))
  }

  assert.equal(el('#startWork').disabled, false)
  assert.equal(el('#startWork').textContent, '대기열에 추가 ↗')
  // Light chat does not count towards the project limit; work does.
  assert.equal(el('#composeQueueHint').hidden, true)
  el('#compose textarea').value = '로그인 버튼 고쳐 줘'
  el('#compose textarea').dispatchEvent(new window.Event('input', {bubbles: true}))
  assert.match(el('#composeQueueHint').textContent, /프로젝트 3개 실행 중/)
  const approveBtnFull = [...window.document.querySelectorAll('#jobs article')].find(a => a.textContent.includes('B 승인 요청')).querySelector('.actions button')
  assert.equal(approveBtnFull.disabled, true)
  assert.match(window.document.querySelector('#approve-reason-p1').textContent, /프로젝트에서 3개 작업이 실행 중/)

  // 대시보드 멀티 실행 표시 확인
  assert.equal(el('#monitor .orbit'), null)
  assert.equal(window.document.querySelectorAll('#monitor .monitor-job').length, 3)
})

test('확인 필요 개수 필터, 모바일 배지 및 aria-label', async t => {
  const state = {
    limits: {session: 1, project: 3, server: 4, provider: 2},
    jobs: [
      {id: 'j1', session: '승인 대화', status: '승인 대기', mode: 'Auto', date: 400, prompt: '승인', steps: []},
      {id: 'j2', session: '반영 대화', status: '완료', changed: true, applied: false, mode: 'Auto', date: 300, prompt: '반영', steps: [{name: 'Codex', role: '개발', status: '완료', text: '변경'}]},
      {id: 'j3', session: '실패 대화', status: '실패', mode: 'Auto', date: 200, prompt: '실패', steps: []},
      {id: 'j4', session: '일반 대화', status: '완료', mode: 'Auto', date: 100, prompt: '일반', steps: [{name: 'Codex', role: '개발', status: '완료', text: '완료'}]},
    ],
    remote: false,
    available: ['Codex'],
    order: ['Codex'],
    quota: {},
    projectId: 'p',
    project: 'demo',
    projects: [],
    providers: [],
    preferred: {},
    stats: {},
    slack: {},
  }
  const {window, el} = bootDom(t, state)
  await import('../public/app.js?attention1')
  await new Promise(r => setImmediate(r))

  assert.equal(el('#attentionFilter').hidden, false)
  assert.equal(el('#attentionFilter').textContent, '확인 필요 3')
  assert.equal(el('#menuBadge').hidden, false)
  assert.equal(el('#menuBadge').textContent, '3')
  assert.equal(el('#menuToggle').getAttribute('aria-label'), '대화 목록, 확인 필요 3건')

  el('#attentionFilter').click()
  assert.equal(el('#attentionFilter').getAttribute('aria-pressed'), 'true')
  const visible = [...window.document.querySelectorAll('#threadList button:not([hidden])')].map(b => b.dataset.name)
  assert.deepEqual(visible, ['승인 대화', '반영 대화', '실패 대화'])

  // 0건이 되면 버튼과 배지가 숨겨진다
  state.jobs = [{id: 'j4', session: '일반 대화', status: '완료', mode: 'Auto', date: 100, prompt: '일반', steps: []}]
  window.dispatchEvent(new window.Event('online'))
  await new Promise(r => setImmediate(r))
  await new Promise(r => setImmediate(r))

  assert.equal(el('#attentionFilter').hidden, true)
  assert.equal(el('#menuBadge').hidden, true)
  assert.equal(el('#menuToggle').getAttribute('aria-label'), '대화 목록')
})

test('대화별 초안·첨부 보존 및 전송 중 대화 전환 시 처음 고른 대화로만 전송', async t => {
  const requests = []
  let resolvePost
  const state = {
    jobs: [
      {id: 'a1', session: '대화 A', status: '완료', mode: 'Auto', date: 200, prompt: 'A', steps: []},
      {id: 'b1', session: '대화 B', status: '완료', mode: 'Auto', date: 100, prompt: 'B', steps: []},
    ],
    remote: false,
    available: ['Codex'],
    order: ['Codex'],
    quota: {},
    projectId: 'p',
    project: 'demo',
    projects: [],
    providers: [],
    preferred: {},
    stats: {},
    slack: {},
  }
  const {window, el} = bootDom(t, state, async (url, init) => {
    if (url === '/upload') {
      const body = JSON.parse(init.body)
      return Response.json({id: 'att-' + body.name, name: body.name, size: 12}, {status: 201})
    }
    if (url === '/jobs') {
      requests.push(JSON.parse(init.body))
      await new Promise(r => { resolvePost = r })
      return Response.json({id: 'j-new', status: '실행 중'}, {status: 202})
    }
    return Response.json(state)
  })
  await import('../public/app.js?draftattach')
  await new Promise(r => setImmediate(r))
  const {addFiles} = await import('../public/attach.js')

  // 대화 A에 초안 + 첨부 추가
  const ta = el('#compose textarea')
  ta.value = '대화 A 초안'
  ta.dispatchEvent(new window.Event('input', {bubbles: true}))
  addFiles([new window.File(['hello'], 'a.txt', {type: 'text/plain'})])
  await new Promise(r => setTimeout(r, 30))
  assert.equal(el('#attachTray').hidden, false)
  assert.match(el('#attachTray').textContent, /a\.txt/)

  // 대화 B로 전환 -> 초안·첨부 비어 있음
  const threadB = [...window.document.querySelectorAll('#threadList button')].find(b => b.dataset.name === '대화 B')
  const threadA = [...window.document.querySelectorAll('#threadList button')].find(b => b.dataset.name === '대화 A')
  threadB.click()
  assert.equal(ta.value, '')
  assert.equal(el('#attachTray').hidden, true)
  ta.value = '대화 B 초안'
  ta.dispatchEvent(new window.Event('input', {bubbles: true}))

  // 다시 대화 A로 돌아오면 초안과 첨부가 그대로 복원됨
  threadA.click()
  assert.equal(ta.value, '대화 A 초안')
  assert.equal(el('#attachTray').hidden, false)
  assert.match(el('#attachTray').textContent, /a\.txt/)

  // 대화 A에서 전송 시작 후 응답 오기 전에 대화 B로 전환
  const submitPromise = el('#compose').onsubmit({preventDefault() {}})
  await new Promise(r => setTimeout(r, 20))
  threadB.click()
  assert.equal(ta.value, '대화 B 초안')
  resolvePost()
  await submitPromise

  assert.equal(requests.length, 1)
  assert.equal(requests[0].session, '대화 A')
  assert.deepEqual(requests[0].attachments, ['att-a.txt'])
  // 대화 B의 초안은 유지되고 대화 A의 초안·첨부만 정리됨
  assert.equal(ta.value, '대화 B 초안')
  threadA.click()
  assert.equal(ta.value, '')
  assert.equal(el('#attachTray').hidden, true)
})

test('대시보드 실험 배지 표시 및 설정 고급 접기 배치', async t => {
  const state = {
    jobs: [],
    remote: false,
    available: ['Codex'],
    order: ['Codex'],
    quota: {},
    projectId: 'p',
    project: 'demo',
    projects: [],
    providers: [],
    preferred: {},
    stats: {},
    slack: {},
    hub: {board: [], timers: [], plugins: [], audit: [], roles: {}, memory: '', experiment: {active: true, baseline: 'score'}},
    savings: {observed: {}, results: {}, plan: null},
  }
  const {window, el} = bootDom(t, state)
  await import('../public/app.js?expprefs')
  await new Promise(r => setImmediate(r))

  // 한도 비교 실험은 기본 접힘, 실험 중 배지는 접혀 있어도 보임
  assert.equal(el('#savingsDetails').open, false)
  assert.equal(el('#savingsDetails').hidden, false)
  assert.equal(el('#experimentBadge').hidden, false)
  assert.equal(el('#experimentBadge').textContent, '실험 중')

  // 실험 끄면 배지 숨김
  state.hub.experiment.active = false
  window.dispatchEvent(new window.Event('online'))
  await new Promise(r => setImmediate(r))
  await new Promise(r => setImmediate(r))
  assert.equal(el('#experimentBadge').hidden, true)

  // 설정: 고급은 기본 접힘이고 내부에 pcPanel·creationSettings·settingsBackup 포함, 디자인은 독립 항목
  el('[data-screen=prefs]').click()
  const adv = el('#advancedSettings')
  assert.equal(adv.open, false)
  assert(adv.contains(el('#pcPanel')))
  assert(adv.contains(el('#creationSettings')))
  assert(adv.contains(el('#settingsBackup')))
  assert(!adv.contains(el('#designPanel')))
  assert(!adv.contains(el('#providers')))
  assert(!adv.contains(el('#appearance')))
  assert(!adv.contains(el('#tunnelPanel')))
})

test('미커밋 확인 창은 편집 전 전송을 보류하고 계속할 때만 세션 생략을 저장한다',async t=>{
  const files=['a.js','b.js','c.js','d.js','e.js']
  const state={jobs:[{id:'old',session:'기본',mode:'Auto',status:'완료',date:100,prompt:'이전 작업',
    steps:[],dirtyAtStart:{count:2}}],remote:false,available:['Codex','Gemini'],order:['Codex','Gemini'],
    quota:{},projectId:'p',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    mainChat:{name:'Codex'},sourceDirty:{count:7,files}}
  const sent=[]
  const {window,el}=bootDom(t,state,async(url,init)=>{
    if(url==='/jobs'){
      sent.push(JSON.parse(init.body))
      return Response.json({id:'new'},{status:202})
    }
    return Response.json(state)
  })
  await import('../public/app.js?dirty-confirm')
  const tick=()=>new Promise(resolve=>setImmediate(resolve))
  await tick()
  assert.match(el('#jobs .detail-dirty-start').textContent,/변경 2개가 있는 상태로 시작/)
  const dialog=el('#dirtyConfirm'),skip=el('#dirtyConfirmSkip')
  const edit='코드를 고쳐 줘'
  const submit=(mode,prompt=edit,chat=false)=>{
    el('#mode').value=mode
    el('#chatIntent').value=chat?'yes':''
    el('#compose textarea').value=prompt
    return el('#compose').onsubmit({preventDefault(){}})
  }
  for(const mode of ['Auto','Review','Parallel','Codex']){
    const pending=submit(mode)
    await tick()
    assert.equal(dialog.open,true,mode)
    assert.equal(sent.length,0)
    assert.equal(el('#dirtyConfirmMessage').textContent,
      '원본에 커밋하지 않은 변경 7개가 있습니다. AI는 마지막 커밋 기준으로 작업하고, 반영 전에 정리해야 합니다.')
    assert.deepEqual([...dialog.querySelectorAll('li')].map(li=>li.textContent),files)
    assert.equal(el('#dirtyConfirmMore').textContent,'외 2개')
    assert.equal(skip.checked,false)
    skip.checked=true
    el('#dirtyConfirmCancel').click()
    await pending
    assert.equal(dialog.open,false)
    assert.equal(sent.length,0)
    assert.equal(window.sessionStorage.getItem(DIRTY_SKIP_KEY),null)
  }
  const withoutDialog=async(mode,prompt=edit,chat=false)=>{
    const before=sent.length
    const pending=submit(mode,prompt,chat)
    await tick()
    assert.equal(dialog.open,false,mode+' '+prompt)
    await pending
    assert.equal(sent.length,before+1)
    assert.equal(sent.at(-1).chat,chat)
    assert.equal(sent.at(-1).prompt,prompt)
  }
  await withoutDialog('Auto',edit,true)
  await withoutDialog('Discuss')
  await withoutDialog('Review','Do not modify any files. Audit server.js.')
  const pending=submit('Auto')
  await tick()
  assert.equal(dialog.open,true)
  skip.checked=true
  el('#dirtyConfirmContinue').click()
  await pending
  assert.equal(sent.length,4)
  assert.equal(window.sessionStorage.getItem(DIRTY_SKIP_KEY),'yes')
  assert.equal(window.localStorage.getItem(DIRTY_SKIP_KEY),null)
  await withoutDialog('Parallel')
})

test('미커밋 변경이 0건이면 편집 요청에도 확인 창을 열지 않는다',async t=>{
  const state={jobs:[],remote:false,available:['Codex'],order:['Codex'],mainChat:{name:'Codex'},
    quota:{},projectId:'p',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    sourceDirty:{count:0,files:[]}}
  const sent=[]
  const {el}=bootDom(t,state,async(url,init)=>{
    if(url==='/jobs')sent.push(JSON.parse(init.body))
    return Response.json(state)
  })
  await import('../public/app.js?dirty-clean')
  await new Promise(r=>setImmediate(r))
  el('#mode').value='Auto'
  el('#compose textarea').value='코드를 고쳐 줘'
  const pending=el('#compose').onsubmit({preventDefault(){}})
  await new Promise(r=>setImmediate(r))
  assert.equal(el('#dirtyConfirm').open,false)
  await pending
  assert.equal(sent.length,1)
  assert.equal(sent[0].mode,'Auto')
})

test('앞 결과 선택은 대화마다 유지되고 새로 시작하면 continueFrom을 보내지 않는다',async t=>{
  const jobs=['a','b','old'].map((id,i)=>({id,session:id==='b'?'다른 대화':'기본',projectId:'p',changed:true,
    status:'완료',date:100-i,mode:'Codex',baseCommit:'base',prompt:id,steps:[{role:'개발',name:'Codex',status:'완료',text:id}]}))
  jobs[0].parentId='old'
  jobs[2].supersededBy='a'
  assert.equal(threadState([jobs[2]]).attention,false)
  const state={jobs,remote:false,available:['Codex','Gemini'],order:['Codex','Gemini'],mainChat:{name:'Codex'},
    quota:{},projectId:'p',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{}}
  const sent=[]
  const {window,el}=bootDom(t,state,async (url,options)=>{
    if(url==='/jobs'){sent.push(JSON.parse(options.body));return Response.json({id:'new'})}
    return Response.json(state)
  })
  await import('../public/app.js?continue')
  await new Promise(r=>setImmediate(r))
  const choose=name=>el('#threadList [data-name="'+name+'"]').click()
  choose('기본')
  assert(!el('#continueChoice').hidden)
  assert.equal(el('#useResult').getAttribute('aria-pressed'),'true')
  el('#startFresh').click()
  choose('다른 대화')
  assert.equal(el('#useResult').getAttribute('aria-pressed'),'true')
  const send=async()=>{
    el('#compose textarea').value='수정 요청'
    await el('#compose').onsubmit({preventDefault(){}})
    await new Promise(r=>setImmediate(r))
    return sent.at(-1)
  }
  assert.equal((await send()).continueFrom,'b')
  choose('기본')
  assert.equal(el('#startFresh').getAttribute('aria-pressed'),'true')
  assert(!('continueFrom' in await send()))
  el('#useResult').click()
  assert.equal((await send()).continueFrom,'a')
  el('#mode').value='Discuss'
  el('#mode').dispatchEvent(new window.Event('change'))
  assert(el('#continueChoice').hidden)
  assert.match(el('#messages').textContent,/다음 작업에 포함됨/)
  const cards=[...document.querySelectorAll('#jobs article')]
  const link=(i,label)=>[...cards[i].querySelectorAll('button')].find(b=>b.textContent===label)
  link(0,'앞 작업 보기').click()
  assert(!cards[2].hidden)
  link(2,'최신 결과 보기').click()
  assert(!cards[0].hidden)
})

test('프로젝트 보기는 탭에 남고 외부 접속 프로젝트 지정에만 경고한다',async t=>{
  const projects=[{id:'a',name:'First'},{id:'b',name:'Second'}]
  const state={projects,jobs:[],remote:false,available:['Codex'],order:['Codex'],quota:{},
    providers:[],preferred:{},stats:{},slack:{},projectSummary:[
      {id:'a',name:'First',active:1,attention:2},{id:'b',name:'Second',active:0,attention:1},
    ]}
  let defaultProjectId='a'
  const requests=[]
  const {window,el}=bootDom(t,state,async (url,options)=>{
    const view=options?.headers?.['X-Anthias-View']
    requests.push({url,view,body:options?.body&&JSON.parse(options.body)})
    if(url==='/project'){
      defaultProjectId=JSON.parse(options.body).id
      return Response.json({})
    }
    const project=projects.find(p=>p.id===(view||defaultProjectId))
    return project?Response.json({...state,defaultProjectId,projectId:project.id,project:project.name}):
      Response.json({error:'project'},{status:409})
  })
  window.localStorage.setItem('anthias.view','b')
  const warnings=[]
  window.confirm=message=>{warnings.push(message);return true}
  await import('../public/app.js?project-view')
  await new Promise(r=>setImmediate(r))
  assert.equal(el('#project').textContent,'Second')
  assert.match(el('#quickRepo option[value="a"]').textContent,/실행 중 1.*확인 필요 2/)
  el('#repo').value='a'
  await el('#changeRepo').onclick()
  assert.equal(el('#project').textContent,'First')
  assert.equal(window.sessionStorage.getItem('anthias.view'),'a')
  assert.equal(window.localStorage.getItem('anthias.view'),'a')
  assert.deepEqual(warnings,[])
  assert(requests.every(r=>r.url==='/state'))

  // Another tab updates the shared last selection. This tab keeps its own view.
  window.localStorage.setItem('anthias.view','b')
  window.dispatchEvent(new window.Event('online'))
  await new Promise(r=>setImmediate(r))
  assert.equal(requests.at(-1).view,'a')
  assert.equal(el('#project').textContent,'First')

  el('#repo').value='b'
  await el('#changeRepo').onclick()
  const designate=[...el('#projectAdvanced').querySelectorAll('button')].find(b=>b.textContent==='외부 접속에 사용할 프로젝트로 지정')
  await designate.onclick()
  assert.equal(warnings.length,1)
  assert.match(warnings[0],/외부 접속 키가 모두 만료/)
  assert.deepEqual(requests.find(r=>r.url==='/project'),{url:'/project',view:'b',body:{action:'default',id:'b'}})
  await new Promise(r=>setImmediate(r))

  el('#repo').value='a'
  await el('#changeRepo').onclick()
  projects.shift()
  window.dispatchEvent(new window.Event('online'))
  await new Promise(r=>setImmediate(r))
  assert.equal(el('#project').textContent,'Second')
  assert.equal(window.sessionStorage.getItem('anthias.view'),'b')
  assert.equal(requests.at(-1).view,undefined)
})
