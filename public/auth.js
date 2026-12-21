let getHeaders=()=>({}),current
export function connectSession(headers,state){getHeaders=headers;current=state}
export function sessionHeaders(){return getHeaders()}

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
export async function authorized(path,options={}){
  const headers={...options.headers,...getHeaders()}
  if(current&&!current.remote&&current.projectId)headers['X-Anthias-View']=current.projectId
  if(current?.device)headers['X-Anthias-Project']=current.projectId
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
