let getHeaders=()=>({}),current
export function connectSession(headers,state){getHeaders=headers;current=state}
export function sessionHeaders(){return getHeaders()}
export async function authorized(path,options={}){
  const headers={...options.headers,...getHeaders()}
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
