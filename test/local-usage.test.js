import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {createLocalUsage,modelId} from '../server/ai/local-usage.js'
import {outputReader} from '../server/ai/usage.js'
import {devices} from '../server/remote/devices.js'
import {git} from '../server/projects/workspace.js'

const SECRET='이 문장은 저장되거나 전송되면 안 된다'
// A Wednesday at noon, so the week holds two earlier days and no day changes during a test.
const NOW=new Date(2026,11,16,12).getTime(),HOUR=3600000,DAY=24*HOUR
const iso=at=>new Date(at).toISOString()
const lines=rows=>rows.map(row=>typeof row==='string'?row:JSON.stringify(row)).join('\n')+'\n'

// Every log lives in a temporary home. `env` is empty, so the real settings are never followed.
function setup(t,options={}){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-usage-')))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  const clock={now:NOW},path=join(home,'local-usage.json')
  const write=(name,text,at=clock.now)=>{
    const file=join(home,name)
    fs.mkdirSync(dirname(file),{recursive:true})
    fs.writeFileSync(file,text)
    fs.utimesSync(file,at/1000,at/1000)
    return file
  }
  const append=(name,text)=>{
    fs.appendFileSync(join(home,name),text)
    clock.now+=1000
    fs.utimesSync(join(home,name),clock.now/1000,clock.now/1000)
  }
  const create=extra=>createLocalUsage({path,home,env:{},now:()=>clock.now,cacheFor:0,...options,...extra})
  return {home,path,clock,write,append,create,usage:create()}
}
const claude=(id,input,output,extra={})=>({type:'assistant',timestamp:iso(extra.at??NOW-HOUR),message:{id,model:extra.model??'claude-opus-5-6',
  content:[{type:'text',text:SECRET}],usage:{input_tokens:input,output_tokens:output,cache_read_input_tokens:extra.read??0,cache_creation_input_tokens:extra.write??0}}})
const turn=model=>({type:'turn_context',payload:{model,cwd:SECRET}})
const codex=(input,output,sum,{cached=0,at=NOW-HOUR}={})=>({type:'event_msg',timestamp:iso(at),payload:{type:'token_count',info:{
  last_token_usage:{input_tokens:input,cached_input_tokens:cached,output_tokens:output},total_token_usage:{input_tokens:sum,output_tokens:0}}}})
const grok=(...turns)=>JSON.stringify({session:{},turns:turns.map(([inputTokens,outputTokens,cachedReadTokens=0,at=NOW-HOUR],i)=>{
  const u={inputTokens,outputTokens,cachedReadTokens,cacheCreationTokens:0,totalTokens:inputTokens+outputTokens}
  return {...u,endedAt:iso(at+i),primaryModelId:'grok-4.7',modelUsage:{'grok-4.7':u}}
})})
const gemini=(input,output,cached=0,at=NOW-HOUR,model='gemini-4-neon-high')=>({source:'MODEL',type:'PLANNER_RESPONSE',created_at:iso(at),
  model,input_tokens:input,cache_read_tokens:cached,output_tokens:output,content:SECRET})
const step=(name,model,usage,finished=NOW-HOUR)=>({name,model,usage,role:'개발',status:'완료',started:finished-1000,finished})

const CLAUDE='.claude/projects/p/s.jsonl',CODEX='.codex/sessions/2026/12/16/rollout-a.jsonl'
const GROK='.grok/agent-host/sessions/s/usage.json',GEMINI='.gemini/antigravity-cli/brain/b/.system_generated/logs/transcript.jsonl'
const today=(value,name,model)=>value.models.find(m=>m.name===name&&(!model||m.model===model))?.daily.at(-1)
const cell=(total,anthias,direct,cached,extra)=>({total,anthias,direct,cached,...extra})

test('네 CLI의 로그에서 모델별 토큰을 읽고 대화 내용은 저장하거나 내보내지 않는다',async t=>{
  const {usage,write,path}=setup(t)
  write(CLAUDE,lines([claude('a',10,5,{read:100,write:20}),{type:'user',message:{content:SECRET}}]))
  write('.claude/projects/p/s/subagents/agent-1.jsonl',lines([claude('b',1,2,{model:'claude-haiku-5-5'})]))
  write(CODEX,lines([turn('gpt-6.2-sol'),codex(50,5,50,{cached:40})]))
  write(GROK,grok([70,7,60],[3,1]))
  write(GEMINI,lines([gemini(30,3,900),{source:'USER_EXPLICIT',type:'USER_INPUT',content:SECRET}]))
  assert.equal(await usage.scan(),false)
  const value=usage.summary([])
  assert.deepEqual(today(value,'Claude','claude-opus-5-6'),cell(135,0,135,100))
  assert.deepEqual(today(value,'Claude','claude-haiku-5-5'),cell(3,0,3,0))
  assert.deepEqual(today(value,'Codex','gpt-6.2-sol'),cell(55,0,55,40))
  assert.deepEqual(today(value,'Grok','grok-4.7'),cell(81,0,81,60))
  // The effort suffix is dropped, and cache reads stay outside the total as in the recorded steps.
  assert.deepEqual(today(value,'Gemini','gemini-4-neon'),cell(933,0,933,900))
  assert.deepEqual(value.sources,Object.fromEntries(['Codex','Claude','Grok','Gemini'].map(name=>[name,{status:'ok'}])))
  const saved=fs.readFileSync(path,'utf8')
  for(const text of [saved,JSON.stringify(value)])for(const secret of [SECRET,'rollout-a','subagents'])assert.equal(text.includes(secret),false)
  if(process.platform!=='win32')assert.equal(fs.statSync(path).mode&0o777,0o600)
})

test('같은 호출이 여러 번 적혀 있어도 한 번만 센다',async t=>{
  const {usage,write}=setup(t)
  write(CLAUDE,lines([claude('a',10,1),claude('a',10,5),claude('a',10,5)]))
  // A resumed session copies earlier messages into a new file.
  write('.claude/projects/p/resumed.jsonl',lines([claude('a',10,5),claude('b',1,1)]))
  // The second reading repeats the first with only the limits changed. The third really used the same amount.
  write(CODEX,lines([turn('gpt-6.2-sol'),codex(50,5,50),codex(50,5,50,{at:NOW-HOUR+10}),codex(50,5,100,{at:NOW-HOUR+20})]))
  await usage.scan()
  const value=usage.summary([])
  assert.equal(today(value,'Claude').total,17)
  assert.equal(today(value,'Codex').total,110)
})

test('깨진 줄, 형식 변경, 없는 폴더는 건너뛰고 나머지를 읽는다',async t=>{
  const {usage,write,home}=setup(t)
  write(CLAUDE,lines(['{"type":"assistant","usage":',claude('bad','10',5),claude('neg',-1,5),
    {...claude('x',1,1),timestamp:'nope'},{type:'assistant',usage:null},'null',
    claude('s',5,5,{model:'<synthetic>'}),claude('ok',2,3)]))
  write(CODEX,lines([{type:'event_msg',payload:{type:'token_count',info:null}},codex(4,1,4)]))
  write(GROK,'{"turns":[')
  await usage.scan()
  const value=usage.summary([])
  assert.equal(today(value,'Claude').total,5)
  assert.equal(value.models.filter(m=>m.name==='Claude').length,1)
  assert.equal(value.sources.Claude.skipped,5)
  // Without a turn_context line the model is not guessed.
  assert.equal(today(value,'Codex','unknown').total,5)
  assert.deepEqual(value.sources.Codex,{status:'ok'})
  assert.deepEqual(value.sources.Grok,{status:'ok',skipped:1})
  assert.deepEqual(value.sources.Gemini,{status:'missing'})
  fs.rmSync(join(home,'.codex'),{recursive:true})
  await usage.scan()
  assert.deepEqual(usage.summary([]).sources.Codex,{status:'missing'})
})

test('같은 호출이면 로그의 토큰이 작업 기록의 입력+출력과 같고 캐시를 두 번 세지 않는다',async t=>{
  const {usage,write}=setup(t)
  const recorded=(name,result)=>{
    const reader=outputReader(name,'',undefined,true)
    reader.push(JSON.stringify({type:'result',subtype:'success',result:'ok',...result})+'\n')
    return reader.finish().usage
  }
  // The Grok stream reports cache apart from the input. Its usage.json has it in the input.
  const steps={
    Claude:recorded('Claude',{usage:{input_tokens:10,cache_read_input_tokens:20,cache_creation_input_tokens:4,output_tokens:6}}),
    Grok:recorded('Grok',{usage:{inputTokens:10,cacheReadTokens:20,cacheWriteTokens:4,outputTokens:6}})
  }
  for(const step of Object.values(steps))assert.deepEqual([step.input,step.output,step.cached],[34,6,20])
  write(CLAUDE,lines([claude('a',10,6,{read:20,write:4})]))
  const log=(name,u)=>write(GROK.replace('/s/','/'+name+'/'),JSON.stringify({turns:[{endedAt:iso(NOW-HOUR),
    modelUsage:{[name]:{outputTokens:6,cachedReadTokens:20,cacheCreationTokens:4,...u}}}]}))
  log('included',{inputTokens:34,totalTokens:40})
  log('write-apart',{inputTokens:30,totalTokens:40})
  log('all-apart',{inputTokens:10,totalTokens:40})
  log('no-total',{inputTokens:34})
  // A total that cache cannot explain is not used.
  log('odd-total',{inputTokens:34,totalTokens:999})
  await usage.scan()
  const value=usage.summary([])
  assert.deepEqual(today(value,'Claude'),cell(steps.Claude.input+steps.Claude.output,0,40,20))
  for(const model of ['included','write-apart','all-apart','no-total','odd-total'])
    assert.deepEqual(today(value,'Grok',model),cell(steps.Grok.input+steps.Grok.output,0,40,20),model)
})

test('권한이 없는 폴더는 읽을 수 없다고 표시하고 합계를 추측하지 않는다',{skip:process.platform==='win32'||process.getuid?.()===0},async t=>{
  const {usage,write,home}=setup(t)
  write(GROK,grok([10,1]))
  const root=join(home,'.grok/agent-host/sessions')
  fs.chmodSync(root,0)
  try{await usage.scan()}finally{fs.chmodSync(root,0o700)}
  const value=usage.summary([{steps:[step('Grok','grok-4.7',{input:5,output:5})]}])
  assert.equal(value.sources.Grok.status,'unreadable')
  assert.deepEqual(today(value,'Grok'),cell(null,10,null,null))
})

test('다시 읽을 때는 새로 붙은 줄만 읽고, 재시작과 교체된 파일도 두 번 세지 않는다',async t=>{
  const s=setup(t),{usage,write,append,create,home}=s
  write(CLAUDE,lines([claude('a',10,5)]))
  write(CODEX,lines([turn('gpt-6.2-sol'),codex(50,5,50)]))
  write(GROK,grok([10,1]))
  await usage.scan()
  // If the first line were read again, its new id would be counted.
  const file=join(home,CLAUDE),text=fs.readFileSync(file,'utf8')
  fs.writeFileSync(file,text.replace('"id":"a"','"id":"z"'))
  const half=JSON.stringify(claude('b',1,1))
  append(CLAUDE,half.slice(0,40))
  await usage.scan()
  assert.equal(today(usage.summary([]),'Claude').total,15)
  append(CLAUDE,half.slice(40)+'\n')
  append(CODEX,lines([codex(7,1,57,{at:NOW})]))
  write(GROK,grok([10,1],[20,2]),NOW+5000)
  // A restarted server continues from the saved position and still knows the Codex model.
  const again=create()
  await again.scan()
  const value=again.summary([])
  assert.equal(today(value,'Claude').total,17)
  assert.equal(today(value,'Codex','gpt-6.2-sol').total,63)
  assert.equal(today(value,'Grok').total,33)
  write(CLAUDE,lines([claude('b',1,1)]),NOW+9000)
  await again.scan()
  assert.equal(today(again.summary([]),'Claude').total,17)
  // A damaged data file only means that the logs are read again.
  fs.writeFileSync(s.path,'{')
  const fresh=create()
  await fresh.scan()
  assert.equal(today(fresh.summary([]),'Codex','gpt-6.2-sol').total,63)
})

test('한 번에 읽는 양을 제한하고, 다 읽기 전에는 합계를 내지 않는다',async t=>{
  const {usage,write}=setup(t,{maxBytes:100})
  write(CLAUDE,lines([claude('a',10,5)]))
  write('.claude/projects/p/older.jsonl',lines([claude('b',1,1)]),NOW-DAY)
  assert.equal(await usage.scan(),true)
  const value=usage.summary([])
  assert.equal(value.sources.Claude.status,'reading')
  assert.equal(today(value,'Claude').total,null)
  assert.equal(await usage.scan(),false)
  assert.equal(today(usage.summary([]),'Claude').total,17)
})

test('직접 사용은 PC 전체에서 Anthias를 뺀 값이고, Claude와 Codex는 로그에 Anthias가 없다',async t=>{
  const {usage,write}=setup(t)
  write(CLAUDE,lines([claude('a',10,5,{read:4})]))
  write(GROK,grok([100,10,50]))
  write(GEMINI,lines([gemini(30,3)]))
  await usage.scan()
  const value=usage.summary([
    {steps:[step('Claude','claude-opus-5-6[1m]',{input:40,output:2,cached:30}),step('Grok','grok-4.7',{input:60,output:5,cached:20}),
      step('Grok','grok-4.7'),step('Grok',undefined,undefined),
      // A user's turn in a Talk, a call that never ran and a call that ended after the scan do not count.
      {...step('Grok','grok-4.7',{input:9,output:9}),role:'user'},{...step('Grok','grok-4.7'),status:'보류'},
      step('Grok','grok-4.7',{input:9,output:9},NOW+HOUR)]},
    // A record of work done in a terminal is direct use.
    {synced:true,steps:[step('Grok','grok-4.7',{input:1,output:1})]},
    {steps:[step('Gemini','gemini-4-neon',{input:50,output:5})]}
  ])
  assert.deepEqual(today(value,'Claude'),cell(61,42,19,34))
  assert.deepEqual(today(value,'Grok','grok-4.7'),cell(110,65,45,50,{unmeasured:1}))
  assert.deepEqual(today(value,'Grok','unknown'),cell(0,0,0,0,{unmeasured:1}))
  assert.deepEqual(today(value,'Gemini'),cell(33,55,-22,0,{mismatch:true}))
})

test('최근 7일과 월요일에 시작하는 4주로 묶고 오래된 기록은 지운다',async t=>{
  const s=setup(t),{usage,write,clock,path}=s
  const monday=new Date(2026,11,14).getTime()
  write(GROK,grok([1,0,0,NOW],[10,0,0,monday],[100,0,0,monday-HOUR],[1000,0,0,NOW-7*DAY],
    [10000,0,0,new Date(2026,10,23,1).getTime()],[100000,0,0,new Date(2026,10,22,23).getTime()]))
  await usage.scan()
  const value=usage.summary([]),row=value.models[0]
  assert.equal(value.days.length,7)
  assert.equal(value.days.at(-1),'2026-12-16')
  assert.deepEqual(value.weeks,['2026-11-23','2026-11-30','2026-12-07','2026-12-14'])
  assert.deepEqual(row.daily.map(c=>c?.total??0),[0,0,0,100,10,0,1])
  assert.deepEqual(row.weekly.map(c=>c?.total??0),[10000,0,1100,11])
  clock.now+=7*DAY
  await usage.scan()
  assert.equal(JSON.parse(fs.readFileSync(path)).days['2026-11-23'],undefined)
})

test('모델 ID는 Anthias가 기록하는 형태로 맞춘다',()=>{
  assert.equal(modelId('Gemini','gemini-4-hydrogen-low'),'gemini-4-hydrogen')
  assert.equal(modelId('Codex','gpt-6-low'),'gpt-6-low')
  assert.equal(modelId('Claude','claude-opus-5-6[1m], claude-haiku-5-5'),'claude-opus-5-6, claude-haiku-5-5')
  for(const bad of [undefined,'','<b>x</b>','x'.repeat(200)])assert.equal(modelId('Claude',bad),'unknown')
})

// Real server and authentication with in-memory HTTP transport, like remote-owner.test.js.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[]
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',secret=>{
  const external=secret!==null,host=external?'phone.example':'127.0.0.1:4317'
  const headers={host,origin:(external?'https://':'http://')+host,'x-anthias-project':'default',...(secret&&{authorization:'Bearer '+secret})}
  const req=Object.assign(Readable.from([]),{url:'/state',method:'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handlers[Number(external)](req,{setHeader(){},writeHead(value){status=value},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
test('/state는 이 PC와 소유자 기기에만 사용량을 주고, 한도의 두 창을 함께 보여준다',{skip:process.platform==='win32',timeout:60000},async t=>{
  const {home,write}=setup(t),now=Date.now(),root=join(home,'source')
  git(home,['init','-q','source'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','fixture'])
  write(GROK,grok([100,10,50,now-1000]),now)
  const reset=Math.round(now/1000)+3600
  const cli=(name,body)=>fs.writeFileSync(join(home,name),'#!/bin/sh\ncase "$*" in\n'+body+'\n*) exit 1;;\nesac\n',{mode:0o700})
  cli('codex',`login*) echo "Logged in using ChatGPT";;
app-server) echo '${JSON.stringify({id:2,result:{rateLimits:{primary:{usedPercent:10,resetsAt:reset},secondary:{usedPercent:20,resetsAt:reset}}}})}';;`)
  cli('grok',`*"usage --json"*) echo '${JSON.stringify({status:'ok',usedPercent:30,resetsAt:iso(reset*1000)})}';;`)
  cli('agy',`usage) printf 'Gemini Models\\tFive Hour Limit Remaining\\t60%%\\t${iso(reset*1000)}\\nGemini Models\\tWeekly Limit Remaining\\t50%%\\t${iso(reset*1000)}\\n';;`)
  const base=join(home,'.anthias',Buffer.from(root).toString('base64url'))
  fs.mkdirSync(base,{recursive:true})
  fs.writeFileSync(join(base,'jobs.json'),JSON.stringify([{id:'a',projectId:'default',status:'완료',prompt:'p',date:iso(now),
    steps:[step('Grok','grok-4.7',{input:60,output:5},now-1000)]}]))
  fs.writeFileSync(join(base,'projects.json'),JSON.stringify({selected:'default',items:[{id:'default',name:'default',root}]}))
  const issue=role=>devices(join(base,'devices.json')).issue({name:'Phone',role,days:1,pin:randomUUID()},'default').secret
  const owner=issue('owner'),member=issue('member'),guest=issue('guest')
  const child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd:root,env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off'},stdio:['ignore','ignore','inherit','ipc']})
  t.after(async()=>{
    if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit')}
  })
  assert.equal((await Promise.race([once(child,'message'),once(child,'exit')]))[0],'ready')
  const state=async(secret=null)=>{
    const result=once(child,'message')
    child.send(secret)
    return (await result)[0]
  }
  let local
  for(let i=0;i<200;i++){
    local=(await state()).data
    if(local.localUsage?.models[0]?.daily.at(-1)?.total!=null)break
    await delay(100)
  }
  for(const data of [local,(await state(owner)).data])
    assert.deepEqual(data.localUsage.models,[{name:'Grok',model:'grok-4.7',
      daily:[null,null,null,null,null,null,cell(110,65,45,50)],weekly:[null,null,null,cell(110,65,45,50)]}])
  for(const secret of [member,guest]){
    const {status,data}=await state(secret)
    assert.equal(status,200)
    assert.equal('localUsage' in data,false)
  }
  const outsider=await state('wrong')
  assert.equal(outsider.status,401)
  assert.equal('localUsage' in outsider.data,false)
  const at=reset*1000
  assert.deepEqual(local.quota,{Codex:{five:90,week:80,fiveResetAt:at,weekResetAt:at},
    Gemini:{five:60,fiveResetAt:at,week:50,weekResetAt:at},Grok:{planRemaining:70,planResetAt:at}})
})
