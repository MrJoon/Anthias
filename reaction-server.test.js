import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {run,AgentHealth} from './runner.js'
import {runDiscussion} from './discuss.js'
import {learn,reactionInstruction} from './public/routing.js'
import {freePort} from './free-port.js'

const HOUR=3600000,DAY=24*HOUR
const unix={skip:process.platform==='win32'}
const cwdReal=dir=>execFileSync('/bin/pwd',['-P'],{cwd:dir,encoding:'utf8'}).trim()

test('run은 연결 대상이 있을 때 첫 단계에만 반응 지시문을 붙이고 태그를 저장·제거하며 호출 횟수를 늘리지 않는다',async()=>{
  const prev={id:'prev-1',prompt:'로그인 버튼 버그 수정',status:'완료',steps:[{name:'Codex',role:'개발',status:'완료'}]}
  const prompts=[]
  const job={id:'job-2',mode:'Review',prompt:'로그아웃 버튼도 추가해 줘',steps:[]}
  const status=await run(job,()=>{},['Codex','Grok'],async(name,prompt)=>{
    prompts.push({name,prompt})
    if(prompts.length===1)return {ok:true,text:'로그아웃 버튼을 추가했습니다.\n[반응:만족]'}
    return {ok:true,text:'[충족] 로그아웃 버튼 추가됨'}
  },new AgentHealth(),{reactionTarget:prev})

  assert.equal(status,'완료')
  assert.equal(prompts.length,2)
  assert.ok(prompts[0].prompt.includes(reactionInstruction(prev)))
  assert.ok(!prompts[1].prompt.includes('[반응:'))
  assert.ok(!prompts[1].prompt.includes('[직전 작업 요청]'))
  assert.deepEqual(job.reaction,{target:'prev-1',kind:'positive',source:'ai'})
  assert.equal(job.steps[0].text,'로그아웃 버튼을 추가했습니다.')
  assert.equal(job.steps[1].text,'[충족] 로그아웃 버튼 추가됨')

  // Without a target, the instruction stays identical to the baseline.
  const noTargetPrompts=[]
  const plainJob={id:'job-3',mode:'Auto',prompt:'새 기능 추가',steps:[]}
  await run(plainJob,()=>{},['Codex'],async(name,prompt)=>{
    noTargetPrompts.push(prompt)
    return {ok:true,text:'완료했습니다.'}
  },new AgentHealth())
  assert.equal(noTargetPrompts.length,1)
  assert.ok(!noTargetPrompts[0].includes('[반응:'))
  assert.ok(!noTargetPrompts[0].includes('[직전 작업 요청]'))
  assert.equal(plainJob.reaction,undefined)
})

test('run은 재시도·대체 실행에서도 반응을 한 번만 저장하고 태그 누락·형식 오류는 키워드로 대체한다',async()=>{
  const prev={id:'prev-1',prompt:'결제 오류 수정',status:'완료',steps:[{name:'Codex',role:'개발',status:'완료'}]}
  const calls=[]
  const fallbackJob={id:'job-fb',chat:true,mode:'Codex',prompt:'아까 거 안 되네',steps:[]}
  const status=await run(fallbackJob,()=>{},['Codex','Grok'],async(name,prompt)=>{
    calls.push({name,prompt})
    if(name==='Codex')return {ok:false,limited:true,text:'usage limit'}
    return {ok:true,text:'다시 확인해 보겠습니다.\n[반응:잘못됨]'}
  },new AgentHealth(),{fallbackOnLimit:true,reactionTarget:prev})

  assert.equal(status,'완료')
  assert.equal(calls.length,2)
  assert.ok(calls[0].prompt.includes(reactionInstruction(prev)))
  assert.ok(calls[1].prompt.includes(reactionInstruction(prev)))
  assert.deepEqual(fallbackJob.reaction,{target:'prev-1',kind:'negative',source:'keyword'})
  assert.equal(fallbackJob.steps[1].text,'다시 확인해 보겠습니다.')

  // Missing tag on praise prompt yields none (keywords never guess praise).
  const praiseJob={id:'job-praise',chat:true,mode:'Codex',prompt:'완벽해 고마워',steps:[]}
  await run(praiseJob,()=>{},['Codex'],async()=>({ok:true,text:'도움이 되어 기쁩니다.'}),new AgentHealth(),{reactionTarget:prev})
  assert.deepEqual(praiseJob.reaction,{target:'prev-1',kind:'none',source:'keyword'})
  assert.equal(praiseJob.steps[0].text,'도움이 되어 기쁩니다.')
})

test('runDiscussion은 1라운드 첫 참여자에게만 반응 지시문을 붙이고 이후 라운드와 단계 결과에서 태그를 제거한다',async()=>{
  const prev={id:'prev-1',prompt:'캐시 로직 수정',status:'완료',steps:[{name:'Codex',role:'개발',status:'완료'}]}
  const seen=[]
  const job={id:'disc-1',mode:'Discuss',prompt:'구조 개선 논의',steps:[]}
  const status=await runDiscussion(job,()=>{},['Codex','Grok'],async(name,prompt)=>{
    seen.push({name,prompt})
    if(seen.length===1)return {ok:true,text:'의견 1\n[반응:만족]'}
    if(seen.length===2)return {ok:true,text:'의견 2'}
    if(seen.length<=4)return {ok:true,text:'반박 내용'}
    return {ok:true,text:'## 합의된 결론\n[결정] 진행'}
  },new AgentHealth(),{reactionTarget:prev})

  assert.equal(status,'완료')
  assert.equal(seen.length,5)
  assert.ok(seen[0].prompt.includes(reactionInstruction(prev)))
  for(const later of seen.slice(1)){
    assert.ok(!later.prompt.includes('[반응:'))
    assert.ok(!later.prompt.includes('[직전 작업 요청]'))
  }
  assert.deepEqual(job.reaction,{target:'prev-1',kind:'positive',source:'ai'})
  assert.equal(job.steps[0].text,'의견 1')
})

test('반응을 물은 AI 호출이 실패하면 키워드로도 불만을 기록하지 않는다',async()=>{
  const prev={id:'prev-1',prompt:'캐시 로직 수정',status:'완료',steps:[{name:'Codex',role:'개발',status:'완료'}]}
  for(const failure of [{auth:true},{limited:true},{}]){
    const failed={ok:false,text:'CLI 실패',...failure},label=JSON.stringify(failure)
    const job={id:'job-1',mode:'Codex',prompt:'아까 거 안 되네',steps:[]}
    await run(job,()=>{},['Codex'],async()=>failed,new AgentHealth(),{reactionTarget:prev})
    assert.equal(job.reaction,undefined,label)
    // Others still answer the discussion, but only the first AI was asked about the reaction.
    const talk={id:'disc-1',mode:'Discuss',prompt:'아까 거 안 되네',steps:[]}
    const status=await runDiscussion(talk,()=>{},['Codex','Grok'],async name=>name==='Codex'?failed:{ok:true,text:'의견'},new AgentHealth(),{reactionTarget:prev})
    assert.equal(status,'완료')
    assert.equal(talk.reaction,undefined,label)
  }
})

// Real server harness with mock CLIs that log every prompt and return controlled replies.
async function startServer(t,existingDir){
  const cwd=existingDir||mkdtempSync(tmpdir()+'/anthias-reaction-server-')
  if(!existingDir){
    writeFileSync(cwd+'/app.js','export const value=1\n')
    const git=(...args)=>execFileSync('git',args,{cwd})
    git('init','-q')
    git('add','app.js')
    git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','init')
    writeFileSync(cwd+'/codex',`#!/bin/sh
case "$1" in
login) echo "Logged in using ChatGPT";;
app-server) cat "${cwd}/codex.json";;
exec)
  for last do :; done
  printf '===CALL:Codex===\\n%s\\n===END===\\n' "$last" >> "${cwd}/prompts.log"
  case "$*" in *workspace-write*) echo "// edit" >> app.js;; esac
  case "$last" in
    *"도구나 명령을 실행하지 마세요."*) echo '{"type":"item.completed","item":{"type":"agent_message","text":"[충족] 검토 완료"}}';;
    *) if [ -f "${cwd}/codex.reply" ]; then cat "${cwd}/codex.reply"; else echo '{"type":"item.completed","item":{"type":"agent_message","text":"codex done"}}'; fi;;
  esac;;
*) exit 1;;
esac
`,{mode:0o700})
    writeFileSync(cwd+'/grok',`#!/bin/sh
case "$*" in
*"usage --json"*) cat "${cwd}/grok.json";;
*stream-json*)
  for last do :; done
  printf '===CALL:Grok===\\n%s\\n===END===\\n' "$last" >> "${cwd}/prompts.log"
  case "$*" in *--allow*) echo "// edit" >> app.js;; esac
  case "$last" in
    *"도구나 명령을 실행하지 마세요."*) echo '{"type":"result","subtype":"success","is_error":false,"result":"[충족] 검토 완료"}';;
    *) if [ -f "${cwd}/grok.reply" ]; then cat "${cwd}/grok.reply"; else echo '{"type":"result","subtype":"success","is_error":false,"result":"grok done"}'; fi;;
  esac;;
*) echo OK;;
esac
`,{mode:0o700})
    writeFileSync(cwd+'/codex.json',JSON.stringify({id:2,result:{rateLimits:{
      primary:{usedPercent:10,resetsAt:Math.round((Date.now()+4*HOUR)/1000)},
      secondary:{usedPercent:10,resetsAt:Math.round((Date.now()+6*DAY)/1000)}
    }}})+'\n')
    writeFileSync(cwd+'/grok.json',JSON.stringify({status:'ok',usedPercent:10,resetsAt:new Date(Date.now()+6*DAY).toISOString()}))
    t.after(()=>rmSync(cwd,{recursive:true,force:true,maxRetries:5,retryDelay:50}))
  }
  const port=await freePort(),base='http://127.0.0.1:'+port
  const proc=spawn(process.execPath,[fileURLToPath(new URL('./server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',PORT:String(port)},stdio:'ignore'
  })
  const stop=()=>new Promise(resolve=>{
    if(proc.exitCode!==null||proc.killed)return resolve()
    proc.once('exit',resolve)
    proc.kill()
  })
  t.after(stop)
  const request=async(path,{body,status=200}={})=>{
    const res=await fetch(base+path,{method:body?'POST':'GET',body:body&&JSON.stringify(body),
      headers:{origin:base,'content-type':'application/json'}})
    const data=await res.json()
    assert.equal(res.status,status,path+' '+JSON.stringify(body)+' '+JSON.stringify(data))
    return data
  }
  const post=(path,body,status=200)=>request(path,{body,status})
  const state=()=>request('/state')
  const until=async(check,label)=>{
    for(let i=0;i<250;i++){
      const value=await check().catch(()=>null)
      if(value)return value
      await delay(40)
    }
    assert.fail(label)
  }
  const settled=id=>until(async()=>{
    const job=(await state()).jobs.find(j=>j.id===id)
    return !['승인 대기','실행 중','대기열'].includes(job?.status)&&job?.meter?.reason!=='조회 대기'&&job
  },'작업 미완료')
  await until(async()=>(await state()).available.length===2,'서버 준비 실패')

  const readPrompts=()=>{
    try{
      return readFileSync(cwd+'/prompts.log','utf8').split('===END===\n').filter(Boolean).map(block=>{
        const cut=block.indexOf('\n')
        return {name:block.slice('===CALL:'.length,cut-3),prompt:block.slice(cut+1)}
      })
    }catch{return []}
  }
  const clearPrompts=()=>rmSync(cwd+'/prompts.log',{force:true})
  const setReplies=text=>{
    writeFileSync(cwd+'/codex.reply',JSON.stringify({type:'item.completed',item:{type:'agent_message',text}})+'\n')
    writeFileSync(cwd+'/grok.reply',JSON.stringify({type:'result',subtype:'success',is_error:false,result:text})+'\n')
  }
  const jobsPath=()=>cwd+'/.anthias/'+Buffer.from(cwdReal(cwd)).toString('base64url')+'/jobs.json'
  const savedJobs=()=>JSON.parse(readFileSync(jobsPath(),'utf8'))

  return {cwd,stop,request,post,state,settled,readPrompts,clearPrompts,setReplies,savedJobs}
}

test('서버: 세션 후속·대화 반응 저장, 답변·기억에서 태그 제거, 키워드 대체, 재시작 유지 및 학습 반영',unix,async t=>{
  const s=await startServer(t)

  // 1. First job in session: no prior target -> no reaction instruction, 1 AI call.
  s.clearPrompts()
  s.setReplies('버그를 수정했습니다.')
  const {id:id1}=await s.post('/jobs',{prompt:'app.js 버그를 수정해 줘',mode:'Codex',session:'s1'},202)
  const job1=await s.settled(id1)
  assert.equal(job1.status,'완료')
  assert.equal(job1.reaction,undefined)
  const calls1=s.readPrompts()
  assert.equal(calls1.length,1)
  assert.ok(!calls1[0].prompt.includes('[반응:'))
  assert.ok(!calls1[0].prompt.includes('[직전 작업 요청]'))

  // 2. Follow-up job in Review mode: instruction only on first step, tag stored & stripped from answer, review & session memory.
  s.clearPrompts()
  s.setReplies('로깅을 추가했습니다.\n[반응:만족]')
  const {id:id2}=await s.post('/jobs',{prompt:'app.js에 로깅 기능을 추가해 줘',mode:'Review',session:'s1'},202)
  const job2=await s.settled(id2)
  assert.equal(job2.status,'완료')
  const calls2=s.readPrompts()
  assert.equal(calls2.length,2)
  assert.ok(calls2[0].prompt.includes('답변 맨 끝 줄에 직전 결과에 대한 사용자의 반응을 [반응:만족]/[반응:불만]/[반응:무관] 중 하나로 적으세요.'))
  assert.ok(calls2[0].prompt.includes('[직전 작업 요청] app.js 버그를 수정해 줘'))
  assert.ok(!calls2[1].prompt.includes('[반응:'))
  assert.ok(!calls2[1].prompt.includes('[직전 작업 요청]'))
  assert.deepEqual(job2.reaction,{target:id1,kind:'positive',source:'ai'})
  assert.equal(job2.steps[0].text,'로깅을 추가했습니다.')
  assert.ok(!JSON.stringify(job2.steps).includes('[반응:'))
  const memAfter2=await s.request('/sessions/memory?session=s1')
  assert.ok(!JSON.stringify(memAfter2).includes('[반응:'))

  // Learned signal for job1 (Codex, debug): positive reaction +.5 at half weight = 0.25.
  const state2=await s.state()
  assert.equal(state2.stats.debug.Codex.signal,0.25)
  assert.equal(state2.stats.debug.Codex.reworkRate,0)

  // 3. Chat message in same session links to job2 (most recent dev job) and records negative reaction.
  await s.post('/main-chat',{name:'Codex',model:'',effort:'auto'})
  s.clearPrompts()
  s.setReplies('확인해 보겠습니다.\n[반응:불만]')
  const {id:id3}=await s.post('/jobs',{chat:true,prompt:'아까 추가한 로깅이 안 찍히네',session:'s1'},202)
  const job3=await s.settled(id3)
  assert.equal(job3.status,'완료')
  const calls3=s.readPrompts()
  assert.equal(calls3.length,1)
  assert.ok(calls3[0].prompt.includes('[직전 작업 요청] app.js에 로깅 기능을 추가해 줘'))
  assert.deepEqual(job3.reaction,{target:id2,kind:'negative',source:'ai'})
  assert.equal(job3.steps[0].text,'확인해 보겠습니다.')
  const memAfter3=await s.request('/sessions/memory?session=s1')
  assert.ok(!JSON.stringify(memAfter3).includes('[반응:'))

  const dev2=job2.steps.find(step=>step.role==='개발'&&step.status==='완료')
  assert.ok(dev2)
  const state3=await s.state()
  const bucketAfter3=state3.stats[job2.category][dev2.name]
  assert.equal(bucketAfter3.signal,-0.25)
  assert.equal(bucketAfter3.reworkRate,1)

  // 4. Malformed tag falls back to keyword (negative) and does NOT double-count on job2.
  s.clearPrompts()
  s.setReplies('알겠습니다.\n[반응:좋음]')
  const {id:id4}=await s.post('/jobs',{chat:true,prompt:'아까 거 여전히 안 되네',session:'s1'},202)
  const job4=await s.settled(id4)
  assert.equal(job4.status,'완료')
  assert.equal(s.readPrompts().length,1)
  assert.deepEqual(job4.reaction,{target:id2,kind:'negative',source:'keyword'})
  assert.equal(job4.steps[0].text,'알겠습니다.')
  const state4=await s.state()
  assert.equal(state4.stats[job2.category][dev2.name].signal,-0.25)
  assert.equal(state4.stats[job2.category][dev2.name].reworkRate,1)

  // 5. Missing tag on praise prompt falls back to keyword (none, never guesses praise).
  s.clearPrompts()
  s.setReplies('도움이 되어 다행입니다.')
  const {id:id5}=await s.post('/jobs',{chat:true,prompt:'완벽해 고마워',session:'s1'},202)
  const job5=await s.settled(id5)
  assert.deepEqual(job5.reaction,{target:id2,kind:'none',source:'keyword'})
  assert.equal(job5.steps[0].text,'도움이 되어 다행입니다.')

  // 6. Different session has no reaction target -> no reaction instruction.
  s.clearPrompts()
  s.setReplies('안녕하세요.')
  const {id:id6}=await s.post('/jobs',{chat:true,prompt:'안녕',session:'other'},202)
  const job6=await s.settled(id6)
  const calls6=s.readPrompts()
  assert.equal(calls6.length,1)
  assert.ok(!calls6[0].prompt.includes('[반응:'))
  assert.ok(!calls6[0].prompt.includes('[직전 작업 요청]'))
  assert.equal(job6.reaction,undefined)

  // 7. Persisted in jobs.json and survives server restart with identical learned stats.
  const diskJobs=s.savedJobs()
  assert.deepEqual(diskJobs.find(j=>j.id===id2).reaction,{target:id1,kind:'positive',source:'ai'})
  assert.deepEqual(diskJobs.find(j=>j.id===id3).reaction,{target:id2,kind:'negative',source:'ai'})
  assert.deepEqual(diskJobs.find(j=>j.id===id4).reaction,{target:id2,kind:'negative',source:'keyword'})
  assert.deepEqual(diskJobs.find(j=>j.id===id5).reaction,{target:id2,kind:'none',source:'keyword'})
  assert.deepEqual(learn(diskJobs),state4.stats)

  await s.stop()
  const s2=await startServer(t,s.cwd)
  const restarted=await s2.state()
  assert.deepEqual(restarted.jobs.find(j=>j.id===id2).reaction,{target:id1,kind:'positive',source:'ai'})
  assert.deepEqual(restarted.jobs.find(j=>j.id===id3).reaction,{target:id2,kind:'negative',source:'ai'})
  assert.deepEqual(restarted.jobs.find(j=>j.id===id4).reaction,{target:id2,kind:'negative',source:'keyword'})
  assert.deepEqual(restarted.jobs.find(j=>j.id===id5).reaction,{target:id2,kind:'none',source:'keyword'})
  assert.deepEqual(restarted.stats,state4.stats)
})
