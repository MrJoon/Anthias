import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import vm from 'node:vm'
import {JSDOM} from 'jsdom'
import {SlackAccess} from '../server/notify/slack-access.js'

const HOOK=['https:','','hooks.slack.com','services','T1','B1','SECRET123'].join('/')
const HTML=readFileSync('public/index.html','utf8')
let seq=0

function setupSlack(t){
  const dir=mkdtempSync(tmpdir()+'/anthias-notify-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let now=1700000000000
  const messages=[]
  let sendOk=true
  let sendError=false
  const file=dir+'/slack.json'
  const send=async(_,message)=>{
    if(sendError)throw new Error('network down')
    messages.push(message)
    return sendOk
  }
  const slack=new SlackAccess(file,send,()=>now,undefined,undefined,{systemLanguage:'ko'})
  return {
    slack,file,messages,
    tick:ms=>{now+=ms},
    setSendOk:v=>{sendOk=v},
    setSendError:v=>{sendError=v}
  }
}

test('SlackAccess opt-in notifications preserves status shape, persists independently, and keeps sessions',async t=>{
  const {slack,file,messages}=setupSlack(t)
  assert.equal(slack.notifications,false)
  assert.deepEqual(Object.keys(slack.status()).sort(),['alerts','mode','registered','sessions'])
  assert.equal(await slack.configure({action:'notifications',enabled:true}),400)

  assert.equal(await slack.configure({action:'save',url:HOOK,alerts:false,mode:'request'}),200)
  const [issued,{id}]=await slack.issue()
  assert.equal(issued,200)
  const code=messages.at(-1).match(/\d{8}/)[0]
  const [verified,{secret}]=slack.verify({id,code})
  assert.equal(verified,200)

  assert.equal(await slack.configure({action:'notifications',enabled:'yes'}),400)
  assert.equal(await slack.configure({action:'notifications',enabled:true}),200)
  assert.equal(slack.notifications,true)
  assert.equal(slack.alerts,false)
  assert.equal(slack.mode,'request')
  assert.deepEqual(Object.keys(slack.status()).sort(),['alerts','mode','registered','sessions'])
  assert.equal('notifications' in slack.status(),false)
  assert.ok(slack.session(secret),'toggling notifications must not revoke existing sessions')
  assert.equal(statSync(file).mode&0o777,0o600)

  const reloaded=new SlackAccess(file,async()=>true,undefined,undefined,undefined,{systemLanguage:'ko'})
  assert.equal(reloaded.notifications,true)
  assert.equal(reloaded.alerts,false)

  assert.equal(await slack.configure({action:'save',alerts:true,mode:'view'}),200)
  assert.equal(slack.notifications,true)
  assert.equal(new SlackAccess(file,async()=>true,undefined,undefined,undefined,{systemLanguage:'ko'}).notifications,true)

  assert.equal(await slack.configure({action:'notifications',enabled:false}),200)
  assert.equal(slack.notifications,false)
  assert.equal(slack.alerts,true)

  assert.equal(await slack.configure({action:'remove'}),200)
  assert.equal(slack.notifications,false)
})

test('SlackAccess.notify sends minimal non-sensitive metadata for pending approval and completion only',async t=>{
  const {slack,messages,setSendOk,setSendError}=setupSlack(t)
  await slack.configure({action:'save',url:HOOK,alerts:false,mode:'off'})
  messages.length=0

  const sensitiveJob={
    id:'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    projectId:'secret-project',
    session:'private-session-name',
    prompt:'TOP_SECRET_PROMPT_API_KEY_999',
    turns:['PREVIOUS_SECRET_TURN'],
    dir:'/Users/alice/private/repo',
    note:'INTERNAL_NOTE_SECRET',
    mode:'Auto',
    remote:true,
    date:1700000001000,
    started:1700000002000,
    finished:1700000067000,
    status:'승인 대기',
    validation:{ok:false,summary:'SECRET_STACK_TRACE'},
    steps:[{name:'Claude',status:'완료',text:'SECRET_CODE_DIFF'}],
    parts:[{prompt:'SECRET_PART',dir:'/tmp/secret'}]
  }

  assert.equal(await slack.notify(sensitiveJob),false)
  assert.equal(messages.length,0)

  await slack.configure({action:'notifications',enabled:true})

  assert.equal(await slack.notify({...sensitiveJob,remote:false,status:'승인 대기'}),false)
  assert.equal(await slack.notify({...sensitiveJob,status:'실행 중'}),false)
  assert.equal(await slack.notify({...sensitiveJob,status:'대기열'}),false)
  assert.equal(await slack.notify({...sensitiveJob,status:'거절'}),false)
  assert.equal(messages.length,0)

  assert.equal(await slack.notify(sensitiveJob),true)
  assert.equal(await slack.notify(sensitiveJob),false,'duplicate pending notification should be deduplicated')
  assert.equal(messages.length,1)
  const pendingMsg=messages[0]
  assert.deepEqual(pendingMsg,{
    icon:'🙋',
    title:'휴대폰에서 보낸 작업이 승인을 기다려요',
    body:'작업 상세 화면에서 승인하거나 거절하세요.',
    meta:'Anthias · #a1b2c3d4'
  })
  const pendingText=JSON.stringify(pendingMsg)
  assert.doesNotMatch(pendingText,/방식|Auto|서버 시간/)
  for(const secret of ['TOP_SECRET_PROMPT','PREVIOUS_SECRET_TURN','/Users/alice','INTERNAL_NOTE_SECRET','private-session-name','SECRET_STACK_TRACE','SECRET_CODE_DIFF','SECRET_PART',HOOK]){
    assert.equal(pendingText.includes(secret),false,`must not leak ${secret}`)
  }

  const doneJob={...sensitiveJob,status:'완료'}
  assert.equal(await slack.notify(doneJob),true)
  assert.equal(await slack.notify(doneJob),false,'duplicate completion should be deduplicated')
  assert.equal(messages.length,2)
  assert.deepEqual(messages[1],{
    icon:'✅',
    title:'작업이 끝났어요',
    body:'',
    meta:'Anthias · 1분 5초 · #a1b2c3d4'
  })

  assert.equal(await slack.notify({...doneJob,finished:1700000100000,status:'검증 실패'}),true)
  assert.equal(messages.length,3)
  assert.deepEqual(messages[2],{
    icon:'⛔',
    title:'작업 검증에 실패했어요',
    body:'',
    meta:'Anthias · 1분 38초 · #a1b2c3d4'
  })

  setSendOk(false)
  assert.equal(await slack.notify({...doneJob,finished:1700000200000,status:'중단'}),false)
  setSendOk(true)
  assert.equal(await slack.notify({...doneJob,finished:1700000200000,status:'중단'}),true)

  setSendError(true)
  assert.equal(await slack.notify({...doneJob,finished:1700000300000,status:'예산 도달'}),false)
})

function setupDom(t,fetchImpl){
  const dom=new JSDOM(HTML,{url:'http://127.0.0.1:4317'})
  const {window}=dom
  const prev={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch}
  globalThis.window=window
  globalThis.document=window.document
  globalThis.fetch=fetchImpl
  t.after(()=>{
    globalThis.window=prev.window
    globalThis.document=prev.document
    globalThis.fetch=prev.fetch
    window.close()
  })
  return {window,document:window.document}
}

test('mountNotifications is idempotent, local-only, and posts independent notifications toggle',async t=>{
  const calls=[]
  let failNext=false
  const {window,document}=setupDom(t,async(url,opts)=>{
    calls.push({url,method:opts.method,body:JSON.parse(opts.body)})
    return {ok:!failNext,status:failNext?500:200}
  })
  const {mountNotifications}=await import(`../public/notifications.js?case=${++seq}`)

  mountNotifications({remote:true,slack:{registered:true,alerts:true,mode:'off',sessions:0},notifications:true})
  assert.equal(document.querySelector('#slackJobNotifications').hidden,true)

  mountNotifications({remote:false,slack:{registered:false,alerts:false,mode:'off',sessions:0},notifications:false})
  mountNotifications({remote:false,slack:{registered:false,alerts:false,mode:'off',sessions:0},notifications:false})
  assert.equal(document.querySelectorAll('#slackJobNotifications').length,1)
  assert.equal(document.querySelector('#slackJobNotifications').hidden,false)
  assert.equal(document.querySelector('#slackJobNotify').disabled,true)

  mountNotifications({remote:false,slack:{registered:true,alerts:true,mode:'off',sessions:0},notifications:false})
  const toggle=document.querySelector('#slackJobNotify')
  const accessAlerts=document.querySelector('#slackAlerts')
  accessAlerts.checked=true
  assert.equal(toggle.disabled,false)
  assert.equal(toggle.checked,false)

  toggle.checked=true
  toggle.dispatchEvent(new window.Event('change'))
  await new Promise(r=>setTimeout(r,0))
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0],{url:'/slack',method:'POST',body:{action:'notifications',enabled:true,language:'ko'}})
  assert.equal(accessAlerts.checked,true)
  assert.equal(toggle.checked,true)

  failNext=true
  toggle.checked=false
  toggle.dispatchEvent(new window.Event('change'))
  await new Promise(r=>setTimeout(r,0))
  assert.equal(calls.length,2)
  assert.deepEqual(calls[1],{url:'/slack',method:'POST',body:{action:'notifications',enabled:false,language:'ko'}})
  assert.equal(toggle.checked,true,'failed toggle must revert checkbox state')
  assert.match(document.querySelector('#slackJobNotifyResult').textContent,/저장하지 못했습니다/)
})

test('PWA manifest, icon, and service worker enforce static-only caching with no sensitive data',async()=>{
  const manifest=JSON.parse(readFileSync('public/manifest.webmanifest','utf8'))
  assert.equal(manifest.lang,'ko')
  assert.equal(manifest.display,'standalone')
  assert.equal(manifest.start_url,'/')
  assert.ok(manifest.name&&manifest.short_name)
  assert.ok(manifest.icons.some(i=>i.src==='/icon.svg'&&i.type==='image/svg+xml'))

  const svg=readFileSync('public/icon.svg','utf8')
  assert.match(svg,/<svg[^>]+viewBox=/)

  const swSource=readFileSync('public/sw.js','utf8')
  const listeners={}
  const stored=new Map()
  const cacheObj={
    async put(req,res){stored.set(req.url,res)},
    async match(req){return stored.get(req.url)}
  }
  const sandbox={
    URL,
    Set,
    Promise,
    self:{
      location:{origin:'http://127.0.0.1:4317'},
      addEventListener:(type,fn)=>{listeners[type]=fn},
      skipWaiting:async()=>{},
      clients:{claim:async()=>{}}
    },
    caches:{
      keys:async()=>['anthias-old','anthias-static-v1'],
      delete:async()=>true,
      open:async()=>cacheObj,
      match:async req=>stored.get(req.url)
    },
    fetch:async req=>({ok:true,type:'basic',url:req.url,clone(){return {ok:true,type:'basic',url:req.url}}})
  }
  vm.runInNewContext(swSource,sandbox)
  assert.equal(typeof listeners.install,'function')
  assert.equal(typeof listeners.activate,'function')
  assert.equal(typeof listeners.fetch,'function')

  async function dispatchFetch(path,{method='GET',auth=false}={}){
    let responded=null
    const headers=new Map(auth?[['authorization','Bearer secret']]:[])
    listeners.fetch({
      request:{url:'http://127.0.0.1:4317'+path,method,headers},
      respondWith(p){responded=p}
    })
    if(responded)await responded
    await new Promise(r=>setTimeout(r,0))
    return Boolean(responded)
  }

  for(const sensitive of ['/state','/diff/abc','/files?path=a.js','/jobs','/slack','/auth/code','/grant','/']){
    assert.equal(await dispatchFetch(sensitive),false,`${sensitive} must bypass SW cache`)
  }
  assert.equal(await dispatchFetch('/style.css',{method:'POST'}),false)
  assert.equal(await dispatchFetch('/style.css',{auth:true}),false)
  assert.equal(stored.size,0)

  assert.equal(await dispatchFetch('/style.css'),true)
  assert.equal(await dispatchFetch('/manifest.webmanifest'),true)
  assert.equal(await dispatchFetch('/icon.svg'),true)
  assert.equal(stored.has('http://127.0.0.1:4317/style.css'),true)
  assert.equal(stored.has('http://127.0.0.1:4317/manifest.webmanifest'),true)
  assert.equal(stored.has('http://127.0.0.1:4317/icon.svg'),true)
})

test('개별 이벤트 변경은 프로젝트 ID를 포함하고 기기 소유자 화면에서는 비활성화한다',async t=>{
  const calls=[]
  const {window,document}=setupDom(t,async(_,opts)=>{
    calls.push(JSON.parse(opts.body))
    return {ok:true}
  })
  const {mountNotifications}=await import(`../public/notifications.js?case=${++seq}`)
  const events={complete:true,failed:true,approval:true,quota:false,server:false}
  const state={projectId:'demo',slack:{registered:true},notifications:true,webhooks:{events}}
  mountNotifications(state)
  const quota=document.querySelector('#notify-quota')
  quota.checked=true
  quota.dispatchEvent(new window.Event('change'))
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls,[{action:'notifications',projectId:'demo',enabled:true,language:'ko',events:{...events,quota:true,'talk-round':true,'talk-done':true}}])
  document.documentElement.lang='en'
  quota.checked=true
  quota.dispatchEvent(new window.Event('change'))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(calls.at(-1).language,'en')
  assert.equal(calls.length,2)
  mountNotifications({...state,device:{role:'owner'}})
  assert(document.querySelector('#slackJobNotifications').hidden)
})

function nameSettings(t){
  const calls=[],reply={ok:true}
  const dom=setupDom(t,async(_,opts)=>{calls.push(JSON.parse(opts.body));return {ok:reply.ok}})
  const el=selector=>dom.document.querySelector(selector)
  const act=async(selector,type)=>{
    el(selector).dispatchEvent(new dom.window.Event(type,{bubbles:true}))
    await new Promise(resolve=>setImmediate(resolve))
  }
  const state=(webhooks={},extra={})=>({projectId:'demo',slack:{registered:true},notifications:true,webhooks:{projectFolder:'my-shop',...webhooks},...extra})
  return {...dom,calls,reply,el,act,state}
}

test('프로젝트·세션 이름 표시는 꺼진 채로 보이고 켜면 바로 저장하며 실패하면 되돌린다',async t=>{
  const {calls,reply,el,act,state}=nameSettings(t)
  const {mountNotifications}=await import(`../public/notifications.js?case=${++seq}`)
  mountNotifications(state({},{notifications:false}))
  assert.equal(el('#slackProjectMeta').hidden,true)
  mountNotifications(state())
  const show=el('#slackShowProjectSession')
  assert.equal(el('#slackProjectMeta').hidden,false)
  assert.equal(show.checked,false)
  assert.equal(el('#slackProjectAlias').value,'')
  assert.match(el('#slackProjectAliasHint').textContent,/my-shop/)

  show.checked=true
  await act('#slackShowProjectSession','change')
  assert.deepEqual(calls,[{action:'notifications',enabled:true,projectId:'demo',language:'ko',showProjectSession:true}])
  assert.equal(show.checked,true)

  reply.ok=false
  show.checked=false
  await act('#slackShowProjectSession','change')
  assert.equal(calls.length,2)
  assert.equal(show.checked,true,'저장하지 못하면 이전 상태로 되돌린다')
  assert.match(el('#slackJobNotifyResult').textContent,/저장하지 못했습니다/)
})

test('별칭은 다듬어 저장하고 잘못된 값은 보내지 않으며 프로젝트를 바꾸면 그 프로젝트 값을 보인다',async t=>{
  const {calls,el,act,state}=nameSettings(t)
  const {mountNotifications}=await import(`../public/notifications.js?case=${++seq}`)
  mountNotifications(state({showProjectSession:true}))
  const alias=el('#slackProjectAlias')
  const type=async value=>{alias.value=value;await act('#slackProjectAlias','input')}
  await type('see https://example.org')
  await act('#saveSlackAlias','click')
  assert.equal(calls.length,0)
  assert.match(el('#slackJobNotifyResult').textContent,/60자 이하/)

  await type('  Store ')
  mountNotifications(state({showProjectSession:true}))
  assert.equal(alias.value,'  Store ','상태를 새로 읽어도 입력 중인 별칭을 지우지 않는다')
  await act('#saveSlackAlias','click')
  assert.deepEqual(calls,[{action:'notifications',enabled:true,projectId:'demo',language:'ko',projectAlias:'Store'}])
  assert.equal(alias.value,'Store')

  await type('unsaved')
  mountNotifications(state({projectAlias:'Blog'},{projectId:'other'}))
  assert.equal(alias.value,'Blog')
  assert.equal(el('#slackShowProjectSession').checked,false)
})

test('이름 표시 설정 문구는 화면 언어를 따르고 영어 번역 목록과 같다',async t=>{
  const {document,el,state}=nameSettings(t)
  const {mountNotifications}=await import(`../public/notifications.js?case=${++seq}`)
  const {translate}=await import('../public/language.js')
  const copy=()=>[
    el('#slackShowProjectSession').parentElement.textContent,el('#slackProjectSessionHint').textContent,
    el('label[for=slackProjectAlias]').textContent,el('#slackProjectAlias').placeholder,el('#slackProjectAlias').getAttribute('aria-label'),
    el('#saveSlackAlias').textContent,el('#slackProjectAliasHint span').textContent
  ]
  mountNotifications(state())
  const korean=copy()
  assert.equal(korean[0],'Slack에 프로젝트·세션 이름 표시')
  assert.match(korean[1],/연결한 메신저 서비스로 전송/)
  document.documentElement.lang='en'
  mountNotifications(state())
  const english=copy()
  for(const text of english)assert.doesNotMatch(text,/[가-힣]/)
  assert.deepEqual(korean.map(translate),english)
})

test('토의 알림 두 가지는 기본으로 켜져 있고 따로 끌 수 있으며 화면 언어를 따른다',async t=>{
  const {el,act,state,calls,document}=nameSettings(t)
  const {mountNotifications}=await import(`../public/notifications.js?case=${++seq}`)
  const {translate}=await import('../public/language.js')
  const korean=['talk-round','talk-done'].map(key=>{
    mountNotifications(state())
    assert.equal(el('#notify-'+key).checked,true,key)
    return el('#notify-'+key).parentElement.textContent.trim()
  })
  el('#notify-talk-round').checked=false
  await act('#notify-talk-round','change')
  assert.deepEqual(calls.at(-1).events,{complete:true,failed:true,approval:true,quota:false,server:false,'talk-round':false,'talk-done':true})
  mountNotifications(state({events:calls.at(-1).events}))
  assert.equal(el('#notify-talk-round').checked,false)
  assert.equal(el('#notify-talk-done').checked,true)

  // The labels are made with the panel.
  el('#slackJobNotifications').remove()
  document.documentElement.lang='en'
  mountNotifications(state())
  const english=['talk-round','talk-done'].map(key=>el('#notify-'+key).parentElement.textContent.trim())
  for(const text of english)assert.doesNotMatch(text,/[가-힣]/)
  assert.deepEqual(korean.map(translate),english)
})

test('Discord 안내에 휴대폰 알림이 울리지 않을 때 모든 메시지 설정 안내가 한·영으로 표시된다',async t=>{
  const {document}=setupDom(t,async()=>({ok:true}))
  const {renderHookGuide}=await import(`../public/notifications.js?case=${++seq}`)
  const guide=document.querySelector('#hookGuide')
  renderHookGuide(guide,'discord')
  assert.match(guide.textContent,/휴대폰이 울리지 않으면 그 서버의 알림 설정을 모든 메시지로 바꾸세요\./)
  assert.ok([...guide.querySelectorAll('strong')].some(el=>el.textContent==='모든 메시지'))
  document.documentElement.lang='en'
  renderHookGuide(guide,'discord')
  assert.match(guide.textContent,/All Messages/)
  assert.doesNotMatch(guide.textContent,/[가-힣]/)
  assert.ok([...guide.querySelectorAll('strong')].some(el=>el.textContent==='All Messages'))
})

test('로컬 로그인 화면은 브라우저에서 열기를 안내하고 개발자용 안에 명령과 키 입력칸을 접어 두며 원격 화면은 유지한다',t=>{
  const {document}=setupDom(t,async()=>({ok:true}))
  const localLogin=document.querySelector('#localLogin')
  const dev=document.querySelector('#localDevLogin')
  const slot=document.querySelector('#localUnlockSlot')
  const unlock=document.querySelector('#unlock')
  const login=document.querySelector('#login')
  const remoteHelp=document.querySelector('#remoteHelp')
  const slackLogin=document.querySelector('#slackLogin')
  const passkeyLogin=document.querySelector('#passkeyLogin')

  assert.equal(localLogin.querySelector('h2').textContent,'처음 여는 브라우저예요')
  assert.match(localLogin.textContent,/다른 프로그램이 몰래 작업을 시키지 못하게 한 번만 확인해요\. 다음부터는 묻지 않아요\./)
  assert.match(localLogin.textContent,/Anthias 앱의 메뉴에서 브라우저에서 열기를 누르세요\./)
  assert.equal(dev.open,false)
  assert.equal(dev.querySelector('summary').textContent,'개발자용')
  assert.match(dev.textContent,/node bridge\.mjs open/)

  // Simulate app.js requireKey() behavior for local vs remote mode
  const appSource=readFileSync('public/app.js','utf8')
  assert.match(appSource,/if\(localMode\)slot\.append\(unlock\)\s*\n\s*else login\.append\(unlock\)/)

  // Local mode: unlock moves into folded #localDevLogin
  localLogin.hidden=false
  remoteHelp.hidden=true
  slot.append(unlock)
  assert.equal(unlock.closest('#localDevLogin'),dev)
  assert.equal(dev.open,false)

  // Remote mode: unlock returns directly under #login alongside remote help, chat app login and passkey
  localLogin.hidden=true
  remoteHelp.hidden=false
  login.append(unlock)
  assert.equal(unlock.parentElement,login)
  assert.equal(unlock.closest('#localDevLogin'),null)
  assert.ok(remoteHelp&&slackLogin&&passkeyLogin)
})
