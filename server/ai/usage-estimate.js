import {tightestWindow} from '../../public/routing.js'

const fields={five:'five',week:'week',plan:'planRemaining'}
const legacy={five:'quotaUsed',week:'weekUsed'}

// A meter covers the entire job. One reading is one sample, normalized by
// calls to this AI. Refused or skipped steps consumed no quota.
export function estimateUsage(jobs,name,window){
  const samples=[]
  for(const job of jobs){
    const {meter,steps}=job
    const row=meter?.rows?.[name]?.[window]
    if(meter?.reason||row?.reason||meter?.used&&!meter.used.includes(name))continue
    if(row&&(row.start!==undefined||row.end!==undefined)&&
      (!Number.isFinite(row.start)||!Number.isFinite(row.end)||row.end>row.start))continue
    // Never resurrect a rejected meter reading via the older per-job totals.
    const delta=meter?row?.delta:job[legacy[window]]?.[name]
    if(!Number.isFinite(delta)||delta<=0||delta>100)continue
    const calls=steps?.length?steps.filter(s=>s.name===name&&
      !['한도 도달','인증 필요','보류','실행 중'].includes(s.status)&&
      !(['중단','실패'].includes(s.status)&&!s.usage)).length:1
    if(calls)samples.push(delta/calls)
  }
  if(samples.length<3)return window==='five'?2:1
  // Nearest-rank P75: the ceil(0.75 * n)-th observation in ascending order.
  return samples.sort((a,b)=>a-b)[Math.ceil(samples.length*.75)-1]
}

// Called only after the current balance has cleared the reserve. Keep the
// measured balance separate: even a projected zero is a hold, not exhaustion.
export function estimatedHold(jobs,name,q,reserve,now=Date.now()){
  if(!(reserve>0))return
  const projected={...q},estimates={}
  for(const [window,field] of Object.entries(fields)){
    if(!Number.isFinite(q?.[field]))continue
    estimates[window]=estimateUsage(jobs,name,window)
    projected[field]-=estimates[window]
  }
  const tight=tightestWindow(projected,reserve,now)
  if(!tight||tight.margin>0)return
  const window=tight.key,floor=Math.round(tight.effective)
  // Legacy clients format "remaining" as an already reached limit. Use
  // remainingBefore so they display the full projected exclusion detail.
  const remainingBefore=Math.round(q[fields[window]])
  const estimate=Math.round(estimates[window]*100)/100
  return {name,reserve,window,floor,remainingBefore,estimate,
    detail:`보존 한도 적용 중 (설정 ${reserve}%, 지금 기준 ${floor}%, 남은 ${remainingBefore}%, 이번 작업 예상 ${estimate}%p 포함)`}
}
