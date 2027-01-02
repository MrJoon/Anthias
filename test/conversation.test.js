import {test} from 'node:test'
import assert from 'node:assert/strict'
import {usageLine,compactTokens} from '../public/conversation.js'
import {quotaChange} from '../server/ai/quota.js'
test('한도 소진량은 참여한 모델만 표시하고 리셋과 미측정은 토큰으로 대체한다',()=>{
 const steps=[{name:'Codex'},{name:'Gemini',usage:{input:1000,output:300}},{name:'Gemini',usage:{input:120,output:45}}]
 const quotaUsed=quotaChange({Codex:{five:82.4},Gemini:{five:30}},{Codex:{five:82.1},Gemini:{five:100}},steps)
 assert.deepEqual(quotaUsed,{Codex:0.3})
 assert.equal(usageLine({steps,quotaUsed}),'Codex ≈0.3%  /  Gemini 1.5k')
 assert.deepEqual(quotaChange({},{},steps),{})
})

import {JSDOM} from 'jsdom'
import {translate} from '../public/language.js'
import {readFileSync} from 'node:fs'
test('채팅 첫 화면, 단일 요청 상세, 대시보드 및 대화 전환',async t=>{
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 const jobs=['첫 질문','다른 질문'].map((prompt,i)=>({
   prompt,id:String(i),status:'완료',mode:'Auto',date:10-i,session:'대화 '+i,
   steps:[{name:'Codex',role:'개발',status:'완료',text:'**답변** '+i}]
 }))
 const state={jobs,available:['Codex'],order:['Codex'],quota:{},projectId:'p',project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{},mainChat:{name:'Codex',effort:'auto'}}
 const saved={}
 for(const [key,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch:async()=>Response.json(state)})){
   saved[key]=globalThis[key];globalThis[key]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 window.HTMLDialogElement.prototype.close=function(){this.open=false}
 state.providers=['Codex','Gemini','Claude','Grok'].map(name=>({name,ready:name==='Codex',status:name==='Codex'?'사용 가능':'확인 필요'}))
 await import('../public/app.js?conversation')
 await new Promise(r=>setImmediate(r))
 const el=s=>document.querySelector(s)
 assert(el('#intro').open)
 assert.equal(document.querySelectorAll('#intro li').length,4)
 el('#intro .guide-language').click()
 assert.equal(el('#introTitle').textContent,'Connect an AI tool')
 assert.match(el('#intro').textContent,/Ready/)
 el('#intro .primary').click()
 assert.equal(el('#introTitle').textContent,'Choose a project')
 el('#intro .primary').click()
 assert.match(el('#intro blockquote').textContent,/Explain/)
 el('#intro .guide-language').click()
 assert.match(el('#intro blockquote').textContent,/프로젝트/)
 el('#intro button.light').click()
 el('#intro button.light').click()
 el('#intro button').click()
 assert.equal(el('#providers').hidden,false)
 assert.equal(el('#aiMore').open,false)
 const form=el('#pcForm')
 form.elements.pcName.value='테스트 PC'
 for(const url of ['http://example.org','https://example.org/?key=secret','https://user@example.org','https://example.org/#token']){
   form.elements.pcUrl.value=url
   form.requestSubmit()
   assert(!el('#pcList a'))
 }
 form.elements.pcUrl.value='https://example.org/'
 form.requestSubmit()
 assert.equal(el('#pcList a').href,'https://example.org/')
 assert.equal(el('#pcList a').rel,'noopener noreferrer')
 el('#pcList button').click()
 assert.equal(window.localStorage.getItem('anthias.pcs.v1'),'[]')
 assert(!el('#prefsPage').hidden)
 assert.equal(window.localStorage.getItem('anthias.intro.v1'),'done')
 el('#prefsGroupDisplay #reopenIntro').click()
 assert(el('#intro').open)
 el('#intro .primary').click()
 assert(el('#intro select'))
 el('#intro .primary').click()
 assert.match(el('#intro blockquote').textContent,/프로젝트/)
 el('#intro button:last-child').click()
 el('[data-screen=chat]').click()
 assert(!el('#intro').open)
 assert(el('#dashPage').hidden)
 assert(el('#detailPage').hidden)
 assert.equal(el('#messages strong').textContent,'답변')
 assert.equal(el('.question').textContent,'첫 질문')
 el('#activeModel').click()
 assert.equal(el('#quickOptions').hidden,false)
 assert(el('#quickOptions #continueChoice'))
 el('.option-title button').click()
 assert(el('#quickOptions').hidden)
 el('#menuToggle').click()
 assert(el('#surface').inert)
 el('#dismissLibrary').click()
 assert(!el('#surface').inert)
 el('.openDetails').click()
 assert(!el('#detailPage').hidden)
 assert.equal(document.querySelectorAll('#jobs article:not([hidden])').length,1)
 el('#goBack').click()
 el('[data-screen=dash]').click()
 assert.equal(el('#dashPage').hidden,false)
 el('#threadList button:last-child').click()
 assert.deepEqual([...document.querySelectorAll('#threadList button')].map(b=>b.dataset.name),['대화 0','대화 1'])
 assert.equal(el('.question').textContent,'다른 질문')
 assert.equal(el('#session').value,'대화 1')
 assert.equal(el('#startWork').hidden,true)
 el('#compose textarea').value='버튼을 고쳐 줘'
 el('#compose textarea').dispatchEvent(new window.Event('input'))
 assert.equal(el('#startWork').hidden,false)
})

test('모델별 사용량은 합산 후 축약하고 한도 변화가 있을 때 두 단위를 함께 표시한다',()=>{
  const steps=[{name:'Gemini',usage:{input:30000,output:1000}},{name:'Gemini',usage:{input:1400,output:65}}]
  assert.equal(usageLine({steps,quotaUsed:{Gemini:0.6}}),'Gemini ≈0.6% · 32k')
  assert.equal(usageLine({steps}),'Gemini 32k')
  assert.deepEqual([999,1000,32465,999998,2600000].map(compactTokens),['999','1k','32k','1M','2.6M'])
})

test('새 대화는 이름 입력 없이 열리고 첫 요청을 제목으로 사용한다',async t=>{
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 const state={jobs:[{id:'a',session:'새 대화 · 123',status:'완료',steps:[],date:1,prompt:'파일 확인'}],remote:false,available:['Codex'],order:['Codex'],quota:{},projectId:'p',project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{}}
 const saved={}
 for(const [key,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch:async()=>Response.json(state)})){
   saved[key]=globalThis[key];globalThis[key]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 await import('../public/app.js?newthread')
 await new Promise(r=>setImmediate(r))
 const el=s=>document.querySelector(s)
 assert.equal(el('#pageName').textContent,'파일 확인')
 el('#fresh').click()
 assert(el('.welcome'))
 el('.prompts button').click()
 assert.match(el('#compose textarea').value,/구조/)
 el('#searchThread').value='파일'
 el('#searchThread').dispatchEvent(new window.Event('input'))
 assert.equal(document.querySelectorAll('#threadList button:not([hidden])').length,1)
})

test('채팅 옵션에서 기본 LLM을 로컬·원격 모두 전환할 수 있고 잔여 부족 시 원클릭 전환을 제공한다',async t=>{
 const requests=[]
 const state={
   jobs:[],remote:false,available:['Codex','Gemini'],order:['Gemini'],
   quota:{Codex:{five:6,week:62},Gemini:{five:98,week:83}},
   projectId:'p',project:'test',projects:[],
   providers:[
     {name:'Codex',installed:true,enabled:true,ready:true,status:'사용 가능'},
     {name:'Gemini',installed:true,enabled:true,ready:true,status:'사용 가능'}
   ],
   preferred:{},stats:{},slack:{},
   mainChat:{name:'Codex',model:'',effort:'auto'}
 }
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 window.localStorage.setItem('anthias.intro.v1','done')
 const saved={}
 const fetch=async(url,init)=>{
   if(init?.method==='POST'){
     const body=JSON.parse(init.body)
     requests.push({url,body})
     if(url==='/main-chat')state.mainChat=body.name?{name:body.name,model:body.model||'',effort:body.effort||'auto'}:null
     return Response.json({})
   }
   return Response.json(state)
 }
 for(const [key,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch})){
   saved[key]=globalThis[key];globalThis[key]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 await import('../public/app.js?quickdefault')
 await new Promise(r=>setImmediate(r))
 const el=s=>document.querySelector(s)
 assert.match(el('#activeModel').textContent,/Codex \(6%\)/)
 assert(el('#activeModel').classList.contains('is-low'))
 el('#activeModel').click()
 assert.equal(el('#quickOptions').hidden,false)
 assert.equal(el('#quickDefaultLlm').hidden,false)
 assert.equal(el('#quickDefaultAlert').hidden,false)
 assert.match(el('#quickDefaultSwitch').textContent,/Gemini/)
 el('#quickDefaultSwitch').click()
 await new Promise(r=>setImmediate(r))
 assert.deepEqual(requests.at(-1),{url:'/main-chat',body:{name:'Gemini',model:'',effort:'auto'}})
 assert.match(el('#activeModel').textContent,/Gemini \(98%\)/)
 assert.equal(el('#quickDefaultAlert').hidden,true)
})

test('원격 웹에서도 설정과 채팅 옵션에서 기본 LLM을 바꾸고 요청에 반영한다',async t=>{
 const requests=[]
 const key='r'.repeat(32)
 const state={
   jobs:[],remote:true,creationMode:'ask',grant:{direct:true,expires:Date.now()+600000},
   available:['Codex','Gemini'],order:['Gemini'],
   quota:{Codex:{five:6,week:62},Gemini:{five:98,week:83}},
   projectId:'p',project:'test'
 }
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'https://anthias.example'})
 window.localStorage.setItem('anthias.intro.v1','done')
 window.sessionStorage.setItem('anthias.access',key)
 const saved={}
 const fetch=async(url,init)=>{
   if(init?.method==='POST'){
     requests.push({url,body:JSON.parse(init.body)})
     return Response.json({id:'j1',status:'실행 중'},{status:202})
   }
   return Response.json(state)
 }
 for(const [keyName,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch})){
   saved[keyName]=globalThis[keyName];globalThis[keyName]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 window.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
 await import('../public/app.js?remotedefault')
 await new Promise(r=>setImmediate(r))
 const el=s=>document.querySelector(s)
 el('[data-screen=prefs]').click()
 assert.equal(el('#modelSection').hidden,false)
 assert.equal(el('#remoteDefaultLlm').hidden,false)
 assert.equal(el('[data-screen=tools]').hidden,false)
 el('[data-screen=tools]').click()
 assert(!el('#toolsPage').hidden)
 assert(el('#projects').hidden)
 el('#projectManager button').click()
 el('.manage-box input').value='첫 프로젝트'
 await el('.manage-box button.primary').onclick()
 assert.deepEqual(requests.at(-1),{url:'/project-create',body:{projectId:'p',name:'첫 프로젝트'}})
 assert.equal(el('#conductor').hidden,true)
 el('[data-screen=chat]').click()
 el('#activeModel').click()
 assert.equal(el('#quickDefaultProvider'),null)
 el('#quickDefaultLink').click()
 assert.equal(el('#prefsPage').hidden,false)
 el('#cd-remote-provider').value='Gemini'
 el('#cd-remote-provider').dispatchEvent(new window.Event('change',{bubbles:true}))
 el('[data-screen=chat]').click()
 assert.match(el('#activeModel').textContent,/자동 · Gemini\(98%\)/)
 el('#compose textarea').value='프로젝트 구조 설명해 줘'
 await el('#compose').onsubmit({preventDefault(){}})
 assert.equal(requests.at(-1).url,'/jobs')
 assert.equal(requests.at(-1).body.defaultLlm,'Gemini')
 el('[data-screen=prefs]').click()
 assert.equal(el('#tunnelPanel').hidden,true)
 assert.equal(el('#pcFillCurrent').hidden,false)
 el('#pcFillCurrent').click()
 assert.equal(el('#pcForm').elements.pcUrl.value,'https://anthias.example')
 el('#pcForm').onsubmit({preventDefault(){}})
 assert.match(el('#pcList').textContent,/현재 접속 중/)
 assert(el('#pcList button[aria-label*="연결 끊기"]'))
})

test('로컬 설정에서 선택형 Cloudflare 임시 터널 상태를 표시하고 제어한다',async t=>{
 const requests=[]
 const state={
   jobs:[],remote:false,available:['Gemini'],order:['Gemini'],quota:{},
   projectId:'p',project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{},
   tunnel:{installed:true,state:'stopped',url:'',target:'http://127.0.0.1:4318',error:''}
 }
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 window.localStorage.setItem('anthias.intro.v1','done')
 const saved={}
 const fetch=async(url,init)=>{
   if(init?.method==='POST'){
     const body=JSON.parse(init.body)
     requests.push({url,body})
     if(url==='/tunnel'&&body.action==='start'){
       state.tunnel={installed:true,state:'running',url:'https://demo-pc.trycloudflare.com',target:'http://127.0.0.1:4318',error:''}
     }
     return Response.json({tunnel:state.tunnel})
   }
   return Response.json(state)
 }
 for(const [keyName,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch})){
   saved[keyName]=globalThis[keyName];globalThis[keyName]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 await import('../public/app.js?tunnelui')
 await new Promise(r=>setImmediate(r))
 const el=s=>document.querySelector(s)
 assert.equal(el('#tunnelPanel').hidden,false)
 assert.equal(el('#tunnelActive').hidden,true)
 assert.equal(el('#startTunnel').hidden,false)
 el('#startTunnel').click()
 await new Promise(r=>setImmediate(r))
 await new Promise(r=>setImmediate(r))
 assert.deepEqual(requests.at(-1),{url:'/tunnel',body:{action:'start'}})
 assert.equal(el('#tunnelActive').hidden,false)
 assert.equal(el('#tunnelUrl').textContent,'https://demo-pc.trycloudflare.com')
 assert.equal(el('#stopTunnel').hidden,false)
})

test('cloudflared가 없으면 확인을 받은 뒤에만 설치하고 진행과 실패를 표시한다',async t=>{
 const requests=[],questions=[]
 const missing={installed:false,installable:true,installing:false,guide:'직접 설치하려면 터미널에서 winget install --id Cloudflare.cloudflared를 실행한 뒤 다시 확인하세요.',state:'stopped',url:'',target:'http://127.0.0.1:4318',error:''}
 const state={
   jobs:[],remote:false,available:['Gemini'],order:['Gemini'],quota:{},
   projectId:'p',project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{},tunnel:missing
 }
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 window.localStorage.setItem('anthias.intro.v1','done')
 const saved={}
 let agree=false,answer
 const fetch=async(url,init)=>{
   if(init?.method!=='POST')return Response.json(state)
   if(url!=='/tunnel')return Response.json({})
   requests.push(JSON.parse(init.body).action)
   return answer()
 }
 const confirm=text=>{questions.push(text);return agree}
 for(const [keyName,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch,confirm})){
   saved[keyName]=globalThis[keyName];globalThis[keyName]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 await import('../public/app.js?tunnelinstall')
 const settle=async()=>{for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r))}
 await settle()
 const el=s=>document.querySelector(s),start=el('#startTunnel')
 assert.deepEqual([start.textContent,start.disabled],['설치하고 켜기',false])
 assert.match(el('#tunnelStatus').textContent,/cloudflared가 필요합니다/)
 start.click()
 await settle()
 assert.deepEqual(requests,[])
 for(const part of ['cloudflared','Cloudflare의 무료 연결 프로그램','Cloudflare 공식 GitHub','~/.anthias'])assert.ok(questions[0].includes(part),part)
 for(const line of questions[0].split('\n'))assert.doesNotMatch(translate(line),/[가-힣]/)

 agree=true
 let finish
 answer=()=>new Promise(resolve=>{finish=resolve})
 start.click()
 await settle()
 assert.deepEqual(requests,['install'])
 assert.deepEqual([start.disabled,el('#stopTunnel').hidden],[true,false])
 assert.match(el('#tunnelResult').textContent,/설치하는 중/)
 const error='cloudflared 파일이 너무 커서 설치하지 않았습니다. '+missing.guide
 state.tunnel={...missing,state:'error',error}
 finish(Response.json({tunnel:state.tunnel},{status:422}))
 await settle()
 assert.equal(el('#tunnelResult').textContent,error)
 assert.equal(start.disabled,false)

 // A long download is answered early, and the status line goes on.
 state.tunnel={...missing,installing:true}
 answer=()=>Response.json({tunnel:state.tunnel},{status:202})
 start.click()
 await settle()
 assert.equal(el('#tunnelResult').textContent,'')
 assert.equal(el('#tunnelStatus').textContent,'cloudflared를 내려받아 설치하는 중…')
 assert.deepEqual([start.disabled,el('#stopTunnel').hidden],[true,false])

 state.tunnel={...missing,installed:true,state:'running',url:'https://demo-pc.trycloudflare.com'}
 answer=()=>Response.json({tunnel:{...state.tunnel,state:'stopped'}})
 el('#stopTunnel').click()
 await settle()
 assert.deepEqual([start.hidden,start.textContent,el('#tunnelActive').hidden],[true,'외부 접속 켜기',false])

 state.tunnel={...missing,installable:false}
 el('#checkTunnel').click()
 await settle()
 assert.deepEqual([start.disabled,el('#tunnelStatus').textContent],[true,missing.guide])
})

test('웹훅 테스트와 저장 요청은 누른 시점의 화면 언어를 함께 보낸다',async t=>{
 const requests=[]
 const state={
   jobs:[],remote:false,available:['Gemini'],order:['Gemini'],quota:{},
   projectId:'p',project:'test',projects:[],providers:[],preferred:{},stats:{},
   slack:{registered:false,alerts:false,mode:'off',sessions:0}
 }
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 window.localStorage.setItem('anthias.intro.v1','done')
 const saved={}
 const fetch=async(url,init)=>{
   if(init?.method==='POST')requests.push({url,body:JSON.parse(init.body)})
   return Response.json(state)
 }
 for(const [keyName,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch})){
   saved[keyName]=globalThis[keyName];globalThis[keyName]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 await import('../public/app.js?webhook-language')
 const settle=async()=>{for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r))}
 await settle()
 const el=s=>document.querySelector(s)
 for(const [button,action,language] of [['#testSlack','test','ko'],['#saveSlack','save','en']]){
   document.documentElement.lang=language
   el('#slackMode').value='off'
   el(button).click()
   await settle()
   // A first save is followed by a request that turns job alerts on, in the same language.
   const sent=requests.find(r=>r.url==='/slack'&&r.body.action===action)
   assert.ok(sent)
   for(const r of requests.slice(requests.indexOf(sent)))assert.equal(r.body.language,language)
   assert.equal(sent.body.language,language)
 }
})

test('Grok 요금제 meter 작업이 렌더링을 깨뜨리지 않고 designChip이 입력창에 유지된다',async t=>{
 const state={
   jobs:[{
     id:'g1',prompt:'요약',status:'완료',mode:'Grok',date:100,session:'기본',
     steps:[{name:'Grok',role:'개발',status:'완료',text:'완료'}],
     meter:{used:['Grok'],rows:{Grok:{plan:{start:90,end:88,delta:2}}}}
   }],
   remote:false,available:['Grok'],order:['Grok'],quota:{},
   projectId:'p',project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{},
   mainChat:{name:'Grok',model:'',effort:'auto'}
 }
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 window.localStorage.setItem('anthias.intro.v1','done')
 const saved={}
 for(const [keyName,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch:async()=>Response.json(state)})){
   saved[keyName]=globalThis[keyName];globalThis[keyName]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 await import('../public/app.js?grokmeter')
 await new Promise(r=>setImmediate(r))
 const el=s=>document.querySelector(s)
 assert.equal(el('#connection').textContent,'● 연결됨')
 assert.match(el('#jobs').textContent,/Grok · 요금제 90% → 88%/)
 assert.equal(el('#designChip').parentElement,el('#compose'))
})

test('보완 필요·미검증 표시는 대화·최근 작업·상세·알림에 일관되고 기존 완료 분기를 유지한다',async t=>{
 const notices=[]
 class MockNotification{
   static permission='granted'
   constructor(title,options){notices.push({title,options})}
 }
 const state={
   jobs:[{
     id:'j1',prompt:'보완 확인',status:'실행 중',mode:'Review',date:100,session:'기본',baseCommit:'abc1234',
     steps:[{name:'Codex',role:'개발',status:'실행 중'}]
   }],
   remote:false,available:['Codex'],order:['Codex'],quota:{},
   projectId:'p',project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{}
 }
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 window.localStorage.setItem('anthias.intro.v1','done')
 window.localStorage.setItem('alerts','yes')
 window.Notification=MockNotification
 window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 window.HTMLDialogElement.prototype.close=function(){this.open=false}
 const saved={}
 const fetch=async url=>{
   if(url==='/diff/j1')return Response.json({hash:'h1',diff:'diff --git a/a.js b/a.js\n+1',target:{branch:'main'}})
   return Response.json(state)
 }
 for(const [keyName,value] of Object.entries({window,document:window.document,Option:window.Option,Notification:MockNotification,setInterval:()=>0,fetch})){
   saved[keyName]=globalThis[keyName];globalThis[keyName]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 await import('../public/app.js?statusconsistency')
 await new Promise(r=>setImmediate(r))
 const el=s=>document.querySelector(s)

 state.jobs=[{
   id:'j1',prompt:'보완 확인',status:'완료',mode:'Review',date:100,session:'기본',baseCommit:'abc1234',
   steps:[{name:'Codex',role:'개발',status:'완료',text:'수정 완료'}],
   quality:{evidence:{verdicts:[{status:'미충족',item:'항목',reason:'사유'}]}},
   validation:{ok:true,unverified:true}
 }]
 window.dispatchEvent(new window.Event('online'))
 await new Promise(r=>setImmediate(r))
 await new Promise(r=>setImmediate(r))

 assert.equal(el('#messages .author').hidden,false)
 assert.equal(el('#messages .author .phase').textContent,'보완 필요')
 assert.equal(el('#signal h2').textContent,'최근 작업 · 보완 필요')
 assert.equal(el('#timeline li:last-child span').textContent,'보완 필요')
 assert.equal(el('#timeline li:last-child').className,'warn')
 assert.equal(el('#jobs .detail-status').textContent,'보완 필요')
 assert(el('#jobs .detail-status').classList.contains('is-warn'))
 assert.equal(notices.at(-1).title,'Anthias · 보완 필요')

 const diffBtn=[...document.querySelectorAll('#jobs button')].find(b=>b.textContent==='바뀐 코드 보기')
 assert(diffBtn)
 await diffBtn.onclick()
 assert.equal(el('#apply').hidden,false)

 state.jobs=[{
   id:'j2',prompt:'미검증 확인',status:'실행 중',mode:'Auto',date:200,session:'기본',
   steps:[{name:'Codex',role:'개발',status:'실행 중'}]
 }]
 window.dispatchEvent(new window.Event('online'))
 await new Promise(r=>setImmediate(r))
 await new Promise(r=>setImmediate(r))

 state.jobs=[{
   id:'j2',prompt:'미검증 확인',status:'완료',mode:'Auto',date:200,session:'기본',
   steps:[{name:'Codex',role:'개발',status:'완료',text:'완료'}],
   validation:{ok:true,unverified:true}
 }]
 window.dispatchEvent(new window.Event('online'))
 await new Promise(r=>setImmediate(r))
 await new Promise(r=>setImmediate(r))

 assert.equal(el('#messages .author .phase').textContent,'미검증')
 assert.equal(el('#signal h2').textContent,'최근 작업 · 미검증')
 assert.equal(el('#jobs .detail-status').textContent,'미검증')
 assert(el('#jobs .detail-status').classList.contains('is-warn'))
 assert.equal(notices.at(-1).title,'Anthias · 미검증')
})

test('승인 대기 상세는 승인 안내를 표시하고 다른 작업 실행 중에는 비활성 사유를 노출한다',async t=>{
 const state={
   jobs:[
     {id:'run1',prompt:'실행 중 작업',status:'실행 중',mode:'Auto',date:200,session:'기본',steps:[{name:'Codex',role:'개발',status:'실행 중'}]},
     {id:'wait1',prompt:'승인 요청',status:'승인 대기',mode:'Auto',date:100,session:'기본',steps:[]}
   ],
   remote:false,available:['Codex'],order:['Codex'],quota:{},
   projectId:'p',project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{}
 }
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 window.localStorage.setItem('anthias.intro.v1','done')
 const saved={}
 for(const [keyName,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch:async()=>Response.json(state)})){
   saved[keyName]=globalThis[keyName];globalThis[keyName]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 await import('../public/app.js?approvalguide')
 await new Promise(r=>setImmediate(r))

 const waitCard=document.querySelectorAll('#jobs article')[1]
 const approveBtn=[...waitCard.querySelectorAll('.actions button')].find(b=>b.textContent==='승인 및 실행')
 assert.equal(approveBtn.disabled,true)
 assert.equal(approveBtn.getAttribute('aria-describedby'),'approve-reason-wait1')
 assert.match(waitCard.textContent,/승인하면 별도 작업 복사본에서 AI가 실행합니다\. 원본 코드는 변경 비교 후 직접 반영할 때만 바뀝니다\./)
 assert.equal(waitCard.querySelector('#approve-reason-wait1').textContent,'이 대화의 앞 작업이 실행 중이라 끝난 뒤 승인할 수 있습니다.')

 state.jobs[0]={...state.jobs[0],status:'완료',steps:[{name:'Codex',role:'개발',status:'완료',text:'완료'}]}
 window.dispatchEvent(new window.Event('online'))
 await new Promise(r=>setImmediate(r))
 await new Promise(r=>setImmediate(r))

 const waitCardAfter=document.querySelectorAll('#jobs article')[1]
 const approveBtnAfter=[...waitCardAfter.querySelectorAll('.actions button')].find(b=>b.textContent==='승인 및 실행')
 assert.equal(approveBtnAfter.disabled,false)
 assert.equal(approveBtnAfter.getAttribute('aria-describedby'),null)
 assert.match(waitCardAfter.textContent,/승인하면 별도 작업 복사본에서 AI가 실행합니다\. 원본 코드는 변경 비교 후 직접 반영할 때만 바뀝니다\./)
 assert.equal(waitCardAfter.querySelector('.detail-reason'),null)
})

test('전송 중 대화를 바꿔도 처음 고른 대화로만 전송되고 바꾼 대화의 초안은 유지된다',async t=>{
 const requests=[]
 const uploadStarted=Promise.withResolvers()
 const uploadGate=Promise.withResolvers()
 const state={
   jobs:[
     {id:'a1',prompt:'A 이전 질문',status:'완료',mode:'Auto',date:200,session:'대화 A',steps:[{name:'Codex',role:'개발',status:'완료',text:'A 답변'}]},
     {id:'b1',prompt:'B 이전 질문',status:'완료',mode:'Auto',date:100,session:'대화 B',steps:[{name:'Codex',role:'개발',status:'완료',text:'B 답변'}]}
   ],
   remote:false,available:['Codex'],order:['Codex'],quota:{},
   projectId:'p-submit-switch',project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{}
 }
 const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
 window.localStorage.setItem('anthias.intro.v1','done')
 const saved={}
 const fetch=async(url,init)=>{
   if(init?.method==='POST'){
     const body=JSON.parse(init.body)
     requests.push({url,body})
     if(url==='/upload'){
       uploadStarted.resolve()
       return uploadGate.promise
     }
     return Response.json({id:'j-new',status:'실행 중'},{status:202})
   }
   return Response.json(state)
 }
 for(const [keyName,value] of Object.entries({window,document:window.document,Option:window.Option,setInterval:()=>0,fetch})){
   saved[keyName]=globalThis[keyName];globalThis[keyName]=value
 }
 t.after(()=>{Object.assign(globalThis,saved);window.close()})
 await import('../public/app.js?submit-switch')
 await new Promise(r=>setImmediate(r))

 const el=s=>document.querySelector(s)
 const ta=el('#compose textarea')
 assert.equal(el('#session').value,'대화 A')

 const pasteEvent=new window.Event('paste',{bubbles:true,cancelable:true})
 pasteEvent.clipboardData={
   files:[new window.File(['hello'],'a.txt',{type:'text/plain'})],
   getData:()=>''
 }
 ta.dispatchEvent(pasteEvent)
 await uploadStarted.promise

 ta.value='대화 A 요청'
 ta.dispatchEvent(new window.Event('input',{bubbles:true}))
 const submitDone=el('#compose').onsubmit({preventDefault(){}})

 const threadB=[...document.querySelectorAll('#threadList button')].find(b=>b.dataset.name==='대화 B')
 assert(threadB)
 threadB.click()
 assert.equal(el('#session').value,'대화 B')
 ta.value='대화 B 초안'
 ta.dispatchEvent(new window.Event('input',{bubbles:true}))

 uploadGate.resolve(Response.json({id:'att-a',name:'a.txt',size:5},{status:201}))
 await submitDone

 const jobReq=requests.find(r=>r.url==='/jobs')
 assert(jobReq)
 assert.equal(jobReq.body.session,'대화 A')
 assert.equal(jobReq.body.prompt,'대화 A 요청')
 assert.deepEqual(jobReq.body.attachments,['att-a'])
 assert.equal(el('#session').value,'대화 B')
 assert.equal(ta.value,'대화 B 초안')

 const threadA=[...document.querySelectorAll('#threadList button')].find(b=>b.dataset.name==='대화 A')
 threadA.click()
 assert.equal(ta.value,'')
 assert.equal(el('#attachTray').hidden,true)
})
