import {TALK_ROLE,USER_ROLE,SYNTHESIS,talkConsensus} from '../talk/talk.js'
import {messagesFor} from './notify-language.js'
import {agents} from '../../providers/index.js'
import {cleanReason,noticeReason} from '../jobs/failure-guidance.js'

const limit=(text,max=140)=>text.length<=max?text:text.slice(0,max-1).replace(/[\uD800-\uDBFF]$/,'').trimEnd()+'…'
const currentSteps=job=>Array.isArray(job.steps)?job.steps.slice(job.resumes?.at(-1)??0):[]

// Only compare explicit choices. A different explanation or an agreement badge
// alone says nothing about whether an AI changed its preferred option.
function choice(text){
  if(typeof text!=='string')return ''
  const first=text.trim().split(/[.!?。！？\r\n]/,1)[0].replace(/^[#>\s*-]+/,'').replace(/\*\*|`/g,'').trim()
  if(!first||first.length>120||/(?:않|아니|없|반대|\b(?:not|never|instead of)\b)/i.test(first))return ''
  const ko=first.replace(/^(?:(?:저는|제가|나는|지금은|이제는?|여전히|다시|역시|개인적으로|우선|이번에는?)\s+)+/,'')
    .replace(/^\S+보다(?:는)?\s+/,'')
  const match=ko.match(/^([\p{L}\p{N} -]{1,24}?)[을를]\s*(?:(?:더|가장|적극|강력히)\s*)?(?:추천|선호|선택|제안|지지)/u)
    ||ko.match(/^([\p{L}\p{N} -]{1,24}?)[이가]\s*(?:(?:더|가장|제일)\s*)?(?:좋|낫|맞|적합|최선)/u)
    ||ko.match(/^([\p{L}\p{N} -]{1,24}?)(?:으)?로\s*(?:바꾸|바꿉|변경|전환)/u)
    ||ko.match(/^제 (?:선택|의견)은\s+([\p{L}\p{N} -]{1,24}?)입니다$/u)
    ||first.match(/^(?:I\s+(?:(?:now|still|would|strongly)\s+)*(?:choose|prefer|recommend|support|vote for|pick)|my choice is)\s+([a-z\d -]{1,24})$/i)
  const label=match?.[1].trim()
  return label&&cleanReason(label)===label?label:''
}

// A statement that says outright it gives up or changes its earlier view. Most changes read like this,
// while the first sentences rarely name both options in a comparable form.
const REVISED=/철회|입장을?\s*(?:바꿉|바꾸|바꿨|수정|고칩|고쳤)|생각을\s*바꿨|의견을\s*(?:바꿉|바꿨|고칩|수정)|기본값(?:으로|에서)\s*거둡|거두겠|\b(?:I\s+(?:now\s+)?(?:change|revise|withdraw)|changing my (?:view|position)|I changed my)\b/i
const revised=text=>typeof text==='string'&&REVISED.test(text)

function changedPosition(before,after){
  const from=choice(before),to=choice(after)
  if(!from||!to)return ''
  const key=s=>s.toLowerCase().replace(/[ -]/g,'')
  const a=key(from),b=key(to)
  if(a.includes(b)||b.includes(a))return ''
  const words=s=>s.toLowerCase().split(/[ -]+/)
  if(words(from).some(word=>word.length>1&&words(to).includes(word)))return ''
  // Long phrases are clauses rather than options; the AI still changed, so only its name is shown.
  return from.length>10||to.length>10?'*':from+'→'+to
}

export function talkRoundSummary(job,round,language='ko'){
  if(!Number.isSafeInteger(round)||round<1||!Array.isArray(job?.steps)||job.talkStyle==='critique')return ''
  const previous=new Map(),current=new Map()
  let steered=false
  for(const step of currentSteps(job)){
    if(step?.status!=='완료')continue
    if(step.role===USER_ROLE&&step.round===round)steered=true
    if(step.role!==TALK_ROLE||step.talkPart||typeof step.name!=='string'||!Object.hasOwn(agents,step.name))continue
    if(step.round===round)current.set(step.name,step)
    if(round>1&&step.round===round-1)previous.set(step.name,step)
  }
  const copy=messagesFor(language).talk
  let agree=0,disagree=0
  const changes=[]
  for(const [name,step] of current){
    if(step.stance==='agree')agree++
    if(step.stance==='disagree')disagree++
    const change=changedPosition(previous.get(name)?.text,step.text)
    if(change)changes.push(change==='*'?name:name+'('+change+')')
    else if(round>1&&revised(step.text))changes.push(name)
  }
  const result=[round===1?copy.opening(current.size):copy.round(round,agree,disagree)]
  if(steered)result.push(copy.steered)
  if(changes.length)result.push(copy.changed+changes.join(', '))
  const line=result.join(' · ')
  return line.length<=140?line:result.slice(0,-1).join(' · ')+'\n'+limit(result.at(-1))
}

// A summary often opens its open-points section by saying the conclusion itself is settled.
const SETTLED=/(?:결론|핵심|정면|큰\s*방향).{0,20}이견(?:이|은)?\s*(?:없|없음)|이견(?:이|은)?\s*없(?:습니다|음|다)?[.。]?\s*(?:아래|다음|세부)|no (?:real |fundamental )?disagreement (?:on|about) the (?:conclusion|main point)/i
function disagreements(text){
  let inside=false,count=0,bullets=0,settled=false,first=true
  // Points a summary lists as raised by only some AIs were never contested, so they are not disagreements.
  const PARTIAL=/일부만\s*(?:언급|말)|전원\s*합의(?:는|로)?\s*(?:아님|확인되지)|mentioned by only some|not confirmed by all/i
  let partial=false
  for(let raw of text.split(/\r?\n/)){
    // Nested items explain or group the point above them.
    const nested=/^\s{2,}\S/.test(raw)
    let line=raw.trim().replace(/\*\*|`/g,'')
    if(!inside){
      const head=line.match(/^#{1,6}\s*남은\s*이견(?:\s*[:：]\s*(.*))?$/)
      if(!head)continue
      inside=true
      line=head[1]||''
    }else if(/^#{1,6}\s/.test(line))break
    const item=line.replace(/^(?:[-*•+]|\d+[.)])\s+/,'').trim()
    if(first&&item){
      first=false
      if(SETTLED.test(item)){settled=true;continue}
    }
    if(nested)continue
    partial=PARTIAL.test(item)
    if(partial)continue
    if(!item||/^(?:[-–—]+|(?:남은\s*)?(?:이견이?\s*)?(?:없음|없습니다|없다)|해당\s*없음|none|n\/a|no disagreements?)[.。]?$/i.test(item))continue
    if(item!==line)bullets++
    count++
  }
  // Wrapped explanations in a list do not create more points of disagreement.
  return {count:bullets||count,settled}
}

function reason(job,language,copy){
  if(job.stoppedByUser)return copy.userStop
  const note=typeof job.note==='string'?job.note:''
  if(note.includes('합의 정리에 실패'))return copy.summaryFailed
  if(/합의를 정리하지 않았|단독 의견입니다|토의 참여 기준을 충족하는 AI가 2개 미만/.test(note))return copy.tooFew
  if(note.includes('수정 답변을 받지 못해'))return copy.noRevision
  if(note.includes('검토할 원래 답변을 찾을 수 없'))return copy.noTarget
  return noticeReason(job,language)||(job.status==='검토 필요'?copy.incomplete:copy.interrupted)
}

export function talkDoneSummary(job,language='ko'){
  if(!job)return ''
  const messages=messagesFor(language),copy=messages.talk
  if(job.status!=='완료'){
    const title=job.status==='중단'?copy.stopped:job.status==='검토 필요'?copy.review:messages.terminal[job.status]
    return title?limit(title+' · '+reason(job,language,copy)):''
  }
  if(job.talkStyle==='critique')return copy.done
  const steps=currentSteps(job)
  const closing=steps.findLast(s=>s?.role===TALK_ROLE&&s.talkPart===SYNTHESIS&&s.status==='완료'&&typeof s.text==='string'&&s.text.trim())
  const agreed=talkConsensus({...job,steps:closing?[closing]:[]})
    .map(line=>limit(cleanReason(line),100)).filter(line=>line&&!/\[비공개\]|\[제외\]/.test(line))
  const open=disagreements(closing?.text||'')
  const header=copy.done+' · '+(open.settled?copy.details(open.count):copy.remaining(open.count))
  return [header,...(agreed.length?agreed:[copy.noConsensus]),...(job.extendable?[copy.extend]:[])].join('\n')
}
