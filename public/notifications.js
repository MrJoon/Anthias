import {sessionHeaders} from './auth.js'
import {translate} from './language.js'
export const PHONE_NOTIFY_NUDGE_KEY='anthias.phoneNotifyNudge.v1'
const DISCORD_HELP_URL='https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks'
const SLACK_HELP_URL='https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/'
const TELEGRAM_FORMAT='https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<ID>'
const mounted=new WeakMap()
const dismissedNudgeDocs=new WeakSet()
const nudgeObservers=new WeakMap()
const nudgeStates=new WeakMap()
const labelFor=(doc,ko)=>doc?.documentElement?.lang==='en'?translate(ko):ko

function readNudgeDismissed(doc){
  if(doc&&dismissedNudgeDocs.has(doc))return true
  try{
    const storage=doc?.defaultView?.localStorage??globalThis.localStorage
    return storage?.getItem(PHONE_NOTIFY_NUDGE_KEY)==='done'
  }catch{
    return false
  }
}

function writeNudgeDismissed(doc){
  if(doc)dismissedNudgeDocs.add(doc)
  try{
    const storage=doc?.defaultView?.localStorage??globalThis.localStorage
    storage?.setItem(PHONE_NOTIFY_NUDGE_KEY,'done')
  }catch{}
}

export function openPhoneNotifySettings(doc=globalThis.document){
  if(!doc)return false
  doc.querySelector('[data-screen="prefs"]')?.click()
  doc.querySelector('#prefsNav [data-prefs-group="phone"]')?.click()
  const shortcut=doc.querySelector('#remoteChoices [data-access="slackPanel"]')
  if(shortcut&&typeof shortcut.onclick==='function'){
    shortcut.click()
    return true
  }
  const panel=doc.querySelector('#slackPanel')
  if(!panel)return false
  panel.open=true
  panel.querySelector('summary')?.focus?.()
  panel.scrollIntoView?.({block:'start'})
  return true
}

export function renderHookGuide(target=globalThis.document,kind='discord'){
  const doc=target?.ownerDocument||target
  const box=target?.id==='hookGuide'?target:doc?.querySelector?.('#hookGuide')
  if(!doc||!box)return
  const lang=doc.documentElement?.lang==='en'?'en':'ko'
  const key=`${kind||'discord'}:${lang}`
  if(box.dataset.guideKey===key)return
  box.dataset.guideKey=key
  box.replaceChildren()
  const t=ko=>labelFor(doc,ko)
  const add=(parent,tag,text,cls)=>{
    const n=doc.createElement(tag)
    if(cls)n.className=cls
    if(text)n.textContent=text
    parent.append(n)
    return n
  }
  const addLink=(href,label)=>{
    const a=add(box,'a',t(label),'hook-guide-link')
    a.href=href
    a.target='_blank'
    a.rel='noopener noreferrer'
  }
  if(kind==='discord'){
    const list=add(box,'ol','')
    for(const step of [
      'Discord에서 나만 쓰는 서버를 만듭니다(왼쪽 + 버튼).',
      '서버 설정 → 연동 → 웹후크에서 새 웹후크를 만듭니다.',
      '웹후크 URL 복사를 누르고 아래 칸에 붙여 넣습니다.',
      '휴대폰에 Discord 앱을 깔고 같은 계정으로 로그인해 알림을 허용합니다.'
    ])add(list,'li',t(step))
    const tip=add(box,'p','','hook-guide-note'),setting=t('모든 메시지')
    const [before,after]=t('휴대폰이 울리지 않으면 그 서버의 알림 설정을 모든 메시지로 바꾸세요.').split(setting)
    tip.append(before)
    add(tip,'strong',setting)
    tip.append(after)
    add(box,'p',t('메뉴 이름은 Discord 버전에 따라 조금 다를 수 있어요.'),'hook-guide-note')
    addLink(DISCORD_HELP_URL,'Discord 공식 도움말 ↗')
    return
  }
  if(kind==='slack'){
    add(box,'p',t('앱을 만들어야 해서 단계가 더 많아요.'))
    const list=add(box,'ol','')
    for(const step of [
      'Slack API 페이지에서 새 앱을 만듭니다.',
      'Incoming Webhooks를 켭니다.',
      '알림을 받을 채널에 추가합니다.',
      '발급된 주소를 복사해 아래 칸에 붙여 넣습니다.'
    ])add(list,'li',t(step))
    addLink(SLACK_HELP_URL,'Slack 공식 도움말 ↗')
    return
  }
  if(kind==='telegram'){
    add(box,'p',t('봇 토큰과 대화방 ID로 주소를 직접 만들어야 해서 지금은 어려워요.'))
    const code=add(box,'code',TELEGRAM_FORMAT)
    code.setAttribute('translate','no')
    return
  }
  add(box,'p',t('그 서비스에서 발급한 연결 주소 (웹훅 URL)를 아래 칸에 붙여 넣으세요.'))
}

export function mountDashPhoneNotify(state,doc=globalThis.document){
  if(!doc)return
  const box=doc.querySelector('#dashPhoneNotify')
  const text=doc.querySelector('#dashPhoneNotifyText')
  const btn=doc.querySelector('#openPhoneNotify')
  if(!box||!btn)return
  const show=Boolean(state&&!state.remote&&!state.device&&state.slack)
  box.hidden=!show
  if(!show)return
  const registered=Boolean(state.slack?.registered)
  if(text){
    text.hidden=!registered
    text.textContent=labelFor(doc,state.notifications?'메신저로 알림을 받고 있어요':'메신저는 연결됐지만 작업 알림은 꺼져 있어요')
  }
  btn.textContent=labelFor(doc,registered?'설정으로 이동':'휴대폰으로 알림 받기')
  btn.onclick=()=>openPhoneNotifySettings(doc)
}

export function mountPhoneNotifyNudge(state,doc=globalThis.document){
  if(!doc)return
  const messages=doc.querySelector('#messages')
  if(messages){
    nudgeStates.set(messages,state)
    const Observer=doc.defaultView?.MutationObserver??globalThis.MutationObserver
    if(Observer&&!nudgeObservers.has(messages)){
      const observer=new Observer(records=>{
        const external=records.some(r=>[...r.addedNodes,...r.removedNodes].some(n=>n?.id!=='phoneNotifyNudge'))
        if(external)mountPhoneNotifyNudge(nudgeStates.get(messages),doc)
      })
      observer.observe(messages,{childList:true})
      nudgeObservers.set(messages,observer)
    }
  }
  const existing=doc.querySelector('#phoneNotifyNudge')
  const canShow=Boolean(
    state&&!state.remote&&!state.device&&
    state.slack&&typeof state.slack==='object'&&!state.slack.registered&&
    Array.isArray(state.jobs)&&!readNudgeDismissed(doc)
  )
  if(!canShow||!messages){
    existing?.remove()
    return
  }
  const currentSession=doc.querySelector('#session')?.value?.trim()||'기본'
  const sessionJobs=state.jobs
    .filter(j=>(j.session||'기본')===currentSession)
    .sort((a,b)=>(b.date||0)-(a.date||0))
  const latest=sessionJobs[0]
  if(!latest||latest.status!=='완료'||latest.imported){
    existing?.remove()
    return
  }
  const exchanges=[...messages.children].filter(el=>el.classList?.contains('exchange'))
  const target=exchanges[exchanges.length-1]
  if(!target){
    existing?.remove()
    return
  }
  const lang=doc.documentElement?.lang==='en'?'en':'ko'
  if(existing&&existing.parentElement===target&&existing.dataset.lang===lang)return
  existing?.remove()
  const t=ko=>labelFor(doc,ko)
  const nudge=doc.createElement('div')
  nudge.id='phoneNotifyNudge'
  nudge.className='phone-notify-nudge'
  nudge.dataset.lang=lang
  nudge.setAttribute('role','region')
  nudge.setAttribute('aria-label',t('휴대폰 알림 안내'))
  const msg=doc.createElement('span')
  msg.className='phone-notify-nudge-text'
  msg.textContent=t('다음부터는 끝나면 휴대폰으로 알려 드릴까요?')
  const actions=doc.createElement('div')
  actions.className='phone-notify-nudge-actions'
  const enable=doc.createElement('button')
  enable.type='button'
  enable.id='nudgeEnablePhone'
  enable.className='light'
  enable.textContent=t('알림 받기')
  enable.onclick=()=>{
    writeNudgeDismissed(doc)
    nudge.remove()
    openPhoneNotifySettings(doc)
  }
  const dismiss=doc.createElement('button')
  dismiss.type='button'
  dismiss.id='nudgeDismissPhone'
  dismiss.className='light'
  dismiss.textContent=t('괜찮아요')
  dismiss.onclick=()=>{
    writeNudgeDismissed(doc)
    nudge.remove()
  }
  actions.append(enable,dismiss)
  nudge.append(msg,actions)
  target.append(nudge)
}
const eventNames={
  complete:['작업 완료','Completed jobs'],
  failed:['작업 실패 및 검토 필요','Failed jobs and review required'],
  approval:['원격 승인 요청','Remote approvals'],
  quota:['한도 경고(잔여 10% 이하)·도달','Low quota (10% or less) and limit reached'],
  server:['서버 시작 및 종료','Server start and shutdown'],
  'talk-round':['토의 라운드별 요약','Summary of each Talk round'],
  'talk-done':['토의 완료·중단(합의 요약 포함)','Talk completed or stopped (with a short consensus summary)']
}
const defaults={complete:true,failed:true,approval:true,quota:false,server:false,'talk-round':true,'talk-done':true}
const ALIAS_MAX=60
const validAlias=value=>typeof value==='string'&&value.length<=ALIAS_MAX*2&&
  !/[\x00-\x1f\x7f]/.test(value)&&!/https?:\/\//i.test(value)&&value.trim().length<=ALIAS_MAX

function ensure(panel){
  const existing=mounted.get(panel)
  if(existing&&existing.box.isConnected)return existing
  const doc=panel.ownerDocument
  const text=(ko,en)=>doc.documentElement.lang==='en'?en:ko
  const box=doc.createElement('section')
  box.id='slackJobNotifications'
  const check=(parent,id,label)=>{
    const row=doc.createElement('label')
    const input=doc.createElement('input')
    input.type='checkbox'
    input.id=id
    row.append(input,' '+label)
    parent.append(row)
    return input
  }
  const toggle=check(box,'slackJobNotify',text('작업 채널 알림 사용','Enable notifications'))
  const summaryBox=doc.createElement('div')
  summaryBox.id='slackResultSummaryBox'
  summaryBox.className='hook-meta'
  const summaryRow=doc.createElement('label')
  summaryRow.className='hook-meta-toggle'
  const summaryToggle=doc.createElement('input')
  summaryToggle.type='checkbox'
  summaryToggle.id='slackResultSummary'
  summaryToggle.setAttribute('role','switch')
  summaryToggle.setAttribute('aria-describedby','slackResultSummaryHint')
  const summaryText=doc.createElement('span')
  summaryRow.append(summaryToggle,summaryText)
  const summaryHint=doc.createElement('p')
  summaryHint.id='slackResultSummaryHint'
  summaryHint.className='hook-meta-note'
  summaryBox.append(summaryRow,summaryHint)
  const fields=doc.createElement('div')
  fields.className='hook-events'
  const options=Object.fromEntries(Object.entries(eventNames).map(([key,names])=>[key,check(fields,'notify-'+key,text(...names))]))
  const meta=doc.createElement('div')
  meta.id='slackProjectMeta'
  meta.className='hook-meta'
  const showNamesRow=doc.createElement('label')
  showNamesRow.className='hook-meta-toggle'
  const showNames=doc.createElement('input')
  showNames.type='checkbox'
  showNames.id='slackShowProjectSession'
  showNames.setAttribute('aria-describedby','slackProjectSessionHint')
  const showNamesText=doc.createElement('span')
  showNamesRow.append(showNames,showNamesText)
  const showNamesHint=doc.createElement('p')
  showNamesHint.id='slackProjectSessionHint'
  showNamesHint.className='hook-meta-note'
  const aliasField=doc.createElement('div')
  aliasField.className='hook-alias-field'
  const aliasLabel=doc.createElement('label')
  aliasLabel.htmlFor='slackProjectAlias'
  const aliasRow=doc.createElement('div')
  aliasRow.className='hook-alias-row'
  const aliasInput=doc.createElement('input')
  aliasInput.type='text'
  aliasInput.id='slackProjectAlias'
  aliasInput.maxLength=ALIAS_MAX
  aliasInput.autocomplete='off'
  aliasInput.spellcheck=false
  aliasInput.setAttribute('aria-describedby','slackProjectAliasHint')
  const saveAliasBtn=doc.createElement('button')
  saveAliasBtn.type='button'
  saveAliasBtn.id='saveSlackAlias'
  saveAliasBtn.className='light'
  aliasRow.append(aliasInput,saveAliasBtn)
  const aliasHint=doc.createElement('p')
  aliasHint.id='slackProjectAliasHint'
  aliasHint.className='hook-meta-note'
  const aliasHintText=doc.createElement('span')
  const aliasFolderWrap=doc.createElement('span')
  const aliasFolderCode=doc.createElement('code')
  aliasFolderCode.translate=false
  aliasFolderWrap.append(' (',aliasFolderCode,')')
  aliasHint.append(aliasHintText,aliasFolderWrap)
  aliasField.append(aliasLabel,aliasRow,aliasHint)
  meta.append(showNamesRow,showNamesHint,aliasField)
  const hint=doc.createElement('p')
  hint.id='slackJobNotifyHint'
  const status=doc.createElement('p')
  status.id='slackJobNotifyResult'
  status.setAttribute('role','status')
  box.append(summaryBox,fields,meta,hint,status)
  panel.append(box)
  const ctrl={
    box,
    busy:false,
    registered:false,
    enabled:false,
    events:defaults,
    showProjectSession:false,
    resultSummary:false,
    projectAlias:'',
    projectFolder:'',
    aliasDirty:false,
    forceAliasSync:true
  }
  const lockControls=()=>{
    toggle.disabled=true
    summaryToggle.disabled=true
    for(const input of Object.values(options))input.disabled=true
    showNames.disabled=true
    aliasInput.disabled=true
    saveAliasBtn.disabled=true
  }
  const invalidAliasMessage=()=>text(
    '별칭은 60자 이하로 입력하고 URL(http://, https://)이나 제어 문자는 제외해 주세요.',
    'Keep the alias within 60 characters without URLs (http://, https://) or control characters.'
  )
  ctrl.render=()=>{
    const enabled=ctrl.registered&&ctrl.enabled
    toggle.disabled=ctrl.busy||!ctrl.registered
    toggle.checked=enabled
    summaryToggle.checked=ctrl.resultSummary
    summaryToggle.disabled=ctrl.busy||!enabled
    summaryText.textContent=text('알림에 결과 요약 넣기','Include a short result in alerts')
    summaryHint.textContent=text(
      '무엇을 했는지 한두 줄로 보여 줘요. 이 채널을 보는 사람은 모두 읽을 수 있으니 나만 보는 채널에서 켜세요.',
      'Shows what was done in a line or two. Everyone who can see the channel can read it, so turn it on only for a channel just for you.'
    )
    fields.hidden=!enabled
    meta.hidden=!enabled
    for(const [key,input] of Object.entries(options)){
      input.checked=ctrl.events[key]
      input.disabled=ctrl.busy
    }
    showNames.checked=ctrl.showProjectSession
    showNames.disabled=ctrl.busy||!enabled
    aliasInput.disabled=ctrl.busy||!enabled
    saveAliasBtn.disabled=ctrl.busy||!enabled
    if(ctrl.forceAliasSync||(!ctrl.aliasDirty&&doc.activeElement!==aliasInput)){
      aliasInput.value=ctrl.projectAlias
      ctrl.forceAliasSync=false
    }
    showNamesText.textContent=text('Slack에 프로젝트·세션 이름 표시','Show project and session names in Slack')
    showNamesHint.textContent=text(
      '켜면 프로젝트 별칭(없으면 폴더명)과 세션 이름이 연결한 메신저 서비스로 전송됩니다. 요청 본문은 전송하지 않습니다.',
      'When enabled, the project alias (or folder name) and session name are sent to the connected chat app. Request text is never sent.'
    )
    aliasLabel.textContent=text('프로젝트 별칭 (선택)','Project alias (optional)')
    aliasInput.placeholder=text('비워 두면 폴더명 사용','Uses folder name if blank')
    aliasInput.setAttribute('aria-label',text('프로젝트 별칭','Project alias'))
    saveAliasBtn.textContent=text('별칭 저장','Save alias')
    aliasHintText.textContent=text('비워 두면 폴더명을 표시합니다. 최대 60자 · URL 제외','Uses the folder name when blank. Up to 60 chars · No URLs')
    aliasFolderCode.textContent=ctrl.projectFolder
    aliasFolderWrap.hidden=!ctrl.projectFolder
    hint.textContent=!ctrl.registered?text('메신저를 먼저 연결하세요.','Connect a chat app first.'):
      text('선택 즉시 적용됩니다. 요청 글, 코드, 파일 경로는 보내지 않으며, 결과 요약은 켠 경우에만 한두 줄로 보냅니다.','Changes apply immediately. Prompts, code and file paths are never sent; a short result summary is sent only when turned on.')
  }
  async function update(event){
    if(ctrl.busy||!ctrl.registered)return
    const enabled=toggle.checked
    const events=Object.fromEntries(Object.entries(options).map(([key,input])=>[key,input.checked]))
    const projectId=ctrl.projectId
    const body={action:'notifications',enabled,projectId,language:doc.documentElement.lang}
    if(event.target!==toggle)body.events=events
    ctrl.busy=true
    lockControls()
    status.textContent=text('저장 중…','Saving…')
    try{
      const r=await fetch('/slack',{
        method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json',...sessionHeaders()},
        body:JSON.stringify(body)
      })
      if(projectId!==ctrl.projectId)return
      if(!r.ok)throw Error()
      ctrl.enabled=enabled
      ctrl.events=events
      status.textContent=text('알림 설정 저장 완료','Notification preferences saved')
    }catch{
      if(projectId===ctrl.projectId)status.textContent=text('설정을 저장하지 못했습니다. 메신저 연결 상태를 확인해 주세요.','Could not save. Check the chat app settings.')
    }finally{
      ctrl.busy=false
      ctrl.render()
    }
  }
  async function updateResultSummary(){
    if(ctrl.busy||!ctrl.registered||!ctrl.enabled)return
    const nextSummary=summaryToggle.checked
    const projectId=ctrl.projectId
    const body={
      action:'notifications',
      enabled:ctrl.enabled,
      projectId,
      language:doc.documentElement.lang,
      resultSummary:nextSummary
    }
    ctrl.busy=true
    lockControls()
    status.textContent=text('저장 중…','Saving…')
    try{
      const r=await fetch('/slack',{
        method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json',...sessionHeaders()},
        body:JSON.stringify(body)
      })
      if(projectId!==ctrl.projectId)return
      if(!r.ok)throw Error()
      ctrl.resultSummary=nextSummary
      status.textContent=text('알림 설정 저장 완료','Notification preferences saved')
    }catch{
      if(projectId===ctrl.projectId)status.textContent=text('설정을 저장하지 못했습니다. 메신저 연결 상태를 확인해 주세요.','Could not save. Check the chat app settings.')
    }finally{
      ctrl.busy=false
      ctrl.render()
    }
  }
  async function updateShowNames(){
    if(ctrl.busy||!ctrl.registered||!ctrl.enabled)return
    const nextShow=showNames.checked
    const rawAlias=aliasInput.value
    const trimmedAlias=rawAlias.trim()
    const includeAlias=nextShow&&trimmedAlias!==ctrl.projectAlias
    if(includeAlias&&!validAlias(rawAlias)){
      showNames.checked=ctrl.showProjectSession
      status.textContent=invalidAliasMessage()
      return
    }
    const projectId=ctrl.projectId
    const body={
      action:'notifications',
      enabled:ctrl.enabled,
      projectId,
      language:doc.documentElement.lang,
      showProjectSession:nextShow
    }
    if(includeAlias)body.projectAlias=trimmedAlias
    ctrl.busy=true
    lockControls()
    status.textContent=text('저장 중…','Saving…')
    try{
      const r=await fetch('/slack',{
        method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json',...sessionHeaders()},
        body:JSON.stringify(body)
      })
      if(projectId!==ctrl.projectId)return
      if(!r.ok)throw Error()
      ctrl.showProjectSession=nextShow
      if(includeAlias){
        ctrl.projectAlias=trimmedAlias
        ctrl.aliasDirty=false
        ctrl.forceAliasSync=true
      }
      status.textContent=text('알림 설정 저장 완료','Notification preferences saved')
    }catch{
      if(projectId===ctrl.projectId)status.textContent=text('설정을 저장하지 못했습니다. 메신저 연결 상태를 확인해 주세요.','Could not save. Check the chat app settings.')
    }finally{
      ctrl.busy=false
      ctrl.render()
    }
  }
  async function saveAlias(){
    if(ctrl.busy||!ctrl.registered||!ctrl.enabled)return
    const rawAlias=aliasInput.value
    if(!validAlias(rawAlias)){
      status.textContent=invalidAliasMessage()
      return
    }
    const trimmedAlias=rawAlias.trim()
    const projectId=ctrl.projectId
    const body={
      action:'notifications',
      enabled:ctrl.enabled,
      projectId,
      language:doc.documentElement.lang,
      projectAlias:trimmedAlias
    }
    ctrl.busy=true
    lockControls()
    status.textContent=text('저장 중…','Saving…')
    try{
      const r=await fetch('/slack',{
        method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json',...sessionHeaders()},
        body:JSON.stringify(body)
      })
      if(projectId!==ctrl.projectId)return
      if(!r.ok)throw Error()
      ctrl.projectAlias=trimmedAlias
      ctrl.aliasDirty=false
      ctrl.forceAliasSync=true
      status.textContent=text('알림 설정 저장 완료','Notification preferences saved')
    }catch{
      if(projectId===ctrl.projectId)status.textContent=text('설정을 저장하지 못했습니다. 메신저 연결 상태를 확인해 주세요.','Could not save. Check the chat app settings.')
    }finally{
      ctrl.busy=false
      ctrl.render()
    }
  }
  for(const input of [toggle,...Object.values(options)])input.addEventListener('change',update)
  summaryToggle.addEventListener('change',updateResultSummary)
  showNames.addEventListener('change',updateShowNames)
  aliasInput.addEventListener('input',()=>{
    ctrl.aliasDirty=aliasInput.value!==ctrl.projectAlias
  })
  aliasInput.addEventListener('keydown',event=>{
    if(event.key==='Enter'){
      event.preventDefault()
      void saveAlias()
    }
  })
  saveAliasBtn.addEventListener('click',saveAlias)
  mounted.set(panel,ctrl)
  return ctrl
}

export function mountNotifications(state){
  if(typeof document==='undefined')return
  mountDashPhoneNotify(state)
  mountPhoneNotifyNudge(state)
  const panel=document.querySelector('#slackPanel')
  if(!panel)return
  const ctrl=ensure(panel)
  ctrl.box.hidden=!state||!!state.remote||!!state.device
  if(ctrl.box.hidden)return
  const projectId=state.defaultProjectId||state.projectId
  const registered=Boolean(state.slack?.registered)
  if(ctrl.projectId!==projectId||(!registered&&ctrl.registered)){
    ctrl.box.querySelector('#slackJobNotifyResult').textContent=''
    ctrl.aliasDirty=false
    ctrl.forceAliasSync=true
  }
  ctrl.projectId=projectId
  ctrl.registered=registered
  ctrl.enabled=Boolean(state.notifications)
  ctrl.events={...defaults,...state.webhooks?.events}
  ctrl.showProjectSession=state.webhooks?.showProjectSession===true
  ctrl.resultSummary=state.webhooks?.resultSummary===true
  ctrl.projectAlias=typeof state.webhooks?.projectAlias==='string'?state.webhooks.projectAlias:''
  ctrl.projectFolder=typeof state.webhooks?.projectFolder==='string'?state.webhooks.projectFolder:''
  if(!ctrl.busy)ctrl.render()
}
