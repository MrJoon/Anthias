import test from 'node:test'
import assert from 'node:assert/strict'
import {RETRY_MS,alternativesFor,exhaustedWindows,firstCheckAt,limitFor,limitLabel,limitOf,limitedAgents,rejection,waitText} from '../server/ai/exhaustion.js'

const HOUR=3600000,DAY=24*HOUR
// Local noon keeps the hours used below on the same day in every time zone.
const now=new Date(2030,0,10,12,0).getTime()
const at=(hour,minute=0,day=10)=>new Date(2030,0,day,hour,minute).getTime()
const ai=(name,more={})=>({name,installed:true,enabled:true,status:'사용 가능',...more})
const five=(resetAt=at(23,10))=>({five:0,fiveResetAt:resetAt,week:50,weekResetAt:at(9,0,14)})

test('5시간·주간·요금제 소진을 구분하고 각 창의 리셋 시각을 쓴다',()=>{
  const limit=quota=>limitOf(ai('A'),{quota,now})
  assert.deepEqual(limit(five()),{agent:'A',reason:'exhausted',windows:[{window:'five',resetAt:at(23,10)}],resetAt:at(23,10)})
  assert.deepEqual(limit({five:50,fiveResetAt:at(23),week:0,weekResetAt:at(9,0,14)}),
    {agent:'A',reason:'exhausted',windows:[{window:'week',resetAt:at(9,0,14)}],resetAt:at(9,0,14)})
  assert.deepEqual(limit({planRemaining:0,planResetAt:at(9,0,20)}),
    {agent:'A',reason:'exhausted',windows:[{window:'plan',resetAt:at(9,0,20)}],resetAt:at(9,0,20)})
  assert.equal(limit({five:1,week:1}),null)
  assert.equal(limit(undefined),null)
})

test('둘 다 소진이면 늦은 리셋 시각을 쓰고 모르는 시각은 null로 둔다',()=>{
  const both={five:0,fiveResetAt:at(15),week:0,weekResetAt:at(9,0,14)}
  assert.equal(limitOf(ai('A'),{quota:both,now}).resetAt,at(9,0,14))
  assert.equal(limitOf(ai('A'),{quota:{...both,weekResetAt:at(13)},now}).resetAt,at(15))
  const partly=limitOf(ai('A'),{quota:{...both,weekResetAt:undefined},now})
  assert.equal(partly.resetAt,at(15))
  assert.deepEqual(partly.windows[1],{window:'week',resetAt:null})
  assert.deepEqual(exhaustedWindows({five:0,fiveResetAt:NaN}),[{window:'five',resetAt:null}])
  assert.equal(limitOf(ai('A'),{quota:{five:0},now}).resetAt,null)
  // The status can be older than the reading.
  assert.deepEqual(limitOf(ai('A',{status:'한도 소진'}),{quota:{five:40},now}),{agent:'A',reason:'exhausted',windows:[],resetAt:null})
})

test('미설치·꺼짐·미허용·로그인 필요 AI는 소진으로 보지 않는다',()=>{
  const providers=[ai('A'),ai('B',{installed:false,status:'미설치'}),ai('C',{enabled:false,status:'사용 안 함'}),ai('D',{status:'로그인 필요'}),ai('E')]
  const quota=Object.fromEntries(providers.map(p=>[p.name,five()]))
  assert.deepEqual(limitedAgents({providers,quota,allowed:['A','B','C','D'],now}).map(l=>l.agent),['A'])
})

test('보존 한도에 걸린 창만 reserved로 알리고 실제 소진을 우선한다',()=>{
  const quota={five:90,fiveResetAt:now+4*HOUR,week:10,weekResetAt:now+6*DAY}
  assert.deepEqual(limitOf(ai('A'),{quota,reserve:30,now}),
    {agent:'A',reason:'reserved',windows:[{window:'week',resetAt:now+6*DAY}],resetAt:now+6*DAY})
  assert.equal(limitOf(ai('A'),{quota,reserve:0,now}),null)
  // The reserve shrinks near the reset, as in routing.
  assert.equal(limitOf(ai('A'),{quota:{...quota,weekResetAt:now+DAY},reserve:30,now}),null)
  assert.equal(limitOf(ai('A'),{quota:{...quota,five:0},reserve:30,now}).reason,'exhausted')
  assert.deepEqual(limitOf(ai('A'),{quota:{},reserve:30,now}),{agent:'A',reason:'reserved',windows:[],resetAt:null})
  assert.deepEqual(limitOf(ai('A'),{quota:{planRemaining:10,planResetAt:now+6*DAY},reserve:30,now}).windows,[{window:'plan',resetAt:now+6*DAY}])
  // Expected use of running tasks counts for the reserve only.
  assert.equal(limitOf(ai('A'),{quota:{week:40},effective:{week:20},reserve:30,now}).reason,'reserved')
  assert.equal(limitOf(ai('A'),{quota:{week:1},effective:{week:0},now}),null)
})

test('측정 없이 한도에 막힌 AI는 일시정지가 끝나는 시각을 쓰고 인증 정지는 제외한다',()=>{
  const until=now+15*60000
  assert.deepEqual(limitOf(ai('A'),{quota:{},pause:{reason:'한도 도달',until},now}),{agent:'A',reason:'exhausted',windows:[],resetAt:until})
  assert.equal(limitOf(ai('A'),{quota:{},reserve:30,pause:{reason:'인증 필요',until},now}),null)
})

test('지정 AI는 자기 시각, Auto는 가장 빨리 리셋되는 AI의 시각을 쓴다',()=>{
  const limits=limitedAgents({providers:[ai('A'),ai('B'),ai('C')],quota:{A:five(at(23,10)),B:five(at(18)),C:{five:0}},now})
  assert.equal(limitFor(limits,'A').resetAt,at(23,10))
  assert.equal(limitFor(limits).agent,'B')
  assert.equal(limitFor(limits,'없음'),null)
  assert.equal(limitFor([]),null)
  assert.equal(limitFor(limits.filter(l=>l.agent==='C')).resetAt,null)
})

test('거절 응답은 지정 AI의 사유, 리셋 시각, 대안을 담는다',()=>{
  const limits=limitedAgents({providers:[ai('Codex'),ai('Grok'),ai('Claude')],quota:{Codex:five(),Grok:{planRemaining:0}},now})
  const alternatives=alternativesFor({usable:['Codex','Claude','Grok','Gemini'],limits,paused:{Gemini:{}},agent:'Codex'})
  assert.deepEqual(alternatives,['Claude'])
  assert.deepEqual(rejection({limits,agent:'Codex',alternatives,reservable:true,now}),{
    error:'exhausted',
    message:'사용량이 소진되어 요청을 시작할 수 없습니다. Codex 5시간 한도 (23:10 리셋). 지금 쓸 수 있는 다른 AI: Claude.',
    exhausted:[{agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt:at(23,10)}],resetAt:at(23,10)}],
    resetAt:at(23,10),alternatives:['Claude'],reservable:true
  })
  const auto=rejection({limits,now})
  assert.deepEqual(auto.exhausted.map(l=>l.agent),['Codex','Grok'])
  assert.equal(auto.resetAt,at(23,10))
  assert.match(auto.message,/Grok 요금제 한도 \(리셋 시각 미확인\)/)
  assert.deepEqual([auto.alternatives,auto.reservable],[[],false])
  assert.equal(rejection({limits,agent:'Claude',now}),null)
  assert.equal(rejection({limits:[],now}),null)
  const held=limitedAgents({providers:[ai('A')],quota:{A:{week:5}},reserves:{A:30},now})
  assert.match(rejection({limits:held,now}).message,/^보존 한도 때문에 .*A 주간 보존 한도/)
})

test('첫 확인은 리셋 시각이고 모르거나 지났으면 5분 뒤다',()=>{
  assert.equal(firstCheckAt(now+1,now),now+1)
  assert.equal(firstCheckAt(now+.5,now),now+1)
  for(const unknown of [null,undefined,NaN,now,now-HOUR])assert.equal(firstCheckAt(unknown,now),now+RETRY_MS)
})

test('대기 사유 문구는 AI, 창, 확인 시각을 알린다',()=>{
  const wait=(quota,more={},reserve=0)=>{
    const limit=limitOf(ai('Codex'),{quota,reserve,now})
    return waitText({...limit,nextCheckAt:firstCheckAt(limit.resetAt,now),attempts:0,...more},now)
  }
  assert.equal(wait(five()),'사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인')
  assert.equal(wait(five(),{nextCheckAt:at(23,15),attempts:1}),'사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인')
  assert.equal(wait({week:0,weekResetAt:at(9,0,14)}),'사용량 리셋 대기 · Codex 주간 한도 · 1월 14일 09:00 이후 5분마다 확인')
  assert.equal(wait({five:0,week:0}),'사용량 리셋 대기 · Codex 5시간·주간 한도 · 리셋 시각 미확인 · 5분마다 확인')
  assert.equal(wait({week:5,weekResetAt:at(9,0,16)},{},30),'사용량 리셋 대기 · Codex 주간 보존 한도 · 1월 16일 09:00 이후 5분마다 확인')
  // A check that found a later reset still looks every five minutes.
  assert.equal(wait(five(),{nextCheckAt:now+RETRY_MS,attempts:2}),'사용량 리셋 대기 · Codex 5시간 한도 · 23:10 리셋 예정 · 5분마다 확인')
  assert.equal(limitLabel({agent:'Codex',reason:'exhausted',windows:[]}),'Codex 사용 한도')
})
