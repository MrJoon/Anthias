import {app,BrowserWindow,clipboard,dialog,ipcMain,Menu,nativeImage,shell,Tray} from 'electron'
import {spawn} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {navigation,origin,probe,request,supervise} from './controller.mjs'
import {hasGit,install,installPlan,login,summarize,toolPath} from './tools.mjs'
import {tunnelHost} from './tunnel.mjs'

const mac=process.platform==='darwin'
const root=app.isPackaged?join(process.resourcesPath,'server'):join(import.meta.dirname,'..')
const load=name=>import(pathToFileURL(join(root,name)).href)
const release='https://github.com/MrJoon/Anthias/releases/latest'
const setupFile=join(import.meta.dirname,'setup.html')
const preferences=join(app.getPath('userData'),'desktop.json')
let settings={updates:true}
try{settings={...settings,...JSON.parse(readFileSync(preferences,'utf8'))}}catch{}
function save(values){
  Object.assign(settings,values)
  writeFileSync(preferences,JSON.stringify(settings),{mode:0o600})
}
let tray,window,setup,server,host,installation,updateTimer,updater
let closing=false,finished=false,externalTunnel=false
const report=error=>dialog.showErrorBox('Anthias',error.message)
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
  contents.session.setPermissionRequestHandler((sender,permission,callback)=>{
    callback(local&&sender===contents&&permission==='notifications')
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
  void setup.loadFile(setupFile).catch(report)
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
  ipcMain.handle(channel,(event,name)=>{
    if(event.sender!==setup?.webContents||event.senderFrame?.url!==pathToFileURL(setupFile).href)
      throw Error('잘못된 요청입니다.')
    return handler(name)
  })
}
function registerSetup(){
  setupAction('check',()=>check())
  setupAction('test',name=>check('test',name))
  setupAction('login',async name=>{
    await login(name)
    return {message:'터미널에서 로그인을 마치고 다시 확인을 누르세요.'}
  })
  setupAction('install',async name=>{
    const plan=installPlan(name,name==='Git'?'https://git-scm.com/downloads':null)
    if(plan.guide){
      await shell.openExternal(plan.guide)
      return {message:'설치를 마치고 다시 확인을 누르세요.'}
    }
    if(!plan.package||installation)throw Error('설치할 도구를 확인하세요.')
    const npm=join(app.isPackaged?process.resourcesPath:join(import.meta.dirname,'node_modules'),'npm','bin','npm-cli.js')
    const sender=setup.webContents
    await new Promise((resolve,reject)=>{
      installation=install(plan.package,npm,text=>{
        if(!sender.isDestroyed())sender.send('log',text)
      })
      installation.once('error',reject)
      installation.once('close',code=>code===0?resolve():reject(Error('설치에 실패했습니다. 설치 기록을 확인하세요.')))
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
  if(!url)throw Error('먼저 외부 접속을 켜세요.')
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
  if(!closing)throw Error('서버 재시작을 확인하지 못했습니다.')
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
    {label:'창 열기',click:run(open)},
    {label:'설치와 로그인 다시 점검',click:openSetup},
    {type:'separator'},
    {label:'외부 접속 켜기',click:run(()=>tunnel('start'))},
    {label:'외부 접속 끄기',click:run(()=>tunnel('stop'))},
    {label:'주소 복사',click:run(copyAddress)},
    {label:'서버 재시작',click:run(restart)},
    {type:'separator'},
    {label:'로그인 시 자동 실행',type:'checkbox',checked:app.getLoginItemSettings(loginItem).openAtLogin,
      click:run(item=>app.setLoginItemSettings({...loginItem,openAtLogin:item.checked}))},
    {label:'업데이트 확인',type:'checkbox',checked:settings.updates,
      click:run(item=>{save({updates:item.checked});scheduleUpdates()})},
    {label:'종료',click:()=>app.quit()}
  ])
}
function scheduleUpdates(){
  clearInterval(updateTimer)
  if(!updater||!settings.updates)return
  const checkUpdate=()=>updater.checkForUpdates().catch(()=>{})
  void checkUpdate()
  updateTimer=setInterval(checkUpdate,6*60*60*1000)
}
async function updates(){
  if(!app.isPackaged)return
  const {default:module}=await import('electron-updater')
  updater=module.autoUpdater
  const automatic=process.platform==='win32'&&!process.env.PORTABLE_EXECUTABLE_FILE
  updater.autoDownload=automatic
  updater.autoInstallOnAppQuit=automatic
  updater.on('error',()=>{})
  if(!automatic)updater.on('update-available',run(async ({version})=>{
    if(!settings.updates||closing)return
    const {response}=await dialog.showMessageBox({message:'Anthias '+version+'을 내려받을 수 있습니다.',
      buttons:['다운로드 페이지 열기','나중에'],cancelId:1})
    if(response===0)await shell.openExternal(release)
  }))
  scheduleUpdates()
}
async function start(){
  process.env.PATH=toolPath(app.isPackaged?join(root,'bin'):null)
  const {readLocalKey}=await load('local-auth.js')
  const {createTunnel}=await load('tunnel.js')
  host=tunnelHost(createTunnel({remotePort:4318,onChange:()=>host.publish()}))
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
    onReady:run(reconnect),onError:report
  })
  registerSetup()
  const icon=nativeImage.createFromPath(join(root,'public','icon-192.png')).resize({width:18,height:18})
  tray=new Tray(icon)
  tray.setToolTip('Anthias')
  tray.setContextMenu(menu())
  tray.on('click',run(open))
  if(mac)Menu.setApplicationMenu(Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}]))
  else Menu.setApplicationMenu(null)
  void updates().catch(report)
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
