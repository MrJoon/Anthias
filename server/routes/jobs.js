import fs from 'node:fs'
import {dirname} from 'node:path'
import {homedir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {agents} from '../../providers/index.js'
import {resolveDepth} from '../../public/depth.js'
import {commandAgent} from '../../public/commands.js'
import {defaultPicks,efforts,pickedModels,publishBlock,validModel} from '../../public/planner.js'
import {REACTION_KINDS} from '../../public/routing.js'
import {limitedAgents,limitOf,waitText} from '../ai/exhaustion.js'
import {readTalkAttachments,resolveAttachments} from '../files/attachments.js'
import {options as autonomyOptions} from '../jobs/autonomy.js'
import {readChoice} from '../memory/other-chats.js'
import {waiting} from '../jobs/queue.js'
import {blocked} from '../jobs/slots.js'
import {over} from '../jobs/workflow.js'
import {undo} from '../projects/delivery.js'
import * as manage from '../projects/management.js'
import {hasDevScript} from '../projects/screens.js'
import {lanePatch,holdReport,changes,comparison,apply,commit,publish,port as portChanges,destination,sourceState,appliedSourceDirty,clearDirtyCache,WorkspaceError} from '../projects/workspace.js'
import {evaluateQuality} from '../review/verify.js'
import {critiqueTarget,isTalk,isTalkOpinions,talkBlock,talkOptions} from '../talk/talk.js'
import {state} from '../state.js'

export function handleJobProject(req,reply){
  const job=state.jobs.find(j=>j.id===req.url.slice('/jobs/project/'.length))
  if(!job||!state.config.items.some(p=>p.id===job.projectId))return reply(404)
  return reply(200,{projectId:job.projectId})
}

export function handleDiff(req,reply,ctx){
  const {external}=ctx
  const [,jobId,lane]=/^\/diff\/([^/]+)(?:\/lane\/(\d+))?$/.exec(req.url)||[]
  const job=state.scoped().find(j=>j.id===jobId)
  if(!job||job.status==='실행 중')return reply(409)
  if(state.porting.has(job.id))return reply(409,state.integrationBusy)
  if(lane){
    try{
      const diff=lanePatch(job,Number(lane))
      return diff===undefined?reply(404,{reason:'레인 '+lane+'의 작업 폴더를 찾을 수 없습니다.'}):reply(200,{lane:Number(lane),diff})
    }catch{return reply(409,{reason:'레인 '+lane+'의 변경을 읽을 수 없습니다.'})}
  }
  const root=state.current().root
  const held=job.status==='통합 보류'&&job.parts?job.hold??holdReport(job):undefined
  try{
    const patch=comparison(job,root),source=sourceState(job,root)
    const appliedDirty=Boolean(job.applied&&!job.commit&&!source.moved&&appliedSourceDirty(job,root))
    return reply(200,{...patch,target:destination(root),source,appliedDirty,hold:external?state.withoutFolders(held):held,
      validation:job.validation,quality:job.quality,unmet:state.unmetVerdicts(job)})
  }catch{return reply(409)}
}

// A picture of a task, for whoever sees that task in the list.
export function handleScreen(req,reply,ctx){
  const {remote,slackSession}=ctx
  const [,id,name]=/^\/jobs\/([\w-]{1,80})\/screens\/([a-z]+-[a-z]+-\d\.jpg)$/.exec(req.url)||[]
  const job=id&&state.visibleJobs(remote,Boolean(state.shareDirectChat&&slackSession?.direct)).recent.find(j=>j.id===id)
  const image=job&&state.screens.read(job,name)
  return image?reply.jpeg(image):reply(404)
}

export function handlePreviewPatchGet(req,reply,ctx){
  if(ctx.remote)return reply(404)
  const id=req.url.slice('/preview-patch/'.length)
  const entry=state.previews.get(id,state.viewId())
  return entry?reply(200,entry):reply(404)
}

export function handlePreviewPatchScreen(req,reply,ctx){
  if(ctx.remote)return reply(404)
  const [,id,name]=/^\/preview-patch\/([\w-]{1,80})\/screens\/((?:now|expected)-(?:desktop|mobile)\.jpg)$/.exec(req.url)||[]
  const image=id&&state.previews.read(id,state.viewId(),name)
  return image?reply.jpeg(image):reply(404)
}

// Runs without waiting, except to read Talk attachments. It then starts over with what was `read`, so the
// access, duplicate, quota and queue checks and the new job all see the state at that moment.
export async function submitJob(reply,context,body,read,extendOf){
  const {id,external,device,localOrOwner,remote,validDevice,secret,slackSession,remoteDesign,access,identity}=context
  if((remote&&id!==state.config.selected)||(device&&!validDevice()))return reply(401)
  if(!state.current())return reply(409,{error:'project'})
  // Recheck after reading the body in case the key was revoked during upload.
  if(remote && !device && (slackSession?state.slack.session(secret)!==slackSession:state.currentGrant()!==access)) return reply(401,{slack:state.slack.mode!=='off'})
  if(slackSession?.away&&access!==slackSession&&state.currentGrant()!==access)return reply(409)
  if(body.projectId && body.projectId!==state.viewId())return reply(409,body.continueFrom?state.invalidParent:{})
  if(state.shuttingDown||remote&&state.restart.draining)return reply(503,state.restarting)
  if(state.locked()&&!state.restart.draining)return reply(409,state.integrationBusy)
  if(remote&&state.current().policy?.allowRemote===false)return reply(403)
  // A retry may carry a new bearer or a differently serialized body.
  if(body.requestId!==undefined){
    if(!state.validRequestId(body.requestId))return reply(400)
    const existing=state.previousRequest(body,identity,external?secret:'local')
    if(existing)return reply(202,{id:existing.id,status:existing.status})
  }
  let previewClaim=null,previewCommitted=false
  if(body.previewPatchId!==undefined){
    if(remote)return reply(403)
    if(typeof body.previewPatchId!=='string'||!body.previewPatchId||body.chat===true||['Discuss','Talk'].includes(body.mode))return reply(400)
    previewClaim=state.previews.claim(body.previewPatchId,state.viewId())
    if(!previewClaim)return reply(409,{error:'preview_used',reason:'이미 진행했거나 만료된 미리보기입니다.'})
  }
  try{
  if(body.resolve!==undefined&&typeof body.resolve!=='boolean')return reply(400,state.invalidParent)
  if(body.continueFrom!==undefined||body.resolve){
    if(typeof body.continueFrom!=='string'||!body.continueFrom||body.chat===true||['Discuss','Talk'].includes(body.mode))return reply(400,state.invalidParent)
    body.mode??='Auto'
    if(body.resolve&&(body.prompt==null||typeof body.prompt==='string'&&!body.prompt.trim()))
      body.prompt=state.RESOLVE_PROMPT
  }
  if(!state.validIgnoreReserve(body.ignoreReserve))return reply(400,state.invalidIgnoreReserve)
  if(body.reserveOnLimit!==undefined&&typeof body.reserveOnLimit!=='boolean')return reply(400)
  const ignoreReserve=[...new Set(body.ignoreReserve)]
  const chat=!remote&&body.chat===true
  let chatFallbackFrom=''
  if(chat){
    if(!state.settings.mainChat)return reply(409)
    const primaryAvailable=state.available.includes(state.settings.mainChat.name)
    const primary=state.providers.find(p=>p.name===state.settings.mainChat.name)
    const primaryExhausted=state.usedUp(state.settings.mainChat.name)
    // Another AI could not run a command of the default one.
    const ownCommand=commandAgent(body.prompt,state.commandsFor({remote}),state.settings.mainChat.name)===state.settings.mainChat.name
    const fallbackName=!ownCommand&&state.settings.routing.fallback&&!primaryAvailable&&primaryExhausted?state.route({prompt:typeof body.prompt==='string'?body.prompt:'',ignoreReserve})[0]?.name:null
    if(!primaryAvailable&&!fallbackName){
      const limit=limitOf(primary||{},{quota:state.quota[state.settings.mainChat.name],pause:state.health.snapshot()[state.settings.mainChat.name]})
      if(!limit)return reply(409)
      Object.assign(body,state.settings.mainChat,{mode:state.settings.mainChat.name,repair:false,recover:false,queue:false})
    }else if(primaryAvailable){
      Object.assign(body,state.settings.mainChat,{mode:state.settings.mainChat.name,repair:false,recover:false,queue:false})
    }else{
      chatFallbackFrom=state.settings.mainChat.name
      Object.assign(body,{model:'',effort:state.settings.mainChat.effort||'auto',mode:fallbackName,repair:false,recover:false,queue:false})
    }
  }
  if(!chat&&!body.resolve)body.mode=state.commandMode(body.mode,body.prompt,{remote})
  const {prompt,mode,effort='auto',model='',defaultLlm='',defaultModel='',defaultEffort='auto',tokens=0,usd=0,session='기본'}=body
  if(!Number.isSafeInteger(tokens)||tokens<0||!Number.isFinite(usd)||usd<0||
     typeof session!=='string'||!session.trim()||session.length>60)return reply(400,body.continueFrom?state.invalidParent:{})
  const spentAgent=name=>{
    const provider=Object.hasOwn(agents,name)&&!state.available.includes(name)&&state.providers.find(p=>p.name===name)
    return !!provider&&!!limitOf(provider,{quota:state.quota[name],pause:state.health.snapshot()[name]})
  }
  if(typeof defaultLlm!=='string'||(defaultLlm&&!state.available.includes(defaultLlm)&&!spentAgent(defaultLlm)))return reply(400)
  if(!efforts.includes(defaultEffort)||typeof defaultModel!=='string'||(defaultModel&&!validModel(defaultLlm,defaultModel,state.knownModels)))return reply(400)
  if(!efforts.includes(effort)||typeof model!=='string'||(model&&!validModel(mode,model,state.knownModels))) return reply(400)
  const namedMode=Object.hasOwn(agents,mode)
  const namedExhausted=namedMode&&state.settings.enabled[mode]!==false&&spentAgent(mode)
  const autoMode=state.AUTO_MODES.includes(mode)
  const anyLimit=limitedAgents({providers:state.providers,quota:state.quota,paused:state.health.snapshot(),allowed:state.installedEnabled().map(p=>p.name)}).length>0
  if(typeof prompt!=='string'|| !prompt.trim()||prompt.length>4000)return reply(400)
  if(namedMode){
    if(!state.available.includes(mode)&&!namedExhausted)return reply(400)
  }else if(!autoMode||!state.available.length&&!anyLimit)return reply(400)
  if(!state.available.includes(mode)&&!namedExhausted&&!state.settings.routing.auto)return reply(409)
  // A Talk accepts explicit staged attachments, never project uploads or designs.
  const talking=mode==='Talk'
  if(talking&&(body.designId!==undefined||/^\s*@uploads(?:\s|$)/i.test(prompt)))return reply(400)
  if(talking&&body.attachments!==undefined&&!Array.isArray(body.attachments))return reply(400)
  const talkRequest=talkOptions(body,state.knownModels)
  if(talkRequest.refused)return reply(400,talkRequest.refused)
  // Only what this request picked. The saved default and an extended Talk go on with the CLI's own model instead.
  const lockedModel=chat||extendOf?null:state.lockedRequest({mode,model,talkPicks:talkRequest.fields.talkPicks})
  if(lockedModel)return reply(409,lockedModel)
  const expected=state.parseExpected(body.expected)
  const others=readChoice(body.otherChats)
  if(!others.ok)return reply(400)
  const job={chat,recover:!remote&&!talking&&body.recover===true,repair:!remote&&!talking&&body.repair===true,id:randomUUID(),projectId:state.viewId(),tokens,usd,session:session.trim(),prompt:prompt.trim(),mode,effort,model,...(defaultLlm?{defaultLlm}:{}),...defaultPicks({defaultLlm,defaultModel,defaultEffort,model,effort}),...pickedModels({mode,model,defaultLlm,defaultModel}),...(ignoreReserve.length?{ignoreReserve}:{}),...(expected?{expected}:{}),...(others.choice?{otherChats:others.choice}:{}),...(previewClaim?.reference?{previewPatch:previewClaim.reference}:{}),...talkRequest.fields,remote,owner:identity.owner,date:Date.now(),steps:[],status:state.pending}
  if(extendOf){
    const source=state.scoped().find(j=>j.id===extendOf)
    job.extendOf=extendOf
    job.talkParticipants=body.talkParticipants
    if(source?.attachments?.length){
      const ids=source.attachments.map(a=>a.id)
      try{
        resolveAttachments(state.base,job.projectId,ids)
        body.attachments=ids
      }
      catch(error){
        if(error.code!=='ENOENT')return reply(409,{error:'talk_attachment'})
        delete body.attachments
        job.note='원래 첨부 자료 없이 연장했습니다.'
      }
    }
  }
  // Fixed now, so a queued critique still looks at the answer the user was reading.
  if(job.talkStyle==='critique')job.talkTarget=read?read.target:critiqueTarget(state.jobs,job)
  if(body.continueFrom){
    job.continueFrom=body.continueFrom
    if(body.resolve)job.resolve=true
    try{state.continuationSource(job,state.current().root,true)}
    catch(error){return reply(409,state.integrationError(error,'앞 작업의 변경을 가져오지 못했습니다.'))}
  }
  const reason=waiting(state.jobs,job)
  const queued=localOrOwner&&(state.restart.draining||body.queue===true||!!reason)
  const when=body.queue===true?body.when||0:0
  const scope={...(queued?{when}:{remote}),projectId:job.projectId,ignoreReserve}
  const blockedTalk=talking&&talkBlock(job,state.talkers(scope))
  if(blockedTalk)return reply(409,blockedTalk)
  const wait=remote&&!access.direct&&access.remaining===0
  const allowed=namedMode?state.permitted(scope,false).includes(mode):state.permitted(scope).length>=(mode==='Review'?2:1)
  // Queued requests and those awaiting approval start later, so today's quota does not refuse them.
  const startsNow=!queued&&!wait
  // A task waiting for a reset sits in the queue, so only AIs allowed there can be waited for.
  const awaited=localOrOwner?state.limitToAwait(job,{...scope,when}):null
  const refusal=!allowed||startsNow?state.limitBlock(job,scope,!!awaited&&state.reservableLimit(localOrOwner)):null
  if(refusal){
    if(!awaited||!state.canReserveLimit({localOrOwner,reserveOnLimit:body.reserveOnLimit}))return reply(409,refusal)
  }else if(!allowed)return reply(409)
  if(wait&&state.scoped().filter(j=>j.status===state.pending).length>=5)return reply(429)
  // A request that still needs approval may be filed at any time.
  if(!localOrOwner&&!wait&&reason)return reply(409,{error:'busy',reason})
  if(!refusal&&!queued&&!wait&&!state.supports(mode,scope))return reply(409)
  for(const key of ['tokens','usd']){
    const limit=state.current().policy?.[key]
    if(limit)job[key]=Math.min(limit,job[key]||limit)
  }
  if(remote&&slackSession?.direct)job.directRequest=true
  job.strategy=state.settings.routing.strategy
  job.depth=resolveDepth(state.settings)
  if(!remote&&!chat){
    try{Object.assign(job,autonomyOptions({strategy:state.settings.routing.strategy,...body,tokens:job.tokens,usd:job.usd}))}catch{return reply(400)}
  }
  let talkInitialExcluded=[],talkPool
  if(isTalkOpinions(job)&&!refusal&&startsNow){
    const check=state.evaluateTalkOpinions(job,scope)
    if(check.blocked)return reply(409,check.blocked)
    talkPool=check.eligible
    talkInitialExcluded=check.talkExcluded
  }
  if(state.scoped().some(j=>j.session===job.session&&j.pinned))job.pinned=true
  if(/^@uploads(?:\s|$)/i.test(job.prompt)){
    if(remote&&!access.direct)return reply(403)
    job.useUploads=true
    job.hasAttachment=true
  }
  if(body.designId!==undefined){
    if(chat||typeof body.designId!=='string'||(remote&&!remoteDesign())||state.settings.designOptions?.mode==='off')return reply(403)
    try{state.board.reference(state.viewId(),state.settings.design,body.designId)}catch{return reply(409)}
    job.designId=body.designId
  }
  if(body.requestId){
    job.requestId=body.requestId
    if(identity.browser)job.requestBrowser=identity.browser
  }
  if(device)job.requestedBy=device.name
  if(!remote&&!device&&body.source==='orca')job.source='orca'
  const client=state.localClient(body,remote,device)
  if(client)job.client=client
  if(chatFallbackFrom)job.note=chatFallbackFrom+' 한도 소진으로 '+mode+'로 대체 대화했습니다.'
  if(chatFallbackFrom){
    state.exclude(job,new Set([mode]))
    state.addHeld(job,state.heldFor(job).filter(({name})=>name!==mode))
  }
  if(body.attachments?.length){
    if(remote&&!access.direct)return reply(403)
    job.hasAttachment=true
    try{job.attachments=resolveAttachments(state.base,state.viewId(),body.attachments)}catch{return reply(400)}
    if(talking){
      // Staged files serve one task. A second submission can arrive while the first one's PDFs are being read.
      if(state.jobs.some(j=>manage.busy(j)&&j.attachments?.some(a=>body.attachments.includes(a.id))))return reply(409,state.integrationBusy)
      if(!read){
        talkPool??=state.route({...job,...scope}).map(row=>row.name)
        const {refused}=await readTalkAttachments(state.base,job.projectId,job.attachments,state.talkParticipants(job,talkPool))
        return submitJob(reply,context,body,{refused,target:job.talkTarget},extendOf)
      }
      if(read.refused)return reply(409,read.refused)
    }
  }
  if(extendOf&&!state.extensionSource(extendOf))return reply(409,{error:'talk_extend',reason:'연장할 수 없는 토의입니다.'})
  if(refusal){
    if(!state.queue.reserve(job,awaited,when))return reply(400)
    if(previewClaim){previewClaim.commit();previewCommitted=true}
    job.waitingText=waitText(job.limitWait)
    state.recordLimit(job,'reserved',job.waitingText)
    state.save()
    if(device)state.center.log(job.projectId,device.name,'request',job.id)
    return reply(202,{id:job.id,status:job.status,reserved:{agent:job.limitWait.agent,reason:job.limitWait.reason,windows:job.limitWait.windows,resetAt:job.limitWait.resetAt,nextCheckAt:job.limitWait.nextCheckAt,message:job.waitingText}})
  }
  if(queued){
    if(!state.queue.enqueue(job,when))return reply(400)
    if(previewClaim){previewClaim.commit();previewCommitted=true}
    if(device)state.center.log(job.projectId,device.name,'request',job.id)
    return reply(202,{id:job.id,status:job.status})
  }
  if(talkInitialExcluded.length)state.addExcluded(job,talkInitialExcluded)
  if(previewClaim){previewClaim.commit();previewCommitted=true}
  state.jobs.unshift(job)
  if(device)state.center.log(job.projectId,device.name,'request',job.id)
  if(wait && slackSession?.request && !slackSession.away)state.sessionOwners.set(job,slackSession)
  if(wait){
    state.save()
    state.view.exit(()=>{
      void state.mobile.notify(job).catch(()=>{})
      void state.jobNotifier(job).notify(job).catch(()=>{})
    })
  }else{
    if(remote&&!access.direct) access.remaining--
    state.launch(job)
  }
  return reply(202,{id:job.id,status:job.status})
  }finally{
    if(previewClaim&&!previewCommitted)previewClaim.release()
  }
}

export async function handleJobRoutes(req,reply,ctx,body){
  const {id,external,device,localOrOwner,remote,validDevice,secret,slackSession,remoteDesign,access,requester,identity}=ctx
  if(!remote && req.url==='/queue/cancel'){
    if(typeof body.id!=='string'||!state.queue.cancel(body.id))return reply(404)
    return reply(200)
  }
  if(!remote && req.url==='/rating'){
    const job=state.scoped().find(j=>j.id===body.id)
    const step=job?.steps[body.index]
    if(!Number.isInteger(body.index)||!step||job.status==='실행 중'||step.status!=='완료'||step.role==='계획'||step.role==='user'||![-1,0,1].includes(body.rating))return reply(400)
    step.rating=body.rating
    state.save()
    await state.linkedChats.keep([job])
    return reply(200)
  }
  if(req.url==='/reaction'){
    const job=state.scoped().find(j=>j.id===body.id)
    const target=job?.reaction&&state.scoped().find(j=>j.id===job.reaction.target)
    // Someone else's task and a missing one get the same answer, so ids cannot be probed.
    if(remote&&(!requester||state.current().policy?.allowRemote===false||!state.ownsRemote(job,identity)||target&&!state.ownsRemote(target,identity)))return reply(403)
    if(!target||!REACTION_KINDS.has(body.kind))return reply(400)
    // Moving to newer source works on a copy of the task and would bring the old verdict back.
    if(state.porting.has(job.id))return reply(409,state.integrationBusy)
    job.reaction={...job.reaction,kind:body.kind,source:'user'}
    state.save()
    return reply(200)
  }
  const grading=/^\/jobs\/([^/]+)\/grade$/.exec(req.url)
  if(grading){
    // Grades steer every later assignment, so only this computer may record them.
    if(external)return reply(403)
    const {result,note='',source='local'}=body
    if(!['pass','fail'].includes(result)||typeof note!=='string'||note.length>500||
       typeof source!=='string'||!/^[\w .:-]{1,40}$/.test(source))return reply(400,{reason:'결과는 pass 또는 fail이고 메모는 500자 이하여야 합니다.'})
    // Not limited to the viewed project: jobs.json holds the tasks of all of them.
    const job=state.jobs.find(j=>j.id===grading[1])
    if(!job)return reply(404,{reason:'작업을 찾을 수 없습니다.'})
    if(state.porting.has(job.id)||manage.busy(job))return reply(409,state.integrationBusy)
    if(!job.steps.some(s=>['개발','수정'].includes(s.role)&&s.status==='완료'))
      return reply(409,{error:'unavailable',reason:'완료된 개발 단계가 없어 채점할 수 없습니다.'})
    job.grade={result,source,note:note.trim(),at:Date.now()}
    state.save()
    return reply(200,{id:job.id,grade:job.grade})
  }
  const shooting=/^\/jobs\/([^/]+)\/screens$/.exec(req.url)
  if(shooting){
    if(remote)return reply(403)
    if(body.action!=='take')return reply(400)
    const job=state.scoped().find(j=>j.id===shooting[1])
    if(!job)return reply(404)
    if(state.restart.draining||state.shuttingDown)return reply(503,state.restarting)
    if(state.porting.has(job.id)||manage.busy(job)||job.screens?.state==='taking'||state.locked())return reply(409,state.integrationBusy)
    if(!job.dir||!job.baseCommit||!fs.existsSync(job.dir)||!state.screens.take(job))return reply(409,state.integrationUnavailable)
    return reply(202,{screens:job.screens})
  }
  if(remote&&req.url==='/control'){
    // Adding to a Talk is part of taking part in it, so its requester may do that and nothing else here.
    // Someone else's task and a missing one get the same answer, so ids cannot be probed.
    const job=state.scoped().find(j=>j.id===body.id)
    if(state.current().policy?.allowRemote===false||body.action!=='steer'||!isTalk(job)||!state.ownsRemote(job,identity))return reply(403)
    return reply(...state.steerTalk(job,body))
  }
  if(!remote&&req.url==='/control'){
    const job=state.scoped().find(j=>j.id===body.id)
    if(!job)return reply(404)
    if(state.porting.has(job.id))return reply(409,state.integrationBusy)
    if(body.action==='steer'&&isTalk(job)){
      return reply(...state.steerTalk(job,body))
    }
    if(body.action==='steer'&&job.status==='실행 중'&&!job.chat&&!isTalk(job)){
      if(typeof body.text!=='string'||!body.text.trim()||body.text.length>1500||body.mode&&!state.permittedFor(job,body.mode)||body.effort&&!efforts.includes(body.effort)||job.instruction)return reply(400)
      job.instruction={text:body.text.trim(),mode:body.mode,effort:body.effort}
      state.save()
      return reply(202)
    }
    if(body.action==='stop'&&job.status==='실행 중'){
      job.recover=false
      job.stoppedByUser=true
      state.controllers.get(job.id)?.abort()
      return reply(200)
    }
    if((state.restart.draining||state.shuttingDown)&&['resume','port'].includes(body.action))return reply(503,state.restarting)
    if(state.locked())return reply(409,state.integrationBusy)
    if(body.action==='resume'){
      const reason=blocked(state.jobs,job)
      if(reason)return reply(409,{error:'busy',reason})
    }
    if(job.status==='실행 중')return reply(409,state.integrationBusy)
    const root=state.current().root
    if(body.action==='undo'){
      try{undo(job,root);clearDirtyCache(root);state.save();return reply(200)}
      catch{return reply(409,{error:'undo',reason:'반영한 뒤 원본이 바뀌었거나 커밋되어 되돌릴 수 없습니다.'})}
    }
    if(!job.baseCommit||job.chat)return reply(409,state.integrationUnavailable)
    if(state.integrationActions.has(body.action)){
      if(body.action==='publish'){
        const block=publishBlock(job,{acceptUnverified:body.acceptUnverified===true})
        if(block)return reply(409,{error:block.code,reason:block.reason})
      }
      const block=state.integrationBlock(job,body.action!=='publish'&&body.acceptUnmet===true)
      if(block)return reply(409,block)
      if(job.status!=='완료'||job.commit||job.applied&&body.action!=='commit')return reply(409,state.integrationUnavailable)
      try{
        if(body.action==='publish')publish(job,root,body)
        else if(body.action==='commit')commit(job,root,body)
        else apply(job,root,body.hash)
        job.appliedHash=body.hash
        state.save()
        return reply(200)
      }catch(error){
        if(job.commit){job.appliedHash=body.hash;state.save()}
        const reason=job.commit?'커밋은 완료됐지만 푸시하지 못했습니다.':'Git 작업을 완료하지 못했습니다.'
        return reply(409,{...state.integrationError(error,reason),applied:!!job.applied,committed:!!job.commit})
      }
    }
    if(body.action==='port'){
      state.porting.add(job.id)
      let copy
      try{
        const workRoot=homedir()+'/.anthias/work'
        fs.mkdirSync(workRoot,{recursive:true,mode:0o700})
        copy=portChanges(job,root,workRoot)
        const next={...job,...copy,portedFrom:job.steps.length,
          ports:[...(job.ports||[]),{from:job.baseCommit,to:copy.baseCommit,at:Date.now(),dir:job.dir}]}
        if(next.needsPort){
          next.needsPort=false
          next.note=next.note?.replace(/(?: · )?최신 원본에 맞추기가 필요합니다$/,'')
        }
        next.validation=await state.runVerify(next)
        if(!changes(next).diff)throw new WorkspaceError('empty')
        next.quality=evaluateQuality(next)
        state.save(next)
        Object.assign(job,next)
        return reply(200)
      }catch(error){
        if(copy&&job.dir!==copy.dir)fs.rmSync(dirname(copy.dir),{recursive:true,force:true})
        return reply(409,state.integrationError(error,'변경을 최신 원본에 옮기지 못했습니다.'))
      }finally{state.porting.delete(job.id);state.restart.finished(job)}
    }
    if(job.applied)return reply(409,state.integrationUnavailable)
    if(body.action==='resume' && (!job.parts||job.merged)){
      if(typeof body.prompt!=='string'||body.prompt.length>4000)return reply(400)
      if(!state.validIgnoreReserve(body.ignoreReserve))return reply(400,state.invalidIgnoreReserve)
      const ignoreReserve=body.ignoreReserve?[...new Set(body.ignoreReserve)]:job.ignoreReserve
      const mode=job.resolve||job.boardTasks?job.mode:state.commandMode(job.mode,body.prompt,{remote:job.remote,when:job.when})
      if(!state.supports(mode,{...job,ignoreReserve}))return reply(400)
      job.mode=mode
      // Without the field, a resumed task keeps the choice made for it. An empty list clears it.
      if(ignoreReserve?.length)job.ignoreReserve=ignoreReserve
      else delete job.ignoreReserve
      delete job.held
      delete job.excluded
      if(job.status==='예산 도달'||job.status==='중단'||over(job))job.budgetStart=job.steps.length
      // A later review of the new request must not silently erase earlier open findings.
      // A crash leaves no quality record, so read the verdicts from the steps when needed.
      const open=state.unmetVerdicts(job).map(({reason,item,more})=>({status:'미충족',reason,...(item?{item}:{}),...(more?{more}:{})}))
      if(open.length){job.openVerdicts=open;job.openFrom=job.steps.length}
      else{delete job.openVerdicts;delete job.openFrom}
      ;(job.resumes??=[]).push(job.steps.length)
      if(body.prompt.trim()){
        job.turns??=[]
        job.turns.push(job.prompt)
        job.prompt=body.prompt.trim()
      }
      if(job.deadline&&job.deadline<=Date.now()){job.deadline=0;job.rounds=1}
      job.resuming=true
      state.launch(job)
      return reply(202)
    }
    return reply(400)
  }
  if(!remote && req.url==='/decision'){
    const job=state.scoped().find(j=>j.id && j.id===body.id)
    if(!job||job.status!==state.pending)return reply(409)
    if(body.action==='reject'){
      job.status='거절'
      state.save()
    }else if(body.action==='approve'||body.action==='approveSession'){
      if(state.restart.draining||state.shuttingDown)return reply(503,state.restarting)
      if(state.locked())return reply(409)
      const reason=blocked(state.jobs,job)
      if(reason)return reply(409,{error:'busy',reason})
      if(!state.supports(job.mode,job))return reply(409)
      if(body.action==='approveSession'){
        const owner=state.approvableSession(job)
        if(!owner)return reply(409)
        owner.direct=true
      }
      state.launch(job)
    }else return reply(400)
    state.center.log(state.viewId(),device?.name||'PC',body.action,job.id)
    return reply(200)
  }
  if(req.url==='/preview-patch'){
    if(remote)return reply(403)
    const action=body.action??'create'
    if(action==='cancel'){
      if(typeof body.id!=='string'||!body.id)return reply(400)
      if(body.projectId&&body.projectId!==state.viewId())return reply(409)
      return state.previews.cancel(body.id,state.viewId())?reply(200,{ok:true}):reply(404)
    }
    if(action!=='create')return reply(400)
    if(body.projectId&&body.projectId!==state.viewId())return reply(409)
    if(state.shuttingDown||state.restart.draining)return reply(503,state.restarting)
    if(state.locked())return reply(409,state.integrationBusy)
    const project=state.current()
    if(!project||project.chat||!hasDevScript(project.root))return reply(409,{error:'no_dev_script',reason:'package.json에 dev 스크립트가 없음'})
    const {prompt,session='기본',mode='Auto'}=body
    if(typeof prompt!=='string'||!prompt.trim()||prompt.length>4000||typeof session!=='string'||!session.trim()||session.length>60)return reply(400)
    if(typeof mode!=='string'||(!Object.hasOwn(agents,mode)&&!['Auto','Review','Parallel','Discuss'].includes(mode)))return reply(400)
    const picked=state.pickPreviewAgent({mode,projectId:project.id,prompt:prompt.trim()})
    if(!picked.ok)return reply(picked.status,picked.body)
    const entry=state.previews.start({projectId:project.id,root:project.root,session:session.trim(),prompt:prompt.trim(),agentInfo:picked})
    return reply(202,entry)
  }
  if(req.url==='/jobs'){
    const submission={id,external,device,localOrOwner,remote,validDevice,secret,slackSession,remoteDesign,access,identity}
    return submitJob(reply,submission,body)
  }
  return false
}
