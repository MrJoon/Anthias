import {needsPin} from '../remote/devices.js'
import {setTimeout as delay} from 'node:timers/promises'
import {state} from '../state.js'

// A slow download must not hold the request until a browser or the desktop app gives up on it.
const INSTALL_REPLY=20000

export function handleCancelRestart(reply,ctx){
  const {localOrOwner}=ctx
  if(!localOrOwner)return reply(403)
  if(state.shuttingDown)return reply(503,state.restarting)
  if(state.restart.draining){
    state.restart.cancel()
    state.queue.pump()
  }
  return reply(200,{restart:null})
}

export function handleRestart(req,reply,ctx,body,pinRefusal){
  const {trusted,localOrOwner}=ctx
  if(!localOrOwner)return reply(403)
  if(state.shuttingDown)return reply(503,state.restarting)
  if(trusted&&needsPin(req.url,body)){
    const refused=pinRefusal()
    if(refused)return reply(refused,refused===428?{error:'confirm',reason:'바로 재시작하려면 소유자 확인 암호가 필요합니다.'}:undefined)
  }
  const plan=!Array.isArray(body)&&state.restart.schedule(body)
  return plan?reply(200,{restart:plan}):reply(400)
}

export function handleDevices(reply,body){
  if(body.action==='list')return reply(200,{devices:state.accessList.list()})
  if(body.action==='revoke'){state.accessList.revoke(body.id);state.mobile.revoke(body.id);return reply(200)}
  if(body.action!=='issue'||body.projectId!==state.config.selected)return reply(400)
  try{return reply(201,state.accessList.issue(body,state.config.selected))}catch{return reply(400)}
}

export async function handleRemoteRoutes(req,reply,ctx,body){
  const {device,trusted,remote,external}=ctx
  if(trusted&&(req.url==='/enroll'||req.url==='/push')){
    try{
      if(req.url==='/push')return reply(200,await state.mobile.push(device.id,body))
      if(new URL(req.headers.origin).host!==req.headers.host)return reply(403)
      return reply(200,await state.mobile.auth(req.headers.origin,body,device.id))
    }catch{return reply(422)}
  }
  if(!remote&&req.url==='/slack'){
    if(body.projectId!==undefined&&body.projectId!==state.config.selected)return reply(409)
    try{
      const target=state.slack
      const result=await target.configure(body)
      if(target!==state.slack)return reply(409)
      if(result===200&&body.action==='notifications')target.observeQuota(state.quota)
      return reply(result)
    }
    catch{return reply(500)}
  }
  if(req.url==='/tunnel'){
    if(external||remote)return reply(403)
    const {action}=body
    if(action==='start'){
      try{
        const next=await state.tunnel.start()
        return reply(next.state==='running'?200:422,{tunnel:next})
      }catch{
        return reply(422,{tunnel:{...state.tunnel.status(),state:'error',error:'터널을 시작하지 못했습니다.'}})
      }
    }
    if(action==='install'){
      try{
        const timer=new AbortController()
        const next=await Promise.race([
          state.tunnel.install(),
          delay(INSTALL_REPLY,null,{signal:timer.signal,ref:false}).catch(()=>null)
        ]).finally(()=>timer.abort())??state.tunnel.status()
        // 202: still going on. The caller follows the tunnel in /state.
        return reply(next.installing||next.state==='starting'?202:next.state==='error'?422:200,{tunnel:next})
      }catch{
        return reply(422,{tunnel:{...state.tunnel.status(),state:'error',error:'터널을 시작하지 못했습니다.'}})
      }
    }
    if(action==='stop')return reply(200,{tunnel:await state.tunnel.stop()})
    if(action==='refresh')return reply(200,{tunnel:await state.tunnel.refresh()})
    return reply(400)
  }
  if(!remote && req.url==='/grant'){
    if(!['request','away','revoke'].includes(body.action)) return reply(400)
    const away=body.action==='away'
    const {hours=away?1:8,limit=3}=body
    if(![1,8,24].includes(hours)||![3,10,20].includes(limit))return reply(400)
    state.grant=body.action==='revoke'?null:{
      secret:state.newKey(), expires:Date.now()+hours*3600000, remaining:away?limit:0
    }
    return reply(200)
  }
  return false
}
