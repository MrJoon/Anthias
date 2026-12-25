import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {heldLine,renderHeld,topicParticle} from './public/detail.js'
import {translate} from './public/language.js'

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
  await import('./public/app.js?reserve-ui-'+(++bootSeq))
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
