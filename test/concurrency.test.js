import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {withProvider} from '../server/ai/provider-slots.js'
import {freePort} from './free-port.js'

test('AI별 호출은 취소된 순번을 건너뛰고 예외가 발생해도 다음 호출을 시작한다',async()=>{
  const calls=[],logs=[]
  const hold=Promise.withResolvers()
  const controller=new AbortController()
  const start=(id,signal)=>withProvider('Codex',{signal,log:msg=>logs.push(msg)},()=>{
    calls.push(id)
    if(id==='fail')throw Error('failed')
    return hold.promise
  })
  const first=start(1),second=start(2)
  const cancelled=start(3,controller.signal)
  const failed=start('fail'),last=start(4)
  assert.equal(await withProvider('Claude',{},()=>42),42)
  assert.deepEqual(calls,[1,2])
  assert.deepEqual(logs,Array(3).fill('Codex 사용 순서 대기'))
  controller.abort()
  assert.equal((await cancelled).ok,false)
  hold.resolve()
  await assert.rejects(failed,/failed/)
  await Promise.all([first,second,last])
  assert.deepEqual(calls,[1,2,'fail',4])
})

async function until(read){
  for(let i=0;i<200;i++){
    const value=await read()
    if(value)return value
    await delay(50)
  }
  assert.fail('서버 작업 대기 시간 초과')
}

async function fixture(t){
  const home=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'anthias-slots-')))
  const cwd=path.join(home,'repo')
  fs.mkdirSync(cwd)
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  fs.writeFileSync(cwd+'/app.js','export const x = 1\n')
  git('add','app.js')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture')
  fs.writeFileSync(home+'/codex',`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT'; exit 0 ;;
  exec) ;;
  *) exit 1 ;;
esac
for arg do request="$arg"; done
id=\${request##*TAG-}
echo started >> "$HOME/start-$id"
while [ ! -f "$HOME/end-$id" ]; do sleep 0.05; done
echo 'export const x = 2' > app.js
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":2,"output_tokens":1}}'
`,{mode:0o700})
  const port=await freePort()
  const jobsFile=home+'/.anthias/'+Buffer.from(cwd).toString('base64url')+'/jobs.json'
  let child
  async function shutdown(){
    if(child?.exitCode===null&&child.signalCode===null){
      child.kill()
      await once(child,'exit')
    }
  }
  t.after(async()=>{
    await shutdown()
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
  })
  async function request(url,body,status=200,secret){
    const origin='http://127.0.0.1:'+(port+Number(!!secret))
    const headers={origin,'content-type':'application/json','x-anthias-project':'default'}
    if(secret)headers.authorization='Bearer '+secret
    const response=await fetch(origin+url,{method:body?'POST':'GET',body:JSON.stringify(body),headers})
    const result=await response.json()
    assert.equal(response.status,status,url+' '+response.status)
    return result
  }
  const state=()=>request('/state')
  async function boot(){
    child=spawn(process.execPath,[path.resolve('server.js')],{
      cwd,env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}
    })
    const ready=await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>null)])
    assert.ok(ready,'테스트 서버 시작 실패')
    assert.deepEqual((await state()).available,['Codex'])
  }
  await boot()
  const submit=(session,tag,options={},secret,status=202)=>request('/jobs',{
    session,mode:'Codex',prompt:'app.js 수정해 줘 TAG-'+tag,...options
  },status,secret)
  const control=(job,action,extra={},status=200)=>request('/control',{id:job.id,action,...extra},status)
  const find=async job=>(await state()).jobs.find(j=>j.id===job.id)
  const wait=(job,status)=>until(async()=>{
    const current=await find(job)
    return current?.status===status&&current
  })
  const started=tag=>fs.existsSync(home+'/start-'+tag)
  const finish=tag=>fs.writeFileSync(home+'/end-'+tag,'')
  const saved=()=>JSON.parse(fs.readFileSync(jobsFile))
  return {cwd,boot,shutdown,request,state,submit,control,find,wait,started,finish,saved,jobsFile}
}

const unix={skip:process.platform==='win32'}
test('서버가 대화별 순서를 지키고 다른 대화 실행 중에도 반영과 되돌리기를 허용한다',unix,async t=>{
  const {cwd,request,state,submit,control,find,wait,started,finish,saved}=await fixture(t)
  assert.deepEqual((await state()).limits,{session:1,project:3,server:4,provider:2})
  const owner=await request('/devices',{action:'issue',projectId:'default',name:'test',role:'owner',pin:'12345678',days:1},201)
  const member=await request('/devices',{action:'issue',projectId:'default',name:'member',role:'member',days:1},201)
  await request('/grant',{action:'request'})
  const {secret}=(await state()).grant
  const pending=await submit('D','pending',{},secret)
  assert.equal(pending.status,'승인 대기')
  const a=await submit('A','a'),b=await submit('B','b')
  await until(()=>started('a')&&started('b'))
  assert.equal((await find(a)).status,'실행 중')
  assert.equal((await find(b)).status,'실행 중')
  const a2=await submit('A','a2')
  // Filing a request that waits for approval never needs a free slot.
  const filed=await submit('C','member',{},member.secret)
  assert.equal(filed.status,'승인 대기')
  await request('/decision',{id:filed.id,action:'reject'})
  const third=await submit('C','third')
  assert.equal(third.status,'실행 중')
  const c=await submit('E','c',{},owner.secret)
  assert.deepEqual([a2.status,c.status],['대기열','대기열'])
  assert.equal((await find(c)).remote,false)
  assert.equal((await find(a2)).waiting,'session')
  assert.equal((await find(c)).waiting,'project')
  assert.ok(saved().every(j=>!('waiting' in j)))
  const remote=await request('/state',undefined,200,secret)
  assert.ok(!remote.limits&&remote.jobs.every(j=>!('waiting' in j)))
  // A pre-approved key would start at once, so it is told to come back later.
  await request('/grant',{action:'away',hours:1,limit:3})
  const away=(await state()).grant.secret
  assert.deepEqual(await submit('A','remote',{},away,409),{error:'busy',reason:'session'})
  assert.deepEqual(await submit('F','remote',{},away,409),{error:'busy',reason:'project'})
  const approve={id:pending.id,action:'approve'}
  assert.deepEqual(await request('/decision',approve,409),{error:'busy',reason:'project'})
  await control(third,'stop')
  await wait(third,'중단')
  await control(b,'stop')
  await wait(b,'중단')
  await until(()=>started('c'))
  assert.equal((await find(a)).status,'실행 중')
  assert.equal(started('a2'),false)
  finish('a')
  const done=await wait(a,'완료')
  assert.equal(done.meter.reason,'동시 실행')
  await until(()=>started('a2'))
  assert.deepEqual(await control(a,'resume',{prompt:''},409),{error:'busy',reason:'session'})
  const {hash,diff}=await request('/diff/'+a.id)
  assert.match(diff,/x = 2/)
  await control(a,'apply',{hash})
  assert.match(fs.readFileSync(cwd+'/app.js','utf8'),/x = 2/)
  await control(a,'undo')
  await control(a2,'stop')
  await wait(a2,'중단')
  await request('/decision',approve)
  await until(()=>started('pending'))
  assert.equal((await find(c)).status,'실행 중')
})

test('두 CLI가 실행 중이면 대화 호출은 기다리고 취소 시 다음 순번에 자리를 넘긴다',unix,async t=>{
  const {request,state,submit,find,control,wait,started,finish}=await fixture(t)
  await request('/main-chat',{name:'Codex'})
  const a=await submit('A','a'),b=await submit('B','b')
  await until(()=>started('a')&&started('b'))
  const waiting=async job=>(await find(job)).steps[0]?.events?.some(e=>e.message==='Codex 사용 순서 대기')
  const chat=await submit('C','chat',{chat:true})
  await until(()=>waiting(chat))
  const next=await submit('D','next',{chat:true})
  const extra=await submit('G','extra',{chat:true})
  assert.deepEqual([chat.status,next.status,extra.status],['실행 중','실행 중','대기열'])
  assert.equal((await find(extra)).waiting,'server')
  await until(()=>waiting(next))
  assert.equal(started('chat'),false)
  await request('/queue/cancel',{id:extra.id})
  await control(chat,'stop')
  await wait(chat,'중단')
  assert.equal(await waiting(next),true)
  assert.equal(started('next'),false)
  finish('a')
  await until(()=>started('next'))
  assert.equal(started('chat'),false)
  assert.equal((await find(b)).status,'실행 중')
  await wait(a,'완료')

  await request('/hub',{projectId:'default',action:'settings',memory:'',roles:{},unknownLimit:1})
  const timed=await submit('E','timed',{mode:'Auto',deadline:Date.now()+1500})
  await until(()=>waiting(timed))
  await wait(timed,'시간 종료')
  assert.equal(started('timed'),false)
  assert.equal((await state()).hub.unknownCalls||0,0)
  const retry=await submit('F','retry',{mode:'Auto'})
  await until(()=>waiting(retry))
  await control(b,'stop')
  await until(()=>started('retry'))
  assert.equal((await state()).hub.unknownCalls,1)
})

test('재시작하면 같은 프로젝트의 두 대화를 모두 한 번씩만 복구한다',unix,async t=>{
  const {boot,shutdown,submit,find,started,saved,jobsFile,control}=await fixture(t)
  const a=await submit('A','a',{recover:true}),b=await submit('B','b',{recover:true})
  await until(()=>started('a')&&started('b'))
  await shutdown()
  assert.ok(saved().every(job=>job.status==='복구 대기'))
  // Simulate two more interrupted conversations from a previous configuration.
  const rows=saved()
  const [c,d]=['c','d'].map(tag=>{
    const job={...rows[0],session:tag.toUpperCase(),id:tag,prompt:'app.js 수정해 줘 TAG-'+tag,dir:rows[0].dir+'-'+tag}
    fs.cpSync(rows[0].dir,job.dir,{recursive:true})
    return job
  })
  fs.writeFileSync(jobsFile,JSON.stringify([...rows,c,d]))
  await boot()
  await until(()=>saved().filter(j=>j.recovered&&j.steps.length===2).length===3)
  assert.equal((await find(d)).status,'복구 대기')
  assert.equal(started('d'),false)
  await submit('E','locked',{},undefined,409)
  for(const job of [a,b,c]){
    const current=await find(job)
    assert.equal(current.status,'실행 중')
    assert.deepEqual(current.steps.map(s=>s.status),['중단','실행 중'])
  }
  await control(c,'stop')
  await until(async()=>(await find(d)).recovered)
  await shutdown()
  await boot()
  assert.ok(saved().every(job=>job.status==='중단'&&job.steps.length===2))
})
