import nodeFs from 'node:fs'
import {join,posix,win32} from 'node:path'
import {isStable,newer,UpdateRejected} from './updates.mjs'

// Files are handled through `fs` because Electron's own fs treats app.asar as a
// folder. The app passes original-fs instead.

const appName=platform=>platform==='win32'?'Anthias.exe':'Anthias.app'

// The part of the installation that an update replaces.
export function installedApp(platform,exe){
  if(platform==='win32'){
    const folder=win32.dirname(exe)
    return win32.basename(exe).toLowerCase()==='anthias.exe'&&win32.dirname(folder)!==folder?folder:null
  }
  return /^(\/.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe)?.[1]??null
}

// Reads package.json from an asar archive: a length-prefixed JSON index, then the files.
export function asarVersion(path,fs=nodeFs){
  const file=fs.openSync(path,'r')
  try{
    const read=(position,size)=>{
      const data=Buffer.alloc(size)
      if(fs.readSync(file,data,0,size,position)!==size)throw Error('The app archive is cut short.')
      return data
    }
    const head=read(0,16)
    const {size}=fs.fstatSync(file)
    const indexSize=head.readUInt32LE(12)
    if(indexSize>size)throw Error('The app archive is not valid.')
    const entry=JSON.parse(read(16,indexSize).toString('utf8')).files['package.json']
    if(!(entry.size<=size))throw Error('The app archive is not valid.')
    return JSON.parse(read(8+head.readUInt32LE(4)+Number(entry.offset),entry.size).toString('utf8')).version
  }finally{fs.closeSync(file)}
}

// Finds a complete app of exactly this version. A Windows ZIP may have one top folder.
export function findApp(folder,platform,version,fs=nodeFs){
  try{
    const name=appName(platform)
    let app=join(folder,name)
    if(platform==='win32'){
      const top=fs.readdirSync(folder)
      app=top.includes(name)?folder:join(folder,top.length===1?top[0]:'')
    }
    const program=platform==='win32'?join(app,name):join(app,'Contents','MacOS','Anthias')
    const resources=platform==='win32'?join(app,'resources'):join(app,'Contents','Resources')
    return fs.existsSync(program)&&asarVersion(join(resources,'app.asar'),fs)===version?app:null
  }catch{return null}
}

// `ready` is created by one rename after every check, so a half-extracted app is never used.
const readyFolder=(folder,version)=>join(folder,version,'ready')
const failure=(folder,version)=>join(folder,version,'failed')

export const installFailed=(folder,version,fs=nodeFs)=>fs.existsSync(failure(folder,version))

export function stagedUpdate(folder,platform,version,fs=nodeFs){
  if(installFailed(folder,version,fs))return null
  const app=findApp(readyFolder(folder,version),platform,version,fs)
  return app?{version,app}:null
}

export function extractCommand(platform,zip,out,env=process.env){
  if(platform==='win32')return {
    command:powershell(env),
    args:['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',
      "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';"+
      'Expand-Archive -LiteralPath $env:ANTHIAS_UPDATE_ZIP -DestinationPath $env:ANTHIAS_UPDATE_OUT'],
    env:windowsEnv(env,{ANTHIAS_UPDATE_ZIP:zip,ANTHIAS_UPDATE_OUT:out})
  }
  return {command:'/usr/bin/ditto',args:['-x','-k',zip,out],env}
}

// Downloads, extracts and checks an update. `download` must reject a ZIP with a wrong hash.
export async function stageUpdate({update,folder,platform,download,run,fs=nodeFs}){
  const existing=stagedUpdate(folder,platform,update.version,fs)
  if(existing)return existing
  const home=join(folder,update.version)
  fs.rmSync(home,{recursive:true,force:true})
  fs.mkdirSync(home,{recursive:true,mode:0o700})
  const zip=join(home,update.file),out=join(home,'extracted')
  try{
    await download(update,zip)
    fs.mkdirSync(out)
    try{await run(extractCommand(platform,zip,out))}
    catch(cause){throw new UpdateRejected('The release ZIP could not be extracted.',{cause})}
    if(!findApp(out,platform,update.version,fs))throw new UpdateRejected('The release ZIP does not hold this version.')
    fs.rmSync(zip)
    fs.renameSync(out,readyFolder(folder,update.version))
    return {version:update.version,app:findApp(readyFolder(folder,update.version),platform,update.version,fs)}
  }catch(error){
    fs.rmSync(home,{recursive:true,force:true})
    throw error
  }
}

// Keeps the newest update that is still newer than this app and returns its version.
export function cleanUpdates(folder,current,fs=nodeFs){
  let names
  try{names=fs.readdirSync(folder)}catch{return null}
  const usable=name=>isStable(name)&&newer(name,current)&&
    (fs.existsSync(readyFolder(folder,name))||installFailed(folder,name,fs))
  const keep=names.filter(usable).reduce((best,name)=>!best||newer(name,best)?name:best,null)
  for(const name of names){
    if(name===keep)continue
    // A file still in use is removed at the next launch.
    try{fs.rmSync(join(folder,name),{recursive:true,force:true})}catch{}
  }
  return keep
}

const oldWindowsApp=app=>app+'.old'

// Whether the app at `app` can be moved away and replaced.
export function replaceable(platform,app,folder,fs=nodeFs){
  if(!app)return false
  const parent=(platform==='win32'?win32:posix).dirname(app)
  try{
    fs.rmdirSync(fs.mkdtempSync(join(parent,'.anthias-update-')))
    if(platform==='win32')return !fs.existsSync(oldWindowsApp(app))
    fs.accessSync(app,fs.constants.W_OK)
    // Moving between disks is a slow copy that can stop halfway.
    fs.mkdirSync(folder,{recursive:true,mode:0o700})
    return fs.statSync(parent).dev===fs.statSync(folder).dev
  }catch{return false}
}

// On Windows the whole folder around Anthias.exe is replaced and then deleted. If the
// ZIP was extracted into a folder with other files, such as Downloads, leave it alone.
export function onlyAppFiles(installed,staged){
  const known=new Set([...staged,'desktop.ini','thumbs.db'].map(name=>name.toLowerCase()))
  return installed.every(name=>known.has(name.toLowerCase()))
}

export const powershell=env=>win32.join(env.SystemRoot||env.SYSTEMROOT||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
// A module path inherited from PowerShell 7 stops Windows PowerShell from loading its own modules.
export const windowsEnv=(env,values)=>({
  ...Object.fromEntries(Object.entries(env).filter(([name])=>name.toLowerCase()!=='psmodulepath')),...values
})

const macScript=`#!/bin/sh
# Replaces the Anthias app after it quits. Puts the old app back if a step fails.
pid=$1 app=$2 staged=$3 old=$4 ready=$5 failed=$6 opener=$7
launch(){
  for try in 1 2 3; do
    "$opener" "$app" && return 0
    sleep 1
  done
  return 1
}
: > "$ready" || exit 1
tries=0
while kill -0 "$pid" 2>/dev/null; do
  tries=$((tries+1))
  [ "$tries" -gt 240 ] && exit 1
  sleep 0.5
done
rm -rf "$old"
if mv "$app" "$old"; then
  if mv "$staged" "$app"; then
    /usr/bin/xattr -dr com.apple.quarantine "$app" 2>/dev/null
    launch && exit 0
  fi
  rm -rf "$app"
  mv "$old" "$app"
fi
: > "$failed"
launch
exit 1
`

// ASCII only: Windows PowerShell reads a script without a BOM in the system code page.
const windowsScript=String.raw`# Replaces the Anthias folder after the app quits. Puts the old folder back if a step fails.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$app = $env:ANTHIAS_UPDATE_APP
$staged = $env:ANTHIAS_UPDATE_STAGED
$old = $env:ANTHIAS_UPDATE_OLD

function Retry([scriptblock] $Action) {
    for ($try = 1; ; $try++) {
        try { & $Action; return } catch { if ($try -ge 30) { throw } }
        Start-Sleep -Seconds 1
    }
}
function Start-Anthias {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = [IO.Path]::Combine($app, 'Anthias.exe')
    $info.UseShellExecute = $false
    [System.Diagnostics.Process]::Start($info)
}

[IO.File]::WriteAllText($env:ANTHIAS_UPDATE_READY, '')
$running = Get-Process -Id ([int] $env:ANTHIAS_UPDATE_PID) -ErrorAction SilentlyContinue
if ($running -and -not $running.WaitForExit(120000)) { exit 1 }

$moved = $false
try {
    if ([IO.Directory]::Exists($old)) { throw 'The .old folder already exists.' }
    # Helper processes can keep files open for a moment after the app quits.
    Retry { [IO.Directory]::Move($app, $old) }
    $moved = $true
    if ([IO.Path]::GetPathRoot($staged) -eq [IO.Path]::GetPathRoot($app)) {
        [IO.Directory]::Move($staged, $app)
    } else {
        Copy-Item -LiteralPath $staged -Destination $app -Recurse
    }
    $new = Start-Anthias
    if ($new.WaitForExit(15000) -and $new.ExitCode -ne 0) { throw 'The new version did not start.' }
} catch {
    if ($moved) {
        Retry { if ([IO.Directory]::Exists($app)) { Remove-Item -LiteralPath $app -Recurse -Force } }
        Retry { [IO.Directory]::Move($old, $app) }
    }
    try { [IO.File]::WriteAllText($env:ANTHIAS_UPDATE_FAILED, '') } catch { }
    $null = Start-Anthias
    exit 1
}
Retry { Remove-Item -LiteralPath $old -Recurse -Force }
`

// Everything the detached helper needs. Paths are only ever arguments or environment
// values, never part of a script or a command line that a shell reads.
export function swapPlan({platform,pid,app,staged,folder,env=process.env}){
  const windows=platform==='win32'
  const {join:path}=windows?win32:posix
  const home=path(folder,staged.version)
  const paths={
    app,staged:staged.app,
    old:windows?oldWindowsApp(app):path(folder,'previous'),
    ready:path(home,'helper-ready'),
    failed:path(home,'failed')
  }
  if(!windows){
    const script=path(home,'install.sh')
    return {
      paths,script,text:macScript,command:'/bin/sh',
      args:[script,String(pid),app,paths.staged,paths.old,paths.ready,paths.failed,'/usr/bin/open'],
      env,detached:true
    }
  }
  const script=path(home,'install.ps1')
  return {
    paths,script,text:windowsScript,command:powershell(env),
    // Node ends its direct children with the app on Windows, and PowerShell may not run
    // without a console when detached. A short-lived launcher starts the real helper.
    args:['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-Command',
      "Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -WindowStyle Hidden -ArgumentList "+
      "'-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command \"& $env:ANTHIAS_UPDATE_SCRIPT\"'"],
    env:windowsEnv(env,{
      ANTHIAS_UPDATE_SCRIPT:script,ANTHIAS_UPDATE_PID:String(pid),ANTHIAS_UPDATE_APP:app,
      ANTHIAS_UPDATE_STAGED:paths.staged,ANTHIAS_UPDATE_OLD:paths.old,
      ANTHIAS_UPDATE_READY:paths.ready,ANTHIAS_UPDATE_FAILED:paths.failed
    }),
    detached:false
  }
}
