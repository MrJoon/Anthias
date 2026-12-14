import {renderMeters} from './dashboard.js'
import {renderReply} from './prose.js'
import {mountGraph} from './studio.js'
const $=q=>document.querySelector(q)
function add(parent,tag,cls,text){
  const n=document.createElement(tag)
  n.className=cls
  n.textContent=text||''
  parent.append(n)
  return n
}
export function compactTokens(n){
  if(n<1000)return String(n)
  const unit=n>=999500?1000000:1000
  const scaled=n/unit
  return String(Number(scaled.toFixed(scaled<10?1:0)))+(unit===1000?'k':'M')
}
export function usageLine(job){
  const totals=new Map()
  for(const {name,usage} of job.steps){
    if(!name||name==='Auto')continue
    if(!totals.has(name))totals.set(name,null)
    const n=usage?.input+usage?.output
    if(Number.isFinite(n))totals.set(name,(totals.get(name)||0)+n)
  }
  return [...totals].map(([name,count])=>{
    const delta=job.quotaUsed?.[name]
    const values=[delta>0?'≈'+delta+'%':'',count==null?'':compactTokens(count)].filter(Boolean)
    return [name,values.join(' · ')].filter(Boolean).join(' ')
  }).join('  /  ')
}
const labels={chat:'대화',dash:'대시보드',tools:'프로젝트',prefs:'설정',detail:'실행 상세'}
let data,screen='chat',thread,detail,asChat,scroll=0,renderKey
const session=j=>j.session||'기본'
function titleFor(name){
  if(!/^새 대화 · \d+$/.test(name))return name
  return data.jobs.findLast(j=>session(j)===name)?.prompt.slice(0,36)||'새 대화'
}
function filterThreads(){
  const query=$('#searchThread').value.trim().toLowerCase()
  const buttons=[...$('#threadList').children]
  const matching=new Set(data.jobs.filter(j=>j.prompt.toLowerCase().includes(query)).map(session))
  for(const b of buttons)b.hidden=!matching.has(b.dataset.name)&&!b.textContent.toLowerCase().includes(query)
  $('#noThreads').hidden=buttons.some(b=>!b.hidden)
}
function chooseTool(panel){
  if(panel.querySelector('.tool-tabs'))return
  const cards=[...panel.querySelectorAll('.dev-card')]
  if(!cards.length)return
  const tabs=document.createElement('div')
  tabs.className='tool-tabs'
  cards[0].parentNode.before(tabs)
  const activate=i=>cards.forEach((card,k)=>{
    card.hidden=i!==k
    tabs.children[k].setAttribute('aria-pressed',String(i===k))
  })
  cards.forEach((card,i)=>{
    const b=add(tabs,'button','light', ['편집','브랜치','Git · PR','미리보기'][i]||card.getAttribute('aria-label'))
    b.onclick=()=>activate(i)
  })
  activate(0)
}
const compact=()=>window.matchMedia?.('(max-width:760px)')?.matches
function drawer(open){
  if(open)options(false)
  $('header').inert=open
  $('#rail').inert=!open&&compact()
  $('#room').classList.toggle('drawer',open)
  $('#scrim').hidden=!open
  $('#surface').inert=open
  $('#menuToggle').setAttribute('aria-expanded',String(open))
  if(open)$('#dismissLibrary').focus({preventScroll:true})
}
function options(open){
  $('#quickOptions').hidden=!open
  $('#sheetShade').hidden=!open
  if(open){
    $('#quickOptions').scrollTop=0
    $('#quickOptions .option-title button')?.focus({preventScroll:true})
  }
  $('#optionsBtn').setAttribute('aria-expanded',String(open))
  $('#optionsBtn').textContent=open?'×':'+'
  $('#activeModel').setAttribute('aria-expanded',String(open))
}
function changeThread(name){
  const field=$('#session')
  if(name!==field.value){
    field.value=name
    field.dispatchEvent(new window.Event('change'))
  }
  thread=name
  renderKey=null
  show('chat')
}
function show(page,id){
  if(screen==='chat')scroll=$('#messages').scrollTop
  screen=page
  detail=id
  $('#room').dataset.page=page
  drawer(false)
  options(false)
  paint()
  if(page==='chat'&&renderKey)$('#messages').scrollTop=scroll
  $('#surface').scrollTop=0
}
function updateMode(){
  const chat=$('#cd-chat-submit')
  $('#dock').dataset.policy=!data.remote?'':!data.grant?'조회 전용':!(data.grant.direct||data.grant.remaining)?'승인 후 실행':'바로 실행'
  const allowed=!data.remote&&!!data.mainChat?.name&&data.available.includes(data.mainChat.name)
  if(!allowed)asChat=false
  else if(asChat==null)asChat=true
  $('#intentSwitch').hidden=!allowed
  $('#talkIntent').setAttribute('aria-pressed',String(asChat))
  $('#workIntent').setAttribute('aria-pressed',String(!asChat))
  const btn=asChat?chat:$('#startWork')
  if(chat)chat.hidden=!asChat
  $('#startWork').hidden=asChat
  const name=asChat?data.mainChat.name:$('#mode').selectedOptions[0]?.textContent
  $('#dock').classList.toggle('talking',asChat)
  btn.title=btn.getAttribute('aria-label')||btn.textContent
  $('#compose textarea').placeholder=asChat?'메시지':data.remote&&!(data.grant?.direct||data.grant?.remaining)?'작업 요청 · 승인 필요':$('#queue')?.checked?'예약할 작업':'작업 요청'
  $('#compose textarea').setAttribute('aria-label',asChat?'메시지':'작업 요청')
  btn.setAttribute('aria-label',asChat?'메시지 보내기':data.remote&&!(data.grant?.direct||data.grant?.remaining)?'승인 요청 보내기':$('#queue')?.checked?'작업 예약':'작업 시작')
  const label=asChat?name:data.remote&&!(data.grant?.direct||data.grant?.remaining)?'승인 요청':$('#queue')?.checked?'예약':name
  $('#activeModel').textContent=label
  $('#modelInfo').textContent=(asChat?'대화 · ':'작업 · ')+name+(data.remote?((data.grant?.direct||data.grant?.remaining)?' · 즉시 실행':' · 승인 후 실행'):'')
}
const expanded=new Set()
function when(time){
  if(!time)return ''
  const date=new Date(time)
  return date.toDateString()===new Date().toDateString()?date.toLocaleTimeString('ko',{hour:'numeric',minute:'2-digit'}):date.toLocaleDateString('ko',{month:'short',day:'numeric'})
}
function timeline(rows){
  const target=$('#messages')
  const key=JSON.stringify([thread,rows])
  if(renderKey===key)return
  const pin=!renderKey||target.scrollHeight-target.scrollTop-target.clientHeight<100
  const pos=target.scrollTop
  renderKey=key
  target.replaceChildren()
  if(!rows.length){
    const welcome=add(target,'div','welcome')
    welcome.append($('header b img').cloneNode(true))
    add(welcome,'h1','',data.remote&&!data.grant?'아직 대화가 없어요':'어디서 시작할까요?')
    if(!data.remote||data.grant){
      const prompts=add(welcome,'div','prompts')
      for(const [label,value] of [
        ['프로젝트 이해하기','프로젝트의 구조와 주요 실행 흐름을 설명해 줘.'],
        ['변경 검토하기','최근 커밋을 검토하고 놓친 테스트가 있는지 확인해 줘.'],
        ['작업 계획 세우기','다음 목표를 구현하기 위한 계획을 세워 줘. ']
      ]){
        const b=add(prompts,'button','light',label)
        b.onclick=()=>{
          const field=$('#compose textarea')
          field.value+=(field.value?'\n':'')+value
          field.dispatchEvent(new window.Event('input',{bubbles:true}))
          field.focus()
        }
      }
    }
  }
  for(const j of [...rows].reverse()){
    const pair=add(target,'div','exchange')
    const prompt=add(pair,'div','request')
    const q=add(prompt,'div','question',j.prompt)
    if(j.prompt.length>115||j.prompt.split('\n').length>4){
      const toggle=add(prompt,'button','light expand')
      const sync=()=>{
        const open=expanded.has(j.id)
        q.classList.toggle('excerpt',!open)
        toggle.textContent=open?'접기':'전체 보기'
        toggle.setAttribute('aria-expanded',String(open))
      }
      toggle.onclick=()=>{expanded.has(j.id)?expanded.delete(j.id):expanded.add(j.id);sync()}
      sync()
    }
    const reply=add(pair,'div','reply')
    const head=add(reply,'div','author')
    head.hidden=j.status==='완료'
    if(j.status!=='완료')add(head,'span','phase',j.status)
    const last=j.steps.findLast(s=>s.text&&s.role!=='계획'&&s.role!=='검토')||j.steps.findLast(s=>s.text)
    const running=j.steps.filter(s=>s.status==='실행 중').map(s=>s.name+' · '+s.role)
    const body=add(reply,'div','prose')
    if(running.length)body.textContent=running.join(' / ')+' 진행 중…'
    else {
      const lanes=j.steps.filter(s=>s.role==='개발'&&s.status==='완료'&&s.text)
        .filter(s=>s.lane||s.task||j.parts?.length>1||j.plan?.length>1)
      if(lanes.length>1){
        for(const step of lanes){
          add(body,'h3','',step.taskTitle||step.name)
          renderReply(body,step.text)
        }
      }else renderReply(body,last?.text||j.note||j.status)
    }
    const meta=add(reply,'div','footnote')
    const line=usageLine(j)
    if(line)for(const item of line.split('  /  '))add(meta,'span','usageItem',item)
    const button=add(meta,'button','light openDetails',j.status==='승인 대기'?(data.remote?'승인 대기':'승인 검토'):'상세')
    button.onclick=()=>show('detail',j.id)
    if(!running.length&&last?.text&&navigator.clipboard?.writeText){
      const copy=add(meta,'button','light copyReply','복사')
      copy.setAttribute('aria-label','답변 복사')
      copy.onclick=async()=>{
        try{await navigator.clipboard.writeText(body.innerText);copy.textContent='복사됨';copy.classList.add('copied')}
        catch{copy.textContent='복사 실패';copy.classList.add('copied')}
        setTimeout(()=>{copy.classList.remove('copied');copy.textContent='복사'},1600)
      }
    }
  }
  target.scrollTop=pin?target.scrollHeight:pos
  scroll=target.scrollTop
}
function paint(){
  const selected=data.jobs.find(j=>j.id===detail)
  if(screen==='detail'&&!selected)screen='chat'
  for(const page of Object.keys(labels))$('#'+page+'Page').hidden=screen!==page
  for(const b of document.querySelectorAll('[data-screen]')){
    b.setAttribute('aria-current',String(b.dataset.screen===(screen==='detail'?'chat':screen)))
  }
  $('#pageName').textContent=screen==='chat'?(thread==='기본'?'대화':titleFor(thread)):labels[screen]
  const rows=data.jobs.filter(j=>session(j)===thread).sort((a,b)=>b.date-a.date)
  const list=$('#threadList')
  list.replaceChildren()
  for(const name of new Set([thread,...data.jobs.map(session)])){
    const recent=data.jobs.find(j=>session(j)===name)
    const b=add(list,'button','light thread')
    add(b,'strong','threadName',titleFor(name))
    if(recent)add(b,'time','threadTime',when(recent.date))
    b.dataset.name=name
    b.setAttribute('aria-current',String(thread===name&&screen==='chat'))
    if(recent){
      const excerpt=recent.steps.findLast(s=>s.text&&s.role!=='계획')?.text||recent.prompt
      add(b,'span','',excerpt.replace(/[*#`>]/g,'').trim())
    }
    const waiting=data.jobs.filter(j=>session(j)===name&&j.status==='승인 대기').length
    if(waiting)add(b,'small','waiting','승인 대기 '+waiting+'건')
    b.onclick=()=>changeThread(name)
  }
  filterThreads()
  $('#permissions').hidden=$('#permissionTitle').hidden=!data.remote
  $('#modelSection').hidden=$('#externalSection').hidden=!!data.remote
  if(screen==='chat')timeline(rows)
  if(screen==='dash')renderMeters($('#meters'),data)
  if(screen==='detail'||screen==='dash'){
    const graph=$('#studio-collab')
    const parent=selected?$('#jobGraph'):$('#dashPage')
    if(graph.parentElement!==parent)parent.append(graph)
    mountGraph(data,selected)
    if(selected){
      const i=data.jobs.indexOf(selected)
      Array.from($('#jobs').children).forEach((card,k)=>card.hidden=i!==k)
      const card=$('#jobs').children[i]
      if(card&&selected.quality&&!card.querySelector('.verdict'))add(card,'p','verdict',selected.quality.summary)
      if(card&&selected.quotaUsed&&Object.keys(selected.quotaUsed).length&&!card.querySelector('.quota-note'))
        add(card,'p','quota-note','%는 실행 전후 5시간 잔여율 차이입니다. 같은 계정의 다른 활동도 포함될 수 있습니다.')
    }
  }
  updateMode()
}
function wizard(dialog,dismiss){
  const tools={
    Codex:['codex login','https://developers.openai.com/codex/cli/'],
    Gemini:['agy login','https://antigravity.google/docs/cli/getting-started/'],
    Claude:['claude auth login','https://code.claude.com/docs/en/overview'],
    Grok:['grok --help','https://docs.x.ai/']
  }
  let page=0, busy=false, jobId
  const title=['설치와 계정 연결','프로젝트 선택','첫 작업','작업 결과']
  function button(text,fn,primary=false){
    const b=add(dialog,'button',primary?'primary':'light',text)
    b.type='button'
    b.onclick=()=>{if(!busy)fn()}
    return b
  }
  async function send(path,payload,next){
    if(busy)return
    busy=true
    const message=dialog.querySelector('[role=status]')
    message.textContent='확인 중…'
    try{
      const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
      if(!r.ok)throw Error(r.status===409?'작업이 끝나거나 프로젝트가 갱신된 뒤 다시 시도하세요.':path==='/project'?'커밋이 있는 Git 저장소의 최상위 경로를 확인하세요.':'설치 및 로그인 상태를 확인하세요.')
      const result=await r.json()
      if(!dialog.open||dialog.wizard!==render)return
      if(path==='/jobs')jobId=result.id
      else {
        const response=await fetch('/state',{cache:'no-store'})
        if(!response.ok)throw Error('상태를 다시 확인하세요.')
        const state=await response.json()
        if(!dialog.open||dialog.wizard!==render)return
        mountConversation(state)
      }
      render(next)
    }catch(err){message.textContent=err.message}
    finally{busy=false}
  }
  function render(index=page){
    page=index
    dialog.replaceChildren()
    add(dialog,'small','','Anthias 시작하기 · '+(page+1)+' / 4')
    add(dialog,'h2','',title[page]).id='introTitle'
    if(page===0){
      add(dialog,'p','','도구 하나만 연결해도 됩니다. 설치 후 터미널에서 로그인하고 다시 확인하세요.')
      const list=add(dialog,'ul','')
      for(const p of data.providers){
        const row=add(list,'li','',p.name)
        add(row,'span',p.ready?'ready':'',p.status)
        if(!p.ready&&tools[p.name]){
          const [cmd,url]=tools[p.name]
          const detail=add(row,'details','')
          add(detail,'summary','','연결 방법')
          const a=add(detail,'a','','공식 안내 ↗')
          a.href=url
          a.target='_blank'
          a.rel='noopener noreferrer'
          add(detail,'code','',cmd)
          if(p.installed&&(!p.enabled||p.canTest)){
            const b=add(detail,'button','light',!p.enabled?'사용 켜기':'연결 검사 (토큰 사용)')
            b.onclick=()=>send('/providers',{action:p.enabled?'test':'toggle',name:p.name,enabled:true},0)
          }
        }
      }
      button('연결 설정 열기 ›',()=>{
        dismiss()
        show('prefs')
        $('#providers').open=true
        $('#providers summary').focus()
        $('#providers').scrollIntoView?.({block:'start'})
      })
      button('다시 확인',()=>send('/providers',{action:'refresh'},0))
      button('프로젝트 선택',()=>render(1),true).disabled=!data.available.length
    }else if(page===1){
      add(dialog,'p','','마지막 커밋으로 작업 복사본을 만듭니다. 프로젝트를 전환하면 기존 외부 연결은 만료됩니다.')
      const pick=add(dialog,'select','')
      pick.setAttribute('aria-label','작업할 프로젝트')
      for(const p of data.projects||[])pick.add(new Option(p.name+' · '+p.root,p.id))
      if(!pick.length)pick.add(new Option(data.project,data.projectId))
      pick.value=data.projectId
      const path=add(dialog,'input','')
      path.placeholder='또는 새 Git 저장소의 절대 경로'
      path.setAttribute('aria-label',path.placeholder)
      button('첫 작업 준비',()=>{
        if(!path.value.trim()&&pick.value===data.projectId)return render(2)
        if(window.confirm('프로젝트를 전환하고 기존 외부 연결을 종료할까요?'))
          send('/project',path.value.trim()?{path:path.value.trim()}:{id:pick.value},2)
      },true)
    }else if(page===2){
      const prompt='프로젝트의 구조와 주요 실행 흐름을 설명해 줘.'
      add(dialog,'p','',data.project+' · 자동 선택 · 낮은 추론 강도')
      add(dialog,'blockquote','',prompt)
      add(dialog,'p','','실행하면 선택된 제공자에게 요청과 프로젝트 정보가 전달되며 토큰이 사용됩니다.')
      button('첫 작업 실행',()=>send('/jobs',{projectId:data.projectId,mode:'Auto',effort:'low',session:'시작하기',prompt},3),true)
    }else{
      const job=data.jobs.find(j=>j.id===jobId)
      const finished=job?.status==='완료'
      const running=!job||job.status==='실행 중'
      add(dialog,'p','',finished?'첫 작업을 완료했어요.':running?'답변을 준비하고 있어요.':job.status+' · 실행 상세에서 원인을 확인하세요.')
      if(job)button(finished?'답변 보기':'실행 상세',()=>{dismiss();if(finished)changeThread(job.session);else show('detail',job.id)},true)
      if(!running&&!finished)button('연결 확인',()=>render(0))
    }
    add(dialog,'p','').setAttribute('role','status')
    if(page===1||page===2)button('이전',()=>render(page-1))
    const close=add(dialog,'button','light','닫기')
    close.onclick=dismiss
    dialog.scrollTop=0
  }
  dialog.wizard=render
  dialog.refreshGuide=()=>{if(page===3&&!busy)render()}
  render()
}
function setupIntro(){
  const key='anthias.intro.v1'
  const dialog=add(document.body,'dialog','')
  dialog.id='intro'
  dialog.setAttribute('aria-labelledby','introTitle')
  const reopen=add($('#prefsPage'),'button','light','시작 가이드 다시 보기')
  $('#prefsPage h1').after(reopen)
  const remember=()=>{try{window.localStorage.setItem(key,'done')}catch{}}
  dialog.oncancel=remember
  function open(){
    dialog.replaceChildren()
    const dismiss=()=>{remember();dialog.close()}
    const action=(label,fn,cls='light')=>{
      const btn=add(dialog,'button',cls,label)
      btn.onclick=()=>{dismiss();fn?.()}
    }
    add(dialog,'h2','','Anthias 시작하기').id='introTitle'
    if(data.remote){
      add(dialog,'p','','외부 접속에서는 대화 목록에서 작업을 선택하고 상세 보기로 결과를 확인하세요.')
      add(dialog,'p','',!data.grant?'현재는 조회만 가능합니다.':data.grant.direct?'이 연결은 만료까지 별도 승인 없이 실행됩니다.':data.grant.remaining?'사전 승인 횟수가 남아 있으면 요청이 즉시 실행됩니다.':'보낸 요청은 서버에서 승인한 뒤 실행됩니다.')
      add(dialog,'p','','에이전트 연결과 프로젝트 변경은 서버를 실행한 컴퓨터에서 관리합니다.')
      action('대화 보기',()=>show('chat'),'primary')
    }else{
      wizard(dialog,dismiss)
    }
    if(data.remote)action('닫기')
    dialog.showModal()
  }
  reopen.onclick=open
  let seen=false
  try{seen=window.localStorage.getItem(key)==='done'}catch{}
  if(!seen&&dialog.showModal)open()
}
function setup(){
  const viewport=window.visualViewport
  if(viewport){
    const sync=()=>{
      if(viewport.scale!==1)return
      const messages=$('#messages')
      const pinned=screen==='chat' && messages.scrollHeight-messages.clientHeight-messages.scrollTop<48
      const style=document.documentElement.style
      style.setProperty('--view-h',viewport.height+'px')
      style.setProperty('--view-y',viewport.offsetTop+'px')
      if(pinned)messages.scrollTop=messages.scrollHeight
    }
    viewport.addEventListener('resize',sync)
    viewport.addEventListener('scroll',sync)
    sync()
  }
  const ta=$('#compose textarea')
  $('#compose').addEventListener('submit',event=>{
    if(asChat&&!$('#cd-chat-submit').hidden&&$('#chatIntent').value!=='yes'){
      event.preventDefault()
      event.stopImmediatePropagation()
      $('#cd-chat-submit').click()
    }
  },true)
  $('#menuToggle').onclick=()=>drawer(!$('#room').classList.contains('drawer'))
  $('#scrim').onclick=$('#dismissLibrary').onclick=()=>drawer(false)
  $('#rail').inert=!!compact()
  $('#sheetShade').onclick=()=>options(false)
  $('#activeModel').onclick=()=>options(true)
  for(const b of document.querySelectorAll('[data-screen]'))b.onclick=()=>show(b.dataset.screen)
  $('#searchThread').oninput=filterThreads
  $('#searchThread').onkeydown=e=>{
    if(e.key==='Enter')$('#threadList button:not([hidden])')?.click()
  }
  window.matchMedia?.('(max-width:760px)')?.addEventListener?.('change',()=>drawer(false))
  document.addEventListener('pointerdown',e=>{
    if(!$('#quickOptions').hidden&&!e.target.closest('#quickOptions,#optionsBtn,#activeModel,#sheetShade'))options(false)
  })
  $('#fresh').onclick=()=>{
    $('#searchThread').value=''
    changeThread('새 대화 · '+Date.now())
    ta.focus()
  }
  $('#goBack').onclick=()=>show('chat')
  $('#optionsBtn').onclick=()=>options($('#quickOptions').hidden)
  $('#talkIntent').onclick=()=>{asChat=true;updateMode();ta.focus()}
  $('#workIntent').onclick=()=>{asChat=false;updateMode();ta.focus()}
  $('#mode').addEventListener('change',updateMode)
  $('#queue')?.addEventListener('change',updateMode)
  $('#session').addEventListener('change',()=>{thread=$('#session').value.trim()||'기본';renderKey=null;paint()})
  ta.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229&&!window.matchMedia?.('(pointer: coarse)').matches){
      e.preventDefault()
      if(ta.value.trim())$(asChat?'#cd-chat-submit':'#startWork').click()
    }
  })
  ta.addEventListener('input',()=>{ta.style.height='auto';ta.style.height=Math.min(160,ta.scrollHeight)+'px'})
  $('#compose').addEventListener('anthias:submitted',()=>{renderKey=null;ta.style.height='';options(false)})
  document.addEventListener('keydown',e=>{
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!$('dialog[open]')&&!$('#room').hidden){
      e.preventDefault()
      if(window.matchMedia?.('(max-width:760px)').matches)drawer(true)
      $('#searchThread').focus()
    }
    if(e.key==='Tab'&&!$('#quickOptions').hidden){
      const items=[...$('#quickOptions').querySelectorAll('button,input,select,summary')].filter(n=>!n.disabled&&n.getClientRects().length)
      if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1)?.focus()}
      else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0]?.focus()}
    }
    if(e.key==='Escape'&&!$('dialog[open]')){
      if(!$('#quickOptions').hidden){options(false);$('#optionsBtn').focus()}
      else if(!$('#scrim').hidden)drawer(false)
      else if(screen==='detail')show('chat')
      else options(false)
    }
  })
  const panel=$('#quickOptions')
  panel.append($('.x-compose-tools'))
  const box=add(panel,'div','work-options')
  for(const item of [...$('#compose').children]){
    if(item.matches('textarea,footer,input[type=hidden]'))continue
    for(const el of item.querySelectorAll('input,select'))el.setAttribute('form','compose')
    ;(item.matches('.session')?panel:box).append(item)
  }
  $("#compose").prepend(panel)
  const heading=add(panel,'div','option-title')
  let origin
  heading.addEventListener('pointerdown',e=>{
    if(!compact()||!e.isPrimary||e.target.closest('button'))return
    origin=e.clientY
    heading.setPointerCapture(e.pointerId)
  })
  heading.addEventListener('pointermove',e=>{
    if(origin!=null&&e.isPrimary)panel.style.translate='0 '+Math.max(0,e.clientY-origin)+'px'
  })
  const release=e=>{
    if(origin==null||!e.isPrimary)return
    panel.style.translate=''
    if(e.type==='pointerup'&&e.clientY-origin>=66)options(false)
    origin=null
  }
  heading.addEventListener('pointerup',release)
  heading.addEventListener('pointercancel',release)
  heading.addEventListener('lostpointercapture',release)
  add(heading,'strong','','첨부 및 옵션')
  const done=add(heading,'button','light','완료')
  done.type='button'
  done.onclick=()=>{options(false);ta.focus()}
  const info=add(panel,'p','model-info')
  info.id='modelInfo'
  panel.prepend(heading,info,$('#intentSwitch'))
  $('#newThread').onclick=()=>$('#fresh').click()
  mountGraph(data)
}
export function mountConversation(state){
  const switched=data?.projectId!==state.projectId||!$('#messages').children.length
  data=state
  $("#dock").classList.toggle("remote",state.remote)
  if(!$('#quickOptions').children.length)setup()
  if(switched){
    drawer(false)
    expanded.clear()
    asChat=undefined
    screen='chat'
    renderKey=null
    detail=null
    thread=session(state.jobs[0]||{})
    $('#session').value=thread
    if(thread!=='기본')$('#session').dispatchEvent(new window.Event('change'))
  }
  $('#menuToggle').hidden=false
  $('#quickOptions').querySelector('.session').hidden=true
  $('#newThread').hidden=$('#fresh').hidden=state.remote&&!state.grant
  $('[data-screen=tools]').hidden=state.remote
  if($('#devTools'))chooseTool($('#devTools'))
  if($('#devTools')&&$('#devTools').parentNode!==$('#toolsPage'))$('#toolsPage').append($('#devTools'))
  paint()
  if(!$('#intro'))setupIntro()
  else if($('#intro').open)$('#intro').refreshGuide?.()
}
