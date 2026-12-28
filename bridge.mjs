#!/usr/bin/env node
// Orca ↔ Anthias bridge. Never prints the /state access key or grant.
import {realpathSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {localLink,openBrowser,readLocalKey} from './server/remote/local-auth.js'
import {canContinue,readOnlyRequest,talkLevels} from './public/planner.js'
import {CHECK,TALK_QUOTA_REASON,talkStyles} from './server/talk/talk.js'
import {statusLabel} from './public/allocation.js'
import {excludedLine,heldLine,laneReviewLine,laneReviews} from './public/detail.js'
import {evaluateQuality} from './server/review/verify.js'
import {agents} from './providers/index.js'
import {failureGuidance} from './server/jobs/failure-guidance.js'
import {limitLabel,pauseLabel,waitText} from './server/ai/exhaustion.js'

const AI_NAMES=Object.keys(agents)
const MODES=['Discuss','Auto','Review','Parallel','Chat','Talk']
const USAGE=`사용법: node bridge.mjs <명령> [옵션]
  pull   [--url <주소>] [--session <이름>] [--json]
  sync   [--url <주소>] [--session <이름>] [--agent <이름>] [--prompt <텍스트>] [--reply <텍스트|->] [--goal <텍스트>]
         [--work <유형> --result pass|fail [--model <모델>]] (직접 한 작업의 결과를 배정 학습에 기록)
         [--decision <텍스트>]... [--issue <텍스트>]... [--resolve <#ID|텍스트>]... [--no-timeline] [--client <앱[/에이전트]>] [--json]
  ask    [--url <주소>] [--session <이름>] [--mode ${MODES.join('|')}] [--timeout <초>] [--continue [ID]]
         [--talk-style ${talkStyles.join('|')}] [--talk-level ${talkLevels.join('|')}]
         [--repair] [--recover] [--quiet-dirty] [--ignore-reserve [이름,...]] [--reserve-on-limit]
         [--client <앱[/에이전트]>] [--json] <요청...>
         --talk-style: --mode Talk 전용. opinions(기본, 여러 AI 독립 의견) 또는 critique(직전 대화 답변 적대적 검토).
         --talk-level: --mode Talk 전용. auto(기본), light, balanced, deep 중 모델·추론 수준 선택.
         --repair: 신뢰하는 프로젝트에서 npm test를 실행하고 실패 시 한 번 수정 후 재검사합니다(꼼꼼은 최대 두 번).
         --recover: 서버 재시작 시 복구 가능한 작업을 복구 대기 상태로 두고 한 번 자동 재개합니다.
         두 옵션은 기본 꺼짐이며 --continue에도 적용됩니다. 새 개발 작업은 --mode Auto, Review 또는 Parallel을 지정하세요.
         원격 연결에서는 서버가 두 옵션을 모두 무시합니다.
         --quiet-dirty: 편집 가능한 요청을 보내기 전에 원본의 미커밋 변경을 알리는 경고만 끕니다.
         --ignore-reserve: 이 작업에서만 해당 AI의 보존 한도를 무시합니다. 이름이 없으면 사용 가능한 모든 AI에 적용합니다.
         바로 뒤 인수가 AI 이름(${AI_NAMES.join(', ')})만 쉼표로 이은 목록일 때만 이름으로 읽고, 아니면 요청 내용으로 봅니다.
         --ignore-reserve=이름,... 형식은 항상 이름으로 읽습니다. 요청이 AI 이름으로 시작하면 이 형식이나 -- 로 구분하세요.
         --reserve-on-limit: AI 사용량이 소진되었을 때 거절 대신 리셋 시각에 자동 실행되도록 예약합니다.
  talk-extend <작업 ID> [--json]   이견이 남은 토의를 이어서 시작하기
  sessions           대화의 상태와 최근 작업 ID 보기
  status <작업 ID>   담당 AI, 단계, 대기 이유, 빠진 AI와 해결 방법, 미충족 수, 중단 원인과 다음 행동 보기
  wait   <작업 ID> [--timeout <초>] [--json]   작업이 끝날 때까지 기다리기
         ask와 wait의 종료 코드 3: 브리지 대기 시간(--timeout)만 초과했습니다. 서버 작업은 중단되지 않습니다.
         작업 실패, 서버의 시간 종료, 연결 오류는 종료 코드 1입니다.
  cancel <작업 ID> [--json]   대기열·한도 리셋 예약 작업 취소하기
  diff   <작업 ID> [--lane <번호>]   작업이 만든 변경과 검증 결과 보기 (--lane은 나눠 진행한 레인 하나의 패치)
  apply  <작업 ID> [--accept-unmet]   확인한 변경을 원본에 반영 (커밋하지 않음)
         --accept-unmet: 미충족 검토 항목을 직접 확인했으면 그대로 반영합니다(웹의 '그래도 반영'과 같음).
  grade  <작업 ID> --result pass|fail [--note <텍스트>] [--json]   외부에서 확인한 결과를 배정 학습에 기록 (이 PC에서만)
  open   이 PC의 브라우저를 로그인된 상태로 열기
  restart [--url <주소>] [--wait <분>] [--now] [--cancel]   진행 중인 작업이 끝나면 서버를 재시작하고, 다시 켜질 때까지 기다리기
         --wait: 작업을 기다릴 최대 시간(1~120분, 기본 30). 이 시간이 지나면 작업이 남아 있어도 재시작합니다.
         --now: 작업을 기다리지 않고 바로 재시작합니다. 실행 중인 작업은 중단됩니다.
         --cancel: 예약된 재시작을 취소합니다. --now와 함께 쓸 수 없습니다.
         이 PC나 소유자 기기에서만 사용할 수 있습니다. 종료 코드: 0 완료, 1 취소·오류, 2 잘못된 사용, 3 시간 초과
  memory [--url <주소>] [--session <이름>] [--goal <텍스트>] [--summary <텍스트>] [--clear] [--json]
프로젝트 옵션: --project <이름|ID|경로> (로컬에서는 현재 폴더로 자동 선택)
환경 변수: ANTHIAS_URL (원격 HTTPS 또는 로컬), ANTHIAS_KEY (원격 Bearer 키), ANTHIAS_PORT 또는 PORT (기본 4317), ANTHIAS_CLIENT (앱[/에이전트] 표시)`

const VALUE_FLAGS=new Set(['url','session','agent','prompt','reply','goal','decision','issue','resolve','mode','timeout','summary','work','result','model','project','lane','note','wait','talk-style','talk-level','client'])
const MULTI_FLAGS=new Set(['decision','issue','resolve'])
const LOCAL_ASK_FLAGS=['repair','recover']
const ASK_FLAGS=[...LOCAL_ASK_FLAGS,'quiet-dirty','reserve-on-limit']
const RESTART_FLAGS=['now','cancel']
const BOOL_FLAGS=new Set(['json','no-timeline','clear','help','accept-unmet',...ASK_FLAGS,...RESTART_FLAGS])
// While shutting down, the old server still answers for up to 6.5 seconds and no longer reports the reservation.
const STOPPING_MS=10000
const RETURN_MS=120000
const RUNNING=new Set(['실행 중','대기열','승인 대기','복구 대기'])
const JOB_ID=/^[a-f0-9-]{36}$/i
const LOOPBACK=new Set(['127.0.0.1','localhost','[::1]'])

const splitNames=text=>text.split(',').map(s=>s.trim()).filter(Boolean)
  .map(name=>AI_NAMES.find(known=>known.toLowerCase()===name.toLowerCase())??name)
const isNameList=text=>{
  const names=splitNames(text||'')
  return names.length>0&&names.every(name=>AI_NAMES.includes(name))
}

export function parseArgs(argv){
  const out={_:[],decision:[],issue:[],resolve:[]}
  for(let i=0;i<argv.length;i++){
    const arg=argv[i]
    if(arg==='--'){out._.push(...argv.slice(i+1));break}
    if(!arg.startsWith('--')){out._.push(arg);continue}
    let [name,value]=arg.slice(2).split(/=(.*)/s,2)
    if(name==='continue'){
      out.continue=value??(JOB_ID.test(argv[i+1]||'')?argv[++i]:true)
      continue
    }
    if(name==='ignore-reserve'){
      // Without "=", only a list made up of known AI names is taken, so the request is never swallowed.
      if(value===undefined&&isNameList(argv[i+1]))value=argv[++i]
      // An unquoted "Codex, Grok" arrives as two arguments.
      while(value?.trim().endsWith(',')&&isNameList(argv[i+1]))value+=argv[++i]
      const names=value===undefined?true:splitNames(value)
      if(names!==true&&!names.length)throw Error('--ignore-reserve= 뒤에 AI 이름을 적으세요.')
      const before=out['ignore-reserve']
      out['ignore-reserve']=names===true||before===true?true:[...new Set([...(before||[]),...names])]
      continue
    }
    if(value!==undefined&&[...ASK_FLAGS,...RESTART_FLAGS].includes(name))throw Error('--'+name+'는 값 없이 사용하세요.')
    if(BOOL_FLAGS.has(name)){out[name]=true;continue}
    if(!VALUE_FLAGS.has(name))throw Error('알 수 없는 옵션: --'+name)
    if(value===undefined){
      if(i+1>=argv.length)throw Error('값이 필요한 옵션: --'+name)
      value=argv[++i]
    }
    if(MULTI_FLAGS.has(name))out[name].push(value)
    else out[name]=value
  }
  return out
}

const filled=value=>typeof value==='string'&&value.length>0
const AGENT_NAMES={
  'claude-code':'Claude Code',claude:'Claude Code',codex:'Codex','cursor-agent':'Cursor Agent',
  cursor:'Cursor Agent',gemini:'Gemini CLI','gemini-cli':'Gemini CLI'
}

function parseClientLabel(text){
  const raw=String(text||'').trim()
  if(!raw)return null
  const slash=raw.indexOf('/')
  if(slash<0)return {app:raw,agent:''}
  return {app:raw.slice(0,slash).trim(),agent:raw.slice(slash+1).trim()}
}

function titleAgent(token){
  const key=String(token||'').trim().toLowerCase()
  if(!/^[a-z0-9][a-z0-9 .+-]{0,31}$/.test(key))return ''
  if(AGENT_NAMES[key])return AGENT_NAMES[key]
  return key.split(/[- ]+/).filter(Boolean).map(part=>part.charAt(0).toUpperCase()+part.slice(1)).join(' ')
}

function cursorCaller(env){
  if(filled(env.CURSOR_TRACE_ID)||filled(env.CURSOR_AGENT))return true
  if(env.TERM_PROGRAM!=='vscode')return false
  return Object.keys(env).some(key=>key.startsWith('CURSOR_')&&filled(env[key]))
}

// Only the two short labels leave this function. Tokens, paths and IDs stay in env.
export function detectClient(env={}){
  const override=typeof env.ANTHIAS_CLIENT==='string'?env.ANTHIAS_CLIENT.trim():''
  if(override)return parseClientLabel(override)||{app:'Terminal',agent:''}
  let app='Terminal'
  if(env.TERM_PROGRAM==='Orca'||filled(env.ORCA_APP_VERSION))app='Orca'
  else if(cursorCaller(env))app='Cursor'
  else if(env.TERM_PROGRAM==='vscode')app='VS Code'
  else if(typeof env.TERMINAL_EMULATOR==='string'&&env.TERMINAL_EMULATOR.startsWith('JetBrains'))app='JetBrains'
  else if(env.TERM_PROGRAM==='WarpTerminal')app='Warp'
  let agent=''
  if(env.CLAUDECODE==='1')agent='Claude Code'
  else if(filled(env.CODEX_SANDBOX)||filled(env.CODEX_MANAGED_BY_NPM)||filled(env.CODEX_HOME)||
    (typeof env.AI_AGENT==='string'&&env.AI_AGENT.toLowerCase().startsWith('codex')))agent='Codex'
  else if(filled(env.CURSOR_AGENT))agent='Cursor Agent'
  else if(filled(env.GEMINI_CLI))agent='Gemini CLI'
  else if(typeof env.AI_AGENT==='string'&&env.AI_AGENT.trim())agent=titleAgent(env.AI_AGENT.trim().split('_')[0])
  return {app,agent}
}

export function resolveClient(flag,env={}){
  if(typeof flag==='string'&&flag.trim())return parseClientLabel(flag)||detectClient(env)
  return detectClient(env)
}

export function clientLabel(client){
  if(!client||typeof client!=='object')return ''
  const app=typeof client.app==='string'?client.app.trim():''
  const agent=typeof client.agent==='string'?client.agent.trim():''
  return [app,agent].filter(Boolean).join(' · ')
}

export function dirtyWarning({mode,chat,prompt},sourceDirty,quiet=false){
  const count=sourceDirty?.count
  if(quiet||!Number.isSafeInteger(count)||count<=0)return ''
  if(chat||mode==='Chat'||mode==='Discuss'||mode==='Talk'||!prompt?.trim()||readOnlyRequest(prompt))return ''
  return `경고: 원본에 커밋하지 않은 변경 ${count}개가 있습니다. AI는 마지막 커밋 기준으로 작업하고, 반영 전에 정리해야 합니다.`
}

function defaultBase(){
  return process.env.ANTHIAS_URL||'http://127.0.0.1:'+(process.env.ANTHIAS_PORT||process.env.PORT||4317)
}

async function readStdin(stream){
  let text=''
  stream.setEncoding?.('utf8')
  for await(const chunk of stream)text+=chunk
  return text
}

const clip=(text,n)=>{
  const s=String(text??'').trim()
  return s.length>n?s.slice(0,n-1)+'…':s
}
// What the user added while a Talk was running. Such a step has a `speaker` and no `name`, as it is no AI's.
const isUserTurn=step=>step?.role==='user'
const USER_PART='토의에 보탠 의견'
// The check after round 1 of a Talk only decides whether to go on, so it is no answer.
const finalStep=job=>{
  const done=(job?.steps||[]).filter(s=>s.status==='완료'&&s.text&&s.role!=='계획'&&!isUserTurn(s)&&s.talkPart!==CHECK)
  return (job?.mode==='Discuss'&&done.findLast(s=>s.role==='합의'))||done.at(-1)
}
function rootPath(path){
  try{return realpathSync(path)}catch{return undefined}
}

function projectAt(projects,path,parents=false){
  const roots=new Map(projects.filter(p=>p.root).map(p=>[rootPath(p.root),p]))
  for(let folder=rootPath(path);folder;folder=dirname(folder)){
    if(roots.has(folder))return roots.get(folder)
    if(!parents||dirname(folder)===folder)break
  }
}
const lastJob=jobs=>jobs.reduce((recent,job)=>!recent||job.date>recent.date?job:recent,null)
const waitingReason=(job,now=Date.now())=>job.status==='승인 대기'?'approval':job.status==='복구 대기'?'recovery':
  job.status==='대기열'?(job.waiting==='limit'||(!job.waiting&&job.limitWait)?'limit':job.when>now?'scheduled':job.waiting||'queue'):null
const waitingLabel={approval:'승인 필요',recovery:'재시작 후 복구',scheduled:'예약 시간 대기',
  limit:'사용량 리셋 대기',session:'같은 대화의 작업',project:'프로젝트 실행 한도',server:'서버 실행 한도',queue:'순서 대기'}
const unmetCount=job=>(job.quality?.evidence?.verdicts??evaluateQuality(job).evidence.verdicts).filter(v=>v.status==='미충족').length

const waitCommand=id=>'node bridge.mjs wait '+id
const cancelCommand=id=>'node bridge.mjs cancel '+id
const knownTime=at=>Number.isFinite(at)&&at>0?at:null

function limitWaitText(info,now){
  if(!info||typeof info!=='object')return ''
  const resetAt=knownTime(info.resetAt)
  const nextCheckAt=knownTime(info.nextCheckAt)??resetAt
  return waitText({agent:info.agent||'',reason:info.reason,windows:Array.isArray(info.windows)?info.windows:[],resetAt,nextCheckAt},now)
}

function waitingTextOf(job,reason,now){
  if(reason==='limit'){
    if(typeof job.waitingText==='string'&&job.waitingText.trim())return job.waitingText.trim()
    if(job.limitWait)return limitWaitText(job.limitWait,now)
    return waitingLabel.limit
  }
  return waitingLabel[reason]||reason||''
}

function exhaustedText(data,now){
  const list=Array.isArray(data?.exhausted)?data.exhausted.filter(e=>e&&typeof e==='object'):[]
  const lines=[]
  if(list.length){
    lines.push(list.every(e=>e.reason==='reserved')?'보존 한도 때문에 요청을 시작할 수 없습니다.':'사용량이 소진되어 요청을 시작할 수 없습니다.')
    for(const item of list){
      const label=limitLabel({agent:item.agent||'',reason:item.reason,windows:Array.isArray(item.windows)?item.windows:[]})
      const resetAt=knownTime(item.resetAt)
      const when=resetAt?clockTime(resetAt,now)+' 이후 다시 사용 가능':'리셋 시각 미확인'
      lines.push(`- ${label} · ${when}`)
    }
  }else{
    const message=typeof data?.message==='string'&&data.message.trim()?data.message.trim():''
    lines.push(message||'사용량이 소진되어 요청을 시작할 수 없습니다.')
    const resetAt=knownTime(data?.resetAt)
    if(resetAt)lines.push('- 다시 쓸 수 있는 시각: '+clockTime(resetAt,now))
    else if(!message)lines.push('- 리셋 시각 미확인')
  }
  const alternatives=Array.isArray(data?.alternatives)?data.alternatives.filter(a=>typeof a==='string'&&a.trim()):[]
  lines.push(alternatives.length?'지금 쓸 수 있는 다른 AI: '+alternatives.join(', '):'지금 쓸 수 있는 다른 AI가 없습니다.')
  if(data?.reservable)lines.push('리셋 후 실행을 예약하려면 --reserve-on-limit 옵션으로 다시 요청하세요.')
  return lines.join('\n')
}

function reservedScheduleText(reserved,now){
  const resetAt=knownTime(reserved?.resetAt)
  const nextCheckAt=knownTime(reserved?.nextCheckAt)
  if(resetAt&&nextCheckAt&&nextCheckAt!==resetAt)return `${clockTime(resetAt,now)} 리셋 예정 (다음 확인 ${clockTime(nextCheckAt,now)})`
  if(resetAt)return clockTime(resetAt,now)
  if(nextCheckAt)return `리셋 시각 미확인 (첫 확인 ${clockTime(nextCheckAt,now)})`
  return '리셋 시각 미확인'
}

function reservedText(id,reserved,now){
  const detail=typeof reserved?.message==='string'&&reserved.message.trim()?reserved.message.trim():limitWaitText(reserved,now)
  const lines=[`[예약됨] 사용량 리셋 후 실행되도록 예약했습니다 · ${id}`]
  if(detail)lines.push('대기 이유 · '+detail)
  lines.push(`예약 시각 · ${reservedScheduleText(reserved,now)} · 쓸 수 있을 때까지 5분마다 다시 확인합니다.`)
  lines.push('상태 확인: node bridge.mjs status '+id)
  lines.push('완료 기다리기: '+waitCommand(id))
  lines.push('예약 취소: '+cancelCommand(id))
  return lines.join('\n')
}
const actionLabels=new Map([
  ['retry','다시 실행'],['continue','이어하기'],['raise-budget','예산 늘려 계속'],
  ['switch-agent','다른 AI로 실행'],['check-connection','연결 검사']
])

const stepModel=step=>typeof step?.model==='string'&&step.model.trim()?step.model.trim():''
const stepEffort=step=>step?.name==='Grok'?'CLI 기본값':typeof step?.effort==='string'&&step.effort.trim()?step.effort.trim():''
const stepPart=step=>typeof step?.talkPart==='string'&&step.talkPart.trim()?step.talkPart.trim():''
// Only Talk turns carry these. The steps of every other mode keep their three fields.
const talkFields=step=>{
  const model=stepModel(step),effort=stepEffort(step),talkPart=stepPart(step)
  return {...(isUserTurn(step)?{speaker:step.speaker||'사용자'}:{}),...(talkPart?{talkPart}:{}),...(model?{model}:{}),...(effort?{effort}:{})}
}
// Prints a step of jobStatus().
const stepLine=({name,role,speaker,talkPart,status,model,effort})=>{
  if(speaker)return `- ${[speaker,USER_PART,status||'-'].join(' · ')}`
  const spec=[model,effort].filter(Boolean).join(' · ')
  return `- ${[name||'-',role||'-',...(talkPart?[talkPart]:[]),status||'-'].join(' · ')}${spec?` (${spec})`:''}`
}

function retryCommand(job){
  const mode=job.chat?'Chat':job.mode
  // Keep retries on the web when ask would lose the source context or spending limits.
  if(!MODES.includes(mode)||job.continueFrom||job.attachments||job.designId||job.boardTasks)return
  if(job.tokens||job.usd||job.floor||job.ignoreReserve?.length)return
  if(mode==='Talk'){
    if(job.talkPicks)return
    if(job.talkStyle&&!talkStyles.includes(job.talkStyle))return
    if(job.talkLevel&&!talkLevels.includes(job.talkLevel))return
  }
  const args=['node bridge.mjs ask --mode',mode]
  if(mode==='Talk'){
    if(job.talkStyle&&job.talkStyle!=='opinions')args.push('--talk-style',job.talkStyle)
    if(job.talkLevel&&job.talkLevel!=='auto')args.push('--talk-level',job.talkLevel)
  }
  for(const [flag,value] of [['--project',job.projectId],['--session',job.session]]){
    if(!value)continue
    // Do not interpolate shell syntax from a project or conversation name.
    if(!/^[\p{L}\p{N} ._-]+$/u.test(value))return
    args.push(flag,'"'+value+'"')
  }
  if(job.repair)args.push('--repair')
  if(job.recover)args.push('--recover')
  return [...args,'-- "<기존 요청 내용>"'].join(' ')
}

function jobStatus(job,worker,now=Date.now()){
  const allSteps=(job.steps||[]).filter(Boolean)
  const steps=job.mode==='Talk'?allSteps:allSteps.filter(s=>s.status==='실행 중')
  if(!steps.length&&allSteps.length)steps.push(allSteps.at(-1))
  const waiting=waitingReason(job,now)
  const waitingText=waiting==='limit'?waitingTextOf(job,waiting,now):undefined
  const status={id:job.id,projectId:job.projectId,session:job.session||'기본',status:job.status,label:statusLabel(job),mode:job.mode,
    steps:steps.map(step=>({name:step.name,role:step.role,status:step.status,...(job.mode==='Talk'?talkFields(step):{})})),waiting,
    ...(waitingText?{waitingText}:{}),...(job.limitWait?{limitWait:job.limitWait}:{}),
    unmet:unmetCount(job),...(job.client&&typeof job.client==='object'?{client:{app:job.client.app||'',agent:job.client.agent||''}}:{})}
  for(const key of ['excluded','held'])if(listed(job[key]).length)status[key]=job[key]
  const lanes=laneReviews(job)
  if(lanes.length)status.lanes=lanes
  if(job.note)status.note=job.note
  if(RUNNING.has(job.status))return {...status,command:waitCommand(job.id)}
  // Older servers have no guidance. Use the shared reason fallback without granting any actions.
  const guidance=job.guidance??failureGuidance(job)
  if(!guidance)return status
  const actions=Array.isArray(guidance.actions)?guidance.actions.filter(id=>actionLabels.has(id)):[]
  const reason=guidance.reason||job.failure?.reason
  // ask --continue accepts only completed parents. It cannot resume a stopped job.
  const command=!worker&&actions.includes('retry')?retryCommand(job):undefined
  const webActions=actions.filter(id=>id!=='retry'||!command)
  return {...status,guidance:{reason,actions},command,webActions}
}

const listed=value=>Array.isArray(value)?value.filter(e=>typeof e?.name==='string'&&e.name.trim()):[]
function clockTime(at,now){
  const date=new Date(at),time=date.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  // A weekly reset can be days away, so the time alone would read as today.
  return date.toDateString()===new Date(now).toDateString()?time:`${date.getMonth()+1}월 ${date.getDate()}일 ${time}`
}
const EXCLUDED_TEXT={
  auth:()=>'인증 만료 · 설정 → AI 도구에서 연결 검사',
  exhausted:at=>'한도 소진'+(at?' · 초기화 '+at:''),
  paused:at=>'일시정지'+(at?' · 해제 '+at:''),
  denied:()=>'최근 권한 거부로 후순위',
  disabled:()=>'꺼짐 · 설정에서 켜기',
  policy:()=>'배정 정책으로 제외 · 설정에서 배정 정책 확인',
  reserve:()=>'보존 한도로 이번 작업에서 제외',
}
// One line per AI. Older tasks have only held, and newer ones repeat those AIs in excluded.
function excludedLines(job,now){
  const held=new Map(listed(job.held).map(e=>[e.name,e])),entries=new Map()
  for(const entry of [...listed(job.excluded),...[...held.keys()].map(name=>({name,reason:'reserve'}))])
    if(!entries.has(entry.name))entries.set(entry.name,entry)
  return [...entries.values()].map(entry=>{
    const {name,reason,until,detail}=entry
    if(reason===TALK_QUOTA_REASON)return '빠진 AI · '+excludedLine(entry)
    const hold=reason==='reserve'?held.get(name):undefined
    // A hold caused by this call's estimate explains itself in its own detail.
    const line=Number.isFinite(hold?.estimate)&&typeof hold.detail==='string'&&hold.detail.trim()?`${name} · ${hold.detail.trim()}`:heldLine(hold)
    if(line)return '빠진 AI · '+line
    if(['paused','exhausted'].includes(reason)){
      const pauseText=(typeof entry.message==='string'&&entry.message.trim())||pauseLabel(entry,now)
      if(pauseText)return `빠진 AI · ${name} · ${reason==='paused'?'일시정지':'한도 소진'} · ${pauseText}`
    }
    const text=Object.hasOwn(EXCLUDED_TEXT,reason)?EXCLUDED_TEXT[reason](Number.isFinite(until)?clockTime(until,now):''):detail||'이유 확인 불가'
    return `빠진 AI · ${name} · ${text}`
  })
}

const isHeld=job=>job.status==='통합 보류'
function holdText(job,hold){
  const lines=['보류 이유 · '+(job.note||'나눠 진행한 결과를 통합하지 못했습니다.')]
  for(const {file,lanes} of hold?.conflicts||[])lines.push('충돌 파일 · '+file+' ('+lanes.map(n=>'레인 '+n).join(', ')+')')
  if(!hold?.lanes?.length)return [...lines,'확인할 수 있는 레인 결과가 없습니다.'].join('\n')
  for(const {lane,title,dir,files} of hold.lanes){
    lines.push(`레인 ${lane} · ${title} · ${files?'변경 파일 '+files.length+'개':'변경 파일 확인 불가'}`)
    if(dir)lines.push('  폴더: '+dir)
    for(const file of files||[])lines.push('  - '+file)
  }
  return [...lines,'레인별 패치 보기: node bridge.mjs diff '+job.id+' --lane <번호>'].join('\n')
}

function sessionList(state,now=Date.now()){
  const groups=new Map()
  for(const job of state.jobs||[]){
    const name=job.session||'기본'
    if(!groups.has(name))groups.set(name,[])
    groups.get(name).push(job)
  }
  for(const session of Object.keys(state.sessionMemory||{}))if(!groups.has(session))groups.set(session,[])
  return [...groups].map(([session,jobs])=>{
    const result=jobs.find(job=>!job.supersededBy&&!job.applied&&!job.undone&&!job.archived&&!job.chat&&!job.synced&&
      job.mode!=='Discuss'&&job.mode!=='Talk'&&job.status==='완료'&&job.changed===true)
    const states=[]
    if(jobs.some(job=>job.status==='실행 중'))states.push('실행 중')
    if(jobs.some(job=>['대기열','복구 대기'].includes(job.status)))states.push('대기')
    if(jobs.some(job=>job.status==='승인 대기')||result&&['보완 필요','검토 필요'].includes(statusLabel(result))||
       ['실패','검증 실패'].includes(lastJob(jobs)?.status))states.push('확인 필요')
    if(result)states.push('반영 대기')
    const limitWaits=[...new Set(jobs.filter(job=>waitingReason(job,now)==='limit').map(job=>waitingTextOf(job,'limit',now)).filter(Boolean))]
    const recent=lastJob(jobs)
    const client=recent?.client&&typeof recent.client==='object'?{app:recent.client.app||'',agent:recent.client.agent||''}:undefined
    return {session,status:states[0]||recent?.status||'기록 없음',states,...(limitWaits.length?{waitingText:limitWaits.join('; ')}:{}),recentId:recent?.id??null,...(client?{client}:{})}
  })
}
const restartText=({deadline,running})=>running
  ?`재시작 예약됨 · 작업 ${running}개 끝나면 재시작(최대 ${new Date(deadline).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})})`
  :'재시작 예약됨 · 남은 작업이 없어 곧 재시작합니다.'
const compactJob=job=>({id:job.id,date:job.date,mode:job.mode,status:job.status,source:job.source||'',prompt:job.prompt,
  note:job.note||'',reply:finalStep(job)?.text||'',agents:[...new Set((job.steps||[]).map(s=>s.name).filter(Boolean))]})

export async function runBridge(argv,{fetchImpl=globalThis.fetch,baseUrl=defaultBase(),apiKey=process.env.ANTHIAS_KEY||'',stdout=process.stdout,stderr=process.stderr,
  stdin=process.stdin,sleep=ms=>new Promise(r=>setTimeout(r,ms)),pollMs=2000,now=Date.now,localKey=readLocalKey(),open=openBrowser,worker=!!process.env.ANTHIAS_WORKER,cwd=process.cwd(),env=process.env}={}){
  const print=text=>stdout.write(text.endsWith('\n')?text:text+'\n')
  const fail=(text,code=1)=>{stderr.write(text+'\n');return code}
  let args
  try{args=parseArgs(argv)}catch(e){return fail(e.message+'\n'+USAGE,2)}
  const [command,...rest]=args._
  if(!command||args.help)return command||args.help?(print(USAGE),0):fail(USAGE,2)

  if(worker&&['ask','talk-extend','apply','open'].includes(command))return fail('Anthias가 실행한 작업 안에서는 새 작업을 맡기거나 반영할 수 없습니다. 직접 처리하세요.',2)
  if(worker&&command==='restart')return fail('Anthias가 실행한 작업 안에서는 서버를 재시작할 수 없습니다. 작업이 끝난 뒤 직접 실행하세요.',2)
  if(worker&&command==='grade')return fail('Anthias가 실행한 작업은 결과를 직접 채점할 수 없습니다.',2)
  if(worker&&command==='cancel')return fail('Anthias가 실행한 작업 안에서는 대기 작업을 취소할 수 없습니다. 직접 처리하세요.',2)

  const targetUrl=args.url||baseUrl
  let origin,isLoopback=false
  try{
    const url=new URL(targetUrl)
    isLoopback=LOOPBACK.has(url.hostname)
    if(isLoopback){
      if(url.protocol!=='http:'&&url.protocol!=='https:')throw Error()
    }else if(url.protocol!=='https:')throw Error()
    if(url.username||url.password)throw Error()
    origin=url.origin
  }catch{return fail('로컬 주소(http://127.0.0.1:<포트>) 또는 외부 HTTPS 주소만 사용할 수 있습니다.',2)}
  if(!isLoopback&&!apiKey)return fail('외부 HTTPS 연결에는 ANTHIAS_KEY 환경 변수가 필요합니다.',2)

  let selected
  async function request(path,body,{method=body===undefined?'GET':'POST',signal}={}){
    const projectId=selected
    let res
    const headers=apiKey?{authorization:'Bearer '+apiKey}:isLoopback&&localKey?{authorization:'Bearer '+localKey}:{}
    if(projectId)headers['x-anthias-view']=projectId
    if(body!==undefined&&apiKey&&projectId)headers['x-anthias-project']=projectId
    try{
      res=await fetchImpl(origin+path,method==='GET'?{method,headers,signal}:{
        method,signal,body:body===undefined?undefined:JSON.stringify(body),headers:{...headers,'content-type':'application/json',origin}
      })
    }catch{throw Error('Anthias 서버에 연결할 수 없습니다 ('+origin+')')}
    let data={}
    try{data=await res.json()}catch{}
    if(res.status===401&&data.local)throw Object.assign(Error('로컬 인증 키가 맞지 않습니다. 서버를 실행한 사용자 계정에서 다시 실행하세요.'),{status:401})
    const reason=typeof data?.reason==='string'&&data.reason.trim()?data.reason.trim()
      :typeof data?.message==='string'&&data.message.trim()?data.message.trim():''
    if(!res.ok)throw Object.assign(Error(reason||'요청 실패 '+path+' ('+res.status+')'),{status:res.status,code:data?.error,data})
    return data
  }

  function selectProject(state){
    const projects=state.projects??[{id:state.projectId,name:state.project}]
    if(args.project!==undefined){
      const byId=projects.find(p=>p.id===args.project)
      if(byId)return byId.id
      const byName=projects.filter(p=>p.name===args.project)
      if(byName.length>1)throw Error('프로젝트 이름이 중복됩니다. ID 또는 경로를 지정하세요.')
      const match=byName[0]??(isLoopback?projectAt(projects,resolve(cwd,args.project)):undefined)
      if(!match)throw Error('등록된 프로젝트를 찾을 수 없습니다. ('+args.project+')')
      return match.id
    }
    if(isLoopback&&!state.remote&&projects.some(p=>p.root)){
      const match=projectAt(projects,cwd,true)
      if(match)return match.id
      // A task ID already says which project it belongs to.
      if(!idCommand)stderr.write('현재 폴더에 등록된 프로젝트가 없어 기본 프로젝트를 사용합니다. ('+state.project+')\n')
    }
    return state.projectId
  }

  async function findJob(id,state){
    let job=state.jobs?.find(j=>j.id===id)
    // An explicit --project must never be replaced by the task's own project.
    if(!job&&!state.remote&&args.project===undefined){
      let location
      try{location=await request('/jobs/project/'+id)}catch(error){if(error.status!==404)throw error}
      if(location){
        selected=location.projectId
        state=await request('/state')
        job=state.jobs?.find(j=>j.id===id)
      }
    }
    if(!job)throw Error('작업을 찾을 수 없습니다. ('+id+')')
    return job
  }

  // The merged folder of a held task may be unreadable while its lanes are still intact.
  async function heldChange(job){
    try{return await request('/diff/'+job.id)}
    catch(error){if(error.status!==409)throw error;return {}}
  }

  async function waitForJob(id,timeout,job){
    const deadline=now()+timeout*1000
    let shownWait
    for(;;){
      job??=(await request('/state')).jobs?.find(j=>j.id===id)
      if(!job)throw Error('작업을 찾을 수 없습니다. ('+id+')')
      if(!RUNNING.has(job.status))break
      const reason=waitingReason(job,now())
      const waitLine=reason==='limit'?waitingTextOf(job,reason,now()):''
      if(waitLine&&waitLine!==shownWait){
        shownWait=waitLine
        stderr.write('대기 이유 · '+waitLine+'\n')
      }
      if(now()>=deadline){
        const message=waitLine
          ?`브리지 대기 시간 초과 · ${waitLine}. 작업은 서버에서 대기 중입니다. 이어서 기다리기: ${waitCommand(id)} · 취소: ${cancelCommand(id)}`
          :'브리지 대기 시간 초과 · 작업은 서버에서 계속 실행 중입니다. 이어서 기다리기: '+waitCommand(id)
        return fail(message,3)
      }
      job=undefined
      await sleep(Math.min(pollMs,Math.max(0,deadline-now())))
    }
    if(args.json){print(JSON.stringify({...compactJob(job),steps:(job.steps||[]).map(step=>({name:step.name,role:step.role,status:step.status,model:step.model,...(job.mode==='Talk'?talkFields(step):{}),text:step.text}))},null,2))}
    else{
      const agents=[...new Set((job.steps||[]).map(s=>s.name).filter(Boolean))]
      print(`[${job.status}] ${job.mode} · ${agents.join(', ')||'-'} · ${id}`)
      if(job.note)print('참고: '+job.note)
      const final=finalStep(job)
      for(const s of job.steps||[])if(s!==final)print(`- ${isUserTurn(s)?(s.speaker||'사용자')+' '+USER_PART:s.name+' '+(stepPart(s)||s.role||'')} · ${s.status}${s.status==='완료'&&s.text?' · '+clip(s.text.replace(/\s+/g,' '),160):''}`)
      if(final)print(`\n--- ${stepPart(final)||final.role||'결과'} (${final.name}) ---\n${final.text.trim()}`)
    }
    return job.status==='완료'?0:1
  }

  async function restartServer(){
    const before=await request('/state')
    if(!before.bootId)return fail('실행 중인 서버가 재시작 예약을 지원하지 않습니다. 서버를 직접 한 번 재시작한 뒤 사용하세요.')
    let plan
    try{
      if(args.cancel){
        await request('/restart',undefined,{method:'DELETE'})
        print(before.restart?'재시작 예약을 취소했습니다.':'예약된 재시작이 없습니다.')
        return 0
      }
      ;({restart:plan}=await request('/restart',args.now?{now:true}:{wait:waitMinutes}))
    }catch(error){
      if(error.status===403)error.message+='\n이 PC나 소유자 기기에서만 서버를 재시작하거나 예약을 취소할 수 있습니다.'
      throw error
    }
    if(!plan)return fail('재시작 예약을 확인하지 못했습니다.')
    let shown
    const show=text=>{if(text!==shown)print(shown=text)}
    if(args.now)print('바로 재시작합니다.'+(plan.running?` 남은 작업 ${plan.running}개를 기다리지 않습니다.`:''))
    else{
      show(restartText(plan))
      if(plan.running)print('취소하려면: node bridge.mjs restart --cancel')
    }
    // Count from this computer's clock, which may differ from the server's.
    let deadline=plan.deadline,limit=now()+deadline-plan.scheduledAt+RETURN_MS,missing
    for(;;){
      await sleep(pollMs)
      let state
      try{state=await request('/state',undefined,{signal:AbortSignal.timeout(10000)})}
      catch(error){if([401,403].includes(error.status))throw error}
      if(!state?.bootId)show('서버 연결이 끊겼습니다. 다시 켜질 때까지 기다립니다.')
      else if(state.bootId!==before.bootId){print('재시작 완료 · 서버가 다시 응답합니다.');return 0}
      else if(state.restart){
        missing=undefined
        if(state.restart.deadline!==deadline){
          deadline=state.restart.deadline
          limit=now()+deadline-state.restart.scheduledAt+RETURN_MS
        }
        if(!args.now)show(restartText(state.restart))
      }else{
        missing??=now()
        if(now()-missing>=STOPPING_MS)return fail('재시작 예약이 다른 곳에서 취소되었습니다. 서버는 재시작되지 않았습니다.')
      }
      if(now()>=limit)return fail('재시작 실패 · 제한 시간 안에 서버가 다시 켜진 것을 확인하지 못했습니다. 서버 상태를 직접 확인하세요.',3)
    }
  }

  const session=args.session===undefined?'기본':String(args.session).trim()
  if(!session||session.length>60)return fail('세션 이름은 1~60자여야 합니다.',2)
  const memoryPath='/sessions/memory?session='+encodeURIComponent(session)

  const idCommand=['diff','apply','status','wait','cancel','grade','talk-extend'].includes(command)
  const timeout=args.timeout===undefined?180:Number(args.timeout)
  if(idCommand&&!JOB_ID.test(rest[0]||''))return fail('작업 ID가 필요합니다.\n'+USAGE,2)
  if(args.lane!==undefined&&(command!=='diff'||!/^[1-9]\d{0,2}$/.test(args.lane)))return fail('--lane은 diff에서 1 이상의 레인 번호와 함께 사용하세요.',2)
  if(['ask','wait'].includes(command)&&(!Number.isFinite(timeout)||timeout<=0))return fail('--timeout은 양수(초)여야 합니다.',2)
  if(args.continue!==undefined&&(command!=='ask'||args.continue!==true&&!JOB_ID.test(args.continue)))return fail('--continue는 ask에서 작업 ID와 함께 또는 단독으로 사용하세요.',2)
  if(args['ignore-reserve']!==undefined&&command!=='ask')return fail('--ignore-reserve는 ask에서만 사용할 수 있습니다.',2)
  for(const name of ASK_FLAGS)if(args[name]&&command!=='ask')return fail('--'+name+'는 ask에서만 사용할 수 있습니다.',2)
  for(const name of ['wait',...RESTART_FLAGS])if(args[name]!==undefined&&command!=='restart')return fail('--'+name+'는 restart에서만 사용할 수 있습니다.',2)
  const waitMinutes=args.wait===undefined?30:/^\d+(\.\d+)?$/.test(args.wait)?Number(args.wait):NaN
  if(command==='restart'){
    if(rest.length)return fail('restart에서 사용할 수 없는 값: '+rest.join(' ')+'\n기다릴 시간은 --wait <분>으로 지정하세요.',2)
    if(!(waitMinutes>=1&&waitMinutes<=120))return fail('--wait는 1~120 사이의 분이어야 합니다.',2)
    if(args.now&&args.cancel)return fail('--now와 --cancel은 함께 사용할 수 없습니다.',2)
  }
  if(command==='grade'){
    if(!isLoopback)return fail('grade는 이 PC의 로컬 주소에서만 사용할 수 있습니다.',2)
    if(!['pass','fail'].includes(args.result))return fail('--result는 pass 또는 fail이어야 합니다.',2)
  }
  if(!['pull','sync','diff','apply','status','wait','cancel','grade','talk-extend','sessions','ask','memory','open','restart'].includes(command))return fail('알 수 없는 명령: '+command+'\n'+USAGE,2)
  const prompt=rest.join(' ').trim()
  const mode=args.mode||(args.continue?'Auto':'Discuss')
  if(command==='ask'&&!MODES.includes(mode))return fail('--mode는 '+MODES.join('|')+' 중 하나여야 합니다.',2)
  if(args['talk-style']!==undefined){
    if(command!=='ask'||mode!=='Talk')return fail('--talk-style은 ask --mode Talk에서만 사용할 수 있습니다.',2)
    if(!talkStyles.includes(args['talk-style']))return fail('--talk-style은 '+talkStyles.join('|')+' 중 하나여야 합니다.',2)
  }
  if(args['talk-level']!==undefined){
    if(command!=='ask'||mode!=='Talk')return fail('--talk-level은 ask --mode Talk에서만 사용할 수 있습니다.',2)
    if(!talkLevels.includes(args['talk-level']))return fail('--talk-level은 '+talkLevels.join('|')+' 중 하나여야 합니다.',2)
  }
  if(command==='ask'){
    if(!prompt)return fail('요청 내용이 필요합니다.\n'+USAGE,2)
    if(args.continue&&['Chat','Discuss','Talk'].includes(mode))return fail('--continue는 개발 작업에서 사용하세요.',2)
  }

  try{
    if(command==='open'){
      if(!isLoopback)return fail('이 PC의 주소만 열 수 있습니다.',2)
      open(await localLink(origin,localKey,fetchImpl))
      print('브라우저를 열었습니다.')
      return 0
    }

    if(command==='restart')return await restartServer()

    const initial=await request('/state')
    selected=selectProject(initial)
    const state=selected===initial.projectId?initial:await request('/state')

    if(command==='sessions'){
      const sessions=sessionList(state,now())
      if(args.json)print(JSON.stringify(sessions,null,2))
      else if(!sessions.length)print('저장된 대화가 없습니다.')
      else for(const item of sessions)print([item.session,item.states.join(' / ')||item.status,item.waitingText,clientLabel(item.client),item.recentId||'-'].filter(Boolean).join(' · '))
      return 0
    }
    if(command==='pull'){
      const memory=await request(memoryPath)
      const messages=(state.jobs||[]).filter(j=>j.projectId===state.projectId&&j.session===session).slice(0,5).reverse().map(compactJob)
      if(args.json){print(JSON.stringify({project:state.project,projectId:state.projectId,session,memory,messages},null,2));return 0}
      print(memory.markdown||'[세션 장기 기억] (비어 있음)')
      if(messages.length){
        print('\n## 최근 메시지 ('+session+')')
        for(const m of messages){
          const who=m.agents.join('+')||m.mode
          print(`- [${new Date(m.date).toLocaleString()}] ${who} · ${m.status}\n  Q: ${clip(m.prompt,300)}\n  A: ${clip(m.reply,600)||'(응답 없음)'}`)
        }
      }
      return 0
    }

    if(command==='sync'){
      let reply=args.reply
      if(reply==='-')reply=await readStdin(stdin)
      const client=resolveClient(args.client,env)
      const body={action:'sync',session,addToTimeline:!args['no-timeline'],client:{app:client.app||'',agent:client.agent||''}}
      if(args.agent!==undefined)body.agent=args.agent
      if(args.prompt!==undefined)body.prompt=args.prompt
      if(reply!==undefined)body.reply=reply
      if(args.goal!==undefined)body.goal=args.goal
      for(const key of ['work','result','model'])if(args[key]!==undefined)body[key]=args[key]
      if(args.decision.length)body.decisions=args.decision
      if(args.issue.length)body.openIssues=args.issue
      if(args.resolve.length)body.resolved=args.resolve
      if(!String(body.reply||'').trim()&&!args.decision.length&&!args.issue.length&&!args.resolve.length)return fail('--reply, --decision, --issue, --resolve 중 하나가 필요합니다.',2)
      const result=await request('/sessions/memory',body)
      if(args.json){print(JSON.stringify(result,null,2));return 0}
      const e=result.entry||{}
      print(`동기화 완료 · 세션 ${session} · 결정 ${e.decisions?.length||0} · 쟁점 ${e.openIssues?.length||0} · 기록 ${e.turns?.length||0}`)
      return 0
    }

    if(idCommand){
      const id=rest[0]
      if(command==='talk-extend'){
        const created=await request('/talk/extend',{jobId:id})
        if(args.json)print(JSON.stringify(created))
        else print('연장 논의 · '+created.id+' · '+created.status)
        return 0
      }
      if(command==='grade'){
        // The server looks through every project. An explicit --project must still match the task.
        if(args.project!==undefined)await findJob(id,state)
        const result=await request('/jobs/'+id+'/grade',{result:args.result,source:'bridge',note:args.note||''})
        if(args.json)print(JSON.stringify(result,null,2))
        else print(`채점을 기록했습니다 · ${args.result==='pass'?'통과':'실패'} · ${id}`)
        return 0
      }
      if(command==='cancel'){
        if(args.project!==undefined)await findJob(id,state)
        else if(!state.jobs?.some(j=>j.id===id)&&!state.remote){
          let location
          try{location=await request('/jobs/project/'+id)}catch(error){if(error.status!==404)throw error}
          if(location)selected=location.projectId
        }
        try{await request('/queue/cancel',{id})}
        catch(error){
          if(error.status===404)return fail('취소할 수 있는 대기 작업이 아닙니다. ('+id+')')
          if(error.status===403)return fail('대기 작업은 이 PC나 소유자 기기에서만 취소할 수 있습니다.')
          throw error
        }
        if(args.json)print(JSON.stringify({id,status:'취소됨'},null,2))
        else print('대기 작업을 취소했습니다 · '+id)
        return 0
      }
      const job=await findJob(id,state)
      if(command==='wait')return await waitForJob(id,timeout,job)
      if(command==='status'){
        const at=now()
        const status=jobStatus(job,worker,at)
        const hold=isHeld(job)?job.hold??(await heldChange(job)).hold:undefined
        if(args.json)print(JSON.stringify(isHeld(job)?{...status,note:job.note||'',hold}:status,null,2))
        else{
          print(`[${status.label}] ${status.session} · ${status.mode||'-'} · ${id} · 미충족 ${status.unmet}건`)
          if(clientLabel(status.client))print('요청한 곳 · '+clientLabel(status.client))
          for(const step of status.steps)print(stepLine(step))
          for(const row of status.lanes||[])print(laneReviewLine(row))
          if(status.waiting)print('대기 이유 · '+waitingTextOf(job,status.waiting,at))
          for(const line of excludedLines(job,at))print(line)
          // Guidance and held tasks already explain themselves below.
          if(status.note&&!status.guidance&&!isHeld(job))print('참고: '+status.note)
          if(status.guidance?.reason)print('원인 · '+status.guidance.reason)
          if(status.command)print((status.guidance?'다시 실행 예시':'이어서 기다리기')+': '+status.command)
          if(job.status==='대기열'&&status.waiting==='limit')print('예약 취소: '+cancelCommand(id))
          if(status.webActions?.length)print('웹 화면에서 할 수 있는 일 · '+status.webActions.map(id=>actionLabels.get(id)).join(', '))
          if(isHeld(job))print(holdText(job,hold))
        }
        return 0
      }
      if(command==='diff'&&args.lane!==undefined){
        const {diff}=await request('/diff/'+id+'/lane/'+args.lane)
        if(args.json)print(JSON.stringify({id,lane:Number(args.lane),diff},null,2))
        else print(diff||'이 레인에서 변경된 파일이 없습니다.')
        return 0
      }
      if(command==='diff'&&isHeld(job)){
        const change=await heldChange(job),hold=job.hold??change.hold
        if(args.json){print(JSON.stringify({id,status:job.status,note:job.note||'',hold,diff:change.diff||''},null,2));return 0}
        print(`[${job.status}] ${id}`)
        print(holdText(job,hold))
        if(change.diff)print('\n--- 보류 전에 통합된 변경 ---\n'+change.diff)
        return 0
      }
      const change=await request('/diff/'+id)
      if(command==='diff'){
        const open=change.unmet??(job.quality?.evidence?.verdicts||[]).filter(v=>v.status==='미충족')
        const validation=change.validation??job.validation
        if(args.json){print(JSON.stringify({id,status:job.status,validation,open,hash:change.hash,diff:change.diff,source:change.source},null,2));return 0}
        print(`[${job.status}] 검증 ${!validation?'없음':!validation.ok?'실패':validation.unverified?'미검증':'통과'} · 미충족 ${open.length}건${job.applied?' · 반영됨':''}`)
        for(const v of open)print('- [미충족] '+(v.item||v.reason))
        print(change.diff||'변경된 파일이 없습니다.')
        return 0
      }
      await request('/control',{action:'apply',id,hash:change.hash,...(args['accept-unmet']?{acceptUnmet:true}:{})})
      print('원본에 반영했습니다(커밋 안 함) · '+id)
      return 0
    }

    if(command==='ask'){
      const client=resolveClient(args.client,env)
      const body={prompt,session,projectId:state.projectId,requestId:randomUUID(),source:'orca',
        client:{app:client.app||'',agent:client.agent||''},
        ...(mode==='Chat'?{chat:true}:{mode}),
        ...(mode==='Talk'?{talkStyle:args['talk-style']??'opinions',talkLevel:args['talk-level']??'auto'}:{})}
      if(args.continue){
        const target={projectId:state.projectId,session,remote:state.remote}
        const candidates=(state.jobs||[]).filter(job=>canContinue(job,target)&&job.steps?.some(s=>s.role==='개발'&&s.status==='완료'))
        let parent
        if(args.continue===true){
          for(const candidate of candidates.filter(job=>!job.supersededBy).sort((a,b)=>(b.date??0)-(a.date??0))){
            if(state.remote){
              if(!candidate.changed)continue
            }else{
              try{if(!(await request('/diff/'+candidate.id)).diff)continue}
              catch(error){if(error.status===409)continue;throw error}
            }
            parent=candidate
            break
          }
        }else parent=candidates.find(job=>job.id===args.continue)
        if(!parent)return fail('이 대화에서 이어갈 수 있는 완료된 작업이 없습니다.')
        body.continueFrom=parent.id
      }
      for(const name of LOCAL_ASK_FLAGS){
        if(!args[name])continue
        if(state.remote)stderr.write('경고: 원격 연결에서는 서버가 --'+name+' 옵션을 무시합니다. 이 옵션 없이 요청합니다.\n')
        else body[name]=true
      }
      const ignored=args['ignore-reserve']===true?state.available||[]:args['ignore-reserve']
      if(ignored){
        if(!ignored.length)return fail('보존 한도를 무시할 수 있는 AI가 없습니다. 사용 가능한 AI가 있는지 확인하세요.')
        body.ignoreReserve=ignored
      }
      if(args['reserve-on-limit'])body.reserveOnLimit=true
      const warning=dirtyWarning(body,state.sourceDirty,args['quiet-dirty'])
      if(warning)stderr.write(warning+'\n')
      let created
      try{created=await request('/jobs',body)}
      catch(error){
        if(error.code==='exhausted')return fail(exhaustedText(error.data,now()))
        const unknown=error.code==='invalid_ignore_reserve'?ignored?.filter(name=>!state.available?.includes(name)):[]
        if(!unknown?.length)throw error
        return fail('--ignore-reserve에 사용할 수 없는 AI 이름이 있습니다: '+unknown.join(', ')+'\n사용 가능한 AI: '+(state.available?.join(', ')||'없음'))
      }
      const {id,reserved}=created
      if(!id)return fail('작업 ID를 받지 못했습니다.')
      stderr.write('작업 ID: '+id+'\n')
      if(ignored)stderr.write('이 작업에서만 보존 한도 무시: '+ignored.join(', ')+'\n')
      if(reserved&&typeof reserved==='object'){
        if(args.json)print(JSON.stringify({id,status:created.status||'대기열',reserved},null,2))
        else print(reservedText(id,reserved,now()))
        return 0
      }
      return await waitForJob(id,timeout)
    }

    if(command==='memory'){
      if(args.clear){
        const result=await request('/sessions/memory',{action:'clear',session})
        if(args.json)print(JSON.stringify(result,null,2))
        else print('세션 기억을 지웠습니다 · '+session)
        return 0
      }
      if(args.goal!==undefined||args.summary!==undefined){
        const body={action:'save',session}
        if(args.goal!==undefined)body.goal=args.goal
        if(args.summary!==undefined)body.summary=args.summary
        const result=await request('/sessions/memory',body)
        if(args.json)print(JSON.stringify(result,null,2))
        else print('세션 기억을 저장했습니다 · '+session)
        return 0
      }
      const memory=await request(memoryPath)
      if(args.json)print(JSON.stringify(memory,null,2))
      else print(memory.markdown||'[세션 장기 기억] (비어 있음)')
      return 0
    }
  }catch(e){return fail(e.message)}
}

function invokedDirectly(){
  try{return !!process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href}catch{return false}
}
if(invokedDirectly())process.exitCode=await runBridge(process.argv.slice(2))
