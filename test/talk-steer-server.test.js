import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {devices} from '../server/remote/devices.js'
import {git} from '../server/projects/workspace.js'
import {CHECK,CRITIC,SYNTHESIS,USER_ROLE,USER_SPEAKER} from '../server/talk/talk.js'

// Real server and authentication with mock CLIs and in-memory HTTP transport, like talk-server.test.js.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[],now=Date.now,sent=[]
let skew=0
Date.now=()=>now()+skew
globalThis.fetch=async(url,{body})=>{
  sent.push(JSON.parse(body).text)
  return new Response('ok')
}
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,body,secret,later})=>{
  if(later){skew+=later;return process.send({})}
  if(url==='sent')return process.send({data:sent})
  const external=secret!==undefined,host=external?'phone.example':'127.0.0.1:4317'
  const headers={host,origin:(external?'https://':'http://')+host,'content-type':'application/json','x-anthias-project':'default'}
  if(secret)headers.authorization='Bearer '+secret
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method:body?'POST':'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handlers[Number(external)](req,{setHeader(){},writeHead(value){status=value},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
const unix={skip:process.platform==='win32',timeout:60000}
const TOPIC='변수 이름 규칙을 어떻게 정할까'
const HOOK=['https:','','hooks.slack.com','services','TEST','CHANNEL','FAKE'].join('/')

function writeJsonResponse(home,file,cli,text){
  const payload=cli==='codex'
    ?{type:'item.completed',item:{type:'agent_message',text}}
    :{type:'result',subtype:'success',is_error:false,result:text}
  fs.writeFileSync(join(home,file),JSON.stringify(payload)+'\n')
}

async function server(t){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-talk-steer-')))
  let child
  t.after(async()=>{
    if(child?.exitCode===null&&child.signalCode===null){
      child.kill('SIGKILL')
      await once(child,'exit')
    }
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
  })
  const root=join(home,'source')
  git(home,['init','-q','source'])
  fs.writeFileSync(join(root,'app.js'),'const base = 1\n')
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])
  fs.mkdirSync(join(home,'calls'))

  const synthesisText=[
    '## 합의',
    '- 짧은 이름을 사용한다.',
    '',
    '## 남은 이견',
    '없음',
    '',
    '## 각자 최종 입장',
    '- Codex: 동의',
    '- Grok: 동의'
  ].join('\n')
  writeJsonResponse(home,'codex.synth.json','codex',synthesisText)
  writeJsonResponse(home,'grok.synth.json','grok',synthesisText)

  const mock=(name,replyLine)=>`
  for last do :; done
  stage=dev
  case "$last" in
    # Both quote the answer they review, which can be an earlier summary with the headings matched below.
    *"비판 담당입니다"*) stage=critique ;;
    *"수정한 답변을 쓰세요"*) stage=revise ;;
    # The check after round 1 names the same headings. Its answer has no [합의됨], so the discussion goes on.
    *"서로 토의할 필요가 있는지"*) stage=check ;;
    *"## 각자 최종 입장"*) stage=synth ;;
    *"지금은 2라운드"*) stage=r2 ;;
    *"지금은 3라운드"*) stage=r3 ;;
    *"지금은 4라운드"*) stage=r4 ;;
    *"지금은 5라운드"*) stage=r5 ;;
    *"지금은 6라운드"*) stage=r6 ;;
    *"독립적으로 의견을 내는 토의입니다"*) stage=r1 ;;
  esac
  { echo "${name}"; echo "$stage"; printf '%s\\n' "$last"; } > "${home}/calls/\${stage}-${name}-$$"
  touch "${home}/${name}.\${stage}.started"
  while [ -f "${home}/${name}.\${stage}.hold" ]; do sleep 0.05; done
  tag=''
  if [ -f "${home}/${name}.agree" ]; then
    case "$stage" in r2|r3|r4|r5|r6) tag=' [동의]' ;; esac
  fi
  if [ "$stage" = "synth" ]; then
    cat "${home}/${name}.synth.json"
  else
    if [ "$stage" = "dev" ] && [ -f app.js ]; then echo '// edit' >> app.js; fi
    ${replyLine}
  fi`

  const quota=JSON.stringify({status:'ok',usedPercent:10,resetsAt:new Date(Date.now()+6*86400000).toISOString()})
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
login) echo 'Logged in using ChatGPT';;
exec) ${mock('codex',`printf '%s\\n' '{"type":"item.completed","item":{"type":"agent_message","text":"CODEX-'"$stage"' 의견'"$tag"'"}}'`)};;
*) exit 1;;
esac
`,{mode:0o700})
  fs.writeFileSync(join(home,'grok'),`#!/bin/sh
case "$*" in
*"usage --json"*) echo '${quota}';;
*stream-json*) ${mock('grok',`printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"GROK-'"$stage"' 의견'"$tag"'"}'`)};;
*) echo OK;;
esac
`,{mode:0o700})

  const base=join(home,'.anthias',Buffer.from(root).toString('base64url')),file=join(base,'jobs.json')
  fs.mkdirSync(base,{recursive:true})
  fs.writeFileSync(file,'[]')
  const issue=role=>devices(join(base,'devices.json')).issue({name:'Phone',role,days:1,pin:randomUUID()},'default')
  const phones={member:issue('member'),other:issue('member'),guest:issue('guest'),owner:issue('owner')}

  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8'}
  })
  assert.equal((await once(child,'message'))[0],'ready')

  let ipc=Promise.resolve()
  const send=message=>ipc=ipc.then(async()=>{
    const answer=once(child,'message')
    child.send(message)
    return (await answer)[0]
  })
  async function request(url,body,expected=200,secret){
    const {status,data}=await send({url,body,secret})
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  }
  const state=secret=>request('/state',undefined,200,secret)
  // Up to about 30 seconds: with five rounds a loaded runner needs longer than a light one.
  async function until(check,label){
    for(let i=0;i<1200;i++){
      const value=await check()
      if(value)return value
      await delay(25)
    }
    assert.fail(label)
  }
  await until(async()=>(await state()).available.length===2,'서버 준비 실패')
  // Fix deterministic participant order (Codex -> Grok) while keeping Standard depth (5 rounds).
  await request('/routing',{auto:true,fallback:true,excluded:[],remoteExcluded:[],queueExcluded:[],strategy:'custom',crossReview:false,weights:{Codex:5,Grok:4,Claude:3,Gemini:2}})

  const find=async(id,secret)=>(await state(secret)).jobs.find(j=>j.id===id)
  const settled=id=>until(async()=>{
    const job=await find(id)
    return job&&!['승인 대기','대기열','실행 중'].includes(job.status)&&job.meter?.reason!=='조회 대기'&&job
  },'작업 미완료')
  const post=(body,expected=202,secret)=>request('/jobs',{prompt:TOPIC,mode:'Talk',...body},expected,secret)
  const hold=tag=>{
    fs.rmSync(join(home,tag+'.started'),{force:true})
    fs.writeFileSync(join(home,tag+'.hold'),'')
  }
  const release=tag=>fs.rmSync(join(home,tag+'.hold'),{force:true})
  const started=tag=>fs.existsSync(join(home,tag+'.started'))
  return {
    ...phones,home,request,state,until,find,settled,post,hold,release,started,
    flag:name=>fs.writeFileSync(join(home,name),''),
    clear:name=>fs.rmSync(join(home,name),{force:true}),
    saved:()=>JSON.parse(fs.readFileSync(file,'utf8')),
    leftovers:()=>fs.readdirSync(home).filter(f=>f.startsWith('anthias-talk-')),
    memory:async(session,secret)=>(await request('/sessions/memory?session='+encodeURIComponent(session),undefined,200,secret)).entry,
    calls(){
      const dir=join(home,'calls')
      const rows=fs.readdirSync(dir).sort().map(f=>{
        const [name,stage,...prompt]=fs.readFileSync(join(dir,f),'utf8').split('\n')
        return {name,stage,prompt:prompt.join('\n')}
      })
      for(const f of fs.readdirSync(dir))fs.rmSync(join(dir,f))
      return rows
    },
    async slack(){
      const {id}=await request('/auth/code',{},200,'')
      const code=(await send({url:'sent'})).data.findLast(text=>/\d{8}/.test(text)).match(/\d{8}/)[0]
      await send({later:61000})
      return (await request('/auth/verify',{id,code},200,'')).secret
    },
    async grant(){
      await request('/grant',{action:'away'})
      return (await state()).grant.secret
    }
  }
}

test('1라운드 중 개입은 2라운드에, 진행 중 개입은 다음 차례에 순서대로 중복 없이 반영되고 저장된다',unix,async t=>{
  const s=await server(t)
  s.flag('codex.agree')
  s.flag('grok.agree')
  s.hold('grok.r1')

  const {id}=await s.post({session:'개입순서'})
  await s.until(()=>s.started('grok.r1'),'1라운드 Grok 시작 대기')
  await s.until(async()=>(await s.find(id)).steps.some(x=>x.name==='Codex'&&x.status==='완료'),'1라운드 Codex 완료 대기')

  // Reject empty, whitespace, non-string, and overly long steer messages without saving.
  for(const text of ['', '   \n ', null, 123, '가'.repeat(1501)]){
    const bad=await s.request('/control',{id,action:'steer',text},400)
    assert.equal(bad.error,'invalid_steer')
    assert.ok(bad.reason)
  }
  assert.equal((await s.find(id)).talkSteers,undefined)

  // Queue two steers during round 1; both are saved as pending in order.
  const first=await s.request('/control',{id,action:'steer',text:'  첫째 방향: 짧게 쓰자  '},202)
  const second=await s.request('/control',{id,action:'steer',text:'둘째 방향: 예시도 넣자'},202)
  assert.equal(first.steer.text,'첫째 방향: 짧게 쓰자')
  assert.equal(first.steer.status,'pending')
  assert.equal(second.steer.text,'둘째 방향: 예시도 넣자')
  assert.equal(second.steer.status,'pending')
  assert.notEqual(first.steer.id,second.steer.id)

  for(const view of [await s.find(id),s.saved().find(j=>j.id===id)]){
    assert.deepEqual(view.talkSteers.map(x=>[x.id,x.text,x.status]),[
      [first.steer.id,'첫째 방향: 짧게 쓰자','pending'],
      [second.steer.id,'둘째 방향: 예시도 넣자','pending']
    ])
  }

  // Pause at round 2 Codex turn so we can verify round-1 steers were applied and send a mid-round steer.
  s.hold('codex.r2')
  s.release('grok.r1')
  await s.until(()=>s.started('codex.r2'),'2라운드 Codex 시작 대기')

  const mid=await s.find(id)
  assert.deepEqual(mid.talkSteers.map(x=>[x.id,x.status]),[
    [first.steer.id,'applied'],
    [second.steer.id,'applied']
  ])
  assert.deepEqual(mid.steps.filter(x=>x.role===USER_ROLE).map(x=>[x.speaker,x.text,x.round,x.steerId,x.status]),[
    [USER_SPEAKER,'첫째 방향: 짧게 쓰자',2,first.steer.id,'완료'],
    [USER_SPEAKER,'둘째 방향: 예시도 넣자',2,second.steer.id,'완료']
  ])

  // Send a third steer while Codex is speaking in round 2 -> should apply right before Grok's turn.
  const third=await s.request('/control',{id,action:'steer',text:'셋째 방향: 예외 처리도 봐 줘'},202)
  assert.equal(third.steer.status,'pending')
  assert.equal((await s.find(id)).talkSteers.at(-1).status,'pending')

  s.release('codex.r2')
  const done=await s.settled(id)
  assert.equal(done.status,'완료',JSON.stringify(done))

  // All 3 steers applied in exact order, no duplicates, persisted on disk.
  const disk=s.saved().find(j=>j.id===id)
  for(const view of [done,disk]){
    assert.deepEqual(view.talkSteers.map(x=>[x.id,x.text,x.status]),[
      [first.steer.id,'첫째 방향: 짧게 쓰자','applied'],
      [second.steer.id,'둘째 방향: 예시도 넣자','applied'],
      [third.steer.id,'셋째 방향: 예외 처리도 봐 줘','applied']
    ])
    const users=view.steps.filter(x=>x.role===USER_ROLE)
    assert.deepEqual(users.map(x=>[x.speaker,x.text,x.round,x.steerId]),[
      [USER_SPEAKER,'첫째 방향: 짧게 쓰자',2,first.steer.id],
      [USER_SPEAKER,'둘째 방향: 예시도 넣자',2,second.steer.id],
      [USER_SPEAKER,'셋째 방향: 예외 처리도 봐 줘',2,third.steer.id]
    ])
    // Exact chronological position in job.steps: R1 -> s1, s2 -> R2 Codex -> s3 -> R2 Grok -> R3 -> Synthesis.
    const r2Codex=view.steps.findIndex(x=>x.name==='Codex'&&x.round===2)
    const r2Grok=view.steps.findIndex(x=>x.name==='Grok'&&x.round===2)
    assert.equal(view.steps.findIndex(x=>x.steerId===first.steer.id),2)
    assert.equal(view.steps.findIndex(x=>x.steerId===second.steer.id),3)
    assert.equal(r2Codex,4)
    assert.equal(view.steps.findIndex(x=>x.steerId===third.steer.id),5)
    assert.equal(r2Grok,6)
  }

  // Verify prompts delivered to CLIs at each stage.
  const calls=s.calls()
  for(const c of calls.filter(c=>c.stage==='r1')){
    assert.doesNotMatch(c.prompt,/첫째 방향|둘째 방향|셋째 방향|user_message/)
  }
  const r2CodexPrompt=calls.find(c=>c.stage==='r2'&&c.name==='codex').prompt
  assert.match(r2CodexPrompt,/<user_message number="1" round="2">\n첫째 방향: 짧게 쓰자/)
  assert.match(r2CodexPrompt,/<user_message number="2" round="2">\n둘째 방향: 예시도 넣자/)
  assert.doesNotMatch(r2CodexPrompt,/셋째 방향/)

  const r2GrokPrompt=calls.find(c=>c.stage==='r2'&&c.name==='grok').prompt
  assert.match(r2GrokPrompt,/<user_message number="1" round="2">\n첫째 방향: 짧게 쓰자/)
  assert.match(r2GrokPrompt,/<user_message number="2" round="2">\n둘째 방향: 예시도 넣자/)
  assert.match(r2GrokPrompt,/<user_message number="3" round="2">\n셋째 방향: 예외 처리도 봐 줘/)

  // Round 2 was steered, so round 3 also ran before synthesis despite [동의].
  assert.equal(calls.filter(c=>c.stage==='r3').length,2)
  const synthPrompt=calls.find(c=>c.stage==='synth').prompt
  assert.match(synthPrompt,/셋째 방향: 예외 처리도 봐 줘/)

  // User steps have no AI name; metering and session memory must not record undefined agents.
  assert.deepEqual([...done.meter.used].sort(),['Codex','Grok'])
  assert.equal('undefined' in done.meter.rows,false)
  assert.equal('undefined' in (await s.state()).quotaReasons,false)
  const mem=await s.memory('개입순서')
  assert.deepEqual(mem.turns[0].agents.sort(),['Codex','Grok'])
  assert.deepEqual(s.leftovers(),[])
})

test('마지막 라운드의 개입은 한 라운드만 더하고 추가 라운드의 개입은 합의 정리에 전달한다',unix,async t=>{
  const s=await server(t)
  s.flag('codex.agree')
  s.flag('grok.agree')
  s.hold('grok.r1')
  const {id}=await s.post({session:'추가라운드'})
  // Speak up in every round. Standard depth allows five, and only one is added however often the user speaks.
  for(const [tag,text,next] of [['grok.r1','첫 말','grok.r2'],['grok.r2','둘째 말','grok.r3'],['grok.r3','셋째 말','grok.r4'],['grok.r4','넷째 말','grok.r5'],['grok.r5','다섯째 말','grok.r6'],['grok.r6','여섯째 말']]){
    await s.until(()=>s.started(tag),tag+' 시작 대기')
    await s.request('/control',{id,action:'steer',text},202)
    if(next)s.hold(next)
    s.release(tag)
  }
  const done=await s.settled(id)
  assert.equal(done.status,'완료',JSON.stringify(done))
  assert.deepEqual([...new Set(done.steps.filter(x=>x.name).map(x=>x.round??x.talkPart))],[1,2,3,4,5,6,SYNTHESIS])
  assert.deepEqual(done.steps.filter(x=>x.role===USER_ROLE).map(x=>[x.text,x.round]),[['첫 말',2],['둘째 말',3],['셋째 말',4],['넷째 말',5],['다섯째 말',6],['여섯째 말',6]])
  assert.ok(done.talkSteers.every(x=>x.status==='applied'))
  const calls=s.calls()
  assert.ok(calls.filter(c=>c.stage==='r6').every(c=>/다섯째 말/.test(c.prompt)&&!/여섯째 말/.test(c.prompt)))
  assert.deepEqual(calls.filter(c=>c.stage==='synth').map(c=>/여섯째 말/.test(c.prompt)),[true])
})

test('정리 단계·완료·대기열·적대적 검토 토의에는 개입을 거부하고 저장하지 않는다',unix,async t=>{
  const s=await server(t)
  s.flag('codex.agree')
  s.flag('grok.agree')
  s.hold('codex.synth')
  s.hold('grok.synth')

  const {id}=await s.post({session:'거부확인'})
  await s.until(async()=>(await s.find(id)).steps.some(x=>x.talkPart===SYNTHESIS&&x.status==='실행 중'),'합의 정리 시작 대기')

  // The refusal below comes from the closing summary, not from the check that ran before round 2.
  assert.deepEqual((await s.find(id)).steps.map(x=>[x.round??x.talkPart,x.status]),[
    [1,'완료'],[1,'완료'],[CHECK,'완료'],[2,'완료'],[2,'완료'],[SYNTHESIS,'실행 중']
  ])

  // Closing summary stage refuses steer with a clear error and does not save.
  const closing=await s.request('/control',{id,action:'steer',text:'정리 중 개입'},409)
  assert.equal(closing.error,'talk_steer_closing')
  assert.ok(closing.reason)
  assert.equal((await s.find(id)).talkSteers,undefined)

  s.release('codex.synth')
  s.release('grok.synth')
  const finished=await s.settled(id)
  assert.equal(finished.status,'완료')

  // Completed Talk refuses steer and does not save.
  const ended=await s.request('/control',{id,action:'steer',text:'완료 후 개입'},409)
  assert.equal(ended.error,'talk_steer_ended')
  assert.ok(ended.reason)
  assert.equal((await s.find(id)).talkSteers,undefined)

  // Queued Talk refuses steer before it starts.
  s.hold('codex.dev')
  const {id:blocker}=await s.request('/jobs',{mode:'Codex',session:'대기세션',prompt:'app.js 코드를 수정해 줘'},202)
  await s.until(()=>s.started('codex.dev'),'선행 개발 작업 시작 대기')
  const queued=await s.post({session:'대기세션'})
  assert.equal(queued.status,'대기열')
  const beforeStart=await s.request('/control',{id:queued.id,action:'steer',text:'시작 전 개입'},409)
  assert.equal(beforeStart.error,'talk_steer_unavailable')
  assert.ok(beforeStart.reason)
  assert.equal((await s.find(queued.id)).talkSteers,undefined)
  await s.request('/queue/cancel',{id:queued.id})
  s.release('codex.dev')
  await s.settled(blocker)

  // Running critique Talk refuses steer because critique has no between-round loop.
  s.hold('codex.critique')
  s.hold('grok.critique')
  const {id:critId}=await s.post({session:'거부확인',talkStyle:'critique',prompt:'비판해 줘'})
  await s.until(async()=>(await s.find(critId)).steps.some(x=>x.talkPart===CRITIC&&x.status==='실행 중'),'비판 시작 대기')
  const critRefused=await s.request('/control',{id:critId,action:'steer',text:'비판 중 개입'},409)
  assert.equal(critRefused.error,'talk_steer_unavailable')
  assert.ok(critRefused.reason)
  assert.equal((await s.find(critId)).talkSteers,undefined)
  s.release('codex.critique')
  s.release('grok.critique')
  const critDone=await s.settled(critId)
  assert.equal(critDone.status,'완료')
  assert.equal(critDone.talkSteers,undefined)
})

test('중단 시 그때까지의 AI·사용자 발언을 보존하고 정리 호출과 세션 기억 기록을 하지 않는다',unix,async t=>{
  const s=await server(t)
  s.hold('grok.r1')
  const {id}=await s.post({session:'중단확인'})
  await s.until(()=>s.started('grok.r1'),'1라운드 Grok 시작 대기')

  const steer=await s.request('/control',{id,action:'steer',text:'2라운드에 반영할 사용자 말'},202)
  s.hold('grok.r2')
  s.release('grok.r1')
  await s.until(()=>s.started('grok.r2'),'2라운드 Grok 시작 대기')

  await s.request('/control',{id,action:'stop'})
  const stopped=await s.settled(id)
  s.release('grok.r2')

  assert.equal(stopped.status,'중단')
  assert.equal(stopped.stoppedByUser,true)
  assert.ok(!stopped.steps.some(x=>x.talkPart===SYNTHESIS))
  const completed=stopped.steps.filter(x=>x.status==='완료')
  assert.deepEqual(completed.map(x=>[x.name??x.speaker,x.round]),[
    ['Codex',1],['Grok',1],[USER_SPEAKER,2],['Codex',2]
  ])
  const userStep=completed.find(x=>x.role===USER_ROLE)
  assert.equal(userStep.text,'2라운드에 반영할 사용자 말')
  assert.equal(userStep.steerId,steer.steer.id)
  assert.equal(stopped.steps.at(-1).name,'Grok')
  assert.equal(stopped.steps.at(-1).status,'중단')

  // No round 3 or synthesis call was made.
  const calls=s.calls()
  assert.ok(!calls.some(c=>c.stage==='r3'||c.stage==='synth'))

  // Nothing recorded in session memory and no leftover empty folders.
  const mem=await s.memory('중단확인')
  assert.deepEqual(mem.turns,[])
  assert.deepEqual(mem.decisions,[])
  assert.deepEqual(mem.openIssues,[])
  assert.deepEqual(s.leftovers(),[])

  // Disk persistence matches, and further steers are refused.
  assert.deepEqual(s.saved().find(j=>j.id===id).steps.map(x=>[x.name??x.speaker,x.status]),stopped.steps.map(x=>[x.name??x.speaker,x.status]))
  assert.equal((await s.request('/control',{id,action:'steer',text:'중단 후 개입'},409)).error,'talk_steer_ended')
})

test('이 컴퓨터와 소유자 기기는 모든 토의에 개입·중단하고 원격 기기는 남의 토의에 개입하지 못한다',unix,async t=>{
  const s=await server(t)
  await s.request('/slack',{action:'save',url:HOOK,alerts:false,mode:'direct',language:'ko'})
  const remotes=[s.member.secret,s.guest.secret,await s.grant(),await s.slack(),(await s.state()).key]

  s.flag('codex.agree')
  s.flag('grok.agree')
  s.hold('grok.r1')
  const {id}=await s.post({session:'원격권한'},202,s.owner.secret)
  await s.until(()=>s.started('grok.r1'),'1라운드 Grok 시작 대기')

  for(const secret of remotes){
    for(const target of [id,'없는 작업'])await s.request('/control',{id:target,action:'steer',text:'원격 개입 시도'},403,secret)
    await s.request('/control',{id,action:'stop'},403,secret)
    assert.equal('canSteer' in await s.find(id,secret),false)
  }
  assert.equal((await s.find(id)).talkSteers,undefined)

  const fromOwner=await s.request('/control',{id,action:'steer',text:'소유자 기기 개입'},202,s.owner.secret)
  const fromLocal=await s.request('/control',{id,action:'steer',text:'로컬 PC 개입'},202)
  assert.equal(fromOwner.steer.status,'pending')
  assert.equal(fromLocal.steer.status,'pending')
  s.release('grok.r1')
  assert.equal((await s.settled(id)).status,'완료')

  // Everyone who may see the task reads the same discussion, and the page can match a message to its step.
  for(const secret of [undefined,s.owner.secret,...remotes]){
    const view=await s.find(id,secret)
    assert.deepEqual(view.talkSteers.map(x=>[x.text,x.status]),[
      ['소유자 기기 개입','applied'],
      ['로컬 PC 개입','applied']
    ])
    assert.deepEqual(view.steps.filter(x=>x.role===USER_ROLE).map(x=>[x.text,x.steerId]),view.talkSteers.map(x=>[x.text,x.id]))
    assert.match(JSON.stringify(view.steps),/CODEX-r1[\s\S]*GROK-r2/)
  }

  // Owner device can also stop a running Talk.
  s.hold('grok.r1')
  const {id:stopId}=await s.post({session:'소유자중단'},202,s.owner.secret)
  await s.until(()=>s.started('grok.r1'),'소유자 중단용 1라운드 대기')
  await s.request('/control',{id:stopId,action:'stop'},200,s.owner.secret)
  const ownerStopped=await s.settled(stopId)
  s.release('grok.r1')
  assert.equal(ownerStopped.status,'중단')
  assert.equal(ownerStopped.stoppedByUser,true)
})

test('협업자는 승인된 자기 토의에만 의견을 보태고 다른 제어는 다른 작업처럼 거절된다',unix,async t=>{
  const s=await server(t),mine=s.member.secret
  const steer=(id,expected,secret=mine,text='협업자 의견')=>s.request('/control',{id,action:'steer',text},expected,secret)
  s.hold('grok.r1')
  const {id,status}=await s.post({session:'협업자'},202,mine)
  assert.equal(status,'승인 대기')
  assert.equal((await steer(id,409)).error,'talk_steer_unavailable')
  await steer(id,403,s.other.secret)
  assert.equal((await s.find(id)).talkSteers,undefined)

  await s.request('/decision',{id,action:'approve'})
  await s.until(()=>s.started('grok.r1'),'1라운드 Grok 시작 대기')
  assert.equal((await s.find(id,mine)).canSteer,true)
  for(const secret of [s.other.secret,s.guest.secret,(await s.state()).key]){
    await steer(id,403,secret)
    assert.equal('canSteer' in await s.find(id,secret),false)
  }
  assert.equal((await steer(id,400,mine,' ')).error,'invalid_steer')
  assert.equal((await steer(id,400,mine,'가'.repeat(1501))).error,'invalid_steer')
  const {steer:sent}=await steer(id,202)
  // Everything else is decided on the host computer or an owner device.
  for(const action of ['stop','resume','apply','commit','publish','undo','port'])await s.request('/control',{id,action,prompt:''},403,mine)
  const policy=allowRemote=>s.request('/manage',{projectId:'default',id:'default',action:'policy',policy:{allowRemote}})
  s.release('grok.r1')
  const done=await s.settled(id)
  assert.equal(done.status,'완료')
  assert.deepEqual(done.steps.filter(x=>x.role===USER_ROLE).map(x=>[x.steerId,x.text,x.round]),[[sent.id,'협업자 의견',2]])
  assert.ok(s.calls().filter(c=>c.stage==='r2').every(c=>c.prompt.includes('협업자 의견')))
  assert.equal((await steer(id,409)).error,'talk_steer_ended')
  // A project closed to remote requests refuses it before looking at the Talk.
  await policy(false)
  await steer(id,403)
  assert.equal('canSteer' in await s.find(id,mine),false)
  await policy(true)

  // Development keeps its rule: its requester adds nothing to it from a remote device.
  s.hold('codex.dev')
  const dev=await s.request('/jobs',{mode:'Codex',session:'협업자 개발',prompt:'app.js 코드를 수정해 줘'},202,mine)
  await s.request('/decision',{id:dev.id,action:'approve'})
  await s.until(()=>s.started('codex.dev'),'개발 작업 시작 대기')
  await steer(dev.id,403)
  await s.request('/control',{id:dev.id,action:'stop'},403,mine)
  assert.equal('canSteer' in await s.find(dev.id,mine),false)
  s.release('codex.dev')
  assert.equal((await s.settled(dev.id)).status,'완료')
})

test('임시 키와 Slack 세션도 자기가 요청한 토의에만 의견을 보탠다',unix,async t=>{
  const s=await server(t)
  await s.request('/slack',{action:'save',url:HOOK,alerts:false,mode:'direct',language:'ko'})
  const key=await s.grant(),slack=await s.slack(),one=[key,slack],other=[slack,key]
  for(const [i,secret] of one.entries()){
    s.hold('grok.r1')
    const {id,status}=await s.post({session:'원격 '+i},202,secret)
    assert.equal(status,'실행 중')
    await s.until(()=>s.started('grok.r1'),'1라운드 Grok 시작 대기')
    await s.request('/control',{id,action:'steer',text:'내 의견'},202,secret)
    await s.request('/control',{id,action:'steer',text:'남의 의견'},403,other[i])
    s.release('grok.r1')
    const done=await s.settled(id)
    assert.deepEqual(done.steps.filter(x=>x.role===USER_ROLE).map(x=>x.text),['내 의견'])
  }
})

test('다른 모드(개발·대화)의 기존 steer 동작은 바뀌지 않는다',unix,async t=>{
  const s=await server(t)
  s.hold('codex.dev')
  const {id:devId}=await s.request('/jobs',{mode:'Codex',session:'개발회귀',prompt:'app.js 코드를 수정해 줘'},202)
  await s.until(()=>s.started('codex.dev'),'개발 작업 시작 대기')

  await s.request('/control',{id:devId,action:'steer',text:'주석도 추가해 줘'},202)
  const during=await s.find(devId)
  assert.deepEqual(during.instruction,{text:'주석도 추가해 줘'})
  assert.equal('talkSteers' in during,false)
  // Existing non-Talk rule: a second pending instruction is rejected with 400.
  await s.request('/control',{id:devId,action:'steer',text:'또 다른 지시'},400)

  s.release('codex.dev')
  const devDone=await s.settled(devId)
  assert.equal(devDone.status,'완료',JSON.stringify(devDone))
  assert.equal(devDone.round,2)
  assert.deepEqual(devDone.directives,['주석도 추가해 줘'])
  assert.equal('instruction' in devDone,false)
  const devCalls=s.calls().filter(c=>c.name==='codex'&&c.stage==='dev')
  assert.equal(devCalls.length,2)
  assert.ok(devCalls.some(c=>c.prompt.includes('주석도 추가해 줘')))

  // Running chat job still refuses steer with 409.
  await s.request('/main-chat',{name:'Codex',model:'',effort:'auto'})
  s.hold('codex.dev')
  const {id:chatId}=await s.request('/jobs',{chat:true,mode:'Auto',session:'대화회귀',prompt:'짧게 인사해 줘'},202)
  await s.until(()=>s.started('codex.dev'),'대화 시작 대기')
  await s.request('/control',{id:chatId,action:'steer',text:'추가 말'},409)
  s.release('codex.dev')
  const chatDone=await s.settled(chatId)
  assert.equal(chatDone.status,'완료')
})
