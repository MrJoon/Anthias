import {ensureRuntime} from './bootstrap.mjs'
import {spawn,spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {git} from './server/projects/workspace.js'
import {localLink,openBrowser} from './server/remote/local-auth.js'

export async function practice(home){
  const base=join(home,'.anthias')
  const folder=join(base,'Anthias-Practice')
  mkdirSync(base,{recursive:true,mode:0o700})
  if(!existsSync(folder)){
    mkdirSync(folder,{mode:0o700})
    git(folder,['init','-q','-b','main'])
    writeFileSync(join(folder,'README.md'),'# My first project / 첫 프로젝트\n\nWelcome to Anthias!\n',{flag:'wx'})
    git(folder,['add','README.md'])
    git(folder,['-c','user.name=Anthias','-c','user.email=local@localhost','-c','commit.gpgsign=false','commit','-qm','Welcome'])
  }
  git(folder,['rev-parse','--verify','HEAD'])
  return folder
}

async function start(){
  if(Number(process.versions.node.split('.')[0])<24)throw Error('Node.js 24+ required / Node.js 24 이상을 설치하세요.')
  if(spawnSync('git',['--version']).status!==0)throw Error('Install Git / Git을 설치하세요. https://git-scm.com/downloads')
  ensureRuntime()
  const cwd=await practice(homedir())
  const port=process.env.PORT||'4317'
  const url='http://127.0.0.1:'+port
  const child=spawn(process.execPath,[join(import.meta.dirname,'server.js')],{cwd,env:{...process.env,PORT:port},stdio:['inherit','pipe','inherit']})
  child.stdout.pipe(process.stdout)
  let output=''
  child.stdout.on('data',chunk=>{
    if(output===null)return
    output+=chunk
    if(!output.includes(url))return
    output=null
    console.log('Keep this window open. Stop with Ctrl+C. / 창을 열어 두세요. 종료는 Ctrl+C')
    if(process.argv.includes('--no-open'))return
    void localLink(url).catch(()=>url).then(openBrowser)
  })
  child.on('exit',code=>{
    // Already running: open that server signed in instead of only reporting the conflict.
    if(code&&!process.argv.includes('--no-open'))void localLink(url).then(openBrowser,()=>{})
    if(code)console.error('Check if Anthias is already running. / 이미 실행 중인지 확인하세요.',url)
    process.exitCode=code??0
  })
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)start().catch(e=>{console.error(e.message);process.exitCode=1})
