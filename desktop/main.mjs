import {app,BrowserWindow,clipboard,dialog,ipcMain,Menu,nativeImage,powerMonitor,shell,Tray} from 'electron'
import {execFile,spawn} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {promisify} from 'node:util'
import {checkTools,createInstallSession,installNotice,isConnectionError,isSetupSender,isWorkspaceSender,navigation,nextExternalTunnel,openBrowserLink,origin,permissionPolicy,probe,remoteOnce,request,requireServer,setupUrl,supervise,tunnelActive,turnOnRemote} from './controller.mjs'
import {explain,fault,isLanguage,languageSync,pickLanguage,strings,t} from './i18n.mjs'
import {cleanUpdates,installedApp,installFailed,onlyAppFiles,replaceable,stagedUpdate,stageUpdate,swapPlan} from './installer.mjs'
import {checkGit,hasGit,install,installPlan,login,recoverInstall,summarize,toolPath} from './tools.mjs'
import {tunnelHost} from './tunnel.mjs'
import {availableUpdate,download,releasePage,UpdateRejected} from './updates.mjs'

// Electron's own fs treats app.asar as a folder, which breaks moving or deleting an app.
const files=createRequire(import.meta.url)('original-fs')

const mac=process.platform==='darwin'
const root=app.isPackaged?join(process.resourcesPath,'server'):join(import.meta.dirname,'..')
const load=name=>import(pathToFileURL(join(root,name)).href)
const preferences=join(app.getPath('userData'),'desktop.json')
let settings={updates:true,remoteOnStart:false}
try{settings={...settings,...JSON.parse(readFileSync(preferences,'utf8'))}}catch{}
function save(values){
  Object.assign(settings,values)
  writeFileSync(preferences,JSON.stringify(settings),{mode:0o600})
}
let tray,window,setup,server,host,updateTimer
let closing=false,finished=false,externalTunnel=false,serverUp=false
let translate
const verifiedNoGit=new Set()
const installSession=createInstallSession({
  onChange:state=>{
    if(setup&&!setup.webContents.isDestroyed())setup.webContents.send('installChanged',state)
  },
  onLog:chunk=>{
    if(setup&&!setup.webContents.isDestroyed())setup.webContents.send('log',chunk)
  },
  onDone:outcome=>{
    if(setup&&!setup.webContents.isDestroyed()){
      const payload=outcome.error?{name:outcome.name,error:explain(outcome.faultKey?fault(outcome.faultKey):Error(outcome.error),language(),translate)}:outcome
      setup.webContents.send('installDone',payload)
    }
  }
})
const language=()=>pickLanguage(settings.language,app.getPreferredSystemLanguages())
const tr=(key,values)=>t(language(),key,values)
const report=error=>dialog.showErrorBox('Anthias',explain(error,language(),translate))
const run=fn=>(...args)=>Promise.resolve().then(()=>fn(...args)).catch(report)
const safeOptions={contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true}

function guard(view,local){
  const contents=view.webContents
  const navigate=(event,legacyUrl)=>{
    const url=event.url??legacyUrl
    if(local&&navigation(url)==='local')return
    event.preventDefault()
    if(local&&navigation(url)==='external')void shell.openExternal(url).catch(report)
  }
  contents.on('will-navigate',navigate)
  contents.on('will-frame-navigate',(event,legacyUrl,_,mainFrame)=>{
    if(event.isMainFrame??mainFrame)return
    if(!local||navigation(event.url??legacyUrl)!=='local')event.preventDefault()
  })
  contents.on('will-redirect',(event,url)=>{
    if(!local||navigation(event.url??url)!=='local')event.preventDefault()
  })
  contents.on('will-attach-webview',event=>event.preventDefault())
  contents.setWindowOpenHandler(({url})=>{
    if(local&&navigation(url)==='external')void shell.openExternal(url).catch(report)
    if(local&&navigation(url)==='local')void view.loadURL(url).catch(report)
    return {action:'deny'}
  })
  const permissions=permissionPolicy(contents,local)
  contents.session.setPermissionCheckHandler(permissions.check)
  contents.session.setPermissionRequestHandler((sender,permission,callback,details)=>{
    callback(permissions.request(sender,permission,details))
  })
}

async function openMain(){
  if(window){
    window.show()
    window.focus()
    return
  }
  if(closing)return
  window=new BrowserWindow({width:1280,height:880,minWidth:420,minHeight:540,
    webPreferences:{...safeOptions,preload:join(import.meta.dirname,'app-preload.cjs')}})
  guard(window,true)
  window.webContents.on('did-finish-load',syncLanguage)
  window.on('closed',()=>{window=null})
  try{await reconnect()}
  catch(error){
    window?.destroy()
    throw error
  }
}
function openSetup(){
  if(setup){
    setup.show()
    setup.focus()
    return
  }
  setup=new BrowserWindow({width:720,height:660,minWidth:540,minHeight:480,
    webPreferences:{...safeOptions,partition:'setup',preload:join(import.meta.dirname,'preload.cjs')}})
  guard(setup,false)
  setup.on('closed',()=>{setup=null})
  void setup.loadURL(setupUrl).catch(report)
}

function refreshMenus(){
  tray?.setContextMenu(menu())
  setup?.webContents.send('changed')
}
function setLanguage(value){
  if(!isLanguage(value))throw fault('error.request')
  save({language:value,languagePending:true})
  refreshMenus()
  void syncLanguage()
}
function setRemoteOnStart(on){
  save({remoteOnStart:on===true})
  refreshMenus()
}
// Fixed scripts only: nothing from the settings file or the page is put into code.
const readWebLanguage='localStorage.getItem("anthias.language")'
const writeWebLanguage={
  ko:'localStorage.setItem("anthias.language","ko");localStorage.setItem("anthias.guide.language","ko")',
  en:'localStorage.setItem("anthias.language","en");localStorage.setItem("anthias.guide.language","en")'
}
async function syncLanguage(){
  const contents=window?.webContents
  if(!contents||navigation(contents.getURL())!=='local')return
  try{
    const web=await contents.executeJavaScript(readWebLanguage)
    const {push,reload,save:chosen}=languageSync(settings,web)
    if(push){
      await contents.executeJavaScript(writeWebLanguage[push])
      if(settings.language===push)save({languagePending:false})
      if(reload&&!contents.isDestroyed())contents.reload()
    }else if(chosen!==undefined){
      save({language:chosen})
      refreshMenus()
    }
  }catch{
    // The page went away. The next finished load tries again.
  }
}

async function api(path,body){
  const {readLocalKey}=await load('server/remote/local-auth.js')
  return request(readLocalKey(),path,body)
}
async function check(action='refresh',name){
  const result=await checkTools({
    action,name,
    gitState:checkGit,
    summarize,
    discover:async(enabled,verified)=>{
      const {discover}=await load('server/ai/providers.js')
      return discover(enabled,verified)
    },
    verify:async tool=>{
      const {verify}=await load('server/ai/providers.js')
      return verify(tool)
    },
    verified:verifiedNoGit,
    startServer:()=>server.start(),
    api,
    knownTool:tool=>tool!=='Git'&&Boolean(installPlan(tool))
  })
  installSession.rememberCheck(result)
  return result
}

// Nothing is downloaded or installed unless the user agrees in this dialog.
async function installTool(name,plan,{signal,markStarted,append}){
  if(!plan.source){
    await shell.openExternal(plan.guide)
    return {notice:'setup.finishInstall'}
  }
  const {response}=await dialog.showMessageBox(setup,{
    title:'Anthias',
    message:tr('setup.installMessage',{name:plan.label}),detail:tr('setup.installDetail',plan),
    buttons:[tr('setup.install'),tr('setup.cancel')],defaultId:0,cancelId:1
  })
  if(response!==0||closing)return {canceled:true}
  markStarted()
  const npm=join(app.isPackaged?process.resourcesPath:join(import.meta.dirname,'node_modules'),'npm','bin','npm-cli.js')
  let output=''
  try{
    await install(plan,{npm,signal,log:text=>{
      output=(output+text).slice(-8000)
      append(text)
    }})
  }catch(error){
    if(signal.aborted){
      if(closing)throw error
      return {canceled:true,notice:'setup.installCanceled'}
    }
    if(closing)throw error
    return recoverInstall({plan,error,output,openGuide:url=>shell.openExternal(url),recheck:()=>check()})
  }
  if(plan.notice)return {notice:plan.notice}
  const result=await check()
  return {...result,notice:installNotice(name,result)}
}

function setupAction(channel,handler){
  ipcMain.handle(channel,async(event,name)=>{
    try{
      if(!isSetupSender(setup?.webContents,event))throw fault('error.request')
      return await handler(name)
    }catch(error){throw Error(explain(error,language(),translate))}
  })
}
function registerSetup(){
  ipcMain.handle('pickFolder',async event=>{
    if(!isWorkspaceSender(window?.webContents,event))throw fault('error.request')
    const {canceled,filePaths}=await dialog.showOpenDialog(window,{properties:['openDirectory'],title:tr('folder.pick')})
    return canceled?null:filePaths[0]??null
  })
  const texts=()=>({language:language(),text:strings[language()]})
  setupAction('language',texts)
  setupAction('setLanguage',value=>{
    setLanguage(value)
    return texts()
  })
  setupAction('remoteOnStart',()=>settings.remoteOnStart===true)
  setupAction('setRemoteOnStart',setRemoteOnStart)
  setupAction('check',()=>check())
  setupAction('test',name=>check('test',name))
  setupAction('login',async name=>{
    await login(name)
    return {notice:'setup.finishLogin'}
  })
  setupAction('installState',()=>installSession.snapshot())
  setupAction('cancelInstall',()=>installSession.cancel())
  setupAction('install',async name=>{
    const plan=installPlan(name)
    if(!plan)throw fault('error.tool')
    return installSession.begin(name,controls=>installTool(name,plan,controls))
  })
  setupAction('guide',async name=>{
    const plan=installPlan(name)
    if(!plan)throw fault('error.tool')
    await shell.openExternal(plan.guide)
    return {notice:'setup.finishInstall'}
  })
  setupAction('start',async()=>{
    const result=await check()
    if(!result.ready)return result
    await openMain()
    save({started:true})
    setup?.close()
  })
}

async function open(){
  if(!settings.started||!hasGit())return openSetup()
  await server.start()
  await openMain()
}
async function serverReady(){
  if(server.owned)return true
  const {readLocalKey}=await load('server/remote/local-auth.js')
  return Boolean(await probe(readLocalKey))
}
async function tunnel(action){
  // Quitting during a download must stop it on a server this app did not start, too.
  const before=externalTunnel
  if(!server.owned&&action==='install')externalTunnel=true
  const result=await api('/tunnel',{action}).catch(error=>{
    externalTunnel=before
    throw error
  })
  externalTunnel=nextExternalTunnel(externalTunnel,{owned:server.owned,action,tunnel:result.tunnel})
  return result.tunnel
}
let askingRemote
function remoteOn(){
  return askingRemote??=requireServer(serverReady,()=>turnOnRemote({
    tunnel,stopped:()=>closing,
    status:async()=>{
      const next=(await api('/state')).tunnel
      if(!server.owned&&externalTunnel)externalTunnel=tunnelActive(next)
      return next
    },
    confirm:async()=>{
      const {response}=await dialog.showMessageBox({
        title:'Anthias',
        message:tr('remote.message'),detail:tr('remote.detail',{folder:join(homedir(),'.anthias')}),
        buttons:[tr('remote.install'),tr('setup.cancel')],defaultId:0,cancelId:1
      })
      return response===0
    },
    onInstalled:()=>void dialog.showMessageBox({title:'Anthias',message:tr('remote.ready'),detail:tr('remote.readyDetail')}).catch(report)
  }).catch(error=>{
    if(!server.owned&&externalTunnel&&!isConnectionError(error))externalTunnel=false
    throw error
  })).finally(()=>{askingRemote=null})
}
async function remoteOff(){
  return requireServer(serverReady,()=>tunnel('stop'))
}
async function copyAddress(){
  return requireServer(serverReady,async()=>{
    const {url}=(await api('/state')).tunnel
    if(!url)throw fault('error.noAddress')
    clipboard.writeText(url)
  })
}
async function restart(){
  const {bootId}=await api('/state')
  await api('/restart',{})
  if(server.owned)return
  // A service owns this server. Wait for its new boot before reconnecting.
  for(let i=0;i<1920&&!closing;i++){
    await new Promise(resolve=>setTimeout(resolve,1000))
    const state=await api('/state').catch(()=>null)
    if(state&&state.bootId!==bootId)return server.start()
  }
  if(!closing)throw fault('error.restart')
}
async function openInBrowser(){
  const {localLink}=await load('server/remote/local-auth.js')
  await openBrowserLink({
    available:serverReady,
    link:()=>localLink(origin),
    openExternal:url=>shell.openExternal(url)
  })
}
async function reconnect(){
  if(!window||closing)return
  const {localLink}=await load('server/remote/local-auth.js')
  const link=await localLink(origin)
  await window?.loadURL(link)
}
function menu(){
  const loginItem=process.env.PORTABLE_EXECUTABLE_FILE?{path:process.env.PORTABLE_EXECUTABLE_FILE}:{}
  return Menu.buildFromTemplate([
    {label:tr('menu.open'),click:run(open)},
    {label:tr('menu.openBrowser'),enabled:serverUp,click:run(openInBrowser)},
    {label:tr('menu.setup'),click:openSetup},
    {type:'separator'},
    {label:tr('menu.remoteOn'),click:run(remoteOn)},
    {label:tr('menu.remoteOff'),click:run(remoteOff)},
    {label:tr('menu.remoteOnStart'),type:'checkbox',checked:settings.remoteOnStart===true,
      click:run(item=>setRemoteOnStart(item.checked))},
    {label:tr('menu.copy'),click:run(copyAddress)},
    {label:tr('menu.restart'),click:run(restart)},
    {type:'separator'},
    {label:tr('menu.language'),submenu:[['en','English'],['ko','한국어']].map(([value,label])=>
      ({label,type:'radio',checked:language()===value,click:run(()=>setLanguage(value))}))},
    {label:tr('menu.login'),type:'checkbox',checked:app.getLoginItemSettings(loginItem).openAtLogin,
      click:run(item=>app.setLoginItemSettings({...loginItem,openAtLogin:item.checked}))},
    {label:tr('menu.updates'),type:'checkbox',checked:settings.updates,
      click:run(item=>setUpdates(item.checked))},
    ...staged?[{label:tr('menu.install'),click:run(installNow)}]:[],
    {label:tr('menu.quit'),click:()=>app.quit()}
  ])
}
const updates=join(app.getPath('userData'),'updates')
const installed=installedApp(process.platform,app.getPath('exe'))
let updateInFlight=false,lastOfferedVersion,staged,updateStop,installer
let installOnQuit=false

function showProgress(progress){
  tray?.setToolTip('Anthias '+app.getVersion()+(progress?' · '+tr('update.progress',progress):''))
}
function restoreUpdate(){
  if(!app.isPackaged)return
  const version=cleanUpdates(updates,app.getVersion(),files)
  staged=version?stagedUpdate(updates,process.platform,version,files):null
  // Never leave a swap half done when the computer is shutting down.
  powerMonitor.on('shutdown',()=>{installOnQuit=false})
  refreshMenus()
}
function setUpdates(on){
  save({updates:on})
  if(!on){
    installOnQuit=false
    updateStop?.abort()
  }
  scheduleUpdates()
}
function canInstall(){
  return replaceable(process.platform,installed,updates,files)&&
    (mac||!staged||onlyAppFiles(files.readdirSync(installed),files.readdirSync(staged.app)))
}
async function stage(update){
  if(installFailed(updates,update.version,files)||!canInstall())return null
  updateStop=new AbortController()
  const {signal}=updateStop
  let shown
  try{
    return await stageUpdate({update,folder:updates,platform:process.platform,fs:files,
      download:(release,path)=>download(release,path,{signal,onProgress:percent=>{
        if(percent===shown)return
        shown=percent
        showProgress({version:release.version,percent})
      }}),
      run:({command,args,env})=>promisify(execFile)(command,args,{env,signal,timeout:10*60*1000,windowsHide:true})
    })
  }catch(error){
    if(error instanceof UpdateRejected)return null
    throw error
  }finally{
    updateStop=null
    showProgress()
  }
}
// Resolves once the helper runs on its own and waits for this app to quit.
function startInstaller(){
  installer??=(async()=>{
    if(!canInstall())throw Error('This app cannot be replaced.')
    const plan=swapPlan({platform:process.platform,pid:process.pid,app:installed,staged,folder:updates})
    files.rmSync(plan.paths.ready,{force:true})
    files.writeFileSync(plan.script,plan.text,{mode:0o600})
    const child=spawn(plan.command,plan.args,
      {cwd:updates,env:plan.env,detached:plan.detached,stdio:'ignore',windowsHide:true})
    let failed=false
    child.once('error',()=>{failed=true})
    child.unref()
    for(let i=0;i<200&&!failed;i++){
      if(files.existsSync(plan.paths.ready))return
      await delay(100)
    }
    throw Error('The update helper did not start.')
  })()
  installer.catch(()=>{installer=null})
  return installer
}
async function installNow(){
  if(closing||!staged)return
  try{await startInstaller()}
  catch{
    installOnQuit=false
    return offerDownload(staged.version)
  }
  app.quit()
}
async function offerDownload(version){
  const {response}=await dialog.showMessageBox({
    title:'Anthias',
    message:tr('update.message',{version}),detail:tr('update.manual'),
    buttons:[tr('update.download'),tr('update.later')],cancelId:1
  })
  if(response===0&&!closing)await shell.openExternal(releasePage(version))
}
async function checkUpdate(){
  if(updateInFlight||closing||!settings.updates)return
  updateInFlight=true
  try{
    const update=await availableUpdate({version:app.getVersion(),platform:process.platform,arch:process.arch})
    if(!update||closing||!settings.updates||lastOfferedVersion===update.version)return
    const ready=await stage(update)
    if(closing||!settings.updates)return
    lastOfferedVersion=update.version
    staged=ready
    if(!canInstall())staged=null
    refreshMenus()
    if(!staged)return await offerDownload(update.version)
    const {response}=await dialog.showMessageBox({
    title:'Anthias',
      message:tr('update.ready',{version:update.version}),detail:tr('update.readyDetail'),
      buttons:[tr('update.restart'),tr('update.later')],cancelId:1
    })
    if(closing)return
    if(response===0)await installNow()
    else installOnQuit=settings.updates
  }finally{updateInFlight=false}
}
function scheduleUpdates(){
  clearInterval(updateTimer)
  if(!app.isPackaged||!settings.updates)return
  const tick=()=>void checkUpdate().catch(()=>{})
  void tick()
  updateTimer=setInterval(tick,6*60*60*1000)
}
async function start(){
  process.env.PATH=toolPath(app.isPackaged?join(root,'bin'):null)
  const {readLocalKey}=await load('server/remote/local-auth.js')
  const {createTunnel}=await load('server/remote/tunnel.js')
  translate=(await load('public/language.js')).translate
  host=tunnelHost(createTunnel({remotePort:4318,onChange:()=>host.publish()}))
  const remoteAtStart=remoteOnce(()=>settings.remoteOnStart===true&&!closing,remoteOn)
  server=supervise({
    detect:()=>probe(readLocalKey),
    launch:async()=>{
      const {practice}=await load('start.mjs')
      const cwd=await practice(homedir())
      const env={...process.env,PORT:'4317',ELECTRON_RUN_AS_NODE:'1',ANTHIAS_DESKTOP:'1'}
      delete env.ANTHIAS_LOCAL_AUTH
      const child=spawn(process.execPath,[join(root,'server.js')],{cwd,env,stdio:['ignore','ignore','ignore','ipc'],windowsHide:true})
      host.attach(child)
      return child
    },
    onReady:state=>{
      serverUp=true
      refreshMenus()
      void run(reconnect)()
      void run(remoteAtStart)(state)
    },
    onExit:()=>{
      serverUp=false
      refreshMenus()
    },onError:report
  })
  registerSetup()
  const icon=nativeImage.createFromPath(join(root,'public','icon-192.png')).resize({width:18,height:18})
  tray=new Tray(icon)
  showProgress()
  tray.setContextMenu(menu())
  tray.on('click',run(open))
  if(mac)Menu.setApplicationMenu(Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}]))
  else Menu.setApplicationMenu(null)
  restoreUpdate()
  scheduleUpdates()
  await open()
}

// A plain kill from a script or a service manager quits like the tray's Quit.
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>app.quit())
if(!app.requestSingleInstanceLock())app.quit()
else{
  app.on('second-instance',run(open))
  app.on('activate',run(open))
  app.on('window-all-closed',()=>{})
  app.on('before-quit',event=>{
    if(finished)return
    event.preventDefault()
    if(closing)return
    closing=true
    clearInterval(updateTimer)
    installSession.abort()
    host?.close()
    updateStop?.abort()
    const cleanup=externalTunnel?tunnel('stop'):server?.stop()
    const install=installOnQuit?startInstaller():null
    // Long enough for a stopped installer to end and its temporary files to go.
    const stopped=installSession.running&&Promise.race([installSession.running.catch(()=>{}),delay(3000)])
    void Promise.allSettled([cleanup,install,stopped]).then(()=>{
      finished=true
      app.quit()
    })
  })
  void app.whenReady().then(start).catch(report)
}
