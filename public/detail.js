import {renderReply} from './prose.js'
import {statusLabel,SPARE_REASON} from './allocation.js'
import {english,label as tr} from './language.js'
import {authorsOf,efforts,isEditableRequest,lockOf,publishBlock,validModel} from './planner.js'
export {isEditableRequest}
import {depthLabel,difficultyLabel} from './depth.js'
import {formatLocalTime,pauseWindowText,slotBlockReason} from './conductor.js'
import {reactionView} from './routing.js'

// The task detail page reads conclusion first, then evidence, then technical data.
const EVIDENCE=['계획','검토','재검토']
const MODES={Review:'개발 + 검토',Parallel:'병렬 개발',Discuss:'다중 논의',Talk:'토의'}
// Labels the server writes on Talk turns (talk.js).
const TALK_ROLE='토의 의견',REVISER='수정 답변',SYNTHESIS='합의 정리',CHECK='합의 확인'
// What the user added while a Talk was running. Such a step has a `speaker` and no `name`, as it is no AI's.
export const isUserTurn=step=>step?.role==='user'
// The reason the server writes for an AI without enough quota for a Talk (talk.js).
const TALK_QUOTA='talk-quota'
const expanded=new Set()
function add(parent,tag,cls,text){
  const n=document.createElement(tag)
  if(cls)n.className=cls
  if(text!=null)n.textContent=text
  parent.append(n)
  return n
}

export function finalStep(job){
  // The check after round 1 of a Talk only decides whether to go on, so it is no answer.
  const steps=(job.steps||[]).filter(s=>!isUserTurn(s)&&s.talkPart!==CHECK)
  // A failed revision only holds an error, so the critique that was received is shown instead.
  const said=job.mode==='Talk'&&steps.findLast(s=>s.status==='완료'&&s.text)
  if(said)return said
  return steps.findLast(s=>s.role==='합의'&&s.text)||steps.findLast(s=>s.text&&!EVIDENCE.includes(s.role))||steps.findLast(s=>s.text)
}

export const modeLabel=job=>job.chat?tr('대화'):job.mode==='Talk'&&job.talkStyle==='critique'?tr('토의 · 적대적 검토'):MODES[job.mode]?tr(MODES[job.mode]):job.mode==='Auto'?'Auto':job.mode

export function clientLabel(client){
  if(!client||typeof client!=='object')return ''
  const app=typeof client.app==='string'?client.app.trim():''
  const agent=typeof client.agent==='string'?client.agent.trim():''
  return [app,agent].filter(Boolean).join(' · ')
}

export function requestedFrom(job){
  const label=clientLabel(job?.client)
  if(label)return label
  if(job?.source==='orca')return tr('Orca 동기화')
  return ''
}

// The model and effort a step really used. Older steps may have neither, and Grok's CLI takes no effort.
export function specification(step){
  const effort=step?.effort||(step?.name==='Grok'&&step.role===TALK_ROLE?'CLI 기본값':'')
  return [step?.model,effort].filter(v=>typeof v==='string'&&v).map(tr).join(' · ')
}
// Both turns of a critique share one role, so the part each one played is named instead.
export const stepTitle=(job,step)=>job.mode==='Discuss'?step.name:
  [tr(isUserTurn(step)?'사용자':step.talkPart||step.role),...(Number.isInteger(step.round)?[tr(step.round+'라운드')]:[]),step.name].filter(Boolean).join(' · ')
// Opinions and a critique left without a revision are not a final answer.
export const isFinalAnswer=step=>step?.role!==TALK_ROLE||[REVISER,SYNTHESIS].includes(step.talkPart)

export function elapsed(ms){
  const s=Math.max(0,Math.round(ms/1000)),m=Math.floor(s/60)
  return english()?(m?m+'m ':'')+s%60+'s':(m?m+'분 ':'')+s%60+'초'
}

// Whole minutes are enough where the exact time is one click away.
const roughly=ms=>{
  const s=Math.max(0,Math.round(ms/1000)),m=Math.round(s/60)
  return s<60?english()?s+'s':s+'초':english()?m+'m':m+'분'
}

function fold(parent,key,body,long){
  if(!long)return
  const toggle=add(parent,'button','light detail-more')
  toggle.type='button'
  const sync=()=>{
    const open=expanded.has(key)
    body.classList.toggle('is-clamped',!open)
    toggle.textContent=tr(open?'접기':'전체 보기')
    toggle.setAttribute('aria-expanded',String(open))
  }
  // Length is only a guess; once laid out, drop the button when nothing is actually cut off.
  if(window.ResizeObserver)new window.ResizeObserver(()=>{
    if(body.clientHeight&&!expanded.has(key)){
      const cut=body.scrollHeight>body.clientHeight+2
      toggle.hidden=!cut
      body.classList.toggle('is-cut',cut)
    }
  }).observe(body)
  toggle.onclick=()=>{expanded.has(key)?expanded.delete(key):expanded.add(key);sync()}
  sync()
}

const plain=text=>String(text||'').replace(/\*\*|`/g,'')
const tone=job=>{
  const s=statusLabel(job)
  return s==='완료'?'is-ok':['실행 중','대기열'].includes(s)?'is-live':['실패','중단','검증 실패','시간 종료'].includes(s)?'is-bad':'is-warn'
}

// Verdicts come only from the server's own evaluation; an unparsed review is never shown as met.
export const verdictsOf=job=>Array.isArray(job.quality?.evidence?.verdicts)?job.quality.evidence.verdicts:[]

export const DIRTY_SKIP_KEY='anthias.dirty.skip'

export function normalizeSourceDirty(sourceDirty){
  const count=Number(sourceDirty?.count)
  if(!Number.isFinite(count)||count<=0)return {count:0,files:[]}
  const files=Array.isArray(sourceDirty.files)
    ?sourceDirty.files.filter(f=>typeof f==='string'&&f.trim()).slice(0,5)
    :[]
  return {count:Math.round(count),files}
}

export function shouldWarnDirtySource({state,sourceDirty,prompt,mode='Auto',chat=false,resolve=false,boardTasks,suppressed=false}={}){
  if(suppressed||mode==='Talk')return false
  const dirty=normalizeSourceDirty(sourceDirty??state?.sourceDirty)
  if(dirty.count<=0)return false
  return isEditableRequest({prompt,mode,chat,resolve,boardTasks})
}

export function dirtyConfirmMessage(count){
  const n=Number(count)
  if(!Number.isFinite(n)||n<=0)return ''
  return `원본에 커밋하지 않은 변경 ${Math.round(n)}개가 있습니다. AI는 마지막 커밋 기준으로 작업하고, 반영 전에 정리해야 합니다.`
}

export function dirtyConfirmSummary(sourceDirty){
  const {count,files}=normalizeSourceDirty(sourceDirty)
  if(count<=0)return null
  return {
    count,
    message:dirtyConfirmMessage(count),
    files,
    more:files.length?Math.max(0,count-files.length):0
  }
}

export function dirtyAtStartLine(job){
  const count=Number(job?.dirtyAtStart?.count)
  if(!Number.isFinite(count)||count<=0)return ''
  return `원본에 커밋하지 않은 변경 ${Math.round(count)}개가 있는 상태로 시작했습니다.`
}

export function renderDirtyAtStart(parent,job){
  const text=dirtyAtStartLine(job)
  if(!text)return null
  return add(parent,'p','detail-dirty-start',tr(text))
}

// Shown on a task that waited for a quota reset before it started.
export function limitStartLine(job){
  if(!job?.limitWait||!job.started||job.status==='대기열')return ''
  const checks=Math.round(Number(job.limitWait.attempts))||0
  return checks>0?`사용량 리셋을 기다린 뒤 시작했습니다. 5분 뒤로 미룬 횟수 ${checks}번.`:'사용량 리셋을 기다린 뒤 시작했습니다.'
}

export const CONTEXT_DECISION_LABELS=Object.freeze({
  'new-topic':'주제 전환',
  continue:'이어가기',
  normal:'일반'
})

// Remote screens may receive the length without a decision; older tasks have no contextInfo.
export function contextInfoLine(job){
  const chars=job?.contextInfo?.chars
  if(!Number.isFinite(chars)||chars<0)return ''
  const {decision}=job.contextInfo
  const text=`전달한 맥락 ${Math.round(chars).toLocaleString('en')}자`
  return Object.hasOwn(CONTEXT_DECISION_LABELS,decision)?`${text} · ${CONTEXT_DECISION_LABELS[decision]}`:text
}

// Which other chats the AI was told about, so the user can see why it knew something.
export function otherChatsLine(job){
  const {chars,chats}=job?.contextInfo||{}
  const titles=Array.isArray(chats)?chats.filter(title=>typeof title==='string'&&title):[]
  // Without any characters nothing reached an AI.
  return titles.length&&chars>0?tr('참고한 다른 대화')+' · '+titles.map(title=>title==='기본'?tr(title):title).join(' / '):''
}

const VALIDATION_REASONS=Object.freeze({
  passed:'테스트 통과',
  failed:'테스트 실패',
  tests_failed:'테스트 실패',
  test_failed:'테스트 실패',
  timeout:'테스트 시간 초과',
  tests_timeout:'테스트 시간 초과',
  test_timeout:'테스트 시간 초과',
  aborted:'검증 중단',
  error:'테스트 실행 오류',
  syntax_failed:'구문 검사 실패',
  syntax_error:'구문 검사 실패',
  syntax:'구문 검사 실패',
  diff_failed:'패치 형식 오류',
  conflict:'충돌 표시 남음',
  not_enabled:'테스트 미실행',
  no_test_script:'테스트 스크립트 없음',
  no_package_json:'package.json 없음',
  invalid_package_json:'package.json 오류',
  unverified:'검사 대상 없음'
})

function validationReasonLabel(code){
  if(typeof code!=='string')return ''
  const key=code.trim()
  if(!key)return ''
  return Object.hasOwn(VALIDATION_REASONS,key)?tr(VALIDATION_REASONS[key]):''
}

function validationCheckedText(checked){
  if(typeof checked==='number'&&Number.isFinite(checked)&&checked>=0)return tr(`${Math.round(checked)}개 파일`)
  if(Array.isArray(checked))return checked.filter(f=>typeof f==='string'&&f.trim()).join(', ')
  if(typeof checked==='string'&&checked.trim())return checked.trim()
  return ''
}

function validationIssueCount(validation){
  const raw=typeof validation?.issueCount==='number'?validation.issueCount
    :typeof validation?.issues==='number'?validation.issues
    :Array.isArray(validation?.issues)?validation.issues.length
    :NaN
  return Number.isFinite(raw)&&raw>0?Math.round(raw):0
}

export function validationDetailParts(validation){
  if(!validation||typeof validation!=='object')return []
  const rawSummary=typeof validation.summary==='string'?validation.summary.trim():''
  if(rawSummary){
    const cleaned=rawSummary.replace(/^(?:검증 (?:통과|실패)|미검증)[:：]\s*/,'').trim()
    return cleaned?[tr(cleaned)]:[]
  }
  const parts=[]
  const tests=validation.tests&&typeof validation.tests==='object'?validation.tests:null
  let reason=''
  if(!validation.ok){
    if(validation.syntaxOk===false)reason=tr('구문 검사 실패')
    else if(tests?.timedOut===true)reason=tr('테스트 시간 초과')
    else if(tests?.ran===true&&tests.ok===false)reason=validationReasonLabel(tests.reason)||tr('테스트 실패')
    else if(typeof validation.reason==='string'&&validation.reason.trim())reason=validationReasonLabel(validation.reason)
    else if(typeof tests?.reason==='string'&&tests.reason.trim()&&!['not_enabled','no_test_script','no_package_json','invalid_package_json','passed'].includes(tests.reason)){
      reason=validationReasonLabel(tests.reason)
    }
  }else if(validation.unverified){
    if(typeof validation.reason==='string'&&validation.reason.trim())reason=validationReasonLabel(validation.reason)
    else if(typeof tests?.reason==='string'&&tests.reason.trim())reason=validationReasonLabel(tests.reason)
  }else{
    if(tests?.ran===true&&tests.ok===true)reason=tr('테스트 통과')
    else if(typeof validation.reason==='string'&&validation.reason.trim()&&validation.reason!=='passed')reason=validationReasonLabel(validation.reason)
    else if(typeof tests?.reason==='string'&&tests.reason.trim()&&tests.reason!=='not_enabled')reason=validationReasonLabel(tests.reason)
  }
  if(reason)parts.push(reason)
  const checkedText=validationCheckedText(validation.checked)
  if(checkedText)parts.push(checkedText)
  const issueCount=validationIssueCount(validation)
  if(!validation.ok&&issueCount>0)parts.push(tr(`문제 ${issueCount}건`))
  return parts
}

// Why a finished task could not be checked, short enough for one line of the conversation list.
export function unverifiedReason(validation){
  if(!validation?.ok||!validation.unverified)return ''
  return validationReasonLabel(validation.reason)||validationReasonLabel(validation.tests?.reason)
    ||(typeof validation.summary==='string'?validationDetailParts(validation)[0]||'':'')
}

export function validationStatusLine(validation,{prefix=false}={}){
  if(!validation||typeof validation!=='object')return ''
  const head=validation.ok?(validation.unverified?'미검증':'검증 통과'):'검증 실패'
  const mark=prefix?(validation.ok?(validation.unverified?'! ':'✓ '):'✕ '):''
  const parts=validationDetailParts(validation)
  return [mark+tr(head),...parts].filter(Boolean).join(' · ')
}

// Problems go to `alerts`, so they can stay in sight while the rest is folded.
export function renderSummary(card,job,alerts=card){
  const head=add(card,'div','detail-head')
  add(head,'em','detail-status '+tone(job),tr(statusLabel(job)))
  const facts=[modeLabel(job)]
  if(job.depth&&!job.chat)facts.push((english()?'Work depth':'작업 강도')+' · '+depthLabel(job.depth,english()))
  if(!job.chat)facts.push(difficultyLabel(job,english()))
  if(job.started&&job.finished)facts.push(elapsed(job.finished-job.started))
  facts.push(new Date(job.date).toLocaleString(english()?'en':'ko',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))
  if(job.remote)facts.push(tr('원격'))
  if(job.risky)facts.push(tr('위험 작업'))
  if(job.routing?.resetsSoon)facts.push(job.routing.name+' · '+tr(SPARE_REASON))
  for(const f of facts)add(head,'span','',f)
  renderDirtyAtStart(card,job)
  const from=requestedFrom(job)
  if(from)add(card,'p','detail-note detail-client',tr('요청한 곳')+' · '+from)
  if(limitStartLine(job))add(card,'p','detail-note',tr(limitStartLine(job)))
  const contextLine=contextInfoLine(job)
  if(contextLine)add(card,'p','detail-note detail-context',tr(contextLine))
  if(otherChatsLine(job))add(card,'p','detail-note detail-others',otherChatsLine(job))

  const guidance=normalizeGuidance(job)
  const note=typeof job.note==='string'&&job.note&&!(guidance&&job.note.trim()===guidance.reason)?job.note:''
  const verdicts=verdictsOf(job),open=verdicts.filter(v=>v.status==='미충족')
  const failed=job.validation&&!job.validation.ok
  const unverified=Boolean(job.validation?.ok&&job.validation.unverified)
  const blocked=publishBlock(job,{acceptUnverified:true})
  const riskyBlocked=blocked?.code==='risky_unreviewed'
  if(open.length||note||failed||unverified||riskyBlocked){
    const alert=add(alerts,'section','detail-alert'+(open.length||failed||riskyBlocked?' is-bad':''))
    if(open.length){
      add(alert,'b','',english()?'Push blocked · '+open.length+' unmet':'푸시 차단 · 미충족 '+open.length+'건')
      const list=add(alert,'ul')
      for(const v of open){
        const li=add(list,'li')
        const name=plain(v.item).split(/[:：]\s/)[0]
        if(v.item!==v.reason&&name&&name.length<=80)add(li,'b','',name)
        add(li,'span','',plain(v.reason||v.item))
      }
      if(!job.remote)add(alert,'p','',tr('고쳐 달라고 요청한 뒤 다시 검토하세요.'))
    }
    if(riskyBlocked&&!open.length){
      add(alert,'b','',tr('푸시 차단 · 독립 검토 필요'))
      add(alert,'p','',tr(blocked.reason))
    }
    if(failed)add(alert,'b','',validationStatusLine(job.validation))
    if(unverified)add(alert,'b','',validationStatusLine(job.validation))
    // With open items listed, the generic push-block note would only repeat the heading.
    if(note&&!(open.length&&/푸시를 차단/.test(note)))add(alert,'p','',tr(note))
  }

  const unknown=verdicts.filter(v=>v.status==='미확인')
  if(unknown.length){
    const box=add(card,'section','detail-alert is-soft')
    add(box,'b','',tr('미확인 항목 '+unknown.length+'건'))
    const list=add(box,'ul')
    for(const v of unknown.slice(0,3)){
      const li=add(list,'li')
      const name=plain(v.item).split(/[:：]\s/)[0]
      if(v.item!==v.reason&&name&&name.length<=80)add(li,'b','',name)
      add(li,'span','',plain(v.reason||v.item))
    }
    if(unknown.length>3)add(box,'p','',tr('외 '+(unknown.length-3)+'건'))
  }

  const ask=add(card,'section','detail-request')
  add(ask,'h2','',tr('요청'))
  const text=add(ask,'p','detail-prompt',job.prompt)
  fold(ask,job.id+':q',text,job.prompt.length>140||job.prompt.split('\n').length>3)
}

const LANE_RESULTS={'검토 중':'Reviewing',통과:'Passed','수정 후 통과':'Passed after a fix',미충족:'Unmet',미확인:'Unconfirmed',건너뜀:'Review skipped',중단:'Stopped'}
const LANE_SKIPS={
  '변경한 파일이 없습니다.':'No files changed.',
  '검토를 맡을 다른 AI가 없습니다.':'No other AI could review it.',
  '예산에 도달했습니다.':'The budget was reached.',
  '다른 AI가 한도나 오류로 검토를 마치지 못했습니다.':'The other AIs could not finish the review because of a limit or an error.',
  '다른 AI가 한도 또는 인증 문제로 쉬고 있습니다.':'The other AIs are paused by a limit or sign-in problem.'
}
// The cross-review each lane of a split task got. Older tasks and Lean have none.
export function laneReviews(job){
  return (Array.isArray(job?.parts)?job.parts:[]).flatMap((part,i)=>{
    if(!part?.review?.status)return []
    const lane=(part.index??i)+1,{reviewer,reason,unmet}=part.review
    // A task stopped during a review leaves the lane as it was.
    const status=part.review.status==='검토 중'&&job.status!=='실행 중'?'중단':part.review.status
    const developers=[...new Set((job.steps||[]).filter(s=>s?.lane===lane&&['개발','수정'].includes(s.role)&&s.status==='완료').map(s=>s.name))]
    return [{lane,title:part.title||'',developers,...(reviewer?{reviewer}:{}),status,...(reason?{reason}:{}),...(unmet?{unmet}:{})}]
  })
}
export function laneReviewLine({lane,title,developers,reviewer,status,reason,unmet},en=false){
  return [(en?'Lane ':'레인 ')+lane,title,developers.length&&(en?'Developed by ':'개발 ')+developers.join(', '),reviewer&&(en?'Reviewed by ':'검토 ')+reviewer,
    (en&&LANE_RESULTS[status]||status)+(unmet?' '+unmet+(en?'':'건'):''),en&&LANE_SKIPS[reason]||reason].filter(Boolean).join(' · ')
}
export function renderLaneReviews(card,job){
  const rows=laneReviews(job)
  if(!rows.length)return
  const box=add(card,'section','detail-lanes')
  add(box,'h2','',english()?'Lane reviews':'레인별 교차 검토')
  const list=add(box,'ul')
  for(const row of rows)add(list,'li','',laneReviewLine(row,english()))
  return box
}

// Work split into lanes stays in separate folders until it merges; list it instead of an empty result.
export function renderHold(card,job){
  if(job.status!=='통합 보류'||!job.hold?.lanes?.length)return
  const {conflicts=[],lanes}=job.hold
  const box=add(card,'section','detail-alert detail-hold')
  if(conflicts.length){
    add(box,'b','',tr('충돌 파일'))
    const list=add(box,'ul')
    for(const {file,lanes} of conflicts)add(list,'li','',file+' · '+lanes.map(n=>tr('레인 '+n)).join(', '))
  }
  add(box,'b','',tr('통합하지 못한 레인별 결과'))
  const list=add(box,'ul')
  for(const {lane,title,dir,files} of lanes){
    const li=add(list,'li')
    add(li,'b','',tr('레인 '+lane)+' · '+title)
    add(li,'span','',!files?tr('변경 파일을 확인할 수 없습니다.'):files.length?tr('변경 파일 '+files.length+'개')+': '+files.join(', '):tr('변경된 파일이 없습니다.'))
    if(dir)add(li,'code','',dir)
  }
  return box
}

function renderExtend(parent,job,onExtend){
  if(!onExtend||job.mode!=='Talk'||job.talkStyle==='critique'||job.status!=='완료'||job.extendable!==true)return
  const button=add(parent,'button','light talk-extend',tr('연장 논의'))
  button.type='button'
  button.onclick=async()=>{
    button.disabled=true
    try{await onExtend(job.id)}
    finally{button.disabled=false}
  }
}

// Copies an answer as text. Browsers without a clipboard get no button.
export function copyButton(parent,read){
  if(!globalThis.navigator?.clipboard?.writeText)return null
  const copy=add(parent,'button','light copyReply',tr('복사'))
  copy.type='button'
  copy.setAttribute('aria-label',tr('답변 복사'))
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(read());copy.textContent=tr('복사됨')}
    catch{copy.textContent=tr('복사 실패')}
    copy.classList.add('copied')
    setTimeout(()=>{copy.classList.remove('copied');copy.textContent=tr('복사')},1600)
  }
  return copy
}

export function renderAnswer(card,job,onExtend){
  const step=finalStep(job)
  if(!step||job.status==='실행 중')return
  const box=add(card,'section','detail-answer')
  add(box,'h2','',tr(step.role==='합의'?'합의 결과':step.role===TALK_ROLE?step.talkPart||TALK_ROLE:'최종 답변')+' · '+step.name)
  const body=add(box,'div','prose')
  renderReply(body,step.text)
  copyButton(box,()=>body.innerText??body.textContent)
  fold(box,job.id+':a',body,step.text.length>600||step.text.split('\n').length>12)
  renderExtend(box,job,onExtend)
  return step
}

// The spec verdicts keep their names; these words stand next to them.
const VERDICT_WORDS={충족:['✓','문제없음'],미충족:['!','고칠 곳'],미확인:['?','직접 확인 필요']}
export function renderVerdicts(card,job){
  const rows=verdictsOf(job)
  if(!rows.length)return
  const reviewer=reviewerOf(job)
  const box=add(card,'details','detail-verdicts')
  box.id='verdicts'+job.id
  const summary=add(box,'summary','',tr(reviewer&&!authorsOf(job.steps,job.parentAuthors).has(reviewer)?'다른 AI의 검토':'검토 판정'))
  for(const status of ['충족','미충족','미확인']){
    const n=rows.filter(v=>v.status===status).length
    if(n)add(summary,'span','verdict is-'+status,tr(status)+' '+n)
  }
  const list=add(box,'ul')
  for(const v of rows){
    const li=add(list,'li')
    const [icon,word]=VERDICT_WORDS[v.status]||VERDICT_WORDS.미확인
    add(li,'span','check-icon is-'+v.status,icon).setAttribute('aria-hidden','true')
    const text=add(li,'div','')
    add(text,'p','verdict-text',plain(v.reason||v.item))
    const head=add(text,'p','verdict-head')
    add(head,'b','is-'+v.status,tr(word))
    add(head,'span','verdict-name',tr(v.status))
    if(reviewer)add(head,'span','verdict-by',reviewer)
  }
  return box
}

// One card tells how a development task ended. Everything below reads the job record only, so a check that
// did not run is never shown as passed.
const unique=list=>[...new Set(list.filter(Boolean))]
const REVIEWS=['검토','재검토'],EDITS=['개발','수정']
const isDevelopment=job=>Boolean(job&&!job.chat&&!job.synced&&!['Talk','Discuss'].includes(job.mode))
const finishedReviews=job=>(job.steps||[]).filter(s=>s&&REVIEWS.includes(s.role)&&s.status==='완료'&&s.name)
// The verdicts of a task come from its latest review of the whole result.
const reviewerOf=job=>finishedReviews(job).findLast(s=>s.lane==null)?.name||''

export function peopleLine(job){
  if(!isDevelopment(job))return ''
  const writers=[...authorsOf(job.steps||[])],reviewers=unique(finishedReviews(job).map(s=>s.name))
  return [writers.length&&tr('작업한 AI')+' '+writers.join(', '),reviewers.length&&tr('검토한 AI')+' '+reviewers.join(', ')].filter(Boolean).join(' · ')
}

// What each AI did in a task, one line per part it played. A result is only named when the review says so.
export function peopleRows(job){
  if(!isDevelopment(job))return []
  const people=new Map(),review=(job.steps||[]).findLast(s=>REVIEWS.includes(s?.role)&&s.status==='완료'&&s.lane==null)
  for(const step of job.steps||[]){
    if(!step?.name||isUserTurn(step))continue
    if(!people.has(step.name))people.set(step.name,[])
    people.get(step.name).push(step)
  }
  return [...people].map(([name,steps])=>{
    const lines=[],done=roles=>steps.filter(s=>roles.includes(s.role)&&s.status==='완료'),live=roles=>steps.some(s=>roles.includes(s.role)&&s.status==='실행 중')
    const edits=done(EDITS),reviews=done(REVIEWS),last=reviews.at(-1)
    if(done(['계획']).length)lines.push('계획을 세웠어요')
    if(live(EDITS))lines.push('코드를 고치는 중이에요')
    else if(edits.length){
      const timed=edits.every(s=>Number.isFinite(s.started)&&Number.isFinite(s.finished))
      lines.push(tr('코드를 고쳤어요')+(timed?' · '+roughly(edits.reduce((sum,s)=>sum+s.finished-s.started,0)):''))
    }
    if(live(REVIEWS))lines.push('검토하는 중이에요')
    else if(last){
      const verdicts=Array.isArray(last.verdicts)?last.verdicts:last===review?verdictsOf(job):[]
      const count=status=>verdicts.filter(v=>v?.status===status).length
      const found=count('미충족')?`고칠 곳 ${count('미충족')}개`:count('미확인')?`직접 확인할 점 ${count('미확인')}개`:count('충족')?'문제 없음':''
      lines.push(tr('검토했어요')+(found?' · '+tr(found):''))
    }
    if(!lines.length)lines.push(steps.some(s=>s.status==='완료')?'확인했어요':steps.some(s=>s.status==='실행 중')?'AI가 작업 중':'끝내지 못했어요')
    return {name,lines:lines.map(tr)}
  })
}
export function renderPeople(parent,job){
  const rows=peopleRows(job)
  if(!rows.length)return null
  const box=add(parent,'section','result-people')
  add(box,'h4','',tr('함께한 AI'))
  const list=add(box,'ul')
  for(const {name,lines} of rows){
    const li=add(list,'li')
    add(li,'b','',name)
    for(const line of lines)add(li,'span','',line)
  }
  return box
}

const ENDED=new Set(['실패','중단','시간 종료','예산 도달','한도 도달','검증 실패','인증 필요','통합 보류'])
// What the owner can do with a task now, in plain words. Returns null when there is nothing to decide.
export function resultView(job,remote=false){
  if(!job||job.supersededBy)return null
  if(job.status==='승인 대기')return {kind:'approval',title:remote?'승인을 기다리고 있어요':'시작을 승인해 주세요',...(isDevelopment(job)?{step:0}:{})}
  if(!isDevelopment(job))return null
  if(ENDED.has(job.status))return {kind:'failed',title:'끝내지 못했어요',step:1}
  if(job.status!=='완료')return null
  if(job.applied)return {kind:'applied',title:'원본에 반영했어요',step:3}
  if(job.undone)return {kind:'undone',title:'반영을 되돌렸어요',step:2}
  if(statusLabel(job)==='보완 필요'){
    const left=verdictsOf(job).filter(v=>v.status==='미충족').length
    return {kind:'fix',title:left?`고칠 곳이 ${left}개 남았어요`:'고칠 곳이 남았어요',step:2}
  }
  if(job.changed!==true)return null
  // The change itself stayed on the computer that made it.
  if(job.imported)return {kind:'ready',title:'다른 Anthias에서 가져온 기록이에요',step:3}
  return {kind:'ready',step:2,title:statusLabel(job)==='검토 필요'?'다른 AI의 검토가 더 필요해요. 직접 확인해 주세요'
    :remote?'다 고쳤어요. 반영은 서버 PC나 소유자 기기에서 할 수 있어요':'다 고쳤어요. 확인하고 반영해 주세요'}
}

// At most one primary action. The server repeats every check when an action is sent.
export function resultActions(job,remote=false){
  const kind=resultView(job,remote)?.kind
  if(remote||!kind||kind==='approval'||!job.baseCommit||job.commit||job.parts&&!job.merged)return []
  const has=job.changed!==false
  const changes=rank=>has?[{id:'changes',label:'무엇이 바뀌었나요?',rank}]:[]
  const apply=rank=>has?[{id:'apply',label:'반영하기',rank}]:[]
  const redo=rank=>[{id:'redo',label:'다시 고쳐 줘',rank}]
  if(kind==='ready')return [...apply('primary'),...changes('secondary'),...redo('quiet')]
  if(kind==='fix')return [...redo('primary'),...apply('secondary'),...changes('quiet')]
  if(kind==='undone')return [...changes('secondary'),...redo('quiet')]
  if(kind==='applied')return changes('secondary')
  // The possible next steps of a failed task are listed with its reason.
  return [...(normalizeGuidance(job)?[]:[{id:'redo',label:'이어서 작업',rank:'primary'}]),...(job.changed===true?changes('secondary'):[])]
}
export function renderActions(parent,actions,job,onAction){
  if(!actions.length||!onAction)return null
  const row=add(parent,'div','result-actions')
  for(const {id,label,rank} of actions){
    const button=add(row,'button','is-'+rank,tr(label))
    button.type='button'
    button.dataset.result=id
    button.onclick=async()=>{
      if(button.disabled)return
      button.disabled=true
      try{await onAction(id,job)}
      finally{button.disabled=false}
    }
  }
  return row
}

// The number of tests that passed, read from the summary line of common test runners. Returns null when the
// output names none or more than one, and remote screens never receive the output.
const PASSED=[/^\s*(?:ℹ|#) pass (\d+)\s*$/gm,/^Tests:\s.*?(\d+) passed/gm,/^\s*Tests\s+(\d+) passed/gm,/^\s*(\d+) passing\b/gm,/^=+ .*?(\d+) passed\b/gm]
export function passedTests(tests){
  const output=typeof tests?.output==='string'?tests.output:''
  const counts=PASSED.flatMap(line=>[...output.matchAll(line)].map(m=>Number(m[1])))
  return counts.length===1?counts[0]:null
}
const clip=text=>{const letters=Array.from(plain(text).replace(/\s+/g,' ').trim());return letters.length>120?letters.slice(0,119).join('')+'…':letters.join('')}
function verdictText(v){
  const name=plain(v.item).split(/[:：]\s/)[0]
  return v.item&&v.item!==v.reason&&name.length<=80?clip(name+(v.reason?' — '+v.reason:'')):clip(v.reason||v.item)
}
// state: ok is confirmed, fix is open work, ask is for the owner to check.
export function resultChecks(job){
  const kind=resultView(job)?.kind
  if(!kind||kind==='approval')return []
  const rows=[],put=(state,text)=>rows.push({state,text})
  const tests=job.validation?.tests,ended=kind==='failed'
  if(tests?.ran===true&&tests.ok===true&&job.validation.ok){
    const count=passedTests(tests)
    if(count===0)put('ask',tr('실행된 테스트가 없어요'))
    else put('ok',tr(count?`테스트 ${count}개 모두 통과`:'테스트 모두 통과'))
  }else if(tests?.ran===true&&tests.ok===false)put('fix',tr(tests.timedOut?'테스트 시간 초과':'테스트 실패'))
  else if(!ended){
    const reason=validationReasonLabel(tests?.reason)
    put('ask',[tr('자동 테스트를 하지 않았어요'),tests?.reason!=='not_enabled'&&reason].filter(Boolean).join(' · '))
  }
  const steps=job.steps||[],verdicts=verdictsOf(job),authors=authorsOf(steps,job.parentAuthors)
  if(verdicts.length&&verdicts.every(v=>v.status==='충족')){
    // Only reviews of the final result count. An earlier one may have found what was fixed since.
    const last=steps.findLastIndex(s=>EDITS.includes(s?.role)&&s.status==='완료')
    const others=unique(finishedReviews({steps:steps.slice(last+1)}).filter(s=>s.lane==null&&s.independent!==false&&!authors.has(s.name)&&
      !(s.verdicts||[]).some(v=>v?.status==='미충족')&&(s.verdicts||!/\[미충족\]/.test(s.text||''))).map(s=>s.name))
    if(others.length)put('ok',tr(`다른 AI ${others.length}개가 검토해서 문제없음`))
    else put('ask',tr('만든 AI가 스스로 검토했고 다른 AI는 검토하지 않았어요'))
  }else if(!verdicts.length&&!ended){
    const reviews=finishedReviews(job)
    if(!reviews.length)put('ask',tr('다른 AI가 검토하지 않았어요'))
    else if(reviews.every(s=>s.lane!=null))put('ask',tr('나눈 작업만 검토했고 합친 결과는 검토하지 않았어요'))
    else put('ask',tr('검토 답변에서 판정을 찾지 못했어요'))
  }
  for(const v of verdicts)if(v.status==='미충족')put('fix',tr('고칠 곳')+' · '+verdictText(v))
  for(const v of verdicts)if(v.status==='미확인')put('ask',tr('직접 확인 필요')+' · '+verdictText(v))
  return rows
}
const CHECK_ICONS={ok:'✓',fix:'!',ask:'?'}
export function renderChecks(parent,job){
  const rows=resultChecks(job)
  if(!rows.length)return null
  const list=add(parent,'ul','result-checks')
  list.setAttribute('aria-label',tr('확인한 내용'))
  for(const {state,text} of rows){
    const li=add(list,'li','is-'+state)
    add(li,'span','check-icon',CHECK_ICONS[state]).setAttribute('aria-hidden','true')
    add(li,'span','',text)
  }
  return list
}
export function renderTracker(parent,view){
  if(!Number.isInteger(view?.step))return null
  const list=add(parent,'ol','result-steps')
  list.setAttribute('aria-label',tr('진행 단계'))
  for(const [i,label] of ['요청','AI 작업·검토','내가 확인'].entries()){
    const li=add(list,'li',i<view.step?'is-done':i===view.step?'is-current':'')
    if(i===view.step)li.setAttribute('aria-current','step')
    add(li,'span','step-mark',i<view.step?'✓':String(i+1)).setAttribute('aria-hidden','true')
    add(li,'span','',tr(label))
    if(i<view.step)add(li,'span','x-sr-only',' '+tr('완료'))
  }
  return list
}

// Title, one plain line and the main actions of the task page.
export function renderTop(card,job,{remote=false,onAction}={}){
  const top=add(card,'div','detail-top'),words=add(top,'div','detail-words')
  const lines=String(job.prompt||'').split('\n').map(line=>line.trim()).filter(Boolean),letters=Array.from(lines[0]||'')
  add(words,'h1','detail-title',letters.length>72?letters.slice(0,71).join('')+'…':letters.join('')||tr('작업 상세'))
  const view=resultView(job,remote)
  add(words,'p','detail-plain',tr(view?.title||(job.status==='실행 중'?['Talk','Discuss'].includes(job.mode)?'AI들이 의논 중':'AI가 작업 중':statusLabel(job))))
  // A state other than done keeps its name next to the plain words.
  if(statusLabel(job)!=='완료'&&view)add(words,'em','detail-status '+tone(job),tr(statusLabel(job)))
  // The changed files have their own button below.
  renderActions(top,resultActions(job,remote).filter(a=>a.id!=='changes'),job,onAction)
  return top
}

// files: undefined while loading, null when they could not be read.
export function fillFiles(box,files){
  box.querySelector('h2').textContent=tr(files?.length?`바뀐 파일 ${files.length}개`:'바뀐 파일')
  const body=box.querySelector('.detail-file-list')
  body.replaceChildren()
  if(!files?.length){
    add(body,'p','detail-note',tr(files===null?'바뀐 파일을 불러오지 못했습니다.':files?'변경된 파일이 없습니다.':'바뀐 파일을 확인하고 있습니다…'))
    return
  }
  const list=add(body,'ul')
  for(const {path,added,deleted} of files){
    const row=add(list,'li')
    add(row,'span','',path).setAttribute('translate','no')
    const count=add(row,'small','')
    if(added===null||deleted===null)count.textContent=tr('바이너리')
    else{
      add(count,'span','is-added','+'+added)
      add(count,'span','is-deleted','−'+deleted)
    }
  }
}
export function renderFiles(card,job,files,onCompare){
  const box=add(card,'section','detail-files')
  box.id='files'+job.id
  const head=add(box,'div','detail-files-head')
  add(head,'h2')
  const button=add(head,'button','light',tr('바뀐 코드 보기'))
  button.type='button'
  button.onclick=()=>onCompare(job)
  add(box,'div','detail-file-list')
  fillFiles(box,files)
  return box
}

// The stages of a development task with how long each took. The test record has a length but no time of day,
// so it stands after the last edit it belongs to.
export function timelineRows(job){
  if(!isDevelopment(job)||!job.steps?.length)return []
  const groups=[]
  for(const step of job.steps){
    if(!step?.role)continue
    const laned=step.lane!=null,last=groups.at(-1)
    // Each reviewer of the whole result has its own line.
    const same=!last?.laned&&last?.role===step.role&&(!REVIEWS.includes(step.role)||last.steps[0].name===step.name)
    const group=laned?groups.find(g=>g.laned&&g.role===step.role):same?last:undefined
    if(group)group.steps.push(step)
    else groups.push({role:step.role,laned,steps:[step]})
  }
  const rows=groups.map(({role,steps})=>{
    const live=steps.some(s=>s.status==='실행 중'),bad=steps.findLast(s=>s.status!=='완료')
    const timed=!live&&steps.every(s=>Number.isFinite(s.started)&&Number.isFinite(s.finished))
    return {label:role,names:unique(steps.map(s=>s.name)),status:live?'실행 중':bad?.status||'완료',
      ...(timed?{ms:Math.max(...steps.map(s=>s.finished))-Math.min(...steps.map(s=>s.started))}:{})}
  })
  if(job.validation&&job.status!=='실행 중'){
    const {tests}=job.validation,ran=tests?.ran===true
    const row={label:'자동 테스트',names:[],status:ran?tests.ok?'통과':tests.timedOut?'테스트 시간 초과':'실패':'실행하지 않음',
      ...(ran&&Number.isFinite(tests.durationMs)?{ms:tests.durationMs}:{})}
    rows.splice(groups.findLastIndex(g=>EDITS.includes(g.role))+1||rows.length,0,row)
  }
  const kind=resultView(job)?.kind
  if((job.imported?['applied','undone']:['ready','fix','applied','undone']).includes(kind)){
    const ms=kind==='applied'?job.applied-job.finished:NaN
    rows.push({label:'내 확인',names:[],status:kind==='applied'?'반영함':kind==='undone'?'되돌림':'기다리는 중',...(ms>=0?{ms}:{})})
  }
  return rows
}
// What happened in a stage, in plain words. Anything but a finished stage keeps its status.
function timelineText(job,{label,names,status}){
  if(label==='자동 테스트'){
    const count=status==='통과'?passedTests(job.validation?.tests):null
    return tr(count?`테스트 ${count}개 모두 통과`:status==='통과'?'테스트 모두 통과':status)
  }
  if(label==='내 확인')return tr(status!=='기다리는 중'?status:resultView(job)?.kind==='fix'?'고칠 곳을 확인해 주세요':'반영할지 골라 주세요')
  const done=status!=='완료'?status:EDITS.includes(label)?'코드를 고쳤어요':REVIEWS.includes(label)?'확인했어요':status
  return [names.join(', '),tr(done)].filter(Boolean).join(' · ')
}
export function renderTimeline(card,job,onLog){
  const rows=timelineRows(job)
  if(!rows.length)return null
  const box=add(card,'section','detail-timeline')
  add(box,'h2','',tr('진행 기록'))
  const list=add(box,'ol')
  for(const row of rows){
    const {label,status,ms}=row
    const li=add(list,'li',['완료','통과','반영함'].includes(status)?'is-done':['실행 중','기다리는 중'].includes(status)?'is-current':'')
    add(li,'b','',tr(label))
    const time=ms>=0?elapsed(ms):status==='기다리는 중'?tr('지금'):''
    if(time)add(li,'span','timeline-time',time)
    add(li,'span','timeline-state',timelineText(job,row))
  }
  if(onLog){
    const open=add(box,'button','light detail-trace',tr('자세한 실행 기록과 로그'))
    open.type='button'
    open.onclick=onLog
  }
  return box
}

// The answer shown above is not repeated inside its own stage.
export function renderStageText(row,step,isFinal){
  if(step.handoff)add(row,'p','detail-note',step.handoff.from+' · '+tr(step.handoff.reason)+' → '+step.name)
  if(isFinal){add(row,'p','detail-note',tr('답변은 위에 표시했습니다.'));return}
  if(!step.text)return
  const body=add(row,'div','prose')
  let filled=false
  const fill=()=>{if(!filled&&row.open){filled=true;renderReply(body,step.text)}}
  row.addEventListener('toggle',fill)
  fill()
  const raw=add(row,'details','detail-raw')
  add(raw,'summary','',tr('원문 보기'))
  add(raw,'pre','',step.text)
}

export function topicParticle(name){
  const text=String(name||'').trim()
  if(!text)return '는'
  const last=text[text.length-1]
  const code=last.charCodeAt(0)
  if(code>=0xAC00&&code<=0xD7A3)return (code-0xAC00)%28?'은':'는'
  if(/[013678]/.test(last))return '은'
  if(/[2459]/.test(last))return '는'
  return /(?:[lmn]|ng|ck|(?<![aeiou])[aeiou][kptb])$/i.test(text)?'은':'는'
}

export function heldLine(entry){
  if(!entry||!entry.name)return ''
  const name=String(entry.name).trim()
  if(!name)return ''
  const reserve=Math.round(Number(entry.reserve))
  const floor=Math.round(Number(entry.floor))
  const remaining=Math.round(Number(entry.remaining))
  if(![reserve,floor,remaining].every(Number.isFinite))return ''
  return `${name}${topicParticle(name)} 보존 한도(${reserve}%, 지금 기준 ${floor}%, 남은 ${remaining}%)로 이번 작업에서 빠졌습니다.`
}

export function excludedLine(entry,held,now=Date.now()){
  if(!entry||typeof entry!=='object')return ''
  const name=typeof entry.name==='string'?entry.name.trim():''
  if(!name)return ''
  const reason=typeof entry.reason==='string'?entry.reason.trim():''
  const detail=typeof entry.detail==='string'?entry.detail.trim():''
  const clock=formatLocalTime(entry.until)
  if(reason==='reserve'){
    const reserveText=heldLine(held)
    if(reserveText)return reserveText
    return `${name} · ${detail||'보존 한도 적용 중'}`
  }
  // Its detail can read like a saved reserve's, so the line says that only the Talk left this AI out.
  if(reason===TALK_QUOTA)return `${name} · 토의에서 제외 · ${detail||'토의에 쓸 한도가 부족함'}`
  if(reason==='auth'){
    return [name,'인증 만료',clock?`해제 ${clock}`:'','설정 → AI 연결에서 연결 검사'].filter(Boolean).join(' · ')
  }
  if(reason==='exhausted'){
    const pauseText=pauseWindowText(entry,now)
    if(pauseText)return `${name} · 한도 소진 · ${pauseText}`
    return [name,'한도 소진',clock?`초기화 ${clock}`:''].filter(Boolean).join(' · ')
  }
  if(reason==='paused'){
    const pauseText=pauseWindowText(entry,now)
    if(pauseText)return `${name} · 일시정지 · ${pauseText}`
    return [name,'일시정지',clock?`해제 ${clock}`:''].filter(Boolean).join(' · ')
  }
  if(reason==='denied'){
    return `${name} · 최근 권한 거부로 후순위`
  }
  if(reason==='disabled'){
    return `${name} · 꺼짐 · 설정에서 켜기`
  }
  if(reason==='policy'){
    return `${name} · 배정 정책으로 제외 · 설정에서 배정 정책 확인`
  }
  return [name,detail||'이번 작업에서 제외됨',clock?`해제 ${clock}`:''].filter(Boolean).join(' · ')
}

// What to show for a Talk the server refused to start, or null when it gave no reason.
export function talkRefusal(answer){
  const reason=typeof answer?.reason==='string'?tr(answer.reason.trim()):''
  // The reason normally names every AI. Only the ones it leaves out get a line of their own.
  const missing=(Array.isArray(answer?.excluded)?answer.excluded:[]).filter(e=>excludedLine(e)&&!reason.includes(e.name.trim()))
  const lines=[reason,...missing.map(e=>tr(excludedLine(e)))].filter(Boolean)
  return lines.length?{title:tr('토의를 시작하지 못했습니다.'),lines}:null
}

function collectExcluded(job){
  if(!job||typeof job!=='object')return []
  const heldByName=new Map()
  if(Array.isArray(job.held)){
    for(const entry of job.held){
      const name=typeof entry?.name==='string'?entry.name.trim():''
      if(name&&!heldByName.has(name)&&heldLine(entry))heldByName.set(name,entry)
    }
  }
  const items=[]
  const seen=new Set()
  if(Array.isArray(job.excluded)){
    for(const entry of job.excluded){
      const name=typeof entry?.name==='string'?entry.name.trim():''
      if(!name||seen.has(name))continue
      const reason=typeof entry.reason==='string'?entry.reason.trim():''
      const held=reason==='reserve'?heldByName.get(name):undefined
      const text=excludedLine(entry,held)
      if(!text)continue
      seen.add(name)
      items.push({name,reason:reason||'unknown',text,isReserve:reason==='reserve'})
    }
  }
  for(const [name,entry] of heldByName){
    if(seen.has(name))continue
    const text=heldLine(entry)
    if(!text)continue
    seen.add(name)
    items.push({name,reason:'reserve',text,isReserve:true})
  }
  return items
}

export function excludedLines(job){
  return collectExcluded(job).map(item=>item.text)
}

const STANCES={agree:'동의',disagree:'이견'}
const STANCE_LINE=/^[ \t*_`#-]*\[[ \t]*(?:동의|이견)[ \t]*\][ \t\r*_`.。]*$/gm
const STANCE_END=/(?:(?<=^|\s)[*_`]+)?\[[ \t]*(?:동의|이견)[ \t]*\][\s*_`.。]*$/
// The server takes the tag out of a statement and stores it as `stance`. One that is still there is hidden
// but not counted, as only the server decides what a statement agreed to.
function statement(value){
  let text=String(value??'').replace(STANCE_LINE,'').trim()
  for(let before;before!==text;){
    before=text
    text=text.replace(STANCE_END,'').trim()
  }
  return text
}
const SPOKEN=['완료','실행 중']
// Shows a Talk as a group chat: one bubble per statement, a line where a round starts, and the closing
// summary set apart. Returns null for a Talk in which nobody was asked yet and that is not running.
// Tasks from before the rounds have neither `round` nor `stance`, so they show bubbles only.
// What the user adds stands between the statements once it is taken in. Until then job.talkSteers holds it and
// it waits below them.
export function renderTalk(parent,job,onExtend){
  const said=(job.steps||[]).filter(s=>s?.role===TALK_ROLE||isUserTurn(s)),running=job.status==='실행 중'
  const turns=said.filter(s=>!isUserTurn(s)),taken=new Set(said.map(s=>s.steerId).filter(Boolean))
  const waiting=(Array.isArray(job.talkSteers)?job.talkSteers:[]).filter(s=>s?.status==='pending'&&!taken.has(s.id))
  if(!said.length&&!waiting.length&&!running)return null
  const box=add(parent,'div','talk-log')
  const event=(name,...rest)=>{
    const line=add(box,'p','talk-event')
    add(line,'b','',name)
    add(line,'span','',' · '+rest.filter(Boolean).map(tr).join(' · '))
  }
  const hasStance=step=>Object.hasOwn(STANCES,step.stance??'')
  const speaker=(row,step)=>{
    const who=add(row,'p','talk-who')
    add(who,'b','',step.name)
    if(step.talkPart&&step.talkPart!==SYNTHESIS)add(who,'span','talk-part',tr(step.talkPart))
    const spec=specification(step)
    if(spec)add(who,'small','talk-spec',spec)
    if(hasStance(step))add(who,'span','talk-stance is-'+step.stance,tr(STANCES[step.stance]))
  }
  const say=(row,step,waiting)=>{
    const body=add(row,'div','talk-text prose')
    const text=step.status==='완료'?statement(step.text):''
    if(text)renderReply(body,text)
    else add(body,'p','talk-empty',tr(step.status==='실행 중'?waiting:step.talkPart===CHECK?'의견이 갈려 토의를 이어 갑니다.':'덧붙인 말이 없습니다.'))
  }
  // The user's words are shown as typed, never as Markdown.
  const userSays=(id,text,note)=>{
    const row=add(box,'div','talk-user'),who=add(row,'p','talk-who')
    if(id)row.dataset.steer=id
    add(who,'b','',tr('사용자'))
    if(note)add(who,'small','talk-wait',tr(note))
    if(note)row.classList.add('is-waiting')
    const body=add(row,'div','talk-said',String(text??''))
    body.setAttribute('translate','no')
  }
  const failed=step=>!SPOKEN.includes(step.status)||step.status==='완료'&&step.talkPart!==CHECK&&!hasStance(step)&&!statement(step.text)
  const left=new Set()
  // A failed AI is not asked again. A stopped task ends for everyone, so nobody left it.
  const fail=(step,gone)=>{
    if(gone)left.add(step.name)
    const reason=step.status==='완료'?'빈 답변':step.reason
    event(step.name,step.talkPart,...(step.status==='완료'?[]:[step.status]),...(reason!==step.status?[reason]:[]),gone&&'이후 토의에서 빠졌습니다.')
  }
  // An AI can also leave between two turns, when another task runs into its limit. Then it has no failed step.
  const missed=(before,now)=>{
    for(const name of new Set(before.map(s=>s.name)))if(!left.has(name)&&!now.some(s=>s.name===name)){
      left.add(name)
      const entry=(Array.isArray(job.excluded)?job.excluded:[]).find(e=>e?.name===name)
      event(name,entry?.detail,'이후 토의에서 빠졌습니다.')
    }
  }
  const rounds=[...new Set(turns.map(s=>s.round).filter(Number.isInteger))]
  let round
  for(let i=0;i<said.length;i++){
    const step=said[i]
    if(Number.isInteger(step.round)&&step.round!==round){
      round=step.round
      const line=add(box,'p','talk-round',tr(round+'라운드')+(round===1?' · '+tr('독립 의견'):''))
      line.dataset.round=round
    }
    const closing=step.talkPart===SYNTHESIS
    if(isUserTurn(step))userSays(step.steerId,step.text)
    else if(failed(step))fail(step,!closing&&step.status!=='중단'&&Number.isInteger(step.round))
    else{
      const row=add(box,closing?'section':'div',closing?'talk-final':'talk-turn')
      row.dataset.agent=step.name
      if(closing)add(row,'h3','',tr(SYNTHESIS))
      speaker(row,step)
      say(row,step,closing?'합의를 정리하고 있습니다…':step.talkPart===CHECK?'의견이 모였는지 확인하고 있습니다…':'발언 중…')
    }
    // Who is missing from a round is known only once something follows it.
    const next=said[i+1],prev=rounds[rounds.indexOf(round)-1]
    if(round>1&&prev!==undefined&&step.round===round&&next&&next.round!==round)
      missed(turns.filter(s=>s.round===prev),turns.filter(s=>s.round===round))
  }
  if(running&&!turns.some(s=>s.status==='실행 중'))
    add(box,'p','talk-event is-waiting',tr(turns.length?'다음 발언을 준비하고 있습니다…':'토의를 준비하고 있습니다…'))
  // Nothing speaks after the closing summary has begun, so a message still waiting then is not taken in.
  const open=running&&!turns.some(s=>s.talkPart===SYNTHESIS)
  for(const {id,text} of waiting)userSays(id,text,open?'다음 차례에 반영':'토의에 반영되지 않음')
  // The reason shown with the possible actions is not repeated here.
  if(typeof job.note==='string'&&job.note.trim()&&normalizeGuidance(job)?.reason!==job.note.trim()){
    const review=job.status==='검토 필요'
    const note=add(parent,'p','talk-note'+(review?' is-review':''))
    if(review)add(note,'strong','',tr('검토 필요'))
    add(note,'span','',tr(job.note.trim()))
  }
  renderExtend(parent,job,onExtend)
  return box
}

export function hasReserveExclusion(job){
  return collectExcluded(job).some(item=>item.isReserve)
}

export const canSubmitJobs=state=>Boolean(state&&(!state.remote||(state.grant&&!state.requestsBlocked)))

export function isRerunBlocked(state,job){
  if(!state||!job)return true
  if(Array.isArray(state.available)&&!state.available.length)return true
  if(['실행 중','대기열','승인 대기','복구 대기'].includes(job.status))return true
  return Boolean(slotBlockReason(state,{session:job.session||'기본',chat:Boolean(job.chat)}))
}

export function mergedIgnoreReserve(job,available){
  const existing=Array.isArray(job?.ignoreReserve)?job.ignoreReserve:[]
  const held=Array.isArray(job?.held)?job.held.map(h=>h?.name):[]
  const reserved=Array.isArray(job?.excluded)?job.excluded.filter(e=>e?.reason==='reserve').map(e=>e?.name):[]
  const allow=Array.isArray(available)?available:null
  return [...new Set([...existing,...held,...reserved].filter(n=>typeof n==='string'&&n.trim()&&(!allow||allow.includes(n))))]
}

const VALID_STRATEGIES=new Set(['balanced','quality','economy','quota','custom'])
export function retryJobPayload(state,job,{ignoreReserve,includeAttachments=true,includeContinue=true}={}){
  const remote=Boolean(state?.remote)
  const chat=!remote&&job?.chat===true
  const mode=job?.mode||'Auto'
  const effort=efforts.includes(job?.effort)?job.effort:'auto'
  const offered=(name,id)=>[state?.catalogModels,job.pickedModels].some(models=>validModel(name,id,{models}))
  // A new request for a locked model would be refused, so the AI runs again with the model it picks itself.
  const locked=(name,id)=>Boolean(lockOf(state?.lockedModels,name,id))
  const model=offered(mode,job?.model)&&!locked(mode,job.model)?job.model:''
  const rawReserve=ignoreReserve!==undefined?ignoreReserve:job?.ignoreReserve
  const available=Array.isArray(state?.available)?state.available:null
  const reserveList=Array.isArray(rawReserve)
    ?[...new Set(rawReserve.filter(n=>typeof n==='string'&&n.trim()&&(!available||available.includes(n))))]
    :[]
  const payload={
    ...(state?.projectId!==undefined?{projectId:state.projectId}:{}),
    prompt:job?.prompt||'',
    mode,
    session:job?.session||'기본',
    effort,
    model,
    ...(reserveList.length?{ignoreReserve:reserveList}:{})
  }
  if(job?.depth)payload.depth=job.depth
  if(job?.otherChats)payload.otherChats=job.otherChats
  // Without these a retried adversarial review would start as a round of opinions.
  if(mode==='Talk'){
    for(const key of ['talkStyle','talkLevel','talkPicks'])if(job[key]!==undefined)payload[key]=job[key]
    if(payload.talkPicks)payload.talkPicks=Object.fromEntries(Object.entries(payload.talkPicks)
      .map(([name,pick])=>[name,locked(name,pick?.model)?{...pick,model:''}:pick]))
  }
  if(chat)payload.chat=true
  if(job?.defaultLlm&&state?.available?.includes(job.defaultLlm)){
    payload.defaultLlm=job.defaultLlm
    if(offered(job.defaultLlm,job.defaultModel))payload.defaultModel=job.defaultModel
    if(job.defaultEffort&&efforts.includes(job.defaultEffort)){
      // It is only kept when no effort was picked, so the one on the task came from the settings.
      payload.defaultEffort=job.defaultEffort
      payload.effort='auto'
    }
  }
  if(Number.isSafeInteger(job?.tokens)&&job.tokens>0)payload.tokens=job.tokens
  if(Number.isFinite(job?.usd)&&job.usd>0)payload.usd=job.usd
  if(!remote&&!chat){
    if(job?.recover)payload.recover=true
    if(job?.repair)payload.repair=true
    if(VALID_STRATEGIES.has(job?.strategy))payload.strategy=job.strategy
    if(Number.isInteger(job?.floor)&&job.floor>0&&job.floor<=95)payload.floor=job.floor
  }
  if(job?.designId&&(!remote||state?.design))payload.designId=job.designId
  if(includeContinue&&typeof job?.continueFrom==='string'&&job.continueFrom&&!chat&&mode!=='Discuss'){
    payload.continueFrom=job.continueFrom
    if(job.resolve)payload.resolve=true
  }
  if(includeAttachments&&!remote&&Array.isArray(job?.attachments)&&job.attachments.length&&job.attachments.every(a=>typeof a?.id==='string'&&a.id)){
    payload.attachments=job.attachments.map(a=>a.id)
  }
  return payload
}

export function rerunWithoutReservePayload(state,job){
  return retryJobPayload(state,job,{
    ignoreReserve:mergedIgnoreReserve(job,state?.available),
    includeAttachments:false,
    includeContinue:false
  })
}

export const GUIDANCE_STATUSES=new Set(['실패','중단','시간 종료','예산 도달','한도 도달','검증 실패','인증 필요'])
export const GUIDANCE_ACTIONS=Object.freeze(['retry','continue','raise-budget','switch-agent','check-connection'])
export const GUIDANCE_LABELS=Object.freeze({
  retry:'다시 실행',
  continue:'이어하기',
  'raise-budget':'예산 늘려 계속',
  'switch-agent':'다른 AI로',
  'check-connection':'연결 검사'
})
const STEP_FAILURES=new Set(['한도 도달','인증 필요','실패'])
const NO_CLI_NOTES=new Set(['사용 가능한 CLI를 확인하세요.','최소 잔여량을 충족하는 AI가 없거나 한도 미확인입니다.'])

function currentRunSteps(job){
  const steps=(Array.isArray(job?.steps)?job.steps:[]).filter(Boolean)
  return steps.filter(s=>(s.started??job.started??0)>=(job.started??0))
}
function failedStepOf(job){
  const steps=currentRunSteps(job)
  if(job?.status==='인증 필요')return steps.findLast(s=>s.status==='인증 필요')
  if(!['중단','실패','한도 도달'].includes(job?.status))return undefined
  const last=steps.at(-1)
  return STEP_FAILURES.has(last?.status)||last?.status==='보류'?last:undefined
}

export function normalizeGuidance(job){
  if(!job||typeof job!=='object'||job.synced||!GUIDANCE_STATUSES.has(job.status))return null
  const raw=job.guidance
  if(!raw||typeof raw!=='object')return null
  const reason=(typeof raw.reason==='string'&&raw.reason.trim())
    ||(typeof job.failure?.reason==='string'&&job.failure.reason.trim())
    ||''
  const allowed=Array.isArray(raw.actions)?new Set(raw.actions.filter(id=>GUIDANCE_ACTIONS.includes(id))):new Set()
  const actions=GUIDANCE_ACTIONS.filter(id=>allowed.has(id))
  if(!reason&&!actions.length)return null
  return {reason,actions}
}

export function alternativeAgent(state,job){
  const available=Array.isArray(state?.available)?state.available:[]
  if(!available.length)return ''
  const steps=currentRunSteps(job)
  const failed=failedStepOf(job)
  const last=failed||steps.findLast(s=>['개발','수정'].includes(s.role))||steps.at(-1)
  const tried=new Set([last?.name,job?.mode].filter(Boolean))
  const order=Array.isArray(state?.order)?state.order:[]
  const ranked=[...new Set([...order,...available])].filter(n=>available.includes(n)&&!tried.has(n))
  return ranked[0]||''
}

export function connectionCheckTarget(state,job){
  const testable=(Array.isArray(state?.providers)?state.providers:[]).filter(p=>p?.canTest).map(p=>p.name)
  if(!testable.length)return ''
  const steps=currentRunSteps(job)
  const failed=failedStepOf(job)
  const nobody=failed?.status==='보류'||!steps.length&&NO_CLI_NOTES.has(job?.note)
  const suspects=nobody?(testable.includes(job?.mode)?[job.mode]:testable):(failed?[failed.name]:[])
  const matches=suspects.filter(name=>testable.includes(name))
  return matches.length===1?matches[0]:''
}

export function renderFailureGuidance(parent,job,{onAction}={}){
  const guidance=normalizeGuidance(job)
  if(!guidance)return null
  const warnTone=['예산 도달','한도 도달','인증 필요'].includes(job.status)
  const box=add(parent,'section','failure-guidance'+(warnTone?' is-warn':''))
  box.setAttribute('aria-label',tr('원인 및 할 수 있는 일'))
  if(guidance.reason){
    const reasonBox=add(box,'div','guidance-reason')
    add(reasonBox,'strong','guidance-label',tr('원인'))
    add(reasonBox,'p','guidance-text',tr(guidance.reason))
  }
  if(guidance.actions.length){
    const nextBox=add(box,'div','guidance-next')
    add(nextBox,'strong','guidance-label',tr('할 수 있는 일'))
    const row=add(nextBox,'div','guidance-actions')
    row.setAttribute('role','group')
    row.setAttribute('aria-label',tr('할 수 있는 일'))
    for(const id of guidance.actions){
      const btn=add(row,'button','light guidance-action',tr(GUIDANCE_LABELS[id]))
      btn.type='button'
      btn.dataset.action=id
      if(onAction){
        let pending=false
        btn.onclick=async()=>{
          if(pending||btn.disabled)return
          pending=true
          btn.disabled=true
          try{await onAction(id,job)}
          finally{
            pending=false
            if(btn.isConnected)btn.disabled=false
          }
        }
      }
    }
  }
  return box
}

export function renderHeld(parent,job,{canRerun=false,disabled=false,onRerun}={}){
  const items=collectExcluded(job)
  if(!items.length)return null
  const hasReserve=items.some(item=>item.isReserve)
  const hasOther=items.some(item=>!item.isReserve)
  const box=add(parent,'section','held-notice')
  box.setAttribute('aria-label',tr(hasOther?'제외된 AI 안내':'보존 한도 안내'))
  const list=add(box,'div','held-lines')
  for(const item of items){
    const line=add(list,'p','held-line',tr(item.text))
    line.dataset.reason=item.reason
  }
  if(canRerun&&hasReserve){
    const btn=add(box,'button','light held-rerun',tr('보존 무시하고 다시 실행'))
    btn.type='button'
    btn.disabled=Boolean(disabled)
    if(onRerun){
      let pending=false
      btn.onclick=async()=>{
        if(pending||btn.disabled)return
        pending=true
        btn.disabled=true
        try{await onRerun(job)}
        finally{
          pending=false
          if(btn.isConnected)btn.disabled=Boolean(disabled)
        }
      }
    }
  }
  return box
}
export const renderExcluded=renderHeld

export const REACTION_ORDER=Object.freeze(['positive','negative','none'])
export const REACTION_KIND_LABELS=Object.freeze({
  positive:'만족',
  negative:'불만',
  none:'무관'
})
export const REACTION_SOURCE_LABELS=Object.freeze({
  ai:'AI 판정',
  user:'사용자 정정'
})
const REACTION_SUMMARY_MAX=60

export function reactionSummaryText(summary){
  const chars=[...String(summary||'').replace(/\s+/g,' ').trim()]
  return chars.length>REACTION_SUMMARY_MAX?chars.slice(0,REACTION_SUMMARY_MAX).join('').replace(/…+$/,'')+'…':chars.join('')
}

export function reactionSourceLabel(source){
  return source==='user'?REACTION_SOURCE_LABELS.user:REACTION_SOURCE_LABELS.ai
}

export function reactionGivenLine(given){
  if(!given||!Object.hasOwn(REACTION_KIND_LABELS,given.kind))return ''
  const kind=REACTION_KIND_LABELS[given.kind]
  const source=reactionSourceLabel(given.source)
  const summary=reactionSummaryText(given.summary)
  return summary
    ?`직전 작업(${summary})에 대한 반응: ${kind} · ${source}`
    :`직전 작업에 대한 반응: ${kind} · ${source}`
}

export function reactionReceivedLine(received){
  if(!received||!Object.hasOwn(REACTION_KIND_LABELS,received.kind))return ''
  const kind=REACTION_KIND_LABELS[received.kind]
  const source=reactionSourceLabel(received.source)
  return `이 결과에 대한 이후 반응: ${kind}(${source})`
}

export function canCorrectReaction(state,job){
  if(!canSubmitJobs(state))return false
  if(state.remote&&(job?.remote===false||state.device?.role==='guest'))return false
  return true
}

export function renderReaction(parent,job,jobs,{canCorrect=false,onCorrect}={}){
  const {given,received}=reactionView(job,jobs)
  if(!given&&!received)return null
  const box=add(parent,'section','detail-reactions')
  if(given){
    const row=add(box,'div','detail-reaction is-given')
    row.dataset.kind=given.kind
    row.dataset.source=given.source==='user'?'user':'ai'
    add(row,'p','detail-reaction-text',tr(reactionGivenLine(given)))
    if(canCorrect){
      const actions=add(row,'div','detail-reaction-actions')
      actions.setAttribute('role','group')
      actions.setAttribute('aria-label',tr('반응 정정'))
      let pending=false
      const buttons=[]
      for(const kind of REACTION_ORDER){
        const word=REACTION_KIND_LABELS[kind]
        const btn=add(actions,'button','light detail-reaction-btn',tr(word))
        btn.type='button'
        btn.dataset.kind=kind
        btn.setAttribute('aria-pressed',String(given.kind===kind))
        btn.setAttribute('aria-label',tr(`반응을 ${word}으로 정정`))
        buttons.push(btn)
        if(onCorrect){
          btn.onclick=async()=>{
            if(pending||btn.disabled)return
            pending=true
            for(const b of buttons)b.disabled=true
            try{await onCorrect(job,kind)}
            finally{
              pending=false
              for(const b of buttons)if(b.isConnected)b.disabled=false
            }
          }
        }
      }
    }
  }
  if(received){
    const row=add(box,'div','detail-reaction is-received')
    row.dataset.kind=received.kind
    row.dataset.source=received.source==='user'?'user':'ai'
    add(row,'p','detail-reaction-text',tr(reactionReceivedLine(received)))
  }
  return box
}

// Remember what the user opened or closed across refreshes; a stage that starts running opens once.
export function rememberOpen(list){
  const seen=new Map([...list.querySelectorAll('details[id]')].map(n=>[n.id,{open:n.open,live:n.dataset.live==='1'}]))
  return (node,live=false)=>{
    const old=seen.get(node.id)
    if(live)node.dataset.live='1'
    node.open=old&&!(live&&!old.live)?old.open:live
  }
}
