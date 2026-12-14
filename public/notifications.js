const mounted=new WeakMap()

function ensure(panel){
  const existing=mounted.get(panel)
  if(existing&&existing.box.isConnected)return existing
  const doc=panel.ownerDocument
  let box=panel.querySelector('#slackJobNotifications')
  let toggle=box?.querySelector('#slackJobNotify')
  let hint=box?.querySelector('#slackJobNotifyHint')
  let status=box?.querySelector('#slackJobNotifyResult')
  if(!box){
    box=doc.createElement('section')
    box.id='slackJobNotifications'
    const label=doc.createElement('label')
    toggle=doc.createElement('input')
    toggle.type='checkbox'
    toggle.id='slackJobNotify'
    label.append(toggle,' 작업 완료 및 원격 승인 요청 알림')
    hint=doc.createElement('p')
    hint.id='slackJobNotifyHint'
    status=doc.createElement('p')
    status.id='slackJobNotifyResult'
    status.setAttribute('role','status')
    box.append(label,hint,status)
    panel.append(box)
  }
  const ctrl={box,toggle,hint,status,busy:false,registered:false}
  toggle.addEventListener('change',async()=>{
    if(ctrl.busy)return
    const next=toggle.checked
    ctrl.busy=true
    toggle.disabled=true
    status.textContent='저장 중…'
    try{
      const r=await fetch('/slack',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'notifications',enabled:next})
      })
      if(!r.ok)throw new Error(String(r.status))
      status.textContent=next?'작업·승인 알림이 켜졌습니다.':'작업·승인 알림이 꺼졌습니다.'
      updateHint(ctrl,ctrl.registered,next)
    }catch{
      toggle.checked=!next
      status.textContent='설정을 저장하지 못했습니다. 웹훅 등록 상태를 확인해 주세요.'
      updateHint(ctrl,ctrl.registered,!next)
    }finally{
      ctrl.busy=false
      toggle.disabled=!ctrl.registered
    }
  })
  mounted.set(panel,ctrl)
  return ctrl
}

function updateHint(ctrl,registered,enabled){
  if(!registered){
    ctrl.hint.textContent='웹훅을 먼저 등록하면 작업 완료와 원격 승인 요청 알림을 켤 수 있습니다.'
  }else if(enabled){
    ctrl.hint.textContent='켜짐 · 작업 완료와 원격 승인 요청 시 최소 정보(프롬프트·코드 제외)만 Slack으로 보냅니다. 접속 알림과 별개로 즉시 적용됩니다.'
  }else{
    ctrl.hint.textContent='꺼짐 · 켜면 작업 완료와 원격 승인 요청 시 최소 정보만 Slack으로 알립니다. 접속 알림과 별개로 즉시 적용됩니다.'
  }
}

export function mountNotifications(state){
  if(typeof document==='undefined')return
  const panel=document.querySelector('#slackPanel')
  if(!panel)return
  const ctrl=ensure(panel)
  if(!state||state.remote){
    ctrl.box.hidden=true
    return
  }
  ctrl.box.hidden=false
  const registered=Boolean(state.slack?.registered)
  const enabled=Boolean(state.notifications)
  ctrl.registered=registered
  if(!ctrl.busy){
    ctrl.toggle.checked=registered&&enabled
    ctrl.toggle.disabled=!registered
    updateHint(ctrl,registered,registered&&enabled)
  }
}
