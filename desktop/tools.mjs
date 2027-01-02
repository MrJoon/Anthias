import {delimiter,join,posix,win32} from 'node:path'
import {homedir,tmpdir} from 'node:os'
import {spawn,spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {fault} from './i18n.mjs'
import {powershell,windowsEnv} from './installer.mjs'

const tools={
  Codex:{label:'Codex',package:'@openai/codex',login:'codex login',guide:'https://developers.openai.com/codex/cli/'},
  Claude:{label:'Claude Code',package:'@anthropic-ai/claude-code',login:'claude auth login',guide:'https://code.claude.com/docs/en/setup'},
  Gemini:{label:'Gemini CLI (agy)',login:'agy login',guide:'https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli'},
  Grok:{label:'Grok CLI',package:'@xai-official/grok',login:'grok login',guide:'https://x.ai/build'}
}
const gitGuide='https://git-scm.com/downloads'
const geminiScripts='https://antigravity.google/cli/'

export const prefix=join(homedir(),'.anthias','tools')

function envValue(env,name){
  if(!env)return ''
  if(Object.hasOwn(env,name))return env[name]||''
  const lower=name.toLowerCase()
  for(const [key,value] of Object.entries(env))if(key.toLowerCase()===lower)return value||''
  return ''
}

// What the install button does for a tool, or null for an unknown one. `source` and `target`
// are shown in the question before it. A plan with only a guide opens the official page.
export function installPlan(name,{platform=process.platform,env=process.env,home=homedir()}={}){
  const windows=platform==='win32',mac=platform==='darwin'
  const local=envValue(env,'LOCALAPPDATA')||win32.join(home,'AppData','Local')
  if(name==='Git'){
    const plan={label:'Git',guide:gitGuide}
    if(windows)return {...plan,source:'winget · Git.Git',
      target:win32.join(envValue(env,'ProgramFiles')||'C:\\Program Files','Git')+' / '+win32.join(local,'Programs','Git'),
      command:'winget',args:['install','--id','Git.Git','-e','--source','winget','--accept-package-agreements','--accept-source-agreements'],
      // Without winget the official page is the next best way, so it opens by itself.
      openGuide:true}
    // macOS shows its own installer, which goes on after this command ends.
    if(mac)return {...plan,source:'Apple · xcode-select --install',target:'/Library/Developer/CommandLineTools',
      command:'/usr/bin/xcode-select',args:['--install'],notice:'setup.finishInstall'}
    return plan
  }
  if(!Object.hasOwn(tools,name))return null
  const {label,guide,package:packageName}=tools[name]
  const plan={label,guide}
  if(packageName)return {...plan,source:'npm · '+packageName,target:prefix,package:packageName}
  if(windows)return {...plan,source:geminiScripts+'install.ps1',target:win32.join(local,'agy','bin'),
    script:geminiScripts+'install.ps1',command:powershell(env),args:['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File']}
  if(mac)return {...plan,source:geminiScripts+'install.sh',target:join(home,'.local','bin'),
    script:geminiScripts+'install.sh',command:'/bin/bash',args:[]}
  return plan
}
// The server reports these in Korean. Setup compares and translates the codes.
const statuses={
  '사용 안 함':'off','한도 소진':'exhausted','로그인 필요':'signIn','로그인 확인 필요':'checkSignIn'
}
export function summarize(providers,git){
  const rows=Object.entries(tools).map(([name,tool])=>{
    const row=providers.find(item=>item.name===name)
    const installed=Boolean(row?.installed)
    const ready=installed&&row.ready===true
    return {name,label:tool.label,installed,ready,canTest:!!row?.canTest,
      status:ready?'ready':installed?statuses[row.status]??'check':'missing'}
  })
  return {rows,git,ready:git&&rows.some(row=>row.ready)}
}

export function toolPath(bin,{platform=process.platform,env=process.env,home=homedir()}={}){
  const windows=platform==='win32'
  const toolsDir=join(home,'.anthias','tools')
  const local=envValue(env,'LOCALAPPDATA')||join(home,'AppData','Local')
  const roaming=envValue(env,'APPDATA')||join(home,'AppData','Roaming')
  const programs=envValue(env,'ProgramFiles')||'C:\\Program Files'
  const entries=windows?[toolsDir,join(home,'.local','bin'),join(local,'agy','bin'),
    join(roaming,'npm'),join(programs,'Git','cmd'),join(local,'Programs','Git','cmd')]
    :[join(toolsDir,'bin'),join(home,'.local','bin'),join(home,'.npm-global','bin'),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin']
  return [...new Set([...entries,bin,...envValue(env,'PATH').split(delimiter)].filter(Boolean))].join(delimiter)
}

const XCODE_ALREADY=/already installed/i
const XCODE_LICENSE=/xcode.+license|license.+xcode|xcodebuild\s+-license/i

export function checkGit({platform=process.platform,env=process.env,spawnSyncImpl=spawnSync,existsSyncImpl=existsSync}={}){
  if(platform==='darwin'){
    const dirs=new Set([...envValue(env,'PATH').split(':'),'/opt/homebrew/bin','/usr/local/bin']
      .map(dir=>dir.replace(/\/+$/,'')).filter(dir=>dir&&dir!=='/usr/bin'))
    for(const dir of dirs){
      const candidate=posix.join(dir,'git')
      if(existsSyncImpl(candidate)&&spawnSyncImpl(candidate,['--version'],{env,timeout:5000,windowsHide:true}).status===0)
        return {installed:true,license:false}
    }
    // Running /usr/bin/git without developer tools opens Apple's install prompt.
    const clt=spawnSyncImpl('/usr/bin/xcode-select',['-p'],{env,encoding:'utf8',timeout:5000,windowsHide:true})
    if(clt.status!==0||!clt.stdout?.trim())return {installed:false,license:false}
    const git=spawnSyncImpl('/usr/bin/git',['--version'],{env,encoding:'utf8',timeout:5000,windowsHide:true})
    if(git.status===0)return {installed:true,license:false}
    return {installed:false,license:XCODE_LICENSE.test(`${git.stdout||''}\n${git.stderr||''}`)}
  }
  return {installed:spawnSyncImpl('git',['--version'],{env,timeout:5000,windowsHide:true}).status===0,license:false}
}
export function hasGit(options){
  return checkGit(options).installed
}

// Turns known recoverable installer failures into an updated state or guidance.
export async function recoverInstall({plan,error,output='',openGuide,recheck}){
  if(plan.command==='/usr/bin/xcode-select'){
    if(XCODE_ALREADY.test(output)){
      const result=await recheck()
      return {...result,notice:result.git?'setup.installed':result.notice||'setup.notFound'}
    }
    if(XCODE_LICENSE.test(output))return {notice:'setup.xcodeLicense'}
  }
  if(plan.openGuide){
    await openGuide(plan.guide)
    return {failed:true,notice:error.key==='error.installStart'?'setup.noWinget':'setup.openedGuide'}
  }
  throw error
}

const maxScript=1024*1024
// The official script runs as it is, so it must stay under /cli/ on its own HTTPS host.
export async function downloadScript(url,{fetchImpl=fetch,signal,limit=maxScript}={}){
  const {host}=new URL(url)
  const stop=AbortSignal.any([AbortSignal.timeout(60_000),...(signal?[signal]:[])])
  let address=url
  try{
    for(let hop=0;hop<=5;hop++){
      const next=new URL(address)
      if(next.protocol!=='https:'||next.host!==host||next.username||next.password||
        !next.pathname.startsWith('/cli/')||/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)|%2f|%5c/i.test(next.pathname))
        throw fault('error.script')
      const response=await fetchImpl(address,{redirect:'manual',signal:stop})
      if(response.ok&&response.body){
        const chunks=[]
        let size=0
        for await(const chunk of response.body){
          size+=chunk.length
          if(size>limit)throw fault('error.script')
          chunks.push(chunk)
        }
        const script=Buffer.concat(chunks)
        // A web page in its place, such as a sign-in page of a public network, is not a script.
        if(!size||/^\s*<(?:!doctype|html)/i.test(script.toString('latin1',0,200)))throw fault('error.script')
        return script
      }
      await response.body?.cancel()
      const location=response.headers.get('location')
      if(![301,302,303,307,308].includes(response.status)||!location)throw fault('error.download')
      address=new URL(location,address).href
    }
    throw fault('error.script')
  }catch(error){
    throw error.key?error:fault('error.download')
  }
}

function groupAlive(pgid,send){
  try{
    send(-pgid,0)
    return true
  }catch(error){
    return error?.code==='EPERM'
  }
}

// Stops an installer together with everything it started.
export async function killTree(child,platform,{send=process.kill.bind(process),spawnImpl=spawn,wait=delay,graceMs=2000,pollMs=100}={}){
  if(!child.pid)return
  if(platform==='win32'){
    spawnImpl('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true}).once('error',()=>child.kill())
    return
  }
  const signal=name=>{try{send(-child.pid,name)}catch{}}
  signal('SIGTERM')
  const deadline=Date.now()+graceMs
  while(groupAlive(child.pid,send)){
    const remaining=deadline-Date.now()
    if(remaining<=0){
      signal('SIGKILL')
      return
    }
    await wait(Math.min(pollMs,remaining))
  }
}

// Runs a plan to its end. Arguments are always a list, never a command line for a shell.
export async function install(plan,{npm,log=()=>{},signal,platform=process.platform,spawnImpl=spawn,fetchImpl=fetch,kill=killTree}={}){
  let folder,killing
  try{
    let {command,args}=plan,cwd=homedir(),env=process.env
    if(plan.package){
      mkdirSync(prefix,{recursive:true,mode:0o700})
      cwd=prefix
      command=process.execPath
      args=[npm,'install','--global','--prefix',prefix,'--no-audit','--no-fund','--loglevel=notice',plan.package]
      env={...env,ELECTRON_RUN_AS_NODE:'1'}
    }else if(plan.script){
      const script=await downloadScript(plan.script,{fetchImpl,signal})
      folder=mkdtempSync(join(tmpdir(),'anthias-install-'))
      const file=join(folder,plan.script.split('/').at(-1))
      writeFileSync(file,script,{mode:0o600,flag:'wx'})
      args=[...args,file]
      if(platform==='win32')env=windowsEnv(env,{})
    }
    if(signal?.aborted)throw fault('error.install')
    await new Promise((resolve,reject)=>{
      const child=spawnImpl(command,args,{cwd,env,windowsHide:true,detached:platform!=='win32',stdio:['ignore','pipe','pipe']})
      const stop=()=>{killing=Promise.resolve(kill(child,platform))}
      signal?.addEventListener('abort',stop,{once:true})
      const done=fn=>value=>{
        signal?.removeEventListener('abort',stop)
        fn(value)
      }
      for(const stream of [child.stdout,child.stderr])stream?.setEncoding('utf8').on('data',log)
      child.once('error',done(()=>reject(fault('error.installStart'))))
      child.once('close',done(code=>code===0?resolve():reject(fault('error.install'))))
    })
  }finally{
    if(killing)await killing.catch(()=>{})
    // A file that is still in use goes with the system's own cleanup of temporary files.
    if(folder)try{rmSync(folder,{recursive:true,force:true,maxRetries:3})}catch{}
  }
}

const windowsEntries={codex:'@openai/codex/bin/codex.js',claude:'@anthropic-ai/claude-code/cli.js'}
const windowsPackages={codex:'@openai/codex',claude:'@anthropic-ai/claude-code',grok:'@xai-official/grok'}

function packageBin(folder,cmd,read){
  try{
    const {bin}=JSON.parse(read(win32.join(folder,'package.json'),'utf8'))
    const file=win32.join(folder,typeof bin==='string'?bin:bin[cmd])
    return file.startsWith(folder+'\\')?file:null
  }catch{return null}
}

function findWindowsNode(path,exists,execPath){
  for(const segment of (path||'').split(';')){
    const dir=segment.trim().replace(/^"|"$/g,'')
    if(!win32.isAbsolute(dir))continue
    const node=win32.join(dir,'node.exe')
    if(exists(node))return {bin:node,electron:false}
  }
  return {bin:execPath,electron:true}
}

function resolveWindowsLogin(command,path,{exists=existsSync,read=readFileSync,execPath=process.execPath}={}){
  const [cmd,...args]=command.split(' ')
  const entry=windowsEntries[cmd]
  for(const segment of (path||'').split(';')){
    const dir=segment.trim().replace(/^"|"$/g,'')
    if(!win32.isAbsolute(dir))continue
    const exe=win32.join(dir,cmd+'.exe')
    if(exists(exe))return {bin:exe,args,electron:false}
    if((entry||windowsPackages[cmd])&&exists(win32.join(dir,cmd+'.cmd'))){
      const script=entry&&win32.join(dir,'node_modules',entry)
      if(script&&exists(script))return {...findWindowsNode(path,exists,execPath),script,args}
      const file=windowsPackages[cmd]&&packageBin(win32.join(dir,'node_modules',windowsPackages[cmd]),cmd,read)
      if(file&&exists(file))return /\.exe$/i.test(file)
        ?{bin:file,args,electron:false}
        :{...findWindowsNode(path,exists,execPath),script:file,args}
    }
  }
  return null
}

export function login(name,{platform=process.platform,env=process.env,spawnImpl=spawn,existsSyncImpl=existsSync,readFileSyncImpl=readFileSync,execPath=process.execPath,versions=process.versions}={}){
  if(!Object.hasOwn(tools,name))throw fault('error.unsupported')
  const command=tools[name].login
  const quote=value=>"'"+value.replaceAll("'", "'\\''")+"'"
  const path=envValue(env,'PATH')
  const script='export PATH='+quote(path)+'; '+command
  // `start` takes its first word as the program unless it is a quoted title, and Node would drop the quotes.
  const windows=platform==='win32'
  let program,args,spawnEnv=env
  if(windows){
    const resolved=resolveWindowsLogin(command,path,{exists:existsSyncImpl,read:readFileSyncImpl,execPath})
    if(resolved){
      const nextEnv={...env}
      delete nextEnv.ANTHIAS_LOGIN_BIN
      delete nextEnv.ANTHIAS_LOGIN_SCRIPT
      nextEnv.ANTHIAS_LOGIN_BIN=resolved.bin
      if(resolved.script)nextEnv.ANTHIAS_LOGIN_SCRIPT=resolved.script
      if(resolved.electron&&versions?.electron)nextEnv.ELECTRON_RUN_AS_NODE='1'
      spawnEnv=nextEnv
      // Paths travel in environment variables and expand after cmd parses operators, so &, (), spaces and non-ASCII stay intact.
      const inner=resolved.script
        ?'"!ANTHIAS_LOGIN_BIN!" "!ANTHIAS_LOGIN_SCRIPT!" '+resolved.args.join(' ')
        :'"!ANTHIAS_LOGIN_BIN!" '+resolved.args.join(' ')
      program='cmd.exe'
      args=['/d /c start "Anthias" cmd.exe /d /v:on /k "'+inner+'"']
    }else{
      program='cmd.exe'
      args=['/d /c start "Anthias" cmd.exe /d /k '+command]
    }
  }else{
    program='/usr/bin/osascript'
    args=['-e','tell application "Terminal" to activate','-e','tell application "Terminal" to do script '+JSON.stringify(script)]
  }
  return new Promise((resolve,reject)=>{
    const child=spawnImpl(program,args,{cwd:homedir(),env:spawnEnv,stdio:'ignore',windowsHide:true,windowsVerbatimArguments:windows})
    child.once('error',reject)
    child.once('exit',code=>code===0?resolve():reject(fault('error.terminal')))
  })
}
