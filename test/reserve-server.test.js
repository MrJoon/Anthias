import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {heldEntry} from '../server/jobs/autonomy.js'
import {exclusion,mergeExcluded} from '../server/jobs/runner.js'
import {pushPayload} from '../server/notify/phone.js'
import {SlackAccess} from '../server/notify/slack-access.js'
import {freePort} from './free-port.js'

const HOUR=3600000,DAY=24*HOUR
const unix={skip:process.platform==='win32'}

// Real server with mock CLIs. Each CLI reports the quota written to its file.
async function start(t,saved){
  const cwd=mkdtempSync(tmpdir()+'/anthias-reserve-server-')
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test')
  // A pending ".next" file replaces the quota after one more reading. "codex.wait" keeps the next call
  // running until "codex.waiting" is removed.
  writeFileSync(cwd+'/codex',`#!/bin/sh
case "$1" in
login) echo "Logged in using ChatGPT";;
app-server) Q=$(cat "${cwd}/codex.json")
[ -f "${cwd}/codex.next" ] && mv "${cwd}/codex.next" "${cwd}/codex.json"
echo "$Q";;
exec) [ -f "${cwd}/codex.limit" ] && { echo "usage limit" >&2; exit 1; }
[ -f "${cwd}/codex.auth" ] && { echo "not logged in" >&2; exit 1; }
[ -f "${cwd}/codex.fail" ] && exit 1
[ -f "${cwd}/codex.wait" ] && { mv "${cwd}/codex.wait" "${cwd}/codex.waiting"; while [ -f "${cwd}/codex.waiting" ]; do sleep 0.05; done; }
echo '{"type":"item.completed","item":{"type":"agent_message","text":"codex done"}}';;
*) exit 1;;
esac
`,{mode:0o700})
  writeFileSync(cwd+'/grok',`#!/bin/sh
case "$*" in
*"usage --json"*) cat "${cwd}/grok.json";;
*stream-json*) [ -f "${cwd}/grok.denied" ] && { echo "permission required: secret-tool" >&2; exit 1; }
[ -f "${cwd}/grok.fail" ] && exit 1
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
  const store=cwd+'/.anthias/'+Buffer.from(cwdReal(cwd)).toString('base64url')
  if(saved){
    mkdirSync(store,{recursive:true})
    writeFileSync(store+'/jobs.json',JSON.stringify(saved))
  }
  const port=await freePort(),base='http://127.0.0.1:'+port,outside='http://127.0.0.1:'+(port+1)
  const proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)},stdio:'ignore'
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
    codexQuota,grokQuota,state,request,post,settled,path:name=>cwd+'/'+name,
    flag:name=>writeFileSync(cwd+'/'+name,''),clear:name=>rmSync(cwd+'/'+name,{force:true}),
    saved:id=>JSON.parse(readFileSync(store+'/jobs.json','utf8')).find(j=>j.id===id),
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
const codexReserved=[{name:'Codex',reason:'reserve',detail:'보존 한도 적용 중'}]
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
  // The server keeps the status and note of a discussion that ended with one opinion.
  for(const job of [discuss,s.saved(discuss.id)]){
    assert.equal(job.status,'검토 필요')
    assert.equal(job.note,'의견이 Grok 1개만 모여 단독 의견입니다. 빠진 AI: Codex(보존 한도)')
  }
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
  assert.equal('excluded' in resumed,false)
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
  assert.deepEqual(blocked.excluded.filter(e=>e.name==='Codex'),codexReserved)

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
  assert.equal('excluded' in recovered,false)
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

// Six days left of a week turn the 30% reserve into 25.7%, far enough from whole numbers that the
// seconds a test takes never change a result.
const estimated=(remaining,estimate)=>({name:'Codex',reserve:30,window:'week',floor:26,remainingBefore:remaining,estimate,
  detail:`보존 한도 적용 중 (설정 30%, 지금 기준 26%, 남은 ${remaining}%, 이번 작업 예상 ${estimate}%p 포함)`})
const weekHistory=(...deltas)=>deltas.map((delta,i)=>({id:'past'+i,projectId:'default',session:'기록',prompt:'예전 요청',mode:'Auto',status:'완료',
  date:Date.UTC(2026,0,1),steps:[{name:'Codex',status:'완료',text:'done'}],meter:{used:['Codex'],rows:{Codex:{week:{start:90,end:90-delta,delta}}}}}))

test('이번 작업 예상 사용량을 빼면 기준선 이하인 AI는 호출하지 않고 안내에 예상을 적는다',unix,async t=>{
  const s=await start(t)
  await s.provider({action:'reserve',name:'Codex',percent:30})
  await s.provider({action:'toggle',name:'Grok',enabled:false})
  const at=async week=>{s.codexQuota(week,6*DAY);await s.provider({action:'refresh'})}
  // 27% - 1%p is still above 25.7%. Counting this task a second time as a running one would hold it.
  await at(27)
  const allowed=await s.work()
  assert.equal(allowed.steps[0].status,'완료')
  assert.equal('held' in allowed,false)

  await at(26)
  // 26% alone clears the floor, so the AI is still offered and only the call itself is refused.
  assert.deepEqual((await s.state()).order,['Codex'])
  const held=await s.work()
  assert.deepEqual(held.steps.map(x=>[x.name,x.status]),[['Codex','한도 도달']])
  assert.deepEqual(held.held,[estimated(26,1)])
  assert.deepEqual(held.excluded.filter(e=>e.name==='Codex'),[{name:'Codex',reason:'reserve',detail:estimated(26,1).detail}])
  assert.deepEqual(s.saved(held.id).held,held.held)

  // Ignoring the reserve, naming the AI, or saving no reserve skips the check as before.
  for(const body of [{ignoreReserve:['Codex']},{mode:'Codex'}]){
    const job=await s.work(body)
    assert.equal(job.steps[0].status,'완료')
    assert.equal('held' in job,false)
  }
  await s.provider({action:'reserve',name:'Codex',percent:0})
  const free=await s.work()
  assert.equal(free.steps[0].status,'완료')
  assert.equal('held' in free,false)
})

test('토의의 AI 호출도 보존 검사를 거쳐 기준선 이하인 AI는 부르지 않는다',unix,async t=>{
  const s=await start(t)
  await s.provider({action:'reserve',name:'Codex',percent:30})
  const talk={mode:'Talk',prompt:'이름을 어떻게 지을까'}
  // 26% is above the reserve of 25.7%, but not by the estimated 7% of a Talk with five rounds, a check and a summary.
  s.codexQuota(26,6*DAY)
  await s.provider({action:'refresh'})
  const refused=await s.post('/jobs',talk,409)
  assert.equal(refused.error,'talk_quota')
  assert.deepEqual(refused.excluded.map(e=>[e.name,e.reason,e.window]),[['Codex','talk-quota','week']])

  // The balance drops after the start check has read it, so only the check right before the call can refuse.
  // The model list lookup after a scan also reads the mock, so let one Talk settle before the swap.
  s.codexQuota(33,6*DAY)
  await s.provider({action:'refresh'})
  assert.equal((await s.work(talk)).status,'완료')
  s.codexQuota(26,6*DAY,'codex.next')
  const job=await s.work(talk)
  assert.deepEqual(job.steps.map(x=>[x.name,x.role,x.status]).sort(),[['Codex','토의 의견','한도 도달'],['Grok','토의 의견','완료']])
  assert.equal('held' in job,false)
  assert.deepEqual(job.excluded.map(e=>[e.name,e.reason,e.remaining]),[['Codex','talk-quota',26]])
  assert.equal(job.status,'검토 필요')
  assert.match(job.note,/Grok 1개만 모여.*Codex\(토의 한도 부족\)/)
})

test('토의 라운드 사이에 보존 기준에 걸린 AI는 다음 라운드부터 부르지 않고 사유를 남긴다',unix,async t=>{
  const s=await start(t)
  await s.provider({action:'reserve',name:'Codex',percent:30})
  for(const [left,reason] of [[26,'talk-quota'],[24,'reserve']]){
    s.codexQuota(40,6*DAY)
    await s.provider({action:'refresh'})
    s.flag('codex.wait')
    const {id}=await s.post('/jobs',{mode:'Talk',prompt:'이름을 어떻게 지을까',session:reason},202)
    const codex=async()=>(await s.state()).jobs.find(j=>j.id===id).steps.find(x=>x.name==='Codex')?.status
    for(let i=0;i<200&&!existsSync(s.path('codex.waiting'));i++)await delay(40)
    assert.equal(await codex(),'실행 중')
    // Its first opinion was already allowed when the balance drops.
    s.codexQuota(left,6*DAY)
    s.clear('codex.waiting')
    const job=await s.settled(id)
    assert.deepEqual(job.steps.filter(x=>x.name==='Codex').map(x=>[x.round,x.status]),[[1,'완료'],[2,'한도 도달']])
    assert.deepEqual(job.excluded.map(e=>[e.name,e.reason]),[['Codex',reason]])
    assert.equal(job.status,'검토 필요')
    assert.match(job.note,/토의 도중 Grok 1개만 남아/)
  }
})

test('서버는 저장된 기록이 3건이면 그 P75로, 2건이면 기본값으로 판단한다',unix,async t=>{
  for(const [deltas,held,allowed,estimate] of [[[4,1,2],29,30,4],[[4,4],26,27,1]])await t.test(deltas.length+'건',async t=>{
    const s=await start(t,weekHistory(...deltas))
    await s.provider({action:'reserve',name:'Codex',percent:30})
    await s.provider({action:'toggle',name:'Grok',enabled:false})
    for(const week of [held,allowed]){
      s.codexQuota(week,6*DAY)
      await s.provider({action:'refresh'})
      const job=await s.work()
      assert.equal(job.steps[0].status,week===held?'한도 도달':'완료')
      assert.deepEqual(job.held,week===held?[estimated(held,estimate)]:undefined)
    }
  })
})

test('실행 중인 다른 작업의 몫과 이번 호출의 예상은 한 번씩만 뺀다',unix,async t=>{
  const s=await start(t)
  await s.provider({action:'reserve',name:'Codex',percent:30})
  await s.provider({action:'toggle',name:'Grok',enabled:false})
  s.flag('codex.wait')
  const other=await s.post('/jobs',{prompt:'app.js 값을 고쳐 줘',mode:'Codex',session:'other'},202)
  const running=async()=>(await s.state()).jobs.find(j=>j.id===other.id)?.steps[0]?.status==='실행 중'
  for(let i=0;i<200&&!await running();i++)await delay(40)
  assert.equal(await running(),true)

  // 28% - 1 for the other task - 1 for this call = 26%, still above 25.7%.
  // Each task reads the usage as it starts. A manual refresh is refused while another one runs.
  s.codexQuota(28,6*DAY)
  const allowed=await s.work({session:'mine'})
  assert.equal(allowed.steps[0].status,'완료')
  s.codexQuota(27,6*DAY)
  const held=await s.work({session:'mine'})
  assert.equal(await running(),true)
  assert.equal(held.steps[0].status,'한도 도달')
  assert.deepEqual(held.held,[estimated(26,1)])

  s.clear('codex.waiting')
  assert.equal((await s.settled(other.id)).steps[0].status,'완료')
})

const NOW=Date.UTC(2026,0,1),MIN=60000
const ready={name:'Codex',status:'사용 가능',quota:{five:50,week:50}}

test('exclusion은 7개 이유를 고정 문구와 epoch ms 시각으로 설명한다',()=>{
  const of=state=>exclusion({...ready,...state},NOW)
  assert.equal(of({}),undefined)
  assert.deepEqual(of({enabled:false}),{name:'Codex',reason:'disabled',detail:'설정에서 꺼짐'})
  assert.deepEqual(of({policy:'원격 작업에서 제외'}),{name:'Codex',reason:'policy',detail:'원격 작업에서 제외'})
  assert.deepEqual(of({status:'로그인 필요'}),{name:'Codex',reason:'auth',detail:'로그인 확인 필요'})
  assert.deepEqual(of({status:'확인 필요'}),{name:'Codex',reason:'auth',detail:'연결 확인 필요'})
  assert.deepEqual(of({pause:{reason:'인증 필요',until:NOW+30*MIN}}),{name:'Codex',reason:'auth',until:NOW+30*MIN,detail:'인증 실패로 일시정지'})
  assert.deepEqual(of({pause:{reason:'한도 도달',until:NOW+15*MIN}}),{name:'Codex',reason:'paused',until:NOW+15*MIN,detail:'한도 도달로 일시정지'})
  assert.deepEqual(of({reserve:'보존 한도 적용 중'}),codexReserved[0])
  assert.deepEqual(of({denied:true}),{name:'Codex',reason:'denied',detail:'최근 권한 거부로 후순위'})

  // Usable again once every used-up window has reset. An unknown or past reset leaves until out.
  const spent={name:'Codex',reason:'exhausted',detail:'사용 한도 소진'}
  assert.deepEqual(of({quota:{five:0,week:0,fiveResetAt:NOW+HOUR,weekResetAt:NOW+DAY}}),{...spent,until:NOW+DAY})
  assert.deepEqual(of({quota:{five:0,week:40,fiveResetAt:NOW+HOUR,weekResetAt:NOW+DAY}}),{...spent,until:NOW+HOUR})
  assert.deepEqual(of({quota:{planRemaining:0,planResetAt:NOW+DAY}}),{...spent,until:NOW+DAY})
  assert.deepEqual(of({quota:{five:0,week:0,fiveResetAt:NOW+HOUR}}),spent)
  assert.deepEqual(of({quota:{five:0,fiveResetAt:NOW-1}}),spent)
  assert.deepEqual(of({status:'한도 소진'}),spent)
  assert.equal(of({effective:{five:0,week:50}}).reason,'exhausted')
})

test('여러 이유 중 가장 결정적인 하나만 남기고 AI별로 한 항목을 유지한다',()=>{
  // Each step removes the most decisive reason that is left.
  const state={...ready,enabled:false,policy:'자동 배정에서 제외',status:'로그인 필요',quota:{five:0},
    pause:{reason:'한도 도달',until:NOW+MIN},reserve:'보존 한도 적용 중',denied:true}
  const fixes=[['disabled',{enabled:true}],['policy',{policy:''}],['auth',{status:'사용 가능'}],['exhausted',{quota:{five:50}}],
    ['paused',{pause:undefined}],['reserve',{reserve:''}],['denied',{denied:false}]]
  for(const [reason,fix] of fixes){
    assert.equal(exclusion(state,NOW).reason,reason)
    Object.assign(state,fix)
  }
  assert.equal(exclusion(state,NOW),undefined)

  const entry=(name,reason,until)=>({name,reason,detail:'',...(until?{until}:{})})
  const first=mergeExcluded(undefined,[entry('Codex','reserve'),entry('Grok','denied')])
  const raised=mergeExcluded(first,[entry('Codex','paused',1)])
  assert.deepEqual(raised,[entry('Codex','paused',1),entry('Grok','denied')])
  assert.deepEqual(mergeExcluded(raised,[entry('Codex','denied'),entry('Codex','reserve')]),raised)
  assert.deepEqual(mergeExcluded(raised,[entry('Codex','paused',2)])[0],entry('Codex','paused',2))
  assert.deepEqual(first,[entry('Codex','reserve'),entry('Grok','denied')])
})

test('서버는 이유별로 excluded를 저장하고 조회에 내보내며 직접 지정한 작업에는 남기지 않는다',unix,async t=>{
  const s=await start(t)
  const codex=async(expected,body)=>{
    const job=await s.work(body)
    assert.deepEqual([...new Set(names(job))],['Grok'])
    assert.deepEqual(job.excluded,[{name:'Codex',...expected}])
    assert.deepEqual(s.saved(job.id).excluded,job.excluded)
    // Naming an AI leaves nobody out.
    assert.equal('excluded' in await s.work({mode:'Grok'}),false)
    return job
  }
  assert.equal('excluded' in await s.work(),false)

  await s.holdCodex()
  const held=await codex({reason:'reserve',detail:'보존 한도 적용 중'})
  assert.deepEqual(held.held,codexHeld)
  assert.equal('excluded' in await s.work({mode:'Discuss',ignoreReserve:['Codex']}),false)
  await s.provider({action:'reserve',name:'Codex',percent:0})

  s.codexQuota(0,6*DAY)
  await s.provider({action:'refresh'})
  await codex({reason:'exhausted',until:(await s.state()).quota.Codex.weekResetAt,detail:'사용 한도 소진'})
  s.codexQuota(90,6*DAY)
  await s.provider({action:'refresh'})

  s.flag('codex.limit')
  await s.work({mode:'Codex'})
  s.clear('codex.limit')
  const {until}=(await s.state()).paused.Codex
  assert.ok(until>Date.now())
  await codex({reason:'paused',until,detail:'한도 도달로 일시정지'})

  // Codex is still paused, so each of these also has to win over that reason.
  const {routingPolicy}=await s.state()
  await s.post('/routing',{...routingPolicy,excluded:['Codex']})
  await codex({reason:'policy',detail:'자동 배정에서 제외'})
  await s.provider({action:'toggle',name:'Codex',enabled:false})
  await codex({reason:'disabled',detail:'설정에서 꺼짐'})
})

test('인증 실패는 다음 작업부터 해제 시각과 함께 기록한다',unix,async t=>{
  const s=await start(t)
  s.flag('codex.auth')
  await s.work({mode:'Codex'})
  const {until}=(await s.state()).paused.Codex
  const job=await s.work()
  assert.deepEqual(job.excluded,[{name:'Codex',reason:'auth',until,detail:'인증 실패로 일시정지'}])
})

test('권한 거부로 후순위인 AI는 기록하되 실제로 작업을 맡으면 뺀다',unix,async t=>{
  const s=await start(t)
  s.flag('grok.denied')
  assert.equal('excluded' in await s.work({mode:'Grok'}),false)
  s.clear('grok.denied')
  const deferred=await s.work()
  assert.deepEqual(names(deferred),['Codex'])
  assert.deepEqual(deferred.excluded,[{name:'Grok',reason:'denied',detail:'최근 권한 거부로 후순위'}])
  assert.equal('held' in deferred,false)

  s.flag('codex.fail')
  const taken=await s.work()
  assert.deepEqual(names(taken),['Codex','Grok'])
  assert.equal(taken.steps[1].status,'완료')
  assert.equal('excluded' in taken,false)
})

test('대화는 기본 AI를 대신한 답변에만 빠진 이유를 기록한다',unix,async t=>{
  const s=await start(t)
  await s.post('/main-chat',{name:'Codex'})
  const chat=()=>s.work({chat:true,mode:undefined,prompt:'안녕'})
  await s.provider({action:'toggle',name:'Grok',enabled:false})
  assert.equal('excluded' in await chat(),false)
  await s.provider({action:'toggle',name:'Grok',enabled:true})

  // The AI that hit its limit in this chat shows that in its own step.
  s.flag('codex.limit')
  const switched=await chat()
  assert.deepEqual(names(switched),['Codex','Grok'])
  assert.equal('excluded' in switched,false)
  s.clear('codex.limit')
  const {until}=(await s.state()).paused.Codex
  const skipped=await chat()
  assert.deepEqual(names(skipped),['Grok'])
  assert.deepEqual(skipped.excluded,[{name:'Codex',reason:'paused',until,detail:'한도 도달로 일시정지'}])

  s.codexQuota(0,6*DAY)
  await s.provider({action:'refresh'})
  const replaced=await chat()
  assert.deepEqual(names(replaced),['Grok'])
  assert.deepEqual(replaced.excluded,[{name:'Codex',reason:'exhausted',until:(await s.state()).quota.Codex.weekResetAt,detail:'사용 한도 소진'}])
})

test('excluded가 없는 예전 작업과 저장된 excluded를 그대로 복원한다',unix,async t=>{
  const old={id:'old',projectId:'default',session:'기본',prompt:'예전 요청',mode:'Auto',status:'완료',date:NOW,steps:[],held:codexHeld}
  const excluded=[{name:'Codex',reason:'paused',until:NOW,detail:'한도 도달로 일시정지'}]
  const s=await start(t,[{...old,id:'new',excluded},old])
  const {jobs}=await s.state()
  assert.deepEqual(jobs.find(j=>j.id==='new').excluded,excluded)
  assert.deepEqual(s.saved('new').excluded,excluded)
  const restored=jobs.find(j=>j.id==='old')
  assert.equal('excluded' in restored,false)
  assert.deepEqual(restored.held,codexHeld)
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
  assert.deepEqual(seen.find(j=>j.id===plain.id).excluded,codexReserved)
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
  assert.deepEqual(messages[0],messages[1])
})
