import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {once} from 'node:events'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {JSDOM} from 'jsdom'
import {exportHistory,mergeByDate,readHistory} from '../server/projects/history.js'
import {createSessionMemory} from '../server/memory/session-memory.js'
import {translate} from '../public/language.js'
import {resultActions,resultView,timelineRows} from '../public/detail.js'
import {threadState} from '../public/conversation.js'
import {freePort} from './free-port.js'

const project={id:'default',name:'앱'}
const step=(text='답변',more)=>({name:'Codex',role:'개발',status:'완료',started:1,finished:2,text,...more})
const task=(id,more)=>({id,projectId:'default',session:'기본',prompt:'요청 '+id,mode:'Auto',status:'완료',date:1000,steps:[step()],...more})
function memoryFor(t,entries=[]){
  const dir=mkdtempSync(tmpdir()+'/anthias-history-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=dir+'/memory.json'
  writeFileSync(file,JSON.stringify({version:1,entries}))
  return createSessionMemory(file)
}
const entry=(session,goal,more)=>({projectId:'default',session,remote:false,goal,turns:[{at:1,source:'web',prompt:goal,reply:'답'}],updatedAt:1,...more})

test('내보내기는 이 프로젝트의 끝난 작업만 담고 이 컴퓨터의 경로와 비밀값을 뺀다',()=>{
  const home=homedir(),hook='https://hooks.slack.com/services/T0/B0/abcdef'
  const secret='xoxb-'+'1'.repeat(12)
  const jobs=[
    task('done',{dir:home+'/.anthias/work/w-abc/repo',baseCommit:'base',recover:true,startStamp:'s',owner:'device:1',requestBrowser:'browser:1',
      requestId:'r1',requestedBy:'내 휴대폰',receipt:'x',meter:{used:['Codex']},trial:{pair:'p'},quotaUsed:{Codex:3},extendable:true,held:[{name:'Codex'}],excluded:[{name:'Codex'}],
      later:'모르는 필드',appliedHash:'h',ports:[{dir:home+'/old'}],prompt:`${home}/app/a.js 를 고쳐 줘 ${secret} ${hook}`,
      steps:[step(`${home}/app 과 ${home}x/other`,{events:[{text:home+'/log'}]})],
      parts:[{index:0,prompt:'나눈 작업',dir:home+'/lane',baseCommit:'b'}],
      attachments:[{id:'11111111-0000-4000-8000-000000000000',name:home+'/사진.png',image:true}]}),
    ...['실행 중','대기열','승인 대기','복구 대기'].map((status,i)=>task('open'+i,{status})),
    task('stopped',{status:'중단'}),task('other',{projectId:'second'})
  ]
  const file=exportHistory({project:{...project,root:home+'/app',policy:{rules:'비밀 규칙'}},jobs,sessions:[entry('기본',home+'/app 고치기')],now:5})
  assert.deepEqual([file.version,file.kind,file.exportedAt,file.project,'omitted' in file],[1,'anthias-history',5,{name:'앱'},false])
  assert.deepEqual(file.jobs.map(job=>job.id),['done','stopped'])
  const [job]=file.jobs
  assert.deepEqual(Object.keys(job).sort(),['attachments','date','id','mode','parts','prompt','session','status','steps'])
  assert.equal(job.prompt,'~/app/a.js 를 고쳐 줘 [비공개] [비공개]')
  assert.equal(job.steps[0].text,`~/app 과 ${home}x/other`)
  assert.equal(job.steps[0].events[0].text,'~/log')
  assert.deepEqual(job.parts,[{index:0,prompt:'나눈 작업'}])
  assert.deepEqual(job.attachments,[{name:'사진.png',image:true}])
  assert.equal(file.sessions[0].goal,'~/app 고치기')
  assert(!('projectId' in file.sessions[0])&&!('remote' in file.sessions[0]))
  assert.equal(jobs[0].dir,home+'/.anthias/work/w-abc/repo')
})

test('너무 큰 기록은 단계 로그를 먼저 빼고 그래도 크면 오래된 작업부터 뺀 수를 알린다',()=>{
  const jobs=[3,2,1].map(n=>task('j'+n,{date:n,steps:[step('가'.repeat(300),{events:[{text:'나'.repeat(2000)}]})]}))
  const slim=exportHistory({project,jobs,sessions:[],maxBytes:6000})
  assert.equal(slim.jobs.length,3)
  assert(slim.jobs.every(job=>!job.steps[0].events)&&!slim.omitted)
  const cut=exportHistory({project,jobs,sessions:[],maxBytes:2700})
  assert.deepEqual([cut.jobs.map(job=>job.id),cut.omitted],[['j3','j2'],1])
  assert(Buffer.byteLength(JSON.stringify(cut))<=2700)
})

test('가져오기는 현재 프로젝트의 끝난 기록으로 만들고 있는 작업과 세션 기억을 덮어쓰지 않는다',t=>{
  const sessionMemory=memoryFor(t,[entry('기본','이 컴퓨터의 목표',{projectId:'here'}),entry('기억만','같은 목표',{projectId:'here'})])
  const local=[task('mine',{projectId:'here',date:1500}),task('same',{projectId:'elsewhere',date:10})]
  const history={version:1,kind:'anthias-history',
    jobs:[task('a',{date:2000,dir:'/x',baseCommit:'b',recover:true,owner:'local',steps:[step('t',{status:'실행 중'})]}),
      task('a',{date:2000}),task('same'),task('b',{session:'새로운 대화',date:500,projectId:'../x'})],
    sessions:[entry('기본','다른 컴퓨터의 목표',{projectId:'default'}),entry('새로운 대화','새 목표'),entry('기억만','같은 목표')]}
  const {jobs,sessions}=readHistory(history,{projectId:'here',jobs:local,sessionMemory})
  assert.deepEqual(jobs.map(j=>[j.id,j.projectId,j.session,j.status,j.recover,j.imported,j.dir,j.baseCommit,j.owner]),[
    ['a','here','기본 (가져옴)','완료',false,true,undefined,undefined,undefined],
    ['b','here','새로운 대화','완료',false,true,undefined,undefined,undefined]])
  assert.equal(jobs[0].steps[0].status,'중단')
  const added=sessionMemory.add(sessions)
  assert.equal(added.count,2)
  assert.deepEqual(['기본','기본 (가져옴)','새로운 대화','기억만'].map(name=>sessionMemory.get('here',name).goal),['이 컴퓨터의 목표','다른 컴퓨터의 목표','새 목표','같은 목표'])
  const merged=mergeByDate(local,jobs)
  assert.deepEqual(merged.map(j=>j.id),['a','mine','b','same'])

  // The same file again adds nothing. A later one goes on in the chat that was imported first.
  assert.deepEqual(readHistory(history,{projectId:'here',jobs:merged,sessionMemory}),{jobs:[],sessions:[]})
  const later={...history,jobs:[task('c',{date:3000}),...history.jobs],sessions:[entry('기본','나중 목표')]}
  const next=readHistory(later,{projectId:'here',jobs:merged,sessionMemory})
  assert.deepEqual(next.jobs.map(j=>[j.id,j.session]),[['c','기본 (가져옴)']])
  assert.deepEqual(next.sessions,[])
  added.undo()
  assert.equal(sessionMemory.exists('here','새로운 대화'),false)
})

test('이름이 60자를 채워도 가져온 세션 이름은 한도 안에서 겹치지 않는다',t=>{
  const long='가'.repeat(60),sessionMemory=memoryFor(t)
  const jobs=[task('1',{session:long}),task('2',{session:long.slice(0,54)+' (가져옴)'})]
  const history={version:1,kind:'anthias-history',jobs:[task('n',{session:long})],sessions:[]}
  const [job]=readHistory(history,{projectId:'default',jobs,sessionMemory}).jobs
  assert(job.session.length<=60&&!jobs.some(j=>j.session===job.session))
  assert.match(job.session,/ \(가져옴 2\)$/)
})

test('형식이 다른 기록은 하나도 가져오지 않는다',t=>{
  const good={version:1,kind:'anthias-history',jobs:[task('a')],sessions:[]},sessionMemory=memoryFor(t)
  const read=history=>readHistory(history,{projectId:'default',jobs:[],sessionMemory})
  assert.equal(read(good).jobs.length,1)
  const bad=more=>({...good,jobs:[task('a'),task('b',more)]})
  for(const history of [undefined,null,[],{},{...good,version:2},{...good,kind:'x'},{...good,jobs:{}},{...good,sessions:undefined},{...good,sessions:[{}]},
    {...good,sessions:[entry('a','1'),entry('a','2')]},{...good,jobs:[null]},{...good,jobs:Array(5001).fill(task('a'))},
    bad({id:'../x'}),bad({id:1}),bad({prompt:undefined}),bad({date:'어제'}),bad({steps:undefined}),bad({steps:[null]}),bad({steps:[{text:{}}]}),
    bad({status:undefined}),bad({session:''}),bad({session:'가'.repeat(61)}),...['실행 중','대기열','승인 대기','복구 대기'].map(status=>bad({status}))])
    assert.throws(()=>read(history),undefined,JSON.stringify(history)?.slice(0,200))
})

test('가져온 결과는 기록으로만 보이고 확인할 일이나 반영 버튼을 만들지 않는다',()=>{
  const job=task('a',{imported:true,changed:true,validation:{ok:true},guidance:null})
  assert.deepEqual(resultView(job),{kind:'ready',title:'다른 Anthias에서 가져온 기록이에요',step:3})
  assert.deepEqual(resultActions(job),[])
  assert(!timelineRows(job).some(row=>row.label==='내 확인'))
  assert.deepEqual(threadState([job]),{kind:'idle',label:'',attention:false})
  assert.equal(threadState([{...job,status:'실패'}]).attention,false)
  assert.equal(threadState([{...job,imported:undefined}]).attention,true)
})

const unix={skip:process.platform==='win32'}
async function startServer(t,{jobs=[],entries=[]}={}){
  const cwd=realpathSync(mkdtempSync(tmpdir()+'/anthias-history-')),base=join(cwd,'.anthias',Buffer.from(cwd).toString('base64url'))
  execFileSync('git',['init','-q'],{cwd})
  execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test'],{cwd})
  mkdirSync(base,{recursive:true})
  writeFileSync(base+'/jobs.json',JSON.stringify(typeof jobs==='function'?jobs(cwd):jobs))
  writeFileSync(base+'/session-memory.json',JSON.stringify({version:1,entries}))
  writeFileSync(cwd+'/codex','#!/bin/sh\nif [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi\n[ "$1 $2" = "exec --json" ] || exit 1\nwhile [ -e "$HOME/hold" ]; do sleep 0.05; done\necho \'{"type":"item.completed","item":{"type":"agent_message","text":"done"}}\'\n',{mode:0o700})
  const port=await freePort(),local='http://127.0.0.1:'+port
  const proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}})
  t.after(()=>{proc.kill('SIGKILL');rmSync(cwd,{recursive:true,force:true})})
  await once(proc.stdout,'data')
  const request=async(path,body,expected=200,{key,origin=key?'http://127.0.0.1:'+(port+1):local}={})=>{
    const res=await fetch(origin+path,{method:body?'POST':'GET',body:body&&(typeof body==='string'?body:JSON.stringify(body)),
      headers:{origin:local,'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{})}})
    const data=await res.json()
    assert.equal(res.status,expected,path+' '+JSON.stringify(data).slice(0,300))
    return data
  }
  return {cwd,request,state:()=>request('/state'),saved:name=>JSON.parse(readFileSync(base+'/'+name,'utf8')),
    manage:(action,values,expected,as)=>request('/manage',{projectId:'default',action,...values},expected,as)}
}

test('서버: 한 컴퓨터에서 내보낸 대화를 다른 컴퓨터에서 가져와 끝난 대화로 본다',unix,async t=>{
  const [from,to]=await Promise.all([
    startServer(t,{jobs:cwd=>[task('new',{date:3000,changed:true,baseCommit:'b',dir:cwd+'/.anthias/work/w-1/repo',steps:[step(cwd+'/a.js 수정')]}),
      task('wait',{status:'대기열',when:Date.now()+3600000}),task('fail',{date:2000,session:'실패한 대화',status:'중단'}),task('foreign',{projectId:'second'})],
      entries:[entry('기본','옮길 목표'),entry('기본','원격 목표',{remote:true})]}),
    startServer(t,{jobs:[task('here',{date:2500})],entries:[entry('기본','여기 목표')]})
  ])
  const history=await from.manage('historyExport')
  assert.deepEqual(history.jobs.map(j=>j.id),['new','fail'])
  assert.deepEqual(history.sessions.map(s=>[s.session,s.goal]),[['기본','옮길 목표']])
  assert(!JSON.stringify(history).includes(from.cwd))
  const {key}=await from.state()
  await from.manage('historyExport',{},403,{key})

  // Refused input changes nothing.
  await to.manage('historyImport',{},400)
  await to.manage('historyImport',{history:{...history,jobs:[...history.jobs,{id:'x'}]}},400)
  await to.manage('historyImport',{history},403,{key:(await to.state()).key})
  await to.request('/manage',{projectId:'other',action:'historyImport',history},409)
  assert.deepEqual(to.saved('jobs.json').map(j=>j.id),['here'])

  // Only this action may send a long body.
  const long={...history,jobs:[...history.jobs,task('long',{date:1,steps:[step('가'.repeat(400000))]})]}
  await to.manage('export',{history:'x'.repeat(19000)},413)
  await to.request('/manage',JSON.stringify({projectId:'default',action:'historyImport',history:long}).replace(/}$/,',"action":"export"}'),413)
  assert.deepEqual(await to.manage('historyImport',{history:long}),{jobs:3,sessions:1})
  const {jobs,projectSummary,localUsage,sessionMemory}=await to.state()
  assert.deepEqual(jobs.map(j=>[j.id,j.session,j.status]),[['new','기본 (가져옴)','완료'],['here','기본','완료'],['fail','실패한 대화','중단'],['long','기본 (가져옴)','완료']])
  assert(jobs.filter(j=>j.id!=='here').every(j=>j.projectId==='default'&&j.imported&&j.recover===false&&!j.dir&&j.guidance===null))
  assert.equal(jobs[0].steps[0].text,'~/a.js 수정')
  assert.equal(projectSummary[0].attention,0)
  assert(localUsage)
  assert.deepEqual([sessionMemory.기본.goal,sessionMemory['기본 (가져옴)'].goal],['여기 목표','옮길 목표'])
  assert.deepEqual(to.saved('jobs.json').map(j=>j.id),['new','here','fail','long'])
  assert.equal(to.saved('session-memory.json').entries.length,2)
  assert.deepEqual(await to.manage('historyImport',{history:long}),{jobs:0,sessions:0})
  for(const action of ['resume','apply','undo','port'])await to.request('/control',{id:'new',action,prompt:'',hash:'h'},409)

  writeFileSync(to.cwd+'/hold','')
  const {id}=await to.request('/jobs',{prompt:'설명해 줘',mode:'Codex',session:'실행'},202)
  await to.manage('historyImport',{history},409)
  assert(!(await to.manage('historyExport')).jobs.some(j=>j.id===id))
  rmSync(to.cwd+'/hold')
  for(let i=0;i<200&&(await to.state()).jobs.find(j=>j.id===id).status==='실행 중';i++)await delay(50)
  assert.deepEqual(await to.manage('historyImport',{history}),{jobs:0,sessions:0})
})

test('설정의 대화 기록 버튼은 파일을 내려받고 고른 파일을 보고 있는 프로젝트로 가져온다',async t=>{
  const {window}=new JSDOM('<select id="quickRepo"></select><select id="repo"></select><div id="projectManager"></div><details id="projectAdvanced"><summary><span class="more-hint"></span></summary><div id="projectAdvancedBody"></div></details><div id="settingsBackup"></div><div id="switchNotice"></div><div id="creationSettings"></div><button id="threadManage"></button>',{url:'http://localhost'})
  const sent=[],alerts=[],saved=[],blobs=[]
  let answer=()=>Response.json({jobs:2,sessions:1}),refreshed=0
  const bindings={window,document:window.document,Option:window.Option,localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    fetch:async(url,init)=>{
      const body=JSON.parse(init.body)
      sent.push(body)
      return body.action==='historyExport'?Response.json({version:1,kind:'anthias-history',project:{name:'내 앱/1'},jobs:[],sessions:[],omitted:3}):answer()
    }}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  const {createObjectURL}=URL
  URL.createObjectURL=blob=>{blobs.push(blob);return 'blob:x'}
  t.after(()=>{
    URL.createObjectURL=createObjectURL
    for(const [key,descriptor] of old)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]
    window.close()
  })
  window.alert=text=>alerts.push(text)
  window.HTMLAnchorElement.prototype.click=function(){saved.push(this.download)}
  const {mountManagement}=await import('../public/manage.js')
  const mount=state=>mountManagement({projectId:'a',project:'내 앱',projects:[{id:'a',name:'내 앱'}],providers:[],...state},()=>({}),async()=>{refreshed++})
  const panel=document.querySelector('#settingsBackup'),buttons=()=>[...panel.querySelectorAll('button')]
  mount()
  assert.deepEqual(buttons().map(b=>b.textContent),['백업 다운로드','백업 복원','대화 기록 내보내기','대화 기록 가져오기'])

  await buttons()[2].onclick()
  assert.equal(saved.length,1)
  assert.match(saved[0],/^anthias-history-내 앱-1-\d{4}-\d\d-\d\d\.json$/)
  assert.equal(JSON.parse(await blobs[0].text()).kind,'anthias-history')
  assert.deepEqual([alerts.pop(),refreshed],['파일이 너무 커서 오래된 대화 3개는 뺐습니다.',0])

  const file=panel.querySelectorAll('input[type=file]')[1]
  const choose=async(text,size=text.length)=>{
    Object.defineProperty(file,'files',{configurable:true,value:[{size,text:async()=>text}]})
    await file.onchange()
    return alerts.pop()
  }
  assert.equal(await choose('{"version":1}'),'대화 2개를 가져왔습니다')
  assert.deepEqual([sent.at(-1),refreshed],[{action:'historyImport',projectId:'a',history:{version:1}},1])
  const count=sent.length
  assert.equal(await choose('not json'),'대화 기록 파일이 아니거나 형식이 맞지 않습니다.')
  assert.match(await choose('{}',21*1024*1024),/20MB/)
  assert.equal(sent.length,count)
  for(const [status,text] of [[400,/형식이 맞지 않습니다/],[409,/작업 중/],[413,/20MB/]]){
    answer=()=>Response.json({},{status})
    assert.match(await choose('{}'),text)
  }
  answer=()=>Response.json({jobs:0,sessions:0})
  assert.equal(await choose('{}'),'새로 가져올 대화가 없습니다')
  assert.equal(buttons()[3].disabled,false)

  mount({device:{id:'d',role:'owner'}})
  assert.equal(panel.hidden,true)
  document.documentElement.lang='en'
  assert.equal(translate('대화 1개를 가져왔습니다'),'Imported 1 chat')
  assert.equal(await choose('{}'),'There are no new chats to import')
})
