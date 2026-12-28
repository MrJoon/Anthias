import test from 'node:test'
import assert from 'node:assert/strict'
import {AgentHealth,exclusion,pauseMessage} from '../server/jobs/runner.js'
import {RETRY_MS,limitOf,pauseLabel,pauseMessage as exhaustionPauseMessage} from '../server/ai/exhaustion.js'

const MIN=60000,HOUR=60*MIN,DAY=24*HOUR
const T=new Date(2026,11,25,9,0).getTime()
const LIMIT='한도 도달',AUTH='인증 필요'

// `read` measures at `at` and applies the reading at the same moment.
function limited(name='Codex'){
  const health=new AgentHealth()
  health.record(name,{limited:true},T)
  return {
    health,
    read:(reading,at=T+1000)=>health.updateLimit(name,reading,{measuredAt:at,now:at}),
    pause:(now=T+2000)=>health.snapshot(now)[name]
  }
}

test('a used-up window pauses the AI until it resets',()=>{
  for(const [window,reading,resetAt] of [
    ['week',{five:60,fiveResetAt:T+HOUR,week:0,weekResetAt:T+2*DAY},T+2*DAY],
    ['five',{five:0,fiveResetAt:T+3*HOUR,week:40,weekResetAt:T+2*DAY},T+3*HOUR],
    ['plan',{planRemaining:0,planResetAt:T+4*DAY},T+4*DAY]
  ]){
    const {read,pause}=limited()
    assert.equal(read(reading),'limited')
    assert.deepEqual(pause(),{reason:LIMIT,until:resetAt,windows:[{window,resetAt}],recheck:false})
    assert.equal(pause(resetAt-1).until,resetAt)
  }
})

test('two used-up windows pause the AI until the later reset',()=>{
  for(const [five,week] of [[T+3*HOUR,T+2*DAY],[T+3*HOUR,T+HOUR]]){
    const {read,pause}=limited()
    read({five:0,fiveResetAt:five,week:0,weekResetAt:week})
    assert.equal(pause().until,Math.max(five,week))
    assert.deepEqual(pause().windows.map(w=>w.window),['five','week'])
  }
})

test('without a used-up window that has a coming reset, the pause stays at 15 minutes and ends by itself',()=>{
  for(const reading of [undefined,null,{},{week:0},{week:0,weekResetAt:NaN},{week:0,weekResetAt:Infinity},{week:0,weekResetAt:'soon'},{week:0,weekResetAt:0},{week:0,weekResetAt:-1},
    {week:0,weekResetAt:T-HOUR},{week:0,weekResetAt:T+1000},{five:30,fiveResetAt:T+HOUR,week:40,weekResetAt:T+DAY}]){
    const {read,pause}=limited()
    assert.equal(read(reading),null)
    assert.deepEqual(pause(),{reason:LIMIT,until:T+15*MIN})
    assert.equal(pause(T+15*MIN),undefined)
  }
  // Once a post-limit reading shows remaining quota, a later unrelated 0% reading does not convert the 15-minute pause.
  const {health,read,pause}=limited()
  assert.equal(read({five:90,fiveResetAt:T+4*HOUR,week:90,weekResetAt:T+6*DAY},T+1000),null)
  assert.equal(read({five:90,fiveResetAt:T+4*HOUR,week:0,weekResetAt:T+6*DAY},T+2000),null)
  assert.deepEqual(pause(T+3000),{reason:LIMIT,until:T+15*MIN})
  // A fresh limit refusal can still extend to the used-up window.
  health.record('Codex',{limited:true},T+4000)
  assert.equal(read({five:90,fiveResetAt:T+4*HOUR,week:0,weekResetAt:T+6*DAY},T+5000),'limited')
  assert.deepEqual(pause(T+6000),{reason:LIMIT,until:T+6*DAY,windows:[{window:'week',resetAt:T+6*DAY}],recheck:false})
})

test('each window has its own cap, applied before the latest end is chosen',()=>{
  const now=T+1000
  for(const [reading,until] of [
    [{five:0,fiveResetAt:T+30*HOUR},now+5*HOUR],
    [{week:0,weekResetAt:T+30*DAY},now+7*DAY],
    [{planRemaining:0,planResetAt:T+30*DAY},now+7*DAY],
    [{five:0,fiveResetAt:T+3*DAY,week:0,weekResetAt:T+DAY},T+DAY]
  ]){
    const {read,pause}=limited()
    read(reading,now)
    assert.equal(pause().until,until)
  }
})

test('after the reset the AI stays paused until a reading shows quota again',()=>{
  const reset=T+3*HOUR,{read,pause}=limited()
  read({five:0,fiveResetAt:reset})
  assert.deepEqual(pause(reset),{reason:LIMIT,until:reset+15*MIN,windows:[{window:'five',resetAt:reset}],recheck:true})
  assert.equal(read({five:100,fiveResetAt:reset+5*HOUR},reset+MIN),'released')
  assert.equal(pause(reset+MIN),undefined)
})

test('a reading above 0% also lifts the pause before the reset',()=>{
  const {read,pause}=limited()
  read({week:0,weekResetAt:T+2*DAY})
  assert.equal(read({week:20,weekResetAt:T+7*DAY},T+HOUR),'released')
  assert.equal(pause(T+HOUR),undefined)
})

test('an AI that is still used up waits for the new reset',()=>{
  const reset=T+3*HOUR,{read,pause}=limited()
  read({five:0,fiveResetAt:reset})
  assert.equal(read({five:0,fiveResetAt:reset+2*HOUR},reset+MIN),'limited')
  assert.equal(pause(reset+2*MIN).until,reset+2*HOUR)
  assert.equal(pause(reset+2*MIN).recheck,false)
})

test('an AI that is still used up with no coming reset is checked again every five minutes',()=>{
  const reset=T+3*HOUR
  for(const reading of [{five:0,fiveResetAt:reset},{five:0}]){
    const {read,pause}=limited()
    read({five:0,fiveResetAt:reset})
    // Longer than the 15-minute fallback: every reading of 0% renews the pause.
    for(let at=reset+MIN;at<reset+HOUR;at+=RETRY_MS){
      assert.equal(read(reading,at),'limited')
      assert.equal(pause(at).until,at+RETRY_MS)
      assert.equal(pause(at).recheck,true)
    }
  }
})

test('without readings the AI may be tried 15 minutes after the reset, and every 15 minutes after a refusal',()=>{
  const reset=T+3*HOUR,{health,read,pause}=limited()
  read({five:0,fiveResetAt:reset})
  assert.equal(read({},reset+MIN),null)
  assert.ok(pause(reset+15*MIN-1))
  assert.equal(pause(reset+15*MIN),undefined)
  const again=reset+16*MIN
  health.record('Codex',{limited:true},again)
  assert.deepEqual(pause(again),{reason:LIMIT,until:again+15*MIN})
  assert.equal(pause(again+15*MIN),undefined)

  // Even without snapshot() in between, an expired windowed pause is not revived by a late reading.
  const late=limited('Claude')
  late.read({five:0,fiveResetAt:reset})
  assert.equal(late.read({five:0},reset+15*MIN),null)
  assert.equal(late.pause(reset+15*MIN),undefined)
})

test('a reading that leaves out the used-up window proves nothing about it',()=>{
  const {read,pause}=limited()
  read({five:0,fiveResetAt:T+HOUR,week:0,weekResetAt:T+2*DAY})
  assert.equal(read({five:90},T+2*HOUR),null)
  assert.equal(read({five:0,fiveResetAt:T+4*HOUR},T+2*HOUR),'limited')
  assert.equal(pause(T+2*HOUR).until,T+2*DAY)
  // Canonical five -> week order is preserved even when a partial reading updates only week.
  assert.equal(read({week:0,weekResetAt:T+3*DAY},T+3*HOUR),'limited')
  assert.deepEqual(pause(T+3*HOUR).windows.map(w=>w.window),['five','week'])
  assert.equal(pause(T+3*HOUR).until,T+3*DAY)
})

test('readings older than the failure or than the last reading are ignored',()=>{
  const reset=T+2*DAY,{health,read,pause}=limited()
  assert.equal(read({week:0,weekResetAt:reset},T-1),null)
  assert.equal(health.updateLimit('Codex',{week:0,weekResetAt:reset},{now:T+1000}),null)
  assert.equal(health.updateLimit('Codex',{week:0,weekResetAt:reset},{measuredAt:NaN,now:T+1000}),null)
  assert.equal(health.updateLimit('Codex',{week:0,weekResetAt:reset},{measuredAt:Infinity,now:T+1000}),null)
  assert.equal(pause().until,T+15*MIN)
  assert.equal(read({week:0,weekResetAt:reset},T+5000),'limited')
  assert.equal(health.updateLimit('Codex',{week:50},{measuredAt:T-1,now:T+HOUR}),null)
  assert.equal(health.updateLimit('Codex',{week:50},{measuredAt:T+4000,now:T+HOUR}),null)
  // Re-applying the same cached reading after reset must not extend the pause forever.
  assert.equal(health.updateLimit('Codex',{week:0,weekResetAt:reset,checkedAt:T+5000},{now:reset+MIN}),null)
  // Claude's cached reading carries its own time.
  assert.equal(health.updateLimit('Codex',{week:50,checkedAt:T-1},{now:T+HOUR}),null)
  assert.equal(pause(T+HOUR).until,reset)
  assert.equal(health.updateLimit('Codex',{week:50,checkedAt:T+HOUR},{now:T+HOUR}),'released')
})

test('another refusal keeps the known reset, and a success lifts the pause',()=>{
  const reset=T+2*DAY,{health,read,pause}=limited()
  read({week:0,weekResetAt:reset})
  health.record('Codex',{limited:true},T+HOUR)
  assert.equal(pause(T+HOUR).until,reset)
  assert.equal(read({week:50},T+HOUR-1),null)
  health.record('Codex',{ok:true},T+2*HOUR)
  assert.equal(pause(T+2*HOUR),undefined)
})

test('readings never change a sign-in pause',()=>{
  const health=new AgentHealth(),at={measuredAt:T+1000,now:T+1000}
  health.record('Claude',{auth:true},T)
  const auth={reason:AUTH,until:T+30*MIN}
  for(const reading of [{week:0,weekResetAt:T+DAY},{week:80}]){
    assert.equal(health.updateLimit('Claude',reading,at),null)
    assert.deepEqual(health.snapshot(T+1000).Claude,auth)
  }
  // With both pauses, only the limit follows the reading.
  health.record('Claude',{limited:true},T)
  health.record('Claude',{auth:true},T)
  assert.equal(health.updateLimit('Claude',{week:0,weekResetAt:T+DAY},at),'limited')
  assert.deepEqual(health.snapshot(T+1000).Claude,auth)
  assert.equal(health.snapshot(T+30*MIN).Claude.until,T+DAY)
  assert.equal(health.updateLimit('Unknown',{week:0,weekResetAt:T+DAY},at),null)
})

test('the pause text names the window and its end',()=>{
  assert.equal(pauseMessage,exhaustionPauseMessage)
  const week=new Date(2026,11,27,7,1).getTime(),today=new Date(2026,11,25,12,5).getTime()
  const label=(reading,now)=>{
    const {read,pause}=limited()
    read(reading)
    return pauseLabel(pause(now),now)
  }
  const message=(reading,now,hasRemaining=false)=>{
    const {read,pause}=limited()
    read(reading)
    return pauseMessage(pause(now),hasRemaining,now)
  }
  assert.equal(label({week:0,weekResetAt:week},T+2000),'주간 한도 · 12월 27일 07:01까지')
  assert.equal(label({five:0,fiveResetAt:today},T+2000),'5시간 한도 · 12:05까지')
  assert.equal(label({planRemaining:0,planResetAt:week},T+2000),'요금제 한도 · 12월 27일 07:01까지')
  assert.equal(label({five:0,fiveResetAt:today,week:0,weekResetAt:week},T+2000),'5시간·주간 한도 · 12월 27일 07:01까지')
  assert.equal(label({five:0,fiveResetAt:today},today),'5시간 한도 · 재확인 필요')
  assert.equal(label({},T+2000),'')
  assert.equal(pauseLabel({reason:AUTH,until:week,windows:[{window:'week',resetAt:week}]},T),'')
  assert.equal(pauseLabel(undefined),'')

  assert.equal(message({week:0,weekResetAt:week},T+2000),'주간 한도 · 12월 27일 07:01까지')
  assert.equal(message({five:0,fiveResetAt:today},T+2000),'5시간 한도 · 12:05까지')
  assert.equal(message({planRemaining:0,planResetAt:week},T+2000),'요금제 한도 · 12월 27일 07:01까지')
  assert.equal(message({five:0,fiveResetAt:today,week:0,weekResetAt:week},T+2000),'5시간·주간 한도 · 12월 27일 07:01까지')
  assert.equal(message({five:0,fiveResetAt:today},today),'5시간 한도 · 재확인 필요')
  // Unknown cause window keeps the existing pauseMessage wording.
  assert.equal(message({},T+2000,false),'한도 응답을 받아 09:15까지 배정하지 않습니다.')
  assert.equal(message({},T+2000,true),'잔량은 남아 있지만 한도 응답을 받아 09:15까지 배정하지 않습니다.')
  assert.equal(pauseMessage({reason:LIMIT},false,T),'한도 응답을 받아 일시 배정하지 않습니다.')
  assert.equal(pauseMessage({reason:LIMIT},true,T),'잔량은 남아 있지만 한도 응답을 받아 일시 배정하지 않습니다.')
  // Sign-in pause wording stays unchanged even if extra fields are passed.
  assert.equal(pauseMessage({reason:AUTH,until:T+30*MIN},false,T),'인증이 필요해 09:30까지 배정하지 않습니다.')
  assert.equal(pauseMessage({reason:AUTH,until:T+30*MIN,windows:[{window:'week',resetAt:week}]},false,T),'인증이 필요해 09:30까지 배정하지 않습니다.')
  assert.equal(pauseMessage({reason:AUTH},false,T),'인증이 필요해 일시 배정하지 않습니다.')
  assert.equal(pauseMessage(undefined),'')
})

test('an extended pause stays isolated in snapshots, reads as a usage limit, and preserves exclusion compatibility',()=>{
  const reset=T+2*DAY,{read,pause}=limited()
  const plain=pause()
  assert.deepEqual(exclusion({name:'Codex',pause:plain},T+2000),{name:'Codex',reason:'paused',until:T+15*MIN,detail:'한도 도달로 일시정지'})
  read({week:0,weekResetAt:reset})
  const snap=pause()
  snap.windows[0].resetAt=0
  snap.windows.push({window:'five',resetAt:0})
  assert.deepEqual(pause().windows,[{window:'week',resetAt:reset}])
  const provider={name:'Codex',installed:true,enabled:true,status:'사용 가능'}
  assert.equal(limitOf(provider,{quota:{},pause:pause(),now:T+2000}).resetAt,reset)
  assert.deepEqual(exclusion({name:'Codex',pause:pause()},T+2000),{
    name:'Codex',reason:'paused',until:reset,detail:'한도 도달로 일시정지',windows:[{window:'week',resetAt:reset}],recheck:false
  })
})
