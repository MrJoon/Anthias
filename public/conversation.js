import {canContinue,choices,explainOnly,requestKind,smallTalk,takesOptions} from './planner.js'
import {statusLabel} from './allocation.js'
import {authorized} from './auth.js'
import {renderMeters} from './dashboard.js'
import {english,label as tr,translate} from './language.js'
import {afterRegister} from './manage.js'
import {renderReply} from './prose.js'
import {canSubmitJobs,copyButton,finalStep,hasReserveExclusion,isRerunBlocked,modeLabel,normalizeGuidance,peopleLine,renderActions,renderChecks,renderFailureGuidance,renderHeld,renderPeople,renderTalk,renderTracker,requestedFrom,resultActions,resultView,talkRefusal,unverifiedReason} from './detail.js'
import {renderScreens} from './screens.js'
import {canPreviewPatch,looksLikeScreenChange,renderPreviewCard} from './preview-patch.js'
import {mountGraph} from './studio.js'
import {commandAgent,localCommand,mountCommandMenu} from './commands.js'
import {attached} from './design-flow.js'
import {defaultSpec,normalizeMainChat,quotaInfo,bestAlternativeProvider,readRemoteDefaultLlm,writeRemoteDefaultLlm,notifyDefaultLlmChange,slotBlockReason,waitReasonText,isQueuedForRestart,exhaustedAgents,limitRefusal} from './conductor.js'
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
const labels={chat:'대화',dash:'현황',tools:'프로젝트',prefs:'설정',detail:'작업 상세'}
let selectView,onRerunHeld,onGuidanceAction,onStartTalk,onTalkControl,onExtendTalk,onResult
let data,screen='chat',thread,detail,asChat=false,previewFirst=false,taskDraft=false,scroll=0,renderKey,savingDefault=false,memoryKey='',savingMemory=false,attentionOnly=false,showClosed=false
const session=j=>j.session||'기본'
// Names of the chats of other tools that have no tab in Orca, while Orca has tabs of this project. A chat with a
// task of Anthias itself is never one of them.
function closedInOrca({jobs,orcaTabs}){
  const closed=new Set()
  if(!orcaTabs?.orca)return closed
  const open=new Set(orcaTabs.open)
  for(const j of jobs)if(j.linked&&!open.has(j.linked.chat))closed.add(session(j))
  for(const j of jobs)if(!j.linked||open.has(j.linked.chat))closed.delete(session(j))
  return closed
}
// The other chats that a message may refer to, latest first. The server applies the same rules when it starts.
const OTHER_CHATS=3,OTHER_LISTED=8,OTHER_LINKED_AGE=24*3600000
export function otherChatNames(state,current,now=Date.now()){
  const found=new Map(),closed=closedInOrca(state),hidden=new Set()
  for(const [name,entry] of Object.entries(state.sessionMemory||{}))
    if(entry.turnCount||entry.goal||entry.summary)found.set(name,entry.updatedAt||0)
  for(const j of state.jobs){
    const name=session(j),at=j.finished||j.date
    if(j.archived)hidden.add(name)
    if(j.linked&&(state.orcaTabs?.orca?state.orcaTabs.open.includes(j.linked.chat):now-at<=OTHER_LINKED_AGE))found.set(name,Math.max(found.get(name)||0,at))
  }
  return [...found].filter(([name])=>name!==current&&!hidden.has(name)&&!closed.has(name)).sort((a,b)=>b[1]-a[1]).slice(0,OTHER_LISTED).map(([name])=>name)
}
// For the next message only: 'auto' follows the setting.
let otherChoice={mode:'auto',names:[]}
export function otherChatsChoice(){
  const {mode,names}=otherChoice
  return mode==='off'?{otherChats:'off'}:mode==='pick'&&names.length?{otherChats:[...names]}:{}
}
function resetOtherChats(){
  otherChoice={mode:'auto',names:[]}
  paintOtherChats()
}
function paintOtherChats(){
  const select=$('#otherChats'),list=$('#otherChatList')
  if(!select||!data)return
  const {mode,names}=otherChoice,rows=mode==='pick'?otherChatNames(data,thread||'기본'):[]
  // A picked chat stays in sight when newer ones push it off the list.
  for(const name of names)if(!rows.includes(name))rows.push(name)
  select.value=mode
  list.hidden=mode!=='pick'||!rows.length
  const stamp=JSON.stringify([data.projectId,rows.map(name=>[name,titleFor(name)])])
  if(list.dataset.stamp!==stamp){
    list.dataset.stamp=stamp
    list.replaceChildren()
    for(const name of rows){
      const label=add(list,'label',''),box=add(label,'input','')
      box.type='checkbox'
      box.value=name
      const title=add(label,'span','',titleFor(name))
      title.translate=false
      title.title=title.textContent
      box.onchange=()=>{
        otherChoice.names=box.checked?[...otherChoice.names,name]:otherChoice.names.filter(other=>other!==name)
        paintOtherChats()
      }
    }
  }
  for(const box of list.querySelectorAll('input')){
    box.checked=names.includes(box.value)
    box.disabled=!box.checked&&names.length>=OTHER_CHATS
  }
  const note=mode==='pick'?rows.length?names.length?'':'최대 3개까지 고를 수 있습니다. 고르지 않으면 자동으로 정합니다.':'고를 수 있는 다른 대화가 없습니다.'
    :mode==='auto'&&data.otherChats===false?'설정에서 꺼 두어 다른 대화를 참고하지 않습니다.':''
  $('#otherChatsNote').textContent=tr(note)
  $('#otherChatsNote').hidden=!note
}
// What a state means in everyday words, shown next to its name. States left out already read plainly.
function plainStatus(kind,job,remote){
  if(kind==='approval')return tr(remote?'승인을 기다리고 있어요':'시작을 승인해 주세요')
  if(kind==='running')return tr(['Talk','Discuss'].includes(job.mode)?'AI들이 의논 중':'AI가 작업 중')
  if(kind==='failed')return tr('끝내지 못했어요')
  if(kind==='apply')return tr('확인할 차례예요')
  if(statusLabel(job)==='미검증')return unverifiedReason(job.validation)
  if(statusLabel(job)!=='보완 필요')return ''
  const left=job.quality?.evidence?.verdicts?.filter?.(v=>v?.status==='미충족').length
  return tr(left?`고칠 곳이 ${left}개 남았어요`:'고칠 곳이 남았어요')
}
export function threadState(threadJobs,limits,restart,remote=false){
  const list=Array.isArray(threadJobs)?threadJobs:[]
  const en=english()
  const recent=list[0]
  const approvals=list.filter(j=>j.status==='승인 대기')
  // A stopped continuation leaves the earlier result available to apply, and so does a finished Talk.
  const result=list.find(j=>!j.supersededBy&&(!j.continueFrom||j.status==='완료')&&!j.chat&&!j.synced&&
    j.mode!=='Discuss'&&!(j.mode==='Talk'&&j.status==='완료')&&!['승인 대기','대기열','실행 중','거절','취소됨'].includes(j.status))
  const open=result&&!result.applied&&!result.undone&&!result.archived&&!result.imported?result:null
  const flag=open&&['보완 필요','검토 필요','미검증'].find(s=>s===statusLabel(open))
  const hasFlag=Boolean(flag&&flag!=='미검증')
  const hasApply=Boolean(open?.status==='완료'&&open.changed===true)
  const hasFail=Boolean(recent&&!recent.imported&&['실패','검증 실패'].includes(recent.status))
  const attention=Boolean(approvals.length||hasFlag||hasApply||hasFail)
  if(approvals.length){
    return {kind:'approval',label:en?`${approvals.length} awaiting approval`:`승인 대기 ${approvals.length}건`,plain:plainStatus('approval',approvals[0],remote),attention}
  }
  const running=list.find(j=>j.status==='실행 중')
  if(running){
    const live=(running.steps||[]).filter(s=>s.status==='실행 중')
    const who=live.length>1
      ?live.map(s=>s.name).join(' + ')+(en?' · Parallel':' · 병렬')
      :live[0]?live[0].name+(live[0].role?' · '+tr(live[0].role):''):(en?'Preparing':'준비 중')
    return {kind:'running',label:(en?'Running · ':'실행 중 · ')+who,plain:plainStatus('running',running),attention}
  }
  const queued=list.findLast(j=>j.status==='대기열')
  if(queued){
    return {kind:'queued',label:(en?'Queued · ':'대기 · ')+waitReasonText(queued.waiting,limits,queued,restart),attention}
  }
  if(flag)return {kind:'warn',label:tr(flag),plain:plainStatus('warn',open),attention}
  if(hasFail){
    return {kind:'failed',label:tr(recent.status),plain:plainStatus('failed',recent),attention}
  }
  if(hasApply){
    return {kind:'apply',label:en?'Ready to apply':'반영 대기',plain:plainStatus('apply',open),attention}
  }
  return {kind:'idle',label:'',attention}
}
function titleFor(name){
  if(name==='기본')return tr(name)
  if(!/^새 대화 · \d+$/.test(name))return name
  return data.jobs.findLast(j=>session(j)===name)?.prompt.slice(0,36)||data.sessionMemory?.[name]?.goal?.slice(0,36)||tr('새 대화')
}
function filterThreads(){
  const query=$('#searchThread').value.trim().toLowerCase()
  const buttons=[...$('#threadList').querySelectorAll('.thread')]
  const matching=new Set(data.jobs.filter(j=>j.prompt.toLowerCase().includes(query)).map(session))
  for(const b of buttons){
    const matchAttention=!attentionOnly||b.dataset.attention==='yes'
    const matchQuery=!query||matching.has(b.dataset.name)||b.textContent.toLowerCase().includes(query)
    b.hidden=!matchAttention||!matchQuery
  }
  $('#noThreads').hidden=buttons.some(b=>!b.hidden)
}
// Opens every closed section around a node.
function reveal(node){
  for(let box=node.parentElement?.closest('details');box;box=box.parentElement?.closest('details'))box.open=true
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
// The project picker, search and chat management stay behind one button. Closing it shows the whole list again.
function listTools(open){
  $('#listTools').hidden=!open
  $('#listMore').setAttribute('aria-expanded',String(open))
  if(open)return
  $('#searchThread').value=''
  attentionOnly=false
  $('#attentionFilter').setAttribute('aria-pressed','false')
  filterThreads()
}
// Installed and signed in. Remote screens only learn which AIs can take work.
function connectedAIs(state){
  if(Array.isArray(state.providers)&&state.providers.length)return state.providers.filter(p=>p.ready&&p.enabled!==false).length
  return Array.isArray(state.available)?state.available.length:0
}
function paintHeader(){
  const n=connectedAIs(data),link=$('#headProject')
  $('#headAis').textContent=english()?n===0?'No AI connected':n===1?'1 AI connected':n+' AIs connected':n?`AI ${n}개 연결됨`:'연결된 AI 없음'
  link.textContent=data.project||''
  link.title=tr('다른 프로젝트로 바꾸기')
  $('#headInfo').hidden=!data.project
}
const compact=()=>window.matchMedia?.('(max-width:760px)')?.matches
function drawer(open){
  if(open)options(false)
  // The tabs stay usable next to the open list on a phone.
  for(const part of $('header>div').children)if(part.id!=='destinations')part.inert=open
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
  memoryKey=''
  show('chat')
  syncSessionMemory()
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
function activeDefaultLlm(){
  return data?.remote?readRemoteDefaultLlm():normalizeMainChat(data?.mainChat)
}
function syncSessionMemory(){
  const box=$('#sessionMemoryBox')
  if(!box||!data)return
  const canEdit=!data.remote||(!!data.grant&&!data.requestsBlocked)
  box.hidden=false
  if($('#sessionMemOpen'))$('#sessionMemOpen').hidden=!canEdit
  const key=thread||'기본'
  const entry=data.sessionMemory?.[key]||{goal:'',summary:'',decisions:[],openIssues:[],turnCount:0,updatedAt:0}
  const stamp=JSON.stringify([data.projectId,key,entry.updatedAt,entry.turnCount,entry.goal,entry.summary,entry.decisions,entry.openIssues])
  const badge=$('#sessionMemoryBadge')
  if(badge)badge.textContent=entry.turnCount?entry.turnCount+'턴 · 결정 '+(entry.decisions?.length||0):''
  const preview=$('#sessionMemoryPreview')
  if(preview)preview.textContent=entry.summary||entry.goal||'아직 기록된 세션 기억이 없습니다.'
  if(memoryKey===stamp||savingMemory)return
  const dlg=$('#sessionMemoryDialog')
  if(dlg?.open)return
  memoryKey=stamp
  if($('#sessionMemGoal'))$('#sessionMemGoal').value=entry.goal||''
  if($('#sessionMemSummary'))$('#sessionMemSummary').value=entry.summary||''
  if($('#sessionMemDecisions'))$('#sessionMemDecisions').value=(entry.decisions||[]).map(d=>typeof d==='string'?d:d.text).filter(Boolean).join('\n')
  if($('#sessionMemIssues'))$('#sessionMemIssues').value=(entry.openIssues||[]).map(d=>typeof d==='string'?d:d.text).filter(Boolean).join('\n')
}
function syncQuickDefault(statusMessage){
  const box=$('#quickDefaultLlm')
  if(!box||!data)return
  const current=activeDefaultLlm()
  const available=Array.isArray(data.available)?data.available:[]
  const currentName=current?.name||''
  const summaryEl=$('#quickDefaultSummary')
  if(summaryEl){
    summaryEl.textContent=currentName
      ?[currentName,...defaultSpec(current).map(tr)].join(' · ')
      :tr('자동 선택 사용 중')
  }
  const quotaEl=$('#quickDefaultQuota')
  const q=currentName?quotaInfo(data.quota,currentName):null
  const unavailable=Boolean(currentName&&!available.includes(currentName))
  if(quotaEl){
    if(!currentName){
      quotaEl.textContent=tr('자동 배정')
      quotaEl.classList.remove('is-low')
    }else if(unavailable){
      const status=data.providers?.find(p=>p.name===currentName)?.status||'사용 불가'
      quotaEl.textContent=tr(status)
      quotaEl.classList.add('is-low')
    }else if(q?.label){
      quotaEl.textContent=tr(q.low?q.label+' · 부족':q.label)
      quotaEl.classList.toggle('is-low',q.low)
    }else{
      quotaEl.textContent=''
      quotaEl.classList.remove('is-low')
    }
  }
  const alertBox=$('#quickDefaultAlert')
  const alertText=$('#quickDefaultAlertText')
  const switchBtn=$('#quickDefaultSwitch')
  if(alertBox&&alertText&&switchBtn){
    const alt=currentName?bestAlternativeProvider(data,currentName):null
    if(currentName&&(unavailable||q?.low)){
      const status=data.providers?.find(p=>p.name===currentName)?.status||'사용 불가'
      alertText.textContent=tr(unavailable
        ?currentName+' '+status
        :currentName+' 잔여 한도 부족 ('+q.label+')')
      switchBtn.hidden=!alt
      if(alt){
        switchBtn.textContent=tr(alt+'로 바로 전환')
        switchBtn.disabled=savingDefault
        switchBtn.onclick=()=>void saveQuickDefault({name:alt,model:'',effort:current?.effort||'auto'})
      }
      alertBox.hidden=false
    }else{
      alertBox.hidden=true
    }
  }
  const note=$('#quickDefaultNote')
  if(note){
    note.textContent=tr(statusMessage||(data.remote
      ?'기본 LLM은 설정에서 바꿀 수 있으며, 이 기기의 자동 작업에 반영됩니다.'
      :'기본 LLM은 설정에서 바꿀 수 있으며, 대화와 자동 작업 가중치에 반영됩니다.'))
  }
}
async function saveQuickDefault(next){
  if(!data||savingDefault)return
  const normalized=normalizeMainChat(next)
  if(data.remote){
    const saved=writeRemoteDefaultLlm(normalized)
    updateMode()
    syncQuickDefault(saved?'기본 LLM을 '+saved.name+'(으)로 변경했어요.':'기본 LLM을 자동 선택으로 바꿨어요.')
    return
  }
  savingDefault=true
  let feedback=''
  syncQuickDefault('저장 중…')
  try{
    const response=await authorized('/main-chat',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(normalized||{name:''})
    })
    if(!response.ok){
      feedback='기본 LLM을 변경하지 못했습니다. 사용 가능한 CLI를 확인해 주세요.'
      return
    }
    data.mainChat=normalized
    notifyDefaultLlmChange(normalized)
    feedback=normalized?'기본 LLM을 '+normalized.name+'(으)로 변경했어요.':'기본 LLM을 자동 선택으로 바꿨어요.'
  }catch{
    feedback='서버 연결을 확인해 주세요.'
  }finally{
    savingDefault=false
    updateMode()
    if(feedback)syncQuickDefault(feedback)
  }
}
const freshThreads=new Map()
export function continuationId(state,name,mode,chat){
  if(chat||mode==='Discuss'||state.remote&&(!state.grant||state.requestsBlocked))return
  const target={projectId:state.projectId,session:name,remote:state.remote}
  const result=state.jobs.find(j=>!j.supersededBy&&j.changed&&canContinue(j,target))
  return result?.id
}
function updateContinuation(mode){
  const box=$('#continueChoice'),name=thread||'기본'
  const id=continuationId(data,name,mode)
  box.hidden=!id
  if(!id)return
  const key='anthias.fresh.'+JSON.stringify([data.projectId,name])
  if(!freshThreads.has(key)){
    try{freshThreads.set(key,window.sessionStorage.getItem(key)==='yes')}catch{}
  }
  const paintChoice=fresh=>{
    $('#useResult').setAttribute('aria-pressed',String(!fresh))
    $('#startFresh').setAttribute('aria-pressed',String(fresh))
  }
  const select=fresh=>{
    freshThreads.set(key,fresh)
    try{if(fresh)window.sessionStorage.setItem(key,'yes');else window.sessionStorage.removeItem(key)}catch{}
    paintChoice(fresh)
  }
  $('#useResult').onclick=()=>select(false)
  $('#startFresh').onclick=()=>select(true)
  paintChoice(!!freshThreads.get(key))
}
// The open discussion running in this conversation, which takes what is typed until it ends. An adversarial
// review has no rounds to add to, and other remote devices can only add to a Talk they asked for.
function runningTalk(){
  return data.jobs.find(j=>session(j)===(thread||'기본')&&j.status==='실행 중'&&(!data.remote||j.canSteer)&&
    j.mode==='Talk'&&(j.talkStyle??'opinions')==='opinions')
}
let steerPlace='',steering=false
// Whether the default LLM can answer. Other devices only send tasks and Talks.
const canChat=()=>!data.remote&&!!data.mainChat?.name&&(data.available.includes(data.mainChat.name)||exhaustedAgents(data).includes(data.mainChat.name))
// What came before in this conversation, which a follow-up such as "do it" goes by.
function lastKind(){
  const job=data.jobs.find(j=>session(j)===(thread||'기본')&&!j.archived)
  return job&&(job.chat||job.linked||['Talk','Discuss','Chat'].includes(job.mode)?'chat':'work')
}
// With Debate mode off, each message decides whether the default LLM answers it (true) or it becomes a task.
// A schedule, a design, a preview-first toggle and a draft prepared by Anthias are always tasks.
function previewAllowed(){
  return Boolean(data&&canPreviewPatch(data)&&canSubmitJobs(data)&&!runningTalk()&&!talkSetting().on&&$('#mode')?.value!=='Discuss')
}
function previewFirstActive(prompt=$('#compose textarea')?.value){
  if(!previewAllowed()||!$('#previewFirstToggle')?.checked)return false
  const text=String(prompt||'').trim()
  if(!text)return true
  return !(smallTalk(text)||explainOnly(text)||requestKind(text,lastKind())==='ask')
}
function paintPreview(){
  const host=$('#previewPatchHost')
  const preview=onResult?.preview
  const active=data&&preview?.active?.(data.projectId,thread||'기본')||null
  if(host){
    renderPreviewCard(host,screen==='chat'?active:null,{
      onProceed:()=>void preview?.proceed?.(data.projectId,thread||'기본'),
      onProceedAnyway:()=>void preview?.proceedAnyway?.(data.projectId,thread||'기본'),
      onAgain:()=>void preview?.again?.(data.projectId,thread||'기본'),
      onCancel:()=>void preview?.cancel?.(data.projectId,thread||'기본'),
      onDevice:device=>{preview?.setDevice?.(data.projectId,thread||'기본',device);paintPreview()}
    })
  }
  const suggest=$('#previewSuggest')
  if(suggest){
    const showSuggest=Boolean(
      previewAllowed()&&
      !$('#previewFirstToggle')?.checked&&
      !active&&
      looksLikeScreenChange($('#compose textarea')?.value)
    )
    suggest.hidden=!showSuggest
  }
}
function goesToChat(){
  const text=$('#compose textarea').value,mode=$('#mode').value
  if(!text.trim())taskDraft=false
  if(!canChat()||taskDraft||previewFirstActive()||$('#queue')?.checked||attached(data.projectId))return false
  const command=commandAgent(text,data.commands,mode),picked=mode==='Auto'?command:mode
  const kind=requestKind(command?text.replace(/^\s*\S+/,''):text,lastKind())
  if(!picked)return kind!=='work'
  // An AI, command, model or effort chosen by hand is a task. A chat always runs with the saved default.
  return kind==='ask'&&picked===data.mainChat.name&&!$('#model').value&&$('#effort').value==='auto'
}
// The send button follows the text while it is typed.
function syncKind(){
  if(!data)return
  if(goesToChat()!==asChat||previewFirstActive()!==previewFirst)updateMode()
  else paintPreview()
}
function updateMode(){
  const chat=$('#cd-chat-submit')
  const talk=runningTalk(),place=talkPlace()
  const on=talkSetting().on&&canSubmitJobs(data),toTalk=on||!!talk
  // Without this, words meant for the Talk would quietly start something new.
  if(!talk&&steerPlace===place&&$('#compose textarea').value.trim())talkHint(on?'토의가 끝났습니다. 지금 보내면 새 토의를 시작합니다.':'토의가 끝났습니다. 지금 보내면 새 요청으로 시작합니다.')
  steerPlace=talk?place:''
  $('#dock').dataset.policy=!data.remote?'':!data.grant?'조회 전용':!(data.grant.direct||data.grant.remaining)?'승인 후 실행':'바로 실행'
  $('#dock').dataset.policyLabel=tr($('#dock').dataset.policy)
  asChat=goesToChat()
  const btn=asChat&&!toTalk?chat:$('#startWork')
  if(chat)chat.hidden=!asChat||toTalk
  $('#startWork').hidden=asChat&&!toTalk
  const def=activeDefaultLlm()
  const q=def?.name?quotaInfo(data.quota,def.name):null
  const defUnavail=Boolean(def?.name&&!data.available.includes(def.name))
  const modeVal=$('#mode').value
  updateContinuation(modeVal)
  // A Talk goes by its level, so the model and effort of a task have no say in it. Their values stay for the next task.
  $('#effortLabel').hidden=toTalk
  $('#modelLabel').hidden=toTalk||!Object.hasOwn(choices,modeVal)
  $('#effort').disabled=$('#model').disabled=!takesOptions(modeVal)
  $('#cliDefaultHint').hidden=toTalk||takesOptions(modeVal)
  const modeText=$('#mode').selectedOptions[0]?.textContent||'자동 선택'
  const name=asChat?data.mainChat.name:modeText
  $('#dock').classList.toggle('talking',!!talk)
  const pendingApproval=data.remote&&!(data.grant?.direct||data.grant?.remaining)
  const slotReason=slotBlockReason(data,{session:thread||'기본',chat:Boolean(asChat)&&!toTalk})
  const willQueue=!data.remote&&(Boolean(data.restart)||Boolean($('#queue')?.checked)||Boolean(slotReason))
  const open=canChat()
  $('#compose textarea').placeholder=pendingApproval&&!compact()?'작업 요청 · 승인 필요':$('#queue')?.checked?'예약할 작업':open?'궁금한 점이나 할 일을 편하게 적어 주세요':'무엇을 만들거나 고칠까요? 편하게 적어 주세요'
  $('#compose textarea').setAttribute('aria-label',open?'메시지':'작업 요청')
  const previewOn=previewFirst=previewFirstActive()
  const previewBox=$('#previewFirstBox')
  if(previewBox)previewBox.hidden=!canPreviewPatch(data)||!canSubmitJobs(data)||toTalk
  btn.setAttribute('aria-label',previewOn?'미리보기 만들기':willQueue?'대기열에 추가':asChat?'질문 보내기':pendingApproval?'승인 요청 보내기':'작업 시작')
  btn.title=btn.getAttribute('aria-label')||btn.textContent
  const hint=$('#composeQueueHint')
  if(hint){
    const lim={session:1,project:3,server:4,...(data.limits||{})}
    const canShow=!$('#compose')?.hidden&&!pendingApproval&&(Boolean(slotReason)||(!data.remote&&Boolean(data.restart)))
    if(!canShow){
      hint.hidden=true
      hint.textContent=''
    }else if(data.remote){
      const text=slotReason==='session'?'이 대화의 앞 작업이 끝난 뒤 보낼 수 있습니다.'
        :slotReason==='project'?`프로젝트 ${lim.project}개 실행 중이라 끝난 뒤 보낼 수 있습니다.`
        :`전체 ${lim.server}개 실행 중이라 끝난 뒤 보낼 수 있습니다.`
      hint.textContent=tr(text)
      hint.hidden=false
    }else if(data.restart){
      hint.textContent=tr('재시작이 예약되어 있어 새 작업은 대기열에 들어가며 재시작 후 시작됩니다.')
      hint.hidden=false
    }else{
      const text=slotReason==='session'?'이 대화의 앞 작업이 있어 대기열에 추가됩니다.'
        :slotReason==='project'?`프로젝트 ${lim.project}개 실행 중이어서 대기열에 추가됩니다.`
        :`전체 ${lim.server}개 실행 중이어서 대기열에 추가됩니다.`
      hint.textContent=tr(text)
      hint.hidden=false
    }
  }
  const qTag=defUnavail?'소진':q?.short
  const label=asChat?(qTag?name+' ('+qTag+')':name)
    :data.remote&&!(data.grant?.direct||data.grant?.remaining)?(modeVal==='Auto'&&def?.name?'승인 · '+def.name:'승인 요청')
    :$('#queue')?.checked?'예약'
    :modeVal==='Auto'&&def?.name?(qTag?'자동 · '+def.name+'('+qTag+')':'자동 · '+def.name)
    :name
  $('#activeModel').textContent=label
  $('#activeModel').classList.toggle('is-options',toTalk)
  $('#activeModel').classList.toggle('is-low',Boolean(def?.name&&(defUnavail||q?.low)&&(asChat||modeVal==='Auto')))
  $('#modelInfo').textContent=(asChat?'대화 · ':'작업 · ')+name
    +(!asChat&&modeVal==='Auto'&&def?.name?' · 기본 '+def.name:'')
    +(asChat&&q?.label?' · '+q.label:'')
    +(data.remote?((data.grant?.direct||data.grant?.remaining)?' · 즉시 실행':' · 승인 후 실행'):'')
  if(toTalk){
    const text=talk?'토의에 의견 보태기':'토의할 내용',send=talk?'의견 보내기':willQueue?'대기열에 추가':pendingApproval?'승인 요청 보내기':'토의 시작'
    $('#continueChoice').hidden=true
    $('#compose textarea').placeholder=text
    $('#compose textarea').setAttribute('aria-label',text)
    btn.setAttribute('aria-label',send)
    btn.title=send
    // The AIs of a Talk are listed above the message box, so this button names no model.
    $('#activeModel').textContent='옵션'
    $('#modelInfo').textContent='토의'
    $('#activeModel').classList.remove('is-low')
  }
  const purpose=tr(toTalk?'메시지 옵션':'모델과 작업 옵션 · '+label)
  for(const send of [chat,$('#startWork')])if(send)send.dataset.send=tr('보내기')
  $('#activeModel').setAttribute('aria-label',purpose)
  $('#activeModel').title=purpose
  if(talk){
    // None of the options for a new task apply to a message that joins the Talk, so they are hidden above.
    btn.disabled=steering
    if(hint)hint.hidden=true
  }else if(talkSending===place)btn.disabled=true
  paintTalk()
  paintOtherChats()
  paintPreview()
  commandMenu?.refresh()
  if(!savingDefault)syncQuickDefault()
}
let commandMenu
// Whose commands the message box offers: the AI that was chosen, or every AI while it is chosen automatically.
function commandScope(){
  const lists=data?.commands||{},mode=$('#mode').value
  if(!data||talkSetting().on||runningTalk())return {lists,agents:[]}
  if(mode!=='Auto')return {lists,agents:[mode]}
  return {lists,agents:Object.keys(lists),pinned:commandAgent($('#compose textarea').value,lists)}
}
function runLocal(name){
  if(name==='clear')return $('#fresh').click()
  options(true)
  $('#mode').focus()
}
// '/토의 <topic>' turns Talk on and sends the topic, '/검토 [focus]' opens the adversarial review.
const TALK_COMMANDS={토의:'opinions',검토:'critique'}
export function talkCommand(value){
  const m=/^\s*\/(토의|검토)(?:\s+([\s\S]*))?$/.exec(String(value??''))
  return m?{style:TALK_COMMANDS[m[1]],topic:(m[2]||'').trim()}:null
}
const TALK_LEVELS=[['auto','자동'],['light','가볍게'],['balanced','균형'],['deep','깊게']]
const TALK_TARGETS={chat:'대화 답변',talk:'토의 합의',job:'작업 답변'}
const CRITIQUE_PROMPT='앞 답변의 허점과 빠진 고려를 검토해 줘.'
const NO_UPLOADS='토의에서는 @uploads를 쓸 수 없습니다. 내용을 직접 적거나 파일로 첨부해 주세요.'
const NEEDS_TWO='참여할 AI가 2개보다 적어 토의를 시작할 수 없습니다. 토의를 끄고 보내거나 /검토를 써 보세요.'
const NOT_STARTED='토의를 시작하지 못했습니다.'
const uploadsPrompt=text=>/^@uploads(?:\s|$)/i.test(text)
const attachedFiles=()=>Boolean($('#attachTray')?.children.length)
function talkHint(text=''){
  $('#talkHint').textContent=tr(text)
  $('#talkHint').hidden=!text
}

// Whether Talk is on and its level, remembered per project and conversation. The latest change is kept last.
const TALK_KEY='anthias.talk.v1',TALK_KEPT=100
let talkMemory=null
const talkPlace=(name=thread||'기본')=>JSON.stringify([data.projectId,name])
function talkSettings(){
  // Only used when this browser cannot store anything.
  if(talkMemory)return talkMemory
  try{
    const saved=JSON.parse(window.localStorage.getItem(TALK_KEY)||'{}')
    return saved&&typeof saved==='object'&&!Array.isArray(saved)?saved:{}
  }catch{return {}}
}
function talkSetting(place=talkPlace()){
  const {on,level}=talkSettings()[place]??{}
  return {on:on===true,level:TALK_LEVELS.some(([id])=>id===level)?level:'auto'}
}
function saveTalk(change,place=talkPlace()){
  const all=talkSettings(),next={...talkSetting(place),...change}
  delete all[place]
  if(next.on||next.level!=='auto')all[place]=next
  const kept=Object.fromEntries(Object.entries(all).slice(-TALK_KEPT))
  try{window.localStorage.setItem(TALK_KEY,JSON.stringify(kept))}catch{talkMemory=kept}
}

// Asks who would take part right now. Returns null when that could not be checked.
async function askTalk(body){
  try{
    const r=await authorized('/talk/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    const answer=r.ok?await r.json():null
    if(Array.isArray(answer?.participants))return {...answer,excluded:Array.isArray(answer.excluded)?answer.excluded:[]}
  }catch{}
  return null
}
const needsApproval=()=>!!data.remote&&!data.grant?.direct&&!data.grant?.remaining
const startsLater=name=>!data.remote&&(Boolean(data.restart)||!!$('#queue')?.checked||!!slotBlockReason(data,{session:name}))
// A Talk that starts later picks its AIs then, so who could join right now does not stop it.
const tooFew=(answer,name)=>answer.participants.length<2&&!startsLater(name)&&!needsApproval()

// The check shown above the message box. An answer for another conversation or level is never shown.
let talkCheck=null,talkShown
const talkTopic=()=>{
  const value=$('#compose textarea').value
  return (talkCommand(value)?.topic??value.trim()).slice(0,4000)
}
async function checkTalk(prompt=talkTopic()){
  const name=thread||'기본',{level}=talkSetting(),key=JSON.stringify([talkPlace(),level])
  const check=talkCheck={key,answer:talkCheck?.key===key?talkCheck.answer:null,failed:false}
  paintTalk()
  const answer=await askTalk({talkStyle:'opinions',talkLevel:level,prompt,session:name})
  check.answer=answer
  check.failed=!answer
  if(talkCheck===check)paintTalk()
  return answer
}
function paintTalk(){
  const button=$('#talkStart'),pick=$('#talkLevelPick'),box=$('#talkInfo')
  const {on,level}=talkSetting(),allowed=canSubmitJobs(data),shown=allowed&&on&&!runningTalk()
  button.hidden=!allowed
  // Messages go to a running Talk either way, so the switch says so until it ends.
  button.setAttribute('aria-checked',String(on||!!runningTalk()))
  pick.hidden=!shown
  pick.value=level
  box.hidden=!shown
  if(!shown){
    talkCheck=null
    talkShown=''
    box.replaceChildren()
    return
  }
  if(talkCheck?.key!==JSON.stringify([talkPlace(),level]))return void checkTalk()
  const {answer,failed}=talkCheck,name=thread||'기본'
  const few=answer&&tooFew(answer,name)
  const note=!answer?'':few?NEEDS_TWO:startsLater(name)?'차례가 되면 시작하며, 참여할 AI는 그때 다시 확인합니다.':needsApproval()?'승인된 뒤에 시작하며, 참여할 AI는 그때 다시 확인합니다.':''
  // Refreshing the same facts must not make a screen reader read them again.
  const key=JSON.stringify([talkCheck.key,answer,failed,note])
  if(talkShown===key)return
  talkShown=key
  box.replaceChildren()
  if(!answer){
    add(box,'span','',tr(failed?'참여할 AI를 확인하지 못했습니다.':'참여할 AI를 확인하고 있습니다…'))
    if(failed){
      const again=add(box,'button','light',tr('다시 확인'))
      again.type='button'
      again.onclick=()=>void checkTalk()
    }
    return
  }
  const facts=[]
  const fact=(title,value)=>{
    const row=document.createElement('span')
    row.setAttribute('translate','no')
    add(row,'b','',tr(title)+' ')
    row.append(value)
    facts.push(row)
    return row
  }
  if(answer.participants.length)fact('참여 AI',answer.participants.join(', '))
  if(answer.excluded.length)
    fact('이번에 빠지는 AI',answer.excluded.map(({agent,reason})=>agent+' ('+tr(reason||'이번 작업에서 제외됨')+')').join(', ')).className='talk-left-out'
  if(note){
    const row=document.createElement('span')
    row.className=few?'talk-blocked':'talk-later'
    row.textContent=tr(note)
    facts.push(row)
  }
  box.append(...facts.flatMap((row,i)=>i?[' · ',row]:[row]))
}

// The most characters the server takes in one message to a running task.
const STEER_LIMIT=1500
const failureText=(text,...reasons)=>[text,...reasons].filter(line=>typeof line==='string'&&line.trim()).map(line=>tr(line.trim())).join(' ')
// What to say about a message that was not sent, once its conversation is open again.
const talkNotices=new Map()
function openNotice(){
  const place=talkPlace()
  talkHint(talkNotices.get(place))
  talkNotices.delete(place)
}
// The conversation a new Talk is being sent from.
let talkSending=''
// Returns true when the message goes to a Talk or was a command, and so is never sent as a chat or task.
function takeTalk(){
  const typed=$('#compose textarea').value,command=talkCommand(typed)
  if(command?.style==='critique')openReview(command.topic)
  else if(command&&!command.topic)talkHint('토의할 주제를 함께 적어 주세요. 예: /토의 새 기능 이름을 어떻게 정할까')
  // Once the Talk just sent is seen running, the next message can join it.
  else if(talkSending&&!(talkSending===talkPlace()&&runningTalk())){
    if(talkSending!==talkPlace())talkHint('다른 요청을 처리하고 있습니다. 잠시 후 다시 시도하세요.')
  }else{
    if(command&&canSubmitJobs(data)&&!talkSetting().on){
      saveTalk({on:true})
      updateMode()
    }
    const text=command?command.topic:typed.trim(),job=runningTalk()
    if(job)steerTalk(job,text,typed)
    else if(canSubmitJobs(data)&&talkSetting().on)void sendTalk(text,typed)
    else return Boolean(command)
  }
  return true
}
// Starts a Talk with the text and files of the message box, which stay there unless the server takes them.
async function sendTalk(prompt,typed){
  const box=$('#compose textarea'),place=talkPlace(),scope={projectId:data.projectId,session:thread||'기본'}
  const {level}=talkSetting(),here=()=>talkPlace()===place
  const tell=text=>{if(here())talkHint(text);else talkNotices.set(place,text)}
  if(!prompt)return talkHint('주제를 입력하세요.')
  if(uploadsPrompt(prompt))return talkHint(NO_UPLOADS)
  talkHint()
  talkSending=place
  updateMode()
  try{
    const answer=await checkTalk(prompt)
    if(data.projectId!==scope.projectId)return tell(NOT_STARTED)
    if(!answer||tooFew(answer,scope.session))
      return tell(failureText('보내지 않았습니다. 입력한 글과 첨부는 그대로 있습니다.',answer?'':'참여할 AI를 확인하지 못했습니다.'))
    await onStartTalk?.({...scope,talkStyle:'opinions',talkLevel:level,prompt,work:true},{
      accepted(){
        // Keep anything typed since then.
        if(here()&&box.value===typed)box.value=''
      },
      // Running out of quota offers its reason and choices on the page.
      refused(answer){tell(failureText(NOT_STARTED,...answer.error==='exhausted'?[]:talkRefusal(answer)?.lines??[]))}
    })
  }finally{
    talkSending=''
    $('#startWork').disabled=false
    updateMode()
  }
}
// Adds a message to the Talk running here.
function steerTalk(job,text,typed){
  const box=$('#compose textarea')
  if(!text||steering)return
  if(attachedFiles())return talkHint('진행 중인 토의에는 파일을 보탤 수 없습니다. 파일을 빼고 보내거나 토의가 끝난 뒤 보내세요.')
  if(text.length>STEER_LIMIT)return talkHint(english()?`A message to a running Talk can be up to ${STEER_LIMIT} characters.`:`토의에 보태는 의견은 ${STEER_LIMIT}자까지 보낼 수 있습니다.`)
  const scope={projectId:data.projectId,session:thread||'기본'},place=talkPlace()
  const here=()=>talkPlace()===place
  talkHint()
  steering=true
  updateMode()
  void Promise.resolve(onTalkControl?.({action:'steer',id:job.id,text},{
    accepted(){
      // Keep anything typed since then.
      if(here()&&box.value===typed)box.value=''
      $('#compose').dispatchEvent(new window.CustomEvent('anthias:submitted',{detail:{...scope,prompt:text,attachments:[]}}))
    },
    refused(answer){if(here())talkHint(failureText('의견을 보내지 못했습니다.',answer?.reason))}
  })).finally(()=>{steering=false;updateMode()})
}
// Tasks asked to stop that have not ended yet.
const stopping=new Set()
function stopButton(parent,job){
  const button=add(parent,'button','light stopTalk')
  button.type='button'
  const sync=()=>{
    button.disabled=stopping.has(job.id)
    button.textContent=tr(button.disabled?'중단하는 중…':'토의 중단')
  }
  button.onclick=()=>{
    stopping.add(job.id)
    sync()
    talkHint()
    // An expired sign-in ends without an answer, so the result decides whether the button comes back.
    void Promise.resolve(onTalkControl?.({action:'stop',id:job.id},{accepted(){},refused(answer){
      talkHint(failureText('토의를 중단하지 못했습니다.',answer?.reason))
    }})).then(sent=>{
      if(sent)return
      stopping.delete(job.id)
      // The list may have been drawn again since.
      renderKey=null
      paint()
    })
  }
  sync()
}
// Asks for the focus and level of an adversarial review, and shows its target before anything starts.
function openReview(topic=''){
  if(!canSubmitJobs(data)||$('#talkDialog')?.open)return
  options(false)
  talkHint()
  const scope={projectId:data.projectId,session:thread||'기본'},typed=$('#compose textarea').value
  const dialog=$('#talkDialog')||add(document.body,'dialog','talk-dialog')
  dialog.id='talkDialog'
  dialog.setAttribute('aria-labelledby','talkTitle')
  dialog.replaceChildren()
  const form=add(dialog,'form','')
  form.noValidate=true
  add(form,'h2','',tr('적대적 검토')).id='talkTitle'
  add(form,'p','talk-quiet',tr('이 대화의 앞 답변을 비판하고 고쳐 씁니다.'))
  const topicLabel=add(form,'label','talk-topic')
  add(topicLabel,'span','',tr('집중해서 볼 점 (선택)'))
  const field=add(topicLabel,'textarea','')
  field.name='talkTopic';field.rows=3;field.maxLength=4000;field.value=topic
  field.placeholder=tr(CRITIQUE_PROMPT)
  const set=add(form,'fieldset','talk-choices')
  add(set,'legend','',tr('수준'))
  for(const [id,text] of TALK_LEVELS){
    const label=add(set,'label',''),input=add(label,'input','')
    input.type='radio';input.name='talkLevel';input.value=id;input.checked=id==='auto'
    add(label,'span','',tr(text))
  }
  add(form,'p','talk-level-note',tr('수준이 높을수록 상위 모델과 강한 추론을 쓰고 사용량이 늘어납니다.'))
  const check=add(form,'section','talk-check')
  check.setAttribute('role','status')
  check.setAttribute('aria-live','polite')
  const failure=add(form,'p','talk-error')
  failure.setAttribute('role','alert')
  const actions=add(form,'div','talk-actions')
  const cancel=add(actions,'button','light',tr('취소')),start=add(actions,'button','')
  cancel.type='button'
  cancel.onclick=()=>dialog.close()
  start.type='submit'
  start.id='talkSubmit'

  // `checked` belongs to the level shown. It is empty while the first answer for that level is on its way.
  let checked=null,failed=false,asked=0,sending=false,shown
  const picked=()=>({talkStyle:'critique',talkLevel:form.elements.talkLevel.value})
  const prompt=()=>field.value.trim()||tr(CRITIQUE_PROMPT)
  const queued=()=>startsLater(scope.session)
  const obstacle=()=>!checked.target?'이 대화에 검토할 답변이 없습니다. 대화나 토의, 작업 답변을 받은 뒤 다시 시작하세요.'
    :queued()||needsApproval()||checked.participants.length?'':'지금 참여할 수 있는 AI가 없습니다.'
  const paintCheck=()=>{
    const blocked=checked?obstacle():''
    start.disabled=sending||!checked||Boolean(blocked)
    start.textContent=tr(queued()?'대기열에 추가':needsApproval()?'승인 요청 보내기':'시작')
    // Refreshing the same facts must not make a screen reader read them again.
    const key=JSON.stringify([checked,failed,blocked,queued(),needsApproval(),attachedFiles()])
    if(shown===key)return
    shown=key
    check.replaceChildren()
    if(!checked){
      add(check,'p','',tr(failed?'참여할 AI를 확인하지 못했습니다.':'참여할 AI를 확인하고 있습니다…'))
      if(failed){
        const again=add(check,'button','light',tr('다시 확인'))
        again.type='button'
        again.onclick=()=>void ask()
      }
      return
    }
    const {participants,excluded,target}=checked
    const fact=(name,value)=>{
      const row=add(check,'p','talk-fact')
      add(row,'b','',tr(name)+' ')
      add(row,'span','',value).setAttribute('translate','no')
      return row
    }
    if(target){
      const row=fact('검토 대상',[tr(TALK_TARGETS[target.kind]||'앞 답변'),target.title].filter(Boolean).join(' · '))
      row.classList.add('talk-target')
      if(participants.length>1){
        fact('비판',participants[0])
        fact('수정 답변',participants[1])
      }else if(participants.length){
        fact('참여 AI',participants[0])
        add(check,'p','talk-quiet',tr('AI가 1개라 비판과 수정 답변을 모두 맡습니다.'))
      }
    }
    if(excluded.length){
      add(check,'b','talk-out-title',tr('이번에 빠지는 AI'))
      const list=add(check,'ul','talk-out')
      for(const {agent,reason} of excluded){
        const row=add(list,'li','')
        row.setAttribute('translate','no')
        add(row,'b','',agent)
        add(row,'span','',' · '+tr(reason||'이번 작업에서 제외됨'))
      }
    }
    if(attachedFiles())add(check,'p','talk-quiet',tr('첨부한 파일도 함께 보냅니다.'))
    if(blocked)add(check,'p','talk-blocked',tr(blocked))
    else if(queued())add(check,'p','talk-quiet',tr('차례가 되면 시작하며, 참여할 AI는 그때 다시 확인합니다.'))
    else if(needsApproval())add(check,'p','talk-quiet',tr('승인된 뒤에 시작하며, 참여할 AI는 그때 다시 확인합니다.'))
  }
  const ask=async()=>{
    const id=++asked
    failed=false
    paintCheck()
    const answer=await askTalk({...picked(),prompt:prompt(),session:scope.session})
    if(id!==asked||!dialog.open||!form.isConnected)return
    checked=answer
    failed=!answer
    paintCheck()
  }
  field.oninput=()=>{failure.textContent=''}
  form.onchange=e=>{
    failure.textContent=''
    if(e.target.name==='talkLevel')checked=null
    void ask()
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    if(sending||start.disabled)return
    failure.textContent=''
    if(uploadsPrompt(prompt())){
      failure.textContent=tr(NO_UPLOADS)
      return
    }
    sending=true
    paintCheck()
    try{
      await onStartTalk?.({...scope,...picked(),prompt:prompt(),work:true},{
        accepted(){
          dialog.close()
          // Keep anything typed since then.
          const box=$('#compose textarea')
          if(box.value===typed)box.value=''
        },
        refused(answer){
          // Running out of quota offers its own choices on the page.
          if(answer.error==='exhausted')return dialog.close()
          failure.textContent=talkRefusal(answer)?.lines.join(' ')||tr(NOT_STARTED)
        }
      })
    }finally{
      sending=false
      if($('#room').hidden)dialog.close()
      if(dialog.open)paintCheck()
    }
  }
  dialog.recheck=()=>{
    if(!canSubmitJobs(data)||data.projectId!==scope.projectId)dialog.close()
    else if(!sending)void ask()
  }
  if(dialog.showModal)dialog.showModal()
  else dialog.open=true
  void ask()
  field.focus()
}
const expanded=new Set()
function when(time){
  if(!time)return ''
  const date=new Date(time),locale=english()?'en':'ko'
  return date.toDateString()===new Date().toDateString()?date.toLocaleTimeString(locale,{hour:'numeric',minute:'2-digit'}):date.toLocaleDateString(locale,{month:'short',day:'numeric'})
}
// One line for a chat with nothing left to do.
function settledLine(job){
  const text=job.applied?'반영 완료':job.undone?'되돌림':statusLabel(job)==='완료'?'답변 완료':statusLabel(job)
  return [tr(text),when(job.date)].filter(Boolean).join(' · ')
}
function timeline(rows){
  const target=$('#messages')
  const canRerun=canSubmitJobs(data)
  const blocked=rows.map(j=>hasReserveExclusion(j)?isRerunBlocked(data,j):false)
  const key=JSON.stringify([thread,rows,canRerun,blocked,Boolean(data.restart),data.restart?.scheduledAt??null,english()])
  if(renderKey===key)return
  const pin=!renderKey||target.scrollHeight-target.scrollTop-target.clientHeight<100
  const pos=target.scrollTop
  renderKey=key
  target.replaceChildren()
  if(!rows.length){
    const welcome=add(target,'div','welcome')
    welcome.append($('header b img').cloneNode(true))
    const english=document.documentElement?.lang==='en'
    add(welcome,'h1','',english?(data.remote&&!data.grant?'No conversations yet':'Where shall we start?'):data.remote&&!data.grant?'아직 대화가 없어요':'어디서 시작할까요?')
    if(!data.remote||data.grant){
      const prompts=add(welcome,'div','prompts')
      for(const [label,value] of english?[
        ['Explore the project','Explain the project structure and main execution flow.'],
        ['Review changes','Review the latest commit and check for missing tests.'],
        ['Plan a task','Plan how to implement the following goal. ']
      ]:[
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
    const view=resultView(j,Boolean(data.remote))
    let card
    if(view){
      // The steps stand above the card and the AIs beside it. The card starts with the request.
      pair.classList.add('has-result')
      renderTracker(pair,view)
      const row=add(pair,'div','result-row')
      card=add(row,'div','reply result-card is-'+view.kind)
      renderPeople(row,j)
    }
    const prompt=add(card??pair,'div','request')
    if(view)add(prompt,'span','ask-label',tr('요청')+':')
    if(j.attachments?.length){
      const files=add(prompt,'ul','sent-files')
      files.setAttribute('aria-label',tr('첨부 파일'))
      for(const f of j.attachments)add(files,'li','',f.name)
    }
    const q=add(prompt,'div','question',j.prompt)
    if(j.prompt.length>115||j.prompt.split('\n').length>4){
      const toggle=add(prompt,'button','light expand')
      const sync=()=>{
        const open=expanded.has(j.id)
        q.classList.toggle('excerpt',!open)
        toggle.textContent=tr(open?'접기':'전체 보기')
        toggle.setAttribute('aria-expanded',String(open))
      }
      toggle.onclick=()=>{expanded.has(j.id)?expanded.delete(j.id):expanded.add(j.id);sync()}
      sync()
    }
    const reply=card??add(pair,'div','reply')
    const head=add(reply,'div','author')
    const status=statusLabel(j),people=view?'':peopleLine(j)
    if(status!=='완료')add(head,'span','phase',tr(status))
    if(people&&j.status!=='실행 중')add(head,'span','people',people)
    head.hidden=!head.childElementCount
    if(view)add(reply,'h3','result-title',tr(view.title))
    const last=finalStep(j)
    const guidance=normalizeGuidance(j)
    const running=j.steps.filter(s=>s.status==='실행 중').map(s=>s.role?s.name+' · '+tr(s.role):s.name)
    const body=add(reply,'div','prose')
    const talk=j.mode==='Talk'&&j.status!=='대기열'&&renderTalk(reply,j,canRerun?onExtendTalk:undefined)
    if(j.status==='대기열'){
      const whenNote=j.when&&j.when>Date.now()?(english()?` · Scheduled ${new Date(j.when).toLocaleString('en')}`:` · 예약 ${new Date(j.when).toLocaleString('ko')}`):''
      if(j.waiting==='limit'){
        // The text already names the time of the next check.
        body.textContent=(english()?'Queued · ':'대기열에 등록됨 · ')+waitReasonText(j.waiting,data.limits,j)
      }else if(isQueuedForRestart(j,data.restart)){
        body.textContent=english()?`Queued · Starts after restart${whenNote}`:`대기열에 등록됨 · 재시작 후 시작됩니다${whenNote}`
      }else{
        const why=waitReasonText(j.waiting,data.limits,j)
        body.textContent=english()?`Queued · Waiting: ${why}${whenNote}`:`대기열에 등록됨 · ${why} 대기 중${whenNote}`
      }
    }else if(talk)body.remove()
    else if(running.length)body.textContent=running.join(' / ')+' '+tr('진행 중…')
    else {
      const lanes=j.steps.filter(s=>s.role==='개발'&&s.status==='완료'&&s.text)
        .filter(s=>s.lane||s.task||j.parts?.length>1||j.plan?.length>1)
      if(lanes.length>1){
        for(const step of lanes){
          add(body,'h3','',step.taskTitle||step.name)
          renderReply(body,step.text)
        }
      }else if(last?.text){
        renderReply(body,last.text)
      }else if(guidance){
        const note=typeof j.note==='string'?j.note.trim():''
        if(note&&note!==guidance.reason)renderReply(body,tr(note))
        else body.hidden=true
      }else if(view?.kind==='approval'&&!j.note)body.hidden=true
      else renderReply(body,tr(j.note||j.status))
    }
    if(!talk&&j.status==='검토 필요'&&j.note&&last?.text)add(reply,'p','footnote',tr(j.note))
    const transfer=j.steps.findLast(s=>s.handoff)
    if(transfer)add(reply,'p','footnote',transfer.handoff.from+' · '+tr(transfer.handoff.reason)+' → '+transfer.name)
    renderHeld(reply,j,{canRerun,disabled:isRerunBlocked(data,j),onRerun:onRerunHeld})
    if(view)renderChecks(reply,j)
    // These results have no card of their own, but what they changed can still be looked at.
    if(view||!j.supersededBy&&['검토 필요','검토 미완료'].includes(j.status))renderScreens(reply,j,{remote:Boolean(data.remote),onTake:onResult?.shoot})
    renderFailureGuidance(reply,j,{onAction:onGuidanceAction})
    if(view)renderActions(reply,resultActions(j,Boolean(data.remote)),j,onResult?.act)
    const meta=add(reply,'div','footnote')
    // A chat of Claude Code or Codex already names its AI above the reply; the task page still says where it came from.
    const from=j.linked?'':requestedFrom(j)
    if(from)add(meta,'span','sourceBadge',from)
    if(j.mode==='Discuss')add(meta,'span','sourceBadge',tr('다중 논의'))
    if(j.mode==='Talk')add(meta,'span','sourceBadge',modeLabel(j))
    // A result card leaves its tokens and the copy button to the task page.
    const line=view?'':usageLine(j)
    if(line)for(const item of line.split('  /  '))add(meta,'span','usageItem',item)
    if(j.status!=='실행 중')stopping.delete(j.id)
    else if(talk&&!data.remote)stopButton(meta,j)
    if(j.status==='대기열'&&!data.remote){
      const cancel=add(meta,'button','light cancelQueue',tr('대기 취소'))
      cancel.type='button'
      cancel.onclick=async()=>{
        cancel.disabled=true
        try{
          const r=await authorized('/queue/cancel',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:j.id})})
          if(r.ok)window.dispatchEvent(new window.Event('online'))
        }finally{cancel.disabled=false}
      }
    }
    // Approving happens on the task page, which shows what will run.
    const approve=view?.kind==='approval'&&!data.remote
    const button=add(approve?reply.insertBefore(add(reply,'div','result-actions'),meta):meta,'button',approve?'openDetails is-primary':'light openDetails',tr(j.status==='승인 대기'?(data.remote?'승인 대기':'승인 검토'):'상세'))
    button.onclick=()=>show('detail',j.id)
    if(!view&&!running.length&&last?.text&&(!talk||j.status!=='실행 중'&&last.status==='완료'))copyButton(meta,()=>talk?last.text:body.innerText)
  }
  target.scrollTop=pin?target.scrollHeight:pos
  scroll=target.scrollTop
}
function paint(){
  const selected=data.jobs.find(j=>j.id===detail)
  if(screen==='detail'&&!selected)screen='chat'
  // Only the chat has the list beside it. The other screens use the full width.
  $('#room').dataset.page=document.body.dataset.page=screen
  $('#rail').hidden=$('#menuToggle').hidden=screen!=='chat'
  $('#newThread').hidden=screen!=='chat'||$('#fresh').hidden
  paintHeader()
  for(const page of Object.keys(labels))$('#'+page+'Page').hidden=screen!==page
  for(const b of document.querySelectorAll('[data-screen]')){
    b.setAttribute('aria-current',String(b.dataset.screen===(screen==='detail'?'chat':screen)))
  }
  $('#pageName').textContent=screen==='chat'?(thread==='기본'?'대화':titleFor(thread)):labels[screen]
  const rows=data.jobs.filter(j=>session(j)===thread).sort((a,b)=>b.date-a.date)
  const list=$('#threadList')
  const offset=list.scrollTop
  const latest=new Map()
  const byThread=new Map()
  for(const job of data.jobs){
    const name=session(job)
    if(!latest.has(name)||job.date>latest.get(name).date)latest.set(name,job)
    if(!byThread.has(name))byThread.set(name,[])
    byThread.get(name).push(job)
  }
  for(const group of byThread.values())group.sort((a,b)=>b.date-a.date)
  const closed=closedInOrca(data)
  const listed=[...latest].filter(([name,j])=>!j.archived||name===thread||data.remote)
  // The chat on screen stays in the list.
  const away=listed.filter(([name])=>closed.has(name)&&name!==thread).length
  const ordered=listed.filter(([name])=>showClosed||!closed.has(name)||name===thread)
    .sort((a,b)=>Number(!!b[1].pinned)-Number(!!a[1].pinned)||b[1].date-a[1].date)
  if(!latest.has(thread))ordered.unshift([thread,null])
  let attentionCount=0
  list.replaceChildren()
  for(const [name,recent] of ordered){
    const b=add(list,'button','light thread')
    add(b,'strong','threadName',(recent?.pinned?'★ ':'')+titleFor(name))
    b.dataset.name=name
    b.setAttribute('aria-current',String(thread===name&&screen==='chat'))
    const st=threadState(byThread.get(name)||[],data.limits,data.restart,data.remote)
    if(st.attention)attentionCount++
    b.dataset.attention=st.attention?'yes':'no'
    if(st.label){
      const line=add(b,'span','thread-line')
      if(st.plain)add(line,'span','thread-plain is-'+st.kind,st.plain)
      // Needs fixes and Unverified keep their name in sight. The plain words replace the other names on screen.
      add(line,'small','thread-status is-'+st.kind+(st.plain&&st.kind!=='warn'?' x-sr-only':''),st.label)
      if(recent)b.title=st.label+' · '+when(recent.date)
    }else if(recent)add(add(b,'span','thread-line'),'span','thread-plain',settledLine(recent))
    b.onclick=()=>changeThread(name)
  }
  if(away){
    const toggle=add(list,'button','light closedToggle',tr(showClosed?'Orca에서 닫은 대화 숨기기':`Orca에서 닫은 대화 ${away}개 보기`))
    toggle.type='button'
    toggle.onclick=()=>{
      showClosed=!showClosed
      paint()
      $('#threadList .closedToggle')?.focus()
    }
  }
  const en=english()
  const attnBtn=$('#attentionFilter')
  if(attnBtn){
    if(attentionCount===0){
      attentionOnly=false
      attnBtn.hidden=true
      attnBtn.setAttribute('aria-pressed','false')
    }else{
      attnBtn.hidden=false
      attnBtn.textContent=en?`Needs attention ${attentionCount}`:`확인 필요 ${attentionCount}`
      attnBtn.setAttribute('aria-pressed',String(attentionOnly))
    }
  }
  const menuBtn=$('#menuToggle')
  const menuBadge=$('#menuBadge')
  if(menuBtn){
    if(attentionCount>0){
      if(menuBadge){menuBadge.hidden=false;menuBadge.textContent=String(attentionCount)}
      menuBtn.setAttribute('aria-label',en?`Chat list, ${attentionCount} needing attention`:`대화 목록, 확인 필요 ${attentionCount}건`)
    }else{
      if(menuBadge){menuBadge.hidden=true;menuBadge.textContent=''}
      menuBtn.setAttribute('aria-label',en?'Chat list':'대화 목록')
    }
  }
  filterThreads()
  list.scrollTop=offset
  $('#permissions').hidden=$('#permissionTitle').hidden=!data.remote&&!data.device
  $('#modelSection').hidden=false
  $('#externalSection').hidden=!!data.remote||!!data.device
  const advLinks=$('#advancedProjectLinks')
  if(advLinks)advLinks.hidden=!!data.remote
  const exp=data.remote?data.remoteExperiment:data.hub?.experiment
  const expBadge=$('#experimentBadge')
  if(expBadge)expBadge.hidden=!exp?.active
  const expBox=$('#savingsDetails')
  if(expBox)expBox.hidden=!data.savings
  $('#pcList')?.renderPCs?.()
  window.dispatchEvent(new window.Event('anthias:pcs-change'))
  if(screen==='chat')timeline(rows)
  renderMeters($('#meters'),data)
  if(screen==='detail'||screen==='dash'){
    const graph=$('#studio-collab')
    const parent=selected?$('#jobGraph'):$('#dashHistory')
    if(graph.parentElement!==parent)parent.append(graph)
    mountGraph(data,selected)
    if(selected){
      // Follow a running task, then leave the choice to the user until the state changes.
      const trace=$('#jobTrace'),live=selected.id+':'+(selected.status==='실행 중')
      if(trace.dataset.live!==live){trace.dataset.live=live;trace.open=selected.status==='실행 중'||['Talk','Discuss'].includes(selected.mode)}
      const i=data.jobs.indexOf(selected)
      Array.from($('#jobs').children).forEach((card,k)=>card.hidden=i!==k)
      const card=$('#jobs').children[i]
      // Steps, tokens and logs of the open task sit behind one disclosure together with the graph.
      const log=card?.querySelector('.detail-log'),before=$('#jobLog').firstElementChild
      if(log){
        if(before)before.home.append(before)
        log.home=card
        $('#jobLog').append(log)
      }
      if(screen==='detail')onResult?.opened(selected)
      if(card&&selected.quotaUsed&&Object.keys(selected.quotaUsed).length&&!$('#jobLog .quota-note'))
        add($('#jobLog .detail-tech')||card,'p','quota-note',tr('%는 실행 전후 5시간 잔여율 차이입니다. 같은 계정의 다른 활동도 포함될 수 있습니다.'))
    }
  }
  updateMode()
}
let introEnglish=false
function languageButton(dialog,fn){
  const link=add(dialog,'a','guide-language',introEnglish?'한국어':'English')
  link.href='#'
  link.onclick=e=>{e.preventDefault();fn()}
  dialog.lang=introEnglish?'en':'ko'
}
const introLabels={
  "설치와 계정 연결": "Connect an AI tool",
  "프로젝트 선택": "Choose a project",
  "첫 작업": "First task",
  "작업 결과": "Result",
  "확인 중…": "Checking…",
  "작업이 끝나거나 프로젝트가 갱신된 뒤 다시 시도하세요.": "Wait for the current task to finish, then try again.",
  "커밋이 있는 Git 저장소의 최상위 경로를 확인하세요.": "Choose the top folder of a Git project with at least one saved commit.",
  "설치 및 로그인 상태를 확인하세요.": "Check the installation and sign in again.",
  "상태를 다시 확인하세요.": "Refresh and try again.",
  "Anthias 시작하기 · ": "Get started · ",
  "연결 방법": "How to connect",
  "공식 안내 ↗": "Official guide ↗",
  "사용 켜기": "Enable",
  "연결 검사 (토큰 사용)": "Test connection (uses tokens)",
  "연결 설정 열기 ›": "Connection settings ›",
  "다시 확인": "Check again",
  "마지막 커밋으로 작업 복사본을 만듭니다.": "Anthias works on a copy of the last saved Git version.",
  "작업할 프로젝트": "Project",
  "또는 새 Git 저장소의 절대 경로": "Optional full path to an existing Git project",
  "첫 작업 준비": "Preview first task",
  "프로젝트의 구조와 주요 실행 흐름을 설명해 줘.": "Explain what this project contains and how it works.",
  " · 자동 선택 · 낮은 추론 강도": " · Auto · Low reasoning",
  "실행하면 선택된 제공자에게 요청과 프로젝트 정보가 전달되며 토큰이 사용됩니다.": "Running this task sends your request and project information to the selected AI provider and uses tokens.",
  "첫 작업 실행": "Run first task",
  "첫 작업을 완료했어요.": "Your first task is complete.",
  "답변을 준비하고 있어요.": "Preparing a reply…",
  " · 작업 상세에서 원인을 확인하세요.": " · See task details for more information.",
  "답변 보기": "View reply",
  "작업 상세": "Task details",
  "연결 확인": "Check connection",
  "이전": "Back",
  "닫기": "Close",
  "Anthias 시작하기": "Get started with Anthias",
  "외부 접속에서는 대화 목록에서 작업을 선택하고 작업 상세에서 결과를 확인하세요.": "Select a task from the conversation list and open Task details to see the result.",
  "현재는 조회만 가능합니다.": "You have view-only access.",
  "이 연결은 만료까지 별도 승인 없이 실행됩니다.": "Requests run immediately until this session expires.",
  "사전 승인 횟수가 남아 있으면 요청이 즉시 실행됩니다.": "Requests run immediately while pre-approved requests remain.",
  "보낸 요청은 서버에서 승인한 뒤 실행됩니다.": "Requests run after approval on the host computer.",
  "에이전트 연결과 프로젝트 변경은 서버를 실행한 컴퓨터에서 관리합니다.": "Manage AI connections and approve project changes on the host computer.",
  "대화 보기": "View conversations",
  "사용 가능": "Ready",
  "미설치": "Not installed",
  "사용 안 함": "Disabled",
  "로그인 필요": "Sign in required",
  "로그인 확인 필요": "Check sign-in",
  "한도 소진": "Limit reached",
  "확인 필요": "Check connection",
  "완료": "Complete",
  "중단": "Stopped",
  "실패": "Failed",
  "한 가지 도구만 연결하면 됩니다. 사용 가능이 보이면 프로젝트 선택을 누르세요.": "One AI tool is enough. If one says Ready, choose a project.",
  "처음이라면 Codex 연결하기": "New here? Connect Codex",
  "Windows 시작 메뉴에서 명령 프롬프트를 열고 아래 두 줄을 한 줄씩 실행하세요.": "Open Command Prompt from the Windows Start menu. Run each line separately.",
  "Mac에서는 Spotlight로 터미널을 열고 아래 두 줄을 한 줄씩 실행하세요.": "On Mac, open Terminal using Spotlight. Run each line separately.",
  "브라우저에서 로그인한 뒤 돌아와 다시 확인을 누르세요. 목록에 없으면 앱을 종료하고 다시 여세요.": "Sign in through the browser, then click Check again. Restart Anthias if the tool is still missing.",
  "연습 프로젝트를 그대로 선택하세요. 아래 경로는 비워 두세요.": "Keep the practice project selected and leave the path blank."
}
function wizard(dialog,dismiss,tr,toggle,first=0){
  const tools={
    Codex:['codex login','https://developers.openai.com/codex/cli/'],
    Gemini:['agy login','https://antigravity.google/docs/cli/getting-started/'],
    Claude:['claude auth login','https://code.claude.com/docs/en/overview'],
    Grok:['grok --help','https://docs.x.ai/']
  }
  let page=first, busy=false, jobId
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
    message.textContent=tr('확인 중…')
    try{
      const r=await authorized(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
      if(r.status===409&&path==='/jobs'){
        const answer=await r.json().catch(()=>({}))
        if(answer.error==='exhausted'){const {title,lines}=limitRefusal(answer);throw Error([title,...lines].join(' '))}
      }
      if(!r.ok)throw Error(r.status===409?tr('작업이 끝나거나 프로젝트가 갱신된 뒤 다시 시도하세요.'):path==='/project'?tr('커밋이 있는 Git 저장소의 최상위 경로를 확인하세요.'):tr('설치 및 로그인 상태를 확인하세요.'))
      const result=await r.json()
      if(!dialog.open||dialog.wizard!==render)return
      if(path==='/jobs')jobId=result.id
      else if(path==='/project'){
        await selectView?.(result.id)
        await afterRegister(result)
      }
      else {
        const response=await authorized('/state',{cache:'no-store'})
        if(!response.ok)throw Error(tr('상태를 다시 확인하세요.'))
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
    add(dialog,'small','',tr('Anthias 시작하기 · ')+(page+1)+' / 4')
    add(dialog,'h2','',tr(title[page])).id='introTitle'
    languageButton(dialog,()=>{if(!busy){toggle();render()}})
    if(page===0){
      const windows=/Win/i.test(window.navigator.platform||window.navigator.userAgent)
      add(dialog,'p','',tr('한 가지 도구만 연결하면 됩니다. 사용 가능이 보이면 프로젝트 선택을 누르세요.'))
      const guide=add(dialog,'details','')
      add(guide,'summary','',tr('처음이라면 Codex 연결하기'))
      add(guide,'p','',windows?tr('Windows 시작 메뉴에서 명령 프롬프트를 열고 아래 두 줄을 한 줄씩 실행하세요.'):tr('Mac에서는 Spotlight로 터미널을 열고 아래 두 줄을 한 줄씩 실행하세요.'))
      add(guide,'code','','npm install -g @openai/codex')
      add(guide,'code','','codex login')
      add(guide,'p','',tr('브라우저에서 로그인한 뒤 돌아와 다시 확인을 누르세요. 목록에 없으면 앱을 종료하고 다시 여세요.'))
      const list=add(dialog,'ul','')
      for(const p of data.providers){
        const row=add(list,'li','',p.name)
        add(row,'span',p.ready?'ready':'',tr(p.status))
        if(!p.ready&&tools[p.name]){
          const [cmd,url]=tools[p.name]
          const detail=add(row,'details','')
          add(detail,'summary','',tr('연결 방법'))
          const a=add(detail,'a','',tr('공식 안내 ↗'))
          a.href=url
          a.target='_blank'
          a.rel='noopener noreferrer'
          add(detail,'code','',cmd)
          if(p.installed&&(!p.enabled||p.canTest)){
            const b=add(detail,'button','light',!p.enabled?tr('사용 켜기'):tr('연결 검사 (토큰 사용)'))
            b.onclick=()=>send('/providers',{action:p.enabled?'test':'toggle',name:p.name,enabled:true},0)
          }
        }
      }
      button(tr('연결 설정 열기 ›'),()=>{
        dismiss()
        show('prefs')
        openProvidersPanel()
      })
      button(tr('다시 확인'),()=>send('/providers',{action:'refresh'},0))
      button(tr('프로젝트 선택'),()=>render(1),true).disabled=!data.available.length
    }else if(page===1){
      add(dialog,'p','',tr('마지막 커밋으로 작업 복사본을 만듭니다.'))
      if(data.project==='Anthias-Practice')add(dialog,'p','',tr('연습 프로젝트를 그대로 선택하세요. 아래 경로는 비워 두세요.'))
      const pick=add(dialog,'select','')
      pick.setAttribute('aria-label',tr('작업할 프로젝트'))
      for(const p of data.projects||[])pick.add(new Option(p.name+' · '+p.root,p.id))
      if(!pick.length)pick.add(new Option(data.project,data.projectId))
      pick.value=data.projectId
      const path=add(dialog,'input','')
      path.placeholder=tr('또는 새 Git 저장소의 절대 경로')
      path.setAttribute('aria-label',path.placeholder)
      button(tr('첫 작업 준비'),()=>{
        if(!path.value.trim()&&pick.value===data.projectId)return render(2)
        if(path.value.trim())return send('/project',{action:'register',path:path.value.trim()},2)
        void selectView?.(pick.value).then(()=>render(2))
      },true)
    }else if(page===2){
      const prompt=tr('프로젝트의 구조와 주요 실행 흐름을 설명해 줘.')
      const direct=data.routingPolicy?.auto===false||data.order?.length===0
      const pick=direct?add(dialog,'select',''):null
      if(pick){
        pick.setAttribute('aria-label',introEnglish?'AI for first task':'첫 작업 담당 AI')
        for(const name of data.available)pick.add(new Option(name,name))
      }
      add(dialog,'p','',data.project+(direct?(introEnglish?' · Low reasoning':' · 낮은 추론 강도'):tr(' · 자동 선택 · 낮은 추론 강도')))
      add(dialog,'blockquote','',prompt)
      add(dialog,'p','',tr('실행하면 선택된 제공자에게 요청과 프로젝트 정보가 전달되며 토큰이 사용됩니다.'))
      button(tr('첫 작업 실행'),()=>send('/jobs',{projectId:data.projectId,mode:pick?.value||'Auto',effort:'low',session:'시작하기',prompt},3),true)
    }else{
      const job=data.jobs.find(j=>j.id===jobId)
      const finished=job?.status==='완료'
      const running=!job||job.status==='실행 중'
      add(dialog,'p','',finished?tr('첫 작업을 완료했어요.'):running?tr('답변을 준비하고 있어요.'):tr(job.status)+tr(' · 작업 상세에서 원인을 확인하세요.'))
      if(job)button(finished?tr('답변 보기'):tr('작업 상세'),()=>{dismiss();if(finished)changeThread(job.session);else show('detail',job.id)},true)
      if(!running&&!finished)button(tr('연결 확인'),()=>render(0))
    }
    add(dialog,'p','').setAttribute('role','status')
    if(page===1||page===2)button(tr('이전'),()=>render(page-1))
    const close=add(dialog,'button','light',tr('닫기'))
    close.onclick=dismiss
    dialog.scrollTop=0
  }
  dialog.wizard=render
  dialog.refreshGuide=()=>{if(page===3&&!busy)render()}
  render()
}
// Opens the start dialog at one of its pages. Set once the dialog exists.
let openIntro
function setupIntro(){
  const key='anthias.intro.v1'
  const tr=text=>introEnglish?(introLabels[text]||text):text
  function toggle(){
    introEnglish=!introEnglish
    try{window.localStorage.setItem('anthias.guide.language',introEnglish?'en':'ko')}catch{}
  }
  // Until someone picks a language inside the guide, it follows the rest of the screen.
  introEnglish=english()
  try{introEnglish=(window.localStorage.getItem('anthias.guide.language')||(introEnglish?'en':'ko'))==='en'}catch{}
  const dialog=add(document.body,'dialog','')
  dialog.id='intro'
  dialog.setAttribute('aria-labelledby','introTitle')
  const reopen=add($('#prefsGroupDisplay'),'button','light','시작 가이드 다시 보기')
  reopen.id='reopenIntro'
  const remember=()=>{try{window.localStorage.setItem(key,'done')}catch{}}
  dialog.oncancel=remember
  function open(first){
    dialog.replaceChildren()
    const dismiss=()=>{remember();dialog.close()}
    const action=(label,fn,cls='light')=>{
      const btn=add(dialog,'button',cls,label)
      btn.onclick=()=>{dismiss();fn?.()}
    }
    add(dialog,'h2','',tr('Anthias 시작하기')).id='introTitle'
    if(data.remote){
      languageButton(dialog,()=>{toggle();open()})
      add(dialog,'p','',tr('외부 접속에서는 대화 목록에서 작업을 선택하고 작업 상세에서 결과를 확인하세요.'))
      add(dialog,'p','',!data.grant?tr('현재는 조회만 가능합니다.'):data.grant.direct?tr('이 연결은 만료까지 별도 승인 없이 실행됩니다.'):data.grant.remaining?tr('사전 승인 횟수가 남아 있으면 요청이 즉시 실행됩니다.'):tr('보낸 요청은 서버에서 승인한 뒤 실행됩니다.'))
      add(dialog,'p','',tr('에이전트 연결과 프로젝트 변경은 서버를 실행한 컴퓨터에서 관리합니다.'))
      action(tr('대화 보기'),()=>show('chat'),'primary')
    }else{
      wizard(dialog,dismiss,tr,toggle,first)
    }
    if(data.remote)action(tr('닫기'))
    if(!dialog.open)dialog.showModal()
  }
  openIntro=open
  reopen.onclick=()=>open()
  let seen=false
  try{seen=window.localStorage.getItem(key)==='done'}catch{}
  if(seen||data.device||!dialog.showModal)return
  // The three first-run cards open this dialog themselves, so the two never show at once.
  if($('#firstRunGuide').hidden)open()
  else remember()
}
function setupPCs(){
  const form=$('#pcForm'), notice=$('#pcNotice'), list=$('#pcList')
  const key='anthias.pcs.v1'
  const currentOrigin=()=>{
    try{return window.location?.protocol==='https:'?window.location.origin:''}
    catch{return ''}
  }
  const valid=pc=>{
    try{
      const url=new URL(pc.origin)
      return url.protocol==='https:' && url.origin===pc.origin && typeof pc.name==='string' && pc.name.trim() && pc.name.length<=40
    }catch{return false}
  }
  let pcs=[]
  try{
    const stored=JSON.parse(window.localStorage.getItem(key)||'[]')
    if(Array.isArray(stored))pcs=stored.filter(valid)
  }catch{notice.textContent='저장한 목록을 읽지 못했습니다.'}
  let fillBtn=$('#pcFillCurrent')
  if(!fillBtn&&form){
    fillBtn=add(form,'button','light','현재 주소 채우기')
    fillBtn.type='button'
    fillBtn.id='pcFillCurrent'
    fillBtn.onclick=()=>{
      const origin=currentOrigin()
      if(!origin)return
      form.elements.pcUrl.value=origin
      if(!form.elements.pcName.value.trim())form.elements.pcName.value=window.location.hostname.split('.')[0].slice(0,40)
      form.elements.pcName.focus()
    }
  }
  function save(next){
    try{window.localStorage.setItem(key,JSON.stringify(next))}
    catch{notice.textContent='브라우저 저장 공간을 확인하세요.';return false}
    pcs=next
    notice.textContent=''
    render()
    window.dispatchEvent(new window.Event('anthias:pcs-change'))
    return true
  }
  function render(){
    const origin=currentOrigin()
    if(fillBtn)fillBtn.hidden=!origin||pcs.some(pc=>pc.origin===origin)
    list.replaceChildren()
    for(const pc of pcs){
      const row=add(list,'div','pc-row')
      const isCurrent=Boolean(origin&&pc.origin===origin)
      const link=add(row,'a','',pc.name)
      link.href=pc.origin
      link.target='_blank'
      link.rel='noopener noreferrer'
      add(link,'small','',isCurrent?pc.origin+' · 현재 접속 중':pc.origin)
      if(isCurrent&&$('#leave')&&!$('#leave').hidden){
        const disconnect=add(row,'button','light','연결 끊기')
        disconnect.type='button'
        disconnect.setAttribute('aria-label',pc.name+' 연결 끊기')
        disconnect.onclick=()=>$('#leave').click()
      }
      const remove=add(row,'button','light','삭제')
      remove.type='button'
      remove.setAttribute('aria-label',pc.name+' 목록에서 삭제')
      remove.onclick=()=>save(pcs.filter(item=>item!==pc))
    }
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const name=form.elements.pcName.value.trim()
    const raw=form.elements.pcUrl.value.trim()
    let origin
    try{origin=new URL(raw).origin}catch{}
    if(!valid({name,origin})||!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(raw)){
      notice.textContent='PC 이름과 경로·키가 없는 HTTPS 주소를 입력하세요.'
      return
    }
    if(pcs.some(pc=>pc.origin===origin)){notice.textContent='이미 등록한 주소입니다.';return}
    if(save([...pcs,{name,origin}]))form.reset()
  }
  list.renderPCs=render
  render()
}
function setup(){
  talkCheck=talkMemory=null
  taskDraft=false
  talkSending=''
  talkNotices.clear()
  setupPCs()
  const viewport=window.visualViewport
  if(viewport){
    const sync=()=>{
      if(viewport.scale!==1)return
      const messages=$('#messages')
      const pinned=screen==='chat' && messages.scrollHeight-messages.clientHeight-messages.scrollTop<48
      const style=document.documentElement.style
      style.setProperty('--view-h',viewport.height+'px')
      style.setProperty('--view-y',viewport.offsetTop+'px')
      document.documentElement.toggleAttribute('data-keyboard',window.innerHeight-viewport.height>150)
      if(pinned)messages.scrollTop=messages.scrollHeight
    }
    viewport.addEventListener('resize',sync)
    viewport.addEventListener('scroll',sync)
    sync()
  }
  const ta=$('#compose textarea')
  // Before the other key handlers of the box, so an open list takes Enter first.
  commandMenu=mountCommandMenu(ta,{scope:commandScope,run:runLocal})
  $('#compose').addEventListener('submit',event=>{
    const local=localCommand(ta.value)
    if(local){
      event.preventDefault()
      event.stopImmediatePropagation()
      ta.value=''
      ta.dispatchEvent(new window.Event('input',{bubbles:true}))
      return runLocal(local)
    }
    if(takeTalk()){
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if(previewFirstActive(ta.value)){
      event.preventDefault()
      event.stopImmediatePropagation()
      options(false)
      if(ta.value.trim())void onResult?.preview?.start?.()
      return
    }
    syncKind()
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
  $('#activeModel').onclick=()=>options($('#quickOptions').hidden)
  window.addEventListener('anthias:detail',event=>{
    const target=event.detail
    const id=typeof target==='string'?target:target?.id
    if(!data.jobs.some(j=>j.id===id))return
    if(target?.session)changeThread(target.session)
    show('detail',id)
  })
  for(const b of document.querySelectorAll('[data-screen]'))b.onclick=()=>show(b.dataset.screen)
  $('#searchThread').oninput=filterThreads
  $('#searchThread').onkeydown=e=>{
    if(e.key==='Enter')$('#threadList button:not([hidden])')?.click()
  }
  window.matchMedia?.('(max-width:760px)')?.addEventListener?.('change',()=>drawer(false))
  document.addEventListener('pointerdown',e=>{
    if(!$('#quickOptions').hidden&&!e.target.closest('#quickOptions,#activeModel,#sheetShade'))options(false)
  })
  $('#fresh').onclick=()=>{
    $('#searchThread').value=''
    changeThread('새 대화 · '+Date.now())
    ta.focus()
  }
  $('#goBack').onclick=()=>show('chat')
  $('#talkStart').onclick=()=>{
    const on=!talkSetting().on
    saveTalk({on})
    talkHint(!runningTalk()?'':on?'진행 중인 토의가 끝난 뒤에도 토론 모드를 켜 둡니다.':'진행 중인 토의가 끝나면 토론 모드를 끕니다.')
    updateMode()
  }
  $('#talkLevelPick').onchange=e=>{saveTalk({level:e.target.value});updateMode()}
  // A renamed conversation keeps its setting, and a deleted one leaves none to a later one with its name.
  window.addEventListener('anthias:thread-changed',({detail:{from,to}})=>{
    const {on,level}=talkSetting(talkPlace(from))
    saveTalk({on:false,level:'auto'},talkPlace(from))
    if(to&&on)saveTalk({on,level},talkPlace(to))
    if(data)onResult?.preview?.onThreadChanged?.(data.projectId,from,to)
    updateMode()
  })
  const previewSuggestBtn=$('#previewSuggest')
  if(previewSuggestBtn){
    previewSuggestBtn.onclick=()=>{
      if(ta.value.trim())void onResult?.preview?.start?.()
    }
  }
  // Text that another screen put in the box as a task stays one until the box is empty.
  window.addEventListener('anthias:task-draft',()=>{taskDraft=true;syncKind()})
  for(const id of ['mode','model','effort'])$('#'+id).addEventListener('change',updateMode)
  $('#queue')?.addEventListener('change',updateMode)
  $('#session').addEventListener('change',()=>{thread=$('#session').value.trim()||'기본';resetOtherChats();openNotice();renderKey=null;memoryKey='';if(data)onResult?.preview?.restore?.(data.projectId,thread);paint();syncSessionMemory()})
  ta.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229&&!window.matchMedia?.('(pointer: coarse)').matches){
      e.preventDefault()
      if(ta.value.trim())$($('#startWork').hidden?'#cd-chat-submit':'#startWork').click()
    }
  })
  ta.addEventListener('input',()=>{talkHint();syncKind()})
  ta.addEventListener('input',()=>{ta.style.height='auto';ta.style.height=Math.min(160,ta.scrollHeight)+'px'})
  $('#compose').addEventListener('anthias:submitted',e=>{
    renderKey=null
    const submittedSession=e?.detail?.session
    if(!submittedSession||submittedSession===(thread||'기본')){
      ta.style.height=''
      options(false)
      resetOtherChats()
    }
    commandMenu.refresh()
  })
  document.addEventListener('keydown',e=>{
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!$('dialog[open]')&&!$('#room').hidden){
      e.preventDefault()
      if(screen!=='chat')show('chat')
      if(compact())drawer(true)
      listTools(true)
      $('#searchThread').focus()
    }
    if(e.key==='Tab'&&!$('#quickOptions').hidden){
      const items=[...$('#quickOptions').querySelectorAll('button,input,select,summary')].filter(n=>!n.disabled&&n.getClientRects().length)
      if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1)?.focus()}
      else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0]?.focus()}
    }
    if(e.key==='Escape'&&!$('dialog[open]')){
      if(!$('#quickOptions').hidden){options(false);$('#activeModel').focus()}
      else if(!$('#scrim').hidden)drawer(false)
      else if(screen==='detail')show('chat')
      else options(false)
    }
  })
  const panel=$('#quickOptions')
  panel.append($('.x-compose-tools'))
  const box=add(panel,'div','work-options')
  const previewFirstBox=add(box,'section','preview-first-box')
  previewFirstBox.id='previewFirstBox'
  previewFirstBox.hidden=true
  const previewFirstLabel=add(previewFirstBox,'label','preview-first-row')
  const previewFirstText=add(previewFirstLabel,'span','preview-first-text')
  add(previewFirstText,'strong','','먼저 미리보기')
  add(previewFirstText,'small','','보내기 전에 예상 화면을 먼저 확인해요.')
  const previewFirstToggle=document.createElement('input')
  previewFirstToggle.type='checkbox'
  previewFirstToggle.id='previewFirstToggle'
  previewFirstToggle.setAttribute('role','switch')
  previewFirstToggle.checked=false
  previewFirstToggle.onchange=()=>updateMode()
  previewFirstLabel.append(previewFirstToggle)
  for(const item of [...$('#compose').children]){
    if(item.matches('textarea,footer,input[type=hidden],#designChip,#commandMenu,#commandNote'))continue
    for(const el of item.querySelectorAll('input,select'))el.setAttribute('form','compose')
    ;(item.matches('.session')?panel:box).append(item)
  }
  const others=add(box,'section','')
  others.id='otherChatsBox'
  const othersLabel=add(others,'label','','참고할 대화'),othersPick=add(othersLabel,'select','')
  othersPick.id='otherChats'
  othersPick.setAttribute('aria-describedby','otherChatsNote')
  for(const [value,text] of [['auto','자동'],['off','사용 안 함'],['pick','직접 고르기']])othersPick.add(new window.Option(tr(text),value))
  othersPick.onchange=()=>{otherChoice={mode:othersPick.value,names:[]};paintOtherChats()}
  const othersList=add(others,'fieldset','')
  othersList.id='otherChatList'
  othersList.setAttribute('aria-label',tr('참고할 대화'))
  add(others,'p','mode-hint').id='otherChatsNote'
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
  add(heading,'strong','','작업 옵션')
  const done=add(heading,'button','light','완료')
  done.type='button'
  done.onclick=()=>{options(false);ta.focus()}
  const info=add(panel,'p','model-info')
  info.id='modelInfo'
  const defaultBox=add(panel,'section','default-llm-box')
  defaultBox.id='quickDefaultLlm'
  defaultBox.setAttribute('aria-label','기본 LLM 설정')
  const defaultHead=add(defaultBox,'div','default-llm-head')
  add(defaultHead,'strong','','기본 LLM')
  const defaultQuota=add(defaultHead,'span','default-llm-quota')
  defaultQuota.id='quickDefaultQuota'
  const defaultRow=add(defaultBox,'div','default-llm-row')
  const defaultSummary=add(defaultRow,'span','default-llm-summary')
  defaultSummary.id='quickDefaultSummary'
  const defaultLink=add(defaultRow,'button','light default-llm-link','설정에서 변경 ›')
  defaultLink.type='button'
  defaultLink.id='quickDefaultLink'
  defaultLink.onclick=()=>{
    options(false)
    show('prefs')
    const target=data?.remote?$('#remoteDefaultLlm'):$('#conductor')
    if(target){
      if(target.tagName==='DETAILS')target.open=true
      reveal(target)
      target.scrollIntoView?.({block:'start'})
      target.querySelector('select')?.focus()
    }
  }
  const alertBox=add(defaultBox,'div','default-llm-alert')
  alertBox.id='quickDefaultAlert'
  alertBox.hidden=true
  add(alertBox,'span','').id='quickDefaultAlertText'
  const switchBtn=add(alertBox,'button','light','')
  switchBtn.type='button'
  switchBtn.id='quickDefaultSwitch'
  const defaultNote=add(defaultBox,'p','default-llm-note')
  defaultNote.id='quickDefaultNote'
  defaultNote.setAttribute('role','status')
  defaultNote.setAttribute('aria-live','polite')
  if($('#attentionFilter'))$('#attentionFilter').onclick=()=>{
    attentionOnly=!attentionOnly
    $('#attentionFilter').setAttribute('aria-pressed',String(attentionOnly))
    filterThreads()
  }
  if($('#openProjectTools'))$('#openProjectTools').onclick=()=>{
    show('tools')
    const tools=$('#projectToolsDetails')
    tools.open=true
    reveal(tools)
  }
  window.addEventListener('anthias:default-llm-change',event=>{
    if(!data)return
    if(!data.remote&&event?.detail!==undefined)data.mainChat=event.detail
    updateMode()
  })
  const memBox=document.createElement('section')
  memBox.id='sessionMemoryBox'
  memBox.className='session-memory-box'
  const memHead=add(memBox,'div','session-memory-head')
  add(memHead,'strong','','세션 기억')
  const memBadge=add(memHead,'span','session-memory-badge','')
  memBadge.id='sessionMemoryBadge'
  const memPreview=add(memBox,'p','session-memory-preview','아직 기록된 세션 기억이 없습니다.')
  memPreview.id='sessionMemoryPreview'
  const memOpen=add(memBox,'button','light','세션 기억 편집')
  memOpen.type='button'
  memOpen.id='sessionMemOpen'

  let memDialog=$('#sessionMemoryDialog')
  if(!memDialog){
    memDialog=add(document.body,'dialog','session-memory-dialog')
    memDialog.id='sessionMemoryDialog'
    const dHead=add(memDialog,'div','session-memory-head')
    add(dHead,'strong','','세션 기억')
    const dClose=add(dHead,'button','light','닫기')
    dClose.type='button'
    dClose.onclick=()=>memDialog.close()
    const memBody=add(memDialog,'div','session-memory-body')
    const memHint=add(memBody,'small','','앱과 Orca·Cursor 같은 터미널 도구가 공유하는 압축 세션 기억입니다. 대화가 길어져도 고정 길이 요약으로 유지됩니다.')
    memHint.className='session-memory-hint'
    const goalLabel=add(memBody,'label','','세션 목표')
    const goalInput=document.createElement('input')
    goalInput.id='sessionMemGoal'
    goalInput.type='text'
    goalInput.maxLength=240
    goalInput.placeholder='이 세션의 핵심 목표'
    goalLabel.append(goalInput)
    const sumLabel=add(memBody,'label','','진행 요약')
    const sumInput=document.createElement('textarea')
    sumInput.id='sessionMemSummary'
    sumInput.rows=4
    sumInput.maxLength=900
    sumInput.placeholder='아직 기록된 세션 기억이 없습니다.'
    sumLabel.append(sumInput)
    const decLabel=add(memBody,'label','','합의된 결정')
    const decInput=document.createElement('textarea')
    decInput.id='sessionMemDecisions'
    decInput.rows=3
    decInput.placeholder='줄바꿈으로 구분'
    decLabel.append(decInput)
    const issLabel=add(memBody,'label','','미해결 쟁점')
    const issInput=document.createElement('textarea')
    issInput.id='sessionMemIssues'
    issInput.rows=3
    issInput.placeholder='줄바꿈으로 구분'
    issLabel.append(issInput)
    const memActions=add(memBody,'div','session-memory-actions')
    const memSave=add(memActions,'button','','기억 저장')
    memSave.type='button'
    memSave.id='sessionMemSave'
    const memClear=add(memActions,'button','light','기억 초기화')
    memClear.type='button'
    memClear.id='sessionMemClear'
    const memStatus=add(memBody,'p','session-memory-status','')
    memStatus.id='sessionMemStatus'
    memStatus.setAttribute('role','status')
    const splitLines=v=>String(v||'').split('\n').map(s=>s.trim()).filter(Boolean)
    memSave.onclick=async()=>{
      if(!data||(data.remote&&(!data.grant||data.requestsBlocked))||savingMemory)return
      savingMemory=true
      memSave.disabled=memClear.disabled=true
      memStatus.textContent='저장 중…'
      try{
        const r=await authorized('/sessions/memory',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({action:'save',projectId:data.projectId,session:thread||'기본',
            goal:goalInput.value.trim(),summary:sumInput.value.trim(),
            decisions:splitLines(decInput.value),openIssues:splitLines(issInput.value)})})
        if(!r.ok)throw Error()
        const payload=await r.json().catch(()=>({}))
        if(payload.sessions)data.sessionMemory=payload.sessions
        memoryKey=''
        memStatus.textContent='기억을 저장했습니다.'
        memDialog.close()
        syncSessionMemory()
      }catch{memStatus.textContent='기억을 저장하지 못했습니다.'}
      finally{savingMemory=false;memSave.disabled=memClear.disabled=false}
    }
    memClear.onclick=async()=>{
      if(!data||(data.remote&&(!data.grant||data.requestsBlocked))||savingMemory)return
      savingMemory=true
      memSave.disabled=memClear.disabled=true
      memStatus.textContent='처리 중…'
      try{
        const r=await authorized('/sessions/memory',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({action:'clear',projectId:data.projectId,session:thread||'기본'})})
        if(!r.ok)throw Error()
        const payload=await r.json().catch(()=>({}))
        if(payload.sessions)data.sessionMemory=payload.sessions
        memoryKey=''
        memStatus.textContent='세션 기억을 초기화했습니다.'
        memDialog.close()
        syncSessionMemory()
      }catch{memStatus.textContent='기억을 초기화하지 못했습니다.'}
      finally{savingMemory=false;memSave.disabled=memClear.disabled=false}
    }
  }
  memOpen.onclick=()=>{
    memoryKey=''
    syncSessionMemory()
    if($('#sessionMemStatus'))$('#sessionMemStatus').textContent=''
    if(memDialog.showModal)memDialog.showModal()
  }
  // The message box keeps only attach, options and send. The choice to start over waits in the options.
  panel.prepend(heading,info,$('#continueChoice'),defaultBox,memBox)
  $('#listMore').onclick=()=>{
    const open=$('#listTools').hidden
    listTools(open)
    if(open)$('#searchThread').focus()
  }
  $('#headProject').onclick=()=>show('tools')
  // The heading of the closed log leaves the page when the timeline links to it.
  let closing=false
  $('#jobTrace>summary').addEventListener('click',()=>{closing=$('#jobTrace').open})
  $('#jobTrace').addEventListener('toggle',()=>{
    if(closing&&!$('#jobTrace').open)$('#jobs article:not([hidden]) .detail-trace')?.focus()
    closing=false
  })
  $('#newThread').onclick=()=>$('#fresh').click()
  mountGraph(data)
}
export function prepareAgentSwitch(job,agent){
  if(!data||!job)return false
  if(!$('#quickOptions').children.length)setup()
  const targetSession=job.session||'기본'
  if(thread!==targetSession||screen!=='chat')changeThread(targetSession)
  const ta=$('#compose textarea')
  if(ta&&job.prompt){
    ta.value=job.prompt
    ta.dispatchEvent(new window.Event('input',{bubbles:true}))
  }
  taskDraft=true
  updateMode()
  const mode=$('#mode')
  if(mode&&agent&&Array.from(mode.options).some(o=>o.value===agent&&!o.disabled)){
    mode.value=agent
    mode.dispatchEvent(new window.Event('change',{bubbles:true}))
  }
  options(true)
  mode?.focus?.()
  return true
}
export function openProvidersPanel(){
  if(!data)return false
  show('prefs')
  // An AI that needs a connection has its button in the list. The tests of the others are behind 더 보기.
  const target=$('#connections button:not(:disabled)')||$('#connectionTests button:not(:disabled)')||$('#aiMore summary')
  if(target){
    reveal(target)
    target.focus()
    $('#prefsGroupAi').scrollIntoView?.({block:'start'})
  }
  return true
}
export function openCliTools(){
  show('prefs')
  for(const button of document.querySelectorAll('#prefsNav [data-prefs-group]'))button.setAttribute('aria-current',String(button.dataset.prefsGroup==='ai'))
  const target=$('#cliTools')
  target.focus({preventScroll:true})
  target.scrollIntoView?.({block:'start'})
}
export const FIRST_RUN_GUIDE_KEY='anthias.firstRunGuide.v1'
const dismissedFirstRunDocs=new WeakSet()

function readFirstRunDismissed(doc){
  if(doc&&dismissedFirstRunDocs.has(doc))return true
  try{
    const storage=doc?.defaultView?.localStorage??globalThis.localStorage
    return storage?.getItem(FIRST_RUN_GUIDE_KEY)==='done'
  }catch{
    return false
  }
}

function writeFirstRunDismissed(doc){
  if(doc)dismissedFirstRunDocs.add(doc)
  try{
    const storage=doc?.defaultView?.localStorage??globalThis.localStorage
    storage?.setItem(FIRST_RUN_GUIDE_KEY,'done')
  }catch{}
}

// Returns null when job history has not loaded yet so unloaded state is never mistaken for zero.
export function hasRecordedJobs(state){
  if(!state||!Array.isArray(state.jobs))return null
  if(state.jobs.length>0)return true
  if(state.allMetrics?.models?.some(m=>Number(m?.attempts)>0))return true
  if(state.allMetrics?.periods?.some(p=>Number(p?.count)>0))return true
  if(state.stats&&typeof state.stats==='object'){
    for(const group of Object.values(state.stats)){
      if(!group||typeof group!=='object')continue
      if(Object.values(group).some(b=>Number(b?.n)>0))return true
    }
  }
  return false
}

// The server sends remote:false to the host and to owner devices, so both see the guide.
// Every other remote device gets only part of the history and never sees it.
export function shouldShowFirstRunGuide(state,doc=globalThis.document){
  return !state?.remote&&hasRecordedJobs(state)===false&&!readFirstRunDismissed(doc)
}

// /providers is refused on owner devices, so their first card points to the host.
const DEVICE_CONNECTION_STEP='서버 PC의 설정에서 AI 도구의 연결을 확인하세요. 소유자 기기는 확인 암호를 넣고 직접 검사할 수 있습니다.'
// Owner devices cannot use the start dialog, so their buttons open the matching screen.
const firstRunCards=device=>[
  device?{title:'AI 연결',text:DEVICE_CONNECTION_STEP,button:'설정 열기',go:()=>openProvidersPanel()}
    :{title:'AI 연결',text:'쓰고 있는 AI 도구를 하나만 연결해도 시작할 수 있습니다.',button:'연결하기',go:()=>openIntro?.(0)},
  {title:'작업할 폴더 고르기',text:'AI는 이 폴더의 마지막 커밋을 복사해서 작업합니다. 원본은 바로 바뀌지 않습니다.',button:'폴더 고르기',go:()=>device?show('tools'):openIntro?.(1)},
  {title:'첫 요청 보내기',text:'질문이나 하고 싶은 일을 적어 보내세요. 여러 AI의 의견이 필요하면 토론 모드를 켜세요.',button:'요청 적기',go(){show('chat');$('#compose textarea').focus()}}
]

export function renderFirstRunGuide(root,state){
  if(!root)return false
  const doc=root.ownerDocument||globalThis.document
  if(!shouldShowFirstRunGuide(state,doc)){
    root.hidden=true
    return false
  }
  const en=doc?.documentElement?.lang==='en'
  const lang=en?'en':'ko'
  const text=value=>en?translate(value):value
  if(root.dataset.renderedLang!==lang||!root.querySelector('#dismissFirstRun')){
    root.replaceChildren()
    const node=(parent,tag,cls,value='')=>{
      const n=doc.createElement(tag)
      if(cls)n.className=cls
      n.textContent=value
      parent.append(n)
      return n
    }
    const head=node(root,'div','first-run-head')
    node(head,'h2','',text('처음 시작하는 순서')).id='firstRunTitle'
    const close=node(head,'button','light first-run-close',text('닫기'))
    close.type='button'
    close.id='dismissFirstRun'
    close.setAttribute('aria-label',text('첫 실행 안내 닫기'))
    close.onclick=()=>{
      const hadFocus=doc.activeElement===close
      writeFirstRunDismissed(doc)
      root.hidden=true
      if(hadFocus){
        const fallback=doc.querySelector('#compose:not([hidden]) textarea')||doc.querySelector('#chatPage button:not([hidden])')
        fallback?.focus?.()
      }
    }
    const list=node(root,'ol','first-run-steps')
    for(const card of firstRunCards(state.device)){
      const item=node(list,'li','')
      node(item,'strong','',text(card.title))
      node(item,'span','',text(card.text))
      node(item,'span','first-run-now').setAttribute('translate','no')
      const button=node(item,'button','light first-run-go',text(card.button))
      button.type='button'
      button.onclick=card.go
    }
    node(root,'p','first-run-note',text('작업이 끝나면 변경을 확인하세요. 반영하거나 되돌리면 그 결과가 다음 배정 학습에 쓰입니다.'))
    root.dataset.renderedLang=lang
  }
  // Where things stand now. This changes while the cards stay in place.
  const ready=Array.isArray(state.available)?state.available:null
  const now=[
    !ready?'':ready.length?text('쓸 수 있는 AI')+' · '+ready.join(', '):text('아직 연결된 AI가 없습니다.'),
    state.project?text('지금 폴더')+' · '+state.project:'',
    ''
  ]
  root.querySelectorAll('.first-run-now').forEach((line,i)=>{
    if(line.textContent!==now[i])line.textContent=now[i]
    line.hidden=!now[i]
  })
  const current=ready?.length?1:0
  root.querySelectorAll('.first-run-steps li').forEach((card,i)=>{
    card.classList.toggle('is-done',i<current)
    card.classList.toggle('is-current',i===current)
  })
  root.hidden=false
  return true
}

export function mountConversation(state,changeView,rerun,guidanceAction,startTalk,talkControl,extendTalk,result){
  selectView=changeView??selectView
  onRerunHeld=rerun??onRerunHeld
  onGuidanceAction=guidanceAction??onGuidanceAction
  onStartTalk=startTalk??onStartTalk
  onTalkControl=talkControl??onTalkControl
  onExtendTalk=extendTalk??onExtendTalk
  onResult=result??onResult
  onResult?.preview?.onUpdate?.(paintPreview)
  const switched=data?.projectId!==state.projectId||!$('#messages').children.length
  data=state
  $("#dock").classList.toggle("remote",state.remote)
  if(!$('#quickOptions').children.length)setup()
  if(switched){
    if($('#previewFirstToggle'))$('#previewFirstToggle').checked=false
    drawer(false)
    expanded.clear()
    showClosed=false
    otherChoice={mode:'auto',names:[]}
    screen='chat'
    renderKey=null
    detail=null
    const closed=closedInOrca(state)
    thread=session(state.jobs.find(j=>!j.archived&&!closed.has(session(j)))||{})
    $('#session').value=thread
    if(thread!=='기본')$('#session').dispatchEvent(new window.Event('change'))
    else openNotice()
  }
  $('#quickOptions').querySelector('.session').hidden=true
  $('#fresh').hidden=state.remote&&!state.grant
  $('[data-screen=tools]').hidden=false
  if($('#devTools'))chooseTool($('#devTools'))
  if($('#devTools')&&$('#devTools').parentNode!==$('#projectToolsDetails'))$('#projectToolsDetails').append($('#devTools'))
  onResult?.preview?.restore?.(state.projectId,thread||'기본')
  paint()
  renderFirstRunGuide($('#firstRunGuide'),state)
  syncSessionMemory()
  if($('#talkDialog')?.open)$('#talkDialog').recheck()
  if(!$('#intro'))setupIntro()
  else if($('#intro').open)$('#intro').refreshGuide?.()
}
