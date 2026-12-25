import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {heldEntry} from './autonomy.js'
import {pushPayload} from './phone.js'
import {SlackAccess} from './slack-access.js'

const HOUR=3600000,DAY=24*HOUR
const unix={skip:process.platform==='win32'}

// Real server with mock CLIs. Each CLI reports the quota written to its file.
async function start(t){
  const cwd=mkdtempSync(tmpdir()+'/anthias-reserve-server-')
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test')
  // A pending ".next" file replaces the quota after one more reading.
  writeFileSync(cwd+'/codex',`#!/bin/sh
case "$1" in
login) echo "Logged in using ChatGPT";;
app-server) Q=$(cat "${cwd}/codex.json")
[ -f "${cwd}/codex.next" ] && mv "${cwd}/codex.next" "${cwd}/codex.json"
echo "$Q";;
exec) [ -f "${cwd}/codex.limit" ] && { echo "usage limit" >&2; exit 1; }
[ -f "${cwd}/codex.fail" ] && exit 1
echo '{"type":"item.completed","item":{"type":"agent_message","text":"codex done"}}';;
*) exit 1;;
esac
`,{mode:0o700})
  writeFileSync(cwd+'/grok',`#!/bin/sh
case "$*" in
*"usage --json"*) cat "${cwd}/grok.json";;
*stream-json*) [ -f "${cwd}/grok.fail" ] && exit 1
echo '{"type":"result","subtype":"success","is_error":false,"result":"grok done"}';;
*) echo OK;;
esac
`,{mode:0o700})
  const codexQuota=(week,left,file='codex.json')=>writeFileSync(cwd+'/'+file,JSON.stringify({id:2,result:{rateLimits:{
    primary:{usedPercent:10,resetsAt:Math.round((Date.now()+4*HOUR)/1000)},
    secondary:{usedPercent:100-week,resetsAt:Math.round((Date.now()+left)/1000)}
  }}})+'\n')
  const grokQuota=(plan,left)=>writeFileSync(cwd+'/grok.json',JSON.stringify({status:'ok',usedPercent:100-plan,resetsAt:new Date(Date.now()+left).toISOString()}))
  codexQuota(90,6*DAY)
  grokQuota(90,6*DAY)
  const port=49500+Math.floor(Math.random()*2900)*2,base='http://127.0.0.1:'+port,outside='http://127.0.0.1:'+(port+1)
  const proc=spawn(process.execPath,[fileURLToPath(new URL('./server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',PORT:String(port)},stdio:'ignore'
  })
  t.after(()=>{proc.kill();rmSync(cwd,{recursive:true,force:true,maxRetries:5,retryDelay:50})})
  const request=async(path,{body,secret,status=200}={})=>{
    const root=secret===undefined?base:outside
    const res=await fetch(root+path,{method:body?'POST':'GET',body:body&&JSON.stringify(body),
      headers:{origin:root,'content-type':'application/json',...(secret?{authorization:'Bearer '+secret}:{})}})
    const data=await res.json()
    assert.equal(res.status,status,path+' '+JSON.stringify(body)+' '+JSON.stringify(data))
    return data
  }
  const post=(path,body,status,secret)=>request(path,{body,status,secret})
  const state=secret=>request('/state',{secret})
  const until=async(check,label)=>{
    for(let i=0;i<200;i++){
      const value=await check().catch(()=>null)
      if(value)return value
      await delay(40)
    }
    assert.fail(label)
  }
  // The usage reading after a job must settle before the next quota change.
  const settled=id=>until(async()=>{
    const job=(await state()).jobs.find(j=>j.id===id)
    return !['승인 대기','실행 중','대기열'].includes(job?.status)&&job?.meter?.reason!=='조회 대기'&&job
  },'작업 미완료')
  await until(async()=>(await state()).available.length===2,'서버 준비 실패')
  return {
    codexQuota,grokQuota,state,request,post,settled,
    flag:name=>writeFileSync(cwd+'/'+name,''),clear:name=>rmSync(cwd+'/'+name,{force:true}),
    saved:id=>JSON.parse(readFileSync(cwd+'/.anthias/'+Buffer.from(cwdReal(cwd)).toString('base64url')+'/jobs.json','utf8')).find(j=>j.id===id),
    provider:body=>post('/providers',body),
    // Codex keeps 30% of a week that ends in six days, so 24% left is held at 26%.
    async holdCodex(){
      await post('/providers',{action:'reserve',name:'Codex',percent:30})
      codexQuota(24,6*DAY)
      await post('/providers',{action:'refresh'})
    },
    async work(body){
      const {id}=await post('/jobs',{prompt:'app.js 값을 고쳐 줘',mode:'Auto',...body},202)
      return settled(id)
    }
  }
}
// macOS keeps temporary folders behind a symlink, and the server names its folder after the real one.
const cwdReal=dir=>execFileSync('/bin/pwd',['-P'],{cwd:dir,encoding:'utf8'}).trim()

const codexHeld=[{name:'Codex',reserve:30,floor:26,remaining:24,window:'week'}]
const names=job=>job.steps.map(s=>s.name)

test('heldEntry는 보존 한도로 막힌 AI만 가장 낮은 창과 함께 설명한다',()=>{
  const now=Date.now()
  assert.deepEqual(heldEntry('Codex',{five:90,week:24,weekResetAt:now+6*DAY},30,now),codexHeld[0])
  assert.deepEqual(heldEntry('Codex',{five:10,week:80},30,now),{name:'Codex',reserve:30,floor:30,remaining:10,window:'five'})
  assert.deepEqual(heldEntry('Grok',{planRemaining:20},30,now),{name:'Grok',reserve:30,floor:30,remaining:20,window:'plan'})
  // Used up, unmeasured, above the reserve, or no reserve at all.
  assert.equal(heldEntry('Codex',{five:0,week:24},30,now),undefined)
  assert.equal(heldEntry('Codex',{five:90,week:0},30,now),undefined)
  assert.equal(heldEntry('Grok',{planRemaining:0},30,now),undefined)
  assert.equal(heldEntry('Codex',undefined,30,now),undefined)
  assert.equal(heldEntry('Codex',{five:90,week:24,weekResetAt:now+DAY},30,now),undefined)
  assert.equal(heldEntry('Codex',{five:1,week:1},0,now),undefined)
})

test('자동 배정·논의·실패 전환에서 빠진 AI를 한 번만 기록하고 ignoreReserve는 그 작업에만 적용한다',unix,async t=>{
  const s=await start(t)
  assert.equal('held' in await s.work(),false)
  await s.holdCodex()

  const auto=await s.work()
  assert.deepEqual(names(auto),['Grok'])
  assert.deepEqual(auto.held,codexHeld)
  assert.deepEqual(s.saved(auto.id).held,codexHeld)
  const discuss=await s.work({mode:'Discuss'})
  assert.deepEqual([...new Set(names(discuss))],['Grok'])
  assert.deepEqual(discuss.held,codexHeld)
  // Naming an AI leaves nobody out, and already ignores the reserve.
  for(const mode of ['Codex','Grok'])assert.equal('held' in await s.work({mode}),false)

  const forced=await s.work({mode:'Discuss',ignoreReserve:['Codex','Codex']})
  assert.deepEqual([...new Set(names(forced))].sort(),['Codex','Grok'])
  assert.ok(forced.steps.every(x=>x.status==='완료'))
  assert.deepEqual(forced.ignoreReserve,['Codex'])
  assert.deepEqual(s.saved(forced.id).ignoreReserve,['Codex'])
  assert.equal('held' in forced,false)
  // Only that task was affected.
  const after=await s.state()
  assert.equal(after.reserve.Codex,30)
  assert.deepEqual(after.order,['Grok'])
  assert.deepEqual((await s.work()).held,codexHeld)

  s.flag('grok.fail')
  const failed=await s.work()
  assert.equal(failed.status,'중단')
  assert.deepEqual(failed.held,codexHeld)
  assert.equal(failed.note,'자동 전환 불가 · 보존 한도 적용 중 (Codex 30%(지금 기준 26%))')
  // The failed AI can now hand over to Codex.
  const handed=await s.work({ignoreReserve:['Codex']})
  assert.equal(handed.steps.at(-1).name,'Codex')
  assert.equal(handed.steps.at(-1).status,'완료')
  assert.equal('held' in handed,false)

  // Resuming the failed task takes the same field and keeps it for later resumes.
  const control=(body,status)=>s.post('/control',{id:failed.id,action:'resume',prompt:'',...body},status)
  await control({ignoreReserve:['Nobody']},400)
  await control({ignoreReserve:'Codex'},400)
  assert.deepEqual(s.saved(failed.id).held,codexHeld)
  await control({ignoreReserve:['Codex']},202)
  const resumed=await s.settled(failed.id)
  assert.equal(resumed.steps.at(-1).name,'Codex')
  assert.deepEqual(resumed.ignoreReserve,['Codex'])
  assert.equal('held' in resumed,false)
  await control({ignoreReserve:[]},202)
  const cleared=await s.settled(failed.id)
  assert.equal('ignoreReserve' in cleared,false)
  assert.deepEqual(cleared.held,codexHeld)
})

test('실행 직전 확인에서 막힌 AI도 기록하고, 전환 보존 한도로 실제 실행된 AI는 기록에서 뺀다',unix,async t=>{
  const s=await start(t)
  await s.provider({action:'reserve',name:'Codex',percent:30})
  await s.provider({action:'toggle',name:'Grok',enabled:false})
  // The model list lookup after a scan also reads the mock, so let one task settle before the swap.
  assert.equal('held' in await s.work(),false)
  s.codexQuota(24,6*DAY,'codex.next')
  const blocked=await s.work()
  assert.equal(blocked.steps[0].status,'한도 도달')
  assert.deepEqual(blocked.held,codexHeld)

  // The task's own limit is not a saved reserve, and ignoring the reserve does not lift it.
  s.codexQuota(90,6*DAY)
  await s.provider({action:'refresh'})
  for(const ignoreReserve of [undefined,['Codex']]){
    const floored=await s.work({floor:95,ignoreReserve})
    assert.equal(floored.status,'중단')
    assert.equal('held' in floored,false)
  }
  s.codexQuota(24,6*DAY)
  await s.provider({action:'refresh'})
  // Nobody else is left, so only the forced request is accepted.
  await s.post('/jobs',{prompt:'test',mode:'Auto'},409)
  assert.equal((await s.work({ignoreReserve:['Codex']})).steps[0].status,'완료')

  await s.provider({action:'toggle',name:'Grok',enabled:true})
  await s.provider({action:'recoveryFloor',name:'Codex',percent:10})
  s.flag('grok.fail')
  const recovered=await s.work()
  assert.deepEqual(names(recovered),['Grok','Codex'])
  assert.equal(recovered.steps[1].status,'완료')
  assert.equal('held' in recovered,false)
})

test('소진·일시정지·배정 제외는 held가 아니며 ignoreReserve로도 풀리지 않는다',unix,async t=>{
  const s=await start(t)
  await s.holdCodex()
  for(const ignoreReserve of [undefined,['Codex']]){
    s.codexQuota(24,6*DAY)
    await s.provider({action:'refresh'})
    // Used up after the last scan, so the server learns it from the reading at the start of the task.
    s.codexQuota(0,6*DAY)
    const job=await s.work({mode:'Discuss',ignoreReserve})
    assert.deepEqual([...new Set(names(job))],['Grok'])
    assert.equal('held' in job,false)
  }
  s.codexQuota(24,6*DAY)
  await s.provider({action:'refresh'})
  const {routingPolicy}=await s.state()
  await s.post('/routing',{...routingPolicy,excluded:['Codex']})
  for(const ignoreReserve of [undefined,['Codex']]){
    const job=await s.work({mode:'Discuss',ignoreReserve})
    assert.deepEqual([...new Set(names(job))],['Grok'])
    assert.equal('held' in job,false)
  }
  await s.post('/routing',routingPolicy)

  s.flag('codex.limit')
  await s.work({mode:'Codex'})
  s.clear('codex.limit')
  assert.ok((await s.state()).paused.Codex)
  for(const ignoreReserve of [undefined,['Codex']]){
    const job=await s.work({mode:'Discuss',ignoreReserve})
    assert.deepEqual([...new Set(names(job))],['Grok'])
    assert.equal('held' in job,false)
  }
})

test('ignoreReserve 형식을 검증하고 원격에서는 작업 요청 권한만 요구한다',unix,async t=>{
  const s=await start(t)
  await s.holdCodex()
  const body={prompt:'app.js 값을 고쳐 줘',mode:'Discuss',ignoreReserve:['Codex']}
  for(const ignoreReserve of ['Codex',{},null,true,['Nobody'],['Codex','Claude'],[1],[['Codex']],['__proto__']]){
    const data=await s.post('/jobs',{...body,ignoreReserve},400)
    assert.equal(data.error,'invalid_ignore_reserve')
  }
  assert.equal((await s.state()).jobs.length,0)
  assert.equal('ignoreReserve' in await s.work({ignoreReserve:[]}),false)

  const {key}=await s.state()
  const member=(await s.post('/devices',{action:'issue',projectId:'default',name:'member',role:'member',days:1},201)).secret
  const guest=(await s.post('/devices',{action:'issue',projectId:'default',name:'guest',role:'guest',days:1},201)).secret
  for(const secret of [key,guest]){
    assert.equal((await s.state(secret)).grant,undefined)
    await s.post('/jobs',body,403,secret)
  }
  await s.post('/jobs',body,401,'wrong')
  assert.equal((await s.state()).jobs.length,1)

  // A member may ask for a task but not change settings. Approval works as for any other task.
  assert.ok((await s.state(member)).grant)
  await s.post('/providers',{action:'reserve',name:'Codex',percent:0},403,member)
  await s.post('/jobs',{...body,ignoreReserve:['Nobody']},400,member)
  const {id,status}=await s.post('/jobs',body,202,member)
  assert.equal(status,'승인 대기')
  await s.post('/decision',{id,action:'approve'})
  const forced=await s.settled(id)
  assert.deepEqual([...new Set(names(forced))].sort(),['Codex','Grok'])

  await s.post('/grant',{action:'away',hours:1,limit:3})
  const away=(await s.state()).grant.secret
  const plain=await s.post('/jobs',{prompt:body.prompt,mode:'Discuss'},202,away)
  await s.settled(plain.id)
  const seen=(await s.state(member)).jobs
  assert.deepEqual(seen.find(j=>j.id===plain.id).held,codexHeld)
  assert.deepEqual(seen.find(j=>j.id===id).ignoreReserve,['Codex'])

  // An AI excluded from remote work stays excluded.
  await s.post('/routing',{...(await s.state()).routingPolicy,remoteExcluded:['Codex']})
  const barred=await s.post('/jobs',body,202,away)
  assert.deepEqual([...new Set(names(await s.settled(barred.id)))],['Grok'])
})

test('Slack과 푸시 알림에는 보존 한도 안내가 없다',async t=>{
  const dir=mkdtempSync(tmpdir()+'/anthias-reserve-notify-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const plain={id:'11111111-2222-3333-4444-555555555555',status:'완료',mode:'Auto',steps:[],started:1000,finished:2000}
  const held={...plain,held:codexHeld,ignoreReserve:['Codex']}
  for(const language of ['ko','en'])assert.deepEqual(pushPayload(held,language),pushPayload(plain,language))
  const messages=[]
  for(const [i,job] of [plain,held].entries()){
    const slack=new SlackAccess(dir+'/'+i+'.json',async(_,message)=>{messages.push(message);return true},()=>1700000000000,undefined,undefined,{systemLanguage:'ko'})
    await slack.configure({action:'save',url:['https:','','hooks.slack.com','services','T1','B1','SECRET123'].join('/'),alerts:false,mode:'request'})
    await slack.configure({action:'notifications',enabled:true})
    messages.length=i
    assert.equal(await slack.notify(job),true)
  }
  assert.equal(messages.length,2)
  assert.equal(messages[0],messages[1])
})
