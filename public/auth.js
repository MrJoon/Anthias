let getHeaders=()=>({}),current
export function connectSession(headers,state){getHeaders=headers;current=state}
export function sessionHeaders(){return getHeaders()}
export const viewedProject=()=>current?.projectId

// Keep one unconfirmed transaction in this tab only. An interrupted request
// may already have reached the server. Retry it only on explicit resubmission.
export function pendingRequest(storage,crypto,now=Date.now){
  let memory
  const reset=()=>{memory=null;storage.set('')}
  const forBody=async(body,session)=>{
    const payload=JSON.stringify([session,body])
    const at=now()
    const recent=entry=>entry&&at>=entry.at&&at-entry.at<600000
    if(recent(memory)&&memory.payload===payload)return memory.id
    let previous,fingerprint
    try{
      const bytes=new TextEncoder().encode(payload)
      const hash=await crypto.subtle.digest('SHA-256',bytes)
      fingerprint=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
      previous=JSON.parse(storage.get()||'null')
    }catch{}
    const reuse=fingerprint&&recent(previous)&&previous.fingerprint===fingerprint&&/^[a-f0-9-]{36}$/i.test(previous.id)
    const id=reuse?previous.id:crypto.randomUUID()
    if(fingerprint){
      memory=null
      storage.set(JSON.stringify({fingerprint,id,at:reuse?previous.at:at}))
    }else memory={payload,id,at}
    return id
  }
  return {forBody,reset}
}
// Requests sent from this device, shared by its tabs so a new tab can ask what
// became of them. The original body is kept only until the server confirms it.
export const REQUESTS_KEY='anthias.requests'
export const REQUEST_LIMIT=10
const SENDING_MS=30000
// The server refuses a whole check if one ID is malformed.
const requestUuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const plainObject=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)
function storedRequest(value){
  if(!plainObject(value)||typeof value.id!=='string'||!requestUuid.test(value.id)||!Number.isFinite(value.at))return null
  const confirmed=value.confirmed===true
  return {
    id:value.id,at:value.at,
    summary:typeof value.summary==='string'?value.summary.slice(0,80):'',
    projectId:typeof value.projectId==='string'?value.projectId:'',
    sentAt:!confirmed&&Number.isFinite(value.sentAt)?value.sentAt:0,
    confirmed,
    ...(confirmed&&typeof value.jobId==='string'&&requestUuid.test(value.jobId)?{jobId:value.jobId}:{}),
    ...(!confirmed&&plainObject(value.body)&&value.body.requestId===value.id?{body:value.body}:{})
  }
}
// Long unbroken strings are likely keys, and the summary outlives the body.
const summarize=prompt=>{
  const text=String(prompt||'').replace(/\s+/g,' ').trim().replace(/[A-Za-z0-9_-]{24,}/g,'…')
  const letters=Array.from(text)
  return letters.length>60?letters.slice(0,59).join('')+'…':text
}
export function requestHistory(area,now=Date.now){
  let memory=[],usable=true
  function list(){
    if(!usable)return memory
    let raw
    try{raw=area().getItem(REQUESTS_KEY)}catch{usable=false;return memory}
    try{
      const rows=JSON.parse(raw||'[]')
      memory=(Array.isArray(rows)?rows:[]).map(storedRequest)
        .filter((row,i,all)=>row&&all.findIndex(other=>other?.id===row.id)===i).slice(-REQUEST_LIMIT)
    }catch{memory=[]}
    return memory
  }
  function save(rows){
    memory=rows.slice(-REQUEST_LIMIT)
    if(!usable)return
    try{
      if(memory.length)area().setItem(REQUESTS_KEY,JSON.stringify(memory))
      else area().removeItem(REQUESTS_KEY)
    }catch{
      // Continue in memory, without leaving an outdated copy behind.
      usable=false
      try{area().removeItem(REQUESTS_KEY)}catch{}
    }
  }
  const change=(id,update)=>save(list().map(row=>row.id===id?update(row):row))
  const content=body=>JSON.stringify({...body,requestId:''})
  return {
    list,
    start(body,projectId=''){
      const id=body.requestId,at=now()
      // Attachments may be gone by the time this is resent. Never send a part of a request.
      const whole=!body.attachments?.length
      save([...list().filter(row=>row.id!==id),{id,at,summary:summarize(body.prompt),projectId:body.projectId||projectId,sentAt:at,confirmed:false,...(whole?{body}:{})}])
    },
    interrupted(id){change(id,row=>({...row,sentAt:0}))},
    confirm(id,jobId){change(id,({body,jobId:known,...row})=>storedRequest({...row,sentAt:0,confirmed:true,jobId:jobId||known}))},
    // The same text sent again under a new ID replaces the copy that never got an answer.
    replaceCopies(body){
      const text=content(body)
      save(list().filter(row=>row.id===body.requestId||!row.body||content(row.body)!==text))
    },
    remove(ids){save(list().filter(row=>!ids.includes(row.id)))},
    // Another tab may still be waiting for the answer.
    sending:row=>row.sentAt>0&&now()>=row.sentAt&&now()-row.sentAt<SENDING_MS,
    restorable:row=>Boolean(row.body)&&!(row.body.deadline&&row.body.deadline<=now())
  }
}
export async function authorized(path,{projectId,...options}={}){
  const headers={...options.headers,...getHeaders()}
  const target=projectId||current?.projectId
  if(current&&!current.remote&&target)headers['X-Anthias-View']=target
  if(current?.device)headers['X-Anthias-Project']=projectId||current.projectId
  const run=()=>fetch(path,{...options,headers,redirect:'error'})
  let res=await run()
  if(res.status===428&&current?.device?.role==='owner'){
    const pin=await new Promise(resolve=>{
      const box=document.createElement('dialog')
      box.className='manage-box'
      const form=document.createElement('form')
      form.method='dialog'
      const label=document.createElement('label')
      label.textContent='소유자 확인 · 등록할 때 지정한 암호'
      const input=document.createElement('input')
      input.type='password';input.autocomplete='off';input.required=true
      const submit=document.createElement('button')
      submit.textContent='확인 후 실행'
      const cancel=document.createElement('button')
      cancel.type='button';cancel.textContent='취소';cancel.onclick=()=>box.close()
      label.append(input);form.append(label,submit,cancel);box.append(form)
      form.onsubmit=e=>{e.preventDefault();box.close('yes')}
      box.onclose=()=>{resolve(box.returnValue==='yes'?input.value:null);box.remove()}
      document.body.append(box);box.showModal()
    })
    if(!pin)return res
    headers['X-Anthias-Confirm']=encodeURIComponent(pin)
    res=await run()
  }
  return res
}
