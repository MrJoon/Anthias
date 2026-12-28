import {label as tr} from './language.js'

// window.prompt does nothing in the desktop app's window, so text input uses an in-page dialog.
export function askText(message,value=''){
  const doc=globalThis.document
  return new Promise(resolve=>{
    const box=doc.createElement('dialog')
    box.className='manage-box ask-text'
    const form=doc.createElement('form')
    form.method='dialog'
    const label=doc.createElement('label')
    const text=doc.createElement('span')
    text.textContent=message
    const input=doc.createElement('input')
    input.type='text'
    input.value=value
    input.autocomplete='off'
    label.append(text,input)
    const actions=doc.createElement('div')
    actions.className='actions'
    const cancel=doc.createElement('button')
    cancel.type='button'
    cancel.className='light'
    cancel.textContent=tr('취소')
    const ok=doc.createElement('button')
    ok.type='submit'
    ok.textContent=tr('확인')
    actions.append(cancel,ok)
    form.append(label,actions)
    box.append(form)
    let done=false
    const finish=answer=>{
      if(done)return
      done=true
      if(box.open&&typeof box.close==='function')box.close()
      box.remove()
      resolve(answer)
    }
    cancel.onclick=()=>finish(null)
    form.onsubmit=event=>{
      event.preventDefault()
      finish(input.value)
    }
    // Escape closes a modal dialog without a submit.
    box.addEventListener('close',()=>finish(null))
    doc.body.append(box)
    if(typeof box.showModal==='function')box.showModal()
    else box.setAttribute('open','')
    input.focus()
    input.select?.()
  })
}

// The desktop app offers its own folder picker. Elsewhere the path is typed in.
export async function askFolder(message){
  const pick=globalThis.anthiasDesktop?.pickFolder
  if(typeof pick==='function')return pick()
  return askText(message)
}
