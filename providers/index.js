import Codex from './codex.js'
import Claude from './claude.js'
import Grok from './grok.js'
import Gemini from './gemini.js'

export const adapters=Object.freeze({Codex,Claude,Grok,Gemini})
export function invocation(name,options={}){
  if(!Object.hasOwn(adapters,name))throw Error('알 수 없는 CLI')
  const adapter=adapters[name]
  return [adapter.cmd,...adapter.args(Boolean(options.chat||options.explain))]
}
export const agents=Object.fromEntries(Object.keys(adapters).map(name=>[name,invocation(name)]))

export function policy(input={}){
  const {auto=true,fallback=true,crossReview=false,strategy='balanced',weights={}}=input
  if(![auto,fallback,crossReview].every(v=>typeof v==='boolean')||
    !['balanced','quality','economy','quota','custom'].includes(strategy)||
    !weights||typeof weights!=='object'||Array.isArray(weights)||
    Object.entries(weights).some(([name,n])=>!Object.hasOwn(agents,name)||!Number.isInteger(n)||n<1||n>5))
    throw Error('배정 설정 오류')
  const result={auto,fallback,crossReview,strategy,weights}
  for(const field of ['excluded','remoteExcluded','queueExcluded']){
    const names=input[field]===undefined?[]:input[field]
    if(!Array.isArray(names)||names.some(name=>typeof name!=='string'||!Object.hasOwn(agents,name)))throw Error('배정 설정 오류')
    result[field]=[...new Set(names)]
  }
  return result
}

// Scope restrictions apply even to manual selections, resumed jobs and retries.
export function candidates(available,rules,scope={},automatic=true){
  if(automatic&&!rules.auto)return []
  return available.filter(name=>
    (!automatic||!rules.excluded.includes(name))&&
    (!scope.remote||!rules.remoteExcluded.includes(name))&&
    (scope.when===undefined||!rules.queueExcluded.includes(name)))
}

// Re-ranking after a local verification failure must not silently switch AI
// when automatic handoff is disabled. A reviewer is not the developer.
export function followProvider(job,ranked){
  if(Object.hasOwn(agents,job.mode))return job.mode
  if(job.fallback!==false)return ranked[0]?.name
  const author=job.steps.findLast(step=>step.role==='개발'&&step.status==='완료')?.name||job.selection
  return ranked.find(row=>row.name===author)?.name
}
