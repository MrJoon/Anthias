import {plan,estimate,models,forecast} from './planner.js'
export {forecast}

export const categories={
  ui:'UI · UX', architecture:'설계', debug:'디버깅', test:'테스트',
  review:'검토', docs:'문서', refactor:'리팩터링', general:'일반 개발'
}
const patterns=[
  ['ui',/\b(ui|ux|css|html|frontend|layout|responsive)\b|화면|반응형|타이포|스타일|레이아웃|가독성|프론트|디자인/i],
  ['architecture',/설계|아키텍처|시스템 구조|데이터 모델|architecture|system design/i],
  ['debug',/버그|오류|에러|디버그|크래시|예외|고쳐|장애|실패|fix|bug|error/i],
  ['test',/테스트|검증|커버리지|test|spec/i],
  ['review',/리뷰|검토|감사|점검|보안|review|audit/i],
  ['docs',/문서|설명|요약|번역|주석|가이드|readme|doc/i],
  ['refactor',/리팩|최적화|성능|개선|refactor/i]
]
export function classify(prompt){
  return patterns.find(([,re])=>re.test(prompt||''))?.[0]||'general'
}

const FIVE_MS=5*3600*1000
const WEEK_MS=7*24*3600*1000
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n))
const blankBucket=()=>({n:0,pass:0,rework:0,reworkRate:0,weightSum:0,votes:0,signal:0,priced:0,cost:0,measured:0,tokens:0})

function recordBucket(a,step,reworked){
  if(a.n>=30)return
  const weight=0.94**a.n++
  a.weightSum+=weight
  if(step.status==='완료')a.pass+=weight
  if(reworked)a.rework+=weight
  a.reworkRate=a.weightSum>0?Math.round((a.rework/a.weightSum)*10000)/10000:0
  if(step.rating){a.votes+=weight;a.signal+=weight*step.rating}
  if(step.status!=='완료'||!step.usage)return
  if(step.usage.usd!=null){a.priced++;a.cost+=step.usage.usd}
  if(Number.isFinite(step.usage.input)&&Number.isFinite(step.usage.output)){
    a.measured++
    a.tokens+=step.usage.input+step.usage.output
  }
}

// Summaries have no prompt, file, user or session data.
export function learn(jobs){
  const stats={}
  for(const job of Array.isArray(jobs)?jobs:[]){
    const steps=Array.isArray(job?.steps)?job.steps:[]
    const seenSame=new Set()
    const failedValidation=job?.validation?.ok===false||job?.noPatch===true||Boolean(job?.undone&&!job?.applied)
    let markedValidation=false
    for(let i=steps.length-1;i>=0;i--){
      const step=steps[i]
      if(!step||step.denied||step.text?.startsWith?.('CLI가 요청한 작업 ')||step.role==='대화'||!['완료','실패','검증 실패'].includes(step.status)||step.role==='계획')continue
      const key=step.category||(step.role==='검토'?'review':job.category||classify(job.prompt))
      const roleKey=`${step.name||''}\0${step.role||''}\0${step.lane??''}`
      const repeatedSame=Boolean(step.role)&&seenSame.has(roleKey)
      if(step.role)seenSame.add(roleKey)
      let reworked=step.status!=='완료'||Boolean(step.rework||step.retry)||repeatedSame
      if(!reworked&&failedValidation&&!markedValidation&&!['검토','재검토'].includes(step.role)){
        reworked=true
        markedValidation=true
      }
      const group=stats[key]??={}
      const a=group[step.name]??={...blankBucket(),models:{}}
      recordBucket(a,step,reworked)
      const modelKey=typeof step.model==='string'?step.model.trim():''
      if(modelKey){
        const m=a.models[modelKey]??=blankBucket()
        recordBucket(m,step,reworked)
      }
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
    const quality=fit*.42+feedback*.34+Number(preferred)*.19-reworkRate*.25
    const sample=estimate(pick.model,{input:10000,output:1000})
    rows.push({
      name,category,quality,remaining,preferred,feedback,actual,sample,tokens,
      n:p.n,reworkRate:Math.round(reworkRate*10000)/10000,model:pick.model||null,effort:pick.effort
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
      }else{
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

export function balance(rows,job={},quota={},main=null,jobs=[]){
  if(!Array.isArray(rows)||!rows.length)return []
  const now=Number.isFinite(job?.now)?job.now:Date.now()
  const mainName=typeof main==='string'?main:(main?.name||main?.provider||null)
  const explicitModel=job?.model||null
  const loads=providerLoads(jobs,now)
  const capable=name=>!explicitModel||!models[name]||models[name].includes(explicitModel)

  const candidates=[]
  for(const row of rows){
    if(!row?.name)continue
    const q=quota?.[row.name]
    const five=readWindow(q,'five','primary',FIVE_MS,now)
    const week=readWindow(q,'week','secondary',WEEK_MS,now)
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

    let headroom=0
    if(five.pct!=null&&five.resetMs!=null){
      headroom+=(five.pct/100-clamp(five.resetMs/FIVE_MS,0,1))*.14
    }
    if(week.pct!=null&&week.resetMs!=null){
      headroom+=(week.pct/100-clamp(week.resetMs/WEEK_MS,0,1))*.16
    }

    const ld=loads[row.name]||{active:0,recent:0}
    const loadPenalty=Math.min(.32,ld.active*.14+ld.recent*.04)
    const capPenalty=capable(row.name)?0:.35
    const baseScore=Number.isFinite(row.score)?row.score:(Number.isFinite(row.quality)?row.quality:0)

    candidates.push({
      ...row,
      remaining:minPct,
      baseScore,
      headroom:Math.round(headroom*10000)/10000,
      load:Math.round((ld.active+ld.recent)*1000)/1000,
      score:baseScore+windowDelta+headroom-loadPenalty-capPenalty,
      preferredDefault:false,
      defaultBoost:0,
      protected:false
    })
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
export function recoveryCandidates(names,quota,reserve={},fallback={},paused={}){
  return names.filter(name=>{
    const normal=reserve[name],floor=fallback[name],q=quota[name]
    if(paused[name]||!Number.isInteger(floor)||floor<0||!(normal>floor))return false
    if(Number.isFinite(q?.planRemaining))return q.planRemaining>floor&&q.planRemaining<=normal
    if(!Number.isFinite(q?.five)||!Number.isFinite(q?.week))return false
    const remaining=Math.min(q.five,q.week)
    return remaining>floor&&remaining<=normal
  })
}
