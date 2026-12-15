import {priority} from './public/allocation.js'
import {over} from './workflow.js'

export const policies=['balanced','quality','economy','quota','custom']
export function options(body,now=Date.now()){
  const {rounds=1,deadline=0,floor=0,strategy='balanced'}=body
  if(!Number.isInteger(rounds)||rounds<1||rounds>12||!policies.includes(strategy)||
    !Number.isSafeInteger(deadline)||deadline<0||deadline&&(deadline<=Math.max(now,body.when||0)||deadline>now+7*86400000)||
    !Number.isInteger(floor)||floor<0||floor>95)throw Error('실행 조건 오류')
  if(rounds>1&&(!deadline||!body.tokens&&!body.usd))throw Error('예산과 종료 시각 필요')
  return {rounds,deadline,floor,strategy}
}
export function canSpend(q,floor){
  if(!floor)return true
  const limits=[q?.five,q?.week,q?.planRemaining].filter(Number.isFinite)
  return limits.length>0&&Math.min(...limits)>floor
}
export function prioritize(rows,job,quota,reserve={}){
  const list=rows.filter(r=>canSpend(quota[r.name],job.floor))
  return list.some(r=>Number.isFinite(r.score))?priority(list,job.strategy,quota,reserve,job.weights):list
}
export function continuation(job){
  if(job.deadline&&Date.now()>=job.deadline||over(job))return
  if(job.instruction)return job.instruction
  if(!job.rounds||job.round>=job.rounds)return
  const last=job.steps.findLast(s=>s.status==='완료'&&['개발','수정'].includes(s.role))
  if(job.validation?.ok&&/\[목표 완료\]\s*$/.test(last?.text||''))return
  return {text:'목표에서 남은 요구사항을 점검한 다음 가장 중요한 미완료 항목을 구현하세요. 변경이 불필요하면 근거를 설명하고 종료하세요.'}
}
export function recordQuota(samples,quota,now=Date.now()){
  const values={}
  for(const [name,q] of Object.entries(quota)){
    if(Number.isFinite(q?.five))values[name]=q.five
  }
  if(Object.keys(values).length)samples.push({at:now,values})
  return samples.filter(s=>now-s.at<=86400000).slice(-300)
}
export function projection(samples,name,reset){
  const rows=samples.filter(s=>Number.isFinite(s.values[name]))
  const last=rows.at(-1)
  if(!last||!last.values[name])return
  let first=last
  for(let i=rows.length-2;i>=0;i--){
    if(rows[i].values[name]<first.values[name]||first.at-rows[i].at>900000)break
    first=rows[i]
  }
  const spent=first.values[name]-last.values[name]
  if(spent<=0||last.at-first.at<300000)return
  const at=last.at+Math.round((last.at-first.at)*last.values[name]/spent)
  return {at,beforeReset:Number.isFinite(reset)?at<reset:null,spent}
}

// Count actual file changes, not just files with a supported syntax checker.
export function conclude(job,hasPatch){
  if(job.status!=='완료')return
  const edits=job.steps.some(s=>s.role==='개발'&&s.status==='완료')
  const intent=job.prompt||''
  const question=/변경 없이|수정하지|수정 없이|계획만|설명만|분석만|계획을? 세워|어떻게.*[?？]$|\b(?:explain|read.only|plan only)\b/i.test(intent)
  const requested=!question&&/수정|추가(?!\s*(지시|질문|설명))|생성|구현|바꿔|고쳐|변경|삭제|리팩|만들|업데이트|적용해|\b(?:fix|implement|add|update|remove|create|refactor|change)\b/i.test(intent)
  if(!job.chat&&edits&&requested&&hasPatch!==true){
    job.noPatch=hasPatch===false
    job.status='검토 필요'
    job.note=hasPatch===false?'변경 요청이지만 기준 커밋과 차이가 없습니다. 기존 구현과 요청 충족 여부를 확인하세요.':'변경 내역을 확인하지 못했습니다.'
    return
  }
  if(job.steps.some(s=>s.status==='완료'&&s.handoff))job.outcome='대체 성공'
  else if(job.steps.some(s=>['실패','인증 필요','한도 도달'].includes(s.status)))job.outcome='일부 단계 실패'
}
