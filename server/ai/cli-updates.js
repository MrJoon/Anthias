import {execFile} from 'node:child_process'
import {constants} from 'node:fs'
import {access,realpath,stat} from 'node:fs/promises'
import {homedir} from 'node:os'
import {delimiter,isAbsolute,join} from 'node:path'
import {promisify} from 'node:util'
import {adapters} from '../../providers/index.js'
import {command as cliCommand,cliEnv} from '../platform/platform.js'
import {textMask} from '../projects/history.js'

/* Versions of the installed CLIs and their own update commands. Nothing is updated without a click on this computer.
   Only the public npm pages below are read, without any data about this computer. */
const NPM={
  Claude:'https://registry.npmjs.org/@anthropic-ai/claude-code/latest',
  Codex:'https://registry.npmjs.org/@openai/codex/latest'
}
const CHECK_TIMEOUT=10000,UPDATE_TIMEOUT=300000
export const CHECK_EVERY=6*3600000
// Looks this often whether a check is due, because a long timer stands still while the computer sleeps.
const TICK=600000
const ERROR_CHARS=600
const ANSI=/\x1b\[[0-9;?]*[a-zA-Z]/g
export const TOO_LONG='업데이트가 5분 안에 끝나지 않아 멈췄습니다.'
export const NO_REASON='도구가 이유를 알려 주지 않았습니다.'

export function parseVersion(text){
  return /\d+(?:\.\d+)+(?:-[0-9a-z.-]*[0-9a-z])?/i.exec(String(text??'').replace(ANSI,''))?.[0]??null
}
// Compares the numbers only: a suffix can name a build as well as a preview.
export function isNewer(latest,current){
  const numbers=version=>parseVersion(version)?.split('-')[0].split('.').map(Number)
  const a=numbers(latest),b=numbers(current)
  if(!a||!b)return false
  for(let i=0;i<Math.max(a.length,b.length);i++)if((a[i]??0)!==(b[i]??0))return (a[i]??0)>(b[i]??0)
  return false
}
// `grok update --check --json` may print other lines around its answer.
export function grokLatest(text){
  const json=/\{[^]*\}/.exec(String(text??'').replace(ANSI,''))?.[0]
  try{return parseVersion(JSON.parse(json).latestVersion)}catch{return null}
}
export const managedByOrca=path=>/\/orca\/agent-runtimes\//i.test(path.replaceAll('\\','/'))

// The file that runs for a CLI: [as found on PATH, with links followed], or null when it is not installed.
export async function locate(cmd,{platform=process.platform,path=process.env.PATH}={}){
  const [file,args]=cliCommand(cmd,[],platform,path)
  const target=args[0]??file
  if(platform==='win32'&&!isAbsolute(target))return null
  const found=isAbsolute(target)?[target]:(path||'').split(delimiter).filter(isAbsolute).map(dir=>join(dir,target))
  for(const candidate of found)try{
    await access(candidate,constants.X_OK)
    if((await stat(candidate)).isFile())return [candidate,await realpath(candidate)]
  }catch{}
  return null
}

const execute=promisify(execFile)
function run(cmd,args,options){
  const running=execute(...cliCommand(cmd,args),options)
  // A command that asks a question gets no answer instead of waiting for one.
  running.child.stdin?.end()
  return running
}

// `rescan` reads the AI status and the model lists again. `released` runs when tasks may start again.
export function createCliUpdates({exec=run,fetch=(...args)=>globalThis.fetch(...args),now=Date.now,find=locate,rescan=async()=>{},released=()=>{}}={}){
  const mask=textMask(),errors=new Map()
  let rows=[],checking=null,checkedAt=-Infinity,busy=false,current='',timer

  const call=(name,args,timeout)=>exec(adapters[name].cmd,args,
    {cwd:homedir(),env:cliEnv(),timeout,maxBuffer:16<<20,windowsHide:true,encoding:'utf8'})
  async function output(name,args){
    try{
      const {stdout,stderr}=await call(name,args,CHECK_TIMEOUT)
      return stdout?.trim()?stdout:stderr
    }catch(error){return error?.stdout??''}
  }
  async function newest(name){
    if(name==='Grok')return grokLatest(await output(name,['update','--check','--json']))
    if(!NPM[name])return null
    try{
      const response=await fetch(NPM[name],{signal:AbortSignal.timeout(CHECK_TIMEOUT)})
      return response.ok?parseVersion((await response.json()).version):null
    }catch{return null}
  }
  async function read(name){
    const files=await find(adapters[name].cmd)
    if(!files)return null
    const [version,latest]=await Promise.all([output(name,['--version']).then(parseVersion),newest(name)])
    return {name,version,latest,managedBy:files.some(managedByOrca)?'Orca':null}
  }
  function check(){
    if(busy)return Promise.resolve()
    return checking??=Promise.all(Object.keys(adapters).map(name=>read(name).catch(()=>null)))
      .then(found=>{rows=found.filter(Boolean);checkedAt=now()}).finally(()=>{checking=null})
  }

  // The last lines tell why it failed. They are masked before the cut, so a cut never leaves part of a key.
  function reason(error){
    const text=mask([error?.stdout,error?.stderr].filter(Boolean).join('\n').slice(-20000).replace(ANSI,'').trim()).slice(-ERROR_CHARS)
    return [error?.killed?TOO_LONG:'',text].filter(Boolean).join('\n').slice(-ERROR_CHARS-TOO_LONG.length-1)||NO_REASON
  }
  async function updateOne(name){
    // Orca may have taken over the CLI since the last check.
    const files=await find(adapters[name].cmd)
    if(files&&!files.some(managedByOrca))try{await call(name,['update'],UPDATE_TIMEOUT)}
    catch(error){errors.set(name,reason(error))}
    const row=await read(name).catch(()=>null)
    rows=rows.flatMap(old=>old.name!==name?[old]:row?[row]:[])
  }
  async function updateAll(names){
    try{
      await checking
      for(const name of names){
        current=name
        errors.delete(name)
        await updateOne(name)
      }
      await rescan()
    }catch{console.error('AI 도구 업데이트 뒤 상태 확인 실패')}
    finally{busy=false;current='';released()}
  }
  const list=()=>rows.map(row=>({...row,updateAvailable:isNewer(row.latest,row.version),
    updating:row.name===current,lastError:errors.get(row.name)??null}))
  // The CLIs that "update all" covers: a newer version is known, or whether there is one is not known.
  const outdated=()=>list().filter(row=>!row.managedBy&&(row.updateAvailable||!row.latest||!row.version)).map(row=>row.name)

  // Marks itself busy before returning, so no task can start in between. Returns the running work.
  function update(names){
    if(busy)throw Error('busy')
    busy=true
    current=names[0]??''
    return updateAll(names)
  }
  const tick=()=>now()-checkedAt>=CHECK_EVERY?check():Promise.resolve()
  return {list,check,outdated,update,tick,get busy(){return busy},
    start(){
      timer=setInterval(()=>void tick(),TICK)
      timer.unref()
      return check()
    },
    stop(){clearInterval(timer)}}
}
