import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {createRestart} from '../server/jobs/restart.js'
import {needsPin} from '../server/remote/devices.js'
import {authorized,connectSession} from '../public/auth.js'
import {git} from '../server/projects/workspace.js'

// Real server and authentication with in-memory HTTP transport, like remote-owner.test.js.
// Only the three-minute limit of `npm test` is shortened, and only where a test asks for it.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[],limit=Number(process.env.TEST_LIMIT_MS),later=globalThis.setTimeout
if(limit)globalThis.setTimeout=(fn,ms,...rest)=>later(fn,ms===180000?limit:ms,...rest)
globalThis.fetch=async()=>new Response('ok')
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,method,body,secret,pin})=>{
  const external=secret!==undefined,host=external?'phone.example':'127.0.0.1:4317'
  const headers={host,origin:(external?'https://':'http://')+host,'content-type':'application/json','x-anthias-project':'default'}
  if(secret)headers.authorization='Bearer '+secret
  if(pin!==undefined)headers['x-anthias-confirm']=pin
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method,headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handlers[Number(external)](req,{setHeader(){},writeHead(value){status=value},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
// Files in the home folder steer the mock CLI: `hold` keeps a task running, and `usage` picks how
// the next usage reading behaves (slow, hang or fail).
const cli=`#!/bin/sh
tool=$(basename "$0")
case "$1" in
  login) echo 'Logged in using ChatGPT'; exit 0;;
  auth) echo '{"loggedIn":true,"subscriptionType":"pro"}'; exit 0;;
  app-server)
    left=20
    case "$(cat "$HOME/usage" 2>/dev/null)" in
      slow) sleep 2; left=30;;
      hang) while [ -f "$HOME/usage" ]; do sleep 0.1; done; exit 1;;
      fail) exit 1;;
    esac
    printf '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":%s,"resetsAt":4102444800}}}}\\n' "$left"
    exit 0;;
esac
[ "$tool" = claude ] || [ "$1" = exec ] || exit 1
for arg do prompt="$arg"; done
answer=done
case "$prompt" in
  *'이전 교차 검토의 모든 항목'*) answer='[충족] #1 확인\\\\n[미충족] #2 npm test 시간 초과';;
  *'개발자 요약만 믿지 말고'*) answer=$(cat "$HOME/verdict");;
  *'해당 부분만 정확히'*) printf '%s' "$prompt" > "$HOME/critique"; echo '// fixed' >> app.js;;
  *'자동 검증 실패 —'*) echo repair >> "$HOME/repairs"; cat "$HOME/repaired" > mode;;
  *) echo '// edit' >> app.js; if [ -f "$HOME/mode" ]; then cat "$HOME/mode" > mode; fi;;
esac
while [ -f "$HOME/hold" ]; do sleep 0.05; done
if [ "$tool" = codex ]; then
  printf '{"type":"item.completed","item":{"type":"agent_message","text":"%s"}}\\n' "$answer"
else
  printf '{"type":"result","subtype":"success","is_error":false,"result":"%s"}\\n' "$answer"
fi
`
const check=`case "$(cat mode)" in
  slow) echo RAW-TEST-LOG; sleep 30;;
  broken) echo RAW-TEST-LOG; exit 1;;
esac
`
const unix={skip:process.platform==='win32',timeout:60000}
const PIN='암호 test-only'

async function server(t,{tools=['codex'],files={},env={}}={}){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-safety-')))
  let child,exit
  t.after(async()=>{
    if(child?.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exit}
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
  })
  const write=(name,value='')=>fs.writeFileSync(join(home,name),value)
  const root=join(home,'source')
  git(home,['init','-q','source'])
  for(const [name,value] of Object.entries({'app.js':'const base = 1\n','mode':'ok\n','check.sh':check,
    'package.json':JSON.stringify({scripts:{test:'sh check.sh'}})}))fs.writeFileSync(join(root,name),value)
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])
  for(const tool of tools)fs.writeFileSync(join(home,tool),cli,{mode:0o700})
  for(const [name,value] of Object.entries(files))write(name,value)
  const file=join(home,'.anthias',Buffer.from(root).toString('base64url'),'jobs.json')
  async function boot(){
    child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
      cwd:root,stdio:['ignore','ignore','inherit','ipc'],
      env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8',...env}
    })
    exit=once(child,'exit')
    assert.equal((await once(child,'message'))[0],'ready')
    await request('/state')
  }
  async function request(url,body,{status=200,secret,pin,method=body?'POST':'GET'}={}){
    const answer=once(child,'message')
    child.send({url,method,body,secret,pin})
    const [reply]=await answer
    assert.equal(reply.status,status,url+' '+JSON.stringify(reply.data))
    return reply.data
  }
  await boot()
  const rows=()=>JSON.parse(fs.readFileSync(file))
  const saved=id=>rows().find(job=>job.id===id)
  async function finished(id,status){
    for(let i=0;i<800&&['실행 중','대기열','복구 대기'].includes(saved(id).status);i++)await delay(25)
    assert.equal(saved(id).status,status,JSON.stringify(saved(id)))
    return saved(id)
  }
  return {home,file,write,boot,request,rows,saved,finished,
    submit:(extra={})=>request('/jobs',{mode:'Codex',prompt:'app.js 코드를 수정해 줘',...extra},{status:202}),
    remove:name=>fs.rmSync(join(home,name),{force:true}),
    read:name=>fs.existsSync(join(home,name))?fs.readFileSync(join(home,name),'utf8'):'',
    stopped:async()=>assert.deepEqual(await exit,[0,null]),
    device:async role=>(await request('/devices',{action:'issue',projectId:'default',name:role,role,days:1,pin:PIN},{status:201})).secret}
}
// Finish the only running task while a restart waits for it, and time the exit.
async function restartAfter(s,usage){
  s.write('hold')
  const {id}=await s.submit()
  // The first reading is taken before the CLI starts, so the mock must see the task running first.
  for(let i=0;i<400&&!s.saved(id).steps.some(step=>step.status==='실행 중');i++)await delay(25)
  await s.request('/restart',{})
  s.write('usage',usage)
  s.remove('hold')
  await s.finished(id,'완료')
  const from=Date.now()
  await s.stopped()
  return {job:s.saved(id),took:Date.now()-from}
}

test('예약 재시작은 마지막 작업의 사용량 측정이 끝나 저장된 뒤 종료한다',unix,async t=>{
  const {job,took}=await restartAfter(await server(t),'slow')
  assert.ok(took>1000&&took<6500,String(took))
  assert.deepEqual(job.quotaUsed,{Codex:10})
  assert.equal(job.meter.rows.Codex.five.delta,10)
})

test('사용량 측정이 끝나지 않아도 제한 시간이 지나면 종료한다',unix,async t=>{
  const {job,took}=await restartAfter(await server(t),'hang')
  assert.ok(took>4000&&took<10000,String(took))
  assert.equal(job.quotaUsed,undefined)
})

test('사용량 측정이 실패하면 제한 시간을 채우지 않고 종료한다',unix,async t=>{
  const {job,took}=await restartAfter(await server(t),'fail')
  assert.ok(took<4000,String(took))
  assert.notEqual(job.meter.rows?.Codex?.five?.delta,10)
})

test('소유자 기기의 즉시 재시작만 PIN을 요구한다',unix,async t=>{
  assert.equal(needsPin('/restart',{now:true}),true)
  for(const body of [{},{wait:5},{now:false}])assert.equal(needsPin('/restart',body),false)

  const s=await server(t,{files:{hold:''}})
  const secret=await s.device('owner'),member=await s.device('member'),pin=encodeURIComponent(PIN)
  const restart=async()=>(await s.request('/state')).restart
  await s.submit()
  assert.match((await s.request('/restart',{now:true},{secret,status:428})).reason,/확인 암호/)
  for(const wrong of ['wrong-pin','%'])await s.request('/restart',{now:true},{secret,pin:wrong,status:403})
  await s.request('/restart',{now:true},{secret:member,pin,status:403})
  assert.equal(await restart(),null)

  // Waiting and cancelling stay as they were, and a refused restart leaves the schedule alone.
  const plan=(await s.request('/restart',{wait:5},{secret})).restart
  assert.equal(plan.running,1)
  await s.request('/restart',{now:true},{secret,status:428})
  assert.deepEqual(await restart(),plan)
  await s.request('/restart',undefined,{secret,method:'DELETE'})
  assert.equal(await restart(),null)

  const {restart:now}=await s.request('/restart',{now:true},{secret,pin})
  assert.equal(now.deadline,now.scheduledAt)
  await s.stopped()
})

test('이 PC의 즉시 재시작은 PIN 없이 실행한다',unix,async t=>{
  const s=await server(t)
  await s.request('/restart',{now:true})
  await s.stopped()
})

test('화면의 PIN 입력은 즉시 재시작 요청에 확인 암호를 붙여 다시 보낸다',async t=>{
  const {window}=new JSDOM('<!doctype html><body></body>')
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(value){if(value!==undefined)this.returnValue=value;this.onclose()}
  const calls=[]
  const old=['document','fetch'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  const set=(key,value)=>Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  set('document',window.document)
  set('fetch',async(url,{headers,body})=>{
    const proof=headers['X-Anthias-Confirm']
    calls.push({url,body,proof})
    return Response.json({},{status:!proof?428:decodeURIComponent(proof)===PIN?200:403})
  })
  t.after(()=>{
    connectSession(()=>({}),undefined)
    for(const [key,value] of old)if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key]
    window.close()
  })
  connectSession(()=>({}),{projectId:'default',device:{role:'owner'}})
  const body=JSON.stringify({now:true})
  async function send(answer){
    calls.length=0
    const reply=authorized('/restart',{method:'POST',body})
    await delay(0)
    const box=window.document.querySelector('dialog')
    assert.equal(box.querySelector('input').type,'password')
    if(answer===undefined)box.querySelector('button[type=button]').click()
    else{box.querySelector('input').value=answer;box.querySelector('form').onsubmit({preventDefault(){}})}
    return (await reply).status
  }
  assert.equal(await send(PIN),200)
  assert.deepEqual(calls,[{url:'/restart',body,proof:undefined},{url:'/restart',body,proof:encodeURIComponent(PIN)}])
  assert.equal(await send('wrong-pin'),403)
  assert.equal(await send(),428)
  assert.equal(calls.length,1)
})

const LIMIT={TEST_LIMIT_MS:'2500'}
test('npm test 시간 초과는 자동 수정 없이 원인만 알리고 원격에는 로그 없이 이유 코드를 보낸다',unix,async t=>{
  const s=await server(t,{files:{mode:'slow\n',repaired:'ok\n'},env:LIMIT})
  await s.request('/routing',{depth:'thorough'})
  const job=await s.finished((await s.submit({repair:true})).id,'검증 실패')
  assert.equal(s.read('repairs'),'')
  assert.deepEqual(job.steps.map(step=>step.role),['개발'])
  assert.equal(job.validation.tests.reason,'timeout')
  assert.match(job.note,/시간을 초과/)
  const state=await s.request('/state',undefined,{secret:await s.device('member')})
  const row=state.jobs.find(j=>j.id===job.id)
  assert.equal(row.validation.tests.reason,'timeout')
  assert.equal(row.validation.tests.timedOut,true)
  assert.ok(!('output' in row.validation.tests||'summary' in row.validation.tests||'summary' in row.validation))
  assert.ok(!JSON.stringify(state).includes('RAW-TEST-LOG'))
})

test('일반 테스트 실패는 자동 수정하고, 수정 뒤 시간이 초과되면 더 고치지 않는다',unix,async t=>{
  const s=await server(t,{files:{mode:'broken\n',repaired:'ok\n'}})
  const fixed=await s.finished((await s.submit({repair:true})).id,'완료')
  assert.equal(s.read('repairs'),'repair\n')
  assert.equal(fixed.validation.tests.ok,true)
  assert.equal(fixed.validation.repaired,true)
  assert.equal(fixed.note,undefined)

  const slow=await server(t,{files:{mode:'broken\n',repaired:'slow\n'},env:LIMIT})
  await slow.request('/routing',{depth:'thorough'})
  const cut=await slow.finished((await slow.submit({repair:true})).id,'검증 실패')
  assert.equal(slow.read('repairs'),'repair\n')
  assert.equal(cut.validation.tests.reason,'timeout')
  assert.match(cut.note,/시간을 초과/)
})

test('검토가 시간 초과만 지적하면 수정하지 않고, 실제 결함이 있으면 그것만 고치게 한다',unix,async t=>{
  const s=await server(t,{tools:['codex','claude'],files:{mode:'slow\n',repaired:'ok\n'},env:LIMIT})
  const review=async verdict=>{
    s.write('verdict',verdict)
    s.remove('critique')
    const job=await s.finished((await s.submit({mode:'Review',repair:true,session:String(verdict.length)})).id,'검증 실패')
    assert.ok(job.steps.some(step=>step.role==='검토'&&step.status==='완료'),JSON.stringify(job.steps))
    assert.equal(s.read('repairs'),'')
    return job
  }
  const only=await review('[미충족] npm test가 제한 시간(3초)을 초과했습니다.')
  assert.ok(!only.steps.some(step=>step.role==='수정'))
  assert.equal(only.quality.evidence.verdicts[0].status,'미충족')

  const both=await review('[미충족] 요청 시간 초과 처리 누락\\n[미충족] npm test 시간 초과로 실패')
  assert.equal(both.steps.filter(step=>step.role==='수정').length,1)
  assert.match(s.read('critique'),/요청 시간 초과 처리 누락/)
  assert.doesNotMatch(s.read('critique'),/\[미충족\] npm test/)
})

test('기한 뒤로 예약된 대기 작업은 세지 않고, 기한을 바꾸면 다시 판단한다',()=>{
  const at=1700000000000,minute=60000
  const soon={status:'대기열',when:at+minute},late={status:'대기열',when:at+60*minute},extra={status:'대기열',when:0}
  const running={status:'실행 중',when:at-minute}
  const jobs=[running,soon,late]
  let stops=0,delayed
  const restart=createRestart({pending:()=>jobs,shutdown:()=>stops++,clock:()=>at,setTimer:(fn,ms)=>{delayed=ms},clearTimer(){}})
  assert.equal(restart.schedule({wait:30}).running,2)
  assert.deepEqual([running,soon,late].map(restart.allows),[true,true,false])
  jobs.push(extra)
  // Renewing can bring back a job from the first request, but never one added after it.
  assert.equal(restart.schedule({wait:60}).running,3)
  assert.ok(restart.allows(late))
  assert.ok(!restart.allows(extra))
  assert.equal(restart.schedule({wait:30}).running,2)
  restart.finished(late)
  restart.finished(soon)
  assert.equal(stops,0)
  restart.finished(running)
  assert.equal(stops,1)
  assert.ok(restart.allows(late))

  jobs.splice(0,jobs.length,late)
  assert.equal(restart.schedule({wait:30}).running,0)
  assert.equal(delayed,0)
  restart.cancel()
  jobs.splice(0,jobs.length,{status:'대기열',when:at+30*minute})
  assert.equal(restart.schedule({wait:30}).running,1)
  assert.equal(delayed,30*minute)
})

test('사용량 리셋을 기다리는 작업은 재시작을 늦추지 않고 다음 서버에 남는다',()=>{
  const at=1700000000000,limited={status:'대기열',when:at+60000,waiting:'limit',limitWait:{}}
  let delayed
  const restart=createRestart({pending:()=>[limited],shutdown(){},clock:()=>at,setTimer:(fn,ms)=>{delayed=ms},clearTimer(){}})
  assert.equal(restart.schedule({wait:30}).running,0)
  assert.equal(delayed,0)
  assert.equal(restart.allows(limited),false)
})

test('기한 뒤 작업은 대기열에 남아 재시작 뒤 실행되고, 기한 전 작업은 기다린다',unix,async t=>{
  const s=await server(t),minute=60000
  const soon=await s.submit({session:'soon',queue:true,when:Date.now()+10*minute})
  const late=await s.submit({session:'late',queue:true,when:Date.now()+60*minute})
  assert.equal((await s.request('/restart',{})).restart.running,1)
  await delay(800)
  assert.equal((await s.request('/state')).restart.running,1)
  await s.request('/queue/cancel',{id:soon.id})
  await s.stopped()
  assert.equal(s.saved(late.id).status,'대기열')
  // Move its start time instead of waiting an hour.
  fs.writeFileSync(s.file,JSON.stringify(s.rows().map(job=>job.id===late.id?{...job,when:Date.now()+1500}:job)))
  await s.boot()
  assert.equal(s.saved(late.id).status,'대기열')
  await s.finished(late.id,'완료')
})
