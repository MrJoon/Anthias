import Codex from './codex.js'
import Claude from './claude.js'
import Grok from './grok.js'
import Gemini from './gemini.js'
import {fixRequest} from '../public/planner.js'

export const adapters=Object.freeze({Codex,Claude,Grok,Gemini})
export function invocation(name,options={}){
  if(!Object.hasOwn(adapters,name))throw Error('알 수 없는 CLI')
  const adapter=adapters[name]
  return [adapter.cmd,...adapter.args(Boolean(options.chat||options.explain),options),...(options.outsideRepo&&adapter.outsideRepoArgs||[])]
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

const lastEditor=(steps,roles)=>steps.findLast(step=>roles.includes(step.role)&&step.status==='완료')?.name

export function continuationExclusion(job,parent,ranked){
  if(!job.continueFrom||job.resolve||Object.hasOwn(agents,job.mode)||!fixRequest(job.prompt))return
  const previous=lastEditor(parent?.steps||[],['개발','수정'])
  if(ranked.some(row=>row.name!==previous))return previous
}

// Both repair loops share the assignee recorded when an automatic repair switched providers.
// A repair inside one lane of a split task says nothing about who repairs the merged result.
export const repairOwner=job=>job.steps.findLast(step=>step.handoff?.repair&&step.lane==null)?.name

function repairSummary(validation,testsFailed,unmet,report){
  const output=testsFailed&&validation.tests.output?.trim()
  const sections=[
    [output?'실패한 테스트 출력':'검증 요약',output||validation?.summary,Boolean(output)],
    ['검토 미충족 사유',unmet.map(v=>v.reason).filter(Boolean).join('\n'),false],
    ['이전 담당자의 마지막 보고',report,true]
  ].filter(([,body])=>typeof body==='string'&&body.trim())
  if(!sections.length)return
  const labelLength=sections.reduce((length,[label])=>length+label.length+1,0)
  const budget=Math.floor((1200-labelLength-(sections.length-1)*2)/sections.length)
  return sections.map(([label,body,tail])=>label+'\n'+(tail?body.trim().slice(-budget):body.trim().slice(0,budget))).join('\n\n')
}

export function repairAssignment(job,ranked,permitted,{review=false,pass=0,verdicts=[],initialValidation=job.validation}={}){
  const owner=repairOwner(job)
  if(owner)return permitted(owner)?{name:owner}:undefined
  const author=lastEditor(job.steps,review?['개발']:['개발','수정'])||followProvider(job,ranked)
  const unmet=verdicts.filter(v=>v.status==='미충족')
  const initialTests=initialValidation?.tests
  const syntaxOnly=initialValidation?.syntaxOk===false&&(!initialTests?.ran||initialTests.ok===true)&&!unmet.length
  // After a review the author fixes the named findings once; a second round goes to another AI.
  // A syntax-only failure is the author's to fix once as well; failing tests go elsewhere at once.
  const canSwitch=job.fallback!==false&&pass===(review||syntaxOnly?1:0)
  const other=author&&canSwitch&&ranked.find(row=>row.name!==author&&permitted(row.name))
  if(other){
    const testsFailed=job.validation?.tests?.ran&&!job.validation.tests.ok
    const reason=review?'재검토 후 미충족':testsFailed?'테스트 실패':'자동 검증 실패'
    const report=job.steps.findLast(step=>step.name===author&&step.status==='완료'&&['개발','수정'].includes(step.role)&&step.text?.trim())?.text
    const summary=repairSummary(job.validation,testsFailed,unmet,report)
    return {name:other.name,handoff:{from:author,reason,repair:true,...(summary&&{summary})}}
  }
  if(author&&permitted(author))return {name:author}
}
