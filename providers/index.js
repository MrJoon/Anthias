export const agents = {
  Codex: ['codex', 'exec', '--ephemeral', '--sandbox', 'workspace-write'],
  Claude: ['claude', '--no-session-persistence', '--permission-mode', 'acceptEdits', '--tools', 'Read,Edit,Write,Glob,Grep', '-p'],
  Grok: ['grok','--no-auto-update','--output-format','plain','-p'],
  Gemini: ['agy', '--sandbox', '--mode', 'accept-edits', '--print-timeout', '600s', '-p']
}

export function invocation(name,options={}){
  const [cmd,...args]=agents[name]
  if(name==='Grok'&&!options.chat&&!options.explain){
    args.unshift('--allow','Edit(./**)','--allow','Write(./**)')
  }
  if(options.chat||options.explain){
    if(name==='Codex')args[args.indexOf('workspace-write')]='read-only'
    if(name==='Gemini')args[args.indexOf('accept-edits')]='plan'
    if(name==='Claude')args[args.indexOf('Read,Edit,Write,Glob,Grep')]='Read,Glob,Grep'
  }
  return [cmd,...args]
}

export function policy(input={}){
  const {auto=true,fallback=true,excluded=[]}=input
  if(typeof auto!=='boolean'||typeof fallback!=='boolean'||!Array.isArray(excluded)||excluded.some(n=>!Object.hasOwn(agents,n)))throw Error('배정 설정 오류')
  return {auto,fallback,excluded:[...new Set(excluded)]}
}
