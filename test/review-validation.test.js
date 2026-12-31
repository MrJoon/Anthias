import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {lowerUntested,onlyUntested,validationBrief} from '../server/review/review-validation.js'
import {evaluateQuality,mergeVerdicts,parseVerdicts} from '../server/review/verify.js'
import {publishBlock} from '../public/planner.js'
import {git} from '../server/projects/workspace.js'
import {workflow} from '../server/jobs/workflow.js'
import {AgentHealth} from '../server/jobs/runner.js'

const passed={ok:true,summary:'검증 통과: 프로젝트 테스트(npm test)를 통과했습니다.',tests:{ran:true,ok:true,summary:'통과'}}
const failed={ok:false,summary:'검증 실패: 프로젝트 테스트(npm test) 실패 (종료 코드 1)\nnot ok 3',
  tests:{ran:true,ok:false,reason:'failed',summary:'프로젝트 테스트(npm test) 실패 (종료 코드 1)',output:'x'.repeat(3000)+'\nnot ok 3 - 저장'}}
const skipped={ok:true,summary:'검증 통과: 총 1개 파일의 구문 검사를 통과했습니다.',tests:{ran:false,ok:null,reason:'not_enabled',summary:'프로젝트 테스트 미실행(선택 기능 비활성화)'}}
const NO_EXCUSE=/이유만으로 \[미충족\]으로 판정하지 마세요/

test('검토 지시문은 검증 통과·실패·미실행을 사실대로 구분한다',()=>{
  const ok=validationBrief(passed)
  assert.match(ok,/npm test 실행함\n결과: 통과/)
  assert.match(ok,NO_EXCUSE)
  assert.match(ok,/테스트의 부족 같은 실제 문제는 그대로 \[미충족\]/)
  const bad=validationBrief(failed)
  assert.match(bad,/npm test 실행함\n결과: 실패/)
  assert.match(bad,/종료 코드 1/)
  assert.match(bad,/not ok 3 - 저장/)
  assert(bad.length<900,'요약은 짧게 유지')
  const off=validationBrief(skipped)
  assert.match(off,/npm test 실행하지 않음\n결과: 구문 검사만 통과/)
  assert.match(off,/선택 기능 비활성화/)
  assert.match(validationBrief(undefined),/실행 여부: 실행하지 않음/)
  assert.match(validationBrief({ok:false,summary:'구문 오류',tests:{ran:false}}),/실행하지 않음\n결과: npm test 이전 검증 실패\n요약: 구문 오류/)
  for(const text of [bad,off,validationBrief(undefined)])assert.doesNotMatch(text,NO_EXCUSE)
})

test('사유가 테스트 미실행·미확인뿐인 문장만 골라낸다',()=>{
  for(const reason of [
    '전체 테스트 통과 미확인','`npm test` 전체 통과 미확인','완료 조건(npm test 전체 통과): 실행 결과가 제공되지 않아 확인할 수 없음',
    '테스트 미실행','전체 테스트를 실행하지 않아 통과 여부를 확인할 수 없습니다.','새 테스트와 npm test 통과: 확인 불가',
    'npm test 통과 여부가 확인되지 않음','개발자 요약에 테스트 실행 결과가 없음','테스트가 통과했는지 확인하지 못했습니다'
  ])assert(onlyUntested(reason),reason)
  for(const reason of [
    '전체 테스트 실패','테스트 2건 실패, 나머지 미확인','테스트가 통과하지 않음','npm test 통과 불가','테스트 없음','새 테스트가 없어 통과를 확인할 수 없음',
    '테스트 부족','오류 처리 누락, 테스트 미실행','오류 처리 구현 및 테스트: 테스트 미실행','보안 테스트 미실행','실기기 테스트 미확인','E2E 테스트 미실행',
    '테스트가 실행 결과를 확인하지 않음','테스트에서 실행 결과가 확인되지 않음','새 테스트가 전체 실행에 포함되지 않음','빌드와 테스트 미실행',
    '한도 테스트 미실행','서버 실행 미확인, 테스트 미실행','실행 결과 없음, 테스트 미실행','전체 테스트 통과','미확인','','전체 테스트 통과 미확인 '.repeat(20)
  ])assert(!onlyUntested(reason),reason)
})

test('미실행·미확인만 낮추고 테스트 미제공·누락·추가 안 됨은 미충족으로 둔다',()=>{
  const status=reason=>lowerUntested([{status:'미충족',reason}],passed)[0].status
  for(const reason of [
    '테스트 미실행','전체 테스트 통과 미확인','테스트를 실행하지 못해 통과를 확인하지 못했습니다',
    'tests not run','npm test was not executed','could not confirm that tests passed',
    'test results not confirmed','unable to run the tests','did not run tests',
    'test results were not provided','could not confirm npm test passed','no tests were run'
  ]){
    assert(onlyUntested(reason),reason)
    assert.equal(status(reason),'미확인',reason)
  }
  for(const reason of [
    '새 테스트를 추가하지 않음','테스트가 제공되지 않음','테스트 누락','전체 테스트가 제공되지 않음',
    '새 테스트가 제공되지 않아 통과를 확인할 수 없음','테스트 미실행, 새 테스트 누락',
    '테스트를 실행하지 않았고 새 테스트를 추가하지 않음',
    'new tests were not added','tests were not provided','missing tests','tests missing',
    'no new tests added','tests not run and new tests not added','tests not run, missing tests',
    'did not add tests','npm test was not run and tests were not provided'
  ]){
    assert(!onlyUntested(reason),reason)
    assert.equal(status(reason),'미충족',reason)
  }
  assert.equal(lowerUntested([{status:'미충족',reason:'tests were not provided'}],failed)[0].status,'미충족')
  assert.equal(lowerUntested([{status:'미충족',reason:'tests not run',item:'All tests pass'}],passed)[0].status,'미확인')
  assert.equal(lowerUntested([{status:'미충족',reason:'tests not run',item:'Save the file'}],passed)[0].status,'미충족')
})

const review=(text,validation,extra={})=>evaluateQuality({status:'완료',validation,
  steps:[{role:'개발',name:'Codex',status:'완료'},{role:'검토',name:'Claude',status:'완료',text}],...extra}).evidence.verdicts
const states=rows=>rows.map(v=>v.status)

test('검증이 통과한 경우에만 테스트 미확인 항목을 낮추고 근거를 남긴다',()=>{
  const text='[충족] 저장\n[미충족] 전체 테스트 통과 미확인'
  const rows=review(text,passed)
  assert.deepEqual(states(rows),['충족','미확인'])
  assert.match(rows[1].basis,/npm test가 통과/)
  assert.equal(rows[1].reason,'전체 테스트 통과 미확인')
  assert.equal(publishBlock({quality:{evidence:{verdicts:rows}},validation:passed}),null)
  for(const validation of [undefined,skipped,failed,{ok:true},{...passed,ok:false},{ok:true,tests:{ran:true,ok:false}}]){
    const kept=review(text,validation)
    assert.deepEqual(states(kept),['충족','미충족'],JSON.stringify(validation))
    assert.equal(kept[1].basis,undefined)
  }
})

test('다른 사유가 섞인 항목은 이어지는 줄·병합·이전 항목에 있어도 낮추지 않는다',()=>{
  for(const text of [
    '[미충족] 전체 테스트 통과 미확인, 오류 처리 누락','[미충족] 전체 테스트 통과 미확인\n  - 오류 처리도 누락됨',
    '[미충족] 전체 테스트 통과 미확인\n\n  오류 처리도 누락됨','[미충족]\n전체 테스트 통과 미확인\n삭제 기능 누락'
  ])assert.deepEqual(states(review(text,passed)),['미충족'],text)
  assert.deepEqual(states(review('[미충족] 전체 테스트 통과 미확인\n  - 실행 로그가 제공되지 않아 확인 불가\n\n전반적으로 양호합니다.',passed)),['미확인'])

  const lower=(prior,answer)=>states(lowerUntested(mergeVerdicts(parseVerdicts(prior),answer),passed))
  assert.deepEqual(lower('[미충족] 전체 테스트 통과 미확인','[미충족] #1 테스트 미실행'),['미확인'])
  assert.deepEqual(lower('[미충족] 오류 처리 누락','[미충족] #1 테스트 미실행'),['미충족'],'원래 항목이 기능 문제')
  assert.deepEqual(lower('[미충족] 전체 테스트 통과 미확인','[미충족] #1 테스트 미실행\n[미충족] #1 오류 처리 누락'),['미충족'])
  assert.deepEqual(lower('[미충족] 전체 테스트 통과 미확인','[미충족] #1\n  오류 처리 누락'),['미충족'])
  assert.deepEqual(lower('[미충족] 전체 테스트 통과 미확인\n  오류 처리 누락','답변 없음'),['미충족'])
  const parent=review('[미충족] 전체 테스트 통과 미확인\n  오류 처리 누락',passed)
  assert.deepEqual(states(evaluateQuality({status:'완료',validation:passed,openVerdicts:parent,openFrom:0,steps:[]}).evidence.verdicts),['미충족'])
})

test('병렬 통합 검토도 검증을 먼저 실행하고 결과를 지시문에 넣는다',async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-review-check-')))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:5}))
  git(home,['init','-q','repo'])
  const dir=join(home,'repo')
  fs.writeFileSync(join(dir,'app.js'),'const base = 1\n')
  git(dir,['add','.'])
  git(dir,['-c','user.name=t','-c','user.email=t@localhost','commit','-qm','init'])
  const job={dir,baseCommit:git(dir,['rev-parse','HEAD']).trim(),mode:'Parallel',steps:[],prompt:'두 작업',crossReview:true}
  const order=[]
  const call=async(name,prompt,cwd,choice,options)=>{
    if(prompt.includes('작업 DAG'))return {ok:true,text:'["one","two"]'}
    if(options.chat&&cwd!==dir){order.push('lane');assert.match(prompt,/모든 갈래를 합친 뒤 서버가 실행/)}
    else if(options.chat){order.push('review');assert.match(prompt,/결과: 통과/)}
    else{order.push('edit');fs.writeFileSync(join(cwd,name+'.js'),'const next = 2\n')}
    return {ok:true,text:'[충족] 근거'}
  }
  const pool=['Codex','Claude','Gemini']
  const verify=async()=>{order.push('verify');assert(fs.readdirSync(dir).length>=4);return passed}
  assert.equal(await workflow(job,()=>{},pool,new AgentHealth(),null,'',call,()=>pool.map(name=>({name})),undefined,undefined,undefined,undefined,verify),'완료')
  assert.deepEqual(order,['edit','edit','lane','lane','verify','review'])
})

// A real server with fake AI programs. `npm test` runs a script that passes only when app.js says "good".
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[]
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,body})=>{
  const host='127.0.0.1:4317'
  const headers={host,origin:'http://'+host,'content-type':'application/json','x-anthias-project':'default'}
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method:body?'POST':'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handlers[0](req,{setHeader(){},writeHead(code){status=code},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
async function server(t,{review,recheck='',first='good',fix='good'}){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-review-check-')))
  const root=join(home,'source'),log=join(home,'log')
  let child
  t.after(async()=>{
    if(child?.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit')}
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
  })
  fs.mkdirSync(log)
  git(home,['init','-q','source'])
  git(root,['config','user.name','Test'])
  git(root,['config','user.email','test@localhost'])
  const suite=join(home,'suite.cjs'),runs=join(log,'runs')
  fs.writeFileSync(suite,`const fs=require('fs'),text=fs.readFileSync('app.js','utf8')
fs.appendFileSync(${JSON.stringify(runs)},text)
if(!text.includes('good')){console.log('not ok 1 - 모의 실패');process.exit(1)}`)
  fs.writeFileSync(join(root,'package.json'),JSON.stringify({name:'fixture',scripts:{test:'node '+JSON.stringify(suite)}})+'\n')
  fs.writeFileSync(join(root,'app.js'),'const state = "base"\n')
  git(root,['add','.'])
  git(root,['commit','-qm','init'])
  const line=state=>`echo 'const state = "${state}"' > app.js`
  fs.writeFileSync(join(home,'review'),review)
  fs.writeFileSync(join(home,'recheck'),recheck)
  const cli=`#!/bin/sh
case "$1" in
  --version) echo 2.1.347; exit 0;;
  --help) exit 0;;
  login) echo 'Logged in using ChatGPT'; exit 0;;
  auth) echo '{"loggedIn":true,"subscriptionType":"team"}'; exit 0;;
  app-server) exit 1;;
esac
for arg do prompt="$arg"; done
answer=done
case "$prompt" in
  *'이전 교차 검토의 모든 항목'*) answer=$(cat "$HOME/recheck"); printf '%s' "$prompt" > "$HOME/log/recheck";;
  *'개발자 요약만 믿지 말고'*) answer=$(cat "$HOME/review"); printf '%s' "$prompt" > "$HOME/log/review";;
  *'해당 부분만 정확히'*|*'자동 검증 실패 —'*) ${line(fix)};;
  *) ${line(first)};;
esac
if test "$(basename "$0")" = codex; then
  printf '{"type":"item.completed","item":{"type":"agent_message","text":"%s"}}\\n{"type":"turn.completed","usage":{"input_tokens":2,"output_tokens":1}}\\n' "$answer"
else
  printf '{"type":"result","subtype":"success","is_error":false,"result":"%s","usage":{"input_tokens":2,"output_tokens":1}}\\n' "$answer"
fi
`
  for(const tool of ['codex','claude'])fs.writeFileSync(join(home,tool),cli,{mode:0o700})
  const request=async(url,body,expected=200)=>{
    child.send({url,body})
    const [{status,data}]=await once(child,'message')
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  }
  child=spawn(process.execPath,['--input-type=module','-e',serve,pathToFileURL(resolve('server.js')).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off'}
  })
  assert.equal((await once(child,'message'))[0],'ready')
  assert.equal((await request('/state')).available.length,2)
  const run=async(extra={})=>{
    const {id}=await request('/jobs',{mode:'Review',prompt:'코드 수정',repair:true,...extra},202)
    for(let i=0;i<600;i++){
      const job=(await request('/state')).jobs.find(j=>j.id===id)
      if(!['실행 중','대기열'].includes(job.status))return job
      await delay(30)
    }
    assert.fail('작업 시간 초과')
  }
  const apply=async(job,expected)=>{
    const {hash}=await request('/diff/'+job.id)
    return request('/control',{id:job.id,action:'apply',hash},expected)
  }
  return {request,run,apply,prompt:name=>fs.readFileSync(join(log,name),'utf8'),
    runs:()=>fs.existsSync(runs)?fs.readFileSync(runs,'utf8').match(/"\w+"/g):[]}
}
const unix={skip:process.platform==='win32',timeout:60000}
const roles=job=>job.steps.map(s=>s.role)
const outcome=job=>job.quality.evidence.verdicts.map(v=>v.status)

test('서버는 검토 전에 테스트하고, 테스트 미확인만 남은 결과는 반영할 수 있다',unix,async t=>{
  const s=await server(t,{review:'[충족] 상태 변경\\n[미충족] npm test 전체 통과 미확인'})
  const job=await s.run()
  assert.equal(job.status,'완료',JSON.stringify(job))
  assert.match(s.prompt('review'),/결과: 통과/)
  assert.match(s.prompt('review'),NO_EXCUSE)
  assert.deepEqual(roles(job),['개발','검토'],'불필요한 자동 수정 없음')
  assert.deepEqual(s.runs(),['"good"'],'같은 변경은 한 번만 테스트')
  assert.deepEqual(outcome(job),['충족','미확인'])
  assert.match(job.quality.evidence.verdicts[1].basis,/npm test가 통과/)
  assert(job.steps.at(-1).events.some(e=>/근거: 서버 npm test 통과/.test(e.message)))
  await s.apply(job,200)
})

test('테스트를 실행하지 않으면 그대로 알리고 미충족을 유지해 반영을 막는다',unix,async t=>{
  const s=await server(t,{review:'[미충족] npm test 전체 통과 미확인',recheck:'[미충족] #1 테스트 미실행'})
  const job=await s.run({repair:false})
  assert.match(s.prompt('review'),/npm test 실행하지 않음/)
  assert.doesNotMatch(s.prompt('review'),NO_EXCUSE)
  assert.deepEqual(s.runs(),[])
  assert.deepEqual(outcome(job),['미충족'])
  assert.equal((await s.apply(job,409)).error,'unmet_verdict')
})

test('수정 후 재검토는 새 변경의 결과만 받고 다른 사유가 섞인 미충족은 계속 막는다',unix,async t=>{
  const s=await server(t,{first:'broken',review:'[미충족] 오류 처리 누락',recheck:'[미충족] #1 오류 처리 누락, 테스트 미실행'})
  await s.request('/routing',{depth:'standard'})
  const job=await s.run()
  assert.match(s.prompt('review'),/결과: 실패/)
  assert.match(s.prompt('review'),/모의 실패/)
  assert.match(s.prompt('recheck'),/결과: 통과/)
  assert.doesNotMatch(s.prompt('recheck'),/결과: 실패|모의 실패/)
  assert.deepEqual(roles(job),['개발','검토','수정','재검토'])
  assert.deepEqual(s.runs(),['"broken"','"good"'])
  assert.equal(job.validation.ok,true)
  assert.deepEqual(outcome(job),['미충족'])
  assert.equal((await s.apply(job,409)).error,'unmet_verdict')
})

test('검토가 본 실패를 자동 수리한 뒤에는 새 결과로 다시 판정한다',unix,async t=>{
  const s=await server(t,{first:'broken',review:'[미충족] 전체 테스트 실패',recheck:'[충족] #1 서버 검증 통과 확인'})
  await s.request('/routing',{depth:'lean'})
  const job=await s.run()
  assert.equal(job.status,'완료',JSON.stringify(job))
  assert.deepEqual(roles(job),['개발','검토','개발','재검토'])
  assert.match(s.prompt('review'),/결과: 실패/)
  assert.match(s.prompt('recheck'),/결과: 통과/)
  assert.deepEqual(s.runs(),['"broken"','"good"'])
  assert.deepEqual(outcome(job),['충족'])
  await s.apply(job,200)
})

test('검토 뒤 수리로 테스트가 통과하면 테스트 미확인 항목만 근거와 함께 낮춘다',unix,async t=>{
  const s=await server(t,{first:'broken',review:'[충족] 상태 변경\\n[미충족] npm test 전체 통과 미확인'})
  await s.request('/routing',{depth:'lean'})
  const job=await s.run()
  assert.equal(job.status,'완료',JSON.stringify(job))
  assert.deepEqual(roles(job),['개발','검토','개발'],'추가 재검토 없음')
  assert.deepEqual(s.runs(),['"broken"','"good"'])
  assert.deepEqual(outcome(job),['미확인','미확인'])
  assert.match(job.quality.evidence.verdicts[1].basis,/npm test가 통과/)
  await s.apply(job,200)
})
