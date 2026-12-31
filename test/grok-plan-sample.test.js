import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {estimateUsage} from '../server/ai/usage-estimate.js'
import {git} from '../server/projects/workspace.js'

// Real server with mock CLIs and in-memory HTTP transport, like talk-server.test.js.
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

// A call swaps "<name>.after" in as the next usage reading. "<name>.hold" keeps the call running.
const call=(home,name,answer)=>`touch "${home}/${name}.started"
  while [ -f "${home}/${name}.hold" ]; do sleep 0.05; done
  [ -f "${home}/${name}.after" ] && mv "${home}/${name}.after" "${home}/${name}.json"
  echo '${answer}'`

async function server(t,{clis=['grok'],rows=[]}={}){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-grok-plan-')))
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
  const write=(name,value)=>fs.writeFileSync(join(home,name),value)
  const reset=Date.now()+6*DAY
  const grok=(left,at=reset,file='grok.json')=>write(file,JSON.stringify({status:'ok',
    ...(left===undefined?{}:{usedPercent:typeof left==='number'?100-left:left}),...(at?{resetsAt:new Date(at).toISOString()}:{})}))
  // Whole seconds, as the Codex CLI reports them.
  const second=at=>Math.round(at/1000)
  const codex=(five,week,file='codex.json')=>write(file,JSON.stringify({id:2,result:{rateLimits:{
    primary:{usedPercent:100-five,resetsAt:second(reset-5*DAY)},
    secondary:{usedPercent:100-week,resetsAt:second(reset)}}}})+'\n')
  grok(90)
  codex(80,70)
  if(clis.includes('grok'))fs.writeFileSync(join(home,'grok'),`#!/bin/sh
case "$*" in
*"usage --json"*) cat "${home}/grok.json";;
*stream-json*) ${call(home,'grok','{"type":"result","subtype":"success","is_error":false,"result":"grok done"}')};;
*) echo OK;;
esac
`,{mode:0o700})
  if(clis.includes('codex'))fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
login) echo 'Logged in using ChatGPT';;
app-server) cat "${home}/codex.json";;
exec) ${call(home,'codex','{"type":"item.completed","item":{"type":"agent_message","text":"codex done"}}')};;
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
  let queue=Promise.resolve()
  const request=(url,body,expected=200)=>queue=queue.then(async()=>{
    const answer=once(child,'message')
    child.send({url,body})
    const [{status,data}]=await answer
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  })
  async function until(check,label){
    for(let i=0;i<600;i++){
      const value=await check()
      if(value)return value
      await delay(25)
    }
    assert.fail(label)
  }
  await until(async()=>(await request('/state')).available.length===clis.length,'서버 준비 실패')
  const saved=()=>JSON.parse(fs.readFileSync(file,'utf8'))
  const submit=async(mode,session='main')=>(await request('/jobs',{mode,session,prompt:'app.js 구조를 설명해 줘'},202)).id
  // The saved file is what a restarted server reads its samples from.
  const settled=id=>until(()=>{
    const job=saved().find(j=>j.id===id)
    return job&&!['승인 대기','대기열','실행 중'].includes(job.status)&&job.meter?.reason!=='조회 대기'&&job
  },'작업 미완료')
  return {
    reset,grok,codex,request,until,saved,submit,settled,
    work:async mode=>settled(await submit(mode)),
    // One Grok task that moves the balance from one value to another.
    async spend(from,to,at=reset){
      grok(from)
      grok(to,at,'grok.after')
      return settled(await submit('Grok'))
    },
    hold:name=>write(name+'.hold',''),
    release:name=>fs.rmSync(join(home,name+'.hold'),{force:true}),
    started:name=>fs.existsSync(join(home,name+'.started'))
  }
}

test('Grok 잔여량 감소를 plan 표본으로 저장하고 3건부터 예상 사용량에 쓴다',unix,async t=>{
  // Tasks saved before meters existed have no plan reading, and a weekly total must not pass for one.
  const old=[1,2,3].map(n=>({id:'old'+n,projectId:'default',session:'old',mode:'Grok',prompt:'예전 작업',status:'완료',
    started:1,finished:2,weekUsed:{Grok:40},steps:[{name:'Grok',role:'개발',status:'완료',text:'예전 결과'}]}))
  const s=await server(t,{rows:old})
  assert.equal(estimateUsage(s.saved(),'Grok','plan'),1)

  const first=await s.spend(90,85)
  assert.equal(first.status,'완료')
  assert.equal(first.steps.length,1)
  assert.deepEqual(first.meter.used,['Grok'])
  assert.deepEqual(first.meter.rows,{Grok:{plan:{start:90,end:85,reset:s.reset,delta:5}}})
  // The plan balance is not a five-hour or weekly change.
  assert.deepEqual([first.quotaUsed,first.weekUsed],[{},{}])

  await s.spend(80,73)
  assert.equal(estimateUsage(s.saved(),'Grok','plan'),1)
  await s.spend(70,67)
  // P75 of 5, 7 and 3.
  assert.equal(estimateUsage(s.saved(),'Grok','plan'),7)

  // The server uses the samples too: the 30% reserve is 26% now, and 30% left clears it by less than 7.
  await s.request('/providers',{action:'reserve',name:'Grok',percent:30})
  s.grok(30)
  await s.request('/providers',{action:'refresh'})
  const held=await s.work('Auto')
  assert.deepEqual(held.steps.map(x=>[x.name,x.status]),[['Grok','한도 도달']])
  assert.deepEqual(held.held.map(h=>[h.name,h.window,h.estimate]),[['Grok','plan',7]])
  assert.match(held.held[0].detail,/남은 30%, 이번 작업 예상 7%p 포함/)
})

test('작업 도중 planResetAt이 바뀌거나 값이 없으면 plan 표본에서 뺀다',unix,async t=>{
  const s=await server(t)
  const plan=async(...args)=>(await s.spend(...args)).meter.rows.Grok.plan
  // The balance is lower after the reset as well, so only the reset time gives it away.
  assert.deepEqual(await plan(90,60,s.reset+7*DAY),{reason:'한도 창 변경'})
  assert.deepEqual(await plan(10,95,s.reset),{reason:'잔여량 증가'})
  assert.deepEqual(await plan(90,undefined),{reason:'미측정'})
  assert.deepEqual(await plan(90,'40'),{reason:'미측정'})
  assert.equal(estimateUsage(s.saved(),'Grok','plan'),1)
  // None of them counts towards the three samples.
  await s.spend(90,86)
  await s.spend(80,76)
  assert.equal(estimateUsage(s.saved(),'Grok','plan'),1)
  await s.spend(70,66)
  assert.equal(estimateUsage(s.saved(),'Grok','plan'),4)
})

test('Grok 작업이 겹치면 양쪽 모두 plan 표본에서 뺀다',unix,async t=>{
  const s=await server(t)
  s.hold('grok')
  s.grok(50,s.reset,'grok.after')
  const a=await s.submit('Grok','A')
  await s.until(()=>s.started('grok'),'첫 작업 시작 안 됨')
  const b=await s.submit('Grok','B')
  await s.until(()=>s.saved().filter(j=>j.status==='실행 중'&&j.steps.some(x=>x.status==='실행 중')).length===2,'동시 실행 안 됨')
  s.release('grok')
  for(const id of [a,b]){
    const job=await s.settled(id)
    assert.equal(job.status,'완료')
    assert.deepEqual(job.meter,{reason:'동시 실행'})
  }
  await s.spend(90,86)
  await s.spend(80,76)
  assert.equal(estimateUsage(s.saved(),'Grok','plan'),1)
})

test('Codex의 5시간·주간 기록은 그대로이고 plan 기록이 생기지 않는다',unix,async t=>{
  const s=await server(t,{clis:['codex','grok']})
  s.codex(74,67,'codex.after')
  const job=await s.work('Codex')
  const {five,week}=job.meter.rows.Codex
  assert.deepEqual(Object.keys(job.meter.rows),['Codex'])
  assert.deepEqual(Object.keys(job.meter.rows.Codex),['five','week'])
  assert.deepEqual([five.start,five.end,five.delta],[80,74,6])
  assert.deepEqual([week.start,week.end,week.delta],[70,67,3])
  assert.deepEqual([job.quotaUsed,job.weekUsed],[{Codex:6},{Codex:3}])
})
