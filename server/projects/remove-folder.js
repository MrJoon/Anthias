import {execFile} from 'node:child_process'
import fs from 'node:fs'
import {homedir} from 'node:os'
import {basename,dirname,isAbsolute,join,relative,sep} from 'node:path'
import {promisify} from 'node:util'
import {dirtySummary,userGit} from './workspace.js'

/* Moves the folder of a project Anthias made to the Trash. Nothing here deletes a folder: if the Trash does not
   take it, the folder stays where it is and the caller gets an error. */
const execute=promisify(execFile)
export const madeHere=item=>['created','cloned'].includes(item?.origin)

const real=path=>{try{return fs.realpathSync(path)}catch{return path}}
// Whether `path` is `folder` or lies in it. Mac and Windows folders ignore case, and Mac names can be decomposed.
function within(path,folder,platform){
  const same=text=>['darwin','win32'].includes(platform)?text.normalize('NFC').toLowerCase():text
  const rest=relative(same(folder),same(path))
  return !rest||rest!=='..'&&!rest.startsWith('..'+sep)&&!isAbsolute(rest)
}

/* The folder that may go to the Trash for this project, or an error. `keep` holds folders that must survive,
   such as the ones the server runs in. */
export function removableFolder(item,{items=[],detached=[],keep=[],home=homedir(),platform=process.platform}={}){
  const refuse=()=>{throw Error('이 폴더는 휴지통으로 옮길 수 없습니다.')}
  if(!madeHere(item)||typeof item.root!=='string'||!isAbsolute(item.root))refuse()
  const root=fs.realpathSync(item.root)
  // The path was resolved when the project was made. If it leads elsewhere now, it is not that folder any more.
  if(root!==item.root||!fs.lstatSync(root).isDirectory()||dirname(root)===root)refuse()
  const data=join(home,'.anthias')
  if([home,data,...keep].some(path=>within(real(path),root,platform)))refuse()
  // Anthias keeps its own files there. Only a folder chosen for new projects is an exception.
  if(within(root,real(data),platform)&&![...items,...detached].some(({creation})=>creation?.root&&real(creation.root)===dirname(root)))refuse()
  const others=[...items,...detached.filter(({root})=>fs.existsSync(root))].filter(other=>other!==item).map(other=>real(other.root))
  if(others.some(path=>within(path,root,platform)&&!within(root,path,platform)))refuse()
  return root
}

// Adds up a folder without following links. A very large one is counted only in part.
async function folderSize(root,{maxEntries=200000,maxMs=8000}={}){
  const folders=[root],end=Date.now()+maxMs
  let size=0,entries=0
  while(folders.length){
    const folder=folders.pop()
    let rows=[]
    try{rows=await fs.promises.readdir(folder,{withFileTypes:true})}catch{continue}
    for(const row of rows){
      if(++entries>maxEntries||Date.now()>end)return {size,sizeLimited:true}
      const path=join(folder,row.name)
      if(row.isDirectory())folders.push(path)
      else try{size+=(await fs.promises.lstat(path)).size}catch{}
    }
  }
  return {size}
}
// What would leave with the folder -> {dirty,unpushed,size}. Stashes count as commits that are nowhere else.
export async function previewFolder(root,limits){
  const dirty=dirtySummary(root,{force:true}).count
  const unpushed=userGit(root,['remote']).trim()
    ?Number(userGit(root,['rev-list','--count','--all','HEAD','--not','--remotes']).trim())
    :'no remote'
  return {dirty,unpushed,...await folderSize(root,limits)}
}

const exists=path=>{
  try{fs.lstatSync(path);return true}catch(error){if(error.code==='ENOENT')return false;throw error}
}
function* freeNames(name){
  yield name
  for(let n=2;n<1000;n++)yield `${name} ${n}`
}
function macTrash(path,home){
  const trash=join(home,'.Trash')
  fs.mkdirSync(trash,{recursive:true,mode:0o700})
  for(const name of freeNames(basename(path))){
    const target=join(trash,name)
    if(exists(target))continue
    fs.renameSync(path,target)
    return
  }
  throw Error('휴지통에 같은 이름이 너무 많습니다.')
}
// https://specifications.freedesktop.org/trash-spec
function linuxTrash(path,home,env,now){
  const data=env.XDG_DATA_HOME&&isAbsolute(env.XDG_DATA_HOME)?env.XDG_DATA_HOME:join(home,'.local','share')
  const files=join(data,'Trash','files'),info=join(data,'Trash','info')
  for(const folder of [files,info])fs.mkdirSync(folder,{recursive:true,mode:0o700})
  const two=n=>String(n).padStart(2,'0')
  const date=`${now.getFullYear()}-${two(now.getMonth()+1)}-${two(now.getDate())}T${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`
  const text=`[Trash Info]\nPath=${path.split('/').map(encodeURIComponent).join('/')}\nDeletionDate=${date}\n`
  for(const name of freeNames(basename(path))){
    if(exists(join(files,name)))continue
    const note=join(info,name+'.trashinfo')
    // Creating the note reserves the name.
    try{fs.writeFileSync(note,text,{flag:'wx',mode:0o600})}catch(error){if(error.code==='EEXIST')continue;throw error}
    try{fs.renameSync(path,join(files,name))}catch(error){fs.rmSync(note,{force:true});throw error}
    return
  }
  throw Error('휴지통에 같은 이름이 너무 많습니다.')
}
/* Windows deletes for good, without asking, what its Recycle Bin does not take: folders on network or removable
   drives, folders over the size limit, and everything while the bin is turned off. So all of that is checked
   first, and what cannot be checked is refused. The path comes in as a variable, never as part of the script. */
export const WINDOWS_SCRIPT=[
  "$ErrorActionPreference='Stop'",
  "$path=$env:ANTHIAS_TRASH_PATH",
  "$drive=New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($path))",
  "if($drive.DriveType -ne 'Fixed'){throw 'drive'}",
  "foreach($hive in 'HKCU:','HKLM:'){$policy=Get-ItemProperty -Path ($hive+'\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer') -ErrorAction SilentlyContinue;if($policy.NoRecycleFiles){throw 'policy'}}",
  "$letter=$drive.Name.Substring(0,2)",
  "$volume=(Get-CimInstance Win32_Volume | Where-Object {$_.DriveLetter -eq $letter}).DeviceID",
  "if($volume -notmatch '\\{[0-9a-fA-F-]+\\}'){throw 'volume'}",
  "$bin=Get-ItemProperty -LiteralPath ('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket\\Volume\\'+$Matches[0])",
  "if($bin.NukeOnDelete -or -not $bin.MaxCapacity){throw 'bin'}",
  "$items=@(Get-ChildItem -LiteralPath $path -Recurse -Force)",
  "if($items | Where-Object {$_.FullName.Length -ge 260}){throw 'path'}",
  "$size=($items | Where-Object {-not $_.PSIsContainer} | Measure-Object -Property Length -Sum).Sum",
  "if($size -ge ([double]$bin.MaxCapacity*1MB)){throw 'size'}",
  "Add-Type -AssemblyName Microsoft.VisualBasic",
  "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($path,'OnlyErrorDialogs','SendToRecycleBin','ThrowException')"
].join(';')
async function windowsTrash(path,env,run){
  try{
    await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',WINDOWS_SCRIPT],
      {env:{...env,ANTHIAS_TRASH_PATH:path},windowsHide:true,timeout:180000})
  }catch(error){
    // It can fail after the move is done, for example by running out of time.
    if(exists(path))throw error
  }
}

export async function moveToTrash(path,{platform=process.platform,home=homedir(),env=process.env,run=execute,now=new Date()}={}){
  if(platform==='win32')await windowsTrash(path,env,run)
  else if(platform==='darwin')macTrash(path,home)
  else linuxTrash(path,home,env,now)
  if(exists(path))throw Error('폴더가 휴지통으로 옮겨지지 않았습니다.')
}
