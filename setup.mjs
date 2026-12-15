import {ensureRuntime} from './bootstrap.mjs'
// Node.js 24+ · optional local launcher. The application runs directly from this checkout.
import {spawnSync} from 'node:child_process'
import {mkdirSync,writeFileSync,readFileSync,renameSync} from 'node:fs'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'

const root=import.meta.dirname
const run=(cmd,args,cwd=root)=>spawnSync(cmd,args,{cwd,encoding:'utf8',timeout:30000,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})
export function update(cwd=root){
  const git=(...args)=>{
    const res=run('git',args,cwd)
    return res.status===0?res.stdout.trim():null
  }
  if(git('status','--porcelain')!==''||git('branch','--show-current')!=='main'||
      git('rev-parse','--abbrev-ref','@{u}')!=='origin/main')return 'skipped'
  const before=git('rev-parse','HEAD')
  if(!before||git('fetch','origin','main')===null)return 'failed'
  const target=git('rev-parse','FETCH_HEAD')
  if(target===before)return 'current'
  if(!target||git('merge-base','--is-ancestor',before,target)!==''||
    git('status','--porcelain')!==''||git('branch','--show-current')!=='main'||git('rev-parse','HEAD')!==before)return 'skipped'
  return git('merge','--ff-only',target)===null?'failed':'updated'
}

export function install(home,auto){
  const folder=join(home,'.anthias','bin')
  mkdirSync(folder,{recursive:true,mode:0o700})
  const file=join(folder,'anthias.mjs')
  const marker='// Anthias local launcher\n'
  try{
    if(!readFileSync(file,'utf8').startsWith(marker))throw Error('기존 파일을 덮어쓸 수 없습니다. '+file)
  }catch(err){if(err.code!=='ENOENT')throw err}
  const tmp=file+'.'+process.pid
  writeFileSync(tmp,marker+'import {start} from '+JSON.stringify(import.meta.url)+'\nstart('+auto+')\n',{flag:'wx',mode:0o600})
  renameSync(tmp,file)
  return file
}
export function start(auto=false){
  if(auto){
    const result=update()
    console.log('업데이트',result)
    if(result==='failed')throw Error('업데이트 실패. 저장소를 확인하고 npm start로 실행하세요.')
  }
  ensureRuntime()
  const server=spawnSync(process.execPath,['server.js'],{cwd:root,stdio:'inherit'})
  process.exitCode=server.status??1
}
if(process.argv[1] && resolve(process.argv[1])===import.meta.filename){
  const args=new Set(process.argv.slice(2))
  const has=name=>run(process.platform==='win32'?'where':'which',[name]).status===0
  if(Number(process.versions.node.split('.')[0])<24||!has('git'))throw Error('Node.js 24 이상과 Git이 필요합니다.')
  console.log('Node.js',process.versions.node,'· Git 연결됨')
  for(const cli of ['codex','agy','claude','grok'])console.log(cli,has(cli)?'설치됨':'PATH에서 찾지 못함')
  const auto=args.has('--auto-update')
  if(args.has('--install'))console.log('시작 명령', 'node "'+install(homedir(),auto)+'"')
  else if(args.has('--start'))start(auto)
  else console.log('서버 실행은 npm start, 실행기 설치는 node setup.mjs --install')
}
