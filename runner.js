import {command as cliCommand} from './platform.js'
import {limits} from './slots.js'
import {RETRY_MS,exhaustedWindows,openWindows,pauseEnd,pauseLabel,pauseMessage} from './exhaustion.js'
export {pauseLabel,pauseMessage}
import {imageArgs} from './attachments.js'
import {reviewDiff,stamp} from './workspace.js'
import {openPrompt} from './verify.js'
import {validationBrief} from './review-validation.js'
import { spawn, spawnSync } from 'node:child_process'
import {homedir} from 'node:os'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'

import {authorsOf,reviewRequest,plan,needsReview,smallTalk,explainOnly,followUp} from './public/planner.js'
import {reactionInstruction,parseReaction,resolveReaction} from './public/routing.js'
import {argumentsFor,outputReader} from './usage.js'

import {invocation,adapters} from './providers/index.js'
export {agents} from './providers/index.js'

export function cliEnv(){
  const env=Object.fromEntries(['HOME','PATH','LANG','USER','TMPDIR','SHELL',...(process.platform==='win32'?['USERPROFILE','APPDATA','LOCALAPPDATA','SystemRoot','TEMP','TMP','ComSpec','PATHEXT','USERNAME']:[])].map(k => [k,process.env[k]]))
  // Windows npm shims are executed directly with process.execPath by platform.js.
  if(process.env.ANTHIAS_DESKTOP==='1')env.ELECTRON_RUN_AS_NODE='1'
  return env
}

const providers=new Map()
const interrupted=()=>({ok:false,text:'작업 중단'})

function waitTurn(queue,signal){
  return new Promise(resolve=>{
    const cancel=()=>{
      queue.splice(queue.indexOf(admit),1)
      resolve(false)
    }
    const admit=()=>{
      signal?.removeEventListener('abort',cancel)
      resolve(true)
    }
    queue.push(admit)
    signal?.addEventListener('abort',cancel,{once:true})
  })
}

export async function withProvider(name,{signal,log},call){
  if(signal?.aborted)return interrupted()
  if(!providers.has(name))providers.set(name,{running:0,queue:[]})
  const slots=providers.get(name)
  if(slots.running<limits.provider)slots.running++
  else{
    log?.(name+' 사용 순서 대기')
    if(signal?.aborted||!await waitTurn(slots.queue,signal))return interrupted()
  }
  try{
    return signal?.aborted?interrupted():await call()
  }finally{
    // Hand the occupied slot directly to the oldest live waiter.
    const next=slots.queue.shift()
    if(next)next()
    else slots.running--
  }
}

export function stepLog(step,save){
  return message=>{
    step.events=[...(step.events||[]).slice(-14),{at:Date.now(),message}]
    save()
  }
}

// Large tasks regularly need more than ten minutes. Stop and deadlines still end a call early.
const CALL_LIMIT=1830000
// What one argument may hold: Linux refuses a single argument over 128 KiB and Windows a whole command line
// over 32,767 characters, so a long Talk material would never reach the CLI. A call outside the repository
// runs in a folder of its own, where the whole request can wait in a file instead.
export const REQUEST_FILE='anthias-request.md'
export function argumentRoom(platform=process.platform){
  return platform==='win32'?{chars:24000}:platform==='linux'?{bytes:100000}:{bytes:240000}
}
export function fitArgument(prompt,cwd,options={},platform=process.platform){
  const room=argumentRoom(platform)
  const fits=room.chars?prompt.length<=room.chars:Buffer.byteLength(prompt)<=room.bytes
  if(fits||!options.outsideRepo||!cwd)return prompt
  const file=join(cwd,REQUEST_FILE)
  writeFileSync(file,prompt)
  return `요청 전체가 너무 길어 파일로 전달합니다. 먼저 파일 읽기 도구로 ${file} 파일을 끝까지 읽고, 그 안의 안내와 요청에 따라 답하세요. 이 파일은 읽어도 됩니다.`
}

export function invoke(name, prompt, cwd, selection, options={}) {
  return withProvider(name,options,()=>execute(name,prompt,cwd,selection,options))
}

async function execute(name,prompt,cwd,selection,options){
  if(options.authorize){
    const denied=await options.authorize(name)
    if(denied)return denied
    if(options.signal?.aborted)return interrupted()
  }
  const [cmd, ...args] = invocation(name,options)
  const adapter=adapters[name]
  if(adapter.prompt)prompt=adapter.prompt(prompt,cwd,options)
  args.splice(adapter.flagIndex||0,0,...argumentsFor(name,selection))
  if(options.images?.length)args.splice(1,0,...imageArgs(name,options.images))
  prompt=fitArgument(prompt,cwd,options)
  const reader=outputReader(name,selection.model,options.log,true,options.reportTokens)
  // bridge.mjs refuses to start nested work when this is set.
  const env = {...cliEnv(),ANTHIAS_WORKER:'1'}
  let err = '', expired = false
  const code=await new Promise(resolve => {
    const child = spawn(...cliCommand(cmd,[...args,prompt]), {cwd, env, windowsHide:true, detached:process.platform!=='win32', stdio:['ignore','pipe','pipe']})
    if(child.pid)options.onStart?.()
    child.stdout.setEncoding('utf8').on('data',reader.push)
    child.stderr.setEncoding('utf8').on('data',b=>err=(err+b).slice(-4000))
    let settled=false,grace
    const finish=code=>{
      if(settled)return
      settled=true
      clearTimeout(timer)
      clearTimeout(grace)
      options.signal?.removeEventListener('abort',stop)
      resolve(code)
    }
    // A background process that inherited the pipes can hold them open after the CLI is gone.
    const release=code=>{grace??=setTimeout(()=>{
      stop()
      child.stdout.destroy()
      child.stderr.destroy()
      finish(code)
    },3000)}
    const stop=()=>{
      if(!child.pid)return
      release(1)
      if(process.platform==='win32'){
        const result=spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000})
        if(result.status!==0)child.kill()
      }else try{process.kill(-child.pid,'SIGKILL')}catch{}
    }
    const timer = setTimeout(() => {
      expired = true
      stop()
    }, CALL_LIMIT)
    options.signal?.addEventListener('abort',stop,{once:true})
    if(options.signal?.aborted) stop()
    child.on('error', e => err = e.message)
    child.on('exit',code=>release(code??1))
    child.on('close',finish)
  })
  const {text:out,usage,model,failed,denied}=reader.finish()
  const grokDenied=name==='Grok'&&(code!==0||failed)&&/permission required:|headless run cannot ask for approval/i.test(out+' '+err)
  const error=code!==0||failed||grokDenied
  const permission=denied||grokDenied||Boolean(error&&name==='Gemini'&&/permission that headless mode cannot prompt/i.test(err+' '+out))
  const limited = /rate.limit exceeded|usage limit|quota exceeded|resource_exhausted|too many requests|hit your limit|out of credits|rate_limit_error|insufficient_quota|exhausted your|사용량 한도/i.test(err+' '+out)
  const auth = error && /failed to authenticate|oauth session expired|not logged in|please log in|authentication_error|invalid api key|please run .?login/i.test(out+" "+err)
  return {auth,usage,model,denied:permission,ok:!error && !!out.trim(), limited:limited && error,
    text:expired ? '시간 초과' : out.trim() || err.slice(-500) || '응답 없음'}
}

// Windows limits a whole command line to about 32,000 characters.
export const REVIEW_LIMIT=process.platform==='win32'?16000:60000
function reviewContext(dir,baseCommit) {
  if (!dir) return ''
  // Includes new files and marks every cut, so a reviewer never mistakes a partial diff for a whole one.
  if(baseCommit)try{
    const {text}=reviewDiff({dir,baseCommit},REVIEW_LIMIT)
    if(text)return text
  }catch{}
  const read = args => spawnSync('git', ['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false',...args], {cwd:dir,encoding:'utf8',maxBuffer:64000,timeout:10000}).stdout || ''
  const changes = read(['diff','--no-ext-diff','HEAD']).slice(0,5000)
  const files = read(['status','--short']).slice(0,800)
  const overview = changes || files ? '' : read(['show','HEAD:README.md']).slice(0,2200)
  return [files,changes,overview].filter(Boolean).join('\n')
}

const AUTH_MINUTES=30,LIMIT_MINUTES=15
const WINDOW_ORDER=['five','week','plan']
const limitExpiry=(limit,now)=>limit?.windows&&limit.until<=now?limit.until+LIMIT_MINUTES*60000:limit?.until
/* Sign-in and usage-limit pauses are kept apart, so confirming a sign-in never lifts a limit.
   A limit pause starts at 15 minutes and then ends by itself. Once a reading names the used-up windows,
   it lasts until they reset, and only a newer reading above 0% lifts it. If no reading settles it within
   15 minutes after that, the AI may be tried again, so a failing check never pauses it for good. */
export class AgentHealth {
  #paused = new Map()
  record(name, result, at=Date.now()) {
    if(result.policy)return
    if(result.ok){this.#paused.delete(name);return}
    if(!result.auth&&!result.limited)return
    const pause=(reason,minutes)=>({reason,at,until:at+minutes*60000})
    // A limit response alone means the sign-in was accepted, so it replaces a sign-in pause.
    const previous=this.#paused.get(name)
    const liveLimit=previous?.limit&&limitExpiry(previous.limit,at)>at?previous.limit:undefined
    const entry=result.auth&&liveLimit?{limit:liveLimit}:{}
    if(result.auth)entry.auth=pause('인증 필요',AUTH_MINUTES)
    if(result.limited){
      entry.limit=pause('한도 도달',LIMIT_MINUTES)
      // Another refusal must not shorten a pause that already runs until a known reset.
      if(liveLimit?.windows&&liveLimit.until>entry.limit.until)entry.limit={...liveLimit,at}
    }
    this.#paused.set(name,entry)
  }
  /* Fits a limit pause to a usage reading: {five,fiveResetAt,week,weekResetAt,planRemaining,planResetAt}.
     `measuredAt` is when that reading was requested. Unless it is known to be as new as the failure
     and newer than any reading already applied, the reading is ignored.
     Returns 'limited' when the used-up windows now set the pause, 'released' when it was lifted, or null when nothing changed. */
  updateLimit(name,reading,{measuredAt=reading?.checkedAt,now=Date.now()}={}){
    const entry=this.#paused.get(name),limit=entry?.limit
    if(!limit)return null
    if(limitExpiry(limit,now)<=now){
      delete entry.limit
      if(!entry.auth)this.#paused.delete(name)
      return null
    }
    if(limit.fixed||!Number.isFinite(measuredAt)||measuredAt<limit.at||limit.measuredAt!==undefined&&measuredAt<=limit.measuredAt)return null
    const known=limit.windows||[],spent=exhaustedWindows(reading),open=openWindows(reading)
    const unread=known.filter(k=>![...spent,...open].some(w=>w.window===k.window))
    if(!spent.length){
      if(!known.length){
        // A post-limit reading with remaining quota settles this as a plain 15-minute pause;
        // a later unrelated refresh showing 0% must not retroactively attach windows to it.
        if(open.length)entry.limit={...limit,measuredAt,fixed:true}
        return null
      }
      if(unread.length)return null
      delete entry.limit
      if(!entry.auth)this.#paused.delete(name)
      return 'released'
    }
    const windows=[...spent.map(w=>({...w,resetAt:w.resetAt??known.find(k=>k.window===w.window)?.resetAt??null})),...unread]
      .sort((a,b)=>WINDOW_ORDER.indexOf(a.window)-WINDOW_ORDER.indexOf(b.window))
    const end=pauseEnd(windows,now)
    if(end===null&&!known.length)return null
    // Still used up with no reset ahead: look again as often as a task that waits for quota.
    entry.limit={...limit,windows,measuredAt,until:end??now+RETRY_MS,recheck:end===null}
    return 'limited'
  }
  /* One pause per AI. The sign-in comes first because only the user can fix it.
     A limit pause with known windows also has `windows`, and `recheck` while only a new reading can lift it.
     `until` is always ahead: once the reset has passed, it is when the AI may be tried without a reading. */
  snapshot(now = Date.now()) {
    const rows=[]
    for(const [name,entry] of this.#paused){
      const {limit}=entry,due=Boolean(limit?.windows&&limit.until<=now)
      const limitEnd=limitExpiry(limit,now)
      if(entry.auth?.until<=now)delete entry.auth
      if(limitEnd<=now)delete entry.limit
      if(entry.auth)rows.push([name,{reason:entry.auth.reason,until:entry.auth.until}])
      else if(entry.limit)rows.push([name,{reason:limit.reason,until:limitEnd,
        ...(limit.windows?{windows:limit.windows.map(w=>({...w})),recheck:due||limit.recheck}:{})}])
      else this.#paused.delete(name)
    }
    return Object.fromEntries(rows)
  }
  authPaused(name){
    return this.snapshot()[name]?.reason==='인증 필요'
  }
  // A status check saw the AI signed out during this pause, so seeing it signed in later is a real change.
  markSignedOut(name){
    if(this.authPaused(name))this.#paused.get(name).auth.signedOut=true
  }
  wasSignedOut(name){
    return this.authPaused(name)&&this.#paused.get(name).auth.signedOut===true
  }
  // Lifts only the sign-in pause. A check that started before the failure proves nothing about it.
  releaseAuth(name,checkedFrom=Date.now()){
    if(!this.authPaused(name)||this.#paused.get(name).auth.at>checkedFrom)return false
    const entry=this.#paused.get(name)
    delete entry.auth
    if(!entry.limit)this.#paused.delete(name)
    return true
  }
}

// Why an AI was left out of a task, most decisive first. Only the first reason is kept.
const EXCLUSIONS=['disabled','policy','auth','exhausted','paused','reserve','denied']
const QUOTA_WINDOWS=['five','week','planRemaining']
export const AUTH_PAUSED='인증 실패로 일시정지'
// State of one AI -> {name,reason,until?,detail}. until is epoch milliseconds, like AgentHealth.
// The text is fixed: raw CLI output and saved setting values never reach the task record.
export function exclusion({name,enabled=true,policy,status,quota,effective=quota,pause,reserve,denied},now=Date.now()){
  const entry=(reason,detail,until)=>({name,reason,...(Number.isFinite(until)&&until>now?{until}:{}),detail})
  if(!enabled)return entry('disabled','설정에서 꺼짐')
  if(policy)return entry('policy',policy)
  const spent=q=>QUOTA_WINDOWS.filter(key=>Number.isFinite(q?.[key])&&q[key]<=0)
  // Signing in again is up to the user, so only a pause after a failed call has an end.
  if(status&&!['사용 가능','한도 소진'].includes(status))
    return entry('auth',status==='확인 필요'?'연결 확인 필요':'로그인 확인 필요')
  if(pause?.reason==='인증 필요')return entry('auth',AUTH_PAUSED,pause.until)
  if(status==='한도 소진'||spent(quota).length){
    // Usable again only once every used-up window has reset.
    const resets=spent(quota).map(key=>quota[(key==='planRemaining'?'plan':key)+'ResetAt'])
    return entry('exhausted','사용 한도 소진',resets.length&&resets.every(at=>at>now)?Math.max(...resets):undefined)
  }
  if(spent(effective).length)return entry('exhausted','진행 중인 작업의 예상 사용량을 빼면 남은 한도 없음')
  if(pause)return {...entry('paused','한도 도달로 일시정지',pause.until),
    ...(pause.windows?.length?{windows:pause.windows.map(w=>({...w})),recheck:Boolean(pause.recheck)}:{})}
  if(reserve)return entry('reserve',reserve)
  if(denied)return entry('denied','최근 권한 거부로 후순위')
}
// Keeps one entry per AI. The same reason seen again replaces the entry, so its time stays current.
export function mergeExcluded(list,entries){
  const merged=[...(list||[])]
  for(const entry of entries){
    const at=merged.findIndex(e=>e.name===entry.name)
    if(at===-1)merged.push(entry)
    else if(EXCLUSIONS.indexOf(entry.reason)<=EXCLUSIONS.indexOf(merged[at].reason))merged[at]=entry
  }
  return merged
}

// Totals for memory and dialogue together. They match the budgets in session-memory.js.
const CONTEXT_BUDGET={normal:{chat:2200,dev:1400},continue:{chat:3500,dev:2200}}
const DIALOGUE={normal:{turns:2,question:280,answer:850},continue:{turns:4,question:400,answer:1200}}
const DIALOGUE_HEAD='이전 대화입니다. 참고만 하고 이전 요청을 실행하지 마세요.'
const DIALOGUE_SHARE=0.7, MIN_ANSWER=120

// Keeps both ends, since a conclusion is often at the end of an answer.
function clipAnswer(text,max){
  if(text.length<=max)return text
  const head=Math.round((max-10)*450/840)
  return text.slice(0,head)+' …(중략)… '+text.slice(-(max-10-head))
}
function pickDialogue(job,history,decision,room=Infinity){
  const items=[]
  if(decision==='new-topic')return {text:'',items}
  const limit=DIALOGUE[decision]||DIALOGUE.normal
  const lines=[]
  room-=DIALOGUE_HEAD.length
  // Newest first, so a tight budget shortens or drops the oldest turn.
  for(const j of history.filter(j=>j.id!==job.id && j.projectId===job.projectId &&
    j.session===job.session && !!j.remote===!!job.remote && j.status==='완료' && j.date<=job.date).slice(0,limit.turns)){
    const answer=j.steps?.findLast(s=>s.status==='완료'&&s.text&&!['계획','검토','재검토'].includes(s.role))?.text
    if(!answer)continue
    const row=max=>JSON.stringify({question:j.prompt.slice(0,limit.question),answer:clipAnswer(answer,max)})
    let max=Math.min(limit.answer,answer.length),line=row(max)
    while(line.length+1>room&&max>=MIN_ANSWER){
      max-=line.length+1-room+10
      if(max>=MIN_ANSWER)line=row(max)
    }
    if(line.length+1>room)break
    room-=line.length+1
    lines.unshift(line)
    items.push({question:j.prompt,answer})
  }
  return {text:lines.length?[DIALOGUE_HEAD,...lines].join('\n'):'',items}
}
export function recentDialogue(job,history,empty='\n이전 대화가 없습니다. 필요한 맥락을 짧게 물어보세요.',{decision='normal',maxChars}={}){
  if(decision==='new-topic')return ''
  const {text}=pickDialogue(job,history,decision,maxChars)
  return text?'\n'+text:empty
}

const MEMORY_SECTION=/^## (?:목표|관련된 이전 주제 요약|진행 요약|합의된 결정|미해결 쟁점|최근·관련 대화)$/
// Removes the turns that the dialogue quotes from the rendered session memory, then cuts whole lines
// from the end (the least important section comes last) until it fits.
function trimMemory(text,items,room){
  const home=homedir()
  const flat=v=>(home.length>1?v.replaceAll(home,'~'):v).replace(/\s+/g,' ').trim()
  const quoted=items.map(i=>({question:flat(i.question),answer:flat(i.answer)}))
  const bare=v=>v.replace(/…$/,'')
  const repeated=(question,answer)=>quoted.some(q=>
    (question.endsWith('…')?q.question.startsWith(bare(question)):q.question===question)&&q.answer.startsWith(bare(answer)))
  const lines=[]
  for(let line of text.split('\n')){
    const turn=/^- \[[^\]]*\] Q: (.*?) → A: (.*)$/.exec(line)
    if(turn&&repeated(turn[1],turn[2]))continue
    const flow=/^(.*?)(최근 흐름\(누적 \d+턴\): )(.*)$/.exec(line)
    if(flow){
      const rows=flow[3].split(' | ').filter(row=>{
        const [question,answer='']=row.replace(/^[^:]*: /,'').split(' → ')
        return !repeated(question,answer)
      })
      line=(flow[1]+(rows.length?flow[2]+rows.join(' | '):'')).trim()
      if(!line)continue
    }
    if(MEMORY_SECTION.test(line)&&MEMORY_SECTION.test(lines.at(-1)))lines.pop()
    lines.push(line)
  }
  while(lines.length&&(MEMORY_SECTION.test(lines.at(-1))||lines.join('\n').length>room))lines.pop()
  // A title without any content says nothing.
  return lines.length>1?lines.join('\n'):''
}
/* The session context of one request. The memory carries the decision, so it is made only once.
   With "dialogue" the latest answers are quoted at length, and both parts share one budget. */
export function sessionContext(job,history,{text='',decision='normal'}={},{dialogue=false,chat=false}={}){
  if(dialogue){
    const budget=(CONTEXT_BUDGET[decision]||CONTEXT_BUDGET.normal)[chat?'chat':'dev']
    const recent=pickDialogue(job,history,decision,Math.max(Math.floor(budget*DIALOGUE_SHARE),budget-text.length-1))
    if(recent.text)text=[trimMemory(text,recent.items,budget-recent.text.length-1),recent.text].filter(Boolean).join('\n')
  }
  return {text:text.trimEnd(),decision}
}

const BRIEF={over:2450,head:1600,tail:800}
const contextBrief=context=>context.length>BRIEF.over?context.slice(0,BRIEF.head)+'…'+context.slice(-BRIEF.tail):context
// How much of the session text a prompt carries. Greetings get none, and a handoff may get a shortened context.
export function sentChars(prompt,context,session){
  if(!session)return 0
  if(prompt.includes(session))return session.length
  const at=context.indexOf(session)
  if(at<0||context.length<=BRIEF.over||!prompt.includes(contextBrief(context)))return 0
  const end=at+session.length
  return Math.max(0,Math.min(end,BRIEF.head)-at)+Math.max(0,end-Math.max(at,context.length-BRIEF.tail))
}

// A primary already paused for its rate limit is skipped while another provider is available,
// instead of spending one more failing call every turn.
function chatQueue(primary,pool,paused){
  const others=pool.filter(name=>name!==primary&&!paused[name])
  const skip=paused[primary]?.reason==='한도 도달'&&others.length>0
  return [...(skip?[]:[primary]),...others].filter((n,i,a)=>pool.includes(n)&&a.indexOf(n)===i)
}

export async function run(job, save, pool=[], call=invoke, health=new AgentHealth(), options={}) {
  const auto = job.mode === 'Auto'
  const review = needsReview(job)
  job.review=review
  const paused = health.snapshot()
  const queue = auto || review ? pool.filter(name=>!paused[name])
    : options.fallbackOnLimit ? chatQueue(job.mode,pool,paused)
    : pool.filter(name=>name===job.mode)
  if (!queue.length) {
    job.steps.push({name:'Auto',role:'선택',status:'보류',
      text:'사용 가능한 CLI가 없습니다. 인증 또는 사용량을 확인한 뒤 다시 요청하세요.'})
    return '중단'
  }
  let draft = ''
  let retry=false, recovered=false, handoff=options.handoff
  let reactionRecorded=Boolean(job.reaction)
  while(queue.length) {
    if(options.signal?.aborted)return '중단'
    if(options.over?.())return '예산 도달'
    // Check the change before it is reviewed, so the reviewer knows whether the tests passed.
    const validation=draft&&options.verify?await options.verify():undefined
    if(options.signal?.aborted)return '중단'
    const name = queue.shift()
    const selection=plan(job,name,!!draft,{stats:options.stats})
    const files=!!job.attachments?.length
    const talk=!draft&&(job.chat||(!job.resolve&&!review&&!files&&smallTalk(job.prompt)))
    const explain=!talk&&!draft&&!review&&!job.resolve&&!job.resuming&&explainOnly(job.prompt)
    const step = {...selection,name,category:draft?'review':job.category, started:Date.now(), role:talk?'대화':explain?'설명':draft?'검토':options.editRole||'개발', status:'실행 중'}
    if(handoff){step.handoff=handoff;handoff=null}
    job.steps.push(step)
    save()
    const instruction = talk?files?'대화만 하세요. 첨부 파일을 읽는 것 외에는 파일 수정, 도구 호출, 명령 실행 없이 한국어로 답하세요.':'대화만 하세요. 파일 수정, 도구 호출, 명령 실행 없이 한국어로 답하세요.':draft ? '도구나 명령을 실행하지 마세요. 아래 발췌 자료와 개발자 요약만으로 검토하세요. 원래 요청의 요구사항마다 한 줄씩 [충족], [미충족], [미확인] 중 하나로 시작하고 근거를 쓰세요. 자료가 부족하면 미확인으로 표시하세요.\n'+reviewContext(job.dir,job.baseCommit)+(options.verify?'\n'+validationBrief(validation)+'\n':'')+openPrompt(job.openVerdicts)+'\n개발자 요약 '+draft.slice(-1800)
      : explain&&name==='Codex'?'읽기 전용으로 파일 목록과 필요한 문서를 확인해 답하세요. 변경과 프로젝트 스크립트 실행은 금지합니다.'
      : explain?'파일 읽기 도구만 사용해 질문에 답하세요. 터미널 명령이나 파일 변경은 금지합니다.'
      : ['Gemini','Grok'].includes(name)?'이 작업 폴더 안에서 파일 읽기와 편집 도구로만 작업하세요. 터미널 명령은 실행하지 마세요. 검증은 호스트에서 별도로 수행합니다. 명령이 필요한 경우 미실행 사항을 명시하세요.'
      : name==='Claude'?'현재 작업 폴더에서만 개발하세요. 기존 변경을 먼저 확인하고 이어서 진행하세요. 커밋, 푸시, 배포는 금지합니다. 명령은 샌드박스 안에서 실행됩니다: 작업 폴더 밖 쓰기와 외부 네트워크는 막혀 있고 패키지 설치는 할 수 없습니다. 이런 제한 때문에 실패한 테스트는 고치려 하지 말고 무엇이 막혔는지만 보고하세요.'
      : '현재 작업 폴더에서만 개발하세요. 기존 변경을 먼저 확인하고 이어서 진행하세요. 커밋, 푸시, 배포는 금지합니다.'
    const log=stepLog(step,save)
    log(name+' '+step.role+' 시작')
    let context=talk&&!job.chat&&!followUp(job.prompt)?'':options.context||''
    if(step.handoff&&!talk&&!draft){
      // Keep instructions and acceptance criteria. The checkout carries the
      // working changes, so do not replay the entire previous conversation.
      const files=job.dir?spawnSync('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','status','--short'],{
        cwd:job.dir,encoding:'utf8',timeout:2000,maxBuffer:32000
      }).stdout:''
      context=contextBrief(context)+'\n인계 사유 '+step.handoff.reason+' · 기존 변경을 보존하고 미완료 부분만 이어서 처리하세요.\n'+(files||'').slice(0,600)
      if(step.handoff.summary)context+='\n인계 요약\n'+step.handoff.summary+'\n'
    }
    const captureReaction=!draft&&Boolean(options.reactionTarget)&&!reactionRecorded
    const reactionNote=captureReaction?'\n'+reactionInstruction(options.reactionTarget):''
    const suffix=talk||explain?'':' 한국어로 결과와 검증 여부를 간단히 보고하세요.'
    const before=['개발','수정'].includes(step.role)?stamp(job.dir):undefined
    let result = await call(name, instruction+context+suffix+reactionNote+'\n요청\n'+(draft?reviewRequest(job):job.prompt), job.dir, selection,{signal:options.signal,log,chat:talk||explain||!!draft,explain})
    if(result.denied)step.denied=true
    if(result.model) step.model=result.model
    if(result.usage) step.usage=result.usage
    step.finished=Date.now()
    if(before&&(!result.ok||options.signal?.aborted)&&stamp(job.dir)!==before)step.touched=true
    if(options.signal?.aborted){step.status='중단';save();return '중단'}
    if(captureReaction&&result.ok){
      const parsed=parseReaction(result.text)
      result={...result,text:parsed.text}
      const reaction=resolveReaction(options.reactionTarget,options.reactionPrompt??job.prompt,parsed.kind)
      if(reaction){
        reactionRecorded=true
        if(options.onReaction)options.onReaction(reaction)
        else job.reaction=reaction
      }
    }
    health.record(name, result)
    step.status = result.ok?'완료':result.limited?'한도 도달':result.auth?'인증 필요':'실패'
    step.text = result.text
    if(!result.ok)step.reason=result.policy?result.text:result.denied?(/^CLI가 ([가-힣 ,]+) 권한을 거부/.exec(result.text)?.[1]||'도구')+' 권한 거부':result.auth?'인증 필요':result.limited?'사용 한도 도달':
      /시간 초과|timed? ?out/i.test(result.text)?'응답 시간 초과':
      /분석 실패|응답 없음/.test(result.text)?'최종 응답 누락 또는 형식 오류':'CLI 실행 실패'
    log(name+' '+step.status+(step.reason?' · '+step.reason:''))
    save()
    if (!result.ok) {
      // Recovery is tracked separately from retry so pools of 2+ providers can still reach it
      // after the first fallback has been used.
      let recoveredNow=false
      if(options.fallback!==false&&!queue.length&&!recovered&&(auto||review)&&options.retry&&options.recover){
        recovered=true
        const alternate=await options.recover()
        if(alternate&&alternate!==name){
          log('실패 시 보존 한도 적용 · '+alternate+'로 전환')
          queue.push(alternate)
          recoveredNow=true
        }
      }
      const canContinue = options.fallbackOnLimit && !auto && !review
        ? result.limited
        : (result.limited || result.auth || recoveredNow || (options.retry && !retry))
      if (options.fallback!==false && canContinue && queue.length){
        if(options.fallbackOnLimit&&!auto&&!review&&result.limited){
          log(name+' 한도 도달 · '+queue[0]+'로 대체 대화')
        }
        handoff={from:name,reason:step.reason}
        retry=true
        continue
      }
      return draft?'검토 미완료':'중단'
    }
    if (draft || !review) return '완료'
    draft = result.text
    // The review phase gets its own single generic retry.
    retry=false
    if(options.reviewOnly&&!health.snapshot()[options.reviewOnly])queue.push(options.reviewOnly)
    if(options.reviewers||job.parentAuthors){
      const authors=authorsOf(job.steps,job.parentAuthors)
      const preferred=options.reviewers?.()||[]
      // Providers missing from the preference list go last, not first.
      const rank=n=>{const i=preferred.indexOf(n);return i===-1?preferred.length:i}
      queue.sort((a,b)=>Number(authors.has(a))-Number(authors.has(b))||rank(a)-rank(b))
    }
  }
  return draft?'검토 미완료':'중단'
}
