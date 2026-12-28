import {setTimeout as delay} from 'node:timers/promises'

export const origin='http://127.0.0.1:4317'
export const setupUrl=new URL('./setup.html',import.meta.url).href

export function navigation(value){
  try{
    const url=new URL(value)
    if(url.username||url.password)return 'blocked'
    if(url.origin===origin&&url.protocol==='http:')return 'local'
    if(['http:','https:'].includes(url.protocol))return 'external'
  }catch{}
  return 'blocked'
}

function activeMainFrame(contents){
  if(!contents||contents.isDestroyed())return null
  const frame=contents.mainFrame
  return frame&&!frame.isDestroyed()&&!frame.detached?frame:null
}

export function isSetupSender(contents,event){
  if(!contents||event.sender!==contents)return false
  const frame=event.senderFrame
  return !!frame&&frame===activeMainFrame(contents)&&frame.url===setupUrl
}

export function permissionPolicy(contents,local){
  function request(sender,permission,details){
    return local===true&&sender===contents&&permission==='notifications'&&
      details?.isMainFrame===true&&navigation(details.requestingUrl)==='local'&&
      navigation(activeMainFrame(contents)?.url)==='local'
  }
  // Electron supplies a separate requesting origin only for permission checks.
  function check(sender,permission,requestingOrigin,details){
    return navigation(requestingOrigin)==='local'&&request(sender,permission,details)
  }
  return {check,request}
}

export async function request(key,path,body,fetchImpl=fetch){
  const response=await fetchImpl(origin+path,{
    redirect:'error',signal:AbortSignal.timeout(30000),
    method:body?'POST':'GET',body:JSON.stringify(body),
    headers:{authorization:'Bearer '+key,origin,'content-type':'application/json'}
  })
  const data=await response.json()
  if(!response.ok)throw Error(data.tunnel?.error||'Anthias HTTP '+response.status)
  return data
}

// Check the anonymous challenge before sending the local key. A foreign
// listener, a bad key or a timeout must never trigger another server.
export async function probe(key,fetchImpl=fetch){
  let response
  try{
    response=await fetchImpl(origin+'/state',{redirect:'error',signal:AbortSignal.timeout(2000)})
  }catch(error){
    if(error.cause?.code==='ECONNREFUSED')return null
    throw error
  }
  if(response.status===401&&(await response.json()).local===true){
    const secret=typeof key==='function'?key():key
    if(!secret)throw Error('Anthias 로컬 키를 찾을 수 없습니다.')
    const state=await request(secret,'/state',undefined,fetchImpl)
    if(state.bootId&&Array.isArray(state.providers))return state
  }
  throw Error('4317 포트의 Anthias를 인증할 수 없습니다.')
}

export function supervise({detect,launch,onReady,onError,wait=delay}){
  let child,stopping=false,starting,failures=0,bootId
  async function connect(){
    const existing=await detect()
    if(stopping)return
    if(existing||child)return existing
    const current=await launch()
    if(stopping){
      current.kill()
      return
    }
    child=current
    current.once('exit',code=>{
      if(child!==current)return
      child=null
      if(stopping)return
      if(code===0)failures=0
      if(++failures>4)return onError(Error('서버를 시작할 수 없습니다.'))
      void wait(500*failures).then(()=>start()).catch(onError)
    })
    current.once('error',error=>{
      if(child===current){
        child=null
        onError(error)
      }
    })
    for(let i=0;i<100&&child===current&&!stopping;i++){
      const state=await detect()
      if(state)return state
      await wait(150)
    }
    if(child===current&&!stopping)throw Error('서버가 응답하지 않습니다.')
  }
  function start(){
    if(stopping)return
    starting??=connect().then(state=>{
      if(state&&!stopping&&state.bootId!==bootId){
        bootId=state.bootId
        onReady(state)
      }
      return state
    }).finally(()=>{starting=null})
    return starting
  }
  async function stop(){
    stopping=true
    if(!child)return
    const current=child
    await new Promise(resolve=>{
      const timer=setTimeout(()=>{current.kill('SIGKILL');resolve()},7000)
      current.once('exit',()=>{clearTimeout(timer);resolve()})
      current.kill()
    })
  }
  return {start,stop,get owned(){return !!child}}
}
