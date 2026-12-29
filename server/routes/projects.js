import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import {policy as routingPolicy} from '../../providers/index.js'
import {normalizeEffort,resolveDepth} from '../../public/depth.js'
import {capture,deployments,deploy} from '../projects/delivery.js'
import {devAction} from '../projects/devtools.js'
import {browse,repoInfo} from '../projects/explorer.js'
import {github,githubDetail,environment,resource,localModel,connectorPort} from '../projects/hub.js'
import {exportHistory,mergeByDate,readHistory} from '../projects/history.js'
import * as manage from '../projects/management.js'
import {git,clearDirtyCache,project as register} from '../projects/workspace.js'
import {state} from '../state.js'

export function handleFiles(req,reply){
  try{
    const url=new URL(req.url,'http://127.0.0.1')
    const path=url.searchParams.get('path')
    const root=state.current().root
    return reply(200,path?browse(root,path):{...browse(root,''),...repoInfo(root)})
  }catch{return reply(400)}
}

export async function handleProjectRoutes(req,reply,ctx,body){
  const {external,device,remote,slackSession,access,requester}=ctx
  if(!remote&&req.url==='/hub'){
    const project=state.current(),actor=device?.name||'PC'
    if(body.projectId!==project.id)return reply(409)
    try{
      const prefs=state.center.get(project.id)
      if(body.action==='connectors'){
        if(external||typeof body.mcp!=='number')return reply(403)
        if(body.mcp)connectorPort(body.mcp,[state.port,state.port+1])
      }
      if(body.action==='mcp'){
        if(!prefs.mcp)return reply(403)
        return reply(200,await resource(prefs.mcp,body.uri,[state.port,state.port+1]))
      }
      if(body.action==='ollama'){
        if(!prefs.ollama||[state.port,state.port+1].includes(11434))return reply(403)
        const result=await localModel(body)
        if(body.model)state.center.log(project.id,actor,'ollama',body.model)
        return reply(200,result)
      }
      if(body.action==='githubDetail')return reply(200,await githubDetail(project.root,body.kind,body.number))
      if(['issues','ci','prs'].includes(body.action))return reply(200,{rows:await github(project.root,body.action)})
      if(body.action==='environment')return reply(200,{rows:await environment(project.root)})
      if(body.action==='group')return reply(200,state.center.group(project.id,body.ids,state.enqueueFor(project),actor))
      if(body.action==='run')return reply(200,state.center.launch(project.id,body.id,state.scoped(),state.enqueueFor(project),actor))
      const result=state.center.update(project.id,body,actor,state.scoped(),device?.id)
      return reply(200,result)
    }catch{return reply(422)}
  }
  if(remote&&req.url==='/project-create'){
    if(body.projectId!==state.viewId()||state.creationMode()==='off'||Object.keys(body).some(k=>!['projectId','name'].includes(k)))return reply(403)
    if(state.managing||state.pendingCreation()||state.switchRequest&&state.creationMode()==='ask')return reply(409)
    try{
      manage.checkCreationName(body.name)
      if(state.creationMode()==='ask'){
        state.creationRequest={name:body.name,owner:slackSession||access,id:randomUUID(),expires:Math.min(Date.now()+600000,access.expires)}
        state.creationResults.delete(slackSession||access)
        return reply(202)
      }
      if(state.active()||!await state.createFromName(body.name,slackSession||access))return reply(409)
      return reply(201)
    }catch{return reply(400)}
  }
  if(remote&&req.url==='/switch-request'){
    if(state.pendingCreation()||state.switchRequest&&state.switchRequest!==body.id)return reply(409)
    if(body.projectId!==state.viewId()||!requester||!state.config.items.some(p=>p.id===body.id&&p.policy?.listed&&p.id!==state.viewId()))return reply(403)
    state.switchRequest=body.id
    return reply(202)
  }
  if(!remote&&req.url==='/manage'){
    if(body.projectId!==state.viewId()||state.managing)return reply(409)
    const {action}=body, rows=state.scoped(), item=state.config.items.find(p=>p.id===body.id)
    const protectedRoots=[...state.config.items,...(state.config.detached||[])].map(p=>p.root)
    try{
      if(action==='repos')return reply(200,{repos:await manage.repositories()})
      if(action==='environment')return reply(200,manage.environment(state.current().root))
      if(action==='export')return reply(200,{version:1,settings:manage.backup(state.settings)})
      if(action==='historyExport')return reply(200,exportHistory({project:state.current(),jobs:state.jobs,sessions:state.sessionMemory.entriesOf(state.viewId())}))
      if(action==='dismiss'){state.switchRequest=null;return reply(200)}
      if(state.active())return reply(409)
      if(action==='historyImport'){
        if(state.jobs.some(j=>j.status==='실행 중'))return reply(409)
        const {jobs,sessions}=readHistory(body.history,{projectId:state.viewId(),jobs:state.jobs,sessionMemory:state.sessionMemory})
        const before=[...state.jobs],memory=state.sessionMemory.add(sessions)
        const replace=list=>{state.jobs.length=0;for(const job of list)state.jobs.push(job)}
        // Chats and their memory arrive together or not at all.
        try{
          replace(mergeByDate(before,jobs))
          state.save()
        }catch(error){
          replace(before)
          memory.undo()
          throw error
        }
        return reply(200,{jobs:jobs.length,sessions:memory.count})
      }
      if(action==='creationPolicy'){
        if(!['off','ask','direct'].includes(body.mode))return reply(400)
        const root=body.mode==='off'?undefined:manage.creationFolder(body.root)
        state.current().creation={mode:body.mode,root}
        if(state.viewId()===state.config.selected)state.creationRequest=null
        state.saveProjects()
      }else if(action==='creationDecision'){
        const pendingReq=state.pendingCreation()
        if(state.viewId()!==state.config.selected||!pendingReq||pendingReq.id!==body.id||state.creationMode()!=='ask')return reply(409)
        if(body.approve===true){
          if(!await state.createFromName(pendingReq.name,pendingReq.owner))return reply(409)
        }else state.creationResults.set(pendingReq.owner,{name:pendingReq.name,status:'denied'})
        state.creationRequest=null
      }else if(action==='restore'){
        // These settings apply to every project.
        if(state.jobs.some(j=>j.status==='실행 중'))return reply(409)
        if(body.backup?.version!==1)return reply(400)
        Object.assign(state.settings,manage.backup(body.backup.settings))
        state.settings.routing=routingPolicy(state.settings.routing)
        state.settings.effort=normalizeEffort(state.settings.effort)
        state.settings.depth=resolveDepth(state.settings)
        state.settings.limitAction=manage.limitAction(state.settings.limitAction??'ask')
        state.saveSettings()
        await state.scan()
      }else if(action==='thread'){
        const from=body.thread?.session,renaming=body.thread?.action==='rename'
        // Never overwrite another session's memory, even one without visible tasks.
        if(renaming&&typeof body.thread.name==='string'&&state.sessionMemory.exists(state.viewId(),body.thread.name.trim()))return reply(409)
        const group=manage.manageThread(rows,body.thread)
        if(renaming)state.sessionMemory.rename(state.viewId(),from,group[0].session)
        if(body.thread.action==='delete'){
          for(const job of group)state.jobs.splice(state.jobs.indexOf(job),1)
          for(const isRemote of [false,true])state.sessionMemory.clear({projectId:state.viewId(),session:from,remote:isRemote})
        }
        state.save()
      }else if(action==='storage')return reply(200,manage.storage(rows.filter(j=>!j.appliedHash),null,protectedRoots))
      else if(action==='clean'){
        if(!Array.isArray(body.ids)||body.ids.some(id=>typeof id!=='string'))return reply(400)
        try{manage.storage(rows.filter(j=>!j.appliedHash),body.ids,protectedRoots)}finally{state.save()}
      }else if(action==='logs'){
        for(const j of rows.filter(j=>!manage.busy(j)))for(const step of j.steps)delete step.events
        state.save()
      }else if(action==='install'||action==='create'||action==='clone'){
        state.managing=true
        try{
          if(action==='install'){
            await manage.install(state.current().root)
            clearDirtyCache(state.current().root)
          }
          else{
            if(action==='clone'&&!body.slug)return reply(400)
            const target=action==='create'&&body.name!==undefined
              ?manage.creationPath(manage.creationFolder(body.parent||state.current().creation?.root),body.name):body.path
            const created=await manage.createProject(target,action==='clone'?body.slug:undefined)
            state.config.items.push(created)
            state.saveProjects()
            return reply(200,{id:created.id})
          }
        }finally{state.managing=false;state.queue.pump()}
      }else if(item){
        if(action==='rename')item.name=manage.title(body.name)
        else if(action==='favorite')item.favorite=!item.favorite
        else if(action==='policy'&&item===state.current()){
          item.policy=manage.policy(body.policy)
          if(item.id===state.config.selected&&!item.policy.allowRemote)state.creationRequest=null
        }
        else if(action==='remove'){
          if(item===state.current()||item.id===state.config.selected||state.active(item.id)||state.jobs.some(j=>j.projectId===item.id&&manage.busy(j)))return reply(409)
          state.config.items.splice(state.config.items.indexOf(item),1)
          ;(state.config.detached??=[]).push(item)
          state.queues.get(item.id)?.close()
          state.queues.delete(item.id)
        }else return reply(400)
        if(!item.policy?.listed||action==='remove')if(state.switchRequest===item.id)state.switchRequest=null
        state.saveProjects()
      }else return reply(400)
      return reply(200)
    }catch{return reply(400)}
  }
  if(!remote&&req.url==='/capture'){
    if(body.projectId!==state.viewId())return reply(409)
    let root=state.current().root
    if(body.id!==undefined){
      const job=state.scoped().find(j=>j.id===body.id)
      if(!job?.dir||job.chat||!job.baseCommit)return reply(409)
      root=job.dir
      if(body.action==='preview.stop'||body.action==='preview.start'){
        if(body.action==='preview.start'&&(state.active()||job.applied||job.parts&&!job.merged))return reply(409)
        try{return reply(200,await devAction(root,{action:body.action}))}catch{return reply(422)}
      }
    }
    try{return reply(200,await capture(root,body.device,[state.port,state.port+1],body,device?.id||'local'))}catch{return reply(422)}
  }
  if(!remote&&req.url==='/deploy'){
    if(body.projectId!==state.viewId()||state.active())return reply(409)
    try{
      const root=state.current().root
      if(body.action==='list')return reply(200,{names:deployments(root),commit:git(root,['rev-parse','HEAD']).trim(),branch:git(root,['branch','--show-current']).trim()})
      if(body.action!=='run')return reply(400)
      return reply(202,await deploy(root,body.name,body.commit))
    }catch{return reply(409)}
  }
  if(!remote&&req.url==='/dev'){
    if(body.projectId!==state.viewId()||state.active())return reply(409)
    try{
      const result=await devAction(state.current().root,(( {projectId,...args} )=>args)(body))
      clearDirtyCache(state.current().root)
      return reply(200,result)
    }catch(e){return reply(400,{error:e.message})}
  }
  if(!remote && req.url==='/project'){
    if(state.managing) return reply(409)
    if(body.action!==undefined&&!['register','default'].includes(body.action))return reply(400)
    try{
      // Stage everything first; only mutate live state after the registry write succeeded.
      let selected=state.config.items.find(p=>p.id===body.id)
      if(body.action==='default'){
        if(!selected)return reply(409,{error:'project'})
        if(selected.id===state.config.selected)return reply(200)
      }
      let items=state.config.items, detached=state.config.detached
      if(!selected){
        const item=register(body.path)
        selected=items.find(p=>p.root===item.root)
        if(!selected){
          selected=detached?.find(p=>p.root===item.root)||item
          if(detached)detached=detached.filter(p=>p!==selected)
          items=[...items,selected]
        }
      }
      const registerOnly=body.action==='register'
      const nextConfig={...state.config,items,selected:registerOnly?state.config.selected:selected.id}
      if(detached!==undefined)nextConfig.detached=detached
      const nextSlack=registerOnly?null:state.slackForProject(selected.id)
      fs.writeFileSync(state.registry+'.tmp',JSON.stringify(nextConfig),{mode:0o600})
      fs.renameSync(state.registry+'.tmp',state.registry)
      const previous=state.slack
      state.config.items=items
      if(detached!==undefined)state.config.detached=detached
      if(registerOnly)return reply(200,{id:selected.id})
      state.config.selected=selected.id
      state.slack=nextSlack
      state.switchRequest=null
      state.creationRequest=null
      state.key=state.newKey()
      state.grant=null
      try{previous.clear()}catch{}
      if(!state.shuttingDown)state.queue.pump()
      return reply(200)
    }catch{return reply(400)}
  }
  return false
}
