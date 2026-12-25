import {openPrompt} from './verify.js'
import {validationBrief} from './review-validation.js'
import {run,invoke,REVIEW_LIMIT,stepLog} from './runner.js'
import {git,branch,combine,holdReport,assertSafeConfig,reviewDiff} from './workspace.js'
import {classify} from './public/routing.js'
import {authorsOf,reviewRequest,plan,needsReview,autoReview,fileScope} from './public/planner.js'

const PLAN_PROMPT=`도구와 파일을 사용하지 마세요. 다음 요청을 2~5개의 작업 DAG로 나눌 수 있으면 JSON 배열만 반환하세요.
형식: [{"title":"짧은 제목","prompt":"구체적 지시 및 담당 파일","dependsOn":[0]}]
- dependsOn은 선행 작업의 0-based 인덱스 배열이며 독립 작업은 []입니다.
- 같은 단계에서 병렬 실행되는 작업은 서로 다른 파일을 수정해야 합니다.
- 공통 분석은 한 번만 수행하고 필요한 작업들이 해당 분석에 의존하게 하세요.
- 나눌 수 없으면 []만 반환하세요.\n`

const DOMAIN_PATTERNS=[
  /백엔드|서버|엔드포인트|라우트|미들웨어|데이터베이스|스키마|\b(?:api|db|backend|server|endpoint|database|schema)\b/i,
  /프론트|화면|레이아웃|컴포넌트|스타일|\b(?:ui|ux|css|frontend|component|page)\b/i,
  /인증|권한|보안|세션|\b(?:oauth|jwt|auth|security)\b/i,
  /마이그레이션|아키텍처|설계|리팩터링|분리|모듈화|\b(?:migration|architecture|refactor)\b/i,
  /문서|설정|배포|파이프라인|\b(?:readme|ci|config)\b/i
]
// "먼저" that describes order in data ("먼저 와야 하는 노드") is not a request to work in steps.
// A bare "이후" also means "after" inside a spec ("+ 이후는 무시"), so only sequencing phrases count.
const PHASE_CUE_RE=/먼저(?!\s*(?:와야|와서|오는|오도록|오게|온\s|나와|나오|놓|위치|등장))|그\s*다음|(?:그|이|완료|끝난|마친)\s*(?:이후|후에)|한\s*(?:이후|후에)|단계별|1단계|2단계|차례로|순차적으로|and then|after that|step by step|then\s+(?:add|update|write|run|test|integrate)/i
const ACTION_VERB_RE=/구현|작성|추가|수정|연동|검증|테스트|분리|적용|리팩터링|생성|개선|설계|통합|\b(?:implement|add|update|write|build|refactor|integrate|test|design|migrate)\b/gi
const TRIVIAL_EDIT_RE=/^(?:단일\s*파일\s*)?(?:오타|문구|번역|요약|색상|주석|typo|copy|color).{0,24}$/i

// Steps that never consumed a provider call (rate limit, deferred, failed with no usage)
// must not trip the fail-closed missing-usage check, or fallback after a limit is aborted.
// A call cut off by a restart never reported usage either; it must not block the one automatic resume.
const nonConsuming=s=>s.status==='한도 도달'||s.status==='보류'||(['실패','중단'].includes(s.status)&&!s.usage)
const num=v=>Number.isFinite(v)?v:0
export function over(job){
  const used=job.steps.slice(job.budgetStart||0).filter(s=>s.status!=='실행 중'&&s.status!=='인증 필요')
  const billed=used.filter(s=>!nonConsuming(s))
  return Boolean(
    (job.tokens && (billed.some(s=>!s.usage||!Number.isFinite(s.usage.input)||!Number.isFinite(s.usage.output))||used.reduce((n,s)=>n+num(s.usage?.input)+num(s.usage?.output),0)>=job.tokens)) ||
    (job.usd && (billed.some(s=>!Number.isFinite(s.usage?.usd))||used.reduce((n,s)=>n+num(s.usage?.usd),0)>=job.usd))
  )
}

export function shouldPlan(job){
  const prompt=(job.prompt||'').trim()
  if(job.mode==='Parallel')return 'parallel'
  if(job.mode!=='Auto')return false
  // "동시에" alone also describes the data ("nodes that can sit side by side"); ask for parallel work only
  // when it is tied to doing the work.
  if(/병렬|동시에\s*(?:진행|작업|처리|실행|개발|수정|구현|맡|나눠|돌려)|in parallel/i.test(prompt))return 'parallel'
  if(prompt.length>=400)return 'complex'
  const bullets=(prompt.match(/^\s*(?:[-*•]|\d+[.)])\s+\S/gm)||[]).length
  if(bullets>=2)return 'complex'
  if(!prompt||TRIVIAL_EDIT_RE.test(prompt))return false
  const {count,domainPrompt}=fileScope(prompt)
  if(count>=2)return 'complex'
  const hasPhaseCue=PHASE_CUE_RE.test(prompt)
  const singleFileWithoutSteps=count===1&&bullets===0&&!hasPhaseCue
  if(prompt.length>=220&&!singleFileWithoutSteps)return 'complex'
  const domainHits=DOMAIN_PATTERNS.reduce((n,re)=>n+(re.test(domainPrompt)?1:0),0)
  const verbs=new Set((prompt.match(ACTION_VERB_RE)||[]).map(v=>v.toLowerCase()))
  if(domainHits>=2&&(verbs.size>=1||prompt.length>=18))return 'complex'
  if(hasPhaseCue&&verbs.size>=2)return 'complex'
  return false
}

export function parsePlan(text){
  let raw
  try{
    const clean=String(text||'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim()
    raw=JSON.parse(clean)
  }catch{return {ok:false,reason:'invalid'}}
  if(!Array.isArray(raw)||raw.length<2||raw.length>5)return {ok:false,reason:'invalid'}
  const instructions=raw.map(t=>typeof t==='string'?t:t?.prompt??t?.title)
  if(instructions.every(t=>typeof t==='string')&&new Set(instructions.map(t=>t.trim())).size!==raw.length){
    return {ok:false,reason:'duplicate'}
  }
  if(raw.length===2&&raw.every(t=>typeof t==='string'&&t.trim()&&t.length<=2000)){
    return {ok:true,tasks:raw.map((p,i)=>({title:`작업 ${i+1}`,prompt:p.trim(),dependsOn:[]}))}
  }
  const tasks=[]
  for(let i=0;i<raw.length;i++){
    const item=raw[i]
    if(!item||typeof item!=='object'||Array.isArray(item))return {ok:false,reason:'invalid'}
    const title=typeof item.title==='string'?item.title.trim():''
    const prompt=item.prompt===undefined?title:(typeof item.prompt==='string'?item.prompt.trim():'')
    if(!title||title.length>200||!prompt||prompt.length>2000)return {ok:false,reason:'invalid'}
    const rawDeps=item.dependsOn===undefined?[]:item.dependsOn
    if(!Array.isArray(rawDeps)||rawDeps.length>20)return {ok:false,reason:'invalid'}
    const deps=[]
    for(const d of rawDeps){
      if(!Number.isInteger(d)||d<0||d>=raw.length)return {ok:false,reason:'invalid'}
      if(d===i)return {ok:false,reason:'cycle'}
      if(!deps.includes(d))deps.push(d)
    }
    tasks.push({title,prompt,dependsOn:deps})
  }
  const indeg=tasks.map(t=>t.dependsOn.length)
  const adj=tasks.map(()=>[])
  for(let i=0;i<tasks.length;i++)for(const d of tasks[i].dependsOn)adj[d].push(i)
  const queue=[]
  for(let i=0;i<indeg.length;i++)if(indeg[i]===0)queue.push(i)
  let visited=0
  while(queue.length){
    const u=queue.shift()
    visited++
    for(const v of adj[u])if(--indeg[v]===0)queue.push(v)
  }
  if(visited!==tasks.length)return {ok:false,reason:'cycle'}
  return {ok:true,tasks}
}

export function buildWaves(tasks,limit){
  const cap=Math.max(1,limit||1)
  const done=new Set()
  const waves=[]
  while(done.size<tasks.length){
    const ready=[]
    for(let i=0;i<tasks.length;i++){
      if(!done.has(i)&&tasks[i].dependsOn.every(d=>done.has(d)))ready.push(i)
    }
    if(!ready.length)throw Error('순환 의존성이 감지되었습니다.')
    const wave=ready.slice(0,cap)
    waves.push(wave)
    for(const i of wave)done.add(i)
  }
  return waves
}

export function selectAgentCount(tasks,poolSize,job={}){
  const cap=Math.max(1,Number(poolSize)||1)
  if(!Array.isArray(tasks)||tasks.length===0)return 1
  const naturalWaves=buildWaves(tasks,tasks.length)
  const maxWidth=Math.max(1,...naturalWaves.map(w=>w.length))
  const upper=Math.min(cap,maxWidth)
  if(upper<=1)return 1
  if(job.mode==='Parallel')return upper
  if((job.tokens>0&&job.tokens<=1500)||(job.usd>0&&job.usd<=0.01))return 1
  // Lean used to store low on the job. Keep its concurrency cap with automatic effort.
  if(job.effort==='low'||job.depth==='lean'&&job.effort==='auto')return Math.min(2,upper)
  if((job.tokens>0&&job.tokens<=4000)||(job.usd>0&&job.usd<=0.05))return Math.min(2,upper)
  const totalChars=tasks.reduce((sum,t)=>sum+String(t.prompt||'').length,0)
  if(tasks.length<=2&&totalChars<120)return Math.min(2,upper)
  return upper
}

export function assignWave(ranked,pool){
  if(!ranked?.length)return []
  if(ranked.length===1){
    const names=ranked[0].map(r=>r.name)
    return [names.length?names:pool]
  }
  // A wave must compare the same objective as the individual task.
  // When units differ, maximize the number of first choices, then base fit.
  const mixed=new Set(ranked.flat().map(r=>r.unit)).size>1
  let best=null,bestScore=-Infinity,bestPriority=-Infinity,minDeferred=Infinity
  const used=new Set(),pick=Array(ranked.length)
  function dfs(i,score,priority,deferred){
    if(i===ranked.length){
      if(deferred<minDeferred||deferred===minDeferred&&(priority>bestPriority||priority===bestPriority&&score>bestScore)){
        minDeferred=deferred
        bestPriority=priority;bestScore=score;best=pick.slice()
      }
      return
    }
    for(const row of ranked[i]){
      if(used.has(row.name))continue
      used.add(row.name)
      pick[i]=row.name
      dfs(i+1,score+(row.score??0),priority+(mixed?Number(row===ranked[i][0]):row.priority??0),deferred+Number(!!row.deferred))
      used.delete(row.name)
    }
  }
  dfs(0,0,0,0)
  if(!best)return null
  return ranked.map((rows,i)=>{
    const names=rows.map(r=>r.name)
    const chosen=best[i]
    return [chosen,...names.filter(n=>n!==chosen)]
  })
}

function snapshot(dir,parent){
  if(!/^[0-9a-f]{40,64}$/i.test(String(parent||'')))throw Error('유효하지 않은 기준 커밋입니다.')
  assertSafeConfig(dir)
  git(dir,['add','-A','--','.'])
  const tree=git(dir,['write-tree']).trim()
  if(tree===git(dir,['rev-parse',`${parent}^{tree}`]).trim())return parent
  return git(dir,['-c','commit.gpgsign=false','-c','user.name=workflow','-c','user.email=workflow@local','commit-tree',tree,'-p',parent,'-m','wave checkpoint']).trim()
}

function summarize(lane){
  if(!lane?.steps?.length)return ''
  const step=[...lane.steps].reverse().find(s=>s.status==='완료'&&s.role!=='검토'&&s.text)
    ||[...lane.steps].reverse().find(s=>s.text)
  return step?.text?String(step.text).trim().slice(0,600):''
}

function integratedDiffContext(dir,baseCommit){
  try{
    const files=git(dir,['status','--short']).slice(0,1000)
    const diff=reviewDiff({dir,baseCommit},REVIEW_LIMIT).text
    return [files,diff].filter(Boolean).join('\n')
  }catch{return ''}
}

function selectReviewers(pool,health,route,job,authors,lastWaveAuthors){
  const paused=health?.snapshot?.()||{}
  const active=pool.filter(name=>!paused[name])
  if(!active.length)return []
  const ranked=route?route({...job,category:'review'}).map(r=>r.name).filter(name=>active.includes(name)):[]
  const ordered=[...new Set([...ranked,...active])]
  const independent=ordered.filter(name=>!authors.has(name))
  const nonLast=ordered.filter(name=>authors.has(name)&&!lastWaveAuthors.has(name))
  const rest=ordered.filter(name=>authors.has(name)&&lastWaveAuthors.has(name))
  return [...independent,...nonLast,...rest]
}

export async function workflow(job,save,pool,health,signal,context,call=invoke,route,stats,recover,reviewOnly,reactionTarget,verify){
  let recoveryUsed=false
  const options={signal,context,stats,reviewOnly,verify,fallback:job.fallback,retry:true,over:()=>over(job),recover:async()=>{
    if(!recover||recoveryUsed||signal?.aborted||over(job))return
    recoveryUsed=true
    return recover()
  }}
  if(route)options.reviewers=()=>route({...job,category:'review'}).map(r=>r.name)
  // Conflict stages are only available in this working tree, not parallel lanes.
  if(job.resolve&&job.mode==='Parallel')job.mode='Auto'
  const trigger=!job.resolve&&shouldPlan(job)
  const paused=health?.snapshot?.()||{}
  const activePool=pool.filter(name=>!paused[name])
  if((!job.boardTasks&&(!trigger||activePool.length<2))||job.parts||job.resuming){
    if(trigger==='parallel')job.note='독립된 두 실행 환경을 사용할 수 없어 순차 실행합니다.'
    return run(trigger==='parallel'?Object.assign(job,{mode:'Auto'}):job,save,pool,call,health,{...options,reactionTarget})
  }
  if(signal?.aborted)return '중단'
  if(over(job))return '예산 도달'
  let parsed
  if(job.boardTasks){
    parsed=parsePlan(JSON.stringify(job.boardTasks))
    if(!parsed.ok){job.note='보드 작업의 중복과 의존성을 확인하세요.';return '통합 보류'}
  }else{
    // Splitting work takes development judgement, and design has too few records to rank anyone by skill.
    const first=route?.(job).find(r=>activePool.includes(r.name))?.name||activePool[0]
    const choice=plan(job,first)
    const planStep={...choice,name:first,role:'계획',status:'실행 중',started:Date.now()}
    job.steps.push(planStep)
    save()
    const result=await call(first,PLAN_PROMPT+job.prompt,job.dir,choice,{signal,chat:true,log:stepLog(planStep,save)})
    Object.assign(planStep,{finished:Date.now(),model:result.model||choice.model,text:result.text,usage:result.usage,status:signal?.aborted?'중단':result.ok?'완료':result.limited?'한도 도달':result.auth?'인증 필요':'실패'})
    health.record(first,result)
    save()
    if(signal?.aborted)return '중단'
    if(!result.ok&&job.fallback===false)return '중단'
    parsed=result.ok?parsePlan(result.text):{ok:false,reason:'invalid'}
  }
  if(!parsed.ok){
    job.note=parsed.reason==='duplicate'?'계획에 중복 지시가 있어 원래 요청을 한 번만 실행합니다.':parsed.reason==='cycle'?'작업 의존성에 순환이 있어 순차 실행합니다.':'독립 작업으로 나누기 어려워 순차 실행합니다.'
    job.mode='Auto'
    if(over(job))return '예산 도달'
    return run(job,save,pool,call,health,{...options,reactionTarget})
  }
  if(over(job))return '예산 도달'

  const tasks=parsed.tasks
  const concurrency=selectAgentCount(tasks,activePool.length,job)
  job.agentCount=concurrency
  const waves=buildWaves(tasks,concurrency)
  const baseCommit=job.baseCommit
  if(!/^[0-9a-f]{40,64}$/i.test(String(baseCommit||''))){
    job.note='유효하지 않은 기준 커밋으로 작업을 보류했습니다.'
    return '통합 보류'
  }
  let checkpoint=baseCommit
  const baseSteps=job.steps.slice()
  const lanes=Array(tasks.length)
  job.parts=[]
  job.plan=tasks.map((t,i)=>({index:i,title:t.title,dependsOn:t.dependsOn}))

  function update(){
    job.steps=[...baseSteps,...lanes.flatMap((lane,i)=>lane?lane.steps.map(s=>({
      ...s,lane:i+1,task:i+1,taskTitle:tasks[i].title,wave:lane.wave,dependsOn:tasks[i].dependsOn
    })):[])]
    save()
  }
  // Record what each lane left behind, so a stopped merge never looks like an empty result.
  function hold(note,conflicts){
    job.note=note
    job.hold=holdReport(job,conflicts)
    save()
    return '통합 보류'
  }

  for(let w=0;w<waves.length;w++){
    if(signal?.aborted)return '중단'
    if(over(job)){
      if(w>0)job.note='예산에 도달해 남은 작업을 중단했습니다.'
      return '예산 도달'
    }
    if(w>0||job.parentId){
      try{checkpoint=snapshot(job.dir,checkpoint)}
      catch{return hold('중간 상태 저장에 실패해 작업 폴더를 보존했습니다.')}
    }
    const wave=waves[w]
    const waveParts=[]
    try{
      for(const idx of wave){
        const task=tasks[idx]
        const dir=branch({dir:job.dir,baseCommit:checkpoint})
        const part={index:idx,title:task.title,prompt:task.prompt,dependsOn:task.dependsOn,wave:w+1,dir}
        waveParts.push(part)
        job.parts.push(part)
        const depLines=task.dependsOn.map(d=>{
          const sum=summarize(lanes[d])
          return sum?`- ${tasks[d].title}: ${sum}`:`- ${tasks[d].title}: 완료`
        })
        const prefix=depLines.length?`[선행 작업 결과]\n${depLines.join('\n')}\n\n`:''
        lanes[idx]={
          ...part,
          category:classify(task.prompt),
          mode:'Auto',
          crossReview:false,
          depth:job.depth,
          model:job.model,
          effort:job.effort,
          defaultLlm:job.defaultLlm,
          steps:[],
          prompt:`${prefix}${task.prompt}\n공통 목표(본인에게 할당된 범위만 구현) ${job.prompt}`
        }
        // Set after the lane copy: the runner treats a lane's baseCommit as review context.
        part.baseCommit=checkpoint
      }
    }catch{return hold('작업 폴더 생성에 실패해 작업을 보류했습니다.')}
    const waveLanes=wave.map(idx=>lanes[idx])
    const wavePaused=health?.snapshot?.()||{}
    const wavePool=pool.filter(name=>!wavePaused[name])
    const effPool=wavePool.length?wavePool:pool
    const orders=route?assignWave(waveLanes.map(lane=>route(lane).filter(r=>effPool.includes(r.name))),effPool):null
    const results=await Promise.allSettled(waveLanes.map((lane,k)=>{
      const fallback=[...effPool.slice(k%effPool.length),...effPool.slice(0,k%effPool.length)]
      const laneOptions=w===0&&k===0&&reactionTarget&&!job.reaction
        ?{...options,reactionTarget,reactionPrompt:job.prompt,onReaction:r=>{if(!job.reaction)job.reaction=r}}
        :options
      return run(lane,update,orders?.[k]||fallback,call,health,laneOptions)
    }))
    update()
    if(signal?.aborted)return '중단'
    const failed=results.some(r=>r.status!=='fulfilled'||r.value!=='완료')
    if(failed){
      if(results.some(r=>r.status==='fulfilled'&&r.value==='예산 도달')||over(job)){
        job.note='예산에 도달해 일부 작업을 중단하고 작업 폴더를 보존했습니다.'
        return '예산 도달'
      }
      if(results.some(r=>r.status==='fulfilled'&&r.value==='인증 필요')){
        job.note='인증이 필요해 작업을 중단하고 작업 폴더를 보존했습니다.'
        return '인증 필요'
      }
      return hold('일부 작업이 미완료되어 별도 폴더를 보존했습니다.')
    }
    try{combine({dir:job.dir,baseCommit:checkpoint,parts:waveParts})}
    catch(error){
      return error.code==='lane_conflict'?hold(error.message,error.conflicts):hold('통합 오류로 작업 폴더를 보존했습니다.')
    }
  }

  job.baseCommit=baseCommit
  job.merged=true
  save()

  const authors=authorsOf(job.steps,job.parentAuthors)
  const lastWave=waves.at(-1)||[]
  const lastWaveAuthors=new Set(lastWave.flatMap(idx=>(lanes[idx]?.steps||[]).filter(s=>s.role==='개발'&&s.status==='완료').map(s=>s.name)))
  const reviewers=selectReviewers(reviewOnly?[...pool,reviewOnly]:pool,health,route,job,authors,lastWaveAuthors)
  const unusedReviewers=reviewers.filter(name=>!authors.has(name))
  const defaultReview=job.depth?autoReview(job):needsReview(job)||Boolean(route)||unusedReviewers.length>0
  const shouldCrossReview=job.crossReview??job.review??defaultReview

  if(shouldCrossReview&&reviewers.length){
    if(signal?.aborted)return '중단'
    if(over(job)){
      job.note='예산에 도달해 통합 결과 교차 검토를 건너뛰었습니다.'
      save()
      return '완료'
    }
    const laneLines=tasks.map((t,i)=>{
      const sum=summarize(lanes[i])
      return sum?`- ${t.title}: ${sum}`:`- ${t.title}: 완료`
    })
    // Check the merged result first, so the reviewer knows whether the tests passed.
    const validation=await verify?.()
    if(signal?.aborted)return '중단'
    const diffText=integratedDiffContext(job.dir,baseCommit)
    const reviewPrompt=[
      '도구나 명령을 실행하지 마세요. 병렬 작업이 통합된 최종 결과를 독립적으로 교차 검토하세요.',
      '요구사항 충족 여부, 작업 간 인터페이스 충돌, 누락된 예외 처리나 회귀 위험을 한국어로 간결히 보고하세요.',
      '원래 요청의 각 요구사항마다 한 줄씩 [충족], [미충족], [미확인] 중 하나로 시작하고 요구사항과 근거를 쓰세요.',
      '[병렬 작업 요약]',
      laneLines.join('\n'),
      diffText?'[통합 변경 요약]\n'+diffText:'',
      verify?validationBrief(validation):'',
      context?context.trim():'',
      openPrompt(job.openVerdicts),
      '[원래 요청]',
      reviewRequest(job)
    ].filter(Boolean).join('\n\n')

    job.review=true
    const candidates=reviewers.slice(0,job.fallback===false?1:2)
    for(const reviewerName of candidates){
      if(signal?.aborted)return '중단'
      if(over(job)){
        job.note='예산에 도달해 통합 결과 교차 검토를 건너뛰었습니다.'
        save()
        return '완료'
      }
      const reviewChoice=plan(job,reviewerName,true)
      const reviewStep={
        ...reviewChoice,
        name:reviewerName,
        category:'review',
        role:'검토',
        independent:!authors.has(reviewerName),
        status:'실행 중',
        started:Date.now()
      }
      job.steps.push(reviewStep)
      save()
      const reviewResult=await call(reviewerName,reviewPrompt,job.dir,reviewChoice,{signal,chat:true,log:stepLog(reviewStep,save)})
      if(reviewResult.denied)reviewStep.denied=true
      if(reviewResult.model)reviewStep.model=reviewResult.model
      if(reviewResult.usage)reviewStep.usage=reviewResult.usage
      reviewStep.finished=Date.now()
      health.record(reviewerName,reviewResult)
      if(signal?.aborted){
        reviewStep.status='중단'
        save()
        return '중단'
      }
      reviewStep.status=reviewResult.ok?'완료':reviewResult.limited?'한도 도달':reviewResult.auth?'인증 필요':'실패'
      reviewStep.text=reviewResult.text
      save()
      if(reviewResult.ok)return '완료'
    }
    job.note='병렬 통합은 완료되었으나 교차 검토가 완료되지 않았습니다.'
    save()
    return '검토 미완료'
  }

  return '완료'
}
