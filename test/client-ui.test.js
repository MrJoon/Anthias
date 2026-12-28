import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {translate} from '../public/language.js'
import {renderSummary,requestedFrom} from '../public/detail.js'

const HTML=readFileSync('public/index.html','utf8')
let bootSeq=0
const job=(extra={})=>({
  id:'j-'+Math.random().toString(16).slice(2),projectId:'p',session:'기본',prompt:'요청',status:'완료',mode:'Auto',
  date:Date.now(),steps:[{name:'Codex',role:'개발',status:'완료',text:'끝'}],...extra
})

async function boot(t,{lang='ko',jobs=[]}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const state={
    remote:false,projectId:'p',project:'demo',projects:[],preferred:{},stats:{},slack:{},mainChat:null,
    available:['Codex'],order:['Codex'],quota:{},
    providers:[{name:'Codex',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true}],
    jobs
  }
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async()=>Response.json(state)
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,value] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(10)
    for(const [k,d] of old)d?Object.defineProperty(globalThis,k,d):delete globalThis[k]
    window.close()
  })
  await import('../public/app.js?client-ui-'+(++bootSeq))
  const el=s=>window.document.querySelector(s)
  const until=async(ready,label)=>{
    for(let i=0;i<100&&!ready();i++)await delay(10)
    assert.ok(ready(),label)
  }
  await until(()=>el('#messages').children.length,'첫 화면')
  return {window,el,until,all:s=>[...window.document.querySelectorAll(s)].map(n=>n.textContent)}
}

test('요청 출처 배지는 한국어·영어에서 client를 보여 주고 예전 작업은 Orca 동기화를 유지한다',async t=>{
  const jobs=[
    job({id:'legacy',source:'orca',prompt:'예전'}),
    job({id:'cursor',source:'orca',client:{app:'Cursor',agent:'Cursor Agent'},prompt:'커서'}),
    job({id:'term',source:'orca',client:{app:'Terminal',agent:'Codex'},prompt:'터미널'})
  ]
  const ko=await boot(t,{lang:'ko',jobs})
  assert.deepEqual(ko.all('.sourceBadge').sort(),['Cursor · Cursor Agent','Orca 동기화','Terminal · Codex'].sort())
  ko.el('#sessionMemOpen').click()
  assert.match(ko.el('.session-memory-hint').textContent,/앱과 Orca·Cursor 같은 터미널 도구/)

  const en=await boot(t,{lang:'en',jobs})
  assert.deepEqual(en.all('.sourceBadge').sort(),['Cursor · Cursor Agent','Orca sync','Terminal · Codex'].sort())
  en.el('#sessionMemOpen').click()
  assert.equal(en.el('.session-memory-hint').textContent,translate('앱과 Orca·Cursor 같은 터미널 도구가 공유하는 압축 세션 기억입니다. 대화가 길어져도 고정 길이 요약으로 유지됩니다.'))
})

test('작업 상세는 요청한 곳을 한국어와 영어로 보여 준다',t=>{
  const {window}=new JSDOM('<!doctype html><html lang="ko"><body><div id="jobs"></div></body></html>')
  const saved={window:globalThis.window,document:globalThis.document}
  Object.assign(globalThis,{window,document:window.document})
  t.after(()=>{Object.assign(globalThis,saved);window.close()})
  const card=window.document.querySelector('#jobs')
  const current=job({source:'orca',client:{app:'Orca',agent:'Claude Code'}})
  renderSummary(card,current)
  assert.match(card.textContent,/요청한 곳 · Orca · Claude Code/)
  card.replaceChildren()
  document.documentElement.lang='en'
  renderSummary(card,current)
  assert.match(card.textContent,/Requested from · Orca · Claude Code/)
  card.replaceChildren()
  document.documentElement.lang='ko'
  renderSummary(card,job({source:'orca'}))
  assert.match(card.textContent,/요청한 곳 · Orca 동기화/)
  assert.equal(requestedFrom(job({source:'orca'})),'Orca 동기화')
})
