import {homedir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {agents} from '../../providers/index.js'
import {allowance,deniedRecently} from '../../public/allocation.js'
import {normalizeEffort,resolveDepth} from '../../public/depth.js'
import {categories} from '../../public/routing.js'
import {metrics} from '../ai/metrics.js'
import {report} from '../ai/savings.js'
import {projection} from '../jobs/autonomy.js'
import {limits} from '../jobs/slots.js'
import {agentLabel} from '../memory/session-memory.js'
import * as manage from '../projects/management.js'
import {hasDevScript} from '../projects/screens.js'
import {state} from '../state.js'

export function handleGetState(reply,ctx){
  const {external,device,trusted,localOrOwner,remote,slackSession,remoteDesign,access,requester,identity}=ctx
  const directShared=Boolean(state.shareDirectChat&&slackSession?.direct)
  const sourceDirty=state.readSourceDirty(state.current().root)
  const learned=state.learnedRouting()
  const data={bootId:state.bootId,canRestart:localOrOwner,restart:state.restart.state(),
    sourceDirty:remote?{count:sourceDirty.count}:{count:sourceDirty.count,files:sourceDirty.files},
    routingPolicy:state.settings.routing,depth:resolveDepth(state.settings),effort:normalizeEffort(state.settings.effort),limitAction:state.settings.limitAction,otherChats:state.settings.otherChats,screenCheck:state.settings.screenCheck,project:state.current().name,projectId:state.viewId(),remote,available:state.permitted({remote},false),quota:state.quota,checkedAt:state.checkedAt,
    quotaReasons:{...state.quotaReasons,Claude:state.providers.some(p=>p.name==='Claude'&&p.installed&&p.enabled)?state.claudeQuota.reason():undefined},
    order:state.route({prompt:'',remote},state.current(),learned).map(r=>r.name),metrics:metrics(state.scoped()),paused:state.pausedState(),jobs:state.history(remote,directShared,{remote,external,...identity,requester,access})}
  if(remote){
    const {auto,crossReview,fallback,strategy}=state.settings.routing
    data.routingPolicy={auto,crossReview,fallback,strategy}
  }
  data.quotaTrend=Object.fromEntries(state.available.map(n=>[n,{series:state.readings.filter(s=>n in s.values).map(s=>[s.at,s.values[n]]),projection:projection(state.readings,n,state.quota[n]?.fiveResetAt)}]))
  // What each installed CLI offers, for the same model lists on this computer and on phones.
  data.catalogModels=state.catalogModels
  // The ones among them the account was refused, so every list can show them as locked.
  data.lockedModels=state.lockedModels
  // Who can only look has no message box to type a command in.
  if(!remote||requester&&state.current().policy?.allowRemote!==false)data.commands=state.commandsFor({remote})
  // Why an update failed is for this computer only, where it can be tried again.
  data.cliUpdates=state.cliUpdates.list().map(row=>external?{...row,lastError:null}:row)
  if(!external)data.cliUpdatesBlocked=state.cliUpdateBlock()
  data.providerStatus=state.providers.map(({name,status,quotaStale})=>({name,status,quotaStale}))
  if(remote&&requester&&!device){
    data.creationMode=state.creationMode()
    data.creationResult=state.pendingCreation()?.owner===(slackSession||access)?{name:state.creationRequest.name,status:'pending'}:state.creationResults.get(slackSession||access)
  }
  if(remote&&requester&&!device)data.choices=state.config.items.filter(p=>p.policy?.listed&&p.id!==state.viewId()).map(({id,name})=>({id,name}))
  if(remote&&state.current().policy?.allowRemote===false)data.requestsBlocked=true
  if(!remote){
    data.defaultProjectId=state.config.selected
    data.screenPages=state.settings.screenPages?.[state.viewId()]||[]
    data.hasDevScript=!state.current().chat&&hasDevScript(state.current().root)
    data.limits=limits
    data.switchRequest=state.switchRequest
    data.creationFolder=state.current().creation?.root||homedir()+'/Anthias-Projects'
    const pending=state.viewId()===state.config.selected&&state.pendingCreation()
    if(pending)data.creationRequest={name:pending.name,id:pending.id}
    // Covers every project and direct use on this PC, so only the owner sees it.
    data.linkedProblems=state.linkedChats.problems()
    // Which linked chats are open in Orca. Without tabs of this project there, nothing is sent and all are shown.
    data.orcaTabs=state.orcaTabs.get(state.viewId())
    data.localUsage=state.localUsage.summary([...state.jobs.filter(j=>!j.imported),...state.previews.usageRecords()])
    data.allMetrics=metrics(state.jobs.filter(j=>state.config.items.some(p=>p.id===j.projectId)))
    data.projectSummary=state.config.items.map(p=>{
      const rows=state.jobs.filter(j=>j.projectId===p.id)
      return {id:p.id,name:p.name,running:rows.filter(manage.busy).length,
        active:rows.filter(j=>j.status==='실행 중').length,attention:state.attentionCount(rows),applied:rows.filter(j=>j.applied).length,periods:metrics(rows).periods,changes:rows.filter(j=>j.applied||j.commit).slice(0,10).map(({date,prompt,commit})=>({date,prompt:prompt.slice(0,70),commit}))}
    })
  }
  if(remote&&slackSession?.direct){
    const experiment=state.center.get(state.viewId()).experiment
    data.savings=report(state.scoped().filter(j=>j.directRequest),experiment?.baseline)
    data.remoteExperiment=experiment
  }
  if(remoteDesign())data.design=state.designState()
  if(remote){
    data.slackEnabled=state.slack.mode!=='off'
    data.sessionMemory=state.sessionMemory.list(state.viewId(),!directShared)
  }
  if(slackSession)data.sessionExpires=slackSession.expires
  if(!remote) Object.assign(data,{design:state.designState(),versions:state.catalog.versions,mainChat:state.settings.mainChat||null,tunnel:state.tunnel.status(),notifications:!!state.slack.notifications,slack:state.slack.status(),key:state.key,grant:access,projects:state.config.items,providers:state.providers.map(p=>({...p,canTest:state.testable(p)})),preferred:state.settings.preferred,reserve:state.settings.reserve,recoveryFloor:state.settings.recoveryFloor,stats:learned.stats,tiers:learned.tiers})
  if(!remote){
    data.hub=state.center.get(state.viewId())
    data.savings=report(state.scoped(),data.hub.experiment?.baseline)
    data.preferred={...data.preferred,...data.hub.roles}
    data.sessionMemory=state.sessionMemory.list(state.viewId(),false)
    if(device)data.pushEnabled=state.mobile.enabled(device.id)
  }
  if(!remote){data.effectiveQuota=allowance(state.quota,state.jobs);data.deferred=deniedRecently(state.scoped(),'개발')}
  if(!external){
    data.devices=state.accessList.list()
    data.webhooks={kind:state.slack.kind,notifyKind:state.slack.notifyKind,separate:state.slack.separate,events:state.slack.events,language:state.slack.language,showProjectSession:state.slack.showProjectSession,resultSummary:state.slack.resultSummary,projectAlias:state.slack.projectAlias,projectFolder:state.projectFolderFor(state.config.selected)}
  }
  if(device)data.device=device
  if(trusted){
    for(const field of ['key','grant','tunnel','slack','notifications'])delete data[field]
    data.projects=state.config.items.map(({id,name,favorite})=>({id,name,favorite}))
    data.jobs=data.jobs.map(({dir,parts,hold,...j})=>({...j,parts:parts?.map(({dir,...part})=>part),hold:state.withoutFolders(hold)}))
  }
  if(requester&&!data.requestsBlocked) data.grant={expires:Math.min(access.expires,slackSession?.expires??Infinity),remaining:access.remaining,...(access.direct?{direct:true}:{})}
  return reply(200,data)
}

export function handleGetMemory(req,reply,ctx){
  const {remote,slackSession}=ctx
  try{
    const url=new URL(req.url,'http://127.0.0.1')
    const pid=state.viewId()
    const session=(url.searchParams.get('session')||'기본').trim()
    const memRemote=remote&&!(state.shareDirectChat&&slackSession?.direct)
    if(!session||session.length>60)return reply(400)
    return reply(200,{entry:state.sessionMemory.get(pid,session,memRemote),markdown:state.sessionMemory.renderContext(pid,session,'',{remote:memRemote,maxChars:2400}),sessions:state.sessionMemory.list(pid,memRemote)})
  }catch{return reply(400)}
}

export function handleRequestStatus(req,reply,ctx,body){
  const {trusted,identity}=ctx
  if(trusted&&req.headers['x-anthias-project']!==state.viewId())return reply(409)
  const {requestIds}=body
  if(!Array.isArray(requestIds)||requestIds.length>10||!requestIds.every(state.validRequestId))return reply(400)
  return reply(200,{requests:state.requestStatuses(requestIds,identity)})
}

export async function handleStateRoutes(req,reply,ctx,body){
  const {device,remote,slackSession,requester}=ctx
  if(req.url==='/sessions/memory'){
    if(remote&&(!requester||state.current().policy?.allowRemote===false))return reply(403)
    const pid=state.viewId()
    if(!remote&&body.projectId!==undefined&&body.projectId!==pid)return reply(409,{error:'project'})
    const rawSession=body.session===undefined?'기본':body.session
    if(typeof rawSession!=='string'||!rawSession.trim()||rawSession.length>60)return reply(400)
    const session=rawSession.trim()
    const memRemote=remote&&!(state.shareDirectChat&&slackSession?.direct)
    const list=(v,count)=>v===undefined?[]:Array.isArray(v)&&v.length<=count&&v.every(s=>typeof s==='string'&&s.length<=400)?v.filter(s=>s.trim()):null
    try{
      if(body.action==='save'){
        const {goal,summary}=body
        if(goal!==undefined&&(typeof goal!=='string'||goal.length>240)||summary!==undefined&&(typeof summary!=='string'||summary.length>900))return reply(400)
        const decisions=body.decisions===undefined?undefined:list(body.decisions,12)
        const openIssues=body.openIssues===undefined?undefined:list(body.openIssues,8)
        if(decisions===null||openIssues===null)return reply(400)
        const entry=state.sessionMemory.update({projectId:pid,session,remote:memRemote,goal,summary,decisions,openIssues})
        return reply(200,{entry,sessions:state.sessionMemory.list(pid,memRemote)})
      }
      if(body.action==='clear'){
        state.sessionMemory.clear({projectId:pid,session,remote:memRemote})
        return reply(200,{ok:true,sessions:state.sessionMemory.list(pid,memRemote)})
      }
      if(!remote&&body.action==='sync'){
        const {prompt='',reply:text='',agent='Orca',goal='',addToTimeline=true,work,result,model=''}=body
        const decisions=list(body.decisions,20),openIssues=list(body.openIssues,20),resolved=list(body.resolved,20)
        if(typeof prompt!=='string'||prompt.length>2000||typeof text!=='string'||text.length>8000||
           typeof agent!=='string'||!/^[\p{L}\p{N} ._-]{1,40}$/u.test(agent.trim())||typeof goal!=='string'||goal.length>240||
           typeof addToTimeline!=='boolean'||!decisions||!openIssues||!resolved)return reply(400)
        // Direct terminal work: a category and a verified outcome make it usable for routing.
        if(work!==undefined&&(!Object.hasOwn(categories,work)||!['pass','fail'].includes(result)||!addToTimeline||
           !Object.hasOwn(agents,agentLabel(agent))||typeof model!=='string'||!/^[\w.:-]{0,60}$/.test(model)))return reply(400)
        if(!text.trim()&&!decisions.length&&!openIssues.length&&!resolved.length)return reply(400)
        const name=agentLabel(agent)
        const client=state.localClient(body,remote,device)
        const entry=state.sessionMemory.recordTurn({projectId:pid,session,remote:false,source:'orca',prompt:prompt.trim(),reply:text.trim(),agents:[name],mode:'Sync',decisions,openIssues,resolved,goal,...(client?{client}:{})})
        if(addToTimeline&&(prompt.trim()||text.trim())){
          const now=Date.now()
          state.jobs.unshift({id:randomUUID(),projectId:pid,session,chat:true,source:'orca',synced:true,prompt:prompt.trim()||'[Orca 동기화]',mode:name,effort:'auto',model:'',remote:false,
            date:now,started:now,finished:now,status:work&&result==='fail'?'검증 실패':'완료',...(work?{category:work,validation:{ok:result==='pass',reported:true}}:{}),
            ...(client?{client}:{}),
            steps:[{name,role:work?'개발':'대화',...(work?{category:work,...(model?{model}:{})}:{}),status:'완료',started:now,finished:now,text:text.trim()||prompt.trim()}]})
          state.save()
        }
        return reply(200,{ok:true,entry,sessions:state.sessionMemory.list(pid,false)})
      }
    }catch{return reply(400)}
    return reply(400)
  }
  return false
}
