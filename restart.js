// Keep the drain boundary in memory. All queued jobs stay in the normal jobs file,
// so a fresh process (or cancellation) automatically releases the newer ones.
export function createRestart({pending,shutdown,clock=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}){
  // Everything pending at the first request. A renewed deadline can change which of it is waited for.
  let held,scheduledAt,deadline,timer

  // A queued job reserved for after the deadline cannot start in time. It stays queued for the new process.
  // Neither does one waiting for quota: each check only moves it five minutes on, until the deadline is spent.
  const due=job=>!(job.status==='대기열'&&(job.when>deadline||job.waiting==='limit'))
  const waiting=()=>[...held].filter(due).length

  function state(){
    return held?{scheduledAt,deadline,running:waiting()}:null
  }
  function cancel(){
    clearTimer(timer)
    timer=held=undefined
  }
  function stop(){
    cancel()
    shutdown()
  }
  function schedule({wait=30,now=false}){
    if(!Number.isFinite(wait)||wait<1||wait>120||typeof now!=='boolean')return null
    // Renewing the deadline must never admit work held by the first request.
    held??=new Set(pending())
    scheduledAt=clock()
    deadline=scheduledAt+(now?0:wait*60000)
    clearTimer(timer)
    // Even an idle or immediate restart runs after the HTTP handler sends its reply.
    timer=setTimer(stop,now||!waiting()?0:deadline-scheduledAt)
    return state()
  }
  function finished(job){
    if(held?.delete(job)&&!waiting())stop()
  }
  return {schedule,cancel,state,finished,allows:job=>!held||held.has(job)&&due(job),get draining(){return !!held}}
}
