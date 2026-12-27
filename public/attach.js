import {authorized} from './auth.js'

const MAX_FILES=10,MAX_BYTES=10*1024*1024
const $=q=>document.querySelector(q)
const en=()=>document.documentElement.lang==='en'
const t=(ko,english)=>en()?english:ko
let state,project,form,tray,input,status
let noticeTimer,noticeItem
const bySession=new Map()
const keyOf=(name,id=project)=>id+'\n'+name
const currentSession=()=>keyOf($('#session')?.value?.trim()||'기본')
function itemsOf(key=currentSession()){
  let list=bySession.get(key)
  if(!list){list=[];bySession.set(key,list)}
  return list
}

const allowed=()=>state&&!state.requestsBlocked&&(!state.remote||!!state.grant?.direct)
const size=n=>n<1048576?Math.max(1,Math.round(n/1024))+' KB':(n/1048576).toFixed(1)+' MB'

// A clipboard that holds nothing but absolute paths, one per line.
export function pathsIn(text){
  const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  if(!lines.length||lines.length>MAX_FILES)return []
  const paths=lines.map(line=>{
    const quoted=/^(['"])(.*)\1$/.exec(line)
    const value=quoted?quoted[2]:line
    if(/^[a-z]:\\/i.test(value)||/^file:\/\//i.test(value))return value
    return /^(\/|~\/)[^/\s]/.test(value)?quoted?value:value.replace(/\\(.)/g,'$1'):null
  })
  return paths.every(Boolean)?paths:[]
}
function say(text='',temporaryFor){
  clearTimeout(noticeTimer)
  noticeItem=temporaryFor
  status.textContent=text
  status.hidden=!text
  if(noticeItem)noticeTimer=setTimeout(()=>say(),3000)
}
function draw(){
  if(!tray)return
  const items=itemsOf(currentSession())
  tray.hidden=!items.length
  tray.replaceChildren(...items.map(item=>{
    const li=document.createElement('li')
    li.className='attach-chip'+(item.error?' failed':'')
    if(item.preview){
      const img=document.createElement('img')
      img.src=item.preview;img.alt=''
      li.append(img)
    }
    const text=document.createElement('span'),name=document.createElement('b'),note=document.createElement('small')
    name.textContent=item.name
    note.textContent=item.error||(item.id?size(item.size):t('올리는 중…','Uploading…'))
    text.append(name,note)
    const remove=document.createElement('button')
    remove.type='button';remove.className='light';remove.textContent='×'
    remove.setAttribute('aria-label',item.name+' '+t('첨부 제거','remove attachment'))
    remove.onclick=()=>drop(item)
    li.append(text,remove)
    return li
  }))
}
function forget(item,sessionKey=currentSession()){
  if(item.preview)URL.revokeObjectURL?.(item.preview)
  const list=bySession.get(sessionKey)
  if(list)bySession.set(sessionKey,list.filter(i=>i!==item))
}
function drop(item){
  const sessionKey=currentSession()
  forget(item,sessionKey)
  say()
  draw()
  const target=project
  void item.done.then(()=>item.id&&target===project&&send({discard:item.id})).catch(()=>{})
  form.querySelector('textarea').focus()
}
function clearSession(sessionKey=currentSession()){
  const list=bySession.get(sessionKey)
  if(list)for(const item of [...list])forget(item,sessionKey)
  bySession.delete(sessionKey)
  if(sessionKey===currentSession()){say();draw()}
}
function clearAll(){
  for(const [key,list] of [...bySession.entries()]){
    for(const item of [...list])forget(item,key)
  }
  bySession.clear()
  say()
  draw()
}
const send=(body,target=project)=>authorized('/upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:target,staged:true,...body})})
const encode=file=>new Promise((resolve,reject)=>{
  const reader=new window.FileReader()
  reader.onload=()=>resolve(String(reader.result).split(',')[1]||'')
  reader.onerror=()=>reject(Error())
  reader.readAsDataURL(file)
})
async function upload(item,body){
  const target=project
  try{
    const r=await send(await body(),target)
    if(r.status!==201)throw Error(({401:t('다시 로그인하세요','Sign in again'),403:t('첨부 권한 없음','Not allowed'),409:t('프로젝트가 바뀌었습니다','Project changed'),413:t('10MB 초과','Over 10 MB')})[r.status]||t('첨부할 수 없는 파일','Cannot attach this file'))
    Object.assign(item,await r.json())
  }catch(e){item.error=e.message||t('파일을 읽을 수 없습니다','Could not read the file')}
  draw()
}
function room(count,sessionKey=currentSession()){
  if(!allowed()){
    say(t('현재 접속 권한으로는 파일을 첨부할 수 없습니다.','Your access does not allow attachments.'))
    return false
  }
  if(itemsOf(sessionKey).length+count>MAX_FILES){
    say(t('파일은 한 번에 10개까지 첨부할 수 있습니다.','You can attach up to 10 files.'))
    return false
  }
  say()
  return true
}
export function addFiles(files){
  const list=Array.from(files||[])
  const sessionKey=currentSession()
  if(!list.length||!room(list.length,sessionKey))return
  const items=itemsOf(sessionKey)
  for(const file of list){
    const item={name:file.name||'image.png',size:file.size}
    if(/^image\/(png|jpeg|gif|webp)$/.test(file.type)&&URL.createObjectURL)item.preview=URL.createObjectURL(file)
    items.push(item)
    if(!file.size||file.size>MAX_BYTES){
      item.error=file.size?t('10MB 초과','Over 10 MB'):t('빈 파일 또는 폴더','Empty file or folder')
      item.done=Promise.resolve()
    }else item.done=upload(item,async()=>({name:item.name,data:await encode(file)}))
  }
  draw()
  return items.at(-1)
}
// Only this PC can read a path. A folder or missing file stays in the message as plain text.
async function addPaths(paths){
  const sessionKey=currentSession()
  const items=itemsOf(sessionKey)
  if(state.remote||state.device||items.length+paths.length>MAX_FILES)return
  const target=project
  for(const path of paths){
    // Listed at once so that sending waits for the file instead of leaving without it.
    const item={name:path.split(/[\\/]/).at(-1),size:0}
    items.push(item)
    item.done=(async()=>{
      const r=await send({path},target).catch(()=>null)
      if(r?.status===201)Object.assign(item,await r.json())
      else forget(item,sessionKey)
      draw()
    })()
  }
  draw()
}
export async function attachmentIds(name){
  const targetSession=name?keyOf(name):currentSession()
  const items=itemsOf(targetSession)
  await Promise.all(items.map(i=>i.done))
  const ready=itemsOf(targetSession)
  if(ready.some(i=>i.error)){
    if(targetSession===currentSession())say(t('첨부하지 못한 파일을 제거한 뒤 보내세요.','Remove the files that failed before sending.'))
    return null
  }
  return ready.map(i=>i.id)
}
function insert(field,text){
  field.setRangeText(text,field.selectionStart,field.selectionEnd,'end')
  field.dispatchEvent(new window.Event('input',{bubbles:true}))
}
function paste(event){
  const data=event.clipboardData,field=event.target
  if(!data)return
  const text=data.getData('text/plain')||''
  // Office apps put a picture next to copied text; keep the text in that case.
  if(data.files?.length&&!(text.trim()&&data.getData('text/html'))){
    event.preventDefault()
    addFiles(data.files)
    return
  }
  const left=field.maxLength-field.value.length+(field.selectionEnd-field.selectionStart)
  if(field.maxLength>0&&text.length>left&&allowed()){
    event.preventDefault()
    const item=addFiles([new window.File([text],t('붙여넣은 텍스트.txt','pasted-text.txt'),{type:'text/plain'})])
    if(item)say(t('긴 텍스트를 파일로 첨부했습니다.','Long text was attached as a file.'),item)
    return
  }
  const paths=pathsIn(text)
  if(paths.length)void addPaths(paths)
}
function setup(){
  form=$('#compose')
  const button=$('#attachFile')
  input=document.createElement('input')
  input.type='file';input.multiple=true;input.hidden=true;input.id='attachInput'
  tray=document.createElement('ul')
  tray.id='attachTray';tray.hidden=true
  tray.setAttribute('aria-label',t('첨부 파일','Attachments'))
  status=document.createElement('p')
  status.id='attachStatus';status.hidden=true
  status.setAttribute('role','status')
  form.before(tray,status,input)
  button.onclick=()=>{if(room(1))input.click()}
  input.onchange=()=>{addFiles(input.files);input.value='';form.querySelector('textarea').focus()}
  form.querySelector('textarea').addEventListener('paste',paste)
  form.addEventListener('anthias:submitted',e=>{
    const key=e.detail?.session?keyOf(e.detail.session,e.detail.projectId||project):currentSession()
    if(!e.detail?.attachments)return clearSession(key)
    // Files added while the server was answering belong to the next message.
    for(const item of [...itemsOf(key)])if(e.detail.attachments.includes(item.id))forget(item,key)
    if(key===currentSession()&&!itemsOf(key).includes(noticeItem))say()
    draw()
  })
  $('#session')?.addEventListener('change',()=>{say();draw()})
  const page=$('#chatPage'),carries=e=>Array.from(e.dataTransfer?.types||[]).some(type=>type==='Files'||type==='text/uri-list')
  let depth=0
  const mark=on=>{if(!on)depth=0;page.classList.toggle('dropping',on)}
  page.addEventListener('dragenter',e=>{if(carries(e)){depth++;mark(true)}})
  page.addEventListener('dragleave',e=>{if(carries(e)&&--depth<=0)mark(false)})
  // Dropping a file outside the chat must not navigate away from the app.
  window.addEventListener('dragover',e=>{if(carries(e))e.preventDefault()})
  window.addEventListener('drop',e=>{
    if(!carries(e))return
    e.preventDefault()
    mark(false)
    if(!page.contains(e.target)||form.hidden)return
    if(e.dataTransfer.files?.length)return addFiles(e.dataTransfer.files)
    const text=e.dataTransfer.getData('text/uri-list').split(/\r?\n/).filter(s=>s&&!s.startsWith('#')).join('\n')
    if(!text)return
    insert(form.querySelector('textarea'),text)
    void addPaths(pathsIn(text))
  })
}
export function mountAttachments(next){
  if(typeof document==='undefined'||!$('#compose'))return
  if(form!==$('#compose'))setup()
  state=next
  const switched=project!==next.projectId
  project=next.projectId
  if(!allowed())clearAll()
  else if(switched){say();draw()}
  $('#attachFile').disabled=!allowed()
}
