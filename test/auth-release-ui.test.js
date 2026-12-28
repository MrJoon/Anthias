import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'

const HTML=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
let seq=0

// The page polls on a timer in a browser. Here the timer never fires, so only the test result can update it.
async function boot(t,lang,state,onTest){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  window.confirm=()=>true
  const fetch=async(url,init={})=>init.method==='POST'&&url==='/providers'?onTest(JSON.parse(init.body)):Response.json(state)
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,
    sessionStorage:window.sessionStorage,MutationObserver:window.MutationObserver,setInterval:()=>0,fetch,confirm:window.confirm}
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,value] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value})
  const el=s=>window.document.querySelector(s)
  t.after(async()=>{
    if(el('#error')?.textContent)el('#error').click()
    await delay(10)
    for(const [k,d] of old)if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k]
    window.close()
  })
  await import('../public/app.js?auth-release-ui-'+(++seq))
  const until=async(check,label)=>{
    for(let i=0;i<100;i++){if(check())return;await delay(10)}
    assert.fail(label)
  }
  await until(()=>el('#connection').textContent.startsWith('●'),'화면 준비 실패')
  return {el,all:s=>[...window.document.querySelectorAll(s)],until}
}

const texts={
  ko:{test:'연결 검사',auth:/인증이 필요해 \d\d:\d\d까지 배정하지 않습니다/,limit:/한도 응답을 받아 \d\d:\d\d까지/,log:'Claude 인증 확인 · 일시정지 해제',held:/^Claude · 인증 만료/,error:/연결 검사에 실패했습니다/},
  en:{test:'Test connection',auth:/Sign-in required; assignment paused until \d\d:\d\d/,limit:/rate-limit response/,log:'Claude sign-in verified · pause lifted',held:/^Claude · /,error:/Connection test failed/}
}
for(const [lang,text] of Object.entries(texts))test('연결 검사 결과가 대시보드·연결 목록·작업 안내에 바로 반영된다 · '+lang,async t=>{
  const until=Date.now()+10*60000
  const provider=(name,canTest)=>({name,installed:true,enabled:true,ready:true,status:'사용 가능',canTest})
  const step={name:'Claude',role:'개발',status:'인증 필요',started:20,finished:30,text:'',events:[{at:20,message:'Claude 개발 시작'}]}
  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},depth:'standard',
    available:['Claude','Grok'],order:['Grok'],quota:{Claude:{five:80,week:80},Grok:{planRemaining:80}},
    paused:{Claude:{reason:'인증 필요',until},Grok:{reason:'한도 도달',until}},
    providers:[provider('Claude',true),provider('Grok',false)],
    jobs:[
      {id:'told',prompt:'a',mode:'Auto',session:'기본',status:'완료',date:200,steps:[{name:'Codex',role:'개발',status:'완료',text:'b'}],
        excluded:[{name:'Claude',reason:'auth',until,detail:'인증 실패로 일시정지'},{name:'Grok',reason:'paused',until,detail:'한도 도달로 일시정지'}]},
      {id:'stopped',prompt:'c',mode:'Claude',session:'기본',status:'중단',date:100,steps:[step]}
    ]
  }
  let pass=false
  const sent=[]
  const page=await boot(t,lang,state,body=>{
    sent.push(body)
    if(!pass)return Response.json({error:'failed'},{status:422})
    delete state.paused.Claude
    state.providers[0].canTest=false
    state.jobs[0].excluded.shift()
    step.events.push({at:40,message:'Claude 인증 확인 · 일시정지 해제'})
    return Response.json({ok:true})
  })
  const row=name=>page.all('#connections section').find(r=>r.textContent.includes(name))
  const meter=name=>page.el(`#meters [data-provider=${name}] .quota-pause`)?.textContent
  const button=()=>[...row('Claude').querySelectorAll('button')].find(b=>b.textContent===text.test)
  const held=()=>page.all('#jobs .held-line').map(n=>n.textContent)
  const paused=()=>{
    assert.match(meter('Claude'),text.auth)
    assert.match(row('Claude').querySelector('.quota-pause').textContent,text.auth)
    assert.ok(held().some(line=>text.held.test(line)))
  }
  await page.until(()=>row('Claude')&&meter('Claude'),'일시정지 표시 없음')
  paused()

  button().click()
  await page.until(()=>text.error.test(page.el('#error').textContent),'실패 안내 없음')
  paused()

  pass=true
  await page.until(()=>button()&&!button().disabled,'다시 검사할 수 없음')
  button().click()
  await page.until(()=>!meter('Claude'),'대시보드에 정지 표시가 남음')
  await page.until(()=>!held().some(line=>text.held.test(line)),'작업 안내가 남음')
  assert.equal(row('Claude').querySelector('.quota-pause'),null)
  assert.equal(button(),undefined)
  assert.deepEqual(sent,[{action:'test',name:'Claude'},{action:'test',name:'Claude'}])
  // The limit pause of the other AI stays, and the release is in the task's log.
  assert.match(meter('Grok'),text.limit)
  assert.match(row('Grok').querySelector('.quota-pause').textContent,text.limit)
  assert.equal(held().length,1)
  assert.ok(page.all('.detail-events p').some(p=>p.textContent.endsWith(text.log)))
})
