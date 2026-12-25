// Keep the drain boundary in memory. All queued jobs stay in the normal jobs file,
// so a fresh process (or cancellation) automatically releases the newer ones.
export function createRestart({pending,shutdown,clock=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}){
  let waiting,scheduledAt,deadline,timer

  function state(){
    return waiting?{scheduledAt,deadline,running:waiting.size}:null
  }
  function cancel(){
    clearTimer(timer)
    timer=waiting=undefined
  }
  function stop(){
    cancel()
    shutdown()
  }
  function schedule({wait=30,now=false}){
    if(!Number.isFinite(wait)||wait<1||wait>120||typeof now!=='boolean')return null
    // Renewing the deadline must never admit work held by the first request.
    waiting??=new Set(pending())
    scheduledAt=clock()
    deadline=scheduledAt+(now?0:wait*60000)
    clearTimer(timer)
    // Even an idle or immediate restart runs after the HTTP handler sends its reply.
    timer=setTimer(stop,now||!waiting.size?0:deadline-scheduledAt)
    return state()
  }
  function finished(job){
    if(waiting?.delete(job)&&!waiting.size)stop()
  }
  return {schedule,cancel,state,finished,allows:job=>!waiting||waiting.has(job),get draining(){return !!waiting}}
}
