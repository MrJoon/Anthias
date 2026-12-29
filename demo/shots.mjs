// Takes the README screenshots from the demo with an installed Chrome, over the Chrome DevTools Protocol.
import {spawn} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {build,site} from './build.mjs'
import {serve} from './serve.mjs'

// `grow` makes the window as tall as the screen's content, up to this height.
const SHOTS=[
  {name:'chat',view:'result',width:1280,height:860,grow:1200},
  {name:'dashboard',view:'dashboard',width:1280,height:860,grow:2000},
  {name:'projects',view:'projects',width:1280,height:720,grow:1200},
  {name:'settings',view:'settings',width:1280,height:860,grow:1200},
  {name:'phone',view:'result',width:390,height:844,mobile:true}
]
const PLACES=['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser','/snap/bin/chromium']

function findChrome(){
  const chosen=process.env.CHROME_PATH
  if(chosen&&!fs.existsSync(chosen))throw Error('CHROME_PATH does not exist: '+chosen)
  const found=chosen||PLACES.find(file=>fs.existsSync(file))
  if(!found)throw Error('Chrome was not found. Set CHROME_PATH to its program file.')
  return found
}
async function launch(profile){
  const chrome=spawn(findChrome(),['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run',
    '--no-default-browser-check','--disable-background-networking','--disable-extensions','--hide-scrollbars','--force-color-profile=srgb','about:blank'],{stdio:['ignore','ignore','pipe']})
  let output=''
  const address=await new Promise((resolve,reject)=>{
    const fail=reason=>{chrome.kill('SIGKILL');reject(Error(reason+'\n'+output.slice(-1500)))}
    const timer=setTimeout(()=>fail('Chrome did not start in 30 seconds.'),30000)
    chrome.once('error',error=>{clearTimeout(timer);reject(error)})
    chrome.once('exit',code=>{clearTimeout(timer);fail('Chrome stopped with code '+code+'.')})
    chrome.stderr.on('data',chunk=>{
      output=(output+chunk).slice(-20000)
      const found=/DevTools listening on (ws:\S+)/.exec(output)
      if(found){clearTimeout(timer);resolve(found[1])}
    })
  })
  return {chrome,address}
}
async function connect(address){
  const socket=new WebSocket(address),waiting=new Map(),listeners=new Set()
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=()=>reject(Error('Could not connect to Chrome.'))})
  let last=0
  socket.onmessage=({data})=>{
    const message=JSON.parse(data),call=waiting.get(message.id)
    if(!call){for(const listen of listeners)listen(message);return}
    waiting.delete(message.id)
    message.error?call.reject(Error(call.method+': '+message.error.message)):call.resolve(message.result)
  }
  socket.onclose=()=>{for(const call of waiting.values())call.reject(Error('Chrome closed the connection.'));waiting.clear()}
  return {
    listeners,close:()=>socket.close(),
    send:(method,params={},sessionId)=>new Promise((resolve,reject)=>{
      const id=++last
      waiting.set(id,{method,resolve,reject})
      socket.send(JSON.stringify({id,method,params,sessionId}))
    })
  }
}
async function take(browser,url,shot,lang,file){
  // A separate context per picture, so no language or theme is left over from the one before.
  const {browserContextId}=await browser.send('Target.createBrowserContext')
  const {targetId}=await browser.send('Target.createTarget',{url:'about:blank',browserContextId})
  const {sessionId}=await browser.send('Target.attachToTarget',{targetId,flatten:true})
  const send=(method,params)=>browser.send(method,params,sessionId),problems=[]
  const listen=({method,params,sessionId:from})=>{
    if(from!==sessionId)return
    if(method==='Runtime.exceptionThrown')problems.push(params.exceptionDetails.exception?.description||params.exceptionDetails.text)
    if(method==='Network.requestWillBeSent'&&!params.request.url.startsWith(url)&&!/^(data|blob|about):/.test(params.request.url))problems.push('Unexpected request: '+params.request.url)
    if(method==='Network.responseReceived'&&params.response.status>=400)problems.push(params.response.status+' '+params.response.url)
  }
  browser.listeners.add(listen)
  const evaluate=async expression=>{
    const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
    if(exceptionDetails)throw Error(exceptionDetails.exception?.description||exceptionDetails.text)
    return result.value
  }
  const resize=height=>send('Emulation.setDeviceMetricsOverride',{width:shot.width,height,deviceScaleFactor:2,mobile:Boolean(shot.mobile)})
  const settle=async()=>{await evaluate('document.fonts.ready.then(()=>true)');await delay(400)}
  try{
    await Promise.all([send('Page.enable'),send('Runtime.enable'),send('Network.enable')])
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'},{name:'prefers-color-scheme',value:'light'}]})
    await resize(shot.height)
    await send('Page.navigate',{url:url+'?view='+shot.view+'&lang='+lang+'&theme=light'})
    const end=Date.now()+20000
    while(!await evaluate('document.documentElement?.dataset.demoReady==="yes"').catch(()=>false)){
      if(Date.now()>end)throw Error('The page did not become ready. '+problems.join(' | '))
      await delay(100)
    }
    await settle()
    if(shot.grow){
      const missing=await evaluate('Math.max(0,...["#surface","#messages"].map(s=>document.querySelector(s)).filter(e=>e?.clientHeight).map(e=>e.scrollHeight-e.clientHeight))')
      if(missing){await resize(Math.min(shot.grow,shot.height+Math.ceil(missing)));await settle()}
    }
    const {data}=await send('Page.captureScreenshot',{format:'png'})
    if(problems.length)throw Error(problems.join('\n'))
    fs.writeFileSync(file,Buffer.from(data,'base64'))
  }finally{
    browser.listeners.delete(listen)
    await browser.send('Target.disposeBrowserContext',{browserContextId}).catch(()=>{})
  }
}

build()
const out=path.join(site,'shots'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'anthias-shots-'))
fs.mkdirSync(out,{recursive:true})
const {server,url}=await serve()
let running,browser
try{
  running=await launch(profile)
  browser=await connect(running.address)
  for(const lang of ['en','ko'])for(const shot of SHOTS){
    const file=path.join(out,shot.name+'-'+lang+'.png')
    await take(browser,url,shot,lang,file)
    console.log(path.relative(process.cwd(),file))
  }
}finally{
  browser?.close()
  if(running){
    const gone=new Promise(resolve=>running.chrome.once('exit',resolve))
    running.chrome.kill()
    await Promise.race([gone,delay(5000)])
    if(running.chrome.exitCode===null)running.chrome.kill('SIGKILL')
  }
  server.close()
  server.closeAllConnections()
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200})
}
