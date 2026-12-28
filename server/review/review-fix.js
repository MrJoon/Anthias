import {run,stepLog} from '../jobs/runner.js'
import {REVIEW_ACCESS,UNCONFIRMED_RULE,attachmentOf,reviewMaterial} from './review-input.js'
import {mergeVerdicts} from './verify.js'
import {plan,reviewRequest} from '../../public/planner.js'

// Re-review and fix passes shared by a whole task and by one lane of a split task.

// Asks the reviewer to judge every earlier item again. Returns the merged verdicts, or null without an answer.
export async function reReview({job,reviewer,prior,brief,call,health,save,signal}){
  const choice=plan(job,reviewer,true)
  const step={...choice,name:reviewer,category:'review',role:'재검토',status:'실행 중',started:Date.now()}
  job.steps.push(step)
  save()
  const material=reviewMaterial(job)
  const summary=job.steps.findLast(s=>['수정','개발'].includes(s.role)&&s.status==='완료')?.text||''
  let result
  try{result=await call(reviewer,[
    REVIEW_ACCESS+' 이전 교차 검토의 모든 항목을 현재 변경 기준으로 다시 판정하세요. 수정 때문에 기존 [충족]이 깨졌는지도 확인하세요.',
    '번호마다 한 줄씩 "[충족] #번호 근거" 형식으로 쓰고 [충족], [미충족], [미확인] 중 하나를 고르세요. 번호를 바꾸거나 합치거나 빠뜨리지 마세요. 새로 발견한 문제는 번호 없이 [미충족]으로 쓰고, 없으면 아무것도 쓰지 마세요.',
    UNCONFIRMED_RULE,
    material.truncated?'현재 변경의 일부가 생략되었습니다. 생략된 부분에 근거가 필요한 항목은 해당 파일을 직접 열어 확인하세요. 확인하지 않은 항목을 [충족]으로 쓰지 마세요.':'',
    attachmentOf(job),
    '[이전 판정]\n'+prior.map((v,i)=>'#'+(i+1)+' ['+v.status+'] '+v.reason).join('\n'),'[수정 요약]\n'+summary.slice(-1500),material.text?'[현재 변경]\n'+material.text:'',brief,'[원래 요청]\n'+reviewRequest(job)
  ].filter(Boolean).join('\n\n'),job.dir,choice,{signal,chat:true,log:stepLog(step,save)})}finally{material.dispose()}
  step.finished=Date.now()
  if(result.model)step.model=result.model
  if(result.usage)step.usage=result.usage
  if(signal?.aborted)step.status='중단'
  else{
    health.record(reviewer,result)
    step.status=result.ok?'완료':result.limited?'한도 도달':result.auth?'인증 필요':'실패'
    step.text=result.text
    // Merged by item number: missing or downgraded answers never release an open item.
    if(result.ok)step.verdicts=mergeVerdicts(prior,result.text)
  }
  save()
  return !signal?.aborted&&result.ok?step.verdicts:null
}

// Bounded fix passes for [미충족] findings, each followed by a re-review from the same reviewer.
// `review` is the review step. It records how many of its findings a fix resolved, which proves they were real.
export async function fixUnmet({job,review,judged,limit,fixable,assign,recheck,onEdit,call,health,save,signal,context,over}){
  for(let pass=0;pass<limit&&fixable(judged).length&&!signal?.aborted&&!over();pass++){
    const open=fixable(judged)
    const assignment=assign(pass,open)
    if(!assignment)break
    const {name,handoff}=assignment
    const critique=open.map(v=>'[미충족] '+v.reason).join('\n').slice(0,4000)
    const fixed=await run({...job,mode:name,resuming:true,prompt:job.prompt+'\n\n교차 검토에서 아래 [미충족] 사항이 지적되었습니다. 해당 부분만 정확히 수정하세요:\n'+critique},
      save,[name],call,health,{signal,context,handoff,editRole:'수정',over})
    onEdit?.()
    if(fixed!=='완료')break
    const next=await recheck(review.name,judged)
    if(!next)break
    // A re-review keeps the order and title of the earlier items.
    const confirmed=judged.filter((v,i)=>v.status==='미충족'&&next[i]?.status==='충족'&&next[i].item===(v.item||v.reason)).length
    if(confirmed){review.confirmed=(review.confirmed||0)+confirmed;save()}
    judged=next
  }
  return judged
}
