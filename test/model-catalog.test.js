import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {previewAssignment} from '../public/assignment.js'
import {retryJobPayload} from '../public/detail.js'
import {models,pickable,pickedModels,plan} from '../public/planner.js'
import {followSelection} from '../server/jobs/autonomy.js'
import {backup} from '../server/projects/management.js'
import {git} from '../server/projects/workspace.js'
import {talkOptions} from '../server/talk/talk.js'
import {freePort} from './free-port.js'

// Models that only the installed CLI knows, next to the fixed list of Codex and Gemini. Every CLI here is a mock.
const NEW='gpt-7-sol',found={Codex:[models.Codex[1],NEW],Gemini:['gemini-5-neon-low','gemini-5-neon-high','gemini-4-neon-high'],Claude:['opus','claude-opus-9-1']}

test('고를 수 있는 모델은 고정 목록 뒤에 CLI가 알려 준 모델을 겹치지 않게 붙인다',()=>{
  const catalog={models:found}
  assert.deepEqual(pickable('Codex',catalog),[...models.Codex,NEW])
  assert.deepEqual(pickable('Gemini',catalog),[...new Set(models.Gemini),'gemini-5-neon'])
  assert.deepEqual(pickable('Claude',catalog),found.Claude)
  for(const nothing of [undefined,{},{models:{}},{models:{Codex:'gpt'}},{models:{Codex:[null,'']}}])assert.deepEqual(pickable('Codex',nothing),models.Codex)
  for(const name of ['Grok','Auto','constructor',undefined])assert.deepEqual(pickable(name,{models:{Grok:['grok-9']}}),[])
})

test('새 모델은 그 AI의 실행·이어서 고치기·미리보기·다시 실행에 그대로 쓰인다',()=>{
  const picked={mode:'Codex',model:NEW,effort:'auto',prompt:'버튼 색을 바꿔 줘'},job={...picked,...pickedModels(picked)}
  assert.deepEqual(job.pickedModels,{Codex:[NEW]})
  assert.equal(plan(job,'Codex').model,NEW)
  assert.equal(plan(job,'Gemini').model,plan({...picked,model:''},'Gemini').model)
  assert.equal(followSelection(job,'Codex').model,NEW)
  assert.equal(followSelection(job,'Claude').model,'')
  const saved={mode:'Auto',model:'',effort:'auto',prompt:picked.prompt,defaultLlm:'Codex',defaultModel:NEW}
  assert.equal(plan({...saved,...pickedModels(saved)},'Codex').model,NEW)
  // A model from the fixed list needs no note, and automatic picks never come from the discovered list.
  assert.deepEqual(pickedModels({...saved,defaultModel:models.Codex[0]}),{})
  assert.equal(plan({...saved,defaultLlm:'',defaultModel:''},'Codex').model,models.Codex[1])

  const state={remote:true,available:['Codex'],order:['Codex'],quota:{},jobs:[],depth:'standard',routingPolicy:{auto:true},catalogModels:found}
  for(const input of [picked,saved])assert.equal(previewAssignment(state,input).assignments[0].model,NEW)
  assert.equal(retryJobPayload(state,picked).model,NEW)
  assert.equal(retryJobPayload(state,saved).defaultModel,NEW)
  // The task still says what it ran with when the CLI no longer offers it.
  assert.equal(retryJobPayload({...state,catalogModels:{}},job).model,NEW)
  assert.equal(retryJobPayload({...state,catalogModels:{}},picked).model,'')
})

test('토의의 AI별 지정과 설정 백업도 같은 목록으로 확인한다',()=>{
  const read=(talkPicks,catalog)=>talkOptions({mode:'Talk',talkPicks},catalog)
  assert.deepEqual(read({Codex:{model:NEW}},{models:found}).fields.talkPicks,{Codex:{model:NEW}})
  assert.equal(read({Codex:{model:NEW}}).refused.error,'invalid_talk')
  assert.equal(read({Claude:{model:NEW}},{models:found}).refused.error,'invalid_talk')
  const settings={enabled:{},reserve:{},recoveryFloor:{},preferred:{},mainChat:{name:'Codex',model:NEW,effort:'high'}}
  assert.deepEqual(backup(settings,{models:found}).mainChat,settings.mainChat)
  // Restoring on a computer that has not seen the model keeps the AI and lets it choose.
  assert.deepEqual(backup(settings).mainChat,{name:'Codex',model:'',effort:'high'})
})

const HELP=`  --model <model>  Use an alias (e.g. 'fable', 'nova') or a
                   model's full name.
  -n, --name <name>  Name
`
const APP_SERVER=`
const fs=require('fs')
require('readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method}=JSON.parse(line)
  if(id===undefined)return
  const result=method==='initialize'?{}:method==='model/list'?{data:[{id:'${NEW}'}]}:undefined
  console.log(JSON.stringify(result?{id,result}:{id,error:{code:1,message:'none'}}))
})`

test('서버는 CLI가 알려 준 모델을 화면에 보내고 작업·설정에서 받으며, 목록에서 빠져도 저장한 선택을 지킨다',{skip:process.platform==='win32',timeout:60000},async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-model-catalog-'))),root=join(home,'source'),calls=join(home,'calls')
  let proc
  const stop=async()=>{if(proc?.exitCode===null&&proc.signalCode===null){proc.kill('SIGKILL');await once(proc,'exit')}}
  t.after(async()=>{await stop();fs.rmSync(home,{recursive:true,force:true,maxRetries:5})})
  git(home,['init','-q','source'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','init'])
  fs.writeFileSync(join(home,'app-server.cjs'),APP_SERVER)
  fs.writeFileSync(join(home,'help'),HELP)
  fs.mkdirSync(join(home,'.claude','projects','p'),{recursive:true})
  fs.writeFileSync(join(home,'.claude','projects','p','s.jsonl'),JSON.stringify({type:'assistant',message:{model:'claude-opus-9-1'}})+'\n')
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
login) echo 'Logged in using ChatGPT';;
app-server) [ -f "${home}/old" ] && exit 1; exec "${process.execPath}" "${home}/app-server.cjs";;
exec) echo "codex $*" >> "${calls}"; echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}';;
*) exit 1;;
esac
`,{mode:0o700})
  fs.writeFileSync(join(home,'claude'),`#!/bin/sh
case "$1" in
--version) echo '2.1.358 (Claude Code)';;
--help) [ -f "${home}/old" ] && exit 1; cat "${home}/help";;
auth) echo '{"loggedIn":true,"subscriptionType":"team"}';;
*) echo "claude $*" >> "${calls}"
[ -f "${home}/refuse" ] && case "$*" in *'--model fable'*) echo '{"type":"result","subtype":"success","is_error":true,"result":"Fable 5.2 requires usage credits"}'; exit 1;; esac
echo '{"type":"result","subtype":"success","is_error":false,"result":"done","usage":{"input_tokens":1,"output_tokens":1}}';;
esac
`,{mode:0o700})
  let local,remote
  const request=async(path,body,expected=200,key)=>{
    const response=await fetch((key?remote:local)+path,{method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{origin:local,'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{})}})
    const data=await response.json().catch(()=>({}))
    assert.equal(response.status,expected,path+' '+JSON.stringify([body,data]))
    return data
  }
  const state=key=>request('/state',undefined,200,key)
  const until=async(check,label)=>{
    for(let i=0;i<400;i++){
      const value=await check()
      if(value)return value
      await delay(25)
    }
    assert.fail(label)
  }
  const start=async ready=>{
    const port=await freePort()
    local='http://127.0.0.1:'+port;remote='http://127.0.0.1:'+(port+1)
    proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{cwd:root,stdio:['ignore','pipe','inherit'],
      env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}})
    await once(proc.stdout,'data')
    proc.stdout.resume()
    return until(async()=>{const now=await state();return ready(now)&&now},'서버 준비 실패')
  }
  const finish=async(body,key)=>{
    const {id}=await request('/jobs',{prompt:'파일 구조를 설명해 줘',...body},202,key)
    return until(async()=>(await state()).jobs.find(j=>j.id===id&&!['실행 중','대기열','승인 대기'].includes(j.status)),'작업 미완료')
  }
  const run=async(body,key)=>{
    const job=await finish(body,key)
    assert.equal(job.status,'완료',job.note)
    return job.steps[0]
  }

  const first=await start(({available,catalogModels})=>available.length===2&&catalogModels.Codex&&catalogModels.Claude)
  assert.deepEqual(first.catalogModels,{Codex:[NEW],Claude:['fable','nova','claude-opus-9-1']})
  await request('/jobs',{prompt:'x',mode:'Codex',model:'gpt-0'},400)
  await request('/jobs',{prompt:'x',mode:'Claude',model:NEW},400)
  assert.equal((await run({mode:'Codex',model:NEW})).model,NEW)
  assert.equal((await run({mode:'Claude',model:'nova'})).model,'nova')
  assert.match(fs.readFileSync(calls,'utf8'),/codex .*gpt-7-sol[^]*claude .*--model nova/)
  await request('/main-chat',{name:'Claude',model:'claude-opus-9-1'})
  await request('/main-chat',{name:'Claude',model:'claude-opus-0'},400)
  await request('/main-chat',{name:'Codex',model:NEW,effort:'high'})
  await request('/talk/preview',{prompt:'x',talkPicks:{Codex:{model:NEW}}})
  await request('/grant',{action:'away'})
  const {secret}=(await state()).grant
  assert.deepEqual((await state(secret)).catalogModels,first.catalogModels)
  assert.equal((await run({mode:'Auto',defaultLlm:'Codex',defaultModel:NEW},secret)).model,NEW)

  // After an update the CLIs no longer list anything, and the server has started again.
  await stop()
  fs.writeFileSync(join(home,'old'),'')
  fs.rmSync(join(home,'.claude','projects'),{recursive:true})
  fs.rmSync(calls)
  const later=await start(({available,versions})=>available.length===2&&versions.Claude)
  assert.deepEqual(later.catalogModels,{})
  assert.deepEqual(later.mainChat,{name:'Codex',model:NEW,effort:'high'})
  await request('/main-chat',later.mainChat)
  assert.equal((await run({chat:true})).model,NEW)
  await request('/grant',{action:'away'})
  const again=(await state()).grant.secret
  assert.equal((await run({mode:'Auto',defaultLlm:'Codex',defaultModel:NEW},again)).model,NEW)
  assert.equal((await request('/manage',{projectId:'default',action:'export'})).settings.mainChat.model,NEW)
  await request('/main-chat',{name:'Codex',model:'gpt-0'},400)

  // Claude Code offers no model here, but the aliases of earlier versions still run.
  assert.equal((await run({mode:'Claude',model:'sonnet'})).model,'sonnet')
  await request('/main-chat',{name:'Claude',model:'fable',effort:'high'})
  assert.equal((await run({mode:'Auto',defaultLlm:'Claude',defaultModel:'fable'})).model,'fable')
  assert.deepEqual(later.lockedModels,[])

  // The plan stops covering a model. The run that finds out still fails with the CLI's words.
  fs.writeFileSync(join(home,'refuse'),'')
  const refused=await finish({mode:'Claude',model:'fable'})
  assert.equal(refused.status,'중단')
  assert.match(refused.steps[0].text,/Fable 5\.2 requires usage credits/)
  const {lockedModels}=await state()
  assert.deepEqual(lockedModels.map(({until,...lock})=>lock),[{agent:'Claude',model:'fable',reason:'Fable 5.2 requires usage credits'}])
  assert.ok(Math.abs(lockedModels[0].until-Date.now()-24*3600000)<60000)
  await request('/grant',{action:'away'})
  const phone=(await state()).grant.secret
  assert.deepEqual((await state(phone)).lockedModels,lockedModels)

  // A new request for it is refused, on this computer and on a phone, also as a pick in a Talk.
  for(const key of [undefined,phone]){
    const answer=await request('/jobs',{prompt:'x',mode:'Claude',model:'fable'},409,key)
    assert.deepEqual([answer.error,answer.model,answer.reason],['model_locked','fable','Fable 5.2 requires usage credits'])
  }
  assert.equal((await request('/jobs',{prompt:'x',mode:'Talk',talkPicks:{Claude:{model:'fable'}}},409)).error,'model_locked')

  // A saved default goes on with the CLI's own model and says so, also after a restart.
  await stop()
  const restarted=await start(({available,versions})=>available.length===2&&versions.Claude)
  assert.deepEqual(restarted.lockedModels,lockedModels)
  await request('/grant',{action:'away'})
  const saved=(await state()).grant.secret
  fs.rmSync(calls)
  const steps=[await run({chat:true}),await run({mode:'Claude',defaultLlm:'Claude',defaultModel:'fable'},saved)]
  for(const step of steps){
    assert.notEqual(step.model,'fable')
    assert.ok(step.events.some(({message})=>message==='fable은 요금제에서 쓸 수 없어 CLI 기본 모델로 실행했어요'),JSON.stringify(step.events))
  }
  assert.doesNotMatch(fs.readFileSync(calls,'utf8'),/--model/)
})
