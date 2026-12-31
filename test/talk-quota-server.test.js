import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {translate} from '../public/language.js'
import {git} from '../server/projects/workspace.js'

// Real server integration tests for Talk ("opinions") participation thresholds.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
let handler
globalThis.fetch=async()=>{throw new Error('network disabled in test')}
http.createServer=fn=>{
  handler??=fn
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,body})=>{
  const host='127.0.0.1:4317'
  const headers={host,origin:'http://'+host,'content-type':'application/json','x-anthias-project':'default'}
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method:body?'POST':'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handler(req,{setHeader(){},writeHead(value){status=value},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
const unix={skip:process.platform==='win32',timeout:60000}
const HOUR=3600000,DAY=24*HOUR
// A Talk of the standard depth can call one AI in each of 5 rounds, for the check after round 1 and for the
// summary, so the fallback estimates are 7 calls of 2 (five hours) or 1 (week, plan).
const who=job=>[...new Set(job.steps.map(x=>x.name))].sort()
const called=s=>[...new Set(s.calls())]
const TOPIC='변수 이름 규칙을 어떻게 정할까'

const invokeMock=(home,name,answer)=>`
  touch "${home}/${name}.started"
  printf '%s\\n' "${name}" > "${home}/calls/${name}-$$"
  while [ -f "${home}/${name}.hold" ]; do sleep 0.05; done
  echo '${answer}'`

async function server(t,{clis=['codex','grok','agy'],rows=[]}={}){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-talk-quota-')))
  let child
  t.after(async()=>{
    if(child?.exitCode===null&&child.signalCode===null){
      child.kill('SIGKILL')
      await once(child,'exit')
    }
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
  })
  const root=join(home,'source')
  git(home,['init','-q','source'])
  fs.writeFileSync(join(root,'app.js'),'const base = 1\n')
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])
  fs.mkdirSync(join(home,'calls'))

  const write=(name,value)=>fs.writeFileSync(join(home,name),value)
  const second=at=>Math.round(at/1000)
  const setCodex=(five,week=80,{fiveResetAt,weekResetAt}={})=>write('codex.json',JSON.stringify({id:2,result:{rateLimits:{
    primary:{usedPercent:Math.round((100-five)*100)/100,...(fiveResetAt?{resetsAt:second(fiveResetAt)}:{})},
    secondary:{usedPercent:Math.round((100-week)*100)/100,...(weekResetAt?{resetsAt:second(weekResetAt)}:{})}
  }}})+'\n')
  const setGrok=(planRemaining,planResetAt)=>write('grok.json',JSON.stringify({
    status:'ok',
    usedPercent:Math.round((100-planRemaining)*100)/100,
    ...(planResetAt?{resetsAt:new Date(planResetAt).toISOString()}:{})
  }))
  const setGemini=(five,week=80,{fiveResetAt,weekResetAt}={})=>write('gemini.tsv',[
    `Gemini Models\tFive Hour Limit Remaining\t${five}%\t${fiveResetAt?new Date(fiveResetAt).toISOString():''}`,
    `Gemini Models\tWeekly Limit Remaining\t${week}%\t${weekResetAt?new Date(weekResetAt).toISOString():''}`
  ].join('\n')+'\n')

  setCodex(80,80)
  setGrok(80)
  setGemini(80,80)

  if(clis.includes('codex'))fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
login) echo 'Logged in using ChatGPT';;
app-server) cat "${home}/codex.json";;
exec) ${invokeMock(home,'codex','{"type":"item.completed","item":{"type":"agent_message","text":"CODEX-SAYS 짧게 쓰자"}}')};;
*) exit 1;;
esac
`,{mode:0o700})
  if(clis.includes('grok'))fs.writeFileSync(join(home,'grok'),`#!/bin/sh
case "$*" in
*"usage --json"*) cat "${home}/grok.json";;
*stream-json*) ${invokeMock(home,'grok','{"type":"result","subtype":"success","is_error":false,"result":"GROK-SAYS 길게 쓰자"}')};;
*) echo OK;;
esac
`,{mode:0o700})
  if(clis.includes('agy'))fs.writeFileSync(join(home,'agy'),`#!/bin/sh
case "$*" in
usage) cat "${home}/gemini.tsv";;
*stream-json*) ${invokeMock(home,'gemini','{"status":"SUCCESS","is_error":false,"result":"GEMINI-SAYS 균형 있게 쓰자"}')};;
*) exit 1;;
esac
`,{mode:0o700})

  const base=join(home,'.anthias',Buffer.from(root).toString('base64url')),file=join(base,'jobs.json')
  fs.mkdirSync(base,{recursive:true})
  fs.writeFileSync(file,JSON.stringify(rows))

  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8'}
  })
  assert.equal((await once(child,'message'))[0],'ready')

  let ipc=Promise.resolve()
  const request=(url,body,expected=200)=>ipc=ipc.then(async()=>{
    const answer=once(child,'message')
    child.send({url,body})
    const [{status,data}]=await answer
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  })
  const state=()=>request('/state')
  async function until(check,label){
    for(let i=0;i<600;i++){
      const value=await check()
      if(value)return value
      await delay(25)
    }
    assert.fail(label)
  }
  await until(async()=>(await state()).available.length===clis.length,'서버 준비 실패')

  const find=async id=>(await state()).jobs.find(j=>j.id===id)
  const saved=()=>JSON.parse(fs.readFileSync(file,'utf8'))
  const settled=id=>until(async()=>{
    const job=await find(id)
    return job&&!['승인 대기','대기열','실행 중'].includes(job.status)&&job.meter?.reason!=='조회 대기'&&job
  },'작업 미완료')
  const post=(body,expected=202)=>request('/jobs',{prompt:TOPIC,mode:'Talk',...body},expected)
  const work=async body=>settled((await post(body,202)).id)
  const refresh=()=>request('/providers',{action:'refresh'})
  const reserve=(name,percent)=>request('/providers',{action:'reserve',name,percent})
  const calls=()=>{
    const dir=join(home,'calls')
    const names=fs.readdirSync(dir).map(f=>fs.readFileSync(join(dir,f),'utf8').trim()).sort()
    for(const f of fs.readdirSync(dir))fs.rmSync(join(dir,f))
    return names
  }
  const hold=name=>{
    fs.rmSync(join(home,name+'.started'),{force:true})
    write(name+'.hold','')
  }
  const release=name=>fs.rmSync(join(home,name+'.hold'),{force:true})
  const started=name=>fs.existsSync(join(home,name+'.started'))

  return {setCodex,setGrok,setGemini,request,state,until,find,saved,settled,post,work,refresh,reserve,calls,hold,release,started}
}

test('같은 값이면 참여하고 일부 AI만 문턱 미달이면 talk-quota로 제외·기록한 채 토의를 진행한다',unix,async t=>{
  const s=await server(t)
  // Codex: reserve 10 with no reset -> exact floor 10; fallback five estimate 14 -> exact boundary 24.
  // Grok: reserve 30 with 3.5d left -> floor 15; fallback plan estimate 7 -> 22 clears threshold.
  await s.reserve('Codex',10)
  await s.reserve('Grok',30)
  s.setCodex(24,80)
  s.setGrok(22,Date.now()+3.5*DAY)
  s.setGemini(80,80)
  await s.refresh()
  s.calls()

  const exact=await s.work({session:'exact'})
  assert.equal(exact.status,'완료',JSON.stringify(exact))
  assert.deepEqual(who(exact),['Codex','Gemini','Grok'])
  assert.deepEqual(called(s),['codex','gemini','grok'])
  assert.equal(exact.excluded,undefined)

  // Drop Grok above reserve floor (15) but below floor + estimate (22).
  // Threshold still applies even when the user names Grok in talkPicks/defaultLlm.
  s.setGrok(19.5,Date.now()+3.5*DAY)
  await s.refresh()
  s.calls()

  const partial=await s.work({
    session:'partial',
    defaultLlm:'Grok',
    talkPicks:{Codex:{effort:'high'},Grok:{}}
  })
  assert.equal(partial.status,'완료',JSON.stringify(partial))
  assert.deepEqual(who(partial),['Codex','Gemini'])
  assert.deepEqual(called(s),['codex','gemini'])

  // Check excluded format, reason, detail, non-duplication, and persistence in both /state and jobs.json.
  const fromState=await s.find(partial.id)
  const fromDisk=s.saved().find(j=>j.id===partial.id)
  for(const view of [partial,fromState,fromDisk]){
    assert.equal(view.excluded.length,1)
    assert.equal(view.excluded[0].name,'Grok')
    assert.equal(view.excluded[0].reason,'talk-quota')
    assert.equal(view.excluded[0].window,'plan')
    assert.equal(view.excluded[0].estimate,7)
    assert.equal(view.excluded[0].detail,'토의 예상 사용량 7%p를 쓰면 보존 기준 아래로 내려감')
    assert.equal(view.held,undefined)
  }
})

test('보존 0일 때 예상 사용량만 검사하고 실제 사용량 표본과 실행 중 작업 차감을 반영한다',unix,async t=>{
  // Seed 3 Grok plan samples (deltas 5, 7, 3 -> P75 = 7) to verify real sample reuse.
  const grokSamples=[5,7,3].map((delta,i)=>({
    id:'sample-'+i,
    projectId:'default',
    session:'samples',
    mode:'Grok',
    prompt:'표본 작업',
    status:'완료',
    date:10+i,
    started:10+i,
    finished:20+i,
    steps:[{name:'Grok',role:'개발',status:'완료',text:'완료'}],
    meter:{used:['Grok'],rows:{Grok:{plan:{start:90,end:90-delta,delta}}}}
  }))
  const s=await server(t,{rows:grokSamples})

  // Reserve 0 everywhere: Codex exact boundary (five=14, week=7), Grok below P75 sample estimate (48 < 7 * 7).
  s.setCodex(14,7)
  s.setGemini(80,80)
  s.setGrok(48,Date.now()+3.5*DAY)
  await s.refresh()
  s.calls()

  const sampled=await s.work({session:'zero-reserve'})
  assert.equal(sampled.status,'완료',JSON.stringify(sampled))
  assert.deepEqual(who(sampled),['Codex','Gemini'])
  assert.deepEqual(called(s),['codex','gemini'])
  assert.equal(sampled.excluded.length,1)
  assert.equal(sampled.excluded[0].name,'Grok')
  assert.equal(sampled.excluded[0].reason,'talk-quota')
  assert.equal(sampled.excluded[0].estimate,49)
  assert.equal(sampled.excluded[0].detail,'남은 양이 토의 예상 사용량 49%p보다 적음')
  assert.doesNotMatch(sampled.excluded[0].detail,/보존 기준/)

  // Exact boundary with real sample (49 >= 49) allows Grok to join.
  s.setGrok(49,Date.now()+3.5*DAY)
  await s.refresh()
  s.calls()
  const exactSample=await s.work({session:'exact-sample'})
  assert.equal(exactSample.status,'완료')
  assert.deepEqual(who(exactSample),['Codex','Gemini','Grok'])

  // Running-job deduction (allowance): raw Codex five=15, running job deducts 2 -> effective five=13 < 14.
  s.setCodex(15,80)
  s.setGemini(80,80)
  s.setGrok(80)
  await s.refresh()
  s.calls()

  s.hold('codex')
  const {id:runningId}=await s.request('/jobs',{mode:'Codex',session:'busy',prompt:'app.js를 설명해 줘'},202)
  await s.until(()=>s.started('codex'),'실행 중 Codex 작업 시작 안 됨')

  const whileRunning=await s.work({session:'talk-concurrent'})
  assert.equal(whileRunning.status,'완료',JSON.stringify(whileRunning))
  assert.deepEqual(who(whileRunning),['Gemini','Grok'])
  assert.equal(whileRunning.excluded.length,1)
  assert.equal(whileRunning.excluded[0].name,'Codex')
  assert.equal(whileRunning.excluded[0].reason,'talk-quota')
  assert.equal(whileRunning.excluded[0].remaining,13)
  assert.equal(whileRunning.excluded[0].detail,'남은 양이 토의 예상 사용량 14%p보다 적음')

  s.release('codex')
  await s.settled(runningId)
})

test('talkLevel이 deep·light이면 1.5배·0.7배 배수에 따라 참여 판정이 달라진다',unix,async t=>{
  const s=await server(t)
  // Codex reserve 10 (no reset -> exact floor 10), fallback five estimate = 14.
  // auto needs 24, deep needs 31 (14 * 1.5), light needs 19.8 (14 * 0.7).
  await s.reserve('Codex',10)
  s.setGemini(80,80)
  s.setGrok(80)

  s.setCodex(25,80)
  await s.refresh()
  s.calls()
  const autoJob=await s.work({session:'level-auto',talkLevel:'auto'})
  assert.deepEqual(who(autoJob),['Codex','Gemini','Grok'])

  s.calls()
  const deepJob=await s.work({session:'level-deep',talkLevel:'deep'})
  assert.equal(deepJob.status,'완료',JSON.stringify(deepJob))
  assert.deepEqual(who(deepJob),['Gemini','Grok'])
  assert.deepEqual(called(s),['gemini','grok'])
  assert.equal(deepJob.excluded.length,1)
  assert.equal(deepJob.excluded[0].name,'Codex')
  assert.equal(deepJob.excluded[0].reason,'talk-quota')
  assert.equal(deepJob.excluded[0].estimate,21)
  assert.equal(deepJob.excluded[0].detail,'토의 예상 사용량 21%p를 쓰면 보존 기준 아래로 내려감')

  // 20 fails auto (< 24) but passes light (20 >= 10 + 9.8).
  s.setCodex(20,80)
  await s.refresh()
  s.calls()
  const autoFail=await s.work({session:'level-auto-fail',talkLevel:'auto'})
  assert.deepEqual(who(autoFail),['Gemini','Grok'])
  assert.equal(autoFail.excluded[0].name,'Codex')
  assert.equal(autoFail.excluded[0].reason,'talk-quota')
  assert.equal(autoFail.excluded[0].estimate,14)

  s.calls()
  const lightPass=await s.work({session:'level-light-pass',talkLevel:'light'})
  assert.equal(lightPass.status,'완료',JSON.stringify(lightPass))
  assert.deepEqual(who(lightPass),['Codex','Gemini','Grok'])
  assert.deepEqual(called(s),['codex','gemini','grok'])
  assert.equal(lightPass.excluded,undefined)
})

test('문턱 때문에 참여자가 2명 미만이면 작업을 만들거나 AI를 호출하지 않고 409·excluded·critique 안내를 반환한다',unix,async t=>{
  const s=await server(t,{clis:['codex','grok']})
  await s.reserve('Codex',10)
  s.setCodex(19.5,80)
  s.setGrok(80)
  await s.refresh()
  s.calls()
  const beforeCount=s.saved().length

  const refused=await s.post({talkStyle:'opinions',talkPicks:{Codex:{effort:'high'}}},409)
  assert.equal(refused.error,'talk_quota')
  assert.match(refused.reason,/Codex/)
  assert.match(refused.reason,/토의 예상 사용량 14%p를 쓰면 보존 기준 아래로 내려감/)
  assert.match(refused.reason,/적대적 검토\(critique\)/)
  assert.deepEqual(refused.excluded,[{
    name:'Codex',
    reason:'talk-quota',
    window:'five',
    remaining:19.5,
    floor:10,
    estimate:14,
    detail:'토의 예상 사용량 14%p를 쓰면 보존 기준 아래로 내려감'
  }])
  assert.equal(s.saved().length,beforeCount)
  assert.deepEqual(s.calls(),[])

  // Distinguish reserve vs talk-quota with no duplicate AIs when 2 of 3 fail.
  const s3=await server(t,{clis:['codex','grok','agy']})
  await s3.reserve('Gemini',30)
  await s3.reserve('Grok',10)
  s3.setCodex(80,80)
  s3.setGemini(20,80) // already below reserve floor 30 -> reason: 'reserve'
  s3.setGrok(14.5)    // above reserve floor 10, below 10 + 7 -> reason: 'talk-quota'
  await s3.refresh()
  s3.calls()

  const mixed=await s3.post({talkStyle:'opinions'},409)
  assert.equal(mixed.error,'talk_quota')
  assert.equal(mixed.excluded.length,2)
  assert.equal(new Set(mixed.excluded.map(e=>e.name)).size,2)
  assert.equal(mixed.excluded.find(e=>e.name==='Gemini')?.reason,'reserve')
  assert.equal(mixed.excluded.find(e=>e.name==='Grok')?.reason,'talk-quota')
  assert.match(mixed.reason,/Gemini/)
  assert.match(mixed.reason,/Grok/)
  assert.match(mixed.reason,/적대적 검토\(critique\)/)
  assert.equal(s3.saved().length,0)
  assert.deepEqual(s3.calls(),[])
  // The sentences the server really sends have a full English version.
  for(const {reason,excluded} of [refused,mixed]){
    const english=translate(reason)
    assert.doesNotMatch(english,/[가-힣]/)
    for(const {name} of excluded)assert.match(english,new RegExp(name+' \\('))
  }

  // An AI with nothing left falls short as well, instead of leaving a Talk of one.
  s.setCodex(80,80)
  s.setGrok(0,Date.now()+DAY)
  await s.refresh()
  const spent=await s.post({talkStyle:'opinions'},409)
  assert.equal(spent.error,'talk_quota')
  assert.deepEqual(spent.excluded.map(e=>[e.name,e.reason]),[['Grok','exhausted']])
  assert.doesNotMatch(translate(spent.reason),/[가-힣]/)
  assert.deepEqual(s.calls(),[])
})

test('대기열의 토의는 시작할 때 다시 검사해 2명 미만이면 AI를 부르지 않고 이유와 함께 중단한다',unix,async t=>{
  const s=await server(t,{clis:['codex','grok']})
  s.hold('codex')
  const {id:running}=await s.request('/jobs',{mode:'Codex',session:'line',prompt:'app.js를 설명해 줘'},202)
  await s.until(()=>s.started('codex'),'실행 중 Codex 작업 시작 안 됨')
  const {id,status}=await s.post({session:'line'})
  assert.equal(status,'대기열')
  s.setGrok(0.5)
  s.release('codex')
  await s.settled(running)
  const job=await s.settled(id)
  assert.equal(job.status,'중단',JSON.stringify(job))
  assert.deepEqual(job.steps,[])
  assert.deepEqual(job.excluded.map(e=>[e.name,e.reason,e.window]),[['Grok','talk-quota','plan']])
  assert.match(job.note,/Grok\(남은 양이 토의 예상 사용량 7%p보다 적음\).*critique/)
  assert.doesNotMatch(translate(job.note),/[가-힣]/)
  assert.deepEqual(s.calls(),['codex'])
})

test('critique에는 문턱을 적용하지 않고 기존 보존 규칙만 유지하며 Discuss·Auto 동작도 바뀌지 않는다',unix,async t=>{
  const s=await server(t,{clis:['codex','grok']})
  // Create a completed chat answer first so critique has a valid target.
  await s.request('/main-chat',{name:'Codex',model:'',effort:'auto'})
  const chat=await s.work({chat:true,mode:'Auto',session:'기본',prompt:'변수 이름은 왜 중요한가'})
  assert.equal(chat.status,'완료',JSON.stringify(chat))

  // Drop both below Talk opinions fallback estimates (five < 14, plan < 7) with reserve 0.
  s.setCodex(1,80)
  s.setGrok(0.5)
  await s.refresh()
  s.calls()

  // Talk opinions is blocked with 409 and both AIs listed in excluded.
  const blocked=await s.post({talkStyle:'opinions'},409)
  assert.equal(blocked.error,'talk_quota')
  assert.deepEqual(blocked.excluded.map(e=>e.name).sort(),['Codex','Grok'])
  assert.deepEqual(s.calls(),[])

  // Talk critique ignores the opinions threshold and runs normally.
  const critiqueJob=await s.work({talkStyle:'critique',prompt:'이 답변을 비판해 줘'})
  assert.equal(critiqueJob.status,'완료',JSON.stringify(critiqueJob))
  assert.deepEqual(critiqueJob.steps.map(x=>x.talkPart),['비판','수정 답변'])
  assert.equal(critiqueJob.excluded,undefined)

  // Existing Discuss mode is unaffected.
  const discussJob=await s.work({mode:'Discuss',session:'discuss',prompt:'구조를 논의해 줘'})
  assert.equal(discussJob.status,'완료',JSON.stringify(discussJob))
  assert.deepEqual([...new Set(discussJob.steps.map(x=>x.name))].sort(),['Codex','Grok'])
  assert.equal(discussJob.excluded,undefined)

  // Existing Auto mode is unaffected.
  const autoJob=await s.work({mode:'Auto',session:'auto',prompt:'app.js를 설명해 줘'})
  assert.equal(autoJob.status,'완료',JSON.stringify(autoJob))
  assert.equal(autoJob.excluded,undefined)
})

test('시작 전 확인은 문턱으로 빠질 AI와 이유를 실제 시작과 같게 알려준다',unix,async t=>{
  const s=await server(t)
  // Codex has room for 5 calls (lean) but not for 7 (standard) above its reserve.
  await s.reserve('Codex',10)
  s.setCodex(20,80)
  s.setGrok(0,Date.now()+DAY)
  await s.refresh()
  s.calls()
  const preview=body=>s.request('/talk/preview',body)
  const lean=await preview({depth:'lean'})
  assert.deepEqual(lean.participants.toSorted(),['Codex','Gemini'])
  assert.deepEqual(lean.excluded,[{agent:'Grok',reason:'사용 한도 소진'}])
  const standard=await preview({})
  assert.deepEqual(standard.participants,['Gemini'])
  assert.deepEqual(standard.excluded.toSorted((a,b)=>a.agent<b.agent?-1:1),[
    {agent:'Codex',reason:'토의 예상 사용량 14%p를 쓰면 보존 기준 아래로 내려감'},{agent:'Grok',reason:'사용 한도 소진'}])
  assert.deepEqual(s.saved(),[])
  assert.deepEqual(s.calls(),[])
  const refused=await s.post({},409)
  assert.deepEqual(refused.excluded.map(e=>[e.name,e.detail]).sort(),standard.excluded.map(e=>[e.agent,e.reason]).sort())
  // The threshold does not apply to a critique, but an AI with nothing left cannot join one either.
  const critique=await preview({talkStyle:'critique'})
  assert.deepEqual(critique.participants.toSorted(),['Codex','Gemini'])
  assert.deepEqual(critique.excluded.map(e=>e.agent),['Grok'])
})

test('연장 논의는 기존 참여자만 대상으로 정리까지 4회분을 검사한다',unix,async t=>{
  const s=await server(t,{clis:['codex','grok']})
  const source=await s.work({session:'연장 한도'})
  const body={jobId:source.id}
  await s.reserve('Codex',10)
  s.setCodex(17,80)
  await s.refresh()
  const preview=await s.request('/talk/preview',body)
  assert.deepEqual([preview.calls,preview.maxRounds,preview.participants],[4,3,['Grok']])
  const refused=await s.request('/talk/extend',body,409)
  assert.equal(refused.excluded.find(e=>e.name==='Codex').estimate,8)
  s.setCodex(18,80)
  await s.refresh()
  const next=await s.settled((await s.request('/talk/extend',body,202)).id)
  assert.equal(next.status,'완료')
  assert.deepEqual(who(next),['Codex','Grok'])
})

test('최근 완료 토의의 예상 호출 수를 미리보기와 실제 참여 검사에 함께 쓴다',unix,async t=>{
  const rows=Array.from({length:5},(_,i)=>({
    id:'short-'+i,projectId:'default',session:'기록',prompt:TOPIC,mode:'Talk',talkStyle:'opinions',status:'완료',
    steps:['Codex','Grok','Codex'].map((name,index)=>({
      name,role:'토의 의견',status:'완료',text:'의견',...(index===2?{talkPart:'합의 정리'}:{round:1})
    }))
  }))
  const s=await server(t,{rows})
  await s.reserve('Codex',10)
  s.setCodex(14,80)
  await s.reserve('Grok',10)
  s.setGrok(11)
  await s.refresh()
  const preview=await s.request('/talk/preview',{})
  assert.equal(preview.calls,2)
  assert.deepEqual(preview.participants.toSorted(),['Codex','Gemini'])
  const job=await s.work({})
  assert.equal(job.status,'완료')
  assert.deepEqual(who(job),preview.participants.toSorted())
  assert.equal(job.excluded.find(e=>e.name==='Grok').estimate,2)
  assert.equal((await s.request('/talk/preview',{jobId:job.id})).calls,4)
})
