import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {JSDOM} from 'jsdom'
import {git,prepare} from '../server/projects/workspace.js'
import {AgentHealth} from '../server/jobs/runner.js'
import {workflow} from '../server/jobs/workflow.js'
import {evaluateQuality} from '../server/review/verify.js'
import {metrics} from '../server/ai/metrics.js'
import {learn} from '../public/routing.js'
import {hasIndependentReview,publishBlock} from '../public/planner.js'
import {laneReviewLine,laneReviews,renderLaneReviews} from '../public/detail.js'
import {repairOwner} from '../providers/index.js'
import {runBridge} from '../bridge.mjs'

const usage={input:100,output:50,usd:.01}
// Waits for an event instead of guessing how long it takes; the limit only stops a failing test.
const until=event=>Promise.race([event,new Promise(resolve=>setTimeout(resolve,20000).unref())])
const POOL=['Codex','Claude','Gemini']

// Mock AIs: each lane writes its own file. `review` answers a lane review, `recheck` a re-review.
async function split(t,{tasks=['a','b'],pool=POOL,depth='standard',crossReview=true,develop,review=()=>'[충족] 구현 확인',recheck,merged='[충족] 갈래 사이 충돌 없음',options,health=new AgentHealth(),signal,...extra}={}){
  const base=mkdtempSync(join(tmpdir(),'anthias-lane-review-'))
  t.after(()=>rmSync(base,{recursive:true,force:true,maxRetries:5}))
  const root=join(base,'repo')
  git(base,['init','-q',root])
  writeFileSync(join(root,'base.txt'),'initial\n')
  git(root,['add','.'])
  git(root,['-c','commit.gpgsign=false','-c','user.name=t','-c','user.email=t@localhost','commit','-qm','init'])
  const job={dir:join(base,'work'),mode:'Auto',effort:'auto',prompt:'전체 목표',depth,crossReview,steps:[],
    boardTasks:tasks.map(name=>({title:'갈래 '+name,prompt:name+'.txt 작성',dependsOn:[]})),...extra}
  prepare(job,root)
  const calls=[]
  const call=async(name,prompt,dir,choice,opts)=>{
    const lane=tasks.find(n=>prompt.includes(n+'.txt 작성')&&dir!==job.dir)
    const kind=!opts.chat?prompt.includes('교차 검토에서 아래 [미충족]')?'fix':'develop':dir===job.dir?'merged':prompt.includes('[이전 판정]')?'recheck':'review'
    const entry={name,kind,lane,prompt}
    calls.push(entry)
    let text='완료'
    if(kind==='develop'){await develop?.(entry);writeFileSync(join(dir,lane+'.txt'),name+'\n')}
    if(kind==='fix')writeFileSync(join(dir,lane+'.txt'),name+' fixed\n')
    if(kind==='review')text=await review(entry)
    if(kind==='recheck')text=await recheck(entry)
    if(kind==='merged')text=merged
    return typeof text==='string'?{ok:true,text,usage}:text
  }
  const route=()=>pool.map((name,i)=>({name,score:1-i/10}))
  job.status=await workflow(job,()=>{},pool,health,signal,'',call,route,undefined,undefined,undefined,undefined,undefined,options)
  return {job,calls,of:kind=>calls.filter(c=>c.kind===kind)}
}

test('갈래마다 개발하지 않은 AI가 병렬로 검토하고, 모두 통과하면 통합 검토 범위를 줄인다',async t=>{
  // No review ends before both have started.
  const both=Promise.withResolvers()
  let started=0,together=false
  const {job,calls,of}=await split(t,{review:async()=>{
    if(++started===2){together=true;both.resolve()}
    await until(both.promise)
    return '[충족] 구현 확인\n[미확인] 테스트 통과 여부 미확인'
  }})
  assert.equal(job.status,'완료')
  const reviews=of('review')
  assert.deepEqual(reviews.map(c=>c.lane).sort(),['a','b'])
  for(const c of reviews)assert.notEqual(c.name,calls.find(d=>d.kind==='develop'&&d.lane===c.lane).name)
  assert(together,'두 갈래의 검토가 겹쳐 실행된다')
  assert.deepEqual(job.parts.map(p=>p.review.status),['통과','통과'])
  const [merged]=of('merged')
  assert.match(merged.prompt,/갈래 안의 구현은 다시 검토하지 마세요/)
  assert.match(merged.prompt,/갈래 사이의 충돌, 인터페이스 불일치, 빠진 연결/)
  assert.doesNotMatch(merged.prompt,/원래 요청의 각 요구사항마다/)
  assert.equal(job.steps.filter(s=>s.role==='검토'&&s.lane).length,2)
})

test('다른 갈래를 개발 중인 AI보다 쉬는 AI에게 먼저 맡기고, 한 갈래의 검토는 다른 갈래의 개발을 기다리지 않는다',async t=>{
  // Codex ranks above Gemini, yet it is still developing lane a when lane b needs a reviewer.
  const reviewed=Promise.withResolvers(),order=[]
  const {calls}=await split(t,{
    develop:async({lane})=>{if(lane==='a'){await until(reviewed.promise);order.push('a 개발')}},
    review:({lane})=>{if(lane==='b'){order.push('b 검토');reviewed.resolve()}return '[충족] 구현 확인'}
  })
  const slow=calls.find(c=>c.kind==='develop'&&c.lane==='a'),early=calls.find(c=>c.kind==='review'&&c.lane==='b')
  assert.equal(slow.name,'Codex')
  assert.equal(early.name,'Gemini')
  assert.deepEqual(order,['b 검토','a 개발'])
})

const defect='[충족] 파일 생성\n[미충족] 빈 입력 처리 누락'
test('미충족은 그 갈래 안에서 개발 AI가 고치고 같은 검토자가 다시 확인하며, 결과가 AI별로 쌓인다',async t=>{
  const {job,calls,of}=await split(t,{review:({lane})=>lane==='a'?defect:'[충족] 정상',recheck:()=>'[충족] #1 유지\n[충족] #2 빈 입력 처리 확인'})
  assert.equal(job.status,'완료')
  assert.deepEqual(calls.filter(c=>c.lane==='a').map(c=>c.kind),['develop','review','fix','recheck'])
  const [develop,review,fix,recheck]=calls.filter(c=>c.lane==='a')
  assert.equal(fix.name,develop.name)
  assert.equal(recheck.name,review.name)
  assert.match(fix.prompt,/빈 입력 처리 누락/)
  assert.equal(calls.filter(c=>c.lane==='b').length,2)
  assert.deepEqual(job.parts.map(p=>p.review.status),['수정 후 통과','통과'])
  assert.equal(readFileSync(join(job.dir,'a.txt'),'utf8'),develop.name+' fixed\n')
  assert.match(of('merged')[0].prompt,/다시 검토하지 마세요/)
  assert.equal(job.openVerdicts,undefined)

  const record={...job,date:Date.now()}
  const {laneReviews:rows}=metrics([record]).periods[0]
  assert.equal(rows[develop.name].developed.fixed,1)
  assert.equal(rows[review.name].confirmed,1)
  assert.equal(Object.values(rows).reduce((n,r)=>n+r.reviewed,0),2)
  const stats=learn([record])
  assert(stats.review[review.name].signal>0,'확인된 결함은 검토자의 성과다')
  const developed=Object.values(stats).map(group=>group[develop.name]).filter(Boolean)
  assert(developed.some(bucket=>bucket.rework>0),'고쳐야 했던 개발은 재작업으로 남는다')
})

test('끝내 미충족인 갈래는 통합 검토가 전체를 보고, 번호로 풀 때까지 푸시를 막는다',async t=>{
  const run=merged=>split(t,{depth:'thorough',merged,review:({lane})=>lane==='a'?defect:'[충족] 정상',recheck:()=>'[충족] #1 유지\n[미충족] #2 여전히 누락'})
  const {job,calls,of}=await run('[충족] 전체 확인')
  const lane=calls.filter(c=>c.lane==='a')
  assert.deepEqual(lane.map(c=>c.kind),['develop','review','fix','recheck','fix','recheck'])
  assert(of('fix').every(c=>c.name!==lane[1].name),'검토자는 자신이 확인할 수정을 맡지 않는다')
  assert.notEqual(of('fix')[1].name,lane[0].name)
  assert.deepEqual(job.parts.map(p=>[p.review.status,p.review.unmet]),[['미충족',1],['통과',undefined]])
  assert.match(of('merged')[0].prompt,/원래 요청의 각 요구사항마다/)
  assert.match(of('merged')[0].prompt,/#1 \[미충족\] 갈래 a: 빈 입력 처리 누락/)
  // The lane's repair owner is not the repair owner of the merged result.
  assert.equal(repairOwner(job),undefined)
  job.quality=evaluateQuality(job)
  assert.equal(publishBlock(job).code,'unmet_verdict')
  const released=(await run('[충족] #1 통합 결과에서 처리 확인')).job
  released.quality=evaluateQuality(released)
  assert.equal(publishBlock(released),null)
})

test('수정 없이 미충족으로 끝난 갈래도 개발 AI의 재작업으로 남고, 원격 요청은 갈래에서도 자동 수정하지 않는다',async t=>{
  const {job,of}=await split(t,{options:{canFix:false},review:({lane})=>lane==='a'?defect:'[충족] 정상'})
  assert.equal(of('fix').length,0)
  assert.equal(job.parts[0].review.status,'미충족')
  const developer=of('develop').find(c=>c.lane==='a').name
  assert(Object.values(learn([job])).some(group=>group[developer]?.rework>0))
  assert(Object.values(learn([job])).every(group=>Object.values(group).every(b=>b.signal<=0)))
})

test('테스트 미실행만 지적한 갈래는 고치지 않고, 판정이 불확실하면 통합 검토가 전체를 본다',async t=>{
  const tests=await split(t,{review:()=>'[충족] 구현\n[미충족] 전체 테스트 통과 미확인'})
  assert.equal(tests.of('fix').length,0)
  assert.deepEqual(tests.job.parts.map(p=>p.review.status),['통과','통과'])
  const unsure=await split(t,{review:()=>'[충족] 구현\n[미확인] 오류 처리 범위'})
  assert.deepEqual(unsure.job.parts.map(p=>p.review.status),['미확인','미확인'])
  assert.match(unsure.of('merged')[0].prompt,/원래 요청의 각 요구사항마다/)
})

test('검토할 AI가 없거나 한도·오류로 막히면 이유를 남기고 계속하며 통합 검토는 전체를 본다',async t=>{
  const alone=await split(t,{pool:['Codex']})
  assert.equal(alone.job.status,'완료')
  assert.equal(alone.of('review').length,0)
  assert.deepEqual(alone.job.parts.map(p=>p.review),Array(2).fill({status:'건너뜀',reason:'검토를 맡을 다른 AI가 없습니다.'}))
  assert.match(alone.of('merged')[0].prompt,/원래 요청의 각 요구사항마다/)

  const denied=await split(t,{options:{permitted:()=>false}})
  assert.equal(denied.of('review').length,0)
  assert.match(denied.job.parts[0].review.reason,/한도 또는 인증/)

  const failing=await split(t,{review:({lane})=>{
    if(lane==='b')throw Error('모의 오류')
    return {ok:false,limited:true,policy:true,text:'보존 한도 도달 또는 잔여량 미확인'}
  }})
  assert.equal(failing.job.status,'완료')
  assert.equal(failing.of('review').length,4)
  for(const {review} of failing.job.parts){
    assert.equal(review.status,'건너뜀')
    assert.equal(review.reviewer,undefined)
    assert.match(review.reason,/한도나 오류/)
  }
})

test('절약과 교차 검토 대상이 아닌 작업은 갈래별 검토를 하지 않는다',async t=>{
  const lean=await split(t,{depth:'lean'})
  assert.equal(lean.of('review').length,0)
  assert.equal(lean.of('merged').length,1)
  assert.match(lean.of('merged')[0].prompt,/원래 요청의 각 요구사항마다/)
  assert.equal(lean.job.parts[0].review,undefined)
  const off=await split(t,{crossReview:false})
  assert.equal(off.of('review').length+off.of('merged').length,0)
})

test('작업을 중지하면 갈래 검토도 멈춘다',async t=>{
  const stop=new AbortController()
  const {job,of}=await split(t,{signal:stop.signal,review:()=>{stop.abort();return '[충족] 늦은 답'}})
  assert.equal(job.status,'중단')
  assert.equal(of('merged').length,0)
  assert(laneReviews(job).every(row=>row.status!=='검토 중'))
})

test('갈래 검토만으로는 합친 결과의 독립 검토나 품질 판정을 대신하지 않는다',()=>{
  const steps=[{role:'개발',name:'Codex',status:'완료',lane:1},{role:'검토',name:'Claude',status:'완료',lane:1,text:'[충족] 정상'}]
  assert.equal(hasIndependentReview({steps}),false)
  assert.equal(publishBlock({risky:true,steps}).code,'risky_unreviewed')
  assert.deepEqual(evaluateQuality({status:'완료',steps}).evidence.verdicts,[])
})

const id='11111111-2222-4333-8444-555555555555'
const shown={id,projectId:'p',status:'완료',mode:'Auto',merged:true,
  steps:[{role:'개발',name:'Codex',status:'완료',lane:1},{role:'검토',name:'Claude',status:'완료',lane:1},{role:'수정',name:'Codex',status:'완료',lane:1},{role:'개발',name:'Claude',status:'완료',lane:2}],
  parts:[{index:0,title:'화면',review:{status:'수정 후 통과',reviewer:'Claude'}},{index:1,title:'서버',review:{status:'건너뜀',reason:'검토를 맡을 다른 AI가 없습니다.'}}]}

test('status는 갈래별 개발자, 검토자와 결과를 글과 JSON으로 보여 준다',async()=>{
  const bridge=async args=>{
    let out=''
    const code=await runBridge(args,{baseUrl:'http://127.0.0.1:4317',apiKey:'',localKey:'',worker:false,
      stdout:{write:text=>{out+=text}},stderr:{write:()=>{}},fetchImpl:async()=>Response.json({projectId:'p',project:'test',jobs:[shown]})})
    assert.equal(code,0)
    return out
  }
  const out=await bridge(['status',id])
  assert.match(out,/레인 1 · 화면 · 개발 Codex · 검토 Claude · 수정 후 통과\n/)
  assert.match(out,/레인 2 · 서버 · 개발 Claude · 건너뜀 · 검토를 맡을 다른 AI가 없습니다\./)
  assert.deepEqual(JSON.parse(await bridge(['status',id,'--json'])).lanes,laneReviews(shown))
})

test('작업 상세는 갈래별 검토를 한국어와 영어로 보여 준다',t=>{
  const {window}=new JSDOM('<!doctype html><html lang="ko"><body><div id="jobs"></div></body></html>')
  const saved={window:globalThis.window,document:globalThis.document}
  Object.assign(globalThis,{window,document:window.document})
  t.after(()=>{Object.assign(globalThis,saved);window.close()})
  const card=window.document.querySelector('#jobs')
  assert.equal(renderLaneReviews(card,{...shown,parts:[{index:0,title:'이전 기록'}]}),undefined)
  assert.match(renderLaneReviews(card,shown).textContent,/^레인별 교차 검토레인 1 · 화면 · 개발 Codex · 검토 Claude · 수정 후 통과/)
  window.document.documentElement.lang='en'
  const text=renderLaneReviews(card,shown).textContent
  assert.match(text,/^Lane reviewsLane 1 · 화면 · Developed by Codex · Reviewed by Claude · Passed after a fix/)
  assert.match(text,/Review skipped · No other AI could review it\.$/)
  assert.equal(laneReviewLine({lane:1,title:'A',developers:[],status:'미충족',unmet:2}),'레인 1 · A · 미충족 2건')
})
