import test from 'node:test'
import assert from 'node:assert/strict'
import {classify,learn,recommend,balance,skillMargin,peerScores,forecast as routingForecast,weeklyRoom} from './public/routing.js'
import {priority,decision} from './public/allocation.js'
import {translate} from './public/language.js'
import {canSpend,prioritize} from './autonomy.js'
import {plan,forecast,fixRequest} from './public/planner.js'

test('모델별 재작업률과 실패 이력을 학습해 품질 점수에 반영',()=>{
  const jobs=[
    {prompt:'버그 수정',steps:[
      {name:'Gemini',role:'개발',model:'gemini-4-neon',status:'실패',usage:{input:4000,output:500,usd:0.02}},
      {name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료',usage:{input:5000,output:600,usd:0.024}}
    ]},
    {prompt:'오류 디버깅',validation:{ok:false},steps:[
      {name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료',usage:{input:4500,output:500,usd:0.021}}
    ]},
    {prompt:'예외 처리 고쳐줘',steps:[
      {name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료',usage:{input:4000,output:500,usd:0.013}}
    ]},
    {prompt:'장애 수정',steps:[
      {name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료',usage:{input:4200,output:520,usd:0.014}}
    ]}
  ]
  const stats=learn(jobs)
  assert.equal(classify('버그 수정'),'debug')
  assert(stats.debug.Gemini.reworkRate>0.5)
  assert.equal(stats.debug.Codex.reworkRate,0)
  assert(stats.debug.Gemini.models['gemini-4-neon'].reworkRate>0.5)
  const ranked=recommend(['Gemini','Codex'],stats,{Gemini:{five:80},Codex:{five:80}},{prompt:'버그 수정'})
  assert.equal(ranked[0].name,'Codex')
  assert(ranked[0].quality>ranked[1].quality)
})

test('실패 및 검증 실패 후 상위 모델과 추론 강도로 자동 에스컬레이션',()=>{
  const simple={prompt:'문구 수정'}
  assert.deepEqual(plan(simple,'Codex'),{model:'gpt-6.1-terra',effort:'low'})

  const afterOneFail={
    prompt:'문구 수정',
    steps:[{name:'Codex',role:'개발',model:'gpt-6.1-terra',effort:'low',status:'실패'}]
  }
  assert.deepEqual(plan(afterOneFail,'Codex'),{model:'gpt-6.2-sol',effort:'medium'})

  const afterTwoFails={
    prompt:'문구 수정',
    steps:[
      {name:'Codex',role:'개발',model:'gpt-6.1-terra',effort:'low',status:'실패'},
      {name:'Codex',role:'개발',model:'gpt-6.2-sol',effort:'medium',status:'검증 실패'}
    ]
  }
  assert.deepEqual(plan(afterTwoFails,'Codex'),{model:'gpt-6.3-astra',effort:'high'})

  const afterThreeFails={
    prompt:'문구 수정',
    steps:[
      {name:'Codex',role:'개발',model:'gpt-6.1-terra',effort:'low',status:'실패'},
      {name:'Codex',role:'개발',model:'gpt-6.2-sol',effort:'medium',status:'실패'},
      {name:'Codex',role:'개발',model:'gpt-6.3-astra',effort:'high',status:'실패'}
    ]
  }
  assert.deepEqual(plan(afterThreeFails,'Codex'),{model:'gpt-6.3-astra',effort:'xhigh'})

  const afterValidationFail={prompt:'일반 개발',validation:{ok:false}}
  assert.deepEqual(plan(afterValidationFail,'Codex'),{model:'gpt-6.3-astra',effort:'high'})

  const badStats=learn([
    {prompt:'문구 수정',steps:[{name:'Codex',role:'개발',model:'gpt-6.1-terra',status:'실패'}]},
    {prompt:'오타 수정',steps:[{name:'Codex',role:'개발',model:'gpt-6.1-terra',status:'실패'}]}
  ])
  assert.deepEqual(plan(simple,'Codex',false,{stats:badStats}),{model:'gpt-6.2-sol',effort:'medium'})
})

test('balance는 품질과 잔여량이 비슷할 때 기본 LLM에 가중치를 주고 평판·잔여량이 낮으면 다른 CLI를 우선한다',()=>{
  const equalQuota={Codex:{five:80,week:80},Gemini:{five:80,week:80}}
  const job={prompt:'일반 개발'}
  const rows=recommend(['Codex','Gemini'],{},equalQuota,job)
  assert.equal(rows[0].name,'Codex')
  const snapshot=rows.map(r=>({...r}))

  // 품질·잔여량이 비슷하면 기본 LLM(Gemini)이 가중치를 받아 우선 선택된다
  const boosted=balance(rows,job,equalQuota,'Gemini',[])
  assert.equal(boosted[0].name,'Gemini')
  assert.equal(boosted[0].preferredDefault,true)
  assert(boosted[0].defaultBoost>0)
  assert.deepEqual(rows,snapshot)

  // 기본 LLM의 평가가 낮으면 가중치를 주지 않고 다른 모델이 선택된다
  const badMainStats=learn([
    {prompt:'일반 개발',steps:[{name:'Gemini',role:'개발',status:'완료',rating:-1}]},
    {prompt:'기능 구현',steps:[{name:'Gemini',role:'개발',status:'실패',rating:-1}]},
    {prompt:'일반 개발',steps:[{name:'Codex',role:'개발',status:'완료',rating:1}]}
  ])
  const ratedRows=recommend(['Codex','Gemini'],badMainStats,equalQuota,job)
  const ratedBalanced=balance(ratedRows,job,equalQuota,'Gemini',[])
  assert.equal(ratedBalanced[0].name,'Codex')
  assert.equal(ratedBalanced.find(r=>r.name==='Gemini').preferredDefault,false)
  assert.equal(ratedBalanced.find(r=>r.name==='Gemini').defaultBoost,0)

  // 기본 LLM의 잔여 한도가 부족하면 가중치 없이 보호하고 여유 있는 CLI를 우선한다
  const lowMainQuota={Codex:{five:6,week:62},Gemini:{five:98,week:83}}
  const lowRows=recommend(['Codex','Gemini'],{},lowMainQuota,job)
  const lowBalanced=balance(lowRows,job,lowMainQuota,'Codex',[])
  assert.equal(lowBalanced[0].name,'Gemini')
  assert.equal(lowBalanced.find(r=>r.name==='Codex').preferredDefault,false)
  assert.equal(lowBalanced.find(r=>r.name==='Codex').protected,true)

  // 기본 LLM 잔여 한도가 중간 구간(25%)이면 가중치가 줄어 여유 많은 CLI가 우선한다
  const midMainQuota={Codex:{five:25,week:80},Gemini:{five:90,week:90}}
  const midRows=recommend(['Codex','Gemini'],{},midMainQuota,job)
  const midBalanced=balance(midRows,job,midMainQuota,'Codex',[])
  assert.equal(midBalanced[0].name,'Gemini')
  assert(midBalanced.find(r=>r.name==='Codex').defaultBoost>0&&midBalanced.find(r=>r.name==='Codex').defaultBoost<0.09)
})

test('balance는 사용자 선호와 명확한 품질 우위를 보존',()=>{
  const quota={Codex:{five:80,week:80},Gemini:{five:80,week:80}}
  const job={prompt:'화면 레이아웃 수정'}
  const prefRows=recommend(['Codex','Gemini'],{},quota,job,{ui:'Codex'})
  const prefBalanced=balance(prefRows,job,quota,'Codex',[])
  assert.equal(prefBalanced[0].name,'Codex')
  assert.equal(prefBalanced[0].protected,false)

  const stats=learn([
    {prompt:'버그 수정',steps:[{name:'Codex',role:'개발',status:'완료',rating:1}]},
    {prompt:'오류 수정',steps:[{name:'Codex',role:'개발',status:'완료',rating:1}]},
    {prompt:'장애 수정',steps:[{name:'Gemini',role:'개발',status:'실패',rating:-1}]}
  ])
  const capRows=recommend(['Codex','Gemini'],stats,quota,{prompt:'버그 수정'})
  const capBalanced=balance(capRows,{prompt:'버그 수정'},quota,'Codex',[])
  assert.equal(capBalanced[0].name,'Codex')
  assert.equal(capBalanced[0].protected,false)
})

test('balance는 5시간·주간 두 윈도우와 리셋 헤드룸, 실행 부하를 모두 반영',()=>{
  const now=Date.UTC(2026,11,13,12,0,0)
  const baseRows=recommend(['Codex','Gemini'],{},{Codex:{five:50,week:50},Gemini:{five:50,week:50}},{prompt:'일반 개발'})

  const twoWindowQuota={
    Codex:{five:50,week:50},
    Gemini:{five:50,week:95}
  }
  const winBalanced=balance(baseRows,{prompt:'일반 개발',now},twoWindowQuota,null,[])
  assert.equal(winBalanced[0].name,'Gemini')

  const resetQuota={
    Codex:{five:40,week:80,fiveResetAt:now+4.5*3600*1000},
    Gemini:{five:40,week:80,fiveResetAt:now+15*60*1000}
  }
  const resetBalanced=balance(baseRows,{prompt:'일반 개발',now},resetQuota,null,[])
  assert.equal(resetBalanced[0].name,'Gemini')
  assert(resetBalanced[0].headroom>resetBalanced[1].headroom)

  const busyJobs=[
    {status:'실행 중',steps:[{name:'Codex',role:'개발',status:'실행 중'}]},
    {status:'실행 중',steps:[{name:'Codex',role:'개발',status:'실행 중'}]}
  ]
  const loadBalanced=balance(baseRows,{prompt:'일반 개발',now},{Codex:{five:80,week:80},Gemini:{five:80,week:80}},null,busyJobs)
  assert.equal(loadBalanced[0].name,'Gemini')
  assert(loadBalanced.find(r=>r.name==='Codex').load>0)
})

const NOW=Date.UTC(2026,11,13,12,0,0),HOUR=3600*1000
const five=(pct,hours)=>({five:pct,fiveResetAt:NOW+hours*HOUR})
const week=(pct,hours)=>({week:pct,weekResetAt:NOW+hours*HOUR})
const plain={prompt:'일반 개발',now:NOW}
// Codex leads by `gap` in skill, while Gemini holds quota that is about to expire.
const contest=(gap,job={},quota={Codex:five(90,4.5),Gemini:five(60,1)},jobs=[])=>
  balance([{name:'Codex',quality:.4,score:.4},{name:'Gemini',quality:.4-gap,score:.4-gap}],{...plain,...job},quota,null,jobs)
const rowOf=(rows,name)=>rows.find(r=>r.name===name)

test('실력이 비슷하면 곧 초기화되어 버려질 5시간·주간 한도를 먼저 쓴다',()=>{
  for(const quota of [
    {Codex:five(90,4.5),Gemini:five(60,1)},
    {Codex:week(90,120),Gemini:week(50,6)},
    {Codex:{...five(90,4.5),...week(90,120)},Gemini:{...five(60,4.5),...week(50,6)}}
  ]){
    const rows=recommend(['Codex','Gemini'],{},quota,plain)
    assert.equal(rows[0].name,'Codex')
    const ranked=balance(rows,plain,quota)
    assert.equal(ranked[0].name,'Gemini')
    assert(ranked[0].spare>.25)
  }
  // A 30-point quota gap plus the default AI boost does not cancel it.
  const quota={Codex:five(90,4.5),Gemini:five(60,1)}
  assert.equal(balance(recommend(['Codex','Gemini'],{},quota,plain),plain,quota,'Codex')[0].name,'Gemini')
  // A reset time in the past is a stale reading, and an unknown one proves nothing.
  for(const stale of [five(60,-1),{five:60}])assert.equal(rowOf(contest(0,{},{Codex:five(90,4.5),Gemini:stale}),'Gemini').spare,0)
})

test('여러 AI의 한도가 곧 초기화되면 더 많이 버려질 쪽을 앞세운다',()=>{
  // Both would lose quota at the next reset; the bonus must not flatten them to the same maximum.
  const quota={Codex:five(79,1.6),Gemini:five(80,.6)}
  const ranked=balance([{name:'Codex',quality:.5,score:.5},{name:'Gemini',quality:.5,score:.5}],plain,quota)
  assert(rowOf(ranked,'Gemini').spare>rowOf(ranked,'Codex').spare)
  assert(rowOf(ranked,'Codex').spare>.2)
})

test('주간 한도가 빠듯하면 곧 초기화될 5시간 한도를 덜 우선한다',()=>{
  // Same five-hour leftovers; Gemini is behind on its week (20% left with most of the week to go).
  const quota={Codex:{...five(60,1),...week(80,120)},Gemini:{...five(60,1),...week(20,120)}}
  const ranked=balance([{name:'Codex',quality:.5,score:.5},{name:'Gemini',quality:.5,score:.5}],plain,quota)
  assert(rowOf(ranked,'Codex').spare>rowOf(ranked,'Gemini').spare+.1)
  assert.equal(weeklyRoom({pct:80,resetMs:120*HOUR}),1)
  assert(weeklyRoom({pct:20,resetMs:120*HOUR})<.3)
  assert.equal(weeklyRoom({}),1)
})

test('Grok의 기간 한도는 주간 창으로 읽어 초기화 여유를 반영한다',()=>{
  const quota={Codex:week(90,120),Grok:{planRemaining:50,planResetAt:NOW+6*HOUR}}
  const ranked=balance(recommend(['Codex','Grok'],{},quota,plain),plain,quota)
  assert.equal(ranked[0].name,'Grok')
  assert.equal(ranked[0].remaining,50)
  const asWeek=balance(recommend(['Grok'],{},quota,plain),plain,{Grok:week(50,6)})[0]
  assert.equal(ranked[0].spare,asWeek.spare)
  assert.deepEqual(balance([{name:'Grok',score:1}],plain,{Grok:{planRemaining:0}}),[])
})

test('실력 차이가 허용 범위를 넘으면 초기화 여유 가산을 받지 않는다',()=>{
  const near=contest(.08),far=contest(.12)
  assert.equal(near[0].name,'Gemini')
  assert.equal(far[0].name,'Codex')
  assert.equal(rowOf(far,'Gemini').spare,0)
  assert.equal(rowOf(far,'Gemini').score,rowOf(far,'Gemini').baseScore)
})

test('허용 범위는 단순·절약일수록 넓고 위험·성능 우선일수록 좁다',()=>{
  const margin=(prompt,strategy)=>skillMargin({prompt,strategy})
  assert(margin('문구 수정')>margin('일반 개발')&&margin('일반 개발')>margin('결제 모듈 수정'))
  assert.equal(margin('동시성 구조 개선'),margin('로그인 권한 처리 변경'))
  assert.equal(skillMargin({prompt:'일반 개발',risky:true}),margin('결제 모듈 수정'))
  for(const prompt of ['문구 수정','일반 개발','결제 모듈 수정']){
    assert(margin(prompt,'economy')>margin(prompt,'balanced')&&margin(prompt,'balanced')>margin(prompt,'quality'),prompt)
    // A category preference is worth .19 and must survive every margin.
    assert(margin(prompt,'economy')<.19)
  }
  const first=(gap,job)=>contest(gap,job)[0].name
  assert.deepEqual([first(.08,{strategy:'balanced'}),first(.08,{strategy:'quality'})],['Gemini','Codex'])
  assert.deepEqual([first(.12,{strategy:'balanced'}),first(.12,{strategy:'economy'}),first(.12,{prompt:'문구 수정'})],['Codex','Gemini','Gemini'])
  assert.equal(first(.08,{prompt:'결제 모듈 수정'}),'Codex')
})

test('최소 잔여 한도·한도 소진·실행 부하·모델 지정은 초기화 여유보다 우선한다',()=>{
  const quota={Codex:five(90,4.5),Gemini:five(60,1)}
  const floored=contest(0,{floor:70})
  assert.equal(rowOf(floored,'Gemini').spare,0)
  assert.deepEqual(prioritize(floored,{floor:70},quota).map(r=>r.name),['Codex'])
  // An AI below the floor must not raise the bar for the rest.
  const barred=balance([{name:'Codex',quality:.9,score:.9},{name:'Gemini',quality:.4,score:.4}],{...plain,floor:50},{Codex:five(40,4),Gemini:five(60,1)})
  assert(rowOf(barred,'Gemini').spare>0)

  const drained={Codex:{five:90,week:90},Gemini:{...five(60,1),...week(8,72)}}
  assert.equal(balance(recommend(['Codex','Gemini'],{},drained,plain),plain,drained)[0].name,'Codex')
  assert.deepEqual(contest(0,{},{Codex:five(90,4.5),Gemini:{...five(60,1),week:0}}).map(r=>r.name),['Codex'])

  const busy=Array(3).fill({status:'실행 중',steps:[{name:'Gemini',role:'개발',status:'실행 중'}]})
  assert.equal(contest(0,{},quota,busy)[0].name,'Codex')
  const pinned=contest(0,{model:'gpt-6.2-sol'})
  assert.equal(pinned[0].name,'Codex')
  assert.equal(rowOf(pinned,'Gemini').spare,0)
})

test('AI별 보존 한도(reserve)는 곧 초기화될 한도보다 우선한다',()=>{
  // Same order as route() in server.js: reserved AIs leave the pool before balance runs.
  const assign=(names,quota,reserve,strategy='balanced')=>{
    const job={...plain,strategy}
    const pool=names.filter(n=>!reserve[n]||canSpend(quota[n],reserve[n]))
    return prioritize(balance(recommend(pool,{},quota,job),job,quota),job,quota,reserve)
  }
  const order=rows=>rows.map(r=>r.name)
  const quota={Codex:five(90,4.5),Gemini:five(60,1)}
  assert.equal(assign(['Codex','Gemini'],quota,{})[0].name,'Gemini')
  assert.equal(assign(['Codex','Gemini'],quota,{Gemini:59})[0].name,'Gemini')
  assert.deepEqual(order(assign(['Codex','Gemini'],quota,{Gemini:60})),['Codex'])

  const grok={Codex:week(90,120),Grok:{planRemaining:50,planResetAt:NOW+6*HOUR}}
  assert.equal(assign(['Codex','Grok'],grok,{Grok:49})[0].name,'Grok')
  assert.deepEqual(order(assign(['Codex','Grok'],grok,{Grok:50})),['Codex'])

  // The quota strategy compares what is left above the reserve, whatever is about to reset.
  const close={Codex:five(50,4.5),Gemini:five(60,1)}
  assert.equal(assign(['Codex','Gemini'],close,{},'quota')[0].name,'Gemini')
  const kept=assign(['Codex','Gemini'],close,{Gemini:30},'quota')
  assert.deepEqual(order(kept),['Codex','Gemini'])
  assert(rowOf(kept,'Gemini').spare>0)
  assert(kept.every(r=>!r.resetsSoon))
})

test('초기화 여유로 순위가 바뀐 때만 배정 이유에 남기고 영어로도 표시한다',()=>{
  const quota={Codex:five(90,4.5),Gemini:five(60,1)}
  const moved=priority(contest(.05),'balanced',quota)
  assert.equal(moved[0].name,'Gemini')
  assert(moved[0].reason.endsWith(' · 곧 초기화 · 한도 여유'))
  assert(!moved[1].reason.includes('곧 초기화'))
  const chosen=decision(moved,false)
  assert.equal(chosen.resetsSoon,true)
  assert.equal(chosen.reason,moved[0].reason)
  assert.equal(translate('곧 초기화 · 한도 여유'),'Resets soon · quota to spare')
  assert(translate(chosen.reason).endsWith(' · Resets soon · quota to spare'))

  // Gemini would have come first anyway.
  const ahead=decision(priority(contest(-.05),'balanced',quota),false)
  assert.equal(ahead.name,'Gemini')
  assert.equal(ahead.resetsSoon,undefined)
  assert(!ahead.reason.includes('곧 초기화'))
})

test('forecast는 사전 예상 토큰과 비용을 산출하고 관측 이력을 반영',()=>{
  assert.equal(forecast,routingForecast)

  const simpleEst=forecast({prompt:'문구 수정',mode:'Codex'},[])
  const complexEst=forecast({prompt:'보안 인증 아키텍처 마이그레이션',mode:'Codex'},[])
  assert(Number.isInteger(simpleEst.tokens)&&simpleEst.tokens>0)
  assert(typeof simpleEst.usd==='number'&&simpleEst.usd>0)
  assert(complexEst.tokens>simpleEst.tokens)
  assert(complexEst.usd>simpleEst.usd)

  const history=Array.from({length:4},()=>({
    prompt:'화면 스타일 변경',
    category:'ui',
    steps:[{name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료',usage:{input:40000,output:4000,usd:0.08}}]
  }))
  const baseUi=forecast({prompt:'반응형 화면 개선',mode:'Codex'},[])
  const learnedUi=forecast({prompt:'반응형 화면 개선',mode:'Codex'},history)
  assert(learnedUi.samples===4)
  assert(learnedUi.tokens>baseUi.tokens)
  assert(Math.abs(learnedUi.tokens-44000)<Math.abs(baseUi.tokens-44000))
  assert(learnedUi.usd>baseUi.usd)

  const claudeHistory=[
    {prompt:'API 설계',category:'architecture',steps:[{name:'Claude',role:'개발',status:'완료',usage:{input:20000,output:2500,usd:0.42}}]}
  ]
  const claudeEst=forecast({prompt:'시스템 구조 설계',mode:'Claude'},claudeHistory)
  assert(claudeEst.tokens>0)
  assert.equal(claudeEst.usd,0.42)

  const grokEst=forecast({prompt:'요약',mode:'Grok'},[])
  assert(grokEst.tokens>0)
  assert.equal(grokEst.usd,null)
})

test('단순 대화와 설명은 권한 거부 후에도 저비용으로 처리하고 직접 선택과 검증 실패는 구분한다',async()=>{
  const {run,AgentHealth}=await import('./runner.js')
  for(const prompt of ['넌 뭘 할 수 있니','프로젝트의 구조와 주요 실행 흐름을 설명해 줘.','뭐가 대기야?']){
    const job={prompt,mode:'Auto',steps:[]}
    const status=await run(job,()=>{},['Gemini','Codex'],async(name,text,dir,selection,opts)=>{
      assert.equal(selection.effort,'low')
      assert(opts.chat)
      assert.equal(opts.explain,prompt.includes('설명'))
      assert.equal(job.steps.at(-1).role,opts.explain?'설명':'대화')
      assert(!text.includes('기존 변경을 먼저 확인'))
      return name==='Gemini'?{ok:false,denied:true,text:'권한 거부'}:{ok:true,text:'ok'}
    },new AgentHealth(),{retry:true})
    assert.equal(status,'완료')
    assert.equal(job.steps[1].model,'gpt-6.1-terra')
  }
  assert.equal(plan({prompt:'일반 개발',steps:[{status:'실패',denied:true}]},'Codex').effort,'medium')
  assert.equal(plan({prompt:'안녕',effort:'xhigh'},'Codex').effort,'xhigh')
  assert.equal(plan({prompt:'보안 인증 설계를 설명해 줘'},'Codex').effort,'high')
})

test('후속 질문은 같은 프로젝트와 접속 범위에서 직전 완료 답변만 참조한다',async()=>{
  const {recentDialogue,run}=await import('./runner.js')
  const job={id:'new',date:20,remote:true,projectId:'a',session:'one',prompt:'그래서?',resuming:true,mode:'Auto',steps:[]}
  const prior={...job,date:10,id:'old',prompt:'처음',status:'완료',steps:[{text:'정상 답변',status:'완료'}]}
  const context=recentDialogue(job,[{...prior,remote:false,prompt:'비공개'},{...prior,projectId:'b',prompt:'다른 프로젝트'},{...prior,session:'two',prompt:'별도 대화'},prior])
  assert.match(context,/정상 답변/)
  assert.doesNotMatch(context,/비공개|다른 프로젝트|별도 대화/)
  await run(job,()=>{},['Gemini'],async(n,text,d,selection,opts)=>{
    assert(opts.chat)
    assert.equal(selection.effort,'low')
    assert.match(text,/정상 답변/)
    return {ok:true,text:'ok'}
  },undefined,{context})
  assert.equal(job.steps[0].role,'대화')
})
test('보존선 아래의 예비 도구는 명시한 하한을 초과하고 일반 후보 실패 시에만 한 번 호출한다',async()=>{
  const {recoveryCandidates}=await import('./public/routing.js')
  const {run}=await import('./runner.js')
  const pick=(five,week,floor,paused={})=>recoveryCandidates(['Codex'],{Codex:{five,week}},{Codex:30},{Codex:floor},paused)
  assert.deepEqual(pick(25,65,10),['Codex'])
  for(const args of [[25,65,undefined],[25,10,10],[10,65,10],[31,65,10],[25,undefined,10],[25,65,10,{Codex:true}]]){
    assert.deepEqual(pick(...args),[])
  }
  for(const [mode,ok,expected] of [['Auto',false,2],['Auto',true,1],['Gemini',false,1]]){
    const job={mode,steps:[],prompt:'그래서?'}
    let calls=0
    await run(job,()=>{},['Gemini'],async name=>({ok:ok||name==='Codex',denied:!ok&&name==='Gemini',text:'result'}),undefined,{retry:true,recover:async()=>{calls++;return 'Codex'}})
    assert.equal(calls,expected-1)
    assert.equal(job.steps.length,expected)
  }
})

test('대화 모드에서 기본 LLM이 한도 도달일 때만 사용 가능한 다른 CLI로 대체한다',async()=>{
  const {run,AgentHealth}=await import('./runner.js')
  const limitedJob={chat:true,mode:'Codex',prompt:'안녕',steps:[]}
  const calls=[]
  const status=await run(limitedJob,()=>{},['Codex','Gemini'],async(name,text,dir,selection,opts)=>{
    calls.push({name,chat:opts.chat})
    return name==='Codex'?{ok:false,limited:true,text:'usage limit'}:{ok:true,text:'안녕하세요'}
  },new AgentHealth(),{fallbackOnLimit:true})
  assert.equal(status,'완료')
  assert.deepEqual(calls,[{name:'Codex',chat:true},{name:'Gemini',chat:true}])
  assert.equal(limitedJob.steps[0].status,'한도 도달')
  assert.equal(limitedJob.steps[1].role,'대화')
  assert.equal(limitedJob.steps[1].status,'완료')

  // 일반 실패에서는 임의로 다른 CLI로 전환하지 않는다
  const failJob={chat:true,mode:'Codex',prompt:'안녕',steps:[]}
  const failCalls=[]
  const failStatus=await run(failJob,()=>{},['Codex','Gemini'],async name=>{
    failCalls.push(name)
    return {ok:false,limited:false,text:'network error'}
  },new AgentHealth(),{fallbackOnLimit:true})
  assert.equal(failStatus,'중단')
  assert.deepEqual(failCalls,['Codex'])
})

test('환경 문제는 모델 실력에서 제외하고 실제 실패는 남긴다',()=>{
  const fail=text=>({prompt:'버그 수정',steps:[{name:'Gemini',role:'개발',status:'실패',text}]})
  for(const text of ['CLI가 파일 읽기 권한을 거부했습니다.','CLI가 요청한 작업 1건을 거부했습니다.','Failed to authenticate: OAuth session expired',
    "error: unexpected argument '--json' found",'getaddrinfo ENOTFOUND api.example.com'])assert.deepEqual(learn([fail(text)]),{},text)
  assert.equal(learn([fail('요구사항을 구현하지 못했습니다.')]).debug.Gemini.reworkRate,1)
  // A completed answer that merely mentions a network error is still a success.
  assert.equal(learn([{prompt:'버그 수정',steps:[{name:'Codex',role:'개발',status:'완료',text:'network error 처리 추가'}]}]).debug.Codex.n,1)
})

test('논의는 실적이 아닌 상호 평가로만 반영하고 참여만으로는 이득이 없다',()=>{
  const council=(scores,category='debug')=>({mode:'Discuss',category,prompt:'x',steps:[
    ...Object.keys(scores).map(name=>({name,role:'의견',status:'완료'})),
    ...Object.entries(scores).map(([name,s])=>({name,role:'반박·보완',status:'완료',scores:s})),
    {name:'Claude',role:'합의',status:'완료'}]})
  const even=learn([council({Claude:{Gemini:4},Gemini:{Claude:4}})]).debug
  assert.deepEqual([even.Claude.n,even.Claude.opinion,even.Gemini.opinion],[0,0,0])
  // Grok rates everyone low, but relative order is what counts.
  const s=learn([council({Claude:{Gemini:3,Grok:2},Gemini:{Claude:5,Grok:3},Grok:{Claude:2,Gemini:1}})])
  assert(s.debug.Claude.opinion>s.debug.Gemini.opinion&&s.debug.Gemini.opinion>s.debug.Grok.opinion)
  const rows=recommend(['Grok','Gemini','Claude'],s,{},{category:'debug',prompt:'x'})
  assert(rows.find(r=>r.name==='Claude').quality>rows.find(r=>r.name==='Grok').quality)
  // Self-ratings and a single ballot carry no comparison.
  assert.deepEqual(learn([council({Claude:{Claude:5,Gemini:1}})]),{})
})

test('상호 평가 줄을 읽어 본문에서 제거하고 잘못된 점수는 남긴다',()=>{
  const r=peerScores('반박 내용\n[평가] gemini: 4\n- **[평가]** Claude: 5/5\n[평가] Grok: 9\n[평가] 없는이름: 3',['Claude','Gemini','Grok'],'Claude')
  assert.deepEqual(r.scores,{Gemini:4})
  assert.equal(r.text,'반박 내용\n[평가] Grok: 9')
})

test('수동 평가가 없으면 반영 결과를 쓰고 터미널 보고는 절반만 센다',()=>{
  const job=extra=>({prompt:'버그 수정',steps:[{name:'Codex',role:'개발',status:'완료'}],...extra})
  const bucket=extra=>learn([job(extra)]).debug.Codex
  const tested={ok:true,tests:{ran:true,ok:true}}
  assert.deepEqual([bucket({applied:1,validation:tested}).signal,bucket({applied:1}).signal,bucket({validation:tested}).signal],[.5,.25,.25])
  assert.equal(bucket({undone:1}).signal,-.5)
  assert.equal(bucket({validation:{ok:true}}).signal,0)
  assert.equal(learn([{...job({applied:1}),steps:[{name:'Codex',role:'개발',status:'완료',rating:-1}]}]).debug.Codex.signal,-1)
  assert.equal(bucket({synced:true,validation:{ok:true}}).weightSum,.5)
  assert.equal(bucket({synced:true,validation:{ok:false}}).reworkRate,1)
})

const tested={ok:true,tests:{ran:true,ok:true}}
const applied=extra=>({id:'parent',prompt:'버그 수정',applied:1,validation:tested,steps:[
  {name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료'},{name:'Claude',role:'검토',status:'완료'}],...extra})

test('수정 요청과 기능 추가·모양 변경 요청을 구분한다',()=>{
  for(const prompt of ['버튼이 안 된다','결과가 틀렸다. 다시 계산해 줘','추가한 버튼이 안 돼','오류가 나. 빈 값 검사를 추가해 줘',
    '버그 고치고 테스트도 추가해 줘','오류 수정','다시 해 줘','저장이 되지 않아요','It is still broken','This is wrong, fix it and add a test',
    "The menu doesn't open",'Fix the header'])assert.equal(fixRequest(prompt),true,prompt)
  for(const prompt of ['검색 기능을 추가해 줘','오류 메시지 화면을 추가해 줘','오류나 경고를 표시하는 기능을 추가해 줘','오류가 나면 알림을 보내는 기능을 추가해 줘',
    '다시 시도 버튼을 만들어 줘','원본을 건드리면 안 돼. 필터를 추가해 줘','버튼 색을 파란색으로 바꿔 줘','왜 틀렸는지 설명해 줘',
    'Add a toast when it fails','Add an error page','Use a fixed header','Thanks for the fix, now add search','',undefined])assert.equal(fixRequest(prompt),false,String(prompt))
})

test('수정을 요청한 이어가기만 앞 작업의 마지막 개발 단계를 재작업으로 센다',()=>{
  const child=extra=>({id:'child',parentId:'parent',prompt:'버튼이 안 돼. 고쳐 줘',steps:[{name:'Gemini',role:'개발',status:'완료'}],...extra})
  const codex=extra=>learn([child(extra),applied()]).debug.Codex
  const summary=bucket=>[bucket.reworkRate,bucket.signal]
  for(const extra of [{},{parentId:undefined,continueFrom:'parent'},{prompt:'The total is wrong, fix it'},{prompt:'고마워',turns:['여전히 오류가 나']}]){
    const bucket=codex(extra)
    assert.deepEqual(summary(bucket),[1,-.25],JSON.stringify(extra))
    assert.deepEqual(summary(bucket.models['gpt-6.2-sol']),[1,-.25])
  }
  for(const extra of [{prompt:'검색 기능을 추가해 줘'},{prompt:'충돌 오류를 고쳐 줘',resolve:true},{status:'거절'},{status:'취소됨'},{parentId:'other'}])
    assert.deepEqual(summary(codex(extra)),[0,.5],JSON.stringify(extra))

  // Only the final development step is blamed, not the review or an earlier attempt by another AI.
  const steps=[{name:'Codex',role:'개발',status:'완료'},{name:'Claude',role:'검토',status:'완료'},{name:'Grok',role:'수정',status:'완료'}]
  const stats=learn([child(),applied({steps})])
  assert.deepEqual([stats.debug.Codex.reworkRate,stats.review.Claude.reworkRate,stats.debug.Grok.reworkRate],[0,0,1])
})

test('외부 채점은 담당 AI와 모델 통계에 반영되고 추론한 신호보다 우선한다',()=>{
  const grade=(result,extra,later=[])=>learn([...later,applied({grade:{result,source:'bridge',note:'비공개 메모',at:1},...extra})])
  const summary=b=>[b.n,b.pass,b.reworkRate,b.signal]
  const failed=grade('fail')
  for(const bucket of [failed.debug.Codex,failed.debug.Codex.models['gpt-6.2-sol']])assert.deepEqual(summary(bucket),[1,0,1,-.5])
  assert.equal(failed.review.Claude.reworkRate,0)
  assert.doesNotMatch(JSON.stringify(failed),/비공개|버그 수정/)

  const fix={id:'child',parentId:'parent',prompt:'다시 고쳐 줘',steps:[]}
  for(const [extra,later] of [[{}],[{validation:{ok:false}}],[{applied:undefined,undone:1}],[{},[fix]]]){
    const {Codex}=grade('pass',extra,later).debug
    for(const bucket of [Codex,Codex.models['gpt-6.2-sol']])assert.deepEqual(summary(bucket),[1,1,0,.5])
  }
  // One failure is counted once, even when the checks failed as well.
  const twice=grade('fail',{validation:{ok:false},steps:[{name:'Grok',role:'개발',status:'완료'},{name:'Codex',role:'개발',status:'완료'}]}).debug
  assert.deepEqual([twice.Grok.pass>0,twice.Grok.reworkRate,twice.Codex.pass],[true,0,0])
  // Unknown values are ignored, and the sample limit stays at 30.
  assert.equal(grade('maybe').debug.Codex.signal,.5)
  assert.equal(learn(Array(40).fill(applied({grade:{result:'fail'}}))).debug.Codex.n,30)
})

test('learn은 이미 저장된 읽기 전용 작업의 noPatch를 실패로 세지 않고 부분 수정 요청은 실패로 유지한다',()=>{
  const readOnlyStats=learn([
    {prompt:'읽기 전용, 파일 수정·셸 금지. 버그 원인을 평가해 줘',noPatch:true,steps:[{name:'Claude',role:'개발',status:'완료'}]}
  ])
  assert.equal(readOnlyStats.debug.Claude.reworkRate,0)

  const partialEditStats=learn([
    {prompt:'README를 수정하고 다른 파일은 수정하지 마',noPatch:true,steps:[{name:'Claude',role:'개발',status:'완료'}]}
  ])
  assert.equal(partialEditStats.docs.Claude.reworkRate,1)
})
