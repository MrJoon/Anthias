import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {devices} from '../server/remote/devices.js'
import {git} from '../server/projects/workspace.js'

// Real server and authentication with in-memory HTTP transport, like continuation.test.js.
// The clock can be moved, because sign-in codes are limited to one per minute.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[],now=Date.now
let skew=0,code
Date.now=()=>now()+skew
globalThis.fetch=async(url,{body})=>{
  code=/(\\d{8})/.exec(JSON.parse(body).text)?.[1]??code
  return new Response('ok')
}
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,body,secret,later})=>{
  if(later){skew+=later;return process.send({})}
  if(url==='code')return process.send({data:code})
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
const busy=['실행 중','대기열','복구 대기']

async function server(t,rows=[]){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-owner-')))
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
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT';;
  exec) echo '// edit' >> app.js
    echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}';;
  *) exit 1;;
esac
`,{mode:0o700})
  const base=join(home,'.anthias',Buffer.from(root).toString('base64url')),file=join(base,'jobs.json')
  fs.mkdirSync(base,{recursive:true})
  fs.writeFileSync(file,JSON.stringify(rows))
  const issue=role=>devices(join(base,'devices.json')).issue({name:'Phone',role,days:1,pin:randomUUID()},'default')
  const phones={first:issue('member'),second:issue('member'),owner:issue('owner')}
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
  async function boot(){
    await stop()
    child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
      cwd:root,stdio:['ignore','ignore','inherit','ipc'],
      env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8'}
    })
    assert.equal((await once(child,'message'))[0],'ready')
    await request('/state')
  }
  await boot()
  const find=async id=>(await request('/state')).jobs.find(j=>j.id===id)
  async function wait(id,status='완료'){
    for(let i=0;i<400;i++){
      const job=await find(id)
      if(!busy.includes(job.status)){
        assert.equal(job.status,status,JSON.stringify(job))
        return job
      }
      await delay(25)
    }
    assert.fail('작업 시간 초과')
  }
  const submit=(secret,extra={},status=202)=>request('/jobs',{mode:'Codex',prompt:'app.js 코드를 수정해 줘',...extra},status,secret)
  // Member devices always need approval first.
  async function approved(secret,extra){
    const {id,status}=await submit(secret,extra)
    assert.equal(status,'승인 대기')
    await request('/decision',{id,action:'approve'})
    return wait(id)
  }
  async function refused(secret,id){
    assert.equal((await submit(secret,{continueFrom:id},409)).error,'invalid_parent')
  }
  async function slack(){
    const {id}=await request('/auth/code',{},200,'')
    const {data:code}=await send({url:'code'})
    await send({later:61000})
    return (await request('/auth/verify',{id,code},200,'')).secret
  }
  async function grant(){
    await request('/grant',{action:'away'})
    return (await request('/state')).grant.secret
  }
  const saved=()=>JSON.parse(fs.readFileSync(file,'utf8'))
  const rewrite=async change=>{
    await stop()
    fs.writeFileSync(file,JSON.stringify(saved().map(change)))
    await boot()
  }
  return {...phones,request,submit,approved,refused,wait,find,slack,grant,saved,rewrite,boot,stop}
}

test('이름 없는 원격 세션은 서로의 작업을 이어받지 못하고 키 원문을 저장하지 않는다',unix,async t=>{
  const s=await server(t)
  const url=['https:','','hooks.slack.com','services','TEST','CHANNEL','FAKE'].join('/')
  await s.request('/slack',{action:'save',url,alerts:false,mode:'direct',language:'ko'})
  const one=await s.slack(),two=await s.slack()
  const {id}=await s.submit(one)
  await s.wait(id)
  await s.refused(two,id)
  const key=await s.grant()
  await s.refused(key,id)
  const next=await s.submit(one,{continueFrom:id})
  assert.equal((await s.wait(next.id)).parentId,id)

  // The same holds between temporary keys, including a later one.
  const mine=await s.submit(key)
  await s.wait(mine.id)
  await s.refused(one,mine.id)
  const later=await s.grant()
  await s.refused(later,mine.id)

  const owners=Object.fromEntries(s.saved().map(j=>[j.id,j.owner]))
  assert.match(owners[id],/^slack:/)
  assert.equal(owners[next.id],owners[id])
  assert.match(owners[mine.id],/^grant:/)
  const stored=JSON.stringify(s.saved()),shown=JSON.stringify([(await s.request('/state')).jobs,(await s.request('/state',undefined,200,later)).jobs])
  for(const secret of [one,two,key,later]){
    assert.ok(!stored.includes(secret))
    assert.ok(!shown.includes(secret))
  }
  for(const owner of Object.values(owners))assert.ok(!shown.includes(owner))
})

test('이름이 같아도 다른 기기는 거부하고 같은 기기는 재시작 뒤에도 이어간다',unix,async t=>{
  const s=await server(t),{first,second,owner}=s
  assert.equal(first.name,second.name)
  const {id}=await s.approved(first.secret)
  await s.refused(second.secret,id)

  // Pending and queued work keeps its owner through a restart.
  const requestId=randomUUID()
  const pending=await s.submit(first.secret,{continueFrom:id,requestId})
  const queued=await s.submit(owner.secret,{queue:true,when:Date.now()+3600000,session:'later'})
  assert.equal(queued.status,'대기열')
  await s.boot()
  const owners=Object.fromEntries(s.saved().map(j=>[j.id,j.owner]))
  assert.deepEqual(owners,{[id]:'device:'+first.id,[pending.id]:'device:'+first.id,[queued.id]:'device:'+owner.id})
  const status=secret=>s.request('/request-status',{requestIds:[requestId]},200,secret)
  assert.deepEqual(await status(first.secret),{requests:[{requestId,status:'approval',jobId:pending.id}]})
  assert.deepEqual(await status(second.secret),{requests:[{requestId,status:'missing'}]})
  await s.request('/decision',{id:pending.id,action:'approve'})
  assert.equal((await s.wait(pending.id)).parentId,id)
  await s.refused(second.secret,pending.id)

  // This computer and owner phones continue any result, as before.
  assert.equal((await s.wait((await s.submit(undefined,{continueFrom:id})).id)).parentId,id)
  assert.equal((await s.wait((await s.submit(owner.secret,{continueFrom:id})).id)).parentId,id)
})

test('소유자 ID가 없는 과거 원격 작업은 원격에서 거부하고 로컬에서는 이어간다',unix,async t=>{
  const s=await server(t),{first}=s
  const {id}=await s.approved(first.secret)
  const waiting=await s.submit(first.secret,{continueFrom:id})
  await s.rewrite(({owner,...job})=>job)
  await s.refused(first.secret,id)
  // Filed before the upgrade and approved after it: the check runs again at the start.
  await s.request('/decision',{id:waiting.id,action:'approve'})
  assert.match((await s.wait(waiting.id,'중단')).note,/이어갈 수 있는/)
  assert.equal((await s.wait((await s.submit(undefined,{continueFrom:id})).id)).parentId,id)

  // A device id saved by the previous version identifies the owner just as well.
  await s.rewrite(job=>job.id===id?{...job,requestOwner:'device:'+first.id}:job)
  assert.equal((await s.submit(first.secret,{continueFrom:id})).status,'승인 대기')
  await s.refused(s.second.secret,id)
})

test('원격 응답에는 검증 로그가 없고 로컬과 소유자 기기에는 그대로 있다',unix,async t=>{
  const LOG='RAW-TEST-LOG /Users/me/private',output='not ok 1 '+LOG
  const tests={ran:true,skipped:false,ok:false,command:'npm test',code:1,timedOut:false,truncated:false,durationMs:12,reason:'failed',summary:'실패 '+LOG,output}
  const validation={ok:false,summary:'검증 실패: '+output,checked:3,syntaxOk:true,tests,repaired:false,retested:true}
  const handoff={from:'Codex',reason:'테스트 실패',repair:true,summary:'실패한 테스트 출력\n'+output}
  const job={id:randomUUID(),projectId:'default',session:'기본',mode:'Auto',prompt:'수정',date:1,status:'검증 실패',validation,
    steps:[{name:'Claude',role:'개발',status:'완료',text:'고쳤습니다.',handoff}]}
  const plain={...job,id:randomUUID(),validation:undefined}
  const s=await server(t,[job,plain])
  for(const secret of [s.first.secret,await s.grant()]){
    const state=await s.request('/state',undefined,200,secret)
    assert.ok(!JSON.stringify(state).includes('RAW-TEST-LOG'))
    const row=state.jobs.find(j=>j.id===job.id)
    assert.deepEqual(row.validation,{ok:false,checked:3,syntaxOk:true,repaired:false,retested:true,
      tests:{ran:true,skipped:false,ok:false,reason:'failed',code:1,timedOut:false,durationMs:12}})
    assert.deepEqual(row.steps[0].handoff,{from:'Codex',reason:'테스트 실패',repair:true})
    assert.equal(row.steps[0].text,'고쳤습니다.')
    assert.ok(!('validation' in state.jobs.find(j=>j.id===plain.id)))
  }
  for(const secret of [undefined,s.owner.secret]){
    const row=(await s.request('/state',undefined,200,secret)).jobs.find(j=>j.id===job.id)
    assert.deepEqual(row.validation,validation)
    assert.deepEqual(row.steps[0].handoff,handoff)
  }
})
