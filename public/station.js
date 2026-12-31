import {english,label as tr} from './language.js'
import {statusLabel} from './allocation.js'
import {authorized} from './auth.js'
import {limitRefusal} from './conductor.js'
export const approvalImpact=({compact=false}={})=>tr(compact
  ?'승인하면 별도 작업 복사본에서 실행합니다. 원본은 반영할 때 바뀝니다.'
  :'승인하면 별도 작업 복사본에서 AI가 실행합니다. 원본 코드는 변경 비교 후 직접 반영할 때만 바뀝니다.')
export const DEVICE_ROLES={owner:'소유자',member:'협업자',guest:'게스트'}
export const deviceRoleLabel=role=>Object.hasOwn(DEVICE_ROLES,role)?tr(DEVICE_ROLES[role]):role
const $=s=>document.querySelector(s)
function node(parent,tag,text,cls){
  const n=document.createElement(tag)
  if(cls)n.className=cls
  n.textContent=text||''
  parent.append(n)
  return n
}
function button(parent,label,action){
  const b=node(parent,'button',label,'light')
  b.type='button'
  b.onclick=async()=>{
    b.disabled=true
    try{await action()}catch(e){window.alert(tr(e.message))}finally{b.disabled=false}
  }
  return b
}
function input(parent,label,type,value){
  const n=node(node(parent,'label',label),'input')
  n.type=type
  n.value=value||''
  return n
}
function select(parent,label,items){
  const n=node(node(parent,'label',label),'select')
  for(const [v,t] of items)n.append(new Option(t,v))
  return n
}
function dialog(title){
  const d=node(document.body,'dialog','','manage-box station')
  const row=node(d,'div','','manage-row')
  node(row,'h2',title)
  button(row,'닫기',()=>d.close())
  d.onclose=()=>d.remove()
  d.showModal()
  return d
}
async function api(path,body){
  const r=await authorized(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  if(!r.ok){
    if(r.status===503){
      const error=await r.json().catch(()=>({}))
      throw Error(error.reason||'서버 재시작이 예정되어 있습니다. 재시작 후 다시 요청해 주세요.')
    }
    if(r.status===409&&path==='/jobs'){
      const answer=await r.json().catch(()=>({}))
      if(answer.error==='exhausted'){const {title,lines}=limitRefusal(answer);throw Error([title,...lines].join(' '))}
    }
    throw Error(({403:'권한이나 확인 암호를 확인하세요.',409:'작업 상태와 프로젝트의 최신 변경을 확인하세요.',422:path==='/capture'?'Chrome과 미리보기 서버 실행 여부를 확인하세요.':'입력값, 선행 작업, 필요한 도구 설치와 연결 상태를 확인하세요.',428:'확인 취소'})[r.status]||'입력값과 연결 상태를 확인하세요.')
  }
  return r.json()
}
export function setupExecution(field){
  const details=node(field,'details','','execution')
  node(details,'summary','자율 실행 · 야간 작업 · AI 배정')
  const strategy=select(details,'자동 선택 기준',[['',document.documentElement.lang==='en'?'Saved strategy':'저장된 전략'],['balanced','균형'],['quality','성능 우선'],['economy','비용 절약'],['quota','잔여 한도 우선'],['custom',document.documentElement.lang==='en'?'Custom':'사용자 정의']])
  strategy.id='strategy'
  const rounds=input(details,'최대 작업 회차 (1~12)','number',1)
  rounds.id='rounds';rounds.min=1;rounds.max=12
  const finish=input(details,'종료 시각','datetime-local')
  finish.id='finishAt'
  const reserve=input(details,'최소 잔여 한도 (%)','number','0')
  reserve.id='minQuota';reserve.min=0;reserve.max=95
  button(details,'출퇴근 설정 · 1시간',()=>{
    const end=new Date(Date.now()+3600000)
    finish.value=new Date(end.getTime()-end.getTimezoneOffset()*60000).toISOString().slice(0,16)
    rounds.value=1;strategy.value='balanced'
    $('#mode').value='Auto';$('#mode').dispatchEvent(new window.Event('change'))
    $('#queue').checked=true;$('#queue').dispatchEvent(new window.Event('change'))
    $('#when').value=''
    $('#recover').checked=true
    if(!$('#tokens').value&&!$('#usd').value)$('#tokens').value=50000
  })
  node(details,'p','출퇴근 설정은 Auto로 대기열에 넣고 1시간 뒤 종료합니다. 예산이 비어 있으면 5만 토큰을 설정합니다. 서버 재시작 시 첨부 없는 단일 작업만 한 번 재개합니다.')
  button(details,'야간 설정 · 다음 오전 8시까지',()=>{
    const d=new Date()
    d.setHours(8,0,0,0)
    if(d.getTime()<=Date.now())d.setDate(d.getDate()+1)
    finish.value=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
    rounds.value=6;reserve.value=30
    if(!$('#tokens').value&&!$('#usd').value)$('#tokens').value=100000
  })
  node(details,'p','2회 이상은 종료 시각과 작업 예산이 필요합니다. 한 회차에 여러 호출이 포함될 수 있습니다. 한도 확인이 안 되면 보존 설정이 있는 작업을 멈춥니다. 자동 푸시·배포는 하지 않습니다.')
}
export function executionOptions(){
  if(!$('#rounds'))return {}
  const rounds=Number($('#rounds').value),floor=Number($('#minQuota').value)
  const deadline=Date.parse($('#finishAt').value)||0
  if(rounds>1&&(!deadline||!Number($('#tokens').value)&&!Number($('#usd').value))||deadline&&deadline<=Math.max(Date.now(),Date.parse($('#when').value)||0)){
    window.alert(tr('시작 이후의 종료 시각과 작업 예산을 설정하세요.'))
    return null
  }
  const strategy=$('#strategy').value
  return {rounds,deadline,floor,...(strategy?{strategy}:{})}
}
export function stationControls(card,job,state,post){
  if(!job.chat&&job.status!=='실행 중'&&(!job.parts||job.merged))review(card,state,job.id)
  if(job.rounds>1)node(card,'p',document.documentElement.lang==='en'?'Autonomous run · round '+(job.round||0)+' of '+job.rounds+' · ends '+new Date(job.deadline).toLocaleString('en'):'자율 실행 · '+(job.round||0)+' / '+job.rounds+'회 · '+new Date(job.deadline).toLocaleString('ko')+' 종료')
  if(job.directives?.length)node(card,'p',tr('추가 지시')+' · '+job.directives.at(-1))
  if(job.instruction)node(card,'p',tr('대기 중인 지시')+' · '+job.instruction.text)
  if(job.status==='실행 중'&&!job.chat&&!job.instruction){
    button(card,'추가 지시 · AI 변경',()=>{
      const box=dialog('다음 회차에 반영')
      node(box,'p','현재 단계를 마친 뒤 같은 작업 폴더에서 계속합니다.')
      const text=node(box,'textarea')
      text.placeholder='추가하거나 바꿀 내용을 입력하세요'
      const mode=select(box,'담당 AI',[['','기존 배정 유지'],...state.available.map(n=>[n,n])])
      const effort=select(box,'추론 강도',[['','유지'],['low','낮음'],['medium','보통'],['high','높음']])
      button(box,'지시 추가',async()=>{
        if(!text.value.trim()&&!mode.value&&!effort.value)return
        if(await post('/control',{action:'steer',id:job.id,text:text.value.trim()||tr('기존 요청을 이어서 완료하세요.'),mode:mode.value,effort:effort.value}))box.close()
      })
    })
  }
  if(job.appliedHash&&!job.commit)button(card,'반영 되돌리기',()=>confirm(tr('이 작업에서 반영한 변경을 되돌릴까요?'))&&post('/control',{action:'undo',id:job.id}))
}
function team(state,refresh){
  const root=$('#teamSettings')
  root.replaceChildren()
  if(state.device||state.remote){
    node(root,'h2','내 접속 권한')
    node(root,'p',state.device?.role==='owner'?'소유자 · 작업 실행, 변경 검토, 승인, 프로젝트 전환 가능. 기기 권한 관리는 PC에서만 가능합니다.':state.grant?'요청 권한 · 전체 대화, 파일 편집, 승인과 배포는 소유자 기기 키가 필요합니다.':'조회 전용 · 작업을 요청하려면 PC에서 요청 키를 발급하세요.')
    return
  }
  node(root,'h2','기기와 팀 권한')
  button(root,'기기 등록 · 접속 키 발급',()=>{
    const box=dialog('기기 등록')
    const name=input(box,'기기 또는 팀원 이름','text')
    const role=select(box,'권한',[['guest','게스트 · 외부 접속 기본 프로젝트 조회'],['member','협업자 · 작업 요청 후 승인 대기'],['owner','소유자 · 모든 프로젝트와 개발 도구']])
    const days=select(box,'유효 기간',[[1,'하루'],[7,'7일'],[30,'30일']])
    const pin=input(box,'소유자 확인 암호 (8자 이상)','password')
    pin.parentNode.hidden=true
    role.onchange=()=>pin.parentNode.hidden=role.value!=='owner'
    node(box,'p','소유자는 이 PC 권한으로 코드를 실행할 수 있습니다. 본인 기기에만 발급하세요. 외부에서는 HTTPS로 접속하세요.')
    const issue=button(box,'발급',async()=>{
      const d=await api('/devices',{action:'issue',name:name.value,role:role.value,days:Number(days.value),pin:pin.value,projectId:state.defaultProjectId||state.projectId})
      pin.value='';issue.remove()
      node(box,'p','휴대폰의 접속 키 입력란에 붙여 넣으세요. 이 창을 닫으면 키가 다시 표시되지 않습니다.')
      const code=input(box,'접속 키','password',d.secret)
      code.readOnly=true
      button(box,'키 복사',async()=>{await navigator.clipboard.writeText(d.secret);code.select()})
      button(box,'표시 전환',()=>code.type=code.type==='password'?'text':'password')
      await refresh()
    })
  })
  for(const d of state.devices||[]){
    const row=node(root,'div','','manage-row')
    const en=document.documentElement.lang==='en'
    node(row,'strong',d.name+' · '+deviceRoleLabel(d.role))
    node(row,'small',en?'Expires '+new Date(d.expires).toLocaleDateString('en'):new Date(d.expires).toLocaleDateString('ko')+' 만료')
    button(row,'회수',async()=>{if(confirm(en?'Revoke access for '+d.name+'?':d.name+' 접속 권한을 회수할까요?')){await api('/devices',{action:'revoke',id:d.id});await refresh()}})
  }
}
function delivery(state){
  const root=$('#delivery')
  root.replaceChildren()
  if(state.remote)return
  const row=node(root,'div','','manage-row')
  review(row,state)
  button(row,'배포 워크플로',async()=>{
    const {names,branch,commit}=await api('/deploy',{action:'list',projectId:state.projectId})
    const box=dialog('GitHub Actions 배포')
    node(box,'p',names.length?branch+' · '+commit.slice(0,8):'이름에 deploy가 있고 수동 실행을 지원하는 GitHub Actions 파일이 필요합니다.')
    for(const name of names)button(box,name,async()=>{
      if(!confirm(english()?'Run '+name+' on the '+branch+' branch?':name+'을 '+branch+' 브랜치에서 실행할까요?'))return
      await api('/deploy',{action:'run',name,commit,projectId:state.projectId})
      node(box,'p','실행 요청을 보냈습니다. 완료 여부는 GitHub Actions에서 확인하세요.')
    })
  })
}
// One line that opens: a title, a quiet hint and "Details" at the end.
export function moreHead(details,title,hint){
  const head=node(details,'summary','','more-head')
  node(head,'span',title,'more-title')
  node(head,'span',hint,'more-hint')
  node(head,'span','자세히','more-go')
  return head
}
function trend(state){
  const en=document.documentElement.lang==='en',locale=en?'en':'ko'
  const root=$('#quotaChart')
  root.replaceChildren()
  const entries=Object.entries(state.quotaTrend||{}).filter(([,v])=>v.series.length)
  if(!entries.length)return
  const details=node(root,'details','','more-row')
  moreHead(details,en?'24-hour quota trend':'최근 24시간 한도 추이',en?'What was left, and when it may run out':'남은 한도의 변화와 예상 소진 시각')
  details.open=root.dataset.open==='yes'
  details.ontoggle=()=>{if(details.isConnected)root.dataset.open=details.open?'yes':'no'}
  for(const [name,{series,projection:p}] of entries){
    node(details,'h3',name)
    const bars=node(details,'div','','quota-bars')
    for(const [time,value] of series){
      const bar=node(bars,'i')
      bar.style.height=Math.max(value,2)+'%'
      bar.title=new Date(time).toLocaleTimeString(locale)+' · '+value+'%'
    }
    node(details,'small',new Date(series[0][0]).toLocaleTimeString(locale)+' → '+new Date(series.at(-1)[0]).toLocaleTimeString(locale))
    node(details,'p',!p?'예측할 사용 이력이 부족합니다.':p.beforeReset===false?'현 추세라면 소진 전에 한도가 초기화됩니다.':(en?'Projected exhaustion · ':'현재 추세로 예상한 소진 시각 · ')+new Date(p.at).toLocaleString(locale))
  }
}
const rememberedReserves=new Map()
const CONNECT_COMMANDS={
  Codex:{installed:'codex login',missing:'npm install -g @openai/codex'},
  Claude:{installed:'claude auth login',missing:'npm install -g @anthropic-ai/claude-code'},
  Gemini:{installed:'agy login',missing:'https://antigravity.google/'},
  Grok:{installed:'grok login',missing:'https://docs.grok.com/build/overview'}
}
const openGuides=new Set()
let savingReserve=false,watchedCards
// Status dot, login state, and the use toggle or 연결하기. The % reserve controls move to Advanced and the
// connection tests of working AIs to 더 보기.
function connectionCards(state){
  const en=document.documentElement.lang==='en'
  const grid=$('#connections'), reserveAdv=$('#reserveAdvanced')
  if(grid?.children.length&&[...grid.children].every(row=>row.classList.contains('ai-card')))return
  const tests=$('#connectionTests')
  if(reserveAdv)reserveAdv.replaceChildren()
  tests?.replaceChildren()
  let movedReserveCount=0
  if(grid&&Array.isArray(state.providers)&&!state.remote&&state.device?.role!=='owner'){
    const sections=[...grid.children]
    state.providers.forEach((p,idx)=>{
      const row=sections[idx]
      if(!row)return
      const pause=p.installed&&p.enabled?state.paused?.[p.name]:null
      const dotState=p.ready&&!pause?'ready':(p.installed&&p.enabled?'warn':'off')
      row.classList.add('ai-card')
      row.dataset.provider=p.name
      row.dataset.state=dotState

      const mainLabel=row.querySelector('label')
      if(mainLabel&&!mainLabel.querySelector('.ai-dot')){
        const dot=document.createElement('span')
        dot.className='ai-dot'
        dot.dataset.state=dotState
        dot.setAttribute('aria-hidden','true')
        mainLabel.prepend(dot)
      }

      // Move per-AI percentage reserve selects out of AI 연결 into Advanced
      const reserveLabels=[...row.querySelectorAll('label')].filter(l=>l.querySelector('select'))
      if(reserveLabels.length&&reserveAdv){
        const group=node(reserveAdv,'div','','reserve-adv-row')
        const title=node(group,'strong',p.name)
        title.translate=false
        for(const lbl of reserveLabels)group.append(lbl)
        movedReserveCount++
      }

      // Add 연결하기 button when login/install/connection is needed
      // An AI that is off or out of quota is signed in already.
      const needsConnect=!p.ready&&!['사용 안 함','한도 소진'].includes(p.status)||pause?.reason==='인증 필요'
      row.classList.toggle('needs-connect',needsConnect)
      const test=[...row.children].find(c=>c.tagName==='BUTTON')
      if(test&&!needsConnect&&tests){
        test.textContent=p.name+' · '+(en?'Test connection':'연결 검사')
        tests.append(test)
      }
      const codeEl=[...row.children].find(c=>c.tagName==='CODE')
      if(needsConnect&&!row.querySelector('.ai-connect-btn')){
        const info=CONNECT_COMMANDS[p.name]
        const cmdText=codeEl?.textContent||(info?(p.installed?info.installed:info.missing):'')
        const guide=document.createElement('div')
        guide.className='ai-connect-guide'
        guide.hidden=!openGuides.has(p.name)
        if(codeEl)guide.append(codeEl)
        else if(cmdText)node(guide,'code',cmdText)
        if(cmdText)node(guide,'small',en?'Run this in a terminal, then click Refresh.':'터미널에서 실행한 뒤 다시 확인을 누르세요.')
        if(test)guide.append(test)
        const connectBtn=node(row,'button',en?'Connect':'연결하기','ai-connect-btn')
        connectBtn.type='button'
        connectBtn.setAttribute('aria-expanded',String(!guide.hidden))
        row.classList.toggle('is-open',!guide.hidden)
        connectBtn.onclick=()=>{
          const open=guide.hidden
          guide.hidden=!open
          connectBtn.setAttribute('aria-expanded',String(open))
          // The toggle takes no part until the guide is open.
          row.classList.toggle('is-open',open)
          open?openGuides.add(p.name):openGuides.delete(p.name)
        }
        if(guide.childElementCount)row.append(guide)
      }
    })
  }
  if(tests)tests.hidden=!tests.childElementCount
  if(reserveAdv){
    if(movedReserveCount){
      const heading=document.createElement('h3')
      heading.textContent=en?'Quota reserve by AI (%)':'AI별 보존 한도 세부 설정'
      reserveAdv.prepend(heading)
      reserveAdv.hidden=false
    }else reserveAdv.hidden=true
  }
}
function enhanceSettings(state,post,refresh){
  const en=document.documentElement.lang==='en'
  const running=Array.isArray(state.jobs)&&state.jobs.some(j=>j.status==='실행 중')
  const isOwnerDevice=state.device?.role==='owner'

  // 1. Five settings groups navigation (side list on desktop, list on phones)
  const nav=$('#prefsNav')
  const groups={
    ai:$('#prefsGroupAi'),
    work:$('#prefsGroupWork'),
    phone:$('#prefsGroupPhone'),
    display:$('#prefsGroupDisplay'),
    advanced:$('#prefsGroupAdvanced')
  }
  if(groups.work)groups.work.hidden=!!state.remote&&!isOwnerDevice
  if(groups.phone)groups.phone.hidden=!!state.remote||isOwnerDevice
  if(nav){
    const buttons=[...nav.querySelectorAll('[data-prefs-group]')]
    let firstVisible=null, hasCurrent=false
    for(const b of buttons){
      const key=b.dataset.prefsGroup, target=groups[key]
      b.hidden=!target||target.hidden
      if(!b.hidden&&!firstVisible)firstVisible=b
      if(!b.hidden&&b.getAttribute('aria-current')==='true')hasCurrent=true
      b.onclick=()=>{
        for(const other of buttons)other.setAttribute('aria-current',String(other===b))
        if(key==='advanced'&&$('#advancedSettings'))$('#advancedSettings').open=true
        const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
        target?.scrollIntoView?.({behavior:reduced?'auto':'smooth',block:'start'})
      }
    }
    if(!hasCurrent&&firstVisible){
      for(const b of buttons)b.setAttribute('aria-current',String(b===firstVisible))
    }
  }

  // Ensure remote access shortcut buttons also open parent #advancedSettings when needed
  for(const link of document.querySelectorAll('#remoteChoices [data-access]')){
    link.onclick=()=>{
      const target=$('#'+link.dataset.access)
      if(!target)return
      const parentDetails=target.parentElement?.closest('details')
      if(parentDetails)parentDetails.open=true
      if(target.tagName==='DETAILS')target.open=true
      target.querySelector('summary')?.focus()
      target.scrollIntoView?.({block:'start'})
    }
  }

  // 2. AI 연결 cards. A refused change redraws the list alone, so its cards are dressed again.
  connectionCards(state)
  const cards=$('#connections')
  if(cards&&watchedCards!==cards){
    watchedCards=cards
    new window.MutationObserver(()=>connectionCards(stationState)).observe(cards,{childList:true})
  }

  // 3. 작업 방식: reserve shown only as on/off (keeps agreed reserve formula in routing.js untouched)
  const reservePanel=$('#workReservePanel'), reserveToggle=$('#reserveToggle')
  const reserveLabel=$('#reserveToggleLabel'), reserveStatus=$('#reserveToggleStatus')
  if(reservePanel&&reserveToggle){
    const providers=Array.isArray(state.providers)?state.providers:[]
    const showReserve=!state.remote&&!isOwnerDevice&&providers.length>0
    reservePanel.hidden=!showReserve
    if(showReserve){
      for(const p of providers){
        const val=Number(state.reserve?.[p.name]??0)
        if(val>0)rememberedReserves.set(p.name,val)
      }
      const isOn=providers.some(p=>Number(state.reserve?.[p.name]??0)>0)
      reserveToggle.checked=isOn
      reserveToggle.disabled=running||savingReserve
      if(reserveLabel)reserveLabel.textContent=en?(isOn?'On':'Off'):(isOn?'켜짐':'꺼짐')
      reserveToggle.onchange=async()=>{
        if(savingReserve)return
        savingReserve=true
        const nextOn=reserveToggle.checked
        reserveToggle.disabled=true
        if(reserveLabel)reserveLabel.textContent=en?(nextOn?'On':'Off'):(nextOn?'켜짐':'꺼짐')
        if(reserveStatus)reserveStatus.textContent=en?'Saving…':'저장 중…'
        try{
          const enabled=providers.filter(p=>p.installed&&p.enabled)
          const targets=enabled.length?enabled:providers
          let ok=true
          if(nextOn){
            for(const p of targets){
              const current=Number(state.reserve?.[p.name]??0)
              if(current>0)continue
              const pct=rememberedReserves.get(p.name)||20
              if(!await post('/providers',{action:'reserve',name:p.name,percent:pct})){ok=false;break}
            }
          }else{
            for(const p of providers){
              const current=Number(state.reserve?.[p.name]??0)
              if(current<=0)continue
              rememberedReserves.set(p.name,current)
              if(!await post('/providers',{action:'reserve',name:p.name,percent:0})){ok=false;break}
            }
          }
          if(reserveStatus)reserveStatus.textContent=ok?(en?'Applied':'적용됨'):(en?'Check settings.':'설정을 확인해 주세요.')
          await refresh()
        }finally{
          savingReserve=false
          reserveToggle.disabled=running
        }
      }
    }
  }
}
export function mountStation(state,post,refresh){
  setupPeers(state,refresh)
  window.dispatchEvent(new window.Event('anthias:peer-update'))
  team(state,refresh)
  delivery(state)
  trend(state)
  enhanceSettings(state,post,refresh)
  if(state.device?.role==='owner'){
    for(const s of ['#providers','#providerMore','#routingAdvanced','#settingsBackup','#creationSettings','#slackPanel','#access','#addRepo','#tunnelPanel','#workReservePanel'])if($(s))$(s).hidden=true
  }
  const approvals=$('#approvalBox')
  approvals.replaceChildren()
  const pending=state.jobs.filter(j=>j.status==='승인 대기')
  approvals.hidden=!!state.remote||!pending.length
  if(!approvals.hidden){
    const list=node(approvals,'details')
    node(list,'summary',tr('승인 요청함 · '+pending.length))
    for(const j of pending){
      const row=node(list,'div','','manage-row')
      node(row,'strong',(j.requestedBy||tr('외부 요청'))+' · '+j.prompt)
      const note=node(row,'p',approvalImpact({compact:true}),'detail-note')
      note.id='approval-impact-'+j.id
      const approve=button(row,tr('승인 및 실행'),()=>post('/decision',{id:j.id,action:'approve'}))
      approve.setAttribute('aria-describedby',note.id)
      button(row,tr('거절'),()=>post('/decision',{id:j.id,action:'reject'}))
    }
  }
}

// Only exchange drafts and task status after both windows confirm the peer.
// No keys, attachments, project paths or results cross this channel.
const peers=new Map()
let listening=false, stationState,stationRefresh
function connectPeer(pc){
  const url=new URL(pc.origin)
  if(url.origin!==pc.origin||url.protocol!=='https:'||url.origin===location.origin)return
  const en=document.documentElement.lang==='en'
  if(!confirm(en?'Once '+pc.name+' ('+pc.origin+') approves the connection, you can send task drafts to it. Do you trust this computer?':pc.name+' ('+pc.origin+')에서 연결을 승인하면 작업 초안을 전달할 수 있습니다. 신뢰하는 PC인가요?'))return
  const popup=window.open(pc.origin+'/#handoff','_blank')
  if(!popup)return window.alert(tr('새 창 열기를 허용해 주세요.'))
  const peer={popup,name:pc.name}
  peers.set(pc.origin,peer)
  let tries=0
  const interval=setInterval(()=>{
    if(peer.ready||popup.closed||++tries>120){clearInterval(interval);return}
    popup.postMessage({type:'anthias-connect'},pc.origin)
  },1000)
}
function peerUI(){
  const root=$('#peerTasks')
  if(!root)return
  root.replaceChildren()
  if(stationState.remote)return
  const en=document.documentElement.lang==='en'
  const ready=[...peers].filter(([,p])=>p.ready&&!p.popup.closed)
  if(ready.length)button(root,'독립 작업 자동 분담',()=>{
    const box=dialog('연결된 PC에 작업 나누기')
    node(box,'p','한 줄에 하나의 독립 작업을 입력하세요. 대기 작업이 적은 PC부터 배정합니다. 각 대상 PC에서 승인해야 합니다.')
    const field=node(box,'textarea')
    const preview=node(box,'div')
    button(box,'배정 미리보기',()=>{
      const lines=field.value.split('\n').map(s=>s.trim()).filter(Boolean)
      if(!lines.length||lines.length>ready.length||lines.some(s=>s.length>4000))throw Error('연결된 PC 한 대당 한 작업까지 입력하세요.')
      preview.replaceChildren()
      const picks=distribute(ready,lines)
      for(const {p,text,project} of picks)node(preview,'p',p.name+' · '+project+' ← '+text)
      button(preview,'표시된 요청 전달',()=>{
        if(picks.some(({origin,p,project})=>peers.get(origin)!==p||p.popup.closed||p.project!==project))throw Error('PC 상태가 변경됐습니다. 다시 배정하세요.')
        for(const {p,origin,text,project} of picks)p.popup.postMessage({type:'anthias-task',project,text},origin)
        box.close()
      })
    })
  })
  for(const [origin,p] of peers){
    if(p.popup.closed||!p.ready)continue
    const row=node(root,'div','','manage-row')
    node(row,'strong',p.name+' · '+p.project)
    node(row,'small',tr(p.status||'연결됨')+' · '+(en?'Running and waiting: '+(p.load||0):'진행 및 대기 '+(p.load||0)+'건'))
    button(row,'작업 보내기',()=>{
      const box=dialog(p.name+' · '+p.project)
      const draft=node(box,'textarea')
      draft.maxLength=4000;draft.placeholder='이 PC에서 처리할 독립 작업을 입력하세요'
      node(box,'p',en?'Only this text is sent to '+origin+'. It runs after confirmation on that computer.':origin+'에 이 요청문만 전달합니다. 대상 PC에서 확인 후 실행됩니다.')
      button(box,'요청 전달',()=>{
        if(!draft.value.trim())return
        p.popup.postMessage({type:'anthias-task',text:draft.value.trim(),project:p.project},origin)
        box.close()
      })
    })
    button(row,'연결 종료',()=>{
      p.popup.postMessage({type:'anthias-close'},origin)
      peers.delete(origin);peerUI()
    })
  }
}
function setupPeers(state,refresh){
  stationState=state;stationRefresh=refresh
  if(!state.remote){
    for(const row of document.querySelectorAll('#pcList .pc-row')){
      const link=row.querySelector('a')
      if(!link||link.origin===window.location.origin||row.querySelector('.pc-connect'))continue
      const b=button(row,'작업 연결',()=>connectPeer({name:link.firstChild.textContent,origin:link.origin}))
      b.classList.add('pc-connect')
    }
  }
  peerUI()
  if(listening)return
  listening=true
  let source=null,asked=false,task=null
  function update(){
    if(!source||source.win.closed||stationState.remote||$('#room').hidden)return
    if(source.projectId!==stationState.projectId){
      source.win.postMessage({type:'anthias-disconnect'},source.origin)
      source=null;return
    }
    const job=stationState.jobs.find(j=>j.id===task)
    source.win.postMessage({type:'anthias-status',project:stationState.project,load:stationState.jobs.filter(j=>['실행 중','대기열'].includes(j.status)).length,status:job?statusLabel(job):'연결됨'},source.origin)
  }
  window.addEventListener('message',async e=>{
    if(!stationState||stationState.remote||$('#room').hidden||!e.data||!e.source)return
    const peer=peers.get(e.origin)
    if(e.data.type==='anthias-disconnect'&&peer?.popup===e.source){peers.delete(e.origin);peerUI();return}
    if(e.data.type==='anthias-status'&&peer&&peer.popup===e.source){
      peer.ready=true
      peer.load=Number.isSafeInteger(e.data.load)&&e.data.load>=0?e.data.load:0
      peer.project=String(e.data.project).slice(0,80)
      peer.status=String(e.data.status).slice(0,50)
      peerUI();return
    }
    if(e.data.type==='anthias-connect'&&!asked&&location.hash==='#handoff'&&window.opener===e.source&&/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1):)/.test(e.origin)){
      asked=true
      if(!confirm(document.documentElement.lang==='en'?'Share this project’s name, the number of waiting tasks and the status of received tasks with '+e.origin+', and accept its requests?':e.origin+'에 현재 프로젝트 이름, 대기 건수와 배정 작업 상태를 공유하고 요청을 받을까요?'))return
      source={win:e.source,origin:e.origin,projectId:stationState.projectId}
      update();return
    }
    if(!source||source.win!==e.source||source.origin!==e.origin)return
    if(e.data.type==='anthias-close'){source=null;return}
    const text=e.data.text
    if(e.data.type!=='anthias-task'||typeof text!=='string'||!text.trim()||text.length>4000||e.data.project!==stationState.project)return
    const box=dialog(tr('다른 PC의 요청')+' · '+stationState.project)
    const projectId=stationState.projectId
    node(box,'p',e.origin)
    node(box,'pre',text)
    button(box,'자동 배정으로 대기열에 추가',async()=>{
      if(!source||source.win!==e.source||source.origin!==e.origin||projectId!==stationState.projectId)throw Error('대상 프로젝트가 바뀌었습니다.')
      const result=await api('/jobs',{prompt:text,mode:'Auto',session:tr('PC 분담')+' · '+Date.now(),queue:true,projectId})
      task=result.id;box.close();await stationRefresh();update()
    })
  })
  window.addEventListener('anthias:peer-update',update)
  window.addEventListener('focus',peerUI)
  window.addEventListener('anthias:pcs-change',()=>setupPeers(stationState,stationRefresh))
}

function review(row,state,id){
  button(row,id?tr('작업 폴더 화면 검토'):'화면 검토',()=>{
    const box=dialog('실행 중인 미리보기')
    node(box,'p','프로젝트에서 미리보기 서버를 시작한 뒤 캡처하세요. 화면을 누르면 수정 지점의 좌표가 입력됩니다.')
    const bar=node(box,'div','','manage-row')
    if(id){
      const status=node(box,'p','작업 폴더에 npm dev 스크립트와 필요한 패키지가 있어야 합니다.')
      button(bar,'미리보기 시작',async()=>{
        if(!confirm(tr('변경된 작업 폴더에서 npm run dev를 실행합니다. 코드를 신뢰하고 실행할까요?')))return
        await api('/capture',{id,projectId:state.projectId,action:'preview.start'})
        status.textContent='시작 요청 완료 · 서버가 준비되면 화면을 선택하세요. 검토 후 중지하세요.'
      })
      button(bar,'중지',async()=>{
        await api('/capture',{id,projectId:state.projectId,action:'preview.stop'})
        status.textContent='미리보기 중지'
      })
    }
    liveScreen(bar,state.projectId,id)
    const gallery=node(box,'div')
    const feedback=node(box,'textarea')
    feedback.placeholder='수정할 내용을 입력하세요'
    for(const [device,text] of [['desktop','PC 화면'],['mobile','모바일 화면']]){
      const label=tr(text)
      button(bar,label,async()=>{
        const result=await api('/capture',{id,device,projectId:state.projectId})
        const shot=node(gallery,'figure')
        node(shot,'figcaption',label+' · '+new Date().toLocaleTimeString(english()?'en':'ko'))
        const img=node(shot,'img')
        img.src=result.image;img.alt=label
        img.onclick=e=>{
          const r=img.getBoundingClientRect()
          const x=Math.round(100*(e.clientX-r.left)/r.width),y=Math.round(100*(e.clientY-r.top)/r.height)
          feedback.value+=english()?label+' at '+x+'% across, '+y+'% down ':label+' 가로 '+x+'%, 세로 '+y+'% 지점 '
          feedback.focus()
        }
        if(result.logs){const logs=node(shot,'details');node(logs,'summary','서버 로그');node(logs,'pre',result.logs)}
      })
    }
    button(box,'수정 요청 초안으로 열기',()=>{
      if(!feedback.value.trim())return
      box.close()
      $('[data-screen=chat]').click()
      const ta=$('#compose textarea')
      ta.value+='\n'+feedback.value
      ta.dispatchEvent(new window.Event('input'));ta.focus()
      window.dispatchEvent(new window.Event('anthias:task-draft'))
    })
  })
}

export {node,button,select,input,dialog,api}
function liveScreen(bar,projectId,id){
  const size=select(bar,'화면 크기',[['mobile','모바일'],['tablet','태블릿'],['desktop','PC']])
  button(bar,'실시간 조작',async()=>{
    const options={projectId,id,device:size.value}
    const first=await api('/capture',{...options,action:'live'})
    const box=dialog('실시간 미리보기')
    box.classList.add('live-view')
    const control=node(box,'div','','manage-row')
    const status=node(box,'small','화면을 눌러 조작하세요. 같은 주소의 리소스만 표시됩니다.')
    const image=node(box,'img')
    image.alt=tr('개발 화면');image.src=first.image
    const logs=node(box,'details')
    node(logs,'summary','콘솔 오류와 서버 로그')
    const pre=node(logs,'pre',first.logs||'')
    let busy=false,timer,closed=false
    const request=(action,extra)=>api('/capture',{...options,action,screen:first.screen,...extra})
    async function send(action,extra){
      if(closed||busy)return
      clearTimeout(timer)
      busy=true
      try{
        const result=await request(action,extra)
        image.src=result.image;pre.textContent=result.logs||''
        status.textContent=tr('연결됨')+' · '+new Date().toLocaleTimeString(english()?'en':'ko')
        if(!closed)timer=setTimeout(()=>send('frame'),1100)
      }catch{status.textContent='세션이 종료되었습니다. 닫고 다시 연결하세요.'}
      finally{busy=false;if(closed)void request('close').catch(()=>{})}
    }
    image.onclick=e=>{
      const r=image.getBoundingClientRect()
      void send('tap',{x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height})
    }
    for(const [label,dy] of [['위로',-430],['아래로',430]])button(control,label,()=>send('scroll',{x:.5,y:.5,dy}))
    button(control,'새로고침',()=>send('reload'))
    const field=input(control,'선택한 칸에 입력','text')
    field.maxLength=500
    button(control,'입력',async()=>{if(field.value&&!busy){await send('insert',{text:field.value});field.value=''}})
    timer=setTimeout(()=>send('frame'),1100)
    box.addEventListener('close',()=>{
      closed=true;clearTimeout(timer)
      if(!busy)void request('close').catch(()=>{})
    })
  })
}

export function distribute(ready,lines){
  const pool=[...ready].sort((a,b)=>a[1].load-b[1].load)
  return lines.map((text,i)=>{
    const [origin,p]=pool[i]
    return {origin,p,project:p.project,text}
  })
}
