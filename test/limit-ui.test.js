import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {eligiblePool} from '../public/assignment.js'
import {exhaustedAgents,limitRefusal,limitReservation,limitRetryBody,limitWaitText,resetTime,waitReasonText} from '../public/conductor.js'
import {threadState} from '../public/conversation.js'
import {pauseMessage as uiPauseMessage,pauseNote,renderMeters} from '../public/dashboard.js'
import {translate} from '../public/language.js'
import {excludedLine,limitStartLine} from '../public/detail.js'
import {pauseMessage as serverPauseMessage,rejection,waitText} from '../server/ai/exhaustion.js'

const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
// Noon keeps "today" on the same date in every time zone.
const NOW=new Date(2026,4,10,12,0).getTime()
const at=(day,hour,minute=0)=>new Date(2026,4,day,hour,minute).getTime()
const limit=(agent,windows,resetAt,reason='exhausted')=>
  ({agent,reason,windows:windows.map(window=>({window,resetAt})),resetAt})
const refusal=(extra={})=>({error:'exhausted',message:'서버 문장',exhausted:[limit('Codex',['five'],Date.now()+3600000)],
  resetAt:Date.now()+3600000,alternatives:['Claude','Gemini'],reservable:true,...extra})
let bootSeq=0

async function boot(t,{lang='ko',state={},onPost}={}){
  const {window}=new JSDOM(HTML,{url:state.remote?'https://anthias.example/':'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(state.remote)window.sessionStorage.setItem('anthias.access','k'.repeat(32))
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const ready=name=>({name,installed:true,enabled:true,ready:true,status:'사용 가능'})
  Object.assign(state,{projectId:'p',project:'demo',jobs:[],quota:{},limits:{session:1,project:3,server:4},
    available:['Claude','Gemini'],order:['Claude','Gemini'],...state})
  if(!state.remote)Object.assign(state,{remote:false,projects:[],preferred:{},stats:{},slack:{},
    routingPolicy:{auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
    providers:[{...ready('Codex'),ready:false,status:'한도 소진'},ready('Claude'),ready('Gemini')],...state})
  const posts=[]
  const fetch=async(url,init={})=>{
    if(init.method==='POST'){
      const body=JSON.parse(init.body)
      posts.push({url,body})
      const custom=await onPost?.(url,body,posts)
      if(custom)return custom
      if(url==='/request-status')return Response.json({requests:body.requestIds.map(requestId=>({requestId,status:'missing'}))})
      if(url==='/upload')return Response.json({id:'att-'+body.name,name:body.name,size:5},{status:201})
      return Response.json({id:'new-job',status:'실행 중'},{status:202})
    }
    return Response.json(state)
  }
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,File:window.File,FileReader:window.FileReader,
    CustomEvent:window.CustomEvent,localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,fetch}
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,value] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value})
  t.after(async()=>{
    window.document.querySelector('#error').click()
    await delay(20)
    for(const [k,d] of old){
      if(d)Object.defineProperty(globalThis,k,d)
      else delete globalThis[k]
    }
    window.close()
  })
  const el=s=>window.document.querySelector(s)
  const until=async(check,label)=>{
    for(let i=0;i<200;i++){if(check())return;await delay(5)}
    assert.fail(label)
  }
  await import('../public/app.js?limit-ui-'+(++bootSeq))
  await until(()=>el('#connection').textContent.startsWith('●')||el('#connection').textContent.startsWith('Connected'),'화면 시작 실패: '+el('#connection').textContent)
  return {window,state,posts,el,until,
    all:s=>[...window.document.querySelectorAll(s)],
    jobs:()=>posts.filter(p=>p.url==='/jobs').map(p=>p.body),
    shown:id=>!el(id).hidden,
    send:prompt=>{if(prompt)el('#compose textarea').value=prompt;return el('#compose').onsubmit({preventDefault(){}})},
    refresh:async(check,label)=>{
      for(let i=0;i<50&&!check();i++){window.dispatchEvent(new window.Event('online'));await delay(10)}
      assert(check(),label)
    }}
}
const refuseOnce=answer=>(url,body,posts)=>
  url==='/jobs'&&posts.filter(p=>p.url==='/jobs').length===1?Response.json(answer,{status:409}):undefined
const without=({requestId,reserveOnLimit,expected,...body})=>body

test('거절 문장은 AI·한도 종류·현지 리셋 시각·대안을 구분해 보여준다',()=>{
  const lines=(exhausted,extra)=>limitRefusal({exhausted,alternatives:[],reservable:true,...extra},NOW).lines
  assert.equal(resetTime(at(10,23,10),NOW),'23:10')
  assert.equal(resetTime(at(13,9,5),NOW),'5월 13일 09:05')
  assert.equal(resetTime(null,NOW),'')
  assert.deepEqual(lines([limit('Codex',['five'],at(10,23,10))],{alternatives:['Claude','Gemini']}),
    ['Codex의 5시간 한도가 소진되었습니다. 23:10 이후 다시 쓸 수 있습니다.','지금 쓸 수 있는 다른 AI: Claude, Gemini'])
  assert.deepEqual(lines([limit('Codex',['week'],at(13,9)),limit('Claude',['five','week'],at(14,8)),limit('Grok',['plan'],at(10,18))]),[
    'Codex의 주간 한도가 소진되었습니다. 5월 13일 09:00 이후 다시 쓸 수 있습니다.',
    'Claude의 5시간·주간 한도가 소진되었습니다. 5월 14일 08:00 이후 다시 쓸 수 있습니다.',
    'Grok의 요금제 한도가 소진되었습니다. 18:00 이후 다시 쓸 수 있습니다.',
    '지금 쓸 수 있는 다른 AI가 없습니다.'])
  const reserved=limitRefusal({exhausted:[limit('Claude',['week'],at(13,9),'reserved')],reservable:true},NOW)
  assert.equal(reserved.title,'보존 한도 때문에 요청을 시작하지 못했습니다.')
  assert.equal(reserved.lines[0],'Claude의 주간 잔여량이 보존 한도에 도달했습니다. 5월 13일 09:00 이후 다시 쓸 수 있습니다.')

  // An unknown reset, and one that has already passed, must not promise a time.
  const unknown='Codex의 사용 한도가 소진되었습니다. 리셋 시각을 알 수 없습니다. 예약하면 5분마다 확인합니다.'
  assert.equal(lines([limit('Codex',[],null)])[0],unknown)
  assert.equal(lines([limit('Codex',[],at(10,9))])[0],unknown)
  assert.equal(lines([limit('Codex',[],null)],{reservable:false})[0],'Codex의 사용 한도가 소진되었습니다. 리셋 시각을 알 수 없습니다.')
  // Broken answers still give a usable notice.
  for(const answer of [undefined,{},{exhausted:'x',alternatives:[null,3]},{exhausted:[null,{agent:5}]}]){
    const view=limitRefusal(answer,NOW)
    assert.equal(view.title,'사용량이 소진되어 요청을 시작하지 못했습니다.')
    assert.deepEqual([view.alternatives,view.reservable],[[],false])
  }
})

test('대기 사유와 예약 안내 문구를 만들고 서버의 한국어 문구와 같다',()=>{
  const wait=(extra={})=>({...limit('Codex',['five'],at(10,23,10)),nextCheckAt:at(10,23,10),attempts:0,...extra})
  const cases=[
    [wait(),'사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인'],
    [wait({...limit('Claude',['week'],at(13,9),'reserved'),nextCheckAt:at(13,9)}),'사용량 리셋 대기 · Claude 주간 보존 한도 · 5월 13일 09:00 이후 5분마다 확인'],
    [wait({windows:[],resetAt:null}),'사용량 리셋 대기 · Codex 사용 한도 · 리셋 시각 미확인 · 5분마다 확인'],
    [wait({nextCheckAt:at(11,9)}),'사용량 리셋 대기 · Codex 5시간 한도 · 5월 11일 09:00 이후 5분마다 확인'],
    [wait({nextCheckAt:at(10,23,15),attempts:1}),'사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인'],
    [wait({nextCheckAt:at(10,12,5)}),'사용량 리셋 대기 · Codex 5시간 한도 · 23:10 리셋 예정 · 5분마다 확인'],
  ]
  for(const [value,text] of cases){
    assert.equal(limitWaitText(value,NOW),text)
    assert.equal(waitText(value,NOW),text)
  }
  const today=Date.now()
  const job={status:'대기열',waiting:'limit',date:today,when:today+60000,limitWait:wait({resetAt:null}),steps:[]}
  const text='사용량 리셋 대기 · Codex 5시간 한도 · 리셋 시각 미확인 · 5분마다 확인'
  assert.equal(waitReasonText('limit',{},job),text)
  // A scheduled restart is not what this task waits for.
  assert.equal(waitReasonText('limit',{},job,{scheduledAt:today-1000}),text)
  assert.equal(waitReasonText('limit',{},{waitingText:'서버 사유'}),'서버 사유')
  assert.equal(waitReasonText('server',{},{...job,waiting:'server'}),'전체 4개 실행 중')
  assert.equal(threadState([job],{}).label,'대기 · '+text)

  assert.deepEqual(limitReservation({...limit('Codex',['five'],at(10,23,10)),nextCheckAt:at(10,23,10)},NOW),
    {title:'사용량이 리셋되면 시작하도록 예약했습니다.',lines:['Codex의 5시간 한도가 소진되었습니다.','23:10 이후 5분마다 확인합니다.']})
  assert.equal(limitReservation({...limit('Codex',['five'],at(10,23,10)),nextCheckAt:at(11,9)},NOW).lines[1],'5월 11일 09:00 이후 5분마다 확인합니다.')
  assert.equal(limitReservation({...limit('Codex',[],null),nextCheckAt:at(10,12,5)},NOW).lines[1],
    '리셋 시각을 알 수 없어 5분마다 확인합니다. 첫 확인은 12:05입니다.')
})

test('다시 보낼 본문은 고른 AI나 예약만 바꾸고, 소진된 AI는 상태로 찾는다',()=>{
  const body={prompt:'요청',mode:'Codex',model:'gpt-6.2-sol',effort:'high',attachments:['a'],continueFrom:'j',requestId:'r',expected:{agent:'Codex'}}
  const same={prompt:'요청',effort:'high',attachments:['a'],continueFrom:'j'}
  assert.deepEqual(limitRetryBody(body,{agent:'Claude'}),{...same,mode:'Claude',model:''})
  assert.deepEqual(limitRetryBody(body,{reserve:true}),{...same,mode:'Codex',model:'gpt-6.2-sol',reserveOnLimit:true})
  assert.equal('reserveOnLimit' in limitRetryBody({...body,reserveOnLimit:true},{agent:'Claude'}),false)
  assert.deepEqual(exhaustedAgents({providers:[{name:'A',status:'한도 소진'},{name:'B',status:'한도 소진',enabled:false},{name:'C',status:'로그인 필요'}]}),['A'])
  assert.deepEqual(exhaustedAgents({available:['B'],quota:{A:{five:0},B:{five:0},C:{five:3,week:9}}}),['A'])
})

test('새 문구는 모두 영어로 바뀐다',()=>{
  const english=text=>text.split(/(?<=\.) /).map(translate).join(' ')
  const reasons=['exhausted','reserved'],windows=[[],['five'],['week'],['plan'],['five','week'],['five','week','plan']]
  for(const reason of reasons)for(const names of windows)for(const resetAt of [null,at(10,23,10),at(13,9)]){
    const row={...limit('Codex',names,resetAt,reason),nextCheckAt:resetAt??at(10,12,5)}
    const texts=[limitWaitText(row,NOW),limitWaitText({...row,nextCheckAt:at(10,12,5)},NOW),
      ...[limitRefusal({exhausted:[row],alternatives:['Claude'],reservable:true},NOW),limitRefusal({exhausted:[row]},NOW),limitReservation(row,NOW)]
        .flatMap(view=>[view.title,...view.lines])]
    for(const text of texts)assert.doesNotMatch(english(text),HANGUL,text)
  }
  assert.equal(translate('사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인'),
    'Waiting for quota reset · Codex 5-hour limit · checking every 5 min after 23:10')
  assert.equal(translate('Claude의 5시간·주간 한도가 소진되었습니다.'),'Claude has used up its 5-hour and weekly limits.')
  assert.equal(translate('5월 13일 09:00 이후 다시 쓸 수 있습니다.'),'It can be used again after May 13, 09:00.')
  assert.equal(translate('Claude의 주간 잔여량이 보존 한도에 도달했습니다.'),'Claude has reached its weekly quota reserve.')
})

test('작업이 거절되면 입력과 첨부를 지키고, 고른 AI로 한 번만 다시 보낸다',async t=>{
  let release
  const ui=await boot(t,{onPost:(url,body,posts)=>{
    if(url!=='/jobs')return
    if(posts.filter(p=>p.url==='/jobs').length===1)return Response.json(refusal(),{status:409})
    return new Promise(resolve=>{release=()=>resolve(Response.json({id:'new-job',status:'실행 중'},{status:202}))})
  }})
  const {addFiles}=await import('../public/attach.js')
  // The AI without quota stays selectable, so the request can wait for its reset.
  assert.deepEqual(ui.all('#mode option').slice(4).map(o=>[o.value,o.text]),
    [['Claude','Claude'],['Gemini','Gemini'],['Codex','Codex · 한도 소진']])
  ui.el('#mode').value='Codex'
  ui.el('#mode').onchange()
  addFiles([new ui.window.File(['hello'],'a.txt',{type:'text/plain'})])
  await ui.send('로그인 수정')

  assert.equal(ui.shown('#limitNotice'),true)
  assert.equal(ui.el('#limitTitle').textContent,'사용량이 소진되어 요청을 시작하지 못했습니다.')
  assert.equal(ui.el('#limitPrompt').textContent,'로그인 수정')
  assert.match(ui.el('#limitLines').textContent,/Codex의 5시간 한도가 소진되었습니다\. .*\d{2}:\d{2} 이후 다시 쓸 수 있습니다\./)
  assert.equal(ui.el('#error').textContent,'')
  assert.equal(ui.el('#compose textarea').value,'로그인 수정')
  assert.match(ui.el('#attachTray').textContent,/a\.txt/)
  assert.equal(ui.all('#requestList li').length,0)
  assert.deepEqual(ui.all('#limitAlternative option').map(o=>o.value),['Claude','Gemini'])

  ui.el('#limitAlternative').value='Gemini'
  const first=ui.el('#limitSwitch').onclick()
  assert.equal(ui.el('#limitSwitch').disabled,true)
  assert.equal(ui.el('#limitReserve').disabled,true)
  assert.equal(await ui.el('#limitSwitch').onclick(),false)
  assert.equal(await ui.el('#limitReserve').onclick(),false)
  await ui.until(()=>release,'다시 보내지 않음')
  release()
  assert.equal(await first,true)

  const [original,again,...rest]=ui.jobs()
  assert.equal(rest.length,0)
  assert.equal(original.mode,'Codex')
  assert.deepEqual(original.attachments,['att-a.txt'])
  assert.deepEqual(without(again),{...without(original),mode:'Gemini',model:''})
  assert.equal('reserveOnLimit' in again,false)
  assert.notEqual(again.requestId,original.requestId)
  // Only now is the message box emptied.
  assert.equal(ui.el('#compose textarea').value,'')
  assert.equal(ui.el('#attachTray').hidden,true)
  assert.equal(ui.shown('#limitNotice'),false)
})

test('예약을 고르면 reserveOnLimit으로 다시 보내고 예약 시각을 알린다',async t=>{
  const resetAt=Date.now()+3*86400000
  const ui=await boot(t,{onPost:(url,body)=>url!=='/jobs'?undefined:body.reserveOnLimit
    ?Response.json({id:'q',status:'대기열',reserved:{...limit('Codex',['week'],resetAt),nextCheckAt:resetAt,message:'서버'}},{status:202})
    :Response.json(refusal({exhausted:[limit('Codex',['week'],resetAt)],alternatives:[]}),{status:409})})
  await ui.send('주간 작업')
  assert.equal(ui.shown('#limitAlternative'),false)
  assert.equal(ui.shown('#limitSwitch'),false)
  assert.equal(ui.shown('#limitReserve'),true)
  await ui.el('#limitReserve').onclick()

  const [original,again]=ui.jobs()
  assert.deepEqual(without(again),without(original))
  assert.equal(again.reserveOnLimit,true)
  assert.equal(ui.shown('#limitNotice'),true)
  assert.equal(ui.el('#limitNotice').dataset.kind,'reserved')
  assert.equal(ui.el('#limitTitle').textContent,'사용량이 리셋되면 시작하도록 예약했습니다.')
  assert.equal(ui.all('#limitLines li')[1].textContent,resetTime(resetAt)+' 이후 5분마다 확인합니다.')
  for(const id of ['#limitAlternative','#limitSwitch','#limitReserve'])assert.equal(ui.shown(id),false,id)
  assert.equal(ui.el('#compose textarea').value,'')
  ui.el('#limitClose').onclick()
  assert.equal(ui.shown('#limitNotice'),false)
})

test('자동 예약 응답은 바로 알리고, 예약할 수 없으면 예약 버튼을 숨기며, 서버 값은 글자로만 넣는다',async t=>{
  const evil='<img src=x onerror=alert(1)>'
  const ui=await boot(t,{onPost:(url,body,posts)=>url!=='/jobs'?undefined:posts.filter(p=>p.url==='/jobs').length===1
    ?Response.json(refusal({exhausted:[limit(evil,['five'],null)],alternatives:[evil],reservable:false}),{status:409})
    :Response.json({id:'q',status:'대기열',reserved:{...limit('Codex',[],null),nextCheckAt:Date.now()+300000}},{status:202})})
  await ui.send('첫 요청')
  assert.equal(ui.shown('#limitReserve'),false)
  assert.equal(ui.shown('#limitSwitch'),true)
  assert.equal(ui.all('#limitNotice img').length,0)
  assert(ui.el('#limitLines').textContent.includes(evil))
  assert.equal(ui.el('#limitAlternative').value,evil)
  await ui.send('둘째 요청')
  assert.equal('reserveOnLimit' in ui.jobs()[1],false)
  assert.equal(ui.el('#limitNotice').dataset.kind,'reserved')
  assert.match(ui.el('#limitLines').textContent,/리셋 시각을 알 수 없어 5분마다 확인합니다\. 첫 확인은 .*\d{2}:\d{2}입니다\./)
})

test('기본 AI가 소진되고 전환이 꺼져 있어도 채팅을 보낼 수 있고 두 선택이 모두 채팅으로 간다',async t=>{
  const state={mainChat:{name:'Codex',model:'',effort:'auto'},
    routingPolicy:{auto:true,fallback:false,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]}}
  const ui=await boot(t,{state,onPost:(url,body)=>url==='/jobs'?Response.json(refusal(),{status:409}):undefined})
  const chat=ui.el('#cd-chat-submit')
  assert.equal(chat.hidden,false)
  assert.equal(chat.disabled,false)
  ui.el('#chatIntent').value='yes'
  await ui.send('질문')
  assert.equal(ui.jobs()[0].chat,true)
  await ui.el('#limitSwitch').onclick()
  await ui.el('#limitReserve').onclick()
  const [,other,reserve]=ui.jobs()
  assert.deepEqual([other.chat,other.mode,other.prompt],[true,'Claude','질문'])
  assert.deepEqual([reserve.chat,reserve.reserveOnLimit,reserve.prompt],[true,true,'질문'])
  // Refused again: the question is still there and the choices work.
  assert.equal(ui.el('#compose textarea').value,'질문')
  assert.equal(ui.shown('#limitNotice'),true)
  assert.equal(ui.el('#limitSwitch').disabled,false)
})

test('모든 AI가 소진되어도 요청을 보낼 수 있고, 연결만 안 된 경우에는 막는다',async t=>{
  const provider=(name,status)=>({name,installed:true,enabled:true,ready:false,status})
  await t.test('로컬',async st=>{
    const ui=await boot(st,{state:{available:[],order:[],providers:[provider('Codex','한도 소진'),provider('Claude','한도 소진')]}})
    assert.equal(ui.el('#startWork').disabled,false)
    ui.state.providers=[provider('Codex','로그인 필요')]
    await ui.refresh(()=>ui.el('#startWork').disabled,'연결되지 않았는데 보낼 수 있음')
  })
  await t.test('원격 휴대폰',async st=>{
    const ui=await boot(st,{state:{remote:true,available:[],order:[],quota:{Codex:{five:0,week:40}},
      grant:{expires:Date.now()+3600000,remaining:0,direct:true}},onPost:refuseOnce(refusal({alternatives:[]}))})
    assert.equal(ui.el('#startWork').disabled,false)
    await ui.send('휴대폰 요청')
    assert.equal(ui.shown('#limitNotice'),true)
    await ui.el('#limitReserve').onclick()
    assert.equal(ui.jobs()[1].reserveOnLimit,true)
  })
})

test('응답을 잃으면 선택 버튼을 거두고, 일반 오류면 남기며, 다른 프로젝트에서는 숨긴다',async t=>{
  let reply=()=>Response.json(refusal(),{status:409})
  const ui=await boot(t,{onPost:url=>url==='/jobs'?reply():undefined})
  await ui.send('요청')
  reply=()=>Response.json({},{status:403})
  await ui.el('#limitSwitch').onclick()
  assert.equal(ui.shown('#limitNotice'),true)
  assert.notEqual(ui.el('#error').textContent,'')

  ui.state.projectId='other'
  await ui.refresh(()=>!ui.shown('#limitNotice'),'다른 프로젝트에서 보임')
  ui.state.projectId='p'
  await ui.refresh(()=>ui.shown('#limitNotice'),'돌아와도 보이지 않음')

  reply=()=>{throw Error('offline')}
  await ui.el('#limitSwitch').onclick()
  assert.equal(ui.shown('#limitNotice'),false)
  assert.equal(ui.all('#requestList li').length,1)
})

test('다시 보내기가 소진으로 거절된 뒤 다른 AI로 접수되면 이전 요청 기록을 지운다',async t=>{
  let reply=()=>{throw Error('offline')}
  const ui=await boot(t,{onPost:url=>url==='/jobs'?reply():undefined})
  await ui.send('끊긴 요청')
  const resend=()=>ui.el('#requestList .request-resend')
  await ui.until(()=>resend()&&!resend().hidden,'다시 보내기 없음')
  reply=()=>Response.json(refusal(),{status:409})
  await resend().onclick()
  assert.equal(ui.shown('#limitNotice'),true)
  assert.equal(ui.el('#compose textarea').value,'끊긴 요청')
  reply=()=>Response.json({id:'11111111-1111-4111-8111-111111111111',status:'실행 중'},{status:202})
  await ui.el('#limitSwitch').onclick()
  assert.equal(ui.el('#compose textarea').value,'')
  const rows=ui.all('#requestList li')
  assert.equal(rows.length,1)
  assert.equal(rows[0].dataset.request,ui.jobs().at(-1).requestId)
})

test('설정에서 소진 시 동작을 고르고 다른 배정 설정과 함께 저장한다',async t=>{
  const ui=await boot(t)
  const menu=ui.el('#limitAction')
  assert.equal(menu.value,'ask')
  assert.deepEqual([...menu.options].map(o=>[o.value,o.text]),[['ask','매번 묻기'],['auto','자동 예약'],['off','예약 안 함']])
  menu.value='auto'
  await ui.el('#saveRouting').onclick()
  const saved=ui.posts.findLast(p=>p.url==='/routing').body
  assert.equal(saved.limitAction,'auto')
  assert.deepEqual([saved.auto,saved.fallback,saved.strategy],[true,true,'balanced'])
  ui.state.limitAction='off'
  await ui.refresh(()=>menu.value==='off','저장된 값이 보이지 않음')
  delete ui.state.limitAction
  ui.state.routingPolicy={...ui.state.routingPolicy,limitAction:'auto'}
  await ui.refresh(()=>menu.value==='auto','배정 설정 안의 값이 보이지 않음')
})

test('대기 사유와 취소가 대화·목록·상세에 보이고 휴대폰에서는 사유만 보인다',async t=>{
  const resetAt=Date.now()+3*86400000
  const queued=()=>({id:'q1',session:'기본',status:'대기열',waiting:'limit',mode:'Codex',date:Date.now(),prompt:'예약 작업',steps:[],when:resetAt,
    limitWait:{...limit('Codex',['week'],resetAt),nextCheckAt:resetAt,attempts:0},waitingText:'서버 문구'})
  const text=`사용량 리셋 대기 · Codex 주간 한도 · ${resetTime(resetAt)} 이후 5분마다 확인`
  await t.test('로컬',async st=>{
    const ui=await boot(st,{state:{jobs:[queued()]}})
    assert.equal(ui.el('#messages .reply .prose').textContent,'대기열에 등록됨 · '+text)
    assert.equal(ui.el('#threadList .thread-status').textContent,'대기 · '+text)
    const card=ui.el('#jobs article')
    assert(card.textContent.includes(text))
    assert(!card.textContent.includes('예약 시각'))
    await ui.el('#messages .cancelQueue').onclick()
    assert.deepEqual(ui.posts.at(-1),{url:'/queue/cancel',body:{id:'q1'}})
    await ui.all('#jobs article button').find(b=>b.textContent==='대기 취소').onclick()
    assert.equal(ui.posts.filter(p=>p.url==='/queue/cancel').length,2)
  })
  await t.test('원격',async st=>{
    const ui=await boot(st,{state:{remote:true,jobs:[queued()],grant:{expires:Date.now()+3600000,remaining:0,direct:true}}})
    assert(ui.el('#messages').textContent.includes(text))
    assert(ui.el('#jobs article').textContent.includes(text))
    assert.equal(ui.el('#messages .cancelQueue'),null)
  })
})

test('영어 화면에는 거절·예약·대기 사유와 설정이 모두 영어로 나온다',async t=>{
  const resetAt=Date.now()+3*86400000
  const ui=await boot(t,{lang:'en',state:{jobs:[{id:'q1',session:'w',status:'대기열',waiting:'limit',mode:'Codex',date:Date.now(),prompt:'queued',steps:[],when:resetAt,
    limitWait:{...limit('Codex',['five','week'],resetAt),nextCheckAt:resetAt,attempts:0},waitingText:'서버 문구'}]},
  onPost:(url,body)=>url!=='/jobs'?undefined:body.reserveOnLimit
    ?Response.json({id:'q',status:'대기열',reserved:{...limit('Codex',['week'],resetAt),nextCheckAt:resetAt,message:'서버'}},{status:202})
    :Response.json(refusal({exhausted:[limit('Codex',['week'],resetAt),limit('Claude',[],null,'reserved')]}),{status:409})})
  const clean=async label=>{
    await delay(0)
    const box=ui.el('#limitNotice')
    assert.doesNotMatch(box.textContent,HANGUL,label)
    for(const node of box.querySelectorAll('[aria-label]'))assert.doesNotMatch(node.getAttribute('aria-label'),HANGUL,label)
  }
  assert.match(ui.el('#messages .reply .prose').textContent,/^Queued · Waiting for quota reset · Codex 5-hour and weekly limits · checking every 5 min after \w{3} \d+, \d{2}:\d{2}$/)
  assert.match(ui.el('#threadList .thread-status').textContent,/^Queued · Waiting for quota reset/)
  assert.match(ui.el('#jobs article').textContent,/Waiting for quota reset · Codex/)
  assert.equal(ui.all('#mode option').at(-1).text,'Codex · Exhausted')
  assert.equal(ui.el('#limitAction').selectedOptions[0].text,'Ask each time')
  assert.match(ui.el('#limitAction').parentElement.textContent,/^When quota runs out/)
  await ui.send('English request')
  await clean('거절')
  assert.match(ui.el('#limitLines').textContent,/Codex has used up its weekly limit\..*Claude has reached its quota reserve\./)
  assert.equal(ui.el('#limitSwitch').textContent,'Send to another AI')
  await ui.el('#limitReserve').onclick()
  await clean('예약')
  assert.equal(ui.el('#limitTitle').textContent,'Scheduled to start after the quota resets.')
})

test('작업 상세는 사용량 리셋을 기다린 뒤 시작한 작업을 한 줄로 알린다',async t=>{
  const started=attempts=>({limitWait:{attempts,nextCheckAt:null},started:1,status:'완료'})
  assert.equal(limitStartLine(started(0)),'사용량 리셋을 기다린 뒤 시작했습니다.')
  assert.equal(limitStartLine({status:'완료',started:1}),'')
  assert.equal(limitStartLine({...started(0),status:'취소됨',started:undefined}),'')
  assert.equal(translate(limitStartLine(started(1))),'Started after waiting for a quota reset. Postponed by 5 minutes once.')
  const ui=await boot(t,{state:{jobs:[{id:'d1',session:'기본',mode:'Codex',date:Date.now(),prompt:'예약 작업',steps:[],...started(3)}]}})
  assert.ok(ui.el('#jobs article').textContent.includes('사용량 리셋을 기다린 뒤 시작했습니다. 5분 뒤로 미룬 횟수 3번.'))
})

test('좁은 화면에서 안내가 줄바꿈되고 버튼은 44px 이상이다',()=>{
  const css=readFileSync('public/conversation.css','utf8')
  assert.match(css,/#limitNotice:not\(\[hidden\]\)\{[^}]*overflow:auto/)
  assert.match(css,/#limitNotice \.actions\{[^}]*flex-wrap:wrap/)
  assert.match(css,/@media\(max-width:760px\)\{\s*#limitNotice[^}]*\}\s*#limitNotice button,#limitAlternative\{min-height:44px\}/)
})

test('서버의 거절 본문을 그대로 넣어도 같은 사유를 보여준다',()=>{
  const body=rejection({limits:[limit('Codex',['five'],at(10,23,10))],agent:'Codex',alternatives:['Claude'],reservable:true,now:NOW})
  const view=limitRefusal(body,NOW)
  assert.equal(body.error,'exhausted')
  assert.deepEqual([view.alternatives,view.reservable],[['Claude'],true])
  assert.equal(view.lines[0],'Codex의 5시간 한도가 소진되었습니다. 23:10 이후 다시 쓸 수 있습니다.')
})

test('정지 안내는 원인 창과 종료 시각, 재확인 중, 15분 정지, 인증 정지를 한/영으로 정확히 표시한다',t=>{
  const decNow=new Date(2026,11,25,9,0).getTime()
  const dec27=new Date(2026,11,27,7,1).getTime()
  const dec25_1205=new Date(2026,11,25,12,5).getTime()
  const dec25_0915=new Date(2026,11,25,9,15).getTime()
  const dec25_0930=new Date(2026,11,25,9,30).getTime()

  const weekPause={reason:'한도 도달',until:dec27,windows:[{window:'week',resetAt:dec27}],recheck:false}
  const fivePause={reason:'한도 도달',until:dec25_1205,windows:[{window:'five',resetAt:dec25_1205}],recheck:false}
  const planPause={reason:'한도 도달',until:dec27,windows:[{window:'plan',resetAt:dec27}],recheck:false}
  const bothPause={reason:'한도 도달',until:dec27,windows:[{window:'five',resetAt:dec25_1205},{window:'week',resetAt:dec27}],recheck:false}
  const allPause={reason:'한도 도달',until:dec27,windows:[{window:'five',resetAt:dec25_1205},{window:'week',resetAt:dec27},{window:'plan',resetAt:dec27}],recheck:false}
  const recheckPause={reason:'한도 도달',until:dec25_1205+15*60000,windows:[{window:'five',resetAt:dec25_1205}],recheck:true}
  const plainPause={reason:'한도 도달',until:dec25_0915}
  const authPause={reason:'인증 필요',until:dec25_0930}

  const cases=[
    [weekPause,'주간 한도 · 12월 27일 07:01까지','Weekly limit · until Dec 27, 07:01'],
    [fivePause,'5시간 한도 · 12:05까지','5-hour limit · until 12:05'],
    [planPause,'요금제 한도 · 12월 27일 07:01까지','Plan limit · until Dec 27, 07:01'],
    [bothPause,'5시간·주간 한도 · 12월 27일 07:01까지','5-hour and weekly limits · until Dec 27, 07:01'],
    [allPause,'5시간·주간·요금제 한도 · 12월 27일 07:01까지','5-hour, weekly and plan limits · until Dec 27, 07:01'],
    [recheckPause,'5시간 한도 · 재확인 필요','5-hour limit · recheck needed'],
  ]
  for(const [pause,ko,en] of cases){
    assert.equal(serverPauseMessage(pause,false,decNow),ko)
    assert.equal(uiPauseMessage({...pause,message:ko},false,decNow),ko)
    assert.equal(uiPauseMessage({...pause,message:ko},true,decNow),ko)
    assert.equal(uiPauseMessage(pause,false,decNow),ko)
    assert.equal(translate(ko),en)
    assert.doesNotMatch(en,HANGUL)
  }
  assert.equal(translate('주간 한도 · 재확인 필요'),'Weekly limit · recheck needed')
  assert.equal(translate('요금제 한도 · 재확인 필요'),'Plan limit · recheck needed')

  // Unknown cause window keeps the existing 15-minute pause wording, including remaining quota prefix.
  const plainMsg=serverPauseMessage(plainPause,false,decNow)
  assert.equal(plainMsg,'한도 응답을 받아 09:15까지 배정하지 않습니다.')
  assert.equal(uiPauseMessage({...plainPause,message:plainMsg},false,decNow),'한도 응답을 받아 09:15까지 배정하지 않습니다.')
  assert.equal(uiPauseMessage({...plainPause,message:plainMsg},true,decNow),'잔량은 남아 있지만 한도 응답을 받아 09:15까지 배정하지 않습니다.')
  assert.equal(translate(uiPauseMessage({...plainPause,message:plainMsg},false,decNow)),'Paused after a rate-limit response until 09:15.')
  assert.equal(translate(uiPauseMessage({...plainPause,message:plainMsg},true,decNow)),'Quota remains, but a rate-limit response paused assignment until 09:15.')

  // Sign-in pause stays unchanged even if extra fields are present.
  assert.equal(uiPauseMessage(authPause,false,decNow),'인증이 필요해 09:30까지 배정하지 않습니다.')
  assert.equal(uiPauseMessage({...authPause,windows:weekPause.windows,message:'주간 한도 · 12월 27일 07:01까지'},false,decNow),
    '인증이 필요해 09:30까지 배정하지 않습니다.')
  assert.equal(translate(uiPauseMessage(authPause,false,decNow)),'Sign-in required; assignment paused until 09:30.')

  // excludedLine uses server pause message / window fields for paused & exhausted and keeps 15m/auth intact.
  const excludedCases=[
    [{name:'Codex',reason:'paused',until:dec27,detail:'한도 도달로 일시정지',windows:weekPause.windows,recheck:false,message:'주간 한도 · 12월 27일 07:01까지'},
      'Codex · 일시정지 · 주간 한도 · 12월 27일 07:01까지','Codex · Paused · Weekly limit · until Dec 27, 07:01'],
    [{name:'Codex',reason:'exhausted',until:dec27,detail:'사용 한도 소진',windows:weekPause.windows,recheck:false,message:'주간 한도 · 12월 27일 07:01까지'},
      'Codex · 한도 소진 · 주간 한도 · 12월 27일 07:01까지','Codex · Exhausted · Weekly limit · until Dec 27, 07:01'],
    [{name:'Grok',reason:'paused',until:dec27,detail:'한도 도달로 일시정지',windows:planPause.windows,recheck:false},
      'Grok · 일시정지 · 요금제 한도 · 12월 27일 07:01까지','Grok · Paused · Plan limit · until Dec 27, 07:01'],
    [{name:'Gemini',reason:'paused',until:recheckPause.until,detail:'한도 도달로 일시정지',windows:recheckPause.windows,recheck:true,message:'5시간 한도 · 재확인 필요'},
      'Gemini · 일시정지 · 5시간 한도 · 재확인 필요','Gemini · Paused · 5-hour limit · recheck needed'],
    [{name:'Grok',reason:'paused',until:dec25_0915,detail:'한도 도달로 일시정지'},
      'Grok · 일시정지 · 해제 09:15','Grok · Paused · Resumes 09:15'],
    [{name:'Claude',reason:'auth',until:dec25_0930,detail:'인증 실패로 일시정지'},
      'Claude · 인증 만료 · 해제 09:30 · 설정 → AI 연결에서 연결 검사','Claude · Sign-in expired · Resumes 09:30 · Test connection in Settings → Connect an AI'],
  ]
  for(const [entry,ko,en] of excludedCases){
    assert.equal(excludedLine(entry,undefined,decNow),ko)
    assert.equal(translate(ko),en)
    assert.doesNotMatch(en,HANGUL)
  }

  // After reset passes while still rechecking, preview eligibility and dashboard meter never mark the AI usable.
  const state={
    available:['Gemini','Grok'],
    routingPolicy:{auto:true},
    providers:[
      {name:'Codex',installed:true,enabled:true,ready:false,status:'한도 소진'},
      {name:'Gemini',installed:true,enabled:true,ready:false,status:'확인 필요',quotaStale:true},
      {name:'Grok',installed:true,enabled:true,ready:true,status:'사용 가능'},
      {name:'Claude',installed:true,enabled:true,ready:false,status:'로그인 필요'},
    ],
    quota:{
      Codex:{five:60,week:0,weekResetAt:dec27},
      Gemini:{five:0,fiveResetAt:dec25_1205,week:80},
      Grok:{planRemaining:60},
    },
    paused:{
      Codex:{...weekPause,message:'주간 한도 · 12월 27일 07:01까지'},
      Gemini:{...recheckPause,message:'5시간 한도 · 재확인 필요'},
      Grok:{...plainPause,message:plainMsg},
      Claude:authPause,
    }
  }
  assert.equal(pauseNote(state,'Codex',decNow),'주간 한도 · 12월 27일 07:01까지')
  assert.equal(pauseNote(state,'Gemini',dec25_1205),'5시간 한도 · 재확인 필요')
  assert.equal(pauseNote(state,'Grok',decNow),'잔량은 남아 있지만 한도 응답을 받아 09:15까지 배정하지 않습니다.')
  assert.equal(pauseNote(state,'Claude',decNow),'인증이 필요해 09:30까지 배정하지 않습니다.')
  // Even past recheckPause.until, Gemini stays out of eligiblePool while Grok's plain 15m pause expires.
  assert.deepEqual(eligiblePool(state,{},dec25_1205+30*60000),['Grok'])

  const dom=new JSDOM('<!doctype html><html lang="ko"><body><div id="meters"></div></body></html>')
  t.after(()=>dom.window.close())
  const root=dom.window.document.querySelector('#meters')
  renderMeters(root,state,decNow)
  const card=name=>root.querySelector(`[data-provider="${name}"]`)
  assert.equal(card('Codex').querySelector('.quota-pause').textContent,'주간 한도 · 12월 27일 07:01까지')
  assert.equal(card('Gemini').querySelector('.tide-status').textContent,'일시정지')
  assert.equal(card('Gemini').classList.contains('paused'),true)
  assert.equal(card('Gemini').querySelector('.quota-pause').textContent,'5시간 한도 · 재확인 필요')
  assert.equal(card('Gemini').querySelector('.quota-pause').title,'')
  assert.equal(card('Grok').querySelector('.quota-pause').textContent,'잔량은 남아 있지만 한도 응답을 받아 09:15까지 배정하지 않습니다.')
  assert.equal(card('Claude').querySelector('.quota-pause').textContent,'인증이 필요해 09:30까지 배정하지 않습니다.')

  dom.window.document.documentElement.lang='en'
  renderMeters(root,state,decNow)
  assert.equal(card('Codex').querySelector('.quota-pause').textContent,'Weekly limit · until Dec 27, 07:01')
  assert.equal(card('Gemini').querySelector('.tide-status').textContent,'Paused')
  assert.equal(card('Gemini').querySelector('.quota-pause').textContent,'5-hour limit · recheck needed')
  assert.equal(card('Grok').querySelector('.quota-pause').textContent,'Quota remains, but a rate-limit response paused assignment until 09:15.')
  assert.equal(card('Claude').querySelector('.quota-pause').textContent,'Sign-in required; assignment paused until 09:30.')
  assert.doesNotMatch(root.textContent,HANGUL)
})

test('대시보드·설정·대화·작업 상세에 정지 안내가 한국어와 영어로 일관되게 표시된다',async t=>{
  const dec27=new Date(2026,11,27,7,1).getTime()
  const dec25_1205=new Date(2026,11,25,12,5).getTime()
  const dec25_0915=new Date(2026,11,25,9,15).getTime()
  const dec25_0930=new Date(2026,11,25,9,30).getTime()
  const makeState=()=>({
    available:['Grok'],
    order:['Grok'],
    providers:[
      {name:'Codex',installed:true,enabled:true,ready:false,status:'한도 소진'},
      {name:'Gemini',installed:true,enabled:true,ready:false,status:'확인 필요',quotaStale:true},
      {name:'Grok',installed:true,enabled:true,ready:true,status:'사용 가능'},
      {name:'Claude',installed:true,enabled:true,ready:false,status:'로그인 필요'},
    ],
    quota:{Codex:{five:50,week:0,weekResetAt:dec27},Gemini:{five:0,fiveResetAt:dec25_1205}},
    paused:{
      Codex:{reason:'한도 도달',until:dec27,windows:[{window:'week',resetAt:dec27}],recheck:false,message:'주간 한도 · 12월 27일 07:01까지'},
      Gemini:{reason:'한도 도달',until:dec25_1205+15*60000,windows:[{window:'five',resetAt:dec25_1205}],recheck:true,message:'5시간 한도 · 재확인 필요'},
      Grok:{reason:'한도 도달',until:dec25_0915,message:'한도 응답을 받아 09:15까지 배정하지 않습니다.'},
      Claude:{reason:'인증 필요',until:dec25_0930},
    },
    jobs:[{
      id:'j-pause',session:'기본',mode:'Discuss',status:'완료',date:Date.now(),prompt:'정지 확인',
      excluded:[
        {name:'Codex',reason:'paused',until:dec27,detail:'한도 도달로 일시정지',windows:[{window:'week',resetAt:dec27}],recheck:false,message:'주간 한도 · 12월 27일 07:01까지'},
        {name:'Gemini',reason:'exhausted',until:dec25_1205+15*60000,detail:'사용 한도 소진',windows:[{window:'five',resetAt:dec25_1205}],recheck:true,message:'5시간 한도 · 재확인 필요'},
        {name:'Grok',reason:'paused',until:dec25_0915,detail:'한도 도달로 일시정지'},
        {name:'Claude',reason:'auth',until:dec25_0930,detail:'인증 실패로 일시정지'},
      ],
      steps:[{name:'Grok',role:'합의',status:'완료',text:'완료'}],
    }],
  })

  await t.test('한국어',async st=>{
    const ui=await boot(st,{lang:'ko',state:makeState()})
    const expectedLines=[
      'Codex · 일시정지 · 주간 한도 · 12월 27일 07:01까지',
      'Gemini · 한도 소진 · 5시간 한도 · 재확인 필요',
      'Grok · 일시정지 · 해제 09:15',
      'Claude · 인증 만료 · 해제 09:30 · 설정 → AI 연결에서 연결 검사',
    ]
    assert.deepEqual(ui.all('#messages .held-line').map(n=>n.textContent),expectedLines)
    assert.deepEqual(ui.all('#jobs .held-line').map(n=>n.textContent),expectedLines)
    assert.equal(ui.el('#meters [data-provider="Codex"] .quota-pause').textContent,'주간 한도 · 12월 27일 07:01까지')
    assert.equal(ui.el('#meters [data-provider="Gemini"] .quota-pause').textContent,'5시간 한도 · 재확인 필요')
    assert.equal(ui.el('#meters [data-provider="Gemini"] .tide-status').textContent,'일시정지')
    assert.deepEqual(ui.all('#connections .quota-pause').map(n=>n.textContent),[
      '주간 한도 · 12월 27일 07:01까지',
      '5시간 한도 · 재확인 필요',
      '한도 응답을 받아 09:15까지 배정하지 않습니다.',
      '인증이 필요해 09:30까지 배정하지 않습니다.',
    ])
  })

  await t.test('영어',async st=>{
    const ui=await boot(st,{lang:'en',state:makeState()})
    const expectedLines=[
      'Codex · Paused · Weekly limit · until Dec 27, 07:01',
      'Gemini · Exhausted · 5-hour limit · recheck needed',
      'Grok · Paused · Resumes 09:15',
      'Claude · Sign-in expired · Resumes 09:30 · Test connection in Settings → Connect an AI',
    ]
    assert.deepEqual(ui.all('#messages .held-line').map(n=>n.textContent),expectedLines)
    assert.deepEqual(ui.all('#jobs .held-line').map(n=>n.textContent),expectedLines)
    assert.equal(ui.el('#meters [data-provider="Codex"] .quota-pause').textContent,'Weekly limit · until Dec 27, 07:01')
    assert.equal(ui.el('#meters [data-provider="Gemini"] .quota-pause').textContent,'5-hour limit · recheck needed')
    assert.equal(ui.el('#meters [data-provider="Gemini"] .tide-status').textContent,'Paused')
    assert.deepEqual(ui.all('#connections .quota-pause').map(n=>n.textContent),[
      'Weekly limit · until Dec 27, 07:01',
      '5-hour limit · recheck needed',
      'Paused after a rate-limit response until 09:15.',
      'Sign-in required; assignment paused until 09:30.',
    ])
    for(const node of [...ui.all('#meters .quota-pause'),...ui.all('#connections .quota-pause'),...ui.all('#jobs .held-line')]){
      assert.doesNotMatch(node.textContent,HANGUL)
    }
  })
})
