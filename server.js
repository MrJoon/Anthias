import {basename} from 'node:path'
import {readQuota,quotaChange} from './quota.js'
import {balance,recoveryCandidates} from './public/routing.js'
import {devAction,stopAllPreviews} from './devtools.js'
import {discoverCatalog,adapt} from './catalog.js'
import {saveImage,imagePrompt} from './images.js'
import {invoke} from './runner.js'
const attachments=new Map()
import {SlackAccess} from './slack-access.js'
import http from 'node:http'
import fs from 'node:fs'
import { homedir } from 'node:os'
import { randomBytes, randomUUID } from 'node:crypto'
import {workflow,over} from './workflow.js'
import {prepare,changes,apply,publish,destination,project as register} from './workspace.js'
import {metrics} from './metrics.js'
import {discover,verify} from './providers.js'
import {categories,learn,recommend,classify} from './public/routing.js'
import { AgentHealth, agents, run, recentDialogue } from './runner.js'
import {efforts,models,smallTalk} from './public/planner.js'
import {createQueue} from './queue.js'
import {browse,repoInfo} from './explorer.js'
import {contextFor} from './memory.js'
import {verifyChanges,evaluateQuality} from './verify.js'
import {createTunnel} from './tunnel.js'

const health = new AgentHealth()
const base = homedir()+'/.anthias/'+Buffer.from(process.cwd()).toString('base64url')
fs.mkdirSync(base,{recursive:true,mode:0o700})
const settingsPath=homedir()+'/.anthias/preferences.json'
const settings=fs.existsSync(settingsPath)?JSON.parse(fs.readFileSync(settingsPath)):{enabled:{},preferred:{},reserve:{}}
settings.enabled??={}
settings.preferred??={}
settings.reserve??={}
settings.recoveryFloor??={}
function saveSettings(){
  fs.writeFileSync(settingsPath+'.tmp',JSON.stringify(settings),{mode:0o600})
  fs.renameSync(settingsPath+'.tmp',settingsPath)
}
const verified=new Set()
let available=[],providers=[],quota={},checkedAt=0,scanning,queue
let catalog={models:{},versions:{}}
function scan(){
  if(!scanning)scanning=discover(settings.enabled,verified).then(result=>{
    ;({available,providers,quota,checkedAt}=result)
    void discoverCatalog([...available]).then(c=>{catalog=c}).catch(()=>{})
  }).finally(()=>{
    scanning=null
    if(!shuttingDown)queue?.pump()
  })
  return scanning
}
const ready=scan()
setInterval(scan,300000).unref()
const file=base+'/jobs.json'
const jobs=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):[]
const registry=base+'/projects.json'
const config=fs.existsSync(registry)?JSON.parse(fs.readFileSync(registry)):{items:[{id:'default',name:basename(process.cwd()),root:process.cwd()}],selected:'default'}
const current=()=>config.items.find(p=>p.id===config.selected)
const slackForProject=()=>new SlackAccess(base+'/slack-'+config.selected+'.json')
let slack=slackForProject()
const scoped=()=>jobs.filter(j=>j.projectId===config.selected)
for(const j of jobs){j.projectId??='default';j.id??=randomUUID()}
let controller,chatController
function save(){
  fs.writeFileSync(file+'.tmp',JSON.stringify(jobs),{mode:0o600})
  fs.renameSync(file+'.tmp',file)
}
let recovery
for(const job of jobs) if(job.status==='실행 중'||job.status==='복구 대기'){
  if(job.recover&&!job.recovered&&!job.parts&&job.baseCommit&&job.projectId===config.selected) recovery=job
  job.status='중단'
  for(const step of job.steps) if(step.status==='실행 중') step.status='중단'
}
save()
const newKey=()=>randomBytes(24).toString('base64url')
let key=newKey()
let grant=null
// Ephemeral binding only. Never persist bearer credentials with jobs.
const sessionOwners=new WeakMap()
function approvableSession(job){
  const session=sessionOwners.get(job)
  return session && !session.direct && slack.contains(session) ? session : null
}
const pending='승인 대기'
const active=()=>jobs.some(job=>job.status==='실행 중')
const currentGrant=()=>grant?.expires>Date.now()?grant:null

function reserved(name){
  const limit=settings.reserve?.[name]
  if(!limit)return false
  const q=quota[name]
  const five=q?.five,week=q?.week
  const hasFive=Number.isFinite(five),hasWeek=Number.isFinite(week)
  if(!hasFive&&!hasWeek)return true
  if(hasFive&&five<=limit)return true
  if(hasWeek&&week<=limit)return true
  return false
}
function route(job){
  const paused=health.snapshot()
  const preferredDefault=job?.defaultLlm&&available.includes(job.defaultLlm)?job.defaultLlm:settings.mainChat?.name
  return balance(recommend(available.filter(n=>!paused[n]&&!reserved(n)),learn(jobs),quota,job,settings.preferred),job,quota,preferredDefault,jobs)
}
const supports=mode=>['Auto','Review','Parallel'].includes(mode)?route({prompt:''}).length>0:available.includes(mode)

let measurement=0
function launch(job){
  const handle=new AbortController()
  if(job.chat)chatController=handle
  else controller=handle
  job.started=Date.now()
  delete job.finished
  delete job.note
  delete job.validation
  delete job.quality
  // Keep the long per-installation key out of model-visible checkout paths.
  if(job.baseCommit)job.dir??=base+'/'+job.id
  else {
    const root=homedir()+'/.anthias/work'
    fs.mkdirSync(root,{recursive:true,mode:0o700})
    job.dir=fs.mkdtempSync(root+'/w-')+'/repo'
  }
  job.status='실행 중'
  save()
  delete job.quotaUsed
  const ticket=++measurement
  const overlap=jobs.some(j=>j!==job&&j.status==='실행 중')
  void start(job,handle,overlap||job.resuming?null:ticket)
}

queue=createQueue({jobs,currentId:()=>config.selected,active,launch,save,supports})

function history(remote){
  const jobs=scoped().filter(j=>!remote||!j.chat)
  const visible=jobs.filter(j=>j.status===pending || j.status==='실행 중' || j.status==='대기열')
  const rest=jobs.filter(j=>!visible.includes(j))
  const recent=[...visible,...rest].slice(0,30)
  if(!remote) return recent.map(job=>{
    const owner=job.status===pending&&approvableSession(job)
    return owner?{...job,sessionApprovalUntil:owner.expires}:job
  })
  return recent.map(({dir,steps,parts,...j})=>({
    ...j,steps:steps.map(({rating,...s})=>({...s,text:s.status==='완료'?s.text?.replaceAll(homedir(),'~'):''}))
  }))
}
const port=Number(process.env.PORT||4317)
const tunnel=createTunnel({remotePort:port+1})

async function runVerify(job){
  const runTests=!job.remote&&job.repair===true
  try{
    const res=await verifyChanges(job.dir,job.baseCommit,controller.signal,{runTests})
    if(res&&typeof res==='object'&&typeof res.ok==='boolean')return res
    return {ok:false,summary:'검증 결과 오류',checked:0,syntaxOk:false}
  }catch(e){
    return {ok:false,summary:e?.message||'검증 오류',checked:0,syntaxOk:false}
  }
}

async function start(job,controller,ticket){
  let before
  try{
    await ready
    if(!supports(job.mode)){job.status='중단';job.note='사용 가능한 CLI를 확인하세요.';return}
    if(!job.baseCommit)prepare(job,current().root)
    if(controller.signal.aborted){job.status='중단';return}
    const prior=scoped().filter(j=>j.session===job.session && (!job.remote||j.remote) && j.status==='완료' && j!==job).slice(0,30)
    const extra=[]
    if(job.resuming)extra.push(...job.steps.filter(s=>s.status==='완료').slice(-2).map(s=>s.text?.slice(-600)).filter(Boolean))
    if(job.turns) extra.push(...job.turns.slice(-3).map(t=>t.slice(-300)))
    const resumeContext=extra.length?'\n이 세션의 이전 요청과 결과 요약 (참고용)\n'+extra.join('\n'):''
    const skipIndex=smallTalk(job.prompt)&&!attachments.has(job.id)
    const context=skipIndex?recentDialogue(job,prior):(contextFor(job.dir,job.prompt,prior,{remote:!!job.remote,session:job.session,baseCommit:job.baseCommit,projectRoot:current().root,storeDir:base+'/memory'})||'')+resumeContext
    const ranked=route(job)
    const manual=available.includes(job.mode)
    const pool=manual?[job.mode]:ranked.map(r=>r.name)
    if(!pool.length){job.status='중단';job.note='사용 가능한 CLI를 확인하세요.';return}
    if(ticket===measurement){
      before=await readQuota(pool)
      if(controller.signal.aborted){job.status='중단';return}
    }
    job.category=classify(job.prompt)
    job.selection=manual?'직접 지정':ranked[0]?.name
    if(job.chat){
      const fallbackPool=[...new Set([...pool,...ranked.map(r=>r.name)])]
      job.status=await run(job,save,fallbackPool,invoke,health,{signal:controller.signal,context,fallbackOnLimit:true})
      return
    }
    const call=(name,prompt,dir,selection,options)=>{
      const path=attachments.get(job.id)
      const next=manual?null:adapt(job,name,catalog,false,selection)
      const adjusted=next?.model?{...selection,model:next.model}:selection
      return invoke(name,prompt+(path?imagePrompt(name,path):''),dir,adjusted,{...options,image:path}).then(result=>({...result,model:result.model||adjusted.model}))
    }
    const recover=async()=>{
      const eligible=()=>recoveryCandidates(available,quota,settings.reserve,settings.recoveryFloor,health.snapshot()).filter(n=>!pool.includes(n))
      const names=eligible()
      if(!names.length)return
      const fresh=await readQuota(names)
      const [name]=recoveryCandidates(names,fresh,settings.reserve,settings.recoveryFloor,health.snapshot())
      if(name&&eligible().includes(name)){
        if(before)before[name]=fresh[name]
        return name
      }
    }
    let status=await workflow(job,save,pool,health,controller.signal,context,call,route,manual?undefined:learn(jobs),manual?undefined:recover)
    if(status==='중단'&&!manual&&job.steps.at(-1)?.status==='실패'){
      const held=available.filter(reserved).map(n=>n+' '+settings.reserve[n]+'%')
      if(held.length)job.note='자동 전환 불가 · 보존 한도 적용 중 ('+held.join(', ')+')'
    }
    if(status==='완료'&&!controller.signal.aborted){
      job.validation=await runVerify(job)
      save()
      if(controller.signal.aborted){
        status='중단'
      }else if(!job.validation.ok){
        const provider=manual?job.mode:route(job)[0]?.name
        if(!job.remote&&job.repair===true&&provider&&!over(job)){
          const repairJob={...job,mode:provider,prompt:job.prompt+'\n\n자동 검증 실패 — 아래 문제를 수정하세요:\n'+(job.validation.summary||''),steps:job.steps}
          const repairResult=await run(repairJob,save,[provider],call,health,{signal:controller.signal,over:()=>over(job)})
          if(controller.signal.aborted){
            status='중단'
          }else{
            const retested=await runVerify(job)
            job.validation={...retested,repaired:repairResult==='완료',retested:true}
            save()
            status=controller.signal.aborted?'중단':repairResult==='완료'&&job.validation.ok?'완료':'검증 실패'
          }
        }else{
          status='검증 실패'
        }
      }
    }
    job.status=status
  }catch(e){
    console.error(e.message)
    job.status='중단'
  }finally{
    for(const step of job.steps)if(step.status==='실행 중')step.status='중단'
    if(shuttingDown&&job.recover&&job.status==='중단')job.status='복구 대기'
    if(!job.chat)job.quality=evaluateQuality(job)
    job.finished=Date.now()
    if(attachments.has(job.id)){
      fs.rmSync(attachments.get(job.id),{force:true})
      attachments.delete(job.id)
    }
    save()
    if(before&&ticket===measurement&&!shuttingDown&&job.steps.length){
      const names=[...new Set(job.steps.map(s=>s.name))]
      void readQuota(names).then(after=>{
        if(ticket!==measurement||shuttingDown)return
        job.quotaUsed=quotaChange(before,after,job.steps)
        save()
      }).catch(()=>{})
    }
    void slack.notify(job).catch(()=>{})
    if(!shuttingDown)queue.pump()
  }
}
let shuttingDown=false
process.on('SIGTERM',()=>{
  shuttingDown=true
  queue.close()
  tunnel.stop()
  void stopAllPreviews(350).catch(()=>{})
  controller?.abort()
  chatController?.abort()
  setTimeout(()=>process.exit(),500)
})
const assets={
  ...Object.fromEntries(['conversation.js','conversation.css','prose.js','studio.js','conductor.js','devui.js','images.js','notifications.js','sw.js','studio.css','conductor.css','devui.css'].map(p=>['/'+p,['/'+p,p.endsWith('.css')?'text/css':'text/javascript']])),
  '/manifest.webmanifest':['/manifest.webmanifest','application/manifest+json'],
  ...Object.fromEntries([180,192,512].map(size=>['/icon-'+size+'.png',['/icon-'+size+'.png','image/png']])),
  '/icon.svg':['/icon.svg','image/svg+xml'],
  '/':['/index.html','text/html'],
  '/style.css':['/style.css','text/css'],
  '/app.js':['/app.js','text/javascript'],
  '/planner.js':['/planner.js','text/javascript'],
  '/routing.js':['/routing.js','text/javascript'],
  '/dashboard.js':['/dashboard.js','text/javascript'],
  '/browser.js':['/browser.js','text/javascript'],
  '/browser.css':['/browser.css','text/css'],
  '/extras.js':['/extras.js','text/javascript'],
  '/extras.css':['/extras.css','text/css']
}
function handler(remote){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    res.setHeader('X-Content-Type-Options','nosniff')
    const reply=(code,data={})=>{
      res.writeHead(code,{'Content-Type':'application/json'})
      res.end(JSON.stringify(data))
    }
    if(!remote && !['localhost','127.0.0.1'].includes(req.headers.host?.split(':')[0])) return reply(403)
    if(req.method==='GET' && Object.hasOwn(assets,req.url)){
      const [path,type]=assets[req.url]
      res.setHeader('Content-Type',type+'; charset=utf-8')
      try{return res.end(fs.readFileSync(new URL('./public'+path,import.meta.url)))}catch{return reply(404)}
    }
    const auth=req.headers.authorization
    const secret=auth?.startsWith('Bearer ')?auth.slice(7):''
    const slackSession=remote&&slack.session(secret)
    if(remote&&req.url==='/auth/logout'&&req.method==='POST'){
      slack.logout(secret)
      return reply(200)
    }
    if(remote&&req.method==='POST'&&['/auth/code','/auth/verify'].includes(req.url)){
      if(req.headers['content-type']!=='application/json')return reply(403)
      const owner=slack
      try{
        let raw=''
        req.setEncoding('utf8')
        for await(const chunk of req){raw+=chunk;if(raw.length>512)return reply(413)}
        if(owner!==slack)return reply(409)
        const input=JSON.parse(raw)
        if(!input||typeof input!=='object')return reply(400)
        const [status,result]=req.url==='/auth/code'?await owner.issue():owner.verify(input)
        return reply(status,result)
      }catch{return reply(400)}
    }
    const access=slackSession?.direct?slackSession:slackSession?.away&&currentGrant()?currentGrant():slackSession||currentGrant()
    const requester=remote&&(slackSession?slackSession.request:access&&secret===access.secret)
    if(remote && !slackSession && !requester && secret!==key){
      if(auth)slack.alert('외부 접속 키 인증 실패')
      else if(req.url==='/state')slack.alert('외부 로그인 화면 접속')
      return reply(401,{slack:slack.mode!=='off'})
    }
    if(remote&&req.url==='/state'&&req.headers['x-anthias-login']==='1'&&!slackSession)slack.alert('외부 키 인증 성공')
    if(!remote&&req.method==='GET'&&req.url.startsWith('/diff/')){
      const job=scoped().find(j=>j.id===req.url.slice(6))
      if(!job||job.status==='실행 중')return reply(409)
      try{return reply(200,{...changes(job),target:destination(current().root)})}catch{return reply(409)}
    }
    if(!remote&&req.method==='GET'&&(req.url==='/files'||req.url.startsWith('/files?'))){
      try{
        const url=new URL(req.url,'http://127.0.0.1')
        const path=url.searchParams.get('path')
        const root=current().root
        return reply(200,path?browse(root,path):{...browse(root,''),...repoInfo(root)})
      }catch{return reply(400)}
    }
    await ready
    if(remote&&(slackSession?slack.session(secret)!==slackSession:secret!==key&&currentGrant()?.secret!==secret))return reply(401,{slack:slack.mode!=='off'})
    if(req.method==='GET' && req.url==='/state'){
      const data={project:current().name,projectId:config.selected,remote,available,quota,checkedAt,
        order:route({prompt:''}).map(r=>r.name),metrics:metrics(scoped()),paused:health.snapshot(),jobs:history(remote)}
      if(remote)data.slackEnabled=slack.mode!=='off'
      if(slackSession)data.sessionExpires=slackSession.expires
      if(!remote) Object.assign(data,{versions:catalog.versions,mainChat:settings.mainChat||null,tunnel:tunnel.status(),notifications:!!slack.notifications,slack:slack.status(),key,grant:access,projects:config.items,providers,preferred:settings.preferred,reserve:settings.reserve,recoveryFloor:settings.recoveryFloor,stats:learn(jobs)})
      if(requester) data.grant={expires:Math.min(access.expires,slackSession?.expires??Infinity),remaining:access.remaining,...(access.direct?{direct:true}:{})}
      return reply(200,data)
    }
    if(req.method!=='POST'||req.headers['content-type']!=='application/json') return reply(403)
    if(remote){
      if(!requester || req.url!=='/jobs') return reply(403)
    }else if(req.headers.origin!=='http://'+req.headers.host) return reply(403)

    let body=''
    req.setEncoding('utf8')
    try{
      for await(const chunk of req){body+=chunk;if(body.length>(!remote&&req.url==='/jobs'?1500000:!remote&&req.url==='/dev'?300000:18000)) return reply(413)}
      body=JSON.parse(body)
      if(!body || typeof body!=='object') return reply(400)
    }catch{return reply(400)}

    if(!remote&&req.url==='/main-chat'){
      const {name,model='',effort='auto'}=body
      if(name!==''&&(!available.includes(name)||!efforts.includes(effort)||typeof model!=='string'||model&&!models[name]?.includes(model)))return reply(400)
      settings.mainChat=name?{name,model,effort}:null
      saveSettings()
      return reply(200)
    }
    if(!remote&&req.url==='/dev'){
      if(body.projectId!==config.selected||active())return reply(409)
      try{return reply(200,await devAction(current().root,(( {projectId,...args} )=>args)(body)))}
      catch(e){return reply(400,{error:e.message})}
    }
    if(!remote&&req.url==='/slack'){
      try{return reply(await slack.configure(body))}
      catch{return reply(500)}
    }
    if(!remote&&req.url==='/tunnel'){
      const {action}=body
      if(action==='start'){
        const next=await tunnel.start()
        return reply(next.state==='running'?200:422,{tunnel:next})
      }
      if(action==='stop')return reply(200,{tunnel:tunnel.stop()})
      if(action==='refresh')return reply(200,{tunnel:tunnel.refresh()})
      return reply(400)
    }
    if(!remote && req.url==='/providers'){
      if(active())return reply(409)
      const {action,name,category,percent}=body
      if(action==='refresh'){
        await scan()
      }else if(action==='toggle'&&Object.hasOwn(agents,name)&&typeof body.enabled==='boolean'){
        if(scanning)await scanning
        settings.enabled[name]=body.enabled
        verified.delete(name)
        saveSettings()
        await scan()
      }else if(action==='test'&&providers.find(p=>p.name===name)?.canTest){
        if(!await verify(name))return reply(422)
        verified.add(name)
        await scan()
      }else if(action==='prefer'&&Object.hasOwn(categories,category)&&(name===''||available.includes(name))){
        settings.preferred[category]=name
        saveSettings()
      }else if(action==='reserve'&&Object.hasOwn(agents,name)&&Number.isInteger(percent)&&percent>=0&&percent<=100){
        settings.reserve[name]=percent
        delete settings.recoveryFloor[name]
        saveSettings()
        if(!shuttingDown)queue.pump()
      }else if(action==='recoveryFloor'&&Object.hasOwn(agents,name)&&Number.isInteger(percent)&&percent>=-1&&percent<settings.reserve[name]){
        if(percent===-1)delete settings.recoveryFloor[name]
        else settings.recoveryFloor[name]=percent
        saveSettings()
        if(!shuttingDown)queue.pump()
      }else return reply(400)
      return reply(200)
    }
    if(!remote && req.url==='/queue/cancel'){
      if(typeof body.id!=='string'||!queue.cancel(body.id))return reply(404)
      return reply(200)
    }
    if(!remote && req.url==='/rating'){
      const job=scoped().find(j=>j.id===body.id)
      const step=job?.steps[body.index]
      if(!Number.isInteger(body.index)||!step||job.status==='실행 중'||step.status!=='완료'||step.role==='계획'||![-1,0,1].includes(body.rating))return reply(400)
      step.rating=body.rating
      save()
      return reply(200)
    }
    if(!remote && req.url==='/project'){
      if(active()) return reply(409)
      try{
        let selected=config.items.find(p=>p.id===body.id)
        if(!selected){
          const item=register(body.path)
          selected=config.items.find(p=>p.root===item.root)
          if(!selected){selected=item;config.items.push(item)}
        }
        slack.clear()
        config.selected=selected.id
        slack=slackForProject()
        fs.writeFileSync(registry,JSON.stringify(config),{mode:0o600})
        key=newKey()
        grant=null
        if(!shuttingDown)queue.pump()
        return reply(200)
      }catch{return reply(400)}
    }
    if(!remote&&req.url==='/control'){
      const job=scoped().find(j=>j.id===body.id)
      if(!job)return reply(404)
      if(body.action==='stop'&&job.status==='실행 중'){
        job.recover=false
        ;(job.chat?chatController:controller)?.abort()
        return reply(200)
      }
      if(active()||!job.baseCommit||job.applied)return reply(409)
      if(job.chat)return reply(409)
      if(body.action==='publish'){
        if(job.quality?.evidence?.verdicts?.some(v=>v.status==='미충족'))return reply(409)
        try{publish(job,current().root,body);save();return reply(200)}
        catch{save();return reply(409,{applied:!!job.applied,committed:!!job.commit})}
      }
      if(body.action==='apply'){
        try{apply(job,current().root,body.hash);save();return reply(200)}catch{return reply(409)}
      }
      if(body.action==='resume' && (!job.parts||job.merged)){
        if(typeof body.prompt!=='string'||body.prompt.length>4000||!supports(job.mode))return reply(400)
        if(job.status==='예산 도달'||job.status==='중단')job.budgetStart=job.steps.length
        if(body.prompt.trim()){
          job.turns??=[]
          job.turns.push(job.prompt)
          job.prompt=body.prompt.trim()
        }
        job.resuming=true
        launch(job)
        return reply(202)
      }
      return reply(400)
    }
    if(!remote && req.url==='/grant'){
      if(!['request','away','revoke'].includes(body.action)) return reply(400)
      const away=body.action==='away'
      const {hours=away?1:8,limit=3}=body
      if(![1,8,24].includes(hours)||![3,10,20].includes(limit))return reply(400)
      grant=body.action==='revoke'?null:{
        secret:newKey(), expires:Date.now()+hours*3600000, remaining:away?limit:0
      }
      return reply(200)
    }
    if(!remote && req.url==='/decision'){
      const job=scoped().find(j=>j.id && j.id===body.id)
      if(!job || job.status!==pending || (!supports(job.mode)&&body.action!=='reject')) return reply(409)
      if(body.action==='reject'){
        job.status='거절'
        save()
      }else if(body.action==='approve'||body.action==='approveSession'){
        if(active()) return reply(409)
        if(body.action==='approveSession'){
          const owner=approvableSession(job)
          if(!owner)return reply(409)
          owner.direct=true
        }
        launch(job)
      }else return reply(400)
      return reply(200)
    }
    if(req.url!=='/jobs') return reply(404)
    // Recheck after reading the body in case the key was revoked during upload.
    if(remote && (slackSession?slack.session(secret)!==slackSession:currentGrant()!==access)) return reply(401,{slack:slack.mode!=='off'})
    if(slackSession?.away&&access!==slackSession&&currentGrant()!==access)return reply(409)
    if(body.projectId && body.projectId!==config.selected)return reply(409)
    const chat=!remote&&body.chat===true
    let chatFallbackFrom=''
    if(chat){
      if(!settings.mainChat)return reply(409)
      const primaryAvailable=available.includes(settings.mainChat.name)
      const primaryExhausted=providers.find(p=>p.name===settings.mainChat.name)?.status==='한도 소진'
      const fallbackName=!primaryAvailable&&primaryExhausted?route({prompt:typeof body.prompt==='string'?body.prompt:''})[0]?.name:null
      if(!primaryAvailable&&!fallbackName)return reply(409)
      if(primaryAvailable){
        Object.assign(body,settings.mainChat,{mode:settings.mainChat.name,repair:false,recover:false,queue:false})
      }else{
        chatFallbackFrom=settings.mainChat.name
        Object.assign(body,{model:'',effort:settings.mainChat.effort||'auto',mode:fallbackName,repair:false,recover:false,queue:false})
      }
    }
    const {prompt,mode,effort='auto',model='',defaultLlm='',tokens=0,usd=0,session='기본'}=body
    if(!Number.isSafeInteger(tokens)||tokens<0||!Number.isFinite(usd)||usd<0||
       typeof session!=='string'||!session.trim()||session.length>60)return reply(400)
    if(typeof defaultLlm!=='string'||(defaultLlm&&!available.includes(defaultLlm)))return reply(400)
    if(!efforts.includes(effort)||typeof model!=='string'||(model && !models[mode]?.includes?.(model))) return reply(400)
    if(typeof prompt!=='string'|| !prompt.trim()||prompt.length>4000||!available.length||
       !['Auto','Review','Parallel',...available].includes(mode)) return reply(400)
    const queued=!remote && body.queue===true
    const wait=remote && !access.direct && access.remaining===0
    if(wait && scoped().filter(j=>j.status===pending).length>=5) return reply(429)
    if(!queued && !wait && ((chat?jobs.some(j=>j.chat&&j.status==='실행 중'):active()) || !supports(mode))) return reply(409)
    const job={chat,recover:!remote&&body.recover===true,repair:!remote&&body.repair===true,id:randomUUID(),projectId:config.selected,tokens,usd,session:session.trim(),prompt:prompt.trim(),mode,effort,model,...(defaultLlm?{defaultLlm}:{}),remote,date:Date.now(),steps:[],status:pending}
    if(chatFallbackFrom)job.note=chatFallbackFrom+' 한도 소진으로 '+mode+'로 대체 대화했습니다.'
    if(body.image){
      if(remote||chat||queued||!['Gemini','Codex'].includes(mode))return reply(400)
      try{attachments.set(job.id,saveImage(base,body.image))}catch{return reply(400)}
    }
    if(queued){
      if(!queue.enqueue(job,body.when||0)) return reply(400)
      return reply(202,{id:job.id,status:job.status})
    }
    jobs.unshift(job)
    if(wait && slackSession?.request && !slackSession.away)sessionOwners.set(job,slackSession)
    if(wait){save();void slack.notify(job).catch(()=>{})}
    else {
      if(remote&&!access.direct) access.remaining--
      launch(job)
    }
    reply(202,{id:job.id,status:job.status})
  }
}
await Promise.all([false,true].map(remote=>new Promise((resolve,reject)=>{
  http.createServer(handler(remote)).once('error',reject).listen(port+Number(remote),'127.0.0.1',resolve)
})))
if(recovery){
  recovery.resuming=true
  recovery.recovered=true
  launch(recovery)
}
console.log('Anthias http://127.0.0.1:'+port)
