import {delimiter,join} from 'node:path'
import {homedir} from 'node:os'
import {spawn,spawnSync} from 'node:child_process'
import {mkdirSync} from 'node:fs'
import {fault} from './i18n.mjs'

const tools={
  Codex:{label:'Codex',package:'@openai/codex',login:'codex login',guide:'https://developers.openai.com/codex/cli/'},
  Claude:{label:'Claude Code',package:'@anthropic-ai/claude-code',login:'claude auth login',guide:'https://code.claude.com/docs/en/setup'},
  Gemini:{label:'Gemini CLI (agy)',login:'agy login',guide:'https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli'},
  Grok:{label:'Grok CLI',login:'grok login',guide:'https://x.ai/build'}
}

export function installPlan(name,guide){
  const tool=Object.hasOwn(tools,name)?tools[name]:null
  if(tool?.package)return {package:tool.package}
  return {guide:tool?.guide||guide}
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
      status:ready?'ready':installed?statuses[row.status]??'check':'missing',
      manual:!tool.package}
  })
  return {rows,git,ready:git&&rows.some(row=>row.ready)}
}

export const prefix=join(homedir(),'.anthias','tools')
export function toolPath(bin){
  const home=homedir()
  const windows=process.platform==='win32'
  const entries=windows?[prefix,join(home,'.local','bin'),join(home,'AppData','Local','agy','bin'),
    join(home,'AppData','Roaming','npm'),join(process.env.ProgramFiles||'C:\\Program Files','Git','cmd')]
    :[join(prefix,'bin'),join(home,'.local','bin'),join(home,'.npm-global','bin'),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin']
  return [...new Set([...entries,bin,...(process.env.PATH||'').split(delimiter)].filter(Boolean))].join(delimiter)
}
export function hasGit(){
  return spawnSync('git',['--version'],{timeout:5000,windowsHide:true}).status===0
}

export function install(packageName,npm,log){
  mkdirSync(prefix,{recursive:true,mode:0o700})
  const args=[npm,'install','--global','--prefix',prefix,'--no-audit','--no-fund','--loglevel=notice',packageName]
  const child=spawn(process.execPath,args,{
    windowsHide:true,cwd:prefix,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},
    stdio:['ignore','pipe','pipe']
  })
  for(const stream of [child.stdout,child.stderr])stream.setEncoding('utf8').on('data',log)
  return child
}

export function login(name){
  if(!Object.hasOwn(tools,name))throw fault('error.unsupported')
  const command=tools[name].login
  const quote=value=>"'"+value.replaceAll("'", "'\\''")+"'"
  const script='export PATH='+quote(process.env.PATH)+'; '+command
  const [program,args]=process.platform==='win32'
    ?['cmd.exe',['/d','/c','start','Anthias','cmd.exe','/d','/k',command]]
    :['/usr/bin/osascript',['-e','tell application "Terminal" to activate','-e','tell application "Terminal" to do script '+JSON.stringify(script)]]
  return new Promise((resolve,reject)=>{
    const child=spawn(program,args,{cwd:homedir(),stdio:'ignore',windowsHide:true})
    child.once('error',reject)
    child.once('exit',code=>code===0?resolve():reject(fault('error.terminal')))
  })
}
