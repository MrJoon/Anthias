import {renderReply} from './prose.js'
import {statusLabel,SPARE_REASON} from './allocation.js'
import {english,label as tr} from './language.js'
import {publishBlock} from './planner.js'
import {depthLabel,difficultyLabel} from './depth.js'

// The task detail page reads conclusion first, then evidence, then technical data.
const EVIDENCE=['계획','검토','재검토']
const MODES={Review:'개발 + 검토',Parallel:'병렬 개발',Discuss:'다중 논의'}
const expanded=new Set()
function add(parent,tag,cls,text){
  const n=document.createElement(tag)
  if(cls)n.className=cls
  if(text!=null)n.textContent=text
  parent.append(n)
  return n
}

export function finalStep(job){
  const steps=job.steps||[]
  return steps.findLast(s=>s.role==='합의'&&s.text)||steps.findLast(s=>s.text&&!EVIDENCE.includes(s.role))||steps.findLast(s=>s.text)
}

export const modeLabel=job=>job.chat?tr('대화'):MODES[job.mode]?tr(MODES[job.mode]):job.mode==='Auto'?'Auto':job.mode

export function elapsed(ms){
  const s=Math.max(0,Math.round(ms/1000)),m=Math.floor(s/60)
  return english()?(m?m+'m ':'')+s%60+'s':(m?m+'분 ':'')+s%60+'초'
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

export function renderSummary(card,job,{tokens}={}){
  const head=add(card,'div','detail-head')
  add(head,'em','detail-status '+tone(job),tr(statusLabel(job)))
  const facts=[modeLabel(job)]
  if(job.depth&&!job.chat)facts.push(depthLabel(job.depth,english()))
  if(!job.chat)facts.push(difficultyLabel(job,english()))
  if(job.started&&job.finished)facts.push(elapsed(job.finished-job.started))
  if(tokens)facts.push(tokens)
  facts.push(new Date(job.date).toLocaleString(english()?'en':'ko',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))
  if(job.remote)facts.push(tr('원격'))
  if(job.risky)facts.push(tr('위험 작업'))
  if(job.routing?.resetsSoon)facts.push(job.routing.name+' · '+tr(SPARE_REASON))
  for(const f of facts)add(head,'span','',f)

  const verdicts=verdictsOf(job),open=verdicts.filter(v=>v.status==='미충족')
  const failed=job.validation&&!job.validation.ok
  const unverified=Boolean(job.validation?.ok&&job.validation.unverified)
  const blocked=publishBlock(job,{acceptUnverified:true})
  const riskyBlocked=blocked?.code==='risky_unreviewed'
  if(open.length||job.note||failed||unverified||riskyBlocked){
    const alert=add(card,'section','detail-alert'+(open.length||failed||riskyBlocked?' is-bad':''))
    if(open.length){
      add(alert,'b','',english()?'Push blocked · '+open.length+' unmet':'푸시 차단 · 미충족 '+open.length+'건')
      const list=add(alert,'ul')
      for(const v of open){
        const li=add(list,'li')
        const name=plain(v.item).split(/[:：]\s/)[0]
        if(v.item!==v.reason&&name&&name.length<=80)add(li,'b','',name)
        add(li,'span','',plain(v.reason||v.item))
      }
      if(!job.remote)add(alert,'p','',tr('이어서 작업으로 보완을 요청한 뒤 다시 검토하세요.'))
    }
    if(riskyBlocked&&!open.length){
      add(alert,'b','',tr('푸시 차단 · 독립 검토 필요'))
      add(alert,'p','',tr(blocked.reason))
    }
    if(failed)add(alert,'b','',tr('검증 실패')+(job.validation.summary?' · '+tr(job.validation.summary.replace(/^검증 실패[:：]\s*/,'')):''))
    if(unverified){
      const detail=job.validation.summary?.replace(/^미검증[:：]\s*/,'')
      add(alert,'b','',tr('미검증')+(detail?' · '+tr(detail):''))
    }
    // With open items listed, the generic push-block note would only repeat the heading.
    if(job.note&&!(open.length&&/푸시를 차단/.test(job.note)))add(alert,'p','',tr(job.note))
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

export function renderAnswer(card,job){
  const step=finalStep(job)
  if(!step||job.status==='실행 중')return
  const box=add(card,'section','detail-answer')
  add(box,'h2','',tr(step.role==='합의'?'합의 결과':'최종 답변')+' · '+step.name)
  const body=add(box,'div','prose')
  renderReply(body,step.text)
  fold(box,job.id+':a',body,step.text.length>600||step.text.split('\n').length>12)
  return step
}

export function renderVerdicts(card,job){
  const rows=verdictsOf(job)
  if(!rows.length)return
  const box=add(card,'details','detail-verdicts')
  box.id='verdicts'+job.id
  const summary=add(box,'summary','',tr('검토 판정'))
  for(const status of ['충족','미충족','미확인']){
    const n=rows.filter(v=>v.status===status).length
    if(n)add(summary,'span','verdict is-'+status,tr(status)+' '+n)
  }
  const list=add(box,'ul')
  for(const v of rows){
    const li=add(list,'li')
    add(li,'span','verdict is-'+v.status,tr(v.status))
    add(li,'span','',plain(v.reason||v.item))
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

// Remember what the user opened or closed across refreshes; a stage that starts running opens once.
export function rememberOpen(list){
  const seen=new Map([...list.querySelectorAll('details[id]')].map(n=>[n.id,{open:n.open,live:n.dataset.live==='1'}]))
  return (node,live=false)=>{
    const old=seen.get(node.id)
    if(live)node.dataset.live='1'
    node.open=old&&!(live&&!old.live)?old.open:live
  }
}
