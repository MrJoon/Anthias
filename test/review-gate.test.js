import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import cp from 'node:child_process'
import {evaluateQuality,mergeVerdicts,parseVerdicts} from '../server/review/verify.js'
import {prepare,changes,destination,reviewDiff} from '../server/projects/workspace.js'
import {createSessionMemory,extract,issueId} from '../server/memory/session-memory.js'
import {runDiscussion} from '../server/talk/discuss.js'
import {recentDialogue} from '../server/jobs/runner.js'
import {hasIndependentReview,needsReview,publishBlock,riskyPrompt} from '../public/planner.js'
import {freePort} from './free-port.js'

const tempDir=t=>{
  const d=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'anthias-gate-')))
  t.after(()=>{try{fs.rmSync(d,{recursive:true,force:true,maxRetries:5})}catch{/* the server may still be writing; it must still be stopped */}})
  return d
}
const initRepo=dir=>{
  fs.mkdirSync(dir)
  const g=(...a)=>cp.execFileSync('git',a,{cwd:dir,encoding:'utf8'})
  g('init','-q');g('config','user.name','t');g('config','user.email','t@t')
  fs.writeFileSync(path.join(dir,'app.js'),'export const x = 1\n')
  g('add','.');g('-c','core.hooksPath=/dev/null','commit','-qm','init')
  return g
}
const states=rows=>rows.map(v=>v.status)

test('번호별 병합: 누락·강등·충돌·근거 없는 충족은 미충족을 해제하지 않는다',()=>{
  const prior=parseVerdicts('[미충족] 삭제 처리\n2. [미충족] 오류 처리\n- [미확인] 모바일\n[충족] 저장')
  assert.deepEqual(states(prior),['미충족','미충족','미확인','충족'])
  assert.deepEqual(states(mergeVerdicts(prior,'[충족] #1 삭제 코드 확인')),['충족','미충족','미확인','미확인'])
  assert.deepEqual(states(mergeVerdicts(prior,'[미확인] #1 근거 부족\n[충족] #2\n#4 [충족] 유지됨')),['미충족','미충족','미확인','충족'])
  assert.deepEqual(states(mergeVerdicts(prior,'[충족] #1 좋음\n[미충족] #1 아직 누락')),['미충족','미충족','미확인','미확인'])
  assert.deepEqual(states(mergeVerdicts(prior,'[충족] 전부 해결됨')),['미충족','미충족','미확인','미확인'])
  const all=mergeVerdicts(prior,'**[충족]** #1 a\n[충족] #2: b\n[충족] #3 c\n[미충족] #4 저장 깨짐\n[미충족] 새 문제')
  assert.deepEqual(states(all),['충족','충족','충족','미충족','미충족'])
  assert.equal(all[0].item,'삭제 처리')
})

test('새 문제가 없다는 문구는 미충족으로 세지 않고 실제 지적은 유지한다',()=>{
  const prior=parseVerdicts('[미충족] a')
  for(const none of ['없음','없습니다.','새로 발견한 문제 없음','새로 발견한 항목은 없습니다.','추가 이슈 없음'])
    assert.deepEqual(states(mergeVerdicts(prior,'[충족] #1 ok\n- [미충족] '+none)),['충족'],none)
  for(const real of ['테스트 없음','README 예시가 없습니다.','오류 처리 항목 없음'])
    assert.deepEqual(states(mergeVerdicts(prior,'[충족] #1 ok\n[미충족] '+real)),['충족','미충족'],real)
  assert.deepEqual(states(mergeVerdicts(prior,'[미충족] #1 없음')),['미충족'])
})

test('재검토가 실패하거나 생략돼도 이전 미충족이 품질 판정에 남는다',()=>{
  const base=[{role:'개발',status:'완료'},{role:'검토',status:'완료',text:'[미충족] a\n[미확인] b'},{role:'수정',status:'완료'}]
  for(const tail of [[],[{role:'재검토',status:'실패',text:'x'}],[{role:'재검토',status:'한도 도달',text:'x'}]]){
    const q=evaluateQuality({status:'완료',validation:{ok:true},steps:[...base,...tail]})
    assert.deepEqual(states(q.evidence.verdicts),['미충족','미확인'])
    assert.ok(q.score<=49)
  }
})

test('재검토용 diff는 새 파일을 포함하고 파일별로 잘린 부분을 표시한다',t=>{
  const dir=tempDir(t)
  const root=path.join(dir,'src')
  initRepo(root)
  const job={dir:path.join(dir,'work')}
  prepare(job,root)
  fs.writeFileSync(path.join(job.dir,'app.js'),'export const x = 2\n')
  fs.writeFileSync(path.join(job.dir,'helper.js'),'export const NEW_FILE = 1\n')
  const small=reviewDiff(job)
  assert.equal(small.truncated,false)
  assert.match(small.text,/\+export const x = 2/)
  assert.match(small.text,/\+export const NEW_FILE = 1/)
  fs.writeFileSync(path.join(job.dir,'a-big.js'),'// filler\n'.repeat(5000))
  const big=reviewDiff(job,6000)
  assert.equal(big.truncated,true)
  assert.ok(big.text.length<=7600)
  assert.match(big.text,/NEW_FILE/)
  assert.match(big.text,/이 파일의 나머지 \d+자 생략/)
})

test('세션 기억: 명시 태그만 저장하고 쟁점은 완전 일치나 ID로만 닫으며 홈 경로를 가린다',t=>{
  const file=path.join(tempDir(t),'m.json')
  const mem=createSessionMemory(file)
  const at={projectId:'p',session:'s'}
  assert.deepEqual(extract('이 방식으로 결정하지 않았습니다. A로 확정했다고 볼 수 없습니다.').decisions,[])
  let e=mem.recordTurn({...at,prompt:'[결정] 요청문 인용',reply:'[쟁점] 세션 만료 처리 시 데이터 손실\n[쟁점] 캐시 정책\n경로 '+os.homedir()+'/x'})
  assert.equal(e.decisions.length,0)
  assert.equal(e.openIssues.length,2)
  assert.ok(!JSON.stringify(e).includes(os.homedir()))
  e=mem.recordTurn({...at,reply:'[결정] 세션 만료 처리'})
  assert.equal(e.openIssues.length,2)
  const id=issueId('세션 만료 처리 시 데이터 손실')
  assert.ok(mem.renderContext('p','s').includes('#'+id))
  e=mem.recordTurn({...at,reply:`[해결] #${id} 저장 순서를 바꿔 해결`})
  assert.deepEqual(e.openIssues.map(i=>i.text),['캐시 정책'])
  e=mem.recordTurn({...at,resolved:['캐시 정책']})
  assert.equal(e.openIssues.length,0)
  mem.recordTurn({...at,remote:true,reply:'원격 기록'})
  assert.equal(mem.rename('p','s','새 이름'),true)
  assert.equal(mem.exists('p','s'),false)
  assert.equal(createSessionMemory(file).get('p','새 이름',true).turns.length,1)
})

test('토론은 최종 입장과 규칙 문맥을 합의까지 전달하고 생략을 표시한다',async()=>{
  const prompts=[]
  const job={prompt:'q',mode:'Discuss',steps:[]}
  await runDiscussion(job,()=>{},['Codex','Gemini'],async(name,prompt)=>{
    prompts.push(prompt)
    return {ok:true,text:prompt.includes('2라운드입니다')?'가'.repeat(5000)+'FINAL-'+name:'나'.repeat(1100)+'R1END-'+name}
  },null,{context:'RULE-CONTEXT'})
  assert.ok(prompts.every(p=>p.includes('RULE-CONTEXT')))
  assert.ok(prompts[2].includes('R1END-Codex')&&prompts[2].includes('R1END-Gemini'))
  const last=prompts.at(-1)
  assert.ok(last.includes('FINAL-Codex')&&last.includes('FINAL-Gemini'))
  assert.match(last,/중간 \d+자 생략/)
})

test('재검토 문구는 직전 대화의 답변으로 쓰지 않는다',()=>{
  const text=recentDialogue({id:'2',projectId:'p',session:'s',date:2},[{id:'1',projectId:'p',session:'s',date:1,status:'완료',prompt:'q',
    steps:[{role:'개발',status:'완료',text:'DEV-RESULT'},{role:'재검토',status:'완료',text:'[충족] #1 ok'}]}])
  assert.match(text,/DEV-RESULT/)
  assert.equal(recentDialogue({id:'2',date:2},[],''),'')
  const long=recentDialogue({id:'2',projectId:'p',session:'s',date:2},[{id:'1',projectId:'p',session:'s',date:1,status:'완료',prompt:'q',
    steps:[{role:'대화',status:'완료',text:'가'.repeat(3000)+'LAST-LINE'}]}])
  assert.match(long,/LAST-LINE/)
  assert.ok(long.length<1300)
})

test('서버 통합: 재검토 실패 시 푸시 차단, 기억 삭제·이름 변경, 원격 경로 마스킹, 후속 질문 문맥',{skip:process.platform==='win32'},async t=>{
  const dir=tempDir(t),repo=path.join(dir,'repo'),bare=path.join(dir,'remote.git')
  const g=initRepo(repo)
  cp.execFileSync('git',['init','-q','--bare',bare])
  g('remote','add','origin',bare);g('push','-q','-u','origin','HEAD')
  const mode=path.join(dir,'mode'),seen=path.join(dir,'seen.txt')
  const long='배경 설명입니다. '.repeat(40)+'CORE-CONCLUSION'
  for(const name of ['claude','codex'])fs.writeFileSync(path.join(dir,name),`#!/bin/sh
[ "$1" = --version ] && { echo 2.1.347; exit 0; }
[ "$1" = --help ] && exit 0
[ "$1" = auth ] && { echo '{"loggedIn":true,"subscriptionType":"team"}'; exit 0; }
[ "$1" = login ] && { echo "Logged in using ChatGPT"; exit 0; }
[ "$1" = app-server ] && exit 1
case "$*" in
 *"이전 교차 검토의 모든 항목"*) printf '%s' "$*" > "${seen}"
   case "$(cat "${mode}")" in fail) exit 1;; partial) T='[충족] #1 확인';; *) T='[충족] #1 확인\\n[충족] #2 확인';; esac;;
 *"개발자 요약만 믿지 말고"*) T='[미충족] helper.js 필요\\n[미충족] 값 확인';;
 *"대화만 하세요"*) printf '%s' "$*" > "${seen}"; T='${long}';;
 *"파일 구조"*) T="위치는 $HOME/private 입니다";;
 *"해당 부분만 정확히"*) echo 'export const NEW_FILE = 1' > helper.js; T='DEV-FIXED';;
 *) echo 'export const x = 2' > app.js; T='수정함';;
esac
if [ "$(basename "$0")" = codex ]; then
printf '{"type":"item.completed","item":{"type":"agent_message","text":"%s"}}\\n{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":2}}\\n' "$T"
else printf '{"type":"result","subtype":"success","is_error":false,"result":"%s","usage":{"input_tokens":4,"output_tokens":1}}\\n' "$T"; fi
`,{mode:0o700})
  const port=await freePort()
  const base=`http://127.0.0.1:${port}`,ext=`http://127.0.0.1:${port+1}`
  const proc=cp.spawn(process.execPath,[path.resolve('server.js')],{cwd:repo,env:{PATH:`${dir}:/usr/bin:/bin`,HOME:dir,TMPDIR:dir,ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)},stdio:'ignore'})
  t.after(()=>proc.kill())
  const pause=ms=>new Promise(r=>setTimeout(r,ms))
  const get=async(origin,url,key)=>(await fetch(origin+url,{headers:key?{authorization:'Bearer '+key}:{}})).json()
  const post=async(origin,url,body,key)=>{
    const r=await fetch(origin+url,{method:'POST',headers:{'content-type':'application/json',origin,...(key?{authorization:'Bearer '+key}:{})},body:JSON.stringify(body)})
    return {status:r.status,body:await r.json().catch(()=>({}))}
  }
  let state
  for(let i=0;i<150;i++){
    try{state=await get(base,'/state');if(state.available.length===2)break}catch{}
    await pause(80)
  }
  assert.equal(state?.available.length,2)
  const memory=(session,origin=base,key)=>get(origin,'/sessions/memory?session='+encodeURIComponent(session),key)
  const work=async(body,origin=base,key)=>{
    const {status,body:{id}}=await post(origin,'/jobs',{projectId:state.projectId,...body},key)
    assert.equal(status,202)
    for(let i=0;i<150;i++){
      const job=(await get(base,'/state')).jobs.find(j=>j.id===id)
      if(job&&!['실행 중','대기열'].includes(job.status))return job
      await pause(80)
    }
    assert.fail('작업 시간 초과')
  }
  const commits=()=>cp.execFileSync('git',['rev-list','--all','--count'],{cwd:bare,encoding:'utf8'}).trim()
  for(const [kind,status] of [['fail',409],['partial',409],['pass',200]]){
    fs.writeFileSync(mode,kind)
    const job=await work({session:kind,mode:'Review',prompt:'app.js 값을 2로 수정해 줘'})
    assert.equal(job.status,'완료')
    assert.equal(job.steps.at(-1).role,'재검토')
    if(status===409)assert.match(job.note,/푸시를 차단/)
    const {hash}=changes(job)
    const result=await post(base,'/control',{projectId:state.projectId,id:job.id,action:'publish',hash,target:destination(repo),message:'t'})
    assert.equal(result.status,status,kind)
    assert.equal(commits(),status===200?'2':'1')
    const input=fs.readFileSync(seen,'utf8')
    assert.match(input,/NEW_FILE = 1/)
    assert.match(input,/#2 \[미충족\] 값 확인/)
  }
  // A new request on the same task must not hide the two findings left open above.
  const stuck=(await get(base,'/state')).jobs.find(j=>j.session==='fail')
  assert.equal((await post(base,'/control',{projectId:state.projectId,id:stuck.id,action:'resume',prompt:'app.js 값을 2로 다시 확인하고 수정해 줘'})).status,202)
  let again
  for(let i=0;i<150;i++){
    again=(await get(base,'/state')).jobs.find(j=>j.id===stuck.id)
    if(again.status!=='실행 중')break
    await pause(80)
  }
  assert.equal(again.openVerdicts.length,2)
  assert.ok(again.quality.evidence.verdicts.some(v=>v.status==='미충족'))
  assert.equal((await post(base,'/control',{projectId:state.projectId,id:stuck.id,action:'publish',hash:changes(again).hash,target:destination(repo),message:'t'})).status,409)

  const {entry}=await memory('fail')
  assert.equal(entry.turns.at(-1).reply,'DEV-FIXED')
  assert.ok(entry.openIssues.length>=2)

  const thread=body=>post(base,'/manage',{projectId:state.projectId,action:'thread',thread:body})
  assert.equal((await thread({action:'rename',session:'fail',name:'partial'})).status,409)
  assert.equal((await thread({action:'rename',session:'fail',name:'변경됨'})).status,200)
  assert.equal((await memory('변경됨')).entry.turns.length,2)
  assert.equal((await thread({action:'delete',session:'변경됨'})).status,200)
  assert.equal((await memory('변경됨')).entry.turns.length,0)
  assert.equal((await memory('fail')).entry.turns.length,0)

  await post(base,'/grant',{action:'away',hours:1,limit:3})
  const keys=await get(base,'/state')
  await work({session:'원격',mode:'Claude',prompt:'파일 구조 설명해줘'},ext,keys.grant.secret)
  const viewed=JSON.stringify([await memory('원격',ext,keys.key),(await get(ext,'/state',keys.key)).sessionMemory])
  assert.match(viewed,/~\/private/)
  assert.ok(!viewed.includes(dir))

  assert.equal((await post(base,'/main-chat',{name:'Claude'})).status,200)
  await work({session:'대화',chat:true,prompt:'캐시 방식을 비교해 줘'})
  await work({session:'대화',chat:true,prompt:'왜?'})
  assert.match(fs.readFileSync(seen,'utf8'),/CORE-CONCLUSION/)
})

test('위험 작업 판정과 공용 푸시 차단 규칙: 독립 검토·미충족·미검증을 구분한다',()=>{
  assert.equal(riskyPrompt('인증 미들웨어 수정해 줘'),true)
  assert.equal(riskyPrompt('버튼 색상 수정해 줘'),false)
  assert.equal(needsReview({mode:'Auto',prompt:'결제 로직 수정해 줘'}),true)
  assert.equal(needsReview({mode:'Auto',crossReview:false,prompt:'결제 로직 수정해 줘'}),false)

  const dev={role:'개발',name:'Codex',status:'완료'}
  const sameReview={role:'검토',name:'Codex',status:'완료'}
  const failedReview={role:'검토',name:'Claude',status:'실패'}
  const indieReview={role:'검토',name:'Claude',status:'완료'}
  const fix={role:'수정',name:'Codex',status:'완료'}
  const reReview={role:'재검토',name:'Claude',status:'완료'}

  assert.equal(hasIndependentReview({steps:[dev]}),false)
  assert.equal(hasIndependentReview({steps:[dev,sameReview]}),false)
  assert.equal(hasIndependentReview({steps:[dev,failedReview]}),false)
  assert.equal(hasIndependentReview({steps:[dev,indieReview]}),true)
  assert.equal(hasIndependentReview({steps:[dev,indieReview,fix]}),false)
  assert.equal(hasIndependentReview({steps:[dev,indieReview,fix,reReview]}),true)

  assert.equal(publishBlock({risky:true,steps:[dev]})?.code,'risky_unreviewed')
  assert.equal(publishBlock({risky:true,steps:[dev,sameReview]})?.code,'risky_unreviewed')
  assert.equal(publishBlock({risky:true,steps:[dev,indieReview],quality:{evidence:{verdicts:[{status:'미충족',reason:'누락'}]}}})?.code,'unmet_verdict')
  assert.equal(publishBlock({risky:true,steps:[dev,indieReview]}),null)
  assert.equal(publishBlock({risky:true,steps:[dev,indieReview,fix,reReview]}),null)

  const unverifiedJob={steps:[dev],validation:{ok:true,unverified:true}}
  assert.equal(publishBlock(unverifiedJob)?.code,'unverified')
  assert.equal(publishBlock(unverifiedJob,{acceptUnverified:true}),null)
  // Risky unreviewed stays blocked even if acceptUnverified is true.
  assert.equal(publishBlock({...unverifiedJob,risky:true},{acceptUnverified:true})?.code,'risky_unreviewed')
})

test('서버 통합: 위험 작업 자동 검토·푸시 차단·원본 반영 허용 및 미검증 푸시 확인',{skip:process.platform==='win32'},async t=>{
  const dir=tempDir(t),repo=path.join(dir,'repo'),bare=path.join(dir,'remote.git')
  const g=initRepo(repo)
  cp.execFileSync('git',['init','-q','--bare',bare])
  g('remote','add','origin',bare);g('push','-q','-u','origin','HEAD')
  for(const name of ['claude','codex'])fs.writeFileSync(path.join(dir,name),`#!/bin/sh
[ "$1" = --version ] && { echo 2.1.347; exit 0; }
[ "$1" = --help ] && exit 0
[ "$1" = auth ] && { echo '{"loggedIn":true,"subscriptionType":"team"}'; exit 0; }
[ "$1" = login ] && { echo "Logged in using ChatGPT"; exit 0; }
[ "$1" = app-server ] && exit 1
case "$*" in
 *"개발자 요약만 믿지 말고"*) T='[충족] 요구사항 확인';;
 *"보안 인증 구조를 설명해 줘"*) T='보안 구조 설명';;
 *"문서를 업데이트해 줘"*) echo 'doc update' > notes.txt; T='문서 수정함';;
 *"결제"*) echo 'export const x = 3' > app.js; T='결제 수정함';;
 *) echo 'export const x = 2' > app.js; T='수정함';;
esac
if [ "$(basename "$0")" = codex ]; then
printf '{"type":"item.completed","item":{"type":"agent_message","text":"%s"}}\\n{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":2}}\\n' "$T"
else printf '{"type":"result","subtype":"success","is_error":false,"result":"%s","usage":{"input_tokens":4,"output_tokens":1}}\\n' "$T"; fi
`,{mode:0o700})
  const port=await freePort()
  const base=`http://127.0.0.1:${port}`
  const proc=cp.spawn(process.execPath,[path.resolve('server.js')],{cwd:repo,env:{PATH:`${dir}:/usr/bin:/bin`,HOME:dir,TMPDIR:dir,ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)},stdio:'ignore'})
  t.after(()=>proc.kill())
  const pause=ms=>new Promise(r=>setTimeout(r,ms))
  const get=async url=>(await fetch(base+url)).json()
  const post=async(url,body)=>{
    const r=await fetch(base+url,{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify(body)})
    return {status:r.status,body:await r.json().catch(()=>({}))}
  }
  let state
  for(let i=0;i<150;i++){
    try{state=await get('/state');if(state.available.length===2)break}catch{}
    await pause(80)
  }
  assert.equal(state?.available.length,2)
  assert.equal(state.routingPolicy.crossReview,false)
  // The mock AIs act on words anywhere in the prompt, so requests of other chats must stay out of it.
  assert.equal((await post('/other-chats',{enabled:false})).status,200)
  const work=async body=>{
    const {status,body:{id}}=await post('/jobs',{projectId:state.projectId,...body})
    assert.equal(status,202)
    for(let i=0;i<150;i++){
      const job=(await get('/state')).jobs.find(j=>j.id===id)
      if(job&&!['실행 중','대기열'].includes(job.status))return job
      await pause(80)
    }
    assert.fail('작업 시간 초과')
  }

  // 1) 미검증 변경(비-JS/JSON 파일)은 acceptUnverified 없이 푸시 409, 확인 후 200
  const unverifiedJob=await work({session:'unverified',mode:'Auto',prompt:'notes.txt 문서를 업데이트해 줘'})
  assert.equal(unverifiedJob.status,'완료')
  assert.equal(unverifiedJob.validation.ok,true)
  assert.equal(unverifiedJob.validation.checked,0)
  assert.equal(unverifiedJob.validation.unverified,true)
  assert.match(unverifiedJob.validation.summary,/^미검증/)
  const uHash=changes(unverifiedJob).hash
  const uBlocked=await post('/control',{projectId:state.projectId,id:unverifiedJob.id,action:'publish',hash:uHash,target:destination(repo),message:'docs'})
  assert.equal(uBlocked.status,409)
  assert.equal(uBlocked.body.error,'unverified')
  const uAllowed=await post('/control',{projectId:state.projectId,id:unverifiedJob.id,action:'publish',hash:uHash,target:destination(repo),message:'docs',acceptUnverified:true})
  assert.equal(uAllowed.status,200)

  // 2) 설명 전용 위험어 요청은 검토와 위험 표시에서 제외
  const explainJob=await work({session:'explain',mode:'Auto',prompt:'보안 인증 구조를 설명해 줘'})
  assert.equal(explainJob.status,'완료')
  assert.ok(!explainJob.risky)
  assert.equal(explainJob.steps.some(s=>s.role==='검토'),false)

  // 3) crossReview=false여도 Auto 위험 작업은 자동 독립 검토 후 푸시 허용
  const riskyAuto=await work({session:'risky-auto',mode:'Auto',prompt:'인증 로직 app.js를 수정해 줘'})
  assert.equal(riskyAuto.status,'완료')
  assert.equal(riskyAuto.risky,true)
  const devStep=riskyAuto.steps.find(s=>s.role==='개발'&&s.status==='완료')
  const revStep=riskyAuto.steps.find(s=>s.role==='검토'&&s.status==='완료')
  assert.ok(devStep&&revStep&&devStep.name!==revStep.name)
  const rAutoPub=await post('/control',{projectId:state.projectId,id:riskyAuto.id,action:'publish',hash:changes(riskyAuto).hash,target:destination(repo),message:'auth'})
  assert.equal(rAutoPub.status,200)

  // 4) 직접 지정 위험 작업은 자동 검토를 건너뛰되 risky=true로 푸시는 409, apply는 200
  const riskyManual=await work({session:'risky-manual',mode:'Claude',prompt:'결제 로직을 수정해 줘'})
  assert.equal(riskyManual.status,'완료')
  assert.equal(riskyManual.risky,true)
  assert.equal(riskyManual.steps.length,1)
  const mHash=changes(riskyManual).hash
  const mPub=await post('/control',{projectId:state.projectId,id:riskyManual.id,action:'publish',hash:mHash,target:destination(repo),message:'pay'})
  assert.equal(mPub.status,409)
  assert.equal(mPub.body.error,'risky_unreviewed')
  assert.equal((await post('/control',{projectId:state.projectId,id:riskyManual.id,action:'apply',hash:mHash})).status,200)
  assert.equal((await post('/control',{projectId:state.projectId,id:riskyManual.id,action:'undo'})).status,200)

  // 5) 검토할 다른 AI가 없는 단일 AI Auto 위험 작업도 risky=true 유지, 푸시 409, apply 200
  assert.equal((await post('/providers',{action:'toggle',name:'Codex',enabled:false})).status,200)
  const riskySingle=await work({session:'risky-single',mode:'Auto',prompt:'결제 처리를 수정해 줘'})
  assert.equal(riskySingle.status,'완료')
  assert.equal(riskySingle.risky,true)
  assert.equal(riskySingle.steps.some(s=>s.role==='검토'),false)
  const sHash=changes(riskySingle).hash
  const sPub=await post('/control',{projectId:state.projectId,id:riskySingle.id,action:'publish',hash:sHash,target:destination(repo),message:'pay'})
  assert.equal(sPub.status,409)
  assert.equal(sPub.body.error,'risky_unreviewed')
  assert.equal((await post('/control',{projectId:state.projectId,id:riskySingle.id,action:'apply',hash:sHash})).status,200)
})
