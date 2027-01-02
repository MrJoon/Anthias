import {sessionHeaders} from './auth.js'
const mounted=new WeakMap()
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
  box.append(fields,meta,hint,status)
  panel.append(box)
  const ctrl={
    box,
    busy:false,
    registered:false,
    enabled:false,
    events:defaults,
    showProjectSession:false,
    projectAlias:'',
    projectFolder:'',
    aliasDirty:false,
    forceAliasSync:true
  }
  const lockControls=()=>{
    toggle.disabled=true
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
      text('선택 즉시 적용됩니다. 프롬프트, 코드, 파일 경로는 전송하지 않습니다.','Changes apply immediately. Prompts, code and file paths stay private.')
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
  ctrl.projectAlias=typeof state.webhooks?.projectAlias==='string'?state.webhooks.projectAlias:''
  ctrl.projectFolder=typeof state.webhooks?.projectFolder==='string'?state.webhooks.projectFolder:''
  if(!ctrl.busy)ctrl.render()
}
