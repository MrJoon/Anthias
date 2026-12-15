import {existsSync} from 'node:fs'
import {win32} from 'node:path'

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
