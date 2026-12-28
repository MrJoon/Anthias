import {app,BrowserWindow,clipboard,dialog,ipcMain,Menu,nativeImage,shell,Tray} from 'electron'
import {spawn} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {isSetupSender,navigation,origin,permissionPolicy,probe,remoteOnce,request,setupUrl,supervise} from './controller.mjs'
import {explain,fault,isLanguage,languageSync,pickLanguage,strings,t} from './i18n.mjs'
import {hasGit,install,installPlan,login,summarize,toolPath} from './tools.mjs'
import {tunnelHost} from './tunnel.mjs'
import {availableUpdate} from './updates.mjs'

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
let tray,window,setup,server,host,installation,updateTimer
let closing=false,finished=false,externalTunnel=false
let translate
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
  window=new BrowserWindow({width:1280,height:880,minWidth:420,minHeight:540,webPreferences:safeOptions})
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
  const {readLocalKey}=await load('local-auth.js')
  return request(readLocalKey(),path,body)
}
async function check(action='refresh',name){
  const git=hasGit()
  if(!git){
    const {discover}=await load('providers.js')
    return summarize((await discover({},new Set())).providers,false)
  }
  await server.start()
  try{await api('/providers',{action,name})}
  catch(error){
    if(action==='test'||error.message!=='Anthias HTTP 409')throw error
  }
  return summarize((await api('/state')).providers,true)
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
  setupAction('install',async name=>{
    const plan=installPlan(name,name==='Git'?'https://git-scm.com/downloads':null)
    if(plan.guide){
      await shell.openExternal(plan.guide)
      return {notice:'setup.finishInstall'}
    }
    if(!plan.package||installation)throw fault('error.tool')
    const npm=join(app.isPackaged?process.resourcesPath:join(import.meta.dirname,'node_modules'),'npm','bin','npm-cli.js')
    const sender=setup.webContents
    await new Promise((resolve,reject)=>{
      installation=install(plan.package,npm,text=>{
        if(!sender.isDestroyed())sender.send('log',text)
      })
      installation.once('error',reject)
      installation.once('close',code=>code===0?resolve():reject(fault('error.install')))
    }).finally(()=>{installation=null})
    return check()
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
async function tunnel(action){
  const result=await api('/tunnel',{action})
  if(!server.owned)externalTunnel=action==='start'
  return result.tunnel
}
async function copyAddress(){
  const {url}=(await api('/state')).tunnel
  if(!url)throw fault('error.noAddress')
  clipboard.writeText(url)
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
async function reconnect(){
  if(!window||closing)return
  const {localLink}=await load('local-auth.js')
  const link=await localLink(origin)
  await window?.loadURL(link)
}
function menu(){
  const loginItem=process.env.PORTABLE_EXECUTABLE_FILE?{path:process.env.PORTABLE_EXECUTABLE_FILE}:{}
  return Menu.buildFromTemplate([
    {label:tr('menu.open'),click:run(open)},
    {label:tr('menu.setup'),click:openSetup},
    {type:'separator'},
    {label:tr('menu.remoteOn'),click:run(()=>tunnel('start'))},
    {label:tr('menu.remoteOff'),click:run(()=>tunnel('stop'))},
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
      click:run(item=>{save({updates:item.checked});scheduleUpdates()})},
    {label:tr('menu.quit'),click:()=>app.quit()}
  ])
}
let updateInFlight=false,lastOfferedVersion
async function checkUpdate(){
  if(updateInFlight||closing||!settings.updates)return
  updateInFlight=true
  try{
    const update=await availableUpdate({version:app.getVersion(),platform:process.platform,arch:process.arch})
    if(!update||closing||!settings.updates||lastOfferedVersion===update.version)return
    lastOfferedVersion=update.version
    const {response}=await dialog.showMessageBox({
      message:tr('update.message',{version:update.version}),
      buttons:[tr('update.download'),tr('update.later')],cancelId:1
    })
    if(response===0&&!closing)await shell.openExternal(update.url)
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
  const {readLocalKey}=await load('local-auth.js')
  const {createTunnel}=await load('tunnel.js')
  translate=(await load('public/language.js')).translate
  host=tunnelHost(createTunnel({remotePort:4318,onChange:()=>host.publish()}))
  const remoteAtStart=remoteOnce(()=>settings.remoteOnStart===true&&!closing,()=>tunnel('start'))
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
      void run(reconnect)()
      void run(remoteAtStart)(state)
    },onError:report
  })
  registerSetup()
  const icon=nativeImage.createFromPath(join(root,'public','icon-192.png')).resize({width:18,height:18})
  tray=new Tray(icon)
  tray.setToolTip('Anthias '+app.getVersion())
  tray.setContextMenu(menu())
  tray.on('click',run(open))
  if(mac)Menu.setApplicationMenu(Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}]))
  else Menu.setApplicationMenu(null)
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
    installation?.kill()
    host?.close()
    const cleanup=externalTunnel?tunnel('stop'):server?.stop()
    void Promise.resolve(cleanup).catch(()=>{}).finally(()=>{
      finished=true
      app.quit()
    })
  })
  void app.whenReady().then(start).catch(report)
}
