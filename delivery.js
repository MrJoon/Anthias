import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {userGit as git,currentPatch} from './workspace.js'
import {devAction} from './devtools.js'
const exec=promisify(execFile)
const live=new Map()
export async function closeScreens(root){
  await Promise.allSettled([...live.values()].filter(v=>!root||v.root===root).map(v=>v.close()))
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
  const folder=fs.mkdtempSync(join(tmpdir(),'anthias-shot-'))
  let browser,timer,retain=false
  const screen=randomUUID()
  async function close(){
    clearTimeout(timer)
    live.delete(screen)
    if(browser?.pid&&browser.exitCode===null){
      browser.kill()
      for(let i=0;i<10&&browser.exitCode===null&&!browser.signalCode;i++)await delay(50)
      if(browser.exitCode===null&&!browser.signalCode)browser.kill('SIGKILL')
    }
    fs.rmSync(folder,{recursive:true,force:true,maxRetries:2})
  }
  live.set(screen,{root,close,busy:true})
  try{
    const chrome=process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':
      process.platform==='win32'?join(process.env.ProgramFiles||'C:\\Program Files','Google/Chrome/Application/chrome.exe'):'google-chrome'
    const mobile=device==='mobile'
    const width=mobile?390:device==='tablet'?820:1366,height=mobile?844:device==='tablet'?1080:900
    browser=spawn(chrome,['--headless','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--disable-sync',
      '--use-mock-keychain','--password-store=basic','--user-data-dir='+folder,'--remote-debugging-pipe','about:blank'],
      {stdio:['ignore','ignore','ignore','pipe','pipe'],windowsHide:true})
    const logs=[]
    const pending=new Map()
    let seq=0,buffer='',sessionId,loaded=false
    function fail(){
      for(const cb of pending.values())cb({error:true})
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
          const {requestId,request}=msg.params
          const allowed=!offlineDocument&&URL.canParse(request.url)&&new URL(request.url).origin===url.origin
          call(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId}:{requestId,errorReason:'BlockedByClient'}).catch(()=>{})
        }
        if(msg.method==='Page.loadEventFired')loaded=true
        if(logs.length>30)logs.shift()
        if(msg.method==='Runtime.exceptionThrown')logs.push(msg.params.exceptionDetails.exception?.description||msg.params.exceptionDetails.text)
        if(msg.method==='Runtime.consoleAPICalled'&&msg.params.type==='error')logs.push(msg.params.args.map(x=>x.value||x.description).join(' '))
      }
    })
    const call=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++seq
      const timeout=setTimeout(()=>pending.get(id)?.({error:true}),8000)
      pending.set(id,msg=>{
        pending.delete(id)
        clearTimeout(timeout)
        if(msg.error)reject(Error('미리보기 브라우저 오류'))
        else resolve(msg.result)
      })
      browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
    })
    const {targetId}=await call('Target.createTarget',{url:'about:blank'})
    sessionId=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId
    await call('Page.enable')
    await call('Fetch.enable',{patterns:[{urlPattern:'*'}]})
    await call('Browser.setDownloadBehavior',{behavior:'deny'})
    await call('Runtime.enable')
    await call('Emulation.setDeviceMetricsOverride',{width,height,mobile,deviceScaleFactor:1})
    loaded=false
    if(offlineDocument){
      await call('Emulation.setScriptExecutionDisabled',{value:true})
      const {frameTree}=await call('Page.getFrameTree')
      await call('Page.setDocumentContent',{frameId:frameTree.frame.id,html:offlineDocument})
    }else{
      const nav=await call('Page.navigate',{url:url.href})
      if(nav.errorText)throw Error('미리보기 연결 실패')
    }
    for(let i=0;i<50&&!loaded;i++)await delay(100)
    await delay(500)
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
      const {frameTree}=await call('Page.getFrameTree')
      if(offlineDocument?frameTree.frame.url!=='about:blank':new URL(frameTree.frame.url).origin!==url.origin)throw Error('프로젝트 이탈')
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
