import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {freePort} from './free-port.js'
import {runBridge} from '../bridge.mjs'

const HOUR=3600000,DAY=24*HOUR
const RETRY=120
const unix={skip:process.platform==='win32'}

async function start(t,{grok=false,saved}={}){
  const cwd=mkdtempSync(tmpdir()+'/anthias-exhaustion-server-')
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test')
  writeFileSync(cwd+'/codex',`#!/bin/sh
case "$1" in
login) echo "Logged in using ChatGPT";;
app-server) cat "${cwd}/codex.json";;
exec) echo '{"type":"item.completed","item":{"type":"agent_message","text":"codex done"}}';;
*) exit 1;;
esac
`,{mode:0o700})
  if(grok)writeFileSync(cwd+'/grok',`#!/bin/sh
case "$*" in
*"usage --json"*) cat "${cwd}/grok.json";;
*stream-json*) echo '{"type":"result","subtype":"success","is_error":false,"result":"grok done"}';;
*) echo OK;;
esac
`,{mode:0o700})
  const quota=(five,week,fiveLeft=4*HOUR,weekLeft=6*DAY)=>writeFileSync(cwd+'/codex.json',JSON.stringify({id:2,result:{rateLimits:{
    primary:{usedPercent:100-five,resetsAt:Math.round((Date.now()+fiveLeft)/1000)},
    secondary:{usedPercent:100-week,resetsAt:Math.round((Date.now()+weekLeft)/1000)}
  }}})+'\n')
  const grokQuota=(plan,left=6*DAY)=>writeFileSync(cwd+'/grok.json',JSON.stringify({status:'ok',usedPercent:100-plan,resetsAt:new Date(Date.now()+left).toISOString()}))
  quota(90,90)
  if(grok)grokQuota(90)
  const store=cwd+'/.anthias/'+Buffer.from(realpathSync(cwd)).toString('base64url')
  if(saved){
    mkdirSync(store,{recursive:true})
    writeFileSync(store+'/jobs.json',JSON.stringify(saved))
  }
  const port=await freePort(),base='http://127.0.0.1:'+port,outside='http://127.0.0.1:'+(port+1)
  const proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port),ANTHIAS_LIMIT_RETRY_MS:String(RETRY)},stdio:'ignore'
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
  // A busy CI runner can take a while to start the server.
  const until=async(check,label,tries=400)=>{
    for(let i=0;i<tries;i++){
      const value=await check().catch(()=>null)
      if(value)return value
      await delay(40)
    }
    assert.fail(label)
  }
  await until(async()=>(await state()).available.length===(grok?2:1),'서버 준비 실패',1500)
  const bridge=async(...args)=>{
    let out='',err=''
    const code=await runBridge(args,{baseUrl:base,apiKey:'',localKey:'',worker:false,pollMs:20,
      stdout:{write:text=>{out+=text}},stderr:{write:text=>{err+=text}}})
    return {code,out,err}
  }
  return {cwd,git,bridge,saved:id=>JSON.parse(readFileSync(store+'/jobs.json','utf8')).find(j=>j.id===id),quota,grokQuota,state,request,post,until,refresh:()=>post('/providers',{action:'refresh'})}
}

const job=(state,id)=>state.jobs.find(j=>j.id===id)

test('5시간·주간 소진은 창과 리셋 시각을 담아 거절하고 미설치는 기존 400을 유지한다',unix,async t=>{
  const s=await start(t,{grok:true})
  await s.post('/routing',{limitAction:'ask'})
  assert.equal((await s.state()).limitAction,'ask')
  await s.post('/routing',{limitAction:'later'},400)
  await s.post('/providers',{action:'limitAction',value:'maybe'},400)

  s.quota(0,80,2*HOUR,6*DAY)
  await s.refresh()
  const five=(await s.state()).quota.Codex
  const named=await s.post('/jobs',{prompt:'고쳐 줘',mode:'Codex'},409)
  assert.equal(named.error,'exhausted')
  assert.equal(named.exhausted[0].agent,'Codex')
  assert.equal(named.exhausted[0].reason,'exhausted')
  assert.deepEqual(named.exhausted[0].windows,[{window:'five',resetAt:five.fiveResetAt}])
  assert.equal(named.resetAt,five.fiveResetAt)
  assert.deepEqual(named.alternatives,['Grok'])
  assert.equal(named.reservable,true)
  assert.match(named.message,/5시간/)

  s.quota(70,0,4*HOUR,3*DAY)
  await s.refresh()
  const week=(await s.state()).quota.Codex
  const weekly=await s.post('/jobs',{prompt:'고쳐 줘',mode:'Codex'},409)
  assert.deepEqual(weekly.exhausted[0].windows,[{window:'week',resetAt:week.weekResetAt}])
  assert.equal(weekly.resetAt,week.weekResetAt)
  assert.match(weekly.message,/주간/)

  await s.post('/jobs',{prompt:'고쳐 줘',mode:'Claude'},400)
  await s.post('/jobs',{prompt:'',mode:'Codex'},400)
})

test('채팅은 기본 AI 소진이고 대체가 꺼져 있으면 같은 거절 JSON을 준다',unix,async t=>{
  const s=await start(t)
  await s.post('/routing',{auto:true,fallback:false,excluded:[]})
  await s.post('/main-chat',{name:'Codex'})
  s.quota(0,50)
  await s.refresh()
  const body=await s.post('/jobs',{prompt:'안녕',chat:true,session:'대화'},409)
  assert.equal(body.error,'exhausted')
  assert.equal(body.exhausted[0].windows[0].window,'five')
  assert.equal(body.reservable,true)
})

test('ask는 거절하고 auto와 reserveOnLimit은 대기열에 예약한다',unix,async t=>{
  const s=await start(t)
  s.quota(0,40,90*60000,6*DAY)
  await s.refresh()
  const asked=await s.post('/jobs',{prompt:'예약',mode:'Auto'},409)
  assert.equal(asked.error,'exhausted')
  assert.equal(asked.reservable,true)

  await s.post('/providers',{action:'limitAction',value:'off'})
  const off=await s.post('/jobs',{prompt:'예약',mode:'Auto'},409)
  assert.equal(off.reservable,false)
  const forced=await s.post('/jobs',{prompt:'예약',mode:'Auto',reserveOnLimit:true},202)
  assert.equal(forced.status,'대기열')
  assert.equal(forced.reserved.reason,'exhausted')
  assert.ok(forced.reserved.nextCheckAt)
  await s.post('/queue/cancel',{id:forced.id})

  await s.post('/routing',{limitAction:'auto'})
  const auto=await s.post('/jobs',{prompt:'예약',mode:'Codex'},202)
  assert.equal(auto.reserved.agent,'Codex')
  const listed=job(await s.state(),auto.id)
  assert.equal(listed.waiting,'limit')
  assert.match(listed.waitingText,/사용량 리셋 대기 · Codex 5시간 한도/)
  assert.equal(listed.limitWait.attempts,0)
  await s.post('/queue/cancel',{id:auto.id})
  assert.equal(job(await s.state(),auto.id).status,'취소됨')
})

test('전원 보존 한도의 Auto도 거절 JSON을 주고 지정 AI 예약은 이름을 유지한다',unix,async t=>{
  const s=await start(t)
  // Four of the five hours are left, so a reserve of 100% holds back anything up to 80%.
  s.quota(50,90)
  await s.refresh()
  await s.post('/providers',{action:'reserve',name:'Codex',percent:100})
  const held=await s.post('/jobs',{prompt:'자동',mode:'Auto'},409)
  assert.equal(held.error,'exhausted')
  assert.equal(held.exhausted[0].reason,'reserved')
  await s.post('/providers',{action:'reserve',name:'Codex',percent:0})
  s.quota(0,30)
  await s.refresh()
  const reserved=await s.post('/jobs',{prompt:'지정',mode:'Codex',reserveOnLimit:true},202)
  assert.equal(job(await s.state(),reserved.id).mode,'Codex')
})

test('리셋 뒤에도 못 쓰면 다시 미루고 쓸 수 있으면 실행하며 채팅 답은 원래 대화에 남는다',unix,async t=>{
  const s=await start(t)
  await s.post('/routing',{auto:true,fallback:false,excluded:[]})
  await s.post('/main-chat',{name:'Codex'})
  // The 5-hour window resets soon, but not before the request is in even on a busy machine.
  s.quota(0,20,1500,6*DAY)
  await s.refresh()
  const chat=await s.post('/jobs',{prompt:'안녕',chat:true,session:'본대화',reserveOnLimit:true},202)
  await delay(1600)
  await s.refresh()
  const waiting=await s.until(async()=>{
    const row=job(await s.state(),chat.id)
    return row?.limitWait?.attempts>=1&&row
  },'재확인 대기')
  assert.equal(waiting.status,'대기열')
  assert.equal(waiting.session,'본대화')
  assert.ok(waiting.limitLog.some(entry=>entry.event==='retry'))
  await delay(RETRY+80)
  await s.refresh()
  const again=await s.until(async()=>{
    const row=job(await s.state(),chat.id)
    return row?.limitWait?.attempts>=2&&row
  },'두 번째 재확인')
  assert.equal(again.status,'대기열')

  s.quota(80,80)
  await s.refresh()
  await delay(RETRY+80)
  const done=await s.until(async()=>{
    const row=job(await s.state(),chat.id)
    return row?.status==='완료'&&row
  },'예약 대화 미완료')
  assert.equal(done.session,'본대화')
  assert.equal(done.chat,true)
  assert.ok(done.steps.some(step=>step.text==='codex done'))
  assert.ok(done.limitLog.some(entry=>entry.event==='reserved'))
  assert.ok(done.limitLog.some(entry=>entry.event==='started'))
})

test('원격 요청은 자동 예약으로 대기열 권한을 우회하지 못한다',unix,async t=>{
  const s=await start(t)
  await s.post('/manage',{projectId:'default',action:'policy',id:'default',policy:{listed:true,allowRemote:true,preferred:'',tokens:0,usd:0,rules:''}})
  await s.post('/routing',{limitAction:'auto'})
  await s.post('/grant',{action:'request'})
  const token=(await s.state()).grant.secret
  // A request that waits for approval starts later, so a reserve in effect now does not refuse it.
  s.quota(50,90)
  await s.refresh()
  await s.post('/providers',{action:'reserve',name:'Codex',percent:100})
  assert.equal((await s.post('/jobs',{prompt:'승인 요청',mode:'Auto'},202,token)).status,'승인 대기')
  await s.post('/providers',{action:'reserve',name:'Codex',percent:0})
  s.quota(0,10)
  await s.refresh()
  const denied=await s.post('/jobs',{prompt:'원격',mode:'Auto',reserveOnLimit:true},409,token)
  assert.equal(denied.error,'exhausted')
  assert.equal(denied.reservable,false)
  await s.post('/jobs',{prompt:'원격',mode:'Auto',queue:true},409,token)
})

test('소진 시 설정은 다른 배정 설정과 함께 저장되고 잘못된 값은 아무것도 바꾸지 않는다',unix,async t=>{
  const s=await start(t)
  const rules={auto:true,fallback:false,excluded:[]}
  await s.post('/routing',{...rules,limitAction:'auto'})
  const saved=await s.state()
  assert.deepEqual([saved.limitAction,saved.routingPolicy.fallback],['auto',false])
  assert.equal('limitAction' in saved.routingPolicy,false)
  await s.post('/routing',{...rules,fallback:true,limitAction:'later'},400)
  const kept=await s.state()
  assert.deepEqual([kept.limitAction,kept.routingPolicy.fallback],['auto',false])
  await s.post('/routing',rules)
  assert.equal((await s.state()).limitAction,'auto')
})

test('주간 한도는 주간 리셋에, 직접 정한 시작 시각이 더 늦으면 그 시각에 처음 확인한다',unix,async t=>{
  const s=await start(t)
  s.quota(0,0,2*HOUR,3*DAY)
  await s.refresh()
  const {weekResetAt}=(await s.state()).quota.Codex
  const weekly=await s.post('/jobs',{prompt:'예약',mode:'Codex',reserveOnLimit:true},202)
  assert.deepEqual(weekly.reserved.windows.map(w=>w.window),['five','week'])
  assert.deepEqual([weekly.reserved.resetAt,weekly.reserved.nextCheckAt],[weekResetAt,weekResetAt])

  const when=weekResetAt+DAY
  const later=await s.post('/jobs',{prompt:'나중에',mode:'Codex',session:'나중',queue:true,when,reserveOnLimit:true},202)
  assert.deepEqual([later.reserved.resetAt,later.reserved.nextCheckAt],[weekResetAt,when])
  const row=job(await s.state(),later.id)
  assert.equal(row.when,when)
  assert.ok(row.waitingText.includes(new Date(when).getDate()+'일'),row.waitingText)
})

test('대기열 배정에서 뺀 AI는 예약해도 실행될 수 없으므로 거절만 한다',unix,async t=>{
  const s=await start(t)
  await s.post('/routing',{auto:true,fallback:true,excluded:[],queueExcluded:['Codex'],limitAction:'auto'})
  s.quota(0,50)
  await s.refresh()
  for(const mode of ['Codex','Auto']){
    const refused=await s.post('/jobs',{prompt:'예약',mode,reserveOnLimit:true},409)
    assert.deepEqual([refused.error,refused.reservable,refused.exhausted[0].agent],['exhausted',false,'Codex'],mode)
  }
  assert.equal((await s.state()).jobs.length,0)
})

test('예약 작업은 시작할 때의 최신 커밋에서 실행하고 예약·재확인·시작을 작업 기록에 남긴다',unix,async t=>{
  const s=await start(t)
  const head=()=>String(s.git('rev-parse','HEAD')).trim()
  const before=head()
  s.quota(0,60,1500)
  await s.refresh()
  const {id}=await s.post('/jobs',{prompt:'app.js 값을 고쳐 줘',mode:'Codex',reserveOnLimit:true},202)
  assert.equal('baseCommit' in s.saved(id),false)
  await s.until(async()=>s.saved(id).limitWait.attempts>=3,'세 번째 재확인')

  writeFileSync(s.cwd+'/app.js','export default 1\n')
  s.git('add','app.js')
  s.git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','newer')
  assert.notEqual(head(),before)
  writeFileSync(s.cwd+'/app.js','export default 2\n')
  s.quota(80,80)
  // The next quick recheck may start the job first; a refresh is then refused while it runs.
  await s.refresh().catch(error=>{if(error.actual!==409)throw error})
  const done=await s.until(async()=>{
    const row=s.saved(id)
    return row.finished&&row
  },'예약 작업 미완료')
  assert.equal(done.steps[0].text,'codex done')
  assert.equal(done.baseCommit,head())
  assert.ok(done.dirtyAtStart.count>0)
  assert.equal(readFileSync(done.dir+'/app.js','utf8'),'export default 1\n')
  const events=done.limitLog.map(entry=>entry.event)
  assert.deepEqual([events[0],events.at(-1)],['reserved','started'])
  const retries=done.limitLog.filter(entry=>entry.event==='retry')
  assert.equal(retries.reduce((sum,entry)=>sum+(entry.count||1),0),done.limitWait.attempts)
  assert.ok(retries.length<done.limitWait.attempts,'같은 재확인이 한 줄로 묶이지 않음')
  assert.equal('waiting' in done||'waitingText' in done,false)
})

test('bridge가 실제 서버의 거절·예약·대기 사유·취소를 그대로 전한다',unix,async t=>{
  const s=await start(t)
  s.quota(0,60)
  await s.refresh()
  const refused=await s.bridge('ask','--mode','Auto','고쳐 줘')
  assert.equal(refused.code,1)
  assert.match(refused.err,/- Codex 5시간 한도 · .*\d{2}:\d{2} 이후 다시 사용 가능\n지금 쓸 수 있는 다른 AI가 없습니다\.\n.*--reserve-on-limit/)
  const reserved=await s.bridge('ask','--mode','Auto','--reserve-on-limit','고쳐 줘')
  assert.equal(reserved.code,0,reserved.err)
  const [row]=(await s.state()).jobs
  assert.equal(row.waiting,'limit')
  const status=await s.bridge('status',row.id)
  assert.match(status.out,/대기 이유 · 사용량 리셋 대기 · Codex 5시간 한도 · .*이후 5분마다 확인/)
  assert.equal((await s.bridge('cancel',row.id)).code,0)
  const cancelled=job(await s.state(),row.id)
  assert.equal(cancelled.status,'취소됨')
  assert.equal('waitingText' in cancelled,false)
  assert.equal((await s.bridge('cancel',row.id)).code,1)
})

test('원격에는 배정에서 뺀 AI를 대안으로 권하지 않고, 대기 사유는 한도 예약에만 보인다',unix,async t=>{
  const s=await start(t,{grok:true})
  await s.post('/manage',{projectId:'default',action:'policy',id:'default',policy:{listed:true,allowRemote:true,preferred:'',tokens:0,usd:0,rules:''}})
  await s.post('/routing',{auto:true,fallback:true,excluded:[],remoteExcluded:['Grok']})
  s.quota(0,10)
  await s.refresh()
  await s.post('/grant',{action:'request'})
  const token=(await s.state()).grant.secret
  for(const mode of ['Codex','Auto']){
    const refused=await s.post('/jobs',{prompt:'원격',mode},409,token)
    assert.deepEqual([refused.error,refused.alternatives,refused.reservable],['exhausted',[],false],mode)
  }
  const {id}=await s.post('/jobs',{prompt:'예약',mode:'Codex',reserveOnLimit:true},202)
  const row=job(await s.state(token),id)
  assert.equal(row.waiting,'limit')
  assert.match(row.waitingText,/^사용량 리셋 대기 · Codex 5시간 한도/)
  await s.post('/queue/cancel',{id},403,token)
  assert.equal(job(await s.state(),id).status,'대기열')
})

test('서버가 꺼진 동안 지난 확인은 다시 켜지면 미루지 않고 바로 한다',unix,async t=>{
  const at=Date.now()-1000
  const s=await start(t,{saved:[{id:'due',projectId:'default',session:'기본',prompt:'app.js 값을 고쳐 줘',mode:'Codex',status:'대기열',date:at-HOUR,when:at,steps:[],
    waiting:'limit',limitWait:{agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt:at}],resetAt:at,nextCheckAt:at,attempts:0}}]})
  const done=await s.until(async()=>s.saved('due').finished&&s.saved('due'),'예약 작업 미완료')
  assert.equal(done.steps[0].text,'codex done')
  assert.equal(done.limitWait.attempts,0)
})
