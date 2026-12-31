import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {pauseMessage} from '../server/ai/exhaustion.js'

const MIN=60000,HOUR=60*MIN,DAY=24*HOUR
const unix={skip:process.platform==='win32',timeout:30000}

// Runs the real server.js with virtualized clock/timers (so 5m/15m/3h/2d waits need no real waiting),
// blocked external network, and IPC fallback when loopback sockets are restricted.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'

let seq=0, offset=0
const realNow=Date.now.bind(Date), realSet=globalThis.setTimeout, realClear=globalThis.clearTimeout
const timers=new Map()
Date.now=()=>realNow()+offset
function arm(entry){
  const wait=Math.min(Math.max(0,entry.due-Date.now()),2_147_483_647)
  entry.raw=realSet(()=>{
    if(entry.due>Date.now())return arm(entry)
    timers.delete(entry.id)
    entry.fn(...entry.args)
  },wait)
  if(entry.unreffed)entry.raw.unref?.()
}
globalThis.setTimeout=(fn,ms=0,...args)=>{
  const delay=Number(ms)||0
  if(delay<=1000)return realSet(fn,delay,...args)
  const id=++seq
  const entry={id,fn,args,due:Date.now()+delay,unreffed:false,raw:null}
  timers.set(id,entry)
  arm(entry)
  return {
    [Symbol.for('test.timer')]:id,
    unref(){entry.unreffed=true;entry.raw?.unref?.();return this},
    ref(){entry.unreffed=false;entry.raw?.ref?.();return this}
  }
}
globalThis.clearTimeout=handle=>{
  const id=handle?.[Symbol.for('test.timer')]
  if(id){
    const entry=timers.get(id)
    if(entry){realClear(entry.raw);timers.delete(id)}
    return
  }
  return realClear(handle)
}

const realFetch=globalThis.fetch
globalThis.fetch=(url,init)=>{
  const host=new URL(String(url)).hostname
  if(!['127.0.0.1','localhost'].includes(host))return Promise.reject(new Error('network disabled in test'))
  return realFetch(url,init)
}

const servers=[],ports=[]
const listen=http.Server.prototype.listen
http.Server.prototype.listen=function(port,host,ready){
  const index=servers.push(this)-1
  const reject=this.listeners('error')[0]
  this.removeListener('error',reject)
  this.once('error',error=>{
    if(!['EPERM','EACCES'].includes(error.code))return reject(error)
    ports[index]=null
    ready()
  })
  return listen.call(this,0,host,()=>{ports[index]=this.address().port;ready()})
}

await import(process.argv[1])

process.on('message',msg=>{
  if(msg.type==='clock'){
    if(msg.advance){
      offset+=msg.advance
      for(const entry of [...timers.values()]){
        realClear(entry.raw)
        if(entry.due<=Date.now()){
          timers.delete(entry.id)
          realSet(()=>entry.fn(...entry.args),0)
        }else{
          arm(entry)
        }
      }
    }
    process.send({id:msg.id,now:Date.now()})
    return
  }
  const {id,index,url,method,headers,body}=msg
  const req=Object.assign(Readable.from(body?[body]:[]),{url,method,headers,socket:{remoteAddress:'127.0.0.1'}})
  let status=200
  servers[index].emit('request',req,{
    setHeader(){},
    writeHead(code){status=code},
    end(raw){process.send({id,status,data:raw?JSON.parse(raw):{}})}
  })
})
process.send({ready:true,ports})
`

function codexPayload({five=80,fiveResetAt,week=80,weekResetAt}={}){
  const rateLimits={}
  if(five!==undefined)rateLimits.primary={usedPercent:100-five,...(fiveResetAt!==undefined?{resetsAt:fiveResetAt}:{})}
  if(week!==undefined)rateLimits.secondary={usedPercent:100-week,...(weekResetAt!==undefined?{resetsAt:weekResetAt}:{})}
  return JSON.stringify({id:2,result:{rateLimits}})
}

function grokPayload({planRemaining=80,planResetAt}={}){
  return JSON.stringify({
    status:'ok',
    usedPercent:100-planRemaining,
    ...(planResetAt!==undefined?{resetsAt:new Date(planResetAt).toISOString()}:{})
  })
}

async function startServer(t,{initialFlags=[]}={}){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-limit-pause-')))
  const cwd=join(home,'repo')
  fs.mkdirSync(cwd)
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test')

  const baseNow=Date.now()
  fs.writeFileSync(join(home,'codex.quota'),codexPayload({five:80,fiveResetAt:baseNow+4*HOUR,week:80,weekResetAt:baseNow+5*DAY}))
  fs.writeFileSync(join(home,'grok.quota'),grokPayload({planRemaining:80,planResetAt:baseNow+5*DAY}))
  for(const name of initialFlags)fs.writeFileSync(join(home,name),'')

  const writeCli=(name,body)=>fs.writeFileSync(join(home,name),`#!/bin/sh\ncase "$*" in\n${body}\n*) exit 1;;\nesac\n`,{mode:0o700})
  writeCli('codex',`"login status") [ -f "$HOME/codex.signedout" ] && exit 1
echo "Logged in using ChatGPT";;
app-server*) IFS= read -r init_line
case "$init_line" in *jsonrpc*) exit 0;; esac
echo 1 >> "$HOME/codex.measure.log"
[ -f "$HOME/codex.slow" ] && sleep 0.25
[ -f "$HOME/codex.unsupported" ] && { echo '{"id":2,"error":{"code":-32601}}'; exit 0; }
[ -f "$HOME/codex.noquota" ] && exit 1
cat "$HOME/codex.quota";;
exec*) echo 1 >> "$HOME/codex.exec.log"
if [ -f "$HOME/codex.auth" ]; then echo "not logged in" >&2; exit 1; fi
if [ -f "$HOME/codex.limit" ]; then
  [ -f "$HOME/codex.quota.after" ] && mv "$HOME/codex.quota.after" "$HOME/codex.quota"
  [ -f "$HOME/codex.noquota.after" ] && mv "$HOME/codex.noquota.after" "$HOME/codex.noquota"
  echo "usage limit" >&2
  exit 1
fi
echo '{"type":"item.completed","item":{"type":"agent_message","text":"codex done"}}';;`)

  writeCli('grok',`*"usage --json"*) echo 1 >> "$HOME/grok.measure.log"
[ -f "$HOME/grok.unsupported" ] && { echo "error: unknown command 'usage'" >&2; exit 2; }
[ -f "$HOME/grok.noquota" ] && exit 1
cat "$HOME/grok.quota";;
*stream-json*) echo 1 >> "$HOME/grok.exec.log"
if [ -f "$HOME/grok.auth" ]; then echo "not logged in" >&2; exit 1; fi
if [ -f "$HOME/grok.limit" ]; then
  [ -f "$HOME/grok.quota.after" ] && mv "$HOME/grok.quota.after" "$HOME/grok.quota"
  echo "usage limit" >&2
  exit 1
fi
echo '{"type":"result","subtype":"success","is_error":false,"result":"grok done"}';;
*"Return exactly OK."*) [ -f "$HOME/grok.badtest" ] && { echo "not logged in" >&2; exit 1; }
echo OK;;`)

  writeCli('claude',`"auth status --json") [ -f "$HOME/claude.signedout" ] && { echo '{"loggedIn":false}'; exit 0; }
echo '{"loggedIn":true,"subscriptionType":"max"}';;
*stream-json*) echo 1 >> "$HOME/claude.exec.log"
if [ -f "$HOME/claude.auth" ]; then echo "not logged in" >&2; exit 1; fi
if [ -f "$HOME/claude.limit" ]; then echo "usage limit" >&2; exit 1; fi
echo '{"type":"result","subtype":"success","is_error":false,"result":"claude done"}';;
*"Return exactly OK."*) [ -f "$HOME/claude.badtest" ] && { echo "not logged in" >&2; exit 1; }
echo OK;;`)

  const child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd,
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off'},
    stdio:['ignore','ignore','inherit','ipc']
  })
  const exit=once(child,'exit')
  t.after(async()=>{
    if(child.exitCode===null&&child.signalCode===null){child.kill();await exit}
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:50})
  })

  const pending=new Map()
  let nextId=1, ports
  const readyPromise=new Promise((resolve,reject)=>{
    child.on('message',msg=>{
      if(msg?.ready){ports=msg.ports;resolve();return}
      const waiter=pending.get(msg?.id)
      if(waiter){pending.delete(msg.id);waiter(msg)}
    })
    exit.then(()=>reject(new Error('테스트 서버가 예기치 않게 종료되었습니다.')))
  })
  await readyPromise

  function ipc(payload){
    const id=nextId++
    return new Promise(resolve=>{
      pending.set(id,resolve)
      child.send({...payload,id})
    })
  }
  async function request(url,input,expectedStatus=200,secret,method=input===undefined?'GET':'POST'){
    const index=Number(Boolean(secret))
    const port=ports[index],host='127.0.0.1:'+(port||4317+index),origin='http://'+host
    const headers={host,origin,'x-anthias-project':'default'}
    if(input!==undefined)headers['content-type']='application/json'
    if(secret)headers.authorization='Bearer '+secret
    const body=input===undefined?undefined:JSON.stringify(input)
    let res
    if(port){
      const raw=await fetch(origin+url,{method,headers,body})
      res={status:raw.status,data:await raw.json()}
    }else{
      res=await ipc({index,url,method,headers,body})
    }
    assert.equal(res.status,expectedStatus,`${method} ${url} -> ${res.status}: ${JSON.stringify(res.data)}`)
    return res.data
  }
  const state=secret=>request('/state',undefined,200,secret)
  const clock=async(advance=0)=>(await ipc({type:'clock',advance})).now
  const until=async(check,label)=>{
    for(let i=0;i<250;i++){
      const value=await check().catch(()=>null)
      if(value)return value
      await delay(30)
    }
    assert.fail(label)
  }
  const find=async id=>(await state()).jobs.find(j=>j.id===id)
  const submit=(body,expectedStatus=202)=>request('/jobs',body,expectedStatus)
  const work=async(mode,prompt='app.js 구조를 설명해 줘',extra={})=>{
    const {id}=await submit({prompt,mode,...extra},202)
    return until(async()=>{
      const job=await find(id)
      return job&&!['승인 대기','실행 중','대기열'].includes(job.status)&&job.meter?.reason!=='조회 대기'&&job
    },'작업 미완료: '+mode)
  }
  const flag=(name,value='')=>fs.writeFileSync(join(home,name),value)
  const clear=name=>fs.rmSync(join(home,name),{force:true})
  const count=name=>{
    try{return fs.readFileSync(join(home,name),'utf8').split('\n').filter(Boolean).length}
    catch{return 0}
  }
  const resetLog=name=>clear(name)

  await until(async()=>(await state()).checkedAt>0,'서버 초기 스캔 실패')
  return {
    home,request,state,clock,advance:ms=>clock(ms),until,find,submit,work,
    flag,clear,count,resetLog,
    refresh:()=>request('/providers',{action:'refresh'}),
    testProvider:name=>request('/providers',{action:'test',name}),
    setRouting:body=>request('/routing',body),
    setCodexQuota:q=>flag('codex.quota',codexPayload(q)),
    setCodexAfter:q=>flag('codex.quota.after',codexPayload(q)),
    setGrokQuota:q=>flag('grok.quota',grokPayload(q)),
    setGrokAfter:q=>flag('grok.quota.after',grokPayload(q)),
  }
}

test('한도 실패 직후 재측정으로 정지를 연장하고 전환을 막지 않으며 동시 측정을 합치고 API 응답 필드를 채운다',unix,async t=>{
  const s=await startServer(t)
  await s.setRouting({auto:true,fallback:true,excluded:[],strategy:'custom',weights:{Codex:5,Claude:4,Grok:2}})

  const now=await s.clock()
  const weekReset=now+2*DAY
  s.flag('codex.limit')
  s.flag('codex.slow')
  s.setCodexAfter({five:60,fiveResetAt:now+3*HOUR,week:0,weekResetAt:weekReset})

  // Auto starts on Codex, hits limit, falls back to Claude without waiting for slow Codex measurement.
  const started=Date.now()
  const job=await s.work('Auto')
  assert.equal(job.status,'완료')
  assert.equal(job.steps[0].name,'Codex')
  assert.equal(job.steps[0].status,'한도 도달')
  assert.equal(job.steps[1].name,'Claude')
  assert.equal(job.steps[1].status,'완료')

  const pause=await s.until(async()=>{
    const p=(await s.state()).paused.Codex
    return p?.windows?.length?p:null
  },'주간 한도 정지 연장 미반영')
  assert.equal(pause.reason,'한도 도달')
  assert.equal(pause.until,weekReset)
  assert.deepEqual(pause.windows,[{window:'week',resetAt:weekReset}])
  assert.equal(pause.recheck,false)
  assert.equal(pause.message,pauseMessage(pause,false,await s.clock()))
  assert.match(pause.message,/^주간 한도 · \d+월 \d+일 \d{2}:\d{2}까지$/)
  assert.ok(Date.now()-started<10000)

  const st=await s.state()
  assert.equal(st.providers.find(p=>p.name==='Codex').status,'한도 소진')
  assert.equal(st.available.includes('Codex'),false)

  // Task detail & bridge status API fields (job.excluded) carry window, until, recheck and message on local and remote /state.
  const discuss=await s.work('Discuss')
  const excluded=discuss.excluded?.find(e=>e.name==='Codex')
  assert.ok(excluded,'Discuss 제외 항목 누락')
  assert.equal(excluded.name,'Codex')
  assert.ok(['paused','exhausted'].includes(excluded.reason))
  assert.equal(excluded.until,weekReset)
  assert.ok(typeof excluded.detail==='string'&&excluded.detail.length>0)
  assert.deepEqual(excluded.windows,[{window:'week',resetAt:weekReset}])
  assert.equal(excluded.recheck,false)
  assert.equal(excluded.message,pause.message)

  const member=(await s.request('/devices',{action:'issue',projectId:'default',name:'member',role:'member',days:1,pin:'test-only'},201)).secret
  const remoteState=await s.state(member)
  assert.deepEqual(remoteState.paused.Codex,pause)
  const remoteExcluded=remoteState.jobs.find(j=>j.id===discuss.id)?.excluded?.find(e=>e.name==='Codex')
  assert.deepEqual(remoteExcluded,excluded)

  // Recover Codex via periodic refresh, then test 5-hour cap + concurrent measurement deduplication.
  s.clear('codex.limit')
  s.clear('codex.slow')
  s.setCodexQuota({five:90,fiveResetAt:now+4*HOUR,week:90,weekResetAt:now+7*DAY})
  await s.refresh()
  assert.equal((await s.state()).paused.Codex,undefined)

  const t2=await s.clock()
  s.flag('codex.limit')
  s.flag('codex.slow')
  s.setCodexAfter({five:0,fiveResetAt:t2+20*HOUR,week:50,weekResetAt:t2+5*DAY})
  s.resetLog('codex.measure.log')
  const cappedJob=await s.work('Codex')
  assert.equal(cappedJob.steps[0].status,'한도 도달')
  // before measurement (1) + deduplicated post-limit/after measurement (1) = 2 total (never 3).
  const fivePause=await s.until(async()=>{
    const p=(await s.state()).paused.Codex
    return p?.windows?.length?p:null
  },'5시간 한도 정지 연장 미반영')
  assert.equal(s.count('codex.measure.log'),2,'같은 AI의 동시 측정은 하나로 합쳐야 한다')
  assert.deepEqual(fivePause.windows,[{window:'five',resetAt:t2+20*HOUR}])
  assert.ok(fivePause.until>=t2+5*HOUR-5000&&fivePause.until<=t2+5*HOUR+5000,'5시간 창 상한(5시간) 적용')
  assert.equal(fivePause.recheck,false)
  assert.match(fivePause.message,/^5시간 한도 · /)
})

test('측정 실패 시 15분 정지를 유지하고 작업 실패로 번지지 않는다',unix,async t=>{
  const s=await startServer(t)
  await s.setRouting({auto:true,fallback:true,excluded:[],strategy:'custom',weights:{Codex:5,Claude:4,Grok:2}})

  const t0=await s.clock()
  s.flag('codex.limit')
  s.flag('codex.noquota.after')
  const job=await s.work('Auto')
  assert.equal(job.status,'완료')
  assert.equal(job.steps[0].name,'Codex')
  assert.equal(job.steps[0].status,'한도 도달')
  assert.equal(job.steps[1].name,'Claude')
  assert.equal(job.steps[1].status,'완료')

  const pause=(await s.state()).paused.Codex
  assert.equal(pause.reason,'한도 도달')
  assert.equal('windows' in pause,false)
  assert.ok(pause.until>=t0+15*MIN-5000&&pause.until<=t0+15*MIN+5000)
  assert.match(pause.message,/^한도 응답을 받아 \d{2}:\d{2}까지 배정하지 않습니다\.$/)

  await s.advance(14*MIN)
  assert.ok((await s.state()).paused.Codex,'15분 전에는 정지 유지')
  await s.advance(2*MIN)
  assert.equal((await s.state()).paused.Codex,undefined,'15분 경과 후 정지 해제')
})

test('정지 종료 시점에도 0%면 유지하며 5분마다 재확인하고, 0%를 벗어나거나 정기 측정에서 회복되면 해제한다',unix,async t=>{
  const s=await startServer(t)
  const t0=await s.clock()
  const resetAt=t0+3*HOUR
  s.flag('codex.limit')
  s.setCodexAfter({five:0,fiveResetAt:resetAt,week:80,weekResetAt:t0+5*DAY})
  await s.work('Codex')

  const extended=await s.until(async()=>{
    const p=(await s.state()).paused.Codex
    return p?.windows?.length?p:null
  },'정지 연장 대기 실패')
  assert.equal(extended.until,resetAt)
  assert.equal(extended.recheck,false)

  s.clear('codex.limit')
  s.resetLog('codex.measure.log')
  s.resetLog('codex.exec.log')

  // At reset time, Codex still reports 0%: stays paused with recheck=true and schedules 5-min recheck.
  await s.advance(3*HOUR+1000)
  await s.until(async()=>s.count('codex.measure.log')>=1,'종료 시점 재측정 미실행')
  const recheck1=await s.until(async()=>{
    const p=(await s.state()).paused.Codex
    return p?.recheck===true&&p.until<resetAt+10*MIN?p:null
  },'종료 시점 0% 유지 미반영')
  assert.equal(recheck1.message,'5시간 한도 · 재확인 필요')
  assert.equal(s.count('codex.exec.log'),0,'0% AI를 호출하면 안 된다')

  // 5 minutes later, still 0%: re-measures again and keeps pausing.
  await s.advance(5*MIN+1000)
  await s.until(async()=>s.count('codex.measure.log')>=2,'5분 후 재확인 미실행')
  const recheck2=await s.until(async()=>{
    const p=(await s.state()).paused.Codex
    return p?.recheck===true&&p.until>recheck1.until&&p.until<recheck1.until+10*MIN?p:null
  },'5분 재확인 0% 유지 미반영')
  assert.equal(recheck2.message,'5시간 한도 · 재확인 필요')
  assert.equal(s.count('codex.exec.log'),0)

  // Next 5-minute check observes recovery above 0%: pause is lifted automatically.
  const tRecover=await s.clock()
  s.setCodexQuota({five:100,fiveResetAt:tRecover+5*HOUR,week:80,weekResetAt:tRecover+5*DAY})
  await s.advance(5*MIN+1000)
  await s.until(async()=>(await s.state()).paused.Codex===undefined,'회복 후 자동 해제 실패')
  assert.equal((await s.state()).available.includes('Codex'),true)
  assert.equal((await s.state()).quota.Codex.five,100)

  // Periodic scan recovery before reset also lifts the pause.
  const t1=await s.clock()
  s.flag('codex.limit')
  s.setCodexAfter({five:80,fiveResetAt:t1+4*HOUR,week:0,weekResetAt:t1+2*DAY})
  await s.work('Codex')
  await s.until(async()=>(await s.state()).paused.Codex?.windows?.[0]?.window==='week','주간 정지 설정 실패')
  s.clear('codex.limit')
  s.setCodexQuota({five:80,fiveResetAt:t1+4*HOUR,week:35,weekResetAt:t1+7*DAY})
  await s.refresh()
  assert.equal((await s.state()).paused.Codex,undefined,'정기 측정 회복 시 해제')
  assert.equal((await s.state()).available.includes('Codex'),true)
})

test('리셋 예약(limitWait) 요청은 0%일 때 조기 호출하지 않고, 회복되면 AgentHealth 정지에 막히지 않고 즉시 실행된다',unix,async t=>{
  const s=await startServer(t)
  const t0=await s.clock()
  const resetAt=t0+2*HOUR
  s.flag('codex.limit')
  s.setCodexAfter({five:0,fiveResetAt:resetAt,week:80,weekResetAt:t0+5*DAY})
  await s.work('Codex')
  await s.until(async()=>(await s.state()).paused.Codex?.until===resetAt,'정지 연장 실패')

  s.clear('codex.limit')
  s.resetLog('codex.exec.log')
  const reserved=await s.submit({prompt:'app.js 구조를 설명해 줘',mode:'Codex',reserveOnLimit:true},202)
  assert.equal(reserved.status,'대기열')
  assert.equal(reserved.reserved.agent,'Codex')
  assert.equal(reserved.reserved.resetAt,resetAt)

  // At reset time, quota is still 0%: queued job defers by 5 min and never calls 0% Codex.
  await s.advance(2*HOUR+1000)
  const deferred=await s.until(async()=>{
    const j=await s.find(reserved.id)
    return j?.limitWait?.attempts>=1?j:null
  },'리셋 시점 0% 대기 연장 실패')
  assert.equal(deferred.status,'대기열')
  assert.equal(s.count('codex.exec.log'),0,'정지가 먼저 풀려 0% AI를 호출하면 안 된다')
  assert.equal((await s.state()).paused.Codex?.recheck,true)

  // 5 minutes later, quota recovers: AgentHealth lifts and the reserved job runs immediately.
  const tRec=await s.clock()
  s.setCodexQuota({five:100,fiveResetAt:tRec+5*HOUR,week:80,weekResetAt:tRec+5*DAY})
  await s.advance(5*MIN+1000)
  const done=await s.until(async()=>{
    const j=await s.find(reserved.id)
    return j?.status==='완료'?j:null
  },'회복 후 리셋 예약 작업 실행 실패')
  assert.equal(done.steps[0].name,'Codex')
  assert.equal(done.steps[0].status,'완료')
  assert.equal((await s.state()).paused.Codex,undefined)
})

test('측정 불가 AI는 15분 간격 재시도를 유지한다',unix,async t=>{
  const s=await startServer(t,{initialFlags:['grok.unsupported']})
  assert.equal((await s.state()).quotaReasons.Grok,'unsupported')
  await s.testProvider('Grok')
  assert.equal((await s.state()).available.includes('Grok'),true)

  const t0=await s.clock()
  s.flag('grok.limit')
  const first=await s.work('Grok')
  assert.equal(first.steps[0].status,'한도 도달')
  const p1=(await s.state()).paused.Grok
  assert.equal(p1.reason,'한도 도달')
  assert.equal('windows' in p1,false)
  assert.ok(p1.until>=t0+15*MIN-5000&&p1.until<=t0+15*MIN+5000)

  await s.advance(14*MIN)
  assert.ok((await s.state()).paused.Grok)
  await s.advance(2*MIN)
  assert.equal((await s.state()).paused.Grok,undefined,'15분 후 재시도 허용')

  // Failing again pauses for another 15 minutes.
  const t1=await s.clock()
  const second=await s.work('Grok')
  assert.equal(second.steps[0].status,'한도 도달')
  const p2=(await s.state()).paused.Grok
  assert.ok(p2.until>=t1+15*MIN-5000&&p2.until<=t1+15*MIN+5000)

  s.clear('grok.limit')
  await s.advance(16*MIN)
  assert.equal((await s.state()).paused.Grok,undefined)
  const third=await s.work('Grok')
  assert.equal(third.status,'완료')
})

test('인증 정지 경로는 기존 30분·응답 형식·해제 규칙을 그대로 유지한다',unix,async t=>{
  const s=await startServer(t)
  const t0=await s.clock()
  s.flag('claude.auth')
  const stopped=await s.work('Claude')
  s.clear('claude.auth')
  assert.equal(stopped.steps[0].status,'인증 필요')

  const pause=(await s.state()).paused.Claude
  assert.deepEqual(Object.keys(pause).sort(),['reason','until'])
  assert.equal(pause.reason,'인증 필요')
  assert.ok(pause.until>=t0+30*MIN-5000&&pause.until<=t0+30*MIN+5000)

  const discuss=await s.work('Discuss')
  assert.deepEqual(discuss.excluded?.find(e=>e.name==='Claude'),{
    name:'Claude',reason:'auth',until:pause.until,detail:'인증 실패로 일시정지'
  })

  // Refresh without sign-out/re-login does not change auth pause.
  await s.refresh()
  assert.deepEqual((await s.state()).paused.Claude,pause)

  // Connection test lifts auth pause immediately, as before.
  await s.testProvider('Claude')
  assert.equal((await s.state()).paused.Claude,undefined)
})
