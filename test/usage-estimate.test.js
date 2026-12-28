import test from 'node:test'
import assert from 'node:assert/strict'
import {estimateUsage,estimatedHold} from '../server/ai/usage-estimate.js'
import {allowance} from '../public/allocation.js'
import {reserveAllows} from '../public/routing.js'
import {observe} from '../server/ai/savings.js'

const HOUR=3600000,DAY=24*HOUR
const NOW=Date.UTC(2026,0,1)
// One finished task that called one AI once, with the change its usage reading recorded.
const used=(name,window,delta,extra={})=>({status:'완료',steps:[{name,status:'완료'}],
  meter:{used:[name],rows:{[name]:{[window]:{start:90,end:90-delta,delta}}}},...extra})
const uses=(name,window,...deltas)=>deltas.map(delta=>used(name,window,delta))

test('기록이 3건 미만이면 기본값, 3건부터 기록을 쓴다',()=>{
  for(const [name,window,fallback] of [['Codex','five',2],['Codex','week',1],['Grok','plan',1]]){
    assert.equal(estimateUsage([],name,window),fallback)
    assert.equal(estimateUsage(uses(name,window,7,7),name,window),fallback)
    assert.equal(estimateUsage(uses(name,window,7,7,7),name,window),7)
  }
})

test('P75는 정렬되지 않은 기록에서 ceil(0.75n)번째 값이다',()=>{
  const p75=(...deltas)=>estimateUsage(uses('Codex','week',...deltas),'Codex','week')
  assert.equal(p75(9,1,5),9)
  assert.equal(p75(8,2,6,4),6)
  assert.equal(p75(5,1,4,2,3),4)
  // Numeric order: as text, 10 would sort before 2.
  assert.equal(p75(10,2,9,1),9)
  assert.equal(p75(80,10,70,20,60,30,50,40),60)
})

test('다른 AI나 다른 창의 기록은 섞이지 않는다',()=>{
  const jobs=[...uses('Codex','five',6,6,6),...uses('Codex','week',3,3,3),...uses('Claude','five',40,40,40),
    ...uses('Claude','week',30,30),...uses('Grok','plan',20,20,20)]
  assert.equal(estimateUsage(jobs,'Codex','five'),6)
  assert.equal(estimateUsage(jobs,'Codex','week'),3)
  assert.equal(estimateUsage(jobs,'Claude','five'),40)
  assert.equal(estimateUsage(jobs,'Grok','plan'),20)
  // Two records of its own are too few, whatever the others recorded.
  assert.equal(estimateUsage(jobs,'Claude','week'),1)
  assert.equal(estimateUsage(jobs,'Codex','plan'),1)
  assert.equal(estimateUsage(jobs,'Gemini','five'),2)
})

test('초기화로 남은 양이 늘어난 기록과 못 쓰는 측정은 제외한다',()=>{
  const started=NOW-HOUR
  // Read by the same code as the server, so the record has its real shape.
  const metered=(before,after,resets=[NOW+DAY,NOW+DAY])=>{
    const job={status:'완료',started,steps:[{name:'Codex',status:'완료'}]}
    job.meter=observe(job,{Codex:{week:before,weekResetAt:resets[0]}},{Codex:{week:after,weekResetAt:resets[1]}},NOW)
    return job
  }
  const bad=[metered(10,95),metered(90,40,[NOW-1,NOW+7*DAY]),used('Codex','week',-85),
    {...used('Codex','week',50),meter:{reason:'동시 실행'},weekUsed:{Codex:50}},
    // A row whose balance rose is dropped even if it claims a decrease.
    {...used('Codex','week',50),meter:{used:['Codex'],rows:{Codex:{week:{start:10,end:95,delta:50}}}}}]
  assert.equal(bad[0].meter.rows.Codex.week.reason,'잔여량 증가')
  assert.equal(bad[1].meter.rows.Codex.week.reason,'한도 창 변경')
  const good=[metered(90,86),metered(80,76)]
  // The bad records do not count towards the three either.
  assert.equal(estimateUsage([...bad,...good],'Codex','week'),1)
  assert.equal(estimateUsage([...bad,...good,metered(70,66)],'Codex','week'),4)
})

test('한 작업의 감소량은 실제 호출 수로 나눈다',()=>{
  const steps=[{name:'Codex',status:'완료'},{name:'Codex',status:'완료'},{name:'Grok',status:'완료'},{name:'Codex',status:'한도 도달'}]
  const jobs=[1,2,3].map(()=>used('Codex','week',6,{steps}))
  assert.equal(estimateUsage(jobs,'Codex','week'),3)
})

test('기준선보다 조금 높으면 예상 사용량 때문에 보류하고 충분히 높으면 허용한다',()=>{
  // Half of the week is left, so 30% is held at 15%.
  const week=pct=>({five:90,fiveResetAt:NOW+4*HOUR,week:pct,weekResetAt:NOW+3.5*DAY})
  assert.equal(reserveAllows(week(16),30,NOW),true)
  assert.deepEqual(estimatedHold([],'Codex',week(16),30,NOW),{name:'Codex',reserve:30,window:'week',floor:15,remainingBefore:16,estimate:1,
    detail:'보존 한도 적용 중 (설정 30%, 지금 기준 15%, 남은 16%, 이번 작업 예상 1%p 포함)'})
  assert.equal(estimatedHold([],'Codex',week(16.01),30,NOW),undefined)

  const heavy=uses('Codex','week',5,5,5)
  assert.match(estimatedHold(heavy,'Codex',week(20),30,NOW).detail,/남은 20%, 이번 작업 예상 5%p 포함/)
  assert.equal(estimatedHold(heavy,'Codex',week(20.01),30,NOW),undefined)

  // The other windows use their own default and floor: 30% x 2.5/5 and 30% x 3.5/7.
  const five=pct=>({five:pct,fiveResetAt:NOW+2.5*HOUR,week:90,weekResetAt:NOW+6*DAY})
  const held=estimatedHold([],'Codex',five(17),30,NOW)
  assert.equal(held.window,'five')
  assert.match(held.detail,/이번 작업 예상 2%p 포함/)
  assert.equal(estimatedHold([],'Codex',five(17.01),30,NOW),undefined)
  const plan=pct=>({planRemaining:pct,planResetAt:NOW+3.5*DAY})
  assert.equal(estimatedHold([],'Grok',plan(16),30,NOW).window,'plan')
  assert.equal(estimatedHold([],'Grok',plan(16.01),30,NOW),undefined)
})

test('실행 중인 다른 작업은 allowance로, 이번 호출은 예상 사용량으로 한 번씩만 뺀다',()=>{
  const step=[{name:'Codex',status:'실행 중'}]
  const mine={id:'mine',status:'실행 중',mode:'Auto',steps:step},other={id:'other',status:'실행 중',mode:'Auto',steps:step}
  // The same two steps the server takes right before a call.
  const hold=(week,jobs)=>estimatedHold(jobs,'Codex',
    allowance({Codex:{week,weekResetAt:NOW+3.5*DAY}},jobs,mine.id).Codex,30,NOW)
  // Floor 15%: 1%p for this call, plus 1%p for the other task. A second deduction would hold both.
  assert.equal(hold(16.5,[mine]),undefined)
  assert.equal(hold(17.5,[mine,other]),undefined)
  assert.equal(hold(16,[mine]).remainingBefore,16)
  const both=hold(17,[mine,other])
  assert.equal(both.remainingBefore,16)
  assert.equal(both.estimate,1)
})

test('보존 0이면 예상 사용량이 커도 보류하지 않고 입력을 바꾸지 않는다',()=>{
  const jobs=uses('Codex','week',50,50,50),q={five:3,week:3}
  for(const reserve of [0,undefined])assert.equal(estimatedHold(jobs,'Codex',q,reserve,NOW),undefined)
  assert.ok(estimatedHold(jobs,'Codex',q,1,NOW))
  assert.deepEqual(q,{five:3,week:3})
})
