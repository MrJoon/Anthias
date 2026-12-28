import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {REQUESTS_KEY,REQUEST_LIMIT,requestHistory} from '../public/auth.js'
import {translate} from '../public/language.js'

const HTML=readFileSync('public/index.html','utf8')
const CSS=readFileSync('public/conversation.css','utf8')
const KEY='r'.repeat(32)
const JOB='11111111-1111-4111-8111-111111111111'
let bootSeq=0

const baseState=()=>({
  bootId:'boot-1',canRestart:false,restart:null,remote:true,projectId:'p1',project:'demo',
  grant:{expires:Date.now()+3600000,remaining:0,direct:true},
  available:['Codex'],order:['Codex'],quota:{},jobs:[]
})
// A request whose answer never arrived, as an earlier tab left it.
const lost=(prompt,extra={})=>{
  const id=randomUUID()
  return {id,at:Date.now()-60000,summary:prompt,projectId:'p1',sentAt:0,confirmed:false,
    body:{chat:false,prompt,mode:'Auto',projectId:'p1',session:'기본',requestId:id},...extra}
}
const received=(prompt,extra={})=>{
  const {body,...row}=lost(prompt)
  return {...row,confirmed:true,...extra}
}
const answer=statuses=>Response.json({requests:Object.entries(statuses).map(([requestId,value])=>
  ({requestId,...(typeof value==='string'?{status:value}:value)}))})

async function boot(t,{lang='ko',state=baseState(),saved=[],signedIn=true,raw,onRequest}={}){
  const {window}=new JSDOM(HTML,{url:'https://anthias.example/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(raw!==undefined)window.localStorage.setItem(REQUESTS_KEY,raw)
  else if(saved.length)window.localStorage.setItem(REQUESTS_KEY,JSON.stringify(saved))
  if(signedIn)window.sessionStorage.setItem('anthias.access',KEY)
  const requests=[]
  const readStored=()=>{try{return window.localStorage.getItem(REQUESTS_KEY)}catch{return null}}
  const fetch=async(url,init={})=>{
    const entry={url,method:init.method||'GET',headers:init.headers||{},text:init.body,
      body:typeof init.body==='string'?JSON.parse(init.body):undefined,stored:readStored()}
    requests.push(entry)
    const custom=await onRequest?.(entry)
    if(custom!==undefined)return custom
    if(url==='/request-status')return answer(Object.fromEntries(entry.body.requestIds.map(id=>[id,'missing'])))
    if(url==='/jobs')return Response.json({id:JOB,status:'실행 중'},{status:202})
    return Response.json(state)
  }
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,fetch
  }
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
  const ui={
    window,state,requests,el,until,
    row:id=>el(`#requestList [data-request="${id}"]`),
    label:id=>ui.row(id)?.querySelector('.request-state').textContent,
    resend:id=>ui.row(id).querySelector('.request-resend'),
    checks:()=>requests.filter(r=>r.url==='/request-status'),
    jobs:()=>requests.filter(r=>r.url==='/jobs'),
    stored:()=>JSON.parse(window.localStorage.getItem(REQUESTS_KEY)||'[]'),
    shows:(id,text)=>until(()=>ui.label(id)===text,text+' 표시 안 됨'),
    send:prompt=>{el('#compose textarea').value=prompt;return el('#compose').onsubmit({preventDefault(){}})},
    online:()=>window.dispatchEvent(new window.Event('online'))
  }
  await import('../public/app.js?request-status-'+(++bootSeq))
  await until(()=>signedIn?el('#connection').textContent.startsWith('●')||!el('#login').hidden:!el('#login').hidden,'화면 시작 실패')
  return ui
}

function memoryArea(){
  const values=new Map()
  return {values,getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}
}

test('최근 10개만 남기고 접수되면 원본을 지우며 첨부가 있으면 원본을 저장하지 않는다',()=>{
  const area=memoryArea()
  let at=1000
  const history=requestHistory(()=>area,()=>at)
  const ids=Array.from({length:12},()=>randomUUID())
  for(const id of ids){at++;history.start({prompt:'요청 '+id,projectId:'p1',requestId:id})}
  assert.equal(REQUEST_LIMIT,10)
  assert.deepEqual(history.list().map(r=>r.id),ids.slice(2))
  assert.equal(JSON.parse(area.values.get(REQUESTS_KEY)).length,10)

  const [id]=ids.slice(-1)
  history.start({prompt:'  비밀   원문\n'+'가'.repeat(100)+'끝',projectId:'p1',requestId:id})
  assert.equal(history.list().length,10)
  assert(area.values.get(REQUESTS_KEY).includes('끝'))
  history.confirm(id,JOB)
  const row=history.list().at(-1)
  assert.equal(row.body,undefined)
  assert.equal(row.jobId,JOB)
  assert.equal(Array.from(row.summary).length,60)
  assert(!area.values.get(REQUESTS_KEY).includes('끝'))

  const file=randomUUID()
  history.start({prompt:'첨부 요청',attachments:[randomUUID()],requestId:file})
  assert.equal(history.list().at(-1).body,undefined)
  assert.equal(history.restorable(history.list().at(-1)),false)

  const token=randomUUID()
  history.start({prompt:'키 '+KEY+' 사용',requestId:token})
  assert.equal(history.list().at(-1).summary,'키 … 사용')

  const late=randomUUID()
  history.start({prompt:'기한 요청',deadline:at+5,requestId:late})
  assert.equal(history.restorable(history.list().at(-1)),true)
  at+=5
  assert.equal(history.restorable(history.list().at(-1)),false)
})

test('손상되거나 쓸 수 없는 저장소에서도 기록은 메모리로 계속된다',()=>{
  const id=randomUUID(),body={prompt:'요청',requestId:id}
  for(const raw of ['{broken','null','{"a":1}','[1,null,{"id":"x"},{"id":"'+id+'"},{"id":"'+'-'.repeat(36)+'","at":1}]']){
    const area=memoryArea()
    area.values.set(REQUESTS_KEY,raw)
    const history=requestHistory(()=>area)
    assert.deepEqual(history.list(),[],raw)
    history.start(body)
    assert.equal(history.list()[0].id,id)
  }
  const full={...memoryArea(),setItem(){throw Error('quota')}}
  for(const area of [()=>{throw Error('blocked')},()=>full]){
    const history=requestHistory(area)
    history.start(body)
    history.interrupted(id)
    assert.deepEqual(history.list().map(r=>[r.id,r.sentAt,r.body]),[[id,0,body]])
    history.remove([id])
    assert.deepEqual(history.list(),[])
  }
  // A stored body must belong to its own request.
  const area=memoryArea()
  area.values.set(REQUESTS_KEY,JSON.stringify([{...lost('섞인 요청'),body:{prompt:'다른 요청',requestId:randomUUID()}}]))
  assert.equal(requestHistory(()=>area).list()[0].body,undefined)
})

test('손상된 저장소가 있어도 화면에서 요청을 보내고 전송 직전에 기록한다',async t=>{
  const ui=await boot(t,{raw:'{broken',onRequest:r=>r.url==='/request-status'
    ?answer({[r.body.requestIds[0]]:{status:'running',jobId:JOB}}):undefined})
  assert.equal(ui.el('#requestBanner').hidden,true)
  assert.equal(ui.checks().length,0)
  await ui.send('로그인 화면 고치기')
  const [sent]=ui.jobs()
  const [before]=JSON.parse(sent.stored)
  assert.equal(before.id,sent.body.requestId)
  assert.equal(before.summary,'로그인 화면 고치기')
  assert.deepEqual(before.body,sent.body)
  assert(!sent.stored.includes(KEY))
  assert.equal(ui.stored()[0].body,undefined)
  assert.equal(ui.stored()[0].jobId,JOB)
  assert.equal(ui.label(before.id),'접수됨')

  ui.state.jobs=[{id:JOB,prompt:'로그인 화면 고치기',mode:'Auto',session:'기본',status:'실행 중',date:Date.now(),steps:[]}]
  await delay(20)
  ui.online()
  await ui.shows(before.id,'실행 중')
})

test('접근이 막힌 저장소에서도 요청을 보낸다',async t=>{
  const ui=await boot(t)
  Object.defineProperty(ui.window,'localStorage',{configurable:true,get(){throw Error('blocked')}})
  await ui.send('저장소 없이 보내기')
  assert.equal(ui.jobs().length,1)
  assert.equal(ui.label(ui.jobs()[0].body.requestId),'접수됨')
})

test('로드할 때 한 번에 조회해 상태별로 표시하고 요약은 글자로만 출력한다',async t=>{
  const labels={accepted:'접수됨',approval:'승인 대기',waiting:'대기 중',running:'실행 중',done:'완료',failed:'실패',cancelled:'취소됨',missing:'미접수'}
  const saved=Object.keys(labels).map(name=>lost(name==='approval'?'<img src=x onerror=alert(1)>':name))
  const other=lost('다른 프로젝트',{projectId:'p2'})
  const ui=await boot(t,{saved:[other,...saved],onRequest:r=>r.url==='/request-status'
    ?answer(Object.fromEntries(saved.map((row,i)=>[row.id,{status:Object.keys(labels)[i],...(i===7?{}:{jobId:randomUUID()})}]))):undefined})
  await ui.shows(saved[0].id,'접수됨')
  assert.equal(ui.checks().length,1)
  assert.deepEqual(ui.checks()[0].body,{requestIds:saved.map(r=>r.id)})
  assert.equal(ui.checks()[0].headers.Authorization,'Bearer '+KEY)
  assert.deepEqual(saved.map(r=>ui.label(r.id)),Object.values(labels))
  assert.equal(ui.row(other.id),null)
  assert.equal(ui.el('#requestList').getAttribute('aria-live'),'polite')
  assert.equal(ui.el('#requestList img'),null)
  assert.equal(ui.row(saved[1].id).querySelector('.request-summary').textContent,'<img src=x onerror=alert(1)>')
  // Only the request the server has not received can be sent again, and only it keeps its body.
  assert.deepEqual(saved.filter(r=>!ui.resend(r.id).hidden).map(r=>r.summary),['missing'])
  assert.deepEqual(ui.stored().filter(r=>r.body).map(r=>r.summary),['다른 프로젝트','missing'])

  ui.row(saved[4].id).querySelector('.request-close').click()
  assert.equal(ui.row(saved[4].id),null)
  assert(!ui.stored().some(r=>r.id===saved[4].id))
  ui.el('#clearRequests').click()
  assert.deepEqual(saved.map(r=>ui.label(r.id)).filter(Boolean),['접수됨','승인 대기','대기 중','실행 중','미접수'])
  assert.equal(ui.el('#clearRequests').hidden,true)
})

test('승인 대기는 기존 상태 갱신으로 실행 중이 되고 끝난 이유는 서버에 확인한다',async t=>{
  const row=received('승인 요청',{jobId:JOB})
  let status='approval'
  const ui=await boot(t,{saved:[row],onRequest:r=>r.url==='/request-status'?answer({[row.id]:{status,jobId:JOB}}):undefined})
  await ui.shows(row.id,'승인 대기')
  const job={id:JOB,prompt:'승인 요청',mode:'Auto',session:'기본',status:'실행 중',date:Date.now(),steps:[]}
  ui.state.jobs=[job]
  const count=ui.checks().length
  await ui.el('#retry').onclick()
  await ui.shows(row.id,'실행 중')
  assert.equal(ui.checks().length,count)
  status='cancelled'
  ui.state.jobs=[{...job,status:'중단'}]
  ui.online()
  await ui.shows(row.id,'취소됨')
})

test('재인증하면 다시 조회하고 이전 접속의 늦은 응답은 버린다',async t=>{
  const row=lost('재인증 전 요청')
  const old=Promise.withResolvers()
  let expired=false,checks=0
  const ui=await boot(t,{saved:[row],onRequest:r=>{
    if(r.url==='/state'&&expired)return Response.json({slack:false},{status:401})
    if(r.url==='/request-status')return checks++?answer({[row.id]:{status:'running',jobId:JOB}}):old.promise
  }})
  await ui.until(()=>checks===1,'로드 조회 없음')
  expired=true
  ui.online()
  await ui.until(()=>!ui.el('#login').hidden,'로그인 화면 없음')
  assert.equal(ui.el('#requestBanner').hidden,true)
  assert.equal(ui.el('#requestList').children.length,0)
  assert.equal(ui.el('#requestLogin').hidden,false)
  assert.match(ui.el('#requestLogin').textContent,/확인할 수 없음/)

  expired=false
  ui.el('#unlock input').value='n'.repeat(32)
  await ui.el('#unlock').onsubmit({preventDefault(){}})
  await ui.shows(row.id,'실행 중')
  assert.equal(checks,2)
  assert.equal(ui.checks()[1].headers.Authorization,'Bearer '+'n'.repeat(32))
  old.resolve(Response.json({},{status:401}))
  await delay(20)
  assert.equal(ui.el('#login').hidden,true)
  assert.equal(ui.label(row.id),'실행 중')
})

test('조회 중 인증이 만료되면 미접수로 표시하지 않고 다시 인증하게 한다',async t=>{
  const row=lost('만료된 요청')
  const ui=await boot(t,{saved:[row],onRequest:r=>r.url==='/request-status'?Response.json({},{status:401}):undefined})
  await ui.until(()=>!ui.el('#login').hidden,'로그인 화면 없음')
  assert.equal(ui.el('#requestLogin').hidden,false)
  assert.deepEqual(ui.stored()[0].body,row.body)
})

test('조회 실패는 확인할 수 없음이고 네트워크 복구 때 한 번만 다시 조회한다',async t=>{
  const row=lost('끊긴 요청')
  let reply=()=>{throw new TypeError('Failed to fetch')}
  const ui=await boot(t,{saved:[row],onRequest:r=>r.url==='/request-status'?reply():undefined})
  const replies=[
    ()=>Response.json({},{status:500}),
    ()=>Response.json({requests:'잘못된 응답'}),
    ()=>answer({}),
    ()=>answer({[row.id]:'새 상태'})
  ]
  await ui.shows(row.id,'확인할 수 없음')
  for(const next of replies){
    reply=next
    const count=ui.checks().length
    ui.online()
    await ui.until(()=>ui.checks().length===count+1,'online 조회 없음')
    await delay(10)
    assert.equal(ui.label(row.id),'확인할 수 없음')
    assert.equal(ui.resend(row.id).hidden,true)
  }
  const gate=Promise.withResolvers(),count=ui.checks().length
  reply=()=>gate.promise
  ui.online()
  await ui.until(()=>ui.checks().length===count+1,'online 조회 없음')
  for(let i=0;i<3;i++){ui.online();await delay(10)}
  assert.equal(ui.checks().length,count+1)
  gate.resolve(answer({[row.id]:'missing'}))
  await ui.shows(row.id,'미접수')
  assert.equal(ui.resend(row.id).hidden,false)
})

test('전송 중인 요청은 미접수로 표시하지 않고 응답이 끊긴 뒤 확인한다',async t=>{
  const elsewhere=lost('다른 탭에서 전송 중',{sentAt:Date.now()})
  const gate=Promise.withResolvers()
  const ui=await boot(t,{saved:[elsewhere],onRequest:r=>r.url==='/jobs'?gate.promise:undefined})
  await ui.until(()=>ui.checks().length===1,'로드 조회 없음')
  const sending=ui.send('오래 걸리는 요청')
  await ui.until(()=>ui.jobs().length===1,'전송 없음')
  const id=ui.jobs()[0].body.requestId
  ui.online()
  await ui.until(()=>ui.checks().length===2,'online 조회 없음')
  await delay(20)
  for(const row of [id,elsewhere.id]){
    assert.equal(ui.label(row),'전송 중')
    assert.equal(ui.resend(row).hidden,true)
    assert.equal(ui.row(row).querySelector('.request-close').hidden,true)
  }
  gate.reject(new TypeError('Failed to fetch'))
  await sending
  await ui.shows(id,'미접수')
  assert.equal(ui.label(elsewhere.id),'전송 중')
  // An answer from while it was still being sent does not count once the wait is over.
  const aged=ui.stored().map(r=>r.id===elsewhere.id?{...r,sentAt:r.sentAt-31000}:r)
  ui.window.localStorage.setItem(REQUESTS_KEY,JSON.stringify(aged))
  ui.window.dispatchEvent(new ui.window.StorageEvent('storage',{key:REQUESTS_KEY}))
  assert.equal(ui.label(elsewhere.id),'접수 확인 중')
  ui.online()
  await ui.shows(elsewhere.id,'미접수')
})

test('다시 보내기는 원래 본문과 requestId로 한 번만 보내고 접수되면 원본을 지운다',async t=>{
  const row=lost('다시 보낼 요청')
  let arrived=false
  const gate=Promise.withResolvers()
  const ui=await boot(t,{saved:[row],onRequest:async r=>{
    if(r.url==='/jobs'){await gate.promise;arrived=true}
    if(r.url==='/request-status'&&arrived)return answer({[row.id]:{status:'waiting',jobId:JOB}})
  }})
  await ui.shows(row.id,'미접수')
  ui.el('#compose textarea').value='다시 보낼 요청'
  const button=ui.resend(row.id)
  const first=button.onclick()
  assert.equal(button.disabled,true)
  assert.equal(button.getAttribute('aria-busy'),'true')
  await Promise.all([button.onclick(),button.onclick()])
  await ui.until(()=>ui.jobs().length===1,'재전송 없음')
  assert.equal(ui.checks().length,2)
  assert.equal(ui.label(row.id),'전송 중')
  const before=ui.checks().length
  gate.resolve()
  await first
  assert.equal(ui.jobs().length,1)
  assert.equal(ui.jobs()[0].text,JSON.stringify(row.body))
  assert.equal(ui.checks().length,before+1)
  assert.equal(ui.label(row.id),'대기 중')
  assert.equal(ui.stored()[0].body,undefined)
  assert.equal(ui.el('#compose textarea').value,'')
})

test('다시 보내기 직전에 이미 접수된 요청이면 보내지 않고, 거절되면 원본을 남긴다',async t=>{
  const late=lost('늦게 도착한 요청'),refused=lost('거절될 요청')
  let arrived=false
  const ui=await boot(t,{saved:[late,refused],onRequest:r=>{
    if(r.url==='/request-status')return answer({[late.id]:arrived?{status:'running',jobId:JOB}:'missing',[refused.id]:'missing'})
    if(r.url==='/jobs')return Response.json({error:'busy',reason:'실행 중'},{status:409})
  }})
  await ui.shows(late.id,'미접수')
  arrived=true
  await ui.resend(late.id).onclick()
  assert.equal(ui.jobs().length,0)
  assert.equal(ui.label(late.id),'실행 중')
  await ui.resend(refused.id).onclick()
  assert.equal(ui.jobs().length,1)
  assert.equal(ui.el('#error').textContent,'실행 중')
  assert.equal(ui.label(refused.id),'미접수')
  assert.equal(ui.resend(refused.id).disabled,false)
  assert.deepEqual(ui.stored()[1].body,refused.body)
})

test('처음 보낸 요청이 거절되면 기록을 남기지 않고, 서버 오류면 남긴다',async t=>{
  let status=400
  const ui=await boot(t,{onRequest:r=>r.url==='/jobs'?Response.json({},{status}):undefined})
  await ui.send('거절되는 요청')
  assert.deepEqual(ui.stored(),[])
  assert.equal(ui.el('#requestBanner').hidden,true)
  status=502
  await ui.send('서버 오류 요청')
  const [row]=ui.stored()
  assert.equal(row.body.prompt,'서버 오류 요청')
  await ui.shows(row.id,'미접수')
})

test('같은 내용을 새로 입력해 접수되면 답을 받지 못한 이전 요청은 정리한다',async t=>{
  const ui=await boot(t,{onRequest:r=>r.url==='/jobs'&&ui?.first?Response.json({},{status:401}):undefined})
  ui.first=true
  await ui.send('같은 요청')
  await ui.until(()=>!ui.el('#login').hidden,'로그인 화면 없음')
  const [old]=ui.stored()
  assert.equal(old.body.prompt,'같은 요청')
  ui.first=false
  ui.el('#unlock input').value=KEY
  await ui.el('#unlock').onsubmit({preventDefault(){}})
  await ui.shows(old.id,'미접수')
  await ui.send('같은 요청')
  assert.notEqual(ui.jobs()[1].body.requestId,old.id)
  assert.deepEqual(ui.stored().map(r=>r.id),[ui.jobs()[1].body.requestId])
})

test('원본을 복원할 수 없으면 다시 입력하도록 안내하고, 조회 전용이면 다시 보내기를 숨긴다',async t=>{
  const {body,...file}=lost('첨부한 요청')
  await t.test('첨부 요청',async st=>{
    const ui=await boot(st,{saved:[file]})
    await ui.shows(file.id,'미접수')
    assert.equal(ui.resend(file.id).hidden,true)
    assert.equal(ui.row(file.id).querySelector('.request-note').textContent,'원래 요청을 모두 복원할 수 없습니다. 내용을 다시 입력하고 첨부 파일도 다시 추가해 보내 주세요.')
  })
  await t.test('조회 전용',async st=>{
    const row=lost('조회 전용 요청'),{grant,...state}=baseState()
    const ui=await boot(st,{state,saved:[row]})
    await ui.shows(row.id,'미접수')
    assert.equal(ui.resend(row.id).hidden,true)
  })
})

test('새 문구는 모두 영어로 표시되고 요약 원문은 번역하지 않는다',async t=>{
  const statuses=['accepted','approval','waiting','running','done','failed','cancelled','missing']
  const saved=statuses.map(()=>lost('완료'))
  delete saved[7].body
  const broken=lost('완료')
  const ui=await boot(t,{lang:'en',saved:[...saved,broken],onRequest:r=>r.url==='/request-status'
    ?answer(Object.fromEntries(saved.map((row,i)=>[row.id,statuses[i]]))):undefined})
  await ui.shows(saved[0].id,'Received')
  assert.deepEqual([...saved,broken].map(r=>ui.label(r.id)),
    ['Received','Awaiting approval','Waiting','Running','Done','Failed','Cancelled','Not received','Unable to check'])
  for(const row of saved)assert.equal(ui.row(row.id).querySelector('.request-summary').textContent,'완료')
  for(const node of ui.el('#requestBanner').querySelectorAll('.request-summary'))node.remove()
  assert.doesNotMatch(ui.el('#requestBanner').outerHTML,/[가-힣]/)
  assert.doesNotMatch(ui.el('#requestLogin').textContent,/[가-힣]/)
  assert.equal(ui.resend(saved[0].id).textContent,'Send again')
  for(const text of ['전송 중','접수 확인 중','내용 없는 요청'])assert.doesNotMatch(translate(text),/[가-힣]/)
})

test('좁은 화면에서는 한 줄로 말줄임하고 버튼은 44px 이상이며 넓은 화면은 그대로다',()=>{
  const start=CSS.search(/@media\(max-width:760px\)\{\s*#requestBanner/)
  const wide=CSS.slice(0,start),narrow=CSS.slice(start,CSS.indexOf('\n}\n',start))
  assert.match(wide,/#requestList li\{[^}]*flex-wrap:wrap/)
  assert.match(wide,/#requestList \.request-summary\{[^}]*overflow-wrap:anywhere/)
  assert.match(wide,/#requestBanner #requestFold\{display:none\}/)
  assert.doesNotMatch(wide,/data-folded/)
  assert.match(narrow,/#requestBanner:not\(\[hidden\]\)\{flex-wrap:nowrap/)
  assert.match(narrow,/#requestBanner button\{min-width:44px;min-height:44px\}/)
  assert.match(narrow,/#requestList\{display:flex;[^}]*overflow-x:auto/)
  assert.match(narrow,/#requestList li\{[^}]*flex-wrap:nowrap/)
  assert.match(narrow,/\.request-summary\{[^}]*white-space:nowrap;text-overflow:ellipsis/)
  assert.match(narrow,/#requestBanner:not\(\[data-open\]\) :is\(#requestList li\[data-folded\],#clearRequests\)[^{]*\{display:none\}/)
})

test('완료된 요청은 칩으로 접고 갱신해도 펼침 상태를 지키며 비면 띠를 숨긴다',async t=>{
  for(const lang of ['ko','en'])await t.test(lang,async st=>{
    const rows=['running','done','failed'].map(name=>received(name,{jobId:randomUUID()}))
    const [running,done,failed]=rows
    const states=['running','done','failed']
    const ui=await boot(st,{lang,saved:rows,onRequest:r=>r.url==='/request-status'
      ?answer(Object.fromEntries(rows.map((row,i)=>[row.id,{status:states[i],jobId:row.jobId}]))):undefined})
    await ui.shows(done.id,lang==='ko'?'완료':'Done')
    const banner=ui.el('#requestBanner'),fold=ui.el('#requestFold')
    const folded=()=>rows.filter(row=>ui.row(row.id)?.hasAttribute('data-folded')).map(row=>row.id)
    assert.equal(fold.tagName,'BUTTON')
    assert.equal(fold.getAttribute('aria-controls'),'requestList')
    assert.equal(fold.getAttribute('aria-expanded'),'false')
    assert.equal(fold.textContent,lang==='ko'?'1개 완료':'1 done')
    assert.deepEqual(folded(),[done.id])

    fold.focus()
    fold.click()
    assert.equal(fold.getAttribute('aria-expanded'),'true')
    assert(banner.hasAttribute('data-open'))
    states[0]='cancelled'
    ui.online()
    await ui.until(()=>folded().length===2,'갱신 안 됨')
    assert.equal(fold.textContent,lang==='ko'?'2개 종료':'2 ended')
    assert(banner.hasAttribute('data-open'))
    assert.equal(ui.window.document.activeElement,fold)
    assert(!banner.hasAttribute('data-idle'))

    ui.row(failed.id).querySelector('.request-close').click()
    assert(banner.hasAttribute('data-idle'))
    fold.click()
    assert(!banner.hasAttribute('data-open'))
    assert.equal(banner.hidden,false)
    fold.click()
    for(const row of [running,done])ui.row(row.id).querySelector('.request-close').click()
    assert.equal(fold.hidden,true)
    assert(!banner.hasAttribute('data-open'))
    assert.equal(banner.hidden,true)
  })
})

test('요청 시각은 오늘이면 HH:mm, 다른 날이면 MM/DD다',async t=>{
  const today=new Date(),old=new Date(today.getFullYear()-1,2,5,9,7)
  today.setHours(0,4,0,0)
  const rows=[received('오늘',{at:+today}),received('예전',{at:+old})]
  const ui=await boot(t,{saved:rows,onRequest:r=>r.url==='/request-status'?answer(Object.fromEntries(rows.map(r=>[r.id,'running']))):undefined})
  await ui.shows(rows[0].id,'실행 중')
  const time=row=>ui.row(row.id).querySelector('.request-time')
  assert.deepEqual(rows.map(row=>time(row).textContent),['00:04','03/05'])
  assert.equal(time(rows[1]).title,old.toLocaleString('ko'))
})
