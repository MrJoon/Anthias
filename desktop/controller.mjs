import {setTimeout as delay} from 'node:timers/promises'
import {fault} from './i18n.mjs'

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

// The workspace window's own top frame on the local server, not a page it navigated to.
export function isWorkspaceSender(contents,event){
  if(!contents||event.sender!==contents)return false
  const frame=event.senderFrame
  return !!frame&&frame===activeMainFrame(contents)&&navigation(frame.url)==='local'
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
  const data=await response.json().catch(()=>null)
  if(!response.ok)throw Object.assign(Error(data?.tunnel?.error||'Anthias HTTP '+response.status),{status:response.status})
  if(!data)throw Object.assign(Error('Anthias HTTP '+response.status),{status:503})
  return data
}

const CONNECTION_CODES=new Set(['ECONNREFUSED','ECONNRESET','EPIPE','ECONNABORTED','UND_ERR_SOCKET','UND_ERR_CLOSED','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'])
export function isConnectionError(error){
  if(!error)return false
  if(error.status===503||error.message==='Anthias HTTP 503')return true
  if(error.name==='TypeError'||error.name==='TimeoutError'||error.name==='AbortError'||error instanceof SyntaxError)return true
  return CONNECTION_CODES.has(error.code)||CONNECTION_CODES.has(error.cause?.code)
}

export const tunnelActive=tunnel=>Boolean(tunnel?.installing||tunnel?.state==='starting'||tunnel?.state==='running')

export function nextExternalTunnel(current,{owned,action,tunnel}){
  if(owned)return false
  if(action==='refresh')return current
  return tunnelActive(tunnel)
}

export async function requireServer(available,action){
  if(!await available())throw fault('error.finishSetup')
  return action()
}

export async function openBrowserLink({available,link,openExternal}){
  return requireServer(available,async()=>{
    const url=await link()
    try{await openExternal(url)}
    catch{throw fault('error.openBrowser')}
  })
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
    if(!secret)throw fault('error.localKey')
    const state=await request(secret,'/state',undefined,fetchImpl)
    if(state.bootId&&Array.isArray(state.providers))return state
  }
  throw fault('error.port')
}

// Turns remote access on for the first server that gets ready, and never again
// during this run, so a server restart does not undo a later choice to turn it off.
export function remoteOnce(enabled,start){
  let done=false
  return async state=>{
    if(done)return
    done=true
    // A tunnel that is already up belongs to whoever started it.
    if(!enabled()||['starting','running'].includes(state.tunnel?.state))return
    await start()
  }
}

// Turns remote access on. Without cloudflared it asks first, and only a yes installs it.
// A long installation goes on after the first answer, so `status` is asked until it ends.
export async function turnOnRemote({tunnel,confirm,status,onInstalled=()=>{},stopped=()=>false,wait=delay,retries=15}){
  let next=await tunnel('refresh')
  let disconnected=false
  if(!next.installing){
    if(next.installed||!next.installable)return tunnel('start')
    if(!await confirm()||stopped())return null
    try{
      next=await tunnel('install')
    }catch(error){
      if(stopped())return null
      if(!isConnectionError(error))throw error
      disconnected=true
      next={installing:true,state:'stopped'}
    }
  }
  let missed=0
  while((next.installing||next.state==='starting')&&!stopped()){
    await wait(1000)
    if(stopped())break
    try{
      next=await status()
      missed=0
      if(next.installing||next.state==='starting')disconnected=false
    }catch(error){
      if(stopped())break
      if(!isConnectionError(error))throw error
      disconnected=true
      if(++missed>retries)throw fault('error.remoteInterrupted')
    }
  }
  if(stopped())return next
  if(next.state==='error')throw Error(next.error)
  if(next.state==='running'){
    onInstalled()
    return next
  }
  if(disconnected)throw fault('error.remoteInterrupted')
  return next
}

// Checks Git and AI tools, running direct verification when Git is not installed yet.
export async function checkTools({
  action='refresh',name,gitState,summarize,discover,verify,verified,startServer,api,knownTool
}){
  const git=gitState()
  if(!git.installed){
    if(action==='test'){
      if(!knownTool(name))throw fault('error.tool')
      if(!await verify(name))throw fault('error.testFailed')
      verified.add(name)
    }
    const summary=summarize((await discover({},verified)).providers,false)
    return git.license?{...summary,notice:'setup.xcodeLicense'}:summary
  }
  await startServer()
  let busy=false
  try{await api('/providers',{action,name})}
  catch(error){
    if(action==='test'){
      if(error.status===409||error.message==='Anthias HTTP 409')throw fault('error.testBusy')
      if(error.status===422||error.message==='Anthias HTTP 422')throw fault('error.testFailed')
      throw error
    }
    if(error.status!==409&&error.message!=='Anthias HTTP 409')throw error
    busy=true
  }
  const summary=summarize((await api('/state')).providers,true)
  return busy?{...summary,busy:true,notice:'setup.checkBusy'}:summary
}

export function installNotice(name,result){
  const found=name==='Git'?result.git:result.rows.some(row=>row.name===name&&row.installed)
  if(found)return 'setup.installed'
  if(result.busy)return 'setup.installedWait'
  return result.notice||'setup.notFound'
}

const MAX_INSTALL_LOG=12000

// Tracks an in-progress setup installation across window closes and reopens.
export function createInstallSession({onChange=()=>{},onLog=()=>{},onDone=()=>{}}={}){
  let active=false,name=null,canceling=false,log='',controller=null,promise=null,lastCheck=null
  const snapshot=()=>({active,name,canceling,log,lastCheck})
  return {
    get active(){return active},
    get running(){return promise},
    snapshot,
    rememberCheck(result){
      if(result?.rows)lastCheck=result
    },
    begin(toolName,run){
      if(promise)throw fault('error.busy')
      controller=new AbortController()
      name=toolName
      canceling=false
      log=''
      const markStarted=()=>{
        active=true
        onChange(snapshot())
      }
      const append=chunk=>{
        log=(log+chunk).slice(-MAX_INSTALL_LOG)
        onLog(chunk)
      }
      promise=(async()=>{
        try{
          const outcome=await run({signal:controller.signal,markStarted,append})
          if(outcome?.rows)lastCheck=outcome
          const finished=active
          active=false
          canceling=false
          if(finished)onDone({...outcome,name:toolName})
          return outcome
        }catch(error){
          const finished=active
          active=false
          canceling=false
          if(finished)onDone({error:error.message,faultKey:error.key,name:toolName})
          throw error
        }finally{
          controller=null
          promise=null
        }
      })()
      return promise
    },
    cancel(){
      if(!active||!controller||canceling)return false
      canceling=true
      onChange(snapshot())
      controller.abort()
      return true
    },
    abort(){
      controller?.abort()
    }
  }
}

export function supervise({detect,launch,onReady,onExit,onError,wait=delay}){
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
      onExit?.()
      if(stopping)return
      if(code===0)failures=0
      if(++failures>4)return onError(fault('error.start'))
      void wait(500*failures).then(()=>start()).catch(onError)
    })
    current.once('error',error=>{
      if(child===current){
        child=null
        onExit?.()
        onError(error)
      }
    })
    for(let i=0;i<100&&child===current&&!stopping;i++){
      const state=await detect()
      if(state)return state
      await wait(150)
    }
    if(child===current&&!stopping)throw fault('error.response')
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
