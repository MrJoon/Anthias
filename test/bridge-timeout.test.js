import test from 'node:test'
import assert from 'node:assert/strict'
import {runBridge} from '../bridge.mjs'

const id='11111111-2222-4333-8444-555555555555'
const wait='node bridge.mjs wait '+id
const running={status:'실행 중'}

async function bridge(args,jobs=[],worker=false){
  let out='',err='',time=0,index=0
  const requests=[]
  const code=await runBridge(args,{
    baseUrl:'http://127.0.0.1:4317',apiKey:'',localKey:'',worker,
    stdout:{write:s=>{out+=s}},stderr:{write:s=>{err+=s}},
    now:()=>time,sleep:async ms=>{time+=ms},
    fetchImpl:async(url,{method})=>{
      const path=new URL(url).pathname
      requests.push(method+' '+path)
      if(path==='/jobs')return Response.json({id},{status:202})
      if(path!=='/state')return Response.json({},{status:404})
      const job=jobs[index++]??jobs.at(-1)
      if(job instanceof Error)throw job
      return Response.json({projectId:'p',jobs:job?[{id,projectId:'p',mode:'Auto',steps:[],...job}]:[]})
    }
  })
  return {code,out,err,requests}
}

for(const command of ['ask','wait']){
  const args=[command,command==='ask'?'요청':id,'--timeout','1']
  const initial=command==='ask'?[null]:[]
  test(command+' 대기 시간만 끝나면 작업을 취소하지 않고 실제 ID와 종료 코드 3을 돌려준다',async()=>{
    const {code,out,err,requests}=await bridge([...args,'--json'],[...initial,running])
    assert.equal(code,3,err)
    assert.equal(out,'')
    assert.ok(err.includes('작업은 서버에서 계속 실행 중입니다. 이어서 기다리기: '+wait),err)
    assert.deepEqual(requests,[...(command==='ask'?['GET /state','POST /jobs']:[]),'GET /state','GET /state'])
  })

  test(command+' 마지막 조회에서 실패·서버 시간 종료·연결 오류는 코드 1, 완료는 0이다',async()=>{
    for(const status of ['실패','시간 종료','완료','연결 오류']){
      const last=status==='연결 오류'?Error('offline'):{status}
      const {code,out,err}=await bridge(args,[...initial,running,last])
      assert.equal(code,status==='완료'?0:1,err)
      if(last instanceof Error)assert.match(err,/서버에 연결할 수 없습니다/)
      else assert.ok(out.includes('['+status+']'),out)
      assert.doesNotMatch(out+err,/계속 실행 중입니다|bridge\.mjs wait/)
    }
  })
}

test('status는 진행 중인 작업에 wait를 표시한다',async()=>{
  for(const status of ['실행 중','대기열','승인 대기','복구 대기']){
    const {code,out,err}=await bridge(['status',id],[{status}])
    assert.equal(code,0,err)
    assert.ok(out.includes(wait),out)
    assert.doesNotMatch(out,/원인|다시 실행/)
  }
})

test('status는 서버가 허용한 행동만 명령 또는 웹 안내로 보여 준다',async()=>{
  for(const [status,actions,web] of [
    ['실패',['retry','check-connection'],'연결 검사'],
    ['중단',['continue'],'이어하기'],
    ['시간 종료',['retry','continue'],'이어하기'],
    ['예산 도달',['raise-budget'],'예산 늘려 계속'],
    ['한도 도달',['switch-agent','check-connection'],'다른 AI로 실행, 연결 검사'],
    ['실패',[],'']
  ]){
    const guidance={reason:status+' 상세 원인',actions}
    const job={status,guidance,session:'개발 대화',mode:'Review',note:'이전 진행 메모',prompt:'비공개 요청'}
    const {code,out,err}=await bridge(['status',id],[job])
    assert.equal(code,0,err)
    assert.ok(out.includes('원인 · '+guidance.reason),out)
    assert.equal(out.includes('node bridge.mjs ask --mode Review --project "p" --session "개발 대화"'),actions.includes('retry'),out)
    assert.equal(out.split('\n').find(line=>line.startsWith('웹 화면')),web?'웹 화면에서 할 수 있는 일 · '+web:undefined)
    assert.doesNotMatch(out,/--continue|bridge\.mjs wait|이전 진행 메모|비공개 요청/)
    const json=JSON.parse((await bridge(['status',id,'--json'],[job])).out)
    assert.deepEqual(json.guidance,guidance)
    assert.equal(Boolean(json.command),actions.includes('retry'))
  }
})

test('브리지로 다시 실행할 수 없으면 웹으로 안내하고 알 수 없는 행동은 명령으로 쓰지 않는다',async()=>{
  const guidance={reason:'실행 오류',actions:['retry','apply']}
  for(const extra of [{mode:'Codex'},{attachments:[{}]},{tokens:500},{session:'$(unsafe)'},{worker:true}]){
    const job={status:'실패',guidance,...extra}
    const {out}=await bridge(['status',id],[job],extra.worker)
    assert.match(out,/웹 화면.*다시 실행/)
    assert.doesNotMatch(out,/node bridge|apply/)
  }
})

test('guidance가 없을 때 저장된 실패 원인이나 이전 서버 상태만으로 동작하고 명령을 추측하지 않는다',async()=>{
  for(const job of [
    {status:'실패',failure:{reason:'디스크 공간이 부족합니다.',at:1}},
    {status:'중단',note:'이전 서버에서 중단됨'},
    {status:'시간 종료'},{status:'완료'}
  ]){
    const {code,out,err}=await bridge(['status',id],[job])
    assert.equal(code,0,err)
    if(job.failure)assert.ok(out.includes(job.failure.reason))
    if(job.note)assert.ok(out.includes(job.note))
    if(job.status==='완료')assert.doesNotMatch(out,/원인/)
    assert.doesNotMatch(out,/node bridge|웹 화면|undefined/)
  }
})

test('도움말은 ask와 wait의 종료 코드 3을 설명한다',async()=>{
  const {out}=await bridge(['--help'])
  assert.match(out,/ask와 wait.*종료 코드 3.*--timeout.*중단되지 않습니다/)
})

const soloNote='의견이 Claude 1개만 모여 단독 의견입니다. 빠진 AI: Codex(보존 한도), Grok(한도 도달)'
const solo={status:'검토 필요',mode:'Discuss',note:soloNote,steps:[
  {name:'Claude',role:'의견',status:'완료',text:'단독 분석'},{name:'Grok',role:'의견',status:'한도 도달'}]}

test('status는 끝난 작업의 상태와 note를 보여 주고 원인·보류 안내와 겹쳐 쓰지 않는다',async()=>{
  const {code,out,err}=await bridge(['status',id],[solo])
  assert.equal(code,0,err)
  assert.ok(out.startsWith('[검토 필요] '),out)
  assert.equal(out.split('\n').filter(line=>line==='참고: '+soloNote).length,1,out)
  assert.doesNotMatch(out,/원인|bridge\.mjs wait/)
  const json=JSON.parse((await bridge(['status',id,'--json'],[solo])).out)
  assert.deepEqual([json.status,json.note],['검토 필요',soloNote])

  assert.doesNotMatch((await bridge(['status',id],[{status:'완료'}])).out,/참고/)
  assert.equal('note' in JSON.parse((await bridge(['status',id,'--json'],[{status:'완료'}])).out),false)
  for(const job of [{status:'중단',note:'이전 서버에서 중단됨'},{status:'통합 보류',note:'통합 충돌',hold:{lanes:[]}}]){
    const {out}=await bridge(['status',id],[job])
    assert.equal(out.split(job.note).length,2,out)
  }
})

test('ask와 wait는 검토 필요로 끝난 논의를 더 기다리지 않고 note와 의견을 보여 준다',async()=>{
  for(const [args,jobs] of [[['ask','--mode','Discuss','요청'],[null,running,solo]],[['wait',id],[running,solo]]]){
    const {code,out,err,requests}=await bridge(args,jobs)
    // Only a completed task exits with 0. Code 3 would mean the bridge gave up waiting.
    assert.equal(code,1,err)
    assert.ok(out.includes('[검토 필요] Discuss'),out)
    assert.ok(out.includes('참고: '+soloNote),out)
    assert.ok(out.includes('단독 분석'),out)
    assert.doesNotMatch(err,/대기 시간 초과/)
    assert.equal(requests.filter(r=>r==='GET /state').length,jobs.length)
  }
})
