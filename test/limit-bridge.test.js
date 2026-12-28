import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {once} from 'node:events'
import {parseArgs,runBridge} from '../bridge.mjs'

const id='11111111-2222-4333-8444-555555555555'
const otherId='22222222-3333-4444-8555-666666666666'
// Local noon keeps the hours used below on the same day in every time zone.
const baseNow=new Date(2030,0,10,12,0).getTime()
const at=(hour,minute=0,day=10)=>new Date(2030,0,day,hour,minute).getTime()

async function bridge(args,{states,post,cancel,projectOf,available=['Codex','Claude'],remote=false,worker=false,startAt=baseNow,pollMs=10}={}){
  let out='',err='',time=startAt,stateIndex=0,postBody
  const requests=[]
  const stateList=Array.isArray(states)?states:[states??{projectId:'p',project:'test',available,remote,jobs:[]}]
  const code=await runBridge(args,{
    baseUrl:'http://127.0.0.1:4317',apiKey:'',localKey:'',worker,pollMs,
    now:()=>time,sleep:async ms=>{time+=ms},
    stdout:{write:text=>{out+=text}},stderr:{write:text=>{err+=text}},
    fetchImpl:async(url,init={})=>{
      const path=new URL(url).pathname
      const method=init.method||'GET'
      const body=init.body?JSON.parse(init.body):undefined
      requests.push({method,path,body,headers:init.headers||{}})
      if(path==='/state'){
        const item=stateList[Math.min(stateIndex++,stateList.length-1)]
        return Response.json(typeof item==='function'?item(time):item)
      }
      if(path.startsWith('/jobs/project/')){
        const targetId=path.slice('/jobs/project/'.length)
        const pid=projectOf?.[targetId]
        return pid?Response.json({projectId:pid}):Response.json({},{status:404})
      }
      if(path==='/jobs'){
        postBody=body
        return post?post(body):Response.json({id,status:'실행 중'},{status:202})
      }
      if(path==='/queue/cancel'){
        return cancel?cancel(body,init.headers||{}):Response.json({},{status:200})
      }
      return Response.json({},{status:404})
    }
  })
  return {code,out,err,postBody,requests}
}

test('5시간 한도 소진 거절은 막힌 AI, 한도 종류, 리셋 시각, 대안 AI와 --reserve-on-limit 안내를 문장으로 출력한다',async()=>{
  const payload={
    error:'exhausted',
    message:'사용량이 소진되어 요청을 시작할 수 없습니다. Codex 5시간 한도 (23:10 리셋). 지금 쓸 수 있는 다른 AI: Claude, Gemini.',
    exhausted:[{agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt:at(23,10)}],resetAt:at(23,10)}],
    resetAt:at(23,10),
    alternatives:['Claude','Gemini'],
    reservable:true,
  }
  for(const extra of [[],['--json']]){
    const {code,out,err}=await bridge(['ask','--mode','Auto',...extra,'고쳐 줘'],{
      post:()=>Response.json(payload,{status:409})
    })
    assert.equal(code,1)
    assert.equal(out,'')
    assert.match(err,/사용량이 소진되어 요청을 시작할 수 없습니다/)
    assert.match(err,/Codex 5시간 한도 · 23:10 이후 다시 사용 가능/)
    assert.match(err,/지금 쓸 수 있는 다른 AI: Claude, Gemini/)
    assert.match(err,/--reserve-on-limit/)
    assert.doesNotMatch(err,/"error"|"exhausted"|"reservable"/)
  }
})

test('주간 한도 거절과 대안 없음, 예약 불가(reservable:false)를 구분해 출력한다',async()=>{
  const payload={
    error:'exhausted',
    message:'사용량이 소진되어 요청을 시작할 수 없습니다. Claude 주간 한도 (1월 14일 09:00 리셋).',
    exhausted:[{agent:'Claude',reason:'exhausted',windows:[{window:'week',resetAt:at(9,0,14)}],resetAt:at(9,0,14)}],
    resetAt:at(9,0,14),
    alternatives:[],
    reservable:false,
  }
  const {code,out,err}=await bridge(['ask','--mode','Auto','고쳐 줘'],{
    post:()=>Response.json(payload,{status:409})
  })
  assert.equal(code,1)
  assert.equal(out,'')
  assert.match(err,/Claude 주간 한도 · 1월 14일 09:00 이후 다시 사용 가능/)
  assert.match(err,/지금 쓸 수 있는 다른 AI가 없습니다/)
  assert.doesNotMatch(err,/--reserve-on-limit/)
})

test('시각 모름, 요금제·동시 소진, 보존 한도, 복수 AI 거절도 사람이 읽는 문장으로 출력한다',async()=>{
  const unknown=await bridge(['ask','--mode','Auto','고쳐 줘'],{
    post:()=>Response.json({
      error:'exhausted',
      exhausted:[{agent:'Grok',reason:'exhausted',windows:[{window:'plan',resetAt:null}],resetAt:null}],
      resetAt:null,alternatives:[],reservable:true,
    },{status:409})
  })
  assert.equal(unknown.code,1)
  assert.match(unknown.err,/Grok 요금제 한도 · 리셋 시각 미확인/)
  assert.match(unknown.err,/지금 쓸 수 있는 다른 AI가 없습니다/)
  assert.match(unknown.err,/--reserve-on-limit/)

  const reserved=await bridge(['ask','--mode','Auto','고쳐 줘'],{
    post:()=>Response.json({
      error:'exhausted',
      exhausted:[{agent:'Codex',reason:'reserved',windows:[{window:'five',resetAt:at(15,0)},{window:'week',resetAt:at(9,0,14)}],resetAt:at(9,0,14)}],
      resetAt:at(9,0,14),alternatives:['Claude'],reservable:true,
    },{status:409})
  })
  assert.equal(reserved.code,1)
  assert.match(reserved.err,/보존 한도 때문에 요청을 시작할 수 없습니다/)
  assert.match(reserved.err,/Codex 5시간·주간 보존 한도 · 1월 14일 09:00 이후 다시 사용 가능/)
  assert.match(reserved.err,/지금 쓸 수 있는 다른 AI: Claude/)

  const mixed=await bridge(['ask','--mode','Auto','고쳐 줘'],{
    post:()=>Response.json({
      error:'exhausted',
      exhausted:[
        {agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt:at(23,10)}],resetAt:at(23,10)},
        {agent:'Claude',reason:'reserved',windows:[{window:'week',resetAt:null}],resetAt:null},
      ],
      resetAt:at(23,10),alternatives:[],reservable:true,
    },{status:409})
  })
  assert.equal(mixed.code,1)
  assert.match(mixed.err,/사용량이 소진되어 요청을 시작할 수 없습니다/)
  assert.match(mixed.err,/Codex 5시간 한도 · 23:10 이후 다시 사용 가능/)
  assert.match(mixed.err,/Claude 주간 보존 한도 · 리셋 시각 미확인/)

  const fallback=await bridge(['ask','--mode','Auto','고쳐 줘'],{
    post:()=>Response.json({error:'exhausted',message:'모든 AI 한도가 소진되었습니다.',exhausted:[],resetAt:at(23,10),alternatives:[],reservable:false},{status:409})
  })
  assert.equal(fallback.code,1)
  assert.match(fallback.err,/모든 AI 한도가 소진되었습니다/)
  assert.match(fallback.err,/23:10/)
  assert.match(fallback.err,/지금 쓸 수 있는 다른 AI가 없습니다/)
})

test('ask --reserve-on-limit은 reserveOnLimit:true를 보내고 프롬프트에 섞이지 않는다',async()=>{
  const doneJob={id,projectId:'p',session:'기본',status:'완료',mode:'Auto',steps:[{name:'Codex',role:'개발',status:'완료',text:'완료'}]}
  const plain=await bridge(['ask','--mode','Auto','버그를','고쳐','줘'],{states:{projectId:'p',project:'test',available:['Codex'],jobs:[doneJob]}})
  assert.equal(plain.code,0,plain.err)
  assert.equal('reserveOnLimit' in plain.postBody,false)
  assert.equal(plain.postBody.prompt,'버그를 고쳐 줘')

  for(const args of [
    ['--reserve-on-limit','버그를','고쳐','줘'],
    ['버그를','--reserve-on-limit','고쳐','줘'],
    ['버그를','고쳐','줘','--reserve-on-limit'],
  ]){
    const res=await bridge(['ask','--mode','Auto',...args],{states:{projectId:'p',project:'test',available:['Codex'],jobs:[doneJob]}})
    assert.equal(res.code,0,res.err)
    assert.equal(res.postBody.reserveOnLimit,true)
    assert.equal(res.postBody.prompt,'버그를 고쳐 줘')
    assert.doesNotMatch(res.postBody.prompt,/reserve-on-limit/)
  }

  const literal=await bridge(['ask','--mode','Auto','--','--reserve-on-limit','설명'],{states:{projectId:'p',project:'test',available:['Codex'],jobs:[doneJob]}})
  assert.equal(literal.code,0,literal.err)
  assert.equal('reserveOnLimit' in literal.postBody,false)
  assert.equal(literal.postBody.prompt,'--reserve-on-limit 설명')

  assert.throws(()=>parseArgs(['ask','--reserve-on-limit=true','요청']),/값 없이/)
  for(const bad of [['status',id,'--reserve-on-limit'],['sessions','--reserve-on-limit'],['cancel',id,'--reserve-on-limit']]){
    const res=await bridge(bad)
    assert.equal(res.code,2)
    assert.equal(res.requests.length,0)
  }

  const help=await bridge(['--help'])
  assert.equal(help.code,0)
  assert.match(help.out,/--reserve-on-limit/)
  assert.match(help.out,/cancel <작업 ID>/)
})

test('예약 접수되면 플래그·설정 auto 모두 작업 ID, 예약 시각, 5분 확인, wait·취소를 안내하고 기다리지 않고 정상 종료한다',async()=>{
  const reserved={
    agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt:at(23,10)}],
    resetAt:at(23,10),nextCheckAt:at(23,10),
    message:'사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인',
  }
  for(const [label,flags,expectFlag] of [
    ['--reserve-on-limit',['--reserve-on-limit'],true],
    ['설정 auto 자동 예약',[],false],
  ]){
    const {code,out,err,postBody,requests}=await bridge(['ask','--mode','Auto','--timeout','1',...flags,'리팩터링해 줘'],{
      post:()=>Response.json({id,status:'대기열',reserved},{status:202})
    })
    assert.equal(code,0,label+': '+err)
    assert.equal(postBody.reserveOnLimit,expectFlag?true:undefined)
    assert.deepEqual(requests.map(r=>r.method+' '+r.path),['GET /state','POST /jobs'])
    assert.ok(out.includes(id),out)
    assert.match(out,/23:10/)
    assert.match(out,/5분마다/)
    assert.ok(out.includes('node bridge.mjs wait '+id),out)
    assert.ok(out.includes('node bridge.mjs cancel '+id),out)
  }

  // Unknown reset time without server message falls back to exhaustion.js wording and shows first check time.
  const unknown=await bridge(['ask','--mode','Auto','--reserve-on-limit','요청'],{
    post:()=>Response.json({id,status:'대기열',reserved:{
      agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt:null}],resetAt:null,nextCheckAt:at(12,5),
    }},{status:202})
  })
  assert.equal(unknown.code,0,unknown.err)
  assert.match(unknown.out,/사용량 리셋 대기 · Codex 5시간 한도 · 리셋 시각 미확인 · 5분마다 확인/)
  assert.match(unknown.out,/첫 확인 12:05/)
  assert.match(unknown.out,/5분마다/)

  // JSON output stays valid JSON and exits 0 without polling.
  const json=await bridge(['ask','--mode','Auto','--reserve-on-limit','--json','요청'],{
    post:()=>Response.json({id,status:'대기열',reserved},{status:202})
  })
  assert.equal(json.code,0,json.err)
  assert.deepEqual(JSON.parse(json.out),{id,status:'대기열',reserved})
  assert.deepEqual(json.requests.map(r=>r.method+' '+r.path),['GET /state','POST /jobs'])
})

test('status는 한도 대기 사유와 취소 방법을 보여 주고 when이 미래여도 예약 시간 대기로 덮어쓰지 않는다',async()=>{
  const limitWait={agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt:at(23,10)}],resetAt:at(23,10),nextCheckAt:at(23,10),attempts:0}
  const waitingText='사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인'
  const job={id,projectId:'p',session:'기본',mode:'Auto',status:'대기열',when:at(23,10),waiting:'limit',limitWait,waitingText,steps:[]}
  const res=await bridge(['status',id],{states:{projectId:'p',project:'test',jobs:[job]}})
  assert.equal(res.code,0,res.err)
  assert.ok(res.out.includes('대기 이유 · '+waitingText),res.out)
  assert.doesNotMatch(res.out,/예약 시간 대기/)
  assert.ok(res.out.includes('node bridge.mjs wait '+id),res.out)
  assert.ok(res.out.includes('node bridge.mjs cancel '+id),res.out)

  const json=await bridge(['status',id,'--json'],{states:{projectId:'p',project:'test',jobs:[job]}})
  assert.equal(json.code,0,json.err)
  const parsed=JSON.parse(json.out)
  assert.equal(parsed.waiting,'limit')
  assert.equal(parsed.waitingText,waitingText)
  assert.deepEqual(parsed.limitWait,limitWait)

  // Without waitingText, status formats limitWait directly with exhaustion.js.
  const weekWait={agent:'Claude',reason:'exhausted',windows:[{window:'week',resetAt:at(9,0,14)}],resetAt:at(9,0,14),nextCheckAt:at(9,0,14),attempts:1}
  const weekJob={id,projectId:'p',session:'기본',mode:'Auto',status:'대기열',when:at(9,0,14),waiting:'limit',limitWait:weekWait,steps:[]}
  const computed=await bridge(['status',id],{states:{projectId:'p',project:'test',jobs:[weekJob]}})
  assert.equal(computed.code,0,computed.err)
  assert.ok(computed.out.includes('대기 이유 · 사용량 리셋 대기 · Claude 주간 한도 · 1월 14일 09:00 이후 5분마다 확인'),computed.out)

  // Once quota is back and the job waits for a session slot, show the slot reason instead.
  const slotJob={id,projectId:'p',session:'기본',mode:'Auto',status:'대기열',when:at(11,55),waiting:'session',limitWait,steps:[]}
  const slotRes=await bridge(['status',id],{states:{projectId:'p',project:'test',jobs:[slotJob]}})
  assert.equal(slotRes.code,0,slotRes.err)
  assert.ok(slotRes.out.includes('대기 이유 · 같은 대화의 작업'),slotRes.out)
  assert.doesNotMatch(slotRes.out,/사용량 리셋 대기|예약 취소/)
})

test('sessions는 한도 대기 사유를 대화 목록에 표시하고 일반 대화 출력은 유지한다',async()=>{
  const limitJob={
    id,projectId:'p',session:'한도대화',mode:'Auto',status:'대기열',date:2,when:at(23,10),
    waiting:'limit',
    limitWait:{agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt:at(23,10)}],resetAt:at(23,10),nextCheckAt:at(23,10),attempts:0},
    waitingText:'사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인',
    steps:[],
  }
  const normalJob={id:otherId,projectId:'p',session:'일반대화',mode:'Auto',status:'완료',date:1,steps:[]}
  const states={projectId:'p',project:'test',jobs:[limitJob,normalJob]}

  const text=await bridge(['sessions'],{states})
  assert.equal(text.code,0,text.err)
  const lines=text.out.trim().split('\n')
  assert.equal(lines[0],`한도대화 · 대기 · 사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인 · ${id}`)
  assert.equal(lines[1],`일반대화 · 완료 · ${otherId}`)

  const json=await bridge(['sessions','--json'],{states})
  assert.equal(json.code,0,json.err)
  const items=JSON.parse(json.out)
  assert.equal(items[0].waitingText,limitJob.waitingText)
  assert.equal('waitingText' in items[1],false)
})

test('wait는 한도 대기 사유를 중복 없이 알리고 완료·시간 초과·--json을 올바르게 처리한다',async()=>{
  const wait1={
    id,projectId:'p',session:'기본',mode:'Auto',status:'대기열',when:at(23,10),waiting:'limit',
    limitWait:{agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt:at(23,10)}],resetAt:at(23,10),nextCheckAt:at(23,10),attempts:0},
    waitingText:'사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인',steps:[],
  }
  const wait2={
    ...wait1,when:at(23,15),
    limitWait:{...wait1.limitWait,nextCheckAt:at(23,15),attempts:1},
    waitingText:'사용량 리셋 대기 · Codex 주간 한도 · 1월 14일 09:00 이후 5분마다 확인',
  }
  const done={id,projectId:'p',session:'기본',mode:'Auto',status:'완료',steps:[{name:'Codex',role:'개발',status:'완료',text:'수정 끝'}]}

  const completed=await bridge(['wait',id,'--timeout','5'],{
    states:[
      {projectId:'p',jobs:[wait1]},
      {projectId:'p',jobs:[wait1]},
      {projectId:'p',jobs:[wait2]},
      {projectId:'p',jobs:[done]},
    ]
  })
  assert.equal(completed.code,0,completed.err)
  assert.equal(completed.err.split(wait1.waitingText).length-1,1)
  assert.equal(completed.err.split(wait2.waitingText).length-1,1)
  assert.match(completed.out,/\[완료\] Auto · Codex/)

  const completedJson=await bridge(['wait',id,'--timeout','5','--json'],{
    states:[{projectId:'p',jobs:[wait1]},{projectId:'p',jobs:[done]}]
  })
  assert.equal(completedJson.code,0)
  assert.equal(JSON.parse(completedJson.out).status,'완료')
  assert.ok(completedJson.err.includes(wait1.waitingText))

  const timedOut=await bridge(['wait',id,'--timeout','0.02'],{
    states:[{projectId:'p',jobs:[wait1]}]
  })
  assert.equal(timedOut.code,3)
  assert.equal(timedOut.out,'')
  assert.ok(timedOut.err.includes(wait1.waitingText),timedOut.err)
  assert.ok(timedOut.err.includes('node bridge.mjs wait '+id),timedOut.err)
  assert.ok(timedOut.err.includes('node bridge.mjs cancel '+id),timedOut.err)
})

test('cancel은 기존 /queue/cancel API로 대기 작업을 취소하고 오류와 잘못된 사용을 처리한다',async()=>{
  const queued={id,projectId:'p',session:'기본',mode:'Auto',status:'대기열',waiting:'limit',steps:[]}
  const ok=await bridge(['cancel',id],{states:{projectId:'p',project:'test',jobs:[queued]}})
  assert.equal(ok.code,0,ok.err)
  assert.match(ok.out,new RegExp('대기 작업을 취소했습니다 · '+id))
  const cancelReq=ok.requests.find(r=>r.path==='/queue/cancel')
  assert.deepEqual([cancelReq.method,cancelReq.body],['POST',{id}])

  const okJson=await bridge(['cancel',id,'--json'],{states:{projectId:'p',project:'test',jobs:[queued]}})
  assert.equal(okJson.code,0,okJson.err)
  assert.deepEqual(JSON.parse(okJson.out),{id,status:'취소됨'})

  // Cancels a queued task belonging to another project by resolving its project first.
  const otherProj=await bridge(['cancel',otherId],{
    states:{projectId:'p',project:'test',jobs:[]},
    projectOf:{[otherId]:'p2'},
  })
  assert.equal(otherProj.code,0,otherProj.err)
  const crossReq=otherProj.requests.find(r=>r.path==='/queue/cancel')
  assert.equal(crossReq.headers['x-anthias-view'],'p2')

  const missing=await bridge(['cancel',id],{
    states:{projectId:'p',project:'test',jobs:[]},
    cancel:()=>Response.json({},{status:404}),
  })
  assert.equal(missing.code,1)
  assert.match(missing.err,/취소할 수 있는 대기 작업이 아닙니다/)

  const forbidden=await bridge(['cancel',id],{
    states:{projectId:'p',project:'test',remote:true,jobs:[queued]},
    cancel:()=>Response.json({},{status:403}),
  })
  assert.equal(forbidden.code,1)
  assert.match(forbidden.err,/이 PC나 소유자 기기에서만 취소/)

  for(const [args,worker] of [[['cancel'],false],[['cancel','not-a-uuid'],false],[['cancel',id],true]]){
    const bad=await bridge(args,{worker})
    assert.equal(bad.code,2)
    assert.equal(bad.requests.length,0)
  }
})

test('모의 HTTP 서버에서 소진 거절 → 예약 접수 → status·sessions·wait → 취소가 계약대로 동작한다',async t=>{
  const resetAt=at(23,10)
  const jobs=[]
  const seenBodies=[]
  const server=http.createServer(async(req,res)=>{
    let raw=''
    for await(const chunk of req)raw+=chunk
    const body=raw?JSON.parse(raw):{}
    res.setHeader('content-type','application/json')
    if(req.method==='GET'&&req.url==='/state'){
      res.end(JSON.stringify({projectId:'p',project:'test',available:['Codex','Claude'],jobs}))
      return
    }
    if(req.method==='POST'&&req.url==='/jobs'){
      seenBodies.push(body)
      if(!body.reserveOnLimit){
        res.writeHead(409)
        res.end(JSON.stringify({
          error:'exhausted',
          message:'사용량이 소진되어 요청을 시작할 수 없습니다. Codex 5시간 한도 (23:10 리셋). 지금 쓸 수 있는 다른 AI: Claude.',
          exhausted:[{agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt}],resetAt}],
          resetAt,alternatives:['Claude'],reservable:true,
        }))
        return
      }
      const limitWait={agent:'Codex',reason:'exhausted',windows:[{window:'five',resetAt}],resetAt,nextCheckAt:resetAt,attempts:0}
      const waitingText='사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인'
      const job={id,projectId:'p',session:body.session||'기본',mode:body.mode,status:'대기열',date:baseNow,when:resetAt,waiting:'limit',limitWait,waitingText,steps:[]}
      jobs.unshift(job)
      res.writeHead(202)
      res.end(JSON.stringify({
        id,status:'대기열',
        reserved:{agent:'Codex',reason:'exhausted',windows:limitWait.windows,resetAt,nextCheckAt:resetAt,message:waitingText},
      }))
      return
    }
    if(req.method==='POST'&&req.url==='/queue/cancel'){
      const target=jobs.find(j=>j.id===body.id&&j.status==='대기열')
      if(!target){res.writeHead(404);res.end('{}');return}
      target.status='취소됨'
      delete target.waiting
      res.end('{}')
      return
    }
    res.writeHead(404)
    res.end('{}')
  })
  t.after(()=>{server.close();server.closeAllConnections?.()})
  try{
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
  }catch(error){
    if(['EPERM','EACCES'].includes(error.code))return t.skip('임시 포트 권한 제한')
    throw error
  }
  const {port}=server.address()
  const run=async args=>{
    let out='',err='',time=baseNow
    const code=await runBridge(args,{
      baseUrl:'http://127.0.0.1:'+port,apiKey:'',localKey:'',worker:false,pollMs:10,
      now:()=>time,sleep:async ms=>{time+=ms},
      stdout:{write:s=>{out+=s}},stderr:{write:s=>{err+=s}},
    })
    return {code,out,err}
  }

  // 1) Refusal without --reserve-on-limit
  const refused=await run(['ask','--mode','Auto','기능을 구현해 줘'])
  assert.equal(refused.code,1)
  assert.equal('reserveOnLimit' in seenBodies[0],false)
  assert.match(refused.err,/Codex 5시간 한도 · 23:10 이후 다시 사용 가능/)
  assert.match(refused.err,/지금 쓸 수 있는 다른 AI: Claude/)
  assert.match(refused.err,/--reserve-on-limit/)

  // 2) Reserve with --reserve-on-limit
  const reserved=await run(['ask','--mode','Auto','--reserve-on-limit','기능을 구현해 줘'])
  assert.equal(reserved.code,0,reserved.err)
  assert.equal(seenBodies[1].reserveOnLimit,true)
  assert.equal(seenBodies[1].prompt,'기능을 구현해 줘')
  assert.ok(reserved.out.includes(id),reserved.out)
  assert.match(reserved.out,/23:10/)
  assert.match(reserved.out,/5분마다/)
  assert.ok(reserved.out.includes('node bridge.mjs wait '+id))
  assert.ok(reserved.out.includes('node bridge.mjs cancel '+id))

  // 3) status, sessions, wait show the limit-wait reason
  const st=await run(['status',id])
  assert.equal(st.code,0,st.err)
  assert.match(st.out,/대기 이유 · 사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인/)

  const sess=await run(['sessions'])
  assert.equal(sess.code,0,sess.err)
  assert.match(sess.out,/사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인/)

  const waited=await run(['wait',id,'--timeout','0.02'])
  assert.equal(waited.code,3)
  assert.match(waited.err,/사용량 리셋 대기 · Codex 5시간 한도 · 23:10 이후 5분마다 확인/)

  // 4) cancel uses /queue/cancel and a second cancel reports 404
  const cancelled=await run(['cancel',id])
  assert.equal(cancelled.code,0,cancelled.err)
  assert.match(cancelled.out,new RegExp('대기 작업을 취소했습니다 · '+id))
  assert.equal(jobs[0].status,'취소됨')

  const cancelledAgain=await run(['cancel',id])
  assert.equal(cancelledAgain.code,1)
  assert.match(cancelledAgain.err,/취소할 수 있는 대기 작업이 아닙니다/)
})

test('status는 정지된 AI의 원인 창·종료 시각·재확인 중 문구를 출력하고 15분 정지와 인증 정지는 기존 형식을 유지한다',async()=>{
  const decNow=new Date(2026,11,25,9,0).getTime()
  const dec27=new Date(2026,11,27,7,1).getTime()
  const dec25_1205=new Date(2026,11,25,12,5).getTime()
  const dec25_0915=new Date(2026,11,25,9,15).getTime()
  const dec25_0930=new Date(2026,11,25,9,30).getTime()
  const excluded=[
    {name:'Codex',reason:'paused',until:dec27,detail:'한도 도달로 일시정지',windows:[{window:'week',resetAt:dec27}],recheck:false,message:'주간 한도 · 12월 27일 07:01까지'},
    {name:'Gemini',reason:'exhausted',until:dec25_1205+15*60000,detail:'사용 한도 소진',windows:[{window:'five',resetAt:dec25_1205}],recheck:true,message:'5시간 한도 · 재확인 필요'},
    {name:'Grok',reason:'paused',until:dec25_0915,detail:'한도 도달로 일시정지'},
    {name:'Claude',reason:'auth',until:dec25_0930,detail:'인증 실패로 일시정지'},
  ]
  const job={id,projectId:'p',session:'기본',mode:'Discuss',status:'완료',excluded,steps:[{name:'Grok',role:'합의',status:'완료',text:'완료'}]}

  const res=await bridge(['status',id],{states:{projectId:'p',project:'test',jobs:[job]},startAt:decNow})
  assert.equal(res.code,0,res.err)
  const lines=res.out.split('\n').filter(line=>line.startsWith('빠진 AI'))
  assert.deepEqual(lines,[
    '빠진 AI · Codex · 일시정지 · 주간 한도 · 12월 27일 07:01까지',
    '빠진 AI · Gemini · 한도 소진 · 5시간 한도 · 재확인 필요',
    '빠진 AI · Grok · 일시정지 · 해제 09:15',
    '빠진 AI · Claude · 인증 만료 · 설정 → AI 도구에서 연결 검사',
  ])

  const json=await bridge(['status',id,'--json'],{states:{projectId:'p',project:'test',jobs:[job]},startAt:decNow})
  assert.equal(json.code,0,json.err)
  assert.deepEqual(JSON.parse(json.out).excluded,excluded)

  // When server message is omitted, status formats windows/until/recheck with exhaustion.js pauseLabel.
  const withoutMessage={
    ...job,
    excluded:[
      {name:'Codex',reason:'paused',until:dec25_1205,detail:'한도 도달로 일시정지',windows:[{window:'five',resetAt:dec25_1205}],recheck:false},
      {name:'Grok',reason:'paused',until:dec27,detail:'한도 도달로 일시정지',windows:[{window:'plan',resetAt:dec27}],recheck:false},
      {name:'Gemini',reason:'paused',until:dec25_1205+15*60000,detail:'한도 도달로 일시정지',windows:[{window:'five',resetAt:dec25_1205},{window:'week',resetAt:dec27}],recheck:true},
    ],
  }
  const fallback=await bridge(['status',id],{states:{projectId:'p',project:'test',jobs:[withoutMessage]},startAt:decNow})
  assert.equal(fallback.code,0,fallback.err)
  assert.deepEqual(fallback.out.split('\n').filter(line=>line.startsWith('빠진 AI')),[
    '빠진 AI · Codex · 일시정지 · 5시간 한도 · 12:05까지',
    '빠진 AI · Grok · 일시정지 · 요금제 한도 · 12월 27일 07:01까지',
    '빠진 AI · Gemini · 일시정지 · 5시간·주간 한도 · 재확인 필요',
  ])
})
