import {detach,display,t} from './design-flow.js'
import {authorized} from './auth.js'

const $=id=>document.getElementById(id)
const titles={claude:'Claude Design',stitch:'Google Stitch'}
const labels={
  unknown:'확인 대기',missing:'미설치',login:'로그인 필요',upgrade:'Claude Code 업데이트 필요',
  account:'Claude 계정 로그인 필요',unavailable:'/design 명령을 찾을 수 없습니다.',
  canvas:'Canvas API 키 필요',signedIn:'로그인됨 · 연결 확인 필요',
  credential:'인증 정보 있음 · 연결 확인 필요',failed:'연결 실패 · 인증과 권한을 확인하세요.'
}
const hint={
  claude:{missing:'npm install -g @anthropic-ai/claude-code',login:'claude auth login',account:'claude auth login --claudeai'},
  stitch:{missing:'npm install -g @google/stitch',login:'stitch login',canvas:'Stitch 설정 → API Keys'}
}
let saved,project,signature,working=false,generating=false,loaded,optionsKey,latest,rows=[],retry
export function mountDesign(data,refresh){
  const root=$('designPanel'),request=$('designRequest')
  if(!root)return
  latest=data
  const design=data.design
  if(project!==data.projectId||!design){
    clearTimeout(retry);detach();rows=[];loaded=optionsKey=null;$('designGallery').replaceChildren()
    if($('designClear'))$('designClear').hidden=true
    project=data.projectId
    $('designBrief').value=''
    $('designResult').replaceChildren()
    signature=saved=undefined
    request.open=false
  }
  root.hidden=!design||data.remote
  if(!design){request.hidden=true;return}
  const select=$('designDefault'),save=$('designSave'),status=$('designStatus')
  const run=$('designRun'),result=$('designResult'),target=design.name
  const cfg=design.options||{mode:'manual',count:1}
  if(optionsKey!==JSON.stringify(cfg)||saved!==target){
    optionsKey=JSON.stringify(cfg)
    $('designMode').value=cfg.mode
    $('designCount').value=String(cfg.count)
    $('designStart').checked=!!cfg.start
    $('designRemote').checked=!!cfg.remote
    $('designRemoteLabel').hidden=!!data.device
    detach();clearTimeout(retry);rows=[];loaded=null;$('designGallery').replaceChildren()
    if($('designClear'))$('designClear').hidden=true
  }
  if(saved!==target){
    select.value=target
    saved=target
    result.replaceChildren()
  }
  $('designBadge').textContent=titles[target]||'사용 안 함'
  request.hidden=!target||cfg.mode==='off'
  $('previewKind').hidden=target!=='claude'
  $('designTarget').textContent=titles[target]||''
  const current=design.providers.find(p=>p.name===target)
  function controls(){
    select.disabled=save.disabled=working||generating
    run.disabled=generating||working||current?.busy||current?.state!=='verified'
    run.textContent=generating?'시안 요청 중…':current?.state==='verified'?'시안 요청':'설정 → 디자인에서 연결 확인 필요'
    for(const b of root.querySelectorAll('[data-test-design]')){
      b.disabled=working||generating||design.providers.find(p=>p.name===b.dataset.testDesign)?.busy
    }
  }
  async function send(body,path='/design'){
    const response=await authorized(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    if(!response.ok)throw Error(({401:'다시 로그인하세요.',409:'설정 또는 작업 상태가 변경되었습니다.',428:'소유자 확인이 취소되었습니다.'})[response.status]||'처리하지 못했습니다. 연결 및 사용 권한을 확인하세요.')
    return response.json()
  }
  async function configure(action,name){
    working=true
    controls()
    status.textContent=action==='login'?'PC 브라우저에서 Google 로그인을 완료하세요.':action==='check'?'연결 확인 중…':'저장 중…'
    try{
      const next=await send({action,name,projectId:project,options:{mode:$('designMode').value,count:Number($('designCount').value),start:$('designStart').checked,remote:$('designRemote').checked}})
      if(project!==data.projectId)return
      const row=next.providers.find(p=>p.name===name)
      status.textContent=action==='save'?'기본 디자인 도구를 저장했습니다.':titles[name]+' · '+(row?.state==='verified'?'연결 확인 완료':labels[row?.state]||'확인 필요')
      data.design=next
    }catch(e){status.textContent=e.message}
    finally{working=false;if(project===data.projectId)mountDesign(data,refresh);await refresh()}
  }
  save.onclick=()=>configure('save',select.value)
  select.onchange=()=>{status.textContent=''}
  const snapshot=JSON.stringify([!!data.device,design.providers])
  if(snapshot!==signature){
    signature=snapshot
    const list=$('designConnections')
    list.replaceChildren()
    for(const item of design.providers){
      const row=document.createElement('div'),info=document.createElement('div')
      const label=document.createElement('strong'),detail=document.createElement('small')
      label.textContent=titles[item.name]+(item.version?' · '+item.version:'')
      detail.textContent=item.busy?'처리 중…':item.state==='verified'?(item.name==='claude'?'응답 및 /design 확인':'프로젝트 조회 확인'):labels[item.state]||'확인 중…'
      if(item.state==='verified')detail.className='design-ok'
      info.append(label,detail)
      const command=hint[item.name]?.[item.state]
      if(command){
        const code=document.createElement('code')
        code.textContent=command
        info.append(code)
      }
      const check=document.createElement('button')
      check.type='button'
      check.className='light'
      check.dataset.testDesign=item.name
      check.textContent='연결 확인'
      check.setAttribute('aria-label',titles[item.name]+' 연결 확인')
      check.onclick=()=>configure('check',item.name)
      const actions=document.createElement('div')
      if(!data.device&&item.name==='stitch'&&['login','failed','canvas'].includes(item.state)){
        const login=document.createElement('button')
        login.type='button'
        login.dataset.testDesign='stitch'
        login.textContent='Google 로그인'
        login.onclick=()=>configure('login','stitch')
        actions.append(login)
      }
      actions.append(check)
      row.append(info,actions)
      list.append(row)
    }
  }
  async function act(action,row,brief){
    if(generating||project!==data.projectId||saved!==target)return
    clearTimeout(retry)
    generating=true
    controls()
    result.textContent=t('처리 중…','Working…')
    try{
      const answer=await send({action,name:target,projectId:project,id:row?.id,brief,
        count:cfg.count,device:row?.device||$('designDevice').value,staticPreview:row?.staticPreview??($('previewType').value==='static')})
      if(project!==data.projectId||saved!==target)return
      if(action==='generate'||action==='clear')detach()
      rows=answer.rows
      display(rows,latest,act,(path,body)=>send(body,path),()=>latest)
      $('designClear').hidden=!rows.length||data.remote
      result.textContent=rows.length?t('시안을 선택하면 개발 AI에 시안 자료가 전달됩니다.','Selecting a design shares its reference with the developer AI.'):''
      const pending=rows.find(r=>r.pending)
      if(pending&&request.open){
        const until=loaded?.until||0
        if(Date.now()<until){
          const resume=()=>{if(request.open&&!document.hidden&&Date.now()<until)void act('refresh',pending)}
          retry=setTimeout(()=>{
            if(!request.open)return
            if(document.hidden)document.addEventListener('visibilitychange',resume,{once:true})
            else void act('refresh',pending)
          },15000)
        }
      }
    }catch(e){result.textContent=e.message}
    finally{generating=false;controls();if(action!=='list'&&action!=='refresh')await refresh()}
  }
  request.ontoggle=()=>{
    if(!request.open||request.hidden||generating)return
    loaded={until:Date.now()+300000}
    void act('list')
  }
  $('designClear').onclick=()=>{
    if(confirm(t('로컬 시안과 개발 참조 자료를 지울까요? 외부 프로젝트는 유지됩니다.','Clear local designs and references? Provider projects will remain.')))void act('clear')
  }
  run.onclick=()=>{
    const brief=$('designBrief').value.trim()
    if(!brief){$('designBrief').focus();return}
    if(cfg.count>1&&!confirm(t('서비스에 요청할 시안 수 · ','Design requests · ')+cfg.count))return
    loaded={until:Date.now()+300000}
    void act('generate',null,brief)
  }
  controls()
}
