import {plan} from '../../public/planner.js'
import {stepLog} from '../jobs/runner.js'

// Shared council helpers used by multi-LLM discussion modes (Discuss, Talk).

export function excerpt(text,n,escapeTags=/<\/(round-[12])/gi){
  const s=String(text||'').trim().replace(escapeTags,'<\\/$1')
  if(s.length<=n)return s
  // Final positions usually come last, so keep both ends and state what is missing.
  const head=Math.floor(n*.5),tail=Math.floor(n*.4)
  return s.slice(0,head)+`\n[중간 ${s.length-head-tail}자 생략]\n`+s.slice(-tail)
}

// Short fixed labels only: raw CLI output and saved setting values never reach the note.
const EXCLUDED_LABEL={auth:'인증 필요',exhausted:'한도 도달',paused:'한도 도달',reserve:'보존 한도','talk-quota':'토의 한도 부족',denied:'권한 거부'}
const FAILED='실패'
const failedLabel=step=>['한도 도달','인증 필요'].includes(step.status)?step.status:step.reason==='응답 시간 초과'?'시간 초과':FAILED

// AIs that were meant to take part but gave no opinion -> Map of name to a short reason.
// One the user switched off or kept out of assignment was never asked, so it is not missing.
export function missingOpinions(job,paused,failedSteps,answered){
  const excluded=(Array.isArray(job?.excluded)?job.excluded:[]).filter(e=>e?.name&&!['disabled','policy'].includes(e.reason))
  const missing=new Map()
  for(const {name,reason} of excluded)missing.set(name,Object.hasOwn(EXCLUDED_LABEL,reason)?EXCLUDED_LABEL[reason]:FAILED)
  for(const [name,reason] of paused||[])if(!missing.has(name))missing.set(name,reason==='인증 필요'?reason:'한도 도달')
  // The failed call is the latest news, but a call refused by the reserve or the Talk threshold only
  // reports a reached limit.
  for(const step of failedSteps||[])
    if(![EXCLUDED_LABEL.reserve,EXCLUDED_LABEL['talk-quota']].includes(missing.get(step.name)))missing.set(step.name,failedLabel(step))
  if(Array.isArray(answered)||answered instanceof Set){
    for(const name of answered)missing.delete(name)
  }else if(answered!=null){
    missing.delete(answered)
  }
  return missing
}

// Invokes one council participant in read-only chat mode and records its step lifecycle.
export async function councilCall({
  job,
  save,
  call,
  health,
  name,
  role,
  dir=job?.dir,
  prompt,
  reviewer=false,
  stats,
  signal,
  chat=true,
  images,
  redact,
  selection,
  extra,
  onSuccess
}){
  const picked=selection||plan(job,name,reviewer,{stats})
  const step={...picked,...extra,name,role,category:job.category,started:Date.now(),status:'실행 중'}
  job.steps.push(step)
  save?.()
  const write=stepLog(step,()=>save?.()),log=(message,keep)=>write(redact?redact(message):message,keep)
  log(name+' '+role+' 시작')
  let result
  try{
    result=await call(name,prompt,dir,picked,{signal,log,chat,...(images?{images}:{})})
  }catch{
    result={ok:false,text:'CLI 실행 실패'}
  }
  result||={ok:false,text:'응답 없음'}
  if(redact)result={...result,text:redact(result.text),model:redact(result.model)}
  step.finished=Date.now()
  if(result.model)step.model=result.model
  if(result.usage)step.usage=result.usage
  if(signal?.aborted){step.status='중단';save?.();return {name,ok:false,text:'',step}}
  health?.record?.(name,result)
  step.status=result.ok?'완료':result.limited?'한도 도달':result.auth?'인증 필요':'실패'
  step.text=result.text
  if(result.ok&&onSuccess)onSuccess(step,result)
  if(!result.ok)step.reason=result.policy?result.text:result.auth?'인증 필요':result.limited?'사용 한도 도달':
    /시간 초과|timed? ?out/i.test(result.text||'')?'응답 시간 초과':'CLI 실행 실패'
  log(name+' '+step.status+(step.reason?' · '+step.reason:''))
  save?.()
  return {name,ok:!!result.ok,text:String(step.text||''),step}
}
