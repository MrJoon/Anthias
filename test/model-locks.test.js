import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import codex from '../providers/codex.js'
import gemini from '../providers/gemini.js'
import {previewAssignment} from '../public/assignment.js'
import {retryJobPayload} from '../public/detail.js'
import {translate} from '../public/language.js'
import {LOCKED,lockedNote,modelEntries,models,noModelLabel,plan,rivalModel,talkPlan,withSaved} from '../public/planner.js'
import {recommend} from '../public/routing.js'
import {adapt} from '../server/ai/catalog.js'
import {LOCK_MS,createModelLocks,modelRefusal} from '../server/ai/model-locks.js'
import {stepLog} from '../server/jobs/runner.js'

const lock=(agent,model,reason='upgrade your plan')=>({agent,model,reason,until:Date.now()+LOCK_MS})
const withLocks=(job,...locks)=>({...job,[LOCKED]:()=>locks})
const [TERRA,SOL,ASTRA]=models.Codex

test('요금제 때문에 거절된 실행만 모델 잠금으로 본다',()=>{
  const refused=[
    'Fable 5.2 requires usage credits',
    'This model REQUIRES CREDITS.',
    'claude-opus-9-1 is not available on your plan',
    'Not available for your account',
    'That model is not available with your subscription',
    'Upgrade your plan to use it',
    'Your organization does not have access to the model gpt-7',
    'You do not have access to model gpt-7',
    'model gpt-7 is not supported when using Codex with a ChatGPT account',
    "The 'gpt-7' model is not supported when using Codex with a ChatGPT account."
  ]
  for(const text of refused){
    assert.equal(modelRefusal(text,''),text)
    assert.equal(modelRefusal('','starting\n  '+text+'\nbye'),text)
  }
  const other=[
    '','done','fetch failed: ECONNRESET','Request timed out',
    'Rate limit exceeded. Upgrade your plan for more.',
    '429 Too many requests',
    "You've hit your usage limit.\nUpgrade your plan or try again later",
    'Weekly limit reached · resets at 3pm · upgrade your plan',
    'You exceeded your current quota, upgrade your plan',
    'RESOURCE_EXHAUSTED: upgrade your plan'
  ]
  for(const text of other){
    assert.equal(modelRefusal(text,''),'',text)
    assert.equal(modelRefusal('',text),'',text)
  }
  // A model that wrote a long answer did run, whatever the answer quotes.
  assert.equal(modelRefusal('Fable 5.2 requires usage credits\n'+'x'.repeat(2000),''),'')
})

test('잠금은 AI·모델·이유·기한만 저장하고 24시간 뒤에 풀린다',t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'anthias-model-locks-')),path=join(dir,'model-locks.json')
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  let time=1000
  const open=()=>createModelLocks({path,now:()=>time}),locks=open()
  assert.deepEqual(locks.list(),[])
  const secret='sk-'+'a1B2'.repeat(12)
  locks.learn('Claude','fable','Fable 5.2 requires usage credits')
  locks.learn('Codex','gpt-7','upgrade your plan '+secret+' '+'y'.repeat(300))
  locks.learn('Codex','','upgrade your plan')
  const saved=JSON.parse(fs.readFileSync(path,'utf8'))
  assert.deepEqual(saved[0],{agent:'Claude',model:'fable',reason:'Fable 5.2 requires usage credits',until:1000+LOCK_MS})
  assert.equal(saved.length,2)
  assert.equal(saved[1].reason.length,160)
  assert.ok(!saved[1].reason.includes('a1B2'))
  if(process.platform!=='win32')assert.equal(fs.statSync(path).mode&0o777,0o600)
  // Only that model of that AI, also after a restart.
  assert.equal(open().get('Claude','fable').reason,'Fable 5.2 requires usage credits')
  assert.equal(locks.get('Claude','opus'),undefined)
  assert.equal(locks.get('Codex','fable'),undefined)

  time+=LOCK_MS/2
  locks.learn('Claude','fable','requires credits')
  assert.equal(locks.list().length,2)
  time+=LOCK_MS/2-1
  assert.ok(locks.get('Codex','gpt-7'))
  time+=1
  assert.equal(locks.get('Codex','gpt-7'),undefined)
  assert.deepEqual(JSON.parse(fs.readFileSync(path,'utf8')).map(l=>l.model),['fable'])
  time+=LOCK_MS/2
  assert.deepEqual(open().list(),[])
  fs.writeFileSync(path,'{broken')
  assert.deepEqual(open().list(),[])
})

test('자동 선택과 새 버전 맞춤은 잠긴 모델을 건너뛴다',()=>{
  const job={mode:'Codex',prompt:'일반 기능 구현',effort:'auto'}
  assert.equal(plan(job,'Codex').model,SOL)
  assert.deepEqual(plan(withLocks(job,lock('Codex',SOL)),'Codex'),{...plan(job,'Codex'),model:TERRA})
  assert.equal(plan(withLocks(job,lock('Codex',SOL),lock('Codex',TERRA)),'Codex').model,ASTRA)
  assert.equal(plan(withLocks(job,lock('Gemini',SOL)),'Codex').model,SOL)
  // With every step locked the CLI decides, so its command names no model.
  const none=plan(withLocks(job,...models.Codex.map(model=>lock('Codex',model))),'Codex')
  assert.equal(none.model,undefined)
  assert.ok(!codex.flags(none).includes('--model'))
  assert.ok(codex.flags(plan(job,'Codex')).includes('--model'))
  assert.ok(!gemini.flags({model:undefined,effort:'high'}).includes('--model'))
  assert.ok(gemini.flags({model:'gemini-4-neon',effort:'high'}).includes('gemini-4-neon-high'))

  const auto={mode:'Auto',prompt:job.prompt},catalog={models:{Codex:['gpt-6.3-sol','gpt-6.4-sol']}}
  assert.equal(adapt(auto,'Codex',catalog).model,'gpt-6.4-sol')
  assert.equal(adapt(withLocks(auto,lock('Codex','gpt-6.4-sol')),'Codex',catalog).model,'gpt-6.3-sol')
  assert.equal(adapt(withLocks(auto,lock('Codex','gpt-6.4-sol'),lock('Codex','gpt-6.3-sol')),'Codex',catalog).model,undefined)
  assert.equal(recommend(['Codex'],{},{},auto,{})[0].model,SOL)
  assert.equal(recommend(['Codex'],{},{},withLocks(auto,lock('Codex',SOL)),{})[0].model,TERRA)

  const talk={mode:'Talk',prompt:'x',talkLevel:'deep'}
  assert.equal(talkPlan(talk,'Codex').model,ASTRA)
  assert.equal(talkPlan(withLocks(talk,lock('Codex',ASTRA)),'Codex').model,SOL)
  assert.equal(rivalModel('Codex',SOL,SOL),ASTRA)
  assert.equal(rivalModel('Codex',SOL,SOL,withLocks(talk,lock('Codex',ASTRA))),TERRA)
})

test('고르거나 저장한 모델이 잠기면 CLI 기본 모델로 실행하고 어떤 모델이었는지 남긴다',()=>{
  const job={mode:'Claude',model:'fable',effort:'high',prompt:'버그 고쳐 줘'},fable=lock('Claude','fable')
  assert.deepEqual(plan(withLocks(job,fable),'Claude'),{model:undefined,lockedModel:'fable',effort:'high'})
  assert.deepEqual(plan(withLocks({...job,model:'opus'},fable),'Claude'),{model:'opus',effort:'high'})
  const saved={mode:'Auto',model:'',effort:'auto',prompt:job.prompt,defaultLlm:'Claude',defaultModel:'fable',defaultEffort:'low'}
  assert.deepEqual(plan(withLocks(saved,fable),'Claude'),{model:undefined,lockedModel:'fable',effort:'low'})
  assert.deepEqual(withSaved('Claude',{model:'opus',effort:'high'},{model:'fable'},withLocks(saved,fable)),{model:undefined,lockedModel:'fable',effort:'high'})
  const talk={mode:'Talk',prompt:'x',talkPicks:{Claude:{model:'fable',effort:'high'}}}
  assert.deepEqual(talkPlan(withLocks(talk,fable),'Claude'),{model:undefined,lockedModel:'fable',effort:'high'})

  // The lookup is asked at every plan and is never saved with the task.
  const locks=[],live={...job,[LOCKED]:()=>locks}
  assert.equal(plan(live,'Claude').model,'fable')
  locks.push(fable)
  assert.equal(plan(live,'Claude').model,undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(live)),job)

  assert.equal(lockedNote('fable'),'fable은 요금제에서 쓸 수 없어 CLI 기본 모델로 실행했어요')
  assert.equal(lockedNote('opus'),'opus는 요금제에서 쓸 수 없어 CLI 기본 모델로 실행했어요')
  assert.equal(translate(lockedNote('fable')),"fable is not on your plan, so the CLI's default model ran instead")
})

test('잠긴 모델 안내는 실행 기록이 길어져도 남는다',()=>{
  const step={},log=stepLog(step,()=>{})
  log('시작')
  log(lockedNote('fable'),true)
  for(let i=0;i<40;i++)log('도구 '+i)
  assert.equal(step.events.length,16)
  assert.deepEqual([step.events[0].message,step.events[1].message,step.events.at(-1).message],[lockedNote('fable'),'도구 25','도구 39'])
})

test('모델 목록은 잠긴 모델에 🔒와 이유를 붙이고, 미리보기와 다시 실행은 그 모델을 쓰지 않는다',()=>{
  const state={remote:true,available:['Claude','Codex'],order:['Codex','Claude'],quota:{},jobs:[],depth:'standard',routingPolicy:{auto:true},
    catalogModels:{Claude:['fable','opus']},lockedModels:[lock('Claude','fable','Fable 5.2 requires usage credits'),lock('Codex',SOL)]}
  assert.deepEqual(modelEntries('Claude',state),[
    {model:'fable',text:'🔒 fable · 요금제에서 쓸 수 없음',reason:'Fable 5.2 requires usage credits'},
    {model:'opus',text:'opus'}])
  assert.equal(translate(modelEntries('Claude',state)[0].text),'🔒 fable · Not on your plan')
  assert.deepEqual(modelEntries('Claude',{}),[])
  assert.deepEqual(modelEntries('Claude',{},'sonnet'),[{model:'sonnet',text:'sonnet'}])
  assert.deepEqual([noModelLabel('Claude'),noModelLabel('Codex'),noModelLabel('Auto')],['CLI 기본값','자동 선택','자동 선택'])

  assert.equal(previewAssignment(state,{mode:'Codex',model:'',effort:'auto',prompt:'일반 기능 구현'}).assignments[0].model,TERRA)
  assert.equal(retryJobPayload(state,{mode:'Claude',model:'fable',prompt:'x'}).model,'')
  assert.equal(retryJobPayload(state,{mode:'Claude',model:'opus',prompt:'x'}).model,'opus')
  assert.deepEqual(retryJobPayload(state,{mode:'Talk',prompt:'x',talkPicks:{Claude:{model:'fable',effort:'high'},Codex:{model:ASTRA}}}).talkPicks,
    {Claude:{model:'',effort:'high'},Codex:{model:ASTRA}})
})
