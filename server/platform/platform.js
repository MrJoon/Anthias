import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {win32} from 'node:path'

export function cliEnv(){
  const env=Object.fromEntries(['HOME','PATH','LANG','USER','TMPDIR','SHELL',...(process.platform==='win32'?['USERPROFILE','APPDATA','LOCALAPPDATA','SystemRoot','TEMP','TMP','ComSpec','PATHEXT','USERNAME']:[])].map(k => [k,process.env[k]]))
  // Windows npm shims are executed directly with process.execPath by platform.js.
  if(process.env.ANTHIAS_DESKTOP==='1')env.ELECTRON_RUN_AS_NODE='1'
  return env
}

// Run known npm entry points directly. Never interpolate prompts into cmd.exe.
export function command(cmd,args,platform=process.platform,path=process.env.PATH,exists=existsSync){
  if(platform!=='win32'||!['codex','claude','grok','agy','npm','stitch'].includes(cmd))return [cmd,args]
  const entry={stitch:'@google/stitch/dist/stitch.js',codex:'@openai/codex/bin/codex.js',claude:'@anthropic-ai/claude-code/cli.js',npm:'npm/bin/npm-cli.js'}[cmd]
  for(const segment of (path||'').split(';')){
    const dir=segment.trim().replace(/^"|"$/g,'')
    if(!win32.isAbsolute(dir))continue
    const exe=win32.join(dir,cmd+'.exe')
    if(exists(exe))return [exe,args]
    if(entry&&exists(win32.join(dir,cmd+'.cmd'))){
      const script=win32.join(dir,'node_modules',entry)
      if(exists(script))return [process.execPath,[script,...args]]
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
