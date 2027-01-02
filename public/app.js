import {askFolder,askText} from './ask-text.js'
import {attached,detach,intercept} from './design-flow.js'
import {mountLanguage,english as inEnglish,label as uiLabel} from './language.js'
import {mountDesign} from './design-ui.js'
import {mountHub,setupPasskey} from './hub-ui.js'
import {statusLabel,SPARE_REASON,sequentialOrder,sequentialPreset} from './allocation.js'
import {previewAssignment,renderAssignmentMismatch} from './assignment.js'
import {REQUESTS_KEY,connectSession,authorized,pendingRequest,requestHistory} from './auth.js'
import {deviceRoleLabel,mountStation,stationControls,executionOptions,setupExecution,approvalImpact} from './station.js'
import {mountConversation,continuationId,openCliTools,openProvidersPanel,otherChatsChoice,prepareAgentSwitch,renderFirstRunGuide,usageLine} from './conversation.js'
import {canPreviewPatch,revokePreviewBlobs} from './preview-patch.js'
import {DIRTY_SKIP_KEY,alternativeAgent,canSubmitJobs,connectionCheckTarget,dirtyConfirmSummary,elapsed,isRerunBlocked,normalizeGuidance,rememberOpen,fillFiles,renderFiles,renderTimeline,renderTop,resultActions,resultView,renderAnswer,renderFailureGuidance,renderHeld,renderHold,renderLaneReviews,renderStageText,renderSummary,renderVerdicts,rerunWithoutReservePayload,retryJobPayload,shouldWarnDirtySource,validationStatusLine,canCorrectReaction,renderReaction,isFinalAnswer,isUserTurn,modeLabel,specification,stepTitle,talkRefusal} from './detail.js'
import {addModels,mountConductor,readRemoteDefaultLlm,slotBlockReason,restartBannerText,isQueuedForRestart,waitReasonText,exhaustedAgents,limitRefusal,limitReservation,limitRetryBody} from './conductor.js'
import {mountAttachments,attachmentIds} from './attach.js'
import {mountNotifications,mountPhoneNotifyNudge,renderHookGuide} from './notifications.js'
import {mountDevUI} from './devui.js'
if(navigator.serviceWorker)navigator.serviceWorker.register('/sw.js').catch(()=>{})
import {classify,categories} from './routing.js'
import {afterRegister,mountManagement} from './manage.js'
import {CLI_NAMES,dashboard,pauseNote,usageView} from './dashboard.js'
import {mountCliToast,mountCliUpdates} from './cli-updates.js'
import {commandAgent} from './commands.js'
import {estimate,modelEntries,models,noModelLabel,publishBlock,takesOptions} from './planner.js'
import {DEPTH_LABELS,PRESERVED_STRATEGIES,depthLabel,difficultyLabel,normalizeEffort,resolveDepth} from './depth.js'
import {mountExtras} from './extras.js'
import {showBrowser} from './browser.js'
const $=s=>document.querySelector(s)
let last='', busy=false
// Some in-app browsers block Web Storage. Keep the current tab usable in memory.
function setting(area,name,initial=''){
  let value=initial
  try{value=window[area].getItem(name)||initial}catch{}
  return {
    get:()=>value,
    set(next){
      value=next
      try{
        if(next)window[area].setItem(name,next)
        else window[area].removeItem(name)
      }catch{}
    }
  }
}
const accessKey=setting('sessionStorage','anthias.access')
const localAccess=setting('localStorage','anthias.local')
const lastView=setting('localStorage','anthias.view')
const tabView=setting('sessionStorage','anthias.view',lastView.get())
if(tabView.get())tabView.set(tabView.get())
let localMode=false
const pendingSubmission=pendingRequest(setting('sessionStorage','anthias.pending'),window.crypto)
const sentRequests=requestHistory(()=>window.localStorage)
const alerts=setting('localStorage','alerts')
function sessionFlag(name){
  let fallback=''
  let storageOk=true
  return {
    get(){
      if(!storageOk)return fallback
      try{return window.sessionStorage.getItem(name)||''}
      catch{storageOk=false;return fallback}
    },
    set(next){
      fallback=next||''
      try{
        if(next)window.sessionStorage.setItem(name,next)
        else window.sessionStorage.removeItem(name)
      }catch{storageOk=false}
    }
  }
}
const dirtySkip=sessionFlag(DIRTY_SKIP_KEY)
let closeDirtyConfirm=null
function confirmDirtySource(sourceDirty){
  const dialog=$('#dirtyConfirm')
  const info=dirtyConfirmSummary(sourceDirty)
  if(!dialog||!info)return Promise.resolve(true)
  const message=$('#dirtyConfirmMessage')
  const fileBox=$('#dirtyConfirmFileBox')
  const fileList=$('#dirtyConfirmFiles')
  const more=$('#dirtyConfirmMore')
  const skip=$('#dirtyConfirmSkip')
  const cancel=$('#dirtyConfirmCancel')
  const cont=$('#dirtyConfirmContinue')
  message.textContent=uiLabel(info.message)
  fileList.replaceChildren()
  for(const file of info.files){
    const li=element(fileList,'li',file)
    li.translate=false
  }
  fileBox.hidden=!info.files.length
  more.textContent=info.more?uiLabel('외 '+info.more+'개'):''
  more.hidden=!info.more
  skip.checked=false
  return new Promise(resolve=>{
    let settled=false
    const finish=proceed=>{
      if(settled)return
      settled=true
      if(closeDirtyConfirm===abortConfirm)closeDirtyConfirm=null
      if(proceed&&skip.checked)dirtySkip.set('yes')
      cancel.onclick=null
      cont.onclick=null
      dialog.removeEventListener('cancel',onCancel)
      dialog.removeEventListener('close',onClose)
      if(dialog.open){
        if(typeof dialog.close==='function')dialog.close()
        else dialog.open=false
      }
      resolve(proceed)
    }
    const abortConfirm=()=>finish(false)
    const onCancel=e=>{e.preventDefault();finish(false)}
    const onClose=()=>finish(false)
    closeDirtyConfirm=abortConfirm
    cancel.onclick=()=>finish(false)
    cont.onclick=()=>finish(true)
    dialog.addEventListener('cancel',onCancel)
    dialog.addEventListener('close',onClose)
    if(!dialog.open){
      if(typeof dialog.showModal==='function')dialog.showModal()
      else dialog.open=true
    }
    cancel.focus?.()
  })
}
async function confirmDirtyBeforeSubmit({state=context,targetProject=state?.projectId,prompt,mode='Auto',chat=false,resolve=false,boardTasks}={}){
  if(!shouldWarnDirtySource({state,prompt,mode,chat:Boolean(chat),resolve:Boolean(resolve),boardTasks,suppressed:dirtySkip.get()==='yes'})){
    return true
  }
  const proceed=await confirmDirtySource(state?.sourceDirty)
  return Boolean(proceed&&context?.projectId===targetProject)
}
const validKey=value=>/^[A-Za-z0-9_-]{32}$/.test(value)
function headers(){
  const value=accessKey.get()||localAccess.get()
  return validKey(value)?{Authorization:'Bearer '+value}:{}
}

function element(parent,tag,text){
  const node=document.createElement(tag)
  node.textContent=text
  parent.append(node)
  return node
}
function badge(parent,name){
  const icon=element(parent,'span','')
  icon.className='badge '+name
  icon.setAttribute('aria-hidden','true')
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 32 32')
  const path=document.createElementNS(svg.namespaceURI,'path')
  if(name==='Grok'){
    path.setAttribute('d','M4 26L26 4M25 12A11 11 0 1 1 18 5')
    path.setAttribute('fill','none')
    path.setAttribute('stroke','currentColor')
    path.setAttribute('stroke-width','3')
  }else if(name==='Gemini'){
    path.setAttribute('d','M16 0Q17 15 32 16Q17 17 16 32Q15 17 0 16Q15 15 16 0')
    path.setAttribute('fill','currentColor')
  }else{
    path.setAttribute('d',name==='User'?'M16 4a6 6 0 1 1 0 12a6 6 0 1 1 0-12M5 28q11-13 22 0':name==='Claude'?
      'M16 3v26 M3 16h26 M7 7l18 18 M25 7L7 25 M11 4l10 24 M4 11l24 10 M4 21l24-10 M11 28L21 4':
      'M5 8l8 8-8 8 M16 24h10')
    path.setAttribute('stroke','currentColor')
    path.setAttribute('stroke-width','3.3')
    path.setAttribute('stroke-linecap','round')
    path.setAttribute('fill','none')
  }
  svg.append(path)
  icon.append(svg)
}
const duration=ms=>{
  const seconds=Math.max(0,Math.floor(ms/1000))
  const two=String(seconds%60).padStart(2,'0')
  return Math.floor(seconds/60)+(inEnglish()?'m '+two+'s':'분 '+two+'초')
}
let started
function tick(){
  if(started && $('#clock')) $('#clock').textContent=inEnglish()?Math.floor((Date.now()-started)/1000)+' s elapsed':duration(Date.now()-started)+' 경과'
}
setInterval(tick,1000)
function monitor(data){
  const actives=data.jobs.filter(j=>j.status==='실행 중')
  const active=actives[0]
  const pending=data.jobs.filter(j=>j.status==='승인 대기')
  const recent=data.jobs.find(j=>j.steps.length)
  const job=active||pending[0]||recent
  const live=active?.steps.filter(s=>s.status==='실행 중')||[]
  const step=live[0]||active?.steps.findLast(s=>!isUserTurn(s))
  const signal=$('#signal')
  const timeline=$('#timeline')
  signal.replaceChildren()
  timeline.replaceChildren()
  $('#monitor').classList.toggle('live',actives.length>0)
  const en=inEnglish()
  if(actives.length>1){
    const line=element(signal,'div',en?`Live tasks · ${actives.length} running`:`실시간 작업 · ${actives.length}건 실행 중`)
    started=Math.min(...actives.map(j=>j.started||Date.now()))
    element(line,'time','').id='clock'
    tick()
    element(signal,'h2',en?`${actives.length} tasks running concurrently`:`${actives.length}개 작업 동시 실행 중`)
    const list=element(signal,'ul','')
    list.className='monitor-list'
    for(const item of actives){
      const li=element(list,'li','')
      li.className='monitor-job'
      const itemLive=(item.steps||[]).filter(s=>s.status==='실행 중')
      const itemStep=itemLive[0]||item.steps?.findLast(s=>!isUserTurn(s))
      const stage=itemLive.length>1
        ?itemLive.map(s=>s.name).join(' + ')+(en?' · Parallel':' · 병렬')
        :itemStep?(itemStep.name+' · '+uiLabel((itemStep.role||'개발')+' 중')):(en?'Preparing workspace':'작업 폴더 준비 중')
      const info=element(li,'div','')
      const meta=element(info,'small',((item.session||'기본')+' · '+stage))
      meta.className='monitor-meta'
      const text=element(info,'p',item.prompt)
      text.className='monitor-prompt'
      showAssignment(info,item)
      const open=element(li,'button',uiLabel('상세'))
      open.type='button'
      open.className='light'
      open.onclick=()=>window.dispatchEvent(new window.CustomEvent('anthias:detail',{detail:item.id}))
    }
    return
  }
  const line=element(signal,'div',en?(active?'Live task':pending.length?pending.length+' awaiting approval':'No running jobs'):active?'실시간 작업':pending.length?'승인 대기 '+pending.length+'건':'현재 실행 중인 작업 없음')
  started=active?.started
  element(line,'time',!active&&job?.finished?(en?'Last run · ':'최근 작업 · ')+duration(job.finished-job.started):'').id='clock'
  tick()
  const last=job?.steps.findLast(s=>!isUserTurn(s))
  const title=en?(active?(step?step.name+' · '+specification(step)+' · '+uiLabel(step.role+' 중'):'Preparing workspace'):pending.length?'Review pending requests':recent?'Recent task · '+uiLabel(statusLabel(recent)):'Ready for work'):active?(step?step.name+' · '+specification(step)+' · '+step.role+' 중':'작업 폴더 준비 중')
    :pending.length?'승인할 작업이 있어요':recent?'최근 작업 · '+statusLabel(recent):'작업을 시작할 수 있어요'
  element(signal,'h2',live.length>1?live.map(s=>s.name).join(' + ')+(en?' · Parallel development':' · 병렬 개발 중'):title)
  if(job) element(signal,'p',job.prompt)
  else element(signal,'p',en?'Start a task to see the assigned agent and live stages here.':'작업을 요청하면 담당 에이전트와 진행 단계가 여기에 표시됩니다.')
  if(job){
    showAssignment(signal,job)
    const stages=[['요청',job.remote?'원격':'로컬']]
    if(job.status==='승인 대기') stages.push(['승인','대기 중'])
    else {
      for(const role of ['계획','개발','검토','수정','재검토']){
        const steps=job.steps.filter(s=>s.role===role)
        if(['계획','수정','재검토'].includes(role)&&!steps.length)continue
        if(role==='검토'&&!steps.length&&!job.review)continue
        const current=steps.at(-1)
        stages.push([role,current?.name||'—',current?.status||'예정'])
      }
      const shown=statusLabel(job)
      stages.push(['결과',active?'대기':shown,active?'예정':['보완 필요','미검증'].includes(shown)?shown:job.status])
    }
    for(const [label,value,status='완료'] of stages){
      const li=element(timeline,'li','')
      li.className=status==='완료'?'done':status==='실행 중'?'now':status==='예정'?'next':'warn'
      element(li,'b',uiLabel(label))
      element(li,'span',uiLabel(value))
    }
    const previous=job.steps.slice(0,-1).filter(s=>!['완료','실행 중'].includes(s.status))
    if(previous.length && last) element(signal,'small',previous.map(s=>s.name+' '+uiLabel(s.status)).join(' · ')+' → '+last.name)
  }
}
function showAssignment(parent,job){
  if(job.chat)return
  const reasons=[difficultyLabel(job,inEnglish())]
  if(job.routing?.resetsSoon)reasons.push(job.routing.name,uiLabel(SPARE_REASON))
  element(parent,'small',reasons.join(' · '))
}
const money=n=>n==null?uiLabel('비용 미제공'):'≈ $'+n.toFixed(4)
const count=n=>Number.isFinite(n)?n.toLocaleString('ko'):'—'
// A command of one AI chooses that AI for an automatic request, for as long as the text starts with it.
function selection(){
  const mode=$('#mode').value
  return {mode:mode==='Auto'&&commandAgent($('#compose textarea').value,context?.commands)||mode,model:$('#model').value,effort:$('#effort').value}
}
// The default AI of this device with its saved model and effort. The host keeps its own in the settings.
function remoteDefault(state){
  const saved=state.remote?readRemoteDefaultLlm():null
  if(!saved||!state.available.includes(saved.name))return {}
  return {defaultLlm:saved.name,...(saved.model?{defaultModel:saved.model}:{}),...(saved.effort!=='auto'?{defaultEffort:saved.effort}:{})}
}
let context
function preview(){
  if(!context)return
  const raw=selection()
  const queue=!context.remote&&!!$('#queue')?.checked
  const whenValue=!context.remote&&$('#when')?.value?Date.parse($('#when').value):0
  const when=queue?(Number.isFinite(whenValue)?whenValue:0):undefined
  const {kind,job,parallel,discuss,auto,defaultName,rows,first,names,assignments}=previewAssignment(context,{
    ...raw,
    prompt:$('#compose textarea').value,
    strategy:!context.remote?$('#strategy')?.value:undefined,
    floor:context.remote?0:Number($('#minQuota')?.value||0),
    when,
    ...remoteDefault(context)
  })
  const box=$('#preview')
  box.replaceChildren()
  if(first&&auto){
    const factors=[categories[kind],difficultyLabel(job,inEnglish())]
    if(!context.remote)factors.push(first.reason)
    if(context.remote){
      if(defaultName)factors.push('기본 LLM · '+defaultName)
      factors.push(uiLabel('예상 배정 · 실제 배정은 로컬 설정 적용'))
    }else {
      if(first.preferred)factors.push('선호 설정')
      if(first.preferredDefault)factors.push('기본 LLM 가중치')
      if(first.feedback>0)factors.push('좋은 결과 이력')
      if(first.opinion>.02)factors.push('논의 평가 우수')
      if(first.usd!=null&&rows.some(r=>r.usd!=null&&r.usd>first.usd))factors.push('낮은 예상 비용')
      if(first.n)factors.push((inEnglish()?'Weighted rework rate ':'가중 재작업률 ')+Math.round(first.reworkRate*100)+'%')
      if(first.n)factors.push(inEnglish()?'Based on '+first.n+' similar '+(first.n===1?'task':'tasks'):'같은 유형 '+first.n+'건 참고')
      if(first.remaining!=null)factors.push((inEnglish()?'Lowest quota left ':'최소 잔여 ')+first.remaining+'%')
    }
    element(box,'small',factors.join(' · '))
    if(parallel)element(box,'small','계획 후 세부 작업별로 다시 배정합니다.')
    if(discuss)element(box,'small','가용 AI가 독립 의견 · 교차 반박 후 합의안을 정리합니다.')
  }
  for(const item of assignments){
    element(box,'b',item.role+' · '+(item.model||item.name)+' · '+item.effort)
    const samples=(context.jobs||[]).flatMap(j=>j.steps||[]).filter(s=>s.status==='완료'&&s.role===item.role&&s.name===item.name&&s.effort===item.effort&&s.model===item.model&&s.usage?.usd!=null).slice(0,5)
    if(samples.length){
      const mean=measure=>samples.reduce((sum,s)=>sum+measure(s.usage),0)/samples.length
      element(box,'small',(inEnglish()?'Average of the last '+samples.length+' with these settings · ':'같은 설정 최근 '+samples.length+'건 평균 · ')+count(Math.round(mean(u=>u.input+u.output)))+' '+uiLabel('토큰')+' · '+money(mean(u=>u.usd)))
    }
  }
  if(!names.length)element(box,'b','자동 선택 가능한 CLI 없음')
  const options=$('#comparison')
  options.replaceChildren()
  for(const model of new Set(names.flatMap(n=>models[n]||[]))){
    const row=element(options,'div',model)
    element(row,'b',money(estimate(model,{input:10000,output:1000})))
  }
  $('#compare').hidden=!options.children.length
}
// What the model list shows for the chosen AI: the entry for no model, then its models.
function modelMenu(state,keep=''){
  const name=$('#mode').value,saved=state?remoteDefault(state):{}
  // On a phone, the model saved for the default AI also applies when that AI is chosen by name.
  return {empty:saved.defaultLlm===name&&saved.defaultModel?'자동 선택':noModelLabel(name),entries:modelEntries(name,state,keep)}
}
let offeredModels=''
// `keep` is the model picked so far, which stays while its AI does, even if it is no longer offered. A locked one
// is let go, since a request for it would be refused.
function fillModels(keep=''){
  const menu=$('#model'),{empty,entries}=modelMenu(context,keep)
  offeredModels=JSON.stringify(modelMenu(context))
  menu.replaceChildren(new Option(empty,''))
  addModels(menu,entries)
  menu.value=entries.some(entry=>entry.model===keep&&entry.reason===undefined)?keep:''
}
function chooseMode(){
  fillModels()
  if(!takesOptions($('#mode').value))$('#effort').value='auto'
  preview()
}
function totals(parent,steps){
  const known=steps.filter(s=>s.usage)
  if(!known.length)return
  const priced=known.filter(s=>s.usage.usd!=null)
  const total=known.reduce((sum,s)=>sum+s.usage.input+s.usage.output,0)
  const amount=priced.reduce((sum,s)=>sum+s.usage.usd,0)
  const box=element(parent,'section','')
  box.className='usage'
  element(box,'b',count(total)+' '+uiLabel('토큰'))
  element(box,'span',priced.length?money(amount):uiLabel('비용 미제공'))
  if(priced.length<steps.length||known.length<steps.length)element(box,'small',uiLabel('일부만 집계'))
}
let seenJobs=new Set()
let lastProject
function notify(data){
  const running=new Set()
  for(const job of data.jobs){
    if(job.status==='실행 중')running.add(job.id)
    else if(!data.pushEnabled&&seenJobs.has(job.id)&&alerts.get()==='yes'&&window.Notification?.permission==='granted'){
      try{new Notification('Anthias · '+uiLabel(statusLabel(job)),{body:data.project+' · '+(job.session||'기본')})}catch{}
    }
  }
  seenJobs=running
}
const reserveOptions=[0,10,20,30,50,100]
function depthPanel(data){
  const panel=$('#workDepthPanel')
  if(!panel)return
  panel.hidden=data.remote
  if(data.remote)return
  const en=inEnglish()
  const depth=data.depth||resolveDepth({routing:data.routingPolicy,effort:data.effort})
  const disabled=data.jobs.some(j=>j.status==='실행 중')
  const badgeEl=$('#workDepthBadge')
  if(badgeEl)badgeEl.textContent=depthLabel(depth,en)
  const picked=DEPTH_LABELS[depth],descEl=$('#workDepthDesc')
  if(descEl)descEl.textContent=(en?picked?.descEn:picked?.descKo)||(en?'Set by hand under Advanced.':'고급에서 직접 정한 설정을 쓰고 있어요.')
  for(const button of panel.querySelectorAll('[data-depth]')){
    const key=button.dataset.depth
    const meta=DEPTH_LABELS[key]
    button.setAttribute('aria-pressed',String(depth===key))
    button.disabled=disabled
    const descEl=button.querySelector('.depth-desc')
    if(descEl&&meta)button.title=descEl.textContent=en?meta.descEn:meta.descKo
    button.onclick=async()=>{
      if(button.disabled)return
      const status=$('#workDepthStatus')
      if(status)status.textContent=en?'Saving…':'저장 중…'
      if(await post('/routing',{depth:key})){
        if(status)status.textContent=en?'Work depth saved':'작업 강도 저장 완료'
        last=''
        await refresh()
      }else if(status)status.textContent=''
    }
  }
  const singleNote=$('#workDepthSingleNote')
  if(singleNote){
    const single=data.available.length===1
    singleNote.hidden=!single
    singleNote.textContent=en
      ?'Only one AI is available, so cross-review is skipped. Model tier and effort still change where supported, along with automatic fix limits.'
      :'사용 가능한 AI가 1개여서 교차 검토는 생략합니다. 지원하는 모델 단계와 추론 강도, 자동 수정 횟수는 바뀝니다.'
  }
  const strategyNote=$('#workDepthStrategyNote')
  if(strategyNote){
    const strategy=data.routingPolicy?.strategy
    const kept=PRESERVED_STRATEGIES.includes(strategy)&&depth!=='custom'
    strategyNote.hidden=!kept
    if(kept){
      const label=strategy==='quota'?(en?'Remaining quota':'잔여 한도'):(en?'Custom':'사용자 정의')
      strategyNote.textContent=en
        ?`Routing strategy (${label}) is kept as configured.`
        :`배정 전략(${label})은 그대로 유지됩니다.`
    }
  }
}
// A switch under How AI works that only this computer changes. `field` is its name in /state and in the page.
const savingSwitch=new Set()
function switchPanel(data,field,path){
  const panel=$('#'+field+'Panel'),toggle=$('#'+field+'Toggle')
  if(!panel)return
  panel.hidden=data.remote||typeof data[field]!=='boolean'
  if(panel.hidden||savingSwitch.has(field))return
  toggle.checked=data[field]
  // A phone shows how it is set. Only this computer changes it.
  toggle.disabled=!!data.device
  $('#'+field+'Local').hidden=!data.device
  $('#'+field+'Label').textContent=uiLabel(data[field]?'켜짐':'꺼짐')
  toggle.onchange=async()=>{
    if(savingSwitch.has(field))return
    const enabled=toggle.checked
    savingSwitch.add(field)
    toggle.disabled=true
    $('#'+field+'Label').textContent=uiLabel(enabled?'켜짐':'꺼짐')
    let saved
    try{saved=await post(path,{enabled})}
    finally{
      savingSwitch.delete(field)
      toggle.disabled=false
      // A refused change goes back to what is saved.
      if(saved)data[field]=enabled
      $('#'+field+'Status').textContent=saved?uiLabel('적용됨'):''
      switchPanel(data,field,path)
    }
    last=''
    await refresh()
  }
}
function loginText(p,pause){
  if(p.installed&&p.enabled&&(['로그인 필요','로그인 확인 필요'].includes(p.status)||pause?.reason==='인증 필요'))return uiLabel('로그인이 필요해요')
  return (CLI_NAMES[p.name]||p.name)+' · '+uiLabel(p.ready?'로그인됨':p.status)
}
function providerPanel(data){
  const panel=$('#providers')
  panel.hidden=data.remote
  $('#aiMore').hidden=$('#providerMore').hidden=data.remote
  if($('#routingAdvanced'))$('#routingAdvanced').hidden=data.remote
  if(data.remote)return
  const disabled=data.jobs.some(j=>j.status==='실행 중')
  const countReady=data.available.length
  $('#setupCheck').textContent=document.documentElement.lang==='en'?
    countReady+' CLIs ready · '+(countReady<1?'Install and sign in to one CLI to start.':countReady===1?'One CLI can run tasks. Connect another for collaboration.':'Multi-agent tasks available.'):
    '연결된 도구 '+countReady+'개 · '+(countReady<1?'도구 하나를 설치하고 로그인하세요.':countReady===1?'작업 실행 가능 · 협업하려면 도구 하나를 더 연결하세요.':'여러 AI가 함께 작업할 수 있습니다.')
  const rules=data.routingPolicy||{auto:true,fallback:true,excluded:[]}
  const currentEffort=normalizeEffort(data.effort)
  const limitAction=data.limitAction??rules.limitAction??'ask'
  const stamp=JSON.stringify([rules,currentEffort,limitAction,data.providers.map(p=>[p.name,p.installed,p.enabled])])
  const choices=$('#routeCandidates')
  const tr=(ko,en)=>document.documentElement.lang==='en'?en:ko
  if(choices.dataset.stamp!==stamp){
    choices.dataset.stamp=stamp
    const auto=$('#autoRoute'),fallback=$('#autoFallback')
    auto.checked=rules.auto
    fallback.checked=rules.fallback
    $('#limitAction').value=['auto','off'].includes(limitAction)?limitAction:'ask'
    const strategyBox=$('#routeStrategy'),effortBox=$('#routeEffort'),reviewBox=$('#reviewOptions')
    strategyBox.replaceChildren()
    effortBox?.replaceChildren()
    reviewBox.replaceChildren()
    const strategy=element(element(strategyBox,'label',tr('기본 배정 전략','Default strategy')),'select','')
    strategy.id='routeStrategySelect'
    for(const [id,ko,en] of [['balanced','균형','Balanced'],['economy','절약','Economy'],['quality','성능','Quality'],['quota','잔여 한도','Remaining quota'],['custom','사용자 정의','Custom']])
      strategy.add(new Option(tr(ko,en),id))
    strategy.value=rules.strategy||'balanced'
    const sequence=element(strategyBox,'div','')
    sequence.id='routeSequence'
    sequence.setAttribute('role','group')
    sequence.setAttribute('aria-labelledby','applySequence')
    element(sequence,'p',uiLabel('1순위 AI를 먼저 쓰고, 소진되거나 보존 한도에 걸리면 다음 순위로 넘어갑니다. 1순위 한도가 다시 차면 1순위로 돌아옵니다.'))
    const orderList=element(sequence,'ol','')
    const applySequence=element(sequence,'button',uiLabel('한 AI씩 순서대로 쓰기'))
    applySequence.id='applySequence'
    applySequence.type='button'
    applySequence.className='light'
    if(effortBox){
      const effortSel=element(element(effortBox,'label',tr('기본 추론 강도','Default effort')),'select','')
      effortSel.id='routeEffortSelect'
      for(const [id,ko,en] of [['auto','자동 선택','Auto'],['low','low','low'],['medium','medium','medium'],['high','high','high'],['xhigh','xhigh','xhigh']])
        effortSel.add(new Option(tr(ko,en),id))
      effortSel.value=currentEffort
    }
    const reviewLabel=element(reviewBox,'label',tr('개발 후 다른 AI에게 교차 검토 요청','Ask a second AI to review development work'))
    const review=element(reviewLabel,'input','')
    review.type='checkbox'
    review.id='crossReview'
    review.checked=!!rules.crossReview
    reviewLabel.prepend(review)
    element(reviewBox,'p',tr('자동 배정을 끄면 직접 지정한 AI만 사용합니다. 자동 검토에는 두 개 이상의 AI가 필요합니다.','Turning off automatic routing uses only the selected AI. Automatic review needs two or more available providers.'))
    element(reviewBox,'p',tr('원격은 일반 원격 요청에, 대기열은 예약·반복 작업에도 적용됩니다. 소유자 기기는 로컬 권한을 사용합니다.','Remote controls non-owner requests. Queue includes scheduled and recurring jobs. Owner devices have local permissions.'))
    choices.replaceChildren()
    for(const provider of data.providers){
      const row=element(choices,'div','')
      element(row,'strong',provider.name)
      for(const [field,title] of [['excluded',tr('자동','Auto')],['remoteExcluded',tr('원격','Remote')],['queueExcluded',tr('대기열','Queue')]]){
        const label=element(row,'label',title)
        const check=element(label,'input','')
        check.type='checkbox'
        check.value=provider.name
        check.name=field
        check.setAttribute('aria-label',provider.name+' '+title)
        check.checked=!rules[field]?.includes(provider.name)
        check.disabled=!provider.enabled||!provider.installed
        label.prepend(check)
      }
      const label=element(row,'label',tr('우선순위','Priority'))
      label.className='weight'
      const weight=element(label,'select','')
      weight.name=provider.name
      weight.setAttribute('aria-label',provider.name+' '+label.textContent)
      for(const n of [5,4,3,2,1])weight.add(new Option(String(n),n))
      weight.value=String(rules.weights?.[provider.name]??3)
      // Priorities edited by hand change the order too.
      weight.onchange=()=>{
        order=savedOrder(currentWeights())
        drawOrder()
      }
    }
    const currentWeights=()=>Object.fromEntries([...choices.querySelectorAll('.weight select')].map(n=>[n.name,Number(n.value)]))
    const savedOrder=weights=>sequentialOrder(weights).filter(name=>data.providers.some(p=>p.name===name))
    let order=savedOrder(rules.weights)
    const applyOrder=()=>{
      const preset=sequentialPreset(order)
      strategy.value=preset.strategy
      for(const weight of choices.querySelectorAll('.weight select'))if(Object.hasOwn(preset.weights,weight.name))weight.value=String(preset.weights[weight.name])
    }
    const orderApplied=()=>{
      const {weights}=sequentialPreset(order),current=currentWeights()
      return strategy.value==='custom'&&order.every(name=>current[name]===weights[name])
    }
    const move=(index,step)=>{
      // Once the preset is filled in, later moves refill it so that saving never keeps an older order.
      const applied=orderApplied()
      const name=order[index]
      order.splice(index,1)
      order.splice(index+step,0,name)
      if(applied)applyOrder()
      drawOrder()
      // The list was redrawn, so return the focus to the AI that moved.
      const buttons=[...orderList.children[index+step].querySelectorAll('button')]
      const same=buttons[step<0?0:1]
      ;(same.disabled?buttons.find(b=>!b.disabled):same)?.focus()
    }
    const drawOrder=()=>{
      orderList.replaceChildren()
      order.forEach((name,index)=>{
        const item=element(orderList,'li','')
        element(item,'strong',name)
        for(const [step,arrow,title] of [[-1,'↑','위로'],[1,'↓','아래로']]){
          const button=element(item,'button',arrow)
          button.type='button'
          button.className='light'
          button.setAttribute('aria-label',uiLabel(name+' '+title+' 이동'))
          button.disabled=!auto.checked||!order[index+step]
          button.onclick=()=>move(index,step)
        }
      })
    }
    const hint=element(reviewBox,'p',tr('5가 가장 높습니다. 동점이면 균형 기준을 적용합니다.','5 has highest priority. Balanced routing breaks ties.'))
    const sync=()=>{
      strategy.disabled=fallback.disabled=review.disabled=applySequence.disabled=!auto.checked
      hint.hidden=strategy.value!=='custom'
      for(const label of choices.querySelectorAll('.weight'))label.hidden=hint.hidden
      drawOrder()
    }
    applySequence.onclick=()=>{
      applyOrder()
      sync()
      const notice=$('#routingSaving')
      if(notice)notice.textContent=uiLabel('순서를 채웠습니다. 배정 설정 저장을 누르면 적용됩니다.')
    }
    auto.onchange=strategy.onchange=sync
    sync()
  }
  $('#saveRouting').disabled=disabled
  $('#saveRouting').onclick=async()=>{
    const auto=$('#autoRoute').checked,fallback=$('#autoFallback').checked
    const strategy=$('#routeStrategySelect').value,crossReview=$('#crossReview').checked
    const effort=$('#routeEffortSelect')?.value||'auto'
    const weights=Object.fromEntries([...choices.querySelectorAll('select')].map(n=>[n.name,Number(n.value)]))
    const blocked=field=>[...choices.querySelectorAll('input[name="'+field+'"]:not(:checked)')].map(n=>n.value)
    const excluded=blocked('excluded'),remoteExcluded=blocked('remoteExcluded'),queueExcluded=blocked('queueExcluded')
    const notice=$('#routingSaving')||$('#saving')
    if(auto&&data.available.length&&data.available.every(name=>excluded.includes(name))){
      notice.textContent=tr('자동 배정할 AI를 선택하세요.','Choose an available AI for automatic routing.')
      return
    }
    if(await post('/routing',{auto,fallback,excluded,remoteExcluded,queueExcluded,strategy,crossReview,weights,effort,limitAction:$('#limitAction').value})){
      notice.textContent=tr('배정 설정 저장 완료','Routing preferences saved')
      if($('#workDepthStatus'))$('#workDepthStatus').textContent=''
      last=''
      await refresh()
    }
  }
  const grid=$('#connections')
  $('#connectionsBusy').hidden=!disabled
  grid.replaceChildren()
  for(const p of data.providers){
    const row=element(grid,'section','')
    row.className=p.ready?'connected':''
    const pause=p.installed&&p.enabled?data.paused?.[p.name]:null
    const label=element(row,'label','')
    const who=element(label,'span','')
    who.className='ai-name'
    element(who,'b',p.name).translate=false
    const state=element(who,'small',loginText(p,pause))
    state.className='ai-login-state'
    const use=element(label,'span',inEnglish()?'Use':'사용')
    use.className='ai-use'
    const toggle=element(use,'input','')
    toggle.type='checkbox'
    toggle.checked=p.enabled&&p.installed
    toggle.disabled=disabled||!p.installed
    toggle.setAttribute('role','switch')
    toggle.onchange=async()=>{
      toggle.disabled=true
      if(!await configure({action:'toggle',name:p.name,enabled:toggle.checked}))providerPanel(data)
    }
    if(pause){
      const note=element(row,'small',uiLabel(pauseNote(data,p.name)))
      note.className='quota-pause'
      if(!pause.recheck&&Number.isFinite(pause.until))note.title=new Date(pause.until).toLocaleString(inEnglish()?'en':'ko')
    }
    const commands={Codex:'codex login',Claude:'claude auth login',Grok:'grok login',Gemini:'agy login'}
    if((!p.ready||pause?.reason==='인증 필요')&&commands[p.name]&&p.enabled)element(row,'code',p.installed?commands[p.name]:({Claude:'npm install -g @anthropic-ai/claude-code',Codex:'npm install -g @openai/codex',Gemini:'https://antigravity.google/',Grok:'https://docs.grok.com/build/overview'})[p.name])
    const reserveLabel=element(row,'label','자동 모드 보존 한도')
    const reserve=element(reserveLabel,'select','')
    const current=Number(data.reserve?.[p.name]??0)
    for(const pct of reserveOptions)reserve.add(new Option(pct+'%',String(pct)))
    if(!reserveOptions.includes(current))reserve.add(new Option(current+'%',String(current)))
    reserve.value=String(current)
    reserve.disabled=disabled
    reserve.onchange=async()=>{
      reserve.disabled=true
      if(!await configure({action:'reserve',name:p.name,percent:Number(reserve.value)}))providerPanel(data)
    }
    if(current>0){
      const label=element(row,'label','다른 도구 실패 시 보존 한도')
      const floor=element(label,'select','')
      floor.add(new Option('기본 한도 유지','-1'))
      const saved=data.recoveryFloor?.[p.name]??-1
      for(const value of new Set([...reserveOptions,saved])){
        if(value>=0&&value<current)floor.add(new Option(value+'%',String(value)))
      }
      floor.value=String(saved)
      floor.disabled=disabled
      floor.onchange=async()=>{
        floor.disabled=true
        if(!await configure({action:'recoveryFloor',name:p.name,percent:Number(floor.value)}))providerPanel(data)
      }
    }
    if(p.canTest){
      const test=element(row,'button','연결 검사')
      test.disabled=disabled
      test.onclick=()=>testProviderConnection(p.name)
    }
  }
  $('#rescan').disabled=disabled
  const preferences=$('#preferred')
  preferences.replaceChildren()
  for(const [category,title] of Object.entries(categories)){
    const label=element(preferences,'label',title)
    const menu=element(label,'select','')
    menu.add(new Option('자동', ''))
    for(const name of data.available)menu.add(new Option(name,name))
    const value=data.preferred[category]||''
    if(value&&!data.available.includes(value))menu.add(new Option(value+' · 비활성',value))
    menu.value=value
    menu.disabled=disabled
    menu.onchange=()=>configure({action:'prefer',name:menu.value,category})
  }
}
async function configure(body){
  $('#saving').textContent='확인 중…'
  const ok=await post('/providers',body)
  $('#saving').textContent=ok?'적용됨':'설정을 확인해 주세요.'
  if(ok){last='';await refresh()}
  return ok
}
function rate(parent,job,step,index){
  const section=element(parent,'section','')
  section.className='rating'
  const category=step.category||(step.role==='검토'?'review':classify(job.prompt))
  element(section,'span',uiLabel(categories[category])+(inEnglish()?' result':' 결과'))
  for(const [rating,text] of [[1,'좋았어요'],[-1,'아쉬워요']]){
    const button=element(section,'button',uiLabel(text))
    button.setAttribute('aria-pressed',String(step.rating===rating))
    button.onclick=()=>post('/rating',{id:job.id,index,rating:step.rating===rating?0:rating})
  }
}

function preferences(data){
  depthPanel(data)
  switchPanel(data,'otherChats','/other-chats')
  switchPanel(data,'screenCheck','/screen-check')
  providerPanel(data)
  mountCliUpdates(data,post)
  mountDesign(data,refresh)
  notify(data)
  $('#projects').hidden=data.remote
  $('#recovery').hidden=data.remote
  if(lastProject!==data.projectId){
    const switchedProject=lastProject!==undefined
    lastProject=data.projectId
    $('#compose').dataset.project=data.projectId
    if(!switchedProject)$('#compose').dispatchEvent(new window.Event('anthias:project'))
    if(switchedProject){
      $('#session').value='기본'
      $('#session').dispatchEvent(new window.Event('change',{bubbles:true}))
      $('#compose textarea').value=''
      $('#compose textarea').dispatchEvent(new window.Event('input',{bubbles:true}))
      $('#filter').value=''
    }
    if(!data.remote)$('#repo').value=data.projectId
  }
  const sessions=[...new Set(['기본',...data.jobs.map(j=>j.session||'기본')])]
  $('#sessions').replaceChildren(...sessions.map(s=>new Option(s,s)))
  const filter=$('#filter')
  const selected=filter.value
  filter.replaceChildren(new Option('모든 세션',''),...sessions.map(s=>new Option(s,s)))
  filter.value=sessions.includes(selected)?selected:''
  dashboard($('#dashboard'),data.metrics)
  usageView($('#usageView'),data)
  $('#limits').textContent=document.documentElement.lang==='en'?(data.checkedAt?'Checked '+new Date(data.checkedAt).toLocaleTimeString('en'):'Checking quota')+' · '+data.available.length+' available':(data.checkedAt?'한도 확인 '+new Date(data.checkedAt).toLocaleTimeString('ko'):'한도 확인 중')+
    ' · 사용 가능 '+data.available.length+'개'
  $('#alerts').textContent=alerts.get()==='yes'?'알림 끄기':'완료 알림 켜기'
}
function latestResult(job,byId){
  const seen=new Set()
  while(job.supersededBy&&!seen.has(job.id)){
    seen.add(job.id)
    const next=byId.get(job.supersededBy)
    if(!next)break
    job=next
  }
  return job.id
}
function openResult(id){
  window.dispatchEvent(new window.CustomEvent('anthias:detail',{detail:id}))
}
function controls(card,job,data,running,byId){
  const latest=job.supersededBy&&latestResult(job,byId)
  for(const [id,label] of [[job.parentId,'앞 작업 보기'],[latest,'최신 결과 보기']]){
    if(!id||id===job.id||!byId.has(id))continue
    const link=element(card,'button',uiLabel(label))
    link.className='light'
    link.onclick=()=>openResult(id)
  }
  if(job.validation?.ok){
    const info=element(card,'p',validationStatusLine(job.validation,{prefix:true}))
    info.className=job.validation.unverified?'validation warn':'validation ok'
  }
  if(job.parts)for(const [i,p] of job.parts.entries()){
    element(card,'p',uiLabel('레인 '+(i+1))+' · '+p.prompt)
    // A held task already lists each folder with its changed files above.
    if(!job.merged&&!job.hold&&p.dir)element(card,'code',p.dir)
  }
  if(data.remote||!job.baseCommit||job.chat&&job.status!=='실행 중')return
  const council=job.mode==='Discuss'&&job.status!=='실행 중'
  if(!council)stationControls(card,job,context,post)
  if(job.applied)element(card,'p',job.pushed?'✓ '+uiLabel('푸시 완료')+' '+job.commit.slice(0,8):job.commit?'✓ '+uiLabel('커밋 완료'):'✓ '+uiLabel('원본에 반영됨'))
  if(job.commit)return
  const actions=element(card,'section','')
  actions.className='actions tools'
  if(job.status==='실행 중'){
    element(actions,'button',uiLabel('중지')).onclick=()=>post('/control',{id:job.id,action:'stop'})
    return
  }
  if(job.parts&&!job.merged)return
  if(job.applied||normalizeGuidance(job)){
    if(!actions.childNodes.length)actions.remove()
    return
  }
  // The same action already stands at the top of the page.
  if(resultActions(job).some(a=>a.id==='redo'))return actions.childNodes.length?undefined:actions.remove()
  const resume=element(actions,'button',uiLabel('이어서 작업'))
  resume.className='light'
  resume.onclick=()=>resumeJob(job)
}

// Shows the change of a task. Applying, committing and pushing happen from here only.
async function compareChanges(job,{focusApply=false}={}){
  // The window keeps the project it was opened in.
  const data=context
  const latest=job.supersededBy&&latestResult(job,new Map(data.jobs.map(j=>[j.id,j])))
  const review=$('#review'),patch=$('#patch'),status=$('#reviewStatus'),conflicts=$('#reviewConflicts')
  const resolve=$('#resolveConflict'),jump=$('#reviewLatest')
  jump.hidden=!latest||latest===job.id
  jump.onclick=()=>{review.close();openResult(latest)}
  const apply=$('#apply'),commit=$('#commit'),publish=$('#publish'),port=$('#port')
  const accept=$('#acceptUnmet'),message=$('#commitMessage'),publishReason=$('#publishReason')
  const statusText=(...messages)=>{
    status.textContent=messages.filter(Boolean).map(uiLabel).join(' ')
    status.hidden=!status.textContent
  }
  message.value=Array.from((job.turns?.[0]||job.prompt||'').split(/\r?\n/,1)[0].trim()).slice(0,72).join('')

  async function loadReview(ported=false){
    const response=await authorized('/diff/'+job.id)
    if(!response.ok){
      const error=await response.json().catch(()=>({}))
      const reason=uiLabel(error.reason||'비교할 수 없습니다. 작업 폴더와 변경 파일 크기를 확인해 주세요.')
      if(review.open)statusText(reason)
      else alert(reason)
      return
    }
    const {hash,diff,files=[],sourceBranch,target,source,appliedDirty,validation=job.validation,quality=job.quality,
      unmet=quality?.evidence?.verdicts?.filter(v=>v.status==='미충족')||[]}=await response.json()
    const blocked=publishBlock({...job,validation,quality},{acceptUnverified:true})
    const needsUnverifiedConfirm=validation?.unverified===true
    const ready=Boolean(diff)&&job.status==='완료'
    let moved=Boolean(source?.moved),dirty=job.applied?Boolean(appliedDirty):source?.clean===false
    let busy=false,stale=false
    patch.textContent=diff||uiLabel('변경된 파일이 없습니다.')
    const fileList=$('#reviewFiles ul')
    fileList.replaceChildren()
    for(const {path,added,deleted} of files){
      const row=element(fileList,'li','')
      element(row,'span',path).translate=false
      element(row,'small',added===null||deleted===null?uiLabel('바이너리'):`+${added} / −${deleted}`)
    }
    $('#reviewFiles').hidden=!files.length
    apply.hidden=!ready||Boolean(job.applied)
    const impact=$('#reviewImpact')
    const branch=sourceBranch===null?uiLabel('분리된 HEAD'):sourceBranch||target?.branch||uiLabel('브랜치 미확인')
    const fileCount=inEnglish()?`${files.length} ${files.length===1?'file':'files'}`:`파일 ${files.length}개`
    impact.textContent=[uiLabel('원본 작업 폴더'),branch,fileCount,uiLabel('커밋 생성 안 함')].join(' · ')
    impact.hidden=apply.hidden
    commit.hidden=!ready
    publish.hidden=apply.hidden||Boolean(blocked)||!target||!validation?.ok
    publishReason.textContent=ready&&blocked?uiLabel(blocked.reason):''
    publishReason.hidden=!publishReason.textContent
    $('#reviewMessage').hidden=!ready
    $('#reviewUnmet').hidden=!unmet.length
    const list=$('#reviewUnmet ul')
    list.replaceChildren()
    for(const {item,reason} of unmet)element(list,'li',item&&item!==reason?item+' — '+reason:item||reason)
    accept.checked=false
    conflicts.replaceChildren()
    conflicts.hidden=resolve.hidden=true
    statusText(moved&&'작업 이후 원본의 커밋이 바뀌었습니다.',
      dirty&&'원본에 커밋하지 않은 변경이 있습니다.',
      validation?.ok===false&&'변경 검증에 실패했습니다. 검증 결과를 확인하세요.',
      ported&&'최신 원본에 맞췄습니다. 변경을 다시 확인하세요.')

    function updateActions(){
      const disabled=busy||stale||moved||dirty||validation?.ok===false
      const needsAcceptance=unmet.length>0&&!accept.checked
      apply.disabled=commit.disabled=disabled||needsAcceptance
      publish.disabled=disabled
      port.hidden=!moved||!ready||Boolean(job.applied)
      port.disabled=resolve.disabled=busy
    }
    accept.onchange=updateActions
    updateActions()

    async function send(action,payload){
      if(busy)return
      busy=true
      updateActions()
      if(action==='port')statusText('최신 원본에 옮기고 검증 중입니다.')
      try{
        const ok=await post('/control',{id:job.id,action,...payload},error=>{
          if(port.onclick!==submitPort)return
          if(error.error==='moved')moved=true
          if(error.error==='dirty')dirty=true
          if(error.error==='changed'||error.committed||error.error==='unmet_verdict'||error.error==='validation_failed')stale=true
          conflicts.replaceChildren()
          for(const file of error.files||[])element(conflicts,'li',file)
          conflicts.hidden=!conflicts.childElementCount
          resolve.hidden=error.error!=='conflict'
          statusText(error.reason||'요청을 처리하지 못했습니다.')
        })
        if(!ok||!review.open||port.onclick!==submitPort)return
        if(action==='port'){
          stale=true
          try{await loadReview(true)}catch{statusText('변경 비교를 불러오지 못했습니다.')}
        }else review.close()
      }finally{
        busy=false
        if(port.onclick===submitPort)updateActions()
      }
    }

    const acceptance=()=>unmet.length&&accept.checked?{acceptUnmet:true}:{}
    apply.onclick=()=>{
      if(confirm(uiLabel('검토한 변경을 원본 작업 폴더에 반영할까요? Git 커밋은 생성하지 않습니다.')))
        return send('apply',{hash,...acceptance()})
    }
    commit.onclick=()=>{
      if(!message.value.trim()){statusText('커밋 메시지를 확인하세요.');message.focus();return}
      return send('commit',{hash,message:message.value,...acceptance()})
    }
    publish.onclick=()=>{
      if(!message.value.trim()){statusText('커밋 메시지를 확인하세요.');message.focus();return}
      if(needsUnverifiedConfirm&&!confirm(uiLabel('구문 검사·테스트가 실행되지 않은 미검증 변경입니다. 그래도 푸시할까요?')))return
      if(confirm(uiLabel('원본에 반영하고 다음 브랜치로 푸시할까요?')+' origin/'+target.branch))
        return send('publish',{hash,target,message:message.value,...(needsUnverifiedConfirm?{acceptUnverified:true}:{})})
    }
    resolve.onclick=async()=>{
      if(busy)return
      busy=true
      updateActions()
      try{
        const mode=data.routingPolicy?.auto===false?selection().mode:'Auto'
        const ok=await post('/jobs',{projectId:data.projectId,session:job.session||'기본',mode,continueFrom:job.id,resolve:true},
          error=>statusText(error.reason||'요청을 처리하지 못했습니다.'))
        if(ok&&port.onclick===submitPort)review.close()
      }finally{busy=false;if(port.onclick===submitPort)updateActions()}
    }
    const submitPort=()=>send('port',{})
    port.onclick=submitPort
    if(!review.open)review.showModal()
  }
  try{
    await loadReview()
    // Unmet items have to be accepted before the button works.
    const next=!$('#apply').disabled?$('#apply'):$('#reviewUnmet').hidden?null:$('#acceptUnmet')
    if(focusApply&&$('#review').open&&!$('#apply').hidden)next?.focus()
  }catch{alert(uiLabel('변경 비교를 불러오지 못했습니다.'))}
}
async function takeScreens(job){
  if(!askConfirm(uiLabel('프로젝트 코드(npm run dev)를 실행해 화면을 찍습니다. 계속할까요?')))return false
  return post('/jobs/'+job.id+'/screens',{action:'take'},error=>showErrorToast(uiLabel(error.reason||'요청을 처리하지 못했습니다.')))
}
const PREVIEW_DRAFT_KEY='anthias.preview.draft.v1'
let previewDraftMemory={}
function readPreviewDrafts(){
  try{
    const raw=window.sessionStorage.getItem(PREVIEW_DRAFT_KEY)
    const parsed=raw?JSON.parse(raw):null
    if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)){
      previewDraftMemory={...parsed}
      return {...parsed}
    }
  }catch{}
  return {...previewDraftMemory}
}
function writePreviewDrafts(map){
  previewDraftMemory={...map}
  try{
    if(Object.keys(map).length)window.sessionStorage.setItem(PREVIEW_DRAFT_KEY,JSON.stringify(map))
    else window.sessionStorage.removeItem(PREVIEW_DRAFT_KEY)
  }catch{}
}
function savePreviewDraft(projectId,sessionName,prompt){
  const text=String(prompt||'').trim()
  if(!projectId||!text)return
  const map=readPreviewDrafts()
  map[previewKey(projectId,sessionName)]=text
  writePreviewDrafts(map)
}
function clearPreviewDraft(projectId,sessionName){
  if(!projectId)return
  const key=previewKey(projectId,sessionName)
  const map=readPreviewDrafts()
  if(!Object.hasOwn(map,key))return
  delete map[key]
  writePreviewDrafts(map)
}
function restorePromptToBox(projectId,sessionName,prompt,{dispatch=true}={}){
  const text=String(prompt||'').trim()
  if(!text)return false
  const box=$('#compose textarea')
  const currentSession=$('#session')?.value?.trim()||'기본'
  if(!box||box.value.trim())return false
  if(context?.projectId&&projectId&&context.projectId!==projectId)return false
  if(currentSession!==(sessionName||'기본'))return false
  box.value=text
  if(dispatch)box.dispatchEvent(new window.Event('input',{bubbles:true}))
  return true
}
function clearPromptFromBox(projectId,sessionName,prompt){
  const text=String(prompt||'').trim()
  if(!text)return false
  const box=$('#compose textarea')
  const currentSession=$('#session')?.value?.trim()||'기본'
  if(!box||box.value.trim()!==text)return false
  if(context?.projectId&&projectId&&context.projectId!==projectId)return false
  if(currentSession!==(sessionName||'기본'))return false
  box.value=''
  box.dispatchEvent(new window.Event('input',{bubbles:true}))
  return true
}
const PREVIEW_POLL_BASE_MS=400
const PREVIEW_POLL_MAX_MS=5000
const PREVIEW_POLL_FAIL_LIMIT_MS=60000
const previewEntries=new Map(),previewTimers=new Map(),previewStarting=new Set()
let previewPatchPainter=null
const previewKey=(projectId,sessionName)=>projectId+'\n'+(sessionName||'기본')
function stopPreviewTimer(key){
  const timer=previewTimers.get(key)
  if(timer){clearTimeout(timer);previewTimers.delete(key)}
}
function notifyPreview(){previewPatchPainter?.()}
function dropPreviewEntry(key,{notifyServer=false,keepalive=false}={}){
  stopPreviewTimer(key)
  const entry=previewEntries.get(key)
  if(!entry)return
  previewEntries.delete(key)
  entry.controller?.abort()
  if(notifyServer&&entry.id&&limitNotice?.body?.previewPatchId===entry.id){
    const {previewPatchId:_,...rest}=limitNotice.body
    limitNotice={...limitNotice,body:rest}
  }
  if(entry.id){
    revokePreviewBlobs(entry.id)
    if(notifyServer){
      void authorized('/preview-patch',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'cancel',id:entry.id,projectId:entry.projectId}),...(keepalive?{keepalive:true}:{}),projectId:entry.projectId}).catch(()=>{})
    }
  }
  notifyPreview()
}
function collectComposeDraft({chat=false}={}){
  if(!context||context.requestsBlocked)return null
  const targetContext=context
  const targetSession=$('#session').value.trim()||'기본'
  const targetProject=targetContext.projectId
  const prompt=$('#compose textarea').value.trim()
  const queue=!targetContext.remote&&!!$('#queue')?.checked
  const whenValue=!targetContext.remote&&$('#when')?.value?Date.parse($('#when').value):0
  const when=Number.isFinite(whenValue)?whenValue:0
  const repair=!targetContext.remote&&!!$('#repair')?.checked
  const picked=selection(),otherChats=otherChatsChoice()
  const continueFrom=$('#useResult').getAttribute('aria-pressed')==='true'&&continuationId(targetContext,targetSession,picked.mode,chat)
  const saved=remoteDefault(targetContext)
  const execution=chat||targetContext.remote?{}:executionOptions()
  if(!execution)return null
  const designId=chat?undefined:attached(targetProject)
  const recover=chat?false:$('#recover').checked
  const tokens=chat?0:Number($('#tokens').value)
  const usd=chat?0:Number($('#usd').value)
  return {
    targetContext,targetSession,targetProject,prompt,chat,
    queue,when,repair,picked,otherChats,continueFrom,saved,execution,designId,recover,tokens,usd
  }
}
async function submitComposeDraft(draft,{previewPatchId,attachments:presetAttachments,onError,skipIntercept=false,onAccepted}={}){
  if(!draft||!context||context.requestsBlocked||preparing)return false
  const {targetContext,targetSession,targetProject,prompt,chat,queue,when,repair,picked,otherChats,continueFrom,saved,execution,designId,recover,tokens,usd}=draft
  if(context.projectId!==targetProject)return false
  preparing=true
  let attachments,latestContext
  try{
    if(Array.isArray(presetAttachments))attachments=presetAttachments
    else{
      attachments=await attachmentIds(targetSession)
      if(!attachments||context?.projectId!==targetProject)return false
    }
    if(!skipIntercept&&!previewPatchId&&!chat&&!attachments.length&&intercept(targetContext,prompt))return false
    if(!prompt)return false
    latestContext=context?.projectId===targetProject?context:targetContext
    if(!await confirmDirtyBeforeSubmit({state:latestContext,targetProject,prompt,mode:picked.mode,chat}))return false
  }finally{preparing=false}
  const submitContext=context?.projectId===targetProject?context:latestContext||targetContext
  const expected=!chat?previewAssignment(submitContext,{
    ...picked,
    prompt,
    strategy:!submitContext.remote?execution.strategy:undefined,
    floor:!submitContext.remote?execution.floor:0,
    when:queue?when:undefined,
    ...saved
  }).expected:null
  let acceptedFlag=false
  const sent=await post('/jobs',{
    ...execution,chat,
    ...(continueFrom?{continueFrom}:{}),
    ...(attachments.length?{attachments}:{}),
    ...(previewPatchId?{previewPatchId}:{}),
    prompt,designId,...picked,...saved,...otherChats,
    ...(expected?{expected}:{}),
    projectId:targetProject,session:targetSession,recover,tokens,usd,queue,when,repair
  },onError,false,{
    accepted(){
      acceptedFlag=true
      const currentSession=$('#session').value.trim()||'기본'
      if(currentSession===targetSession&&context?.projectId===targetProject){
        // Keep anything typed while the server was answering.
        if($('#compose textarea').value.trim()===prompt)$('#compose textarea').value=''
        if($('#when'))$('#when').value=''
      }
      if(designId&&attached(targetProject)===designId)detach()
      const EventCtor=window.CustomEvent||window.Event
      $('#compose').dispatchEvent(new EventCtor('anthias:submitted',{detail:{session:targetSession,projectId:targetProject,prompt,attachments}}))
      onAccepted?.()
      preview()
    }
  })
  return Boolean(sent&&acceptedFlag)
}
function applyPreviewSnapshot(entry,payload){
  if(!payload||typeof payload!=='object')return
  if(payload.id)entry.id=payload.id
  if(payload.state)entry.state=payload.state
  entry.reason=payload.reason||''
  entry.possible=payload.possible
  entry.plan=payload.plan||''
  entry.path=payload.path||'/'
  entry.shots=Array.isArray(payload.shots)?payload.shots:[]
  entry.agent=payload.agent||entry.agent||''
  entry.model=payload.model||entry.model||''
  if(payload.usage!==undefined)entry.usage=payload.usage
}
function pollPreview(key,entry){
  stopPreviewTimer(key)
  if(previewEntries.get(key)!==entry||!entry.id||entry.state!=='running')return
  const delayMs=entry.pollDelay||PREVIEW_POLL_BASE_MS
  const timer=setTimeout(async()=>{
    previewTimers.delete(key)
    if(previewEntries.get(key)!==entry||!entry.id||entry.state!=='running')return
    try{
      const r=await authorized('/preview-patch/'+encodeURIComponent(entry.id),{cache:'no-store',projectId:entry.projectId})
      if(previewEntries.get(key)!==entry)return
      if(r.status===401){requireKey();return}
      if(r.status===404){
        entry.state='failed'
        entry.reason='미리보기가 만료되었거나 사라졌습니다.'
        notifyPreview()
        return
      }
      if(r.ok){
        entry.pollDelay=PREVIEW_POLL_BASE_MS
        entry.pollFailedAt=0
        const next=await r.json().catch(()=>null)
        if(previewEntries.get(key)!==entry)return
        applyPreviewSnapshot(entry,next)
        notifyPreview()
        if(entry.state==='running')pollPreview(key,entry)
        return
      }
    }catch{}
    if(previewEntries.get(key)!==entry||entry.state!=='running')return
    const now=Date.now()
    if(!entry.pollFailedAt)entry.pollFailedAt=now
    if(now-entry.pollFailedAt>=PREVIEW_POLL_FAIL_LIMIT_MS){
      entry.state='failed'
      entry.reason='서버 연결을 확인해 주세요.'
      notifyPreview()
      return
    }
    entry.pollDelay=Math.min(PREVIEW_POLL_MAX_MS,Math.round((entry.pollDelay||PREVIEW_POLL_BASE_MS)*2))
    pollPreview(key,entry)
  },delayMs)
  previewTimers.set(key,timer)
}
const previewPatchApi={
  onUpdate(fn){previewPatchPainter=fn},
  active(projectId,sessionName){return previewEntries.get(previewKey(projectId,sessionName))||null},
  setDevice(projectId,sessionName,device){
    const entry=previewEntries.get(previewKey(projectId,sessionName))
    if(entry)entry.device=device==='mobile'?'mobile':'desktop'
  },
  async start(draftOverride){
    if(!context||!canPreviewPatch(context)||!canSubmitJobs(context))return false
    let draft=draftOverride?{...draftOverride,targetContext:context}:collectComposeDraft({chat:false})
    if(!draft||!draft.prompt)return false
    const key=previewKey(draft.targetProject,draft.targetSession)
    const current=previewEntries.get(key)
    if(previewStarting.has(key)||(current&&(current.state==='creating'||current.state==='running')))return false
    previewStarting.add(key)
    let entry=null
    try{
      if(!Array.isArray(draft.attachments)){
        const attachments=await attachmentIds(draft.targetSession)
        if(!attachments||context?.projectId!==draft.targetProject)return false
        draft={...draft,attachments}
      }
      if(!askConfirm(uiLabel('프로젝트 코드(npm run dev)를 실행하고, 지금 화면에 보이는 글과 요청을 AI에게 한 번 보내 미리보기를 만듭니다. AI 사용량이 차감될 수 있습니다. 계속할까요?')))return false
      if(!context||context.projectId!==draft.targetProject)return false
      if(current)dropPreviewEntry(key,{notifyServer:true})
      savePreviewDraft(draft.targetProject,draft.targetSession,draft.prompt)
      clearPromptFromBox(draft.targetProject,draft.targetSession,draft.prompt)
      const controller=typeof AbortController==='function'?new AbortController():null
      entry={
        id:'',projectId:draft.targetProject,session:draft.targetSession,
        state:'creating',reason:'',possible:null,plan:'',path:'/',shots:[],
        agent:'',model:'',usage:null,draft,proceeding:false,proceeded:false,cancelling:false,device:'desktop',
        controller,left:false,pollDelay:PREVIEW_POLL_BASE_MS,pollFailedAt:0
      }
      previewEntries.set(key,entry)
      notifyPreview()
    }finally{
      previewStarting.delete(key)
    }
    try{
      const r=await authorized('/preview-patch',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        projectId:draft.targetProject,
        ...(entry.controller?{signal:entry.controller.signal}:{}),
        body:JSON.stringify({
          action:'create',
          projectId:draft.targetProject,
          session:draft.targetSession,
          prompt:draft.prompt,
          mode:draft.picked.mode,
          model:draft.picked.model,
          effort:draft.picked.effort
        })
      })
      entry.controller=null
      if(previewEntries.get(key)!==entry){
        if(r.ok){
          const created=await r.json().catch(()=>({}))
          if(created?.id){
            void authorized('/preview-patch',{method:'POST',headers:{'Content-Type':'application/json'},
              body:JSON.stringify({action:'cancel',id:created.id,projectId:entry.projectId}),
              ...(entry.left?{keepalive:true}:{}),projectId:entry.projectId}).catch(()=>{})
          }
        }
        return false
      }
      if(r.status===401){requireKey();return false}
      if(r.status===428){
        dropPreviewEntry(key)
        clearPreviewDraft(draft.targetProject,draft.targetSession)
        restorePromptToBox(draft.targetProject,draft.targetSession,draft.prompt)
        showErrorToast(uiLabel('소유자 확인을 취소했습니다.'))
        return false
      }
      if(!r.ok){
        const answer=await r.json().catch(()=>({}))
        let reason=answer.reason||({403:'권한 또는 확인 암호를 확인하세요.',409:'미리보기를 만들지 못했습니다.'})[r.status]||'미리보기를 만들지 못했습니다.'
        if(r.status===409&&answer.error==='exhausted'){
          const refusal=limitRefusal(answer)
          reason=[refusal.title,...refusal.lines].filter(Boolean).join(' · ')
        }
        entry.state='failed'
        entry.reason=reason
        notifyPreview()
        return false
      }
      const created=await r.json().catch(()=>({}))
      if(previewEntries.get(key)!==entry){
        if(created?.id){
          void authorized('/preview-patch',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({action:'cancel',id:created.id,projectId:entry.projectId}),
            ...(entry.left?{keepalive:true}:{}),projectId:entry.projectId}).catch(()=>{})
        }
        return false
      }
      applyPreviewSnapshot(entry,{state:'running',...created})
      notifyPreview()
      if(entry.state==='running'&&entry.id)pollPreview(key,entry)
      return true
    }catch{
      entry.controller=null
      if(previewEntries.get(key)!==entry)return false
      entry.state='failed'
      entry.reason='서버 연결을 확인해 주세요.'
      notifyPreview()
      return false
    }
  },
  cancel(projectId,sessionName){
    const key=previewKey(projectId,sessionName)
    const entry=previewEntries.get(key)
    dropPreviewEntry(key,{notifyServer:true})
    clearPreviewDraft(projectId,sessionName)
    if(entry?.draft?.prompt)restorePromptToBox(projectId,sessionName,entry.draft.prompt)
  },
  async again(projectId,sessionName){
    const key=previewKey(projectId,sessionName)
    const entry=previewEntries.get(key)
    if(!entry||entry.proceeding||entry.proceeded)return false
    const draft=entry.draft
    dropPreviewEntry(key,{notifyServer:true})
    const started=await previewPatchApi.start(draft)
    if(!started&&!previewEntries.has(key)){
      clearPreviewDraft(projectId,sessionName)
      if(draft?.prompt)restorePromptToBox(projectId,sessionName,draft.prompt)
    }
    return started
  },
  async proceed(projectId,sessionName){
    const key=previewKey(projectId,sessionName)
    const entry=previewEntries.get(key)
    if(!entry||entry.state!=='done'||!entry.id||entry.proceeding||entry.proceeded)return false
    entry.proceeding=true
    notifyPreview()
    let usedError=false
    const ok=await submitComposeDraft(entry.draft,{
      previewPatchId:entry.id,
      attachments:entry.draft.attachments,
      onError(answer){
        if(answer?.error==='preview_used')usedError=true
        if(answer?.error!=='exhausted'&&answer?.error!=='preview_used')showErrorToast(uiLabel(answer?.reason||'요청을 처리하지 못했습니다.'))
      },
      onAccepted(){
        entry.proceeded=true
        if(previewEntries.get(key)===entry){
          clearPreviewDraft(projectId,sessionName)
          dropPreviewEntry(key)
        }
      }
    })
    if(ok)return true
    if(usedError){
      if(entry.id){
        revokePreviewBlobs(entry.id)
        entry.id=''
      }
      entry.proceeding=false
      entry.state='failed'
      entry.reason='미리보기가 만료되었습니다'
      notifyPreview()
      return false
    }
    entry.proceeding=false
    notifyPreview()
    return false
  },
  async proceedAnyway(projectId,sessionName){
    const key=previewKey(projectId,sessionName)
    const entry=previewEntries.get(key)
    if(!entry||entry.state!=='failed'||entry.proceeding||entry.proceeded)return false
    entry.proceeding=true
    notifyPreview()
    const ok=await submitComposeDraft(entry.draft,{
      attachments:entry.draft.attachments,
      skipIntercept:true,
      onAccepted(){
        entry.proceeded=true
        if(previewEntries.get(key)===entry){
          clearPreviewDraft(projectId,sessionName)
          dropPreviewEntry(key,{notifyServer:Boolean(entry.id)})
        }
      }
    })
    if(ok)return true
    entry.proceeding=false
    notifyPreview()
    return false
  },
  onThreadChanged(projectId,from,to){
    const fromKey=previewKey(projectId,from)
    const entry=previewEntries.get(fromKey)
    const saved=readPreviewDrafts()
    if(Object.hasOwn(saved,fromKey)){
      const prompt=saved[fromKey]
      delete saved[fromKey]
      if(to)saved[previewKey(projectId,to)]=prompt
      writePreviewDrafts(saved)
    }
    if(!entry)return
    if(!to){
      dropPreviewEntry(fromKey,{notifyServer:true})
      return
    }
    const toKey=previewKey(projectId,to)
    stopPreviewTimer(fromKey)
    previewEntries.delete(fromKey)
    entry.session=to
    entry.draft={...entry.draft,targetSession:to}
    previewEntries.set(toKey,entry)
    if(entry.state==='running'&&entry.id)pollPreview(toKey,entry)
    notifyPreview()
  },
  restore(projectId,sessionName){
    if(!projectId)return false
    const key=previewKey(projectId,sessionName)
    if(previewEntries.has(key))return false
    const map=readPreviewDrafts()
    const prompt=map[key]
    if(!prompt)return false
    if(!restorePromptToBox(projectId,sessionName,prompt))return false
    delete map[key]
    writePreviewDrafts(map)
    return true
  },
  leave(){
    for(const [key,entry] of [...previewEntries.entries()]){
      if(entry.draft?.prompt)savePreviewDraft(entry.projectId,entry.session,entry.draft.prompt)
      if(!entry.proceeded&&(entry.id||entry.state==='creating')){
        entry.left=true
        dropPreviewEntry(key,{notifyServer:true,keepalive:true})
      }
    }
  },
  reset(){
    const currentProject=context?.projectId
    const currentSession=$('#session')?.value?.trim()||'기본'
    for(const entry of previewEntries.values()){
      entry.controller?.abort()
      if(entry.draft?.prompt)savePreviewDraft(entry.projectId,entry.session,entry.draft.prompt)
    }
    const activeEntry=currentProject?previewEntries.get(previewKey(currentProject,currentSession)):null
    if(activeEntry?.draft?.prompt){
      restorePromptToBox(currentProject,currentSession,activeEntry.draft.prompt,{dispatch:false})
    }
    for(const key of [...previewTimers.keys()])stopPreviewTimer(key)
    previewStarting.clear()
    previewEntries.clear()
    revokePreviewBlobs()
    notifyPreview()
  }
}
const handleResult=(action,job)=>action==='redo'?resumeJob(job):compareChanges(job,{focusApply:action==='apply'})

// A council is read-only, so there is no diff to compare.
const canCompare=(job,data)=>!data.remote&&Boolean(job.baseCommit)&&!job.chat&&!job.commit&&job.mode!=='Discuss'&&job.status!=='실행 중'&&(!job.parts||job.merged)
// Changed files of the tasks opened in this tab, read again once the result changes.
const changedFiles=new Map()
const filesStamp=job=>JSON.stringify([job.status,job.finished,job.steps.length,job.baseCommit,job.applied,job.undone])
const knownFiles=job=>{
  if(job.changed===false)return []
  const entry=changedFiles.get(job.id)
  return entry?.stamp===filesStamp(job)?entry.files:undefined
}
async function loadFiles(job){
  const stamp=filesStamp(job)
  if(!context||!canCompare(job,context)||job.changed===false||changedFiles.get(job.id)?.stamp===stamp)return
  const entry={stamp,files:undefined}
  changedFiles.set(job.id,entry)
  try{
    const r=await authorized('/diff/'+job.id),answer=r.ok?await r.json():null
    entry.files=Array.isArray(answer?.files)?answer.files:null
  }catch{entry.files=null}
  const box=document.getElementById('files'+job.id)
  if(box&&changedFiles.get(job.id)===entry)fillFiles(box,entry.files)
}

function askConfirm(message){
  return (globalThis.confirm??window.confirm)(message)
}
function askPrompt(message,initial=''){
  return (globalThis.prompt??window.prompt)(message,initial)
}
function testProviderConnection(name){
  if(!context||context.remote||context.jobs.some(j=>j.status==='실행 중'))return false
  if(!context.providers?.some(p=>p.name===name&&p.canTest))return false
  if(!askConfirm(uiLabel(name+'에 짧은 확인 요청 1건을 보냅니다. 사용량이 차감될 수 있습니다. 계속할까요?')))return false
  return configure({action:'test',name})
}
async function resumeJob(job){
  if(!job)return false
  const used=k=>(job.steps||[]).reduce((n,s)=>n+(k==='usd'?s.usage?.usd||0:(s.usage?.input||0)+(s.usage?.output||0)),0)
  const spent=job.tokens&&used('tokens')>=job.tokens||job.usd&&used('usd')>=job.usd
  if((['예산 도달','중단'].includes(job.status)||spent)&&(job.tokens||job.usd)&&!askConfirm(uiLabel('재개하면 설정한 예산을 새로 배정합니다. 계속할까요?')))return false
  const question=uiLabel('같은 작업 폴더에서 이어갑니다. 추가 지시가 없으면 그대로 확인하세요.')
  // The desktop window has no prompt.
  const next=globalThis.anthiasDesktop?await askText(question):askPrompt(question,'')
  if(next===null)return false
  return post('/control',{id:job.id,action:'resume',prompt:next})
}
async function retryJob(job){
  if(!context||!canSubmitJobs(context)||!job)return false
  const targetProject=context.projectId
  const payload=retryJobPayload(context,job)
  if(!payload.prompt.trim())return false
  if(!await confirmDirtyBeforeSubmit({state:context,targetProject,prompt:payload.prompt,mode:payload.mode,chat:payload.chat,resolve:payload.resolve}))return false
  if(!context||context.projectId!==targetProject||!canSubmitJobs(context))return false
  return post('/jobs',retryJobPayload(context,job))
}
async function handleGuidanceAction(action,job){
  if(!context||!job)return false
  if(action==='retry')return retryJob(job)
  if(action==='continue'||action==='raise-budget')return resumeJob(job)
  if(action==='switch-agent')return prepareAgentSwitch(job,alternativeAgent(context,job))
  if(action==='check-connection'){
    const target=connectionCheckTarget(context,job)
    if(target)return testProviderConnection(target)
    return openProvidersPanel()
  }
  return false
}

function syncSubmit(){
  if(!context)return
  const grant=context.grant
  const pending=context.remote && grant && !grant.direct && !grant.remaining
  const sessionName=$('#session')?.value?.trim()||'기본'
  const reason=slotBlockReason(context,{session:sessionName,chat:false})
  const queued=!context.remote && (Boolean(context.restart) || !!$('#queue')?.checked || Boolean(reason))
  const button=$('#startWork')
  button.disabled=!context.available.length&&!exhaustedAgents(context).length||(context.remote&&!pending&&Boolean(reason))
  button.textContent=pending?'승인 요청 ↗':queued?'대기열에 추가 ↗':context.remote&&reason?'실행 중':'작업 시작 ↗'
}

// A request refused for quota, with what is needed to send it again, or one that was scheduled.
let limitNotice=null,limitShown=null,limitSending=false
function setLimitNotice(notice){
  limitNotice=notice
  renderLimitNotice()
}
function renderLimitNotice(){
  const box=$('#limitNotice')
  if(!box)return
  const notice=context&&limitNotice?.projectId===context.projectId?limitNotice:null
  box.hidden=!notice
  if(!notice)return
  const {alternatives=[],reservable=false}=notice
  const pick=$('#limitAlternative'),change=$('#limitSwitch'),reserve=$('#limitReserve')
  if(limitShown!==notice){
    limitShown=notice
    box.dataset.kind=notice.body?'refused':'reserved'
    $('#limitTitle').textContent=notice.title
    const prompt=(notice.prompt||'').replace(/\s+/g,' ').trim(),letters=Array.from(prompt)
    $('#limitPrompt').textContent=letters.length>60?letters.slice(0,59).join('')+'…':prompt
    $('#limitPrompt').hidden=!prompt
    $('#limitLines').replaceChildren()
    for(const line of notice.lines)element($('#limitLines'),'li',line)
    pick.replaceChildren(...alternatives.map(name=>new Option(name,name)))
    pick.hidden=change.hidden=!alternatives.length
    reserve.hidden=!reservable
  }
  pick.disabled=change.disabled=reserve.disabled=limitSending||!canSubmitJobs(context)
  $('#limitClose').disabled=limitSending
  if(limitSending)box.setAttribute('aria-busy','true')
  else box.removeAttribute('aria-busy')
}
async function sendLimitChoice(choice){
  const notice=limitNotice
  if(!notice?.body||limitSending||sending||context?.projectId!==notice.projectId||!canSubmitJobs(context))return false
  limitSending=true
  renderLimitNotice()
  try{
    // Without an answer the request may have arrived, so another choice could run it twice.
    // The text stays in the message box and the request list shows whether it was received.
    return await post('/jobs',limitRetryBody(notice.body,choice),undefined,false,{accepted:notice.accepted,
      lost:()=>{if(limitNotice===notice)limitNotice=null}})
  }finally{
    limitSending=false
    renderLimitNotice()
  }
}

let cancellingRestart=false
function renderRestartBanner(data){
  const banner=$('#restartBanner'),message=$('#restartMessage'),cancel=$('#cancelRestart')
  if(!banner||!message||!cancel)return
  const info=data?.restart
  if(!info){
    banner.hidden=true
    message.textContent=''
    cancel.hidden=true
    return
  }
  message.textContent=uiLabel(restartBannerText(info))
  const allowCancel=data.canRestart===true
  cancel.hidden=!allowCancel
  cancel.textContent=uiLabel('재시작 취소')
  cancel.disabled=cancellingRestart
  banner.hidden=false
}

async function cancelRestart(){
  if(cancellingRestart||!context?.canRestart||!context?.restart)return false
  cancellingRestart=true
  const btn=$('#cancelRestart')
  if(btn){btn.disabled=true;btn.setAttribute('aria-busy','true')}
  showErrorToast('')
  try{
    const r=await authorized('/restart',{method:'DELETE'})
    if(r.status===401){requireKey();return false}
    if(!r.ok){
      const error=await r.json().catch(()=>({}))
      showErrorToast(uiLabel(error.reason||({
        403:'권한 또는 확인 암호를 확인하세요.',
        503:'서버 재시작이 예정되어 있습니다. 재시작 후 다시 요청해 주세요.'
      })[r.status]||'재시작 예약을 취소하지 못했습니다.'))
      return false
    }
    if(refreshTask)await refreshTask
    last=''
    await refresh()
    return true
  }catch{
    showErrorToast(uiLabel('서버 연결을 확인해 주세요.'))
    return false
  }finally{
    cancellingRestart=false
    if(btn){
      btn.removeAttribute('aria-busy')
      btn.disabled=false
    }
  }
}

// What became of the requests this device sent. The list is kept per device, so
// it also covers requests sent from a closed tab or before signing in again.
const REQUEST_LABELS={checking:'접수 확인 중',sending:'전송 중',accepted:'접수됨',approval:'승인 대기',waiting:'대기 중',running:'실행 중',done:'완료',failed:'실패',cancelled:'취소됨',missing:'미접수',unknown:'확인할 수 없음',gone:'확인할 수 없음'}
const REQUEST_REPLIES=['accepted','approval','waiting','running','done','failed','cancelled','missing']
const REQUEST_ENDED=['done','failed','cancelled']
// Narrow screens fold these behind a chip. A failed request stays in view.
const REQUEST_FOLDED=['done','cancelled']
// The chat already shows sent messages and their progress; the banner only speaks up when a request may be lost.
const REQUEST_SHOWN=['missing','unknown','gone']
// Other job statuses are left for the server to interpret.
const REQUEST_JOB_STATES={'승인 대기':'approval','대기열':'waiting','복구 대기':'waiting','실행 중':'running','완료':'done'}
const REQUEST_RECHECK_MS=5000
const requestStates=new Map(),requestsInFlight=new Set()
let requestCheck=null,requestEpoch=0,requestCheckedAt=0,recheckRequests=true,resendingRequest=''
const projectRequests=()=>context?sentRequests.list().filter(row=>!row.projectId||row.projectId===context.projectId):[]
const requestSending=row=>requestsInFlight.has(row.id)||sentRequests.sending(row)
function requestState(row){
  const state=requestStates.get(row.id)
  if(row.confirmed)return !state||state==='missing'?'accepted':state
  if(requestSending(row))return 'sending'
  return state||'checking'
}
function checkRequests(){
  if(requestCheck)return requestCheck
  const check=queryRequests().finally(()=>{
    if(requestCheck===check)requestCheck=null
    renderRequests()
  })
  return requestCheck=check
}
async function checkRequestsAgain(){
  await requestCheck
  await checkRequests()
}
async function queryRequests(){
  const asked=projectRequests()
  if(!asked.length)return
  const epoch=requestEpoch
  requestCheckedAt=Date.now()
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),15000)
  let replies=null,denied=false
  try{
    const r=await authorized('/request-status',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({requestIds:asked.map(row=>row.id)}),signal:controller.signal})
    denied=r.status===401
    const rows=r.ok?(await r.json()).requests:null
    if(Array.isArray(rows))replies=new Map(rows.map(row=>[row?.requestId,row]))
  }catch{}
  finally{clearTimeout(timer)}
  // Signing in again starts a new check, so an answer for the old session is dropped.
  if(epoch!==requestEpoch)return
  const current=new Map(sentRequests.list().map(row=>[row.id,row]))
  for(const before of asked){
    const row=current.get(before.id)
    // The request was sent again or confirmed while this check was on its way.
    if(!row||row.sentAt!==before.sentAt||row.confirmed!==before.confirmed||requestsInFlight.has(row.id))continue
    const reply=replies?.get(row.id)
    if(!REQUEST_REPLIES.includes(reply?.status)){
      if(!REQUEST_ENDED.includes(requestStates.get(row.id)))requestStates.set(row.id,'unknown')
    }else if(reply.status!=='missing'){
      sentRequests.confirm(row.id,reply.jobId)
      requestStates.set(row.id,reply.status)
    }else if(row.confirmed)requestStates.set(row.id,'gone')
    else if(sentRequests.sending(row))requestStates.delete(row.id)
    else requestStates.set(row.id,'missing')
  }
  if(denied)requireKey()
}
function syncRequests(data){
  let unsettled=false
  for(const row of projectRequests()){
    const job=row.jobId&&data.jobs?.find(job=>job.id===row.jobId)
    const state=job&&REQUEST_JOB_STATES[job.status]
    if(state)requestStates.set(row.id,state)
    else if(!requestsInFlight.has(row.id)&&![...REQUEST_ENDED,'missing','gone'].includes(requestStates.get(row.id)))unsettled=true
  }
  renderRequests()
  if(recheckRequests||unsettled&&Date.now()-requestCheckedAt>=REQUEST_RECHECK_MS){
    recheckRequests=false
    void checkRequests()
  }
}
function requestTime(at){
  const date=new Date(at),two=n=>String(n).padStart(2,'0')
  return date.toDateString()===new Date().toDateString()
    ?two(date.getHours())+':'+two(date.getMinutes())
    :two(date.getMonth()+1)+'/'+two(date.getDate())
}
function requestFold(banner,list,clear){
  let fold=$('#requestFold')
  if(!fold){
    fold=document.createElement('button')
    fold.type='button'
    fold.id='requestFold'
    fold.className='light'
    fold.setAttribute('aria-controls',list.id)
    fold.onclick=()=>{
      banner.toggleAttribute('data-open')
      renderRequests()
    }
    clear.after(fold)
  }
  return fold
}
function renderRequests(){
  const banner=$('#requestBanner'),list=$('#requestList'),clear=$('#clearRequests')
  if(!banner||!list||!clear)return
  const rows=projectRequests().reverse()
  const put=(node,text)=>{if(node.textContent!==text)node.textContent=text}
  const known=new Map(Array.from(list.children,item=>[item.dataset.request,item]))
  rows.forEach((row,index)=>{
    let item=known.get(row.id)
    known.delete(row.id)
    if(!item){
      item=document.createElement('li')
      item.dataset.request=row.id
      item.setAttribute('aria-atomic','true')
      element(item,'strong','').className='request-state'
      for(const name of ['request-summary','request-time']){
        const node=element(item,'span','')
        node.className=name
        node.setAttribute('translate','no')
      }
      element(item,'span','').className='request-note'
      const resend=element(item,'button',uiLabel('다시 보내기'))
      resend.className='light request-resend'
      resend.onclick=()=>resendRequest(row.id)
      const close=element(item,'button','×')
      close.className='light request-close'
      close.setAttribute('aria-label',uiLabel('요청 상태 닫기'))
      close.onclick=()=>closeRequests([row.id])
      resend.type=close.type='button'
    }
    if(list.children[index]!==item)list.insertBefore(item,list.children[index]||null)
    const state=requestState(row),missing=state==='missing',busy=resendingRequest===row.id
    const whole=sentRequests.restorable(row),allowed=canSubmitJobs(context)
    const [label,summary,time,note,resend,close]=item.children
    if(item.dataset.state!==state)item.dataset.state=state
    item.hidden=!REQUEST_SHOWN.includes(state)
    item.toggleAttribute('data-folded',REQUEST_FOLDED.includes(state))
    put(label,uiLabel(REQUEST_LABELS[state]))
    put(summary,row.summary||uiLabel('내용 없는 요청'))
    put(time,requestTime(row.at))
    const at=new Date(row.at).toLocaleString(inEnglish()?'en':'ko')
    if(time.title!==at)time.title=at
    if(summary.title!==summary.textContent)summary.title=summary.textContent
    put(note,missing&&!whole?uiLabel('원래 요청을 모두 복원할 수 없습니다. 내용을 다시 입력하고 첨부 파일도 다시 추가해 보내 주세요.'):'')
    note.hidden=!note.textContent
    resend.hidden=!missing||!whole||!allowed
    resend.disabled=!!resendingRequest
    if(busy)resend.setAttribute('aria-busy','true')
    else resend.removeAttribute('aria-busy')
    close.hidden=busy||state==='sending'
  })
  for(const item of known.values())item.remove()
  clear.hidden=rows.filter(row=>REQUEST_ENDED.includes(requestState(row))).length<2
  const fold=requestFold(banner,list,clear),folded=rows.map(requestState).filter(state=>REQUEST_FOLDED.includes(state))
  // Without the chip an open list could not be closed again.
  if(!folded.length)banner.removeAttribute('data-open')
  banner.toggleAttribute('data-idle',folded.length===rows.length)
  fold.hidden=!folded.length
  put(fold,uiLabel(folded.length+(folded.includes('cancelled')?'개 종료':'개 완료')))
  fold.setAttribute('aria-expanded',String(banner.hasAttribute('data-open')))
  banner.hidden=!rows.some(row=>REQUEST_SHOWN.includes(requestState(row)))
}
function closeRequests(ids){
  sentRequests.remove(ids)
  for(const id of ids)requestStates.delete(id)
  renderRequests()
}
async function resendRequest(id){
  if(resendingRequest||sending)return
  resendingRequest=id
  renderRequests()
  try{
    // It may have arrived late, or another tab may have sent it already.
    await checkRequestsAgain()
    const row=projectRequests().find(row=>row.id===id)
    if(!row||requestState(row)!=='missing'||!sentRequests.restorable(row)||!canSubmitJobs(context))return
    // The unsent text is still in the message box after a lost connection.
    await post('/jobs',row.body,undefined,true,{accepted(){
      const box=$('#compose textarea')
      if(row.body.prompt&&box?.value.trim()===row.body.prompt){box.value='';preview()}
    }})
    await checkRequestsAgain()
  }finally{
    resendingRequest=''
    renderRequests()
  }
}

function initSchedule(){
  if($('#schedule'))return
  const compose=$('#compose')
  if(!compose)return
  const fieldset=document.createElement('fieldset')
  fieldset.id='schedule'
  const queueLabel=element(fieldset,'label','')
  const queue=document.createElement('input')
  queue.type='checkbox'
  queue.id='queue'
  queueLabel.append(queue,' 대기열에 추가')
  const whenLabel=element(fieldset,'label','예약 실행 시각')
  const when=document.createElement('input')
  when.type='datetime-local'
  when.id='when'
  whenLabel.append(when)
  const repairLabel=element(fieldset,'label','')
  const repair=document.createElement('input')
  repair.type='checkbox'
  repair.id='repair'
  repairLabel.append(repair,' 신뢰하는 프로젝트에서 npm test 실행 · 실패 시 한 번 수정 후 재검사')
  const footer=compose.querySelector('footer')
  if(footer)compose.insertBefore(fieldset,footer)
  else compose.append(fieldset)
  when.disabled=true
  setupExecution(fieldset)
  fieldset.addEventListener("change",preview)
  queue.onchange=()=>{when.disabled=!queue.checked;syncSubmit()}
}

function draw(data){
  renderRestartBanner(data)
  preferences(data)
  slackSettings(data)
  tunnelSettings(data)
  showBrowser(data)
  $('#room').hidden=false
  $('#login').hidden=true
  $('#project').textContent=data.project
  monitor(data)
  const grant=data.grant
  const canSubmit=canSubmitJobs(data)
  const pending=data.remote && grant && !grant.direct && !grant.remaining
  const running=data.jobs.some(j=>j.status==='실행 중')
  $('#newTitle').textContent=uiLabel(canSubmit?'새 작업':'외부 접속')
  $('#compose').hidden=!canSubmit
  if($('#schedule'))$('#schedule').hidden=data.remote
  $('#access').hidden=data.remote||!!data.device
  $('#changeKey').hidden=$('#leave').hidden=!data.remote&&!data.device
  const policy=inEnglish()&&grant?'Expires '+new Date(grant.expires).toLocaleString('en')+' · '+(grant.direct?'Immediate execution':grant.remaining+' immediate runs left'):grant ? new Date(grant.expires).toLocaleString('ko')+' 만료 · '+(grant.direct?'세션 즉시 실행':'즉시 실행 '+grant.remaining+'건 남음') : ''
  if(!data.remote&&!data.device){
    $('#viewKey').textContent=data.key
    $('#issued').hidden=!grant
    $('#expiry').textContent=policy
    $('#requestKey').textContent=grant?.secret||''
  }
  const select=$('#mode')
  const previous=select.value
  // An AI without quota can still be chosen: the request may wait for its reset.
  const spent=exhaustedAgents(data).filter(name=>!data.available.includes(name)&&(!data.remote||name===previous))
  const choices=[...data.available,...spent]
  const choiceText=name=>spent.includes(name)?uiLabel(name+' · 한도 소진'):name
  if(Array.from(select.options).slice(4).map(o=>o.text).join()!==choices.map(choiceText).join()){
    while(select.options.length>4)select.remove(4)
    for(const name of choices)select.add(new Option(choiceText(name),name))
    select.value=choices.includes(previous)||['Auto','Review','Parallel','Discuss'].includes(previous)?previous:'Auto'
  }
  const off=data.routingPolicy?.auto===false
  for(const option of Array.from(select.options).slice(0,4))option.disabled=off
  select.options[1].disabled=off||data.order.length<2
  if(select.value==='Review'&&select.options[1].disabled)select.value='Auto'
  if(off&&!choices.includes(select.value)){
    select.value=data.available.includes(data.mainChat?.name)?data.mainChat.name:choices[0]||''
  }
  context=data
  renderLimitNotice()
  if(select.value!==previous)chooseMode()
  // A CLI update can bring new models while the page is open.
  else if(JSON.stringify(modelMenu(data))!==offeredModels)fillModels($('#model').value)
  preview()
  $('#aggregate').replaceChildren()
  const visible=data.jobs.filter(j=>!$('#filter').value||$('#filter').value===(j.session||'기본'))
  totals($('#aggregate'),visible.flatMap(j=>j.steps))
  syncSubmit()
  $('#hint').textContent=inEnglish()?
    (data.device?data.device.name+' · '+deviceRoleLabel(data.device.role)+' · Expires '+new Date(data.device.expires).toLocaleString('en'):!data.remote?'Tasks run on a copy of the current commit. Changes are not automatically applied.':data.requestsBlocked?'Remote tasks are disabled for this project.':!grant?'Read only. Reconnect with a request key to submit tasks.':policy+(pending?' · Requires approval.':' · Runs immediately.'))
    :data.device?data.device.name+' · '+deviceRoleLabel(data.device.role)+' · '+new Date(data.device.expires).toLocaleString('ko')+' 만료':!data.remote?'현재 커밋을 별도 폴더에 복사합니다. 원본에는 자동 반영되지 않습니다.'
    :data.requestsBlocked?'프로젝트 설정에서 외부 작업 요청이 꺼져 있습니다.':!grant?'조회 전용 · 요청 키로 다시 연결하면 작업을 맡길 수 있습니다.'
    :policy+(pending?' · 관리자 승인 후 실행됩니다.':' · 요청 즉시 실행됩니다.')
  if(data.sessionExpires)$('#hint').textContent+=inEnglish()?' · Chat app session expires '+new Date(data.sessionExpires).toLocaleString('en'):' · 메신저 로그인 연결 만료 '+new Date(data.sessionExpires).toLocaleString('ko')
  const list=$('#jobs')
  // The log of the open task stands outside its card.
  const keep=rememberOpen($('#detailPage'))
  $('#jobLog').replaceChildren()
  list.replaceChildren()
  if(!visible.length) element(list,'div',uiLabel('아직 실행한 작업이 없습니다.')).className='empty'
  const byId=new Map(data.jobs.map(j=>[j.id,j]))
  for(const j of visible){
    const card=element(list,'article','')
    const known=j.steps.filter(s=>s.usage)
    const priced=known.filter(s=>s.usage.usd!=null)
    const top=renderTop(card,j,{remote:Boolean(data.remote),onAction:handleResult})
    // Main actions stand at the top right together with the words that explain them.
    const side=()=>{
      const box=element(top,'div','')
      box.className='detail-side'
      return box
    }
    // Left: open problems, the review, the changed files, then the request and answer. Right: the timeline.
    const columns=element(card,'div','')
    columns.className='detail-columns'
    const main=element(columns,'div','')
    main.className='detail-main'
    const record=element(main,'details','')
    record.className='detail-record'
    record.id='record'+j.id
    element(record,'summary',uiLabel('요청과 답변'))
    renderSummary(record,j,main)
    renderAssignmentMismatch(record,j,uiLabel)
    renderHold(main,j)
    renderLaneReviews(record,j)
    renderFailureGuidance(normalizeGuidance(j)?.actions.length?side():main,j,{onAction:handleGuidanceAction})
    if(j.status==='승인 대기')element(record,'p',(j.model||uiLabel('모델 자동'))+' · '+(j.effort||uiLabel('자동')))
    if(j.status==='승인 대기'&&!data.remote){
      const approval=side()
      const actions=element(approval,'section','')
      actions.className='actions result-actions'
      const blockReason=slotBlockReason(data,{session:j.session||'기본',chat:Boolean(j.chat),includeQueued:false})
      const blockedNow=Boolean(blockReason)
      const lim={session:1,project:3,server:4,...(data.limits||{})}
      const approve=element(actions,'button',uiLabel('승인 및 실행'))
      approve.className='is-primary'
      approve.disabled=blockedNow
      approve.onclick=()=>post('/decision',{id:j.id,action:'approve'})
      const reasonId=blockedNow?'approve-reason-'+j.id:''
      if(reasonId)approve.setAttribute('aria-describedby',reasonId)
      if(j.sessionApprovalUntil){
        const trust=element(actions,'button',uiLabel('실행 및 이 연결 허용'))
        trust.className='is-secondary'
        trust.disabled=blockedNow
        if(reasonId)trust.setAttribute('aria-describedby',reasonId)
        trust.onclick=()=>{
          const until=new Date(j.sessionApprovalUntil).toLocaleString(inEnglish()?'en':'ko')
          if(confirm(inEnglish()?'Make sure you sent this request. It will run, and new requests from the same connection will run right away without a limit until '+until+'. Other waiting requests stay as they are. Allow this?':'본인이 보낸 요청인지 확인하세요. 이 요청을 실행하고 '+until+'까지 같은 연결의 새 요청을 횟수 제한 없이 즉시 실행합니다. 다른 대기 요청은 유지됩니다. 허용할까요?'))post('/decision',{id:j.id,action:'approveSession'})
        }
      }
      const reject=element(actions,'button',uiLabel('거절'))
      reject.className='is-quiet'
      reject.onclick=()=>post('/decision',{id:j.id,action:'reject'})
      const guide=element(approval,'p',approvalImpact())
      guide.className='detail-note'
      if(blockedNow){
        const reasonText=blockReason==='session'?'이 대화의 앞 작업이 실행 중이라 끝난 뒤 승인할 수 있습니다.'
          :blockReason==='project'?`프로젝트에서 ${lim.project}개 작업이 실행 중이라 끝난 뒤 승인할 수 있습니다.`
          :`전체 ${lim.server}개 작업이 실행 중이라 끝난 뒤 승인할 수 있습니다.`
        const reason=element(approval,'p',uiLabel(reasonText))
        reason.id=reasonId
        reason.className='detail-note detail-reason'
      }
    }
    const limited=j.status==='대기열'&&j.waiting==='limit'
    if(limited)element(record,'p',waitReasonText(j.waiting,data.limits,j)).className='detail-note'
    if(j.status==='대기열'&&!data.remote){
      if(isQueuedForRestart(j,data.restart))element(record,'p',uiLabel('재시작 후 시작됩니다.')).className='detail-note'
      if(j.when&&!limited)element(record,'p',uiLabel('예약 시각')+' · '+new Date(j.when).toLocaleString(inEnglish()?'en':'ko'))
      const actions=element(record,'section','')
      actions.className='actions'
      const cancel=element(actions,'button',uiLabel('대기 취소'))
      cancel.className='light'
      cancel.onclick=()=>post('/queue/cancel',{id:j.id})
    }
    const final=renderAnswer(record,j,canSubmit?extendTalk:undefined)
    renderHeld(main,j,{canRerun:canSubmit,disabled:isRerunBlocked(data,j),onRerun:rerunWithoutReserve})
    renderReaction(record,j,data.jobs,{canCorrect:canCorrectReaction(data,j),onCorrect:correctReaction})
    const verdicts=renderVerdicts(main,j)
    if(verdicts)keep(verdicts,true)
    const files=canCompare(j,data)&&renderFiles(main,j,knownFiles(j),compareChanges)
    // With a review or changed files to read first, the request and answer wait behind one heading.
    main.append(record)
    keep(record,!verdicts&&!files||['실행 중','대기열','승인 대기'].includes(j.status))
    const tools=element(record,'section','')
    tools.className='detail-actions'
    controls(tools,j,data,running,byId)
    if(!tools.childNodes.length)tools.remove()
    renderTimeline(columns,j,openTrace)
    const log=element(card,'div','')
    log.className='detail-log'
    if(known.length)element(log,'p',count(known.reduce((sum,s)=>sum+s.usage.input+s.usage.output,0))+' '+uiLabel('토큰')+
      (priced.length?' · '+money(priced.reduce((sum,s)=>sum+s.usage.usd,0)):'')+(priced.length<j.steps.length?' ('+uiLabel('일부만 집계')+')':'')).className='detail-note'
    const used=usageLine(j)
    if(used)element(log,'p',used).className='detail-note detail-usage'
    if(j.steps.length)element(log,'h2',uiLabel('진행 과정'))
    let phase
    j.steps.forEach((s,i)=>{
      if(j.mode==='Discuss'&&s.role!==phase)element(log,'h3',uiLabel(phase=s.role)).className='detail-phase'
      const row=element(log,'details','')
      row.id='step'+j.date+'-'+i
      row.className='detail-step'
      keep(row,s.status==='실행 중')
      const summary=element(row,'summary','')
      const user=isUserTurn(s)
      badge(summary,user?'User':s.name)
      const title=element(summary,'span','')
      element(title,'b',stepTitle(j,s))
      if(s===final&&isFinalAnswer(s))element(title,'i',uiLabel('최종'))
      if(specification(s))element(title,'small',specification(s))
      const state=element(summary,'em',uiLabel(s.status)+(s.finished&&!user?' · '+elapsed(s.finished-s.started):''))
      if(!['완료','실행 중'].includes(s.status))state.className='is-bad'
      if(!s.handoff&&!s.text&&!s.usage&&!s.events?.length) row.className+=' noText'
      renderStageText(row,s,s===final)
      if(s.events?.length){
        const events=element(row,'section','')
        events.className='detail-events'
        for(const item of s.events)element(events,'p',new Date(item.at).toLocaleTimeString(inEnglish()?'en':'ko')+' · '+uiLabel(item.message))
      }
      // No AI was called for what the user said, so there is nothing to count or rate.
      if(user)return
      if(s.usage){
        const u=s.usage
        const en=inEnglish()
        const cache=u.cached==null&&u.write==null?uiLabel('캐시 사용량 미제공'):u.cached+u.write>u.input?uiLabel('캐시 수치 불일치 · 비용 계산 제외')
          :en?'including '+count(u.cached)+' cache read, '+count(u.write)+' cache write':'캐시 읽기 '+count(u.cached)+', 쓰기 '+count(u.write)+' 포함'
        const reasoning=u.reasoning==null?'':en?' (including '+count(u.reasoning)+' reasoning)':' (추론 '+count(u.reasoning)+' 포함)'
        const info=element(row,'p',uiLabel('입력')+' '+count(u.input)+' ('+cache+') · '+uiLabel('출력')+' '+count(u.output)+reasoning+' · '+money(u.usd))
        info.className='detail-note'
      }else if(s.status==='완료')element(row,'p',uiLabel('토큰 및 비용 정보 없음')).className='detail-note'
      if(!data.remote&&s.status==='완료'&&s.role!=='계획'&&j.status!=='실행 중')rate(row,j,s,i)
    })
    technical(log,j,keep)
  }
}
// Opens the logs, tokens and graph under the page.
function openTrace(){
  const trace=$('#jobTrace'),summary=trace.querySelector('summary')
  trace.open=true
  summary.focus({preventScroll:true})
  trace.scrollIntoView?.({block:'start'})
}
function technical(card,j,keep){
  const box=element(card,'details','')
  box.id='tech'+j.date
  box.className='detail-tech'
  keep(box)
  element(box,'summary',uiLabel('기술 정보'))
  element(box,'p',(inEnglish()?'Conversation':'세션')+' · '+(j.session||uiLabel('기본'))+' · '+modeLabel(j))
  if(j.depth)element(box,'p',(inEnglish()?'Work depth':'작업 강도')+' · '+depthLabel(j.depth,inEnglish()))
  if(j.trial)element(box,'p',uiLabel('구독 한도 비교')+' · '+uiLabel(j.trial.arm==='auto'?'최적화 Auto':'기준 배정'))
  if(j.routing)element(box,'p',(inEnglish()?'Initial pick ':'최초 추천 ')+j.routing.name+' · '+difficultyLabel(j,inEnglish())+' · '+uiLabel(j.routing.reason)+
    (j.routing.held?inEnglish()?' · '+j.routing.held.toFixed(1)+' pp held for other tasks':' · 다른 작업 예상 사용량 '+j.routing.held.toFixed(1)+'%p 반영':''))
  const rated=(j.steps||[]).filter(step=>step.scores)
  if(rated.length)element(box,'p',uiLabel('논의 상호 평가')+' · '+rated.map(step=>step.name+' → '+Object.entries(step.scores).map(([name,v])=>name+' '+v+'/5').join(', ')).join(' · '))
  if(j.meter?.reason)element(box,'p',uiLabel('한도 실측')+' · '+uiLabel(j.meter.reason))
  for(const name of j.meter?.used||[]){
    const readings=j.meter.rows?.[name]
    if(!readings)continue
    const show=r=>r?r.reason?uiLabel(r.reason):r.start+'% → '+r.end+'%':uiLabel('미측정')
    element(box,'p',readings.plan
      ?name+' · '+uiLabel('요금제')+' '+show(readings.plan)
      :name+' · '+uiLabel('5시간')+' '+show(readings.five)+' · '+uiLabel('주간')+' '+show(readings.week))
  }
  if(j.tokens||j.usd)element(box,'p',uiLabel('작업 예산')+' · '+[j.tokens?count(j.tokens)+' '+uiLabel('토큰'):'',j.usd?'$'+j.usd:''].filter(Boolean).join(' · '))
  if(j.turns?.length){
    const history=element(box,'details','')
    history.id='turns'+j.id
    keep(history)
    element(history,'summary',inEnglish()?j.turns.length+(j.turns.length===1?' earlier request':' earlier requests'):'이전 요청 '+j.turns.length+'건')
    for(const prompt of j.turns) element(history,'p',prompt)
  }
  if(j.dir){
    element(box,'p',uiLabel('작업 폴더'))
    element(box,'code',j.dir)
  }
}
let awaitingKey=false
let slackEnabled=false,challenge='',settingsView='',loginAttempt=false
let languageSynced=''
function slackSettings(data){
  $('#slackPanel').hidden=data.remote||!!data.device
  if(data.remote||!data.slack)return
  const s=data.slack
  const lang=document.documentElement.lang
  if(s.registered&&data.webhooks&&data.webhooks.language!==lang&&languageSynced!==lang){
    languageSynced=lang
    void post('/slack',{action:'language',language:lang,projectId:data.defaultProjectId||data.projectId})
  }
  $('#slackStatus').textContent=s.registered?'메신저 연결됨 · 메신저로 로그인한 기기 '+s.sessions+'개':'연결된 메신저 없음'
  const snapshot=JSON.stringify([data.defaultProjectId,s.registered,s.mode,s.alerts,data.webhooks?.kind,data.webhooks?.notifyKind,data.webhooks?.separate])
  if(snapshot!==settingsView){
    settingsView=snapshot
    const kinds=[['discord','Discord · 가장 쉬워요'],['slack','Slack'],['teams','Microsoft Teams'],['google','Google Chat'],['mattermost','Mattermost'],['telegram','Telegram'],['custom','Custom HTTPS · JSON']]
    for(const id of ['hookKind','notifyKind']){
      const input=$('#'+id)
      if(!input.options.length){
        for(const [key,label] of kinds)input.add(new Option(uiLabel(label),key))
      }
      input.value=s.registered?(data.webhooks?.[id==='hookKind'?'kind':'notifyKind']||'slack'):'discord'
    }
    $('#hookKind').onchange=()=>renderHookGuide(document,$('#hookKind').value)
    $('#splitHook').checked=!!data.webhooks?.separate
    $('#splitHook').onchange=()=>{$('#notifyFields').hidden=!$('#splitHook').checked}
    $('#splitHook').onchange()
    $('#notifyUrl').value=''
    $('#hook').value=''
    $('#hook').placeholder=uiLabel(s.registered?'기존 주소 유지 · 교체할 때만 입력':'메신저 연결 주소 (웹훅 URL)')
    $('#slackAlerts').checked=s.alerts
    $('#slackMode').value=s.mode
    const loginSettings=$('#slackLoginSettings')
    if(loginSettings)loginSettings.open=Boolean(s.registered&&s.mode&&s.mode!=='off')
    if(!s.registered&&$('#firstResultSummary'))$('#firstResultSummary').checked=false
  }
  if($('#firstResultSummaryBox'))$('#firstResultSummaryBox').hidden=s.registered
  renderHookGuide(document,$('#hookKind').value)
  $('#removeSlack').hidden=$('#revokeSlack').hidden=!s.registered
}
const validTunnelUrl=url=>typeof url==='string'&&/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(url)
let tunnelPending=0
function tunnelSettings(data){
  const panel=$('#tunnelPanel')
  if(!panel)return
  panel.hidden=data.remote||!data.tunnel
  if(data.remote||!data.tunnel)return
  const t=data.tunnel
  const running=t.state==='running'
  const starting=t.state==='starting'
  const safeUrl=validTunnelUrl(t.url)?t.url:''
  // Anthias can download cloudflared itself, but only after the question in turnOnTunnel.
  const installs=!t.installed&&!!t.installable
  $('#tunnelStatus').textContent=t.installing
    ?'cloudflared를 내려받아 설치하는 중…'
    :!t.installed
    ?(t.error?'오류 · '+t.error:installs?'외부 접속에는 Cloudflare의 무료 연결 프로그램 cloudflared가 필요합니다.':t.guide||'cloudflared를 설치한 뒤 다시 확인하세요.')
    :running?'임시 HTTPS 주소 사용 중'
    :starting?'임시 주소 발급 중…'
    :t.error?'오류 · '+t.error
    :'중지됨 · 필요할 때만 시작하세요.'
  $('#tunnelActive').hidden=!safeUrl
  $('#tunnelUrl').textContent=safeUrl
  if(safeUrl)$('#openTunnel').href=safeUrl
  else $('#openTunnel').removeAttribute('href')
  const working=starting||!!t.installing||tunnelPending>0
  $('#startTunnel').hidden=running
  $('#startTunnel').textContent=installs?'설치하고 켜기':'외부 접속 켜기'
  $('#startTunnel').disabled=!t.installed&&!installs||working
  $('#stopTunnel').hidden=!running&&!working
  $('#checkTunnel').hidden=running||working
}
// Nothing is downloaded without a yes here.
function turnOnTunnel(){
  const t=context?.tunnel
  if(!t||t.installed||!t.installable)return controlTunnel('start')
  const question=[
    '외부 접속에 필요한 프로그램을 설치할까요?','',
    '무엇을: cloudflared (Cloudflare의 무료 연결 프로그램)',
    '어디서: Cloudflare 공식 GitHub (github.com/cloudflare/cloudflared)',
    '어디에: 이 컴퓨터의 홈 폴더 안 .anthias 폴더 (~/.anthias)','',
    '설치가 끝나면 외부 접속을 켭니다.'
  ].map(uiLabel).join('\n')
  if(confirm(question))return controlTunnel('install')
}
async function controlTunnel(action){
  if(tunnelPending>0&&action!=='stop')return
  const result=$('#tunnelResult')
  if(action!=='refresh')tunnelPending++
  if(action==='start'||action==='install'){
    if($('#startTunnel'))$('#startTunnel').disabled=true
    if($('#stopTunnel'))$('#stopTunnel').hidden=false
  }
  if(result)result.textContent=action==='start'?'임시 터널을 시작하는 중…':action==='install'?'cloudflared를 내려받아 설치하는 중…':action==='stop'?'터널을 중지하는 중…':'설치 상태를 확인하는 중…'
  try{
    const r=await fetch('/tunnel',{method:'POST',headers:{'Content-Type':'application/json',...headers()},body:JSON.stringify({action})})
    const payload=await r.json().catch(()=>({}))
    if(payload?.tunnel&&context)context.tunnel=payload.tunnel
    // Still downloading, or turned off meanwhile: the status line above follows it.
    if(action==='install'&&r.ok&&payload.tunnel?.state!=='running'){
      if(result?.textContent===uiLabel('cloudflared를 내려받아 설치하는 중…'))result.textContent=''
    }else if(result){
      result.textContent=r.ok
        ?(action==='install'?'cloudflared를 설치하고 외부 접속을 켰습니다.':action==='start'?'임시 터널이 시작되었습니다.':action==='stop'?'임시 터널을 중지했습니다.':'설치 상태를 확인했습니다.')
        :(payload?.tunnel?.error||'임시 터널 요청을 처리하지 못했습니다. cloudflared 설치와 네트워크 상태를 확인하세요.')
    }
    if(r.ok){last='';refresh()}
  }catch{
    if(result)result.textContent='임시 터널 요청을 처리하지 못했습니다. cloudflared 설치와 네트워크 상태를 확인하세요.'
  }finally{
    if(action!=='refresh')tunnelPending=Math.max(0,tunnelPending-1)
    if(context)tunnelSettings(context)
  }
}
async function setupSlack(action){
  const body={action,projectId:context?.defaultProjectId||context?.projectId}
  if(action==='save'||action==='test'){
    body.language=document.documentElement.lang
    body.url=$('#hook').value.trim()
    body.kind=$('#hookKind').value
    body.separate=$('#splitHook').checked
    body.notifyKind=$('#notifyKind').value
    body.notifyUrl=$('#notifyUrl').value.trim()
    body.alerts=$('#slackAlerts').checked
    body.mode=$('#slackMode').value
  }
  if(action==='save'){
    if(body.mode==='away'&&!confirm(uiLabel('이 채널에 접근 가능한 모든 사람이 사전 승인 키의 남은 횟수로 서버에서 즉시 코드를 실행할 수 있습니다. 허용할까요?')))return
    if(body.mode==='direct'&&!confirm(uiLabel('메신저로 받은 인증번호로 로그인하면 24시간 동안 별도 승인 없이 서버에서 작업을 실행할 수 있습니다. 이 채널에 허용할까요?')))return
    if(!['direct','off','away'].includes(body.mode)&&!confirm(uiLabel('이 채널을 읽을 수 있는 사람은 인증번호를 요청해 프로젝트 기록을 볼 수 있습니다. 이 채널에 허용할까요?')))return
  }else if(action==='remove'&&!confirm(uiLabel('메신저 연결을 삭제하고 메신저로 로그인한 기기 연결을 모두 종료할까요?')))return
  const firstConnect=action==='save'&&context?.slack?.registered===false
  const firstSummary=firstConnect&&Boolean($('#firstResultSummary')?.checked)
  $('#slackResult').textContent='처리 중…'
  if(await post('/slack',body)){
    if(action==='test'){
      $('#slackResult').textContent='테스트 전송 성공 · 설정은 변경되지 않았습니다.'
      return
    }
    $('#hook').value=''
    $('#notifyUrl').value=''
    if($('#firstResultSummary'))$('#firstResultSummary').checked=false
    // The server keeps job alerts off until asked, so connecting alone would only ever send the test.
    const notifyBody={action:'notifications',enabled:true,projectId:body.projectId,language:body.language,...(firstSummary?{resultSummary:true}:{})}
    const alertsOn=!firstConnect||await post('/slack',notifyBody)
    $('#slackResult').textContent=uiLabel(action!=='save'?'처리 완료':alertsOn?'휴대폰으로 시험 알림을 보냈어요. 도착했는지 확인하세요.':'연결했지만 작업 알림을 켜지 못했어요. 작업 채널 알림 사용을 켜 주세요.')
    settingsView=''
    last=''
    refresh()
  }else $('#slackResult').textContent=uiLabel('전송하지 못했어요. 주소를 다시 복사해 붙여 넣어 보세요.')
}
async function slackLogin(action){
  const button=action==='code'?$('#sendCode'):$('#verifyCode')
  button.disabled=true
  $('#error').textContent=''
  try{
    const r=await fetch('/auth/'+action,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(action==='code'?{}:{id:challenge,code:$('#otp').value.trim()})})
    if(!r.ok){
      if(r.status===429&&r.headers.get('Retry-After')){
        const minutes=Math.ceil(Number(r.headers.get('Retry-After'))/60)
        const left=(minutes>=60?Math.floor(minutes/60)+'시간 ':'')+(minutes%60?minutes%60+'분':'')
        $('#error').textContent=inEnglish()?'Five failed attempts blocked this IP for 24 hours. Request another code in about '+minutes+' minutes.':'인증번호 5회 실패로 현재 IP가 24시간 차단되었습니다. 약 '+left.trim()+' 후 새 인증번호를 요청하세요.'
        return
      }
      $('#error').textContent=({401:'인증번호가 틀렸거나 만료됐습니다.',403:'서버 설정에서 메신저 로그인을 활성화해 주세요.',429:'인증번호는 1분에 1회, 시간당 10회까지 요청할 수 있습니다.'})[r.status]||'메신저 인증 요청에 실패했습니다.'
      return
    }
    const data=await r.json()
    if(action==='code'){
      challenge=data.id
      $('#codeTag').textContent=inEnglish()?'Request '+data.tag+' · Enter the matching code from your private channel. It expires in 5 minutes.':'요청 '+data.tag+' · 인증 채널에서 같은 번호의 인증번호를 확인하세요. 5분간 유효합니다.'
      $('#codeForm').hidden=false
      $('#otp').value=''
      $('#otp').focus()
    }else{
      $('#otp').value=''
      challenge=''
      awaitingKey=false
      accessKey.set(data.secret)
      await refresh()
    }
  }catch{$('#error').textContent='서버 연결을 확인해 주세요.'}
  finally{button.disabled=false}
}
function logout(){
  pendingSubmission.reset()
  if(context?.sessionExpires||context?.device)void fetch('/auth/logout',{method:'POST',headers:headers(),keepalive:true}).catch(()=>{})
  accessKey.set('')
}

// `bridge.mjs open` passes a one-time code in the fragment, which is never sent to a server log.
async function redeemLocal(){
  const code=/^#local=([A-Za-z0-9_-]{32})$/.exec(window.location.hash)?.[1]
  if(!code)return
  window.history.replaceState(null,'',window.location.pathname+window.location.search)
  try{
    const r=await fetch('/local-auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'redeem',code})})
    const value=r.ok?(await r.json()).secret:''
    if(validKey(value)){accessKey.set('');localAccess.set(value)}
  }catch{}
}
// A working connection is only a dot in the header. Anything else is written out.
function showConnection(text,ok=false){
  $('#connection').textContent=text
  $('#connection').classList.toggle('is-ok',ok)
}
function requireKey(){
  closeDirtyConfirm?.()
  previewPatchApi.reset()
  pendingSubmission.reset()
  detach()
  $('#slackLogin').hidden=!slackEnabled
  $('#codeForm').hidden=true
  const expired=!!(accessKey.get()||localAccess.get())
  accessKey.set('')
  localAccess.set('')
  $('#localLogin').hidden=!localMode
  $('#remoteHelp').hidden=localMode
  const unlock=$('#unlock'),slot=$('#localUnlockSlot'),login=$('#login')
  if(unlock&&slot&&login){
    if(localMode)slot.append(unlock)
    else login.append(unlock)
  }
  const dev=$('#localDevLogin')
  if(dev)dev.open=false
  if(context?.device){window.location.reload();return}
  awaitingKey=true
  last=''
  lastProject=undefined
  seenJobs.clear()
  context=undefined
  setLimitNotice(null)
  $('#menuToggle').hidden=true
  $('#newThread').hidden=true
  $('#pageName').textContent=''
  $('#project').textContent=''
  renderRestartBanner(null)
  renderFirstRunGuide($('#firstRunGuide'),null)
  mountNotifications(null)
  requestEpoch++
  requestCheck=null
  recheckRequests=true
  requestStates.clear()
  renderRequests()
  $('#requestLogin').hidden=!sentRequests.list().some(row=>!row.confirmed)
  $('#room').hidden=true
  $('#messages').replaceChildren()
  $('#jobs').replaceChildren()
  $('#signal').replaceChildren()
  $('#timeline').replaceChildren()
  $('#meters').replaceChildren()
  $('#dashboard').replaceChildren()
  const promptBox=$('#compose textarea')
  const savedPrompt=promptBox?.value||''
  $('#compose').reset()
  if(savedPrompt&&promptBox)promptBox.value=savedPrompt
  $('#login').hidden=false
  showConnection('인증 필요')
  $('#retry').hidden=true
  $('#error').textContent=expired?'키가 만료되었거나 올바르지 않습니다. 서버 설정에서 현재 키를 확인해 주세요.':''
}
let refreshTask,refreshQueued=false
function refresh(force=false){
  if(awaitingKey)return
  if(refreshTask){
    if(force===true)refreshQueued=true
    return refreshTask
  }
  refreshTask=(async()=>{
    try{
      do{
        refreshQueued=false
        await refreshState()
      }while(refreshQueued&&!awaitingKey)
    }finally{refreshTask=null}
  })()
  return refreshTask
}
async function selectView(id){
  if(!id||context?.remote)return
  lastView.set(id)
  tabView.set(id)
  await refreshTask
  if(tabView.get()===id&&context?.projectId!==id)await refresh()
}
async function openJob(id){
  if(!/^[a-f0-9-]{36}$/i.test(id||'')||!context)return
  if(!context.jobs.some(job=>job.id===id)&&!context.remote){
    try{
      const response=await authorized('/jobs/project/'+id)
      if(!response.ok)return
      const {projectId}=await response.json()
      await selectView(projectId)
    }catch{return}
  }
  const job=context?.jobs.find(job=>job.id===id)
  if(job)window.dispatchEvent(new window.CustomEvent('anthias:detail',{detail:{id,session:job.session||'기본'}}))
}
async function refreshState(){
  busy=true
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),15000)
  let stage='network'
  try{
    const requested=tabView.get()
    const readState=id=>{
      const auth=headers()
      if(loginAttempt)auth['X-Anthias-Login']='1'
      if(id)auth['X-Anthias-View']=id
      return fetch('/state',{headers:auth,cache:'no-store',signal:controller.signal})
    }
    let r=await readState(requested)
    if(tabView.get()!==requested)return
    const missing=requested&&r.status===409&&(await r.json().catch(()=>({}))).error==='project'
    if(missing)r=await readState('')
    if(tabView.get()!==requested)return
    loginAttempt=false
    if(r.status===401){
      const denied=await r.json()
      slackEnabled=!!denied.slack
      localMode=denied.local===true
      return requireKey()
    }
    if(!r.ok){
      showConnection(uiLabel('서버 응답 오류')+' ('+r.status+')')
      $('#retry').hidden=false
      return
    }
    stage='response'
    const data=await r.json()
    if(tabView.get()!==requested)return
    if(data.remote)slackEnabled=!!data.slackEnabled
    else if(data.projectId&&data.projectId!==requested){
      tabView.set(data.projectId)
      if(missing){
        try{if(window.localStorage.getItem('anthias.view')===requested)lastView.set(data.projectId)}catch{}
      }
    }
    stage='render'
    if(context?.projectId!==data.projectId)recheckRequests=true
    const snapshot=JSON.stringify(data)
    if(snapshot!==last){
      connectSession(headers,data)
      draw(data)
      for(const mount of [mountConductor,mountAttachments,mountNotifications,mountDevUI]){
        try{mount(data)}catch(error){console.error(error)}
      }
      try{mountConversation(data,selectView,rerunWithoutReserve,handleGuidanceAction,startTalk,controlTalk,extendTalk,{act:handleResult,opened:loadFiles,shoot:takeScreens,preview:previewPatchApi})}catch(error){console.error(error)}
      try{mountPhoneNotifyNudge(data)}catch(error){console.error(error)}
      mountCliToast(data,openCliTools)
      mountManagement(data,headers,refresh,post,selectView)
      mountStation(data,post,refresh)
      mountHub(data,refresh)
      $('#monitor').hidden=!data.jobs.some(j=>['실행 중','승인 대기','대기열'].includes(j.status))
      last=snapshot
    }
    syncRequests(data)
    const jobLink=window.location.hash.match(/^#job-([0-9a-f-]+)$/i)?.[1]
    if(jobLink){
      window.history.replaceState(null,'',window.location.pathname+window.location.search)
      void openJob(jobLink)
    }
    showConnection('● 연결됨',true)
    $('#retry').hidden=true
  }catch{
    showConnection(uiLabel(stage==='render'?'화면 표시 오류':stage==='response'?'서버 응답 확인 필요':
      controller.signal.aborted?'응답 시간 초과':navigator.onLine===false?'인터넷 연결 끊김':'서버 연결 실패'))
    $('#retry').hidden=false
  }finally{
    clearTimeout(timer)
    busy=false
  }
}
let sending=false,preparing=false,errorTimer=null
function showErrorToast(msg){
  const el=$('#error')
  if(!el)return
  el.textContent=msg
  if(errorTimer){clearTimeout(errorTimer);errorTimer=null}
  if(msg&&!$('#room')?.hidden){
    errorTimer=setTimeout(()=>{if(el.textContent===msg)el.textContent='';errorTimer=null},6000)
  }
}
// `accepted` runs once the server takes the request, also when a refused one is sent again later.
// `lost` runs when it is unknown whether the request arrived.
async function post(path,body,onError,resend=false,{accepted,lost}={}){
  if(sending)return
  sending=true
  let ok=false
  showErrorToast('')
  let tracked=''
  const original=body
  const untrack=()=>{
    if(!tracked)return
    // Whether it arrived is unknown until the server is asked.
    requestsInFlight.delete(tracked)
    sentRequests.interrupted(tracked)
    requestStates.set(tracked,'unknown')
    recheckRequests=true
    tracked=''
    renderRequests()
  }
  try{
    if(path==='/jobs'&&window.crypto?.randomUUID){
      const session=accessKey.get()
      const requestId=resend?body.requestId:await pendingSubmission.forBody(body,session)
      if(session!==accessKey.get())return false
      body={...body,requestId}
      sentRequests.start(body,context?.projectId)
      requestsInFlight.add(requestId)
      requestStates.delete(requestId)
      tracked=requestId
      renderRequests()
    }
    const r=await authorized(path,{method:'POST',headers:{'Content-Type':'application/json',
      ...headers()},body:JSON.stringify(body)})
    if(r.status===401){untrack();requireKey();return false}
    if(!r.ok){
      if(r.status>=500||r.status===408)lost?.()
      // A refusal already has an answer on screen. Only a resend keeps its copy.
      if(tracked&&!resend&&r.status<500&&r.status!==408){
        requestsInFlight.delete(tracked)
        closeRequests([tracked])
        tracked=''
      }else untrack()
      let read
      const failure=()=>read??=r.json().catch(()=>({}))
      if(path==='/jobs'&&r.status===409){
        const answer=await failure()
        if(answer.error==='exhausted'){
          // One AI alone would turn the Talk into a development task.
          const refusal={...limitRefusal(answer),...(body.mode==='Talk'?{alternatives:[]}:{})}
          setLimitNotice({...refusal,projectId:original.projectId||context?.projectId,prompt:original.prompt,body:original,
            // The copy kept for sending again would otherwise start the same request twice.
            accepted:resend?()=>{closeRequests([original.requestId]);accepted?.()}:accepted})
          onError?.({...answer,reason:[refusal.title,...refusal.lines].join(' ')})
          return false
        }
        // The lock can be newer than the list on screen.
        if(answer.error==='model_locked'){
          const reason=uiLabel('🔒 '+answer.model+' · 요금제에서 쓸 수 없음')+' · '+answer.reason
          if(onError)onError({...answer,reason})
          else showErrorToast(reason)
          return false
        }
        const refusal=body.mode==='Talk'&&talkRefusal(answer)
        if(refusal){
          if(onError)onError(answer)
          else setLimitNotice({...refusal,projectId:original.projectId||context?.projectId,prompt:original.prompt,body:original})
          return false
        }
      }
      if(onError){onError(await failure());return false}
      if(r.status===503){
        const error=await r.json().catch(()=>({}))
        showErrorToast(uiLabel(error.reason||'서버 재시작이 예정되어 있습니다. 재시작 후 다시 요청해 주세요.'))
        return false
      }
      if(path==='/jobs'&&(body.continueFrom||body.ignoreReserve||resend)){
        const error=await failure()
        if(error.reason){showErrorToast(uiLabel(error.reason));return false}
      }
      if(path==='/reaction'){
        const error=await r.json().catch(()=>({}))
        if(error.reason){showErrorToast(uiLabel(error.reason));return false}
      }
      showErrorToast(uiLabel(path==='/slack'?'메신저 종류와 연결 주소, 선택한 프로젝트를 확인하세요.':({428:'소유자 확인을 취소했습니다.',403:'권한 또는 확인 암호를 확인하세요.',422:'연결 검사에 실패했습니다. CLI 로그인 및 요금제를 확인해 주세요.',409:'작업 상태와 원본의 미커밋 변경을 확인해 주세요. 비교 후 원본이 바뀌면 적용할 수 없습니다.',429:'승인 대기 요청은 최대 5건입니다.',401:'키가 만료되었습니다.'})[r.status]||'요청을 처리하지 못했습니다.'))
      return false
    }
    if(path==='/jobs')pendingSubmission.reset()
    ok=true
    const id=tracked
    if(id){
      sentRequests.confirm(id)
      sentRequests.replaceCopies(body)
    }
    let answer
    if(path==='/jobs'){
      try{answer=await r.json()}catch{}
      setLimitNotice(answer?.reserved?{...limitReservation(answer.reserved),
        projectId:original.projectId||context?.projectId,prompt:original.prompt}:null)
    }
    if(id){
      const jobId=answer?.id
      if(jobId)sentRequests.confirm(id,jobId)
      requestsInFlight.delete(id)
      requestStates.set(id,'accepted')
      requestCheckedAt=Date.now()
      tracked=''
      renderRequests()
    }
    return true
  }catch{
    if(!ok)lost?.()
    untrack()
    if(onError){onError({reason:'연결이 끊어졌습니다. 최근 작업을 확인해 주세요.'});return false}
    showErrorToast(uiLabel(path==='/jobs'&&body.requestId?'응답을 받지 못했습니다. 최근 작업을 확인하세요. 같은 탭에서 동일한 요청을 다시 보내면 중복 접수를 방지합니다.':'연결이 끊어졌습니다. 최근 작업을 확인해 주세요.'))}
  finally{
    sending=false
    refresh(ok)
    if(ok)accepted?.()
  }
}
async function rerunWithoutReserve(job){
  if(!context||!canSubmitJobs(context)||isRerunBlocked(context,job))return false
  const targetProject=context.projectId
  const payload=rerunWithoutReservePayload(context,job)
  if(!payload.prompt.trim())return false
  if(!await confirmDirtyBeforeSubmit({state:context,targetProject,prompt:payload.prompt,mode:payload.mode,chat:payload.chat,resolve:payload.resolve}))return false
  if(!context||context.projectId!==targetProject||!canSubmitJobs(context)||isRerunBlocked(context,job))return false
  return post('/jobs',rerunWithoutReservePayload(context,job))
}
// Starts a Talk from the conversation screen with the attached files. With `work` the task options of the
// message box apply too. `refused` gets the reason, if there is one.
async function startTalk({prompt,session,projectId,talkStyle,talkLevel,work},{accepted,refused}){
  const ready=()=>canSubmitJobs(context)&&context.projectId===projectId
  if(!ready())return refused({})
  if(attached(projectId))return refused({reason:'디자인 시안은 토의에 보낼 수 없습니다. 시안을 빼고 다시 보내세요.'})
  const otherChats=otherChatsChoice()
  const attachments=await attachmentIds(session)
  // A file that could not be attached is named next to it.
  if(!attachments||!ready())return refused({})
  // post() drops a request made while another one is on its way.
  if(sending)return refused({reason:'다른 요청을 처리하고 있습니다. 잠시 후 다시 시도하세요.'})
  const queue=work&&!context.remote&&!!$('#queue')?.checked
  const sent=await post('/jobs',{prompt,mode:'Talk',talkStyle,talkLevel,projectId,session,...otherChats,
    ...(attachments.length?{attachments}:{}),
    ...(queue?{queue,when:Date.parse($('#when')?.value)||0}:{}),
    ...(work?{tokens:Number($('#tokens').value),usd:Number($('#usd').value)}:{})},refused,false,{accepted(){
    accepted()
    if(queue&&$('#when'))$('#when').value=''
    $('#compose').dispatchEvent(new window.CustomEvent('anthias:submitted',{detail:{session,projectId,prompt,attachments}}))
    preview()
  }})
  // The next message joins this Talk only once the page knows that it runs.
  if(sent)await refresh(true)
  return sent
}
// Adds the user's message to a running Talk or stops it. `refused` gets the reason, if there is one.
function controlTalk(payload,{accepted,refused}){
  if(!canSubmitJobs(context))return refused({})
  // post() drops a request made while another one is on its way.
  if(sending)return refused({reason:'다른 요청을 처리하고 있습니다. 잠시 후 다시 시도하세요.'})
  return post('/control',payload,refused,false,{accepted(){accepted();preview()}})
}
function extendTalk(jobId){
  if(!canSubmitJobs(context)||sending)return
  return post('/talk/extend',{jobId},answer=>showErrorToast(uiLabel(answer.reason||'연장 논의를 시작하지 못했습니다.')))
}
function correctReaction(job,kind){
  if(!context||!job?.id||!canCorrectReaction(context,job))return false
  return post('/reaction',{id:job.id,kind})
}

function init(){
  setupPasskey(openJob)
  $('#error').onclick=()=>showErrorToast('')
  if($('#cancelRestart'))$('#cancelRestart').onclick=cancelRestart
  $('#mode').onchange=chooseMode
  $('#model').onchange=$('#effort').onchange=$('#compose textarea').oninput=preview
  $('#session')?.addEventListener('change',syncSubmit)
  $('#rescan').onclick=()=>configure({action:'refresh'})
  $('#alerts').onclick=async()=>{
    if(alerts.get()==='yes')alerts.set('')
    else if(window.Notification && await Notification.requestPermission()==='granted')alerts.set('yes')
    else return alert(uiLabel('이 브라우저에서 알림을 허용해 주세요.'))
    preferences(context)
  }
  $('#filter').onchange=()=>{if($('#filter').value)$('#session').value=$('#filter').value;draw(context)}
  $('#changeRepo').onclick=()=>selectView($('#repo').value)
  $('#addRepo').onclick=async()=>{
    const path=(await askFolder(uiLabel('Git 프로젝트 절대 경로를 입력하세요.')))?.trim()
    if(!path)return
    let registered
    try{
      const r=await authorized('/project',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'register',path})})
      if(!r.ok)throw Error()
      registered=await r.json()
      await selectView(registered.id)
    }catch{return showErrorToast(uiLabel('커밋이 있는 Git 저장소의 최상위 경로를 확인하세요.'))}
    await afterRegister(registered)
  }
  $('#saveSlack').onclick=()=>setupSlack('save')
  $('#testSlack').onclick=()=>setupSlack('test')
  for(const link of document.querySelectorAll('#remoteChoices [data-access]')){
    link.onclick=()=>{
      const target=$('#'+link.dataset.access)
      target.open=true
      target.querySelector('summary').focus()
      target.scrollIntoView?.({block:'start'})
    }
  }
  $('#removeSlack').onclick=()=>setupSlack('remove')
  $('#revokeSlack').onclick=()=>setupSlack('revoke')
  $('#startTunnel')?.addEventListener('click',()=>void turnOnTunnel())
  $('#stopTunnel')?.addEventListener('click',()=>void controlTunnel('stop'))
  $('#checkTunnel')?.addEventListener('click',()=>void controlTunnel('refresh'))
  const copyTunnel=$('#copyTunnel')
  if(copyTunnel){
    const original=copyTunnel.textContent
    copyTunnel.onclick=async()=>{
      const url=$('#tunnelUrl')?.textContent||''
      if(!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(url))return
      try{
        await navigator.clipboard.writeText(url)
        copyTunnel.textContent='복사 완료'
      }catch{
        const range=document.createRange()
        range.selectNodeContents($('#tunnelUrl'))
        const sel=window.getSelection()
        sel.removeAllRanges()
        sel.addRange(range)
        copyTunnel.textContent='선택됨 · 직접 복사'
      }
      setTimeout(()=>{copyTunnel.textContent=original},2500)
    }
  }
  $('#sendCode').onclick=()=>slackLogin('code')
  $('#codeForm').onsubmit=e=>{e.preventDefault();return slackLogin('verify')}
  $('#retry').onclick=()=>refresh()
  $('#unlock').onsubmit=async e=>{
    e.preventDefault()
    if(busy)return
    const field=$('#unlock input')
    const value=field.value.trim()
    if(!validKey(value)){
      $('#error').textContent='외부 접속 설정에 표시된 32자리 접속 키만 입력해 주세요.'
      return
    }
    awaitingKey=false
    if(localMode)localAccess.set(value)
    else accessKey.set(value)
    loginAttempt=true
    field.value=''
    $('#error').textContent=''
    showConnection('인증 중')
    await refresh()
  }
  $('#compose').onsubmit=async e=>{
    e.preventDefault()
    if(!context||context.requestsBlocked||preparing)return
    const intent=$('#chatIntent')
    const chat=intent?.value==='yes'
    if(intent)intent.value=''
    const draft=collectComposeDraft({chat})
    if(!draft)return
    await submitComposeDraft(draft)
  }
  $('#limitSwitch').onclick=()=>sendLimitChoice({agent:$('#limitAlternative').value})
  $('#limitReserve').onclick=()=>sendLimitChoice({reserve:true})
  $('#limitClose').onclick=()=>setLimitNotice(null)
  for(const button of document.querySelectorAll('[data-grant]')){
    button.onclick=()=>{
      const action=button.dataset.grant
      const hours=Number($('#hours').value),limit=Number($('#limit').value)
      if(action==='away'&&!confirm(inEnglish()?'This key can run up to '+limit+' tasks right away for '+hours+(hours===1?' hour':' hours')+'. Issue it?':'이 키로 '+hours+'시간 동안 최대 '+limit+'건을 즉시 실행할 수 있습니다. 발급할까요?'))return
      post('/grant',{action,hours,limit})
    }
  }
  for(const button of document.querySelectorAll('[data-copy]')){
    const original=button.textContent
    button.onclick=async()=>{
      const code=$('#'+button.dataset.copy)
      if(!validKey(code.textContent))return
      try{
        await navigator.clipboard.writeText(code.textContent)
        button.textContent='복사 완료'
      }catch{
        const range=document.createRange()
        range.selectNodeContents(code)
        const selection=window.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        button.textContent='선택됨 · 직접 복사'
      }
      setTimeout(()=>{button.textContent=original},2500)
    }
  }
  $('#changeKey').onclick=()=>{
    if(busy||sending)return
    logout()
    requireKey()
    $('#unlock input').focus()
  }
  $('#leave').onclick=()=>{
    sentRequests.remove(sentRequests.list().map(row=>row.id))
    logout()
    location.reload()
  }
  initSchedule()
  mountExtras()
  window.addEventListener('anthias:default-llm-change',event=>{
    if(context&&!context.remote&&event?.detail!==undefined)context.mainChat=event.detail
    last=''
    preview()
    if(context&&!context.remote)refresh()
  })
  if(window.location.hash.startsWith('#local='))void redeemLocal().then(refresh)
  else refresh()
  $('#clearRequests').onclick=()=>closeRequests(projectRequests().filter(row=>REQUEST_ENDED.includes(requestState(row))).map(row=>row.id))
  window.addEventListener('pagehide',()=>previewPatchApi.leave())
  window.addEventListener('storage',event=>{if(event.key===REQUESTS_KEY||event.key===null)renderRequests()})
  window.addEventListener('online',()=>{recheckRequests=true;refresh()})
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
  setInterval(()=>{if(!document.hidden)refresh()},2000)
}
const boot=()=>{mountLanguage();init()}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true})
else boot()
