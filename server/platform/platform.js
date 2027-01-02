import {execFile} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {win32} from 'node:path'

export function cliEnv(source=process.env,versions=process.versions,platform=process.platform){
  const env=Object.fromEntries(['HOME','PATH','LANG','USER','TMPDIR','SHELL',...(platform==='win32'?['USERPROFILE','APPDATA','LOCALAPPDATA','SystemRoot','TEMP','TMP','ComSpec','PATHEXT','USERNAME']:[])].map(k => [k,source[k]]))
  // Windows npm shims are executed directly with process.execPath by platform.js.
  if(source.ANTHIAS_DESKTOP==='1'||versions?.electron)env.ELECTRON_RUN_AS_NODE='1'
  return env
}

const packages={codex:'@openai/codex',claude:'@anthropic-ai/claude-code',grok:'@xai-official/grok'}
// The program an installed npm package names for a command, or null. Newer packages ship an .exe there.
function packageBin(folder,cmd,read){
  try{
    const {bin}=JSON.parse(read(win32.join(folder,'package.json'),'utf8'))
    const file=win32.join(folder,typeof bin==='string'?bin:bin[cmd])
    return file.startsWith(folder+'\\')?file:null
  }catch{return null}
}

// Run known npm entry points directly. Never interpolate prompts into cmd.exe.
export function command(cmd,args,platform=process.platform,path=process.env.PATH,exists=existsSync,read=readFileSync){
  if(platform!=='win32'||!['codex','claude','grok','agy','npm','stitch'].includes(cmd))return [cmd,args]
  const entry={stitch:'@google/stitch/dist/stitch.js',codex:'@openai/codex/bin/codex.js',claude:'@anthropic-ai/claude-code/cli.js',npm:'npm/bin/npm-cli.js'}[cmd]
  for(const segment of (path||'').split(';')){
    const dir=segment.trim().replace(/^"|"$/g,'')
    if(!win32.isAbsolute(dir))continue
    const exe=win32.join(dir,cmd+'.exe')
    if(exists(exe))return [exe,args]
    if((entry||packages[cmd])&&exists(win32.join(dir,cmd+'.cmd'))){
      const script=entry&&win32.join(dir,'node_modules',entry)
      if(script&&exists(script))return [process.execPath,[script,...args]]
      const file=packages[cmd]&&packageBin(win32.join(dir,'node_modules',packages[cmd]),cmd,read)
      if(file&&exists(file))return /\.exe$/i.test(file)?[file,args]:[process.execPath,[file,...args]]
    }
  }
  return [cmd,args]
}

// The full command line of a running process, or '' when it is gone or cannot be read here.
export function processCommand(pid,{platform=process.platform,exec=execFile}={}){
  if(!Number.isInteger(pid)||pid<1)return Promise.resolve('')
  const [cmd,args]=platform==='win32'
    ?['powershell.exe',['-NoProfile','-NonInteractive','-Command',`(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`]]
    :['ps',['-ww','-o','args=','-p',String(pid)]]
  return new Promise(resolve=>{
    try{exec(cmd,args,{encoding:'utf8',timeout:5000,windowsHide:true},(error,out)=>resolve(error?'':out.trim()))}
    catch{resolve('')}
  })
}
