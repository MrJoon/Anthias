import {test} from 'node:test'
import assert from 'node:assert/strict'
import {usageLine,compactTokens} from './public/conversation.js'
import {quotaChange} from './quota.js'
test('한도 소진량은 참여한 모델만 표시하고 리셋과 미측정은 토큰으로 대체한다',()=>{
 const steps=[{name:'Codex'},{name:'Gemini',usage:{input:1000,output:300}},{name:'Gemini',usage:{input:120,output:45}}]
 const quotaUsed=quotaChange({Codex:{five:82.4},Gemini:{five:30}},{Codex:{five:82.1},Gemini:{five:100}},steps)
 assert.deepEqual(quotaUsed,{Codex:0.3})
 assert.equal(usageLine({steps,quotaUsed}),'Codex ≈0.3%  /  Gemini 1.5k')
 assert.deepEqual(quotaChange({},{},steps),{})
})

import {JSDOM} from 'jsdom'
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
 await import('./public/app.js?conversation')
 await new Promise(r=>setImmediate(r))
 const el=s=>document.querySelector(s)
 assert(el('#intro').open)
 assert.equal(document.querySelectorAll('#intro li').length,4)
 el('#intro button').click()
 assert(el('#providers').open)
 assert(!el('#prefsPage').hidden)
 assert.equal(window.localStorage.getItem('anthias.intro.v1'),'done')
 el('#prefsPage h1 + button').click()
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
 el('#optionsBtn').click()
 assert.equal(el('#quickOptions').hidden,false)
 assert(el('#quickOptions #intentSwitch'))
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
 assert.equal(el('.question').textContent,'다른 질문')
 assert.equal(el('#session').value,'대화 1')
 assert.equal(el('#startWork').hidden,true)
 el('#workIntent').click()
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
 await import('./public/app.js?newthread')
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
