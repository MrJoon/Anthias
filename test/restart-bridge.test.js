import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {once} from 'node:events'
import {runBridge} from '../bridge.mjs'

const minute=60000
const deny=()=>Response.json({},{status:403})

// `script` holds the answers to each /state request; the last one repeats.
// A string is a boot ID with no reservation, null is a lost connection.
async function bridge(args,{script=['old','new'],running=2,post,cancel,worker=false,baseUrl='http://127.0.0.1:4317'}={}){
  let out='',err='',time=1700000000000,polls=0
  const start=time,calls=[]
  const code=await runBridge(args,{baseUrl,apiKey:baseUrl.startsWith('https')?'k':'',localKey:'local',worker,
    now:()=>time,sleep:async ms=>{time+=ms},
    stdout:{write:text=>{out+=text}},stderr:{write:text=>{err+=text}},
    fetchImpl:async(url,init)=>{
      const path=new URL(url).pathname
      if(path==='/state'){
        const at=script[Math.min(polls++,script.length-1)]
        const item=typeof at==='function'?at(time):at
        if(item===null)throw TypeError('fetch failed')
        return item instanceof Response?item:Response.json(typeof item==='string'?{bootId:item,restart:null}:item)
      }
      assert.equal(path,'/restart')
      calls.push({method:init.method,body:init.body&&JSON.parse(init.body),origin:init.headers.origin,type:init.headers['content-type'],auth:init.headers.authorization})
      if(init.method==='DELETE')return cancel?.()??Response.json({restart:null})
      const {wait=30,now=false}=calls.at(-1).body
      return post?.()??Response.json({restart:{scheduledAt:time,deadline:time+(now?0:wait*minute),running}})
    }})
  return {code,out,err,calls,polls,elapsed:time-start}
}
// The server clock is an hour ahead, so nothing may depend on both clocks agreeing.
const reserved=(running,wait=30)=>({bootId:'old',restart:{scheduledAt:1700003600000,deadline:1700003600000+wait*minute,running}})
const count=(text,part)=>text.split(part).length-1

test('기본 30분으로 예약하고 변화가 있을 때만 출력하며 새 서버가 응답하면 끝난다',async()=>{
  const {code,out,err,calls}=await bridge(['restart'],{script:['old',reserved(2),reserved(2),reserved(1),reserved(1),'old',null,null,'new']})
  assert.equal(code,0,err)
  assert.deepEqual(calls,[{method:'POST',body:{wait:30},origin:'http://127.0.0.1:4317',type:'application/json',auth:'Bearer local'}])
  assert.equal(count(out,'작업 1개 끝나면 재시작(최대 '),1)
  assert.match(out,/작업 2개 끝나면 재시작\(최대 \d\d:\d\d\)/)
  assert.equal(count(out,'연결이 끊겼습니다'),1)
  assert.match(out,/restart --cancel/)
  assert.match(out,/재시작 완료[^\n]*\n$/)
  assert.equal(err,'')
})

test('--wait 값을 보내고, 기다릴 작업이 없으면 곧 재시작한다고 알린다',async()=>{
  for(const [args,wait] of [[['--wait','1'],1],[['--wait=120'],120]]){
    const {code,out,calls}=await bridge(['restart',...args],{running:0})
    assert.equal(code,0)
    assert.deepEqual(calls[0].body,{wait})
    assert.match(out,/남은 작업이 없어 곧 재시작/)
  }
})

test('일시적 연결 끊김, 5xx, 빈 응답은 다시 시도하고 예약이 남아 있으면 계속 기다린다',async()=>{
  const bad=()=>new Response('<html>',{status:502}),empty=()=>new Response('starting')
  const {code,out,err}=await bridge(['restart'],{script:['old',reserved(1),null,reserved(1),bad,empty,'new']})
  assert.equal(code,0,err)
  assert.equal(count(out,'연결이 끊겼습니다'),2)
  assert.match(out,/재시작 완료/)
})

test('--now는 즉시 재시작을 요청하고 새 서버를 기다린다',async()=>{
  const {code,out,calls}=await bridge(['restart','--now'],{script:['old','old','old',null,'new']})
  assert.equal(code,0)
  assert.deepEqual(calls.map(c=>[c.method,c.body]),[['POST',{now:true}]])
  assert.match(out,/바로 재시작합니다\. 남은 작업 2개를 기다리지 않습니다/)
  assert.match(out,/재시작 완료/)
})

test('--cancel은 결과를 출력하고 바로 끝난다',async()=>{
  for(const [state,message] of [[reserved(1),/예약을 취소했습니다/],['old',/예약된 재시작이 없습니다/]]){
    const {code,out,calls,polls,elapsed}=await bridge(['restart','--cancel'],{script:[state]})
    assert.equal(code,0)
    assert.match(out,message)
    assert.deepEqual(calls,[{method:'DELETE',body:undefined,origin:'http://127.0.0.1:4317',type:'application/json',auth:'Bearer local'}])
    assert.equal(polls,1)
    assert.equal(elapsed,0)
  }
})

test('외부에서 취소되면 종료 중인 서버와 구분한 뒤 실패로 끝난다',async()=>{
  const {code,out,err,elapsed}=await bridge(['restart'],{script:['old',reserved(1),'old']})
  assert.equal(code,1)
  assert.match(err,/다른 곳에서 취소되었습니다/)
  assert.doesNotMatch(out,/재시작 완료/)
  // The old server can answer without a reservation for up to 6.5 seconds while it stops.
  assert.ok(elapsed>=6500&&elapsed<30000)
  const again=await bridge(['restart'],{script:['old','old','old',reserved(1),'old','old','old',null,'new']})
  assert.equal(again.code,0,again.err)
})

test('기한과 여유 시간이 지나도 돌아오지 않으면 실패하고, 늘어난 기한은 따른다',async()=>{
  for(const [args,after,wait] of [
    [['--wait','1'],null,1],
    [['--now'],null,0],
    [['--wait','1'],reserved(1,1),1],
    [['--wait','1'],reserved(1,60),60],
  ]){
    const {code,err,elapsed}=await bridge(['restart',...args],{script:['old',after]})
    assert.equal(code,3)
    assert.match(err,/재시작 실패/)
    assert.ok(elapsed>=wait*minute+30000&&elapsed<=wait*minute+3*minute,String(elapsed))
  }
})

test('서버 오류는 이유를 보여 주고 끝난다',async()=>{
  for(const args of [['restart'],['restart','--now'],['restart','--cancel']]){
    const {code,err,out,polls}=await bridge(args,{post:deny,cancel:deny})
    assert.equal(code,1)
    assert.match(err,/403[^]*소유자 기기에서만/)
    assert.equal(out,'')
    assert.equal(polls,1)
  }
  const reason='서버 재시작이 예정되어 있습니다.'
  const busy=await bridge(['restart'],{post:()=>Response.json({error:'restarting',reason},{status:503})})
  assert.equal(busy.code,1)
  assert.equal(busy.err,reason+'\n')
  // The command cannot send the confirmation password, so the refusal has to say what is missing.
  const confirm='바로 재시작하려면 소유자 확인 암호가 필요합니다.'
  const pin=await bridge(['restart','--now'],{post:()=>Response.json({error:'confirm',reason:confirm},{status:428})})
  assert.deepEqual([pin.code,pin.err,pin.out],[1,confirm+'\n',''])
  const revoked=await bridge(['restart'],{script:['old',()=>Response.json({},{status:401})]})
  assert.equal(revoked.code,1)
  assert.match(revoked.err,/401/)
  const offline=await bridge(['restart'],{script:[null]})
  assert.equal(offline.code,1)
  assert.match(offline.err,/연결할 수 없습니다/)
  const old=await bridge(['restart'],{script:[{}]})
  assert.equal(old.code,1)
  assert.match(old.err,/지원하지 않습니다/)
  assert.deepEqual([...offline.calls,...old.calls],[])
})

test('잘못된 인자와 Anthias 작업 안의 실행은 요청 전에 거부한다',async()=>{
  const wrong=[
    ...['0','121','-5','abc','','1e1','NaN'].map(value=>['restart','--wait',value]),
    ['restart','--wait'],['restart','--wait','--now'],['restart','--now','--cancel'],['restart','--now=false'],['restart','--cancel=no'],
    ['restart','10'],['restart','--repair'],['sessions','--now'],['sessions','--cancel'],['ask','--wait','5','고쳐 줘'],
  ]
  for(const [args,worker] of [...wrong.map(args=>[args,false]),[['restart'],true],[['restart','--cancel'],true]]){
    const {code,err,calls,polls}=await bridge(args,{worker})
    assert.equal(code,2,args.join(' '))
    assert.ok(err)
    assert.deepEqual([calls.length,polls],[0,0])
  }
})

test('원격 소유자 기기는 자기 키로 요청하고 도움말에 명령이 있다',async()=>{
  const {code,calls}=await bridge(['restart'],{baseUrl:'https://example.test'})
  assert.equal(code,0)
  assert.equal(calls[0].auth,'Bearer k')
  assert.equal(calls[0].origin,'https://example.test')
  const {out}=await bridge(['--help'])
  assert.match(out,/restart .*\[--wait <분>\] \[--now\] \[--cancel\]/)
})

test('실제 HTTP 연결에서 서버가 꺼졌다가 같은 포트로 돌아오면 완료한다',async t=>{
  let bootId='old',restart=null,seen
  const server=http.createServer(async(req,res)=>{
    let body=''
    for await(const chunk of req)body+=chunk
    if(req.url==='/restart'){
      seen={method:req.method,body}
      restart=req.method==='POST'?{scheduledAt:Date.now(),deadline:Date.now()+minute,running:1}:null
    }
    res.setHeader('content-type','application/json')
    res.end(JSON.stringify({bootId,restart}))
  })
  t.after(()=>server.close())
  const listen=async port=>{server.listen(port,'127.0.0.1');await once(server,'listening')}
  try{await listen(0)}
  catch(error){
    if(['EPERM','EACCES'].includes(error.code))return t.skip('임시 포트 권한 제한')
    throw error
  }
  const {port}=server.address()
  let out='',err='',step=0
  const run=args=>runBridge(args,{baseUrl:'http://127.0.0.1:'+port,apiKey:'',localKey:'',worker:false,
    stdout:{write:text=>{out+=text}},stderr:{write:text=>{err+=text}},
    // Each poll follows one change of the server, so the test never waits on real time.
    sleep:async()=>{
      step++
      if(step===1){server.close();server.closeAllConnections();await once(server,'close')}
      if(step===2){bootId='new';restart=null;await listen(port)}
    }})
  assert.equal(await run(['restart','--wait','1']),0,err)
  assert.deepEqual(seen,{method:'POST',body:'{"wait":1}'})
  assert.match(out,/작업 1개[^]*연결이 끊겼습니다[^]*재시작 완료/)
  assert.equal(await run(['restart','--cancel']),0,err)
  assert.deepEqual(seen,{method:'DELETE',body:''})
})
