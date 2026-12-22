import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createClaudeReader,parseClaudeUsage,parseGrokQuota,quotaChange,readQuota} from './quota.js'
import {outputReader} from './usage.js'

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
