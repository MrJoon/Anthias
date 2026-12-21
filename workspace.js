import {execFileSync} from 'node:child_process'
import {createHash,randomUUID,randomBytes} from 'node:crypto'
import {realpathSync,existsSync,statSync,lstatSync,readFileSync} from 'node:fs'
import {basename,isAbsolute,resolve,join} from 'node:path'

const SAFE_ARGS=['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false']
function baseEnv(){
  const env={GIT_TERMINAL_PROMPT:'0'}
  for(const k of ['HOME','PATH','LANG','USER','TMPDIR','SHELL','SYSTEMROOT'])if(process.env[k])env[k]=process.env[k]
  return env
}
// Disposable clones/worktrees are written by agents: never load system/global config there.
function sandboxEnv(){return {...baseEnv(),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}}
export function git(dir,args,input){
  return execFileSync('git',[...SAFE_ARGS,'-C',dir,...args],{
    encoding:'utf8',stdio:['pipe','pipe','pipe'],input,maxBuffer:8*1024*1024,timeout:30000,env:sandboxEnv()
  })
}
// The user's own repository keeps their identity, ignore rules and credentials
// (needed for status/commit/push) while still disabling hooks and fsmonitor.
export function userGit(dir,args,input){
  const env=baseEnv()
  for(const k of ['SSH_AUTH_SOCK','HTTPS_PROXY','HTTP_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy'])if(process.env[k])env[k]=process.env[k]
  return execFileSync('git',[...SAFE_ARGS,'-C',dir,...args],{
    encoding:'utf8',stdio:['pipe','pipe','pipe'],input,maxBuffer:8*1024*1024,timeout:30000,env
  })
}
// Keys may follow a section header on the same line, so match on word boundaries.
const DANGEROUS_CONFIG=/\b(?:fsmonitor|hookspath|sshcommand|askpass|helper|clean|smudge|process)\s*(?:=|$)|\[\s*(?:filter|include|includeif)\b/im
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
// Agents can write .git/config inside their copy; refuse to run `git add` (filters,
// fsmonitor, credential helpers, includes) if it carries command-executing keys.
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
export function prepare(job,root){
  git(root,['clone','--quiet','--no-local','--single-branch','--',root,job.dir])
  git(job.dir,['remote','remove','origin'])
  job.baseCommit=git(job.dir,['rev-parse','HEAD']).trim()
}
export function branch(job){
  const dir=job.dir+'-'+randomBytes(6).toString('hex')
  git(job.dir,['worktree','add','--detach',dir,job.baseCommit])
  return dir
}
function patch(dir,base){
  // Only disposable copies are staged. Include new files but respect .gitignore.
  assertSafeConfig(dir)
  git(dir,['add','-A','--','.'])
  return git(dir,['diff','--cached','--no-ext-diff','--no-textconv','--binary',base,'--'])
}
export function combine(job){
  assertSafeConfig(job.dir)
  const patches=job.parts.map(p=>patch(p.dir,job.baseCommit)).join('')
  if(patches){
    const seen=new Set()
    for(const p of job.parts){
      for(const file of git(p.dir,['diff','--cached','--name-only','--no-renames','-z',job.baseCommit]).split('\0').filter(Boolean)){
        if(seen.has(file)) throw Error('수정 파일이 겹칩니다.')
        seen.add(file)
      }
    }
    git(job.dir,['apply','--check','-'],patches)
    git(job.dir,['apply','-'],patches)
  }
}
export function changes(job){
  if(!job.baseCommit||!existsSync(job.dir)||!statSync(job.dir).isDirectory())throw Error('작업 폴더 없음')
  const diff=patch(job.dir,job.baseCommit)
  const hash=createHash('sha256').update(diff).digest('hex')
  return {diff,hash}
}
// Tells whether a failed call still left edits behind.
export function stamp(dir){
  if(!dir)return
  try{return createHash('sha256').update(git(dir,['status','--porcelain','-uall'])).update(git(dir,['diff','--no-ext-diff','--no-textconv','--binary','HEAD','--'])).digest('hex')}catch{}
}
// Reviewer-facing diff: includes new files, shares a fixed budget between files and marks every cut.
export function reviewDiff(job,limit=12000){
  if(!job.baseCommit||!existsSync(job.dir))return {text:'',truncated:false}
  assertSafeConfig(job.dir)
  git(job.dir,['add','-A','--','.'])
  const diff=git(job.dir,['diff','--cached','--no-ext-diff','--no-textconv',job.baseCommit,'--'])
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
export function apply(job,root,hash){
  const current=changes(job)
  if(!current.diff||current.hash!==hash||job.applied||job.status!=='완료')throw Error('변경 사항을 다시 확인하세요.')
  if(userGit(root,['rev-parse','HEAD']).trim()!==job.baseCommit||userGit(root,['status','--porcelain']))throw Error('원본이 변경되었습니다.')
  userGit(root,['apply','--check','--index','-'],current.diff)
  userGit(root,['apply','-'],current.diff)
  job.applied=Date.now()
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
export function publish(job,root,{hash,target,message}){
  const dest=destination(root)
  if(!dest||dest.branch!==target?.branch||dest.fingerprint!==target.fingerprint||
     typeof message!=='string'||!message.trim()||message.length>180||/[\r\n\0]/.test(message))throw Error('대상 또는 커밋 메시지를 확인하세요.')
  const patch=changes(job)
  if(job.applied||job.status!=='완료'||!job.validation?.ok||!patch.diff||patch.hash!==hash||
    userGit(root,['rev-parse','HEAD']).trim()!==job.baseCommit||userGit(root,['status','--porcelain']))throw Error('다시 검토하세요.')
  const tree=git(job.dir,['write-tree']).trim()
  userGit(root,['apply','--index','-'],patch.diff)
  job.applied=Date.now()
  try{
    if(userGit(root,['write-tree']).trim()!==tree)throw Error('반영 결과가 다릅니다.')
    userGit(root,['commit','-qm',message.trim()])
  }catch(error){
    // Nothing was committed, so take the change back out and leave the task publishable again.
    userGit(root,['apply','--reverse','--index','-'],patch.diff)
    delete job.applied
    throw error
  }
  job.commit=userGit(root,['rev-parse','HEAD']).trim()
  if(userGit(root,['rev-parse','HEAD^{tree}']).trim()!==tree||destination(root)?.fingerprint!==dest.fingerprint)throw Error('푸시 대상이 변경됐습니다.')
  userGit(root,['push','origin',job.commit+':refs/heads/'+dest.branch])
  job.pushed=Date.now()
}
