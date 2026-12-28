import test from 'node:test'
import assert from 'node:assert/strict'
import {allowance} from '../public/allocation.js'
import {
  balance,
  effectiveReserve,
  quotaWindows,
  recommend,
  recoveryCandidates,
  reserveAllows,
  reserveHeadroom,
  tightestWindow,
  windowEffectiveReserve
} from '../public/routing.js'
import {
  filterTalkParticipants,
  TALK_QUOTA_REASON,
  talkQuotaCheck,
  talkUsageEstimate
} from '../server/talk/talk.js'

const HOUR=3600000
const DAY=24*HOUR
const NOW=Date.UTC(2026,11,26,12,0,0)

const used=(name,window,delta,extra={})=>({
  status:'완료',
  steps:[{name,status:'완료'}],
  meter:{used:[name],rows:{[name]:{[window]:{start:90,end:90-delta,delta}}}},
  ...extra
})
const uses=(name,window,...deltas)=>deltas.map(delta=>used(name,window,delta))

test('quotaWindows는 allowance 차감 후 창별 남은 양과 시간 비례 보존 기준선을 돌려주고 보존 0에서도 창 정보를 유지한다',()=>{
  const raw={
    Codex:{five:50,fiveResetAt:NOW+2.5*HOUR,week:40,weekResetAt:NOW+3.5*DAY},
    Grok:{planRemaining:24,planResetAt:NOW+6*DAY}
  }
  const running=[
    {id:'other',status:'실행 중',mode:'Auto',steps:[{name:'Codex',status:'실행 중'}]},
    {id:'grok-run',status:'실행 중',mode:'Auto',steps:[{name:'Grok',status:'실행 중'}]}
  ]
  const effective=allowance(raw,running)
  const codex=quotaWindows(effective.Codex,30,NOW)
  assert.deepEqual(codex,[
    {window:'five',remaining:48,floor:15,resetMs:2.5*HOUR},
    {window:'week',remaining:39,floor:15,resetMs:3.5*DAY}
  ])

  const grok=quotaWindows(effective.Grok,30,NOW)
  assert.equal(grok.length,1)
  assert.equal(grok[0].window,'plan')
  assert.equal(grok[0].remaining,23)
  assert(Math.abs(grok[0].floor-30*6/7)<1e-9)
  assert.equal(grok[0].resetMs,6*DAY)

  // Reserve 0 keeps floor at 0 while still returning every known window.
  assert.deepEqual(quotaWindows(effective.Codex,0,NOW),[
    {window:'five',remaining:48,floor:0,resetMs:2.5*HOUR},
    {window:'week',remaining:39,floor:0,resetMs:3.5*DAY}
  ])
  assert.deepEqual(quotaWindows(effective.Grok,0,NOW),[
    {window:'plan',remaining:23,floor:0,resetMs:6*DAY}
  ])
  assert.deepEqual(quotaWindows({},30,NOW),[])
  assert.deepEqual(quotaWindows(undefined,0,NOW),[])
  // Input quota objects are never mutated.
  assert.equal(raw.Codex.five,50)
  assert.equal(raw.Grok.planRemaining,24)
})

test('talkUsageEstimate는 기록 3건 미만 기본값, 3건 이상 P75, talkLevel 배수, 호출 수 배수를 반영한다',()=>{
  // Fewer than 3 samples: five 2%p, week/plan 1%p.
  assert.deepEqual(talkUsageEstimate([],'Codex'),{five:2,week:1,plan:1})
  assert.deepEqual(talkUsageEstimate(uses('Codex','five',8,8),'Codex'),{five:2,week:1,plan:1})

  // 3+ samples use nearest-rank P75 per AI and window.
  const jobs=[
    ...uses('Codex','five',10,2,6,4),
    ...uses('Codex','week',9,1,5),
    ...uses('Grok','plan',8,2,4,6),
    ...uses('Claude','five',40,40,40)
  ]
  assert.deepEqual(talkUsageEstimate(jobs,'Codex'),{five:6,week:9,plan:1})
  assert.deepEqual(talkUsageEstimate(jobs,'Grok'),{five:2,week:1,plan:6})

  // talkLevel multipliers: deep 1.5, light 0.7, balanced/auto/other 1.
  assert.deepEqual(talkUsageEstimate([],'Codex',{talkLevel:'deep'}),{five:3,week:1.5,plan:1.5})
  const light=talkUsageEstimate([],'Codex',{talkLevel:'light'})
  assert(Math.abs(light.five-1.4)<1e-12)
  assert(Math.abs(light.week-0.7)<1e-12)
  assert(Math.abs(light.plan-0.7)<1e-12)
  for(const talkLevel of ['auto','balanced',undefined,'unknown']){
    assert.deepEqual(talkUsageEstimate([],'Codex',{talkLevel}),{five:2,week:1,plan:1})
  }

  // Call count multiplier (current opinions = 1, future multi-round = round count).
  assert.deepEqual(talkUsageEstimate([],'Codex',{calls:3}),{five:6,week:3,plan:3})
  assert.deepEqual(talkUsageEstimate([],'Codex',{talkLevel:'deep',calls:2}),{five:6,week:3,plan:3})
  const lightTwo=talkUsageEstimate(uses('Codex','week',3,3,3),'Codex',{talkLevel:'light',calls:2})
  assert(Math.abs(lightTwo.week-4.2)<1e-12)
})

test('참여 판정 경계값: 같은 값은 참여하고 조금 부족하면 제외하며 부동소수점 오차로 탈락하지 않는다',()=>{
  // 2.5h left in 5h window -> floor 15%; fallback estimate five=2%p -> threshold 17%.
  const q=five=>({Codex:{five,fiveResetAt:NOW+2.5*HOUR,week:80,weekResetAt:NOW+3.5*DAY}})
  const exact=talkQuotaCheck('Codex',{quota:q(17),reserve:30,now:NOW})
  assert.equal(exact.allowed,true)
  assert.equal(exact.excluded,null)

  const short=talkQuotaCheck('Codex',{quota:q(16.99),reserve:30,now:NOW})
  assert.equal(short.allowed,false)
  assert.deepEqual(short.excluded,{
    name:'Codex',
    reason:TALK_QUOTA_REASON,
    window:'five',
    remaining:16.99,
    floor:15,
    estimate:2,
    detail:'토의 예상 사용량 2%p를 쓰면 보존 기준 아래로 내려감'
  })

  // IEEE 754 classic 0.1 + 0.2 = 0.30000000000000004 must not reject remaining = 0.3.
  const tenth=uses('Codex','week',0.2,0.2,0.2)
  const fpExact=talkQuotaCheck('Codex',{
    quota:{Codex:{week:0.3,weekResetAt:NOW+0.1/30*7*DAY}},
    jobs:tenth,
    reserve:30,
    now:NOW
  })
  assert.equal(fpExact.allowed,true)

  // Fractional floor (30 * 2/7) + light estimate (3 * 0.7 = 2.0999999999999996).
  const three=uses('Codex','week',3,3,3)
  const floor=30*2/7
  const eqFractional=talkQuotaCheck('Codex',{
    quota:{Codex:{week:floor+2.1,weekResetAt:NOW+2*DAY}},
    jobs:three,
    talkLevel:'light',
    reserve:30,
    now:NOW
  })
  assert.equal(eqFractional.allowed,true)

  const shortFractional=talkQuotaCheck('Codex',{
    quota:{Codex:{week:floor+2.09,weekResetAt:NOW+2*DAY}},
    jobs:three,
    talkLevel:'light',
    reserve:30,
    now:NOW
  })
  assert.equal(shortFractional.allowed,false)
  assert.equal(shortFractional.excluded.estimate,2.1)
  assert.equal(shortFractional.excluded.detail,'토의 예상 사용량 2.1%p를 쓰면 보존 기준 아래로 내려감')
})

test('창별 판정: five·week·plan 중 하나라도 부족하면 막힌 창을 보고한다',()=>{
  // five passes, week fails (floor 15 + estimate 1 = 16).
  const weekFail=talkQuotaCheck('Codex',{
    quota:{Codex:{five:90,fiveResetAt:NOW+2.5*HOUR,week:15.5,weekResetAt:NOW+3.5*DAY}},
    reserve:30,
    now:NOW
  })
  assert.equal(weekFail.allowed,false)
  assert.deepEqual(weekFail.excluded,{
    name:'Codex',
    reason:'talk-quota',
    window:'week',
    remaining:15.5,
    floor:15,
    estimate:1,
    detail:'토의 예상 사용량 1%p를 쓰면 보존 기준 아래로 내려감'
  })

  // Grok plan window: 3.5d left -> floor 15, fallback plan estimate 1 -> threshold 16.
  const grokOk=talkQuotaCheck('Grok',{
    quota:{Grok:{planRemaining:16,planResetAt:NOW+3.5*DAY}},
    reserve:30,
    now:NOW
  })
  assert.equal(grokOk.allowed,true)

  const grokFail=talkQuotaCheck('Grok',{
    quota:{Grok:{planRemaining:15.9,planResetAt:NOW+3.5*DAY}},
    reserve:30,
    now:NOW
  })
  assert.equal(grokFail.allowed,false)
  assert.equal(grokFail.excluded.window,'plan')
  assert.equal(grokFail.excluded.remaining,15.9)
  assert.equal(grokFail.excluded.floor,15)
  assert.equal(grokFail.excluded.estimate,1)

  // Both windows fail -> reports the tighter window (larger shortfall).
  const bothFail=talkQuotaCheck('Codex',{
    quota:{Codex:{five:16,fiveResetAt:NOW+2.5*HOUR,week:12,weekResetAt:NOW+3.5*DAY}},
    reserve:30,
    now:NOW
  })
  assert.equal(bothFail.allowed,false)
  assert.equal(bothFail.excluded.window,'week')
})

test('보존 설정이 0이면 예상 사용량만 검사하고 보존 기준 언급 없는 사실 문구를 쓴다',()=>{
  const quota={Codex:{five:2,fiveResetAt:NOW+2.5*HOUR,week:1,weekResetAt:NOW+3.5*DAY}}
  assert.equal(talkQuotaCheck('Codex',{quota,reserve:0,now:NOW}).allowed,true)

  const shortFive=talkQuotaCheck('Codex',{
    quota:{Codex:{five:1.9,fiveResetAt:NOW+2.5*HOUR,week:10,weekResetAt:NOW+3.5*DAY}},
    reserve:0,
    now:NOW
  })
  assert.equal(shortFive.allowed,false)
  assert.deepEqual(shortFive.excluded,{
    name:'Codex',
    reason:'talk-quota',
    window:'five',
    remaining:1.9,
    floor:0,
    estimate:2,
    detail:'남은 양이 토의 예상 사용량 2%p보다 적음'
  })
  assert.doesNotMatch(shortFive.excluded.detail,/보존 기준/)

  // Deep increases estimate to 3%p -> 2.5% remaining fails even with reserve 0.
  const deepZero=talkQuotaCheck('Codex',{
    quota:{Codex:{five:2.5,week:10}},
    talkLevel:'deep',
    reserve:0,
    now:NOW
  })
  assert.equal(deepZero.allowed,false)
  assert.equal(deepZero.excluded.estimate,3)
  assert.equal(deepZero.excluded.detail,'남은 양이 토의 예상 사용량 3%p보다 적음')
})

test('사용량 정보가 없는 창은 기존 보존 규칙과 같게 처리한다',()=>{
  // Only one window known: the missing window does not block.
  assert.equal(talkQuotaCheck('Codex',{quota:{Codex:{five:50}},reserve:30,now:NOW}).allowed,true)
  assert.equal(talkQuotaCheck('Codex',{quota:{Codex:{week:50}},reserve:30,now:NOW}).allowed,true)

  // All windows missing: allowed when reserve is 0, blocked when reserve > 0.
  assert.equal(talkQuotaCheck('Codex',{quota:{Codex:{}},reserve:0,now:NOW}).allowed,true)
  assert.equal(talkQuotaCheck('Codex',{quota:{},reserve:0,now:NOW}).allowed,true)

  const unknownBlocked=talkQuotaCheck('Codex',{quota:{Codex:{}},reserve:30,now:NOW})
  assert.equal(unknownBlocked.allowed,false)
  assert.deepEqual(unknownBlocked.excluded,{
    name:'Codex',
    reason:'talk-quota',
    window:null,
    remaining:null,
    floor:30,
    estimate:null,
    detail:'잔여량 미확인으로 보존 한도 적용'
  })
})

test('talkLevel과 calls 배수, allowance 차감이 참여 판정에 반영된다',()=>{
  // Floor 15%: auto needs 17, deep needs 18, light needs 16.4, calls=3 needs 21.
  const check=(five,extra={})=>talkQuotaCheck('Codex',{
    quota:{Codex:{five,fiveResetAt:NOW+2.5*HOUR,week:80,weekResetAt:NOW+3.5*DAY}},
    reserve:30,
    now:NOW,
    ...extra
  })
  assert.equal(check(16.4,{talkLevel:'light'}).allowed,true)
  assert.equal(check(16.39,{talkLevel:'light'}).allowed,false)
  assert.equal(check(17.99,{talkLevel:'deep'}).allowed,false)
  assert.equal(check(18,{talkLevel:'deep'}).allowed,true)
  assert.equal(check(20.9,{calls:3}).allowed,false)
  assert.equal(check(21,{calls:3}).allowed,true)
  assert.equal(check(20.9,{calls:3}).excluded.detail,'토의 예상 사용량 6%p를 쓰면 보존 기준 아래로 내려감')

  // Running job on Codex deducts 2%p via allowance; excluding own job ID avoids double deduction.
  const mine={id:'mine',status:'실행 중',mode:'Talk',steps:[{name:'Codex',status:'실행 중'}]}
  const other={id:'other',status:'실행 중',mode:'Auto',steps:[{name:'Codex',status:'실행 중'}]}
  assert.equal(check(17,{jobs:[mine],exclude:'mine'}).allowed,true)
  assert.equal(check(18.9,{jobs:[mine,other],exclude:'mine'}).allowed,false)
  assert.equal(check(18.9,{jobs:[mine,other],exclude:'mine'}).excluded.remaining,16.9)
  assert.equal(check(19,{jobs:[mine,other],exclude:'mine'}).allowed,true)
})

test('talkStyle이 critique이면 문턱을 적용하지 않는다',()=>{
  const tightQuota={
    Codex:{five:1,fiveResetAt:NOW+4*HOUR,week:1,weekResetAt:NOW+6*DAY},
    Grok:{planRemaining:0,planResetAt:NOW+6*DAY}
  }
  const single=talkQuotaCheck('Codex',{talkStyle:'critique',talkLevel:'deep',calls:5,quota:tightQuota,reserve:30,now:NOW})
  assert.deepEqual(single,{allowed:true,excluded:null,windows:[],estimates:null})

  const filtered=filterTalkParticipants(['Codex','Grok'],{
    talkStyle:'critique',
    talkLevel:'deep',
    calls:5,
    quota:tightQuota,
    reserve:{Codex:30,Grok:30},
    now:NOW
  })
  assert.deepEqual(filtered,{eligible:['Codex','Grok'],excluded:[]})
})

test('filterTalkParticipants는 후보 풀을 참여 가능과 탈락 목록으로 나눈다',()=>{
  const quota={
    Codex:{five:17,fiveResetAt:NOW+2.5*HOUR,week:80,weekResetAt:NOW+3.5*DAY},
    Claude:{five:16,fiveResetAt:NOW+2.5*HOUR,week:80,weekResetAt:NOW+3.5*DAY},
    Grok:{planRemaining:0.5,planResetAt:NOW+3.5*DAY},
    Gemini:undefined
  }
  const res=filterTalkParticipants(['Codex','Claude','Grok','Gemini','Codex'],{
    quota,
    reserve:{Codex:30,Claude:30,Grok:0,Gemini:0},
    now:NOW
  })
  assert.deepEqual(res.eligible,['Codex','Gemini'])
  assert.deepEqual(res.excluded,[
    {
      name:'Claude',
      reason:'talk-quota',
      window:'five',
      remaining:16,
      floor:15,
      estimate:2,
      detail:'토의 예상 사용량 2%p를 쓰면 보존 기준 아래로 내려감'
    },
    {
      name:'Grok',
      reason:'talk-quota',
      window:'plan',
      remaining:0.5,
      floor:0,
      estimate:1,
      detail:'남은 양이 토의 예상 사용량 1%p보다 적음'
    }
  ])
})

test('기존 라우팅 및 보존 함수의 결과는 변하지 않는다',()=>{
  const weekLow={five:80,fiveResetAt:NOW+HOUR,week:24,weekResetAt:NOW+6*DAY}
  const fiveExact={five:6,fiveResetAt:NOW+HOUR}
  assert(Math.abs(windowEffectiveReserve(6*DAY,7*DAY,30)-30*6/7)<1e-9)
  assert.equal(reserveAllows(weekLow,30,NOW),false)
  assert.equal(reserveAllows(fiveExact,30,NOW),false)
  assert.equal(reserveAllows({five:6.1,fiveResetAt:NOW+HOUR},30,NOW),true)
  assert.equal(reserveAllows({},30,NOW),false)
  assert.equal(reserveAllows({},0,NOW),true)
  assert(Math.abs(effectiveReserve(weekLow,30,NOW)-30*6/7)<1e-9)
  assert.equal(tightestWindow(weekLow,30,NOW).key,'week')
  assert.equal(reserveHeadroom(weekLow,30,NOW),0)
  assert.deepEqual(
    recoveryCandidates(['Codex'],{Codex:weekLow},{Codex:30},{Codex:10},{},NOW),
    ['Codex']
  )

  const quota={Codex:{five:90,fiveResetAt:NOW+4.5*HOUR},Gemini:{five:60,fiveResetAt:NOW+HOUR}}
  const job={prompt:'일반 개발',now:NOW}
  const rows=recommend(['Codex','Gemini'],{},quota,job)
  assert.equal(rows[0].name,'Codex')
  assert.equal(balance(rows,job,quota)[0].name,'Gemini')
})
