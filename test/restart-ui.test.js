import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {formatLocalTime,isQueuedForRestart,restartBannerText,waitReasonText} from '../public/conductor.js'
import {translate} from '../public/language.js'

const HTML=readFileSync('public/index.html','utf8')
const CSS=readFileSync('public/conversation.css','utf8')
let bootSeq=0

async function bootApp(t,{lang='ko',state,onRequest}){
  const {window}=new JSDOM(HTML,{url:state.remote||state.device?'https://anthias.example/':'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(state.remote||state.device)window.sessionStorage.setItem('anthias.access','r'.repeat(32))
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}

  const requests=[]
  const fetch=async(url,init={})=>{
    const method=(init.method||'GET').toUpperCase()
    const body=typeof init.body==='string'?JSON.parse(init.body):undefined
    const entry={url,method,body,headers:init.headers||{}}
    requests.push(entry)
    if(onRequest){
      const custom=await onRequest(entry)
      if(custom!==undefined)return custom
    }
    if(method==='DELETE'&&url==='/restart'){
      state.restart=null
      return Response.json({restart:null})
    }
    if(method==='POST'){
      return Response.json({id:'new-job',status:state.restart?'대기열':'실행 중'},{status:202})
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
  await import('../public/app.js?restart-ui-'+(++bootSeq))
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  return {window,state,requests,el,all}
}

test('재시작 배너 문구·현지 시각 포맷·대기 판정과 영어 번역을 확인한다',()=>{
  const morning=new Date(2026,4,10,9,5).getTime()
  const night=new Date(2026,4,10,23,45).getTime()
  assert.equal(formatLocalTime(morning),'09:05')
  assert.equal(formatLocalTime(night),'23:45')
  assert.equal(formatLocalTime(NaN),'')
  assert.equal(formatLocalTime(null),'')
  assert.equal(formatLocalTime(undefined),'')
  assert.equal(formatLocalTime(0),'')

  const twoKo=restartBannerText({scheduledAt:morning-60000,deadline:morning,running:2})
  const oneKo=restartBannerText({scheduledAt:morning-60000,deadline:morning,running:1})
  const zeroKo=restartBannerText({scheduledAt:night-60000,deadline:night,running:0})
  assert.equal(twoKo,'재시작 예약됨 · 작업 2개 끝나면 재시작(최대 09:05)')
  assert.equal(oneKo,'재시작 예약됨 · 작업 1개 끝나면 재시작(최대 09:05)')
  assert.equal(zeroKo,'재시작 예약됨 · 작업 0개 끝나면 재시작(최대 23:45)')
  assert.equal(restartBannerText(null),'')

  assert.equal(translate(twoKo),'Restart scheduled · Restarting after 2 tasks (by 09:05)')
  assert.equal(translate(oneKo),'Restart scheduled · Restarting after 1 task (by 09:05)')
  assert.equal(translate(zeroKo),'Restart scheduled · Restarting after 0 tasks (by 23:45)')
  assert.equal(translate('재시작 예약됨 · 작업 2개 끝나면 재시작'),'Restart scheduled · Restarting after 2 tasks')
  assert.equal(translate('재시작 취소'),'Cancel restart')
  assert.equal(translate('재시작 예약을 취소하지 못했습니다.'),'Could not cancel the scheduled restart.')
  assert.equal(
    translate('서버 재시작이 예정되어 있습니다. 재시작 후 다시 요청해 주세요.'),
    'A server restart is scheduled. Please try again after the restart.'
  )
  assert.equal(
    translate('재시작이 예약되어 있어 새 작업은 대기열에 들어가며 재시작 후 시작됩니다.'),
    'A restart is scheduled. New tasks will be queued and start after the restart.'
  )
  assert.equal(translate('재시작 후 시작'),'Starts after restart')
  assert.equal(translate('재시작 후 시작됩니다.'),'Starts after restart.')

  const plan={scheduledAt:1000,deadline:morning,running:1}
  assert.equal(isQueuedForRestart({status:'대기열',date:1200,waiting:'session'},plan),true)
  assert.equal(isQueuedForRestart({status:'대기열',date:1000,waiting:null},plan),true)
  assert.equal(isQueuedForRestart({status:'대기열',date:800,waiting:'session'},plan),false)
  assert.equal(isQueuedForRestart({status:'대기열',date:800,waiting:null},plan),true)
  assert.equal(isQueuedForRestart({status:'대기열',date:800,waiting:null,when:Date.now()+60000},plan),false)
  assert.equal(isQueuedForRestart({status:'실행 중',date:1200},plan),false)
  assert.equal(isQueuedForRestart({status:'대기열',date:1200},null),false)
  assert.equal(waitReasonText('session',undefined,{status:'대기열',date:1200,waiting:'session'},plan),'재시작 후 시작')

  assert.match(CSS,/#restartBanner:not\(\[hidden\]\)\{[^}]*flex-wrap:wrap/)
  assert.match(CSS,/#restartMessage\{[^}]*overflow-wrap:anywhere/)
  assert.match(CSS,/@media\(max-width:760px\)\{[^}]*#restartBanner/)
})

test('로컬 UI: 배너 표시·숨김, 작업 수·시각, 대기 안내, 취소 요청과 중복 클릭 차단을 처리한다',async t=>{
  const deadline=new Date(2026,4,10,14,35).getTime()
  const scheduledAt=deadline-30*60000
  let cancelGate=null
  const state={
    bootId:'boot-1',canRestart:true,restart:null,
    remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    available:['Codex'],order:['Codex'],quota:{},jobs:[]
  }
  const {window,requests,el}=await bootApp(t,{
    lang:'ko',state,
    onRequest:async req=>{
      if(req.method==='DELETE'&&req.url==='/restart'){
        if(cancelGate)return cancelGate.promise
      }
      return undefined
    }
  })

  // Initially hidden when restart is null, with status accessibility attributes
  const banner=el('#restartBanner')
  assert.equal(banner.hidden,true)
  assert.equal(banner.getAttribute('role'),'status')
  assert.equal(banner.getAttribute('aria-live'),'polite')
  assert.equal(el('#cancelRestart').hidden,true)
  assert.equal(el('#composeQueueHint').hidden,true)

  // Schedule restart with 2 running jobs and a new queued job submitted after scheduledAt
  state.restart={scheduledAt,deadline,running:2}
  state.jobs=[
    {id:'q1',prompt:'새 작업',mode:'Auto',session:'기본',status:'대기열',waiting:null,date:scheduledAt+500,steps:[]},
    {id:'r1',prompt:'기존 작업',mode:'Auto',session:'다른 대화',status:'실행 중',date:scheduledAt-1000,steps:[{name:'Codex',role:'개발',status:'실행 중'}]}
  ]
  window.dispatchEvent(new window.Event('online'))
  for(let i=0;i<50&&banner.hidden;i++)await delay(10)

  assert.equal(banner.hidden,false)
  assert.equal(el('#restartMessage').textContent,'재시작 예약됨 · 작업 2개 끝나면 재시작(최대 14:35)')
  assert.equal(el('#cancelRestart').hidden,false)
  assert.equal(el('#cancelRestart').textContent,'재시작 취소')
  assert.equal(el('#cancelRestart').disabled,false)

  // Compose hint, submit button, chat message, thread status, and detail card explain post-restart queue
  assert.equal(el('#composeQueueHint').hidden,false)
  assert.equal(el('#composeQueueHint').textContent,'재시작이 예약되어 있어 새 작업은 대기열에 들어가며 재시작 후 시작됩니다.')
  assert.equal(el('#startWork').textContent,'대기열에 추가 ↗')
  assert.equal(el('#messages .prose').textContent,'대기열에 등록됨 · 재시작 후 시작됩니다')
  assert.match(el('#threadList .thread-status.is-queued').textContent,/재시작 후 시작/)
  assert.match(el('#jobs article').textContent,/재시작 후 시작됩니다\./)

  // Rapid double-click sends only one DELETE /restart and keeps button disabled across background poll
  cancelGate=Promise.withResolvers()
  const btn=el('#cancelRestart')
  const first=btn.onclick()
  assert.equal(btn.disabled,true)
  assert.equal(btn.getAttribute('aria-busy'),'true')
  const second=btn.onclick()
  state.restart={scheduledAt,deadline,running:1}
  window.dispatchEvent(new window.Event('online'))
  await delay(15)
  assert.equal(el('#restartMessage').textContent,'재시작 예약됨 · 작업 1개 끝나면 재시작(최대 14:35)')
  assert.equal(btn.disabled,true)
  assert.equal(requests.filter(r=>r.method==='DELETE'&&r.url==='/restart').length,1)

  state.restart=null
  state.jobs=[
    {id:'q1',prompt:'새 작업',mode:'Auto',session:'기본',status:'완료',date:scheduledAt+500,steps:[{name:'Codex',role:'개발',status:'완료',text:'완료'}]},
    state.jobs[1]
  ]
  cancelGate.resolve(Response.json({restart:null}))
  await Promise.all([first,second])

  assert.equal(banner.hidden,true)
  assert.equal(el('#cancelRestart').hidden,true)
  assert.equal(el('#composeQueueHint').hidden,true)
  assert.equal(el('#startWork').textContent,'작업 시작 ↗')
})

test('취소 요청 실패 시 서버 오류 이유를 기존 오류 영역에 표시한다',async t=>{
  const deadline=new Date(2026,4,10,16,0).getTime()
  let failResponse=Response.json(
    {error:'restarting',reason:'서버 재시작이 예정되어 있습니다. 재시작 후 다시 요청해 주세요.'},
    {status:503}
  )
  const state={
    bootId:'boot-1',canRestart:true,
    restart:{scheduledAt:deadline-600000,deadline,running:1},
    remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    available:['Codex'],order:['Codex'],quota:{},jobs:[]
  }
  const {el}=await bootApp(t,{
    lang:'ko',state,
    onRequest:async req=>{
      if(req.method==='DELETE'&&req.url==='/restart')return failResponse
      return undefined
    }
  })

  await el('#cancelRestart').onclick()
  assert.equal(el('#error').textContent,'서버 재시작이 예정되어 있습니다. 재시작 후 다시 요청해 주세요.')
  assert.equal(el('#cancelRestart').disabled,false)
  assert.equal(el('#restartBanner').hidden,false)

  failResponse=Response.json({},{status:403})
  await el('#cancelRestart').onclick()
  assert.equal(el('#error').textContent,'권한 또는 확인 암호를 확인하세요.')
})

test('권한별 취소 버튼과 원격 503 오류 표시를 확인한다',async t=>{
  const deadline=new Date(2026,4,10,18,15).getTime()
  const restart={scheduledAt:deadline-600000,deadline,running:3}

  await t.test('소유자 기기(canRestart: true)는 취소 버튼이 보이고 DELETE /restart를 호출한다',async st=>{
    const state={
      bootId:'boot-1',canRestart:true,restart,
      remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
      device:{id:'d-owner',name:'owner-phone',role:'owner',expires:Date.now()+3600000},
      available:['Codex'],order:['Codex'],quota:{},jobs:[]
    }
    const {requests,el}=await bootApp(st,{lang:'ko',state})
    assert.equal(el('#restartBanner').hidden,false)
    assert.equal(el('#restartMessage').textContent,'재시작 예약됨 · 작업 3개 끝나면 재시작(최대 18:15)')
    assert.equal(el('#cancelRestart').hidden,false)

    await el('#cancelRestart').onclick()
    const del=requests.find(r=>r.method==='DELETE'&&r.url==='/restart')
    assert(del)
    assert.match(del.headers.Authorization||'',/^Bearer /)
    assert.equal(el('#restartBanner').hidden,true)
  })

  await t.test('원격 요청 기기(canRestart: false)는 취소 버튼을 숨기고 503 이유를 표시한다',async st=>{
    const state={
      bootId:'boot-1',canRestart:false,restart,
      remote:true,projectId:'p1',project:'demo',
      device:{id:'d-member',name:'member-phone',role:'member',expires:Date.now()+3600000},
      grant:{expires:Date.now()+3600000,direct:true},
      available:['Codex'],order:['Codex'],quota:{},jobs:[]
    }
    const {el}=await bootApp(st,{
      lang:'ko',state,
      onRequest:async req=>{
        if(req.method==='POST'&&req.url==='/jobs'){
          return Response.json(
            {error:'restarting',reason:'서버 재시작이 예정되어 있습니다. 재시작 후 다시 요청해 주세요.'},
            {status:503}
          )
        }
        return undefined
      }
    })
    assert.equal(el('#restartBanner').hidden,false)
    assert.equal(el('#restartMessage').textContent,'재시작 예약됨 · 작업 3개 끝나면 재시작(최대 18:15)')
    assert.equal(el('#cancelRestart').hidden,true)

    el('#compose textarea').value='테스트 요청'
    await el('#compose').onsubmit({preventDefault(){}})
    assert.equal(el('#error').textContent,'서버 재시작이 예정되어 있습니다. 재시작 후 다시 요청해 주세요.')
  })

  await t.test('원격 조회 전용 기기(canRestart: false)도 배너는 보이고 취소 버튼은 숨긴다',async st=>{
    const state={
      bootId:'boot-1',canRestart:false,restart,
      remote:true,projectId:'p1',project:'demo',
      device:{id:'d-guest',name:'guest-phone',role:'guest',expires:Date.now()+3600000},
      available:['Codex'],order:['Codex'],quota:{},jobs:[]
    }
    const {el}=await bootApp(st,{lang:'ko',state})
    assert.equal(el('#restartBanner').hidden,false)
    assert.equal(el('#cancelRestart').hidden,true)
  })
})

test('서버 재시작 중 연결 끊김·502 응답 뒤 재연결되면 기존 흐름을 유지하고 배너가 사라진다',async t=>{
  const deadline=new Date(2026,4,10,20,5).getTime()
  const state={
    bootId:'boot-1',canRestart:true,
    restart:{scheduledAt:deadline-600000,deadline,running:1},
    remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    available:['Codex'],order:['Codex'],quota:{},jobs:[]
  }
  let mode='ok'
  const {window,el}=await bootApp(t,{
    lang:'ko',state,
    onRequest:async req=>{
      if(req.method==='GET'&&req.url==='/state'){
        if(mode==='down')throw new TypeError('Failed to fetch')
        if(mode==='502')return new Response('Bad Gateway',{status:502})
      }
      return undefined
    }
  })

  assert.equal(el('#restartBanner').hidden,false)
  assert.equal(el('#room').hidden,false)
  assert.equal(el('#retry').hidden,true)

  // Server stops for restart -> network error
  mode='down'
  window.dispatchEvent(new window.Event('online'))
  for(let i=0;i<50&&el('#retry').hidden;i++)await delay(10)
  assert.equal(el('#connection').textContent,'서버 연결 실패')
  assert.equal(el('#retry').hidden,false)
  assert.equal(el('#room').hidden,false)

  // Proxy returns 502 briefly while restarting
  mode='502'
  await el('#retry').onclick()
  assert.equal(el('#connection').textContent,'서버 응답 오류 (502)')
  assert.equal(el('#retry').hidden,false)
  assert.equal(el('#room').hidden,false)

  // Server returns with new bootId and restart: null
  mode='ok'
  state.bootId='boot-2'
  state.restart=null
  await el('#retry').onclick()
  assert.equal(el('#connection').textContent,'● 연결됨')
  assert.equal(el('#retry').hidden,true)
  assert.equal(el('#restartBanner').hidden,true)
})

test('영어 UI: 배너·작업 수·시각·취소 버튼·대기 안내·503 오류가 모두 영어로 표시된다',async t=>{
  const deadline=new Date(2026,4,10,9,5).getTime()
  const scheduledAt=deadline-30*60000
  const state={
    bootId:'boot-1',canRestart:true,
    restart:{scheduledAt,deadline,running:2},
    remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
    available:['Codex'],order:['Codex'],quota:{},
    jobs:[{id:'q1',prompt:'New task',mode:'Auto',session:'기본',status:'대기열',waiting:null,date:scheduledAt+100,steps:[]}]
  }
  const {el}=await bootApp(t,{
    lang:'en',state,
    onRequest:async req=>{
      if(req.method==='DELETE'&&req.url==='/restart'){
        return Response.json(
          {error:'restarting',reason:'서버 재시작이 예정되어 있습니다. 재시작 후 다시 요청해 주세요.'},
          {status:503}
        )
      }
      return undefined
    }
  })

  assert.equal(el('#restartBanner').hidden,false)
  assert.equal(el('#restartMessage').textContent,'Restart scheduled · Restarting after 2 tasks (by 09:05)')
  assert.equal(el('#cancelRestart').textContent,'Cancel restart')
  assert.equal(el('#composeQueueHint').textContent,'A restart is scheduled. New tasks will be queued and start after the restart.')
  assert.equal(el('#messages .prose').textContent,'Queued · Starts after restart')
  assert.match(el('#jobs article').textContent,/Starts after restart\./)
  assert.doesNotMatch(el('#restartBanner').textContent,/[가-힣]/)
  assert.doesNotMatch(el('#composeQueueHint').textContent,/[가-힣]/)

  await el('#cancelRestart').onclick()
  assert.equal(el('#error').textContent,'A server restart is scheduled. Please try again after the restart.')
  assert.doesNotMatch(el('#error').textContent,/[가-힣]/)
})
