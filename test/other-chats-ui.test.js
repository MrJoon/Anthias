import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {otherChatNames} from '../public/conversation.js'
import {otherChatsLine,renderSummary,retryJobPayload} from '../public/detail.js'

const HTML=readFileSync('public/index.html','utf8'),HANGUL=/[가-힣]/
let boots=0
const entry=(goal,updatedAt)=>({goal,summary:'',decisions:[],openIssues:[],turnCount:1,updatedAt})
async function page(t,{lang='ko',...extra}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  const names=['Codex','Claude']
  const state={remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},mainChat:null,available:names,order:names,quota:{},depth:'standard',otherChats:true,
    providers:names.map(name=>({name,installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true})),
    jobs:[{id:'j',session:'now',prompt:'hello',mode:'Codex',status:'완료',date:9,steps:[]}],
    sessionMemory:{now:entry('n',9),a:entry('a',1),b:entry('b',2),c:entry('c',3),d:entry('d',4)},...extra}
  const posts=[],ui={state,posts,window,refuse:false}
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,init={})=>{
      if(init.method!=='POST')return Response.json(state)
      const body=JSON.parse(init.body)
      if(url==='/talk/preview')return Response.json({participants:names,excluded:[],calls:7,maxRounds:5,target:null})
      posts.push([url,body])
      if(ui.refuse)return Response.json({},{status:409})
      if(url==='/other-chats')state.otherChats=body.enabled
      return url==='/jobs'?Response.json({id:'new',status:'실행 중'},{status:202}):Response.json({})
    }}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(20)
    for(const [key,d] of old)d?Object.defineProperty(globalThis,key,d):delete globalThis[key]
    window.close()
  })
  await import('../public/app.js?other-chats-'+(++boots))
  ui.el=selector=>window.document.querySelector(selector)
  ui.all=selector=>[...window.document.querySelectorAll(selector)]
  ui.until=async ready=>{for(let i=0;i<200&&!ready();i++)await delay(10);assert.ok(ready(),String(ready))}
  await ui.until(()=>ui.el('#messages').children.length)
  ui.pick=value=>{ui.el('#otherChats').value=value;ui.el('#otherChats').onchange()}
  ui.check=name=>ui.all('#otherChatList input').find(box=>box.value===name).click()
  ui.send=async text=>{
    const before=ui.jobs().length
    ui.el('#compose textarea').value=text
    ui.el('#compose textarea').dispatchEvent(new window.Event('input',{bubbles:true}))
    ui.el('#startWork').click()
    await ui.until(()=>ui.jobs().length>before&&ui.el('#otherChats').value==='auto')
    return ui.jobs().at(-1)
  }
  ui.jobs=()=>posts.filter(([url])=>url==='/jobs').map(([,body])=>body)
  return ui
}

test('고를 대화 목록에서 지금·보관·닫은 대화와 24시간이 지난 도구 대화를 뺀다',()=>{
  const now=1e12,job=(session,more)=>({session,date:now-1000,...more}),link=chat=>({linked:{chat}})
  const state={sessionMemory:{지금:entry('x',5),기억:entry('x',6),보관:entry('x',7),빈것:{updatedAt:9}},jobs:[
    job('지금'),job('보관',{archived:true}),job('열림',link('o')),job('닫힘',link('c')),job('옛것',{...link('old'),date:now-9e7})]}
  assert.deepEqual(otherChatNames(state,'지금',now),['열림','닫힘','기억'])
  assert.deepEqual(otherChatNames({...state,orcaTabs:{orca:true,open:['o','old']}},'지금',now),['열림','옛것','기억'])
})

test('옵션의 참고할 대화는 다음 메시지 한 번에만 적용되고 최대 3개를 고른다',async t=>{
  const ui=await page(t)
  assert.ok(ui.el('#quickOptions').contains(ui.el('#otherChats')))
  assert.equal('otherChats' in await ui.send('고쳐 줘 하나'),false)
  ui.pick('off')
  assert.equal((await ui.send('고쳐 줘 둘')).otherChats,'off')
  assert.equal('otherChats' in await ui.send('고쳐 줘 셋'),false)
  ui.pick('pick')
  assert.deepEqual(ui.all('#otherChatList input').map(box=>box.value),['d','c','b','a'])
  for(const name of ['d','b','a'])ui.check(name)
  assert.deepEqual(ui.all('#otherChatList input').filter(box=>box.disabled).map(box=>box.value),['c'])
  assert.deepEqual((await ui.send('고쳐 줘 넷')).otherChats,['d','b','a'])
  // A choice made for one chat does not follow the user to another.
  ui.pick('off')
  ui.el('#session').value='a'
  ui.el('#session').dispatchEvent(new ui.window.Event('change'))
  assert.equal(ui.el('#otherChats').value,'auto')
})

test('토론 모드로 시작하는 토의도 같은 선택을 보낸다',async t=>{
  const ui=await page(t)
  ui.el('#talkStart').click()
  await ui.until(()=>/Codex/.test(ui.el('#talkInfo').textContent))
  ui.pick('pick')
  ui.check('c')
  const body=await ui.send('이름을 어떻게 지을까')
  assert.deepEqual([body.mode,body.otherChats],['Talk',['c']])
})

test('작업 방식의 스위치는 저장되고, 거절되면 되돌아가며, 휴대폰에서는 읽기만 한다',async t=>{
  const ui=await page(t),toggle=ui.el('#otherChatsToggle')
  assert.ok(ui.el('#prefsGroupWork').contains(toggle))
  assert.deepEqual([ui.el('#otherChatsPanel').hidden,toggle.checked,toggle.disabled],[false,true,false])
  toggle.checked=false
  await toggle.onchange()
  assert.deepEqual(ui.posts.at(-1),['/other-chats',{enabled:false}])
  await ui.until(()=>/설정에서 꺼 두어/.test(ui.el('#otherChatsNote').textContent))
  assert.equal(toggle.checked,false)
  ui.refuse=true
  toggle.checked=true
  await toggle.onchange()
  assert.deepEqual([toggle.checked,toggle.disabled],[false,false])
})

test('소유자 휴대폰은 설정을 보기만 하고, 새 문구는 영어로도 나온다',async t=>{
  const ui=await page(t,{lang:'en',device:{name:'phone',role:'owner',expires:Date.now()+3600000}})
  assert.deepEqual([ui.el('#otherChatsToggle').disabled,ui.el('#otherChatsLocal').hidden],[true,false])
  const clean=()=>{for(const id of ['#otherChatsPanel','#otherChatsBox'])assert.doesNotMatch(ui.el(id).textContent,HANGUL)}
  await delay(20)
  clean()
  assert.match(ui.el('#otherChatsPanel').textContent,/Use other chats/)
  ui.pick('pick')
  await delay(20)
  clean()
  assert.match(ui.el('#otherChatsNote').textContent,/up to 3/)
  ui.state.sessionMemory={}
  ui.window.dispatchEvent(new ui.window.Event('online'))
  await ui.until(()=>/no other chats/.test(ui.el('#otherChatsNote').textContent))
  clean()
})

test('작업 상세는 참고한 대화의 제목을 글자 그대로 보여 준다',async t=>{
  const {window}=await page(t,{lang:'en'})
  const job=contextInfo=>({id:'x',date:1,mode:'Auto',status:'완료',prompt:'x',steps:[],contextInfo})
  const card=window.document.createElement('div')
  renderSummary(card,job({chars:10,decision:'normal',chats:['<b>Login</b>','기본']}))
  assert.equal(card.querySelector('.detail-others').textContent,'Other chats used · <b>Login</b> / Default')
  assert.equal(card.querySelector('.detail-others b'),null)
  // Nothing reached an AI, or a remote screen that only gets the length.
  for(const info of [undefined,{chars:0,chats:['a']},{chars:10},{chars:10,chats:'a'}])assert.equal(otherChatsLine(job(info)),'')
  // Running it again keeps the choice.
  assert.equal(retryJobPayload({},{...job(),otherChats:'off'}).otherChats,'off')
})
