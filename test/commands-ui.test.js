import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import postcss from 'postcss'

// The real page script on a simulated DOM and a mocked server. No AI is called.
const HTML=readFileSync('public/index.html','utf8')
const COMMANDS={Claude:[{name:'code-review',description:'변경을 검토합니다'},{name:'dataviz'}],Codex:[{name:'tidy',description:'정리'}]}
let seq=0
async function page(t,{lang='ko',coarse=false,...extra}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(coarse)window.matchMedia=query=>({matches:/coarse|max-width/.test(query),addEventListener(){}})
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const names=['Codex','Claude','Grok']
  const state={remote:false,projectId:'p'+seq,project:'demo',projects:[],preferred:{},stats:{},slack:{},mainChat:null,
    available:names,order:names,quota:{},depth:'standard',jobs:[{id:'a',session:'기본',status:'완료',steps:[],date:1,prompt:'앞 작업',mode:'Auto'}],commands:COMMANDS,
    providers:names.map(name=>({name,installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true})),...extra}
  const sent=[]
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,init={})=>{
      if(init.method!=='POST')return Response.json(state)
      if(url==='/jobs'){sent.push(JSON.parse(init.body));return Response.json({id:'new',status:'실행 중'},{status:202})}
      return Response.json({})
    }}
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,value] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(10)
    for(const [k,d] of old)d?Object.defineProperty(globalThis,k,d):delete globalThis[k]
    window.close()
  })
  await import('../public/app.js?commands-'+(++seq))
  const el=q=>window.document.querySelector(q),input=el('#compose textarea')
  const until=async(ready,label)=>{for(let i=0;i<100&&!ready();i++)await delay(10);assert.ok(ready(),label)}
  await until(()=>el('#messages').children.length,'첫 화면')
  input.focus()
  return {window,el,input,sent,until,state,
    type(text){input.value=text;input.dispatchEvent(new window.Event('input',{bubbles:true}))},
    // Returns whether the key was left to the browser and the other handlers.
    key:(key,init={})=>input.dispatchEvent(new window.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...init})),
    rows:()=>[...window.document.querySelectorAll('#commandMenu:not([hidden]) li')].map(row=>[...row.children].map(part=>part.textContent).join('|')),
    marked:()=>el('#'+input.getAttribute('aria-activedescendant'))?.querySelector('.command-name').textContent}
}

test('/를 치면 모든 AI의 명령이 보이고, 글자로 거르고 방향키와 Enter로 고르면 그 AI로 보낸다',async t=>{
  const p=await page(t)
  p.type('/')
  assert.deepEqual(p.rows(),['/model|AI와 모델 고르기|Anthias','/clear|새 대화 시작|Anthias','/code-review|변경을 검토합니다|Claude','/dataviz||Claude','$tidy|정리|Codex'])
  const list=p.el('#commandMenu')
  assert.equal(list.getAttribute('role'),'listbox')
  assert.equal(p.input.getAttribute('aria-controls'),list.id)
  assert.equal(list.querySelectorAll('[role=option][aria-selected=true]').length,1)
  assert.equal(p.marked(),'/model')
  assert.equal(p.el('#commandNote').textContent,'명령 5개')
  p.key('ArrowUp')
  assert.equal(p.marked(),'$tidy')
  p.key('ArrowDown')
  assert.equal(p.marked(),'/model')
  p.type('/v')
  assert.deepEqual([p.rows().length,p.marked()],[2,'/code-review'])
  p.key('ArrowDown')
  assert.equal(p.marked(),'/dataviz')
  // While Korean text is being composed, Enter belongs to the input method.
  assert.equal(p.key('Enter',{isComposing:true}),true)
  assert.equal(p.key('Enter'),false)
  assert.equal(p.input.value,'/dataviz ')
  assert.deepEqual(p.rows(),[])
  assert.equal(p.input.hasAttribute('aria-activedescendant'),false)
  assert.equal(p.el('#commandNote').textContent,'이 명령은 Claude에서 실행합니다.')
  assert.equal(p.el('#mode').value,'Auto')
  assert.equal(p.sent.length,0)
  p.type('/dataviz 매출  차트')
  p.key('Enter')
  await p.until(()=>p.sent.length,'요청 전송')
  assert.deepEqual([p.sent[0].mode,p.sent[0].prompt],['Claude','/dataviz 매출  차트'])
  await p.until(()=>!p.input.value,'입력창 비움')
  assert.equal(p.el('#commandNote').textContent,'')
})

test('Tab과 마우스로도 고르고, Esc로 닫으면 글을 바꿀 때까지 닫혀 있다',async t=>{
  const p=await page(t)
  p.type('$')
  assert.deepEqual(p.rows(),['$tidy|정리|Codex'])
  assert.equal(p.key('Tab'),false)
  assert.equal(p.input.value,'$tidy ')
  p.type('/co')
  assert.equal(p.key('Escape'),false)
  assert.deepEqual(p.rows(),[])
  p.input.dispatchEvent(new p.window.Event('focus'))
  assert.deepEqual(p.rows(),[])
  p.type('/cod')
  const row=p.el('#commandMenu li')
  // The press leaves the focus in the box, so the list is still there for the click.
  assert.equal(row.dispatchEvent(new p.window.MouseEvent('mousedown',{bubbles:true,cancelable:true})),false)
  row.click()
  assert.equal(p.input.value,'/code-review ')
  assert.equal(p.window.document.activeElement,p.input)
  // A name typed in full is sent by Enter, as any message is.
  p.type('/dataviz')
  p.key('Enter')
  await p.until(()=>p.sent.length,'요청 전송')
  assert.deepEqual([p.sent[0].mode,p.sent[0].prompt],['Claude','/dataviz'])
  p.type('/x')
  p.input.blur()
  assert.deepEqual(p.rows(),[])
})

test('고른 AI의 명령만 보이고 토의 중에는 AI 명령이 없다. Grok에는 친 그대로 보낸다',async t=>{
  const p=await page(t),texts=()=>p.rows().map(row=>row.split('|')[0])
  p.el('#mode').value='Codex'
  p.el('#mode').dispatchEvent(new p.window.Event('change'))
  p.type('/')
  assert.deepEqual(texts(),['/model','/clear','$tidy'])
  p.el('#mode').value='Grok'
  p.el('#mode').dispatchEvent(new p.window.Event('change'))
  assert.deepEqual(texts(),['/model','/clear'])
  p.type('/dataviz 차트')
  p.key('Enter')
  await p.until(()=>p.sent.length,'요청 전송')
  assert.deepEqual([p.sent[0].mode,p.sent[0].prompt],['Grok','/dataviz 차트'])
  p.el('#talkStart').click()
  p.type('/')
  assert.deepEqual(texts(),['/model','/clear'])
})

test('/model은 모델 선택을 열고 /clear는 새 대화를 시작하며 둘 다 보내지 않는다',async t=>{
  const p=await page(t)
  p.type('/mod')
  p.key('Enter')
  assert.equal(p.el('#quickOptions').hidden,false)
  assert.equal(p.window.document.activeElement,p.el('#mode'))
  assert.equal(p.input.value,'')
  p.input.focus()
  p.type('/clear')
  p.key('Enter')
  assert.match(p.el('#session').value,/^새 대화 · /)
  assert.equal(p.input.value,'')
  // Typed and sent with the button instead of the list.
  const before=p.el('#session').value
  await delay(5)
  p.type('/clear ')
  p.el('#startWork').click()
  assert.notEqual(p.el('#session').value,before)
  p.type('/model opus')
  p.el('#startWork').click()
  assert.equal(p.el('#quickOptions').hidden,false)
  await delay(20)
  assert.equal(p.sent.length,0)
})

test('기본 LLM이 있어도 모든 AI의 명령이 보이고 /model은 모델 선택을 연다',async t=>{
  const p=await page(t,{mainChat:{name:'Codex',effort:'auto'}})
  p.type('/')
  assert.deepEqual(p.rows().map(row=>row.split('|')[2]),['Anthias','Anthias','Claude','Claude','Codex'])
  p.type('/model')
  p.key('Enter')
  assert.equal(p.window.document.activeElement,p.el('#mode'))
})

test('휴대폰에서도 같은 목록이 영어로 보이고 누르거나 Enter로 고른다',async t=>{
  const p=await page(t,{lang:'en',coarse:true,remote:true,grant:{direct:true,expires:Date.now()+3600000}})
  p.type('/')
  assert.deepEqual(p.rows().slice(0,3),['/model|Choose the AI and model|Anthias','/clear|Start a new conversation|Anthias','/code-review|변경을 검토합니다|Claude'])
  assert.equal(p.el('#commandMenu').getAttribute('aria-label'),'Commands and skills')
  assert.equal(p.el('#commandNote').textContent,'5 commands')
  p.type('/dataviz')
  // Enter starts a new line on a touch keyboard, so there it completes the name.
  p.key('Enter')
  assert.equal(p.input.value,'/dataviz ')
  assert.equal(p.el('#commandNote').textContent,'This command runs on Claude.')
  p.el('#startWork').click()
  await p.until(()=>p.sent.length,'요청 전송')
  assert.equal(p.sent[0].mode,'Claude')
  const css=postcss.parse(readFileSync('public/conversation.css','utf8')).nodes
  const style=selector=>Object.fromEntries(css.filter(rule=>rule.selectors?.includes(selector)).flatMap(rule=>rule.nodes.filter(n=>n.prop).map(n=>[n.prop,n.value])))
  assert.equal(style('#commandMenu li')['min-height'],'44px')
  assert.match(style('#commandMenu')['max-height'],/--view-h/)
})
