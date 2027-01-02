import {authorized} from './auth.js'
import {english,label as tr} from './language.js'
import {explainOnly,readOnlyRequest,requestKind,smallTalk} from './planner.js'

// Pure code rules for deciding whether a prompt looks like a screen change. Never calls an AI.
const SCREEN_TARGET=/(?:화면|페이지|버튼|헤더|푸터|상단|하단|사이드바|메뉴|네비게이션|내비게이션|카드|모달|팝업|다이얼로그|배너|입력창|입력칸|텍스트박스|폼|테이블|표|목록|리스트|탭|배지|아이콘|로고|제목|타이틀|헤딩|폰트|글꼴|글자|텍스트|색상|색깔|배경|테두리|여백|간격|정렬|레이아웃|디자인|스타일|테마|다크\s*모드|라이트\s*모드|반응형|모바일|프론트|스크린|\b(?:ui|ux|css|html|frontend|layout|responsive|button|btn|header|footer|sidebar|navbar|nav|menu|card|modal|dialog|popup|banner|form|input|table|list|tab|badge|icon|logo|font|color|colour|background|border|margin|padding|spacing|align|alignment|theme|dark\s*mode|light\s*mode|style|heading|title|hero|page|screen|placeholder|tooltip|avatar|chip|pill)\b)/i
const SCREEN_ACTION=/(?:바꿔|바꾸|변경|고쳐|고치|수정|추가|넣어|만들|키워|줄여|넓혀|좁혀|늘려|옮겨|이동|정렬|숨겨|감춰|없애|제거|삭제|빼\s*줘|둥글게|굵게|진하게|연하게|크게|작게|밝게|어둡게|다듬|개선|꾸며|입혀|적용|교체|분리|합쳐|배치|띄워|파란|파랗|빨간|빨갛|초록|노란|검은|까만|흰|하얀|회색|가운데|중앙|왼쪽|오른쪽|\b(?:change|update|make|style|restyle|add|remove|delete|hide|show|move|resize|align|center|centre|darken|lighten|bold|round|redesign|polish|tweak|adjust|increase|decrease|widen|narrow|fix|edit|modify|replace|swap|improve|recolor|recolour|blue|red|green|yellow|white|black|gray|grey|bigger|smaller|larger|darker|lighter|wider|narrower|bolder|rounder)\b)/i

export function looksLikeScreenChange(prompt){
  const text=String(prompt||'').trim()
  if(text.length<2)return false
  if(/^\s*[/]/.test(text)||/^@uploads(?:\s|$)/i.test(text))return false
  if(smallTalk(text)||explainOnly(text)||readOnlyRequest(text))return false
  if(requestKind(text)==='ask')return false
  return SCREEN_TARGET.test(text)&&SCREEN_ACTION.test(text)
}

export function canPreviewPatch(state){
  if(!state||state.remote||!state.hasDevScript||state.chatProject)return false
  const current=Array.isArray(state.projects)?state.projects.find(p=>p.id===state.projectId):null
  return !current?.chat
}

const blobs=new Map()

function add(parent,tag,cls,text){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text!=null)node.textContent=text
  parent.append(node)
  return node
}

function fetchPreviewImage(id,name,projectId){
  const key=id+' '+name
  let entry=blobs.get(key)
  if(!entry){
    entry={id,url:''}
    entry.ready=authorized('/preview-patch/'+encodeURIComponent(id)+'/screens/'+encodeURIComponent(name),projectId?{projectId}:{}).then(async r=>{
      if(!r.ok)throw Error()
      entry.url=URL.createObjectURL(await r.blob())
    }).catch(()=>{
      if(blobs.get(key)===entry)blobs.delete(key)
    })
    blobs.set(key,entry)
  }
  return entry
}

export function revokePreviewBlobs(id){
  for(const [key,entry] of [...blobs.entries()]){
    if(id&&entry.id!==id)continue
    if(entry.url)URL.revokeObjectURL?.(entry.url)
    blobs.delete(key)
  }
}

function openFull(url,title,trigger){
  const box=add(document.body,'dialog','screen-full')
  const head=add(box,'div','screen-full-head')
  add(head,'strong','',title).translate=false
  const close=add(head,'button','light',tr('닫기'))
  close.type='button'
  let closed=false
  const finish=()=>{
    if(closed)return
    closed=true
    box.remove()
    if(trigger?.isConnected)trigger.focus?.()
  }
  close.onclick=()=>typeof box.close==='function'?box.close():finish()
  const image=add(add(box,'div','screen-full-body'),'img')
  image.src=url
  image.alt=title
  box.onclose=finish
  if(typeof box.showModal==='function')box.showModal()
  else box.open=true
}

function shotView(parent,id,name,label,path,projectId){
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
    if(!button.isConnected)return
    const image=add(button,'img')
    image.src=url
    image.alt=title
    button.disabled=false
    button.onclick=()=>openFull(url,title,button)
  }
  const entry=fetchPreviewImage(id,name,projectId)
  if(entry.url)return show(entry.url)
  void entry.ready.then(()=>{
    if(!button.isConnected)return
    if(entry.url)show(entry.url)
    else button.replaceWith(Object.assign(document.createElement('p'),{className:'screen-none',textContent:tr('화면을 불러오지 못했습니다.')}))
  })
}

export function previewUsageText(entry){
  const input=entry?.usage?.input,output=entry?.usage?.output
  const total=Number.isFinite(input)&&Number.isFinite(output)?input+output:null
  const en=english()
  const tokenText=total!=null?(total.toLocaleString(en?'en':'ko')+(en?' tokens':' 토큰')):entry?.agent?tr('토큰 미측정'):''
  return [entry?.agent,tokenText].filter(Boolean).join(' · ')
}

const hostHandlers=new WeakMap()

function previewRenderStamp(entry){
  const shots=Array.isArray(entry.shots)?entry.shots.map(s=>[s.path,s.device,s.now,s.expected]):[]
  return JSON.stringify([
    english()?'en':'ko',
    entry.id||'',
    entry.projectId||'',
    entry.session||'',
    entry.state||'running',
    entry.reason||'',
    entry.possible??null,
    entry.plan||'',
    entry.device==='mobile'?'mobile':'desktop',
    entry.agent||'',
    entry.usage?.input??null,
    entry.usage?.output??null,
    Boolean(entry.proceeding),
    Boolean(entry.proceeded),
    Boolean(entry.cancelling),
    shots
  ])
}

export function renderPreviewCard(host,entry,handlers={}){
  if(!host)return
  hostHandlers.set(host,handlers)
  if(!entry){
    if(host.dataset.previewStamp||!host.hidden||host.childNodes.length){
      host.hidden=true
      host.replaceChildren()
      delete host.dataset.previewStamp
    }
    return
  }
  const stamp=previewRenderStamp(entry)
  if(!host.hidden&&host.dataset.previewStamp===stamp)return
  host.dataset.previewStamp=stamp
  host.hidden=false
  host.replaceChildren()
  const call=(name,...args)=>hostHandlers.get(host)?.[name]?.(...args)
  const card=add(host,'section','preview-card is-'+(entry.state||'running'))
  card.setAttribute('aria-label',tr('작업 전 미리보기'))
  if(entry.proceeding||entry.cancelling)card.setAttribute('aria-busy','true')

  const head=add(card,'div','preview-head')
  const titleText=entry.state==='creating'||entry.state==='running'?'미리보기 만드는 중'
    :entry.state==='failed'?'미리보기를 만들지 못했습니다'
    :'작업 전 미리보기'
  const heading=add(head,'h3','preview-title',tr(titleText))
  if(entry.state==='creating'||entry.state==='running'){
    heading.setAttribute('role','status')
    heading.setAttribute('aria-live','polite')
  }else if(entry.state==='failed'){
    heading.setAttribute('role','alert')
  }

  const shots=Array.isArray(entry.shots)?entry.shots:[]
  const showScreens=entry.state==='done'&&entry.possible===true&&shots.length>0
  const device=entry.device==='mobile'?'mobile':'desktop'
  if(showScreens){
    const toggle=add(head,'div','screen-devices')
    toggle.setAttribute('role','group')
    toggle.setAttribute('aria-label',tr('화면 크기'))
    for(const [id,label] of [['desktop','PC'],['mobile',tr('모바일')]]){
      const button=add(toggle,'button','',label)
      button.type='button'
      button.setAttribute('aria-pressed',String(id===device))
      button.onclick=()=>call('onDevice',id)
    }
  }

  if(entry.state==='creating'||entry.state==='running'){
    add(card,'p','preview-note',tr('지금 화면을 찍고 예상 화면을 만들고 있어요. 프로젝트 파일은 바뀌지 않아요.'))
    const actions=add(card,'div','result-actions preview-actions')
    const cancel=add(actions,'button','is-quiet',tr(entry.cancelling?'취소하는 중…':'취소'))
    cancel.type='button'
    cancel.disabled=Boolean(entry.cancelling)
    cancel.onclick=()=>call('onCancel')
    return
  }

  if(entry.state==='failed'){
    add(card,'p','preview-reason',tr(entry.reason||'미리보기를 만들지 못함'))
    const used=previewUsageText(entry)
    if(used){
      const meta=add(card,'p','preview-usage',used)
      meta.translate=false
    }
    const actions=add(card,'div','result-actions preview-actions')
    const busy=Boolean(entry.proceeding||entry.proceeded||entry.cancelling)
    const proceed=add(actions,'button','is-primary',tr('그냥 진행'))
    proceed.type='button'
    proceed.disabled=busy
    proceed.onclick=()=>call('onProceedAnyway')
    const again=add(actions,'button','is-secondary',tr('다시'))
    again.type='button'
    again.disabled=busy
    again.onclick=()=>call('onAgain')
    const cancel=add(actions,'button','is-quiet',tr('취소'))
    cancel.type='button'
    cancel.disabled=busy
    cancel.onclick=()=>call('onCancel')
    return
  }

  // Done state
  add(card,'p','preview-disclaimer',tr('예상이며 실제 결과와 다를 수 있음'))

  if(entry.plan){
    const planRow=add(card,'p','preview-plan')
    add(planRow,'b','',english()?'Plan ':'계획 ')
    const text=add(planRow,'span','preview-plan-text',entry.plan)
    text.translate=false
  }

  const used=previewUsageText(entry)
  if(used){
    const meta=add(card,'p','preview-usage',used)
    meta.translate=false
  }

  if(showScreens){
    const rows=shots.filter(shot=>shot.device===device)
    const pages=add(card,'div','screen-pages')
    if(!rows.length){
      add(pages,'p','screen-none',tr('찍은 화면 없음'))
    }else{
      for(const {path,now,expected} of rows){
        const page=add(pages,'div','screen-page')
        add(page,'code','',path).translate=false
        const pair=add(page,'div','screen-pair is-'+device)
        shotView(pair,entry.id,now,english()?'Now':'지금',path,entry.projectId)
        shotView(pair,entry.id,expected,english()?'Expected':'예상',path,entry.projectId)
      }
    }
  }else if(entry.possible===false){
    add(card,'p','preview-note',tr('화면 조각만으로 미리 보기 어려운 변경이라 예상 화면은 생략했어요.'))
  }

  const actions=add(card,'div','result-actions preview-actions')
  const busy=Boolean(entry.proceeding||entry.proceeded||entry.cancelling)
  const proceed=add(actions,'button','is-primary',tr('이대로 진행'))
  proceed.type='button'
  proceed.disabled=busy
  proceed.onclick=()=>call('onProceed')
  const again=add(actions,'button','is-secondary',tr('다시'))
  again.type='button'
  again.disabled=busy
  again.onclick=()=>call('onAgain')
  const cancel=add(actions,'button','is-quiet',tr('취소'))
  cancel.type='button'
  cancel.disabled=busy
  cancel.onclick=()=>call('onCancel')
}
