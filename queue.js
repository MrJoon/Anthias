import {blocked} from './slots.js'
import {RETRY_MS,firstCheckAt} from './server/ai/exhaustion.js'

const MAX_QUEUE_SIZE=20
const MAX_TIMEOUT_MS=2_147_483_647

export const STATUS=Object.freeze({
  QUEUED:'대기열',
  RUNNING:'실행 중',
  CANCELLED:'취소됨'
})

function isLocalAuthorized(job){
  return job&&typeof job==='object'&&job.local!==false&&!job.remote&&job.authorized!==false
}

const isValidWhen=when=>Number.isSafeInteger(when)&&when>=0
const queued=job=>job?.status===STATUS.QUEUED&&isLocalAuthorized(job)

// New requests must also wait behind an older reservation in their session.
// A task that waits for quota holds nobody back, so it is skipped here and never counts as an older reservation.
export function waiting(jobs,job,now=Date.now()){
  const limited=job.status===STATUS.QUEUED&&job.limitWait
  if(limited&&limited.nextCheckAt>now)return 'limit'
  for(let i=jobs.length-1;i>=0;i--){
    const earlier=jobs[i]
    if(earlier===job)break
    if(queued(earlier)&&!earlier.limitWait&&earlier.projectId===job.projectId&&earlier.session===job.session)return 'session'
  }
  return blocked(jobs,job)||(limited?'limit':null)
}

// `check` tells whether a task waiting for quota can run now: {usable,pending?,agent?,reason?,windows?,resetAt?}.
// The other fields replace the shown reason while the task keeps waiting.
export function createQueue({jobs,currentId,active,launch,save,supports,check=job=>({usable:supports(job.mode,job)}),now=Date.now}){
  let timer,closed=false

  function schedule(delay){
    clearTimeout(timer)
    if(closed||!Number.isFinite(delay))return
    timer=setTimeout(pump,Math.min(delay,MAX_TIMEOUT_MS))
    timer.unref()
  }

  const enqueue=(job,when=0)=>add(job,when)

  function add(job,when,extra){
    if(closed||!isLocalAuthorized(job)||job.id==null||job.id===''||!isValidWhen(when))return false
    const projectId=job.projectId??currentId()
    if(projectId==null||projectId==='')return false
    const pending=jobs.filter(j=>j?.status===STATUS.QUEUED)
    if(pending.length>=MAX_QUEUE_SIZE||pending.some(j=>j.id===job.id))return false
    Object.assign(job,{status:STATUS.QUEUED,when,projectId},extra)
    jobs.unshift(job)
    save()
    schedule(0)
    return true
  }

  // Queues a task until its AI has quota again. `limit` is {agent,reason,windows,resetAt}.
  // `notBefore` is the start time the user asked for, which a reset must not bring forward.
  function reserve(job,{agent=null,reason='exhausted',windows=[],resetAt=null},notBefore=0){
    if(!isValidWhen(notBefore))return false
    const when=Math.max(firstCheckAt(resetAt,now()),notBefore)
    return add(job,when,{waiting:'limit',limitWait:{agent,reason,windows,resetAt,nextCheckAt:when,attempts:0}})
  }

  // Quota is still missing: keep the task and look again in five minutes, however often it takes.
  function defer(job,state){
    const {limitWait}=job
    for(const key of ['agent','reason','windows','resetAt'])if(state?.[key]!==undefined)limitWait[key]=state[key]
    limitWait.attempts++
    limitWait.nextCheckAt=job.when=now()+RETRY_MS
    job.waiting='limit'
  }

  // The wait is over. What it waited for and how often it was checked stays in the task record.
  function settle(job){
    if(!job.limitWait)return
    delete job.waiting
    job.limitWait.nextCheckAt=null
  }

  function cancel(id){
    const job=jobs.find(j=>j?.id===id&&j.status===STATUS.QUEUED)
    if(closed||!job)return false
    job.status=STATUS.CANCELLED
    settle(job)
    save()
    schedule(0)
    return true
  }

  function pump(){
    clearTimeout(timer)
    if(closed||active())return false
    const projectId=currentId()
    if(projectId==null||projectId==='')return false
    const seen=new Set()
    let started=false,changed=false,next=Infinity
    for(let i=jobs.length-1;i>=0;i--){
      const job=jobs[i]
      if(!queued(job)||job.projectId!==projectId||seen.has(job.session))continue
      if(!job.limitWait)seen.add(job.session)
      if(isValidWhen(job.when)&&job.when>now()){
        next=Math.min(next,job.when)
        continue
      }
      if(job.limitWait){
        const state=check(job)
        if(state?.pending)continue
        if(!state?.usable){
          defer(job,state)
          changed=true
          next=Math.min(next,job.when)
          continue
        }
      }
      const reason=blocked(jobs,job)
      if(reason||!supports(job.mode,job)){
        if(job.limitWait&&job.waiting!==(reason||'limit')){
          job.waiting=reason||'limit'
          changed=true
        }
        continue
      }
      settle(job)
      launch(job)
      started=true
    }
    if(started||changed)save()
    schedule(next-now())
    return started
  }

  function close(){
    closed=true
    clearTimeout(timer)
  }

  schedule(0)
  return {enqueue,reserve,cancel,pump,close}
}
