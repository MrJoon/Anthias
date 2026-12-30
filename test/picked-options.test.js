import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {previewAssignment} from '../public/assignment.js'
import {retryJobPayload} from '../public/detail.js'
import {choices,defaultPicks,models,plan,takesOptions} from '../public/planner.js'
import {followSelection} from '../server/jobs/autonomy.js'
import {AgentHealth} from '../server/jobs/runner.js'
import {workflow} from '../server/jobs/workflow.js'
import {git,prepare} from '../server/projects/workspace.js'
import {runDiscussion} from '../server/talk/discuss.js'
import {CHECK,runTalk,SYNTHESIS} from '../server/talk/talk.js'

// A model or effort a person picked has to reach the run, whether for one request or saved for the default AI.
const [terra,sol,astra]=models.Codex
const PROMPT='로그인 버튼 색을 바꿔 줘'
const SAVED={defaultLlm:'Codex',defaultModel:astra,defaultEffort:'xhigh'}

test('기본 AI에 저장한 모델과 추론 강도는 그 AI가 맡을 때만 쓰인다',()=>{
  const auto={prompt:PROMPT,mode:'Auto',effort:'auto'},job={...auto,...SAVED}
  assert.deepEqual(plan(job,'Codex'),{model:astra,effort:'xhigh'})
  assert.deepEqual(plan(job,'Codex',true),{model:astra,effort:'xhigh'})
  for(const name of ['Gemini','Claude','Grok'])assert.deepEqual(plan(job,name),plan(auto,name),name)
  // Each value stands alone, and one that is no longer offered falls back to the automatic choice.
  assert.deepEqual(plan({...auto,defaultLlm:'Codex',defaultEffort:'xhigh'},'Codex'),{...plan(auto,'Codex'),effort:'xhigh'})
  assert.deepEqual(plan({...auto,defaultLlm:'Codex',defaultModel:'gone'},'Codex'),plan(auto,'Codex'))
  assert.equal(plan({...auto,defaultLlm:'Claude',defaultModel:'opus'},'Claude').model,'opus')
  // Grok's CLI takes neither.
  assert.equal(takesOptions('Grok'),false)
  assert.deepEqual(plan({...auto,defaultLlm:'Grok',defaultEffort:'high'},'Grok'),{effort:'CLI 기본값'})
})

test('요청에서 고른 모델이나 추론 강도가 기본 AI에 저장한 값보다 먼저다',()=>{
  assert.deepEqual(defaultPicks({...SAVED,model:'',effort:'auto'}),{defaultModel:astra,defaultEffort:'xhigh'})
  assert.deepEqual(defaultPicks({...SAVED,model:terra,effort:'auto'}),{defaultEffort:'xhigh'})
  assert.deepEqual(defaultPicks({...SAVED,model:'',effort:'low'}),{defaultModel:astra})
  assert.deepEqual(defaultPicks({defaultLlm:'Codex',defaultModel:'',defaultEffort:'auto'}),{})
  assert.deepEqual(defaultPicks({defaultModel:astra,defaultEffort:'xhigh'}),{})
})

test('휴대폰 미리보기는 기본 AI에 저장한 모델과 추론 강도를 서버와 똑같이 보여 준다',()=>{
  const state={remote:true,available:['Codex','Gemini'],order:['Codex','Gemini'],quota:{},jobs:[],depth:'standard',routingPolicy:{auto:true,strategy:'balanced'}}
  const shown=(input,order=state.order)=>previewAssignment({...state,order},{mode:'Auto',model:'',effort:'auto',prompt:PROMPT,...SAVED,...input})
  const auto=shown({})
  assert.deepEqual(auto.assignments[0],{name:'Codex',role:'개발',model:astra,effort:'xhigh'})
  assert.deepEqual(auto.expected,{agent:'Codex',model:astra})
  // What the server stores for the same request gives the same plan.
  const stored={mode:'Auto',model:'',effort:'auto',prompt:PROMPT,depth:'standard',defaultLlm:'Codex',...defaultPicks({...SAVED,model:'',effort:'auto'})}
  const {model,effort}=auto.assignments[0]
  assert.deepEqual({model,effort},plan(stored,'Codex'))
  assert.equal(shown({effort:'low'}).assignments[0].effort,'low')
  assert.equal(shown({mode:'Codex',model:terra}).assignments[0].model,terra)
  // Another AI keeps the automatic choice.
  const other=shown({},['Gemini','Codex']).assignments[0]
  assert.equal(other.name,'Gemini')
  assert.deepEqual({model:other.model,effort:other.effort},plan({mode:'Auto',effort:'auto',prompt:PROMPT,depth:'standard'},'Gemini'))
  const named=shown({mode:'Gemini'}).assignments[0]
  assert.notEqual(named.effort,'xhigh')
})

test('나눈 세부 작업도 기본 AI에 저장한 모델과 추론 강도를 쓴다',async()=>{
  const base=mkdtempSync(join(tmpdir(),'picked-options-')),root=join(base,'repo')
  try{
    git(base,['init','-q',root])
    writeFileSync(join(root,'base.txt'),'initial\n')
    git(root,['add','.'])
    git(root,['-c','commit.gpgsign=false','-c','user.name=test','-c','user.email=test@local','commit','-qm','init'])
    const job={dir:join(base,'work'),mode:'Parallel',model:'',effort:'auto',depth:'lean',prompt:'a.txt와 b.txt 작성',steps:[],...SAVED},used=[]
    prepare(job,root)
    const status=await workflow(job,()=>{},['Codex','Gemini'],new AgentHealth(),new AbortController().signal,'',async(name,prompt,dir,selection)=>{
      used.push([name,selection.model,selection.effort])
      if(dir===job.dir)return {ok:true,text:'["a.txt 작성","b.txt 작성"]',usage:{input:1,output:1}}
      writeFileSync(join(dir,name+'.txt'),name)
      return {ok:true,text:'완료',usage:{input:1,output:1}}
    })
    assert.equal(status,'완료',job.note)
    const codex=used.filter(([name])=>name==='Codex')
    // The plan and one of the two parts.
    assert.equal(codex.length,2)
    for(const [,model,effort] of codex)assert.deepEqual([model,effort],[astra,'xhigh'])
    assert.ok(used.some(([name,,effort])=>name==='Gemini'&&effort!=='xhigh'))
  }finally{rmSync(base,{recursive:true,force:true})}
})

const talk=async(options,job={})=>{
  const calls=[],task={id:'t',mode:'Talk',talkStyle:'opinions',talkLevel:'auto',prompt:'이름을 어떻게 지을까',effort:'auto',steps:[],...job}
  const status=await runTalk(task,()=>{},['Gemini','Codex'],async(name,prompt,dir,selection)=>{
    const part=task.steps.at(-1).talkPart
    calls.push({name,part,...selection})
    return {ok:true,text:part===CHECK?'[논의 필요]\n갈립니다':part===SYNTHESIS?'## 합의\n짧게':name+' 의견\n[동의]'}
  },new AgentHealth(),{maxRounds:2,...options})
  assert.equal(status,'완료')
  return {spoken:calls.filter(c=>!c.part&&c.name==='Codex'),closing:calls.filter(c=>c.part)}
}
test('토의를 정리하는 기본 AI는 저장한 모델과 추론 강도를 쓴다',async()=>{
  const options={preferredSynthesizer:'Codex',synthesizerOptions:{model:astra,effort:'xhigh'}}
  const {spoken,closing}=await talk(options)
  assert.deepEqual(closing.map(({name,part,model,effort})=>[name,part,model,effort]),[['Codex',CHECK,astra,'xhigh'],['Codex',SYNTHESIS,astra,'xhigh']])
  // Its own opinions follow the Talk like those of the others.
  const own=plan({prompt:'이름을 어떻게 지을까',mode:'Talk',effort:'auto'},'Codex')
  assert.equal(spoken.length,2)
  for(const {model,effort} of spoken)assert.deepEqual({model,effort},own)

  // The same goes for a default AI that came with the request.
  const sent=await talk(options,SAVED)
  for(const {model,effort} of sent.spoken)assert.deepEqual({model,effort},own)
  for(const {model,effort} of sent.closing)assert.deepEqual([model,effort],[astra,'xhigh'])

  // A pick for this AI in the Talk comes first, also when it names only one of the two.
  for(const [pick,expected] of [[{model:terra,effort:'low'},[terra,'low']],[{effort:'low'},[own.model,'low']]]){
    const picked=await talk(options,{talkPicks:{Codex:pick}})
    for(const {model,effort} of picked.closing)assert.deepEqual([model,effort],expected)
  }
  // Someone else who has to sum up instead does not get the values of the default AI.
  const other=await talk({preferredSynthesizer:'Claude',synthesizerOptions:{model:'opus',effort:'xhigh'}})
  assert.deepEqual(other.closing.map(c=>c.name),['Gemini','Gemini'])
  for(const {model,effort} of other.closing)assert.ok(choices.Gemini.includes(model)&&effort!=='xhigh')
})

test('다중 논의를 정리하는 기본 AI는 저장한 모델과 추론 강도를 쓰고, 대신 맡은 AI는 쓰지 않는다',async()=>{
  const run=async fail=>{
    const calls=[],job={mode:'Discuss',prompt:'구조를 어떻게 나눌까',effort:'auto',steps:[]}
    await runDiscussion(job,()=>{},['Gemini','Codex'],async(name,prompt,dir,selection)=>{
      const {role}=job.steps.at(-1)
      calls.push({name,role,...selection})
      return fail&&role==='합의'&&name==='Codex'?{ok:false,text:'오류'}:{ok:true,text:name+' 의견'}
    },new AgentHealth(),{preferredSynthesizer:'Codex',synthesizerOptions:{model:terra,effort:'xhigh'}})
    return calls
  }
  const calls=await run()
  assert.deepEqual(calls.filter(c=>c.role==='합의'),[{name:'Codex',role:'합의',model:terra,effort:'xhigh'}])
  for(const {effort} of calls.filter(c=>c.role!=='합의'))assert.notEqual(effort,'xhigh')
  const replaced=(await run(true)).filter(c=>c.role==='합의')
  assert.deepEqual(replaced.map(c=>c.name),['Codex','Gemini'])
  assert.notEqual(replaced[1].effort,'xhigh')
})

test('같은 AI가 이어서 고치는 라운드는 직접 고른 모델을 유지한다',()=>{
  const job={mode:'Codex',model:terra,effort:'low'}
  assert.deepEqual(followSelection(job,'Codex'),{model:terra,effort:'low'})
  assert.equal(followSelection(job,'Gemini').model,'')
  assert.equal(followSelection({...job,model:'gone'},'Codex').model,'')
  assert.equal(followSelection({mode:'Auto',model:'',effort:'auto'},'Codex').model,'')
  assert.equal(followSelection({mode:'Claude',model:'haiku',effort:'auto'},'Claude').model,'haiku')
  // An effort given with the instruction comes before the saved one.
  const saved={mode:'Auto',model:'',effort:'auto',prompt:PROMPT,...SAVED}
  assert.deepEqual(plan({...saved,...followSelection(saved,'Codex','low')},'Codex'),{model:astra,effort:'low'})
  assert.deepEqual(plan({...saved,...followSelection(saved,'Codex')},'Codex'),{model:astra,effort:'xhigh'})
})

test('다시 실행해도 기본 AI에 저장한 모델과 추론 강도를 함께 보낸다',()=>{
  const state={projectId:'p1',available:['Codex','Gemini']}
  // The settings may have filled in the effort of the task, which the person did not pick.
  const payload=retryJobPayload(state,{mode:'Auto',prompt:PROMPT,effort:'medium',model:'',...SAVED})
  for(const [key,value] of Object.entries({...SAVED,effort:'auto',model:''}))assert.equal(payload[key],value,key)
  const gone=retryJobPayload({...state,available:['Gemini']},{mode:'Auto',prompt:PROMPT,effort:'medium',...SAVED})
  assert.deepEqual(Object.keys(gone).filter(key=>key.startsWith('default')),[])
})
