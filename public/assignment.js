import {allowance,deferDenied,deniedRecently,priority} from './allocation.js'
import {depthBehavior,resolveDepth,resolveJobEffort} from './depth.js'
import {LOCKED,defaultPicks,explainOnly,fixRequest,forecast,needsReview,pickedModels,plan,smallTalk} from './planner.js'
import {balance,classify,recommend,reserveAllows} from './routing.js'

const AUTO_MODES=new Set(['Auto','Review','Parallel','Discuss'])
const WORK_ROLES=new Set(['개발','수정','설명','대화'])

// Matches server.js reservesFor(): strips reserves only for AIs explicitly ignored by this task.
export function reservesFor(reserve,ignoreReserve){
  const ignored=Array.isArray(ignoreReserve)?ignoreReserve:[]
  return Object.fromEntries(Object.entries(reserve||{}).filter(([name])=>!ignored.includes(name)))
}

// Matches autonomy.js canSpend(): a positive floor requires a known balance strictly above it.
export function canSpend(q,floor){
  if(!floor)return true
  const limits=[q?.five,q?.week,q?.planRemaining].filter(Number.isFinite)
  return limits.length>0&&Math.min(...limits)>floor
}

function isPausedAt(pause,now){
  if(!pause)return false
  if(pause.recheck||Array.isArray(pause.windows)&&pause.windows.length>0)return true
  return !(Number.isFinite(pause.until)&&pause.until<=now)
}

// Builds the same automatic routing candidate pool as server.js route(), using reserveAllows
// with time-proportional reserves and per-task ignoreReserve.
export function eligiblePool(state,job={},now=Date.now()){
  const rules=state?.routingPolicy||{}
  if(rules.auto===false)return []
  const remote=Boolean(state?.remote)
  const base=remote
    ?(Array.isArray(state?.order)?state.order:(Array.isArray(state?.available)?state.available:[]))
    :(Array.isArray(state?.available)?state.available:(Array.isArray(state?.order)?state.order:[]))
  const effective=state?.effectiveQuota||allowance(state?.quota||{},state?.jobs||[],job.id)
  const reserves=reservesFor(state?.reserve,job.ignoreReserve)
  const excluded=Array.isArray(rules.excluded)?rules.excluded:[]
  const remoteExcluded=Array.isArray(rules.remoteExcluded)?rules.remoteExcluded:[]
  const queueExcluded=Array.isArray(rules.queueExcluded)?rules.queueExcluded:[]
  const prefs=state?.hub
  const capped=Boolean(prefs?.unknownLimit&&prefs.usageDay===new Date(now).toDateString()&&prefs.unknownCalls>=prefs.unknownLimit)
  const isRemote=Boolean(job.remote??remote)
  return base.filter(name=>{
    if(!remote){
      if(excluded.includes(name))return false
      if(isRemote&&remoteExcluded.includes(name))return false
      if(job.when!==undefined&&queueExcluded.includes(name))return false
    }
    if(isPausedAt(state?.paused?.[name],now))return false
    if(!remote&&!reserveAllows(effective[name],reserves[name],now))return false
    if(capped&&!Number.isFinite(effective[name]?.five)&&!Number.isFinite(effective[name]?.week)&&!Number.isFinite(effective[name]?.planRemaining))return false
    return true
  })
}

export function previewAssignment(state,input={}){
  const now=Number.isFinite(input.now)?input.now:Date.now()
  const remote=Boolean(state?.remote)
  const rawMode=input.mode||'Auto'
  const discuss=rawMode==='Discuss'
  const auto=AUTO_MODES.has(rawMode)
  const strategy=(!remote&&input.strategy)||state?.routingPolicy?.strategy
  const depth=input.depth||state?.depth||resolveDepth({routing:state?.routingPolicy,effort:state?.effort})
  const effort=resolveJobEffort({
    mode:rawMode,
    model:input.model||'',
    effort:input.effort||'auto',
    depth,
    manual:!auto,
    strategy
  },state)
  const floor=remote?0:(Number(input.floor)||0)
  const prompt=String(input.prompt||'')
  const effective=state?.effectiveQuota||allowance(state?.quota||{},state?.jobs||[],input.id)
  const reserves=reservesFor(state?.reserve,input.ignoreReserve)
  const available=Array.isArray(state?.available)?state.available:[]
  const projectPreferred=!remote?state?.projects?.find(p=>p.id===state?.projectId)?.policy?.preferred:null
  const fallbackDefault=projectPreferred||state?.mainChat?.name||null
  const defaultName=input.defaultLlm&&available.includes(input.defaultLlm)
    ?input.defaultLlm
    :(remote?null:(fallbackDefault&&(!available.length||available.includes(fallbackDefault))?fallbackDefault:null))

  const pool=eligiblePool(state,{
    id:input.id,
    remote:input.remote??remote,
    when:input.when,
    ignoreReserve:input.ignoreReserve
  },now)
  // Same rule as server/routes/jobs.js: the saved model and effort go along unless the user picked some.
  const saved={...defaultPicks(input),...pickedModels(input),[LOCKED]:()=>state?.lockedModels}
  const baseJob={
    mode:rawMode,
    model:input.model||'',
    effort,
    depth,
    prompt,
    chat:Boolean(input.chat),
    resolve:Boolean(input.resolve),
    ...(Array.isArray(input.ignoreReserve)&&input.ignoreReserve.length?{ignoreReserve:input.ignoreReserve}:{}),
    ...(input.defaultLlm?{defaultLlm:input.defaultLlm}:{}),
    ...saved,
    floor,
    strategy,
    now
  }

  const rankCategory=category=>{
    const catJob={...baseJob,category}
    const recommended=recommend(pool,state?.stats||{},effective,catJob,state?.preferred||{})
    const balanced=balance(recommended,catJob,effective,defaultName,state?.jobs||[],state?.tiers||{})
    const spendable=balanced.filter(r=>canSpend(effective[r.name],floor))
    const ordered=spendable.some(r=>Number.isFinite(r.score))
      ?priority(spendable,strategy,effective,reserves,state?.routingPolicy?.weights||{},now)
      :spendable
    if(!prompt||baseJob.chat||smallTalk(prompt)||explainOnly(prompt)||category==='architecture')return ordered
    const role=category==='review'?'검토':'개발'
    const deferred=role==='개발'&&Array.isArray(state?.deferred)
      ?state.deferred
      :deniedRecently(state?.jobs||[],role,now)
    return deferDenied(ordered,deferred)
  }

  const kind=input.category||classify(prompt)
  const rows=rankCategory(kind)
  const first=rows[0]||null
  const orderedNames=remote
    ?(Array.isArray(state?.order)?state.order:rows.map(r=>r.name))
    :rows.map(r=>r.name)
  const knownAgents=available.length?available:orderedNames
  const eligibleAgents=auto
    ?orderedNames.length
    :(rawMode&&knownAgents.includes(rawMode)?1:0)
  const reviewAll=depth==='custom'&&Boolean(state?.routingPolicy?.crossReview)
  const crossReview=eligibleAgents>1?(reviewAll?true:undefined):false
  const job={...baseJob,crossReview}

  const forecastJob={
    prompt,
    mode:rawMode,
    model:job.model,
    effort,
    depth,
    resolve:Boolean(input.resolve),
    chat:Boolean(input.chat),
    crossReview,
    ...(input.defaultLlm?{defaultLlm:input.defaultLlm}:{}),
    ...saved,
    ...(first&&auto&&!discuss?{provider:first.name}:{})
  }
  const forecastOptions={agents:eligibleAgents}
  const forecastResult=forecast(forecastJob,state?.jobs||[],forecastOptions)
  const split=forecastResult.split
  const parallel=Boolean(split)

  const discussMax=depthBehavior(depth).discussMax
  const names=discuss
    ?orderedNames.slice(0,discussMax)
    :auto
      ?orderedNames.slice(0,1)
      :(rawMode&&knownAgents.includes(rawMode)?[rawMode]:[])
  if(auto&&!discuss&&(parallel||job.mode==='Review'||(needsReview(job)&&!smallTalk(prompt)&&!explainOnly(prompt)))){
    const second=parallel
      ?orderedNames.find(n=>n!==names[0])
      :rankCategory('review').find(r=>r.name!==names[0])?.name
    if(second)names.push(second)
  }

  const assignments=names.map((name,i)=>{
    const pick=plan(job,name,i>0&&!parallel&&!discuss,{stats:auto?state?.stats:undefined})
    const role=discuss?'의견':i&&!parallel?'검토':'개발'
    return {name,role,model:pick.model,effort:pick.effort}
  })

  const primary=!baseJob.chat&&!discuss?assignments[0]:null
  const expected=primary
    ?(primary.model?{agent:primary.name,model:primary.model}:{agent:primary.name})
    :null

  return {
    kind,
    job,
    forecastJob,
    forecastOptions,
    forecast:forecastResult,
    split,
    parallel,
    discuss,
    auto,
    defaultName,
    rows,
    first,
    names,
    assignments,
    expected,
    rank:rankCategory
  }
}

export function formatAssignee(assignee){
  const agent=typeof assignee?.agent==='string'?assignee.agent.trim():''
  const model=typeof assignee?.model==='string'?assignee.model.trim():''
  if(!agent)return ''
  return model?`${agent} (${model})`:agent
}

// Compares a saved preview expectation against the job's actual recorded assignee.
// Only states a cause when the job record contains direct evidence; otherwise marks it unconfirmed.
export function assignmentMismatch(job){
  if(!job||typeof job!=='object'||job.mode==='Discuss')return null
  const expAgent=typeof job.expected?.agent==='string'?job.expected.agent.trim():''
  const expModel=typeof job.expected?.model==='string'?job.expected.model.trim():''
  if(!expAgent)return null

  const steps=Array.isArray(job.steps)?job.steps.filter(s=>s&&typeof s.name==='string'&&s.name.trim()&&s.name!=='Auto'):[]
  const workSteps=steps.filter(s=>WORK_ROLES.has(s.role))
  if(!workSteps.length)return null

  const lanes=new Set(workSteps.filter(s=>s.lane!=null).map(s=>s.lane))
  let step
  if(lanes.size>1){
    const matched=workSteps.some(s=>s.status==='완료'&&s.name===expAgent&&(!expModel||!s.model||s.model===expModel))
    if(matched)return null
    step=workSteps.find(s=>s.status==='완료')||workSteps[0]
  }else{
    step=workSteps.findLast(s=>s.status==='완료')||workSteps.findLast(s=>s.status==='실행 중')||workSteps.at(-1)
  }
  if(!step)return null

  const actAgent=step.name.trim()
  const actModel=typeof step.model==='string'?step.model.trim():''
  const agentDiff=expAgent!==actAgent
  const modelDiff=!agentDiff&&Boolean(expModel&&actModel&&expModel!==actModel)
  if(!agentDiff&&!modelDiff)return null

  const expected=expModel?{agent:expAgent,model:expModel}:{agent:expAgent}
  const actual=actModel?{agent:actAgent,model:actModel}:{agent:actAgent}

  if(modelDiff){
    const hadEarlierFailure=workSteps.some(s=>s!==step&&['실패','검증 실패','한도 도달','인증 필요'].includes(s.status))
      ||Boolean(step.retry||job.validation?.repaired)
    if(hadEarlierFailure){
      return {expected,actual,code:'retry_model',reason:'실패 후 모델 변경'}
    }
    return {expected,actual,code:'unknown',reason:'이유 확인되지 않음'}
  }

  // 1. Expected agent ran and failed, or explicitly handed off to the actual agent.
  const expFailed=workSteps.findLast(s=>s.name===expAgent&&s!==step&&!['완료','실행 중'].includes(s.status))
  if(expFailed){
    if(expFailed.status==='한도 도달')return {expected,actual,code:'quota_handoff',reason:'한도 도달로 전환'}
    if(expFailed.status==='인증 필요')return {expected,actual,code:'auth_handoff',reason:'인증 필요로 전환'}
    return {expected,actual,code:'failover',reason:'실패 전환'}
  }
  const handoffStep=workSteps.findLast(s=>s.name===actAgent&&s.handoff)
  if(handoffStep&&(handoffStep.handoff.from===expAgent||workSteps.some(s=>s.name===expAgent))){
    const hr=handoffStep.handoff.reason
    if(hr==='사용 한도 도달'||hr==='보존 한도 도달 또는 잔여량 미확인')return {expected,actual,code:'quota_handoff',reason:'한도 도달로 전환'}
    if(hr==='인증 필요')return {expected,actual,code:'auth_handoff',reason:'인증 필요로 전환'}
    if(hr==='재검토 후 미충족')return {expected,actual,code:'review_handoff',reason:'재검토 후 전환'}
    if(handoffStep.handoff.repair)return {expected,actual,code:'repair_handoff',reason:'실패 전환'}
    return {expected,actual,code:'failover',reason:'실패 전환'}
  }

  // 2. Recorded exclusion or quota reserve hold for the expected agent.
  const excluded=Array.isArray(job.excluded)?job.excluded.find(e=>e?.name===expAgent):null
  if(excluded){
    if(excluded.reason==='reserve')return {expected,actual,code:'reserve',reason:'한도 변화 · 보존 한도 적용'}
    if(excluded.reason==='exhausted')return {expected,actual,code:'exhausted',reason:'한도 변화 · 한도 소진'}
    if(excluded.reason==='paused')return {expected,actual,code:'paused',reason:'한도 변화 · 일시정지'}
    if(excluded.reason==='auth')return {expected,actual,code:'auth',reason:'인증 만료로 제외'}
    if(excluded.reason==='denied')return {expected,actual,code:'denied',reason:'권한 거부로 후순위'}
    if(excluded.reason==='disabled')return {expected,actual,code:'disabled',reason:'설정에서 꺼짐'}
    if(excluded.reason==='policy')return {expected,actual,code:'policy',reason:'배정 정책으로 제외'}
  }
  if(Array.isArray(job.held)&&job.held.some(h=>h?.name===expAgent)){
    return {expected,actual,code:'reserve',reason:'한도 변화 · 보존 한도 적용'}
  }

  // 3. Quota comparison experiment or chat fallback note.
  if(job.trial?.arm==='control'&&job.trial.auto===expAgent&&job.trial.control===actAgent){
    return {expected,actual,code:'trial',reason:'한도 비교 실험'}
  }
  if(typeof job.note==='string'&&job.note.includes(expAgent+' 한도 소진')){
    return {expected,actual,code:'exhausted',reason:'한도 변화 · 한도 소진'}
  }

  // 4. Fix continuation deliberately excluded the previous developer.
  if(job.continueFrom&&!job.resolve&&Array.isArray(job.parentAuthors)&&job.parentAuthors.includes(expAgent)&&fixRequest(job.prompt)){
    return {expected,actual,code:'continuation',reason:'앞 작업 담당자 제외'}
  }

  // 5. Routing record directly evidences a quota-driven shift (concurrent quota reservation or reset bonus).
  if(job.routing?.name===actAgent&&(Number(job.routing.held)>0||job.routing.resetsSoon)){
    return {expected,actual,code:'quota_change',reason:'한도 변화'}
  }

  return {expected,actual,code:'unknown',reason:'이유 확인되지 않음'}
}

export function formatAssignmentMismatch(mismatch,translateFn=x=>x){
  if(!mismatch)return ''
  const expectedLabel=formatAssignee(mismatch.expected)
  const actualLabel=formatAssignee(mismatch.actual)
  if(!expectedLabel||!actualLabel)return ''
  const tr=typeof translateFn==='function'?translateFn:x=>x
  return `${tr('예상 담당')} ${expectedLabel} → ${tr('실제 담당')} ${actualLabel} · ${tr(mismatch.reason)}`
}

export function renderAssignmentMismatch(parent,job,translateFn=x=>x){
  const mismatch=assignmentMismatch(job)
  if(!mismatch||!parent)return null
  const doc=parent.ownerDocument||document
  const node=doc.createElement('p')
  node.className='detail-assignment-diff'
  node.dataset.reason=mismatch.code
  node.textContent=formatAssignmentMismatch(mismatch,translateFn)
  parent.append(node)
  return node
}
