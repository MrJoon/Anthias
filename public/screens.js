import {english,label as tr} from './language.js'
import {authorized} from './auth.js'

// Before and after pictures on the result card. They need the sign-in header, so each is fetched and shown as a blob.
const KEPT=60
const pictures=new Map(),mobileView=new Set()
function add(parent,tag,cls,text){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text!=null)node.textContent=text
  parent.append(node)
  return node
}
// The same picture stays while the conversation is drawn again. A new set has another time.
const keyOf=(job,name)=>[job.id,job.screens.at,name].join(' ')
function picture(job,name){
  const key=keyOf(job,name)
  let entry=pictures.get(key)
  if(!entry){
    entry={url:''}
    entry.ready=authorized('/jobs/'+job.id+'/screens/'+name).then(async r=>{
      if(!r.ok)throw Error()
      entry.url=URL.createObjectURL(await r.blob())
    }).catch(()=>{if(pictures.get(key)===entry)pictures.delete(key)})
  }
  pictures.delete(key)
  pictures.set(key,entry)
  while(pictures.size>KEPT){
    const [oldest,{url}]=pictures.entries().next().value
    if(url)URL.revokeObjectURL(url)
    pictures.delete(oldest)
  }
  return entry
}
// A long conversation has many cards, so a picture is read only when its place comes near the screen.
function whenSeen(node,run){
  if(typeof window.IntersectionObserver!=='function')return run()
  const watch=new window.IntersectionObserver(rows=>{
    if(!rows.some(row=>row.isIntersecting))return
    watch.disconnect()
    run()
  },{rootMargin:'300px'})
  watch.observe(node)
}
function openFull(url,title){
  const box=add(document.body,'dialog','screen-full')
  const head=add(box,'div','screen-full-head')
  add(head,'strong','',title).translate=false
  const close=add(head,'button','light',tr('닫기'))
  close.type='button'
  close.onclick=()=>box.close()
  const image=add(add(box,'div','screen-full-body'),'img')
  image.src=url
  image.alt=title
  box.onclose=()=>box.remove()
  box.showModal()
}
function shotView(parent,job,name,label,path){
  const figure=add(parent,'figure','screen-shot')
  add(figure,'figcaption','',label)
  if(!name){
    add(figure,'p','screen-none',tr('찍은 화면 없음'))
    return
  }
  const title=label+' · '+path,button=add(figure,'button','screen-open')
  button.type='button'
  button.setAttribute('aria-label',title+' · '+tr('크게 보기'))
  button.disabled=true
  const show=url=>{
    const image=add(button,'img')
    image.src=url
    image.alt=title
    button.disabled=false
    button.onclick=()=>openFull(url,title)
  }
  const known=pictures.get(keyOf(job,name))?.url
  if(known)return show(known)
  whenSeen(button,()=>{
    const entry=picture(job,name)
    void entry.ready.then(()=>{
      if(entry.url)show(entry.url)
      else button.replaceWith(Object.assign(document.createElement('p'),{className:'screen-none',textContent:tr('화면을 불러오지 못했습니다.')}))
    })
  })
}

export function renderScreens(parent,job,{remote=false,onTake}={}){
  const {state,reason,shots=[]}=job.screens||{}
  if(state==='taking')return add(parent,'p','screen-note',tr('화면을 찍는 중')).setAttribute('role','status')
  if(state==='skipped')return add(parent,'p','screen-note',[tr('화면 확인 없음'),reason&&tr(reason)].filter(Boolean).join(' · '))
  if(state==='offer'){
    // Only this computer and the owner's devices may run project code, and only while the work folder is there.
    if(remote||!onTake||!job.baseCommit)return
    const button=add(add(parent,'div','screen-offer'),'button','light',tr('화면 찍기'))
    button.type='button'
    button.onclick=async()=>{
      button.disabled=true
      try{await onTake(job)}finally{button.disabled=false}
    }
    return
  }
  if(state!=='done'||!shots.length)return
  const box=add(parent,'section','screen-check'),head=add(box,'div','screen-head')
  add(head,'h4','',tr('화면 확인'))
  const toggle=add(head,'div','screen-devices'),pages=add(box,'div','screen-pages')
  toggle.setAttribute('role','group')
  toggle.setAttribute('aria-label',tr('화면 크기'))
  const buttons=[['desktop','PC'],['mobile',tr('모바일')]].map(([device,label])=>{
    const button=add(toggle,'button','',label)
    button.type='button'
    button.onclick=()=>{
      if(device==='mobile')mobileView.add(job.id)
      else mobileView.delete(job.id)
      paint()
    }
    return [device,button]
  })
  function paint(){
    const device=mobileView.has(job.id)?'mobile':'desktop'
    for(const [name,button] of buttons)button.setAttribute('aria-pressed',String(name===device))
    pages.replaceChildren()
    const rows=shots.filter(shot=>shot.device===device)
    if(!rows.length)add(pages,'p','screen-note',tr('찍은 화면 없음'))
    for(const {path,before,after} of rows){
      const page=add(pages,'div','screen-page')
      add(page,'code','',path).translate=false
      const pair=add(page,'div','screen-pair is-'+device)
      shotView(pair,job,before,english()?'Before':'전',path)
      shotView(pair,job,after,english()?'After':'후',path)
    }
  }
  paint()
  // The pictures of the change are there, but not the ones from before it.
  if(reason)add(box,'p','screen-note',tr('작업 전 화면 없음')+' · '+tr(reason))
}
