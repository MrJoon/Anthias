import fs from 'node:fs'
import http from 'node:http'
import {isIP} from 'node:net'
import {ownerAction,needsPin} from './remote/devices.js'
import {sameKey} from './remote/local-auth.js'
import {HISTORY_BYTES} from './projects/history.js'
import * as manage from './projects/management.js'
import {state} from './state.js'
import {handleDesignRoutes} from './routes/design.js'
import {handleDiff,handleJobProject,handleJobRoutes,handlePreviewPatchGet,handlePreviewPatchScreen,handleScreen} from './routes/jobs.js'
import {handleFiles,handleProjectRoutes} from './routes/projects.js'
import {handleCancelRestart,handleDevices,handleRemoteRoutes,handleRestart} from './routes/remote.js'
import {handleSettingsRoutes} from './routes/settings.js'
import {handleGetMemory,handleGetState,handleRequestStatus,handleStateRoutes} from './routes/state.js'
import {handleTalkRoutes} from './routes/talk.js'
import {handleUploadRoutes} from './routes/uploads.js'

const assets={
  ...Object.fromEntries(['language.js','ask-text.js','design-ui.js','design-flow.js','hub-ui.js','auth.js','station.js','manage.js','conversation.js','conversation.css','prose.js','detail.js','depth.js','studio.js','conductor.js','devui.js','attach.js','notifications.js','cli-updates.js','commands.js','screens.js','preview-patch.js','sw.js','studio.css','conductor.css','devui.css'].map(p=>['/'+p,['/'+p,p.endsWith('.css')?'text/css':'text/javascript']])),
  '/manifest.webmanifest':['/manifest.webmanifest','application/manifest+json'],
  ...Object.fromEntries([180,192,512].map(size=>['/icon-'+size+'.png',['/icon-'+size+'.png','image/png']])),
  '/icon.svg':['/icon.svg','image/svg+xml'],
  '/':['/index.html','text/html'],
  '/style.css':['/style.css','text/css'],
  '/app.js':['/app.js','text/javascript'],
  '/planner.js':['/planner.js','text/javascript'],
  '/plan-rules.js':['/plan-rules.js','text/javascript'],
  '/assignment.js':['/assignment.js','text/javascript'],
  '/allocation.js':['/allocation.js','text/javascript'],
  '/routing.js':['/routing.js','text/javascript'],
  '/dashboard.js':['/dashboard.js','text/javascript'],
  '/browser.js':['/browser.js','text/javascript'],
  '/browser.css':['/browser.css','text/css'],
  '/extras.js':['/extras.js','text/javascript'],
  '/extras.css':['/extras.css','text/css']
}

function handler(external){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    res.setHeader('X-Content-Type-Options','nosniff')
    const reply=(code,data={})=>{
      res.writeHead(code,{'Content-Type':'application/json'})
      res.end(JSON.stringify(data))
      return true
    }
    reply.jpeg=data=>{
      res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':data.length})
      res.end(data)
      return true
    }
    if(!external && !['localhost','127.0.0.1'].includes(req.headers.host?.split(':')[0])) return reply(403)
    if(req.method==='GET' && Object.hasOwn(assets,req.url)){
      const [path,type]=assets[req.url]
      res.setHeader('Content-Type',type+'; charset=utf-8')
      try{
        if(req.url==='/'){
          res.setHeader('Vary','Accept-Language')
          const raw=fs.readFileSync(new URL('../public'+path,import.meta.url),'utf8')
          const accept=req.headers['accept-language']
          const ranked=typeof accept==='string'?accept.split(',').map(p=>{
            const [tag,...rest]=p.trim().split(';')
            const q=rest.find(x=>x.trim().startsWith('q='))
            const w=q?Number(q.split('=')[1]):1
            return {lang:tag.trim().toLowerCase(),w:Number.isFinite(w)?w:0}
          }).filter(x=>x.lang&&x.w>0).sort((a,b)=>b.w-a.w):[]
          const autoEn=ranked.length>0&&!ranked[0].lang.startsWith('ko')
          return res.end(autoEn?raw.replace('<html lang="ko">','<html lang="en" data-auto-lang="en">'):raw)
        }
        return res.end(fs.readFileSync(new URL('../public'+path,import.meta.url)))
      }catch{return reply(404)}
    }
    const auth=req.headers.authorization
    const secret=auth?.startsWith('Bearer ')?auth.slice(7):''
    if(!external&&state.localKey){
      const known=sameKey(secret,state.localKey)
      if(req.url==='/local-auth'&&req.method==='POST'){
        if(req.headers['content-type']!=='application/json'||req.headers.origin!=='http://'+req.headers.host)return reply(403)
        try{
          let raw=''
          for await(const data of req){raw+=data;if(raw.length>512)return reply(413)}
          const input=JSON.parse(raw)
          if(input?.action==='code')return known?reply(200,{code:state.loginCodes.issue()}):reply(401)
          return input?.action==='redeem'&&state.loginCodes.redeem(input.code)?reply(200,{secret:state.localKey}):reply(401)
        }catch{return reply(400)}
      }
      if(!known)return reply(401,{local:true})
    }
    const findDevice=()=>state.accessList.get(secret,state.config.selected)||state.mobile.find(secret)
    const device=external&&findDevice()
    if(external&&req.url==='/auth/passkey'&&req.method==='POST'){
      try{
        if(req.headers['content-type']!=='application/json'||new URL(req.headers.origin).host!==req.headers.host)return reply(403)
        let raw=''
        for await(const data of req){raw+=data;if(raw.length>18000)return reply(413)}
        return reply(200,await state.mobile.auth(req.headers.origin,JSON.parse(raw)))
      }catch{return reply(401)}
    }
    const trusted=device?.role==='owner'
    const localOrOwner=!external||trusted
    const remote=!localOrOwner
    const validDevice=()=>device&&findDevice()?.id===device.id
    if(device&&req.url==='/auth/logout'&&req.method==='POST'){state.mobile.logout(secret);return reply(200)}
    const slackSession=remote&&!device&&state.slack.session(secret)
    const remoteDesign=()=>state.settings.designOptions?.mode!=='off'&&slackSession?.direct&&state.slack.session(secret)===slackSession&&state.current().shareDesign&&state.current().policy?.allowRemote!==false
    if(remote&&req.url==='/auth/logout'&&req.method==='POST'){
      state.slack.logout(secret)
      return reply(200)
    }
    if(remote&&req.method==='POST'&&['/auth/code','/auth/verify'].includes(req.url)){
      if(req.headers['content-type']!=='application/json')return reply(403)
      const owner=state.slack
      try{
        let raw=''
        req.setEncoding('utf8')
        for await(const chunk of req){raw+=chunk;if(raw.length>512)return reply(413)}
        if(owner!==state.slack)return reply(409)
        const input=JSON.parse(raw)
        if(!input||typeof input!=='object')return reply(400)
        // The external listener only accepts loopback connections from the local tunnel.
        const rawIP=req.headers['cf-connecting-ip']
        const ip=isIP(rawIP)===6?new URL('http://['+rawIP+']').hostname.slice(1,-1):isIP(rawIP)===4?rawIP:req.socket.remoteAddress
        const [status,result]=req.url==='/auth/code'?await owner.issue(ip):owner.verify(input,ip)
        if(result.retryAfter)res.setHeader('Retry-After',result.retryAfter)
        return reply(status,result)
      }catch{return reply(400)}
    }
    const access=device?{...device,direct:false,remaining:0}:slackSession?.direct?slackSession:slackSession?.away&&state.currentGrant()?state.currentGrant():slackSession||state.currentGrant()
    const requester=remote&&(device?device.role==='member':slackSession?slackSession.request:access&&state.sameSecret(secret,access.secret))
    if(remote && !device && !slackSession && !requester && !state.sameSecret(secret,state.key)){
      if(auth)state.slack.alert('externalKeyFailed')
      else if(req.url==='/state')state.slack.alert('externalLoginPage')
      return reply(401,{slack:state.slack.mode!=='off'})
    }
    if(remote&&req.url==='/state'&&req.headers['x-anthias-login']==='1'&&!slackSession)state.slack.alert('externalKeyOk')
    const id=localOrOwner?req.headers['x-anthias-view']??state.config.selected:state.config.selected
    if(!state.config.items.some(p=>p.id===id))return reply(409,{error:'project'})
    // The authorized project stays fixed while reading the body or awaiting tools.
    const identity=external?{owner:state.ownerOf(device,requester&&slackSession,requester&&access),browser:state.requestBrowser(req,res)}:{owner:'local'}
    return state.view.run(id,handleView,req,reply,{id,external,device,trusted,localOrOwner,remote,validDevice,secret,slackSession,remoteDesign,access,requester,identity})
  }

  async function handleView(req,reply,ctx){
    const {id,external,device,trusted,localOrOwner,remote,validDevice,secret,slackSession,remoteDesign,requester}=ctx
    if(!remote&&req.method==='GET'&&req.url.startsWith('/jobs/project/'))return handleJobProject(req,reply)
    if(!remote&&req.method==='GET'&&req.url.startsWith('/diff/'))return handleDiff(req,reply,ctx)
    if(!remote&&req.method==='GET'&&(req.url==='/files'||req.url.startsWith('/files?')))return handleFiles(req,reply)
    await state.ready
    if((remote&&id!==state.config.selected)||(device&&!validDevice()))return reply(401)
    if(!state.current())return reply(409,{error:'project'})
    if(remote&&!device&&(slackSession?state.slack.session(secret)!==slackSession:!state.sameSecret(secret,state.key)&&!state.sameSecret(secret,state.currentGrant()?.secret)))return reply(401,{slack:state.slack.mode!=='off'})
    if(req.method==='GET' && req.url==='/state')return handleGetState(reply,ctx)
    if(req.method==='GET'&&(req.url==='/sessions/memory'||req.url.startsWith('/sessions/memory?')))return handleGetMemory(req,reply,ctx)
    if(req.method==='GET'&&/^\/jobs\/[^/]+\/screens\//.test(req.url))return handleScreen(req,reply,ctx)
    if(req.method==='GET'&&/^\/preview-patch\/[\w-]{1,80}$/.test(req.url))return handlePreviewPatchGet(req,reply,ctx)
    if(req.method==='GET'&&/^\/preview-patch\/[^/]+\/screens\//.test(req.url))return handlePreviewPatchScreen(req,reply,ctx)
    if(!external&&req.headers.origin!=='http://'+req.headers.host)return reply(403)
    if(req.url==='/restart'&&req.method==='DELETE')return handleCancelRestart(reply,ctx)
    if(req.method!=='POST'||req.headers['content-type']!=='application/json') return reply(403)
    const checkingRequests=req.url==='/request-status'
    if(remote&&!checkingRequests){
      if((req.url==='/jobs'||req.url==='/talk/extend')&&(state.restart.draining||state.shuttingDown))return reply(503,state.restarting)
      if(!requester || !['/jobs','/talk/preview','/talk/extend','/control','/reaction','/switch-request','/project-create','/upload','/sessions/memory'].includes(req.url)&&!(req.url==='/design'&&remoteDesign())) return reply(403)
    }

    let body='',importing=false
    req.setEncoding('utf8')
    try{
      for await(const chunk of req){
        body+=chunk
        // Only a chat history import may be long. Its name stands in the part any request may send.
        if(!external&&req.url==='/manage'&&!importing)importing=/"action"\s*:\s*"historyImport"/.test(body.slice(0,18000))
        if(body.length>(importing?HISTORY_BYTES+18000:req.url==='/upload'?14000000:!remote&&req.url==='/dev'?300000:!remote&&req.url==='/sessions/memory'?60000:18000)) return reply(checkingRequests?400:413)
      }
      const long=body.length>18000
      body=JSON.parse(body)
      if(!body || typeof body!=='object') return reply(400)
      if(importing&&long&&body.action!=='historyImport')return reply(413)
    }catch{return reply(400)}

    // The body may arrive after the project or remote grant was changed.
    if((remote&&id!==state.config.selected)||(device&&!validDevice()))return reply(401)
    if(!state.current())return reply(409,{error:'project'})
    if(remote&&!device&&(slackSession?state.slack.session(secret)!==slackSession:!state.sameSecret(secret,state.currentGrant()?.secret)&&!(checkingRequests&&state.sameSecret(secret,state.key))))return reply(401)
    if(checkingRequests)return handleRequestStatus(req,reply,ctx,body)
    const pinRefusal=()=>{
      const proof=req.headers['x-anthias-confirm']
      if(!proof)return 428
      try{return state.accessList.confirm(device.id,decodeURIComponent(proof))?0:403}catch{return 403}
    }
    // Restart is server-wide, independent of the project selected on an owner device.
    if(req.url==='/restart')return handleRestart(req,reply,ctx,body,pinRefusal)
    if(!external&&req.url==='/devices')return handleDevices(reply,body)
    if(trusted){
      if(!ownerAction(req.url,body.action))return reply(403)
      if(req.headers['x-anthias-project']!==state.viewId())return reply(409)
      if(req.url==='/project'&&(!state.config.items.some(p=>p.id===body.id)||body.path))return reply(403)
      if(req.url==='/manage'&&['create','clone'].includes(body.action)){
        if(body.parent||body.path)return reply(403)
        try{
          const target=manage.creationPath(state.current().creation?.root||manage.creationFolder(),body.name)
          body.path=target
          delete body.name
        }catch{return reply(400)}
      }
      if(needsPin(req.url,body)){
        const refused=pinRefusal()
        if(refused)return reply(refused)
      }
    }
    if(device&&!trusted&&!['/jobs','/talk/preview','/talk/extend','/control','/reaction'].includes(req.url))return reply(403)

    if(await handleRemoteRoutes(req,reply,ctx,body))return
    if(await handleProjectRoutes(req,reply,ctx,body))return
    if(await handleUploadRoutes(req,reply,ctx,body))return
    if(await handleSettingsRoutes(req,reply,ctx,body))return
    if(await handleDesignRoutes(req,reply,ctx,body))return
    if(await handleStateRoutes(req,reply,ctx,body))return
    if(await handleTalkRoutes(req,reply,ctx,body))return
    if(await handleJobRoutes(req,reply,ctx,body))return
    return reply(404)
  }
}

process.on('SIGTERM',()=>state.shutdown())
process.on('SIGINT',()=>state.shutdown())
setInterval(state.scan,300000).unref()
await Promise.all([false,true].map(remote=>new Promise((resolve,reject)=>{
  http.createServer(handler(remote)).once('error',reject).listen(state.port+Number(remote),'127.0.0.1',resolve)
})))
state.queue.pump()
setInterval(state.tickSchedules,30000).unref()
state.tickSchedules()
console.log('Anthias http://127.0.0.1:'+state.port)
void state.ready.then(()=>{if(!state.shuttingDown)return state.claudeQuota.start()})
state.localUsage.start()
state.linkedChats.start()
state.orcaTabs.start()
// Tests that start a server turn this off: it reads the npm registry.
if(process.env.ANTHIAS_CLI_CHECK!=='off')void state.cliUpdates.start()
void state.slack.notifyServer('start')
// Only now: a second server that fails to get the ports must not touch the running tunnel.
void state.tunnel.resume?.()
