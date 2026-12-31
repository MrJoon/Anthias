import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {JSDOM} from 'jsdom'
import {CHECK_EVERY,NO_REASON,TOO_LONG,createCliUpdates,grokLatest,isNewer,locate,managedByOrca,parseVersion} from '../server/ai/cli-updates.js'
import {git} from '../server/projects/workspace.js'
import {freePort} from './free-port.js'

// Every CLI and every answer of the npm registry here is a mock. No real tool is updated.
const VERSIONS={claude:'2.1.358 (Claude Code)',codex:'codex-cli 0.180.0',grok:'grok 2.0.25 (a1b2c3d4)',agy:'1.6.6'}
const GROK=JSON.stringify({currentVersion:'2.0.25',installedVersion:'2.0.25',latestVersion:'2.0.26',updateAvailable:true})
const temp=(t,name)=>{
  const dir=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),name)))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}))
  return dir
}

function fixture({versions={...VERSIONS},paths={},npm={'claude-code':'2.1.360',codex:'0.180.0'},update=async()=>({stdout:'',stderr:''}),...options}={}){
  const calls=[],urls=[]
  const updates=createCliUpdates({
    find:async cmd=>versions[cmd]?[paths[cmd]||'/usr/local/bin/'+cmd]:null,
    exec:async(cmd,args,options)=>{
      calls.push({line:[cmd,...args].join(' '),options})
      if(args[0]==='--version')return {stdout:versions[cmd]+'\n',stderr:''}
      if(args.includes('--check'))return {stdout:GROK,stderr:''}
      return update(cmd,versions)
    },
    fetch:async(url,init)=>{
      urls.push({url,init})
      return Response.json({version:npm[url.split('/').at(-2)]})
    },...options})
  return {updates,calls,urls,row:name=>updates.list().find(row=>row.name===name),
    ran:()=>calls.map(call=>call.line).filter(line=>line.endsWith(' update'))}
}

test('CLI마다 다른 버전 출력을 읽고 숫자로 비교한다',()=>{
  assert.deepEqual(Object.values(VERSIONS).map(parseVersion),['2.1.358','0.180.0','2.0.25','1.6.6'])
  assert.equal(parseVersion('\x1b[32mv1.2\x1b[0m\n'),'1.2')
  assert.equal(parseVersion('codex-cli 0.181.0-alpha.3'),'0.181.0-alpha.3')
  for(const nothing of ['',null,undefined,'command not found'])assert.equal(parseVersion(nothing),null)
  assert.equal(isNewer('2.1.360','2.1.358'),true)
  assert.equal(isNewer('0.10.0','0.9.9'),true)
  assert.equal(isNewer('1.2.0.1','1.2'),true)
  for(const [latest,current] of [['1.2','1.2.0'],['0.9.9','0.10.0'],['1.0.0','1.0.0-build.2'],[null,'1.0.0'],['1.0.0',null]])assert.equal(isNewer(latest,current),false)
})

test('Grok의 새 버전은 확인 명령의 JSON에서 읽는다',()=>{
  assert.equal(grokLatest(GROK),'2.0.26')
  assert.equal(grokLatest('Checking…\n'+GROK+'\n'),'2.0.26')
  for(const broken of ['','not json','{"latestVersion":null}','{"latestVersion"'])assert.equal(grokLatest(broken),null)
})

test('설치된 CLI의 버전과 새 버전을 모으고 공개 주소 두 곳만 읽는다',async()=>{
  const {updates,calls,urls,ran}=fixture()
  await updates.check()
  const row=(name,version,latest,updateAvailable)=>({name,version,latest,managedBy:null,updateAvailable,updating:false,lastError:null})
  assert.deepEqual(updates.list(),[row('Codex','0.180.0','0.180.0',false),row('Claude','2.1.358','2.1.360',true),
    row('Grok','2.0.25','2.0.26',true),row('Gemini','1.6.6',null,false)])
  assert.deepEqual(urls.map(({url})=>url).sort(),['https://registry.npmjs.org/@anthropic-ai/claude-code/latest','https://registry.npmjs.org/@openai/codex/latest'])
  for(const {init} of urls)assert.deepEqual(Object.keys(init),['signal'])
  assert.deepEqual(ran(),[])
  assert.ok(calls.every(({options})=>options.timeout===10000&&!options.shell))
  // Up-to-date tools are left out, and a tool that cannot be compared is offered.
  assert.deepEqual(updates.outdated(),['Claude','Grok','Gemini'])

  const {updates:one}=fixture({versions:{agy:'1.6.6'}})
  await one.check()
  assert.deepEqual(one.list().map(({name})=>name),['Gemini'])
})

test('네트워크가 끊기거나 답이 이상하면 새 버전을 모를 뿐 오류가 아니다',async()=>{
  for(const fetch of [async()=>{throw TypeError('fetch failed')},async()=>new Response('no',{status:503}),async()=>new Response('<html>'),async()=>Response.json({})]){
    const {updates,row}=fixture({fetch})
    await updates.check()
    for(const name of ['Claude','Codex'])assert.deepEqual([row(name).version!==null,row(name).latest,row(name).updateAvailable,row(name).lastError],[true,null,false,null])
  }
})

test('6시간이 지나야 다시 확인하고 동시에 두 번 확인하지 않는다',async()=>{
  let time=0
  const {updates,urls}=fixture({now:()=>time})
  await Promise.all([updates.check(),updates.check()])
  assert.equal(urls.length,2)
  time=CHECK_EVERY-1
  await updates.tick()
  assert.equal(urls.length,2)
  time=CHECK_EVERY
  await updates.tick()
  assert.equal(urls.length,4)
})

test('Orca가 관리하는 CLI는 어느 OS에서든 알아보고 업데이트하지 않는다',async t=>{
  for(const path of ['/Users/a/Library/Application Support/orca/agent-runtimes/codex/0.180.0/bin/codex','C:\\Users\\a\\AppData\\Roaming\\Orca\\agent-runtimes\\codex\\codex.exe'])assert.equal(managedByOrca(path),true)
  for(const path of ['/usr/local/bin/codex','/opt/orca/bin/codex','/x/notorca/agent-runtimes/codex'])assert.equal(managedByOrca(path),false)

  const paths={codex:'/x/orca/agent-runtimes/codex/1/bin/codex'}
  const {updates,row,ran}=fixture({paths,npm:{'claude-code':'2.1.360',codex:'0.181.0'}})
  await updates.check()
  assert.equal(row('Codex').managedBy,'Orca')
  assert.equal(updates.outdated().includes('Codex'),false)
  // Orca took the tool over after the last check.
  paths.agy='/x/orca/agent-runtimes/agy/1/bin/agy'
  await updates.update(['Gemini'])
  assert.deepEqual(ran(),[])
  assert.equal(row('Gemini').managedBy,'Orca')

  if(process.platform==='win32')return
  const dir=temp(t,'anthias-cli-find-'),real=join(dir,'Orca/agent-runtimes/codex/1/bin'),bin=join(dir,'bin')
  fs.mkdirSync(real,{recursive:true});fs.mkdirSync(join(bin,'claude'),{recursive:true})
  fs.writeFileSync(join(real,'codex'),'',{mode:0o700})
  fs.symlinkSync(join(real,'codex'),join(bin,'codex'))
  const found=await locate('codex',{path:'relative:'+dir+'/none:'+bin})
  assert.deepEqual(found,[join(bin,'codex'),join(real,'codex')])
  assert.equal(found.some(managedByOrca),true)
  assert.equal(await locate('claude',{path:bin}),null)
})

test('업데이트는 하나씩 실행하고 끝나면 버전과 AI 상태를 다시 읽은 뒤 풀어 준다',async()=>{
  let running=0,most=0
  const events=[],holder={}
  const {updates,row,ran,calls}=holder.f=fixture({
    async update(cmd,versions){
      most=Math.max(most,++running)
      events.push([cmd,holder.f.updates.list().filter(row=>row.updating).map(row=>row.name).join()])
      await delay(5)
      running--
      if(cmd==='claude')versions.claude='2.1.360 (Claude Code)'
      return {stdout:'done',stderr:''}
    },
    rescan:async()=>{events.push(['rescan',holder.f.updates.busy])},
    released:()=>events.push(['released',holder.f.updates.busy])})
  await updates.check()
  const work=updates.update(updates.outdated())
  assert.equal(updates.busy,true)
  assert.throws(()=>updates.update(['Codex']))
  await work
  assert.equal(most,1)
  assert.deepEqual(events,[['claude','Claude'],['grok','Grok'],['agy','Gemini'],['rescan',true],['released',false]])
  assert.deepEqual(ran(),['claude update','grok update','agy update'])
  assert.ok(calls.filter(({line})=>line.endsWith(' update')).every(({options})=>options.timeout===300000))
  assert.deepEqual([row('Claude').version,row('Claude').updateAvailable,row('Claude').updating],['2.1.360',false,false])
})

test('실패 이유는 끝 600자만 남기고 홈 경로와 키를 가린다',async t=>{
  const logged=[]
  for(const method of ['log','error','warn'])t.mock.method(console,method,(...args)=>logged.push(args.join(' ')))
  const secret='sk-'+'a1B2c3D4'.repeat(5)
  const failures=[
    {stdout:'EARLY'+'x'.repeat(3000),stderr:`\x1b[31mEACCES\x1b[0m ${homedir()}/.npm key ${secret}`},
    {killed:true,stdout:'half done',stderr:''},
    {code:'ENOENT'}
  ]
  let now
  const {updates,row}=fixture({update:async()=>{if(now)throw Object.assign(Error('Command failed'),now);return {}},rescan:async()=>{throw Error('scan '+secret)}})
  await updates.check()
  const fail=async error=>{now=error;await updates.update(['Claude']);return row('Claude').lastError}
  const text=await fail(failures[0])
  assert.equal(text.length,600)
  assert.match(text,/EACCES ~\/\.npm key \[비공개\]$/)
  for(const hidden of [homedir(),secret,'EARLY','\x1b'])assert.equal(text.includes(hidden),false)
  assert.equal(await fail(failures[1]),TOO_LONG+'\nhalf done')
  assert.equal(await fail(failures[2]),NO_REASON)
  assert.equal(updates.busy,false)
  assert.equal(await fail(null),null)
  assert.equal(logged.join().includes(secret),false)
})

test('서버는 이 PC에서만, 모든 작업이 끝났을 때만 업데이트하고 그동안 새 작업을 받지 않는다',{skip:process.platform==='win32',timeout:60000},async t=>{
  const home=temp(t,'anthias-cli-updates-'),root=join(home,'source'),log=join(home,'log')
  git(home,['init','-q','source'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','init'])
  // The registry is mocked before the server loads.
  fs.writeFileSync(join(home,'mock.mjs'),`import fs from 'node:fs'
globalThis.fetch=async url=>{fs.appendFileSync(${JSON.stringify(join(home,'urls'))},url+'\\n');return Response.json({version:'9.0.0'})}\n`)
  for(const [cmd,text] of [['claude','2.1.358 (Claude Code)'],['codex','codex-cli 0.180.0']]){
    fs.writeFileSync(join(home,cmd+'.version'),text)
    fs.writeFileSync(join(home,cmd),`#!/bin/sh
case "$1" in
--version) cat "${home}/${cmd}.version";;
login) echo 'Logged in using ChatGPT';;
auth) echo '{"loggedIn":true,"subscriptionType":"team"}';;
update) echo "start ${cmd}" >> "${log}"
  while [ -d "${home}" ] && [ ! -f "${home}/updated" ]; do sleep 0.05; done
  echo '${cmd} 9.0.0' > "${home}/${cmd}.version"; echo "end ${cmd}" >> "${log}";;
exec) while [ -d "${home}" ] && [ ! -f "${home}/release" ]; do sleep 0.05; done
  echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}';;
*) exit 1;;
esac
`,{mode:0o700})
  }
  const port=await freePort(),local='http://127.0.0.1:'+port,remote='http://127.0.0.1:'+(port+1)
  const proc=spawn(process.execPath,['--import',pathToFileURL(join(home,'mock.mjs')).href,fileURLToPath(new URL('../server.js',import.meta.url))],
    {cwd:root,stdio:['ignore','pipe','inherit'],env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',PORT:String(port)}})
  t.after(async()=>{if(proc.exitCode===null&&proc.signalCode===null){proc.kill('SIGKILL');await once(proc,'exit')}})
  await once(proc.stdout,'data')
  proc.stdout.resume()
  const request=async(path,body,expected=200,key,method=body?'POST':'GET')=>{
    const response=await fetch((key?remote:local)+path,{method,body:JSON.stringify(body),
      headers:{origin:local,'content-type':'application/json','x-anthias-project':'default',...(key?{authorization:'Bearer '+key}:{})}})
    const data=await response.json().catch(()=>({}))
    assert.equal(response.status,expected,path+' '+JSON.stringify([body,data]))
    return data
  }
  const state=key=>request('/state',undefined,200,key)
  const until=async(check,label)=>{
    for(let i=0;i<600;i++){
      const value=await check(await state())
      if(value)return value
      await delay(25)
    }
    assert.fail(label)
  }
  const first=await until(now=>now.available.length===2&&now.cliUpdates.length===2&&now,'서버 준비 실패')
  assert.deepEqual(first.cliUpdates.map(row=>[row.name,row.version,row.latest,row.updateAvailable]),[['Codex','0.180.0','9.0.0',true],['Claude','2.1.358','9.0.0',true]])
  assert.equal(first.cliUpdatesBlocked,'')
  assert.ok(fs.readFileSync(join(home,'urls'),'utf8').trim().split('\n').every(url=>url.startsWith('https://registry.npmjs.org/')))

  // Phones read the list and can start nothing, not even the owner's.
  await request('/grant',{action:'away'})
  const {key,grant}=await state()
  const owner=await request('/devices',{action:'issue',projectId:'default',name:'phone',role:'owner',days:1,pin:'12345678'},201)
  for(const secret of [key,grant.secret,owner.secret]){
    const seen=await state(secret)
    assert.deepEqual(seen.cliUpdates,first.cliUpdates)
    assert.equal(seen.cliUpdatesBlocked,undefined)
    for(const body of [{name:'Claude'},{all:true},{action:'check'}])await request('/cli-updates',body,403,secret)
  }
  for(const body of [{},{name:'Grok'},{name:'constructor'},{all:'yes'},{all:true,name:'Claude'}])await request('/cli-updates',body,400)

  const {id}=await request('/jobs',{prompt:'파일 구조를 설명해 줘',mode:'Codex'},202)
  const later=await request('/jobs',{prompt:'나중 작업',mode:'Codex',session:'later',queue:true,when:Date.now()+3600000},202)
  assert.equal((await state()).cliUpdatesBlocked,'tasks')
  assert.match((await request('/cli-updates',{all:true},409)).reason,/작업/)
  fs.writeFileSync(join(home,'release'),'')
  await until(now=>now.jobs.find(job=>job.id===id).status!=='실행 중','작업 미완료')
  // A task that only waits in the queue blocks an update too.
  await request('/cli-updates',{name:'Claude'},409)
  await request('/queue/cancel',{id:later.id})
  await request('/cli-updates',{action:'check'})
  assert.equal(fs.existsSync(log),false)

  await request('/cli-updates',{all:true},202)
  const busy=await until(now=>fs.existsSync(log)&&now,'업데이트 시작 실패')
  assert.equal(busy.cliUpdatesBlocked,'updating')
  assert.deepEqual(busy.cliUpdates.map(row=>row.updating),[true,false])
  await request('/cli-updates',{name:'Claude'},409)
  await request('/providers',{action:'refresh'},409)
  assert.match((await request('/jobs',{prompt:'다른 작업',mode:'Claude'},409)).reason,/업데이트/)
  // A scheduled restart waits for the update like for a task.
  assert.equal((await request('/restart',{wait:5})).restart.running,1)
  await request('/restart',undefined,200,undefined,'DELETE')
  fs.writeFileSync(join(home,'updated'),'')
  const done=await until(now=>!now.cliUpdatesBlocked&&now,'업데이트 미완료')
  assert.deepEqual(done.cliUpdates.map(row=>[row.version,row.updateAvailable,row.updating,row.lastError]),[['9.0.0',false,false,null],['9.0.0',false,false,null]])
  assert.deepEqual(fs.readFileSync(log,'utf8').trim().split('\n'),['start codex','end codex','start claude','end claude'])
  await request('/jobs',{prompt:'다시 설명해 줘',mode:'Codex'},202)
})

let boots=0
async function screen(t,extra={},lang='ko',stored={'anthias.firstRunGuide.v1':'done'}){
  const {window}=new JSDOM(fs.readFileSync('public/index.html','utf8'),{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  for(const [key,value] of Object.entries(stored))window.localStorage.setItem(key,value)
  const row=(name,version,latest,more)=>({name,version,latest,updateAvailable:false,managedBy:null,updating:false,lastError:null,...more})
  const state={remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},mainChat:null,available:['Claude'],order:['Claude'],quota:{},
    depth:'standard',providers:[{name:'Claude',installed:true,enabled:true,ready:true,status:'사용 가능'}],jobs:[],cliUpdatesBlocked:'',
    cliUpdates:[row('Codex','0.180.0','0.181.0',{updateAvailable:true,managedBy:'Orca'}),row('Claude','2.1.358','2.1.360',{updateAvailable:true}),
      row('Grok','2.0.25','2.0.25'),row('Gemini','1.6.6',null)],...extra}
  const posts=[],server={refuse:null}
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,init={})=>{
      if(init.method!=='POST')return Response.json(state)
      posts.push([url,JSON.parse(init.body)])
      return server.refuse?Response.json(server.refuse,{status:409}):Response.json({},{status:202})
    }}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(20)
    for(const [key,descriptor] of old)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]
    window.close()
  })
  await import('../public/app.js?cli-updates-'+(++boots))
  const el=selector=>window.document.querySelector(selector),all=selector=>[...window.document.querySelectorAll(selector)]
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  await delay(10)
  return {state,posts,server,el,all,window,
    async refresh(){window.dispatchEvent(new window.Event('online'));await delay(40)},line:name=>el(`#cliRows [data-provider=${name}]`),
    text:name=>[...el(`#cliRows [data-provider=${name}]`).children].map(node=>node.textContent),
    // A successful request makes the page read the state again.
    async click(node){node.click();await delay(30)}}
}

test('설정의 AI 도구 목록은 버전과 버튼을 한 줄씩 보여 주고 누른 도구만 업데이트한다',async t=>{
  const {state,posts,server,el,all,line,text,click}=await screen(t)
  assert.equal(el('#prefsGroupAi #cliTools').hidden,false)
  assert.equal(el('#cliTools h3').textContent,'AI 도구')
  assert.deepEqual(all('#cliActions button').map(node=>[node.textContent,node.disabled]),[['버전 확인',false],['모두 업데이트',false]])
  assert.deepEqual(['Codex','Claude','Grok','Gemini'].map(text),[['Codex CLI0.180.0 → 0.181.0','Orca가 관리'],['Claude Code2.1.358 → 2.1.360','업데이트'],
    ['Grok CLI2.0.25 · 최신 버전'],['Antigravity CLI1.6.6 · 최신 버전 알 수 없음','업데이트']])
  assert.deepEqual(all('#cliRows button').map(node=>[node.getAttribute('aria-label'),node.disabled]),
    [['Claude Code 업데이트',false],['Antigravity CLI 업데이트',false]])

  // The answer comes back with the tool being updated.
  state.cliUpdatesBlocked='updating'
  state.cliUpdates[1].updating=true
  await click(line('Claude').querySelector('button'))
  assert.deepEqual(posts,[['/cli-updates',{name:'Claude'}]])
  assert.equal(line('Claude').querySelector('button'),null)
  assert.equal(text('Claude')[1],'업데이트 중…')
  assert.ok(all('#cliTools button').every(node=>node.disabled))

  state.cliUpdatesBlocked=''
  Object.assign(state.cliUpdates[1],{updating:false,lastError:TOO_LONG+'\nnpm ERR! <b>EACCES</b>'})
  await globalThis.window.document.querySelector('#rescan').onclick()
  await delay(30)
  assert.equal(line('Claude').querySelector('.cli-error').textContent,'업데이트하지 못했습니다.'+TOO_LONG+'\nnpm ERR! <b>EACCES</b>')
  posts.length=0
  await click(el('#cliActions [data-cli=all]'))
  await click(el('#cliActions [data-cli=check]'))
  assert.deepEqual(posts,[['/cli-updates',{all:true}],['/cli-updates',{action:'check'}]])
  assert.equal(el('#cliActions [data-cli=check]').textContent,'버전 확인')

  server.refuse={reason:'실행 중이거나 대기 중인 작업이 있어 업데이트할 수 없습니다. 끝난 뒤 다시 시도하세요.'}
  await click(line('Gemini').querySelector('button'))
  assert.equal(el('#cliNote').textContent,server.refuse.reason)
})

test('작업이 있으면 업데이트 버튼을 끄고 이유를 적으며 영어 화면은 영어로만 보인다',async t=>{
  const {el,all,text}=await screen(t,{cliUpdatesBlocked:'tasks'},'en')
  assert.deepEqual(all('#cliActions button').map(node=>[node.textContent,node.disabled]),[['Check versions',false],['Update all',true]])
  assert.ok(all('#cliRows button').every(node=>node.disabled&&node.textContent==='Update'))
  assert.deepEqual([text('Codex')[1],text('Gemini')[0]],['Managed by Orca','Antigravity CLI1.6.6 · Newest version unknown'])
  assert.equal(el('#cliNote').textContent,'Tasks are running or queued, so updates are not available now.')
  assert.doesNotMatch(el('#cliTools').textContent,/[가-힣]/)
})

test('휴대폰에서는 버전만 보이고 버튼이 없다',async t=>{
  for(const extra of [{remote:true},{device:{name:'phone',role:'owner',expires:Date.now()+3600000}}])await t.test(Object.keys(extra)[0],async t=>{
    const {el,all,text}=await screen(t,{...extra,cliUpdatesBlocked:undefined})
    assert.equal(el('#cliTools').hidden,false)
    assert.equal(all('#cliRows .cli-row').length,4)
    assert.deepEqual(text('Claude'),['Claude Code2.1.358 → 2.1.360'])
    assert.deepEqual([all('#cliTools button').length,el('#cliNote').textContent],[0,''])
  })
})

const DISMISSED='anthias.cliUpdateDismissed'
const tool=(name,version,latest,more)=>({name,version,latest,updateAvailable:true,managedBy:null,updating:false,lastError:null,...more})
const FOUR=[tool('Codex','0.180.0','0.181.0'),tool('Claude','2.1.358','2.1.360'),tool('Grok','2.0.25','2.0.31'),tool('Gemini','1.6.6','1.7.0')]
const toast=({el})=>el('#cliToast').classList.contains('is-open')?el('#cliToast p').textContent:null

test('이 PC에서는 새 버전을 구석 알림으로 알리고 × 를 누를 때까지 둔다',async t=>{
  const view=await screen(t),{state,posts,el,window,refresh,click}=view
  // Codex belongs to Orca, Grok is up to date and Gemini's newest version is unknown.
  assert.equal(toast(view),'AI 도구 업데이트 · Claude Code 2.1.358 → 2.1.360')
  assert.deepEqual([el('#cliToast p').getAttribute('role'),el('#cliToast p').getAttribute('aria-live')],['status','polite'])
  assert.deepEqual([el('#cliToastOpen').textContent,el('#cliToastOpen').hidden,el('#cliToastClose').getAttribute('aria-label')],['업데이트',false,'알림 닫기'])
  assert.equal(el('#cliToast').contains(window.document.activeElement),false)

  // The same or another state redraws the page, but the words are not written again.
  let written=0
  const watch=new window.MutationObserver(records=>{written+=records.length})
  watch.observe(el('#cliToast p'),{childList:true,characterData:true,subtree:true})
  await refresh()
  state.checkedAt=Date.now()
  await refresh()
  watch.disconnect()
  assert.deepEqual([written,toast(view)!==null],[0,true])

  await click(el('#cliToastClose'))
  assert.equal(toast(view),null)
  assert.equal(el('#cliToast p').textContent,'')
  assert.deepEqual([el('#cliToastOpen').hidden,el('#cliToastClose').hidden],[true,true])
  assert.equal(window.localStorage.getItem(DISMISSED),'Claude@2.1.360')
  state.checkedAt++
  await refresh()
  assert.equal(toast(view),null)

  state.cliUpdates[1].latest='2.1.361'
  await refresh()
  assert.equal(toast(view),'AI 도구 업데이트 · Claude Code 2.1.358 → 2.1.361')
  await click(el('#cliToastClose'))
  Object.assign(state.cliUpdates[2],{latest:'2.0.31',updateAvailable:true})
  await refresh()
  assert.equal(toast(view),'AI 도구 업데이트 · Claude Code 2.1.358 → 2.1.361, Grok CLI 2.0.25 → 2.0.31')
  await click(el('#cliToastClose'))
  assert.equal(window.localStorage.getItem(DISMISSED),'Claude@2.1.361,Grok@2.0.31')
  // One of the closed tools was updated. Nothing new is left to tell.
  Object.assign(state.cliUpdates[1],{version:'2.1.361',updateAvailable:false})
  await refresh()
  assert.equal(toast(view),null)
  assert.deepEqual(posts,[])
})

test('닫은 알림은 새로 열어도 나오지 않고 도구는 셋까지만 적는다',async t=>{
  for(const [name,lang,stored,expected] of [
    ['한국어','ko',{},'AI 도구 업데이트 · Codex CLI 0.180.0 → 0.181.0, Claude Code 2.1.358 → 2.1.360, Grok CLI 2.0.25 → 2.0.31 외 1개'],
    ['영어','en',{},'AI tool updates · Codex CLI 0.180.0 → 0.181.0, Claude Code 2.1.358 → 2.1.360, Grok CLI 2.0.25 → 2.0.31 and 1 more'],
    ['모두 닫음','ko',{[DISMISSED]:'Claude@2.1.360,Codex@0.181.0,Gemini@1.7.0,Grok@2.0.31'},null],
    ['하나는 더 새 버전','ko',{[DISMISSED]:'Claude@2.1.359,Codex@0.181.0,Gemini@1.7.0,Grok@2.0.31'},'AI 도구 업데이트 · Codex CLI 0.180.0 → 0.181.0, Claude Code 2.1.358 → 2.1.360, Grok CLI 2.0.25 → 2.0.31 외 1개']
  ])await t.test(name,async t=>{
    const view=await screen(t,{cliUpdates:FOUR},lang,{'anthias.firstRunGuide.v1':'done',...stored})
    assert.equal(toast(view),expected)
    if(lang==='en')assert.deepEqual([view.el('#cliToastOpen').textContent,view.el('#cliToastClose').getAttribute('aria-label')],['Update','Close notification'])
  })
})

test('업데이트하는 동안에는 알림을 숨기고 끝나면 남은 도구만 알린다',async t=>{
  const view=await screen(t,{cliUpdates:structuredClone(FOUR.slice(1,3))}),{state,refresh}=view
  state.cliUpdatesBlocked='updating'
  await refresh()
  assert.equal(toast(view),null)
  state.cliUpdatesBlocked=''
  state.cliUpdates[0].updating=true
  await refresh()
  assert.equal(toast(view),null)
  Object.assign(state.cliUpdates[0],{version:'2.1.360',updateAvailable:false,updating:false})
  await refresh()
  assert.equal(toast(view),'AI 도구 업데이트 · Grok CLI 2.0.25 → 2.0.31')
})

test('알림의 업데이트는 설정의 AI 도구로 옮길 뿐 업데이트를 시작하지 않는다',async t=>{
  const view=await screen(t),{posts,el,window,click}=view,scrolled=[]
  window.Element.prototype.scrollIntoView=function(){scrolled.push(this.id)}
  assert.equal(el('#prefsPage').hidden,true)
  await click(el('#cliToastOpen'))
  assert.equal(el('#prefsPage').hidden,false)
  assert.equal(window.document.activeElement,el('#cliTools'))
  assert.equal(scrolled.at(-1),'cliTools')
  assert.deepEqual(posts,[])
  assert.notEqual(toast(view),null)
})

test('휴대폰, 로그인 화면과 첫 실행 안내에는 알림이 없다',async t=>{
  for(const extra of [{remote:true},{device:{name:'phone',role:'owner',expires:Date.now()+3600000}}])await t.test(Object.keys(extra)[0],async t=>{
    assert.equal(toast(await screen(t,{...extra,cliUpdatesBlocked:undefined})),null)
  })
  await t.test('첫 실행 카드',async t=>{
    const view=await screen(t,{},'ko',{})
    assert.equal(view.el('#firstRunGuide').hidden,false)
    assert.equal(toast(view),null)
    await view.click(view.el('#dismissFirstRun'))
    assert.notEqual(toast(view),null)
  })
  await t.test('시작 가이드와 로그인',async t=>{
    const view=await screen(t),{el}=view
    el('#intro').open=true
    await delay(10)
    assert.equal(toast(view),null)
    el('#intro').open=false
    await delay(10)
    assert.notEqual(toast(view),null)
    el('#room').hidden=true
    await delay(10)
    assert.equal(toast(view),null)
  })
})
