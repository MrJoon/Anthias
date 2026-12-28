import {randomInt,randomUUID} from 'node:crypto'
import {shouldPlan} from '../../public/plan-rules.js'
import {needsReview,smallTalk,explainOnly} from '../../public/planner.js'

export const providers=['Codex','Gemini']
const windows=['five','week']
const pct=v=>Number.isFinite(v)&&v>=0&&v<=100
const round=v=>Math.round(v*10000)/10000
export function reading(before,after,key,started,finished){
  const field=key==='plan'?'planRemaining':key
  const a=before?.[field],b=after?.[field],reset=key+'ResetAt'
  if(!pct(a)||!pct(b))return {reason:'미측정'}
  if(b>a)return {reason:'잔여량 증가'}
  const known=Number.isFinite(before[reset]),later=Number.isFinite(after[reset])
  if(key==='plan'&&!known&&!later)return {start:a,end:b,delta:round(a-b)}
  if(!known||!later)return {reason:'초기화 시각 미확인'}
  if(before[reset]!==after[reset]||before[reset]<=Math.max(started,finished))return {reason:'한도 창 변경'}
  return {start:a,end:b,reset:before[reset],delta:round(a-b)}
}

export function observe(job,before,after,finished=Date.now()){
  const used=[...new Set(job.steps.map(s=>s.name))]
  const rows={}
  for(const name of new Set([...used,...(job.trial?providers:[])])){
    rows[name]={}
    for(const key of name==='Grok'?['plan']:windows){
      const result=reading(before?.[name],after?.[name],key,job.started,finished)
      if(!used.includes(name)&&result.delta>0)result.reason='다른 사용 감지'
      rows[name][key]=result
    }
  }
  return {used,rows,finished}
}

// Randomize the first of two comparable requests. Never execute both arms
// on the same input, bypass a hold, or override an explicit model choice.
export function assignTrial(job,rows,baseline,jobs,before,flip=()=>randomInt(2)){
  const eligible=rows.slice(0,2)
  if(!baseline||job.crossReview||job.mode!=='Auto'||job.chat||(job.remote&&!job.directRequest)||job.resuming||job.boardTasks||
    job.model||job.defaultLlm||job.strategy!=='balanced'||job.rounds>1||job.hasAttachment||
    smallTalk(job.prompt)||explainOnly(job.prompt)||shouldPlan(job)||needsReview(job)||
    eligible.length!==2||eligible.some(r=>r.deferred||!providers.includes(r.name)))return
  if(!windows.some(k=>providers.every(n=>pct(before?.[n]?.[k])&&before[n][k+'ResetAt']>job.started)))return
  const control=baseline==='score'?eligible.reduce((a,b)=>a.score>=b.score?a:b):eligible.find(r=>r.name===baseline)
  if(!control)return
  const stratum=[job.remote?'remote':'local',job.category,job.prompt.length<80?'short':'long',job.effort,!!job.repair].join('/')
  const history=jobs.filter(j=>j.projectId===job.projectId&&j.trial?.stratum===stratum&&j.trial.baseline===baseline)
  const counts=new Map()
  for(const j of history)counts.set(j.trial.pair,(counts.get(j.trial.pair)||0)+1)
  const prior=history.find(j=>counts.get(j.trial.pair)===1&&job.started-j.started<7*86400000)?.trial
  const arm=prior?(prior.arm==='auto'?'control':'auto'):flip()?'auto':'control'
  const trial={baseline,arm,stratum,pair:prior?.pair||randomUUID(),auto:rows[0].name,control:control.name}
  if(arm==='control'){
    rows.splice(rows.indexOf(control),1)
    rows.unshift({...control,reason:'한도 비교 · '+(baseline==='score'?'기본 점수':baseline+' 우선')})
  }
  return trial
}

function success(j){
  return j.status==='완료'&&j.validation?.ok===true&&!j.validation.unverified&&(!j.undone||!!j.applied)&&
    !j.quality?.evidence?.verdicts?.some(v=>v.status==='미충족')
}
function exclude(j,key){
  if(j.resuming||j.turns?.length||j.directives?.length||j.round>1)return '재개·추가 지시'
  if(!j.meter||j.meter.reason)return j.meter?.reason||'조회 대기'
  if(!j.meter.used.length||j.meter.used.some(n=>!providers.includes(n)))return '대상 밖 호출'
  for(const n of providers){
    const r=j.meter.rows[n]?.[key]
    if(r?.reason||!Number.isFinite(r?.delta))return r?.reason||'미측정'
  }
}
function armStats(group,key){
  const wins=group.filter(success).length
  const totals=providers.map(n=>round(group.reduce((v,j)=>v+j.meter.rows[n][key].delta,0)))
  return {wins,totals,perWin:wins?round((totals[0]+totals[1])/wins):null}
}

function observedUsage(jobs,name,key){
  const seen=jobs.filter(j=>j.meter&&(j.meter.used||j.steps?.map(s=>s.name)||[]).includes(name))
  const reasons={}
  const valid=[]
  let remote=0
  for(const job of seen){
    const sample=job.meter.rows?.[name]?.[key]
    const reason=job.meter.reason||sample?.reason||(!Number.isFinite(sample?.delta)?'미측정':'')
    if(reason){reasons[reason]=(reasons[reason]||0)+1;continue}
    valid.push(sample)
    if(job.remote)remote++
  }
  const legacy=key==='plan'?[]:jobs.filter(j=>!j.meter&&j[key==='five'?'quotaUsed':'weekUsed']?.[name]>0)
  return {count:valid.length,seen:seen.length,reasons,remote,unchanged:valid.filter(r=>r.delta===0).length,
    used:round(valid.reduce((v,r)=>v+r.delta,0)),legacy:legacy.length,
    legacyDelta:round(legacy.reduce((v,j)=>v+j[key==='five'?'quotaUsed':'weekUsed'][name],0))}
}

export function report(jobs,baseline){
  const observed={}
  for(const name of providers){
    observed[name]={}
    for(const key of windows)observed[name][key]=observedUsage(jobs,name,key)
  }
  const plan=observedUsage(jobs,'Grok','plan')
  const groups=new Map()
  for(const j of jobs){
    if(!j.trial||j.trial.baseline!==baseline)continue
    const group=groups.get(j.trial.pair)||{}
    group[j.trial.arm]=j
    groups.set(j.trial.pair,group)
  }
  const results={}
  for(const key of windows){
    const reasons={},pairs=[]
    for(const {auto,control} of groups.values()){
      const reason=(!auto||!control)?'짝 대기':exclude(auto,key)||exclude(control,key)
      if(reason){reasons[reason]=(reasons[reason]||0)+1;continue}
      pairs.push({auto,control})
    }
    // When both recommendations match for both requests, any consumption
    // difference is noise. Keep these pairs in coverage, not the effect size.
    const informative=pairs.filter(p=>[p.auto,p.control].some(j=>j.trial.auto!==j.trial.control))
    const stats=arm=>armStats(informative.map(p=>p[arm]),key)
    const auto=stats('auto'),control=stats('control')
    const count=pairs.length
    const different=pairs.flatMap(p=>[p.auto,p.control]).filter(j=>j.trial.auto!==j.trial.control).length
    let change=null
    if(informative.length>=20&&control.perWin>0&&auto.perWin>0&&Math.min(auto.wins,control.wins)>=10&&
      Math.min(...[auto,control].map(s=>s.totals[0]+s.totals[1]))>=10){
      change=round(100*(1-auto.perWin/control.perWin))
    }
    results[key]={count,informative:informative.length,reasons,auto,control,change,different}
  }
  return {observed,results,plan}
}
