import {delimiter,join,win32} from 'node:path'
import {homedir,tmpdir} from 'node:os'
import {spawn,spawnSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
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

// What the install button does for a tool, or null for an unknown one. `source` and `target`
// are shown in the question before it. A plan with only a guide opens the official page.
export function installPlan(name,{platform=process.platform,env=process.env,home=homedir()}={}){
  const windows=platform==='win32',mac=platform==='darwin'
  const local=env.LOCALAPPDATA||win32.join(home,'AppData','Local')
  if(name==='Git'){
    const plan={label:'Git',guide:gitGuide}
    if(windows)return {...plan,source:'winget · Git.Git',
      target:win32.join(env.ProgramFiles||'C:\\Program Files','Git')+' / '+win32.join(local,'Programs','Git'),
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
    script:geminiScripts+'install.ps1',command:powershell(env),args:['-NoProfile','-ExecutionPolicy','Bypass','-File']}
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
  const entries=windows?[prefix,join(home,'.local','bin'),join(home,'AppData','Local','agy','bin'),
    join(home,'AppData','Roaming','npm'),join(env.ProgramFiles||'C:\\Program Files','Git','cmd'),
    join(env.LOCALAPPDATA||join(home,'AppData','Local'),'Programs','Git','cmd')]
    :[join(prefix,'bin'),join(home,'.local','bin'),join(home,'.npm-global','bin'),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin']
  return [...new Set([...entries,bin,...(env.PATH||'').split(delimiter)].filter(Boolean))].join(delimiter)
}
export function hasGit(){
  return spawnSync('git',['--version'],{timeout:5000,windowsHide:true}).status===0
}

const maxScript=1024*1024
// The official script runs as it is, so it must come from its own HTTPS host without leaving it.
export async function downloadScript(url,{fetchImpl=fetch,signal,limit=maxScript}={}){
  const {host}=new URL(url)
  const stop=AbortSignal.any([AbortSignal.timeout(60_000),...(signal?[signal]:[])])
  let address=url
  try{
    for(let hop=0;hop<=5;hop++){
      const next=new URL(address)
      if(next.protocol!=='https:'||next.host!==host||next.username||next.password)throw fault('error.script')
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

// Stops an installer together with everything it started.
function killTree(child,platform){
  if(!child.pid)return
  if(platform==='win32'){
    spawn('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true}).once('error',()=>child.kill())
    return
  }
  const signal=name=>{try{process.kill(-child.pid,name)}catch{}}
  signal('SIGTERM')
  setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)signal('SIGKILL')},2000).unref()
}

// Runs a plan to its end. Arguments are always a list, never a command line for a shell.
export async function install(plan,{npm,log=()=>{},signal,platform=process.platform,spawnImpl=spawn,fetchImpl=fetch,kill=killTree}={}){
  let folder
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
      const stop=()=>kill(child,platform)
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
    // A file that is still in use goes with the system's own cleanup of temporary files.
    if(folder)try{rmSync(folder,{recursive:true,force:true,maxRetries:3})}catch{}
  }
}

export function login(name,{platform=process.platform,spawnImpl=spawn}={}){
  if(!Object.hasOwn(tools,name))throw fault('error.unsupported')
  const command=tools[name].login
  const quote=value=>"'"+value.replaceAll("'", "'\\''")+"'"
  const script='export PATH='+quote(process.env.PATH)+'; '+command
  // `start` takes its first word as the program unless it is a quoted title, and Node would drop the quotes.
  const windows=platform==='win32'
  const [program,args]=windows
    ?['cmd.exe',['/d /c start "Anthias" cmd.exe /d /k '+command]]
    :['/usr/bin/osascript',['-e','tell application "Terminal" to activate','-e','tell application "Terminal" to do script '+JSON.stringify(script)]]
  return new Promise((resolve,reject)=>{
    const child=spawnImpl(program,args,{cwd:homedir(),stdio:'ignore',windowsHide:true,windowsVerbatimArguments:windows})
    child.once('error',reject)
    child.once('exit',code=>code===0?resolve():reject(fault('error.terminal')))
  })
}
