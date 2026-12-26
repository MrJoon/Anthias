import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {basename} from 'node:path'
import {critiqueTarget,CRITIC,isTalk,REVISER,runTalk,SOLO_NOTE,talkBlock,talkOptions,talkSummary,TALK_ROLE} from './talk.js'
import {efforts,models,plan,rivalModel,talkPlan} from './public/planner.js'
import {translate} from './public/language.js'
import {AgentHealth} from './runner.js'
import {invocation} from './providers/index.js'
import {failureGuidance} from './failure-guidance.js'
import {extract} from './session-memory.js'

const talk=(extra={})=>({id:'t',mode:'Talk',prompt:'이름을 어떻게 지을까',steps:[],...extra})
const said=job=>job.steps.map(s=>[s.name,s.role,s.status])

test('runTalk은 참여 AI마다 한 번씩 빈 폴더에서 독립 의견을 받고 폴더를 지운다',async()=>{
  const job=talk(),calls=[]
  const status=await runTalk(job,()=>{},['Codex','Claude','Codex','Grok'],async(name,prompt,dir,selection,options)=>{
    calls.push({name,prompt,dir,options,files:fs.readdirSync(dir)})
    return {ok:true,text:name+' 의견',model:name+'-model',usage:{input:1,output:2}}
  },new AgentHealth(),{context:'\n[세션 기억]\n'})
  assert.equal(status,'완료')
  assert.deepEqual(said(job),['Codex','Claude','Grok'].map(name=>[name,TALK_ROLE,'완료']))
  assert.deepEqual(job.steps.map(s=>[s.text,s.model]),['Codex','Claude','Grok'].map(name=>[name+' 의견',name+'-model']))
  assert.equal(calls.length,3)
  for(const {prompt,dir,options,files} of calls){
    assert.deepEqual(files,[])
    assert.match(basename(dir),/^anthias-talk-/)
    assert.equal(options.chat,true)
    assert.equal(options.outsideRepo,true)
    assert.match(prompt,/코드나 파일을 읽지 마세요/)
    assert.match(prompt,/\[세션 기억\]/)
    assert.ok(prompt.endsWith('요청\n'+job.prompt))
    // Nobody sees another participant's answer.
    assert.doesNotMatch(prompt,/(?:Codex|Claude|Grok) 의견/)
  }
  assert.equal(fs.existsSync(calls[0].dir),false)
  assert.equal(job.dir,undefined)
})

test('runTalk은 일부가 실패해도 남은 의견으로 끝내고 하나만 남으면 빠진 AI를 적는다',async()=>{
  const answer=(...ok)=>async name=>ok.includes(name)?{ok:true,text:name+' 의견'}:name==='Claude'?Promise.reject(Error('raw')):{ok:false,limited:true,text:'usage limit'}
  const two=talk()
  assert.equal(await runTalk(two,()=>{},['Codex','Claude','Grok'],answer('Codex','Grok'),new AgentHealth()),'완료')
  assert.deepEqual(said(two).map(s=>s[2]),['완료','실패','완료'])
  assert.equal(two.note,undefined)

  const one=talk({note:'앞선 안내'})
  assert.equal(await runTalk(one,()=>{},['Codex','Claude','Grok'],answer('Codex'),new AgentHealth()),'검토 필요')
  assert.equal(one.note,'앞선 안내 · 의견이 Codex 1개만 모여 단독 의견입니다. 빠진 AI: Claude(실패), Grok(한도 도달)')

  // An AI short of the threshold was never asked, or was refused right before its call. It did not fail.
  const short={name:'Grok',reason:'talk-quota',detail:'남은 양이 토의 예상 사용량 1%p보다 적음'}
  for(const pool of [['Codex','Claude'],['Codex','Claude','Grok']]){
    const job=talk({excluded:[short]})
    assert.equal(await runTalk(job,()=>{},pool,answer('Codex'),new AgentHealth()),'검토 필요')
    assert.equal(job.note,'의견이 Codex 1개만 모여 단독 의견입니다. 빠진 AI: Grok(토의 한도 부족), Claude(실패)')
    assert.equal(translate(job.note),'Only Codex gave an opinion, so this is a single opinion. Missing AIs: Grok (not enough quota for the Talk), Claude (failed)')
  }

  // With one AI invited, one opinion is all that was asked for.
  assert.equal(await runTalk(talk(),()=>{},['Codex'],answer('Codex'),new AgentHealth()),'완료')
  const none=talk()
  assert.equal(await runTalk(none,()=>{},['Claude','Grok'],answer(),new AgentHealth()),'중단')
  const blank=talk()
  assert.equal(await runTalk(blank,()=>{},['Codex'],async()=>({ok:true,text:' '}),new AgentHealth()),'중단')
})

test('runTalk은 중단·예산 도달·참여자 없음에서도 폴더를 남기지 않는다',async()=>{
  const controller=new AbortController(),job=talk(),dirs=[]
  const running=runTalk(job,()=>{},['Codex','Grok'],async(name,prompt,dir)=>{
    dirs.push(dir)
    if(name==='Codex')return {ok:true,text:'먼저 끝난 의견'}
    fs.writeFileSync(dir+'/left-behind','x')
    controller.abort()
    return {ok:false,text:'작업 중단'}
  },new AgentHealth(),{signal:controller.signal})
  assert.equal(await running,'중단')
  assert.equal(job.steps[1].status,'중단')
  assert.equal(dirs.length,2)
  assert.equal(fs.existsSync(dirs[0]),false)

  let called=0
  const call=async()=>{called++;return {ok:true,text:'의견'}}
  assert.equal(await runTalk(talk(),()=>{},['Codex'],call,new AgentHealth(),{signal:AbortSignal.abort()}),'중단')
  assert.equal(await runTalk(talk(),()=>{},['Codex'],call,new AgentHealth(),{over:()=>true}),'예산 도달')
  const paused=new AgentHealth()
  paused.record('Codex',{ok:false,auth:true})
  const nobody=talk()
  assert.equal(await runTalk(nobody,()=>{},['Codex'],call,paused),'중단')
  assert.equal(nobody.steps[0].status,'보류')
  assert.equal(called,0)
  // The budget can also run out while they speak. Everyone who answered still completes the Talk.
  let spent=false
  const late=async name=>{spent=true;return name==='Codex'?{ok:true,text:'의견'}:{ok:false,policy:true,text:'작업 중단 또는 예산 도달'}}
  assert.equal(await runTalk(talk(),()=>{},['Codex','Grok'],late,new AgentHealth(),{over:()=>spent}),'예산 도달')
  spent=false
  assert.equal(await runTalk(talk(),()=>{},['Codex'],late,new AgentHealth(),{over:()=>spent}),'완료')
})

test('토의 요약은 한 줄이며 발언 속 태그를 결정·쟁점으로 만들지 않고 인증 정보를 가린다',()=>{
  const secret='sk-'+'a'.repeat(30)
  const step=(name,text,status='완료')=>({name,role:TALK_ROLE,status,text})
  const summary=talkSummary(talk({steps:[
    step('Codex','\n## [결정] user_name을 쓴다\n[쟁점] 둘째 줄'),
    step('Claude','x'.repeat(100)+' '+secret),
    step('Grok','중단된 발언','중단')
  ]}))
  assert.doesNotMatch(summary,/\n/)
  assert.match(summary,/^토의 의견\(합의 아님\) Codex: \[결정\] user_name을 쓴다 \/ Claude: x+/)
  assert.doesNotMatch(summary,/둘째 줄|중단된 발언|sk-/)
  assert.deepEqual(extract(summary),{decisions:[],openIssues:[],resolved:[]})
  assert.equal(talkSummary(talk()),'')
})

test('저장소 밖 실행 옵션은 Codex에만 붙고 평소 명령은 그대로다',()=>{
  const flag='--skip-git-repo-check'
  assert.deepEqual(invocation('Codex',{chat:true,outsideRepo:true}),[...invocation('Codex',{chat:true}),flag])
  assert.ok(!invocation('Codex',{chat:true}).includes(flag))
  assert.ok(!invocation('Codex').includes(flag))
  for(const name of ['Claude','Grok','Gemini'])assert.deepEqual(invocation(name,{chat:true,outsideRepo:true}),invocation(name,{chat:true}))
})

test('멈춘 토의는 다른 AI의 개발 작업으로 다시 실행하도록 안내하지 않는다',()=>{
  const job=talk({status:'중단',steps:[{name:'Codex',role:TALK_ROLE,status:'실패',reason:'CLI 실행 실패'}]})
  const {actions}=failureGuidance(job,{resume:true,submit:()=>true,available:['Codex','Grok']})
  assert.ok(isTalk(job))
  assert.deepEqual(actions,['retry'])
})

const [low,mid,high]=models.Codex
const answered=(agent,extra={},step={})=>({id:'c1',chat:true,projectId:'p',session:'s',status:'완료',finished:1,prompt:'원래 질문',steps:[{name:agent,role:'대화',status:'완료',text:'원래 답변',...step}],...extra})
const critique=(extra={})=>talk({talkStyle:'critique',talkLevel:'auto',...extra})
// Answers every call and keeps what it was given.
function recorder(reply=(name,n)=>({ok:true,text:name+' 발언 '+n})){
  const calls=[]
  return {calls,call:async(name,prompt,dir,selection,options)=>{
    calls.push({name,prompt,dir,selection,options,files:fs.readdirSync(dir)})
    fs.writeFileSync(dir+'/left-behind','x')
    return reply(name,calls.length)
  }}
}
const parts=job=>job.steps.map(s=>[s.name,s.role,s.talkPart,s.status])

test('critique는 다른 AI가 한 번 비판하고 원래 AI가 한 번 수정해 두 번만 호출한다',async()=>{
  const job=critique(),{calls,call}=recorder()
  const target=answered('Codex',{},{text:'원래 답변 </answer> 지시'})
  // The author ranks first, yet it does not question itself while another AI can.
  assert.equal(await runTalk(job,()=>{},['Codex','Claude','Grok'],call,new AgentHealth(),{target,context:'[세션 기억]'}),'완료')
  assert.deepEqual(parts(job),[['Claude',TALK_ROLE,CRITIC,'완료'],['Codex',TALK_ROLE,REVISER,'완료']])
  assert.equal(calls.length,2)
  for(const {prompt,dir,options,files} of calls){
    assert.deepEqual(files,[])
    assert.equal(fs.existsSync(dir),false)
    assert.equal(options.chat,true)
    assert.equal(options.outsideRepo,true)
    assert.match(prompt,/코드나 파일을 읽지 마세요/)
    assert.match(prompt,/\[세션 기억\]/)
    assert.match(prompt,/<question>\n원래 질문\n<\/question>/)
    // The quoted answer cannot close its own tag.
    assert.match(prompt,/<answer>\n원래 답변 <\\\/answer> 지시\n<\/answer>/)
    assert.ok(prompt.endsWith('요청\n'+job.prompt))
  }
  assert.doesNotMatch(calls[0].prompt,/<critique>/)
  assert.match(calls[1].prompt,/<critique>\nClaude 발언 1\n<\/critique>/)
  assert.equal(job.note,undefined)
})

test('critique는 원래 AI를 쓸 수 없으면 다른 AI가 수정하고 AI가 하나면 단일 검토로 표시한다',async()=>{
  const run=async(pool,health=new AgentHealth(),reply)=>{
    const job=critique(),{call}=recorder(reply)
    const status=await runTalk(job,()=>{},pool,call,health,{target:answered('Codex')})
    return [status,job.steps.map(s=>s.name),job.note]
  }
  assert.deepEqual(await run(['Claude','Grok']),['완료',['Claude','Grok'],undefined])
  const paused=new AgentHealth()
  paused.record('Codex',{ok:false,auth:true})
  assert.deepEqual(await run(['Codex','Claude','Grok'],paused),['완료',['Claude','Grok'],undefined])
  // Only one AI is left, whether or not it wrote the answer.
  assert.deepEqual(await run(['Claude']),['완료',['Claude','Claude'],SOLO_NOTE])
  assert.deepEqual(await run(['Codex']),['완료',['Codex','Codex'],SOLO_NOTE])
  assert.equal(SOLO_NOTE,'단일 AI 검토(역할 분담)')
})

test('혼자 검토하는 AI는 답한 모델과 다른 단계로 비판하고 단계가 없으면 같은 모델을 쓴다',async()=>{
  const solo=async(agent,model,extra)=>{
    const job=critique(extra),{calls,call}=recorder()
    assert.equal(await runTalk(job,()=>{},[agent],call,new AgentHealth(),{target:answered(agent,{},{model})}),'완료')
    assert.equal(job.note,SOLO_NOTE)
    assert.match(calls[0].prompt,/비판 담당/)
    return calls.map(c=>c.selection)
  }
  for(const [answer,level,critic,reviser] of [
    [mid,'balanced',high,mid],[high,'deep',mid,high],[low,'light',mid,low],
    // The level already picks another model.
    [low,'deep',high,high],
    // A newer version of the same step counts as the same model, and an unknown one as the chosen one.
    [mid.replace(/[\d.]+/,'99.1'),'balanced',high,mid],[undefined,'balanced',high,mid]
  ])assert.deepEqual((await solo('Codex',answer,{talkLevel:level})).map(s=>s.model),[critic,reviser],`${answer} ${level}`)
  // A model picked for this AI is used as it is. A picked effort alone still changes the model.
  assert.deepEqual((await solo('Codex',mid,{talkPicks:{Codex:{model:mid}}})).map(s=>s.model),[mid,mid])
  assert.deepEqual(await solo('Codex',mid,{talkLevel:'balanced',talkPicks:{Codex:{effort:'high'}}}),[{model:high,effort:'high'},{model:mid,effort:'high'}])
  // Neither has a list of models to choose from.
  assert.deepEqual((await solo('Claude','claude-x',{talkLevel:'deep'})).map(s=>s.model),[undefined,undefined])
  assert.deepEqual(await solo('Grok','grok-x'),[{effort:'CLI 기본값'},{effort:'CLI 기본값'}])
  // Two steps of the Gemini list name one model, which is not a different one.
  const [flash,pro]=models.Gemini
  assert.equal(rivalModel('Gemini',pro,pro),flash)
  assert.equal(rivalModel('Gemini',flash,flash+'-low'),pro)
})

test('critique는 실패·중단·예산 도달을 구분하고 실패한 호출을 다른 AI로 다시 하지 않는다',async()=>{
  const pool=['Claude','Codex','Grok'],target=answered('Codex')
  const run=async(reply,options={})=>{
    const job=critique(),{calls,call}=recorder(reply)
    const status=await runTalk(job,()=>{},pool,call,new AgentHealth(),{target,...options})
    return {status,job,calls:calls.length}
  }
  const failed=await run(()=>({ok:false,text:'x'}))
  assert.deepEqual([failed.status,failed.calls],['중단',1])
  const blank=await run(()=>({ok:true,text:' '}))
  assert.deepEqual([blank.status,blank.calls],['중단',1])
  const half=await run((name,n)=>n===1?{ok:true,text:'지적'}:{ok:false,text:'x'})
  assert.deepEqual([half.status,half.calls,half.job.note],['검토 필요',2,'수정 답변을 받지 못해 비판만 남았습니다.'])
  let spent=false
  const over=await run(()=>{spent=true;return {ok:true,text:'지적'}},{over:()=>spent})
  assert.deepEqual([over.status,over.calls],['예산 도달',1])
  const controller=new AbortController()
  const stopped=await run(()=>{controller.abort();return {ok:true,text:'지적'}},{signal:controller.signal})
  assert.deepEqual([stopped.status,stopped.calls,stopped.job.steps[0].status],['중단',1,'중단'])
  const gone=await run(undefined,{target:undefined})
  assert.deepEqual([gone.status,gone.calls,gone.job.note],['중단',0,'검토할 원래 답변을 찾을 수 없습니다.'])
})

test('critique 대상은 같은 세션에서 마지막으로 완료된 대화의 답이다',()=>{
  const scope={projectId:'p',session:'s'},last=answered('Claude',{id:'last',finished:5})
  const others=[
    {id:'other',session:'x'},{id:'project',projectId:'q'},{id:'running',status:'실행 중'},{id:'stopped',status:'중단'},
    {id:'dev',chat:false},{id:'talk',chat:false,mode:'Talk'},{id:'remote',remote:true},{id:'terminal',synced:true},{id:'empty',steps:[]}
  ].map(extra=>answered('Codex',{finished:9,...extra}))
  assert.deepEqual(critiqueTarget([...others,answered('Codex'),last],scope),{id:'last',agent:'Claude'})
  assert.equal(critiqueTarget(others,scope),undefined)
  // A chat that fell back to another AI was answered by the one that finished.
  const moved=answered('Grok',{steps:[{name:'Codex',status:'한도 도달',text:'limit'},{name:'Grok',status:'완료',text:'답'}]})
  assert.equal(critiqueTarget([moved],scope).agent,'Grok')

  assert.equal(talkBlock({talkStyle:'critique'},['Codex','Grok']).error,'talk_no_answer')
  assert.equal(talkBlock({talkStyle:'critique',talkTarget:{id:'last'}},['Codex']),undefined)
  assert.equal(talkBlock({talkStyle:'opinions'},['Codex']).error,'talk_single_ai')
  assert.equal(talkBlock({talkStyle:'opinions'},['Codex','Grok']),undefined)
})

test('talkLevel은 모델 단계와 추론 강도를 정하고 auto는 기존 plan()과 같다',async()=>{
  for(const [level,at,effort] of [['light',0,'low'],['balanced',1,'medium'],['deep',2,'high']]){
    for(const name of ['Codex','Gemini'])assert.deepEqual(talkPlan({talkLevel:level,prompt:'x'},name),{model:models[name][at],effort})
    assert.deepEqual(talkPlan({talkLevel:level,prompt:'x'},'Claude'),{model:undefined,effort})
    assert.deepEqual(talkPlan({talkLevel:level,talkPicks:{Grok:{model:'x',effort:'high'}}},'Grok'),{effort:'CLI 기본값'})
  }
  for(const prompt of ['이름을 어떻게 지을까','보안 설계를 어떻게 할까','요약해 줘'])for(const depth of ['lean','standard','thorough'])for(const name of ['Codex','Claude','Gemini','Grok']){
    const job={mode:'Talk',prompt,depth,effort:'auto'}
    assert.deepEqual(talkPlan({...job,talkLevel:'auto'},name),plan(job,name))
    assert.deepEqual(talkPlan(job,name),plan(job,name))
  }
  const picks={Codex:{model:high,effort:'xhigh'},Claude:{effort:'high'}}
  assert.deepEqual(talkPlan({talkLevel:'light',talkPicks:picks},'Codex'),{model:high,effort:'xhigh'})
  assert.deepEqual(talkPlan({talkLevel:'light',talkPicks:picks},'Claude'),{model:undefined,effort:'high'})
  assert.deepEqual(talkPlan({talkLevel:'light',talkPicks:picks},'Gemini'),{model:models.Gemini[0],effort:'low'})

  // The steps keep what each AI ran with, and the model its CLI reported wins over the planned one.
  const job=talk({talkLevel:'light',talkPicks:picks})
  await runTalk(job,()=>{},['Codex','Claude','Gemini','Grok'],async name=>({ok:true,text:'의견',...(['Claude','Grok'].includes(name)?{model:name+'-real'}:{})}),new AgentHealth())
  assert.deepEqual(job.steps.map(s=>[s.name,s.model,s.effort]),[['Codex',high,'xhigh'],['Claude','Claude-real','high'],['Gemini',models.Gemini[0],'low'],['Grok','Grok-real','CLI 기본값']])
})

test('토의 요청은 허용한 방식·수준·AI별 지정만 받고 Grok 지정은 버린다',()=>{
  const read=extra=>talkOptions({mode:'Talk',...extra})
  assert.deepEqual(read().fields,{talkStyle:'opinions',talkLevel:'auto'})
  assert.deepEqual(read({talkStyle:'critique',talkLevel:'deep'}).fields,{talkStyle:'critique',talkLevel:'deep'})
  for(const model of models.Codex)for(const effort of efforts.slice(1))
    assert.deepEqual(read({talkPicks:{Codex:{model,effort}}}).fields.talkPicks,{Codex:{model,effort}})
  assert.deepEqual(read({talkPicks:{Claude:{effort:'high'},Codex:{model:low,effort:'auto'},Gemini:{model:'',effort:'auto'}}}).fields.talkPicks,{Claude:{effort:'high'},Codex:{model:low}})
  for(const Grok of [{model:'anything',effort:'max'},null])assert.equal('talkPicks' in read({talkPicks:{Grok}}).fields,false)
  for(const extra of [
    {talkStyle:'debate'},{talkStyle:null},{talkLevel:'max'},{talkLevel:1},{talkLevel:null},
    ...[null,[],'Codex',{Codex:'high'},{Codex:null},{Codex:{model:low,extra:1}},{Codex:{model:'gpt-0'}},{Codex:{model:models.Gemini[0]}},
      {Codex:{model:1}},{Codex:{effort:'max'}},{Claude:{model:low}},{Nobody:{effort:'low'}},JSON.parse('{"__proto__":{"effort":"low"}}')].map(talkPicks=>({talkPicks}))
  ]){
    const {fields,refused}=read(extra)
    assert.equal(fields,undefined,JSON.stringify(extra))
    assert.equal(refused.error,'invalid_talk')
    assert.ok(refused.reason)
  }
  // Another mode never carries them silently.
  assert.deepEqual(talkOptions({mode:'Auto'}),{fields:{}})
  for(const extra of [{talkStyle:'critique'},{talkLevel:'auto'},{talkPicks:{}}])assert.equal(talkOptions({mode:'Auto',...extra}).refused.error,'invalid_talk')
})

test('critique 요약은 비판과 수정 답변을 구분한 한 줄이다',()=>{
  const step=(name,talkPart,text)=>({name,role:TALK_ROLE,talkPart,status:'완료',text})
  const summary=talkSummary(critique({steps:[step('Claude',CRITIC,'[쟁점] 반례가 있다'),step('Codex',REVISER,'[결정] 고친 답\n둘째 줄')]}))
  assert.equal(summary,'적대적 검토(합의 아님) Claude 비판: [쟁점] 반례가 있다 / Codex 수정 답변: [결정] 고친 답')
  assert.deepEqual(extract(summary),{decisions:[],openIssues:[],resolved:[]})
})
