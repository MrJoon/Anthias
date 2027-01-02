import test from 'node:test'
import assert from 'node:assert/strict'
import {
  INCONCLUSIVE_LIMIT_MS,
  SCAN_RETRY_MS,
  check,
  createScanRetry,
  discover,
  reconcileScan
} from '../server/ai/providers.js'
import {AgentHealth} from '../server/jobs/runner.js'

const SEC=1000
const MIN=60*SEC

function makeError(props){
  return Object.assign(new Error(props.message||'failed'),props)
}

function fakeClock(start=1_800_000_000_000){
  let time=start,seq=0
  const timers=new Map()
  const unreffed=[]
  return {
    now:()=>time,
    setTime(next){time=next},
    advanceBy(ms){
      const target=time+ms
      while(timers.size){
        const [id,entry]=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at)[0]
        if(entry.at>target)break
        timers.delete(id)
        time=entry.at
        entry.fn()
      }
      time=target
    },
    activeCount:()=>timers.size,
    unreffedCount:()=>unreffed.length,
    setTimer(fn,delay){
      const id=++seq
      timers.set(id,{at:time+delay,fn})
      return {
        id,
        unref(){unreffed.push(id);return this}
      }
    },
    clearTimer(handle){
      if(handle)timers.delete(handle.id)
    }
  }
}

function statusOf(result,name){
  return result.providers.find(p=>p.name===name)
}

test('check는 정상 실패(비영 종료·ENOENT)와 답을 못 받음(시간 초과·자원 오류)을 구분한다',async()=>{
  assert.deepEqual(
    await check('codex',['login','status'],undefined,{exec:async()=>({stdout:'Logged in\n',stderr:''})}),
    {ok:true,inconclusive:false,output:'Logged in'}
  )
  assert.deepEqual(
    await check('codex',['login','status'],undefined,{exec:async()=>{throw makeError({code:1,killed:false,signal:null})}}),
    {ok:false,inconclusive:false,output:null}
  )
  assert.deepEqual(
    await check('which',['agy'],undefined,{exec:async()=>{throw makeError({code:'ENOENT'})}}),
    {ok:false,inconclusive:false,output:null}
  )
  for(const error of [
    makeError({killed:true,signal:'SIGTERM',code:null}),
    makeError({code:'ETIMEDOUT'}),
    makeError({code:'EAGAIN'}),
    makeError({code:'EMFILE'}),
    makeError({code:'ENFILE'}),
    makeError({code:'ENOMEM'}),
    makeError({code:'EBUSY'})
  ]){
    assert.deepEqual(
      await check('which',['agy'],undefined,{exec:async()=>{throw error}}),
      {ok:false,inconclusive:true,output:null}
    )
  }
})

test('discover는 시간 초과와 진짜 미설치·진짜 로그아웃을 구분하고 첫 확인 실패를 확인 필요로 둔다',async()=>{
  const timeout=()=>Promise.reject(makeError({killed:true,signal:'SIGTERM',code:null}))
  const exit1=()=>Promise.reject(makeError({code:1,killed:false,signal:null}))
  const claudeCache={cached:()=>({five:80,checkedAt:1000}),reason:()=>undefined}

  // Case 1: timeout on which(agy), codex login status, claude auth status; grok truly missing (exit 1).
  const first=await discover({},new Set(),claudeCache,{
    platform:'darwin',
    now:()=>5000,
    readQuotaImpl:async(names)=>({
      quota:names.includes('Claude')?{Claude:claudeCache.cached()}:{},
      quotaReasons:{Codex:'failed'}
    }),
    exec:async(cmd,args)=>{
      if(cmd==='which'&&args[0]==='agy')return timeout()
      if(cmd==='which'&&args[0]==='grok')return exit1()
      if(cmd==='which')return {stdout:'/usr/local/bin/'+args[0]+'\n',stderr:''}
      if(cmd==='codex'&&args[0]==='login')return timeout()
      if(cmd==='claude'&&args[0]==='auth')return timeout()
      return exit1()
    }
  })

  assert.deepEqual(first.inconclusive.sort(),['Claude','Codex','Gemini'])
  assert.equal(statusOf(first,'Gemini').status,'확인 필요')
  assert.equal(statusOf(first,'Gemini').ready,false)
  assert.equal(statusOf(first,'Gemini').canTest,true)
  assert.equal(statusOf(first,'Codex').status,'확인 필요')
  assert.equal(statusOf(first,'Codex').ready,false)
  assert.equal(statusOf(first,'Claude').status,'확인 필요')
  assert.equal(statusOf(first,'Claude').ready,false)
  assert.equal(first.claudeAccountStatus,undefined)
  assert.equal(statusOf(first,'Grok').status,'미설치')
  assert.equal(statusOf(first,'Grok').installed,false)
  assert.deepEqual(first.available,[])

  // Case 2: genuine logout (exit 1 for codex, loggedIn:false for claude) and genuine missing (exit 1 for agy).
  const signedOut=await discover({},new Set(),claudeCache,{
    platform:'darwin',
    now:()=>6000,
    readQuotaImpl:async()=>({quota:{},quotaReasons:{}}),
    exec:async(cmd,args)=>{
      if(cmd==='which'&&args[0]==='agy')return exit1()
      if(cmd==='which')return {stdout:'/usr/local/bin/'+args[0]+'\n',stderr:''}
      if(cmd==='codex'&&args[0]==='login')return exit1()
      if(cmd==='claude'&&args[0]==='auth')return {stdout:'{"loggedIn":false}',stderr:''}
      return exit1()
    }
  })

  assert.deepEqual(signedOut.inconclusive,[])
  assert.equal(statusOf(signedOut,'Gemini').status,'미설치')
  assert.equal(statusOf(signedOut,'Codex').status,'로그인 확인 필요')
  assert.equal(statusOf(signedOut,'Claude').status,'로그인 필요')
  assert.equal(signedOut.claudeAccountStatus,'로그인 필요')

  // Case 3: codex login status times out, but fresh quota reading succeeds -> conclusive usable.
  const codexQuotaOk=await discover({},new Set(),claudeCache,{
    platform:'darwin',
    now:()=>7000,
    readQuotaImpl:async()=>({quota:{Codex:{five:70,fiveResetAt:90_000}},quotaReasons:{}}),
    exec:async(cmd,args)=>{
      if(cmd==='which'&&args[0]==='codex')return {stdout:'/usr/local/bin/codex\n',stderr:''}
      if(cmd==='which')return exit1()
      if(cmd==='codex'&&args[0]==='login')return timeout()
      return exit1()
    }
  })
  assert.equal(codexQuotaOk.inconclusive.includes('Codex'),false)
  assert.equal(statusOf(codexQuotaOk,'Codex').status,'사용 가능')
  assert.equal(statusOf(codexQuotaOk,'Codex').ready,true)
})

test('reconcileScan은 답을 못 받은 AI의 직전 확인 행과 사용량 측정 시각을 유지하고 꺼 둔 AI를 우선한다',async()=>{
  const t0=1_800_000_000_000
  const claudeReading={five:88,fiveResetAt:t0+4*60*MIN,checkedAt:t0-MIN}
  const codexReading={five:75,fiveResetAt:t0+4*60*MIN}
  const geminiReading={week:90,weekResetAt:t0+24*60*MIN}

  const healthy=await discover({},new Set(['Gemini']),{cached:()=>claudeReading,reason:()=>undefined},{
    platform:'darwin',
    now:()=>t0,
    readQuotaImpl:async()=>({
      quota:{Codex:codexReading,Claude:claudeReading,Gemini:geminiReading},
      quotaReasons:{}
    }),
    exec:async(cmd,args)=>{
      if(cmd==='which')return {stdout:'/usr/local/bin/'+args[0]+'\n',stderr:''}
      if(cmd==='codex')return {stdout:'Logged in',stderr:''}
      if(cmd==='claude')return {stdout:'{"loggedIn":true,"subscriptionType":"max"}',stderr:''}
      throw makeError({code:1})
    }
  })
  assert.deepEqual(healthy.available.sort(),['Claude','Codex','Gemini'])

  // Next scan at t0 + 5m: all three time out under load, and user disabled Gemini in the meantime.
  const t1=t0+5*MIN
  const timeout=()=>Promise.reject(makeError({killed:true,signal:'SIGTERM',code:null}))
  const rawTimeout=await discover({Gemini:false},new Set(['Gemini']),{cached:()=>claudeReading,reason:()=>undefined},{
    platform:'darwin',
    now:()=>t1,
    readQuotaImpl:async()=>({quota:{},quotaReasons:{Codex:'failed'}}),
    exec:async(cmd,args)=>{
      if(cmd==='which'&&args[0]==='agy')return timeout()
      if(cmd==='which'&&args[0]==='grok')return {stdout:'/usr/local/bin/grok\n',stderr:''}
      if(cmd==='which')return {stdout:'/usr/local/bin/'+args[0]+'\n',stderr:''}
      if(cmd==='codex'||cmd==='claude')return timeout()
      throw makeError({code:1})
    }
  })

  const quotaMeasuredAt=new Map([['Codex',t0],['Claude',claudeReading.checkedAt],['Gemini',t0]])
  const inconclusiveSince=new Map()
  const merged=reconcileScan(rawTimeout,{
    providers:healthy.providers,
    quota:healthy.quota,
    quotaReasons:healthy.quotaReasons,
    quotaMeasuredAt,
    claudeAccountStatus:healthy.claudeAccountStatus
  },{
    enabled:{Gemini:false},
    inconclusiveSince
  })

  // Codex and Claude keep their previous confirmed rows and readings without changing measurement time.
  assert.equal(statusOf(merged,'Codex').status,'사용 가능')
  assert.equal(statusOf(merged,'Codex').ready,true)
  assert.equal(statusOf(merged,'Codex').installed,true)
  assert.deepEqual(merged.quota.Codex,codexReading)
  assert.equal(quotaMeasuredAt.get('Codex'),t0)
  assert.equal(merged.quotaReasons.Codex,undefined)

  assert.equal(statusOf(merged,'Claude').status,'사용 가능')
  assert.equal(statusOf(merged,'Claude').ready,true)
  assert.equal(merged.claudeAccountStatus,'사용 가능')
  assert.equal(merged.quota.Claude.checkedAt,claudeReading.checkedAt)

  // Disabled AI takes priority over keeping previous '사용 가능'.
  assert.equal(statusOf(merged,'Gemini').status,'사용 안 함')
  assert.equal(statusOf(merged,'Gemini').ready,false)
  assert.equal(statusOf(merged,'Gemini').enabled,false)
  assert.equal(merged.quota.Gemini,undefined)
  assert.deepEqual(merged.available.sort(),['Claude','Codex'])
})

test('직전 값이 한도 소진일 때 답을 못 받아도 초기화가 지난 소진은 quotaState로 다시 계산해 해제한다',()=>{
  const resetAt=1_800_000_000_000
  const measuredAt=resetAt-5*MIN
  const prev={
    providers:[
      {name:'Codex',installed:true,enabled:true,status:'한도 소진',ready:false,canTest:false,quotaStale:false},
      {name:'Claude',installed:true,enabled:true,status:'한도 소진',ready:false,canTest:false,quotaStale:false}
    ],
    quota:{
      Codex:{five:0,fiveResetAt:resetAt},
      Claude:{five:0,fiveResetAt:resetAt+30*MIN,checkedAt:measuredAt}
    },
    quotaReasons:{},
    quotaMeasuredAt:new Map([['Codex',measuredAt],['Claude',measuredAt]]),
    claudeAccountStatus:'사용 가능'
  }

  // Before Codex reset: stays '한도 소진'.
  const beforeReset=reconcileScan({
    checkedAt:resetAt-SEC,
    providers:[
      {name:'Codex',installed:true,enabled:true,status:'확인 필요',ready:false,canTest:true,quotaStale:false},
      {name:'Claude',installed:true,enabled:true,status:'확인 필요',ready:false,canTest:true,quotaStale:false}
    ],
    quota:{},
    quotaReasons:{},
    claudeAccountStatus:undefined,
    inconclusive:['Codex','Claude']
  },prev,{inconclusiveSince:new Map()})

  assert.equal(statusOf(beforeReset,'Codex').status,'한도 소진')
  assert.equal(beforeReset.quota.Codex.five,0)
  assert.equal(statusOf(beforeReset,'Claude').status,'한도 소진')

  // After Codex reset (Claude reset still in future): Codex becomes '확인 필요' with expired 0% stripped;
  // Claude stays '한도 소진'. Measurement timestamps are untouched.
  const afterReset=reconcileScan({
    checkedAt:resetAt+SEC,
    providers:[
      {name:'Codex',installed:true,enabled:true,status:'확인 필요',ready:false,canTest:true,quotaStale:false},
      {name:'Claude',installed:true,enabled:true,status:'확인 필요',ready:false,canTest:true,quotaStale:false}
    ],
    quota:{},
    quotaReasons:{},
    claudeAccountStatus:undefined,
    inconclusive:['Codex','Claude']
  },prev,{inconclusiveSince:new Map()})

  assert.equal(statusOf(afterReset,'Codex').status,'확인 필요')
  assert.equal(statusOf(afterReset,'Codex').ready,false)
  assert.equal(statusOf(afterReset,'Codex').canTest,true)
  assert.equal(statusOf(afterReset,'Codex').quotaStale,true)
  assert.equal('five' in afterReset.quota.Codex,false)
  assert.equal(afterReset.quota.Codex.fiveResetAt,resetAt)
  assert.equal(prev.quotaMeasuredAt.get('Codex'),measuredAt)

  assert.equal(statusOf(afterReset,'Claude').status,'한도 소진')
  assert.equal(afterReset.quota.Claude.five,0)
  assert.equal(afterReset.quota.Claude.checkedAt,measuredAt)
})

test('연속으로 답을 못 받아 10분이 넘으면 직전 값 대신 확인 필요로 바꾸고 성공하면 초기화한다',()=>{
  const t0=1_800_000_000_000
  const inconclusiveSince=new Map()
  const prev={
    providers:[
      {name:'Codex',installed:true,enabled:true,status:'사용 가능',ready:true,canTest:false,quotaStale:false},
      {name:'Claude',installed:true,enabled:true,status:'사용 가능',ready:true,canTest:false,quotaStale:false}
    ],
    quota:{Codex:{five:80},Claude:{five:90,checkedAt:t0-MIN}},
    quotaReasons:{},
    quotaMeasuredAt:new Map([['Codex',t0-MIN],['Claude',t0-MIN]]),
    claudeAccountStatus:'사용 가능'
  }
  const makeInconclusive=checkedAt=>({
    checkedAt,
    providers:[
      {name:'Codex',installed:true,enabled:true,status:'확인 필요',ready:false,canTest:true,quotaStale:false},
      {name:'Claude',installed:true,enabled:true,status:'확인 필요',ready:false,canTest:true,quotaStale:false}
    ],
    quota:{},
    quotaReasons:{},
    claudeAccountStatus:undefined,
    inconclusive:['Codex','Claude']
  })

  // First inconclusive at t0 -> keeps previous values.
  const first=reconcileScan(makeInconclusive(t0),prev,{inconclusiveSince})
  assert.deepEqual(first.available.sort(),['Claude','Codex'])

  // Just before 10 minutes -> still keeps previous values.
  const beforeLimit=reconcileScan(makeInconclusive(t0+INCONCLUSIVE_LIMIT_MS-1),{
    ...prev,providers:first.providers,quota:first.quota,claudeAccountStatus:first.claudeAccountStatus
  },{inconclusiveSince})
  assert.deepEqual(beforeLimit.available.sort(),['Claude','Codex'])

  // At 10 minutes -> switches to '확인 필요' and removes from available.
  const atLimit=reconcileScan(makeInconclusive(t0+INCONCLUSIVE_LIMIT_MS),{
    ...prev,providers:beforeLimit.providers,quota:beforeLimit.quota,claudeAccountStatus:beforeLimit.claudeAccountStatus
  },{inconclusiveSince})
  assert.equal(statusOf(atLimit,'Codex').status,'확인 필요')
  assert.equal(statusOf(atLimit,'Codex').ready,false)
  assert.equal(statusOf(atLimit,'Codex').canTest,true)
  assert.equal(statusOf(atLimit,'Claude').status,'확인 필요')
  assert.equal(statusOf(atLimit,'Claude').ready,false)
  assert.equal(atLimit.claudeAccountStatus,undefined)
  assert.deepEqual(atLimit.available,[])

  // Recovery clears inconclusiveSince.
  const recovered=reconcileScan({
    checkedAt:t0+INCONCLUSIVE_LIMIT_MS+30*SEC,
    providers:[
      {name:'Codex',installed:true,enabled:true,status:'사용 가능',ready:true,canTest:false,quotaStale:false},
      {name:'Claude',installed:true,enabled:true,status:'사용 가능',ready:true,canTest:false,quotaStale:false}
    ],
    quota:{Codex:{five:80}},
    quotaReasons:{},
    claudeAccountStatus:'사용 가능',
    inconclusive:[]
  },{...prev,providers:atLimit.providers,quota:atLimit.quota},{inconclusiveSince})
  assert.equal(inconclusiveSince.size,0)
  assert.deepEqual(recovered.available.sort(),['Claude','Codex'])
})

test('다시 확인 타이머는 30·60·120·300초로 늘어나고 겹치지 않으며 unref·성공 리셋·종료 정리를 지킨다',()=>{
  const clock=fakeClock(1_000_000)
  const retry=createScanRetry({setTimer:clock.setTimer,clearTimer:clock.clearTimer})
  const ran=[]

  assert.deepEqual(SCAN_RETRY_MS,[30*SEC,60*SEC,120*SEC,300*SEC])

  // Step 1: 30s
  assert.equal(retry.schedule(true,()=>ran.push(clock.now())),30*SEC)
  assert.equal(clock.activeCount(),1)
  assert.equal(clock.unreffedCount(),1)

  // Rescheduling before it fires replaces the single timer (no overlap).
  assert.equal(retry.schedule(true,()=>ran.push(clock.now())),60*SEC)
  assert.equal(clock.activeCount(),1)
  clock.advanceBy(30*SEC)
  assert.deepEqual(ran,[])
  clock.advanceBy(30*SEC)
  assert.deepEqual(ran,[1_000_000+60*SEC])
  assert.equal(clock.activeCount(),0)

  // Step 3: 120s, Step 4: 300s, Step 5: capped at 300s
  assert.equal(retry.schedule(true,()=>ran.push(clock.now())),120*SEC)
  clock.advanceBy(120*SEC)
  assert.equal(retry.schedule(true,()=>ran.push(clock.now())),300*SEC)
  clock.advanceBy(300*SEC)
  assert.equal(retry.schedule(true,()=>ran.push(clock.now())),300*SEC)

  // Success resets interval back to 30s and clears pending timer.
  assert.equal(retry.schedule(false,()=>ran.push(clock.now())),null)
  assert.equal(clock.activeCount(),0)
  assert.equal(retry.schedule(true,()=>ran.push(clock.now())),30*SEC)
  assert.equal(clock.activeCount(),1)

  // Shutdown stops and clears pending timer; later schedules are ignored.
  const beforeStop=ran.length
  retry.stop()
  assert.equal(clock.activeCount(),0)
  clock.advanceBy(5*MIN)
  assert.equal(ran.length,beforeStop)
  assert.equal(retry.schedule(true,()=>ran.push(clock.now())),null)
  assert.equal(clock.activeCount(),0)
})

test('답을 못 받은 결과는 인증 정지 해제나 로그아웃 기록의 근거로 쓰이지 않는다',()=>{
  const health=new AgentHealth()
  const t0=1_800_000_000_000
  health.record('Claude',{auth:true},t0)
  health.record('Codex',{auth:true},t0)
  health.markSignedOut('Claude')

  // Mirrors checkSignIns guard: inconclusive providers are skipped entirely.
  const checkSignIns=(result,checkedFrom)=>{
    const inconclusive=new Set(result.inconclusive||[])
    for(const p of result.providers){
      if(inconclusive.has(p.name)||!p.installed||!p.enabled||!health.authPaused(p.name))continue
      const status=p.name==='Claude'?result.claudeAccountStatus:p.status
      if(p.name!=='Claude'&&result.quota[p.name]||status==='사용 가능'&&health.wasSignedOut(p.name))health.releaseAuth(p.name,checkedFrom)
      else if(['로그인 필요','로그인 확인 필요'].includes(status))health.markSignedOut(p.name)
    }
  }

  checkSignIns({
    providers:[
      {name:'Claude',installed:true,enabled:true,status:'사용 가능'},
      {name:'Codex',installed:true,enabled:true,status:'로그인 확인 필요'}
    ],
    quota:{Codex:{five:80}},
    claudeAccountStatus:'사용 가능',
    inconclusive:['Claude','Codex']
  },t0+MIN)

  assert.equal(health.authPaused('Claude'),true)
  assert.equal(health.authPaused('Codex'),true)
  assert.equal(health.wasSignedOut('Codex'),false)
})
