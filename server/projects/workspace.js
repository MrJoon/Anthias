import {execFile,execFileSync,spawn,spawnSync} from 'node:child_process'
import {createHash,randomUUID,randomBytes} from 'node:crypto'
import {realpathSync,existsSync,statSync,lstatSync,readFileSync,readdirSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {rm} from 'node:fs/promises'
import {basename,dirname,isAbsolute,resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import {promisify} from 'node:util'

const BASE_COPY='-before-'
const SAFE_ARGS=['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false']
function baseEnv(){
  const env={GIT_TERMINAL_PROMPT:'0'}
  for(const k of ['HOME','PATH','LANG','USER','TMPDIR','SHELL','SYSTEMROOT'])if(process.env[k])env[k]=process.env[k]
  return env
}
// Disposable clones/worktrees are written by agents: never load system/global config there.
function sandboxEnv(){return {...baseEnv(),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}}
function temporaryGitEnv({index,objects,alternate}){
  return {...(index?{GIT_INDEX_FILE:index}:{}),
    ...(objects?{GIT_OBJECT_DIRECTORY:objects,GIT_ALTERNATE_OBJECT_DIRECTORIES:JSON.stringify(alternate)}:{})}
}
export function git(dir,args,input,{encoding='utf8',...temporary}={}){
  return execFileSync('git',[...SAFE_ARGS,'-C',dir,...args],{
    encoding,stdio:['pipe','pipe','pipe'],input,maxBuffer:8*1024*1024,timeout:30000,
    env:{...sandboxEnv(),...temporaryGitEnv(temporary)}
  })
}
// The user's own repository keeps their identity, ignore rules and credentials
// (needed for status/commit/push) while still disabling hooks and fsmonitor.
export function userGit(dir,args,input,temporary={}){
  const env={...baseEnv(),...temporaryGitEnv(temporary)}
  for(const k of ['SSH_AUTH_SOCK','HTTPS_PROXY','HTTP_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy'])if(process.env[k])env[k]=process.env[k]
  return execFileSync('git',[...SAFE_ARGS,'-C',dir,...args],{
    encoding:'utf8',stdio:['pipe','pipe','pipe'],input,maxBuffer:8*1024*1024,timeout:30000,env
  })
}
// Keys may follow a section header on the same line, so match on word boundaries.
const DANGEROUS_CONFIG=/\b(?:fsmonitor|hookspath|sshcommand|askpass|helper|clean|smudge|process|driver)\s*(?:=|$)|\[\s*(?:filter|include|includeif)\b/im
function configFiles(dir){
  const dotgit=join(dir,'.git')
  let st
  try{st=lstatSync(dotgit)}catch{return []}
  if(st.isSymbolicLink())throw Error('작업 폴더의 Git 설정이 안전하지 않습니다.')
  let gitdir=dotgit
  if(st.isFile()){
    const m=readFileSync(dotgit,'utf8').match(/^gitdir:\s*(.+?)\s*$/m)
    if(!m)throw Error('작업 폴더의 Git 설정이 안전하지 않습니다.')
    gitdir=resolve(dir,m[1])
  }
  const files=[join(gitdir,'config'),join(gitdir,'config.worktree')]
  try{
    const common=readFileSync(join(gitdir,'commondir'),'utf8').trim()
    if(common){const c=resolve(gitdir,common);files.push(join(c,'config'),join(c,'config.worktree'))}
  }catch{}
  return files
}
// Agents can write .git/config inside their copy; refuse to run `git add` or a merge (filters,
// merge drivers, fsmonitor, credential helpers, includes) if it carries command-executing keys.
export function assertSafeConfig(dir){
  for(const file of configFiles(dir)){
    let text
    try{text=readFileSync(file,'utf8')}catch(e){if(e.code==='ENOENT')continue;throw Error('작업 폴더의 Git 설정을 확인할 수 없습니다.')}
    if(DANGEROUS_CONFIG.test(text))throw Error('작업 폴더의 Git 설정에 실행 항목이 있어 중단했습니다.')
  }
}
export function project(path){
  if(!isAbsolute(path))throw Error('절대 경로가 필요합니다.')
  const root=realpathSync(path)
  if(realpathSync(git(root,['rev-parse','--show-toplevel']).trim())!==root)throw Error('저장소 최상위 폴더를 선택하세요.')
  git(root,['rev-parse','HEAD'])
  return {id:randomUUID(),name:basename(root),root}
}
// Tests in a work copy need the installed packages, and sandboxed AIs cannot download them.
// A copy-on-write clone costs no extra disk space and keeps the original out of reach, unlike a link.
// Packages are copied only when the repository ignores them, so they never enter a patch.
// Without clone support (or on Windows) the work copy goes without them, as before.
function packagesCopy(from,dir){
  const source=join(from,'node_modules'),target=join(dir,'node_modules')
  const flags=process.platform==='darwin'?['-cR']:process.platform==='linux'?['-R','--reflink=always']:null
  if(!flags||!existsSync(source)||existsSync(target))return null
  try{git(dir,['check-ignore','-q','node_modules/'])}catch{return null}
  return {args:[...flags,source,target],target}
}
export function sharePackages(from,dir){
  const copy=packagesCopy(from,dir)
  if(!copy)return false
  const copied=spawnSync('cp',copy.args,{stdio:'ignore',timeout:120000}).status===0
  if(!copied)rmSync(copy.target,{recursive:true,force:true})
  return copied
}
/* The project as it was when the task started, in a folder of its own next to the work folder -> {dir,remove}.
   Runs beside other work, so nothing here blocks the server. */
export async function baseCopy(job,signal){
  // The AI could write to this repository, so check it before Git fills a folder from it.
  assertSafeConfig(job.dir)
  const repo=job.dir
  const run=args=>promisify(execFile)('git',[...SAFE_ARGS,'-C',repo,...args],{timeout:30000,env:sandboxEnv()})
  const dir=repo+BASE_COPY+randomBytes(6).toString('hex')
  const remove=async()=>{
    await rm(dir,{recursive:true,force:true,maxRetries:3})
    await run(['worktree','prune'])
  }
  try{
    await run(['worktree','add','--detach',dir,job.baseCommit])
    const copy=packagesCopy(repo,dir)
    if(copy){
      const copied=await new Promise(resolve=>{
        const child=spawn('cp',copy.args,{stdio:'ignore',timeout:60000,signal})
        child.once('error',()=>resolve(false))
        child.once('close',code=>resolve(code===0))
      })
      if(!copied)await rm(copy.target,{recursive:true,force:true})
    }
    return {dir,remove}
  }catch(error){await remove().catch(()=>{});throw error}
}
// Copies left behind when the server stopped in the middle.
export function removeBaseCopies(job){
  if(!job.dir)return
  const prefix=basename(job.dir)+BASE_COPY
  try{
    for(const name of readdirSync(dirname(job.dir)))if(name.startsWith(prefix))rmSync(join(dirname(job.dir),name),{recursive:true,force:true})
    git(job.dir,['worktree','prune'])
  }catch{/* the work folder is gone */}
}
export function prepare(job,root){
  git(root,['clone','--quiet','--no-local','--single-branch','--',root,job.dir])
  git(job.dir,['remote','remove','origin'])
  job.baseCommit=git(job.dir,['rev-parse','HEAD']).trim()
  sharePackages(root,job.dir)
}
export function branch(job){
  const dir=job.dir+'-'+randomBytes(6).toString('hex')
  git(job.dir,['worktree','add','--detach',dir,job.baseCommit])
  sharePackages(job.dir,dir)
  return dir
}
function patch(dir,base,options={},extra=['--binary']){
  // Only disposable copies are staged. Include new files but respect .gitignore.
  assertSafeConfig(dir)
  git(dir,['add','-A','--','.'],undefined,options)
  return git(dir,['diff','--cached','--no-ext-diff','--no-textconv',...extra,base,'--'],undefined,options)
}
const laneNumber=(part,i)=>(part.index??i)+1
// Three-way merge of two lane trees inside a scratch worktree. No tree in the result means a conflict.
function mergeLane(dir,base,ours,theirs){
  if(theirs===base||theirs===ours)return {tree:ours,files:[]}
  if(ours===base)return {tree:theirs,files:[]}
  git(dir,['clean','-ffdqx'])
  git(dir,['read-tree','--reset','-u',ours])
  try{git(dir,['-c','merge.directoryRenames=false','merge-recursive',base,'--',ours,theirs])}
  catch(error){
    if(error.status!==1)throw error
    return {files:[...new Set(unmerged(dir))]}
  }
  return {tree:git(dir,['write-tree']).trim(),files:[]}
}
function laneConflict(dir,base,lanes,failed,files){
  const found=new Map()
  const record=(file,...numbers)=>found.set(file,new Set([...(found.get(file)||[]),...numbers]))
  // Compare every pair, so lanes that merged before the failure are not blamed for it.
  lanes.forEach((a,i)=>{
    for(const b of lanes.slice(i+1))for(const file of mergeLane(dir,base,a.tree,b.tree).files)record(file,a.number,b.number)
  })
  // Some conflicts only appear against the combined result of earlier lanes.
  const touched=lane=>git(dir,['diff','--name-only','--no-renames','-z',base,lane.tree,'--']).split('\0').filter(Boolean)
  const earlier=lanes.slice(0,lanes.indexOf(failed)).map(lane=>({number:lane.number,files:touched(lane)}))
  for(const file of files.length||found.size?files:touched(failed).filter(file=>earlier.some(lane=>lane.files.includes(file)))){
    if(!found.has(file))record(file,...earlier.filter(lane=>lane.files.includes(file)).map(lane=>lane.number),failed.number)
  }
  const conflicts=[...found].map(([file,numbers])=>({file,lanes:[...numbers].sort((a,b)=>a-b)}))
  const name=number=>{
    const title=lanes.find(lane=>lane.number===number).title
    return '레인 '+number+(title?' ‘'+(title.length>40?title.slice(0,39)+'…':title)+'’':'')
  }
  const shown=conflicts.slice(0,5).map(({file,lanes})=>file+' ('+lanes.map(name).join(', ')+')').join(', ')
  const error=new WorkspaceError('lane_conflict','통합 충돌로 작업 폴더를 보존했습니다: '+shown+(conflicts.length>5?' 외 '+(conflicts.length-5)+'개':''))
  error.files=conflicts.map(({file})=>file)
  error.conflicts=conflicts
  return error
}
// Lanes may edit the same file. Everything is merged in a scratch worktree first, so job.dir
// changes only after all lanes fit together and stays untouched on any failure.
export function combine(job){
  assertSafeConfig(job.dir)
  const base=git(job.dir,['rev-parse',job.baseCommit+'^{tree}']).trim()
  const lanes=job.parts.map((part,i)=>{
    assertSafeConfig(part.dir)
    git(part.dir,['add','-A','--','.'])
    return {number:laneNumber(part,i),title:part.title,tree:git(part.dir,['write-tree']).trim()}
  })
  if(lanes.every(lane=>lane.tree===base))return
  const dir=branch(job)
  let merged
  try{
    let tree=base
    for(const lane of lanes){
      const result=mergeLane(dir,base,tree,lane.tree)
      if(!result.tree)throw laneConflict(dir,base,lanes,lane,result.files)
      tree=result.tree
    }
    merged=git(dir,['diff','--binary','--full-index','--no-renames','--no-ext-diff','--no-textconv',base,tree,'--'],undefined,{encoding:'buffer'})
  }finally{
    try{
      rmSync(dir,{recursive:true,force:true})
      git(job.dir,['worktree','prune'])
    }catch{/* a leftover scratch folder must not hide the merge result */}
  }
  // git apply checks the whole patch before writing any file.
  if(merged.length)git(job.dir,['apply','-'],merged)
}
// Tasks saved before baseCommit was recorded per lane still have it as the detached HEAD.
const laneSource=part=>({dir:part.dir,baseCommit:part.baseCommit||git(part.dir,['rev-parse','HEAD']).trim()})
export function lanePatch(job,number){
  const part=job.parts?.find((part,i)=>laneNumber(part,i)===number)
  if(part?.dir&&existsSync(part.dir))return readPatch(laneSource(part)).toString('utf8')
}
export function holdReport(job,conflicts=[]){
  const lanes=(job.parts||[]).map((part,i)=>{
    let files=null
    try{files=readPatch(laneSource(part),['--name-only','--no-renames','-z']).toString('utf8').split('\0').filter(Boolean)}catch{/* shown as unknown */}
    return {lane:laneNumber(part,i),title:part.title||'작업 '+laneNumber(part,i),dir:part.dir,files}
  })
  return {conflicts,lanes:lanes.sort((a,b)=>a.lane-b.lane)}
}
export function currentPatch(job){
  if(!job.baseCommit||!existsSync(job.dir)||!statSync(job.dir).isDirectory())throw Error('작업 폴더 없음')
  const diff=job.resolve&&unmerged(job.dir).length?readPatch(job,['--binary']):patch(job.dir,job.baseCommit,{encoding:'buffer'})
  const digest=createHash('sha256')
  // A port needs a new confirmation even when its patch text is identical.
  if(job.ports?.length)digest.update(job.baseCommit+':'+job.ports.length+'\0')
  return {diff,hash:digest.update(diff).digest('hex')}
}
export function changes(job){
  const {diff,hash}=currentPatch(job)
  return {diff:diff.toString('utf8'),hash}
}
export function comparison(job,root){
  const {diff,hash}=currentPatch(job)
  const stats=diff.length?git(job.dir,['apply','--numstat','-z','-'],diff):''
  // With -z, a rename prints "added\tdeleted\t" and then the old and new paths as separate fields.
  const fields=stats.split('\0'),files=[]
  for(let i=0;i<fields.length;i++){
    const row=/^([\d-]+)\t([\d-]+)\t([\s\S]*)$/.exec(fields[i])
    if(!row)continue
    let path=row[3]
    if(!path){path=fields[i+2];i+=2}
    if(path)files.push({path,added:row[1]==='-'?null:Number(row[1]),deleted:row[2]==='-'?null:Number(row[2])})
  }
  const sourceBranch=userGit(root,['branch','--show-current']).trim()||null
  return {diff:diff.toString('utf8'),hash,files,sourceBranch}
}
// Tells whether a failed call still left edits behind.
export function stamp(dir){
  if(!dir)return
  try{return createHash('sha256').update(git(dir,['status','--porcelain','-uall'])).update(git(dir,['diff','--no-ext-diff','--no-textconv','--binary','HEAD','--'])).digest('hex')}catch{}
}
// Reviewer-facing diff: includes new files, shares a fixed budget between files and marks every cut.
export function reviewDiff(job,limit=12000){
  if(!job.baseCommit||!existsSync(job.dir))return {text:'',truncated:false}
  const diff=readPatch(job,[]).toString('utf8')
  const files=diff.split(/^(?=diff --git )/m).filter(Boolean)
  const order=files.map((text,i)=>({text,i})).sort((a,b)=>a.text.length-b.text.length)
  const out=[],omitted=[]
  let room=limit,left=files.length,truncated=false
  for(const {text,i} of order){
    const share=Math.floor(room/left--)
    if(text.length<=share){out[i]=text;room-=text.length;continue}
    truncated=true
    const name=text.slice(0,text.indexOf('\n')).slice(0,200)
    if(share<300){omitted.push(name);continue}
    out[i]=text.slice(0,share-60)+'\n[이 파일의 나머지 '+(text.length-share+60)+'자 생략]\n'
    room-=share
  }
  return {text:out.filter(Boolean).join('')+(omitted.length?'[내용이 생략된 파일 '+omitted.length+'개]\n'+omitted.join('\n').slice(0,1500)+'\n':''),truncated}
}
const reasons={
  dirty:'원본에 커밋하지 않은 변경이 있습니다.',
  moved:'작업 이후 원본의 커밋이 바뀌었습니다.',
  changed:'비교한 작업 내용이 바뀌었습니다. 변경 비교를 다시 열어 주세요.',
  unavailable:'현재 작업 상태에서는 요청을 처리할 수 없습니다.',
  history:'옮기는 데 필요한 이전 Git 개체가 없습니다.',
  empty:'최신 원본에 옮길 변경이 없습니다.',
  conflict:'최신 원본에 옮기는 중 충돌했습니다.',
  no_conflict:'충돌이 없습니다. 최신 원본에 맞추기를 사용하세요.',
}
export class WorkspaceError extends Error{
  constructor(code,reason=reasons[code]){
    super(reason)
    this.code=code
  }
}
const head=root=>userGit(root,['rev-parse','HEAD']).trim()
const clean=root=>!userGit(root,['status','--porcelain','--untracked-files=all'])
export const sourceState=(job,root)=>({clean:clean(root),moved:head(root)!==job.baseCommit})

export const DIRTY_CACHE_TTL_MS=5000
export const DIRTY_FILE_LIMIT=5
const dirtyCache=new Map()

function defaultDirtyTtlMs(){
  const raw=process.env.ANTHIAS_DIRTY_CACHE_TTL_MS
  if(raw===undefined||raw==='')return DIRTY_CACHE_TTL_MS
  const value=Number(raw)
  return Number.isFinite(value)&&value>=0?value:DIRTY_CACHE_TTL_MS
}

function dirtyCacheKey(root){
  if(typeof root!=='string'||!root)return ''
  try{return realpathSync(root)}catch{return resolve(root)}
}

export function clearDirtyCache(root){
  if(root===undefined){
    dirtyCache.clear()
    return
  }
  const key=dirtyCacheKey(root)
  if(key)dirtyCache.delete(key)
  if(typeof root==='string')dirtyCache.delete(root)
}

export function parseDirtyStatus(raw,limit=DIRTY_FILE_LIMIT){
  const cap=Number.isInteger(limit)&&limit>=0?limit:DIRTY_FILE_LIMIT
  const files=[]
  let count=0
  if(!raw)return {count,files}
  const tokens=String(raw).split('\0')
  for(let i=0;i<tokens.length;i++){
    const entry=tokens[i]
    if(!entry||entry.length<4||entry[2]!==' ')continue
    const xy=entry.slice(0,2)
    const filePath=entry.slice(3)
    // Porcelain v1 with -z emits the original path as the next NUL-delimited token for renames/copies.
    if(xy[0]==='R'||xy[0]==='C'||xy[1]==='R'||xy[1]==='C')i++
    if(!filePath)continue
    count++
    if(files.length<cap)files.push(filePath)
  }
  return {count,files}
}

export function dirtySummary(root,{ttlMs,limit=DIRTY_FILE_LIMIT,now=Date.now,force=false,readStatus}={}){
  if(typeof root!=='string'||!root)throw Error('유효한 저장소 경로가 필요합니다.')
  const ttl=ttlMs===undefined?defaultDirtyTtlMs():(Number.isFinite(ttlMs)&&ttlMs>=0?ttlMs:DIRTY_CACHE_TTL_MS)
  const cap=Number.isInteger(limit)&&limit>=0?limit:DIRTY_FILE_LIMIT
  const key=dirtyCacheKey(root)
  const at=now()
  if(!force&&ttl>0){
    const cached=dirtyCache.get(key)
    if(cached&&at-cached.at>=0&&at-cached.at<ttl&&cached.limit>=cap){
      return {count:cached.count,files:cached.files.slice(0,cap)}
    }
  }
  const reader=typeof readStatus==='function'
    ?readStatus
    :dir=>userGit(dir,['status','--porcelain=v1','-z','--untracked-files=all'])
  const summary=parseDirtyStatus(reader(root),cap)
  if(ttl>0)dirtyCache.set(key,{at,count:summary.count,files:summary.files.slice(),limit:cap})
  else dirtyCache.delete(key)
  return {count:summary.count,files:summary.files.slice()}
}

function checkedPatch(job,root,hash,{allowApplied=false}={}){
  if(job.status!=='완료'||job.commit||job.applied&&!allowApplied)throw new WorkspaceError('unavailable')
  const current=currentPatch(job)
  if(!current.diff.length||current.hash!==hash||job.applied&&job.appliedHash!==hash)throw new WorkspaceError('changed')
  if(head(root)!==job.baseCommit)throw new WorkspaceError('moved')
  if(!job.applied&&!clean(root))throw new WorkspaceError('dirty')
  return current.diff
}

export function apply(job,root,hash){
  const diff=checkedPatch(job,root,hash)
  userGit(root,['apply','--check','--index','-'],diff)
  if(head(root)!==job.baseCommit)throw new WorkspaceError('moved')
  if(!clean(root))throw new WorkspaceError('dirty')
  userGit(root,['apply','-'],diff)
  clearDirtyCache(root)
  job.applied=Date.now()
}

function temporaryIndex(dir,run){
  const alternate=git(dir,['rev-parse','--path-format=absolute','--git-path','objects']).trim()
  const temp=mkdtempSync(join(tmpdir(),'anthias-index-'))
  try{
    const objects=join(temp,'objects')
    mkdirSync(objects)
    return run({index:join(temp,'index'),objects,alternate})
  }finally{rmSync(temp,{recursive:true,force:true})}
}

// No writes to the source checkout, including its index and object database.
export function readPatch(job,extra=['--binary','--full-index']){
  assertSafeConfig(job.dir)
  return temporaryIndex(job.dir,temporary=>{
    const options={...temporary,encoding:'buffer'}
    const entries=git(job.dir,['ls-files','--stage','-z'],undefined,{encoding:'buffer'})
    // Rebuild the index without stat data and keep new objects outside the old copy.
    git(job.dir,['update-index','-z','--index-info'],entries,options)
    return patch(job.dir,job.baseCommit,options,extra)
  })
}
function unmerged(dir){
  assertSafeConfig(dir)
  return git(dir,['diff','--name-only','--diff-filter=U','-z']).split('\0').filter(Boolean)
}

// The AI only edits files, so stage what it resolved. Returns files that kept one side unchanged,
// where nothing in the file itself shows whether that was a decision.
export function settle(job){
  const unsure=[]
  for(const file of unmerged(job.dir)){
    const path=join(job.dir,file),stages=git(job.dir,['ls-files','--unmerged','-z','--',file]).split('\0').filter(Boolean).map(line=>line.split(/[\s]/))
    const present=existsSync(path)&&lstatSync(path).isFile()
    if(present&&/^(?:<{7}|>{7}|\|{7})(?:\s|$)/m.test(readFileSync(path,'latin1')))continue
    const ours=stages.find(row=>row[2]==='2')?.[1],theirs=stages.find(row=>row[2]==='3')?.[1]
    const now=present?git(job.dir,['hash-object','--',file]).trim():undefined
    if(now===ours||now===theirs)unsure.push(file)
    git(job.dir,['add','-A','--',file])
  }
  return unsure
}

export function unresolved(job){
  // Check before any normal staging (including validation) can clear stages 1–3.
  return unmerged(job.dir).length>0||/^\+(?:<{7}|>{7}|\|{7})(?:\s|$)/m.test(readPatch(job,['-U0']).toString('utf8'))
}

function transfer(dir,baseCommit,diff){
  try{
    git(dir,['apply','--reverse','--check','--index','-'],diff)
    return false
  }catch{}
  try{git(dir,['apply','--3way','--index','-'],diff)}
  catch(error){
    const files=unmerged(dir)
    if(!files.length&&/lacks the necessary blob|missing blob|unable to read .*blob/i.test(String(error.stderr)))throw new WorkspaceError('history')
    const conflict=new WorkspaceError('conflict')
    conflict.files=files.length?files:git(dir,['apply','--numstat','-z','-'],diff).split('\0').filter(Boolean).map(line=>line.replace(/^[\d-]+\t[\d-]+\t/,''))
    throw conflict
  }
  return Boolean(git(dir,['diff','--cached','--name-only',baseCommit,'--']))
}

// A modify/delete conflict can stop git apply before it writes any index stages.
// Merge the two trees in the new clone so the resolver still gets both versions.
function mergeTrees(dir,base,diff){
  git(dir,['read-tree',base])
  git(dir,['apply','--cached','-'],diff)
  const tree=git(dir,['write-tree']).trim()
  git(dir,['read-tree','--reset','-u','HEAD'])
  try{git(dir,['merge-recursive',base,'--','HEAD',tree])}
  catch(error){if(error.status!==1)throw error}
  return unmerged(dir)
}

export function prepareContinuation(job,root,parent,diff=readPatch(parent)){
  if(!diff.length)throw new WorkspaceError('empty')
  const copy={dir:job.dir}
  prepare(copy,root)
  if(copy.baseCommit===parent.baseCommit){
    if(job.resolve)throw new WorkspaceError('no_conflict')
    git(copy.dir,['apply','--index','-'],diff)
  }else{
    try{transfer(copy.dir,copy.baseCommit,diff)}
    catch(error){
      if(error.code!=='conflict')throw error
      if(job.resolve){
        let files=unmerged(copy.dir)
        if(!files.length)files=mergeTrees(copy.dir,parent.baseCommit,diff)
        if(files.length)copy.conflictFiles=files
      }else{
        // Only the freshly cloned worktree is reset. Never check out the parent.
        git(copy.dir,['checkout','--force','--detach',parent.baseCommit])
        git(copy.dir,['apply','--index','-'],diff)
        copy.baseCommit=parent.baseCommit
        copy.needsPort=true
        copy.note='최신 원본에 맞추기가 필요합니다'
      }
    }
    if(job.resolve&&!copy.conflictFiles)throw new WorkspaceError('no_conflict')
  }
  Object.assign(job,copy)
}

export function port(job,root,workRoot=dirname(job.dir)){
  if(job.status!=='완료'||job.applied||job.commit||!job.baseCommit)throw new WorkspaceError('unavailable')
  const baseCommit=head(root)
  if(baseCommit===job.baseCommit)throw new WorkspaceError('unavailable')
  const diff=readPatch(job)
  if(!diff.length)throw new WorkspaceError('empty')
  const folder=mkdtempSync(join(workRoot,'w-'))
  const dir=join(folder,'repo')
  try{
    const copy={dir}
    prepare(copy,root)
    if(copy.baseCommit!==baseCommit){
      try{git(dir,['cat-file','-e',baseCommit+'^{commit}'])}
      catch{git(dir,['fetch','--no-tags','--',root,baseCommit])}
      git(dir,['checkout','--detach',baseCommit])
    }
    if(transfer(dir,baseCommit,diff))return {dir,baseCommit}
    throw new WorkspaceError('empty')
  }catch(error){
    rmSync(folder,{recursive:true,force:true})
    throw error
  }
}

// Publish only the reviewed tree, never unrelated files from a dirty working directory.
export function destination(root){
  try{
    const branch=userGit(root,['symbolic-ref','--short','HEAD']).trim()
    const urls=userGit(root,['remote','get-url','--push','--all','origin']).trim().split('\n')
    if(urls.length!==1||!branch)return null
    const fingerprint=createHash('sha256').update(urls[0]).digest('hex')
    return {branch,fingerprint}
  }catch{return null}
}
function appliedTreeMatches(job,root,tree){
  if(userGit(root,['diff','--cached','--ita-visible-in-index','--name-only',job.baseCommit,'--']))return false
  return temporaryIndex(root,temporary=>{
    userGit(root,['read-tree',job.baseCommit],undefined,temporary)
    userGit(root,['add','-A','--','.'],undefined,temporary)
    return userGit(root,['write-tree'],undefined,temporary).trim()===tree
  })
}

export const appliedSourceDirty=(job,root)=>!appliedTreeMatches(job,root,git(job.dir,['write-tree']).trim())

export function commit(job,root,{hash,message},allowApplied=true){
  if(typeof message!=='string'||!message.trim()||message.length>180||/[\r\n\0]/.test(message))
    throw new WorkspaceError('message','커밋 메시지를 확인하세요.')
  const diff=checkedPatch(job,root,hash,{allowApplied})
  const tree=git(job.dir,['write-tree']).trim()
  const alreadyApplied=Boolean(job.applied)
  if(alreadyApplied&&!appliedTreeMatches(job,root,tree))throw new WorkspaceError('dirty')
  userGit(root,['apply',alreadyApplied?'--cached':'--index','-'],diff)
  try{
    if(head(root)!==job.baseCommit)throw new WorkspaceError('moved')
    if(userGit(root,['write-tree']).trim()!==tree)throw Error('반영 결과가 다릅니다.')
    userGit(root,['commit','-qm',message.trim()])
  }catch(error){
    userGit(root,['apply','--reverse',alreadyApplied?'--cached':'--index','-'],diff)
    throw error
  }finally{
    clearDirtyCache(root)
  }
  job.applied??=Date.now()
  job.commit=head(root)
  return tree
}

export function publish(job,root,{hash,target,message}){
  const dest=destination(root)
  if(!dest||dest.branch!==target?.branch||dest.fingerprint!==target.fingerprint)
    throw new WorkspaceError('target','푸시 대상을 다시 확인하세요.')
  if(!job.validation?.ok)throw new WorkspaceError('validation_failed','변경 검증을 통과해야 푸시할 수 있습니다.')
  const tree=commit(job,root,{hash,message},false)
  if(userGit(root,['rev-parse','HEAD^{tree}']).trim()!==tree||destination(root)?.fingerprint!==dest.fingerprint)throw Error('푸시 대상이 변경됐습니다.')
  userGit(root,['push','origin',job.commit+':refs/heads/'+dest.branch])
  job.pushed=Date.now()
}
