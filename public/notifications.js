import {sessionHeaders} from './auth.js'
const mounted=new WeakMap()
const eventNames={
  complete:['작업 완료','Completed jobs'],
  failed:['작업 실패 및 검토 필요','Failed jobs and review required'],
  approval:['원격 승인 요청','Remote approvals'],
  quota:['한도 경고(잔여 10% 이하)·도달','Low quota (10% or less) and limit reached'],
  server:['서버 시작 및 종료','Server start and shutdown']
}
const defaults={complete:true,failed:true,approval:true,quota:false,server:false}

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
  const hint=doc.createElement('p')
  hint.id='slackJobNotifyHint'
  const status=doc.createElement('p')
  status.id='slackJobNotifyResult'
  status.setAttribute('role','status')
  box.append(fields,hint,status)
  panel.append(box)
  const ctrl={box,busy:false,registered:false}
  ctrl.render=()=>{
    const enabled=ctrl.registered&&ctrl.enabled
    toggle.disabled=ctrl.busy||!ctrl.registered
    toggle.checked=enabled
    fields.hidden=!enabled
    for(const [key,input] of Object.entries(options)){
      input.checked=ctrl.events[key]
      input.disabled=ctrl.busy
    }
    hint.textContent=!ctrl.registered?text('웹훅을 먼저 저장하세요.','Save your webhook first.'):
      text('선택 즉시 적용됩니다. 프롬프트, 코드, 파일 경로는 전송하지 않습니다.','Changes apply immediately. Prompts, code and file paths stay private.')
  }
  async function update(event){
    if(ctrl.busy||!ctrl.registered)return
    const enabled=toggle.checked
    const events=Object.fromEntries(Object.entries(options).map(([key,input])=>[key,input.checked]))
    const projectId=ctrl.projectId
    const body={action:'notifications',enabled,projectId,language:document.documentElement.lang}
    if(event.target!==toggle)body.events=events
    ctrl.busy=true
    toggle.disabled=true
    for(const input of Object.values(options))input.disabled=true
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
      if(projectId===ctrl.projectId)status.textContent=text('설정을 저장하지 못했습니다. 웹훅 등록 상태를 확인해 주세요.','Could not save. Check the webhook settings.')
    }finally{
      ctrl.busy=false
      ctrl.render()
    }
  }
  for(const input of [toggle,...Object.values(options)])input.addEventListener('change',update)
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
  if(ctrl.projectId!==projectId)ctrl.box.querySelector('#slackJobNotifyResult').textContent=''
  ctrl.projectId=projectId
  ctrl.registered=Boolean(state.slack?.registered)
  ctrl.enabled=Boolean(state.notifications)
  ctrl.events=state.webhooks?.events||defaults
  if(!ctrl.busy)ctrl.render()
}
