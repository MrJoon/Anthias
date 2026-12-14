import {execFileSync} from 'node:child_process'
import {createHash,randomUUID,randomBytes} from 'node:crypto'
import {realpathSync,existsSync,statSync} from 'node:fs'
import {basename,isAbsolute} from 'node:path'

export function git(dir,args,input){
  return execFileSync('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-C',dir,...args],{
    encoding:'utf8',stdio:['pipe','pipe','pipe'],input,maxBuffer:8*1024*1024,timeout:30000
  })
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
  git(dir,['add','-A','--','.'])
  return git(dir,['diff','--cached','--no-ext-diff','--no-textconv','--binary',base,'--'])
}
export function combine(job){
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
export function apply(job,root,hash){
  const current=changes(job)
  if(!current.diff||current.hash!==hash||job.applied||job.status!=='완료')throw Error('변경 사항을 다시 확인하세요.')
  if(git(root,['rev-parse','HEAD']).trim()!==job.baseCommit||git(root,['status','--porcelain']))throw Error('원본이 변경되었습니다.')
  git(root,['apply','--check','--index','-'],current.diff)
  git(root,['apply','-'],current.diff)
  job.applied=Date.now()
}

// Publish only the reviewed tree, never unrelated files from a dirty working directory.
export function destination(root){
  try{
    const branch=git(root,['symbolic-ref','--short','HEAD']).trim()
    const urls=git(root,['remote','get-url','--push','--all','origin']).trim().split('\n')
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
    git(root,['rev-parse','HEAD']).trim()!==job.baseCommit||git(root,['status','--porcelain']))throw Error('다시 검토하세요.')
  const tree=git(job.dir,['write-tree']).trim()
  git(root,['apply','--index','-'],patch.diff)
  job.applied=Date.now()
  if(git(root,['write-tree']).trim()!==tree)throw Error('반영 결과가 다릅니다.')
  git(root,['commit','-qm',message.trim()])
  job.commit=git(root,['rev-parse','HEAD']).trim()
  if(git(root,['rev-parse','HEAD^{tree}']).trim()!==tree||destination(root)?.fingerprint!==dest.fingerprint)throw Error('푸시 대상이 변경됐습니다.')
  git(root,['push','origin',job.commit+':refs/heads/'+dest.branch])
  job.pushed=Date.now()
}
