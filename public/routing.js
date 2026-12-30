import {plan,estimate,models,choices,pickable,forecast,readOnlyRequest,classify,followUpKind,workLevel} from './planner.js'
export {forecast,classify}

export const categories={
  ui:'UI · UX', architecture:'설계', debug:'디버깅', test:'테스트',
  review:'검토', docs:'문서', refactor:'리팩터링', general:'일반 개발'
}
const FIVE_MS=5*3600*1000
const WEEK_MS=7*24*3600*1000
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n))
const blankBucket=()=>({n:0,pass:0,rework:0,reworkRate:0,weightSum:0,votes:0,signal:0,opinions:0,opinion:0,priced:0,cost:0,measured:0,tokens:0})

// Login, permission, CLI option and network problems say nothing about the model itself.
// Permission denials still defer the tool for a while (see deniedRecently).
const ENVIRONMENT=/^CLI가 .{0,80}거부|permission that headless|failed to authenticate|oauth (?:session|token)|not logged in|unexpected argument|unknown option|\b(?:ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b|network error|fetch failed|getaddrinfo|배정 권한이 없습니다/i
export const environmentFailure=step=>Boolean(step?.denied)||
  step?.status==='실패'&&ENVIRONMENT.test(String(step.text||'').trim().slice(0,400))

// Discussion turns are opinions, not finished work, so they never count as successes.
const TALK_ROLE='토의 의견'
const COUNCIL=new Set(['의견','반박·보완','합의',TALK_ROLE])
const PEER=/^\s*(?:[-*]\s*)?\**\[평가\]\**\s*([\p{L}\p{N} ._-]{1,40}?)\s*[:：]\s*([1-5])(?:\s*\/\s*5)?(?![\d.]|\s*\/).*$/u
// Reads "[평가] 이름: 1~5" lines and removes them from the visible text. Self-ratings are dropped.
export function peerScores(text,names,self){
  const scores={},kept=[]
  for(const line of String(text||'').split('\n')){
    const m=PEER.exec(line)
    if(!m){kept.push(line);continue}
    const name=(names||[]).find(n=>n.toLowerCase()===m[1].trim().toLowerCase())
    if(name&&name!==self)scores[name]=Number(m[2])
  }
  return {scores,text:kept.join('\n').trim()}
}

// Zero-sum per discussion, so joining a discussion is worth nothing by itself.
// With two or more ratings per judge, a harsh or generous judge is also cancelled out.
function learnOpinions(job,stats){
  const ballots=(job.steps||[]).filter(s=>s?.role==='반박·보완'&&s.status==='완료'&&s.scores)
    .map(s=>Object.entries(s.scores).filter(([name,v])=>name!==s.name&&Number.isFinite(v)&&v>=1&&v<=5)).filter(b=>b.length)
  const all=ballots.flat()
  if(new Set(all.map(([name])=>name)).size<2)return
  const mean=list=>list.reduce((sum,[,v])=>sum+v,0)/list.length
  const overall=mean(all),received={}
  for(const ballot of ballots){
    const solo=ballot.length<2,center=solo?overall:mean(ballot)
    for(const [name,v] of ballot)(received[name]??=[]).push((v-center)/4*(solo?.5:1))
  }
  const key=job.category||classify(job.prompt)
  for(const [name,values] of Object.entries(received)){
    const a=(stats[key]??={})[name]??={...blankBucket(),models:{}}
    if(a.opinions>=30)continue
    a.opinions++
    a.opinion+=values.reduce((x,y)=>x+y,0)/values.length
  }
}

const gradeOf=job=>['pass','fail'].includes(job?.grade?.result)?job.grade.result:null

// How long after a task ends a new request in the same conversation still counts as a reaction to it.
const REACTION_MS=6*3600*1000
const REACTIONS={만족:'positive',불만:'negative',무관:'none'}
export const REACTION_KINDS=new Set(Object.values(REACTIONS))
// When several requests react to one task, a verdict the user corrected outranks every automatic one, and
// a reported defect outranks praise. "none" says nothing, so it never replaces another verdict.
const reactionRank=({kind,source})=>kind==='none'?Number(source==='user')/2:(kind==='negative'?2:1)+(source==='user'?2:0)
// Synced work was reported from a terminal, and declined or cancelled requests never ran.
// A Talk is conversation, so nothing said in it judges earlier work.
const ignored=job=>!job||Boolean(job.synced)||job.mode==='Talk'||['거절','취소됨'].includes(job.status)
const timeOf=value=>typeof value==='string'?Date.parse(value):Number.isFinite(value)?value:NaN
const developed=job=>job.status==='완료'&&Array.isArray(job.steps)&&
  job.steps.some(s=>s?.status==='완료'&&['개발','수정'].includes(s.role))

// The one earlier task a new request may be reacting to, or null.
export function reactionTarget(job,jobs){
  // The prompt of a conflict resolution is written by Anthias, not by the user.
  if(ignored(job)||job.resolve)return null
  const others=(Array.isArray(jobs)?jobs:[]).filter(j=>!ignored(j)&&j.id&&j.id!==job.id)
  const parent=job.parentId||job.continueFrom
  // The target's request is shown to the AI, so a remote requester only links to their own work.
  const own=other=>!job.remote||Boolean(other.remote&&job.owner&&other.owner===job.owner)
  if(parent){
    const other=others.find(j=>j.id===parent)
    // Records from before steps were kept cannot show whether anything was built.
    return other&&own(other)&&(!other.steps?.length||developed(other))?other:null
  }
  const at=timeOf(job.date)
  let target=null
  for(const other of others){
    if((other.projectId??'default')!==(job.projectId??'default')||(other.session||'기본')!==(job.session||'기본'))continue
    if(!own(other))continue
    const age=at-timeOf(other.finished)
    if(!(age>=0&&age<=REACTION_MS)||!developed(other))continue
    if(!target||timeOf(other.finished)>timeOf(target.finished))target=other
  }
  return target
}

const SUMMARY_CHARS=80
function requestSummary(job){
  const line=[...String(job.prompt||'').replace(/\s+/g,' ').trim()]
  return line.length>SUMMARY_CHARS?line.slice(0,SUMMARY_CHARS).join('')+'…':line.join('')
}
export function reactionInstruction(target){
  if(!target)return ''
  return '답변 맨 끝 줄에 직전 결과에 대한 사용자의 반응을 [반응:만족]/[반응:불만]/[반응:무관] 중 하나로 적으세요. 확실하지 않으면 무관.\n[직전 작업 요청] '+requestSummary(target)
}

const REACTION_TAG=/^\[반응:(만족|불만|무관)\]$/
const TAG_LIKE=/\[\s*반응\s*(?:[:：][^\[\]]*)?\]/g
const OPEN_TAG=/^[\s>*_~`-]*\[\s*반응\s*[:：][^\[\]]{0,20}$/
// Only the last line is read. A malformed tag there gives no verdict but is still hidden from the user.
export function parseReaction(text){
  const source=String(text??''),body=source.trimEnd()
  const cut=body.lastIndexOf('\n')+1,line=body.slice(cut).trim()
  const without=rest=>(body.slice(0,cut)+rest).trimEnd()
  const tag=REACTION_TAG.exec(line)
  if(tag)return {text:without(''),kind:REACTIONS[tag[1]]}
  const rest=line.replace(TAG_LIKE,'')
  if(OPEN_TAG.test(line)||rest!==line&&!/[\p{L}\p{N}]/u.test(rest))return {text:without(''),kind:null}
  // A tag attached to a sentence: keep the sentence. A tag quoted inside it is ordinary text.
  const kept=line.replace(/\s*[*_`]*\[\s*반응\s*[:：][^\[\]]*\][*_`.]*$/,'').replace(/^[*_`]*\[\s*반응\s*[:：][^\[\]]*\][*_`]*\s+/,'')
  return {text:kept===line?source:without(kept),kind:null}
}

// Praise is only ever read by the AI. Without a valid tag, keywords can report a defect and nothing else.
export function resolveReaction(target,prompt,parsedKind){
  if(!target?.id)return null
  if(REACTION_KINDS.has(parsedKind))return {target:target.id,kind:parsedKind,source:'ai'}
  return {target:target.id,kind:followUpKind(prompt)==='defect'?'negative':'none',source:'keyword'}
}

// The stored verdict of a request, or null while it has none or when it may not count.
function verdictOf(job){
  const {target,kind,source}=job?.reaction||{}
  return target&&target!==job.id&&REACTION_KINDS.has(kind)&&!ignored(job)&&!job.resolve?{target,kind,source}:null
}

// What the task details show: the reaction this request gave to an earlier task, and the one this task
// received from later requests. Each is null when there is nothing to show. If several requests reacted
// to this task, the one that learning uses is returned.
export function reactionView(job,jobs){
  const list=Array.isArray(jobs)?jobs:[],own=verdictOf(job)
  const target=own&&list.find(j=>j?.id===own.target)
  let received=null
  if(job?.id)for(const other of list){
    const verdict=verdictOf(other)
    if(verdict?.target===job.id&&(!received||reactionRank(verdict)>reactionRank(received)))received=verdict
  }
  return {
    given:target?{target:target.id,summary:requestSummary(target),kind:own.kind,source:own.source}:null,
    received:received&&{kind:received.kind,source:received.source}
  }
}

// Sign-in, quota and CLI failures leave no answer, and a plan or review says nothing about the earlier result.
// Older records without steps are judged by their status alone, or trusted when they have none.
const answered=job=>job.steps?.length
  ?job.steps.some(s=>s&&(!s.status||s.status==='완료')&&!['계획','검토','재검토'].includes(s.role))
  :!job.status||job.status==='완료'

// Passing tests do not prove a result right. A follow-up that reports a defect says it was not.
// Additions and unclear requests ("continue", "do it again") say nothing about the earlier result.
// Saved tasks list the follow-up first, so the earlier tasks are collected before anything is counted.
// Each earlier task gets at most one reaction, chosen by reactionRank whichever came first.
function followUps(jobs){
  const corrected=new Set(),reactions=new Map()
  for(const job of jobs){
    if(ignored(job)||job.resolve)continue
    // A stored verdict, even "none", replaces the keyword check for this follow-up.
    if(job.reaction?.target&&REACTION_KINDS.has(job.reaction.kind)){
      const verdict=verdictOf(job),known=verdict&&reactions.get(verdict.target)
      if(verdict&&verdict.kind!=='none'&&(!known||reactionRank(verdict)>reactionRank(known)))reactions.set(verdict.target,verdict)
      continue
    }
    const parent=job.parentId||job.continueFrom
    if(!parent||job.chat||!answered(job))continue
    // Resuming a task replaces its prompt. The first one is what followed the earlier result.
    if(followUpKind(job.turns?.[0]??job.prompt)==='defect')corrected.add(parent)
  }
  return {corrected,reactions}
}

const testsPassed=job=>job?.validation?.ok===true&&job.validation.tests?.ran===true&&job.validation.tests.ok===true

// People working alone rarely press a rating button. Use what happened to the change instead.
function outcomeSignal(job,corrected=false,praised=false){
  // A check made outside Anthias outranks everything inferred here.
  const grade=gradeOf(job)
  if(grade)return grade==='pass'?1:-1
  if(job.undone&&!job.applied)return -1
  if(corrected)return -.5
  if(job.quality?.evidence?.verdicts?.some(v=>v.status==='미충족'))return -.5
  const tested=testsPassed(job)
  // Applied without a passing test run is weaker evidence than both together.
  if(job.applied||job.commit)return tested?1:.5
  // Praise never adds to other evidence, so it is worth .5 at most.
  return tested||praised?.5:0
}

function recordBucket(a,step,reworked,signal=0,scale=1,failed=false){
  if(a.n>=30)return
  const weight=0.94**a.n++*scale
  a.weightSum+=weight
  if(step.status==='완료'&&!failed)a.pass+=weight
  if(reworked)a.rework+=weight
  a.reworkRate=a.weightSum>0?Math.round((a.rework/a.weightSum)*10000)/10000:0
  if(step.rating){a.votes+=weight;a.signal+=weight*step.rating}
  else if(signal){a.votes+=weight*.5;a.signal+=weight*.5*signal}
  if(step.status!=='완료'||!step.usage)return
  if(step.usage.usd!=null){a.priced++;a.cost+=step.usage.usd}
  if(Number.isFinite(step.usage.input)&&Number.isFinite(step.usage.output)){
    // input includes cache reads for every provider. Counting them would make an AI that rereads
    // a large cached context look far more expensive than the new tokens it actually used.
    const cached=Number.isSafeInteger(step.usage.cached)&&step.usage.cached>0?step.usage.cached:0
    a.measured++
    a.tokens+=Math.max(0,step.usage.input-cached)+Math.max(0,step.usage.output)
  }
}

// Summaries have no prompt, file, user or session data.
export function learn(jobs){
  const stats={}
  const list=Array.isArray(jobs)?jobs:[]
  const {corrected:correctedIds,reactions}=followUps(list)
  for(const job of list){
    const steps=Array.isArray(job?.steps)?job.steps:[]
    let seenSame=new Set()
    const resumes=new Set(job?.resumes||[])
    const last=steps.findLast(s=>s?.status==='완료'&&['개발','수정'].includes(s.role))
    const grade=last?gradeOf(job):null
    const failedValidation=!grade&&(job?.validation?.ok===false||(job?.noPatch===true&&!readOnlyRequest(job?.prompt))||Boolean(job?.undone&&!job?.applied))
    // What people say is weaker than what they did: a rating, applying the change or passing tests outranks
    // a complaint, and a failed check outranks praise.
    const reaction=grade||last?.rating||job?.synced?null:reactions.get(job?.id)
    // A verdict the user corrected counts like a rating button on the last step. Undoing or applying the
    // change still decides, as it does for every other reaction.
    const stated=reaction?.source==='user'
    const rating=stated&&!job.undone&&!job.applied&&!job.commit?(reaction.kind==='positive'?1:-1):0
    const complained=!stated&&reaction?.kind==='negative'&&!job.applied&&!job.commit&&!testsPassed(job)
    const corrected=!grade&&!rating&&(correctedIds.has(job?.id)||complained)
    const praised=!stated&&reaction?.kind==='positive'&&!failedValidation
    let markedValidation=false
    // Lanes whose latest review found something unmet in the work before it.
    const unmetLanes=new Set()
    learnOpinions(job||{},stats)
    // Terminal work is reported by the agent that did it, so it counts half.
    const scale=job?.synced?.5:1
    const signal=job?.synced&&!grade?0:outcomeSignal(job||{},corrected,praised)
    for(let i=steps.length-1;i>=0;i--){
      const step=steps[i]
      if(!step||environmentFailure(step)||COUNCIL.has(step.role)||step.role==='대화'||!['완료','실패','검증 실패'].includes(step.status)||step.role==='계획')continue
      const key=step.category||(step.role==='검토'?'review':job.category||classify(job.prompt))
      // A fix after review points back at the development step it corrects.
      const roleKey=`${step.name||''}\0${step.role==='수정'?'개발':step.role||''}\0${step.lane??''}`
      const repeatedSame=Boolean(step.role)&&seenSame.has(roleKey)
      if(step.role)seenSame.add(roleKey)
      let failed=false
      let reworked=step.status!=='완료'||Boolean(step.rework||step.retry)||repeatedSame
      if(step.lane!=null&&step.status==='완료'){
        if(['검토','재검토'].includes(step.role)){
          if(step.verdicts?.some(v=>v.status==='미충족'))unmetLanes.add(step.lane)
        }else if(unmetLanes.delete(step.lane))reworked=true
      }
      if(!reworked&&failedValidation&&!markedValidation&&!['검토','재검토'].includes(step.role)){
        reworked=failed=true
        markedValidation=true
      }
      // Checked last so an earlier step is never blamed in place of the final one.
      if(step===last&&corrected)reworked=true
      if(step===last&&grade==='fail')reworked=failed=true
      const group=stats[key]??={}
      const a=group[step.name]??={...blankBucket(),models:{}}
      const scored=step===last&&rating?{...step,rating}:step
      // A finding that a fix resolved was a real defect. Worth as much as other evidence without a test run.
      const credit=step===last?signal:step.role==='검토'&&step.confirmed>0?.5:0
      recordBucket(a,scored,reworked,credit,scale,failed)
      const modelKey=typeof step.model==='string'?step.model.trim():''
      if(modelKey){
        const m=a.models[modelKey]??=blankBucket()
        recordBucket(m,scored,reworked,credit,scale,failed)
      }
      // Work continued on a new request is not a repeat of the earlier attempt.
      if(resumes.has(i))seenSame=new Set()
    }
  }
  return stats
}

function summarizeBucket(b){
  const n=b?.n||0
  const wSum=b?.weightSum||(n?(1-.94**n)/.06:0)
  const fit=((b?.pass||0)+2.1)/(3+wSum)
  const feedback=(b?.signal||0)/(2+(b?.votes||0))
  const reworkRate=(b?.rework||0)/(2+wSum)
  const actual=b?.priced>=2?b.cost/b.priced:null
  const tokens=b?.measured>=2?b.tokens/b.measured:null
  return {n,fit,feedback,reworkRate,actual,tokens}
}

// Eight steps weigh about 6.5 after decay, twice the prior of 3 in summarizeBucket, so by then the
// record says more than the assumption. With fewer, a couple of bad tasks could demote a good AI.
const TIER_STEPS=8
// .1 is the margin within which normal work already treats AIs as similar. .2 is twice that, about six
// plain successes behind the best. A smoothed rework rate over .3 means roughly one step in three was
// redone, a little stricter than the .35 at which plan() moves to a stronger model.
const TIER_GAP={lead:.1,light:.2}
const TIER_REWORK=.3
// How much development each AI should get, from its record across all development categories together.
// Reviews and design are judgement work with their own scores, so they do not count here.
export function devTiers(stats){
  const totals={}
  for(const [category,group] of Object.entries(stats||{})){
    if(category==='review'||category==='architecture')continue
    for(const [name,bucket] of Object.entries(group||{})){
      const total=totals[name]??={n:0,pass:0,rework:0,weightSum:0,signal:0,votes:0}
      for(const key of Object.keys(total))total[key]+=bucket?.[key]||0
    }
  }
  const records=Object.entries(totals).map(([name,total])=>{
    const {n,fit,feedback,reworkRate}=summarizeBucket(total)
    return {name,n,reworkRate,quality:fit*.42+feedback*.34-reworkRate*.25}
  })
  // An AI with a short record neither gets demoted nor sets the standard for the others.
  const best=Math.max(...records.filter(r=>r.n>=TIER_STEPS).map(r=>r.quality))
  return Object.fromEntries(records.map(({name,n,quality,reworkRate})=>{
    if(n<TIER_STEPS)return [name,'lead']
    // The epsilon keeps a gap of exactly the limit inside despite rounding.
    const gap=best-quality-1e-9
    if(gap>TIER_GAP.light||reworkRate>TIER_REWORK+1e-9)return [name,'support']
    return [name,gap>TIER_GAP.lead?'light':'lead']
  }))
}

export function recommend(pool,stats={},quota={},job={},preferences={}){
  const category=job?.category||classify(job?.prompt)
  const rows=[]
  for(const name of Array.isArray(pool)?pool:[]){
    const q=[quota?.[name]?.five,quota?.[name]?.week,quota?.[name]?.planRemaining].filter(Number.isFinite)
    if(q.includes(0))continue
    const remaining=q.length?Math.min(...q):null
    const pick=plan(job,name,false,{stats})
    const history=stats?.[category]?.[name]
    const modelHistory=pick.model?history?.models?.[pick.model]:null
    const p=summarizeBucket(history)
    let fit=p.fit,feedback=p.feedback,reworkRate=p.reworkRate,actual=p.actual,tokens=p.tokens
    if(modelHistory&&modelHistory.n>=2){
      const m=summarizeBucket(modelHistory)
      const mw=m.n/(m.n+2)
      fit=p.fit*(1-mw)+m.fit*mw
      feedback=p.feedback*(1-mw)+m.feedback*mw
      reworkRate=p.reworkRate*(1-mw)+m.reworkRate*mw
      if(m.actual!=null)actual=p.actual!=null?p.actual*(1-mw)+m.actual*mw:m.actual
      if(m.tokens!=null)tokens=p.tokens!=null?p.tokens*(1-mw)+m.tokens*mw:m.tokens
    }
    const preferred=preferences?.[category]===name
    // Good arguments matter most where the work itself is judgement.
    const opinions=history?.opinions||0
    const opinion=(history?.opinion||0)/(opinions+3)
    const quality=fit*.42+feedback*.34+Number(preferred)*.19-reworkRate*.25+opinion*(['review','architecture'].includes(category)?.3:.15)
    const sample=estimate(pick.model,{input:10000,output:1000})
    rows.push({
      name,category,quality,remaining,preferred,feedback,actual,sample,tokens,
      n:p.n,opinions,opinion:Math.round(opinion*10000)/10000,reworkRate:Math.round(reworkRate*10000)/10000,model:pick.model||null,effort:pick.effort
    })
  }
  const comparable=rows.every(r=>r.actual!=null)
  for(const row of rows)row.usd=comparable?row.actual:row.sample
  const relative=(key,r)=>{
    const values=rows.map(x=>x[key]).filter(x=>x!=null)
    if(values.length<2||r[key]==null||Math.max(...values)===0)return 0
    const mean=values.reduce((a,b)=>a+b,0)/values.length
    return (mean-r[key])/Math.max(...values)
  }
  for(const row of rows){
    const reserve=(row.remaining??45)/100
    row.score=row.quality+reserve*.32+relative('usd',row)*.075+relative('tokens',row)*.04
    if(reserve<.1)row.score-=.4
  }
  return rows.sort((a,b)=>b.score-a.score)
}

function parseResetMs(raw,now,windowMs){
  if(raw==null)return null
  if(typeof raw==='string'){
    const parsed=Date.parse(raw)
    return Number.isFinite(parsed)?Math.max(0,parsed-now):null
  }
  if(typeof raw!=='number'||!Number.isFinite(raw))return null
  if(raw>1e12)return Math.max(0,raw-now)
  if(raw>1e9)return Math.max(0,raw*1000-now)
  if(raw<0)return 0
  return raw<=windowMs/1000?raw*1000:Math.min(windowMs,raw)
}

function readWindow(q,key,altKey,windowMs,now){
  if(!q||typeof q!=='object')return {pct:null,resetMs:null}
  const direct=q[key]
  let pct=Number.isFinite(direct)?direct:null
  let resetRaw=q[key+'ResetAt']??q[key+'Reset']??q[key+'ResetIn']??q['reset'+key[0].toUpperCase()+key.slice(1)]
  if(direct&&typeof direct==='object'){
    if(Number.isFinite(direct.remaining))pct=direct.remaining
    else if(Number.isFinite(direct.pct))pct=direct.pct
    resetRaw??=direct.resetAt??direct.resetsAt??direct.resetIn??direct.reset
  }
  if(pct==null&&q[altKey]&&typeof q[altKey]==='object'){
    const alt=q[altKey]
    if(Number.isFinite(alt.remaining))pct=alt.remaining
    else if(Number.isFinite(alt.usedPercent))pct=Math.max(0,100-alt.usedPercent)
    resetRaw??=alt.resetAt??alt.resetsAt??alt.resetIn??alt.reset
  }
  const resetMs=parseResetMs(resetRaw,now,windowMs)
  return {pct:pct!=null?clamp(pct,0,100):null,resetMs}
}

function providerLoads(jobs,now){
  const loads={}
  const list=Array.isArray(jobs)?jobs:[]
  for(let i=0;i<list.length;i++){
    const j=list[i]
    if(!j||typeof j!=='object')continue
    const steps=Array.isArray(j.steps)?j.steps:[]
    let countedActive=false
    for(const s of steps){
      if(!s?.name)continue
      const entry=loads[s.name]??={active:0,recent:0}
      if(s.status==='실행 중'||s.status==='대기열'||s.status==='보류'){
        entry.active+=s.status==='실행 중'?1:.5
        countedActive=true
      // A running Talk turn occupies its AI, but a finished one must not steer later development.
      }else if(s.role!==TALK_ROLE){
        const ts=Number.isFinite(s.finished)?s.finished:Number.isFinite(s.started)?s.started:typeof j.date==='string'?Date.parse(j.date):Number.isFinite(j.date)?j.date:NaN
        if(Number.isFinite(ts)){
          const ageMin=Math.max(0,(now-ts)/60000)
          if(ageMin<=60)entry.recent+=(1-ageMin/60)*.5
        }else if(i<10){
          entry.recent+=.25*(0.9**i)
        }
      }
    }
    if(!countedActive&&(j.status==='실행 중'||j.status==='대기열')){
      const name=j.selection||j.provider||(!['Auto','Review','Parallel'].includes(j.mode)?j.mode:null)
      if(name){
        const entry=loads[name]??={active:0,recent:0}
        entry.active+=j.status==='실행 중'?1:.5
      }
    }
  }
  return loads
}

// Who was given the recent development work: the last 24 hours or the last 20 steps, whichever is shorter.
// Login, permission and network failures are left out, because that AI never did the work.
const SHARE_MS=24*3600*1000
const SHARE_STEPS=20
function developmentShares(jobs,now){
  const recent=[]
  for(const job of Array.isArray(jobs)?jobs:[]){
    for(const step of Array.isArray(job?.steps)?job.steps:[]){
      if(!step?.name||!['개발','수정'].includes(step.role)||environmentFailure(step))continue
      const at=[step.started,step.finished,job.date,Date.parse(job.date)].find(Number.isFinite)??(step.status==='실행 중'?now:NaN)
      if(now-at<=SHARE_MS)recent.push({name:step.name,at})
    }
  }
  const counted=recent.sort((a,b)=>b.at-a.at).slice(0,SHARE_STEPS),shares={}
  for(const {name} of counted)shares[name]=(shares[name]||0)+1/counted.length
  return shares
}

// A plan-period limit (Grok) has no five-hour part, so it is read as the weekly window.
function weeklyWindow(q,now){
  const week=readWindow(q,'week','secondary',WEEK_MS,now)
  if(week.pct!=null||!Number.isFinite(q?.planRemaining))return week
  return {pct:clamp(q.planRemaining,0,100),resetMs:parseResetMs(q.planResetAt,now,WEEK_MS)}
}

// Effective reserve for one window: R scaled by the remaining share of the window.
// Unknown or past (stale) reset times keep the full reserve R as the safe fallback.
export function windowEffectiveReserve(resetMs,windowMs,reserve){
  if(!Number.isFinite(reserve)||reserve<=0)return 0
  if(!(resetMs>0)||!(windowMs>0))return reserve
  return reserve*clamp(resetMs/windowMs,0,1)
}

function reserveWindows(q,reserve,now=Date.now()){
  const windows=[
    ['five',readWindow(q,'five','primary',FIVE_MS,now),FIVE_MS],
    [Number.isFinite(q?.week)||!Number.isFinite(q?.planRemaining)?'week':'plan',weeklyWindow(q,now),WEEK_MS]
  ]
  const known=[]
  for(const [key,win,windowMs] of windows){
    if(win.pct==null)continue
    const effective=windowEffectiveReserve(win.resetMs,windowMs,reserve)
    known.push({key,pct:win.pct,resetMs:win.resetMs,effective,margin:win.pct-effective})
  }
  return known
}

// Public view of each known quota window (five/week/plan) for one AI from its allowance-adjusted
// quota object `q` and reserve setting. Reserve <= 0 yields floor 0 while still returning window data.
export function quotaWindows(q,reserve=0,now=Date.now()){
  return reserveWindows(q,reserve,now).map(({key,pct,resetMs,effective})=>({
    window:key,
    remaining:pct,
    floor:effective,
    resetMs
  }))
}

// Representative effective reserve (%) for UI and hold notices: the effective reserve of
// the known window with the smallest margin (remaining % - effective reserve), or R if none.
// The window that binds: least room above its own floor. Its floor and what is left belong together.
export function tightestWindow(q,reserve,now=Date.now()){
  const windows=reserveWindows(q,reserve,now)
  let tightest=windows[0]
  for(const w of windows.slice(1))if(w.margin<tightest.margin||(w.margin===tightest.margin&&w.effective>tightest.effective))tightest=w
  return tightest||null
}
export function effectiveReserve(q,reserve,now=Date.now()){
  if(!Number.isFinite(reserve)||reserve<=0)return 0
  return tightestWindow(q,reserve,now)?.effective??reserve
}

export function reserveAllows(q,reserve,now=Date.now()){
  if(!Number.isFinite(reserve)||reserve<=0)return true
  const windows=reserveWindows(q,reserve,now)
  return windows.length>0&&windows.every(w=>w.pct>w.effective)
}

export function reserveHeadroom(q,reserve,now=Date.now()){
  const windows=reserveWindows(q,reserve,now)
  return windows.length?Math.max(0,Math.min(...windows.map(w=>w.margin))):null
}

// How far below the best quality an AI may be and still count as similar.
// On the quality scale one plain success is worth about .03, and an untested AI trails a long
// flawless record by about .10. So hard work tolerates about one success of difference, normal work
// treats an untested AI as similar, and simple work, where results barely differ, goes further.
// The cap stays under the .19 of a user's category preference, so quota alone never overrides it.
const MARGIN={hard:.04,normal:.1,simple:.15}
const MARGIN_SCALE={quality:.5,economy:1.5}
const MARGIN_CAP=.18
export const skillMargin=job=>Math.min(MARGIN_CAP,MARGIN[workLevel(job)]*(MARGIN_SCALE[job?.strategy]??1))

// The full bonus outweighs a 30-point quota gap (.10) plus the default AI boost (.09), but stays below
// the maximum load (.32), unsupported model (.35) and nearly empty quota (.4) penalties.
const SPARE_BONUS=.3
// Reached only when one AI did all recent development. At .06 it could not outweigh the default AI boost
// (.09), so the default AI kept winning near ties. .15 can, while staying below a user's category
// preference (.19) and the full reset bonus (.3).
const SHARE_PENALTY=.15
// Similar AIs share work in proportion to the quota they have left. Unknown quota counts as 45%, as in
// recommend(). The minimum of 5 keeps a nearly empty AI's target above zero.
const ROOM_UNKNOWN=45
const ROOM_MIN=5
const roomOf=row=>Math.max(ROOM_MIN,Number.isFinite(row.remaining)?row.remaining:ROOM_UNKNOWN)
// Taken off development work given to an AI with a weaker development record. Simple work rarely shows
// the difference, so light pays nothing there and support pays .15, which the full reset bonus (.3) can
// still outweigh. Otherwise light's .2 is just over a category preference (.19) or a 60-point quota gap
// (.19), and support's .35 is over even a full quota gap (.32). Both stay below the nearly empty quota
// penalty (.4), so these AIs still get the work once the others have run out.
const TIER_PENALTY={light:{simple:0,other:.2},support:{simple:.15,other:.35}}
// Puts the quota of those AIs to use in reviews. Worth about two plain successes and smaller than the
// default AI boost (.09), so it settles near ties and never lifts a clearly weaker reviewer.
const REVIEW_ROLE_BONUS=.06
// S-shaped: little expiring quota earns almost nothing, about 60% left with an hour of the five-hour window
// to go earns ~85% of the bonus, and larger amounts approach the maximum instead of capping, so several AIs
// with expiring quota still rank by how much would be lost.
const SPARE_FULL=.28
// Share of a window likely to expire unused. Squared, because early in a window there is still time to
// spend it. A reset time already in the past means the reading is stale, not that quota is expiring.
function expiring({pct,resetMs},windowMs){
  if(pct==null||!(resetMs>0))return 0
  return pct/100*(1-clamp(resetMs/windowMs,0,1))**2
}

// Spending five-hour quota also spends the weekly one. It only counts as quota that would expire when the
// weekly window is on pace: as much left as there is week left. Behind pace, the five-hour leftovers are
// worth less, since using them now leaves less for the rest of the week. Unknown weekly windows do not count.
export function weeklyRoom({pct,resetMs}){
  if(pct==null||!(resetMs>0))return 1
  const left=clamp(resetMs/WEEK_MS,0,1)
  return left<=0?1:clamp(pct/100/left,0,1)
}

// `tiers` comes from devTiers. An AI missing from it is treated as lead, which changes nothing.
export function balance(rows,job={},quota={},main=null,jobs=[],tiers={}){
  if(!Array.isArray(rows)||!rows.length)return []
  const now=Number.isFinite(job?.now)?job.now:Date.now()
  const mainName=typeof main==='string'?main:(main?.name||main?.provider||null)
  const explicitModel=job?.model||null
  const loads=providerLoads(jobs,now)
  const shares=developmentShares(jobs,now)
  const capable=name=>!explicitModel||!choices[name]||pickable(name,{models:job.pickedModels}).includes(explicitModel)
  // The first assignment runs before the server sets job.category, so fall back to the one the rows were scored for.
  const category=job?.category||rows.find(r=>r?.category)?.category||classify(job?.prompt)
  // A chat reply is not development, so the development record does not hold it back.
  const development=!job?.chat&&category!=='review'&&category!=='architecture'
  const simple=workLevel(job)==='simple'
  const tierOf=name=>Object.hasOwn(TIER_PENALTY,tiers?.[name])?tiers[name]:'lead'

  const candidates=[]
  for(const row of rows){
    if(!row?.name)continue
    const q=quota?.[row.name]
    const five=readWindow(q,'five','primary',FIVE_MS,now)
    const week=weeklyWindow(q,now)
    if(five.pct===0||week.pct===0)continue

    const known=[five.pct,week.pct].filter(Number.isFinite)
    const minPct=known.length?Math.min(...known):(Number.isFinite(row.remaining)?row.remaining:null)
    let windowDelta=0
    if(five.pct!=null&&week.pct!=null){
      const minW=minPct/100
      const weightedW=(five.pct*.45+week.pct*.55)/100
      windowDelta=(weightedW-minW)*.18
    }
    if(week.pct!=null&&week.pct<20){
      windowDelta-=((20-week.pct)/20)*.12
    }

    // Quota being used faster than its window passes counts against everyone, similar or not.
    let headroom=0
    if(five.pct!=null&&five.resetMs!=null){
      headroom+=Math.min(0,five.pct/100-clamp(five.resetMs/FIVE_MS,0,1))*.14
    }
    if(week.pct!=null&&week.resetMs!=null){
      headroom+=Math.min(0,week.pct/100-clamp(week.resetMs/WEEK_MS,0,1))*.16
    }

    const ld=loads[row.name]||{active:0,recent:0}
    const loadPenalty=Math.min(.44,ld.active*.22+ld.recent*.04)
    const capPenalty=capable(row.name)?0:.35
    const baseScore=Number.isFinite(row.score)?row.score:(Number.isFinite(row.quality)?row.quality:0)

    candidates.push({
      ...row,
      remaining:minPct,
      baseScore,
      headroom:Math.round(headroom*10000)/10000,
      expiring:Math.max(expiring(five,FIVE_MS)*weeklyRoom(week),expiring(week,WEEK_MS)),
      spare:0,
      share:Math.round((shares[row.name]||0)*10000)/10000,
      target:0,
      sharePenalty:0,
      tier:tierOf(row.name),
      tierPenalty:0,
      tierBonus:0,
      load:Math.round((ld.active+ld.recent)*1000)/1000,
      score:baseScore+windowDelta+headroom-loadPenalty-capPenalty,
      preferredDefault:false,
      defaultBoost:0,
      protected:false
    })
  }

  // Compare skill by quality: baseScore already contains remaining quota, which would push out the
  // very AIs whose quota is about to reset. An AI this task cannot use neither sets the bar nor gains.
  const skill=row=>Number.isFinite(row.quality)?row.quality:row.baseScore
  const usable=candidates.filter(r=>capable(r.name)&&(!job?.floor||r.remaining>job.floor))
  // An AI held back from this work would skew how the others split it. If nobody else is left, compare everyone.
  const leads=development&&!simple?usable.filter(r=>r.tier==='lead'):usable
  const peers=leads.length?leads:usable
  const bar=Math.max(...peers.map(skill))-skillMargin(job)
  // The epsilon keeps a gap of exactly the margin inside despite rounding.
  const similar=peers.filter(row=>skill(row)>=bar-1e-9)
  const room=similar.reduce((sum,row)=>sum+roomOf(row),0)
  for(const row of similar){
    row.spare=SPARE_BONUS*(1-Math.exp(-((row.expiring/SPARE_FULL)**2)))
    row.score+=row.spare
    row.headroom=Math.round((row.headroom+row.spare)*10000)/10000
    const target=roomOf(row)/room
    row.target=Math.round(target*10000)/10000
    // Alone in the group there is nobody similar to spread work to.
    if(similar.length>1){
      // Compare unrounded shares. Rounding 11/12 up to .9167 would penalize an AI exactly on target.
      const share=shares[row.name]||0
      row.sharePenalty=Math.round(clamp((share-target)/(1-target),0,1)*SHARE_PENALTY*10000)/10000
      row.score-=row.sharePenalty
    }
    // For a review, this group is exactly the AIs within skillMargin of the best reviewer.
    if(category==='review'&&row.tier!=='lead'){
      row.tierBonus=REVIEW_ROLE_BONUS
      row.score+=row.tierBonus
    }
  }
  // Taken off the score only, after skill was compared, and never a reason to drop the AI.
  if(development)for(const row of candidates){
    if(row.tier==='lead')continue
    row.tierPenalty=TIER_PENALTY[row.tier][simple?'simple':'other']
    row.score-=row.tierPenalty
  }

  if(mainName&&candidates.length>1){
    const mainRow=candidates.find(r=>r.name===mainName)
    if(mainRow&&capable(mainRow.name)&&job?.mode!==mainName){
      const others=candidates.filter(r=>r.name!==mainName&&capable(r.name))
      const otherPreferred=!mainRow.preferred&&others.some(o=>o.preferred)
      const bestOtherQuality=others.length?Math.max(...others.map(r=>r.quality??0)):(mainRow.quality??0)
      const lowRated=(mainRow.feedback??0)<-0.05||(mainRow.reworkRate??0)>0.35||(bestOtherQuality-(mainRow.quality??0))>0.08
      const mainRem=mainRow.remaining
      if(!otherPreferred&&!lowRated){
        const scale=mainRem==null||mainRem>=40?1:mainRem>=20?(mainRem-20)/20:0
        if(scale>0){
          const boost=Math.round((0.09*scale)*10000)/10000
          mainRow.score+=boost
          mainRow.defaultBoost=boost
          mainRow.preferredDefault=true
        }
      }
      if(mainRem!=null&&mainRem<20&&!mainRow.preferred){
        const healthyOther=others.some(o=>o.remaining==null||o.remaining>=30)
        if(healthyOther){
          mainRow.score-=((20-mainRem)/20)*0.12
          mainRow.protected=true
        }
      }
    }
  }

  return candidates.sort((a,b)=>b.score-a.score)
}

// Match distinct providers to the two independent tasks, including 3+ CLI setups.
export function assignPair(left,right){
  const pairs=left.flatMap(a=>right.filter(b=>b.name!==a.name).map(b=>({a,b,score:a.score+b.score})))
  const [best]=pairs.sort((a,b)=>b.score-a.score)
  if(!best)return null
  return [left,right].map((rows,i)=>{
    const names=rows.map(r=>r.name)
    const chosen=i===0?best.a.name:best.b.name
    return [chosen,...names.filter(n=>n!==chosen)]
  })
}

// An optional, lower reserve applies to recovery only. Missing quota never unlocks it.
export function recoveryCandidates(names,quota,reserve={},fallback={},paused={},now=Date.now()){
  return names.filter(name=>{
    const normal=reserve[name],floor=fallback[name],q=quota?.[name]
    if(paused[name]||!Number.isInteger(floor)||floor<0||!(normal>floor))return false
    const windows=reserveWindows(q,normal,now)
    const hasPlan=Number.isFinite(q?.planRemaining)
    if(!windows.length||(!hasPlan&&windows.length<2))return false
    if(windows.every(w=>w.pct>w.effective))return false
    return reserveWindows(q,floor,now).every(w=>w.pct>w.effective)
  })
}
