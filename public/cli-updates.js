// Settings, AI 연결: the installed AI tools with their versions, and the corner notice about newer ones.
// Only this computer gets the buttons and the notice.
import {CLI_NAMES} from './dashboard.js'
import {english,label} from './language.js'

const $=selector=>document.querySelector(selector)
function add(parent,tag,text='',name=''){
  const node=document.createElement(tag)
  node.textContent=text
  if(name)node.className=name
  parent.append(node)
  return node
}
function button(parent,text,disabled,action){
  const node=add(parent,'button',text,'light')
  node.type='button'
  node.disabled=disabled
  node.onclick=action
  return node
}
function versionText({version,latest,updateAvailable,managedBy}){
  const current=version||label('버전 확인 안 됨')
  if(updateAvailable)return current+' → '+latest
  if(latest&&version)return current+' · '+label('최신 버전')
  return managedBy?current:current+' · '+label('최신 버전 알 수 없음')
}

// `latest` is what the server said last, so a finished request never draws an older list again.
let checking=false,problem='',refusedFor='',latest
export function mountCliUpdates(data,post){
  latest=[data,post]
  const panel=$('#cliTools'),rows=Array.isArray(data.cliUpdates)?data.cliUpdates:[]
  if(!panel)return
  // Another device can read the versions, but updates run on the computer that has the tools.
  const local=!data.remote&&!data.device,blocked=data.cliUpdatesBlocked||''
  panel.hidden=!rows.length&&!local
  // A refusal is about the state it was given in.
  const now=JSON.stringify([rows,blocked])
  if(refusedFor!==now)problem=''
  const stamp=JSON.stringify([rows,local,blocked,checking,problem,english()])
  if(panel.dataset.stamp===stamp)return
  panel.dataset.stamp=stamp
  const redraw=()=>mountCliUpdates(...latest)
  const send=async body=>{
    problem=''
    await post('/cli-updates',body,answer=>{
      problem=answer.reason||'요청을 처리하지 못했습니다.'
      const {cliUpdates=[],cliUpdatesBlocked=''}=latest[0]
      refusedFor=JSON.stringify([cliUpdates,cliUpdatesBlocked])
    })
    redraw()
  }
  const focused=panel.contains(document.activeElement)?document.activeElement.dataset.cli:undefined
  const updating=blocked==='updating'||rows.some(row=>row.updating),still=updating||checking||Boolean(blocked)

  const actions=$('#cliActions'),list=$('#cliRows')
  actions.replaceChildren()
  list.replaceChildren()
  if(local){
    button(actions,label(checking?'확인 중…':'버전 확인'),updating||checking,async()=>{
      checking=true
      redraw()
      try{await send({action:'check'})}finally{checking=false;redraw()}
    }).dataset.cli='check'
    const targets=rows.filter(row=>!row.managedBy&&(row.updateAvailable||!row.latest||!row.version))
    button(actions,label('모두 업데이트'),still||!targets.length,()=>send({all:true})).dataset.cli='all'
  }
  for(const row of rows){
    const line=add(list,'div','','cli-row'),name=CLI_NAMES[row.name]||row.name
    line.dataset.provider=row.name
    const text=add(line,'div','','cli-text')
    add(text,'b',name).translate=false
    add(text,'small',versionText(row),'cli-version')
    if(row.managedBy)add(line,'span',english()?'Managed by '+row.managedBy:row.managedBy+'가 관리','cli-state')
    else if(row.updating)add(line,'span',label('업데이트 중…'),'cli-state').setAttribute('role','status')
    // An up-to-date tool gets no button.
    else if(local&&!(row.latest&&row.version&&!row.updateAvailable)){
      const update=button(line,label('업데이트'),still,()=>send({name:row.name}))
      update.dataset.cli=row.name
      update.setAttribute('aria-label',english()?'Update '+name:name+' 업데이트')
    }
    if(local&&row.lastError){
      const failed=add(line,'div','','cli-error')
      add(failed,'small',label('업데이트하지 못했습니다.'))
      // The tool's own words, except for the lines that Anthias writes.
      add(failed,'small',row.lastError.split('\n').map(label).join('\n')).translate=false
    }
  }
  $('#cliNote').textContent=!local?'':problem?label(problem):
    blocked==='tasks'?label('실행 중이거나 대기 중인 작업이 있어 지금은 업데이트할 수 없습니다.'):
    !rows.length?label('설치된 AI 도구를 찾지 못했습니다.'):''
  if(focused)[...panel.querySelectorAll('button')].find(node=>node.dataset.cli===focused)?.focus()
}

// The notice stays until ×. These versions are then remembered, so only a newer one or another tool brings it back.
const DISMISSED='anthias.cliUpdateDismissed'
let toastState,watcher,watched
function drawToast(){
  const toast=$('#cliToast'),[data,open]=toastState
  const rows=Array.isArray(data.cliUpdates)?data.cliUpdates:[],newer=rows.filter(row=>row.updateAvailable&&!row.managedBy)
  const keys=newer.map(row=>row.name+'@'+row.latest).sort()
  // Where Web Storage is blocked, × holds until the page is loaded again.
  let closed=toast.dataset.closed||''
  try{closed+=','+(window.localStorage.getItem(DISMISSED)||'')}catch{}
  closed=closed.split(',')
  const starting=$('#room').hidden||$('#intro')?.open||$('#firstRunGuide')?.hidden===false
  const updating=data.cliUpdatesBlocked==='updating'||rows.some(row=>row.updating)
  const show=!data.remote&&!data.device&&!starting&&!updating&&keys.some(key=>!closed.includes(key))
  const names=newer.slice(0,3).map(row=>`${CLI_NAMES[row.name]||row.name} ${row.version} → ${row.latest}`).join(', ')
  const text=show?label('AI 도구 업데이트')+' · '+names+(newer.length>3?' '+label(`외 ${newer.length-3}개`):''):''
  const line=toast.querySelector('p'),update=$('#cliToastOpen'),close=$('#cliToastClose')
  // Writing the same words again would make a screen reader repeat them.
  if(line.textContent!==text)line.textContent=text
  toast.classList.toggle('is-open',show)
  update.hidden=close.hidden=!show
  update.onclick=()=>open()
  close.onclick=()=>{
    toast.dataset.closed=keys.join()
    try{window.localStorage.setItem(DISMISSED,keys.join())}catch{}
    drawToast()
  }
}
export function mountCliToast(data,open){
  const toast=$('#cliToast'),dock=$('#dock')
  if(!toast)return
  toastState=[data,open]
  if(watched!==toast){
    watched=toast
    watcher=new window.MutationObserver(drawToast)
    // The message box grows with its text and is gone on the other screens.
    if(window.ResizeObserver)new window.ResizeObserver(()=>toast.style.setProperty('--dock',dock.offsetHeight+'px')).observe(dock)
  }
  // Signing out, the start guide and the first-run cards change without a new state from the server.
  for(const node of [$('#room'),$('#intro'),$('#firstRunGuide')])if(node)watcher.observe(node,{attributes:true,attributeFilter:['hidden','open']})
  drawToast()
}
