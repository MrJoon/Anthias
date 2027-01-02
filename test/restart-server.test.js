import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {createRestart} from '../server/jobs/restart.js'
import {SlackAccess} from '../server/notify/slack-access.js'
import {runBridge} from '../bridge.mjs'

test('예약 갱신은 첫 대기 목록과 타이머 하나만 유지하고 새 기한에 강제 종료한다',()=>{
  const jobs=[{},{}],timers=new Map()
  let time=1700000000000,stops=0
  const restart=createRestart({
    pending:()=>jobs,shutdown:()=>stops++,clock:()=>time,
    setTimer(fn,ms){const id=Symbol();timers.set(id,{fn,at:time+ms});return id},
    clearTimer:id=>timers.delete(id)
  })
  const tick=ms=>{
    time+=ms
    for(const {fn,at} of timers.values())if(at<=time)fn()
  }
  restart.schedule({wait:1})
  tick(30000)
  jobs.push({})
  restart.finished(jobs[0])
  const next=restart.schedule({wait:2})
  assert.deepEqual(next,{scheduledAt:time,deadline:time+120000,running:1})
  assert.equal(timers.size,1)
  assert.ok(restart.allows(jobs[1]))
  assert.ok(!restart.allows(jobs[2]))
  tick(119999)
  assert.equal(stops,0)
  tick(1)
  assert.equal(stops,1)
  assert.equal(timers.size,0)
  restart.finished(jobs[1])
  restart.schedule({wait:1})
  restart.cancel()
  tick(60000)
  assert.equal(stops,1)
  assert.equal(restart.state(),null)
  assert.ok(restart.allows(jobs[2]))
})

function temp(t){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-restart-')))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:5}))
  return home
}

test('Slack 서버 종료는 예약 재시작만 별도 표시한다',async t=>{
  const home=temp(t)
  for(const [systemLanguage,ordinary,scheduled] of [
    ['ko','서버 종료','서버 종료 · 예약 재시작'],
    ['en','Server stopped','Server stopped · Scheduled restart']
  ]){
    const sent=[]
    const slack=new SlackAccess(join(home,'slack.json'),async(_,text)=>sent.push(text),undefined,undefined,undefined,{systemLanguage})
    slack.notifications=true
    slack.events={server:true}
    await slack.notifyServer('stop')
    await slack.notifyServer('stop',true)
    assert.deepEqual(sent,[ordinary,scheduled])
  }
})

// Bind both listeners to ephemeral ports. On hosts that prohibit loopback sockets,
// use the same handlers over IPC, as in continuation.test.js.
const serve=`
import fs from 'node:fs'
import http from 'node:http'
import {Readable} from 'node:stream'
const servers=[],ports=[]
// One minute is the shortest wait the server accepts, so only that timer is shortened.
const minute=Number(process.env.TEST_MINUTE_MS),later=globalThis.setTimeout
if(minute)globalThis.setTimeout=(fn,ms,...rest)=>later(fn,ms===60000?minute:ms,...rest)
// Never reach a real webhook. Job alerts answer slower than the 0.5 second exit delay.
globalThis.fetch=async(url,{body})=>{
  // The external address answers through the tunnel.
  if(String(url).includes('.trycloudflare.com'))return new Response('ok')
  const parsed=JSON.parse(body)
  const all=[parsed.text,...(parsed.blocks||[]).flatMap(b=>b.text?[b.text.text]:(b.elements||[]).map(e=>e.text))].filter(Boolean).join('\\n')
  if(/#[0-9a-f]{8}\\b/.test(all))await new Promise(done=>later(done,1500))
  fs.appendFileSync(process.env.HOME+'/alerts',all+'\\n')
  return new Response('ok')
}
const listen=http.Server.prototype.listen
http.Server.prototype.listen=function(port,host,ready){
  const index=servers.push(this)-1
  const reject=this.listeners('error')[0]
  this.removeListener('error',reject)
  this.once('error',error=>{
    if(!['EPERM','EACCES'].includes(error.code))return reject(error)
    ports[index]=null
    ready()
  })
  return listen.call(this,0,host,()=>{ports[index]=this.address().port;ready()})
}
await import(process.argv[1])
process.on('message',({index,url,method,headers,body})=>{
  const req=Object.assign(Readable.from(body?[body]:[]),{url,method,headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  servers[index].emit('request',req,{setHeader(){},writeHead(code){status=code},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send(ports)
`

async function fixture(t,env={}){
  let child,exit,ports
  t.after(async()=>{
    if(child?.exitCode===null&&child.signalCode===null){child.kill();await exit}
  })
  const home=temp(t),cwd=join(home,'repo')
  execFileSync('git',['clone','-q','--no-local','--depth=1','--no-checkout',join(import.meta.dirname,'..'),cwd])
  const file=join(home,'.anthias',Buffer.from(cwd).toString('base64url'),'jobs.json')
  const saved=id=>JSON.parse(fs.readFileSync(file)).find(job=>job.id===id)
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT'; exit 0;;
  exec) ;;
  *) exit 1;;
esac
for arg do prompt="$arg"; done
case "$prompt" in
  *HOLD_FIRST*) while [ -d "$HOME" ] && [ ! -f "$HOME/release" ]; do sleep 0.05; done;;
esac
echo changed > restart-fixture.txt
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
`,{mode:0o700})
  const stopped=async()=>assert.deepEqual(await exit,[0,null])
  async function boot(){
    child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
      cwd,env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',...env},
      stdio:['ignore','ignore','inherit','ipc']
    })
    exit=once(child,'exit')
    const message=once(child,'message')
    ports=await Promise.race([message.then(([value])=>value),exit.then(()=>null)])
    assert.ok(ports,'테스트 서버 시작 실패')
    if(ports.includes(null))t.diagnostic('임시 포트 권한 제한으로 메모리 HTTP 사용')
  }
  async function send(index,url,{method,headers,body}){
    if(child.exitCode!==null)throw TypeError('fetch failed')
    const port=ports[index],host='127.0.0.1:'+(port||4317+index),origin='http://'+host
    headers={...headers,host,origin}
    if(port){
      const res=await fetch(origin+url,{method,headers,body})
      return {status:res.status,data:await res.json()}
    }
    const message=once(child,'message')
    child.send({index,url,method,headers,body})
    return (await message)[0]
  }
  async function request(url,input,status=200,secret,method=input===undefined?'GET':'POST'){
    const headers={'x-anthias-project':'default'}
    if(input!==undefined)headers['content-type']='application/json'
    if(secret)headers.authorization='Bearer '+secret
    const response=await send(Number(!!secret),url,{method,headers,body:JSON.stringify(input)})
    assert.equal(response.status,status,url)
    return response.data
  }
  await boot()
  const state=secret=>request('/state',undefined,200,secret)
  const submit=(prompt,session,secret,extra={})=>request('/jobs',{prompt,session,mode:'Codex',...extra},202,secret)
  const cancel=(secret,status=200)=>request('/restart',undefined,status,secret,'DELETE')
  const release=()=>fs.writeFileSync(join(home,'release'),'')
  const finished=async(id,status)=>{
    for(let i=0;i<200&&saved(id).status!==status;i++)await delay(40)
    assert.equal(saved(id).status,status)
  }
  const alerts=()=>fs.readFileSync(join(home,'alerts'),'utf8')
  return {home,kill:()=>child.kill(),send,request,state,submit,cancel,boot,stopped,saved,release,finished,alerts}
}
// Run the real bridge against the real server; `sleep` drives the server between polls.
async function bridge(s,args,{secret='',sleep=async()=>{}}={}){
  let out='',err=''
  const code=await runBridge(args,{baseUrl:secret?'https://example.test':'http://127.0.0.1:4317',apiKey:secret,localKey:'',worker:false,sleep,
    stdout:{write:text=>{out+=text}},stderr:{write:text=>{err+=text}},
    fetchImpl:async(url,init)=>{
      const {status,data}=await s.send(Number(!!secret),new URL(url).pathname,init)
      return Response.json(data,{status})
    }})
  return {code,out,err}
}

const unix={skip:process.platform==='win32',timeout:30000}

test('예약 전 실행·대기 작업이 끝나면 종료하고 새 프로세스가 보류 작업을 실행한다',unix,async t=>{
  const s=await fixture(t)
  const first=await s.state()
  assert.equal(first.restart,null)
  assert.equal(first.canRestart,true)
  assert.ok(first.bootId)
  const a=await s.submit('HOLD_FIRST','same')
  const b=await s.submit('second','same')
  const later=await s.submit('later','later',undefined,{queue:true,when:Date.now()+600000})
  assert.equal(a.status,'실행 중')
  assert.equal(b.status,'대기열')
  const {restart}=await s.request('/restart',{})
  assert.equal(restart.running,3)
  assert.equal(restart.deadline-restart.scheduledAt,30*60000)
  const held=await s.submit('held','free')
  assert.equal(held.status,'대기열')
  assert.deepEqual((await s.state()).restart,restart)
  await s.request('/queue/cancel',{id:later.id})
  assert.equal((await s.state()).restart.running,2)
  const renewed=await s.request('/restart',{wait:120})
  assert.equal(renewed.restart.running,2)
  assert.equal(renewed.restart.deadline-renewed.restart.scheduledAt,120*60000)
  s.release()
  await s.stopped()
  for(const job of [a,b])assert.equal(s.saved(job.id).status,'완료')
  assert.equal(s.saved(held.id).status,'대기열')
  assert.equal(s.saved(held.id).started,undefined)
  await s.boot()
  const next=await s.state()
  assert.notEqual(next.bootId,first.bootId)
  assert.equal(next.restart,null)
  await s.finished(held.id,'완료')
})

test('wait 검증, 소유자와 일반 원격 권한, 취소 즉시 재개, now 응답 후 종료',unix,async t=>{
  const s=await fixture(t)
  for(const wait of [0,121,'30',null,true])await s.request('/restart',{wait},400)
  await s.request('/restart',{now:'true'},400)
  assert.equal((await s.state()).restart,null)
  const device=async role=>(await s.request('/devices',{action:'issue',projectId:'default',name:role,role,days:1,pin:'test-only'},201)).secret
  const owner=await device('owner'),member=await device('member')
  assert.equal((await s.state(owner)).canRestart,true)
  assert.equal((await s.state(member)).canRestart,false)
  await s.request('/restart',{},403,member)
  await s.cancel(member,403)
  const earlier=await s.submit('later','one',undefined,{queue:true,when:Date.now()+50000})
  const {restart}=await s.request('/restart',{wait:1},200,owner)
  assert.equal(restart.running,1)
  assert.deepEqual((await s.state(member)).restart,restart)
  await s.cancel(member,403)
  await s.request('/restart',{now:true},403,member)
  await s.request('/restart',{wait:0},400)
  assert.deepEqual((await s.state()).restart,restart)
  const refused=await s.request('/jobs',{prompt:'test',mode:'Codex'},503,member)
  assert.match(refused.reason,/재시작/)
  const held=await s.submit('HOLD_FIRST','two',owner)
  assert.equal(held.status,'대기열')
  assert.equal((await s.state()).restart.running,1)
  assert.deepEqual(await s.cancel(owner),{restart:null})
  assert.equal(s.saved(held.id).status,'실행 중')
  assert.deepEqual(await s.cancel(),{restart:null})
  assert.equal((await s.state()).restart,null)
  await s.request('/queue/cancel',{id:earlier.id})
  const immediate=await s.request('/restart',{now:true})
  assert.equal(immediate.restart.running,1)
  assert.equal(immediate.restart.deadline,immediate.restart.scheduledAt)
  await s.stopped()
})

test('마지막 기존 대기 작업을 취소하면 재시작한다',unix,async t=>{
  const s=await fixture(t)
  const job=await s.submit('later','one',undefined,{queue:true,when:Date.now()+600000})
  await s.request('/restart',{})
  await s.request('/queue/cancel',{id:job.id})
  await s.stopped()
  assert.equal(s.saved(job.id).status,'취소됨')
})

test('실행할 작업이 없으면 승인 대기 중인 원격 요청을 그대로 두고 종료한다',unix,async t=>{
  const s=await fixture(t)
  await s.request('/grant',{action:'request'})
  const pending=await s.submit('needs approval','one',(await s.state()).grant.secret)
  assert.equal(pending.status,'승인 대기')
  assert.equal((await s.request('/restart',{})).restart.running,0)
  await s.stopped()
  assert.equal(s.saved(pending.id).status,'승인 대기')
})

test('기한이 지나면 실행 중 작업을 중단하고, 재시작 뒤 대기열과 자동 재개 작업을 시작한다',unix,async t=>{
  const s=await fixture(t,{TEST_MINUTE_MS:'700'})
  const cut=await s.submit('HOLD_FIRST cut','one')
  const recover=await s.submit('HOLD_FIRST recover','two',undefined,{recover:true})
  const queued=await s.submit('queued','one')
  const {restart}=await s.request('/restart',{wait:1})
  assert.equal(restart.running,3)
  assert.equal(restart.deadline-restart.scheduledAt,60000)
  const held=await s.submit('held','three')
  await s.stopped()
  assert.equal(s.saved(cut.id).status,'중단')
  assert.equal(s.saved(recover.id).status,'복구 대기')
  for(const job of [queued,held])assert.equal(s.saved(job.id).status,'대기열')
  s.release()
  await s.boot()
  for(const job of [recover,queued,held])await s.finished(job.id,'완료')
  assert.equal(s.saved(cut.id).status,'중단')
})

test('예약 중에는 승인·재개·최신 원본 맞추기를 503으로 미루고 거절은 허용한다',unix,async t=>{
  const s=await fixture(t)
  await s.request('/grant',{action:'request'})
  const {secret}=(await s.state()).grant
  const pending=await s.submit('needs approval','one',secret)
  const done=await s.submit('done','two')
  await s.finished(done.id,'완료')
  await s.submit('later','three',undefined,{queue:true,when:Date.now()+600000})
  await s.request('/restart',{})
  for(const [url,body,key] of [
    ['/decision',{id:pending.id,action:'approve'}],
    ['/control',{id:done.id,action:'resume',prompt:''}],
    ['/control',{id:done.id,action:'port'}],
    ['/jobs',{prompt:'another',mode:'Codex'},secret],
  ])assert.match((await s.request(url,body,503,key)).reason,/재시작/)
  assert.equal(s.saved(pending.id).status,'승인 대기')
  await s.request('/decision',{id:pending.id,action:'reject'})
  assert.equal(s.saved(pending.id).status,'거절')
  await s.cancel()
})

test('bridge restart가 실제 서버의 예약·취소·권한·재시작 완료를 처리한다',unix,async t=>{
  const s=await fixture(t)
  const device=async role=>(await s.request('/devices',{action:'issue',projectId:'default',name:role,role,days:1,pin:'test-only'},201)).secret
  const owner=await device('owner'),member=await device('member')
  await s.submit('HOLD_FIRST','one')
  await s.request('/restart',{})
  const denied=await bridge(s,['restart','--cancel'],{secret:member})
  assert.equal(denied.code,1)
  assert.match(denied.err,/소유자 기기에서만/)
  const cancelled=await bridge(s,['restart','--cancel'],{secret:owner})
  assert.equal(cancelled.code,0,cancelled.err)
  assert.match(cancelled.out,/예약을 취소했습니다/)
  assert.equal((await s.state()).restart,null)
  let step=0
  const {code,out,err}=await bridge(s,['restart','--wait','5'],{sleep:async()=>{
    step++
    if(step===1){s.release();await s.stopped()}
    if(step===2)await s.boot()
  }})
  assert.equal(code,0,err)
  assert.match(out,/작업 1개 끝나면 재시작[^]*연결이 끊겼습니다[^]*재시작 완료/)
})

test('예약 재시작은 마지막 작업의 완료 알림을 보내고 종료 알림에 표시한다',unix,async t=>{
  const s=await fixture(t)
  const url=['https:','','hooks.slack.com','services','TEST','CHANNEL','FAKE'].join('/')
  await s.request('/slack',{action:'save',url,alerts:false,mode:'off',language:'ko'})
  await s.request('/slack',{action:'notifications',enabled:true,events:{complete:true,failed:false,approval:false,quota:false,server:true},language:'ko'})
  const job=await s.submit('HOLD_FIRST','one')
  await s.request('/restart',{})
  s.release()
  await s.stopped()
  assert.equal(s.saved(job.id).status,'완료')
  assert.match(s.alerts(),/서버 종료 · 예약 재시작/)
  assert.ok(s.alerts().includes(job.id.slice(0,8)),s.alerts())
})

test('예약 재시작과 종료 신호 뒤에도 외부 주소와 cloudflared가 그대로이고 끄면 종료한다',unix,async t=>{
  const s=await fixture(t)
  // A stand-in for ps: some test sandboxes refuse to run the real one.
  fs.writeFileSync(join(s.home,'ps'),'#!/bin/sh\nfor pid do :; done\ni=0\nwhile [ $i -lt 40 ] && [ ! -s "$HOME/ps-$pid" ]; do i=$((i+1)); sleep 0.1; done\ncat "$HOME/ps-$pid"\n',{mode:0o700})
  fs.writeFileSync(join(s.home,'cloudflared'),`#!/bin/sh
echo "$0 $*" > "$HOME/ps-$$"
echo "INF |  https://fake-$$.trycloudflare.com  |" >&2
trap 'exit 0' TERM
while [ -d "$HOME" ]; do sleep 0.05; done
`,{mode:0o700})
  // Only this computer may download and install it, so not even an owner's phone can.
  const {secret}=await s.request('/devices',{action:'issue',projectId:'default',name:'owner',role:'owner',days:1,pin:'test-only'},201)
  for(const action of ['install','start'])await s.request('/tunnel',{action},403,secret)
  assert.equal((await s.state()).tunnel.state,'stopped')
  // It is already there, so nothing is downloaded and remote access just turns on.
  const {tunnel}=await s.request('/tunnel',{action:'install'})
  assert.equal(tunnel.state,'running')
  const pid=Number(/fake-(\d+)/.exec(tunnel.url)[1])
  const resumed=async()=>{
    let now
    for(let i=0;i<100&&(now=(await s.state()).tunnel).state!=='running';i++)await delay(40)
    assert.deepEqual(now,tunnel)
    process.kill(pid,0)
  }
  await s.request('/restart',{now:true})
  await s.stopped()
  await s.boot()
  await resumed()
  s.kill()
  await s.stopped()
  await s.boot()
  await resumed()
  assert.equal((await s.request('/tunnel',{action:'stop'})).tunnel.state,'stopped')
  for(let i=0;i<100;i++){
    try{process.kill(pid,0)}catch{break}
    await delay(40)
  }
  assert.throws(()=>process.kill(pid,0))
})
