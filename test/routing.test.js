import test from 'node:test'
import assert from 'node:assert/strict'
import {reactionView,reactionTarget,reactionInstruction,parseReaction,resolveReaction,classify,learn,devTiers,recommend,balance,skillMargin,peerScores,forecast as routingForecast,weeklyRoom,windowEffectiveReserve,effectiveReserve,reserveAllows,recoveryCandidates} from '../public/routing.js'
import {priority,decision,SHARE_REASON,TIER_REASON,REVIEW_ROLE_REASON} from '../public/allocation.js'
import {translate} from '../public/language.js'
import {canSpend,prioritize,effectiveReserve as autonomyEffectiveReserve,reserveAllows as autonomyReserveAllows} from '../server/jobs/autonomy.js'
import {plan,forecast,fixRequest,followUpKind} from '../public/planner.js'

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

test('배정용 토큰은 AI와 모델 모두 캐시 읽기만 빼고 출력은 보존한다',()=>{
  const job=usage=>({category:'debug',steps:[{name:'Codex',model:'gpt-6.2-sol',role:'개발',status:'완료',usage}]})
  const stats=learn([job({input:1000,cached:900,write:50,output:20}),job({input:40,cached:60,output:10})])
  const ai=stats.debug.Codex
  for(const bucket of [ai,ai.models['gpt-6.2-sol']])assert.deepEqual([bucket.tokens,bucket.measured],[130,2])
  assert.equal(recommend(['Codex'],stats,{},{category:'debug'})[0].tokens,65)

  const tokens=extra=>learn([job({input:100,output:20,...extra})]).debug.Codex.tokens
  assert.equal(tokens({}),120)
  for(const cached of [null,-1,NaN,Infinity,'90',1.5,Number.MAX_SAFE_INTEGER+1]){
    assert.equal(tokens({cached}),120,String(cached))
  }
  assert.equal(tokens({cached:200,output:-1}),0)
})

test('개발 등급은 분야별 기록을 합쳐 8건부터 적용하며 검토·설계는 제외한다',()=>{
  const steps=(category,name,n,extra)=>Array.from({length:n},()=>({category,steps:[
    {name,role:'개발',status:'완료',...extra}
  ]}))
  const jobs=[
    ...steps('general','Claude',8),
    ...steps('ui','Codex',4),...steps('debug','Codex',4,{rating:-1}),
    ...steps('test','Gemini',7,{status:'실패'}),
    ...steps('docs','Grok',7,{rating:1})
  ]
  // Four negative votes across eight successes put Codex just over .2 behind.
  // Grok's seven perfect ratings would raise the bar enough to demote Claude.
  const expected={Claude:'lead',Codex:'support',Gemini:'lead',Grok:'lead'}
  assert.deepEqual(devTiers(learn(jobs)),expected)
  for(const category of ['review','architecture']){
    assert.deepEqual(devTiers(learn([...jobs,...steps(category,'Codex',20,{rating:1}),
      ...steps(category,'Gemini',1,{status:'실패'}),...steps(category,'Other',8)])),expected)
  }
})

test('개발 품질 차이 .1과 .2는 상위 등급에 포함하고 재작업률은 .3 초과만 강등한다',()=>{
  // Equal fit isolates feedback. With 4.8 weighted votes, each point changes quality by .34/6.8 = .05.
  const bucket=(signal=0,rework=0)=>({n:8,weightSum:6,pass:6,votes:4.8,signal,rework})
  const tier=b=>devTiers({ui:{best:bucket(),candidate:b}}).candidate
  assert.equal(tier(bucket(-2)),'lead')
  assert.equal(tier(bucket(-2.001)),'light')
  assert.equal(tier(bucket(-4)),'light')
  assert.equal(tier(bucket(-4.001)),'support')
  // The smoothed denominator is 6 + 2. Even the best developer can exceed the rework limit.
  assert.equal(tier(bucket(0,2.4)),'lead')
  assert.equal(tier(bucket(0,2.401)),'support')
  assert.equal(devTiers({ui:{only:bucket(0,2.401)}}).only,'support')
  // A fit loss of .42 * 1/9 plus .25 * .3 rework crosses .1 only when both count.
  assert.equal(tier({...bucket(0,2.4),pass:5}),'light')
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
    const pool=names.filter(n=>!reserve[n]||reserveAllows(quota[n],reserve[n],job.now))
    return prioritize(balance(recommend(pool,{},quota,job),job,quota),job,quota,reserve)
  }
  const order=rows=>rows.map(r=>r.name)
  const quota={Codex:five(90,4.5),Gemini:five(60,1)}
  assert.equal(assign(['Codex','Gemini'],quota,{})[0].name,'Gemini')
  // With 1h left in the 5h window, effective reserve is 60 * 1/5 = 12 < 60, so Gemini stays usable.
  assert.equal(assign(['Codex','Gemini'],quota,{Gemini:60})[0].name,'Gemini')

  // With 2.5h left in the 5h window, effective reserve is R * 0.5: R=79 (39.5) allows 40%, R=80 (40) blocks it.
  const mid={Codex:five(45,4.5),Gemini:five(40,2.5)}
  assert.equal(assign(['Codex','Gemini'],mid,{Gemini:79})[0].name,'Gemini')
  assert.deepEqual(order(assign(['Codex','Gemini'],mid,{Gemini:80})),['Codex'])

  // Grok planRemaining scales over the 7-day window: 6h left relaxes R=50 (~1.8%), 6d left blocks 24% at R=30 (~25.7%).
  const grok={Codex:week(90,120),Grok:{planRemaining:50,planResetAt:NOW+6*HOUR}}
  assert.equal(assign(['Codex','Grok'],grok,{Grok:50})[0].name,'Grok')
  const grokEarly={Codex:week(90,120),Grok:{planRemaining:24,planResetAt:NOW+6*24*HOUR}}
  assert.deepEqual(order(assign(['Codex','Grok'],grokEarly,{Grok:30})),['Codex'])

  // The quota strategy compares what is left above the effective reserve, whatever is about to reset.
  const close={Codex:five(50,4.5),Gemini:five(60,1)}
  assert.equal(assign(['Codex','Gemini'],close,{},'quota')[0].name,'Gemini')
  // R=30 with 1h left gives effective reserve 6 -> Gemini headroom 54 > Codex 50.
  assert.equal(assign(['Codex','Gemini'],close,{Gemini:30},'quota')[0].name,'Gemini')
  // R=60 with 1h left gives effective reserve 12 -> Gemini headroom 48 < Codex 50.
  const kept=assign(['Codex','Gemini'],close,{Gemini:60},'quota')
  assert.deepEqual(order(kept),['Codex','Gemini'])
  assert(rowOf(kept,'Gemini').spare>0)
  assert(kept.every(r=>!r.resetsSoon))
})

test('시간 비례 보존 한도(reserveAllows/effectiveReserve)는 창별 남은 시간으로 계산하고 canSpend는 절대값을 유지한다',()=>{
  const DAY=24*HOUR
  assert.equal(autonomyReserveAllows,reserveAllows)
  assert.equal(autonomyEffectiveReserve,effectiveReserve)

  // R=30, weekly 24%: 12h left -> ~2.14 (allowed), 6d left -> ~25.71 (blocked).
  const twelveH=week(24,12)
  const sixDays=week(24,6*24)
  assert.equal(reserveAllows(twelveH,30,NOW),true)
  assert(Math.abs(effectiveReserve(twelveH,30,NOW)-30*12/168)<1e-9)
  assert.equal(reserveAllows(sixDays,30,NOW),false)
  assert(Math.abs(effectiveReserve(sixDays,30,NOW)-30*6/7)<1e-9)

  // Five-hour window has plenty of room, but weekly window falls short of its effective reserve.
  const fiveOkWeekLow={...five(80,1),...sixDays}
  assert.equal(reserveAllows(fiveOkWeekLow,30,NOW),false)
  assert(Math.abs(effectiveReserve(fiveOkWeekLow,30,NOW)-30*6/7)<1e-9)

  // When both windows pass, effectiveReserve reports the window with the smallest margin (pct - effective).
  const bothOk={...five(15,2),...week(80,6*24)}
  assert.equal(reserveAllows(bothOk,30,NOW),true)
  assert.equal(effectiveReserve(bothOk,30,NOW),12)

  // Strictly greater than effective reserve is required (exact match is blocked).
  assert.equal(reserveAllows(five(6,1),30,NOW),false)
  assert.equal(reserveAllows(five(6.1,1),30,NOW),true)

  // Missing, past, or over-window reset times fall back to full R.
  for(const q of [
    {week:24},
    {week:24,weekResetAt:NOW-HOUR},
    {week:24,weekResetAt:NOW},
    {five:24,fiveResetAt:new Date(NOW-60000).toISOString()},
    week(24,10*24)
  ]){
    assert.equal(reserveAllows(q,30,NOW),false,JSON.stringify(q))
    assert.equal(effectiveReserve(q,30,NOW),30,JSON.stringify(q))
  }
  assert.equal(reserveAllows({week:31},30,NOW),true)

  // windowEffectiveReserve and readWindow alternate fields.
  assert.equal(windowEffectiveReserve(12*HOUR,7*DAY,30),30*12/168)
  assert.equal(windowEffectiveReserve(null,7*DAY,30),30)
  assert.equal(windowEffectiveReserve(0,7*DAY,30),30)
  assert.equal(windowEffectiveReserve(10*DAY,7*DAY,30),30)
  assert.equal(windowEffectiveReserve(12*HOUR,7*DAY,0),0)
  assert.equal(effectiveReserve({primary:{remaining:20,resetAt:NOW+HOUR}},30,NOW),6)
  assert.equal(reserveAllows({primary:{remaining:20,resetAt:NOW+HOUR}},30,NOW),true)

  // Unknown windows: blocked when reserve > 0, representative effectiveReserve is R.
  for(const unknown of [{},null,undefined,{five:NaN,week:null}]){
    assert.equal(reserveAllows(unknown,30,NOW),false)
    assert.equal(effectiveReserve(unknown,30,NOW),30)
  }
  assert.equal(reserveAllows({},0,NOW),true)
  assert.equal(effectiveReserve({},0,NOW),0)

  // Grok planRemaining is treated as a weekly window using planResetAt.
  const grok12h={planRemaining:24,planResetAt:NOW+12*HOUR}
  const grok6d={planRemaining:24,planResetAt:NOW+6*DAY}
  const grokNoReset={planRemaining:24}
  const grokPast={planRemaining:24,planResetAt:NOW-HOUR}
  assert.equal(reserveAllows(grok12h,30,NOW),true)
  assert(Math.abs(effectiveReserve(grok12h,30,NOW)-30*12/168)<1e-9)
  assert.equal(reserveAllows(grok6d,30,NOW),false)
  assert(Math.abs(effectiveReserve(grok6d,30,NOW)-30*6/7)<1e-9)
  assert.equal(reserveAllows(grokNoReset,30,NOW),false)
  assert.equal(effectiveReserve(grokNoReset,30,NOW),30)
  assert.equal(reserveAllows(grokPast,30,NOW),false)
  assert.equal(effectiveReserve(grokPast,30,NOW),30)

  // canSpend keeps absolute threshold behavior for job.floor regardless of reset time.
  assert.equal(canSpend(twelveH,30),false)
  assert.equal(canSpend(twelveH,23),true)
  assert.equal(canSpend(grok12h,30),false)
  assert.equal(canSpend(grok12h,23),true)
  assert.equal(canSpend({},30),false)
  assert.equal(canSpend({},0),true)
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

// Newest first, half an hour apart, and old enough not to count as current load.
const history=(names,step={},hoursAgo=2)=>names.map((name,i)=>({status:'완료',steps:[{name,role:'개발',status:'완료',started:NOW-(hoursAgo+i/2)*HOUR,...step}]}))
const times=(name,n)=>Array(n).fill(name)
const mostlyClaude=[...times('Claude',14),...times('Codex',3),...times('Gemini',3)]
const trio=(jobs,skills={Claude:.5,Codex:.49,Gemini:.48},job={})=>
  balance(Object.entries(skills).map(([name,quality])=>({name,quality,score:quality})),{...plain,...job},{},null,jobs)
const order=rows=>rows.map(r=>r.name)

test('실력이 비슷한 세 AI 중 최근 개발을 독점한 AI는 뒤로 물러난다',()=>{
  assert.deepEqual(order(trio([])),['Claude','Codex','Gemini'])
  const ranked=trio(history(mostlyClaude))
  assert.deepEqual(order(ranked),['Codex','Gemini','Claude'])
  assert.deepEqual(ranked.map(r=>r.share),[.15,.15,.7])
  // (.7 - 1/3) / (1 - 1/3) of the .15 maximum.
  assert.deepEqual(ranked.map(r=>r.sharePenalty),[0,0,.0825])
  assert(ranked.every(r=>r.load===0))
  // One AI doing everything costs the maximum, and an equal share costs nothing.
  const monopoly=trio(history(times('Claude',20)))
  assert.deepEqual(order(monopoly),['Codex','Gemini','Claude'])
  assert.deepEqual(monopoly.map(r=>r.sharePenalty),[0,0,.15])
  assert.deepEqual(trio(history(['Claude','Codex','Gemini'])).map(r=>r.sharePenalty),[0,0,0])
})

test('목표 몫 초과 감점이 .02점 차이와 기본 AI 가산 .09를 함께 뒤집는다',()=>{
  const rows=[{name:'Claude',quality:.5},{name:'Codex',quality:.48}]
  const rank=jobs=>balance(rows,plain,{},'Claude',jobs)
  assert.equal(rank([])[0].name,'Claude')
  const moved=rank(history(times('Claude',20)))
  assert.deepEqual(order(moved),['Codex','Claude'])
  assert.deepEqual([moved[1].target,moved[1].defaultBoost,moved[1].sharePenalty,moved[1].load],[.5,.09,.15,0])
})

test('남은 한도에 비례해 목표 몫을 나누고 초과분만 감점한다',()=>{
  const rows=[{name:'Claude',quality:.5},{name:'Codex',quality:.5}]
  const rank=(a,b,used,total=20)=>balance(rows,plain,{Claude:{five:a},Codex:{week:b}},null,
    history([...times('Claude',used),...times('Codex',total-used)]))
  const split=rank(60,20,15)
  assert.deepEqual(split.map(r=>[r.target,r.sharePenalty]),[[.75,0],[.25,0]])
  assert.equal(rowOf(rank(60,20,18),'Claude').sharePenalty,.09)
  assert.equal(rowOf(rank(60,20,10),'Codex').sharePenalty,.05)
  // 11/12 rounds up to .9167 for display. At the exact target even a tiny penalty would break a tie.
  assert.equal(rowOf(rank(88,8,11,12),'Claude').sharePenalty,0)
  const unknown=rank(undefined,2,18)
  assert.deepEqual(unknown.map(r=>[r.remaining,r.target,r.sharePenalty]),[[null,.9,0],[2,.1,0]])
  const alone=rank(60,0,20)
  assert.deepEqual(alone.map(r=>[r.name,r.target,r.sharePenalty]),[['Claude',1,0]])
})

test('실력 차가 크면 최근 개발을 독점해도 순위를 바꾸지 않는다',()=>{
  const jobs=history(times('Claude',20))
  const far=trio(jobs,{Claude:.6,Codex:.4,Gemini:.39})
  assert.deepEqual(order(far),['Claude','Codex','Gemini'])
  assert.deepEqual([far[0].share,far[0].sharePenalty,far[0].score],[1,0,.6])
  // An AI outside the similar group is not penalized either, however much it did.
  const outside=trio(history(times('Gemini',20)),{Claude:.6,Codex:.59,Gemini:.4})
  assert.deepEqual([rowOf(outside,'Gemini').share,rowOf(outside,'Gemini').sharePenalty],[1,0])
  // With Gemini outside the group, half the assignments is a fair share for Claude.
  const split=trio(history(['Claude','Codex']),{Claude:.6,Codex:.59,Gemini:.4})
  assert.deepEqual(split.map(r=>r.sharePenalty),[0,0,0])
  // Gemini cannot run the chosen Codex model, so Codex has nobody similar to share the work with.
  const pair=job=>rowOf(trio(history(times('Codex',20)),{Codex:.5,Gemini:.49},job),'Codex').sharePenalty
  assert.deepEqual([pair({}),pair({model:'gpt-6.2-sol'})],[.15,0])
})

test('점유율은 24시간 안의 최근 개발·수정 20단계만 센다',()=>{
  const share=(jobs,name='Claude')=>rowOf(trio(jobs),name).share
  // The newest 20 steps count even if the jobs arrive oldest first.
  assert.equal(share(history([...times('Codex',20),...times('Claude',10)]).reverse()),0)
  assert.equal(share(history([...times('Codex',10),...times('Claude',20)])),.5)
  assert.equal(share([...history(['Codex']),...history(times('Claude',5),{},25)]),0)
  const steps=[...history(['Codex']),...history(['Claude'],{role:'수정'},1)].flatMap(job=>job.steps)
  assert.equal(share([{steps}]),.5)
  assert.equal(share([...history(['Codex']),...history(times('Claude',5),{role:'검토'})]),0)
  // A login failure means the AI never did the work; a real failure still used its turn.
  const failed=text=>share([...history(['Codex']),...history(['Claude'],{status:'실패',text})])
  assert.deepEqual([failed('Failed to authenticate: OAuth session expired'),failed('요구사항을 구현하지 못했습니다.')],[0,.5])
})

test('쏠림 감점으로 순위가 바뀐 때만 배정 이유에 남기고 영어로도 표시한다',()=>{
  const moved=priority(trio(history(mostlyClaude)),'balanced',{})
  assert.deepEqual(order(moved),['Codex','Gemini','Claude'])
  assert.deepEqual(moved.map(r=>r.reason.endsWith(' · 최근 많이 맡음 · 분산')),[true,true,false])
  const chosen=decision(moved,false)
  assert.equal(chosen.reason,moved[0].reason)
  assert.equal(chosen.resetsSoon,undefined)
  assert.equal(translate(SHARE_REASON),'Recently busy · spreading work')
  assert(translate(chosen.reason).endsWith(' · Recently busy · spreading work'))

  // Claude is penalized but still first, or was never ahead, so the penalty explains nothing.
  // A .09 lead survives .0825 and still keeps all three inside the .1 skill margin.
  for(const skills of [{Claude:.58,Codex:.49,Gemini:.48},{Claude:.45,Codex:.5,Gemini:.49}]){
    const rows=priority(trio(history(mostlyClaude),skills),'balanced',{})
    assert(rowOf(rows,'Claude').sharePenalty>0)
    assert(rows.every(r=>!r.reason.includes('최근 많이 맡음')),JSON.stringify(skills))
  }
})

const tiers={Claude:'lead',Codex:'light',Gemini:'support'}
const roleRows=[{name:'Claude',quality:.5},{name:'Codex',quality:.5},{name:'Gemini',quality:.5}]

test('일반·어려운 개발은 lead끼리만 비교하고 쉬운 개발은 등급 감점 전에 모두 비교한다',()=>{
  const rank=job=>balance(roleRows,{...plain,...job},{},null,[],tiers)
  const changes=rows=>rows.map(r=>[r.tier,r.tierPenalty,r.target])
  for(const job of [{},{risky:true}]){
    const rows=rank(job)
    assert.deepEqual(changes(rows),[['lead',0,1],['light',.2,0],['support',.35,0]])
    for(const row of rows)assert.equal(row.score,row.quality-row.tierPenalty)
  }
  const easy=rank({prompt:'문구 수정'})
  assert.deepEqual(changes(easy),[['lead',0,.3333],['light',0,.3333],['support',.15,.3333]])
  assert.equal(easy[2].score,.5-.15)
  const design=rank({category:'architecture'})
  assert(design.every(r=>r.tierPenalty===0&&r.tierBonus===0&&r.target===.3333))
  // A chat reply is not development work.
  assert(rank({chat:true}).every(r=>r.tierPenalty===0))
})

test('비주력 AI가 실력 기준을 높이지 않고 lead 한도가 소진되면 개발을 대신 맡는다',()=>{
  const rows=[...roleRows,{name:'Grok',quality:.48}]
  const high=rows.map(r=>tiers[r.name]==='support'?{...r,quality:.65}:r)
  const ranked=balance(high,plain,{},null,history(times('Claude',10)),tiers)
  // Grok has no record. Only it and Claude should split development, even though Gemini leads this field.
  assert.equal(rowOf(ranked,'Grok').tier,'lead')
  assert.deepEqual(['Claude','Grok','Gemini','Codex'].map(name=>rowOf(ranked,name).target),[.5,.5,0,0])
  assert.equal(rowOf(ranked,'Claude').sharePenalty,.15)
  const quota={Claude:{five:0}}
  const backup=balance(roleRows,plain,quota,null,[],tiers)
  assert.deepEqual(backup.map(r=>[r.name,r.target]),[['Codex',.5],['Gemini',.5]])
  quota.Codex={week:0}
  const last=prioritize(balance(roleRows,plain,quota,null,[],tiers),plain,quota)
  assert.deepEqual(last.map(r=>[r.name,r.tierPenalty,r.target]),[['Gemini',.35,1]])
})

test('검토 품질이 허용 차이 이내인 light와 support만 가산점을 받는다',()=>{
  const review={...plain,category:'review'}
  for(const tier of ['light','support']){
    const rank=(gap,job=review)=>balance([{name:'Claude',quality:.5},{name:'Codex',quality:.5-gap}],
      job,{},null,[],{Codex:tier})
    const near=rank(.04)
    assert.deepEqual(near.map(r=>[r.name,r.tierPenalty,r.tierBonus]),[['Codex',0,.06],['Claude',0,0]])
    assert.equal(near[0].score,near[0].quality+.06)
    const margin=skillMargin(review)
    assert.equal(rowOf(rank(margin),'Codex').tierBonus,.06)
    assert.equal(rowOf(rank(margin+.001),'Codex').tierBonus,0)
    assert.equal(rowOf(rank(margin,{...review,strategy:'quality'}),'Codex').tierBonus,0)
  }
  // The server's first assignment can have the category only on recommend() rows.
  const rows=balance(roleRows.map(r=>({...r,category:'review'})),plain,{},null,[],tiers)
  assert.equal(rowOf(rows,'Gemini').tierBonus,.06)
})

test('등급 감점으로 내려가거나 검토 가산으로 올라간 행에만 한영 이유를 붙인다',()=>{
  const rank=(category,quality,strategy='balanced')=>{
    const rows=balance([{name:'Claude',quality:.5},{name:'Codex',quality}],{...plain,category,strategy},{},null,[],tiers)
    return priority(rows,strategy,{})
  }
  assert.equal(TIER_REASON,'개발 기록 약함 · 쉬운 작업·검토 위주')
  assert.equal(REVIEW_ROLE_REASON,'검토 역할로 활용')
  for(const [category,quality,reason,english,expected] of [
    ['debug',.54,TIER_REASON,'Weak development record · simple work and reviews',['Claude','Codex']],
    ['review',.46,REVIEW_ROLE_REASON,'Used for review',['Codex','Claude']]
  ]){
    const moved=rank(category,quality)
    assert.deepEqual(order(moved),expected)
    assert(rowOf(moved,'Codex').reason.endsWith(' · '+reason))
    assert(translate(rowOf(moved,'Codex').reason).endsWith(' · '+english))
    assert(!rowOf(moved,'Claude').reason.includes(reason))
    // Quality priority preserves the original order despite the same score adjustment.
    for(const steady of [rank(category,quality,'quality'),rank(category,category==='review'?.54:.46)]){
      const adjusted=rowOf(steady,'Codex')
      assert(adjusted.tierPenalty>0||adjusted.tierBonus>0)
      assert(steady.every(r=>!r.reason.includes(reason)))
    }
  }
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
  const {run,AgentHealth}=await import('../server/jobs/runner.js')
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
  const {recentDialogue,run}=await import('../server/jobs/runner.js')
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
  const {recoveryCandidates}=await import('../public/routing.js')
  const {run}=await import('../server/jobs/runner.js')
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

test('recoveryCandidates는 정상 보존 기준과 복구 기준 모두에 창별 시간 비례 규칙을 적용한다',()=>{
  const DAY=24*HOUR
  const pick=(q,floor=10,normal=30)=>recoveryCandidates(['Codex'],{Codex:q},{Codex:normal},{Codex:floor},{},NOW)
  // 12h left: week 24% already passes normal effective reserve (~2.14%), so not a recovery candidate.
  assert.deepEqual(pick({...five(80,4),...week(24,12)}),[])
  // 6d left: week 24% fails normal (~25.71%) but exceeds recovery floor (~8.57%).
  assert.deepEqual(pick({...five(80,4),...week(24,6*24)}),['Codex'])
  // 6d left: week 8% falls below recovery floor (~8.57%).
  assert.deepEqual(pick({...five(80,4),...week(8,6*24)}),[])
  // 3d left: week 8% fails normal (~12.86%) and exceeds recovery floor (~4.29%).
  assert.deepEqual(pick({...five(80,4),...week(8,3*24)}),['Codex'])
  // Past reset time falls back to full normal (30) and full floor (10).
  assert.deepEqual(pick({five:80,week:24,weekResetAt:NOW-HOUR}),['Codex'])
  assert.deepEqual(pick({five:80,week:10,weekResetAt:NOW-HOUR}),[])
  // Zero recovery floor still rejects exhausted or missing windows.
  assert.deepEqual(pick({...five(80,4),...week(24,6*24)},0),['Codex'])
  assert.deepEqual(pick({...five(80,4),...week(0,6*24)},0),[])
  assert.deepEqual(pick(five(80,4),10),[])

  // Grok planRemaining uses the same weekly time-proportional rule.
  const pickGrok=(q,floor=10)=>recoveryCandidates(['Grok'],{Grok:q},{Grok:30},{Grok:floor},{},NOW)
  assert.deepEqual(pickGrok({planRemaining:24,planResetAt:NOW+12*HOUR}),[])
  assert.deepEqual(pickGrok({planRemaining:24,planResetAt:NOW+6*DAY}),['Grok'])
  assert.deepEqual(pickGrok({planRemaining:8,planResetAt:NOW+6*DAY}),[])
  assert.deepEqual(pickGrok({planRemaining:8,planResetAt:NOW+3*DAY}),['Grok'])
})

test('대화 모드에서 기본 LLM이 한도 도달일 때만 사용 가능한 다른 CLI로 대체한다',async()=>{
  const {run,AgentHealth}=await import('../server/jobs/runner.js')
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

test('토의 의견은 실적·등급·모델 배정 점수에 반영하지 않는다',()=>{
  const now=Date.now()
  const work=['Codex','Claude'].flatMap(name=>Array.from({length:10},(_,i)=>({id:name+i,prompt:'버그 수정',date:now-9*3600000,
    steps:[{name,role:'개발',model:'m-'+name,status:'완료',finished:now-9*3600000}]})))
  const turn=(status,extra)=>({name:'Codex',role:'토의 의견',model:'m-Codex',status,text:'의견',finished:now-60000,usage:{input:90000,output:9000,usd:2},...extra})
  const talk=(id,steps,extra)=>({id,mode:'Talk',prompt:'버그 수정',category:'debug',status:'완료',date:now-60000,steps,...extra})
  const talks=[
    ...Array.from({length:12},(_,i)=>talk('ok'+i,[turn('완료',{rating:1})])),
    ...Array.from({length:12},(_,i)=>talk('bad'+i,[turn('실패',{text:'답변을 만들지 못했습니다.',rating:-1}),turn('완료',{scores:{Claude:5,Gemini:1}})],{validation:{ok:false},grade:{result:'fail'}}))
  ]
  assert.deepEqual(learn(talks),{})
  const base=learn(work),mixed=learn([...talks,...work])
  assert.deepEqual(mixed,base)
  assert.deepEqual(devTiers(mixed),devTiers(base))
  const job={prompt:'버그 수정',category:'debug'},quota={Codex:{five:80,week:80},Claude:{five:80,week:80}}
  const pool=['Codex','Claude']
  const ranked=(stats,jobs)=>balance(recommend(pool,stats,quota,job),job,quota,null,jobs,devTiers(stats)).map(r=>[r.name,r.score,r.load])
  assert.deepEqual(ranked(mixed,[...talks,...work]),ranked(base,work))
  // The Discuss role keeps its own handling: no record, but recent turns still count as load.
  const opinion=[{id:'d',mode:'Discuss',prompt:'버그 수정',steps:[turn('완료',{role:'의견'})]}]
  assert.deepEqual(learn(opinion),{})
  assert.notDeepEqual(ranked(base,[...opinion,...work]),ranked(base,work))
  // While a Talk turn runs, its AI is busy.
  assert.notDeepEqual(ranked(base,[talk('live',[turn('실행 중')],{status:'실행 중'}),...work]),ranked(base,work))
})

test('토의에서 한 말은 앞선 작업에 대한 반응으로 세지 않는다',()=>{
  const now=Date.now()
  const work={id:'w',prompt:'버그 수정',status:'완료',date:now-7200000,finished:now-3600000,steps:[{name:'Codex',role:'개발',status:'완료'}]}
  const reply=extra=>({id:'t',mode:'Talk',prompt:'버튼이 안 된다',status:'완료',date:now,steps:[{name:'Claude',role:'토의 의견',status:'완료'}],...extra})
  assert.equal(reactionTarget(reply(),[work]),null)
  assert.equal(reactionTarget(reply({continueFrom:'w'}),[work]),null)
  assert.equal(reactionTarget(reply({mode:'Auto'}),[work])?.id,'w')
  const base=learn([work])
  for(const extra of [{continueFrom:'w'},{parentId:'w'},{reaction:{target:'w',kind:'negative',source:'ai'}},{reaction:{target:'w',kind:'positive',source:'user'}}]){
    assert.deepEqual(learn([reply(extra),work]),base)
    assert.notDeepEqual(learn([reply({...extra,mode:'Auto',steps:[{name:'Claude',role:'의견',status:'완료'}]}),work]),base)
  }
  assert.equal(reactionView(work,[reply({reaction:{target:'w',kind:'negative',source:'ai'}}),work]).received,null)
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
    '버그 고치고 테스트도 추가해 줘','오류 수정','저장이 되지 않아요','It is still broken','This is wrong, fix it and add a test',
    "The menu doesn't open",'Fix the header'])assert.equal(fixRequest(prompt),true,prompt)
  // '다시 해 줘'는 결함을 지적하지 않아 unclear로 분류하므로 기존 true 기대값을 false로 변경했다.
  assert.equal(fixRequest('다시 해 줘'),false)
  for(const prompt of ['검색 기능을 추가해 줘','오류 메시지 화면을 추가해 줘','오류나 경고를 표시하는 기능을 추가해 줘','오류가 나면 알림을 보내는 기능을 추가해 줘',
    '다시 시도 버튼을 만들어 줘','원본을 건드리면 안 돼. 필터를 추가해 줘','버튼 색을 파란색으로 바꿔 줘','왜 틀렸는지 설명해 줘',
    'Add a toast when it fails','Add an error page','Use a fixed header','Thanks for the fix, now add search','',undefined])assert.equal(fixRequest(prompt),false,String(prompt))
})

test('이어가기 요청을 결함 지적·추가 변경·판단 불가로 나눈다',()=>{
  const examples={
    defect:['버튼이 안 된다','여전히 오류가 나','결과가 틀렸어','저장이 되지 않아요','다시 고쳐 줘','오류가 나. 빈 값 검사를 추가해 줘',
      'It is still broken','The total is wrong','The menu does not open','Fix the login error',
      // A vague phrase next to a stated defect is still a defect report.
      '안 돼. 다시 해 줘','다시 해 줘. 결과가 틀렸어','Try again, it still fails'],
    addition:['검색 기능을 추가해 줘','CSV도 지원해 줘','버튼 색을 파란색으로 바꿔 줘','글꼴을 더 크게','다시 시도 버튼을 만들어 줘',
      'Add dark mode','Extend it to support CSV','Make the header smaller','Rename the button','Add an error page'],
    unclear:['다시 해줘','다시 해 줘','다시 만들어 줘','이어서','이어서 해줘','계속','ok 계속','한 번 더','진행해','좋아','고마워','왜 틀렸는지 설명해 줘',
      'ok','continue','ok continue','keep going','try again','do it again','redo','',undefined]
  }
  for(const [kind,prompts] of Object.entries(examples))for(const prompt of prompts){
    assert.equal(followUpKind(prompt),kind,String(prompt))
    assert.equal(fixRequest(prompt),kind==='defect',String(prompt))
  }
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
  for(const extra of [{prompt:'검색 기능을 추가해 줘'},{prompt:'충돌 오류를 고쳐 줘',resolve:true},{status:'거절'},{status:'취소됨'},{parentId:'other'},
    // Additions, style changes and vague requests say nothing about the earlier result.
    {prompt:'버튼 색을 파란색으로 바꿔 줘'},{prompt:'Add dark mode'},{prompt:'다시 해줘'},{prompt:'다시 해 줘'},{prompt:'이어서'},{prompt:'ok 계속'},{prompt:'try again'},
    // The first turn is what followed the earlier result, not the latest prompt.
    {prompt:'여전히 오류가 나',turns:['이어서']}]){
    const bucket=codex(extra)
    assert.deepEqual(summary(bucket),[0,.5],JSON.stringify(extra))
    assert.deepEqual(summary(bucket.models['gpt-6.2-sol']),[0,.5],JSON.stringify(extra))
  }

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

const REACTION_AT=1_800_000_000_000
const done=(id,extra)=>({id,projectId:'p',session:'s',status:'완료',prompt:'버그 수정',date:REACTION_AT-2*HOUR,finished:REACTION_AT-HOUR,
  steps:[{name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료'}],...extra})
const next=extra=>({id:'next',projectId:'p',session:'s',status:'실행 중',prompt:'다음 요청',date:REACTION_AT,steps:[],...extra})

test('반응 대상은 같은 프로젝트·세션에서 6시간 안에 끝난 작업이다',()=>{
  const target=(prior,extra)=>reactionTarget(next(extra),[next(extra),done('a',prior)])?.id
  assert.equal(target(),'a')
  assert.equal(target({finished:REACTION_AT-6*HOUR}),'a')
  assert.equal(target({},{date:new Date(REACTION_AT).toISOString()}),'a')
  assert.equal(target({finished:REACTION_AT-6*HOUR-1}),undefined)
  // Filed before the earlier task ended, so it cannot be about its result.
  assert.equal(target({finished:REACTION_AT+1}),undefined)
  assert.equal(target({finished:undefined}),undefined)
  assert.equal(target({session:'other'}),undefined)
  assert.equal(target({projectId:'other'}),undefined)
  // A chat message can react too.
  assert.equal(target({},{chat:true,prompt:'아까 거 안 되네'}),'a')
  assert.equal(reactionTarget(next(),undefined),null)
  assert.equal(reactionTarget(undefined,[]),null)
})

test('반응 대상은 개발·수정이 있었던 가장 최근 완료 작업 하나뿐이다',()=>{
  const older=done('older',{finished:REACTION_AT-3*HOUR}),latest=done('latest',{steps:[{role:'수정',status:'완료'}]})
  for(const list of [[older,latest],[latest,older]])assert.equal(reactionTarget(next(),list),latest)
  // Chats, unfinished work and excluded tasks in between are skipped.
  for(const extra of [{chat:true,steps:[{role:'대화',status:'완료'}]},{status:'중단'},{status:'검증 실패'},{steps:[{role:'개발',status:'실패'}]},{steps:undefined},
    {synced:true},{status:'거절'},{status:'취소됨'}])assert.equal(reactionTarget(next(),[done('between',extra),older]),older,JSON.stringify(extra))
  for(const extra of [{synced:true},{status:'거절'},{status:'취소됨'},{resolve:true,continueFrom:'latest'}])
    assert.equal(reactionTarget(next(extra),[latest]),null,JSON.stringify(extra))
})

test('이어하기는 시간과 관계없이 연결한 작업에 반응한다',()=>{
  const parent=done('parent',{finished:REACTION_AT-48*HOUR})
  for(const extra of [{parentId:'parent'},{continueFrom:'parent'}])assert.equal(reactionTarget(next(extra),[done('latest'),parent]),parent)
  assert.equal(reactionTarget(next({parentId:'gone'}),[done('latest')]),null)
  assert.equal(reactionTarget(next({parentId:'parent'}),[{...parent,synced:true}]),null)
})

test('원격 요청은 소유자 ID가 같은 원격 작업에만 연결한다',()=>{
  const from=(owner,extra)=>next({remote:true,requestedBy:'phone',owner,...extra})
  const prior=(owner,extra)=>done('prior',{remote:true,requestedBy:'phone',owner,...extra})
  assert.equal(reactionTarget(from('device:1'),[prior('device:1')])?.id,'prior')
  // The same name, a missing name or no owner id at all never links two people.
  for(const [mine,theirs,extra] of [['device:1','device:2'],['slack:1','grant:1',{requestedBy:undefined}],['device:1',undefined],[undefined,'device:1'],[undefined,undefined],
    ['device:1','device:1',{remote:false}]]){
    const label=JSON.stringify([mine,theirs,extra])
    assert.equal(reactionTarget(from(mine,{requestedBy:extra?.requestedBy}),[prior(theirs,extra)]),null,label)
    assert.equal(reactionTarget(from(mine,{continueFrom:'prior'}),[prior(theirs,extra)]),null,'continue '+label)
  }
  // Local requests see every task, as before.
  for(const owner of ['device:1',undefined])assert.equal(reactionTarget(next(),[prior(owner)])?.id,'prior')
})

test('이어하기도 개발 결과를 낸 작업에만 반응하고 단계 기록이 없는 과거 작업은 기존대로 연결한다',()=>{
  const link=steps=>reactionTarget(next({continueFrom:'a'}),[done('a',{steps})])?.id
  for(const status of ['인증 필요','한도 도달','실패'])assert.equal(link([{name:'Codex',role:'개발',status}]),undefined,status)
  assert.equal(link([{name:'Codex',role:'개발',status:'한도 도달'},{name:'Grok',role:'개발',status:'완료'}]),'a')
  for(const steps of [undefined,[]])assert.equal(link(steps),'a')
})

test('AI 호출이 실패한 후속 요청은 앞 작업을 불만으로 기록하지 않는다',()=>{
  const child=(steps,extra)=>({id:'child',parentId:'a',prompt:'여전히 오류가 나',status:'중단',steps,...extra})
  const step=(status,role='개발')=>({name:'Grok',role,status})
  for(const status of ['인증 필요','한도 도달','실패','중단','보류'])assert.deepEqual(learned([child([step(status)])]),[0,0],status)
  // A finished plan is not an answer to the complaint.
  assert.deepEqual(learned([child([step('완료','계획'),step('실패')])]),[0,0])
  assert.deepEqual(learned([child([])]),[0,0])
  // Another AI answered after the failure, or the record predates these fields.
  assert.deepEqual(learned([child([step('한도 도달'),step('완료')],{status:'완료'})]),[1,-.25])
  for(const old of [child(undefined,{status:undefined}),child([],{status:'완료'}),child([{name:'Grok'}])])assert.deepEqual(learned([old]),[1,-.25])
})

test('반응 지시문은 태그 안내와 직전 요청 한 줄 요약을 담는다',()=>{
  const text=reactionInstruction({prompt:'로그인\n  버튼 수정 '+'가'.repeat(200)})
  const lines=text.split('\n')
  assert.equal(lines.length,2)
  assert.equal(lines[0],'답변 맨 끝 줄에 직전 결과에 대한 사용자의 반응을 [반응:만족]/[반응:불만]/[반응:무관] 중 하나로 적으세요. 확실하지 않으면 무관.')
  assert.match(lines[1],/로그인 버튼 수정 가+…$/)
  assert(lines[1].length<110)
  assert.equal(reactionInstruction(null),'')
})

test('맨 끝 줄의 반응 태그만 읽고 답변에서 제거한다',()=>{
  for(const [word,kind] of [['만족','positive'],['불만','negative'],['무관','none']])
    assert.deepEqual(parseReaction('고쳤습니다.\n\n[반응:'+word+']\n'),{text:'고쳤습니다.',kind})
  assert.deepEqual(parseReaction('본문\r\n[반응:만족]\r\n'),{text:'본문',kind:'positive'})
  assert.deepEqual(parseReaction('[반응:무관]'),{text:'',kind:'none'})
  // Malformed tags give no verdict but are still removed.
  for(const tag of ['[반응:좋음]','[반응: 만족]','[반응：만족]','[반응]','**[반응:만족]**','[반응:만족','[반응:만족]/[반응:불만]'])
    assert.deepEqual(parseReaction('본문\n'+tag),{text:'본문',kind:null},tag)
  assert.deepEqual(parseReaction('본문\n끝났습니다. [반응:만족]'),{text:'본문\n끝났습니다.',kind:null})
  assert.deepEqual(parseReaction('본문\n[반응:만족] 고마워하셨습니다.'),{text:'본문\n고마워하셨습니다.',kind:null})
  // Ordinary text is left exactly as it was.
  for(const text of ['[반응:만족]\n본문이 이어집니다.\n','끝에 [반응:만족]처럼 적습니다.','반응: 좋았습니다.','태그 없음',''])
    assert.deepEqual(parseReaction(text),{text,kind:null},text)
  assert.deepEqual(parseReaction(undefined),{text:'',kind:null})
})

test('태그가 없거나 형식이 틀리면 결함 키워드로만 대신 판정한다',()=>{
  const target={id:'a'}
  assert.deepEqual(resolveReaction(target,'여전히 오류가 나','positive'),{target:'a',kind:'positive',source:'ai'})
  assert.deepEqual(resolveReaction(target,'여전히 오류가 나','none'),{target:'a',kind:'none',source:'ai'})
  for(const parsed of [parseReaction('본문').kind,parseReaction('본문\n[반응:좋음]').kind,undefined,'bad']){
    assert.deepEqual(resolveReaction(target,'아까 거 안 되네',parsed),{target:'a',kind:'negative',source:'keyword'})
    // Praise is never guessed from keywords.
    for(const prompt of ['완벽해, 고마워','검색 기능을 추가해 줘'])
      assert.deepEqual(resolveReaction(target,prompt,parsed),{target:'a',kind:'none',source:'keyword'})
  }
  assert.equal(resolveReaction(null,'안 돼',null),null)
})

const reacted=(kind,extra)=>({id:'r-'+kind,chat:true,prompt:'이야기',status:'완료',steps:[],reaction:{target:'a',kind,source:'ai'},...extra})
const learned=(followers,extra)=>{
  const {Codex}=learn([...followers,done('a',extra)]).debug
  const summary=b=>[b.reworkRate,b.signal]
  assert.deepEqual(summary(Codex.models['gpt-6.2-sol']),summary(Codex))
  return summary(Codex)
}

test('반응은 불만 -.5와 재작업, 만족 +.5로 대상 작업에 반영한다',()=>{
  // A signal without a button press is stored at half weight.
  assert.deepEqual(learned([]),[0,0])
  assert.deepEqual(learned([reacted('negative')]),[1,-.25])
  assert.deepEqual(learned([reacted('positive')]),[0,.25])
  assert.deepEqual(learned([reacted('none')]),[0,0])
  for(const extra of [{synced:true},{status:'거절'},{status:'취소됨'}])assert.deepEqual(learned([reacted('negative',extra)]),[0,0])
  assert.deepEqual(learned([reacted('negative')],{synced:true}),[0,0])
})

test('채점·버튼 평가·되돌림·반영·커밋·테스트가 반응보다 우선한다',()=>{
  const {id,...bad}=reacted('negative'),good=reacted('positive')
  const rated=rating=>({steps:[{name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료',rating}]})
  for(const extra of [{grade:{result:'pass'}},{grade:{result:'fail'}},rated(1),rated(-1),{undone:1},{applied:1},{commit:'abc'},
    {validation:tested},{applied:1,validation:tested}]){
    const before=learned([],extra)
    assert.deepEqual(learned([{id,...bad}],extra),before,'negative '+JSON.stringify(extra))
    assert.deepEqual(learned([good],extra),before,'positive '+JSON.stringify(extra))
  }
  // Praise cannot undo a failed check or an unmet requirement.
  for(const extra of [{validation:{ok:false}},{quality:{evidence:{verdicts:[{status:'미충족'}]}}}])
    assert.deepEqual(learned([good],extra),learned([],extra),JSON.stringify(extra))
})

test('같은 대상의 반응은 한 번만 세고 만족은 +.5를 넘지 않는다',()=>{
  assert.deepEqual(learned([reacted('positive'),reacted('positive',{id:'again'})]),[0,.25])
  const once=learned([reacted('negative')])
  for(const list of [[reacted('negative'),reacted('negative',{id:'again'})],[reacted('positive'),reacted('negative')],[reacted('negative'),reacted('positive')],
    // A stored reaction and an older record without one, both about the same task.
    [reacted('negative'),{id:'old',parentId:'a',prompt:'여전히 오류가 나',steps:[]}]])assert.deepEqual(learned(list),once)
  assert.equal(learn([reacted('negative'),done('a')]).debug.Codex.n,1)
})

test('반응이 저장된 이어하기는 키워드로 다시 판정하지 않고 과거 기록은 기존 판정을 유지한다',()=>{
  const child=extra=>({id:'child',parentId:'a',prompt:'여전히 오류가 나',status:'완료',steps:[],...extra})
  for(const source of ['ai','keyword'])assert.deepEqual(learned([child({reaction:{target:'a',kind:'none',source}})]),[0,0])
  assert.deepEqual(learned([child({reaction:{target:'a',kind:'positive',source:'ai'}})]),[0,.25])
  assert.deepEqual(learned([child()]),[1,-.25])
  // Older records keep outranking an applied change, as before.
  assert.deepEqual(learned([child()],{applied:1}),[1,-.25])
  // Only linked follow-ups were ever judged by keyword.
  assert.deepEqual(learned([child({parentId:undefined})]),[0,0])
  assert.deepEqual(learned([child({chat:true})]),[0,0])
})

const corrected=(kind,extra)=>reacted(kind,{reaction:{target:'a',kind,source:'user'},...extra})
const rated=(rating,extra)=>({steps:[{name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료',rating}],...extra})

test('사용자가 정정한 반응은 버튼 평가와 똑같이 학습한다',()=>{
  // Everything that ranks below a rating button also ranks below a correction.
  for(const extra of [{},{validation:tested},{validation:{ok:false}},{quality:{evidence:{verdicts:[{status:'미충족'}]}}}])
    for(const [kind,rating] of [['positive',1],['negative',-1]]){
      const button=learn([done('a',rated(rating,extra))]),label=kind+' '+JSON.stringify(extra)
      assert.deepEqual(learn([corrected(kind),done('a',extra)]),button,label)
      assert.equal(button.debug.Codex.signal,rating,label)
    }
  // Only the last development step is judged, as with every other reaction.
  const steps=[{name:'Grok',role:'개발',status:'완료'},{name:'Codex',role:'수정',model:'gpt-6.2-sol',status:'완료'}]
  const {Grok,Codex}=learn([corrected('negative'),done('a',{steps})]).debug
  assert.deepEqual([Grok.signal,Codex.signal],[0,-1])
})

test('채점·되돌림·반영·버튼 평가는 사용자가 정정한 반응보다 우선한다',()=>{
  for(const extra of [{grade:{result:'pass'}},{grade:{result:'fail'}},{undone:1},{applied:1},{commit:'abc'},{applied:1,validation:tested},rated(1),rated(-1)])
    for(const kind of ['positive','negative'])
      assert.deepEqual(learned([corrected(kind)],extra),learned([],extra),kind+' '+JSON.stringify(extra))
})

test('사용자 정정은 순서와 관계없이 AI 판정을 이기고 무관은 그 판정만 없앤다',()=>{
  const ai=kind=>reacted(kind,{id:'ai'}),old={id:'old',parentId:'a',prompt:'여전히 오류가 나',steps:[]}
  const both=(...list)=>{
    const result=learned(list)
    assert.deepEqual(learned(list.toReversed()),result)
    return result
  }
  assert.deepEqual(both(corrected('positive'),ai('negative')),[0,1])
  assert.deepEqual(both(corrected('negative'),ai('positive')),[0,-1])
  assert.deepEqual(both(corrected('positive'),old),[0,1])
  // Between two corrections a reported defect still outweighs praise.
  assert.deepEqual(both(corrected('positive'),corrected('negative')),[0,-1])
  assert.deepEqual(learned([corrected('none')]),learned([]))
  // The follow-up's own wording is not read again once the user said it was no reaction.
  assert.deepEqual(learned([corrected('none',{chat:false,parentId:'a',prompt:'여전히 오류가 나',steps:undefined})]),learned([]))
  // It says nothing about the verdict of another request.
  assert.deepEqual(both(corrected('none'),ai('negative')),learned([ai('negative')]))
})

test('반응 표시 함수는 낸 반응과 받은 반응을 돌려준다',()=>{
  const nothing={given:null,received:null}
  const target=done('a',{prompt:'로그인\n  버튼 '+'가'.repeat(200)}),job=reacted('negative')
  const {given,received}=reactionView(job,[job,target])
  assert.equal(received,null)
  assert.match(given.summary,/^로그인 버튼 가+…$/)
  assert.deepEqual({...given,summary:''},{target:'a',summary:'',kind:'negative',source:'ai'})
  assert.deepEqual(reactionView(target,[job,target]),{given:null,received:{kind:'negative',source:'ai'}})
  assert.deepEqual(reactionView(target,[corrected('none'),target]).received,{kind:'none',source:'user'})
  // One task can both give and receive a reaction.
  const middle=done('a',{reaction:{target:'z',kind:'positive',source:'keyword'}})
  assert.deepEqual(reactionView(middle,[job,middle,done('z')]),
    {given:{target:'z',summary:'버그 수정',kind:'positive',source:'keyword'},received:{kind:'negative',source:'ai'}})

  // Nothing is shown without a reaction, before a verdict, without the earlier task or for work that does not count.
  for(const reaction of [undefined,null,{target:'a'},{target:'a',kind:null},{target:'a',kind:'bad',source:'ai'},{kind:'positive',source:'ai'}]){
    const row={...job,reaction}
    assert.deepEqual(reactionView(row,[row,target]),nothing,JSON.stringify(reaction))
    assert.deepEqual(reactionView(target,[row,target]),nothing,JSON.stringify(reaction))
  }
  assert.deepEqual(reactionView(job,[job]),nothing)
  for(const extra of [{status:'거절'},{status:'취소됨'},{synced:true},{resolve:true}]){
    const row={...job,...extra}
    assert.deepEqual(reactionView(row,[row,target]),nothing,JSON.stringify(extra))
    assert.deepEqual(reactionView(target,[row,target]),nothing,JSON.stringify(extra))
  }
  const self={...target,reaction:{target:'a',kind:'positive',source:'ai'}}
  assert.deepEqual(reactionView(self,[self]),nothing)
  for(const args of [[undefined,[job]],[null,undefined],[target,undefined],[{},[job]]])assert.deepEqual(reactionView(...args),nothing)
})

test('받은 반응이 여러 개면 학습에 쓰는 판정을 보여준다',()=>{
  const target=done('a'),shown=(...list)=>{
    const views=[list,list.toReversed()].map(rows=>reactionView(target,[...rows,target]).received)
    assert.deepEqual(views[0],views[1])
    return views[0]
  }
  assert.deepEqual(shown(reacted('positive'),reacted('negative')),{kind:'negative',source:'ai'})
  assert.deepEqual(shown(corrected('positive'),reacted('negative')),{kind:'positive',source:'user'})
  assert.deepEqual(shown(corrected('positive'),corrected('negative')),{kind:'negative',source:'user'})
  assert.deepEqual(shown(corrected('none'),reacted('positive')),{kind:'positive',source:'ai'})
  assert.deepEqual(shown(corrected('none'),reacted('none')),{kind:'none',source:'user'})
})
