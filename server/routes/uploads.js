import {stage,discard} from '../files/attachments.js'
import {upload} from '../files/uploads.js'
import {clearDirtyCache} from '../projects/workspace.js'
import {state} from '../state.js'

export async function handleUploadRoutes(req,reply,ctx,body){
  const {external,remote,slackSession,access}=ctx
  if(req.url==='/upload'){
    if(body.projectId!==state.viewId())return reply(409)
    const created=state.creationResults.get(slackSession||access)
    if(body.createdId!==undefined&&(!remote||created?.status!=='created'||created.id!==body.createdId))return reply(409)
    const target=body.createdId===undefined?state.current():state.config.items.find(p=>p.id===created.id)
    if(!target||remote&&(state.current().policy?.allowRemote===false||
      (target===state.current()?!access.direct:state.creationMode()==='off')))return reply(403)
    if(state.managing)return reply(409)
    if(body.staged===true){
      // Only this PC may name a path; a remote client could otherwise read any file.
      if(target!==state.current()||body.path!==undefined&&external)return reply(403)
      try{
        if(body.discard!==undefined){discard(state.base,state.viewId(),body.discard);return reply(200)}
        return reply(201,stage(state.base,state.viewId(),body,state.jobs.flatMap(j=>(j.attachments||[]).map(a=>a.id))))
      }catch{return reply(400)}
    }
    try{
      const code=upload(target.root,body)
      clearDirtyCache(target.root)
      return reply(code)
    }catch{return reply(400)}
  }
  return false
}
