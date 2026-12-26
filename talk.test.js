import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {basename} from 'node:path'
import {isTalk,runTalk,talkSummary,TALK_ROLE} from './talk.js'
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
