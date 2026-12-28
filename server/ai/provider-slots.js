export const PROVIDER_LIMIT=2

const providers=new Map()
export const interrupted=()=>({ok:false,text:'작업 중단'})

function waitTurn(queue,signal){
  return new Promise(resolve=>{
    const cancel=()=>{
      queue.splice(queue.indexOf(admit),1)
      resolve(false)
    }
    const admit=()=>{
      signal?.removeEventListener('abort',cancel)
      resolve(true)
    }
    queue.push(admit)
    signal?.addEventListener('abort',cancel,{once:true})
  })
}

export async function withProvider(name,{signal,log}={},call){
  if(signal?.aborted)return interrupted()
  if(!providers.has(name))providers.set(name,{running:0,queue:[]})
  const slots=providers.get(name)
  if(slots.running<PROVIDER_LIMIT)slots.running++
  else{
    log?.(name+' 사용 순서 대기')
    if(signal?.aborted||!await waitTurn(slots.queue,signal))return interrupted()
  }
  try{
    return signal?.aborted?interrupted():await call()
  }finally{
    // Hand the occupied slot directly to the oldest live waiter.
    const next=slots.queue.shift()
    if(next)next()
    else slots.running--
  }
}
