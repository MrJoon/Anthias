import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {devices} from '../server/remote/devices.js'
import {readLocalKey} from '../server/remote/local-auth.js'
import {devTiers,learn,reserveAllows} from '../public/routing.js'
import {shouldShowFirstRunGuide} from '../public/conversation.js'

const HOUR=3600000,DAY=24*HOUR
const unix={skip:process.platform==='win32',timeout:30000}
const origin='https://phone.example'

// Real server with in-memory HTTP transport (no port binding).
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[]
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({external,url,headers,body})=>{
  const req=Object.assign(Readable.from(body===undefined?[]:[body]),{
    url,method:body===undefined?'GET':'POST',headers,socket:{remoteAddress:'127.0.0.1'}
  })
  let status=200
  handlers[Number(external)](req,{
    setHeader(){},
    writeHead(code){status=code},
    end(raw){
      const text=raw==null?'':Buffer.isBuffer(raw)?raw.toString('utf8'):String(raw)
      process.send({status,raw:text})
    }
  })
})
process.send('ready')
`

async function fixture(t,{rows=[],codexQuota,grok=false,codexLimit=false}={}){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-preview-')))
  let child
  async function stop(){
    if(child?.exitCode===null&&child.signalCode===null){
      child.kill('SIGKILL')
      await once(child,'exit')
    }
  }
  t.after(async()=>{await stop();fs.rmSync(home,{recursive:true,force:true,maxRetries:5})})
  const cwd=join(home,'repo')
  fs.mkdirSync(cwd,{recursive:true})
  execFileSync('git',['init','-q'],{cwd})
  fs.writeFileSync(join(cwd,'app.js'),'export const ok = true\n')
  execFileSync('git',['add','app.js'],{cwd})
  execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','init'],{cwd})
  const base=join(home,'.anthias',Buffer.from(cwd).toString('base64url'))
  fs.mkdirSync(base,{recursive:true})
  fs.writeFileSync(join(base,'jobs.json'),JSON.stringify(rows))
  fs.writeFileSync(join(base,'projects.json'),JSON.stringify({selected:'default',
    items:['default','other'].map(id=>({id,name:id,root:cwd}))}))

  const quotaJson=codexQuota??{
    id:2,
    result:{rateLimits:{
      primary:{usedPercent:10,resetsAt:Math.round((Date.now()+4*HOUR)/1000)},
      secondary:{usedPercent:10,resetsAt:Math.round((Date.now()+6*DAY)/1000)}
    }}
  }
  fs.writeFileSync(join(home,'codex.json'),JSON.stringify(quotaJson)+'\n')
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT';;
  app-server) cat "$HOME/codex.json";;
  exec)
    if [ -e "$HOME/codex-limit" ]; then
      echo 'rate limit exceeded' >&2
      exit 1
    fi
    echo '{"type":"item.completed","item":{"type":"agent_message","text":"codex done"}}';;
  *) exit 1;;
esac
`,{mode:0o700})
  if(codexLimit)fs.writeFileSync(join(home,'codex-limit'),'')

  if(grok){
    fs.writeFileSync(join(home,'grok.json'),JSON.stringify({
      status:'ok',usedPercent:50,resetsAt:new Date(Date.now()+6*DAY).toISOString()
    }))
    fs.writeFileSync(join(home,'grok'),`#!/bin/sh
case "$*" in
  *"usage --json"*) cat "$HOME/grok.json";;
  *stream-json*) echo '{"type":"result","subtype":"success","is_error":false,"result":"grok done"}';;
  *) echo OK;;
esac
`,{mode:0o700})
  }

  const issue=role=>devices(join(base,'devices.json')).issue({name:'Phone-'+role,role,days:1,pin:randomUUID()},'default')
  const owner=issue('owner'),member=issue('member')

  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd,env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_CLI_CHECK:'off'},stdio:['ignore','ignore','inherit','ipc']
  })
  assert.equal((await Promise.race([once(child,'message'),once(child,'exit')]))[0],'ready')

  async function rawRequest(url,input,secret,extra={}){
    const external=typeof secret==='string'
    const host=external?new URL(origin).host:'127.0.0.1:4317'
    const headers={host,origin:external?origin:'http://'+host,'content-type':'application/json',
      'x-anthias-project':'default',...(secret!==null?{authorization:'Bearer '+(secret??readLocalKey(home))}:{}),...extra}
    const result=once(child,'message')
    child.send({external,url,headers,body:input===undefined?undefined:JSON.stringify(input)})
    const [reply]=await result
    return reply
  }
  async function request(url,input,secret,status=200,extra={}){
    const {status:actual,raw}=await rawRequest(url,input,secret,extra)
    assert.equal(actual,status,url+' '+raw)
    return JSON.parse(raw)
  }
  const state=secret=>request('/state',undefined,secret)
  const submit=(body,secret)=>request('/jobs',body,secret,202)
  const settled=async(id,secret)=>{
    for(let i=0;i<200;i++){
      const job=(await state(secret)).jobs.find(j=>j.id===id)
      if(job&&!['승인 대기','실행 중','대기열'].includes(job.status)&&job.meter?.reason!=='조회 대기')return job
      await delay(30)
    }
    assert.fail('작업 미완료: '+id)
  }
  return {request,rawRequest,state,submit,settled,owner,member}
}

test('/state의 tiers는 devTiers(learn(jobs))와 같고 보존 시간 비례 입력을 제공하며 원격에 민감 설정을 숨긴다',unix,async t=>{
  const makeSteps=(category,name,n,extra={})=>Array.from({length:n},()=>({
    id:randomUUID(),projectId:name==='Codex'?'other':'default',session:'기본',prompt:'work',mode:name,
    category,status:'완료',date:Date.now()-DAY,steps:[{name,role:'개발',status:'완료',...extra}]
  }))
  const rows=[
    ...makeSteps('general','Claude',8),
    ...makeSteps('general','Gemini',6),...makeSteps('general','Gemini',2,{rating:-1}),
    ...makeSteps('ui','Codex',4),...makeSteps('debug','Codex',4,{rating:-1}),
    ...makeSteps('docs','Grok',7,{rating:1}),
    ...makeSteps('review','Codex',10,{rating:1})
  ]
  const expectedTiers=devTiers(learn(rows))
  assert.deepEqual(expectedTiers,{Claude:'lead',Gemini:'light',Codex:'support',Grok:'lead'})

  // 5h window: 25% remaining with 30m left -> effective reserve at 30% is ~3% (allows).
  // Weekly window: 25% remaining with 6d left -> effective reserve at 30% is ~25.7% (blocks), at 20% is ~17.1% (allows).
  const codexQuota={
    id:2,
    result:{rateLimits:{
      primary:{usedPercent:75,resetsAt:Math.round((Date.now()+0.5*HOUR)/1000)},
      secondary:{usedPercent:75,resetsAt:Math.round((Date.now()+6*DAY)/1000)}
    }}
  }
  const s=await fixture(t,{rows,codexQuota})

  const local=await s.state()
  assert.deepEqual(local.tiers,expectedTiers)
  assert.deepEqual(local.tiers,devTiers(local.stats))
  assert.ok(Number.isFinite(local.effectiveQuota.Codex.five))
  assert.ok(Number.isFinite(local.effectiveQuota.Codex.fiveResetAt))
  assert.ok(Number.isFinite(local.effectiveQuota.Codex.week))
  assert.ok(Number.isFinite(local.effectiveQuota.Codex.weekResetAt))

  // Saved reserve of 30% blocks Codex via weekly time-proportional floor; 20% allows it.
  await s.request('/providers',{action:'reserve',name:'Codex',percent:30})
  const blocked=await s.state()
  assert.equal(blocked.reserve.Codex,30)
  assert.equal(reserveAllows(blocked.effectiveQuota.Codex,blocked.reserve.Codex),false)
  assert.ok(blocked.available.includes('Codex'))
  assert.ok(!blocked.order.includes('Codex'))

  await s.request('/providers',{action:'reserve',name:'Codex',percent:20})
  const allowed=await s.state()
  assert.equal(allowed.reserve.Codex,20)
  assert.equal(reserveAllows(allowed.effectiveQuota.Codex,allowed.reserve.Codex),true)
  assert.ok(allowed.order.includes('Codex'))

  // Owner device gets preview inputs without host-only secrets; untrusted remote hides local settings.
  const ownerState=await s.state(s.owner.secret)
  assert.deepEqual(ownerState.tiers,expectedTiers)
  assert.equal(ownerState.reserve.Codex,20)
  assert.equal(ownerState.key,undefined)
  assert.equal(ownerState.webhooks,undefined)

  const remoteState=await s.state(s.member.secret)
  assert.equal(remoteState.tiers,undefined)
  assert.equal(remoteState.stats,undefined)
  assert.equal(remoteState.reserve,undefined)
  assert.equal(remoteState.effectiveQuota,undefined)
  assert.equal(remoteState.key,undefined)
  assert.equal(remoteState.routingPolicy.weights,undefined)
  assert.equal(remoteState.routingPolicy.excluded,undefined)
})

test('첫 실행 안내는 실제 /state 응답 기준으로 서버 PC와 소유자 기기에만 표시된다',unix,async t=>{
  const s=await fixture(t)
  const host=await s.state(),owner=await s.state(s.owner.secret),member=await s.state(s.member.secret)
  for(const state of [host,owner,member])assert.deepEqual(state.jobs,[])

  assert.equal(host.remote,false)
  assert.equal(shouldShowFirstRunGuide(host,null),true)
  assert.equal(owner.remote,false)
  assert.equal(owner.device.role,'owner')
  assert.equal(shouldShowFirstRunGuide(owner,null),true)
  assert.equal(member.remote,true)
  assert.equal(shouldShowFirstRunGuide(member,null),false)

  // Connection tests stay on the host, which is why the owner guide points there.
  await s.request('/providers',{action:'test',name:'Codex'},s.owner.secret,403)
})

test('expected는 알려진 AI와 모델 길이를 검증해 저장하고 잘못된 값은 무시하며 배정에 영향을 주지 않는다',unix,async t=>{
  const s=await fixture(t)
  const future=Date.now()+HOUR

  // Valid expected: agent + model (trimmed, extra fields stripped) and agent-only / empty model.
  const validFull=await s.submit({
    mode:'Auto',prompt:'queued full',queue:true,when:future,
    expected:{agent:'Codex',model:' gpt-6.2-sol ',extra:'ignored'}
  })
  const validAgentOnly=await s.submit({
    mode:'Auto',prompt:'queued agent only',queue:true,when:future,
    expected:{agent:'Claude'}
  })
  const validNullModel=await s.submit({
    mode:'Auto',prompt:'queued null model',queue:true,when:future,
    expected:{agent:'Gemini',model:null}
  })
  const validEmptyModel=await s.submit({
    mode:'Auto',prompt:'queued empty model',queue:true,when:future,
    expected:{agent:'Grok',model:'   '}
  })
  const validMaxLen=await s.submit({
    mode:'Auto',prompt:'queued max model',queue:true,when:future,
    expected:{agent:'Codex',model:'m'.repeat(80)}
  })

  // Invalid expected values must be ignored (202 accepted, job.expected omitted).
  const invalidCases=[
    undefined,null,'Codex',123,[],{},
    {agent:'UnknownAI',model:'gpt-6.2-sol'},
    {agent:'Auto',model:'gpt-6.2-sol'},
    {agent:'__proto__'},
    {agent:'Codex',model:'m'.repeat(81)},
    {agent:'Codex',model:123},
    {agent:'Codex',model:'gpt-6.2-sol\ninjected'}
  ]
  const invalidIds=[]
  for(const [i,expected] of invalidCases.entries()){
    const body={mode:'Auto',prompt:'queued invalid '+i,queue:true,when:future}
    if(expected!==undefined)body.expected=expected
    invalidIds.push((await s.submit(body)).id)
  }

  const localJobs=(await s.state()).jobs
  const remoteJobs=(await s.state(s.member.secret)).jobs
  for(const list of [localJobs,remoteJobs]){
    const byId=id=>list.find(j=>j.id===id)
    assert.deepEqual(byId(validFull.id).expected,{agent:'Codex',model:'gpt-6.2-sol'})
    assert.deepEqual(byId(validAgentOnly.id).expected,{agent:'Claude'})
    assert.deepEqual(byId(validNullModel.id).expected,{agent:'Gemini'})
    assert.deepEqual(byId(validEmptyModel.id).expected,{agent:'Grok'})
    assert.deepEqual(byId(validMaxLen.id).expected,{agent:'Codex',model:'m'.repeat(80)})
    for(const id of invalidIds)assert.equal(byId(id).expected,undefined)
  }

  // expected must not influence routing even when it names a different (unavailable) AI.
  const runJob=await s.submit({
    mode:'Auto',session:'run-expected',prompt:'test request',
    expected:{agent:'Gemini',model:'gemini-4-neon'}
  })
  const doneLocal=await s.settled(runJob.id)
  assert.equal(doneLocal.status,'완료')
  assert.deepEqual(doneLocal.expected,{agent:'Gemini',model:'gemini-4-neon'})
  assert.equal(doneLocal.steps[0].name,'Codex')
  assert.equal(doneLocal.routing.name,'Codex')
  assert.ok(typeof doneLocal.routing.reason==='string'&&doneLocal.routing.reason.length>0)

  const doneRemote=(await s.state(s.member.secret)).jobs.find(j=>j.id===runJob.id)
  assert.deepEqual(doneRemote.expected,{agent:'Gemini',model:'gemini-4-neon'})
  assert.equal(doneRemote.routing.name,'Codex')
  assert.ok(typeof doneRemote.routing.reason==='string'&&doneRemote.routing.reason.length>0)
  assert.equal(doneRemote.routing.headroom,undefined)
  assert.equal(doneRemote.routing.held,undefined)
  assert.equal(doneRemote.routing.previous,undefined)
})

test('실패 전환 기록과 배정 이유를 로컬·원격 작업 응답에 포함하고 정적 허용 목록에 모듈을 등록한다',unix,async t=>{
  const s=await fixture(t,{grok:true,codexLimit:true})
  await s.request('/routing',{auto:true,fallback:true,excluded:[],strategy:'custom',weights:{Codex:5,Grok:2}})

  const {id}=await s.submit({
    mode:'Auto',prompt:'test request',
    expected:{agent:'Codex',model:'gpt-6.2-sol'}
  })
  const localJob=await s.settled(id)
  assert.equal(localJob.status,'완료')
  assert.deepEqual(localJob.expected,{agent:'Codex',model:'gpt-6.2-sol'})
  assert.equal(localJob.routing.name,'Codex')
  assert.match(localJob.routing.reason,/^사용자 순서 1순위/)
  assert.equal(localJob.steps[0].name,'Codex')
  assert.equal(localJob.steps[0].status,'한도 도달')
  assert.equal(localJob.steps[1].name,'Grok')
  assert.equal(localJob.steps[1].status,'완료')
  assert.deepEqual(localJob.steps[1].handoff,{from:'Codex',reason:'사용 한도 도달'})

  const remoteJob=(await s.state(s.member.secret)).jobs.find(j=>j.id===id)
  assert.deepEqual(remoteJob.expected,{agent:'Codex',model:'gpt-6.2-sol'})
  assert.equal(remoteJob.routing.name,'Codex')
  assert.doesNotMatch(remoteJob.routing.reason,/\d+순위|\d+ \/ 5/)
  assert.match(remoteJob.routing.reason,/^사용자 우선순위/)
  assert.deepEqual(remoteJob.steps[1].handoff,{from:'Codex',reason:'사용 한도 도달'})

  // Static asset allowlist: /routing.js serves reserveAllows; /plan-rules.js is registered; unknown paths require auth.
  const routingAsset=await s.rawRequest('/routing.js',undefined,null)
  assert.equal(routingAsset.status,200)
  assert.match(routingAsset.raw,/export function reserveAllows\b/)

  const planRulesAsset=await s.rawRequest('/plan-rules.js',undefined,null)
  assert.ok(planRulesAsset.status===200||planRulesAsset.status===404,'/plan-rules.js must be allowlisted, got '+planRulesAsset.status)

  const unknownAsset=await s.rawRequest('/not-allowed.js',undefined,null)
  assert.equal(unknownAsset.status,401)
})
