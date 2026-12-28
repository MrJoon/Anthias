import {designOptions} from '../design/design-board.js'
import {validDesign} from '../design/design.js'
import {state} from '../state.js'

export async function handleDesignRoutes(req,reply,ctx,body){
  const {external,device,remote,validDevice,remoteDesign}=ctx
  if(req.url==='/design'){
    const {action,name}=body
    if(!validDesign(name))return reply(400)
    const allowed=()=>body.projectId===state.viewId()&&state.current()&&(!remote||state.viewId()===state.config.selected)&&name&&state.settings.design===name&&
      (!device||validDevice())&&(!remote||remoteDesign())&&state.settings.designOptions?.mode!=='off'
    if(['generate','refresh','list','clear'].includes(action)){
      if(remote&&(action==='clear'||action==='generate'&&body.count>state.settings.designOptions.count))return reply(403)
      if(!allowed())return reply(409)
      try{
        const rows=action==='list'?state.board.list(body.projectId,name):await state.board.update(body.projectId,name,body,allowed)
        if(!allowed())return reply(409)
        return reply(200,{rows})
      }catch{return reply(422)}
    }
    if(remote)return reply(403)
    if(action==='login'&&name==='stitch'){
      if(external)return reply(403)
      try{if(!await state.design.loginStitch())return reply(409)}catch{return reply(422)}
    }else if(action==='check'&&name){
      if(!await state.design.check(name,true))return reply(409)
      if(device&&!validDevice())return reply(401)
      if(!state.current())return reply(409,{error:'project'})
    }else if(action==='save'){
      try{
        const options=designOptions(body.options)
        if(external&&options.remote!==!!state.current().shareDesign)return reply(403)
        if(body.projectId!==undefined&&body.projectId!==state.viewId())return reply(409)
        if(options.remote&&!body.projectId)return reply(409)
        state.current().shareDesign=!!name&&options.mode!=='off'&&options.remote
        state.saveProjects()
        state.settings.designOptions={...options,remote:false}
      }catch{return reply(400)}
      state.settings.design=name
      state.saveSettings()
    }else return reply(400)
    return reply(200,state.designState())
  }
  return false
}
