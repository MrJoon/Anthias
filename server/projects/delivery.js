import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import path,{join} from 'node:path'
import {homedir,tmpdir} from 'node:os'
import {userGit as git,currentPatch} from './workspace.js'
import {devAction} from './devtools.js'
const exec=promisify(execFile)
const live=new Map()
// Every headless browser that is running, including the ones that take screenshots of a task.
const browsers=new Set()
export async function closeScreens(root){
  await Promise.allSettled([...live.values()].filter(v=>!root||v.root===root).map(v=>v.close()))
  if(!root)await Promise.allSettled([...browsers].map(browser=>browser.close()))
}
// Where Chrome, then Chromium, then Edge are installed.
export function browserPaths({platform=process.platform,env=process.env,home=homedir()}={}){
  if(platform==='darwin')return ['Google Chrome','Chromium','Microsoft Edge'].flatMap(name=>
    ['/Applications',home+'/Applications'].map(folder=>`${folder}/${name}.app/Contents/MacOS/${name}`))
  if(platform==='win32'){
    const folders=[...new Set([env.ProgramFiles||'C:\\Program Files',env['ProgramFiles(x86)']||'C:\\Program Files (x86)',env.LOCALAPPDATA])].filter(Boolean)
    return ['Google\\Chrome\\Application\\chrome.exe','Chromium\\Application\\chrome.exe','Microsoft\\Edge\\Application\\msedge.exe']
      .flatMap(file=>folders.map(folder=>path.win32.join(folder,file)))
  }
  const folders=[...new Set([...(env.PATH||'').split(':').filter(folder=>folder.startsWith('/')),'/usr/bin','/usr/local/bin','/snap/bin'])]
  return ['google-chrome','google-chrome-stable','chromium','chromium-browser','microsoft-edge','microsoft-edge-stable']
    .flatMap(name=>folders.map(folder=>path.posix.join(folder,name)))
}
// ANTHIAS_BROWSER names another program file, or turns the browser off with "off". Returns null without one.
export function findBrowser({env=process.env,exists=fs.existsSync,...where}={}){
  const chosen=env.ANTHIAS_BROWSER
  if(chosen)return chosen!=='off'&&exists(chosen)?chosen:null
  return browserPaths({env,...where}).find(file=>exists(file))||null
}
const STATIC_ASSET_TYPES=new Set(['Image','Stylesheet','Font','Media'])
/* Starts a browser without a window and with an empty temporary profile, and opens one blank page in it.
   The page may only load from `origin`. Without one, nothing is loaded at all. */
export async function openBrowser({exec,origin,args=[]}){
  const folder=fs.mkdtempSync(join(tmpdir(),'anthias-shot-'))
  const logs=[],pending=new Map(),loadedAssets=new Set(),entry={close}
  let browser,seq=0,buffer='',sessionId,loaded=false,onLoaded=null,gone=false,frozenUrls=null
  async function close(){
    browsers.delete(entry)
    if(browser?.pid&&browser.exitCode===null&&!browser.signalCode){
      const exited=new Promise(resolve=>browser.once('exit',resolve))
      browser.kill()
      await Promise.race([exited,delay(500)])
      if(browser.exitCode===null&&!browser.signalCode)browser.kill('SIGKILL')
    }
    fs.rmSync(folder,{recursive:true,force:true,maxRetries:2})
  }
  browsers.add(entry)
  try{
    browser=spawn(exec,['--headless','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--disable-sync',
      '--use-mock-keychain','--password-store=basic',...args,'--user-data-dir='+folder,'--remote-debugging-pipe','about:blank'],
      {stdio:['ignore','ignore','ignore','pipe','pipe'],windowsHide:true})
    const fail=()=>{
      gone=true
      onLoaded?.();onLoaded=null
      for(const cb of [...pending.values()])cb({error:true})
    }
    browser.on('error',fail)
    browser.on('exit',fail)
    browser.stdio[3].on('error',fail)
    browser.stdio[4].on('error',fail)
    browser.stdio[4].setEncoding('utf8').on('data',chunk=>{
      buffer+=chunk
      const parts=buffer.split('\0')
      buffer=parts.pop()
      for(const raw of parts){
        let msg
        try{msg=JSON.parse(raw)}catch{continue}
        pending.get(msg.id)?.(msg)
        if(msg.sessionId!==sessionId)continue
        if(msg.method==='Fetch.requestPaused'){
          const {requestId,request,resourceType}=msg.params
          const parsed=Boolean(origin)&&URL.canParse(request.url)?new URL(request.url):null
          const sameOrigin=Boolean(parsed&&parsed.origin===origin)
          const normalized=sameOrigin?parsed.origin+parsed.pathname+parsed.search:''
          const method=(request.method||'GET').toUpperCase()
          const allowed=sameOrigin&&(!frozenUrls||(method==='GET'&&frozenUrls.has(normalized)))
          if(allowed&&!frozenUrls&&method==='GET'&&(!resourceType||STATIC_ASSET_TYPES.has(resourceType))){
            loadedAssets.add(normalized)
          }
          call(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId}:{requestId,errorReason:'BlockedByClient'}).catch(()=>{})
        }
        if(msg.method==='Page.loadEventFired'){loaded=true;onLoaded?.();onLoaded=null}
        if(logs.length>30)logs.shift()
        if(msg.method==='Runtime.exceptionThrown')logs.push(msg.params.exceptionDetails.exception?.description||msg.params.exceptionDetails.text)
        if(msg.method==='Runtime.consoleAPICalled'&&msg.params.type==='error')logs.push(msg.params.args.map(x=>x.value||x.description).join(' '))
      }
    })
    function call(method,params={},timeoutMs=8000){
      return new Promise((resolve,reject)=>{
        if(gone)return reject(Error('미리보기 브라우저 오류'))
        const id=++seq
        const timeout=setTimeout(()=>pending.get(id)?.({error:true}),timeoutMs)
        pending.set(id,msg=>{
          pending.delete(id)
          clearTimeout(timeout)
          if(msg.error)reject(Error('미리보기 브라우저 오류'))
          else resolve(msg.result)
        })
        browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
      })
    }
    // Runs `start`, which opens something, and waits until that has loaded or the time is up.
    async function load(start,waitMs=5000,settleMs=500){
      loaded=false
      const done=new Promise(resolve=>{onLoaded=resolve})
      await start()
      if(!loaded&&!gone)await Promise.race([done,delay(waitMs)])
      onLoaded=null
      if(settleMs>0&&!gone)await delay(settleMs)
    }
    const go=(url,{answerMs,waitMs,settleMs}={})=>load(async()=>{
      const nav=await call('Page.navigate',{url},answerMs)
      if(nav.errorText)throw Error('미리보기 연결 실패')
    },waitMs,settleMs)
    const size=(width,height,mobile)=>call('Emulation.setDeviceMetricsOverride',{width,height,mobile,deviceScaleFactor:1})
    const address=async()=>(await call('Page.getFrameTree')).frameTree.frame.url
    const freezeNetwork=allow=>{
      if(!allow)frozenUrls=null
      else if(allow===true)frozenUrls=new Set(loadedAssets)
      else frozenUrls=new Set(allow)
    }
    const loadedUrls=()=>[...loadedAssets]
    const {targetId}=await call('Target.createTarget',{url:'about:blank'})
    sessionId=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId
    await call('Page.enable')
    await call('Fetch.enable',{patterns:[{urlPattern:'*'}]})
    await call('Browser.setDownloadBehavior',{behavior:'deny'})
    await call('Runtime.enable')
    return {call,load,go,size,address,logs,loadedUrls,freezeNetwork,close}
  }catch(error){await close();throw error}
}
export async function capture(root,device,ports,body={},owner='local',offlineDocument=null){
  if(body.screen){
    const v=live.get(body.screen)
    if(!v||v.owner!==owner||v.root!==root||v.busy)throw Error('세션 종료')
    if(body.action==='close'){await v.close();return {}}
    v.busy=true
    try{
      const preview=await devAction(root,{action:'preview.status'})
      if(!preview.running||preview.url!==v.url)throw Error('미리보기 종료')
      return await v.frame(body)
    }catch(e){await v.close();throw e}finally{v.busy=false}
  }
  if(body.action!==undefined&&body.action!=='live')throw Error('화면 세션 필요')
  if(live.size>=4)throw Error('화면 수 제한')
  const preview=offlineDocument?{running:true,url:"http://127.0.0.1:1"}:await devAction(root,{action:'preview.status'})
  if(!preview.running||!preview.url)throw Error('미리보기 서버를 먼저 시작하세요.')
  const url=new URL(preview.url)
  if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!url.port||ports.includes(Number(url.port)))throw Error('지원하지 않는 미리보기 주소입니다.')
  let browser,timer,retain=false
  const screen=randomUUID()
  async function close(){
    clearTimeout(timer)
    live.delete(screen)
    await browser?.close()
  }
  live.set(screen,{root,close,busy:true})
  try{
    const program=findBrowser()
    if(!program)throw Error('브라우저 없음')
    const mobile=device==='mobile'
    const width=mobile?390:device==='tablet'?820:1366,height=mobile?844:device==='tablet'?1080:900
    browser=await openBrowser({exec:program,origin:offlineDocument?undefined:url.origin})
    const {call,logs}=browser
    await browser.size(width,height,mobile)
    if(offlineDocument)await browser.load(async()=>{
      await call('Emulation.setScriptExecutionDisabled',{value:true})
      const {frameTree}=await call('Page.getFrameTree')
      await call('Page.setDocumentContent',{frameId:frameTree.frame.id,html:offlineDocument})
    })
    else await browser.go(url.href)
    async function frame({action,x,y,text,dy}){
      if(action&&!['live','frame','tap','scroll','insert','reload'].includes(action))throw Error('지원하지 않는 조작')
      if(action==='tap'||action==='scroll'){
        if(![x,y].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw Error()
        const pos={x:x*width,y:y*height}
        if(action==='tap'){
          for(const type of ['mousePressed','mouseReleased'])
            await call('Input.dispatchMouseEvent',{type,...pos,button:'left',clickCount:1})
        }else if(Number.isFinite(dy))await call('Input.dispatchMouseEvent',{type:'mouseWheel',...pos,deltaX:0,deltaY:Math.max(-900,Math.min(900,dy))})
      }
      if(action==='insert'&&typeof text==='string'&&text.length<=500)await call('Input.insertText',{text})
      if(action==='reload')await call('Page.reload')
      if(action!=='frame')await delay(120)
      const address=await browser.address()
      if(offlineDocument?address!=='about:blank':new URL(address).origin!==url.origin)throw Error('프로젝트 이탈')
      const format=retain?'jpeg':'png'
      const {data}=await call('Page.captureScreenshot',{format,...(retain?{quality:72}:{}),captureBeyondViewport:false})
      if(retain){
        clearTimeout(timer)
        timer=setTimeout(()=>void close().catch(()=>{}),45000)
        timer.unref()
      }
      return {screen:retain?screen:undefined,image:'data:image/'+format+';base64,'+data,
        logs:[preview.logs?.slice(-2000),...logs.slice(-10)].join('\n').slice(-5000)}
    }
    retain=body.action==='live'
    if(retain)live.set(screen,{root,owner,close,frame,url:preview.url})
    return await frame(body)
  }catch(e){retain=false;throw e}
  finally{if(!retain)await close()}
}
export function undo(job,root){
  if(!job.applied||job.commit||job.pushed||!job.appliedHash||git(root,['rev-parse','HEAD']).trim()!==job.baseCommit)throw Error()
  const patch=currentPatch(job)
  if(patch.hash!==job.appliedHash)throw Error()
  git(root,['apply','--reverse','--check','-'],patch.diff)
  git(root,['apply','--reverse','-'],patch.diff)
  delete job.applied
  delete job.appliedHash
  job.undone=Date.now()
}
export function deployments(root){
  const files=git(root,['ls-tree','--name-only','HEAD','.github/workflows/']).trim().split('\n')
  return files.filter(f=>/^\.github\/workflows\/[a-zA-Z0-9_-]*deploy[a-zA-Z0-9_-]*\.ya?ml$/i.test(f)&&/\bworkflow_dispatch\b/.test(git(root,['show','HEAD:'+f]))).map(f=>f.split('/').pop())
}
export async function deploy(root,name,commit){
  if(!deployments(root).includes(name)||git(root,['rev-parse','HEAD']).trim()!==commit||git(root,['status','--porcelain']))throw Error()
  const branch=git(root,['branch','--show-current']).trim()
  if(!branch||git(root,['ls-remote','origin','refs/heads/'+branch]).split(/\s/)[0]!==commit)throw Error()
  await exec('gh',['workflow','run',name,'--ref',branch],{cwd:root,timeout:30000})
  return {name,branch,commit}
}
