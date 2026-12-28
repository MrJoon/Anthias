import {askText} from './ask-text.js'
import {english,label as tr} from './language.js'
import {authorized} from './auth.js'
const $=s=>document.querySelector(s)
function add(root,tag,text,cls){
  const node=document.createElement(tag)
  if(text)node.textContent=text
  if(cls)node.className=cls
  root.append(node)
  return node
}
function button(root,text,fn,cls='light'){
  const b=add(root,'button',text,cls)
  b.type='button'
  b.onclick=async()=>{
    b.disabled=true
    try{await fn()}catch(e){window.alert(tr(e.message))}finally{b.disabled=false}
  }
  return b
}
function dialog(title){
  const box=add(document.body,'dialog','','manage-box')
  const head=add(box,'div','','manage-row')
  add(head,'h2',title)
  button(head,'닫기',()=>box.close())
  box.onclose=()=>box.remove()
  box.showModal()
  return box
}
function field(root,label,value='',type='text'){
  const wrap=add(root,'label',label)
  const input=add(wrap,type==='textarea'?'textarea':'input')
  if(type==='checkbox'){input.type=type;input.checked=value;wrap.prepend(input)}
  else{
    if(type!=='textarea')input.type=type
    input.value=value
    if(type==='number')input.min='0'
  }
  return input
}
const sorted=items=>[...items].sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite)||a.name.localeCompare(b.name,'ko'))
export function mountManagement(state,headers,refresh,post,selectView){
  const {projectId,projects=[],remote}=state
  async function send(action,values={}){
    const r=await authorized('/manage',{method:'POST',headers:{'Content-Type':'application/json',...headers()},body:JSON.stringify({action,projectId,...values})})
    if(!r.ok)throw Error(r.status===409?'작업 중이거나 프로젝트가 변경되었습니다.':({repos:'gh 설치와 GitHub 로그인을 확인하세요.',clone:'저장소 권한과 대상 경로를 확인하세요. 실패한 폴더가 남아 있을 수 있습니다.',create:'이름이 중복되거나 유효하지 않습니다. 저장 위치도 확인하세요.',install:'npm 설치 실패. 프로젝트와 네트워크를 확인하세요.',restore:'백업 형식 또는 설정값을 확인하세요.'})[action]||'입력값과 작업 상태를 확인하세요.')
    const data=await r.json()
    if(!['repos','environment','export','storage'].includes(action))await refresh()
    return data
  }
  const change=async id=>{
    if(remote){
      if(await post('/switch-request',{projectId,id}))window.alert('PC에 전환을 요청했습니다. 승인 후 새 접속 키로 다시 연결하세요.')
    }else await selectView(id)
  }
  const designate=id=>{
    if(window.confirm(tr('외부 접속에 사용할 프로젝트를 바꾸면 현재 외부 접속 키가 모두 만료됩니다. 변경할까요?')))
      return post('/project',{action:'default',id})
  }
  const summary=new Map((state.projectSummary||[]).map(p=>[p.id,p]))
  const projectLabel=p=>{
    const {active=0,attention=0}=summary.get(p.id)||{}
    const counts=[]
    if(p.id!==projectId){
      if(active)counts.push(english()?`${active} running`:`실행 중 ${active}`)
      if(attention)counts.push(english()?`${attention} need attention`:`확인 필요 ${attention}`)
    }
    if(p.id===state.defaultProjectId)counts.push(tr('외부 접속 기본값'))
    return [(p.favorite?'★ ':'')+p.name,...counts].join(' · ')
  }
  function uploadButton(parent,created){
    button(parent,created?created.name+'에 파일 업로드':'파일 업로드',()=>{
      const box=dialog((created?.name||state.project)+' · 파일 업로드')
      add(box,'p','PC 프로젝트의 anthias-uploads 폴더에 저장합니다. 파일당 10MB, 전체 100MB·100개까지 가능합니다. 같은 이름은 건너뜁니다.')
      add(box,'p','이 프로젝트에서 요청을 @uploads 로 시작하면 폴더 전체를 AI 작업에 포함합니다. 민감한 자료는 올리지 마세요.')
      const input=field(box,'파일 선택','','file')
      input.multiple=true
      input.style.maxWidth='100%'
      const results=add(box,'div')
      results.setAttribute('aria-live','polite')
      button(box,'업로드',async()=>{
        const files=Array.from(input.files)
        if(!files.length)throw Error('파일을 선택하세요.')
        results.replaceChildren()
        for(const file of files){
          const row=add(results,'p',file.name+' · 전송 중')
          if(file.size>10485760){row.textContent=file.name+' · 10MB 초과';continue}
          const data=await new Promise((resolve,reject)=>{
            const reader=new FileReader()
            reader.onload=()=>resolve(reader.result.split(',')[1])
            reader.onerror=()=>reject(Error('파일을 읽을 수 없습니다.'))
            reader.readAsDataURL(file)
          })
          const r=await authorized('/upload',{method:'POST',headers:{'Content-Type':'application/json',...headers()},
            body:JSON.stringify({projectId,createdId:created?.id,name:file.name,data})})
          row.textContent=file.name+' · '+(r.ok?'저장 완료':({409:'동일한 파일이 있거나 대상이 바뀌었습니다.',413:'저장 한도 초과',403:'업로드 권한이 없습니다.',401:'다시 로그인하세요.'})[r.status]||'파일 이름과 폴더를 확인하세요.')
        }
      },'primary')
    })
  }
  const quick=$('#quickRepo'), choices=remote?state.choices||[]:sorted(projects)
  quick.hidden=!choices.length
  quick.replaceChildren(new Option(remote?'전환 요청 · '+state.project:projectLabel(projects.find(p=>p.id===projectId)||{id:projectId,name:state.project}),''),...choices.filter(p=>p.id!==projectId).map(p=>new Option(projectLabel(p),p.id)))
  quick.onchange=()=>{const id=quick.value;quick.value='';if(id)void change(id)}
  const manager=$('#projectManager'),backup=$('#settingsBackup'),notice=$('#switchNotice')
  const options=$('#creationSettings')
  options.hidden=backup.hidden=$('#threadManage').hidden=remote
  manager.hidden=false
  manager.replaceChildren()
  notice.hidden=true
  if(remote){
    const mode=state.creationMode||'off'
    const pending=state.creationResult?.status==='pending'
    add(manager,'p','현재 프로젝트 · '+state.project)
    const create=button(manager,'새 프로젝트 만들기',()=>{
      const box=dialog('새 프로젝트 만들기')
      const name=field(box,'프로젝트 이름')
      name.maxLength=60
      name.placeholder='예: 나의 첫 앱'
      add(box,'p','PC에 지정된 폴더 안에 새 Git 프로젝트를 만듭니다. 전환은 PC에서 승인합니다.')
      const error=add(box,'p')
      error.setAttribute('role','alert')
      button(box,mode==='direct'?'바로 만들기':'PC에 생성 요청',async()=>{
        const r=await authorized('/project-create',{method:'POST',headers:{'Content-Type':'application/json',...headers()},body:JSON.stringify({projectId,name:name.value.trim()})})
        if(!r.ok){
          error.textContent=r.status===409?'진행 중인 요청이나 같은 이름의 폴더가 있습니다.':r.status===400?'이름과 저장 위치를 확인하세요. 경로는 입력할 수 없습니다.':'PC에서 접속 권한을 확인하세요.'
          return
        }
        box.close()
        await refresh()
      },'primary')
      name.focus()
    },'primary')
    create.disabled=!state.grant||mode==='off'||pending
    add(manager,'p',state.requestsBlocked?'현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.':!state.grant?'조회 전용입니다. 요청 권한으로 다시 접속하세요.':mode==='off'?'PC의 설정 → 원격 프로젝트 생성에서 허용할 수 있습니다.':mode==='direct'?'PC에 지정된 폴더에 즉시 생성됩니다.':'이름을 입력하면 PC에서 승인한 뒤 생성합니다.')
    const result=state.creationResult
    if(result)add(manager,'p',result.name+' · '+({pending:'PC 승인 대기 중',created:'생성 완료. PC에서 전환을 승인하면 새 키로 다시 접속하세요.',denied:'PC에서 요청을 거절했습니다.'})[result.status])
    if(result?.status==='created'&&mode!=='off')uploadButton(manager,result)
    if(state.grant?.direct&&!state.device)uploadButton(manager)
    if(choices.length){
      add(manager,'h2','전환 요청')
      for(const p of choices)button(manager,p.name,()=>change(p.id)).translate=false
    }
    if(state.requestsBlocked){
      notice.hidden=false
      notice.textContent='현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.'
    }
    return
  }
  options.hidden=backup.hidden=!!state.device
  const current=projects.find(p=>p.id===projectId)
  const configure=()=>{
    const box=dialog('원격 프로젝트 생성')
    add(box,'p',english()?'Applies to users with request access to '+state.project+'. Read-only users cannot create projects.':state.project+'에 요청 권한으로 접속한 사용자에게 적용됩니다. 조회 전용 사용자는 만들 수 없습니다.')
    const mode=add(add(box,'label','생성 권한'),'select')
    mode.append(new Option('차단','off'),new Option('매번 PC에서 승인','ask'),new Option('즉시 생성','direct'))
    mode.value=current?.creation?.mode||'direct'
    const root=field(box,'PC의 저장 폴더 · 기본값은 자동 생성',state.creationFolder)
    add(box,'p','다른 위치를 쓰려면 기존 폴더의 절대 경로를 입력하세요. 생성 후 프로젝트 전환은 별도로 승인합니다.')
    if(current?.policy?.allowRemote===false)add(box,'p','프로젝트 설정에서 외부 작업 요청을 허용해야 합니다.')
    button(box,'저장',async()=>{
      await send('creationPolicy',{mode:mode.value,root:root.value.trim()})
      box.close()
    },'primary')
  }
  options.replaceChildren()
  add(options,'h2','원격 프로젝트 생성')
  button(options,({ask:'매번 PC에서 승인',off:'차단',direct:'즉시 생성'})[current?.creation?.mode||'direct']+' · 변경',configure)
  if(state.creationRequest){
    const {name,id}=state.creationRequest
    notice.hidden=false
    notice.replaceChildren()
    add(notice,'strong','새 프로젝트 생성 요청 · '+name)
    add(notice,'span',state.creationFolder)
    button(notice,'생성 승인',()=>send('creationDecision',{id,approve:true}))
    button(notice,'거절',()=>send('creationDecision',{id,approve:false}))
  }
  const requested=projects.find(p=>p.id===state.switchRequest)
  if(requested){
    notice.hidden=false
    notice.replaceChildren()
    add(notice,'strong','외부 전환 요청 · '+requested.name)
    button(notice,'외부 접속에 사용할 프로젝트로 지정',()=>designate(requested.id))
    button(notice,'거절',()=>send('dismiss'))
  }
  const repo=$('#repo'), prev=repo.value
  repo.replaceChildren(...sorted(projects).map(p=>new Option(projectLabel(p)+(p.root?' · '+p.root:''),p.id)))
  repo.value=projects.some(p=>p.id===prev)?prev:projectId
  manager.replaceChildren()
  const actions=add(manager,'div','','manage-row')
  button(actions,'외부 접속에 사용할 프로젝트로 지정',()=>designate(projectId)).disabled=projectId===state.defaultProjectId
  function creation(clone){
    const box=dialog(clone?'GitHub에서 가져오기':'새 프로젝트')
    let slug
    if(clone){
      slug=field(box,'저장소 · 소유자/이름')
      button(box,'내 저장소 불러오기',async()=>{
        const {repos}=await send('repos')
        const list=add(box,'select')
        list.setAttribute('aria-label','GitHub 저장소')
        list.append(new Option('저장소 선택',''),...repos.map(r=>new Option(r,r)))
        list.onchange=()=>slug.value=list.value
      })
    }
    const name=clone&&!state.device?null:field(box,'프로젝트 이름')
    const path=field(box,clone?'새 폴더의 절대 경로':'저장할 상위 폴더 (선택)')
    if(state.device)path.parentNode.hidden=true
    if(name){
      name.maxLength=60
      name.placeholder='예: 나의 첫 앱'
      path.placeholder=state.creationFolder
      name.focus()
    }
    add(box,'p',clone?'gh 계정으로 복제합니다. 기존 폴더는 덮어쓰지 않습니다.':'새 폴더에 main 브랜치와 빈 첫 커밋을 만듭니다.')
    button(box,clone?'복제하고 등록':'만들고 등록',async()=>{
      const {id}=await send(clone?'clone':'create',clone?{path:path.value.trim(),name:name?.value.trim(),slug:slug.value.trim()}:{name:name.value.trim(),parent:path.value.trim()})
      box.close()
      await change(id)
    },'primary')
  }
  button(actions,'새 프로젝트 만들기',()=>creation(false),'primary')
  uploadButton(actions)
  if(!state.device)button(actions,'원격 생성 권한',configure)
  button(actions,'GitHub 가져오기',()=>creation(true))
  button(actions,'목록 관리',()=>{
    const box=dialog('등록한 프로젝트')
    for(const p of sorted(projects)){
      const row=add(box,'div','','manage-row')
      add(row,'strong',p.name+(p===current?(english()?' · Current':' · 현재'):''))
      const update=async(action,extra)=>{await send(action,{id:p.id,...extra});box.close()}
      button(row,p.favorite?'★ 해제':'☆ 즐겨찾기',()=>update('favorite'))
      button(row,'이름 변경',async()=>{const name=await askText(tr('표시 이름'),p.name);if(name)return update('rename',{name})})
      if(p!==current&&p.id!==state.defaultProjectId)button(row,'등록 해제',()=>{if(confirm('목록에서만 제거합니다. 폴더와 기록은 유지됩니다.'))return update('remove')})
    }
  })
  if(!state.device)button(actions,'프로젝트 설정',()=>{
    const box=dialog(current.name+(english()?' settings':' 설정')), p=current.policy||{}
    const agent=add(add(box,'label','자동 배정 시 선호 AI'),'select')
    agent.append(new Option('공통 설정',''),...state.providers.map(v=>new Option(v.name+(v.ready?'':' · '+tr(v.status)),v.name)))
    agent.value=p.preferred||''
    const rules=field(box,'작업 규칙 · AI에 전달되므로 비밀값은 제외하세요',p.rules,'textarea')
    rules.maxLength=1500
    const tokens=field(box,'작업별 토큰 상한 · 0은 제한 없음',p.tokens||0,'number')
    const usd=field(box,'작업별 USD 상한 · 호출 사이에 확인',p.usd||0,'number')
    usd.step='any'
    const allow=field(box,'외부 작업 요청 허용',p.allowRemote!==false,'checkbox')
    const listed=field(box,'외부 전환 요청 목록에 이름 공개',!!p.listed,'checkbox')
    button(box,'저장',async()=>{
      await send('policy',{id:projectId,policy:{preferred:agent.value,rules:rules.value,tokens:Number(tokens.value),usd:Number(usd.value),allowRemote:allow.checked,listed:listed.checked}})
      box.close()
    },'primary')
  })
  button(actions,'환경 점검',async()=>{
    const env=await send('environment'), box=dialog('개발 환경')
    add(box,'p','Node '+env.node)
    for(const [label,key] of [['package.json','package'],['package-lock.json','lock'],['node_modules','modules']])add(box,'p',label+' · '+(english()?(env[key]?'Found':'Missing'):(env[key]?'있음':'없음')))
    if(env.package)button(box,'npm 의존성 설치',async()=>{
      if(!confirm('현재 프로젝트에서 npm install --ignore-scripts를 실행합니다. 잠금 파일과 설치 폴더가 변경될 수 있습니다.'))return
      await send('install')
      add(box,'p','설치 완료 · 설치 스크립트는 실행하지 않았습니다.')
    })
  })
  button(actions,'저장 공간',async()=>{
    const {ids,logs}=await send('storage')
    const box=dialog('저장 공간 정리')
    add(box,'p','변경 없는 임시 복제본만 정리합니다. 해당 작업은 재개할 수 없습니다. 원본 프로젝트는 유지됩니다.')
    button(box,english()?'Clean temporary folders ('+ids.length+')':'임시 폴더 '+ids.length+'개 정리',async()=>{if(confirm('복제본을 삭제할까요?')){await send('clean',{ids});box.close()}}).disabled=!ids.length
    button(box,english()?'Clean step logs ('+logs+')':'단계 로그 '+logs+'개 정리',async()=>{if(confirm('답변과 사용량을 남기고 종료된 작업의 단계 로그를 삭제할까요?')){await send('logs');box.close()}}).disabled=!logs
  })
  $('#threadManage').onclick=()=>{
    const box=dialog('대화 관리')
    const query=field(box,'보관한 대화 포함 검색')
    const list=add(box,'div')
    const seen=new Set()
    for(const j of state.jobs){
      const session=j.session||'기본'
      if(seen.has(session))continue
      seen.add(session)
      const row=add(list,'div','','manage-row')
      const label=/^새 대화 · \d+$/.test(session)?state.jobs.findLast(x=>x.session===session).prompt.slice(0,36):session
      add(row,'strong',label)
      const update=async(action,value,name)=>{
        await send('thread',{thread:{session,action,value,name}})
        box.close()
        if(['rename','delete'].includes(action))window.dispatchEvent(new window.CustomEvent('anthias:thread-changed',{detail:{from:session,to:name}}))
        if($('#session').value===session&&['rename','delete','archived'].includes(action)){
          $('#session').value=name||'새 대화 · '+Date.now()
          $('#session').dispatchEvent(new window.Event('change'))
        }
      }
      button(row,j.pinned?'고정 해제':'고정',()=>update('pinned',!j.pinned))
      button(row,'이름 변경',async()=>{const name=await askText(tr('새 대화 이름'),label);if(name)return update('rename',null,name.trim())})
      button(row,j.archived?'복원':'보관',()=>update('archived',!j.archived))
      button(row,'삭제',()=>{if(confirm('대화와 사용량 기록을 삭제합니다. 작업 폴더는 유지됩니다.'))return update('delete')})
    }
    query.oninput=()=>{for(const row of list.children)row.hidden=!row.firstChild.textContent.toLowerCase().includes(query.value.toLowerCase())}
  }
  backup.replaceChildren()
  add(backup,'h2','AI 설정 백업')
  const row=add(backup,'div','','manage-row')
  button(row,'백업 다운로드',async()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(await send('export'),null,2)],{type:'application/json'}))
    const a=add(row,'a')
    a.href=url;a.download='anthias-settings.json';a.click();a.remove()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  })
  const file=add(row,'input')
  file.type='file';file.accept='.json';file.hidden=true
  button(row,'백업 복원',()=>file.click())
  file.onchange=async()=>{
    try{
      if(!file.files[0]||file.files[0].size>16000)throw Error()
      const backup=JSON.parse(await file.files[0].text())
      if(confirm('공통 AI 선택, 활성화, 선호도 및 한도 설정을 덮어쓸까요?')){await send('restore',{backup});window.alert('복원 완료')}
    }catch{window.alert('파일 형식 또는 작업 상태를 확인하세요.')}
  }
}
