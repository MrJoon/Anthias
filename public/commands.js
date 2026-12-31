// The commands and skills of the installed CLIs, offered while a message starts with "/", or "$" for Codex.
// The server uses the same rules to choose the AI and to put the command first in the prompt.
import {label as tr} from './language.js'

export const COMMAND_NAME=/^[a-z0-9][a-z0-9:_.-]{0,80}$/i
export const sigil=agent=>agent==='Codex'?'$':'/'
// A path such as "/src/app.js" or "/토의" is no command.
export function typedCommand(text){
  const m=/^([/$])([a-z0-9][a-z0-9:_.-]{0,80})(?=\s|$)/i.exec(String(text??'').trimStart())
  return m?{sigil:m[1],name:m[2]}:null
}
// The AI whose CLI has the command this text starts with. `lists` is {AI:[{name}]}. The AI chosen for the
// request comes first. Grok tells no list, so once it is chosen any "/name" counts as one of its commands.
export function commandAgent(text,lists,mode){
  const typed=typedCommand(text)
  if(!typed)return
  const owners=Object.keys(lists||{}).filter(agent=>sigil(agent)===typed.sigil&&lists[agent]?.some(row=>row.name===typed.name))
  if(owners.includes(mode))return mode
  if(mode==='Grok'&&typed.sigil==='/')return 'Grok'
  return owners.length===1?owners[0]:undefined
}

// Handled by Anthias itself and never sent.
export const LOCAL_COMMANDS=[
  {name:'model',description:'AI와 모델 고르기'},
  {name:'clear',description:'새 대화 시작'}
]
export function localCommand(text){
  const m=/^\s*\/(?:(model)(?:[^\S\n]+\S+)?|(clear))\s*$/i.exec(String(text??''))
  return m?(m[1]||m[2]).toLowerCase():''
}
// What to offer for the text up to the cursor, best match first. `agents` are the AIs the request may go to.
export function menuItems(head,lists,agents){
  const m=/^([/$])([a-z0-9:_.-]*)$/i.exec(head)
  if(!m)return []
  const query=m[2].toLowerCase()
  const rank=({name})=>{
    const text=name.toLowerCase(),at=text.indexOf(query)
    return at<=0?at:/[:_.-]/.test(text[at-1])?1:2
  }
  const rows=[
    ...(m[1]==='/'?LOCAL_COMMANDS.map(row=>({...row,description:tr(row.description),text:'/'+row.name,local:true})):[]),
    ...agents.filter(agent=>m[1]==='/'||sigil(agent)==='$')
      .flatMap(agent=>(lists?.[agent]||[]).map(row=>({...row,agent,text:sigil(agent)+row.name})))
  ]
  return rows.map(row=>({row,rank:rank(row)})).filter(item=>item.rank>=0).sort((a,b)=>a.rank-b.rank).map(item=>item.row)
}

/* The list under the message box. Focus stays in the box, which names the marked row to screen readers.
   `scope()` gives {lists,agents,pinned}, where `pinned` is the AI a typed command chooses by itself.
   `run(name,rest)` carries out a local command. Returns {refresh}. */
export function mountCommandMenu(box,{scope,run}){
  const doc=box.ownerDocument,view=doc.defaultView
  const list=doc.createElement('ul'),note=doc.createElement('p')
  list.id='commandMenu'
  note.id='commandNote'
  list.setAttribute('role','listbox')
  list.setAttribute('aria-label',tr('명령과 스킬'))
  note.setAttribute('role','status')
  // The page translator leaves names and descriptions alone; Anthias' own words are translated here.
  list.setAttribute('translate','no')
  note.setAttribute('translate','no')
  list.hidden=true
  box.after(list,note)
  box.setAttribute('aria-autocomplete','list')
  box.setAttribute('aria-haspopup','listbox')
  box.setAttribute('aria-controls',list.id)
  let items=[],active=0,shown='',dismissed=null

  function mark(index){
    active=index
    ;[...list.children].forEach((row,i)=>row.setAttribute('aria-selected',String(i===index)))
    const row=list.children[index]
    box.setAttribute('aria-activedescendant',row.id)
    row.scrollIntoView?.({block:'nearest'})
  }
  function say(text,quiet=false){
    if(note.textContent!==text)note.textContent=text
    note.className=quiet?'x-sr-only':''
  }
  function draw(){
    list.replaceChildren(...items.map((item,i)=>{
      const row=doc.createElement('li')
      row.id='command-'+i
      row.setAttribute('role','option')
      for(const [cls,text] of [['command-name',item.text],['command-about',item.description||''],['command-agent',item.agent||'Anthias']]){
        const part=doc.createElement('span')
        part.className=cls
        part.textContent=text
        row.append(part)
      }
      if(item.description)row.title=item.description
      row.onclick=()=>pick(item)
      return row
    }))
  }
  function refresh(){
    const {lists,agents,pinned}=scope(),value=box.value
    if(dismissed!==value)dismissed=null
    const next=dismissed!==null||doc.activeElement!==box||box.selectionStart!==box.selectionEnd?[]:menuItems(value.slice(0,box.selectionStart),lists,agents)
    const key=JSON.stringify(next)
    items=next
    list.hidden=!items.length
    if(!items.length){
      shown=''
      list.replaceChildren()
      box.removeAttribute('aria-activedescendant')
      return say(pinned?tr('이 명령은 '+pinned+'에서 실행합니다.'):'')
    }
    if(key===shown)return
    shown=key
    draw()
    mark(0)
    say(tr('명령 '+items.length+'개'),true)
  }
  function pick(item){
    // The rest of a word around the cursor belongs to what is being replaced.
    const rest=box.value.slice(box.selectionStart).replace(/^\S*\s*/,'')
    box.value=item.local?rest:item.text+' '+rest
    const at=item.local?0:item.text.length+1
    box.setSelectionRange(at,at)
    box.dispatchEvent(new view.Event('input',{bubbles:true}))
    if(item.local)return run(item.name)
    box.focus()
  }
  box.addEventListener('keydown',e=>{
    if(list.hidden||e.isComposing||e.keyCode===229||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return
    const item=items[active]
    if(e.key==='ArrowDown'||e.key==='ArrowUp')mark((active+(e.key==='ArrowDown'?1:-1)+items.length)%items.length)
    else if(e.key==='Escape'){dismissed=box.value;refresh()}
    else if(e.key==='Enter'||e.key==='Tab'){
      // Nothing is left to complete in a name typed in full, so Enter sends it where Enter sends messages.
      if(e.key==='Enter'&&!item.local&&box.value===item.text&&!view.matchMedia?.('(pointer: coarse)')?.matches){
        dismissed=box.value
        return refresh()
      }
      pick(item)
    }else return
    e.preventDefault()
    e.stopImmediatePropagation()
  })
  box.addEventListener('input',refresh)
  box.addEventListener('focus',refresh)
  box.addEventListener('blur',refresh)
  // A press on the list must not take the focus from the box, which would close the list before the click.
  list.addEventListener('mousedown',e=>e.preventDefault())
  return {refresh}
}
