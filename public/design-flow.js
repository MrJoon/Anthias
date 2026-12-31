import {askText} from './ask-text.js'
const $=id=>document.getElementById(id)
export const t=(ko,en)=>document.documentElement.lang==='en'?en:ko
export function suggest(mode,prompt){
  if(!['first','suggest'].includes(mode)||!prompt||/오타|문구만|색상만|typo|copy only/i.test(prompt))return false
  return mode==='first'||/디자인|시안|레이아웃|대시보드|화면.*(?:만들|개선|변경)|redesign|layout|dashboard|mockup|\bui\b/i.test(prompt)
}
let selected
export function detach(){
  selected=null
  const chip=$('designChip')
  if(chip)chip.hidden=true
}
export function attached(project){
  return selected?.project===project?selected.id:undefined
}
export function intercept(data,prompt){
  const d=data.design
  if(!d?.name||d.providers?.find(p=>p.name===d.name)?.state!=='verified'||attached(data.projectId)||!suggest(d.options?.mode,prompt))return false
  if(!confirm(t('개발 전에 시안을 준비할까요? 취소하면 바로 개발합니다.','Prepare a design first? Cancel to go straight to development.')))return false
  document.querySelector('[data-screen=tools]').click()
  if($('projectAdvanced'))$('projectAdvanced').open=true
  $('designRequest').open=true
  $('designBrief').value=prompt.slice(0,2000)
  $('designBrief').focus()
  return true
}
function append(parent,tag,text){
  const el=document.createElement(tag)
  if(text)el.textContent=text
  parent.append(el)
  return el
}
function button(parent,label,act){
  const b=append(parent,'button',label)
  b.type='button'
  b.className='light'
  b.onclick=async()=>{
    b.disabled=true
    try{await act()}catch(e){$('designResult').textContent=e.message}
    finally{b.disabled=false}
  }
  return b
}
export function pixelDiff(a,b){
  let diff=0
  for(let i=0;i<a.length;i+=4){
    if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>32)diff++
  }
  return Math.round(1000*diff/(a.length/4))/10
}
async function pixels(img){
  await img.decode()
  const canvas=document.createElement('canvas')
  canvas.width=180;canvas.height=320
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#fff';ctx.fillRect(0,0,180,320)
  ctx.drawImage(img,0,0,180,320)
  return ctx.getImageData(0,0,180,320).data
}
export function display(rows,data,act,api,current=()=>data){
  const root=$('designGallery')
  root.replaceChildren()
  for(const [index,row] of rows.entries()){
    const card=append(root,'article')
    const label=String.fromCharCode(65+index)
    append(card,'strong',label+' · '+row.device)
    append(card,'p',row.brief)
    if(row.url){
      const link=append(card,'a',t('원본 열기 ↗','Open original ↗'))
      link.href=row.url;link.target='_blank';link.rel='noopener noreferrer'
    }
    if(row.notice)append(card,'small',row.notice)
    if(row.pending){
      button(card,t('생성 결과 확인','Check progress'),()=>act('refresh',row))
      continue
    }
    let img
    if(row.image){
      img=append(card,'img')
      img.alt=label;img.src=row.image
    }
    if(!row.image&&!row.url&&!row.ready)continue
    button(card,t('수정 요청','Revise'),async()=>{
      const brief=await askText(t('이 시안을 어떻게 바꿀까요?','What should change?'))
      if(brief?.trim())return act('generate',row,brief.trim())
    })
    const start=data.design.options?.start
    button(card,start?t('선택 후 개발 시작','Select and start'):t('대화에 시안 첨부','Attach to composer'),()=>{
      const field=document.querySelector('#compose textarea')
      const original=field.value.trim()
      const info=t('선택한 시안 자료를 개발 AI에 보냅니다. 입력창의 요청을 시안 구현 요청으로 바꿀까요?','Design details will go to the developer AI. Replace the draft with an implementation request?')
      if(original&&original!==row.brief&&!confirm(info))return
      document.querySelector('[data-screen=chat]').click()
      field.value=t('선택한 시안을 기존 프로젝트에 맞게 구현하고 화면 차이를 점검해 테스트해 주세요. ','Implement the selected design, verify visual differences and run tests. ')+row.brief
      field.dispatchEvent(new window.Event('input',{bubbles:true}))
      window.dispatchEvent(new window.Event('anthias:task-draft'))
      selected={id:row.id,project:data.projectId}
      const chip=$('designChip')
      chip.hidden=false;chip.onclick=detach
      chip.textContent=t('시안 ','Design ')+label+' ×'
      if($('chatIntent'))$('chatIntent').value=''
      if(start)$('compose').requestSubmit()
      else field.focus()
    })
    if(!img||data.remote)continue
    button(card,t('구현 화면 비교','Compare implementation'),async()=>{
      const job=current().jobs.find(j=>j.designId===row.id)
      const target={projectId:data.projectId,device:row.device.toLowerCase(),...(job?{id:job.id}:{})}
      let shot
      try{shot=await api('/capture',target)}catch(e){
        if(!job||!confirm(t('이 작업의 미리보기 서버를 시작할까요?','Start this job’s preview server?')))throw e
        await api('/capture',{...target,action:'preview.start'})
        await new Promise(r=>setTimeout(r,1600))
        shot=await api('/capture',target)
      }
      const out=append(card,'div')
      const actual=append(out,'img')
      actual.src=shot.image;actual.alt=t('구현 화면','Implementation')
      const delta=pixelDiff(await pixels(img),await pixels(actual))
      append(out,'p',t('축소 화면 픽셀 차이 ','Changed pixels in scaled preview ')+delta+'% · '+t('폰트와 실제 데이터 차이 포함','includes fonts and live data'))
      if(job)button(out,t('같은 작업에 보정 요청','Refine in this workspace'),async()=>{
        const feedback=await askText(t('수정할 차이를 알려주세요.','Describe differences to fix.'))
        if(!feedback?.trim())return
        await api('/control',{id:job.id,action:'resume',prompt:t('시안과 비교하여 보정 후 테스트하세요. ','Adjust to the design and run tests. ')+feedback})
        append(out,'small',t('보정 요청 완료','Refinement submitted'))
      })
    })
  }
}
