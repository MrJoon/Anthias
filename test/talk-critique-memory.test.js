import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {git} from '../server/projects/workspace.js'
import {AgentHealth} from '../server/jobs/runner.js'
import {createSessionMemory,extract} from '../server/memory/session-memory.js'
import {
  CRITIC,
  REVISER,
  SOLO_NOTE,
  SYNTHESIS,
  TALK_ROLE,
  critiqueTarget,
  runTalk,
  talkBlock,
  talkConsensus,
  talkSummary,
  targetInfo
} from '../server/talk/talk.js'

const scope={projectId:'p1',session:'s1'}
const chatJob=(id,agent,finished,extra={})=>({
  id,projectId:'p1',session:'s1',chat:true,mode:agent,status:'완료',finished,
  prompt:`대화 질문 ${id}`,
  steps:[{name:agent,role:'대화',status:'완료',text:`대화 답변 ${id}`}],
  ...extra
})
const talkJob=(id,synthesizer,finished,synthesisText='## 합의\n- 합의안\n## 남은 이견\n없음\n## 각자 최종 입장\n- Codex: 동의',extra={})=>({
  id,projectId:'p1',session:'s1',chat:false,mode:'Talk',talkStyle:'opinions',status:'완료',finished,
  prompt:`토의 주제 ${id}`,
  steps:[
    {name:'Codex',role:TALK_ROLE,round:1,status:'완료',text:'Codex 1차'},
    {name:'Grok',role:TALK_ROLE,round:1,status:'완료',text:'Grok 1차'},
    ...(synthesisText===null?[]:[{name:synthesizer,role:TALK_ROLE,talkPart:SYNTHESIS,status:'완료',text:synthesisText}])
  ],
  ...extra
})
const workJob=(id,agent,finished,extra={})=>({
  id,projectId:'p1',session:'s1',chat:false,mode:'Auto',status:'완료',finished,
  prompt:`작업 요청 ${id}`,
  steps:[{name:agent,role:'개발',status:'완료',text:`작업 결과 ${id}`}],
  ...extra
})

test('critique 대상 우선순위는 chat 답변 > Talk 합의 > 작업 최종 답변이며 같은 단계에서는 직전 완료를 고른다',()=>{
  const oldJob=workJob('j-old','Grok',100)
  const newJob=workJob('j-new','Codex',300)
  const oldTalk=talkJob('t-old','Codex',50)
  const newTalk=talkJob('t-new','Grok',200)
  const oldChat=chatJob('c-old','Codex',10)
  const newChat=chatJob('c-new','Claude',40)

  // 1) All three tiers present: chat wins even though Talk and job finished later.
  const all=[newJob,oldJob,newTalk,oldTalk,oldChat,newChat]
  const pickChat=critiqueTarget(all,scope)
  assert.deepEqual(pickChat,{id:'c-new',agent:'Claude'})
  assert.deepEqual(targetInfo(all,pickChat),{kind:'chat',id:'c-new',title:'대화 질문 c-new'})

  // 2) No chat: Talk with synthesis wins even though job finished later.
  const noChat=[newJob,oldJob,oldTalk,newTalk]
  const pickTalk=critiqueTarget(noChat,scope)
  assert.deepEqual(pickTalk,{id:'t-new',agent:'Grok'})
  assert.deepEqual(targetInfo(noChat,pickTalk),{kind:'talk',id:'t-new',title:'토의 주제 t-new'})

  // 3) No chat and no Talk consensus: latest completed job wins.
  const jobsOnly=[oldJob,newJob]
  const pickJob=critiqueTarget(jobsOnly,scope)
  assert.deepEqual(pickJob,{id:'j-new',agent:'Codex'})
  assert.deepEqual(targetInfo(jobsOnly,pickJob),{kind:'job',id:'j-new',title:'작업 요청 j-new'})

  // 4) No eligible targets at all.
  assert.equal(critiqueTarget([],scope),undefined)
  assert.equal(targetInfo([],undefined),null)
  const blocked=talkBlock({talkStyle:'critique',talkTarget:undefined},['Codex','Grok'])
  assert.equal(blocked.error,'talk_no_answer')
  assert.ok(blocked.reason.length>0)
})

test('다른 세션·다른 프로젝트·미완료·중단·실패·원격·동기화·합의 정리 없는 Talk은 critique 대상에서 제외한다',()=>{
  const secret='sk-'+'x'.repeat(28)
  const excluded=[
    chatJob('other-session','Codex',900,{session:'other'}),
    chatJob('other-project','Codex',900,{projectId:'p2'}),
    chatJob('running-chat','Codex',900,{status:'실행 중'}),
    chatJob('stopped-chat','Codex',900,{status:'중단'}),
    chatJob('failed-chat','Codex',900,{status:'실패'}),
    chatJob('remote-chat','Codex',900,{remote:true}),
    chatJob('synced-chat','Codex',900,{synced:true}),
    chatJob('empty-chat','Codex',900,{steps:[{name:'Codex',role:'대화',status:'완료',text:'   '}]}),
    talkJob('talk-no-syn','Codex',900,null),
    talkJob('talk-blank-syn','Codex',900,'  \n '),
    talkJob('talk-failed-syn','Codex',900,null,{
      status:'검토 필요',
      steps:[
        {name:'Codex',role:TALK_ROLE,round:1,status:'완료',text:'의견'},
        {name:'Codex',role:TALK_ROLE,talkPart:SYNTHESIS,status:'실패',text:'실패'}
      ]
    }),
    {
      id:'critique-prev',projectId:'p1',session:'s1',chat:false,mode:'Talk',talkStyle:'critique',status:'완료',finished:900,
      prompt:'이전 적대적 검토',
      steps:[
        {name:'Grok',role:TALK_ROLE,talkPart:CRITIC,status:'완료',text:'비판'},
        {name:'Codex',role:TALK_ROLE,talkPart:REVISER,status:'완료',text:'수정'}
      ]
    },
    workJob('job-running','Codex',900,{status:'실행 중'}),
    workJob('job-queued','Codex',900,{status:'대기열'}),
    workJob('job-stopped','Codex',900,{status:'중단'}),
    workJob('job-failed','Codex',900,{status:'실패'}),
    workJob('job-verify-fail','Codex',900,{status:'검증 실패'}),
    workJob('job-needs-review','Codex',900,{status:'검토 필요'}),
    workJob('job-plan-only','Codex',900,{steps:[{name:'Codex',role:'계획',status:'완료',text:'계획만 있음'}]}),
    workJob('job-remote','Codex',900,{remote:true}),
    workJob('job-synced','Codex',900,{synced:true})
  ]
  assert.equal(critiqueTarget(excluded,scope),undefined)
  assert.equal(targetInfo(excluded,undefined),null)

  // Adding one completed job makes only that job selectable, and secrets in its title are masked.
  const valid=workJob('job-ok','Grok',10,{prompt:`인증 키 ${secret} 처리`})
  const picked=critiqueTarget([...excluded,valid],scope)
  assert.deepEqual(picked,{id:'job-ok',agent:'Grok'})
  const info=targetInfo([...excluded,valid],picked)
  assert.equal(info.kind,'job')
  assert.equal(info.id,'job-ok')
  assert.doesNotMatch(info.title,/sk-/)
  assert.match(info.title,/\[비공개\]/)
})

test('원격 요청의 critique는 원격 답변만, 로컬 요청은 로컬 답변만 대상으로 고른다',()=>{
  const jobs=[chatJob('local-chat','Codex',900),workJob('local-work','Codex',800),workJob('remote-work','Grok',700,{remote:true})]
  const target=remote=>critiqueTarget(jobs,{...scope,remote})?.id
  assert.equal(target(true),'remote-work')
  assert.equal(target(false),'local-chat')
  assert.equal(target(undefined),'local-chat')
  assert.equal(critiqueTarget(jobs.slice(0,2),{...scope,remote:true}),undefined)
})

test('작업 최종 답변과 Talk 합의를 critique 대상으로 실행할 때 해당 본문과 작성자를 사용한다',async()=>{
  // Review job: final answer must be the 개발/수정 step, not the 검토/재검토 step.
  const reviewed=workJob('rev1','Codex',50,{
    mode:'Review',
    steps:[
      {name:'Codex',role:'개발',status:'완료',text:'초기 개발 답'},
      {name:'Claude',role:'검토',status:'완료',text:'[미충족] 보완 필요'},
      {name:'Grok',role:'수정',status:'완료',text:'최종 수정 답'},
      {name:'Claude',role:'재검토',status:'완료',text:'[충족] 확인 완료'}
    ]
  })
  assert.deepEqual(critiqueTarget([reviewed],scope),{id:'rev1',agent:'Grok'})
  const reviewCalls=[]
  const jobFromReview={id:'cr-rev',mode:'Talk',talkStyle:'critique',talkLevel:'auto',prompt:'비판해 줘',steps:[]}
  const status1=await runTalk(jobFromReview,()=>{},['Grok','Codex'],async(name,prompt)=>{
    reviewCalls.push({name,prompt})
    return {ok:true,text:`${name} 응답`}
  },new AgentHealth(),{target:reviewed})
  assert.equal(status1,'완료')
  // Grok authored the final 수정 step, so Codex critiques and Grok revises.
  assert.deepEqual(jobFromReview.steps.map(s=>[s.name,s.talkPart]),[['Codex',CRITIC],['Grok',REVISER]])
  assert.match(reviewCalls[0].prompt,/<answer>\n최종 수정 답\n<\/answer>/)
  assert.doesNotMatch(reviewCalls[0].prompt,/확인 완료/)

  // Discuss job: final answer is the 합의 step.
  const discussed=workJob('dis1','Codex',60,{
    mode:'Discuss',
    steps:[
      {name:'Codex',role:'의견',status:'완료',text:'Codex 의견'},
      {name:'Grok',role:'의견',status:'완료',text:'Grok 의견'},
      {name:'Claude',role:'합의',status:'완료',text:'Discuss 최종 합의문'}
    ]
  })
  assert.deepEqual(critiqueTarget([discussed],scope),{id:'dis1',agent:'Claude'})

  // Talk consensus: final answer is the 합의 정리 step, not earlier round opinions.
  const talked=talkJob('tk1','Grok',70,'## 합의\n- camelCase 통일\n## 남은 이견\n없음\n## 각자 최종 입장\n- Codex: 찬성')
  assert.deepEqual(critiqueTarget([talked],scope),{id:'tk1',agent:'Grok'})
  const talkCalls=[]
  const jobFromTalk={id:'cr-talk',mode:'Talk',talkStyle:'critique',talkLevel:'auto',prompt:'합의를 검증해 줘',steps:[]}
  const status2=await runTalk(jobFromTalk,()=>{},['Grok','Codex'],async(name,prompt)=>{
    talkCalls.push({name,prompt})
    return {ok:true,text:`${name} 응답`}
  },new AgentHealth(),{target:talked})
  assert.equal(status2,'완료')
  assert.deepEqual(jobFromTalk.steps.map(s=>[s.name,s.talkPart]),[['Codex',CRITIC],['Grok',REVISER]])
  assert.match(talkCalls[0].prompt,/<answer>\n## 합의\n- camelCase 통일/)
  assert.doesNotMatch(talkCalls[0].prompt,/Codex 1차/)
})

test('talkConsensus와 talkSummary는 완료 Talk의 ## 합의 섹션만 1~2줄로 요약하고 합의 없음·중단·이견 규칙을 지킨다',t=>{
  const secret='sk-'+'z'.repeat(30)
  const doneTalk=talkJob('t1','Codex',10,[
    '## 합의',
    '- **[결정] 변수 이름은 `camelCase`로 통일한다.**',
    `- 상수는 UPPER_SNAKE_CASE를 쓰고 비밀키 ${secret}는 남기지 않는다.`,
    '- 세 번째 합의 줄은 요약에서 빠진다.',
    '',
    '## 남은 이견',
    '- [결정] 이견 속 결정 태그는 결론으로 저장되면 안 된다',
    '- [쟁점] 약어 허용 범위',
    '',
    '## 각자 최종 입장',
    '- Codex: [결정] 개별 의견 결론 금지',
    '- Grok: 동의'
  ].join('\n'))

  const lines=talkConsensus(doneTalk)
  assert.equal(lines.length,2)
  assert.equal(lines[0],'변수 이름은 camelCase로 통일한다.')
  assert.match(lines[1],/^상수는 UPPER_SNAKE_CASE를 쓰고 비밀키 \[비공개\]는 남기지 않는다\.$/)
  assert.doesNotMatch(lines.join('\n'),/세 번째|약어|개별 의견|sk-/)

  const summary=talkSummary(doneTalk)
  assert.equal(summary.split('\n').length,2)
  assert.deepEqual(extract(summary),{decisions:lines,openIssues:[],resolved:[]})

  // Persist into real session-memory store and verify decisions / openIssues / turns.
  const dir=fs.mkdtempSync(join(tmpdir(),'anthias-talk-mem-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const mem=createSessionMemory(join(dir,'memory.json'))
  const entry=mem.recordTurn({projectId:'p1',session:'s1',prompt:doneTalk.prompt,reply:summary,agents:['Codex','Grok'],mode:'Talk'})
  assert.deepEqual(entry.decisions.map(d=>d.text),lines)
  assert.deepEqual(entry.openIssues,[])
  assert.doesNotMatch(entry.turns[0].reply,/이견 속 결정|약어 허용|세 번째|sk-/)

  // No consensus ("없음", "합의 없음", "None", blank, missing section): never recorded as decisions.
  for(const text of [
    '## 합의\n없음\n## 남은 이견\n- [결정] 가짜 결정\n- [쟁점] 미해결',
    '## 합의\n- 합의된 내용이 없습니다.\n## 남은 이견\n- [결정] 다른 의견',
    '## 합의\nNone\n## 각자 최종 입장\n- Codex: A',
    '## 합의\n\n## 남은 이견\n- [결정] A안',
    '## 남은 이견\n- [결정] 합의 섹션 자체가 없음'
  ]){
    const noAgreement=talkJob('t-none','Codex',20,text)
    assert.deepEqual(talkConsensus(noAgreement),[],text)
    const fallback=talkSummary(noAgreement)
    assert.match(fallback,/^토의 의견\(합의 아님\) /)
    assert.doesNotMatch(fallback,/가짜 결정|미해결|다른 의견|합의 섹션/)
    assert.deepEqual(extract(fallback),{decisions:[],openIssues:[],resolved:[]})
  }

  // Stopped or incomplete Talk records nothing at all.
  for(const status of ['중단','검토 필요','예산 도달','실패']){
    const stopped=talkJob('t-stop','Codex',30,'## 합의\n- 합의 내용',{status})
    assert.deepEqual(talkConsensus(stopped),[])
    assert.equal(talkSummary(stopped),'')
  }
})

// Real server integration tests using the same in-memory HTTP + mock CLI pattern as talk-server.test.js.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
let handler
globalThis.fetch=async()=>new Response('ok')
http.createServer=fn=>{
  handler??=fn
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,body})=>{
  const host='127.0.0.1:4317'
  const headers={host,origin:'http://'+host,'content-type':'application/json','x-anthias-project':'default'}
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method:body?'POST':'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handler(req,{setHeader(){},writeHead(value){status=value},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
const unix={skip:process.platform==='win32',timeout:60000}

function writeJsonResponse(home,file,cli,text){
  const payload=cli==='codex'
    ?{type:'item.completed',item:{type:'agent_message',text}}
    :{type:'result',subtype:'success',is_error:false,result:text}
  fs.writeFileSync(join(home,file),JSON.stringify(payload)+'\n')
}

async function server(t,clis=['codex','grok']){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-talk-cm-')))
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
  fs.writeFileSync(join(root,'app.js'),'export const base = 1\n')
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])
  fs.mkdirSync(join(home,'calls'))

  const defaultSynthesis=[
    '## 합의',
    '- 식별자는 camelCase를 기본으로 사용한다.',
    '- 상수는 UPPER_SNAKE_CASE로 통일한다.',
    '- 세 번째 줄은 세션 기억 요약에서 제외된다.',
    '',
    '## 남은 이견',
    '- [결정] 약어 길이 제한은 아직 미정',
    '- [쟁점] 파일명 규칙은 추가 논의 필요',
    '',
    '## 각자 최종 입장',
    '- Codex: camelCase 찬성',
    '- Grok: camelCase 찬성'
  ].join('\n')
  writeJsonResponse(home,'codex.synthesis.json','codex',defaultSynthesis)
  writeJsonResponse(home,'grok.synthesis.json','grok',defaultSynthesis)
  writeJsonResponse(home,'codex.discuss.json','codex','## 합의된 결론\n[결정] Discuss 기존 합의 유지\n## 주요 이견 및 리스크\n[쟁점] Discuss 기존 쟁점\n## 추천 다음 행동\n1. 확인')
  writeJsonResponse(home,'grok.discuss.json','grok','## 합의된 결론\n[결정] Discuss 기존 합의 유지\n## 주요 이견 및 리스크\n[쟁점] Discuss 기존 쟁점\n## 추천 다음 행동\n1. 확인')

  const mockBody=(cli,defaultLine)=>`
  for last do :; done
  { echo "===${cli}"; printf '%s\\n' "$last"; } > "${home}/calls/${cli}-$$"
  [ -f "${home}/${cli}.fail" ] && exit 1
  while [ -f "${home}/${cli}.hold" ]; do sleep 0.05; done
  case "$last" in
    *"비판 담당입니다"*)
      ${cli==='codex'
        ?`echo '{"type":"item.completed","item":{"type":"agent_message","text":"CODEX-CRITIQUE 반례가 있습니다"}}'`
        :`echo '{"type":"result","subtype":"success","is_error":false,"result":"GROK-CRITIQUE 반례가 있습니다"}'`}
      exit 0
      ;;
    *"수정한 답변을 쓰세요"*)
      ${cli==='codex'
        ?`echo '{"type":"item.completed","item":{"type":"agent_message","text":"CODEX-REVISED 보완된 답변입니다"}}'`
        :`echo '{"type":"result","subtype":"success","is_error":false,"result":"GROK-REVISED 보완된 답변입니다"}'`}
      exit 0
      ;;
    *"여러 AI가 나눈 토의를 중립적으로 정리하세요"*)
      cat "${home}/${cli}.synthesis.json"
      exit 0
      ;;
    *"중립적으로 종합하세요"*)
      cat "${home}/${cli}.discuss.json"
      exit 0
      ;;
    *"읽기 전용 검토입니다"*)
      ${cli==='codex'
        ?`echo '{"type":"item.completed","item":{"type":"agent_message","text":"[충족] #1 코드 확인 완료"}}'`
        :`echo '{"type":"result","subtype":"success","is_error":false,"result":"[충족] #1 코드 확인 완료"}'`}
      exit 0
      ;;
    *"코드나 파일을 읽지 마세요"*)
      tag=''; [ -f "${home}/${cli}.agree" ] && tag=' [동의]'
      ${cli==='codex'
        ?`echo '{"type":"item.completed","item":{"type":"agent_message","text":"CODEX-OPINION [결정] 개별 의견'"$tag"'"}}'`
        :`echo '{"type":"result","subtype":"success","is_error":false,"result":"GROK-OPINION [결정] 개별 의견'"$tag"'"}'`}
      exit 0
      ;;
    *)
      case "$last" in *"파일 수정, 패키지 설치"*) ;; *) [ -f app.js ] && echo '// edit' >> app.js;; esac
      ${defaultLine}
      exit 0
      ;;
  esac`

  const quota=JSON.stringify({status:'ok',usedPercent:10,resetsAt:new Date(Date.now()+6*86400000).toISOString()})
  if(clis.includes('codex'))fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
login) echo 'Logged in using ChatGPT';;
exec) ${mockBody('codex',`echo '{"type":"item.completed","item":{"type":"agent_message","text":"CODEX-FINAL-ANSWER 완료했습니다"}}'`)};;
*) exit 1;;
esac
`,{mode:0o700})
  if(clis.includes('grok'))fs.writeFileSync(join(home,'grok'),`#!/bin/sh
case "$*" in
*"usage --json"*) echo '${quota}';;
*stream-json*) ${mockBody('grok',`echo '{"type":"result","subtype":"success","is_error":false,"result":"GROK-FINAL-ANSWER 완료했습니다"}'`)};;
*) echo OK;;
esac
`,{mode:0o700})

  const base=join(home,'.anthias',Buffer.from(root).toString('base64url'))
  fs.mkdirSync(base,{recursive:true})
  fs.writeFileSync(join(base,'jobs.json'),'[]')

  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8'}
  })
  assert.equal((await once(child,'message'))[0],'ready')

  let ipc=Promise.resolve()
  const request=(url,body,expected=200)=>ipc=ipc.then(async()=>{
    const answer=once(child,'message')
    child.send({url,body})
    const [{status,data}]=await answer
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  })
  const state=()=>request('/state')
  async function until(check,label){
    for(let i=0;i<500;i++){
      const value=await check()
      if(value)return value
      await delay(25)
    }
    assert.fail(label)
  }
  await until(async()=>(await state()).available.length===clis.length,'서버 준비 실패')
  const find=async id=>(await state()).jobs.find(j=>j.id===id)
  const settled=id=>until(async()=>{
    const job=await find(id)
    return job&&!['승인 대기','대기열','실행 중'].includes(job.status)&&job.meter?.reason!=='조회 대기'&&job
  },'작업 미완료')
  const post=(body,expected=202)=>request('/jobs',body,expected)
  const work=async body=>settled((await post(body,202)).id)
  const calls=()=>{
    const dir=join(home,'calls')
    const rows=fs.readdirSync(dir).map(f=>fs.readFileSync(join(dir,f),'utf8').split('\n')).map(([name,...prompt])=>({name:name.slice(3),prompt:prompt.join('\n')}))
    for(const f of fs.readdirSync(dir))fs.rmSync(join(dir,f))
    return rows
  }
  return {
    home,state,request,until,find,settled,post,work,calls,
    preview:(body={})=>request('/talk/preview',body),
    memory:async session=>(await request('/sessions/memory?session='+encodeURIComponent(session))).entry,
    setSynthesis:text=>{
      writeJsonResponse(home,'codex.synthesis.json','codex',text)
      writeJsonResponse(home,'grok.synthesis.json','grok',text)
    },
    flag:name=>fs.writeFileSync(join(home,name),''),
    clear:name=>fs.rmSync(join(home,name),{force:true})
  }
}

test('mainChat 미설정 서버에서도 preview와 critique가 job > talk > chat 우선순위로 일치하게 실행된다',unix,async t=>{
  const s=await server(t)
  assert.equal((await s.state()).mainChat,null)
  const CRITIQUE={mode:'Talk',talkStyle:'critique',prompt:'직전 결과를 검토해 줘'}

  // 1) Empty session: preview.target is null, critique refused with talk_no_answer.
  assert.equal((await s.preview({talkStyle:'critique',session:'메인없음'})).target,null)
  const emptyRefused=await s.post({...CRITIQUE,session:'메인없음'},409)
  assert.equal(emptyRefused.error,'talk_no_answer')
  assert.ok(emptyRefused.reason)

  // Stopped job and partial Talk without synthesis do not become critique targets.
  s.flag('grok.fail')
  const failedJob=await s.work({mode:'Grok',session:'메인없음',prompt:'실패 작업'})
  assert.notEqual(failedJob.status,'완료')
  const partialTalk=await s.work({mode:'Talk',session:'메인없음',prompt:'합의 없는 토의'})
  assert.equal(partialTalk.status,'검토 필요')
  s.clear('grok.fail')
  assert.equal((await s.preview({talkStyle:'critique',session:'메인없음'})).target,null)
  assert.equal((await s.post({...CRITIQUE,session:'메인없음'},409)).error,'talk_no_answer')

  // 2) Completed job (Priority 3) without mainChat: preview and critique both target kind='job'.
  const dev=await s.work({mode:'Grok',session:'메인없음',prompt:'app.js를 정리해 줘'})
  assert.equal(dev.status,'완료')
  const previewJob=await s.preview({talkStyle:'critique',session:'메인없음'})
  assert.deepEqual(previewJob.target,{kind:'job',id:dev.id,title:'app.js를 정리해 줘'})
  assert.deepEqual(previewJob.participants,['Codex','Grok'])
  s.calls()
  const critiqueJob=await s.work({...CRITIQUE,session:'메인없음'})
  assert.equal(critiqueJob.status,'완료',JSON.stringify(critiqueJob))
  assert.deepEqual(critiqueJob.talkTarget,{id:dev.id,agent:'Grok'})
  assert.deepEqual(critiqueJob.steps.map(x=>[x.name,x.talkPart]),[['Codex',CRITIC],['Grok',REVISER]])
  const jobCritiqueCalls=s.calls()
  assert.equal(jobCritiqueCalls.length,2)
  assert.ok(jobCritiqueCalls.every(c=>c.prompt.includes('GROK-FINAL-ANSWER')))

  // Other session still has no target.
  assert.equal((await s.preview({talkStyle:'critique',session:'다른세션'})).target,null)
  assert.equal((await s.post({...CRITIQUE,session:'다른세션'},409)).error,'talk_no_answer')

  // 3) Completed Talk with 합의 정리 (Priority 2) without mainChat: outranks the job even after another job runs.
  s.flag('codex.agree')
  s.flag('grok.agree')
  const talk=await s.work({mode:'Talk',session:'메인없음',prompt:'식별자 규칙 토의'})
  assert.equal(talk.status,'완료',JSON.stringify(talk))
  const synthAgent=talk.steps.findLast(x=>x.talkPart===SYNTHESIS).name
  await s.work({mode:'Codex',session:'메인없음',prompt:'이후 작업'})
  const previewTalk=await s.preview({talkStyle:'critique',session:'메인없음'})
  assert.deepEqual(previewTalk.target,{kind:'talk',id:talk.id,title:'식별자 규칙 토의'})
  s.calls()
  const critiqueTalk=await s.work({...CRITIQUE,session:'메인없음'})
  assert.equal(critiqueTalk.status,'완료',JSON.stringify(critiqueTalk))
  assert.deepEqual(critiqueTalk.talkTarget,{id:talk.id,agent:synthAgent})
  assert.deepEqual(critiqueTalk.steps.map(x=>x.name),previewTalk.participants)
  const talkCritiqueCalls=s.calls()
  assert.equal(talkCritiqueCalls.length,2)
  assert.ok(talkCritiqueCalls.every(c=>c.prompt.includes('식별자는 camelCase를 기본으로 사용한다.')))
  assert.equal((await s.state()).mainChat,null)

  // 4) Once mainChat is set and a chat answers (Priority 1), chat outranks Talk and job.
  await s.request('/main-chat',{name:'Codex',model:'',effort:'auto'})
  const chat=await s.work({chat:true,mode:'Auto',session:'메인없음',prompt:'대화 질문입니다'})
  assert.equal(chat.status,'완료')
  const previewChat=await s.preview({talkStyle:'critique',session:'메인없음'})
  assert.deepEqual(previewChat.target,{kind:'chat',id:chat.id,title:'대화 질문입니다'})
  const critiqueChat=await s.work({...CRITIQUE,session:'메인없음'})
  assert.equal(critiqueChat.status,'완료')
  assert.deepEqual(critiqueChat.talkTarget,{id:chat.id,agent:'Codex'})
})

test('단일 AI이고 mainChat이 없는 설치에서도 완료 작업에 대한 critique를 끝까지 실행한다',unix,async t=>{
  const s=await server(t,['codex'])
  assert.equal((await s.state()).mainChat,null)
  const dev=await s.work({mode:'Auto',session:'단독',prompt:'app.js를 고쳐 줘'})
  assert.equal(dev.status,'완료')
  const preview=await s.preview({talkStyle:'critique',session:'단독'})
  assert.deepEqual(preview.target,{kind:'job',id:dev.id,title:'app.js를 고쳐 줘'})
  assert.deepEqual(preview.participants,['Codex'])
  const critique=await s.work({mode:'Talk',talkStyle:'critique',session:'단독',prompt:'검토해 줘'})
  assert.equal(critique.status,'완료',JSON.stringify(critique))
  assert.equal(critique.note,SOLO_NOTE)
  assert.deepEqual(critique.steps.map(x=>[x.name,x.talkPart]),[['Codex',CRITIC],['Codex',REVISER]])
})

test('서버는 완료 Talk의 ## 합의만 1~2줄로 세션 기억에 기록하고 합의 없음·중단·기존 Discuss 규칙을 지킨다',unix,async t=>{
  const s=await server(t)
  s.flag('codex.agree')
  s.flag('grok.agree')

  // 1) Completed Talk with "## 합의" -> records only 1-2 consensus lines, no extra AI call.
  s.calls()
  const agreed=await s.work({mode:'Talk',session:'합의세션',prompt:'이름 규칙을 정하자'})
  assert.equal(agreed.status,'완료',JSON.stringify(agreed))
  // 2 rounds (4 calls) + 1 check after round 1 + 1 closing synthesis = 6 calls; no extra summarization AI call.
  const made=s.calls()
  assert.equal(made.length,6)
  assert.equal(made.filter(c=>c.prompt.includes('서로 토의할 필요가 있는지')).length,1)
  assert.equal(made.filter(c=>c.prompt.includes('여러 AI가 나눈 토의를 중립적으로 정리하세요')).length,1)
  const memAgreed=await s.memory('합의세션')
  assert.deepEqual(memAgreed.decisions.map(d=>d.text),[
    '식별자는 camelCase를 기본으로 사용한다.',
    '상수는 UPPER_SNAKE_CASE로 통일한다.'
  ])
  assert.deepEqual(memAgreed.openIssues,[])
  assert.equal(memAgreed.turns.length,1)
  assert.doesNotMatch(memAgreed.turns[0].reply,/세 번째|약어 길이|파일명 규칙|개별 의견/)

  // 2) Completed Talk with "## 합의\n없음" -> nothing recorded as decisions or openIssues.
  s.setSynthesis('## 합의\n없음\n\n## 남은 이견\n- [결정] 이견을 결론으로 넣으면 안 됨\n- [쟁점] 미해결 항목\n\n## 각자 최종 입장\n- Codex: A\n- Grok: B')
  const noConsensus=await s.work({mode:'Talk',session:'합의없음',prompt:'의견이 갈리는 주제'})
  assert.equal(noConsensus.status,'완료',JSON.stringify(noConsensus))
  const memNone=await s.memory('합의없음')
  assert.deepEqual(memNone.decisions,[])
  assert.deepEqual(memNone.openIssues,[])
  assert.equal(memNone.turns.length,1)
  assert.match(memNone.turns[0].reply,/^토의 의견\(합의 아님\) /)
  assert.doesNotMatch(memNone.turns[0].reply,/이견을 결론으로|미해결 항목/)

  // 3) Stopped Talk -> records nothing at all in session memory.
  s.flag('grok.hold')
  const {id:stoppedId}=await s.post({mode:'Talk',session:'중단세션',prompt:'중단될 토의'})
  await s.until(async()=>(await s.find(stoppedId)).steps.some(x=>x.name==='Codex'&&x.status==='완료'),'첫 발언 대기')
  await s.request('/control',{id:stoppedId,action:'stop'})
  const stopped=await s.settled(stoppedId)
  assert.equal(stopped.status,'중단')
  s.clear('grok.hold')
  const memStopped=await s.memory('중단세션')
  assert.deepEqual(memStopped.turns,[])
  assert.deepEqual(memStopped.decisions,[])
  assert.deepEqual(memStopped.openIssues,[])

  // 4) Existing Discuss behavior is unchanged (still records [결정] and [쟁점] from 합의 step).
  const discussJob=await s.work({mode:'Discuss',session:'토론유지',prompt:'기존 토론 확인'})
  assert.equal(discussJob.status,'완료',JSON.stringify(discussJob))
  const memDiscuss=await s.memory('토론유지')
  assert.deepEqual(memDiscuss.decisions.map(d=>d.text),['Discuss 기존 합의 유지'])
  assert.deepEqual(memDiscuss.openIssues.map(i=>i.text),['Discuss 기존 쟁점'])
})

test('토의를 끈 뒤 같은 세션의 일반 대화는 합의와 첨부 이름만 이어받고 다른 세션·중단된 토의는 섞이지 않는다',unix,async t=>{
  const s=await server(t)
  // With other chats turned off, each chat only knows itself.
  await s.request('/other-chats',{enabled:false})
  await s.request('/main-chat',{name:'Codex',model:'',effort:'auto'})
  s.flag('codex.agree')
  s.flag('grok.agree')
  s.setSynthesis('## 합의\n- 포트폴리오를 먼저 정리한다.\n- 지원 회사는 다섯 곳으로 좁힌다.\n\n## 남은 이견\n- [결정] 연봉 기준\n\n## 각자 최종 입장\n- Codex: 동의\n- Grok: 동의')
  const attach=async(name,text)=>(await s.request('/upload',{projectId:'default',staged:true,name,data:Buffer.from(text).toString('base64')},201)).id
  const chat=async(session,prompt)=>{
    s.calls()
    const job=await s.work({mode:'Auto',chat:true,session,prompt})
    assert.equal(job.status,'완료',JSON.stringify(job))
    const calls=s.calls()
    assert.equal(calls.length,1)
    return calls[0].prompt
  }
  const consensus=/포트폴리오를 먼저 정리한다[\s\S]*지원 회사는 다섯 곳으로 좁힌다|지원 회사는 다섯 곳으로 좁힌다[\s\S]*포트폴리오를 먼저 정리한다/
  const file='붙여넣은 텍스트.txt',body='PRIVATE-MATERIAL '+'긴 자료 '.repeat(3000)

  const talk=await s.work({mode:'Talk',session:'취업대화',prompt:'취업',attachments:[await attach(file,body)]})
  assert.equal(talk.status,'완료',JSON.stringify(talk))
  assert.ok(s.calls().every(c=>c.prompt.includes('PRIVATE-MATERIAL')))
  const [turn]=(await s.memory('취업대화')).turns
  assert.deepEqual([turn.mode,turn.prompt,turn.attachments],['Talk','취업',[file]])

  // The first request shares no word with the Talk; the second one only refers to it.
  for(const prompt of ['이력서 문구를 다듬어 줘','방금 토의 결론을 표로 정리해 줘']){
    const sent=await chat('취업대화',prompt)
    assert.match(sent,consensus,prompt)
    assert.ok(sent.includes('Q: 취업 (첨부: '+file+')'),prompt)
    assert.doesNotMatch(sent,/PRIVATE-MATERIAL|긴 자료|연봉 기준|개별 의견/,prompt)
    assert.doesNotMatch(sent,/\[반응:/,prompt)
  }
  assert.doesNotMatch(await chat('다른대화','이력서 문구를 다듬어 줘'),/포트폴리오|지원 회사|붙여넣은/)

  // The next Talk reads the same memory, without the material of the last one.
  const again=await s.work({mode:'Talk',session:'취업대화',prompt:'포트폴리오 순서를 정하자'})
  assert.equal(again.status,'완료',JSON.stringify(again))
  for(const {prompt} of s.calls()){
    assert.match(prompt,consensus)
    assert.doesNotMatch(prompt,/PRIVATE-MATERIAL/)
  }

  // Stopped, or finished without its closing summary: later chat is told nothing about either.
  s.flag('grok.hold')
  const {id}=await s.post({mode:'Talk',session:'멈춘대화',prompt:'중단될 주제',attachments:[await attach(file,body)]})
  await s.until(async()=>(await s.find(id)).steps.some(x=>x.name==='Codex'&&x.status==='완료'),'첫 발언 대기')
  await s.request('/control',{id,action:'stop'})
  assert.equal((await s.settled(id)).status,'중단')
  s.clear('grok.hold')
  s.setSynthesis('')
  const unfinished=await s.work({mode:'Talk',session:'멈춘대화',prompt:'정리 못 한 주제'})
  assert.equal(unfinished.status,'검토 필요',JSON.stringify(unfinished))
  assert.deepEqual((await s.memory('멈춘대화')).turns,[])
  assert.doesNotMatch(await chat('멈춘대화','방금 결론을 알려 줄래'),/합의|개별 의견|중단될 주제|정리 못 한 주제|붙여넣은/)
})
