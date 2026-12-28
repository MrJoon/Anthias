import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {excludedLine,excludedLines,heldLine,renderExcluded,renderHeld,topicParticle} from '../public/detail.js'
import {translate} from '../public/language.js'

const HTML=readFileSync('public/index.html','utf8')
let bootSeq=0

async function bootApp(t,{lang='ko',state,onPost}){
  const {window}=new JSDOM(HTML,{url:state.remote?'https://anthias.example/':'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(state.remote)window.sessionStorage.setItem('anthias.access','r'.repeat(32))
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}

  const requests=[]
  const fetch=async(url,init)=>{
    if(init?.method==='POST'){
      const body=JSON.parse(init.body)
      requests.push({url,body})
      if(onPost)return onPost(url,body)
      return Response.json({id:'new-job',status:state.remote&&!state.grant?.direct&&!state.grant?.remaining?'승인 대기':'실행 중'},{status:202})
    }
    return Response.json(state)
  }

  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,fetch
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,v] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v})
  t.after(async()=>{
    const err=window.document.querySelector('#error')
    if(err?.textContent)err.click()
    await delay(10)
    for(const [k,d] of old){
      if(d)Object.defineProperty(globalThis,k,d)
      else delete globalThis[k]
    }
    window.close()
  })

  const el=s=>window.document.querySelector(s)
  const all=s=>Array.from(window.document.querySelectorAll(s))
  await import('../public/app.js?reserve-ui-'+(++bootSeq))
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  return {window,state,requests,el,all}
}

const codexHeld={name:'Codex',reserve:30,floor:26,remaining:24,window:'week'}
const grokHeld={name:'Grok',reserve:20,floor:18,remaining:15,window:'plan'}

test('보존 한도 안내 문구는 이름에 맞는 조사(은/는)와 영어 번역, HTML 이스케이프를 처리한다',t=>{
  assert.equal(topicParticle('Codex'),'는')
  assert.equal(topicParticle('Claude'),'는')
  assert.equal(topicParticle('Gemini'),'는')
  assert.equal(topicParticle('Grok'),'은')
  assert.equal(topicParticle('클로드'),'는')
  assert.equal(topicParticle('그록'),'은')

  const codexKo=heldLine(codexHeld)
  const grokKo=heldLine(grokHeld)
  assert.equal(codexKo,'Codex는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.')
  assert.equal(grokKo,'Grok은 보존 한도(20%, 지금 기준 18%, 남은 15%)로 이번 작업에서 빠졌습니다.')
  assert.equal(translate(codexKo),'Codex was skipped for this task due to its quota reserve (30%, now 26%, 24% left).')
  assert.equal(translate(grokKo),'Grok was skipped for this task due to its quota reserve (20%, now 18%, 15% left).')
  assert.equal(translate('보존 무시하고 다시 실행'),'Rerun ignoring reserve')
  assert.equal(translate('AI를 직접 지정하면 보존 한도를 무시합니다.'),'Choosing a specific AI ignores its quota reserve.')
  assert.equal(
    translate('자동 전환 불가 · 보존 한도 적용 중 (Codex 30%(지금 기준 26%))'),
    'Auto failover unavailable · Quota reserve active (Codex 30%(now 26%))'
  )

  const {window}=new JSDOM('<!doctype html><html lang="ko"><body><div id="root"></div></body></html>')
  const saved={window:globalThis.window,document:globalThis.document}
  Object.assign(globalThis,{window,document:window.document})
  t.after(()=>{Object.assign(globalThis,saved);window.close()})

  const root=document.querySelector('#root')
  assert.equal(renderHeld(root,{id:'none',steps:[]},{canRerun:true}),null)
  assert.equal(renderHeld(root,{id:'empty',held:[],steps:[]},{canRerun:true}),null)
  assert.equal(root.children.length,0)

  const unsafeName='<img src=x onerror=alert(1)>'
  renderHeld(root,{held:[{name:unsafeName,reserve:30,floor:26,remaining:24,window:'week'}]},{canRerun:false})
  assert.equal(root.querySelector('img'),null)
  assert.equal(root.querySelector('.held-line').textContent,`${unsafeName}는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.`)
  assert.equal(root.querySelector('.held-rerun'),null)
})

test('로컬 UI(한국어): held 유무에 따라 채팅 답변 아래와 작업 상세에 표시하고 재실행 시 요청·ignoreReserve를 합쳐 보낸다',async t=>{
  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    available:['Codex','Claude','Grok'],order:['Claude'],quota:{},depth:'thorough',
    jobs:[
      {
        id:'j-held',prompt:'@uploads 구조를 비교해 줘',mode:'Discuss',session:'설계',depth:'thorough',
        effort:'high',tokens:50000,usd:1.5,recover:true,repair:true,strategy:'quality',floor:10,
        status:'완료',date:200,ignoreReserve:['Claude','Codex'],
        attachments:[{id:'11111111-2222-3333-4444-555555555555',name:'spec.md',image:false}],
        held:[codexHeld,grokHeld],
        steps:[{name:'Claude',role:'합의',status:'완료',text:'합의 내용'}]
      },
      {
        id:'j-plain',prompt:'일반 질문',mode:'Auto',session:'설계',depth:'standard',
        status:'완료',date:100,
        steps:[{name:'Claude',role:'개발',status:'완료',text:'일반 답변'}]
      }
    ]
  }
  const {requests,el,all}=await bootApp(t,{lang:'ko',state})

  // Manual AI selection hint is shown near #mode
  assert.equal(el('#manualReserveHint').textContent,'AI를 직접 지정하면 보존 한도를 무시합니다.')
  assert(el('#quickOptions .work-options').contains(el('#mode')))
  assert(el('#quickOptions .work-options').contains(el('#manualReserveHint')))

  // Chat: j-plain has no held notice; j-held shows 2 lines + rerun button below answer
  const exchanges=all('#messages .exchange')
  assert.equal(exchanges.length,2)
  assert.equal(exchanges[0].querySelector('.held-notice'),null)
  const chatNotice=exchanges[1].querySelector('.held-notice')
  assert(chatNotice)
  assert.deepEqual(
    Array.from(chatNotice.querySelectorAll('.held-line')).map(n=>n.textContent),
    [
      'Codex는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.',
      'Grok은 보존 한도(20%, 지금 기준 18%, 남은 15%)로 이번 작업에서 빠졌습니다.'
    ]
  )
  const chatBtn=chatNotice.querySelector('.held-rerun')
  assert.equal(chatBtn.textContent,'보존 무시하고 다시 실행')
  assert.equal(chatBtn.disabled,false)

  // Detail: j-held card shows same 2 lines + button; j-plain card has none
  const cards=all('#jobs article')
  assert.equal(cards.length,2)
  assert.equal(cards[1].querySelector('.held-notice'),null)
  const detailNotice=cards[0].querySelector('.held-notice')
  assert(detailNotice)
  assert.deepEqual(
    Array.from(detailNotice.querySelectorAll('.held-line')).map(n=>n.textContent),
    [
      'Codex는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.',
      'Grok은 보존 한도(20%, 지금 기준 18%, 남은 15%)로 이번 작업에서 빠졌습니다.'
    ]
  )
  assert.equal(detailNotice.querySelector('.held-rerun').textContent,'보존 무시하고 다시 실행')

  // Clicking rerun sends a new job with merged ignoreReserve and no stale attachment IDs
  await chatBtn.onclick()
  const sent=requests.find(r=>r.url==='/jobs')
  assert(sent)
  assert.equal(sent.body.projectId,'p1')
  assert.equal(sent.body.prompt,'@uploads 구조를 비교해 줘')
  assert.equal(sent.body.mode,'Discuss')
  assert.equal(sent.body.session,'설계')
  assert.equal(sent.body.depth,'thorough')
  assert.equal(sent.body.effort,'high')
  assert.equal(sent.body.tokens,50000)
  assert.equal(sent.body.usd,1.5)
  assert.equal(sent.body.recover,true)
  assert.equal(sent.body.repair,true)
  assert.equal(sent.body.strategy,'quality')
  assert.equal(sent.body.floor,10)
  assert.deepEqual(sent.body.ignoreReserve,['Claude','Codex','Grok'])
  assert.equal('attachments' in sent.body,false)
})

test('로컬 UI(영어): 보존 한도 안내, 재실행 버튼, AI 직접 지정 안내가 모두 영어로 표시된다',async t=>{
  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    available:['Codex','Grok'],order:['Grok'],quota:{},depth:'standard',
    jobs:[{
      id:'j1',prompt:'Compare options',mode:'Discuss',session:'기본',depth:'standard',
      status:'완료',date:100,held:[codexHeld],
      steps:[{name:'Grok',role:'합의',status:'완료',text:'Done'}]
    }]
  }
  const {el}=await bootApp(t,{lang:'en',state})

  const expectedLine='Codex was skipped for this task due to its quota reserve (30%, now 26%, 24% left).'
  assert.equal(el('#messages .held-line').textContent,expectedLine)
  assert.equal(el('#messages .held-rerun').textContent,'Rerun ignoring reserve')
  assert.equal(el('#jobs .held-line').textContent,expectedLine)
  assert.equal(el('#jobs .held-rerun').textContent,'Rerun ignoring reserve')
  assert.equal(el('#manualReserveHint').textContent,'Choosing a specific AI ignores its quota reserve.')
  assert.doesNotMatch(el('#messages .held-notice').textContent,/[가-힣]/)
  assert.doesNotMatch(el('#jobs .held-notice').textContent,/[가-힣]/)
})

test('작업 진행 중 비활성화, 중복 클릭 차단, 서버 오류 표시를 기존 재실행 방식대로 처리한다',async t=>{
  let gate=Promise.withResolvers()
  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    available:['Codex','Grok'],order:['Grok'],quota:{},depth:'standard',
    jobs:[{
      id:'j1',prompt:'코드 수정',mode:'Auto',session:'기본',depth:'standard',
      status:'실행 중',date:100,held:[codexHeld],
      steps:[{name:'Grok',role:'개발',status:'실행 중'}]
    }]
  }
  const {window,requests,el}=await bootApp(t,{
    lang:'ko',state,
    onPost:async()=>gate.promise
  })

  // Running job disables both chat and detail buttons
  assert.equal(el('#messages .held-rerun').disabled,true)
  assert.equal(el('#jobs .held-rerun').disabled,true)
  await el('#messages .held-rerun').onclick()
  assert.equal(requests.length,0)

  // Once finished, button becomes enabled; rapid double-clicks only send one POST
  state.jobs=[{
    ...state.jobs[0],status:'완료',
    steps:[{name:'Grok',role:'개발',status:'완료',text:'완료'}]
  }]
  window.dispatchEvent(new window.Event('online'))
  for(let i=0;i<50&&el('#messages .held-rerun').disabled;i++)await delay(10)
  assert.equal(el('#messages .held-rerun').disabled,false)

  const btn=el('#messages .held-rerun')
  const first=btn.onclick()
  assert.equal(btn.disabled,true)
  const second=btn.onclick()
  await delay(10)
  assert.equal(requests.length,1)

  gate.resolve(Response.json(
    {error:'invalid_ignore_reserve',reason:'보존 한도를 무시할 AI는 사용 가능한 AI 이름의 배열이어야 합니다.'},
    {status:400}
  ))
  await Promise.all([first,second])
  assert.equal(el('#error').textContent,'보존 한도를 무시할 AI는 사용 가능한 AI 이름의 배열이어야 합니다.')
})

test('원격 접속: 실행 권한이 없거나 차단된 기기는 안내만 보이고, 실행 권한 기기는 버튼으로 다시 실행한다',async t=>{
  const baseJob={
    id:'rj1',prompt:'구조 검토해 줘',mode:'Auto',session:'기본',depth:'standard',
    effort:'medium',recover:true,repair:true,strategy:'balanced',floor:15,
    status:'완료',date:100,held:[codexHeld],
    steps:[{name:'Grok',role:'개발',status:'완료',text:'완료'}]
  }

  await t.test('조회 전용/게스트 원격 기기는 안내 문구만 표시하고 버튼은 숨긴다',async st=>{
    const guest=await bootApp(st,{
      lang:'ko',
      state:{
        remote:true,projectId:'p1',project:'demo',
        device:{id:'d-guest',name:'guest-phone',role:'guest',expires:Date.now()+3600000},
        available:['Codex','Grok'],order:['Grok'],quota:{},jobs:[baseJob]
      }
    })
    assert.equal(guest.el('#messages .held-line').textContent,'Codex는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.')
    assert.equal(guest.el('#jobs .held-line').textContent,'Codex는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.')
    assert.equal(guest.el('#messages .held-rerun'),null)
    assert.equal(guest.el('#jobs .held-rerun'),null)
  })

  await t.test('외부 작업 요청이 꺼진 프로젝트에서는 안내 문구만 표시한다',async st=>{
    const blocked=await bootApp(st,{
      lang:'ko',
      state:{
        remote:true,projectId:'p1',project:'demo',requestsBlocked:true,
        grant:{expires:Date.now()+3600000,direct:true},
        available:['Codex','Grok'],order:['Grok'],quota:{},jobs:[baseJob]
      }
    })
    assert(blocked.el('#messages .held-line'))
    assert.equal(blocked.el('#messages .held-rerun'),null)
    assert.equal(blocked.el('#jobs .held-rerun'),null)
  })

  await t.test('작업 요청 권한이 있는 원격 기기(설정 권한 없음)는 버튼이 보이고 /jobs 요청을 보낸다',async st=>{
    const member=await bootApp(st,{
      lang:'ko',
      state:{
        remote:true,projectId:'p1',project:'demo',
        device:{id:'d-member',name:'member-phone',role:'member',expires:Date.now()+3600000},
        grant:{expires:Date.now()+3600000,remaining:0},
        available:['Codex','Grok'],order:['Grok'],quota:{},jobs:[baseJob]
      }
    })
    assert(member.el('#messages .held-rerun'))
    const detailBtn=member.el('#jobs .held-rerun')
    assert(detailBtn)
    assert.equal(detailBtn.disabled,false)

    await detailBtn.onclick()
    const sent=member.requests.find(r=>r.url==='/jobs')
    assert(sent)
    const {requestId:_requestId,...body}=sent.body
    assert.deepEqual(body,{
      projectId:'p1',
      prompt:'구조 검토해 줘',
      mode:'Auto',
      session:'기본',
      effort:'medium',
      model:'',
      ignoreReserve:['Codex'],
      depth:'standard'
    })
  })
})

test('제외 이유별 한국어·영어 문구와 until 유무, 알 수 없는 이유를 처리한다',()=>{
  const at1430=new Date(2026,0,1,14,30,0).getTime()
  const at0905=new Date(2026,0,1,9,5,0).getTime()

  const cases=[
    [
      {name:'Claude',reason:'auth',detail:'로그인 확인 필요'},
      'Claude · 인증 만료 · 설정 → AI 연결에서 연결 검사',
      'Claude · Sign-in expired · Test connection in Settings → Connect an AI'
    ],
    [
      {name:'Claude',reason:'auth',until:at1430,detail:'인증 실패로 일시정지'},
      'Claude · 인증 만료 · 해제 14:30 · 설정 → AI 연결에서 연결 검사',
      'Claude · Sign-in expired · Resumes 14:30 · Test connection in Settings → Connect an AI'
    ],
    [
      {name:'Codex',reason:'exhausted',until:at0905,detail:'사용 한도 소진'},
      'Codex · 한도 소진 · 초기화 09:05',
      'Codex · Exhausted · Resets 09:05'
    ],
    [
      {name:'Codex',reason:'exhausted',detail:'사용 한도 소진'},
      'Codex · 한도 소진',
      'Codex · Exhausted'
    ],
    [
      {name:'Grok',reason:'paused',until:at1430,detail:'한도 도달로 일시정지'},
      'Grok · 일시정지 · 해제 14:30',
      'Grok · Paused · Resumes 14:30'
    ],
    [
      {name:'Grok',reason:'paused',detail:'한도 도달로 일시정지'},
      'Grok · 일시정지',
      'Grok · Paused'
    ],
    [
      {name:'Grok',reason:'denied',detail:'최근 권한 거부로 후순위'},
      'Grok · 최근 권한 거부로 후순위',
      'Grok · Deprioritized after recent permission denial'
    ],
    [
      {name:'Gemini',reason:'disabled',detail:'설정에서 꺼짐'},
      'Gemini · 꺼짐 · 설정에서 켜기',
      'Gemini · Off · Turn on in Settings'
    ],
    [
      {name:'Claude',reason:'policy',detail:'자동 배정에서 제외'},
      'Claude · 배정 정책으로 제외 · 설정에서 배정 정책 확인',
      'Claude · Excluded by routing policy · Check routing policy in Settings'
    ],
    [
      {name:'Codex',reason:'reserve',detail:'잔여량 미확인으로 보존 한도 적용'},
      'Codex · 잔여량 미확인으로 보존 한도 적용',
      'Codex · Quota reserve active (quota unknown)'
    ],
    [
      {name:'Codex',reason:'future_reason',detail:'사용자 정의 사유'},
      'Codex · 사용자 정의 사유',
      'Codex · 사용자 정의 사유'
    ],
    [
      {name:'Codex',reason:'future_reason',until:at1430},
      'Codex · 이번 작업에서 제외됨 · 해제 14:30',
      'Codex · Excluded from this task · Resumes 14:30'
    ]
  ]

  for(const [entry,ko,en] of cases){
    const actualKo=excludedLine(entry)
    assert.equal(actualKo,ko)
    assert.equal(translate(actualKo),en)
    if(entry.reason!=='future_reason'||!entry.detail){
      assert.doesNotMatch(translate(actualKo),/[가-힣]/)
    }
  }

  assert.equal(excludedLine(null),'')
  assert.equal(excludedLine({reason:'auth'}),'')
  assert.equal(excludedLine({name:'   ',reason:'auth'}),'')
  assert.equal(excludedLine({name:'Codex',reason:'exhausted',until:Number.NaN}),'Codex · 한도 소진')
  assert.equal(excludedLine({name:'Codex',reason:'paused',until:'invalid'}),'Codex · 일시정지')
  assert.equal(excludedLine({name:'Codex',reason:null,detail:123}),'Codex · 이번 작업에서 제외됨')
  assert.equal(translate('제외된 AI 안내'),'Excluded AI notice')
})

test('reserve 중복 제거, 예전 held 전용 작업 호환, 이름·detail HTML 이스케이프를 검증한다',t=>{
  const {window}=new JSDOM('<!doctype html><html lang="ko"><body><div id="root"></div></body></html>')
  const saved={window:globalThis.window,document:globalThis.document}
  Object.assign(globalThis,{window,document:window.document})
  t.after(()=>{Object.assign(globalThis,saved);window.close()})
  const root=document.querySelector('#root')

  // reserve in both held and excluded is rendered once using heldLine, and rerun button is kept
  const both={
    held:[codexHeld],
    excluded:[
      {name:'Codex',reason:'reserve',detail:'보존 한도 적용 중'},
      {name:'Claude',reason:'auth',detail:'로그인 확인 필요'}
    ]
  }
  assert.deepEqual(excludedLines(both),[
    'Codex는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.',
    'Claude · 인증 만료 · 설정 → AI 연결에서 연결 검사'
  ])
  const bothBox=renderExcluded(root,both,{canRerun:true})
  assert.equal(bothBox.getAttribute('aria-label'),'제외된 AI 안내')
  assert.equal(bothBox.querySelectorAll('.held-line').length,2)
  assert(bothBox.querySelector('.held-rerun'))

  // legacy job with held only (no excluded) keeps existing aria-label, line, and rerun button
  root.replaceChildren()
  const legacyBox=renderHeld(root,{held:[codexHeld]},{canRerun:true})
  assert.equal(legacyBox.getAttribute('aria-label'),'보존 한도 안내')
  assert.deepEqual(
    Array.from(legacyBox.querySelectorAll('.held-line')).map(n=>n.textContent),
    ['Codex는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.']
  )
  assert(legacyBox.querySelector('.held-rerun'))

  // non-reserve excluded only hides rerun button
  root.replaceChildren()
  const noReserveBox=renderHeld(root,{
    excluded:[
      {name:'Claude',reason:'disabled',detail:'설정에서 꺼짐'},
      {name:'Grok',reason:'denied',detail:'최근 권한 거부로 후순위'}
    ]
  },{canRerun:true})
  assert.equal(noReserveBox.querySelectorAll('.held-line').length,2)
  assert.equal(noReserveBox.querySelector('.held-rerun'),null)

  // unsafe name and detail are safely escaped with textContent
  root.replaceChildren()
  const unsafeName='<img src=x onerror=alert(1)>'
  const unsafeDetail='<script>alert(2)</script><b>세부 사유</b>'
  const xssBox=renderHeld(root,{
    excluded:[
      {name:unsafeName,reason:'unknown_reason',detail:unsafeDetail},
      {name:'<b>Codex</b>',reason:'policy',detail:unsafeDetail}
    ]
  },{canRerun:true})
  assert.equal(xssBox.querySelector('img'),null)
  assert.equal(xssBox.querySelector('script'),null)
  assert.equal(xssBox.querySelector('b'),null)
  assert.deepEqual(
    Array.from(xssBox.querySelectorAll('.held-line')).map(n=>n.textContent),
    [
      `${unsafeName} · ${unsafeDetail}`,
      '<b>Codex</b> · 배정 정책으로 제외 · 설정에서 배정 정책 확인'
    ]
  )
})

test('채팅 답변 아래와 작업 상세에 모든 excluded 이유를 한국어·영어로 표시하고 reserve만 재실행 대상으로 보낸다',async t=>{
  const at1430=new Date(2026,0,1,14,30,0).getTime()
  const makeState=()=>({
    remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    available:['Codex','Claude','Grok','Gemini'],order:['Gemini'],quota:{},depth:'standard',
    jobs:[
      {
        id:'j-mixed',prompt:'전체 점검해 줘',mode:'Auto',session:'기본',depth:'standard',
        status:'완료',date:300,
        held:[codexHeld],
        excluded:[
          {name:'Codex',reason:'reserve',detail:'보존 한도 적용 중'},
          {name:'Claude',reason:'auth',detail:'로그인 확인 필요'},
          {name:'Grok',reason:'paused',until:at1430,detail:'한도 도달로 일시정지'},
          {name:'Gemini',reason:'policy',detail:'자동 배정에서 제외'}
        ],
        steps:[{name:'Gemini',role:'개발',status:'완료',text:'완료'}]
      },
      {
        id:'j-non-reserve',prompt:'보존 없는 제외 작업',mode:'Auto',session:'기본',depth:'standard',
        status:'완료',date:200,
        excluded:[
          {name:'Codex',reason:'exhausted',until:at1430,detail:'사용 한도 소진'},
          {name:'Claude',reason:'disabled',detail:'설정에서 꺼짐'},
          {name:'Grok',reason:'denied',detail:'최근 권한 거부로 후순위'}
        ],
        steps:[{name:'Gemini',role:'개발',status:'완료',text:'완료'}]
      },
      {
        id:'j-unmeasured-reserve',prompt:'미측정 보존 제외',mode:'Auto',session:'기본',depth:'standard',
        status:'완료',date:100,
        excluded:[{name:'Codex',reason:'reserve',detail:'잔여량 미확인으로 보존 한도 적용'}],
        steps:[{name:'Gemini',role:'개발',status:'완료',text:'완료'}]
      }
    ]
  })

  await t.test('한국어 화면에서 채팅·상세 모두 AI별 한 줄씩 표시하고 reserve 버튼 동작을 유지한다',async st=>{
    const {requests,all}=await bootApp(st,{lang:'ko',state:makeState()})
    const exchanges=all('#messages .exchange')
    const cards=all('#jobs article')
    assert.equal(exchanges.length,3)
    assert.equal(cards.length,3)

    const mixedKo=[
      'Codex는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.',
      'Claude · 인증 만료 · 설정 → AI 연결에서 연결 검사',
      'Grok · 일시정지 · 해제 14:30',
      'Gemini · 배정 정책으로 제외 · 설정에서 배정 정책 확인'
    ]
    assert.deepEqual(Array.from(exchanges[2].querySelectorAll('.held-line')).map(n=>n.textContent),mixedKo)
    assert.deepEqual(Array.from(cards[0].querySelectorAll('.held-line')).map(n=>n.textContent),mixedKo)
    assert(exchanges[2].querySelector('.held-rerun'))
    assert(cards[0].querySelector('.held-rerun'))

    const nonReserveKo=[
      'Codex · 한도 소진 · 초기화 14:30',
      'Claude · 꺼짐 · 설정에서 켜기',
      'Grok · 최근 권한 거부로 후순위'
    ]
    assert.deepEqual(Array.from(exchanges[1].querySelectorAll('.held-line')).map(n=>n.textContent),nonReserveKo)
    assert.deepEqual(Array.from(cards[1].querySelectorAll('.held-line')).map(n=>n.textContent),nonReserveKo)
    assert.equal(exchanges[1].querySelector('.held-rerun'),null)
    assert.equal(cards[1].querySelector('.held-rerun'),null)

    assert.deepEqual(
      Array.from(exchanges[0].querySelectorAll('.held-line')).map(n=>n.textContent),
      ['Codex · 잔여량 미확인으로 보존 한도 적용']
    )
    assert(exchanges[0].querySelector('.held-rerun'))

    // Rerun on mixed job only sends Codex (reserve), not auth/paused/policy AIs
    await exchanges[2].querySelector('.held-rerun').onclick()
    const sent=requests.find(r=>r.url==='/jobs')
    assert(sent)
    assert.deepEqual(sent.body.ignoreReserve,['Codex'])
  })

  await t.test('영어 화면에서 채팅·상세 모두 영어로 번역되고 한글이 남지 않는다',async st=>{
    const {all}=await bootApp(st,{lang:'en',state:makeState()})
    const exchanges=all('#messages .exchange')
    const cards=all('#jobs article')

    const mixedEn=[
      'Codex was skipped for this task due to its quota reserve (30%, now 26%, 24% left).',
      'Claude · Sign-in expired · Test connection in Settings → Connect an AI',
      'Grok · Paused · Resumes 14:30',
      'Gemini · Excluded by routing policy · Check routing policy in Settings'
    ]
    assert.deepEqual(Array.from(exchanges[2].querySelectorAll('.held-line')).map(n=>n.textContent),mixedEn)
    assert.deepEqual(Array.from(cards[0].querySelectorAll('.held-line')).map(n=>n.textContent),mixedEn)
    assert.equal(exchanges[2].querySelector('.held-rerun').textContent,'Rerun ignoring reserve')

    const nonReserveEn=[
      'Codex · Exhausted · Resets 14:30',
      'Claude · Off · Turn on in Settings',
      'Grok · Deprioritized after recent permission denial'
    ]
    assert.deepEqual(Array.from(exchanges[1].querySelectorAll('.held-line')).map(n=>n.textContent),nonReserveEn)
    assert.deepEqual(Array.from(cards[1].querySelectorAll('.held-line')).map(n=>n.textContent),nonReserveEn)
    assert.equal(exchanges[1].querySelector('.held-rerun'),null)
    assert.equal(cards[1].querySelector('.held-rerun'),null)

    assert.deepEqual(
      Array.from(exchanges[0].querySelectorAll('.held-line')).map(n=>n.textContent),
      ['Codex · Quota reserve active (quota unknown)']
    )

    for(const box of [...all('#messages .held-notice'),...all('#jobs .held-notice')]){
      assert.doesNotMatch(box.textContent,/[가-힣]/)
      assert.doesNotMatch(box.getAttribute('aria-label')||'',/[가-힣]/)
    }
  })
})
