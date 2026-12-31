import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,realpathSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {AgentHealth} from '../server/jobs/runner.js'
import {freePort} from './free-port.js'

const MIN=60000
const unix={skip:process.platform==='win32'}
const AUTH='인증 필요',LIMIT='한도 도달'

test('인증 정지만 풀고 한도 정지는 원래 해제 시각까지 남긴다',()=>{
  const health=new AgentHealth()
  health.record('Grok',{limited:true})
  const limit=health.snapshot().Grok
  assert.equal(limit.reason,LIMIT)
  assert.equal(health.releaseAuth('Grok'),false)
  assert.deepEqual(health.snapshot().Grok,limit)

  // Both pauses at once: the sign-in is shown first, and lifting it leaves the limit as it was.
  health.record('Grok',{auth:true})
  assert.equal(health.snapshot().Grok.reason,AUTH)
  health.record('Claude',{auth:true})
  assert.equal(health.releaseAuth('Grok'),true)
  assert.deepEqual(health.snapshot().Grok,limit)
  assert.equal(health.snapshot().Claude.reason,AUTH)
  assert.equal(health.releaseAuth('Grok'),false)
  assert.equal(health.releaseAuth('Claude'),true)
  assert.deepEqual(Object.keys(health.snapshot()),['Grok'])
  assert.deepEqual(health.snapshot(limit.until),{})
})

test('인증 실패보다 먼저 시작한 확인으로는 풀지 않고, 로그아웃 기록은 인증 정지와 함께 사라진다',()=>{
  const health=new AgentHealth()
  const before=Date.now()-1
  health.record('Codex',{auth:true})
  assert.equal(health.releaseAuth('Codex',before),false)
  assert.equal(health.authPaused('Codex'),true)
  assert.equal(health.wasSignedOut('Codex'),false)
  health.markSignedOut('Codex')
  assert.equal(health.wasSignedOut('Codex'),true)
  assert.equal(health.releaseAuth('Codex',Date.now()),true)
  // An old sign-out must not count towards the next pause.
  health.record('Codex',{auth:true})
  assert.equal(health.wasSignedOut('Codex'),false)
  assert.equal(health.authPaused('Codex'),true)
  assert.deepEqual(health.snapshot(Date.now()+31*MIN),{})
})

// Real server with mock CLIs. A flag file "<cli>.<flag>" changes how that CLI answers:
// auth/limit fail a task, signedout fails the sign-in status, noquota fails the usage reading, badtest fails the connection test.
async function start(t){
  const cwd=mkdtempSync(tmpdir()+'/anthias-auth-release-')
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test')
  const fail=name=>`[ -f "${cwd}/${name}.auth" ] && { echo "not logged in" >&2; exit 1; }
[ -f "${cwd}/${name}.limit" ] && { echo "usage limit" >&2; exit 1; }`
  const script=(name,body)=>writeFileSync(cwd+'/'+name,`#!/bin/sh\ncase "$*" in\n${body}\n*) exit 1;;\nesac\n`,{mode:0o700})
  const resetsAt=Date.now()+4*60*MIN
  const limits=JSON.stringify({id:2,result:{rateLimits:{primary:{usedPercent:10,resetsAt:Math.round(resetsAt/1000)}}}})
  script('codex',`"login status") [ -f "${cwd}/codex.signedout" ] && exit 1
echo "Logged in using ChatGPT";;
app-server*) [ -f "${cwd}/codex.noquota" ] && exit 1
echo '${limits}';;
exec*) ${fail('codex')}
echo '{"type":"item.completed","item":{"type":"agent_message","text":"codex done"}}';;`)
  script('grok',`*"usage --json"*) [ -f "${cwd}/grok.noquota" ] && exit 1
echo '${JSON.stringify({status:'ok',usedPercent:10,resetsAt:new Date(resetsAt).toISOString()})}';;
*stream-json*) ${fail('grok')}
echo '{"type":"result","subtype":"success","is_error":false,"result":"grok done"}';;
*"Return exactly OK."*) [ -f "${cwd}/grok.badtest" ] && { echo "not logged in" >&2; exit 1; }
echo OK;;`)
  script('claude',`"auth status --json") [ -f "${cwd}/claude.signedout" ] && { echo '{"loggedIn":false}'; exit 0; }
echo '{"loggedIn":true,"subscriptionType":"max"}';;
*stream-json*) ${fail('claude')}
echo '{"type":"result","subtype":"success","is_error":false,"result":"claude done"}';;
*"Return exactly OK."*) [ -f "${cwd}/claude.badtest" ] && { echo "not logged in" >&2; exit 1; }
echo OK;;`)
  const store=cwd+'/.anthias/'+Buffer.from(realpathSync(cwd)).toString('base64url')
  const port=await freePort(),base='http://127.0.0.1:'+port
  // No USER and an empty HOME: the server must not find real Claude credentials.
  const proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)},stdio:'ignore'
  })
  t.after(()=>{proc.kill();rmSync(cwd,{recursive:true,force:true,maxRetries:5,retryDelay:50})})
  const request=async(path,body,status=200)=>{
    const res=await fetch(base+path,{method:body?'POST':'GET',body:body&&JSON.stringify(body),
      headers:{origin:base,'content-type':'application/json'}})
    const data=await res.json()
    assert.equal(res.status,status,path+' '+JSON.stringify(body)+' '+JSON.stringify(data))
    return data
  }
  const state=()=>request('/state')
  const until=async(check,label)=>{
    for(let i=0;i<250;i++){
      const value=await check().catch(()=>null)
      if(value)return value
      await delay(40)
    }
    assert.fail(label)
  }
  const find=async id=>(await state()).jobs.find(j=>j.id===id)
  const work=async mode=>{
    const {id}=await request('/jobs',{prompt:'app.js 값을 고쳐 줘',mode},202)
    return until(async()=>{
      const job=await find(id)
      return !['승인 대기','실행 중','대기열'].includes(job?.status)&&job?.meter?.reason!=='조회 대기'&&job
    },'작업 미완료')
  }
  const flag=name=>writeFileSync(cwd+'/'+name,''),clear=name=>rmSync(cwd+'/'+name,{force:true})
  await until(async()=>(await state()).available.length===3,'서버 준비 실패')
  return {
    state,find,work,flag,clear,
    saved:id=>JSON.parse(readFileSync(store+'/jobs.json','utf8')).find(j=>j.id===id),
    paused:async name=>(await state()).paused[name],
    canTest:async name=>(await state()).providers.find(p=>p.name===name).canTest,
    check:(name,status)=>request('/providers',{action:'test',name},status),
    // The same scan that runs every five minutes.
    refresh:()=>request('/providers',{action:'refresh'}),
    switchOn:name=>request('/providers',{action:'toggle',name,enabled:true}),
    // A task of this AI alone that fails for the given reason.
    async fail(name,reason){
      const file=name.toLowerCase()+'.'+reason
      flag(file)
      const job=await work(name)
      clear(file)
      return job
    }
  }
}
const releases=(job,name)=>job.steps.flatMap(s=>s.events||[]).filter(e=>e.message===name+' 인증 확인 · 일시정지 해제')
const excludedOf=(job,name)=>job.excluded?.find(e=>e.name===name)
const ran=job=>new Set(job.steps.map(s=>s.name))

test('연결 검사에 실패하면 인증 정지를 유지하고, 통과하면 바로 풀어 안내에서 지우고 로그에 남긴다',unix,async t=>{
  const s=await start(t)
  assert.equal(await s.canTest('Claude'),false)
  const stopped=await s.fail('Claude','auth')
  assert.equal(stopped.steps[0].status,AUTH)
  const pause=await s.paused('Claude')
  assert.equal(pause.reason,AUTH)
  const told=await s.work('Discuss')
  assert.equal(ran(told).has('Claude'),false)
  const notice={name:'Claude',reason:'auth',until:pause.until,detail:'인증 실패로 일시정지'}
  assert.deepEqual(excludedOf(told,'Claude'),notice)

  // Still signed out: nothing changes, not even the end time.
  assert.equal(await s.canTest('Claude'),true)
  s.flag('claude.badtest')
  await s.check('Claude',422)
  assert.deepEqual(await s.paused('Claude'),pause)
  assert.deepEqual(excludedOf(await s.find(told.id),'Claude'),notice)
  assert.equal(releases(await s.find(stopped.id),'Claude').length,0)

  s.clear('claude.badtest')
  await s.check('Claude')
  assert.equal(await s.paused('Claude'),undefined)
  assert.equal(await s.canTest('Claude'),false)
  assert.equal(excludedOf(await s.find(told.id),'Claude'),undefined)
  assert.equal(excludedOf(s.saved(told.id),'Claude'),undefined)
  // Recorded once, in the step whose failure caused the pause, and kept on disk.
  await s.refresh()
  assert.equal(releases(await s.find(stopped.id),'Claude').length,1)
  assert.equal(releases(s.saved(stopped.id),'Claude').length,1)
  assert.equal(releases(await s.find(told.id),'Claude').length,0)

  const next=await s.work('Discuss')
  assert.equal(ran(next).has('Claude'),true)
  assert.equal('excluded' in next,false)
})

test('자동 상태 확인은 새 사용량이나 재로그인이 확인될 때만 인증 정지를 푼다',unix,async t=>{
  const s=await start(t)
  // Codex: a fresh usage reading proves the sign-in. Without one the saved credentials are not enough.
  s.flag('codex.noquota')
  const stopped=await s.fail('Codex','auth')
  const pause=await s.paused('Codex')
  assert.equal(pause.reason,AUTH)
  const told=await s.work('Discuss')
  assert.equal(excludedOf(told,'Codex').detail,'인증 실패로 일시정지')
  await s.refresh()
  assert.equal((await s.state()).providers.find(p=>p.name==='Codex').status,'사용 가능')
  assert.deepEqual(await s.paused('Codex'),pause)
  assert.deepEqual(excludedOf(await s.find(told.id),'Codex'),excludedOf(told,'Codex'))
  assert.equal(releases(await s.find(stopped.id),'Codex').length,0)
  s.clear('codex.noquota')
  await s.refresh()
  assert.equal(await s.paused('Codex'),undefined)
  assert.equal(excludedOf(await s.find(told.id),'Codex'),undefined)
  assert.equal(releases(s.saved(stopped.id),'Codex').length,1)

  // Claude and Codex: signed out during the pause, then signed in again.
  s.flag('codex.noquota')
  for(const name of ['Codex','Claude']){
    const file=name.toLowerCase()+'.signedout'
    const failed=await s.fail(name,'auth')
    const kept=await s.paused(name)
    s.flag(file)
    await s.refresh()
    assert.deepEqual(await s.paused(name),kept,name+' 로그아웃 상태')
    assert.equal(releases(await s.find(failed.id),name).length,0)
    s.clear(file)
    await s.refresh()
    assert.equal(await s.paused(name),undefined,name+' 재로그인')
    assert.equal(releases(await s.find(failed.id),name).length,1)
  }
  assert.equal('excluded' in await s.work('Discuss'),false)
})

test('한도 정지는 연결 검사와 자동 상태 확인을 통과해도 유지된다',unix,async t=>{
  const s=await start(t)
  const stopped=await s.fail('Grok','limit')
  assert.equal(stopped.steps[0].status,LIMIT)
  const limit=await s.paused('Grok')
  assert.equal(limit.reason,LIMIT)
  const told=await s.work('Discuss')
  const notice={name:'Grok',reason:'paused',until:limit.until,detail:'한도 도달로 일시정지'}
  assert.deepEqual(excludedOf(told,'Grok'),notice)
  const kept=async label=>{
    assert.deepEqual(await s.paused('Grok'),limit,label)
    assert.deepEqual(excludedOf(await s.find(told.id),'Grok'),notice,label)
    assert.equal(releases(await s.find(stopped.id),'Grok').length,0,label)
  }
  await s.refresh()
  await kept('사용량을 새로 읽은 자동 확인')

  // A limited AI is only offered the test once its connection is unknown, as after switching it on without a usage reading.
  s.flag('grok.noquota')
  await s.switchOn('Grok')
  assert.equal(await s.canTest('Grok'),true)
  await s.check('Grok')
  await kept('통과한 연결 검사')

  // Sign-in failure on top of the limit: the test lifts only the sign-in part.
  const auth=await s.fail('Grok','auth')
  assert.equal((await s.paused('Grok')).reason,AUTH)
  const both=await s.work('Discuss')
  assert.equal(excludedOf(both,'Grok').reason,'auth')
  await s.check('Grok')
  await kept('겹친 인증 정지 해제')
  assert.deepEqual(excludedOf(await s.find(both.id),'Grok'),notice)
  assert.equal(releases(await s.find(auth.id),'Grok').length,1)
  const next=await s.work('Discuss')
  assert.equal(ran(next).has('Grok'),false)
  assert.deepEqual(excludedOf(next,'Grok'),notice)
})
