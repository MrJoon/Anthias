import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {existsSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {ACTIONS,REASON_LIMIT,SERVER_STOPPED,cleanReason,failureGuidance,failureInfo,noticeReason} from '../server/jobs/failure-guidance.js'
import {SlackAccess} from '../server/notify/slack-access.js'
import {freePort} from './free-port.js'

const UNKNOWN='작업을 실행하는 중 오류가 발생했습니다. 자세한 내용은 서버 로그를 확인하세요.'
const step=(status,extra={})=>({name:'Codex',role:'개발',status,started:20,...extra})
const job=(status,extra={})=>({id:'a1b2c3d4-0000',mode:'Auto',prompt:'요청',status,started:10,dir:'/w/repo',baseCommit:'a'.repeat(40),steps:[],...extra})
const open={resume:true,submit:()=>true,available:['Codex','Grok'],testable:['Codex']}
const actions=(value,context=open)=>failureGuidance(value,context)?.actions

test('예외는 짧은 한국어 원인으로 바뀌고 원문 명령·영문 오류는 남지 않는다',()=>{
  const cases=[
    [Object.assign(Error("ENOSPC: no space left on device, write '/Users/alice/x'"),{code:'ENOSPC'}),'디스크 공간이 부족합니다.'],
    [Error('Command failed: git clone /Users/alice/repo\nfatal: No space left on device'),'디스크 공간이 부족합니다.'],
    [Object.assign(Error("EACCES: open '/Users/alice/x'"),{code:'EACCES'}),'파일이나 폴더에 접근할 권한이 없습니다.'],
    [Object.assign(Error('spawnSync git ENOENT'),{code:'ENOENT',syscall:'spawnSync git'}),'필요한 프로그램을 찾을 수 없습니다.'],
    [Object.assign(Error("ENOENT: open '/Users/alice/x'"),{code:'ENOENT',syscall:'open'}),'필요한 파일이나 폴더를 찾을 수 없습니다.'],
    [Object.assign(Error('spawnSync git ETIMEDOUT'),{code:'ETIMEDOUT'}),'내부 명령의 실행 시간이 초과되었습니다.'],
    [Error("Command failed: git clone /Users/alice/repo\nfatal: '/Users/alice/repo' does not exist"),'Git 작업을 처리하지 못했습니다. 저장소 상태를 확인하세요.'],
    [Error('작업 폴더의 Git 설정이 안전하지 않습니다.'),'작업 폴더의 Git 설정이 안전하지 않습니다.'],
    [TypeError("Cannot read properties of undefined (reading 'x')"),UNKNOWN],[undefined,UNKNOWN],[null,UNKNOWN],[{},UNKNOWN]
  ]
  for(const [error,reason] of cases)assert.deepEqual(failureInfo(error,5),{reason,at:5})
})

test('한국어 오류 문구에서도 스택·경로·비밀값을 지우고 길이를 제한한다',()=>{
  const secrets=[
    '/Users/alice/work/repo','~/private/x','C:\\Users\\alice\\repo','"/Users/alice/My Folder/x"','/Users/alice/My Big Folder/repo','src/private/app.js',
    'alice@example.com','sk-'+'a1B2'.repeat(6),'ghp_'+'a1B2'.repeat(6),'Bearer abc.def-ghi','password=hunter2','api_key: "two words"','토큰=비밀값하나',
    'https://user:pw@example.com/hook?token=abc','4f'.repeat(20)
  ]
  for(const secret of secrets){
    const {reason}=failureInfo(Error('작업을 준비하지 못했습니다 '+secret+' 확인하세요'))
    assert.match(reason,/^작업을 준비하지 못했습니다/,secret)
    for(const part of [secret,'alice','Folder','private','hunter2','words','비밀값하나','example','abc'])assert(!reason.includes(part),secret+' → '+reason)
  }
  const stacked=failureInfo(Error('연결을 확인하지 못했습니다\n    at run (/Users/alice/server.js:10:2)')).reason
  assert.equal(stacked,'연결을 확인하지 못했습니다')
  assert.equal(cleanReason('연결 실패 at run (server.js:10:2)'),'연결 실패')
  assert.equal(cleanReason('가'.repeat(900)).length,REASON_LIMIT)
  // A secret is removed before the cut, not shortened by it.
  assert(!cleanReason('가 '.repeat(75)+'sk-'+'a1B2'.repeat(10)).includes('sk-'))
  assert.equal(failureInfo(Error('/Users/alice/비밀/폴더')).reason,UNKNOWN)
})

test('상태별로 원인과 가능한 행동을 정해진 순서로 돌려준다',()=>{
  const base=['retry','continue','switch-agent']
  assert.deepEqual(actions(job('실패')),base)
  assert.deepEqual(actions(job('중단',{steps:[step('중단')]})),base)
  assert.deepEqual(actions(job('시간 종료',{deadline:30,steps:[step('중단')]})),base)
  assert.deepEqual(actions(job('검증 실패',{steps:[step('완료')]})),base)
  assert.deepEqual(actions(job('예산 도달',{tokens:100,steps:[step('완료')]})),['retry','raise-budget','switch-agent'])
  assert.deepEqual(actions(job('한도 도달',{steps:[step('한도 도달')]})),[...base,'check-connection'])
  assert.deepEqual(actions(job('인증 필요',{steps:[step('인증 필요'),step('완료',{name:'Grok'})]})),[...base,'check-connection'])
  // Usage already past the budget needs a new one, whatever status the job ended with.
  assert.deepEqual(actions(job('중단',{tokens:10,steps:[step('완료',{usage:{input:9,output:9}})]})),['retry','raise-budget','switch-agent'])
  for(const status of ['실패','중단','시간 종료','검증 실패','예산 도달','한도 도달','인증 필요']){
    const guide=failureGuidance(job(status),open)
    assert.deepEqual(Object.keys(guide),['reason','actions'])
    assert.match(guide.reason,/[가-힣]/)
    assert.deepEqual(guide.actions,ACTIONS.filter(id=>guide.actions.includes(id)))
  }
  for(const status of ['완료','실행 중','대기열','승인 대기','복구 대기','검토 필요','검토 미완료','통합 보류','거절','취소됨',undefined])
    assert.equal(failureGuidance(job(status),open),null,String(status))
  assert.equal(failureGuidance(null),null)
  assert.equal(failureGuidance(job('검증 실패',{synced:true}),open),null)
})

test('지금 불가능한 행동은 목록에서 빠진다',()=>{
  const stopped=extra=>job('중단',{steps:[step('실패')],...extra})
  assert.deepEqual(actions(stopped(),{}),[])
  assert(!actions(stopped(),{...open,resume:false}).includes('continue'))
  for(const extra of [{baseCommit:undefined},{dir:undefined},{chat:true},{applied:true},{parts:[{}]}])
    assert(!actions(stopped(extra)).includes('continue'),JSON.stringify(extra))
  assert(actions(stopped({parts:[{}],merged:true})).includes('continue'))
  assert.deepEqual(actions(stopped(),{...open,submit:mode=>mode==='Grok'}),['continue','switch-agent','check-connection'])
  assert(!actions(stopped(),{...open,submit:mode=>mode!=='Grok'}).includes('switch-agent'))
  assert(!actions(stopped({mode:'Grok'})).includes('switch-agent'),'이미 시도한 AI만 남음')
  for(const extra of [{chat:true},{mode:'Discuss'},{boardTasks:[{}]}])assert(!actions(stopped(extra)).includes('switch-agent'))
  assert(!actions(stopped({boardTasks:[{}]})).includes('retry'))
  // The connection test must be about the AI that failed and must be able to run.
  assert(!actions(stopped(),{...open,testable:['Grok']}).includes('check-connection'))
  assert(!actions(job('중단',{steps:[step('중단')]})).includes('check-connection'))
  assert(actions(job('중단',{mode:'Codex',note:'사용 가능한 CLI를 확인하세요.'})).includes('check-connection'))
})

test('원인은 이번 실행을 끝낸 단계에서 찾고 무관한 안내나 이전 실패를 쓰지 않는다',()=>{
  const reason=extra=>failureGuidance(job('중단',extra)).reason
  const plain=reason({})
  assert.equal(reason({steps:[step('한도 도달',{reason:'사용 한도 도달'})]}),'Codex 사용 한도 도달')
  assert.equal(reason({steps:[step('한도 도달'),step('중단',{name:'Grok'})]}),plain)
  assert.equal(reason({steps:[step('실패',{started:5})]}),plain,'이전 실행의 실패')
  assert.equal(reason({note:'독립 작업으로 나누기 어려워 순차 실행합니다.',steps:[step('중단')]}),plain)
  assert.equal(reason({note:'선택한 시안을 다시 확인하세요.'}),'선택한 시안을 다시 확인하세요.')
  assert.equal(reason({failure:{reason:'디스크 공간이 부족합니다.',at:1},steps:[step('실패')]}),'디스크 공간이 부족합니다.')
})

test('필드가 빠진 기존 저장 작업도 오류 없이 처리한다',()=>{
  for(const old of [{status:'중단'},{status:'예산 도달',tokens:5},{status:'시간 종료',steps:null},{status:'실패',steps:[null,{}]},{status:'중단',failure:'문자열'},{status:'중단',failure:{}}]){
    const guide=failureGuidance(old,open)
    assert.match(guide.reason,/[가-힣]/)
    for(const language of ['ko','en'])assert.equal(typeof noticeReason(old,language),'string')
  }
})

test('Slack 실패 알림에 원인이 붙고 영어 알림에는 한글이, 어느 쪽에도 메모 원문이 남지 않는다',async t=>{
  const dir=mkdtempSync(tmpdir()+'/anthias-failure-slack-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const hook=['https:','','hooks.slack.com','services','T1','B1','X1'].join('/')
  const alert=async(value,language)=>{
    const sent=[],slack=new SlackAccess(dir+'/'+Math.random()+'.json',async(_,text)=>sent.push(text)>0,Date.now,undefined,undefined,{systemLanguage:language})
    await slack.configure({action:'save',url:hook,alerts:false,mode:'off'})
    await slack.configure({action:'notifications',enabled:true})
    sent.length=0
    assert.equal(await slack.notify(value),true)
    return sent[0]
  }
  const crash=job('중단',{finished:30,failure:failureInfo(Object.assign(Error('x'),{code:'ENOSPC'}))})
  assert.deepEqual(await alert(crash,'ko'),{icon:'⛔',title:'작업이 중간에 멈췄어요',body:'원인: 디스크 공간이 부족합니다.',meta:'Anthias · 0초 · #a1b2c3d4'})
  assert.deepEqual(await alert(crash,'en'),{icon:'⛔',title:'Your task stopped midway',body:'Reason: The disk is full.',meta:'Anthias · 0s · #a1b2c3d4'})
  const limited=job('중단',{finished:30,steps:[step('한도 도달',{reason:'사용 한도 도달'})]})
  assert.match((await alert(limited,'ko')).body,/원인: Codex 사용 한도 도달/)
  assert.match((await alert(limited,'en')).body,/Reason: Codex usage limit reached/)
  // An in-house Korean message without a translation falls back to a general English sentence.
  const korean=await alert(job('중단',{finished:30,failure:{reason:'작업 폴더 없음',at:1}}),'en')
  assert.match(korean.body,/Reason: The job hit an unexpected error/)
  assert.doesNotMatch(JSON.stringify(korean),/[가-힣]/)
  for(const plain of [job('중단',{finished:30,note:'PRIVATE_NOTE 내용'}),job('예산 도달',{finished:30,tokens:5}),job('완료',{finished:30,failure:{reason:'남은 원인',at:1}}),{id:'old',status:'중단'}])
    assert.doesNotMatch(JSON.stringify(await alert(plain,'ko')),/원인|PRIVATE/)
})

// A real server with mock CLIs. The files codex.fail and codex.slow change what Codex does.
async function startServer(t){
  const cwd=mkdtempSync(tmpdir()+'/anthias-failure-server-')
  const git=(...args)=>execFileSync('git',args,{cwd})
  writeFileSync(cwd+'/app.js','export const value=1\n')
  git('init','-q');git('add','app.js')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','init')
  writeFileSync(cwd+'/codex',`#!/bin/sh
case "$1" in
login) echo "Logged in using ChatGPT";;
app-server) cat "${cwd}/codex.json";;
exec)
  if [ -f "${cwd}/codex.slow" ]; then sleep 30; fi
  if [ -f "${cwd}/codex.fail" ]; then echo broken >&2; exit 1; fi
  case "$*" in *workspace-write*) echo "// edit" >> app.js;; esac
  echo '{"type":"item.completed","item":{"type":"agent_message","text":"[충족] codex done"}}';;
*) exit 1;;
esac
`,{mode:0o700})
  writeFileSync(cwd+'/grok',`#!/bin/sh
case "$*" in
*"usage --json"*) cat "${cwd}/grok.json";;
*stream-json*) echo '{"type":"result","subtype":"success","is_error":false,"result":"[충족] grok done"}';;
*) echo OK;;
esac
`,{mode:0o700})
  const reset=Date.now()+6*86400000,rate={usedPercent:10,resetsAt:Math.round(reset/1000)}
  writeFileSync(cwd+'/codex.json',JSON.stringify({id:2,result:{rateLimits:{primary:rate,secondary:rate}}})+'\n')
  writeFileSync(cwd+'/grok.json',JSON.stringify({status:'ok',usedPercent:10,resetsAt:new Date(reset).toISOString()}))
  let proc,base,remoteBase
  const stop=()=>new Promise(resolve=>{
    if(!proc||proc.exitCode!==null||proc.signalCode)return resolve()
    proc.once('exit',resolve)
    proc.kill()
  })
  t.after(async()=>{await stop();rmSync(cwd,{recursive:true,force:true,maxRetries:5,retryDelay:50})})
  const request=async(path,{body,status=200,key}={})=>{
    const origin=key?remoteBase:base
    const res=await fetch(origin+path,{method:body?'POST':'GET',body:body&&JSON.stringify(body),
      headers:{origin,'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{})}})
    const data=await res.json()
    assert.equal(res.status,status,path+' '+JSON.stringify(body)+' '+JSON.stringify(data))
    return data
  }
  const until=async(check,label)=>{
    for(let i=0;i<300;i++){
      const value=await check().catch(()=>null)
      if(value)return value
      await delay(40)
    }
    assert.fail(label)
  }
  const start=async()=>{
    const port=await freePort()
    base='http://127.0.0.1:'+port;remoteBase='http://127.0.0.1:'+(port+1)
    proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{
      cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)},stdio:'ignore'})
    await until(async()=>(await request('/state')).available.length===2,'서버 준비 실패')
  }
  await start()
  const post=(path,body,status=200)=>request(path,{body,status})
  const find=async(id,key)=>(await request('/state',{key})).jobs.find(j=>j.id===id)
  const settled=id=>until(async()=>{
    const row=await find(id)
    return !['승인 대기','실행 중','대기열'].includes(row?.status)&&row?.meter?.reason!=='조회 대기'&&row
  },'작업 미완료')
  const running=id=>until(async()=>(await find(id)).steps.some(s=>s.status==='실행 중'),'작업 시작 안 됨')
  const flag=(name,on)=>on?writeFileSync(cwd+'/codex.'+name,''):rmSync(cwd+'/codex.'+name,{force:true})
  const jobsFile=()=>cwd+'/.anthias/'+Buffer.from(execFileSync('/bin/pwd',['-P'],{cwd,encoding:'utf8'}).trim()).toString('base64url')+'/jobs.json'
  return {cwd,start,stop,request,post,find,settled,running,flag,jobsFile}
}
const unix={skip:process.platform==='win32'}

test('서버: 예외 원인을 저장·응답하고 성공한 실행에는 남기지 않으며 실제로 되는 행동만 준다',unix,async t=>{
  const s=await startServer(t)
  const send=async(body,status=202)=>(await s.post('/jobs',{prompt:'app.js를 수정해 줘',mode:'Codex',...body},status)).id

  // The source repository disappears, so making the work copy throws.
  renameSync(s.cwd+'/.git',s.cwd+'/.git-away')
  const crashed=await s.settled(await send({session:'crash'}))
  assert.equal(crashed.status,'중단')
  assert.equal(crashed.failure.reason,'Git 작업을 처리하지 못했습니다. 저장소 상태를 확인하세요.')
  assert(Number.isFinite(crashed.failure.at))
  assert.equal(crashed.note,crashed.failure.reason)
  assert.deepEqual(crashed.guidance,{reason:crashed.failure.reason,actions:['retry','switch-agent']})
  assert(!JSON.stringify([crashed.failure,crashed.guidance]).includes(s.cwd))
  await s.post('/control',{id:crashed.id,action:'resume',prompt:''},409)
  renameSync(s.cwd+'/.git-away',s.cwd+'/.git')
  const again=await s.settled(await send({session:'crash'}))
  assert.equal(again.status,'완료')
  assert.equal(again.failure,undefined)
  assert.equal(again.guidance,null)

  // A failed AI call is not an exception; continuing is accepted and clears the cause.
  s.flag('fail',true)
  const failed=await s.settled(await send({session:'call'}))
  assert.deepEqual(failed.guidance,{reason:'Codex 최종 응답 누락 또는 형식 오류',actions:['retry','continue','switch-agent']})
  s.flag('fail',false)
  await s.post('/control',{id:failed.id,action:'resume',prompt:''},202)
  const continued=await s.settled(failed.id)
  assert.equal(continued.status,'완료')
  assert.equal(continued.guidance,null)

  // The mock reports no usage, so the budget stops the review step.
  const spent=await s.settled(await send({session:'budget',mode:'Review',tokens:1000}))
  assert.equal(spent.status,'예산 도달')
  assert(spent.guidance.actions.includes('raise-budget')&&!spent.guidance.actions.includes('continue'))

  // While the session is busy a new request can queue, but the old one cannot resume.
  s.flag('slow',true)
  const busy=await send({session:'budget'})
  await s.running(busy)
  const waiting=(await s.find(spent.id)).guidance.actions
  assert(waiting.includes('retry')&&!waiting.includes('raise-budget'))
  await s.post('/control',{id:spent.id,action:'resume',prompt:''},409)
  await s.post('/control',{id:busy,action:'stop'})
  const stopped=await s.settled(busy)
  assert.equal(stopped.failure,undefined,'사용자가 멈춘 작업은 예외가 아님')
  assert.equal(stopped.guidance.reason,'작업이 완료되기 전에 중단되었습니다.')

  // Restarting the server records its own cause, and continuing to success removes it.
  const cut=await send({session:'cut'})
  await s.running(cut)
  await s.stop()
  const rows=JSON.parse(readFileSync(s.jobsFile(),'utf8'))
  rows.push({prompt:'오래된 작업',mode:'Auto',status:'중단',date:1,steps:[]},{prompt:'오래된 완료',mode:'Auto',status:'완료',date:1,steps:[]})
  writeFileSync(s.jobsFile(),JSON.stringify(rows))
  s.flag('slow',false)
  await s.start()
  // The quota reading of a job cut off by shutdown never finishes, so look at the job directly.
  const interrupted=await s.find(cut)
  assert.equal(interrupted.status,'중단')
  assert.equal(interrupted.guidance.reason,SERVER_STOPPED)
  const state=await s.request('/state')
  const legacy=state.jobs.find(j=>j.prompt==='오래된 작업')
  assert.equal(legacy.failure,undefined)
  assert.deepEqual(legacy.guidance.actions,['retry','switch-agent'])
  assert.equal(state.jobs.find(j=>j.prompt==='오래된 완료').guidance,null)
  await s.post('/control',{id:cut,action:'resume',prompt:''},202)
  const recovered=await s.settled(cut)
  assert.equal(recovered.status,'완료')
  assert.equal(recovered.failure,undefined)
  assert.equal(recovered.guidance,null)
  assert(existsSync(s.jobsFile()))
})

test('서버: 원격 화면에는 그 접속 권한으로 가능한 행동만 준다',unix,async t=>{
  const s=await startServer(t)
  const {key}=await s.request('/state')
  await s.post('/grant',{action:'request'})
  const {grant}=await s.request('/state')
  s.flag('fail',true)
  const {id}=await s.post('/jobs',{prompt:'app.js를 수정해 줘',mode:'Codex',session:'r'},202)
  await s.settled(id)
  const viewer=(await s.find(id,key)).guidance
  assert.deepEqual(viewer,{reason:'Codex 최종 응답 누락 또는 형식 오류',actions:[]})
  assert.deepEqual((await s.find(id,grant.secret)).guidance.actions,['retry','switch-agent'])
  await s.request('/control',{key:grant.secret,body:{id,action:'resume',prompt:''},status:403})
})
