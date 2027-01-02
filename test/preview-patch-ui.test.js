import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'

const HTML=readFileSync('public/index.html','utf8'),HANGUL=/[가-힣]/
const shots=['desktop','mobile'].map(device=>({path:'/',device,now:`now-${device}.jpg`,expected:`expected-${device}.jpg`}))
let boots=0

async function bootPage(t,{lang='ko',hasDevScript=true,remote=false,chatProject=false,agree=true,previewReply,pollReplies,pollStatus=200,jobStatus=202,jobDelayMs=0,seedSession={},projects,previewOwnerProject,tunnel,tunnelReply,stateGate}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  for(const [k,v] of Object.entries(seedSession))window.sessionStorage.setItem(k,v)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  const id='pv-'+(++boots)
  const projectList=projects||[{id:'p',name:'demo',chat:chatProject,policy:{}}]
  const state={
    remote,hasDevScript,chatProject,projectId:projectList[0].id,project:projectList[0].name,
    projects:projectList,
    preferred:{},stats:{},slack:{},available:['Codex'],order:['Codex'],quota:{},providers:[],
    screenCheck:true,screenPages:[],jobs:[],...(tunnel?{tunnel}:{})
  }
  const sent=[],polls=[],pollHeaders=[],loaded=[],imageHeaders=[],asked=[]
  let pollIdx=0,urls=0,stateCalls=0
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    confirm:text=>{asked.push(text);return agree},alert:()=>{},
    fetch:async(url,init={})=>{
      if(init.method==='POST'){
        const body=JSON.parse(init.body)
        sent.push([url,body,init])
        if(url==='/preview-patch'&&body.action==='create'){
          const reply=typeof previewReply==='function'?await previewReply(body):previewReply||{id,state:'running'}
          return Response.json(reply.body??reply,{status:reply.status??202})
        }
        if(url==='/jobs'){
          if(jobDelayMs)await delay(jobDelayMs)
          return Response.json({id:'job-1'},{status:jobStatus})
        }
        if(url==='/tunnel'&&tunnelReply){
          const reply=typeof tunnelReply==='function'?await tunnelReply(body):tunnelReply
          return Response.json(reply.body??reply,{status:reply.status??200})
        }
        return Response.json({ok:true})
      }
      if(url.startsWith('/preview-patch/')&&url.includes('/screens/')){
        loaded.push(url)
        imageHeaders.push({...init.headers})
        if(previewOwnerProject&&init.headers?.['X-Anthias-View']!==previewOwnerProject)return Response.json({},{status:404})
        return new Response('jpeg',{headers:{'content-type':'image/jpeg'}})
      }
      if(url.startsWith('/preview-patch/')){
        polls.push(url)
        pollHeaders.push({...init.headers})
        if(previewOwnerProject&&init.headers?.['X-Anthias-View']!==previewOwnerProject)return Response.json({},{status:404})
        const status=typeof pollStatus==='function'?pollStatus(pollIdx):pollStatus
        if(status!==200)return Response.json({},{status})
        const next=Array.isArray(pollReplies)?pollReplies[Math.min(pollIdx++,pollReplies.length-1)]:pollReplies||{
          id,state:'done',possible:true,plan:'버튼을 파란색으로 바꿉니다.',path:'/',shots,agent:'Codex',usage:{input:400,output:80}
        }
        return Response.json(next)
      }
      const call=++stateCalls
      if(stateGate)await stateGate(call,init)
      const view=init.headers?.['X-Anthias-View']
      const picked=view&&projectList.find(p=>p.id===view)
      return Response.json(picked?{...state,projectId:picked.id,project:picked.name,chatProject:Boolean(picked.chat)}:state)
    }
  }
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  const {createObjectURL,revokeObjectURL}=URL
  Object.assign(URL,{createObjectURL:()=>'blob:'+(++urls),revokeObjectURL(){}})
  t.after(async()=>{
    await delay(20)
    for(const [key,d] of old)d?Object.defineProperty(globalThis,key,d):delete globalThis[key]
    Object.assign(URL,{createObjectURL,revokeObjectURL})
    window.close()
  })
  await import('../public/app.js?preview-'+boots)
  const ui={
    window,state,sent,polls,pollHeaders,loaded,imageHeaders,asked,id,
    el:s=>window.document.querySelector(s),
    all:s=>[...window.document.querySelectorAll(s)],
    type(text){
      const ta=window.document.querySelector('#compose textarea')
      ta.value=text
      ta.dispatchEvent(new window.Event('input',{bubbles:true}))
    },
    async until(ready){
      for(let i=0;i<250&&!ready();i++)await delay(10)
      assert.ok(ready(),String(ready))
    }
  }
  await ui.until(()=>ui.el('#previewFirstToggle'))
  await delay(20)
  return ui
}

test('dev 스크립트가 없거나 채팅 프로젝트·외부 접속이면 스위치와 제안 버튼을 모두 숨긴다',async t=>{
  for(const opts of [{hasDevScript:false},{chatProject:true},{remote:true}]){
    const ui=await bootPage(t,opts)
    ui.type('버튼을 파란색으로 바꿔 줘')
    assert.equal(ui.el('#previewFirstBox').hidden,true,JSON.stringify(opts))
    assert.equal(ui.el('#previewSuggest').hidden,true,JSON.stringify(opts))
  }
})

test('누르기 전에는 AI·서버 호출 0회이며 화면 변경 요청에서만 제안 버튼이 뜬다',async t=>{
  const ui=await bootPage(t)
  assert.equal(ui.el('#previewFirstBox').hidden,false)
  assert.equal(ui.el('#previewFirstToggle').checked,false)
  assert.equal(ui.el('#previewSuggest').hidden,true)

  ui.type('서버 API 엔드포인트 추가해 줘')
  assert.equal(ui.el('#previewSuggest').hidden,true)
  ui.type('버튼 색상이 지금 뭐야?')
  assert.equal(ui.el('#previewSuggest').hidden,true)
  ui.type('버튼을 파란색으로 바꿔 줘')
  assert.equal(ui.el('#previewSuggest').hidden,false)
  assert.equal(ui.el('#previewSuggest').textContent,'미리보기 먼저 볼까요?')
  // Zero network/AI calls before clicking
  assert.deepEqual(ui.sent,[])
  assert.deepEqual(ui.asked,[])

  // Turning switch ON hides the suggestion button
  ui.el('#previewFirstToggle').checked=true
  ui.el('#previewFirstToggle').onchange()
  assert.equal(ui.el('#previewSuggest').hidden,true)
  assert.deepEqual(ui.sent,[])
})

test('확인 창은 화면 글 전달·npm run dev·AI 호출을 한·영으로 안내하며, 취소하면 요청 없이 원래 입력을 둔다',async t=>{
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const ui=await bootPage(t,{lang,agree:false})
    ui.type('버튼을 파란색으로 바꿔 줘')
    ui.el('#previewSuggest').click()
    await delay(20)
    assert.equal(ui.asked.length,1)
    assert.match(ui.asked[0],/npm run dev/)
    assert.match(ui.asked[0],/AI/)
    if(lang==='ko'){
      assert.match(ui.asked[0],/지금 화면에 보이는 글/)
    }else{
      assert.match(ui.asked[0],/text visible on the current screen/i)
      assert.doesNotMatch(ui.asked[0],HANGUL)
    }
    assert.deepEqual(ui.sent,[])
    assert.equal(ui.el('#compose textarea').value,'버튼을 파란색으로 바꿔 줘')
  })
})

test('결과 카드는 지금/예상, 크게 보기, 계획, 토큰, 안내 문구, 한·영 문구를 보여 주고 1회만 진행한다',async t=>{
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const ko=lang==='ko'
    const ui=await bootPage(t,{lang,jobDelayMs:30,previewReply:{id:'pv-done-'+lang,state:'done',possible:true,plan:'Change button color',path:'/',shots,agent:'Codex',usage:{input:400,output:80}}})
    ui.type('Change button color to blue')
    ui.el('#previewSuggest').click()
    await ui.until(()=>ui.all('#previewPatchHost .screen-open img').length===2)

    const host=ui.el('#previewPatchHost')
    assert.equal(host.hidden,false)
    assert.deepEqual(ui.all('#previewPatchHost figcaption').map(n=>n.textContent),ko?['지금','예상']:['Now','Expected'])
    assert.equal(ui.el('.preview-disclaimer').textContent,ko?'예상이며 실제 결과와 다를 수 있음':'Expected view only — the actual result may differ')
    assert.match(ui.el('.preview-usage').textContent,/Codex · 480 (토큰|tokens)/)
    assert.equal(ui.el('.preview-plan-text').textContent,'Change button color')
    assert.deepEqual(ui.all('.preview-actions button').map(b=>b.textContent),ko?['이대로 진행','다시','취소']:['Proceed as shown','Try again','Cancel'])
    if(!ko)assert.doesNotMatch(host.textContent,HANGUL)

    // Full-size dialog on click
    ui.all('#previewPatchHost .screen-open')[1].click()
    const full=ui.el('dialog.screen-full')
    assert.ok(full.open)
    full.querySelector('button').click()
    assert.equal(ui.el('dialog.screen-full'),null)

    // Double clicking proceed sends /jobs ONLY ONCE with previewPatchId and original prompt
    const proceedBtn=ui.el('.preview-actions .is-primary')
    proceedBtn.click()
    proceedBtn.click()
    await ui.until(()=>ui.sent.some(([u])=>u==='/jobs')&&host.hidden)
    const jobPosts=ui.sent.filter(([u])=>u==='/jobs')
    assert.equal(jobPosts.length,1)
    assert.equal(jobPosts[0][1].prompt,'Change button color to blue')
    assert.equal(jobPosts[0][1].previewPatchId,'pv-done-'+lang)
  })
})

test('possible=false면 예상 화면 없이 계획과 같은 버튼만 보여 준다',async t=>{
  const ui=await bootPage(t,{previewReply:{id:'pv-np',state:'done',possible:false,plan:'새 API 엔드포인트가 필요합니다.',path:'/',shots:[],agent:'Codex',usage:{input:200,output:40}}})
  ui.type('헤더에 로그인 상태 추가해 줘')
  ui.el('#previewSuggest').click()
  await ui.until(()=>ui.el('.preview-plan-text'))
  assert.equal(ui.el('#previewPatchHost .screen-pair'),null)
  assert.equal(ui.el('#previewPatchHost .screen-devices'),null)
  assert.equal(ui.el('.preview-plan-text').textContent,'새 API 엔드포인트가 필요합니다.')
  assert.deepEqual(ui.all('.preview-actions button').map(b=>b.textContent),['이대로 진행','다시','취소'])
})

test('만드는 중 취소하면 원래 요청을 보존하고, 실패 시 이유와 그냥 진행을 보여 준다',async t=>{
  const ui=await bootPage(t,{previewReply:{id:'pv-run',state:'running'},pollReplies:[{id:'pv-run',state:'running'}]})
  ui.type('카드 여백을 늘려 줘')
  ui.el('#previewFirstToggle').checked=true
  ui.el('#previewFirstToggle').onchange()
  ui.el('#compose').dispatchEvent(new ui.window.Event('submit',{bubbles:true,cancelable:true}))
  await ui.until(()=>ui.el('.preview-card.is-running'))
  assert.equal(ui.el('.preview-title').textContent,'미리보기 만드는 중')
  ui.el('.preview-actions button').click()
  await ui.until(()=>ui.el('#previewPatchHost').hidden)
  assert.ok(ui.sent.some(([u,b])=>u==='/preview-patch'&&b.action==='cancel'&&b.id==='pv-run'))
  assert.equal(ui.el('#compose textarea').value,'카드 여백을 늘려 줘')

  // Failure -> shows reason and "그냥 진행", clicking proceeds with original prompt without previewPatchId.
  const failUi=await bootPage(t,{previewReply:{id:'pv-fail',state:'failed',reason:'예상 화면 형식이 올바르지 않음',agent:'Codex',usage:{input:150,output:20}}})
  failUi.type('사이드바 색상 변경해 줘')
  failUi.el('#previewSuggest').click()
  await failUi.until(()=>failUi.el('.preview-card.is-failed'))
  assert.equal(failUi.el('.preview-reason').textContent,'예상 화면 형식이 올바르지 않음')
  assert.equal(failUi.el('.preview-actions .is-primary').textContent,'그냥 진행')
  failUi.el('.preview-actions .is-primary').click()
  await failUi.until(()=>failUi.sent.some(([u])=>u==='/jobs'))
  const [,jobBody]=failUi.sent.find(([u])=>u==='/jobs')
  assert.equal(jobBody.prompt,'사이드바 색상 변경해 줘')
  assert.equal(jobBody.previewPatchId,undefined)
})

test('다시 버튼은 이전 미리보기를 취소하고 같은 원래 요청으로 새 미리보기를 만든다',async t=>{
  let n=0
  const ui=await bootPage(t,{
    previewReply:()=>({id:'pv-again-'+(++n),state:'done',possible:true,plan:'계획 '+n,path:'/',shots,agent:'Codex',usage:{input:100,output:20}})
  })
  ui.type('헤더 폰트 크기를 키워 줘')
  ui.el('#previewSuggest').click()
  await ui.until(()=>ui.el('.preview-plan-text')?.textContent==='계획 1')
  ui.el('.preview-actions .is-secondary').click()
  await ui.until(()=>ui.el('.preview-plan-text')?.textContent==='계획 2')
  const creates=ui.sent.filter(([u,b])=>u==='/preview-patch'&&b.action==='create')
  const cancels=ui.sent.filter(([u,b])=>u==='/preview-patch'&&b.action==='cancel')
  assert.equal(creates.length,2)
  assert.equal(creates[1][1].prompt,'헤더 폰트 크기를 키워 줘')
  assert.ok(cancels.some(([,b])=>b.id==='pv-again-1'))
})

test('로그인이 풀리거나(requireKey) 새로고침(pagehide)해도 원래 요청 글은 입력창에 되돌아오고 서버에 취소를 보낸다',async t=>{
  await t.test('requireKey',async t=>{
    const ui=await bootPage(t,{previewReply:{id:'pv-401',state:'running'},pollStatus:401})
    ui.type('헤더 버튼 색을 파란색으로 바꿔 줘')
    ui.el('#previewSuggest').click()
    await ui.until(()=>ui.el('.preview-card.is-running'))
    // Simulate the user clearing the box while waiting for the preview card.
    ui.type('')
    assert.equal(ui.el('#compose textarea').value,'')
    await ui.until(()=>!ui.el('#login').hidden&&ui.el('#previewPatchHost').hidden)
    assert.equal(ui.el('#compose textarea').value,'헤더 버튼 색을 파란색으로 바꿔 줘')
    const savedAfter401=ui.window.sessionStorage.getItem('anthias.preview.draft.v1')
    assert.ok(savedAfter401&&savedAfter401.includes('헤더 버튼 색을 파란색으로 바꿔 줘'))
  })

  await t.test('pagehide and reload',async t=>{
    const ui2=await bootPage(t,{previewReply:{id:'pv-reload',state:'done',possible:true,plan:'계획',path:'/',shots,agent:'Codex',usage:{input:100,output:20}}})
    ui2.type('카드 여백을 조금 늘려 줘')
    ui2.el('#previewSuggest').click()
    await ui2.until(()=>ui2.el('.preview-plan-text'))
    ui2.type('')
    ui2.window.dispatchEvent(new ui2.window.Event('pagehide'))
    const leaveCancel=ui2.sent.find(([u,b,init])=>u==='/preview-patch'&&b.action==='cancel'&&b.id==='pv-reload'&&init?.keepalive===true)
    assert.ok(leaveCancel)
    const snapshot={}
    for(let i=0;i<ui2.window.sessionStorage.length;i++){
      const k=ui2.window.sessionStorage.key(i)
      snapshot[k]=ui2.window.sessionStorage.getItem(k)
    }
    // Boot a fresh page with the same tab sessionStorage (simulated reload) -> prompt returns to compose textarea.
    const reloaded=await bootPage(t,{seedSession:snapshot})
    await reloaded.until(()=>reloaded.el('#compose textarea').value==='카드 여백을 조금 늘려 줘')
    assert.equal(reloaded.el('#previewPatchHost').hidden,true)
  })
})

test('미리보기 만드는 중 다른 프로젝트로 옮겼다가 돌아와도 원래 프로젝트로 조회·그림·취소를 보내 카드가 이어진다',async t=>{
  const ui=await bootPage(t,{
    projects:[{id:'p',name:'demo',chat:false,policy:{}},{id:'p2',name:'other',chat:false,policy:{}}],
    previewOwnerProject:'p',
    previewReply:{id:'pv-switch',state:'running'},
    pollReplies:[{id:'pv-switch',state:'done',possible:true,plan:'프로젝트 전환 후에도 유지',path:'/',shots,agent:'Codex',usage:{input:200,output:40}}]
  })
  ui.type('버튼을 파란색으로 바꿔 줘')
  ui.el('#previewSuggest').click()
  await ui.until(()=>ui.el('.preview-card.is-running'))

  // Switch to another project while the preview is still running.
  ui.el('#repo').value='p2'
  ui.el('#changeRepo').click()
  await ui.until(()=>ui.el('#project').textContent==='other'&&ui.el('#previewPatchHost').hidden)

  // Poll completes in the background using the original project header, not p2.
  await ui.until(()=>ui.polls.length>=1)
  assert.equal(ui.pollHeaders[0]['X-Anthias-View'],'p')

  // Return to the original project -> card continues with done state and loads images with project p.
  ui.el('#repo').value='p'
  ui.el('#changeRepo').click()
  await ui.until(()=>ui.el('#project').textContent==='demo'&&ui.all('#previewPatchHost .screen-open img').length===2)
  assert.equal(ui.el('.preview-plan-text').textContent,'프로젝트 전환 후에도 유지')
  assert.equal(ui.imageHeaders.length,2)
  assert.ok(ui.imageHeaders.every(h=>h['X-Anthias-View']==='p'))

  // Leaving while viewing p2 still cancels against project p.
  ui.el('#repo').value='p2'
  ui.el('#changeRepo').click()
  await ui.until(()=>ui.el('#project').textContent==='other')
  ui.window.dispatchEvent(new ui.window.Event('pagehide'))
  const cancelCall=ui.sent.find(([u,b])=>u==='/preview-patch'&&b.action==='cancel'&&b.id==='pv-switch')
  assert.ok(cancelCall)
  assert.equal(cancelCall[2]?.headers?.['X-Anthias-View'],'p')
})

test('controlTunnel: 응답의 payload.tunnel을 바로 반영하고, tunnel이 없으면 기존 상태를 유지한다',async t=>{
  let releaseState
  const heldState=new Promise(resolve=>{releaseState=resolve})
  t.after(()=>releaseState())
  const ui=await bootPage(t,{
    tunnel:{installed:true,state:'stopped',url:''},
    stateGate:call=>call>1?heldState:undefined,
    tunnelReply:body=>{
      if(body.action==='start')return {tunnel:{installed:true,state:'running',url:'https://demo-app.trycloudflare.com'}}
      if(body.action==='stop')return {tunnel:{installed:true,state:'stopped',url:''}}
      return {ok:true}
    }
  })

  // Start tunnel: UI updates immediately without waiting for the next /state response.
  ui.el('#startTunnel').click()
  await ui.until(()=>ui.el('#tunnelUrl').textContent==='https://demo-app.trycloudflare.com')
  assert.equal(ui.el('#tunnelActive').hidden,false)
  assert.equal(ui.el('#startTunnel').hidden,true)
  assert.equal(ui.el('#stopTunnel').hidden,false)

  // Stop tunnel: UI updates immediately without waiting for /state.
  ui.el('#stopTunnel').click()
  await ui.until(()=>ui.el('#tunnelActive').hidden&&!ui.el('#startTunnel').hidden)
  assert.equal(ui.el('#stopTunnel').hidden,true)

  // Refresh without tunnel in payload keeps existing tunnel state as-is.
  ui.el('#checkTunnel').click()
  await ui.until(()=>ui.sent.some(([u,b])=>u==='/tunnel'&&b.action==='refresh'))
  await delay(10)
  assert.equal(ui.el('#tunnelActive').hidden,true)
  assert.equal(ui.el('#startTunnel').hidden,false)
})
