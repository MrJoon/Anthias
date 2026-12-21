import {blocked} from './slots.js'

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
export function waiting(jobs,job){
  for(let i=jobs.length-1;i>=0;i--){
    const earlier=jobs[i]
    if(earlier===job)break
    if(queued(earlier)&&earlier.projectId===job.projectId&&earlier.session===job.session)return 'session'
  }
  return blocked(jobs,job)
}

export function createQueue({jobs,currentId,active,launch,save,supports}){
  let timer,closed=false

  function schedule(delay){
    clearTimeout(timer)
    if(closed||!Number.isFinite(delay))return
    timer=setTimeout(pump,Math.min(delay,MAX_TIMEOUT_MS))
    timer.unref()
  }

  function enqueue(job,when=0){
    if(closed||!isLocalAuthorized(job)||job.id==null||job.id===''||!isValidWhen(when))return false
    const projectId=job.projectId??currentId()
    if(projectId==null||projectId==='')return false
    const pending=jobs.filter(j=>j?.status===STATUS.QUEUED)
    if(pending.length>=MAX_QUEUE_SIZE||pending.some(j=>j.id===job.id))return false
    Object.assign(job,{status:STATUS.QUEUED,when,projectId})
    jobs.unshift(job)
    save()
    schedule(0)
    return true
  }

  function cancel(id){
    const job=jobs.find(j=>j?.id===id&&j.status===STATUS.QUEUED)
    if(closed||!job)return false
    job.status=STATUS.CANCELLED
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
    let started=false,next=Infinity
    for(let i=jobs.length-1;i>=0;i--){
      const job=jobs[i]
      if(!queued(job)||job.projectId!==projectId||seen.has(job.session))continue
      seen.add(job.session)
      if(isValidWhen(job.when)&&job.when>Date.now()){
        next=Math.min(next,job.when)
        continue
      }
      if(blocked(jobs,job)||!supports(job.mode,job))continue
      launch(job)
      started=true
    }
    if(started)save()
    schedule(next-Date.now())
    return started
  }

  function close(){
    closed=true
    clearTimeout(timer)
  }

  schedule(0)
  return {enqueue,cancel,pump,close}
}
