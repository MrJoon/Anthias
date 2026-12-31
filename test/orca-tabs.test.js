import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {createOrcaTabs} from '../server/projects/orca-tabs.js'
import {translate} from '../public/language.js'

// Orca is never started here: `exec` answers from `tabs` and `texts`.
let date=0
const chat=(id,...turns)=>{
  const jobs=turns.map(([prompt,reply],n)=>({id:id+n,prompt,date:++date,steps:reply===undefined?[]:[{text:reply}]}))
  return {id,jobs:new Map(jobs.map(job=>[job.id,job])),last:jobs.at(-1)}
}
const user=text=>({kind:'message',role:'user',text}),ai=text=>({kind:'message',role:'assistant',text})
const missing=()=>Object.assign(Error('none'),{code:'ENOENT'})
function setup(t,{chats={claude:[]},...options}={}){
  const home=realpathSync(mkdtempSync(tmpdir()+'/anthias-orca-')),root=join(home,'app')
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  mkdirSync(join(root,'packages'),{recursive:true})
  mkdirSync(join(home,'app-other'))
  const orca={home,root,chats,calls:[],tabs:[],texts:{},list:{},fail:null,
    tab(id,agent,entries,path=root){this.tabs.push({orcaSessionId:id,kind:'terminal',agent,worktreeId:'repo::'+path});this.texts[id]=entries}}
  const exec=async(file,args,settings)=>{
    orca.calls.push([file,...args])
    assert(settings.timeout<=10000&&!settings.shell)
    const error=orca.fail?.(file,args)
    if(error)throw error
    const result=args[1]==='list'?{agents:orca.tabs,truncated:false,...orca.list}:{entries:orca.texts[args[2]]}
    return {stdout:JSON.stringify({ok:true,result})}
  }
  orca.watch=createOrcaTabs({projects:()=>[{id:'p',root}],chatsOf:(id,tool)=>orca.chats[tool]??[],exec,...options})
  t.after(()=>orca.watch.stop())
  orca.look=async()=>{await orca.watch.refresh();return orca.watch.get('p')}
  return orca
}

test('프로젝트 폴더와 그 안의 탭만 고르고, 다른 폴더와 folder: ID는 무시한다',async t=>{
  const orca=setup(t,{chats:{claude:[chat('a',['첫째 질문']),chat('b',['둘째 질문']),chat('c',['셋째 질문'])]}})
  orca.tab('outside','claude',[user('셋째 질문')],join(orca.home,'app-other'))
  orca.tab('relative','claude',[user('셋째 질문')],'app')
  orca.tabs.push({orcaSessionId:'folder',agent:'claude',worktreeId:'folder:'+orca.root},{orcaSessionId:'none',agent:'claude'})
  orca.texts.folder=orca.texts.none=[user('셋째 질문')]
  orca.tab('gemini','antigravity',[user('셋째 질문')])
  assert.equal(await orca.look(),undefined)
  assert.deepEqual(orca.calls,[['orca','agent','list','--json']])
  orca.tab('root','claude',[user('첫째 질문')])
  orca.tab('inside','claude',[user('둘째 질문')],join(orca.root,'packages'))
  assert.deepEqual(await orca.look(),{orca:true,open:['a','b']})
  assert.deepEqual(orca.calls.at(-1),['orca','agent','read','inside','--limit','20','--json'])
})

test('심볼릭 링크와 대소문자가 다른 경로도 같은 폴더로 본다',{skip:process.platform==='win32'},async t=>{
  for(const [platform,found] of [['darwin',true],['linux',false]]){
    const orca=setup(t,{platform,chats:{codex:[chat('a',['질문'])]}})
    // Not on disk, so only the comparison itself decides.
    orca.tab('upper','codex',[user('질문')],join(orca.root,'GONE').replace('/app/','/APP/'))
    const seen=await orca.look()
    // A disk that ignores case may already give the real name.
    if(found)assert.deepEqual(seen,{orca:true,open:['a']})
    else assert.equal(seen,undefined)
    symlinkSync(orca.root,join(orca.home,'alias'))
    orca.tabs=[]
    orca.tab('link','codex',[user('질문')],join(orca.home,'alias'))
    assert.deepEqual(await orca.look(),{orca:true,open:['a']})
  }
})

test('공백, 그림 표시와 프로그램이 붙인 글이 달라도 같은 도구의 대화와 맞춘다',async t=>{
  const secret='xox'+'b-'+'1'.repeat(12)
  const orca=setup(t,{chats:{
    claude:[chat('spaces',['로그인  화면을\n\n고쳐 줘']),chat('long',['가'.repeat(300)+' 뒤는 다름']),chat('masked',['키는 [비공개]'])],
    codex:[chat('codex',['설명해 줘']),chat('same',['로그인 화면을 고쳐 줘'])]
  }})
  orca.tab('1','claude',[{kind:'tool',text:'가'},user(' 로그인 화면을 [Image: source: /tmp/a b.png]\n고쳐\t줘 '),user('[Image: source: /tmp/only.png]')])
  orca.tab('2','claude',[user('가'.repeat(300)+' 원래 글')])
  orca.tab('3','claude',[user('키는 '+secret+'<system-reminder>숨김</system-reminder>')])
  orca.tab('4','codex',[user('# Files\n- a.js\n\n## My request for Codex:\n설명해 줘')])
  assert.deepEqual(await orca.look(),{orca:true,open:['spaces','long','masked','codex']})
  // No text in common, though the tab is there.
  orca.tabs=[]
  orca.tab('5','claude',[user('처음 보는 질문')])
  assert.deepEqual(await orca.look(),{orca:true,open:[]})
})

test('잘린 답변은 끝부분으로 맞추고, 짧은 말은 긴 답변 속에서 찾지 않는다',async t=>{
  const words=Array.from({length:4000},(_,n)=>'낱말'+n).join(' '),stored='…'+words.slice(1-12000)
  const orca=setup(t,{chats:{claude:[chat('clipped',['다른 질문',stored]),chat('joined',['또 질문','먼저 살펴볼게요.\n\n고쳤습니다.']),chat('word',['질문 셋','아직 고쳤습니다. 라고 말할 수 없는 상태입니다.'])]}})
  orca.tab('1','claude',[ai(words)])
  orca.tab('2','claude',[ai('고쳤습니다.')])
  assert.deepEqual(await orca.look(),{orca:true,open:['clipped','joined']})
})

test('탭 하나는 맞는 글이 가장 많은 대화, 그다음 최근 대화 하나와 맞는다',async t=>{
  const orca=setup(t,{chats:{claude:[chat('most',['안녕','반갑습니다'],['이어서']),chat('older',['안녕']),chat('newer',['안녕'])]}})
  orca.tab('1','claude',[user('안녕'),ai('반갑습니다'),user('이어서')])
  assert.deepEqual((await orca.look()).open,['most'])
  orca.tabs=[]
  orca.tab('2','claude',[user('안녕')])
  assert.deepEqual((await orca.look()).open,['newer'])
  // Two tabs that say the same are two chats.
  orca.tab('3','claude',[user('안녕')])
  assert.deepEqual((await orca.look()).open,['newer','older'])
})

test('명령이 실패하거나 목록이 잘리면 앞의 결과를 지키고, 앞의 결과가 없으면 거르지 않는다',async t=>{
  const orca=setup(t,{chats:{claude:[chat('a',['하나']),chat('b',['둘'])]}})
  orca.tab('1','claude',[user('하나')])
  const timeout=Object.assign(Error('timeout'),{killed:true,signal:'SIGTERM'})
  const failing=[()=>timeout,(file,args)=>args[1]==='read'&&timeout]
  for(const fail of failing){orca.fail=fail;assert.equal(await orca.look(),undefined)}
  orca.fail=null
  assert.deepEqual((await orca.look()).open,['a'])
  orca.tabs=[]
  orca.tab('2','claude',[user('둘')])
  for(const fail of failing){orca.fail=fail;assert.deepEqual((await orca.look()).open,['a'])}
  orca.fail=null
  for(const list of [{truncated:true},{agents:null}]){orca.list=list;assert.deepEqual((await orca.look()).open,['a'])}
  orca.list={}
  assert.deepEqual((await orca.look()).open,['b'])
  // The last tab of the project was closed.
  orca.tabs=[]
  assert.equal(await orca.look(),undefined)
})

test('Orca가 없으면 거르지 않고, macOS에서는 앱 안의 실행 파일도 찾아본다',async t=>{
  const app='/Applications/Orca.app/Contents/Resources/bin/orca'
  for(const platform of ['darwin','linux']){
    const orca=setup(t,{platform,chats:{claude:[chat('a',['하나'])]}})
    orca.tab('1','claude',[user('하나')])
    orca.fail=missing
    assert.equal(await orca.look(),undefined)
    assert.deepEqual(orca.calls.map(([file])=>file),platform==='darwin'?['orca',app]:['orca'])
    orca.fail=file=>file==='orca'&&missing()
    assert.deepEqual(await orca.look(),platform==='darwin'?{orca:true,open:['a']}:undefined)
  }
  // Nothing linked, nothing asked.
  const idle=setup(t)
  assert.equal(await idle.look(),undefined)
  assert.deepEqual(idle.calls,[])
})

test('주기적으로, 그리고 연결한 대화가 바뀌면 다시 확인한다',async t=>{
  const orca=setup(t,{chats:{claude:[chat('a',['하나']),chat('b',['둘'])]},gap:5,every:3600000})
  const until=async check=>{for(let i=0;i<300&&!check();i++)await delay(10);assert(check())}
  orca.tab('1','claude',[user('하나')])
  orca.watch.start()
  await until(()=>orca.watch.get('p')?.open[0]==='a')
  // The hidden chat got a new message in a tab.
  orca.tab('2','claude',[user('둘')])
  orca.watch.changed()
  await until(()=>orca.watch.get('p').open.length===2)
  orca.watch.stop()
  const timed=setup(t,{chats:{claude:[chat('a',['하나'])]},every:5})
  timed.watch.start()
  await until(()=>timed.calls.length>2)
})

test('화면: Orca에서 닫은 대화는 숨기고 목록 끝의 버튼으로 보이며, Anthias 대화는 숨기지 않는다',async t=>{
  const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
  window.localStorage.setItem('anthias.intro.v1','done')
  const job=(session,more)=>({id:session+(more?.id??''),session,prompt:session,status:'완료',mode:'Claude',chat:true,date:++date,steps:[{name:'Claude',status:'완료',text:'답'}],...more})
  const linked=id=>({imported:true,synced:true,client:{app:'Claude Code'},linked:{tool:'claude',chat:id}})
  const jobs=[job('닫은 탭',linked('closed')),job('닫은 탭 둘',linked('closed-2')),job('이어 쓴 대화',linked('mixed')),job('이어 쓴 대화',{id:'own',client:{app:'Orca',agent:'Claude Code'}}),job('내 대화'),job('열린 탭',linked('open'))]
  const state={jobs,orcaTabs:{orca:true,open:['open']},available:['Codex'],order:['Codex'],quota:{},projectId:'p',project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{}}
  const bindings={window,document:window.document,Option:window.Option,setInterval:()=>0,fetch:async()=>Response.json(state)}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  t.after(()=>{
    for(const [key,descriptor] of old)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]
    window.close()
  })
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  await import('../public/app.js?orca-tabs')
  const refresh=async()=>{window.dispatchEvent(new window.Event('online'));await delay(20)}
  await delay(20)
  const names=()=>[...document.querySelectorAll('#threadList .thread')].filter(b=>!b.hidden).map(b=>b.dataset.name).sort()
  const toggle=()=>document.querySelector('#threadList .closedToggle')
  const kept=['내 대화','열린 탭','이어 쓴 대화'],all=[...kept,'닫은 탭','닫은 탭 둘'].sort()
  assert.deepEqual(names(),kept)
  // The first chat of the list is not one that is hidden.
  assert(kept.includes(document.querySelector('#session').value))
  assert.equal(toggle().textContent,'Orca에서 닫은 대화 2개 보기')
  assert.equal(document.querySelector('#threadList').lastElementChild,toggle())
  toggle().click()
  assert.deepEqual(names(),all)
  assert.equal(toggle().textContent,'Orca에서 닫은 대화 숨기기')
  toggle().click()
  assert.deepEqual(names(),kept)
  // It is matched again after a new message in Orca.
  state.orcaTabs={orca:true,open:['open','closed']}
  await refresh()
  assert.deepEqual(names(),[...kept,'닫은 탭'].sort())
  assert.equal(toggle().textContent,'Orca에서 닫은 대화 1개 보기')
  delete state.orcaTabs
  await refresh()
  assert.deepEqual([names(),toggle()],[all,null])

  // A linked chat names its AI above the reply only, while a request sent from another app keeps its badge.
  ;[...document.querySelectorAll('#threadList .thread')].find(b=>b.dataset.name==='이어 쓴 대화').click()
  await delay(20)
  assert.deepEqual([...document.querySelectorAll('#messages .sourceBadge')].map(b=>b.textContent),['Orca · Claude Code'])

  document.documentElement.lang='en'
  assert.equal(translate('Orca에서 닫은 대화 1개 보기'),'Show 1 chat closed in Orca')
  assert.equal(translate('Orca에서 닫은 대화 12개 보기'),'Show 12 chats closed in Orca')
  assert.equal(translate('Orca에서 닫은 대화 숨기기'),'Hide chats closed in Orca')
})
