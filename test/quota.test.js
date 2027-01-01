import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createClaudeReader,parseClaudeUsage,parseGrokQuota,quotaChange,quotaState,readQuota} from '../server/ai/quota.js'
import {discover,providerStatus} from '../server/ai/providers.js'
import {outputReader} from '../server/ai/usage.js'

test('Grok plan reading preserves precision and never labels unknown periods as 5h/week',()=>{
  const resetsAt='2026-02-16T04:30:00Z'
  const input={status:'ok',plan:'test',period:null,usedPercent:23.75,resetsAt,payAsYouGo:{balance:42}}
  assert.deepEqual(parseGrokQuota(JSON.stringify(input)),{planRemaining:76.25,planResetAt:Date.parse(resetsAt)})
  assert.deepEqual(parseGrokQuota(JSON.stringify({...input,resetsAt:null,usedPercent:100})),{planRemaining:0})
  assert.deepEqual(parseGrokQuota(JSON.stringify({...input,usedPercent:0})).planRemaining,100)
})

test('Grok missing or invalid usage does not count as exhausted',async()=>{
  for(const input of [null,'',{}, {status:'error',usedPercent:0},...[null,101,-1,'0'].map(usedPercent=>({status:'ok',usedPercent}))]){
    assert.deepEqual(parseGrokQuota(JSON.stringify(input)),{})
  }
  assert.deepEqual(parseGrokQuota('not JSON'),{})
  assert.deepEqual(await readQuota([]),{quota:{},quotaReasons:{}})
})

test('한도 조회는 CLI 미지원과 실행 실패를 잔량과 별도로 반환한다',{skip:process.platform==='win32'},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'anthias-quota-'))
  const savedPath=process.env.PATH
  process.env.PATH=dir
  t.after(()=>{
    process.env.PATH=savedPath
    rmSync(dir,{recursive:true,force:true})
  })
  const cli=(name,script)=>writeFileSync(join(dir,name),'#!/bin/sh\n'+script,{mode:0o700})
  cli('codex',`printf '%s\\n' '{"id":2,"error":{"code":-32601}}'`)
  cli('agy',`printf '%s\\n' "error: unrecognized command 'usage'" >&2; exit 2`)
  cli('grok','exit 1')
  assert.deepEqual(await readQuota(['Codex','Gemini','Grok','No reader']),{
    quota:{},quotaReasons:{Codex:'unsupported',Gemini:'unsupported',Grok:'failed','No reader':'unsupported'}
  })
  cli('grok',`printf '%s\\n' '{"status":"ok","usedPercent":100}'`)
  assert.deepEqual(await readQuota(['Grok']),{quota:{Grok:{planRemaining:0}},quotaReasons:{}})
  for(const [message,reason] of [
    ['Invalid request: unknown variant "account/rateLimits/read", expected one of "initialize"','unsupported'],
    ['authentication required to read rate limits','failed']
  ]){
    cli('codex',`printf '%s\\n' '${JSON.stringify({id:2,error:{code:-32600,message}})}'`)
    assert.deepEqual(await readQuota(['Codex']),{quota:{},quotaReasons:{Codex:reason}})
  }
})

test('Claude는 정밀 사용률을 우선하고 유효한 잔여율과 초기화 시각만 반환한다',()=>{
  const reset='2026-12-22T05:10:00+00:00'
  assert.deepEqual(parseClaudeUsage({
    five_hour:{utilization:1,utilization_precise:0.5,resets_at:reset},
    seven_day:{utilization:15,utilization_precise:14.1,resets_at:reset},
    seven_day_opus:{utilization:100}
  }),{five:99.5,week:85.9,fiveResetAt:Date.parse(reset),weekResetAt:Date.parse(reset)})
  assert.deepEqual(parseClaudeUsage({
    five_hour:{utilization:1,utilization_precise:0},seven_day:{utilization:100,resets_at:'invalid'}
  }),{five:100,week:0})
  for(const utilization of [undefined,null,NaN,Infinity,'1',-1,101]){
    assert.deepEqual(parseClaudeUsage({five_hour:{utilization,resets_at:reset},seven_day:null}),{})
  }
  assert.deepEqual(parseClaudeUsage(null),{})
})

const minute=60000
const flush=()=>new Promise(resolve=>setImmediate(resolve))

function clock(){
  let time=0, id=0
  const timers=new Map()
  return {
    now:()=>time,
    setTimer(fn,delay){timers.set(++id,{at:time+delay,fn});return id},
    clearTimer(id){timers.delete(id)},
    async advance(to){
      while(timers.size){
        const [id,next]=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at)[0]
        if(next.at>to)break
        timers.delete(id)
        time=next.at
        next.fn()
        await flush()
      }
      time=to
    }
  }
}
const balance=(used=1)=>Response.json({five_hour:{utilization:used}})
function scheduler(fetchImpl,options={}){
  const time=clock(), calls=[]
  const reader=createClaudeReader({
    ...time,readToken:()=>({accessToken:'mock'}),...options,
    fetchImpl(url,opts){
      calls.push(time.now())
      return fetchImpl?.(url,opts,calls.length)??balance(calls.length)
    }
  })
  return {reader,calls,advance:time.advance}
}

test('Claude 서버 시작은 한 번만 조회하고 일반 스캔과 Claude 미사용 작업은 캐시만 읽는다',async()=>{
  const {reader,calls,advance}=scheduler((url,opts)=>{
    assert.equal(url,'https://api.anthropic.com/api/oauth/usage')
    assert.equal(opts.method,'GET')
    assert.equal(opts.redirect,'error')
    assert.ok(opts.signal instanceof AbortSignal)
    assert.deepEqual(opts.headers,{Authorization:'Bearer mock','anthropic-beta':'oauth-2025-04-20'})
    return Response.json({five_hour:{utilization:1},secret:'private'})
  })
  assert.deepEqual(await readQuota(['Claude'],reader),{quota:{},quotaReasons:{}})
  const startup=reader.start()
  const duplicate=reader.start()
  assert.equal(duplicate,undefined)
  assert.deepEqual(await startup,{five:99,checkedAt:0})
  for(const time of [2,5,10,29.99]){
    await advance(time*minute)
    assert.deepEqual(await readQuota(['Claude'],reader),{quota:{Claude:{five:99,checkedAt:0}},quotaReasons:{}})
    assert.deepEqual(await readQuota([],reader),{quota:{},quotaReasons:{}})
  }
  assert.deepEqual(calls,[0])
  await advance(30*minute)
  assert.deepEqual(calls,[0,30*minute])
})

test('Claude 작업 종료는 바로 조회할 수 있을 때만 작업의 한도 차이에 사용한다',async()=>{
  const {reader,calls,advance}=scheduler()
  const before={Claude:await reader.start()}
  const steps=[{name:'Claude'}]
  await advance(minute)
  const delayed=reader.task().finish()
  assert.equal(delayed,undefined)
  assert.deepEqual(quotaChange(before,{},steps),{})
  await advance(2*minute)
  assert.deepEqual(calls,[0,2*minute])
  await advance(4*minute)
  const fresh=await reader.task().finish()
  assert.deepEqual(fresh,{five:97,checkedAt:4*minute})
  assert.deepEqual(quotaChange(before,{Claude:fresh},steps),{Claude:2})
})

test('Claude 한도 오류를 즉시 처리하되 2분 이내 및 동시 트리거는 다음 한 번으로 합친다',async()=>{
  const {reader,calls,advance}=scheduler()
  await reader.start()
  const task=reader.task()
  await advance(minute)
  assert.equal(task.limited(),undefined)
  reader.task().finish()
  await advance(2*minute-1)
  assert.deepEqual(calls,[0])
  await advance(2*minute)
  assert.deepEqual(calls,[0,2*minute])
  await advance(5*minute)
  await task.limited()
  assert.deepEqual(calls,[0,2*minute,5*minute])
})

test('진행 중 Claude 토큰은 캐시 읽기와 중복 메시지를 빼고 기본 기준에서 한 번만 조회한다',async()=>{
  const {reader,calls,advance}=scheduler()
  await reader.start()
  await advance(3*minute)
  const task=reader.task()
  const stream=outputReader('Claude','sonnet',undefined,true,task.report)
  const usage={input_tokens:80000,output_tokens:10000,cache_read_input_tokens:500000,cache_creation_input_tokens:9999}
  const send=(id,usage)=>stream.push(JSON.stringify({type:'assistant',message:{id,usage,content:[]}})+'\n')
  send('a',usage)
  send('a',usage)
  send('b',usage)
  await flush()
  assert.deepEqual(calls,[0])
  send('b',{...usage,output_tokens:10002})
  await flush()
  assert.deepEqual(calls,[0,3*minute])
  await advance(6*minute)
  send('c',{...usage,input_tokens:300000})
  await flush()
  assert.deepEqual(calls,[0,3*minute])
  stream.push(JSON.stringify({type:'result',result:'done',usage:{...usage,input_tokens:500000}}))
  stream.finish()
  await flush()
  assert.deepEqual(calls,[0,3*minute])
  await task.finish()
  assert.deepEqual(calls,[0,3*minute,6*minute])
})

test('Claude 중간 조회는 마지막 조회 이전 토큰을 제외하며 다른 실행의 토큰을 섞지 않는다',async()=>{
  const {reader,calls,advance}=scheduler(undefined,{tokenThreshold:100})
  await reader.start()
  const first=reader.task(), second=reader.task()
  first.report(90,true)
  await advance(30*minute)
  first.report(50,true)
  second.report(50,true)
  await advance(33*minute)
  assert.deepEqual(calls,[0,30*minute])
  first.report(50,true)
  await flush()
  assert.deepEqual(calls,[0,30*minute,33*minute])
})

test('Claude 5시간·주간 초기화가 지나면 각각 확인하고 오래된 리셋 시각은 반복하지 않는다',async()=>{
  const iso=ms=>new Date(ms).toISOString()
  const {reader,calls,advance}=scheduler(()=>Response.json({
    five_hour:{utilization:1,resets_at:iso(4*minute)},
    seven_day:{utilization:2,resets_at:iso(9*minute)}
  }))
  await reader.start()
  await advance(8*minute)
  assert.deepEqual(calls,[0,4*minute])
  await advance(20*minute)
  assert.deepEqual(calls,[0,4*minute,9*minute])
})

test('Claude 인증·요청 제한·네트워크 실패의 5·10·30분 백오프와 마지막 정상값을 유지한다',async()=>{
  for(const failure of [401,403,429,500,'network','invalid']){
    const {reader,calls,advance}=scheduler((_,__,attempt)=>{
      if([1,6].includes(attempt))return balance(attempt)
      if(failure==='network')throw Error('private')
      if(failure==='invalid')return Response.json({five_hour:{utilization:101}})
      return new Response('private',{status:failure})
    })
    const original=await reader.start()
    await advance(2*minute)
    assert.equal(await reader.task().finish(),undefined)
    for(const due of [7,17,47,77]){
      await advance(due*minute-1)
      reader.task().limited()
      assert.equal(reader.cached(),original)
      assert.deepEqual(await readQuota(['Claude'],reader),{quota:{Claude:original},quotaReasons:{Claude:'failed'}})
      assert.ok(calls.at(-1)<due*minute)
      await advance(due*minute)
      assert.equal(calls.at(-1),due*minute)
    }
    assert.deepEqual(calls,[0,2,7,17,47,77].map(n=>n*minute))
    assert.deepEqual(reader.cached(),{five:94,checkedAt:77*minute})
    assert.deepEqual((await readQuota(['Claude'],reader)).quotaReasons,{})
    await advance(79*minute)
    assert.equal(await reader.task().limited(),undefined)
    await advance(84*minute)
    assert.deepEqual(calls.slice(-2),[79*minute,84*minute])
  }
})

test('Claude 인증 정보가 없거나 만료되면 갱신과 API 요청 없이 마지막 정상값을 유지한다',async()=>{
  for(const unavailable of [null,{}, {accessToken:'mock',expiresAt:1},{accessToken:'mock',expiresAt:'bad'},false]){
    let token={accessToken:'mock'}
    const {reader,calls,advance}=scheduler(undefined,{readToken:()=>{
      if(token===false)throw Error('private')
      return token
    }})
    const last=await reader.start()
    token=unavailable
    await advance(2*minute)
    await reader.task().finish()
    assert.equal(reader.cached(),last)
    assert.deepEqual(calls,[0])
  }
})

test('Claude 요청 진행 중 들어온 작업 종료를 이전 측정으로 돌려주지 않는다',async()=>{
  let resolve
  const {reader,calls,advance}=scheduler((_,__,attempt)=>attempt===1?new Promise(r=>{resolve=r}):balance(2))
  const startup=reader.start()
  await flush()
  assert.equal(reader.task().finish(),undefined)
  assert.deepEqual(calls,[0])
  resolve(balance())
  await startup
  await advance(2*minute)
  assert.deepEqual(calls,[0,2*minute])
  reader.stop()
  await advance(90*minute)
  assert.deepEqual(calls,[0,2*minute])
})

// Reset handling of used-up readings. All times are injected; `at` is the reset.
const at=1_800_000_000_000
const windows=[['five','fiveResetAt'],['week','weekResetAt'],['planRemaining','planResetAt']]
const names=['Codex','Claude','Gemini','Grok']
const statusOf=(quota,options,name='Claude',account='사용 가능')=>{
  const {status,ready,canTest,quotaStale}=providerStatus({name,installed:true,enabled:true},quota,account,options)
  return {status,ready,canTest,quotaStale}
}
const exhausted={status:'한도 소진',ready:false,canTest:false,quotaStale:false}
const needsCheck={status:'확인 필요',ready:false,canTest:true,quotaStale:true}
const usable={status:'사용 가능',ready:true,canTest:false,quotaStale:false}

test('리셋 전 0%는 모든 AI와 창에서 한도 소진이고 연결 검사로 풀 수 없다',()=>{
  for(const name of names)for(const [key,reset] of windows){
    const reading={[key]:0,[reset]:at,checkedAt:at-minute}
    assert.deepEqual(statusOf(reading,{now:at-1},name),exhausted,name+' '+key)
    assert.deepEqual(statusOf(reading,{now:at-1,testedAt:at-2},name),exhausted,name+' '+key)
    assert.equal(quotaState(reading,at-1).reading,reading)
  }
})

test('리셋이 지나고 새 측정이 없으면 모든 AI와 창에서 확인 필요가 되고 0%는 미확인으로 바뀐다',()=>{
  for(const name of names)for(const [key,reset] of windows){
    const reading=Object.freeze({[key]:0,[reset]:at,checkedAt:at-1})
    for(const now of [at,at+1,at+30*24*60*minute]){
      assert.deepEqual(statusOf(reading,{now},name),needsCheck,name+' '+key)
      assert.deepEqual(quotaState(reading,now),{exhausted:false,stale:true,resetAt:at,reading:{[reset]:at,checkedAt:at-1}})
    }
    // Without a measurement time nothing shows that the reading is newer than the reset.
    assert.deepEqual(statusOf({[key]:0,[reset]:at},{now:at+1},name),needsCheck,name+' '+key)
  }
  const partly={five:0,fiveResetAt:at,week:40,weekResetAt:at+minute,checkedAt:at-1}
  assert.deepEqual(statusOf(partly,{now:at}),needsCheck)
  assert.equal(quotaState(partly,at).reading.week,40)
})

test('리셋 후 새로 측정한 0%는 다시 한도 소진이고 사용량 재확인 표시가 없다',()=>{
  for(const name of names)for(const [key,reset] of windows){
    for(const checkedAt of [at,at+1]){
      // The new window has its own reset, but an unchanged or missing reset must not hide a fresh zero either.
      for(const next of [{[reset]:at+300*minute},{[reset]:at},{}]){
        assert.deepEqual(statusOf({[key]:0,...next,checkedAt},{now:at+minute},name),exhausted,name+' '+key)
      }
    }
    assert.deepEqual(statusOf({[key]:0,[reset]:at},{now:at+minute,measuredAt:at+1},name),exhausted,name+' '+key)
    assert.deepEqual(statusOf({[key]:60,[reset]:at+300*minute,checkedAt:at+1},{now:at+minute},name),usable,name+' '+key)
  }
})

test('0%인 창 가운데 일부만 리셋이 지났으면 마지막 리셋까지 한도 소진을 유지한다',()=>{
  const later=at+60*minute
  for(const [first,firstReset] of windows)for(const [second,secondReset] of windows){
    if(first===second)continue
    const reading={[first]:0,[firstReset]:at,[second]:0,[secondReset]:later,checkedAt:at-1}
    for(const now of [at,later-1]){
      assert.deepEqual(statusOf(reading,{now}),exhausted,first+' '+second)
      assert.equal(quotaState(reading,now).reading,reading)
    }
    assert.deepEqual(statusOf(reading,{now:later}),needsCheck,first+' '+second)
    const state=quotaState(reading,later)
    assert.equal(state.resetAt,later)
    assert.deepEqual(state.reading,{[firstReset]:at,[secondReset]:later,checkedAt:at-1})
  }
})

test('리셋 시각을 모르는 0%는 시간이 지나도 한도 소진을 유지한다',()=>{
  const now=at+365*24*60*minute
  for(const name of names)for(const [key,reset] of windows)for(const unknown of [{},{[reset]:undefined},{[reset]:null},{[reset]:NaN}]){
    assert.deepEqual(statusOf({[key]:0,...unknown,checkedAt:at-1},{now},name),exhausted,name+' '+key)
  }
  // Another window's passed reset says nothing about the unknown one.
  assert.deepEqual(statusOf({five:0,fiveResetAt:at,week:0,checkedAt:at-1},{now}),exhausted)
  assert.deepEqual(statusOf({five:30,fiveResetAt:at,week:0,checkedAt:at-1},{now}),exhausted)
})

test('리셋 뒤 확인 필요는 리셋 이후의 연결 검사만 풀고 로그인·설치·사용 설정 상태를 가리지 않는다',()=>{
  const reading={five:0,fiveResetAt:at,checkedAt:at-1}, now=at+minute
  assert.deepEqual(statusOf(reading,{now,testedAt:at-1}),needsCheck)
  assert.deepEqual(statusOf(reading,{now,testedAt:at}),{...usable,quotaStale:true})
  assert.deepEqual(statusOf(reading,{now},'Claude','로그인 필요'),{status:'로그인 필요',ready:false,canTest:false,quotaStale:true})
  for(const [row,status] of [[{installed:false,enabled:true},'미설치'],[{installed:true,enabled:false},'사용 안 함']]){
    const result=providerStatus(row,reading,'사용 가능',{now})
    assert.deepEqual([result.status,result.canTest,result.quotaStale],[status,false,false])
  }
})

test('Claude 재조회가 리셋 후 계속 실패해도 확인 필요를 유지하고 성공하면 새 측정을 따른다',async()=>{
  const reset=10*minute, next=1000*minute
  const usage=(used,resetAt)=>Response.json({five_hour:{utilization:used,resets_at:new Date(resetAt).toISOString()}})
  for(const failure of [401,429,500,'network','invalid']){
    let recovered
    const {reader,calls,advance}=scheduler((_,__,attempt)=>{
      if(attempt===1)return usage(100,reset)
      if(recovered!==undefined)return usage(recovered,next)
      if(failure==='network')throw Error('private')
      if(failure==='invalid')return Response.json({five_hour:null})
      return new Response('private',{status:failure})
    })
    const original=await reader.start()
    await advance(reset-1)
    assert.deepEqual(statusOf(reader.cached(),{now:reset-1}),exhausted)
    let attempts=calls.length
    // Retries fall at the reset, then 5, 10, 30 and 30 minutes apart.
    for(const now of [10,15,25,55,85].map(n=>n*minute)){
      await advance(now)
      assert.equal(calls.length,++attempts)
      assert.equal(reader.cached(),original)
      assert.equal(reader.reason(),'failed')
      assert.deepEqual(statusOf(reader.cached(),{now}),needsCheck,failure+' '+now/minute)
    }
    recovered=100
    await advance(115*minute)
    assert.equal(reader.reason(),undefined)
    assert.deepEqual(statusOf(reader.cached(),{now:115*minute}),exhausted)
    recovered=20
    await advance(145*minute)
    assert.deepEqual(statusOf(reader.cached(),{now:145*minute}),usable)
  }
})

test('리셋 전에 보낸 Claude 조회가 리셋 뒤 0%로 응답하면 새 측정으로 보지 않는다',async()=>{
  const reset=10*minute, next=1000*minute
  const usage=(used,resetAt)=>Response.json({five_hour:{utilization:used,resets_at:new Date(resetAt).toISOString()}})
  // Sends a request 1 ms before the reset and answers it 1 ms after; every later request fails unless `recovered` is set.
  const straddle=async answer=>{
    let resolve
    const state={}
    const {reader,calls,advance}=scheduler((_,__,attempt)=>{
      if(attempt===1)return usage(90,reset)
      if(attempt===2)return new Promise(r=>{resolve=r})
      return state.recovered===undefined?new Response('private',{status:500}):usage(state.recovered,next)
    })
    await reader.start()
    await advance(reset-1)
    const pending=reader.task().finish()
    await flush()
    await advance(reset+1)
    resolve(answer)
    const reading=await pending
    assert.equal(reading.checkedAt,reset-1)
    assert.equal(reader.cached(),reading)
    return {reader,calls,advance,state}
  }

  const {reader,calls,advance,state}=await straddle(usage(100,reset))
  assert.deepEqual(statusOf(reader.cached(),{now:reset+1}),needsCheck)
  // The passed reset is checked again as soon as the two-minute limit allows, then 5, 10 and 30 minutes apart.
  const retries=[2,7,17,47].map(n=>reset-1+n*minute)
  for(const now of retries){
    await advance(now)
    assert.equal(calls.at(-1),now)
    assert.equal(reader.reason(),'failed')
    assert.deepEqual(statusOf(reader.cached(),{now}),needsCheck)
  }
  assert.deepEqual(calls,[0,reset-1,...retries])
  state.recovered=100
  const later=retries.at(-1)+30*minute
  await advance(later)
  assert.equal(calls.at(-1),later)
  assert.deepEqual(statusOf(reader.cached(),{now:later}),exhausted)

  // An answer that already describes the next window is a real zero.
  const fresh=await straddle(usage(100,next))
  assert.deepEqual(statusOf(fresh.reader.cached(),{now:reset+1}),exhausted)
})

test('연결 상태 스캔은 모든 AI의 측정값에 같은 리셋 규칙을 적용한다',{skip:process.platform==='win32'},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'anthias-reset-'))
  const savedPath=process.env.PATH
  process.env.PATH=dir+':/usr/bin:/bin'
  t.after(()=>{
    process.env.PATH=savedPath
    rmSync(dir,{recursive:true,force:true})
  })
  const cli=(name,script)=>writeFileSync(join(dir,name),'#!/bin/sh\n'+script+'\n',{mode:0o700})
  const iso=new Date(at).toISOString()
  cli('codex',`if [ "$1" = login ]; then echo 'Logged in'; else printf '%s\\n' '${JSON.stringify({id:2,result:{rateLimits:{primary:{usedPercent:100,resetsAt:at/1000}}}})}'; fi`)
  cli('agy',`printf 'Gemini Models\\tWeekly Limit Remaining\\t0%%\\t${iso}\\n'`)
  cli('grok',`printf '%s\\n' '${JSON.stringify({status:'ok',usedPercent:100,resetsAt:iso})}'`)
  cli('claude',`printf '%s\\n' '{"loggedIn":true,"subscriptionType":"max"}'`)
  // The scan starts and finishes at the given times; Claude's cached reading has its own time.
  const scan=(startedAt,finishedAt,claudeAt,testedAt)=>{
    const times=[startedAt,finishedAt]
    const claude={cached:()=>({five:0,fiveResetAt:at,checkedAt:claudeAt}),reason:()=>'failed'}
    return discover({},new Set(names),claude,{testedAt,now:()=>times.length>1?times.shift():times[0]})
  }
  const statuses=result=>Object.fromEntries(result.providers.map(({name,status,canTest,quotaStale})=>[name,[status,canTest,quotaStale]]))
  const all=value=>Object.fromEntries(names.map(name=>[name,value]))
  const zeros={Codex:{five:0},Claude:{five:0},Gemini:{week:0},Grok:{planRemaining:0}}
  const remaining=quota=>Object.fromEntries(Object.entries(quota).map(([name,q])=>[name,Object.fromEntries(windows.filter(([key])=>key in q).map(([key])=>[key,q[key]]))]))

  const [before,across,after,tested]=await Promise.all([
    scan(at-2,at-1,at-minute),
    scan(at-1,at+1,at-minute),
    scan(at+1,at+2,at+1),
    scan(at-1,at+1,at-minute,{Claude:at,Codex:at-1})
  ])
  assert.deepEqual(statuses(before),all(['한도 소진',false,false]))
  assert.deepEqual(remaining(before.quota),zeros)
  assert.deepEqual(statuses(across),all(['확인 필요',true,true]))
  assert.deepEqual(remaining(across.quota),all({}))
  assert.deepEqual(across.available,[])
  assert.deepEqual(statuses(after),all(['한도 소진',false,false]))
  assert.deepEqual(remaining(after.quota),zeros)
  assert.deepEqual(statuses(tested),{...all(['확인 필요',true,true]),Claude:['사용 가능',false,true]})
  assert.deepEqual(tested.available,['Claude'])
})

test('Codex 한도는 순서가 아니라 창 길이로 5시간·주간·요금제 한도에 넣는다',async()=>{
  const {parseCodexLimits}=await import('../server/ai/quota.js')
  // A free plan reports one 30-day window; it must not show as the five-hour limit.
  assert.deepEqual(parseCodexLimits({primary:{usedPercent:10,windowDurationMins:43200,resetsAt:1801218125},secondary:null}),
    {planRemaining:90,planResetAt:1801218125000})
  assert.deepEqual(parseCodexLimits({primary:{usedPercent:20,windowDurationMins:300,resetsAt:1},secondary:{usedPercent:40,windowDurationMins:10080,resetsAt:2}}),
    {five:80,fiveResetAt:1000,week:60,weekResetAt:2000})
  assert.deepEqual(parseCodexLimits({primary:{usedPercent:50,windowDurationMins:10080,resetsAt:3}}),{week:50,weekResetAt:3000})
  // Older CLIs leave out the length: keep the old order.
  assert.deepEqual(parseCodexLimits({primary:{usedPercent:20,resetsAt:1},secondary:{usedPercent:40}}),{five:80,fiveResetAt:1000,week:60})
  assert.deepEqual(parseCodexLimits(undefined),{})
})
