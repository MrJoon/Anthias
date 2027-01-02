import fs from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {command as cliCommand} from '../platform/platform.js'
import {devAction} from './devtools.js'
import {findBrowser,openBrowser} from './delivery.js'
import {baseCopy,removeBaseCopies} from './workspace.js'

// Before and after pictures of a task that changed a screen. No AI is called here.
export const DEVICES=Object.freeze({desktop:{width:1280,height:800,mobile:false},mobile:{width:390,height:844,mobile:true}})
export const MAX_PAGES=3
// Both halves of a task, before and after, share this much space on disk.
const TASK_BYTES=4*1024*1024
const TOTAL_MS=60000,START_MS=30000
const QUALITIES=[72,40]
const SHOT_NAME=/^(?:before|after)-(?:desktop|mobile)-[0-2]\.jpg$/
const JOB_ID=/^[\w-]{1,80}$/

// Fixed words only. What the dev server printed stays out of the task record, which phones can read.
const NO_BROWSER='브라우저 없음',TIMED_OUT='제한 시간을 넘김',NOT_OPENED='화면을 열지 못함',FAILED='화면을 찍지 못함'
const REASONS={
  MISSING_PACKAGE_JSON:'package.json에 dev 스크립트가 없음',MISSING_DEV_SCRIPT:'package.json에 dev 스크립트가 없음',
  PREVIEW_START_FAILED:'개발 서버를 시작하지 못함',PREVIEW_TIMEOUT:'개발 서버를 시작하지 못함',
  PREVIEW_LIMIT_REACHED:'실행 중인 개발 서버가 너무 많음'
}
class Skip extends Error{}
// A task cut off on the way may have left half an edit, so only the button is offered.
const CUT_OFF=new Set(['중단','시간 종료'])

const STYLED=/\.(?:html|css|scss|less|vue|svelte)$/i,SCRIPT=/\.(?:js|jsx|ts|tsx)$/i
const SCREEN_FOLDERS=new Set(['public','src','app','pages','components','ui','views','client'])
const TEST_FOLDERS=new Set(['node_modules','test','tests','__tests__','__mocks__','spec','e2e','cypress'])
export function isScreenChange(files){
  return (files||[]).some(file=>{
    const parts=String(file).replaceAll('\\','/').toLowerCase().split('/'),name=parts.pop()
    if(parts.some(part=>TEST_FOLDERS.has(part))||/[._-](?:test|spec)\.\w+$/.test(name))return false
    return STYLED.test(name)||SCRIPT.test(name)&&parts.some(part=>SCREEN_FOLDERS.has(part))
  })
}

// The pages to check of one project, as typed. Returns null when one of them cannot be used.
export function readPages(value){
  if(!Array.isArray(value)||value.length>MAX_PAGES)return null
  const pages=[]
  for(const page of value){
    if(typeof page!=='string'||page.length>200||!/^\/(?!\/)[^\s\\\x00-\x1f\x7f]*$/.test(page))return null
    if(new URL(page,'http://127.0.0.1:1').origin!=='http://127.0.0.1:1')return null
    if(!pages.includes(page))pages.push(page)
  }
  return pages
}
export function pagesOf(settings,projectId){
  const saved=Object.hasOwn(settings.screenPages||{},projectId)?readPages(settings.screenPages[projectId]):null
  return saved?.length?saved:['/']
}

export function hasDevScript(dir){
  try{
    const dev=JSON.parse(fs.readFileSync(join(dir,'package.json'),'utf8'))?.scripts?.dev
    return typeof dev==='string'&&Boolean(dev.trim())
  }catch{return false}
}

// The preview starts npm by name, which Windows only finds through platform.js.
const starter=process.platform==='win32'?{spawn:(cmd,args,options)=>spawn(...cliCommand(cmd,args),options)}:{}
function localPage(value,ports){
  const url=new URL(value)
  if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!url.port||ports.includes(Number(url.port)))throw new Skip(NOT_OPENED)
  return url
}
/* Takes every path in both sizes from the dev server of `root` and writes them to the folder `out`.
   Returns [{path,device,file}] with the file names, or {skipped:reason}. A dev server that was already
   running is used as it is and stays on. */
export async function shootPages({root,paths=['/'],exec=findBrowser(),out,prefix='after',signal,maxBytes=TASK_BYTES/2,totalMs=TOTAL_MS,deps={}}){
  const {dev=devAction,open=openBrowser,ports=[]}=deps
  if(!exec)return {skipped:NO_BROWSER}
  const limit=new AbortController(),timer=setTimeout(()=>limit.abort(),totalMs)
  const stop=signal?AbortSignal.any([signal,limit.signal]):limit.signal
  const stopped=new Promise((_,reject)=>{
    const end=()=>reject(new Skip(TIMED_OUT))
    if(stop.aborted)end()
    else stop.addEventListener('abort',end,{once:true})
  })
  stopped.catch(()=>{})
  const within=work=>Promise.race([work,stopped])
  let starting,opening
  try{
    const now=await within(dev(root,{action:'preview.status'}))
    if(!now.running)starting=dev(root,{action:'preview.start'},{...starter,limits:{previewStartTimeoutMs:Math.min(START_MS,totalMs)}})
    const {url:address}=starting?await within(starting):now
    if(!address)throw new Skip(REASONS.PREVIEW_START_FAILED)
    const base=localPage(address,ports)
    opening=open({exec,origin:base.origin,args:['--hide-scrollbars','--mute-audio']})
    const browser=await within(opening)
    const target=path=>path==='/'?base.href:new URL(path,base.origin).href
    // The first visit makes many dev servers build the page, so it is not the one in the picture.
    const visit=path=>browser.go(target(path),{answerMs:25000,waitMs:15000})
    await within(browser.size(1280,800,false))
    await within(visit(paths[0])).catch(error=>{if(error instanceof Skip)throw error})
    const shots=[]
    let room=maxBytes
    for(const [device,{width,height,mobile}] of Object.entries(DEVICES)){
      await within(browser.size(width,height,mobile))
      for(const [i,path] of paths.entries()){
        try{
          await within(visit(path))
          if(new URL(await within(browser.address())).origin!==base.origin)continue
          let data
          for(const quality of QUALITIES){
            data=Buffer.from((await within(browser.call('Page.captureScreenshot',{format:'jpeg',quality,captureBeyondViewport:false}))).data,'base64')
            if(data.length<=room)break
          }
          if(!data.length||data.length>room)continue
          const file=`${prefix}-${device}-${i}.jpg`
          fs.writeFileSync(join(out,file),data,{mode:0o600})
          room-=data.length
          shots.push({path,device,file})
        }catch(error){if(error instanceof Skip)throw error}
      }
    }
    // Another program may answer at the address of a dev server that has stopped.
    if(!shots.length||!(await within(dev(root,{action:'preview.status'}))).running)throw new Skip(NOT_OPENED)
    return shots
  }catch(error){
    return {skipped:error instanceof Skip?error.message:REASONS[error?.code]||FAILED}
  }finally{
    clearTimeout(timer)
    // Both can still be on their way when the time is up.
    await opening?.then(browser=>browser.close()).catch(()=>{})
    if(starting&&stop.aborted)await dev(root,{action:'preview.stop'}).catch(()=>{})
    await starting?.then(()=>dev(root,{action:'preview.stop'})).catch(()=>{})
  }
}

/* Keeps the pictures of tasks. job.screens is {state:'taking'|'done'|'skipped'|'offer',at?,reason?,shots?}, and the
   files are in <base>/screens/<job id>. Nothing here may delay or fail a task. */
export function createScreens({base,jobs,settings,save,ports=[],shoot=shootPages,copy=baseCopy,auto=process.env.ANTHIAS_SCREENS!=='off'}){
  const root=join(base,'screens'),running=new Map()
  const folder=id=>join(root,id)
  const clear=path=>fs.rmSync(path,{recursive:true,force:true,maxRetries:2})
  // One task at a time: two dev servers of a project often want the same port.
  let tail=Promise.resolve(),closed=false

  async function work(job,signal){
    const out=folder(job.id)+'.new',paths=pagesOf(settings,job.projectId)
    clear(out)
    fs.mkdirSync(out,{recursive:true,mode:0o700})
    const take=(dir,prefix)=>shoot({root:dir,paths,out,prefix,signal,maxBytes:TASK_BYTES/2,deps:{ports}})
    try{
      let before={skipped:FAILED}
      const original=await copy(job,signal).catch(()=>null)
      if(original)try{if(!signal.aborted)before=await take(original.dir,'before')}finally{await original.remove().catch(()=>{})}
      if(signal.aborted)return null
      const after=await take(job.dir,'after')
      if(signal.aborted)return null
      if(!Array.isArray(after))return {state:'skipped',reason:after.skipped}
      const found=(list,path,device)=>Array.isArray(list)?list.find(shot=>shot.path===path&&shot.device===device)?.file:undefined
      const shots=after.map(({path,device,file})=>({path,device,before:found(before,path,device)||null,after:file}))
      clear(folder(job.id))
      fs.renameSync(out,folder(job.id))
      return {state:'done',shots,...(Array.isArray(before)?{}:{reason:before.skipped})}
    }finally{clear(out)}
  }
  function begin(job){
    const controller=new AbortController(),record={state:'taking',at:Date.now()}
    job.screens=record
    running.set(job.id,controller)
    tail=tail.then(async()=>{
      let result
      try{result=controller.signal.aborted?null:await work(job,controller.signal)}
      catch(error){console.error('화면 찍기 실패: '+(error?.code||error?.name));result={state:'skipped',reason:FAILED}}
      if(running.get(job.id)===controller)running.delete(job.id)
      // Stopped, deleted or started again in the meantime. Whoever did that has settled the record.
      if(!result||controller.signal.aborted||!jobs.includes(job))return
      // The same object, because moving a task to newer source works on a copy of the task that shares it.
      Object.assign(record,result,{at:Date.now()})
      save()
    }).catch(()=>{})
    return tail
  }
  function abort(id){
    running.get(id)?.abort()
    running.delete(id)
  }
  return {
    // Called once a task has ended, whatever its result, with the files it changed.
    settle(job,files){
      try{
        this.discard(job)
        if(job.chat||!isScreenChange(files))return
        // Turning on automatic checks for a task allowed its project code to run. Remote tasks never run any.
        if(auto&&!closed&&settings.screenCheck!==false&&job.repair===true&&!job.remote&&!CUT_OFF.has(job.status)&&hasDevScript(job.dir))void begin(job)
        else job.screens={state:'offer'}
      }catch{console.error('화면 확인 준비 실패')}
    },
    // The button of the result card. The user has confirmed that project code runs.
    take(job){
      if(closed||job.screens?.state!=='offer')return false
      void begin(job)
      save()
      return true
    },
    // The result is about to change, so its pictures no longer show it.
    discard(job){
      abort(job.id)
      if(!job.screens)return
      delete job.screens
      if(JOB_ID.test(job.id))clear(folder(job.id))
    },
    read(job,name){
      if(!SHOT_NAME.test(name)||!JOB_ID.test(job.id)||!job.screens?.shots?.some(shot=>shot.before===name||shot.after===name))return null
      try{return fs.readFileSync(join(folder(job.id),name))}catch{return null}
    },
    // Removes the pictures of tasks that are no longer in the list.
    sweep(){
      const known=new Set(jobs.map(job=>job.id))
      for(const id of running.keys())if(!known.has(id))abort(id)
      let names=[]
      try{names=fs.readdirSync(root)}catch{return}
      for(const name of names)if(!known.has(name.replace(/\.new$/,'')))try{clear(folder(name))}catch{/* tried again at the next start */}
    },
    // After a restart. What was being taken can be asked for again.
    recover(){
      for(const job of jobs)if(job.screens?.state==='taking'){
        removeBaseCopies(job)
        try{clear(folder(job.id)+'.new')}catch{}
        job.screens={state:'offer'}
      }
      this.sweep()
    },
    stop(){
      closed=true
      for(const id of [...running.keys()])abort(id)
    },
    // Shares the single-file dev server queue with before-work preview patches so dev servers never overlap.
    enqueue(work){
      const next=tail.then(()=>work(),()=>work())
      tail=next.catch(()=>{})
      return next
    },
    idle:()=>tail
  }
}
