import {randomUUID} from 'node:crypto'
import fs from 'node:fs'

// design-render.js pulls in optional deps (sanitize-html, postcss, tailwindcss); load only when a design action needs it
const renderer=()=>import('./design-render.js')

export function designOptions(input={}){
  const {mode='manual',count=1,start=false,remote=false}=input
  if(!['manual','suggest','first','off'].includes(mode)||![1,2,3].includes(count)||typeof start!=='boolean'||typeof remote!=='boolean')throw Error()
  return {mode,count,start,remote}
}

export function designBoard(file,tools,render=async(...args)=>(await renderer()).renderDesign(...args)){
  const boards=new Map(fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[])
  const locks=new Set()
  function save(){
    fs.writeFileSync(file+'.tmp',JSON.stringify([...boards]),{mode:0o600})
    fs.renameSync(file+'.tmp',file)
  }
  function list(project,name){
    return (boards.get(project)||[]).filter(r=>r.name===name).map(({reference,revision,canvas,...row})=>({...row,ready:!!reference}))
  }
  function find(project,name,id){
    const row=boards.get(project)?.find(r=>r.name===name&&r.id===id)
    if(!row)throw Error('unknown design')
    return row
  }
  function reference(project,name,id){
    const row=find(project,name,id)
    if(!row.reference||row.pending)throw Error('not ready')
    return row.reference
  }
  async function update(project,name,body,allowed=()=>true){
    if(locks.has(project))throw Error('busy')
    locks.add(project)
    try{
      const {action,id,device}=body
      if(action==='clear'){boards.delete(project);save();return []}
      if(action==='refresh'){
        const row=find(project,name,id)
        if(!row.canvas||!row.pending)throw Error()
        const result=await tools.fetchScreen(row.canvas,row.revision)
        if(result){
          const {staticMarkup,tokens}=await renderer()
          const markup=staticMarkup(result.source)
          if(!markup.trim())throw Error()
          const theme=tokens(result.theme)
          const image=await render(markup,row.device,theme).catch(()=>null)
          const ref=JSON.stringify(theme)+'\n'+markup
          if(!allowed())throw Error('revoked')
          Object.assign(row,{image,reference:ref.slice(0,24000),revision:result.revision,pending:false,
            notice:image?'정적 미리보기 · 외부 이미지와 스크립트 제외':'HTML 수신 완료 · 원본 링크에서 확인하세요.'})
          save()
        }
        return list(project,name)
      }
      if(action!=='generate'||typeof body.brief!=='string'||!body.brief.trim()||body.brief.length>2000||!['MOBILE','DESKTOP'].includes(device))throw Error()
      const previous=id?find(project,name,id):null
      if(previous?.pending)throw Error()
      const count=previous?1:designOptions({count:body.count}).count
      const rows=[],existing=boards.get(project)||[]
      for(let i=0;i<count;i++){
        if(!allowed())throw Error()
        const brief=body.brief.trim()
        const variant=count===1?'':' Layout direction: '+['minimal and compact','editorial and spacious','visual hierarchy with cards'][i]
        const prompt=previous?'Revise the existing screen. '+(previous.canvas?'':(previous.reference||previous.brief).slice(0,24000))+'\nChanges: '+brief:brief+variant
        const result=await tools.generate(name,prompt,device,previous?.canvas)
        if(!allowed())throw Error('revoked')
        let image,markup
        if(result.html){
          const {staticMarkup,tokens}=await renderer()
          markup=staticMarkup(result.html)
          if(!markup.trim())throw Error()
          image=await render(markup,device,tokens()).catch(()=>null)
          if(!allowed())throw Error('revoked')
        }
        const canvas=name==='stitch'?result.url.split('/').at(-1):undefined
        const row={id:randomUUID(),name,brief,device,url:result.url,
          notice:markup?(image?'정적 미리보기 · 이 PC에만 저장':'시안은 받았지만 미리보기를 만들지 못했습니다. 개발 요청에는 첨부할 수 있습니다.'):result.notice,
          image:image||undefined,canvas,pending:!!canvas,revision:previous?.revision,reference:markup?.slice(0,24000)||''}
        rows.push(row)
        if(previous)boards.set(project,boards.get(project).map(r=>r===previous?row:r))
        else boards.set(project,[...rows,...existing].slice(0,30))
        save()
      }
      return list(project,name)
    }finally{locks.delete(project)}
  }
  return {list,update,reference}
}
