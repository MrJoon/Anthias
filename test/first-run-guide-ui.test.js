import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {
  FIRST_RUN_GUIDE_KEY,
  hasRecordedJobs,
  renderFirstRunGuide,
  shouldShowFirstRunGuide
} from '../public/conversation.js'

const HTML=readFileSync('public/index.html','utf8')
const CSS=readFileSync('public/conversation.css','utf8')
let bootSeq=0

function baseState(jobs=[],extra={}){
  return {
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},
    available:['Codex','Gemini'],order:['Codex','Gemini'],quota:{},depth:'standard',
    providers:[
      {name:'Codex',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:false},
      {name:'Gemini',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true}
    ],
    jobs,
    ...extra
  }
}

async function bootApp(t,{lang='ko',state,stored={},fetchImpl,brokenStorage=false,waitConnected=true}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  for(const [k,v] of Object.entries(stored))window.localStorage.setItem(k,v)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}

  if(brokenStorage){
    Object.defineProperty(window,'localStorage',{
      configurable:true,
      get(){throw new Error('storage blocked')}
    })
  }

  const fetch=fetchImpl||(async()=>Response.json(state))
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    sessionStorage:window.sessionStorage,MutationObserver:window.MutationObserver,
    setInterval:()=>0,fetch
  }
  if(!brokenStorage)bindings.localStorage=window.localStorage

  const old=[...new Set([...Object.keys(bindings),'localStorage'])].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,v] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v})
  if(brokenStorage){
    Object.defineProperty(globalThis,'localStorage',{
      configurable:true,
      get(){throw new Error('storage blocked')}
    })
  }
  t.after(async()=>{
    await delay(10)
    for(const [k,d] of old){
      if(d)Object.defineProperty(globalThis,k,d)
      else delete globalThis[k]
    }
    window.close()
  })

  const el=s=>window.document.querySelector(s)
  const all=s=>Array.from(window.document.querySelectorAll(s))
  await import('../public/app.js?first-run-guide-'+(++bootSeq))
  if(waitConnected){
    for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
    assert(el('#connection').textContent.startsWith('●'))
  }
  return {window,el,all}
}

test('작업 기록을 불러오기 전이나 기록이 1건 이상 있으면 첫 실행 안내를 표시하지 않고 0건일 때만 순서대로 표시한다',async t=>{
  assert.equal(hasRecordedJobs(null),null)
  assert.equal(hasRecordedJobs({}),null)
  assert.equal(hasRecordedJobs({jobs:undefined}),null)
  assert.equal(hasRecordedJobs({jobs:[]}),false)
  assert.equal(hasRecordedJobs({jobs:[{id:'j1'}]}),true)
  assert.equal(hasRecordedJobs({jobs:[],stats:{ui:{Codex:{n:2}}}}),true)
  assert.equal(hasRecordedJobs({jobs:[],allMetrics:{models:[{attempts:1}],periods:[]}}),true)

  const stateGate=Promise.withResolvers()
  const state=baseState([])
  const {window,el,all}=await bootApp(t,{
    state,
    // A response body can be read only once, so every poll gets its own.
    fetchImpl:()=>stateGate.promise.then(()=>Response.json(state)),
    waitConnected:false
  })

  // /state 응답 전(작업 기록 미수신)에는 0건으로 오인하지 않고 숨긴다.
  assert.equal(el('#firstRunGuide').hidden,true)

  stateGate.resolve()
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))

  const guide=el('#firstRunGuide')
  assert.equal(guide.hidden,false)
  assert.equal(guide.getAttribute('role'),'region')
  assert.equal(guide.getAttribute('aria-labelledby'),'firstRunTitle')

  const stepTitles=all('#firstRunGuide .first-run-steps li strong').map(n=>n.textContent)
  assert.deepEqual(stepTitles,['AI 연결','작업할 폴더 고르기','첫 요청 보내기'])
  assert.match(guide.textContent,/반영하거나 되돌리면.*배정 학습/)

  // 작업 기록이 생기면 다음 갱신에서 안내가 사라진다.
  state.jobs=[{id:'j1',prompt:'첫 작업',mode:'Auto',status:'완료',date:100,session:'기본',steps:[{name:'Codex',role:'개발',status:'완료',text:'완료'}]}]
  window.dispatchEvent(new window.Event('online'))
  await delay(30)
  assert.equal(guide.hidden,true)
})

test('첫 실행 안내를 닫으면 localStorage에 저장되어 새로 불러와도 다시 표시되지 않는다',async t=>{
  const first=await bootApp(t,{state:baseState([])})
  const guide=first.el('#firstRunGuide')
  const close=first.el('#dismissFirstRun')
  assert.equal(guide.hidden,false)
  assert.equal(close.tagName,'BUTTON')
  assert.equal(close.type,'button')
  assert.equal(close.getAttribute('aria-label'),'첫 실행 안내 닫기')

  // 키보드 포커스 상태에서 닫으면 안내가 숨고 입력창으로 포커스가 이동한다.
  close.focus()
  assert.equal(first.window.document.activeElement,close)
  close.click()
  assert.equal(guide.hidden,true)
  assert.equal(first.window.localStorage.getItem(FIRST_RUN_GUIDE_KEY),'done')
  assert.equal(first.window.document.activeElement,first.el('#compose textarea'))

  // 새로고침(새 JSDOM 문서)에서 같은 localStorage 값을 유지하면 다시 표시되지 않는다.
  const persisted={[FIRST_RUN_GUIDE_KEY]:first.window.localStorage.getItem(FIRST_RUN_GUIDE_KEY)}
  const reloaded=await bootApp(t,{state:baseState([]),stored:persisted})
  assert.equal(reloaded.el('#firstRunGuide').hidden,true)
})

test('전체 기록을 받지 못하는 원격 화면에는 첫 실행 안내를 표시하지 않는다',t=>{
  const dom=new JSDOM('<html lang="ko"><body><div id="g" hidden></div></body></html>',{url:'http://localhost/'})
  t.after(()=>dom.window.close())
  const root=dom.window.document.getElementById('g')
  assert.equal(renderFirstRunGuide(root,{remote:true,jobs:[]}),false)
  assert.equal(root.hidden,true)
  assert.equal(renderFirstRunGuide(root,{remote:false,jobs:[]}),true)
})

test('소유자 기기에는 안내를 표시하되 연결 검사는 서버 PC에서 하도록 한·영으로 안내한다',async t=>{
  const device={id:'d1',name:'Phone',role:'owner',expires:Date.now()+3600000}
  const step=el=>el('#firstRunGuide .first-run-steps li span').textContent
  const owner=await bootApp(t,{state:baseState([],{device})})
  assert.equal(owner.el('#firstRunGuide').hidden,false)
  assert.equal(owner.all('#firstRunGuide .first-run-steps li').length,3)
  assert.equal(step(owner.el),'서버 PC의 설정에서 AI 도구의 연결을 확인하세요. 소유자 기기는 확인 암호를 넣고 직접 검사할 수 있습니다.')

  const english=await bootApp(t,{lang:'en',state:baseState([],{device})})
  assert.equal(step(english.el),'Check your AI tools in Settings on the host computer. Owner devices can run the test themselves with the confirmation password.')

  const host=await bootApp(t,{state:baseState([])})
  assert.equal(step(host.el),'쓰고 있는 AI 도구를 하나만 연결해도 시작할 수 있습니다.')
})

test('localStorage를 사용할 수 없어도 화면이 깨지지 않고 닫은 뒤 같은 화면 갱신에서 다시 뜨지 않는다',async t=>{
  const state=baseState([])
  const {window,el}=await bootApp(t,{state,brokenStorage:true})
  const guide=el('#firstRunGuide')
  assert.equal(guide.hidden,false)

  assert.doesNotThrow(()=>el('#dismissFirstRun').click())
  assert.equal(guide.hidden,true)

  // 같은 페이지의 후속 갱신에서도 다시 나타나지 않는다.
  state.available=['Codex']
  window.dispatchEvent(new window.Event('online'))
  await delay(30)
  assert.equal(guide.hidden,true)

  // 단위 호출: getItem/setItem이 예외를 던지는 저장소에서도 안전하다.
  const dom=new JSDOM('<html lang="ko"><body><div id="g" hidden></div></body></html>')
  Object.defineProperty(dom.window,'localStorage',{
    configurable:true,
    value:{
      getItem(){throw new Error('denied')},
      setItem(){throw new Error('quota')}
    }
  })
  const g=dom.window.document.getElementById('g')
  assert.equal(shouldShowFirstRunGuide({jobs:[]},dom.window.document),true)
  assert.equal(renderFirstRunGuide(g,{jobs:[]}),true)
  assert.equal(g.hidden,false)
  assert.doesNotThrow(()=>g.querySelector('#dismissFirstRun').click())
  assert.equal(g.hidden,true)
  assert.equal(renderFirstRunGuide(g,{jobs:[]}),false)
  dom.window.close()
})

test('영문 첫 실행 안내는 한글 없이 번역되고 좁은 화면과 키보드 포커스 CSS 규칙을 갖춘다',async t=>{
  const {el,all}=await bootApp(t,{lang:'en',state:baseState([])})
  const guide=el('#firstRunGuide')
  assert.equal(guide.hidden,false)
  assert.doesNotMatch(guide.textContent,/[가-힣]/)
  assert.doesNotMatch(el('#dismissFirstRun').getAttribute('aria-label')||'',/[가-힣]/)
  assert.deepEqual(
    all('#firstRunGuide .first-run-steps li strong').map(n=>n.textContent),
    ['Connect an AI','Choose a folder','Send your first request']
  )
  assert.equal(el('#dismissFirstRun').textContent,'Close')
  assert.equal(el('#dismissFirstRun').getAttribute('aria-label'),'Dismiss first-run guide')

  assert.match(CSS,/#firstRunGuide:not\(\[hidden\]\)\{[^}]*overflow-wrap:anywhere/)
  assert.match(CSS,/#firstRunGuide \.first-run-close:focus-visible/)
  assert.match(CSS,/@media\(max-width:760px\)\{\n(?: {2}[^\n]*\n)*? {2}#firstRunGuide \.first-run-steps\{grid-template-columns:1fr\}/)
  assert.match(CSS,/@media\(max-width:760px\)\{\n(?: {2}[^\n]*\n)*? {2}#firstRunGuide \.first-run-close\{[^}]*min-height:44px/)
})

test('카드 버튼은 시작 창의 해당 단계나 입력창을 열고 연결 상태를 바로 보여 준다',async t=>{
  // Nothing has marked the start dialog as seen, as on a computer that opens Anthias for the first time.
  const state=baseState([],{available:[]})
  const {window,el,all}=await bootApp(t,{state,stored:{'anthias.intro.v1':''}})
  const cards=all('#firstRunGuide .first-run-steps li'),now=i=>cards[i].querySelector('.first-run-now')
  // The dialog waits for a card instead of covering the cards, and does not turn up on a later visit.
  assert.equal(Boolean(el('#intro').open),false)
  assert.equal(window.localStorage.getItem('anthias.intro.v1'),'done')
  assert.equal(now(0).textContent,'아직 연결된 AI가 없습니다.')
  assert.equal(now(1).textContent,'지금 폴더 · demo')
  assert.equal(now(2).hidden,true)

  cards[0].querySelector('button').click()
  assert.equal(el('#intro').open,true)
  assert.equal(el('#introTitle').textContent,'설치와 계정 연결')
  el('#intro button:last-child').click()
  cards[1].querySelector('button').click()
  assert.equal(el('#introTitle').textContent,'프로젝트 선택')
  el('#intro button:last-child').click()
  assert.equal(el('#intro').open,false)

  el('[data-screen=prefs]').click()
  cards[2].querySelector('button').click()
  assert.equal(el('#chatPage').hidden,false)
  assert.equal(window.document.activeElement,el('#compose textarea'))

  state.available=['Codex']
  for(let i=0;i<50&&!now(0).textContent.includes('Codex');i++){
    window.dispatchEvent(new window.Event('online'))
    await delay(10)
  }
  assert.equal(now(0).textContent,'쓸 수 있는 AI · Codex')
  assert.equal(cards[0].isConnected,true)
})

test('소유자 기기의 카드는 서버 PC 전용 시작 창 대신 해당 화면을 연다',async t=>{
  const {el,all}=await bootApp(t,{state:baseState([],{device:{id:'d1',name:'Phone',role:'owner',expires:Date.now()+3600000}})})
  const [connect,folder]=all('#firstRunGuide .first-run-go')
  connect.click()
  assert.equal(el('#prefsPage').hidden,false)
  folder.click()
  assert.equal(el('#toolsPage').hidden,false)
  assert.equal(Boolean(el('#intro').open),false)
})
