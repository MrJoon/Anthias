import fs from 'node:fs'
import {lockOf} from '../../public/planner.js'
import {textMask} from '../projects/history.js'

/* Models this account cannot use. The model lists of the CLIs do not say so, so a lock is learned from a run that
   asked for a model by name and was refused because of the plan. It ends after a day, as a plan can change. */
export const LOCK_MS=24*3600000
const REASON=160,MODEL=80
// A refusal is the whole answer. A longer answer comes from a model that did run and may only quote such words.
const ANSWER=2000
const REFUSED=[
  /requires (usage )?credits/i,
  /not available (on|for|with) your (plan|account|subscription)/i,
  /upgrade your plan/i,
  /(do|does) not have access to (the )?model/i,
  /model\b.{0,60}\bis not supported when using/i
]
// A limit that was reached lifts by itself and has its own handling, even when the message also offers an upgrade.
const LIMIT=/rate.?limit|too many requests|resource_exhausted|insufficient_quota|out of credits|\b(?:limits?|quota)\b.{0,20}\b(?:reached|exceeded|exhausted|hit)\b|\b(?:reached|exceeded|exhausted|hit|used up)\b.{0,40}\b(?:limits?|quota)\b|\bresets? (?:at|in|on)\b/i

// The line in which a failed run refused the model, or '' when it failed for another reason.
export function modelRefusal(answer='',errors=''){
  const texts=[answer.length>ANSWER?'':answer,errors.slice(-ANSWER)]
  if(texts.some(text=>LIMIT.test(text)))return ''
  return texts.flatMap(text=>text.split(/\r?\n/)).find(line=>REFUSED.some(re=>re.test(line)))?.trim()||''
}

export function createModelLocks({path,now=Date.now}){
  const mask=textMask()
  let locks=[]
  const valid=lock=>typeof lock?.agent==='string'&&typeof lock.model==='string'&&typeof lock.reason==='string'&&Number.isFinite(lock.until)
  try{
    const saved=JSON.parse(fs.readFileSync(path,'utf8'))
    if(Array.isArray(saved))locks=saved.filter(valid).map(({agent,model,reason,until})=>({agent,model,reason,until}))
  }catch{/* nothing learned yet */}
  const save=()=>{
    try{
      fs.writeFileSync(path+'.tmp',JSON.stringify(locks),{mode:0o600})
      fs.renameSync(path+'.tmp',path)
    }catch{console.error('모델 잠금 저장 실패')}
  }
  const list=()=>{
    const left=locks.filter(lock=>lock.until>now())
    if(left.length<locks.length){
      locks=left
      save()
    }
    return locks
  }
  return {
    list,
    get:(agent,model)=>lockOf(list(),agent,model),
    // Remembers a refusal. The text is masked before it is cut, so no part of a secret is left at the end.
    learn(agent,model,line){
      if(!model||model.length>MODEL)return
      const reason=mask(line).replace(/[\s\p{Cc}]+/gu,' ').trim().slice(0,REASON)
      locks=[...list().filter(lock=>lock.agent!==agent||lock.model!==model),{agent,model,reason,until:now()+LOCK_MS}]
      save()
    }
  }
}
