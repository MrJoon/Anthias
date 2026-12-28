import {Worker} from 'node:worker_threads'

export const PDF_TIMEOUT=20_000
const MAX_PAGES=200

// Empty text means file only. An explicit overflow must instead refuse the entire submission.
// Parsing can block for a long time without yielding, so it runs in a worker the timer can terminate.
export function pdfText(bytes,{timeout=PDF_TIMEOUT,maxPages=MAX_PAGES,maxChars=Infinity,signal}={}){
  return new Promise(resolve=>{
    if(signal?.aborted||timeout<=0)return resolve('')
    let worker,timer,settled=false
    const stop=()=>finish('')
    const finish=text=>{
      // Terminating the worker also fires 'exit', which must not replace the first result.
      if(settled)return
      settled=true
      clearTimeout(timer)
      signal?.removeEventListener('abort',stop)
      const done=()=>resolve(text)
      if(worker)worker.terminate().then(done,done)
      else done()
    }
    try{
      // The copy keeps the caller's bytes intact; stdout and stderr are held back as the library logs there.
      const data=new Uint8Array(bytes)
      worker=new Worker(new URL('./pdf-text-worker.js',import.meta.url),{
        workerData:{data,maxPages,maxChars},transferList:[data.buffer],
        execArgv:['--no-addons'],stdout:true,stderr:true,resourceLimits:{maxOldGenerationSizeMb:512}
      })
      worker.once('message',finish)
      worker.once('error',stop)
      worker.once('exit',stop)
      signal?.addEventListener('abort',stop,{once:true})
      timer=setTimeout(stop,timeout)
    }catch{stop()}
  })
}
