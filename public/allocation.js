import {publishBlock} from './planner.js'
import {reserveHeadroom} from './routing.js'
// Quota deltas are observations, not provider billing data. Hold one
// estimate per other running job and half per queued job, and never infer
// weekly or plan use from a 5h delta.
export function allowance(quota,jobs,exclude){
  const result={}
  for(const [name,q] of Object.entries(quota)){
    const active=jobs.reduce((n,j)=>{
      if((j.status!=='실행 중'&&j.status!=='대기열')||(exclude!==undefined&&j.id===exclude))return n
      // Between steps, and before a resumed task's first one, count the AI it is about to use.
      const live=(j.steps||[]).filter(s=>s.status==='실행 중')
      if(!(live.length?live.some(s=>s.name===name):j.selection===name||j.mode===name))return n
      return n+(j.status==='대기열'?.5:1)
    },0)
    result[name]={...q}
    if(!active)continue
    for(const [windowKey,field,held,fallback] of [['five','quotaUsed','held',2],['week','weekUsed','weekHeld',1],['planRemaining','weekUsed','planHeld',1]]){
      if(!Number.isFinite(q[windowKey]))continue
      const samples=jobs.map(j=>j[field]?.[name]).filter(v=>Number.isFinite(v)&&v>0).slice(0,20)
      const perJob=samples.length<3?fallback:samples.sort((a,b)=>a-b)[Math.floor(samples.length*.75)]
      const estimate=perJob*active
      result[name][held]=Math.min(q[windowKey],estimate)
      result[name][windowKey]=Math.max(0,q[windowKey]-estimate)
    }
  }
  return result
}

export const SPARE_REASON='곧 초기화 · 한도 여유'
export const SHARE_REASON='최근 많이 맡음 · 분산'
export const TIER_REASON='개발 기록 약함 · 쉬운 작업·검토 위주'
export const REVIEW_ROLE_REASON='검토 역할로 활용'
// With fewer records than this in the task's category, the pick rests mostly on the built-in assumption
// in summarizeBucket, not on results. n counts real records only, so the assumption never adds to it.
const LEARNED_RECORDS=5
const untrainedNote=r=>Number.isFinite(r.n)&&r.n<LEARNED_RECORDS?` · 학습 전(기록 ${r.n}건)`:''
// The note always closes the reason, so anything added later goes in front of it.
function addReason(r,text){
  const note=untrainedNote(r)
  const body=note&&r.reason?.endsWith(note)?r.reason.slice(0,-note.length):r.reason
  return body+text+note
}
// Undo one adjustment at a time, keeping strategy priority and the other adjustment intact.
function explainOrder(sorted){
  const rerank=score=>[...sorted].sort((a,b)=>b.priority-a.priority||score(b)-score(a))
  const withoutSpare=sorted.some(r=>r.spare>0)&&rerank(r=>r.score-(r.spare||0))
  const withoutShare=sorted.some(r=>r.sharePenalty>0)&&rerank(r=>r.score+(r.sharePenalty||0))
  // Older rows omit the grade fields. Treat a missing penalty or bonus as zero.
  const withoutTier=sorted.some(r=>(r.tierPenalty||0)>0)&&rerank(r=>r.score+(r.tierPenalty||0))
  const withoutReview=sorted.some(r=>(r.tierBonus||0)>0)&&rerank(r=>r.score-(r.tierBonus||0))
  if(!withoutSpare&&!withoutShare&&!withoutTier&&!withoutReview)return sorted
  return sorted.map((r,i)=>{
    const resetsSoon=r.spare>0&&withoutSpare.indexOf(r)>i
    const promoted=withoutShare&&withoutShare.indexOf(r)>i
    // Share tags the rows that rose. A weak development record is named on the row that fell.
    const demoted=(r.tierPenalty||0)>0&&withoutTier&&withoutTier.indexOf(r)<i
    const reviewRole=(r.tierBonus||0)>0&&withoutReview&&withoutReview.indexOf(r)>i
    if(!resetsSoon&&!promoted&&!demoted&&!reviewRole)return r
    const reason=addReason(r,(resetsSoon?' · '+SPARE_REASON:'')+(promoted?' · '+SHARE_REASON:'')+(demoted?' · '+TIER_REASON:'')+(reviewRole?' · '+REVIEW_ROLE_REASON:''))
    return {...r,reason,...(resetsSoon?{resetsSoon}:{})}
  })
}

// Same names and order as the adapters in providers/index.js, which browser code cannot import.
const AI_ORDER=['Codex','Claude','Grok','Gemini']
const weightOf=(weights,name)=>weights?.[name]??3
// Use one AI until its quota runs out, then the next: the custom strategy with one weight per place.
export function sequentialPreset(order){
  const chosen=(Array.isArray(order)?order:[]).filter(name=>AI_ORDER.includes(name))
  const names=[...new Set([...chosen,...AI_ORDER])]
  return {strategy:'custom',weights:Object.fromEntries(names.map((name,i)=>[name,5-i]))}
}
export function sequentialOrder(weights){
  return [...AI_ORDER].sort((a,b)=>weightOf(weights,b)-weightOf(weights,a))
}
// Counts every AI, not only the candidates, so the second choice stays second while the first is used up.
// Equal weights share a place and the next lower weight takes the next one.
function userPlace(weights,name){
  const own=weightOf(weights,name)
  return 1+new Set(AI_ORDER.map(other=>weightOf(weights,other)).filter(weight=>weight>own)).size
}

export function priority(rows,strategy,quota,reserve={},weights={},now=Date.now()){
  if(!rows.length)return []
  const comparable=k=>rows.every(r=>Number.isFinite(r[k])&&r[k]>=0)
  // Use one unit for every candidate. Favor measured tokens for subscriptions.
  const unit=comparable('tokens')?'tokens':comparable('usd')?'usd':null
  const best=Math.max(...rows.filter(r=>r.n>=5).map(r=>r.quality??0))
  const mode=strategy||'balanced'
  const list=rows.map(r=>{
    const q=quota?.[r.name]||{}
    const headroom=reserveHeadroom(q,reserve[r.name]||0,now)
    const base=r.score??0
    let priority=0,reason='작업 적합도·잔여 한도·실행 부하'
    if(mode==='custom'){
      priority=weightOf(weights,r.name)
      reason='사용자 순서 '+userPlace(weights,r.name)+'순위'
    }else if(mode==='economy'&&unit){
      priority=-r[unit]
      reason=unit==='tokens'?'유형별 평균 토큰 절약':'API 환산액 기준 절약'
    }else if(mode==='quality'){
      priority=r.quality??0
      reason='작업 적합도·평가·재작업 이력'
    }else if(mode==='quota'){
      priority=headroom??-1
      reason='보존분 제외 잔여량 우선'
    }else if(mode==='economy')reason='비교 자료 부족 · 균형 배정'
    else if(r.n>=5&&best-(r.quality??0)>.15)priority=-1
    // Every row carries its own note, because the server may still drop or defer the first one.
    return {...r,priority,unit:mode==='economy'?unit:null,score:base,reason:reason+untrainedNote(r),headroom,held:q.held||0}
  })
  return explainOrder(list.sort((a,b)=>b.priority-a.priority||b.score-a.score))
}

export function decision(rows,manual){
  if(manual||!rows.length)return
  const {name,reason,headroom,held,n,unit,resetsSoon}=rows[0]
  return {name,reason,headroom,held,n,unit,...(resetsSoon?{resetsSoon}:{}),previous:rows.reduce((a,b)=>a.score>=b.score?a:b).name}
}

export function displayStatus(job){
  return job.status==='완료'&&job.outcome?job.outcome:job.status
}

export function statusLabel(job){
  if(!job)return ''
  if(job.supersededBy)return '다음 작업에 포함됨'
  if(job.status==='완료'){
    const verdicts=Array.isArray(job.quality?.evidence?.verdicts)?job.quality.evidence.verdicts:[]
    if(verdicts.some(v=>v?.status==='미충족'))return '보완 필요'
    if(publishBlock(job,{acceptUnverified:true})?.code==='risky_unreviewed')return '검토 필요'
    if(job.validation?.ok&&job.validation.unverified)return '미검증'
  }
  return displayStatus(job)
}

// A denied tool is a local capability issue, not a model quality vote.
// Defer only that role in this project. One success clears the deferral.
export function deniedRecently(jobs,role,now=Date.now()){
  const latest=new Map()
  for(const job of jobs)for(const s of job.steps||[]){
    if(s.role!==role||!Number.isFinite(s.finished)||now-s.finished>15*60000)continue
    if(s.status!=='완료'&&!s.denied&&!/^CLI가 .*거부/.test(s.text||''))continue
    if(!latest.has(s.name)||latest.get(s.name).finished<s.finished)latest.set(s.name,s)
  }
  return [...latest.values()].filter(s=>s.status!=='완료').map(s=>s.name)
}
export function deferDenied(rows,blocked){
  const allowed=rows.filter(r=>!blocked.includes(r.name))
  if(!allowed.length||allowed.length===rows.length)return rows
  return [...allowed.map(r=>({...r,reason:addReason(r,' · 최근 권한 거부 도구 후순위')})),
    ...rows.filter(r=>blocked.includes(r.name)).map(r=>({...r,deferred:true}))]
}
