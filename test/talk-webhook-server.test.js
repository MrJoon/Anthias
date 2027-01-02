import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {git} from '../server/projects/workspace.js'

// Real server with mock CLIs, in-memory HTTP transport and a mock webhook, like talk-server.test.js.
// Nothing leaves this computer: `mode` decides how the webhook answers.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[],sent=[]
let mode='ok'
globalThis.fetch=async(url,{body})=>{
  sent.push(JSON.parse(body))
  if(mode==='down')throw Error('offline')
  if(mode==='hang')return new Promise(()=>{})
  return new Response(mode,{status:mode==='ok'?200:500})
}
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,body,set})=>{
  if(set){mode=set;return process.send({})}
  if(url==='sent')return process.send({data:sent})
  const host='127.0.0.1:4317'
  const headers={host,origin:'http://'+host,'content-type':'application/json','x-anthias-project':'default'}
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method:body?'POST':'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handlers[0](req,{setHeader(){},writeHead(value){status=value},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
const unix={skip:process.platform==='win32',timeout:60000}
const HOOK=['https:','','hooks.slack.com','services','TEST','CHANNEL','FAKE'].join('/')
const EVENTS={complete:true,failed:true,approval:true,quota:false,server:false,'talk-round':true,'talk-done':true}
const CLOSING='## 합의\n- 이번 주말에는 독서를 한다.\n\n## 남은 이견\n- PRIVATE-DISSENT\n\n## 각자 최종 입장\n- PRIVATE-FINAL'

// What each AI says at each stage. A "<name>.<stage>.hold" file keeps that call running and "<name>.fail" makes it fail.
const SAY={
  'codex.r1':'등산을 추천합니다. PRIVATE-CODEX','codex.r2':'여전히 등산이 좋습니다. PRIVATE-CODEX\n[이견]','codex.r3':'독서를 추천합니다. PRIVATE-CODEX\n[동의]',
  'grok.r1':'등산을 추천합니다. PRIVATE-GROK','grok.r2':'독서를 추천합니다. PRIVATE-GROK\n[동의]','grok.r3':'독서를 추천합니다. PRIVATE-GROK\n[동의]'
}

async function server(t){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-talk-hook-')))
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
  const answer={
    codex:text=>({type:'item.completed',item:{type:'agent_message',text}}),
    grok:text=>({type:'result',subtype:'success',is_error:false,result:text})
  }
  for(const name of ['codex','grok']){
    const said={...Object.fromEntries(['r1','r2','r3'].map(stage=>[stage,SAY[name+'.'+stage]])),synth:CLOSING,dev:'PRIVATE-DEV'}
    for(const [stage,text] of Object.entries(said))fs.writeFileSync(join(home,name+'.'+stage+'.json'),JSON.stringify(answer[name](text))+'\n')
  }
  const mock=name=>`
  for last do :; done
  stage=dev
  case "$last" in
    *"## 각자 최종 입장"*) stage=synth;;
    *"지금은 2라운드"*) stage=r2;;
    *"지금은 3라운드"*) stage=r3; [ -f "${home}/${name}.dissent" ] && stage=r2;;
    *"지금은 4라운드"*|*"지금은 5라운드"*) stage=r2;;
    *"독립적으로 의견을 내는 토의입니다"*) stage=r1;;
  esac
  touch "${home}/${name}.$stage.started"
  [ -f "${home}/${name}.fail" ] && exit 1
  while [ -f "${home}/${name}.$stage.hold" ]; do sleep 0.05; done
  [ "$stage" = dev ] && [ -f app.js ] && echo '// edit' >> app.js
  cat "${home}/${name}.$stage.json"`
  const quota=JSON.stringify({status:'ok',usedPercent:10,resetsAt:new Date(Date.now()+6*86400000).toISOString()})
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
login) echo 'Logged in using ChatGPT';;
exec) ${mock('codex')};;
*) exit 1;;
esac
`,{mode:0o700})
  fs.writeFileSync(join(home,'grok'),`#!/bin/sh
case "$*" in
*"usage --json"*) echo '${quota}';;
*stream-json*) ${mock('grok')};;
*) echo OK;;
esac
`,{mode:0o700})

  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8'}
  })
  assert.equal((await once(child,'message'))[0],'ready')
  async function send(message){
    const reply=once(child,'message')
    child.send(message)
    return (await reply)[0]
  }
  async function request(url,body,expected=200){
    const {status,data}=await send({url,body})
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  }
  async function until(check,label){
    for(let i=0;i<600;i++){
      const value=await check()
      if(value)return value
      await delay(25)
    }
    assert.fail(label)
  }
  await until(async()=>(await request('/state')).available.length===2,'서버 준비 실패')
  // Codex speaks before Grok. Both agree in round 3.
  await request('/routing',{auto:true,fallback:true,excluded:[],remoteExcluded:[],queueExcluded:[],strategy:'custom',crossReview:false,weights:{Codex:5,Grok:4,Claude:3,Gemini:2}})
  await request('/slack',{action:'save',url:HOOK,alerts:false,mode:'off',language:'ko'})
  const settle=id=>until(async()=>{
    const job=(await request('/state')).jobs.find(j=>j.id===id)
    return !['대기열','실행 중'].includes(job.status)&&job.meter?.reason!=='조회 대기'&&job
  },'작업 미완료')
  let seen=(await send({url:'sent'})).data.length
  const start=async body=>(await request('/jobs',{prompt:'PRIVATE-TOPIC 주말 계획',mode:'Talk',...body},202)).id
  return {
    request,until,start,settle,
    work:async body=>settle(await start(body)),
    notify:(options={})=>request('/slack',{action:'notifications',enabled:true,events:EVENTS,...options}),
    webhook:set=>send({set}),
    touch:name=>fs.writeFileSync(join(home,name),''),
    clear:name=>fs.rmSync(join(home,name),{force:true}),
    began:name=>until(()=>fs.existsSync(join(home,name+'.started')),name+' 시작 안 함'),
    // The messages since the last call, once there are `count` of them and nothing more follows.
    async sent(count){
      const read=async()=>(await send({url:'sent'})).data.slice(seen)
      await until(async()=>(await read()).length>=count,'알림 '+count+'개 미도착')
      await delay(150)
      const messages=await read()
      seen+=messages.length
      return messages.map(payload=>({
        text:payload.text,
        meta:payload.blocks?.find(b=>b.type==='context')?.elements?.[0]?.text??''
      }))
    }
  }
}
const ROUNDS=[
  {text:'💬 1라운드 · 각자 의견 2개',meta:'Anthias'},
  {text:'💬 2라운드 · 동의 1/이견 1 · 입장을 바꾼 AI: Grok(등산→독서)',meta:'Anthias'},
  {text:'💬 3라운드 · 동의 2/이견 0 · 입장을 바꾼 AI: Codex(등산→독서)',meta:'Anthias'}
]
const DONE={text:'💬 토의 완료 · 남은 이견 1개\n이번 주말에는 독서를 한다.',meta:'Anthias'}

test('라운드마다 요약을, 끝나면 합의를 한 번씩 보내고 일반 작업 알림은 그대로 둔다',unix,async t=>{
  const s=await server(t)
  await s.notify()
  assert.equal((await s.work()).status,'완료')
  const korean=await s.sent(4)
  assert.deepEqual(korean,[...ROUNDS,DONE])
  assert.doesNotMatch(JSON.stringify(korean),/PRIVATE/)

  // Language, names and the user's own words. The words themselves are never sent.
  await s.notify({language:'en',showProjectSession:true,projectAlias:'Demo'})
  s.touch('codex.r1.hold')
  const id=await s.start({session:'주말'})
  await s.request('/control',{id,action:'steer',text:'PRIVATE-STEER 비가 온대'},202)
  s.clear('codex.r1.hold')
  assert.equal((await s.settle(id)).status,'완료')
  assert.deepEqual(await s.sent(4),[
    {text:'💬 Round 1 · 2 independent opinions',meta:'Anthias · Demo · 주말'},
    {text:'💬 Round 2 · Agree 1/Disagree 1 · User input included · Changed positions: Grok(등산→독서)',meta:'Anthias · Demo · 주말'},
    {text:'💬 Round 3 · Agree 2/Disagree 0 · Changed positions: Codex(등산→독서)',meta:'Anthias · Demo · 주말'},
    {text:'💬 Talk completed · Remaining disagreements: 1\n이번 주말에는 독서를 한다.',meta:'Anthias · Demo · 주말'}
  ])

  // Each kind has its own switch, and none of them is the one of ordinary tasks.
  await s.notify({language:'ko',showProjectSession:false,events:{...EVENTS,'talk-round':false,complete:false}})
  await s.work()
  assert.deepEqual(await s.sent(1),[DONE])
  await s.notify({events:{...EVENTS,'talk-done':false}})
  await s.work()
  assert.deepEqual(await s.sent(3),ROUNDS)
  await s.notify({events:{...EVENTS,'talk-round':false,'talk-done':false}})
  await s.work()
  assert.equal((await s.work({mode:'Codex',prompt:'app.js 코드를 수정해 줘'})).status,'완료')
  const [task,...rest]=await s.sent(1)
  assert.deepEqual(rest,[])
  assert.equal(task.text,'✅ 작업이 끝났어요')
  assert.match(task.meta,/^Anthias · .*#[0-9a-f]{8}$/)
  await s.request('/slack',{action:'notifications',enabled:false})
  await s.work()
  assert.deepEqual(await s.sent(0),[])
})

test('중단·검토 필요·적대적 검토는 상태와 이유만 한 번 보낸다',unix,async t=>{
  const s=await server(t)
  await s.notify()
  s.touch('codex.r2.hold')
  const id=await s.start()
  await s.began('codex.r2')
  await s.request('/control',{id,action:'stop'})
  assert.equal((await s.settle(id)).status,'중단')
  assert.deepEqual(await s.sent(2),[ROUNDS[0],{text:'⛔ 토의 중단\n사용자가 중단했습니다.',meta:'Anthias'}])
  s.clear('codex.r2.hold')

  s.touch('grok.fail')
  assert.equal((await s.work()).status,'검토 필요')
  assert.deepEqual(await s.sent(2),[{text:'💬 1라운드 · 각자 의견 1개',meta:'Anthias'},{text:'⚠️ 토의 검토 필요\n토의에 참여할 수 있는 AI가 2개 미만입니다.',meta:'Anthias'}])
  s.clear('grok.fail')

  await s.request('/main-chat',{name:'Codex',model:'',effort:'auto'})
  await s.work({chat:true,mode:'Codex',prompt:'주말에 뭐 하지'})
  await s.sent(1)
  assert.equal((await s.work({talkStyle:'critique',prompt:'비판해 줘'})).status,'완료')
  assert.deepEqual(await s.sent(1),[{text:'💬 토의 완료',meta:'Anthias'}])
})

test('웹훅이 실패하거나 응답하지 않아도 토의는 기다리지 않고 같은 결과로 끝난다',unix,async t=>{
  const s=await server(t)
  await s.notify()
  const said=job=>job.steps.map(x=>[x.name,x.round,x.text,x.stance,x.status])
  const plain=await s.work()
  await s.sent(4)
  for(const mode of ['error','down','hang']){
    await s.webhook(mode)
    const job=await s.work({session:mode})
    assert.equal(job.status,'완료',mode)
    assert.deepEqual(said(job),said(plain),mode)
    // Unanswered messages are given up after six seconds, so a Talk that waited for them would take 18 or more.
    assert.ok(job.finished-job.started<6000,mode+' '+(job.finished-job.started))
    // One try each: a failed message is not sent again with the next one.
    assert.deepEqual(await s.sent(4),[...ROUNDS,DONE],mode)
  }
  await s.webhook('ok')
  await s.work({session:'복구'})
  assert.deepEqual(await s.sent(4),[...ROUNDS,DONE])
})

test('마지막 발언에 이견이 남으면 완료 웹훅에 연장 안내를 언어별로 보낸다',unix,async t=>{
  const s=await server(t)
  s.touch('codex.dissent')
  for(const [language,line] of [['ko','이견이 남아 연장 논의를 할 수 있습니다.'],['en','Disagreements remain. You can extend the Talk.']]){
    await s.notify({language,events:{...EVENTS,'talk-round':false}})
    const job=await s.work({session:language})
    assert.equal(job.extendable,true)
    const [message]=await s.sent(1)
    assert.equal(message.text.split('\n').at(-1),line)
  }
})
