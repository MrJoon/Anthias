import {designOptions} from '../design/design-board.js'
import {agents,policy as routingPolicy} from '../../providers/index.js'
import {validDesign} from '../design/design.js'
import {command as cliCommand} from '../platform/platform.js'
import fs from 'node:fs'
import {basename,dirname,isAbsolute,join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {git,project} from './workspace.js'
import {categories} from '../../public/routing.js'
import {efforts,validModel} from '../../public/planner.js'

const execute=promisify(execFile)
const check=ok=>{if(!ok)throw Error('입력값을 확인하세요.')}
export const title=s=>{
  check(typeof s==='string'&&s.trim()&&s.trim().length<=60&&!/[\x00-\x1f]/.test(s))
  return s.trim()
}
const repo=/^[\w.-]+\/[\w.-]+$/
export async function repositories(){
  const {stdout}=await execute('gh',['repo','list','--limit','100','--json','nameWithOwner'],{timeout:20000})
  return JSON.parse(stdout).map(r=>r.nameWithOwner).filter(n=>repo.test(n))
}
export async function createProject(path,slug){
  check(typeof path==='string'&&isAbsolute(path)&&!fs.existsSync(path)&&resolve(path)===path)
  if(slug!==undefined)check(typeof slug==='string'&&repo.test(slug)&&!slug.split('/').some(s=>s.startsWith('-')||/^\.+$/.test(s)))
  fs.mkdirSync(path,{mode:0o700})
  if(slug!==undefined){
    await execute('gh',['repo','clone',slug,path,'--','--no-recurse-submodules'],{timeout:120000,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})
  }else{
    git(path,['init','-q','-b','main'])
    git(path,['-c','user.name=Anthias','-c','user.email=local@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','Initial commit'])
  }
  return project(path)
}
export function policy(input){
  const {preferred='',rules='',tokens=0,usd=0,allowRemote=false,listed=false}=input
  check(typeof preferred==='string'&&(!preferred||Object.hasOwn(agents,preferred)))
  check(typeof rules==='string'&&rules.length<=1500&&Number.isSafeInteger(tokens)&&tokens>=0&&Number.isFinite(usd)&&usd>=0)
  check(typeof allowRemote==='boolean'&&typeof listed==='boolean')
  return {preferred,rules,tokens,usd,allowRemote,listed}
}
export const LIMIT_ACTIONS=['ask','auto','off']
export function limitAction(value='ask'){
  check(LIMIT_ACTIONS.includes(value))
  return value
}
// `catalog` holds the models known on this computer.
export function backup(input,catalog){
  const {mainChat=null}=input
  const result={mainChat:null}
  if(input.limitAction!==undefined)result.limitAction=limitAction(input.limitAction)
  if(input.otherChats!==undefined){check(typeof input.otherChats==='boolean');result.otherChats=input.otherChats}
  if(input.screenCheck!==undefined){check(typeof input.screenCheck==='boolean');result.screenCheck=input.screenCheck}
  if(input.routing!==undefined)result.routing=routingPolicy(input.routing)
  if(input.depth!==undefined){check(['lean','standard','thorough','custom'].includes(input.depth));result.depth=input.depth}
  if(input.effort!==undefined){check(efforts.includes(input.effort));result.effort=input.effort}
  if(input.designOptions!==undefined)result.designOptions={...designOptions(input.designOptions),remote:false}
  if(input.design!==undefined){check(validDesign(input.design));result.design=input.design}
  if(mainChat){
    const {name,model='',effort='auto'}=mainChat
    check(typeof name==='string'&&Object.hasOwn(agents,name)&&efforts.includes(effort)&&typeof model==='string')
    // A backup from another computer can name a model this one has not seen. The AI then picks its own.
    result.mainChat={name,model:validModel(name,model,catalog)?model:'',effort}
  }
  for(const key of ['enabled','reserve','recoveryFloor','preferred']){
    const values=input[key]
    check(values&&typeof values==='object'&&!Array.isArray(values))
    result[key]={}
    for(const [k,v] of Object.entries(values)){
      if(key==='preferred')check(Object.hasOwn(categories,k)&&typeof v==='string'&&(!v||Object.hasOwn(agents,v)))
      else check(Object.hasOwn(agents,k)&&(key==='enabled'?typeof v==='boolean':Number.isInteger(v)&&v>=0&&v<=(key==='reserve'?100:result.reserve[k]-1)))
      result[key][k]=v
    }
  }
  return result
}
export function environment(root){
  return {node:process.version,package:fs.existsSync(join(root,'package.json')),lock:fs.existsSync(join(root,'package-lock.json')),modules:fs.existsSync(join(root,'node_modules'))}
}
export async function install(root){
  check(environment(root).package)
  await execute(...cliCommand('npm',['install','--ignore-scripts','--no-audit','--no-fund']),{cwd:root,timeout:180000})
}
export const busy=j=>['승인 대기','대기열','실행 중','복구 대기'].includes(j.status)
export function manageThread(rows,body){
  const group=rows.filter(j=>(j.session||'기본')===body.session)
  check(group.length&&!group.some(busy))
  if(body.action==='rename'){
    const name=title(body.name)
    check(!rows.some(j=>j.session===name))
    for(const j of group)j.session=name
  }else if(['archived','pinned'].includes(body.action)){
    for(const j of group)j[body.action]=!!body.value
  }else check(body.action==='delete')
  return group
}
// Only own short-path disposable clones. Never follow links or remove a dirty checkout.
function cleanDir(job){
  const dir=job.dir,root=join(homedir(),'.anthias','work')
  if(!dir||busy(job)||job.parts?.length||basename(dir)!=='repo'||dirname(dirname(dir))!==root||!/^w-\w{6}$/.test(basename(dirname(dir))))return false
  try{
    if(fs.realpathSync(dir)!==dir||!fs.lstatSync(join(dir,'.git')).isDirectory())return false
    return git(dir,['rev-parse','HEAD']).trim()===job.baseCommit&&!git(dir,['status','--porcelain','--ignored','--untracked-files=all'])
  }catch{return false}
}
export function storage(rows,ids,protectedRoots=[]){
  const eligible=rows.filter(j=>!ids||ids.includes(j.id)).filter(j=>!protectedRoots.some(root=>j.dir&&(root===j.dir||root.startsWith(j.dir+'/')))).filter(cleanDir)
  if(ids){
    check(eligible.length===ids.length)
    for(const j of eligible){
      fs.rmSync(j.dir,{recursive:true})
      try{fs.rmdirSync(dirname(j.dir))}catch{}
      delete j.dir
      delete j.baseCommit
      j.cleaned=true
    }
  }
  return {ids:eligible.map(j=>j.id),logs:rows.reduce((n,j)=>n+j.steps.reduce((m,s)=>m+(s.events?.length||0),0),0)}
}

export function creationFolder(value){
  const root=value||join(homedir(),'Anthias-Projects')
  check(typeof root==='string'&&isAbsolute(root))
  if(!fs.existsSync(root)){
    check(root===join(homedir(),'Anthias-Projects'))
    fs.mkdirSync(root,{mode:0o700})
  }
  check(fs.statSync(root).isDirectory()&&!fs.lstatSync(root).isSymbolicLink())
  return fs.realpathSync(root)
}

export function checkCreationName(name){
  check(typeof name==='string'&&/^[\p{L}\p{N}_-][\p{L}\p{N} _.-]{0,59}$/u.test(name)&&!/[. ]$/.test(name))
  check(!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))
}
export function creationPath(root,name){
  checkCreationName(name)
  check(creationFolder(root)===root)
  return join(root,name)
}
