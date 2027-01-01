import {agents,policy as routingPolicy} from '../../providers/index.js'
import {applyDepthPreset,depthAfterAdvanced} from '../../public/depth.js'
import {efforts,validModel} from '../../public/planner.js'
import {categories} from '../../public/routing.js'
import {verify} from '../ai/providers.js'
import {readPages} from '../projects/screens.js'
import * as manage from '../projects/management.js'
import {state} from '../state.js'

export async function handleSettingsRoutes(req,reply,ctx,body){
  const {remote}=ctx
  if(!remote&&req.url==='/routing'){
    if(state.jobs.some(j=>j.status==='실행 중'))return reply(409)
    try{
      if(Object.hasOwn(body,'limitAction')&&Object.keys(body).every(k=>k==='limitAction')){
        try{state.settings.limitAction=manage.limitAction(body.limitAction)}catch{return reply(400)}
        state.saveSettings()
        return reply(200,{limitAction:state.settings.limitAction})
      }
      if(Object.hasOwn(body,'depth')&&Object.keys(body).every(k=>k==='depth')){
        const applied=applyDepthPreset(state.settings,body.depth)
        state.settings.routing=routingPolicy(applied.routing)
        state.settings.effort=applied.effort
        state.settings.depth=applied.depth
        state.saveSettings()
        state.queue.pump()
        return reply(200)
      }
      if(!Object.hasOwn(body,'auto')||!Object.hasOwn(body,'fallback')||!Object.hasOwn(body,'excluded'))return reply(400)
      if(Object.hasOwn(body,'effort')&&!efforts.includes(body.effort))return reply(400)
      const {effort:nextEffort,depth:_ignored,limitAction:nextLimitAction=state.settings.limitAction,...routingBody}=body
      const limitAction=manage.limitAction(nextLimitAction)
      const prev={routing:{...state.settings.routing},effort:state.settings.effort,depth:state.settings.depth}
      const nextRouting=routingPolicy({...state.settings.routing,...routingBody})
      const effort=Object.hasOwn(body,'effort')?nextEffort:state.settings.effort
      state.settings.routing=nextRouting
      state.settings.effort=effort
      state.settings.limitAction=limitAction
      state.settings.depth=depthAfterAdvanced(prev,nextRouting,effort)
      state.saveSettings()
      state.queue.pump()
      return reply(200)
    }catch{return reply(400)}
  }
  if(req.url==='/other-chats'){
    // Phones follow this setting, but only this computer changes it.
    if(ctx.external)return reply(403)
    if(typeof body.enabled!=='boolean')return reply(400)
    state.settings.otherChats=body.enabled
    state.saveSettings()
    return reply(200,{otherChats:state.settings.otherChats})
  }
  if(req.url==='/screen-check'){
    // It decides whether project code runs by itself, so only this computer changes it.
    if(ctx.external)return reply(403)
    const {enabled,pages}=body
    if(pages===undefined){
      if(typeof enabled!=='boolean')return reply(400)
      state.settings.screenCheck=enabled
    }else{
      const list=readPages(pages),id=state.viewId()
      if(!list||enabled!==undefined||body.projectId!==id)return reply(body.projectId===id?400:409)
      const saved={...state.settings.screenPages}
      if(list.length)saved[id]=list
      else delete saved[id]
      state.settings.screenPages=saved
    }
    state.saveSettings()
    return reply(200,{screenCheck:state.settings.screenCheck,screenPages:state.settings.screenPages?.[state.viewId()]||[]})
  }
  if(!remote&&req.url==='/main-chat'){
    const {name,model='',effort='auto'}=body
    if(name!==''&&(!state.available.includes(name)||!efforts.includes(effort)||typeof model!=='string'||model&&!validModel(name,model,state.knownModels)))return reply(400)
    state.settings.mainChat=name?{name,model,effort}:null
    state.saveSettings()
    return reply(200)
  }
  if(req.url==='/cli-updates'){
    const {external}=ctx,{action,name,all}=body,updates=state.cliUpdates
    if(external)return reply(403)
    const block=state.cliUpdateBlock()
    if(block==='updating')return reply(409,state.integrationBusy)
    if(action==='check'){
      await updates.check()
      return reply(200,{cliUpdates:updates.list()})
    }
    const row=updates.list().find(row=>row.name===name)
    if(all!==true&&!row||all===true&&name!==undefined)return reply(400)
    if(row?.managedBy)return reply(409,{error:'managed',reason:'Orca가 관리하는 도구는 Orca에서 업데이트하세요.'})
    if(state.restart.draining||state.shuttingDown)return reply(503,state.restarting)
    if(block)return reply(409,{error:'busy',reason:'실행 중이거나 대기 중인 작업이 있어 업데이트할 수 없습니다. 끝난 뒤 다시 시도하세요.'})
    const names=row?[name]:updates.outdated()
    // An update can take minutes. The screen follows it through /state.
    if(names.length)void updates.update(names)
    return reply(202,{cliUpdates:updates.list()})
  }
  if(!remote && req.url==='/providers'){
    if(state.cliUpdates.busy)return reply(409,state.integrationBusy)
    if(state.jobs.some(j=>j.status==='실행 중'))return reply(409)
    const {action,name,category,percent}=body
    if(action==='refresh'){
      await state.scan()
    }else if(action==='toggle'&&typeof name==='string'&&Object.hasOwn(agents,name)&&typeof body.enabled==='boolean'){
      if(state.scanning)await state.scanning
      if(state.jobs.some(j=>j.status==='실행 중'))return reply(409)
      state.settings.enabled[name]=body.enabled
      state.verified.delete(name)
      delete state.testedAt[name]
      state.saveSettings()
      await state.scan()
    }else if(action==='test'&&state.providers.some(p=>p.name===name&&state.testable(p))){
      const checkedFrom=Date.now()
      if(!await verify(name))return reply(422)
      state.verified.add(name)
      state.testedAt[name]=checkedFrom
      state.releaseAuth(name,checkedFrom)
      await state.scan()
    }else if(action==='prefer'&&Object.hasOwn(categories,category)&&(name===''||state.available.includes(name))){
      state.settings.preferred[category]=name
      state.saveSettings()
    }else if(action==='reserve'&&typeof name==='string'&&Object.hasOwn(agents,name)&&Number.isInteger(percent)&&percent>=0&&percent<=100){
      state.settings.reserve[name]=percent
      delete state.settings.recoveryFloor[name]
      state.saveSettings()
      if(!state.shuttingDown)state.queue.pump()
    }else if(action==='recoveryFloor'&&typeof name==='string'&&Object.hasOwn(agents,name)&&Number.isInteger(percent)&&percent>=-1&&percent<state.settings.reserve[name]){
      if(percent===-1)delete state.settings.recoveryFloor[name]
      else state.settings.recoveryFloor[name]=percent
      state.saveSettings()
      if(!state.shuttingDown)state.queue.pump()
    }else if(action==='limitAction'){
      try{state.settings.limitAction=manage.limitAction(body.value??body.limitAction)}catch{return reply(400)}
      state.saveSettings()
    }else return reply(400)
    return reply(200)
  }
  return false
}
