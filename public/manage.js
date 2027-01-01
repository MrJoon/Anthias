import {askText} from './ask-text.js'
import {english,label as tr} from './language.js'
import {authorized,viewedProject} from './auth.js'
import {moreHead} from './station.js'
const $=s=>document.querySelector(s)
function add(root,tag,text,cls){
  const node=document.createElement(tag)
  if(text)node.textContent=text
  if(cls)node.className=cls
  root.append(node)
  return node
}
function button(root,text,fn,cls='light'){
  const b=add(root,'button',text,cls)
  b.type='button'
  b.onclick=async()=>{
    b.disabled=true
    try{await fn()}catch(e){window.alert(tr(e.message))}finally{b.disabled=false}
  }
  return b
}
function dialog(title){
  const box=add(document.body,'dialog','','manage-box')
  const head=add(box,'div','','manage-row')
  add(head,'h2',title)
  button(head,'닫기',()=>box.close())
  box.onclose=()=>box.remove()
  box.showModal()
  return box
}
function field(root,label,value='',type='text'){
  const wrap=add(root,'label',label)
  const input=add(wrap,type==='textarea'?'textarea':'input')
  if(type==='checkbox'){input.type=type;input.checked=value;wrap.prepend(input)}
  else{
    if(type!=='textarea')input.type=type
    input.value=value
    if(type==='number')input.min='0'
  }
  return input
}
const sorted=items=>[...items].sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite)||a.name.localeCompare(b.name,'ko'))
// The branch comes from /files, which runs Git, so it is read only while the Projects screen is open.
const branches=new Map()
const branchLoading=new Set()
let openBranch,watchedPage
function paintBranch(id){
  const chip=$('#currentProjectBranch'),branch=branches.get(id)
  if(!chip||chip.dataset.projectId!==id)return
  chip.hidden=!branch
  chip.replaceChildren()
  if(!branch)return
  // A branch name has no spaces, so text with one is the server's note about a detached HEAD.
  if(branch.includes(' ')){add(chip,'span',tr(branch));return}
  add(chip,'code',branch).translate=false
  add(chip,'span',english()?' branch':' 브랜치')
}
async function loadBranch(id,headers){
  if(branchLoading.has(id))return
  branchLoading.add(id)
  try{
    const r=await authorized('/files',{headers:{Accept:'application/json',...headers()}})
    if(!r.ok)return
    const {branch}=await r.json()
    branches.set(id,typeof branch==='string'?branch.trim():'')
    paintBranch(id)
  }catch{}finally{branchLoading.delete(id)}
}
function watchBranch(id,headers){
  const page=$('#toolsPage')
  openBranch=page&&id?()=>{if(!page.hidden)void loadBranch(id,headers)}:null
  if(!openBranch)return
  if(watchedPage!==page){
    watchedPage=page
    new window.MutationObserver(()=>openBranch?.()).observe(page,{attributes:true,attributeFilter:['hidden']})
  }
  if(!branches.has(id))openBranch()
}
const FOLDER='<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3 8V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>'
// Folder, name, path and branch, one status line, and the running tasks at the right.
function projectCard(root,state,{id,name,path}){
  const en=english(),card=add(root,'article','','project-current-card')
  card.dataset.projectId=id||''
  card.setAttribute('aria-label',tr('현재 프로젝트'))
  add(card,'span','','project-icon').innerHTML=FOLDER
  const body=add(card,'div','','project-current-body')
  const head=add(body,'div','','project-card-head')
  add(head,'h2',name,'project-current-name').translate=false
  add(head,'span','지금 쓰는 중','project-badge is-current')
  const where=add(body,'p','','project-where')
  if(path)add(where,'span',path,'project-path').translate=false
  const branch=add(where,'span','','project-branch')
  branch.id='currentProjectBranch'
  branch.dataset.projectId=id||''
  branch.hidden=true
  if(state.sourceDirty){
    const count=Number(state.sourceDirty.count)||0
    const text=count
      ?(en?(count===1?'1 unsaved change':`${count} unsaved changes`)+' · AIs start from the last commit':`저장 안 한 변경 ${count}개 · AI는 마지막 커밋에서 시작해요`)
      :(en?'No uncommitted changes':'변경 사항 없음')+(state.available?.length?(en?' · Ready for AI':' · AI에게 맡길 준비가 됐어요'):'')
    const line=add(body,'p','','project-status '+(count?'is-warn':'is-ok'))
    line.dataset.meta='dirty'
    if(!count)add(line,'span','✓','check-icon').setAttribute('aria-hidden','true')
    add(line,'span',text)
  }
  const running=Array.isArray(state.jobs)?state.jobs.filter(j=>j.status==='실행 중').length:0
  const side=add(card,'div','','project-running')
  side.dataset.meta='running'
  add(side,'span','진행 중인 작업')
  add(side,'b',en?String(running):running+'개')
  return body
}
function ago(date){
  const days=Math.floor((Date.now()-date)/86400000),en=english()
  return days<1?(en?'today':'오늘'):en?days+(days===1?' day ago':' days ago'):days+'일 전'
}
// A closed row that stays open while the screen is drawn again.
function moreRow(root,id,title,hint){
  const row=add(root,'details','','more-row')
  row.id=id
  row.open=root.dataset[id]==='yes'
  row.ontoggle=()=>{if(row.isConnected)root.dataset[id]=row.open?'yes':'no'}
  moreHead(row,title,hint)
  return row
}
// The server refuses a longer file, so it is not read first.
const HISTORY_BYTES=20*1024*1024
const HISTORY_TOO_LARGE='파일이 너무 큽니다. 대화 기록은 20MB까지 가져올 수 있습니다.'
function download(root,name,text){
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'}))
  const a=add(root,'a')
  a.href=url;a.download=name;a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
const localDay=(date=new Date())=>[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
const CLEAN_WARNING='변경 없는 임시 작업본만 정리합니다. 해당 작업은 재개할 수 없습니다. 원본 프로젝트는 유지됩니다.'
const LINKED={claude:'Claude Code',codex:'Codex'}
const LINKED_NOTE='사용자와 AI가 주고받은 글만 이 컴퓨터에서 읽고, 인증 키로 보이는 글과 홈 폴더는 가립니다. 있던 대화를 최근 것부터 모두 가져오고 새 메시지도 이어서 보여 줍니다. 이 PC 기록도 함께 보기를 켠 폴더의 모델과 토큰 수를 집계합니다. Claude Code와 Codex의 파일은 바꾸지 않습니다. 같은 프로젝트의 다른 대화에서 요청할 때 짧은 요약이 AI에게 전달될 수 있으며, 설정의 다른 대화 참고에서 끌 수 있습니다.'
// Tells which chats could not be read. `told` is the earlier answer, whose skipped logs were already mentioned.
function reportUnread(found={},told={}){
  for(const [tool,{status,skipped}] of Object.entries(found)){
    if(status==='unreadable')window.alert(tr(`${LINKED[tool]} 대화 폴더를 읽을 수 없어 건너뛰었습니다.`))
    else if(skipped&&skipped!==told[tool]?.skipped)window.alert(tr(`읽을 수 없는 ${LINKED[tool]} 기록 ${skipped}개를 건너뛰었습니다.`))
  }
}
async function sendLinked(id,values,told){
  const r=await authorized('/manage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'linkedChats',projectId:viewedProject(),id,...values})})
  if(!r.ok)throw Error('함께 보기 설정을 바꾸지 못했습니다. 프로젝트를 확인하고 다시 시도하세요.')
  const answer=await r.json()
  reportUnread(answer.found,told)
  return answer
}
// What the answer to registering a folder says about chats that are already on this computer. The question about
// Claude Code and Codex comes once per tool: either answer is saved with the project.
export async function afterRegister({id,earlier,linked={},linkedChats={}}){
  if(earlier?.chats)window.alert(tr(`이전 Anthias 대화 ${earlier.chats}개를 가져왔습니다`))
  if(earlier?.failed)window.alert(tr('이전 Anthias 대화 일부를 읽지 못해 건너뛰었습니다.'))
  const open=Object.keys(LINKED).filter(tool=>typeof linkedChats[tool]!=='boolean')
  reportUnread(Object.fromEntries(open.filter(tool=>linked[tool]).map(tool=>[tool,linked[tool]])))
  const found=open.filter(tool=>linked[tool]?.count>0||linked[tool]?.limited)
  if(!found.length)return
  const box=dialog('다른 도구의 대화')
  const counts=found.filter(tool=>linked[tool].count).map(tool=>`${LINKED[tool]} 대화 ${linked[tool].count}개`).join(', ')
  if(counts)add(box,'p',tr(`이 폴더에서 ${counts}를 찾았습니다. Anthias에서 함께 볼까요?`))
  for(const tool of found)if(linked[tool].limited)
    add(box,'p',tr(`${LINKED[tool]} 기록은 일부만 확인했습니다. 함께 보기를 선택하면 나머지 기록도 확인합니다.`))
  const picks=found.map(tool=>[tool,field(box,LINKED[tool],true,'checkbox')])
  add(box,'p',LINKED_NOTE)
  const row=add(box,'div','','actions')
  await new Promise(resolve=>{
    box.addEventListener('close',resolve)
    const answer=async choose=>{
      await sendLinked(id,{linkedChats:Object.fromEntries(picks.map(([tool,input])=>[tool,choose&&input.checked]))},linked)
      box.close()
      window.dispatchEvent(new window.Event('online'))
    }
    button(row,'함께 보기',()=>answer(true),'primary')
    button(row,'안 함',()=>answer(false))
  })
}
export function mountManagement(state,headers,refresh,post,selectView){
  const {projectId,projects=[],remote}=state
  const en=english()
  if(remote)openBranch=null
  async function send(action,values={}){
    const r=await authorized('/manage',{method:'POST',headers:{'Content-Type':'application/json',...headers()},body:JSON.stringify({action,projectId,...values})})
    if(!r.ok)throw Error(r.status===409?'작업 중이거나 프로젝트가 변경되었습니다.':({repos:'gh 설치와 GitHub 로그인을 확인하세요.',clone:'저장소 권한과 대상 경로를 확인하세요. 실패한 폴더가 남아 있을 수 있습니다.',create:'이름이 중복되거나 유효하지 않습니다. 저장 위치도 확인하세요.',install:'npm 설치 실패. 프로젝트와 네트워크를 확인하세요.',deletePreview:'폴더 상태를 확인하지 못했습니다. 폴더가 있는지 확인하세요.',deleteFolder:r.status===422?'폴더를 휴지통으로 옮기지 못했습니다. 폴더와 프로젝트는 그대로 있습니다.':'프로젝트 이름과 폴더 상태를 확인하세요.',restore:'백업 형식 또는 설정값을 확인하세요.',historyImport:r.status===413?HISTORY_TOO_LARGE:'대화 기록 파일이 아니거나 형식이 맞지 않습니다.'})[action]||'입력값과 작업 상태를 확인하세요.')
    const data=await r.json()
    if(!['repos','environment','export','historyExport','storage','deletePreview'].includes(action))await refresh()
    return data
  }
  function linkedSwitches(parent,project){
    for(const [tool,name] of Object.entries(LINKED)){
      const input=field(parent,name+' 대화 함께 보기',project.linkedChats?.[tool]===true,'checkbox')
      input.dataset.linked=tool
      if(input.checked&&state.linkedProblems?.[tool])
        add(parent,'p',`읽을 수 없는 ${name} 기록 ${state.linkedProblems[tool]}개를 건너뛰고 있습니다. 이 컴퓨터의 파일 권한을 확인하세요.`)
      input.onchange=async()=>{
        const on=input.checked
        input.disabled=true
        try{
          // Off takes effect first. What was brought in stays until the question is answered.
          const {kept}=await sendLinked(project.id,{linkedChats:{[tool]:on}})
          if(!on&&kept&&window.confirm(tr(`이미 가져온 ${name} 대화를 목록에서 지울까요? ${name}의 원래 대화는 그대로 남습니다.`)))
            await sendLinked(project.id,{linkedChats:{[tool]:false},remove:true})
        }catch(e){window.alert(tr(e.message))}
        await refresh()
      }
    }
  }
  const change=async id=>{
    if(remote){
      if(await post('/switch-request',{projectId,id}))window.alert(tr('PC에 전환을 요청했습니다. 승인 후 새 접속 키로 다시 연결하세요.'))
    }else await selectView(id)
  }
  const designate=id=>{
    if(window.confirm(tr('외부 접속에 사용할 프로젝트를 바꾸면 현재 외부 접속 키가 모두 만료됩니다. 변경할까요?')))
      return post('/project',{action:'default',id})
  }
  const summary=new Map((state.projectSummary||[]).map(p=>[p.id,p]))
  const projectLabel=p=>{
    const {active=0,attention=0}=summary.get(p.id)||{}
    const counts=[]
    if(p.id!==projectId){
      if(active)counts.push(english()?`${active} running`:`실행 중 ${active}`)
      if(attention)counts.push(english()?`${attention} need attention`:`확인 필요 ${attention}`)
    }
    if(p.id===state.defaultProjectId)counts.push(tr('외부 접속 기본값'))
    return [(p.favorite?'★ ':'')+p.name,...counts].join(' · ')
  }
  function uploadButton(parent,created){
    button(parent,created?(en?'Upload files to '+created.name:created.name+'에 파일 업로드'):'파일 업로드',()=>{
      const box=dialog((created?.name||state.project)+' · '+tr('파일 업로드'))
      add(box,'p','PC 프로젝트의 anthias-uploads 폴더에 저장합니다. 파일당 10MB, 전체 100MB·100개까지 가능합니다. 같은 이름은 건너뜁니다.')
      add(box,'p','이 프로젝트에서 요청을 @uploads 로 시작하면 폴더 전체를 AI 작업에 포함합니다. 민감한 자료는 올리지 마세요.')
      const input=field(box,'파일 선택','','file')
      input.multiple=true
      input.style.maxWidth='100%'
      const results=add(box,'div')
      results.setAttribute('aria-live','polite')
      button(box,'업로드',async()=>{
        const files=Array.from(input.files)
        if(!files.length)throw Error('파일을 선택하세요.')
        results.replaceChildren()
        for(const file of files){
          const row=add(results,'p',file.name+' · '+tr('전송 중'))
          if(file.size>10485760){row.textContent=file.name+' · '+tr('10MB 초과');continue}
          const data=await new Promise((resolve,reject)=>{
            const reader=new FileReader()
            reader.onload=()=>resolve(reader.result.split(',')[1])
            reader.onerror=()=>reject(Error('파일을 읽을 수 없습니다.'))
            reader.readAsDataURL(file)
          })
          const r=await authorized('/upload',{method:'POST',headers:{'Content-Type':'application/json',...headers()},
            body:JSON.stringify({projectId,createdId:created?.id,name:file.name,data})})
          row.textContent=file.name+' · '+tr(r.ok?'저장 완료':({409:'동일한 파일이 있거나 대상이 바뀌었습니다.',413:'저장 한도 초과',403:'업로드 권한이 없습니다.',401:'다시 로그인하세요.'})[r.status]||'파일 이름과 폴더를 확인하세요.')
        }
      },'primary')
    })
  }
  const canRemove=p=>p.id!==projectId&&p.id!==state.defaultProjectId
  // Only the folder of a project Anthias made can go to the Trash, and only from this computer.
  function removeProject(p){
    const box=dialog('프로젝트 제거')
    box.dataset.removeProject=p.id
    add(box,'strong',p.name).translate=false
    if(p.root)add(box,'p',p.root,'project-path').translate=false
    const made=!state.device&&['created','cloned'].includes(p.origin)
    const soft=add(box,'section')
    if(made)add(soft,'h3','Anthias에서만 제거')
    add(soft,'p','Anthias에서만 제거합니다. 폴더와 대화 기록, Orca·Cursor 원본은 그대로 남고, 같은 폴더를 다시 등록하면 기록이 다시 붙습니다.')
    const row=add(soft,'div','','actions')
    button(row,'제거',async()=>{await send('remove',{id:p.id});box.close()},'primary')
    button(row,'취소',()=>box.close())
    if(!made)return
    const hard=add(box,'section','','project-trash')
    add(hard,'h3','폴더까지 휴지통으로')
    add(hard,'p','폴더를 이 컴퓨터의 휴지통으로 옮기고 Anthias에서도 제거합니다.')
    const facts=add(hard,'div')
    facts.setAttribute('role','status')
    add(facts,'p','폴더 상태를 확인하는 중')
    const records=field(hard,'대화 기록도 삭제',false,'checkbox')
    const name=field(hard,'확인을 위해 프로젝트 이름을 그대로 입력하세요')
    name.autocomplete='off'
    name.placeholder=p.name
    name.translate=false
    let checked=false
    const go=button(add(hard,'div','','actions'),'폴더를 휴지통으로 옮기기',async()=>{
      if(!checked||name.value!==p.name)return
      name.disabled=records.disabled=true
      try{
        const {incomplete}=await send('deleteFolder',{id:p.id,confirm:name.value,records:records.checked})
        box.close()
        if(incomplete)window.alert(tr('폴더는 휴지통으로 옮겼지만 대화 기록이나 목록을 모두 정리하지 못했습니다.'))
      }finally{name.disabled=records.disabled=false}
    },'danger')
    const ready=()=>{go.disabled=!checked||name.value!==p.name}
    name.oninput=ready
    ready()
    void send('deletePreview',{id:p.id}).then(({dirty,unpushed,size,sizeLimited})=>{
      facts.replaceChildren()
      if(dirty)add(facts,'p',`커밋하지 않은 변경 ${dirty}개가 있습니다.`,'project-status is-warn')
      if(unpushed==='no remote')add(facts,'p','원격 저장소가 없어 커밋이 이 폴더에만 있습니다.','project-status is-warn')
      else if(unpushed)add(facts,'p',`원격 저장소에 없는 커밋 ${unpushed}개가 있습니다.`,'project-status is-warn')
      if(!dirty&&!unpushed)add(facts,'p','커밋하지 않은 변경과 푸시하지 않은 커밋이 없습니다.','project-status is-ok')
      const mb=(size/1048576).toFixed(1)
      add(facts,'p',`폴더 크기 ${mb}MB${sizeLimited?' 이상':''}`)
      checked=true
      ready()
    },error=>{facts.replaceChildren();add(facts,'p',error.message,'project-status is-warn')})
  }
  const quick=$('#quickRepo'), choices=remote?state.choices||[]:sorted(projects)
  quick.hidden=!choices.length
  quick.replaceChildren(new Option(remote?tr('전환 요청')+' · '+state.project:projectLabel(projects.find(p=>p.id===projectId)||{id:projectId,name:state.project}),''),...choices.filter(p=>p.id!==projectId).map(p=>new Option(projectLabel(p),p.id)))
  quick.onchange=()=>{const id=quick.value;quick.value='';if(id)void change(id)}
  const manager=$('#projectManager'),advanced=$('#projectAdvancedBody'),backup=$('#settingsBackup'),notice=$('#switchNotice')
  const options=$('#creationSettings')
  options.hidden=backup.hidden=$('#threadManage').hidden=remote
  manager.hidden=false
  manager.replaceChildren()
  advanced.replaceChildren()
  // The row itself is in the page, so forms and tools inside it survive a redraw.
  const advancedRow=$('#projectAdvanced')
  advancedRow.ontoggle=()=>{manager.dataset.advOpen=advancedRow.open?'yes':'no'}
  advancedRow.querySelector('.more-hint').hidden=!!remote
  notice.hidden=true
  if(remote){
    const mode=state.creationMode||'off'
    const pending=state.creationResult?.status==='pending'
    const currentCard=projectCard(manager,state,{id:projectId,name:state.project})
    const actions=add(currentCard,'div','','actions project-card-actions')
    const create=button(actions,'새 프로젝트 만들기',()=>{
      const box=dialog('새 프로젝트 만들기')
      const name=field(box,'프로젝트 이름')
      name.maxLength=60
      name.placeholder='예: 나의 첫 앱'
      add(box,'p','PC에 지정된 폴더 안에 새 Git 프로젝트를 만듭니다. 전환은 PC에서 승인합니다.')
      const error=add(box,'p')
      error.setAttribute('role','alert')
      button(box,mode==='direct'?'바로 만들기':'PC에 생성 요청',async()=>{
        const r=await authorized('/project-create',{method:'POST',headers:{'Content-Type':'application/json',...headers()},body:JSON.stringify({projectId,name:name.value.trim()})})
        if(!r.ok){
          error.textContent=r.status===409?'진행 중인 요청이나 같은 이름의 폴더가 있습니다.':r.status===400?'이름과 저장 위치를 확인하세요. 경로는 입력할 수 없습니다.':'PC에서 접속 권한을 확인하세요.'
          return
        }
        box.close()
        await refresh()
      },'primary')
      name.focus()
    },'primary')
    create.disabled=!state.grant||mode==='off'||pending
    if(state.grant?.direct&&!state.device)uploadButton(actions)
    add(currentCard,'p',state.requestsBlocked?'현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.':!state.grant?'조회 전용입니다. 요청 권한으로 다시 접속하세요.':mode==='off'?'PC의 설정 → 고급 → 원격 프로젝트 생성에서 허용할 수 있습니다.':mode==='direct'?'PC에 지정된 폴더에 즉시 생성됩니다.':'이름을 입력하면 PC에서 승인한 뒤 생성합니다.')
    const result=state.creationResult
    if(result)add(currentCard,'p',result.name+' · '+tr(({pending:'PC 승인 대기 중',created:'생성 완료. PC에서 전환을 승인하면 새 키로 다시 접속하세요.',denied:'PC에서 요청을 거절했습니다.'})[result.status]))
    if(result?.status==='created'&&mode!=='off')uploadButton(actions,result)
    if(choices.length){
      const otherSection=add(manager,'section','','project-other-section')
      add(otherSection,'h2','다른 프로젝트')
      const grid=add(otherSection,'div','','project-card-grid')
      for(const p of choices){
        const card=add(grid,'article','','project-card')
        card.dataset.projectId=p.id
        const nameNode=add(card,'strong',p.name)
        nameNode.translate=false
        button(card,'이 프로젝트로 바꾸기',()=>change(p.id),'light project-switch-btn')
      }
    }
    if(state.requestsBlocked){
      notice.hidden=false
      notice.textContent=tr('현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.')
    }
    return
  }
  options.hidden=backup.hidden=!!state.device
  const current=projects.find(p=>p.id===projectId)
  const configure=()=>{
    const box=dialog('원격 프로젝트 생성')
    add(box,'p',english()?'Applies to users with request access to '+state.project+'. Read-only users cannot create projects.':state.project+'에 요청 권한으로 접속한 사용자에게 적용됩니다. 조회 전용 사용자는 만들 수 없습니다.')
    const mode=add(add(box,'label','생성 권한'),'select')
    mode.append(new Option('차단','off'),new Option('매번 PC에서 승인','ask'),new Option('즉시 생성','direct'))
    mode.value=current?.creation?.mode||'direct'
    const root=field(box,'PC의 저장 폴더 · 기본값은 자동 생성',state.creationFolder)
    add(box,'p','다른 위치를 쓰려면 기존 폴더의 절대 경로를 입력하세요. 생성 후 프로젝트 전환은 별도로 승인합니다.')
    if(current?.policy?.allowRemote===false)add(box,'p','프로젝트 설정에서 외부 작업 요청을 허용해야 합니다.')
    button(box,'저장',async()=>{
      await send('creationPolicy',{mode:mode.value,root:root.value.trim()})
      box.close()
    },'primary')
  }
  options.replaceChildren()
  add(options,'h2','원격 프로젝트 생성')
  button(options,({ask:'매번 PC에서 승인',off:'차단',direct:'즉시 생성'})[current?.creation?.mode||'direct']+' · 변경',configure)
  if(state.creationRequest){
    const {name,id}=state.creationRequest
    notice.hidden=false
    notice.replaceChildren()
    add(notice,'strong',tr('새 프로젝트 생성 요청')+' · '+name)
    add(notice,'span',state.creationFolder)
    button(notice,'생성 승인',()=>send('creationDecision',{id,approve:true}))
    button(notice,'거절',()=>send('creationDecision',{id,approve:false}))
  }
  const requested=projects.find(p=>p.id===state.switchRequest)
  if(requested){
    notice.hidden=false
    notice.replaceChildren()
    add(notice,'strong',tr('외부 전환 요청')+' · '+requested.name)
    button(notice,'외부 접속에 사용할 프로젝트로 지정',()=>designate(requested.id))
    button(notice,'거절',()=>send('dismiss'))
  }
  const repo=$('#repo'), prev=repo.value
  repo.replaceChildren(...sorted(projects).map(p=>new Option(projectLabel(p)+(p.root?' · '+p.root:''),p.id)))
  repo.value=projects.some(p=>p.id===prev)?prev:projectId
  manager.replaceChildren()
  function creation(clone){
    const box=dialog(clone?'GitHub에서 가져오기':'새 프로젝트')
    let slug
    if(clone){
      slug=field(box,'저장소 · 소유자/이름')
      button(box,'내 저장소 불러오기',async()=>{
        const {repos}=await send('repos')
        const list=add(box,'select')
        list.setAttribute('aria-label','GitHub 저장소')
        list.append(new Option('저장소 선택',''),...repos.map(r=>new Option(r,r)))
        list.onchange=()=>slug.value=list.value
      })
    }
    const name=clone&&!state.device?null:field(box,'프로젝트 이름')
    const path=field(box,clone?'새 폴더의 절대 경로':'저장할 상위 폴더 (선택)')
    if(state.device)path.parentNode.hidden=true
    if(name){
      name.maxLength=60
      name.placeholder='예: 나의 첫 앱'
      path.placeholder=state.creationFolder
      name.focus()
    }
    add(box,'p',clone?'gh 계정으로 복제합니다. 기존 폴더는 덮어쓰지 않습니다.':'새 폴더에 main 브랜치와 빈 첫 커밋을 만듭니다.')
    button(box,clone?'복제하고 등록':'만들고 등록',async()=>{
      const {id}=await send(clone?'clone':'create',clone?{path:path.value.trim(),name:name?.value.trim(),slug:slug.value.trim()}:{name:name.value.trim(),parent:path.value.trim()})
      box.close()
      await change(id)
    },'primary')
  }
  const topNew=$('#newProjectTop')
  if(topNew){
    topNew.hidden=false
    topNew.onclick=()=>creation(false)
  }

  projectCard(manager,state,{id:projectId,name:(current?.favorite?'★ ':'')+(current?.name||state.project||''),path:current?.root})
  paintBranch(projectId)
  watchBranch(projectId,headers)

  // Other projects as cards with 이 프로젝트로 바꾸기
  const others=sorted(projects).filter(p=>p.id!==projectId)
  if(others.length){
    const otherSection=add(manager,'section','','project-other-section')
    add(otherSection,'h2','다른 프로젝트')
    const grid=add(otherSection,'div','','project-card-grid')
    for(const p of others){
      const card=add(grid,'article','','project-card')
      card.dataset.projectId=p.id
      add(card,'strong',(p.favorite?'★ ':'')+p.name).translate=false
      if(p.root)add(card,'small',p.root,'project-path').translate=false
      const {active=0,attention=0,changes=[]}=summary.get(p.id)||{}
      const applied=Math.max(0,...changes.map(c=>Number(c.date)||0))
      const status=[active&&(en?`${active} running`:`실행 중 ${active}건`),attention&&(en?`${attention} need attention`:`확인 필요 ${attention}건`)].filter(Boolean).join(' · ')
        ||(applied?(en?'Last applied task · ':'마지막으로 반영한 작업 · ')+ago(applied):'진행 중인 작업 없음')
      add(card,'small',status,'project-card-status'+(attention?' is-warn':active?' is-active':''))
      const row=add(card,'div','','project-card-buttons')
      button(row,'이 프로젝트로 바꾸기',()=>change(p.id),'light project-switch-btn')
      const remove=button(row,'제거',()=>removeProject(p),'light project-remove-btn')
      remove.setAttribute('aria-label',p.name+' '+tr('제거'))
      remove.disabled=!canRemove(p)
      if(remove.disabled)remove.title=tr('외부 접속에 사용할 프로젝트는 제거할 수 없습니다.')
    }
  }

  const copies=moreRow(manager,'projectCopies','AI 작업용 사본','원본을 건드리지 않고 AI가 따로 작업하는 공간')
  const storageSection=add(copies,'section','','project-adv-section')
  add(storageSection,'h3','임시 작업본 · 저장 공간')
  add(storageSection,'p',CLEAN_WARNING,'project-clean-warn')
  const storageRow=add(storageSection,'div','','actions')
  button(storageRow,'저장 공간',async()=>{
    const {ids,logs}=await send('storage')
    const box=dialog('저장 공간 정리')
    add(box,'p',CLEAN_WARNING)
    button(box,english()?'Clean temporary work copies ('+ids.length+')':'임시 작업본 '+ids.length+'개 정리',async()=>{if(confirm(tr('임시 작업본을 삭제할까요?'))){await send('clean',{ids});box.close()}}).disabled=!ids.length
    button(box,english()?'Clean step logs ('+logs+')':'단계 로그 '+logs+'개 정리',async()=>{if(confirm(tr('답변과 사용량을 남기고 종료된 작업의 단계 로그를 삭제할까요?'))){await send('logs');box.close()}}).disabled=!logs
  })

  const ownSection=add(advanced,'section','','project-adv-section')
  add(ownSection,'h3','현재 프로젝트')
  const ownRow=add(ownSection,'div','','actions')
  uploadButton(ownRow)
  if(!state.device&&current)button(ownRow,'프로젝트 설정',()=>{
    const box=dialog(current.name+(english()?' settings':' 설정')), p=current.policy||{}
    const agent=add(add(box,'label','자동 배정 시 선호 AI'),'select')
    agent.append(new Option('공통 설정',''),...state.providers.map(v=>new Option(v.name+(v.ready?'':' · '+tr(v.status)),v.name)))
    agent.value=p.preferred||''
    const rules=field(box,'작업 규칙 · AI에 전달되므로 비밀값은 제외하세요',p.rules,'textarea')
    rules.maxLength=1500
    const tokens=field(box,'작업별 토큰 상한 · 0은 제한 없음',p.tokens||0,'number')
    const usd=field(box,'작업별 USD 상한 · 호출 사이에 확인',p.usd||0,'number')
    usd.step='any'
    const allow=field(box,'외부 작업 요청 허용',p.allowRemote!==false,'checkbox')
    const listed=field(box,'외부 전환 요청 목록에 이름 공개',!!p.listed,'checkbox')
    const saved=(state.screenPages||[]).join(' ')
    const pages=field(box,'확인할 주소 · 작업 전후 화면을 찍을 곳, 최대 3개를 띄어쓰기로 구분',saved)
    pages.placeholder='/ /login'
    pages.translate=false
    button(box,'저장',async()=>{
      await send('policy',{id:projectId,policy:{preferred:agent.value,rules:rules.value,tokens:Number(tokens.value),usd:Number(usd.value),allowRemote:allow.checked,listed:listed.checked}})
      const wanted=pages.value.split(/[\s,]+/).filter(Boolean)
      if(wanted.join(' ')!==saved){
        const r=await authorized('/screen-check',{method:'POST',headers:{'Content-Type':'application/json',...headers()},body:JSON.stringify({projectId,pages:wanted})})
        if(!r.ok)throw Error('확인할 주소는 /로 시작해야 하고 3개까지 쓸 수 있습니다.')
        await refresh()
      }
      box.close()
    },'primary')
  })

  if(projects.length){
    const listSection=add(advanced,'section','','project-adv-section')
    add(listSection,'h3','등록한 프로젝트')
    for(const p of sorted(projects)){
      const row=add(listSection,'div','','manage-row')
      const nameNode=add(row,'strong',p.name)
      nameNode.translate=false
      if(p===current)add(row,'span','현재','project-badge')
      if(p.id===state.defaultProjectId)add(row,'span','외부 접속 기본값','project-badge')
      const update=async(action,extra)=>{await send(action,{id:p.id,...extra})}
      button(row,p.favorite?'★ 해제':'☆ 즐겨찾기',()=>update('favorite'))
      button(row,'이름 변경',async()=>{const name=await askText(tr('표시 이름'),p.name);if(name)return update('rename',{name})})
      if(canRemove(p))button(row,'등록 해제',()=>removeProject(p))
      if(!state.device)linkedSwitches(row,p)
    }
  }

  const toolsSection=add(advanced,'section','','project-adv-section')
  add(toolsSection,'h3','추가 관리')
  const extraRow=add(toolsSection,'div','','actions')
  button(extraRow,'GitHub 가져오기',()=>creation(true))
  button(extraRow,'외부 접속에 사용할 프로젝트로 지정',()=>designate(projectId)).disabled=projectId===state.defaultProjectId
  if(!state.device)button(extraRow,'원격 생성 권한',configure)
  button(extraRow,'환경 점검',async()=>{
    const env=await send('environment'), box=dialog('개발 환경')
    add(box,'p','Node '+env.node)
    for(const [label,key] of [['package.json','package'],['package-lock.json','lock'],['node_modules','modules']])add(box,'p',label+' · '+(english()?(env[key]?'Found':'Missing'):(env[key]?'있음':'없음')))
    if(env.package)button(box,'npm 의존성 설치',async()=>{
      if(!confirm(tr('현재 프로젝트에서 npm install --ignore-scripts를 실행합니다. 잠금 파일과 설치 폴더가 변경될 수 있습니다.')))return
      await send('install')
      add(box,'p','설치 완료 · 설치 스크립트는 실행하지 않았습니다.')
    })
  })
  $('#threadManage').onclick=()=>{
    const box=dialog('대화 관리')
    const query=field(box,'보관한 대화 포함 검색')
    const list=add(box,'div')
    const seen=new Set()
    for(const j of state.jobs){
      const session=j.session||'기본'
      if(seen.has(session))continue
      seen.add(session)
      const row=add(list,'div','','manage-row')
      const label=/^새 대화 · \d+$/.test(session)?state.jobs.findLast(x=>x.session===session).prompt.slice(0,36):session
      add(row,'strong',label)
      const update=async(action,value,name)=>{
        await send('thread',{thread:{session,action,value,name}})
        box.close()
        if(['rename','delete'].includes(action))window.dispatchEvent(new window.CustomEvent('anthias:thread-changed',{detail:{from:session,to:name}}))
        if($('#session').value===session&&['rename','delete','archived'].includes(action)){
          $('#session').value=name||'새 대화 · '+Date.now()
          $('#session').dispatchEvent(new window.Event('change'))
        }
      }
      button(row,j.pinned?'고정 해제':'고정',()=>update('pinned',!j.pinned))
      button(row,'이름 변경',async()=>{const name=await askText(tr('새 대화 이름'),label);if(name)return update('rename',null,name.trim())})
      button(row,j.archived?'복원':'보관',()=>update('archived',!j.archived))
      button(row,'삭제',()=>{if(confirm(tr('대화와 사용량 기록을 삭제합니다. 작업 폴더는 유지됩니다.')))return update('delete')})
    }
    query.oninput=()=>{for(const row of list.children)row.hidden=!row.firstChild.textContent.toLowerCase().includes(query.value.toLowerCase())}
  }
  backup.replaceChildren()
  add(backup,'h2','AI 설정 백업')
  const row=add(backup,'div','','manage-row')
  button(row,'백업 다운로드',async()=>download(row,'anthias-settings.json',JSON.stringify(await send('export'),null,2)))
  const file=add(row,'input')
  file.type='file';file.accept='.json';file.hidden=true
  button(row,'백업 복원',()=>file.click())
  file.onchange=async()=>{
    try{
      if(!file.files[0]||file.files[0].size>16000)throw Error()
      const backup=JSON.parse(await file.files[0].text())
      if(confirm(tr('공통 AI 선택, 활성화, 선호도 및 한도 설정을 덮어쓸까요?'))){await send('restore',{backup});window.alert(tr('복원 완료'))}
    }catch{window.alert(tr('파일 형식 또는 작업 상태를 확인하세요.'))}
  }
  add(backup,'h2','대화 기록 옮기기')
  add(backup,'p','지금 보는 프로젝트의 끝난 대화를 파일로 내보내 다른 컴퓨터에서 볼 수 있습니다. 설정과 인증 키, 코드 변경은 들어가지 않습니다.')
  const historyRow=add(backup,'div','','manage-row')
  button(historyRow,'대화 기록 내보내기',async()=>{
    const history=await send('historyExport')
    const name=String(history.project?.name||state.project||'').replace(/[\x00-\x1f\\/:*?"<>|]+/g,'-').trim()
    download(historyRow,`anthias-history-${name||'project'}-${localDay()}.json`,JSON.stringify(history))
    if(history.omitted)window.alert(tr(`파일이 너무 커서 오래된 대화 ${history.omitted}개는 뺐습니다.`))
  })
  if(current){
    add(backup,'h2','다른 도구의 대화')
    add(backup,'p',LINKED_NOTE)
    linkedSwitches(add(backup,'div','','manage-row'),current)
  }
  const historyFile=add(historyRow,'input')
  historyFile.type='file';historyFile.accept='.json';historyFile.hidden=true
  historyFile.setAttribute('aria-label',tr('대화 기록 가져오기'))
  const pick=button(historyRow,'대화 기록 가져오기',()=>historyFile.click())
  historyFile.onchange=async()=>{
    const chosen=historyFile.files[0]
    if(!chosen)return
    pick.disabled=true
    try{
      if(chosen.size>HISTORY_BYTES)throw Error(HISTORY_TOO_LARGE)
      let history
      try{history=JSON.parse(await chosen.text())}catch{throw Error('대화 기록 파일이 아니거나 형식이 맞지 않습니다.')}
      const {jobs}=await send('historyImport',{history})
      window.alert(tr(jobs?`대화 ${jobs}개를 가져왔습니다`:'새로 가져올 대화가 없습니다'))
    }catch(e){window.alert(tr(e.message))}
    finally{pick.disabled=false;historyFile.value=''}
  }
}
