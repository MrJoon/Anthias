import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {devices} from './devices.js'
import {git} from './workspace.js'
import {learn} from './public/routing.js'

// Real server and authentication with mock CLIs and in-memory HTTP transport, like remote-owner.test.js.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[],now=Date.now,sent=[]
let skew=0
Date.now=()=>now()+skew
globalThis.fetch=async(url,{body})=>{
  sent.push(JSON.parse(body).text)
  return new Response('ok')
}
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,body,secret,later})=>{
  if(later){skew+=later;return process.send({})}
  if(url==='sent')return process.send({data:sent})
  const external=secret!==undefined,host=external?'phone.example':'127.0.0.1:4317'
  const headers={host,origin:(external?'https://':'http://')+host,'content-type':'application/json','x-anthias-project':'default'}
  if(secret)headers.authorization='Bearer '+secret
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method:body?'POST':'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handlers[Number(external)](req,{setHeader(){},writeHead(value){status=value},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
const unix={skip:process.platform==='win32',timeout:60000}
const REFUSED='토의는 이 컴퓨터나 소유자 기기에서만 시작할 수 있습니다.'
const TOPIC='변수 이름 규칙을 어떻게 정할까'
const ROLE='토의 의견'
const hook=['https:','','hooks.slack.com','services','TEST','CHANNEL','FAKE'].join('/')

// Each call records its folder, the files in it and its prompt. "<name>.fail" makes a CLI fail and
// "<name>.hold" keeps it running until it is stopped.
const mock=(home,name,answer)=>`
  for last do :; done
  { echo "===${name}"; pwd -P; echo "files:$(ls -A | tr '\\n' ',')"; echo "args:$*"; printf '%s\\n' "$last"; } > "${home}/calls/${name}-$$"
  [ -f "${home}/${name}.fail" ] && exit 1
  while [ -f "${home}/${name}.hold" ]; do sleep 0.05; done
  case "$last" in *"코드나 파일을 읽지 마세요"*) ;; *) echo '// edit' >> app.js;; esac
  ${answer}`

async function server(t,rows=[]){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-talk-server-')))
  let child
  async function stop(){
    if(child?.exitCode===null&&child.signalCode===null){
      child.kill('SIGKILL')
      await once(child,'exit')
    }
  }
  t.after(async()=>{await stop();fs.rmSync(home,{recursive:true,force:true,maxRetries:5})})
  const root=join(home,'source')
  git(home,['init','-q','source'])
  fs.writeFileSync(join(root,'app.js'),'const base = 1\n')
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])
  fs.mkdirSync(join(home,'calls'))
  const quota=JSON.stringify({status:'ok',usedPercent:10,resetsAt:new Date(Date.now()+6*86400000).toISOString()})
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
login) echo 'Logged in using ChatGPT';;
exec) ${mock(home,'codex',`echo '{"type":"item.completed","item":{"type":"agent_message","text":"CODEX-SAYS 짧게 쓰자\\\\n[결정] 규칙 확정"}}'`)};;
*) exit 1;;
esac
`,{mode:0o700})
  fs.writeFileSync(join(home,'grok'),`#!/bin/sh
case "$*" in
*"usage --json"*) echo '${quota}';;
*stream-json*) ${mock(home,'grok',`echo '{"type":"result","subtype":"success","is_error":false,"result":"GROK-SAYS 길게 쓰자"}'`)};;
*) echo OK;;
esac
`,{mode:0o700})
  const base=join(home,'.anthias',Buffer.from(root).toString('base64url')),file=join(base,'jobs.json')
  fs.mkdirSync(base,{recursive:true})
  fs.writeFileSync(file,JSON.stringify(rows))
  const issue=role=>devices(join(base,'devices.json')).issue({name:'Phone',role,days:1,pin:randomUUID()},'default')
  const phones={member:issue('member'),owner:issue('owner')}
  async function send(message){
    const answer=once(child,'message')
    child.send(message)
    return (await answer)[0]
  }
  async function request(url,body,expected=200,secret){
    const {status,data}=await send({url,body,secret})
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  }
  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('./server.js',import.meta.url).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',LANG:'ko_KR.UTF-8'}
  })
  assert.equal((await once(child,'message'))[0],'ready')
  const state=secret=>request('/state',undefined,200,secret)
  async function until(check,label){
    for(let i=0;i<400;i++){
      const value=await check()
      if(value)return value
      await delay(25)
    }
    assert.fail(label)
  }
  await until(async()=>(await state()).available.length===2,'서버 준비 실패')
  const find=async(id,secret)=>(await state(secret)).jobs.find(j=>j.id===id)
  const settled=id=>until(async()=>{
    const job=await find(id)
    return !['승인 대기','대기열','실행 중'].includes(job.status)&&job.meter?.reason!=='조회 대기'&&job
  },'작업 미완료')
  const post=(body,status=202,secret)=>request('/jobs',{prompt:TOPIC,mode:'Talk',...body},status,secret)
  return {
    ...phones,home,root,state,request,until,find,settled,post,
    work:async(body,secret)=>settled((await post(body,202,secret)).id),
    flag:name=>fs.writeFileSync(join(home,name),''),
    clear:name=>fs.rmSync(join(home,name),{force:true}),
    sent:async()=>(await send({url:'sent'})).data,
    saved:()=>JSON.parse(fs.readFileSync(file,'utf8')),
    memory:async(session,secret)=>(await request('/sessions/memory?session='+encodeURIComponent(session),undefined,200,secret)).entry,
    // The project memory that later work reads, as one string.
    projectMemory(){
      const dir=join(base,'memory')
      return fs.existsSync(dir)?fs.readdirSync(dir,{recursive:true}).map(f=>join(dir,f)).filter(f=>fs.statSync(f).isFile()).map(f=>fs.readFileSync(f,'utf8')).join('\n'):''
    },
    calls(){
      const dir=join(home,'calls')
      const rows=fs.readdirSync(dir).map(f=>fs.readFileSync(join(dir,f),'utf8').split('\n')).map(([name,cwd,files,args,...prompt])=>({name:name.slice(3),cwd,files:files.slice(6),args,prompt:prompt.join('\n')}))
      for(const f of fs.readdirSync(dir))fs.rmSync(join(dir,f))
      return rows.sort((a,b)=>a.name.localeCompare(b.name))
    },
    leftovers:()=>fs.readdirSync(home).filter(f=>f.startsWith('anthias-talk-')),
    async slack(){
      const {id}=await request('/auth/code',{},200,'')
      const code=(await send({url:'sent'})).data.findLast(text=>/\d{8}/.test(text)).match(/\d{8}/)[0]
      await send({later:61000})
      return (await request('/auth/verify',{id,code},200,'')).secret
    },
    async grant(){
      await request('/grant',{action:'away'})
      return (await state()).grant.secret
    }
  }
}

test('토의는 로컬과 소유자 기기만 시작하고 원격 기기·임시 키·Slack은 어떤 경로로도 409로 거절된다',unix,async t=>{
  // As if a request had been waiting for approval already.
  const waiting={id:randomUUID(),projectId:'default',session:'대기',mode:'Talk',prompt:TOPIC,remote:true,date:1,status:'승인 대기',steps:[]}
  const s=await server(t,[waiting])
  assert.equal((await s.work({session:'로컬'})).status,'완료')
  const owned=await s.work({session:'소유자'},s.owner.secret)
  assert.equal(owned.status,'완료')
  assert.equal(owned.remote,false)

  await s.request('/slack',{action:'save',url:hook,alerts:false,mode:'direct',language:'ko'})
  const secrets=[s.member.secret,await s.grant(),await s.slack()],count=s.saved().length
  for(const secret of secrets){
    for(const extra of [{},{chat:true},{continueFrom:owned.id},{resolve:true},{queue:true},{requestId:randomUUID()}])
      assert.equal((await s.post(extra,409,secret)).reason,REFUSED)
    // The task row offers no way to run it again either.
    assert.deepEqual((await s.find(waiting.id,secret))?.guidance?.actions??[],[])
  }
  assert.equal(s.saved().length,count)
  await s.request('/decision',{id:waiting.id,action:'approve'},409)
  assert.equal((await s.find(waiting.id)).status,'승인 대기')

  // It cannot take over a change, carry files, or be resumed, steered and integrated like development.
  await s.post({continueFrom:owned.id},400)
  await s.post({prompt:'@uploads 자료를 보고 말해 줘'},400)
  await s.post({attachments:['x']},400)
  await s.post({designId:'x'},400)
  await s.post({mode:'Auto',continueFrom:owned.id,session:'소유자'},409)
  for(const action of ['resume','apply','commit','publish','port','undo'])await s.request('/control',{id:owned.id,action,prompt:''},409)
  await s.request('/diff/'+owned.id,undefined,409)
  await s.request('/diff/'+owned.id+'/lane/1',undefined,404)
  await s.request('/capture',{projectId:'default',id:owned.id},409)
  await s.request('/jobs/'+owned.id+'/grade',{result:'pass'},409)
})

test('토의는 빈 폴더에서 세션 기억만 받아 AI마다 한 번 말하고 폴더를 지운다',unix,async t=>{
  const s=await server(t)
  await s.request('/hub',{projectId:'default',action:'settings',memory:'PROJECT-MEMORY',roles:{},unknownLimit:0})
  await s.request('/sessions/memory',{action:'save',session:'기본',goal:'SESSION-GOAL 이름 규칙',decisions:['SESSION-DECISION 영어만 사용']})
  await s.request('/manage',{projectId:'default',id:'default',action:'policy',policy:{rules:'PROJECT-RULES',allowRemote:true}})
  s.calls()
  const job=await s.work({repair:true,recover:true})
  assert.equal(job.status,'완료',JSON.stringify(job))
  assert.deepEqual(job.steps.map(x=>[x.name,x.role,x.status]).sort(),[['Codex',ROLE,'완료'],['Grok',ROLE,'완료']])
  const calls=s.calls()
  assert.deepEqual(calls.map(c=>c.name),['codex','grok'])
  for(const {cwd,files,prompt} of calls){
    assert.match(cwd,/\/anthias-talk-\w+$/)
    assert.equal(files,'')
    assert.match(prompt,/SESSION-GOAL/)
    assert.match(prompt,/SESSION-DECISION/)
    assert.match(prompt,/코드나 파일을 읽지 마세요/)
    assert.doesNotMatch(prompt,/코딩 에이전트 컨텍스트|저장소 개요|app\.js|PROJECT-/)
  }
  assert.match(calls[0].args,/--sandbox read-only --skip-git-repo-check/)
  assert.deepEqual(s.leftovers(),[])
  assert.equal(fs.existsSync(join(s.home,'.anthias/work')),false)
  // Nothing that assumes a copy of the project ran or was recorded.
  for(const key of ['dir','baseCommit','validation','quality','changed','reaction','trial','risky'])assert.equal(key in job,false,key)
  assert.equal(job.repair,false)
  assert.equal(job.recover,false)
  assert.ok(job.contextInfo.chars>0)

  // The same session still develops in a copy of the project, with its code context.
  const dev=await s.work({mode:'Codex',prompt:'app.js 코드를 수정해 줘'})
  assert.equal(dev.status,'완료')
  const [call]=s.calls()
  assert.match(call.prompt,/코딩 에이전트 컨텍스트/)
  assert.match(call.prompt,/PROJECT-RULES[\s\S]*PROJECT-MEMORY/)
  assert.doesNotMatch(call.args,/skip-git-repo-check/)
})

test('토의는 학습·반응·Slack 알림·프로젝트 공통 기억에서 빠지고 세션 기억에는 한 줄만 남긴다',unix,async t=>{
  const s=await server(t)
  await s.request('/slack',{action:'save',url:hook,alerts:false,mode:'view',language:'ko'})
  await s.request('/slack',{action:'notifications',projectId:'default',enabled:true,events:{complete:true,failed:true,approval:true,quota:false,server:false}})
  const dev=await s.work({mode:'Codex',prompt:'app.js 코드를 수정해 줘'})
  await s.until(async()=>(await s.sent()).some(text=>text.includes('Codex')),'개발 알림 없음')
  const notices=(await s.sent()).length,before=JSON.stringify(learn(s.saved()))
  s.calls()

  // Sounds like a complaint about the task above, but a Talk never judges it.
  const job=await s.work({prompt:'아까 거 안 되네, 이름 규칙을 어떻게 할까'})
  assert.equal(job.status,'완료')
  for(const {prompt} of s.calls())assert.doesNotMatch(prompt,/\[반응:|직전 작업 요청/)
  assert.equal('reaction' in job,false)
  assert.equal(JSON.stringify(learn(s.saved())),before)

  const {turns,decisions,openIssues}=await s.memory('기본')
  assert.equal(turns.length,2)
  assert.equal(turns[1].mode,'Talk')
  assert.match(turns[1].reply,/^토의 의견\(합의 아님\) .*CODEX-SAYS/)
  assert.match(turns[1].reply,/GROK-SAYS/)
  assert.doesNotMatch(turns[1].reply,/규칙 확정/)
  // The development answer carried the same tag, so the only decision there is comes from it.
  assert.deepEqual(decisions.map(d=>d.text),['규칙 확정'])
  assert.deepEqual(openIssues,[])

  // A follow-up collects project memory from earlier tasks. In a session with only a Talk there is nothing.
  await s.work({session:'토의만'})
  s.calls()
  await s.work({mode:'Grok',session:'토의만',prompt:'이어서 app.js 코드를 수정해 줘'})
  const [{prompt}]=s.calls()
  assert.match(prompt,/토의 의견\(합의 아님\)/)
  assert.doesNotMatch(prompt,/규칙 확정/)
  assert.doesNotMatch(s.projectMemory(),/규칙 확정|SAYS/)

  await s.until(async()=>(await s.sent()).some(text=>text.includes('Grok')),'이후 개발 알림 없음')
  assert.equal((await s.sent()).length,notices+1)
  assert.ok((await s.sent()).every(text=>!/Talk|SAYS/.test(text)))
  assert.equal((await s.find(dev.id)).status,'완료')
})

test('중단·실패한 토의는 폴더를 지우고 마지막 발언을 세션 기억에 남기지 않는다',unix,async t=>{
  const s=await server(t)
  s.flag('grok.hold')
  const {id}=await s.post({session:'멈춤'})
  await s.until(async()=>(await s.find(id)).steps.find(x=>x.name==='Codex')?.status==='완료','첫 발언 없음')
  assert.equal(s.leftovers().length,1)
  // A running Talk takes no extra instructions.
  await s.request('/control',{id,action:'steer',text:'더 해 줘'},409)
  await s.request('/control',{id,action:'stop'})
  const stopped=await s.settled(id)
  assert.equal(stopped.status,'중단')
  assert.equal(stopped.stoppedByUser,true)
  assert.deepEqual(stopped.steps.map(x=>[x.name,x.status]).sort(),[['Codex','완료'],['Grok','중단']])
  assert.deepEqual((await s.memory('멈춤')).turns,[])
  assert.deepEqual(s.leftovers(),[])
  s.clear('grok.hold')

  // One of two failed: the opinion is shown but it is not a normal end.
  s.flag('grok.fail')
  const partial=await s.work({session:'일부'})
  assert.equal(partial.status,'검토 필요')
  assert.match(partial.note,/Codex 1개만 모여.*Grok\(실패\)/)
  assert.deepEqual((await s.memory('일부')).turns,[])
  s.flag('codex.fail')
  const failed=await s.work({session:'실패'})
  assert.equal(failed.status,'중단')
  assert.deepEqual((await s.memory('실패')).turns,[])
  assert.deepEqual(s.leftovers(),[])
  assert.deepEqual(failed.guidance.actions.filter(a=>a!=='check-connection'),['retry'])
})

test('토의 발언은 원격 기기의 어떤 응답에도 나오지 않고 로컬과 소유자 기기에는 보인다',unix,async t=>{
  const s=await server(t)
  await s.request('/slack',{action:'save',url:hook,alerts:false,mode:'direct',language:'ko'})
  const requestId=randomUUID(),job=await s.work({requestId})
  assert.equal(job.status,'완료')
  s.flag('grok.hold')
  const {id:running}=await s.post({session:'진행'})
  await s.until(async()=>(await s.find(running)).steps.find(x=>x.name==='Codex')?.status==='완료','첫 발언 없음')

  for(const secret of [s.member.secret,await s.grant(),await s.slack()]){
    const state=await s.state(secret)
    // Finished and running ones alike: the task is listed, but nothing that was said.
    for(const id of [job.id,running]){
      const row=state.jobs.find(j=>j.id===id)
      assert.equal(row.mode,'Talk')
      assert.equal(row.steps.length,2)
      assert.ok(row.steps.every(x=>x.text===''&&x.role===ROLE))
    }
    assert.doesNotMatch(JSON.stringify(state),/SAYS|규칙 확정/)
    const others=[await s.request('/request-status',{requestIds:[requestId]},200,secret),await s.request('/sessions/memory?session='+encodeURIComponent('기본'),undefined,200,secret)]
    assert.doesNotMatch(JSON.stringify(others),/SAYS|규칙 확정/)
    await s.request('/diff/'+job.id,undefined,403,secret)
    await s.request('/jobs/project/'+job.id,undefined,403,secret)
  }
  // A remote task in the same session is not told about it either.
  s.clear('grok.hold')
  await s.settled(running)
  s.calls()
  const asked=await s.post({mode:'Codex',prompt:'app.js 코드를 수정해 줘'},202,s.member.secret)
  await s.request('/decision',{id:asked.id,action:'approve'})
  await s.settled(asked.id)
  assert.doesNotMatch(JSON.stringify(s.calls()),/SAYS/)

  for(const secret of [undefined,s.owner.secret]){
    const texts=(await s.find(job.id,secret)).steps.map(x=>x.text).join('\n')
    assert.match(texts,/CODEX-SAYS/)
    assert.match(texts,/GROK-SAYS/)
  }
})
