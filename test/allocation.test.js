import test from 'node:test'
import assert from 'node:assert/strict'
import {priority,decision,allowance,displayStatus,statusLabel,deniedRecently,deferDenied} from '../public/allocation.js'
import {assignWave} from '../server/jobs/workflow.js'
import {run,AgentHealth} from '../server/jobs/runner.js'
import {conclude,prioritize} from '../server/jobs/autonomy.js'
import {metrics} from '../server/ai/metrics.js'
import {quotaChange} from '../server/ai/quota.js'

const a={name:'Codex',score:.9,quality:.9,usd:1}
const b={name:'Gemini',score:.6,quality:.6,usd:.1}
test('병렬 배정은 절약·성능 선택을 뒤집지 않는다',()=>{
  const rows=[[a,b],[{...a,name:b.name},{...b,name:a.name}]]
  const choose=strategy=>assignWave(rows.map(r=>prioritize(r,{strategy},{})),[]).map(r=>r[0])
  assert.deepEqual(choose('economy'),[b.name,a.name])
  assert.deepEqual(choose('quality'),[a.name,b.name])
  const pick=priority(rows[0],'economy',{})
  assert.equal(decision(pick,false).previous,a.name)
  assert.equal(decision(pick,true),undefined)
  assert.equal(priority([{...a,tokens:20},{...b,tokens:100}],'economy',{})[0].name,a.name)
  assert.equal(priority([a,{...b,usd:null}],'economy',{})[0].name,a.name)
})

test('동시 실행 예상량, 주간 보존선, 미측정 및 초기화 경계',()=>{
  const raw={Codex:{five:50,week:40},Gemini:{five:88,week:25}}
  const jobs=[2,3,4].map(v=>({quotaUsed:{Codex:v}}))
  jobs.push({id:1,status:'실행 중',steps:[{name:a.name,status:'실행 중'}]})
  const q=allowance(raw,jobs)
  assert.equal(q.Codex.five,46)
  assert.equal(allowance(raw,jobs,1).Codex.five,50)
  assert.equal(raw.Codex.five,50)
  assert.equal(priority([a,b],'quota',q,{Codex:20})[0].name,b.name)
  assert.deepEqual(prioritize([a,b],{floor:45},q),[])
  assert.deepEqual(quotaChange({Codex:{five:80,fiveResetAt:1}},{Codex:{five:60,fiveResetAt:2}},[a]),{})
})

test('권한 거절은 같은 역할만 후순위로 두고 성공하거나 15분이 지나면 해제한다',()=>{
  const jobs=[{steps:[{name:a.name,denied:true,role:'개발',finished:1,status:'실패'}]}]
  assert.deepEqual(deniedRecently(jobs,'검토',2),[])
  assert.equal(deferDenied([a,b],deniedRecently(jobs,'개발',2))[0].name,b.name)
  assert.deepEqual(deniedRecently(jobs,'개발',900002),[])
  jobs[0].steps.push({name:a.name,role:'개발',status:'완료',finished:3})
  assert.deepEqual(deniedRecently(jobs,'개발',4),[])
})
test('개발 인계는 요구사항과 권한 사유를 보존하고 전체 문맥 반복을 제한한다',async()=>{
  const job={prompt:'로그인 문구 수정',mode:'Auto',steps:[],date:Date.now()}
  const context='프로젝트 규칙'+'x'.repeat(6000)+'직전 지시'
  job.status=await run(job,()=>{},[b.name,a.name],async(name,prompt)=>{
    if(name===b.name)return {ok:false,denied:true,text:'CLI가 파일 읽기 권한을 거부했습니다.',usage:{input:10,output:1}}
    for(const s of [job.prompt,'프로젝트 규칙','직전 지시','파일 읽기 권한 거부'])assert.ok(prompt.includes(s))
    assert.ok(prompt.length<3000)
    return {ok:true,text:'done',usage:{input:20,output:2}}
  },new AgentHealth(),{retry:true,context})
  conclude(job,true)
  assert.equal(displayStatus(job),'대체 성공')
  const p=metrics([job]).periods[0]
  assert.deepEqual([p.handoffs,p.firstPass,p.completedTokens,p.retryTokens],[1,0,33,22])
  delete job.steps[0].usage
  assert.equal(metrics([job]).periods[0].fullyMeasured,0)
})
test('변경 없는 수정 요청은 검토하고 질문과 추가 지시는 완료로 유지한다',()=>{
  for(const prompt of ['수정해줘','CSS 추가해줘','어떻게 수정하나요?','추가 지시','기능을 설명해줘']){
    const job={status:'완료',steps:[{role:'개발',status:'완료'}],prompt}
    conclude(job,false)
    assert.equal(job.status,prompt.endsWith('해줘')&&!prompt.includes('설명')?'검토 필요':'완료')
  }
})
test('읽기 전용·수정 금지 요청은 noPatch로 오판하지 않고 부분 수정 지시는 변경 요청으로 유지한다',()=>{
  for(const prompt of [
    '읽기 전용, 파일 수정·셸 금지. 보안 위험을 평가해 줘',
    '수정 금지. 현재 구조만 검토해 줘',
    '파일은 수정하지 마. 원인만 분석해 줘',
    '수정·셸 금지, 아키텍처를 평가해 줘',
    '코드는 변경하지 마세요',
    'Do not modify any files. Audit server.js.'
  ]){
    const job={status:'완료',steps:[{role:'개발',status:'완료'}],prompt}
    conclude(job,false)
    assert.equal(job.status,'완료',prompt)
    assert.notEqual(job.noPatch,true,prompt)
  }
  for(const prompt of [
    'README를 수정하고 다른 파일은 수정하지 마',
    'Update README.md and do not modify other files'
  ]){
    const job={status:'완료',steps:[{role:'개발',status:'완료'}],prompt}
    conclude(job,false)
    assert.equal(job.status,'검토 필요',prompt)
    assert.equal(job.noPatch,true,prompt)
  }
})
test('주간 잔량은 주간 기록만 차감하며 창이 바뀌면 해당 샘플을 제외한다',()=>{
  const q=allowance({AI:{week:34,five:75}},[
    {id:1,status:'실행 중',steps:[{name:'AI',status:'실행 중'}]},
    ...[1,2,4].map(v=>({weekUsed:{AI:v}}))])
  assert.equal(q.AI.week,30)
  assert.equal(q.AI.five,73)
  assert.deepEqual(quotaChange({AI:{week:55,weekResetAt:4}},{AI:{week:25,weekResetAt:5}},[{name:'AI'}],'week'),{})
})

test('statusLabel은 보완 필요·미검증 우선순위를 적용하고 displayStatus와 job.status는 유지한다',()=>{
  const unmetAndUnverified={
    status:'완료',
    outcome:'대체 성공',
    quality:{evidence:{verdicts:[{status:'충족'},{status:'미충족'}]}},
    validation:{ok:true,unverified:true}
  }
  assert.equal(statusLabel(unmetAndUnverified),'보완 필요')
  assert.equal(displayStatus(unmetAndUnverified),'대체 성공')
  assert.equal(unmetAndUnverified.status,'완료')

  const unverifiedOnly={
    status:'완료',
    quality:{evidence:{verdicts:[{status:'충족'},{status:'미확인'}]}},
    validation:{ok:true,unverified:true}
  }
  assert.equal(statusLabel(unverifiedOnly),'미검증')
  assert.equal(displayStatus(unverifiedOnly),'완료')

  const clean={status:'완료',quality:{evidence:{verdicts:[{status:'충족'}]}},validation:{ok:true,unverified:false}}
  assert.equal(statusLabel(clean),'완료')
  assert.equal(displayStatus(clean),'완료')

  const running={status:'실행 중',quality:{evidence:{verdicts:[{status:'미충족'}]}},validation:{ok:true,unverified:true}}
  assert.equal(statusLabel(running),'실행 중')
  assert.equal(displayStatus(running),'실행 중')
  assert.equal(statusLabel(null),'')
})

test('단계 생성 전부터 작업마다 5시간 2%p, 주간 1%p를 예약한다',()=>{
  const raw={Codex:{five:20,week:10},Gemini:{five:1}}
  const jobs=[
    {id:1,status:'실행 중',mode:'Auto',selection:'Codex',steps:[]},
    {id:2,status:'실행 중',mode:'Codex',selection:'직접 지정',steps:[]},
    {id:3,status:'대기열',mode:'Codex',steps:[]},
    {id:4,status:'실행 중',selection:'Codex',steps:[{name:'Gemini',status:'실행 중'}]},
    ...[6,7].map(v=>({quotaUsed:{Codex:v},weekUsed:{Codex:v}}))
  ]
  // 대기열 1건을 0.5로 세므로 Codex 부하는 실행 2 + 대기열 0.5 = 2.5.
  // 표본이 2개뿐이라 기본값 5시간 2%p, 주간 1%p를 곱해 five 15, week 7.5, held 5, weekHeld 2.5.
  assert.deepEqual(allowance(raw,jobs),{
    Codex:{five:15,week:7.5,held:5,weekHeld:2.5},Gemini:{five:0,held:1}
  })
  // id 2를 빼면 Codex 부하는 실행 1 + 대기열 0.5 = 1.5, held는 2 * 1.5 = 3.
  assert.equal(allowance(raw,jobs,2).Codex.held,3)
})

test('planRemaining은 weekUsed 표본으로 예약하고 대기열은 0.5건으로 센다',()=>{
  const running={id:1,status:'실행 중',mode:'Grok',steps:[]}
  const queued={id:2,status:'대기열',mode:'Grok',steps:[]}
  const samples=[1,2,4].map(v=>({weekUsed:{Grok:v}}))

  const noJobs={Grok:{planRemaining:40,planResetAt:9}}
  assert.deepEqual(allowance(noJobs,[]),noJobs)
  assert.equal(allowance(noJobs,[]).Grok.planHeld,undefined)

  const withSamples=allowance({Grok:{planRemaining:34}},[running,...samples])
  assert.equal(withSamples.Grok.planRemaining,30)
  assert.equal(withSamples.Grok.planHeld,4)

  const noSample=allowance({Grok:{planRemaining:20}},[running])
  assert.equal(noSample.Grok.planRemaining,19)
  assert.equal(noSample.Grok.planHeld,1)

  const queuedOnly=allowance({Grok:{planRemaining:20}},[queued])
  assert.equal(queuedOnly.Grok.planRemaining,19.5)
  assert.equal(queuedOnly.Grok.planHeld,.5)

  const mixed=allowance({Grok:{planRemaining:20}},[running,queued])
  assert.equal(mixed.Grok.planRemaining,18.5)
  assert.equal(mixed.Grok.planHeld,1.5)

  const floored=allowance({Grok:{planRemaining:.3}},[running])
  assert.equal(floored.Grok.planRemaining,0)
  assert.equal(floored.Grok.planHeld,.3)

  const notNumber=allowance({Grok:{planRemaining:'20',week:10}},[running])
  assert.equal(notNumber.Grok.planRemaining,'20')
  assert.equal(notNumber.Grok.planHeld,undefined)
  assert.equal(notNumber.Grok.week,9)
  assert.equal(notNumber.Grok.weekHeld,1)

  const fiveWeek=allowance({Codex:{five:20,week:10}},[
    {id:1,status:'실행 중',mode:'Codex',steps:[]},
    {id:2,status:'대기열',mode:'Codex',steps:[]}
  ])
  assert.equal(fiveWeek.Codex.five,17)
  assert.equal(fiveWeek.Codex.held,3)
  assert.equal(fiveWeek.Codex.week,8.5)
  assert.equal(fiveWeek.Codex.weekHeld,1.5)
})

test('priority의 headroom은 창별 실효 보존 기준을 차감하고 고정 시각(now)으로 계산한다',()=>{
  const now=Date.UTC(2026,11,13,12,0,0),hour=3600*1000,day=24*hour
  const q={
    Codex:{week:24,weekResetAt:now+12*hour},
    Gemini:{week:24,weekResetAt:now+6*day}
  }
  const ranked=priority([a,b],'quota',q,{Codex:30,Gemini:30},{},now)
  assert.equal(ranked[0].name,'Codex')
  assert(Math.abs(ranked[0].headroom-(24-30*12/168))<1e-9)
  assert.equal(ranked[1].name,'Gemini')
  assert.equal(ranked[1].headroom,0)

  // Multi-window: headroom uses each window's own effective reserve margin.
  const multi={
    Codex:{five:40,fiveResetAt:now+5*hour,week:25,weekResetAt:now+12*hour},
    Gemini:{five:80,fiveResetAt:now+1*hour,week:24,weekResetAt:now+6*day}
  }
  const multiRanked=priority([a,b],'quota',multi,{Codex:30,Gemini:30},{},now)
  assert.equal(multiRanked[0].name,'Codex')
  assert.equal(multiRanked[0].headroom,10)
  assert.equal(multiRanked[1].headroom,0)

  // Missing/past reset times use full R; unknown quota has null headroom; Grok planRemaining uses 7d window.
  assert.equal(priority([a],'quota',{Codex:{week:24}},{Codex:30},{},now)[0].headroom,0)
  assert.equal(priority([a],'quota',{Codex:{week:24,weekResetAt:now-hour}},{Codex:30},{},now)[0].headroom,0)
  assert.equal(priority([a],'quota',{Codex:{week:50}},{Codex:30},{},now)[0].headroom,20)
  assert.equal(priority([a],'quota',{Codex:{}},{Codex:30},{},now)[0].headroom,null)
  const grokRow={name:'Grok',score:.5,quality:.5}
  const grokRanked=priority([grokRow],'quota',{Grok:{planRemaining:24,planResetAt:now+12*hour}},{Grok:30},{},now)
  assert(Math.abs(grokRanked[0].headroom-(24-30*12/168))<1e-9)

  // prioritize passes job.now to priority while keeping job.floor absolute.
  const withFloor=prioritize([a,b],{strategy:'quota',floor:20,now},q,{Codex:30,Gemini:30})
  assert.deepEqual(withFloor.map(r=>r.name),['Codex','Gemini'])
  assert(Math.abs(withFloor[0].headroom-(24-30*12/168))<1e-9)
  assert.deepEqual(prioritize([a],{strategy:'quota',floor:24,now},q,{Codex:30}),[])
})
