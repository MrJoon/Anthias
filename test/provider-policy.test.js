import test from 'node:test'
import assert from 'node:assert/strict'
import { candidates, policy, followProvider, continuationExclusion, repairAssignment } from '../providers/index.js'
import { plan } from '../public/planner.js'

test('자동 배정 OFF일 때 automatic=true이면 빈 배열을 반환한다', () => {
  const available = ['Codex', 'Claude', 'Gemini']
  const rules = policy({ auto: false })

  assert.deepEqual(candidates(available, rules, {}, true), [])
})

test('원격 실행(scope.remote=true)일 때 remoteExcluded 에이전트를 제외한다', () => {
  const available = ['Codex', 'Claude', 'Gemini']
  const rules = policy({ remoteExcluded: ['Claude'] })

  assert.deepEqual(candidates(available, rules, { remote: true }, true), ['Codex', 'Gemini'])
})

test('사용자 지정과 대기열, 원격, 수동 지정의 허용 범위를 구분한다',()=>{
  const available=['Claude','Grok','Gemini','Codex']
  const rules=policy({excluded:['Codex'],queueExcluded:['Gemini'],remoteExcluded:['Grok']})
  assert.deepEqual(candidates(available,rules,{when:0}),['Claude','Grok'])
  assert.deepEqual(candidates(available,rules,{when:0},false),['Claude','Grok','Codex'])
  assert.deepEqual(candidates(available,rules,{remote:true},false),['Claude','Gemini','Codex'])
  assert.deepEqual(candidates(available,rules,{remote:true}),['Claude','Gemini'])
  assert.deepEqual(candidates(available,policy({...rules,auto:false}),{},false),available)
  for(const invalid of [{crossReview:'yes'},{strategy:'other'},{weights:{Claude:0}},{weights:{Grok:6}},{weights:{Gemini:1.2}},{queueExcluded:['fake']},{remoteExcluded:null}]){
    assert.throws(()=>policy(invalid))
  }
})

import {priority} from '../public/allocation.js'
import {recommend} from '../public/routing.js'
import {canSpend} from '../server/jobs/autonomy.js'
import {run} from '../server/jobs/runner.js'
import {workflow} from '../server/jobs/workflow.js'
import {AgentHealth} from '../server/jobs/runner.js'
import {invocation} from '../providers/index.js'

test('사용자 지정 우선순위는 동점 시 균형 배정을 적용하고 한도 소진은 제외한다',()=>{
  const rows=[{name:'Claude',score:.6},{name:'Grok',score:.3},{name:'Codex',score:.7}]
  const sorted=priority(rows,'custom',{}, {},{Grok:5,Claude:3})
  assert.deepEqual(sorted.map(r=>r.name),['Grok','Codex','Claude'])
  assert.equal(canSpend({planRemaining:20},20),false)
  assert.equal(canSpend({planRemaining:21},20),true)
  assert.deepEqual(recommend(['Grok'],{},{Grok:{planRemaining:0}}),[])
})

test('교차 검토는 자동 개발에서만 적용하고 검토자는 읽기 전용으로 호출한다',async()=>{
  for(const [mode,crossReview,expected] of [['Auto',true,2],['Auto',false,1],['Review',false,2],['Grok',true,1]]){
    const job={mode,crossReview,prompt:'인증 변경',steps:[]}
    const calls=[]
    const result=await run(job,()=>{},['Grok','Claude'],async(name,prompt,dir,selection,options)=>{
      calls.push([name,options.chat])
      return {ok:true,text:'ok'}
    })
    assert.equal(result,'완료')
    assert.equal(calls.length,expected)
    if(expected===2)assert.deepEqual(calls[1],['Claude',true])
  }
  assert(!invocation('Claude',{chat:true}).join(' ').includes('Edit,Write'))
  assert(!invocation('Grok',{chat:true}).includes('--allow'))
})

test('대체 OFF이면 병렬 계획 단계의 실패도 다른 에이전트에게 넘기지 않는다',async()=>{
  const job={mode:'Parallel',prompt:'두 작업을 동시에',steps:[],fallback:false}
  const calls=[]
  const result=await workflow(job,()=>{},['Grok','Claude'],new AgentHealth(),undefined,'',async(name,prompt,dir,selection,options)=>{
    calls.push([name,options.chat])
    return {ok:false,limited:true,text:'limit'}
  })
  assert.equal(result,'중단')
  assert.deepEqual(calls,[['Grok',true]])
})

test('자동 전환 OFF는 검토 뒤 재검증과 후속 회차에서도 개발자만 유지한다',()=>{
  const job={mode:'Auto',fallback:false,steps:[{role:'개발',name:'Grok',status:'완료'},{role:'검토',name:'Claude',status:'완료'}]}
  const rows=[{name:'Claude'},{name:'Grok'}]
  assert.equal(followProvider(job,rows),'Grok')
  assert.equal(followProvider(job,rows.slice(0,1)),undefined)
  assert.equal(followProvider({...job,fallback:true},rows),'Claude')
})

const ranked=['Claude','Codex','Gemini','Grok'].map(name=>({name}))
const editors=[{role:'개발',name:'Claude',status:'완료'},{role:'검토',name:'Grok',status:'완료'}]
const permitAll=()=>true

test('첫 테스트 수리는 순위가 가장 높은 허용 대안으로 넘기고 기존 모델 상향을 유지한다',()=>{
  const job={mode:'Auto',prompt:'Fix the parser bug',steps:editors,validation:{ok:false,tests:{ran:true,ok:false}}}
  const assignment=repairAssignment(job,ranked,permitAll)
  assert.deepEqual(assignment,{name:'Codex',handoff:{from:'Claude',reason:'테스트 실패',repair:true}})
  assert.notEqual(plan(job,'Codex').model,plan({...job,validation:{ok:true}},'Codex').model)
  assert.equal(repairAssignment(job,ranked,name=>name!=='Codex').name,'Gemini')
  assert.deepEqual(repairAssignment(job,ranked.slice(0,1),permitAll),{name:'Claude'})
  assert.deepEqual(repairAssignment(job,ranked,name=>name==='Claude'),{name:'Claude'})
  assert.deepEqual(repairAssignment({...job,fallback:false},ranked,permitAll),{name:'Claude'})
  assert.deepEqual(repairAssignment(job,ranked,permitAll,{pass:1}),{name:'Claude'})
})

test('구문 오류만 있으면 작성자가 먼저 수정하고 검증이 또 실패하면 넘긴다',()=>{
  for(const tests of [undefined,{ran:false},{ran:true,ok:true}]){
    const validation={ok:false,syntaxOk:false,tests,summary:'구문 오류 (app.js)'}
    const job={mode:'Auto',steps:editors,validation}
    assert.deepEqual(repairAssignment(job,ranked,permitAll),{name:'Claude'})
    const assignment=repairAssignment(job,ranked,permitAll,{pass:1})
    assert.deepEqual(assignment,{name:'Codex',handoff:{from:'Claude',reason:'자동 검증 실패',repair:true,summary:'검증 요약\n구문 오류 (app.js)'}})
    assert.deepEqual(repairAssignment({...job,fallback:false},ranked,permitAll,{pass:1}),{name:'Claude'})
    const failedRetest={...job,validation:{syntaxOk:true,tests:{ran:true,ok:false}}}
    assert.equal(repairAssignment(failedRetest,ranked,permitAll,{pass:1,initialValidation:validation}).handoff.reason,'테스트 실패')
  }
})

test('구문 오류와 테스트 실패가 함께 있으면 첫 수리부터 넘긴다',()=>{
  const job={mode:'Auto',steps:editors,validation:{ok:false,syntaxOk:false,tests:{ran:true,ok:false}}}
  assert.deepEqual(repairAssignment(job,ranked,permitAll),{name:'Codex',handoff:{from:'Claude',reason:'테스트 실패',repair:true}})
})

test('검토 첫 수정은 개발자가 맡고 두 번째 수정만 요약과 함께 넘기며 이후 수리도 같은 AI를 유지한다',()=>{
  const job={mode:'Review',steps:[...editors],validation:{ok:false,syntaxOk:false}}
  const verdicts=[{status:'미충족',reason:'빈 입력 처리 누락'},{status:'충족',reason:'기존 출력 유지'}]
  const review={review:true,verdicts}
  // The author has the context for concrete findings, so the first fix stays with it.
  assert.deepEqual(repairAssignment(job,ranked,permitAll,review),{name:'Claude'})
  assert.deepEqual(repairAssignment(job,ranked,name=>name==='Claude',{...review,pass:1}),{name:'Claude'})
  assert.deepEqual(repairAssignment(job,ranked.slice(0,1),permitAll,{...review,pass:1}),{name:'Claude'})
  assert.deepEqual(repairAssignment({...job,fallback:false},ranked,permitAll,{...review,pass:1}),{name:'Claude'})
  const assignment=repairAssignment(job,ranked,permitAll,{...review,pass:1})
  assert.deepEqual(assignment,{name:'Codex',handoff:{from:'Claude',reason:'재검토 후 미충족',repair:true,summary:'검토 미충족 사유\n빈 입력 처리 누락'}})
  job.steps.push({...assignment,role:'수정',status:'완료'})
  assert.deepEqual(repairAssignment(job,ranked,permitAll),{name:'Codex'})
  assert.deepEqual(repairAssignment(job,ranked,permitAll,{pass:1}),{name:'Codex'})
  assert.deepEqual(repairAssignment(job,ranked,permitAll,{...review,pass:1}),{name:'Codex'})
  assert.equal(repairAssignment(job,ranked,name=>name!=='Codex'),undefined)
})

test('인계 요약은 1200자 안에서 테스트와 작성자 보고의 끝부분, 미충족 사유를 보존한다',()=>{
  const validation={ok:false,summary:'대체 검증 요약',tests:{ran:true,ok:false,output:'테스트 시작'+'x'.repeat(2000)+'테스트 끝'}}
  const steps=[{...editors[0],text:'작성자 보고 시작'+'y'.repeat(2000)+'작성자 보고 끝'},{...editors[1],text:'검토자 보고'}]
  const verdicts=[{status:'미충족',reason:'필수 항목 누락'+'z'.repeat(2000)}]
  const {handoff}=repairAssignment({mode:'Auto',steps,validation},ranked,permitAll,{verdicts})
  assert.ok(handoff.summary.length<=1200)
  for(const included of ['테스트 끝','필수 항목 누락','작성자 보고 끝'])assert.ok(handoff.summary.includes(included))
  for(const omitted of ['테스트 시작','작성자 보고 시작','검토자 보고','대체 검증 요약'])assert.ok(!handoff.summary.includes(omitted))
  const fallback=repairAssignment({mode:'Auto',steps:editors,validation:{...validation,tests:{ran:true,ok:false,output:'  '}}},ranked,permitAll)
  assert.equal(fallback.handoff.summary,'검증 요약\n대체 검증 요약')
})

test('runner는 요약이 있는 인계에만 요약 문맥을 추가한다',async()=>{
  const prompts=[]
  for(const summary of [undefined,'실패한 테스트 출력\nexpected 1, got 0']){
    const job={mode:'Codex',prompt:'파서 코드를 수정하세요',steps:[]}
    const handoff={from:'Claude',reason:'테스트 실패',repair:true}
    if(summary)handoff.summary=summary
    const status=await run(job,()=>{},['Codex'],async(name,prompt)=>{
      prompts.push(prompt)
      return {ok:true,text:'ok'}
    },new AgentHealth(),{context:'\n작업 문맥',handoff})
    assert.equal(status,'완료')
  }
  assert.match(prompts[0],/작업 문맥\n인계 사유 테스트 실패/)
  assert.doesNotMatch(prompts[0],/인계 요약/)
  assert.equal(prompts[1].replace('\n인계 요약\n실패한 테스트 출력\nexpected 1, got 0\n',''),prompts[0])
})

test('이어서 고치기는 마지막 수정 AI를 피하고 직접 지정과 유일한 후보는 유지한다',()=>{
  const job={mode:'Auto',continueFrom:'parent',prompt:'Fix the parser bug'}
  const parent={steps:[...editors,{role:'수정',name:'Codex',status:'완료'},
    {role:'재검토',name:'Grok',status:'완료'}]}
  assert.equal(continuationExclusion(job,parent,ranked),'Codex')
  assert.equal(continuationExclusion(job,parent,[{name:'Codex'}]),undefined)
  assert.equal(continuationExclusion({...job,mode:'Codex'},parent,ranked),undefined)
  assert.equal(continuationExclusion({...job,prompt:'Add an error page'},parent,ranked),undefined)
  assert.equal(continuationExclusion({...job,resolve:true},parent,ranked),undefined)
  assert.equal(continuationExclusion({...job,continueFrom:undefined},parent,ranked),undefined)
})

test('배정 목록은 중복을 제거하고 잘못된 키·이름을 거부한다',()=>{
  const excluded=['Codex','Grok','Codex']
  const rules=policy({excluded,extra:'ignored'})
  excluded.push('Gemini')
  assert.deepEqual(rules.excluded,['Codex','Grok'])
  assert(!Object.hasOwn(rules,'extra'))
  for(const name of ['toString','constructor','__proto__',null,123,{},['Codex']]){
    assert.throws(()=>policy({excluded:[name]}))
  }
})

test('Claude는 수정 작업에서만 샌드박스 안 명령 실행을 받는다', async () => {
  const {default:claude,SANDBOX}=await import('../providers/claude.js')
  const edit=claude.args(false), read=claude.args(true)
  assert.match(edit[edit.indexOf('--tools')+1],/(^|,)Bash(,|$)/)
  const sandbox=JSON.parse(edit[edit.indexOf('--settings')+1]).sandbox
  assert.deepEqual(sandbox,JSON.parse(SANDBOX).sandbox)
  assert.deepEqual([sandbox.enabled,sandbox.allowUnsandboxedCommands,sandbox.network.allowLocalBinding],[true,false,true])
  assert.equal(read[read.indexOf('--tools')+1],'Read,Glob,Grep')
  assert.ok(!read.includes('--settings'))
})

test('샌드박스 밖 명령 거부만 있으면 Claude 단계를 실패로 보지 않는다', async () => {
  const {default:claude}=await import('../providers/claude.js')
  const finish=denials=>{const state={};claude.consume(state,{type:'result',subtype:'success',result:'done',permission_denials:denials},()=>{});return state}
  const sandboxOnly=finish([{tool_name:'Bash',tool_input:{command:'npm install'}}])
  assert.deepEqual([sandboxOnly.failed,sandboxOnly.denied,sandboxOnly.sandboxRefused],[false,undefined,1])
  const other=finish([{tool_name:'Bash'},{tool_name:'WebFetch'}])
  assert.deepEqual([other.failed,other.denied],[true,true])
})

test('Gemini 읽기 전용 호출에는 터미널 대신 파일 도구를 쓰라는 안내가 붙는다',async()=>{
  const {default:gemini}=await import('../providers/gemini.js')
  assert.match(gemini.prompt('질문','/repo',{chat:true}),/^이 실행에서는 터미널 명령이 거부됩니다[^\n]*\n질문$/)
  assert.doesNotMatch(gemini.prompt('수정','/repo',{}),/터미널 명령이 거부/)
})
