import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {metrics} from '../server/ai/metrics.js'
import {PHONE_NOTIFY_NUDGE_KEY,mountDashPhoneNotify,mountPhoneNotifyNudge,renderHookGuide} from '../public/notifications.js'
import {translate} from '../public/language.js'

const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
const FAKE_DISCORD_HOOK=['https:','','discord.com','api','webhooks','123456','SECRET_TOKEN_ABC'].join('/')
let bootSeq=0

function makeState({lang='ko',remote=false,device=null,slack={registered:false,alerts:false,mode:'off',sessions:0},webhooks={kind:'slack',notifyKind:'slack',separate:false,language:lang},jobs=[],notifications=false}={}){
  const now=Date.now()
  return {
    remote,
    device,
    projectId:'p1',
    project:'anthias-app',
    defaultProjectId:'p1',
    projects:[{id:'p1',name:'anthias-app',root:'/Users/test/anthias-app',favorite:true}],
    projectSummary:[{id:'p1',name:'anthias-app',running:0,active:0,attention:0,applied:0,periods:metrics(jobs,now).periods}],
    available:['Claude'],
    order:['Claude'],
    providers:[{name:'Claude',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true}],
    quota:{Claude:{five:80,fiveResetAt:now+3600000,week:70,weekResetAt:now+86400000}},
    reserve:{Claude:0},
    metrics:metrics(jobs,now),
    preferred:{},
    stats:{},
    slack,
    webhooks,
    notifications,
    depth:'standard',
    effort:'auto',
    routingPolicy:{auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
    jobs
  }
}

async function boot(t,{lang='ko',stateOptions={},dismissed=false,slackPostOk=true}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(dismissed)window.localStorage.setItem(PHONE_NOTIFY_NUDGE_KEY,'done')
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const state=makeState({lang,...stateOptions})
  const posts=[]
  const ui={window,state,posts,slackPostOk}
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,CustomEvent:window.CustomEvent,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    confirm:()=>true,
    fetch:async(url,init={})=>{
      if(init.method==='POST'){
        const body=JSON.parse(init.body)
        posts.push({url,body})
        if(url==='/slack'&&!ui.slackPostOk)return Response.json({},{status:400})
        return Response.json({})
      }
      return Response.json(ui.state)
    }
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,v] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v})
  t.after(async()=>{
    window.document.querySelector('#error')?.click()
    await delay(20)
    for(const [k,d] of old)d?Object.defineProperty(globalThis,k,d):delete globalThis[k]
    window.close()
  })
  await import(`../public/app.js?phone-alerts-${++bootSeq}`)
  const el=s=>window.document.querySelector(s)
  const all=s=>[...window.document.querySelectorAll(s)]
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  await delay(10)
  return Object.assign(ui,{el,all})
}

const completedJob=(id='j1')=>({
  id,
  session:'기본',
  prompt:'README를 정리해 줘',
  mode:'Auto',
  status:'완료',
  date:Date.now(),
  steps:[{name:'Claude',role:'개발',status:'완료',text:'정리를 마쳤습니다.'}]
})

test('첫 완료 때만 한 줄 안내가 나오고 대화상자·자동 초점 이동 없이 버튼 클릭 시 localStorage에 저장되어 다시 나오지 않는다',async t=>{
  const ui=await boot(t,{stateOptions:{jobs:[completedJob()]}})
  const nudge=ui.el('#phoneNotifyNudge')
  assert.ok(nudge,'완료된 답 아래에 한 줄 안내가 표시된다')
  assert.equal(nudge.closest('dialog'),null)
  assert.equal(ui.el('dialog[open]'),null)
  assert.notEqual(ui.window.document.activeElement,ui.el('#nudgeEnablePhone'))
  assert.notEqual(ui.window.document.activeElement,ui.el('#nudgeDismissPhone'))
  assert.equal(ui.el('#phoneNotifyNudge .phone-notify-nudge-text').textContent,'다음부터는 끝나면 휴대폰으로 알려 드릴까요?')
  assert.equal(ui.el('#nudgeEnablePhone').textContent,'알림 받기')
  assert.equal(ui.el('#nudgeDismissPhone').textContent,'괜찮아요')

  const summary=ui.el('#slackPanel > summary')
  let focused=false
  const origFocus=summary.focus.bind(summary)
  summary.focus=(...args)=>{focused=true;return origFocus(...args)}

  ui.el('#nudgeEnablePhone').click()
  assert.equal(ui.window.localStorage.getItem(PHONE_NOTIFY_NUDGE_KEY),'done')
  assert.equal(ui.el('#phoneNotifyNudge'),null)
  assert.equal(ui.el('#prefsPage').hidden,false)
  assert.equal(ui.el('#slackPanel').open,true)
  assert.equal(focused,true)

  // 이후 다시 그려도 나타나지 않는다
  mountPhoneNotifyNudge(ui.state,ui.window.document)
  assert.equal(ui.el('#phoneNotifyNudge'),null)
})

test('괜찮아요를 누르거나 원격·기기·연결됨·실패·실행 중·미로드 상태에서는 한 줄 안내가 나오지 않는다',async t=>{
  const dismissedUi=await boot(t,{stateOptions:{jobs:[completedJob()]}})
  assert.ok(dismissedUi.el('#phoneNotifyNudge'))
  dismissedUi.el('#nudgeDismissPhone').click()
  assert.equal(dismissedUi.window.localStorage.getItem(PHONE_NOTIFY_NUDGE_KEY),'done')
  assert.equal(dismissedUi.el('#phoneNotifyNudge'),null)
  mountPhoneNotifyNudge(dismissedUi.state,dismissedUi.window.document)
  assert.equal(dismissedUi.el('#phoneNotifyNudge'),null)

  const cases=[
    ['이미 닫음',{dismissed:true,stateOptions:{jobs:[completedJob()]}}],
    ['원격 접속',{stateOptions:{remote:true,jobs:[completedJob()]}}],
    ['기기 접속',{stateOptions:{device:{name:'Phone',role:'owner',expires:Date.now()+86400000},jobs:[completedJob()]}}],
    ['이미 연결됨',{stateOptions:{slack:{registered:true,alerts:false,mode:'off',sessions:0},jobs:[completedJob()]}}],
    ['실행 중 작업',{stateOptions:{jobs:[{...completedJob(),status:'실행 중',steps:[{name:'Claude',role:'개발',status:'실행 중'}]}]}}],
    ['실패 작업',{stateOptions:{jobs:[{...completedJob(),status:'실패',steps:[{name:'Claude',role:'개발',status:'실패'}]}]}}]
  ]
  for(const [label,opts] of cases){
    const ui=await boot(t,opts)
    assert.equal(ui.el('#phoneNotifyNudge'),null,label)
  }

  // 상태를 아직 못 읽었을 때(null 또는 slack 없음)
  const dom=new JSDOM(HTML,{url:'http://localhost:4317/'})
  t.after(()=>dom.window.close())
  const ex=dom.window.document.createElement('div')
  ex.className='exchange'
  dom.window.document.querySelector('#messages').append(ex)
  mountPhoneNotifyNudge(null,dom.window.document)
  assert.equal(dom.window.document.querySelector('#phoneNotifyNudge'),null)
  mountPhoneNotifyNudge({remote:false,jobs:[completedJob()]},dom.window.document)
  assert.equal(dom.window.document.querySelector('#phoneNotifyNudge'),null)
})

test('현황 알림 줄의 버튼이 설정 #slackPanel을 열고 제목으로 초점을 옮기며 연결 후·원격·기기에서 상태가 바뀐다',async t=>{
  const ui=await boot(t)
  ui.el('[data-screen=dash]').click()
  assert.equal(ui.el('#dashPhoneNotify').hidden,false)
  assert.equal(ui.el('#dashPhoneNotifyText').hidden,true)
  assert.equal(ui.el('#openPhoneNotify').textContent,'휴대폰으로 알림 받기')

  const summary=ui.el('#slackPanel > summary')
  let focused=false
  const origFocus=summary.focus.bind(summary)
  summary.focus=(...args)=>{focused=true;return origFocus(...args)}

  ui.el('#openPhoneNotify').click()
  assert.equal(ui.el('#prefsPage').hidden,false)
  assert.equal(ui.el('#prefsNav [data-prefs-group="phone"]').getAttribute('aria-current'),'true')
  assert.equal(ui.el('#slackPanel').open,true)
  assert.equal(focused,true)

  // 이미 연결된 상태
  const connected={...ui.state,slack:{registered:true,alerts:false,mode:'off',sessions:0}}
  mountDashPhoneNotify({...connected,notifications:false},ui.window.document)
  assert.equal(ui.el('#dashPhoneNotifyText').textContent,'메신저는 연결됐지만 작업 알림은 꺼져 있어요')
  mountDashPhoneNotify({...connected,notifications:true},ui.window.document)
  assert.equal(ui.el('#dashPhoneNotify').hidden,false)
  assert.equal(ui.el('#dashPhoneNotifyText').hidden,false)
  assert.equal(ui.el('#dashPhoneNotifyText').textContent,'메신저로 알림을 받고 있어요')
  assert.equal(ui.el('#openPhoneNotify').textContent,'설정으로 이동')

  // 원격과 기기 접속에서는 숨김
  mountDashPhoneNotify({...ui.state,remote:true},ui.window.document)
  assert.equal(ui.el('#dashPhoneNotify').hidden,true)
  mountDashPhoneNotify({...ui.state,device:{name:'Phone',role:'owner'}},ui.window.document)
  assert.equal(ui.el('#dashPhoneNotify').hidden,true)
})

test('연결 전 기본값은 discord이며 종류별 안내가 전환되고 연결 후에는 저장된 종류와 로그인 설정 펼침을 유지한다',async t=>{
  const ui=await boot(t)
  const kind=ui.el('#hookKind')
  assert.equal(kind.options[0].value,'discord')
  assert.equal(kind.options[0].textContent,'Discord · 가장 쉬워요')
  assert.equal(kind.value,'discord')
  assert.equal(ui.el('#slackMode').value,'off')
  assert.equal(ui.el('#slackLoginSettings').open,false)

  // Discord 안내
  const guide=ui.el('#hookGuide')
  assert.equal(guide.querySelectorAll('ol li').length,4)
  assert.match(guide.textContent,/나만 쓰는 서버/)
  assert.match(guide.textContent,/서버 설정 → 연동 → 웹후크/)
  assert.match(guide.textContent,/웹후크 URL 복사/)
  assert.match(guide.textContent,/버전에 따라 조금 다를 수 있어요/)
  const discordLink=guide.querySelector('a')
  assert.equal(discordLink.href,'https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks')
  assert.equal(discordLink.target,'_blank')
  assert.equal(discordLink.rel,'noopener noreferrer')

  // 공유 주의 문구
  const note=ui.el('#hookSecurityNote').textContent
  assert.match(note,/공유하지 마세요/)
  assert.match(note,/나만 보는 채널/)

  // Slack 전환
  kind.value='slack'
  kind.dispatchEvent(new ui.window.Event('change'))
  assert.match(guide.textContent,/앱을 만들어야 해서 단계가 더 많아요/)
  assert.equal(guide.querySelectorAll('ol li').length,4)
  assert.match(guide.textContent,/Incoming Webhooks/)
  const slackLink=guide.querySelector('a')
  assert.equal(slackLink.href,'https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/')
  assert.equal(slackLink.target,'_blank')
  assert.equal(slackLink.rel,'noopener noreferrer')

  // Telegram 전환
  kind.value='telegram'
  kind.dispatchEvent(new ui.window.Event('change'))
  assert.match(guide.textContent,/봇 토큰과 대화방 ID/)
  assert.equal(guide.querySelector('code').textContent,'https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<ID>')
  assert.equal(guide.querySelector('a'),null)

  // 나머지 종류 전환
  for(const other of ['teams','google','mattermost','custom']){
    kind.value=other
    kind.dispatchEvent(new ui.window.Event('change'))
    assert.equal(guide.querySelectorAll('ol li').length,0,other)
    assert.match(guide.textContent,/\(웹훅 URL\)/,other)
    assert.equal(guide.textContent.replaceAll('(웹훅 URL)','').includes('웹훅'),false,other)
  }

  // 연결된 뒤: 저장된 종류(slack) 유지, mode==='off'이면 접힘
  const connectedOff=await boot(t,{stateOptions:{
    slack:{registered:true,alerts:false,mode:'off',sessions:0},
    webhooks:{kind:'slack',notifyKind:'slack',separate:false,language:'ko'}
  }})
  assert.equal(connectedOff.el('#hookKind').value,'slack')
  assert.equal(connectedOff.el('#slackLoginSettings').open,false)

  // 연결된 뒤: mode!=='off'이면 외부 접속 로그인 설정 펼침
  const connectedOn=await boot(t,{stateOptions:{
    slack:{registered:true,alerts:true,mode:'request',sessions:1},
    webhooks:{kind:'slack',notifyKind:'discord',separate:true,language:'ko'}
  }})
  assert.equal(connectedOn.el('#hookKind').value,'slack')
  assert.equal(connectedOn.el('#notifyKind').value,'discord')
  assert.equal(connectedOn.el('#slackLoginSettings').open,true)
})

test('저장 요청 본문은 이전과 같고 성공·실패 메시지가 표시되며 주소 값은 화면에 다시 노출하지 않는다',async t=>{
  const ui=await boot(t)
  ui.el('#hook').value=FAKE_DISCORD_HOOK
  ui.el('#saveSlack').click()
  for(let i=0;i<50&&(!ui.posts.length||ui.el('#slackResult').textContent==='처리 중…');i++)await delay(10)
  assert.equal(ui.posts.length,2)
  assert.equal(ui.posts[0].url,'/slack')
  // 처음 연결하면 작업 알림도 켠다
  assert.deepEqual(ui.posts[1],{url:'/slack',body:{action:'notifications',enabled:true,projectId:'p1',language:'ko'}})
  assert.deepEqual(ui.posts[0].body,{
    action:'save',
    projectId:'p1',
    language:'ko',
    url:FAKE_DISCORD_HOOK,
    kind:'discord',
    separate:false,
    notifyKind:'discord',
    notifyUrl:'',
    alerts:false,
    mode:'off'
  })
  assert.equal(ui.el('#hook').value,'')
  assert.equal(ui.el('#slackResult').textContent,'휴대폰으로 시험 알림을 보냈어요. 도착했는지 확인하세요.')
  assert.equal(ui.window.document.body.textContent.includes(FAKE_DISCORD_HOOK),false)

  // 실패 시 주소 재복사 안내 및 주소 비노출
  ui.slackPostOk=false
  ui.el('#hook').value=FAKE_DISCORD_HOOK
  ui.el('#saveSlack').click()
  for(let i=0;i<50&&(ui.posts.length<3||ui.el('#slackResult').textContent==='처리 중…');i++)await delay(10)
  assert.match(ui.el('#slackResult').textContent,/다시 복사/)
  assert.equal(ui.el('#slackResult').textContent.includes(FAKE_DISCORD_HOOK),false)
  assert.equal(ui.posts.length,3)
  ui.el('#error').click()
})

test('이미 연결된 메신저를 다시 저장하면 꺼 둔 작업 알림을 켜지 않는다',async t=>{
  const ui=await boot(t,{stateOptions:{slack:{registered:true,alerts:false,mode:'off',sessions:0}}})
  ui.el('#hook').value=FAKE_DISCORD_HOOK
  ui.el('#saveSlack').click()
  for(let i=0;i<50&&(!ui.posts.some(p=>p.body.action==='save')||ui.el('#slackResult').textContent==='처리 중…');i++)await delay(10)
  assert.equal(ui.posts.filter(p=>p.body.action==='save').length,1)
  assert.equal(ui.posts.filter(p=>p.body.action==='notifications').length,0)
})

test('영어 화면에서 새 안내·버튼·종류별 가이드에 한글이 남지 않고 Discord 영어 메뉴명을 쓴다',async t=>{
  const ui=await boot(t,{lang:'en',stateOptions:{jobs:[completedJob()]}})
  await delay(10)
  const doc=ui.window.document
  const nudge=ui.el('#phoneNotifyNudge')
  assert.ok(nudge)
  assert.doesNotMatch(nudge.textContent,HANGUL)

  ui.el('[data-screen=dash]').click()
  assert.doesNotMatch(ui.el('#dashPhoneNotify').textContent,HANGUL)

  ui.el('#openPhoneNotify').click()
  assert.equal(ui.el('#hookKind').options[0].textContent,'Discord · Easiest')
  const discordText=ui.el('#hookGuide').textContent
  assert.doesNotMatch(discordText,HANGUL)
  assert.match(discordText,/Server Settings → Integrations → Webhooks/)
  assert.match(discordText,/New Webhook/)
  assert.match(discordText,/Copy Webhook URL/)

  for(const kind of ['slack','telegram','teams','custom']){
    renderHookGuide(doc,kind)
    assert.doesNotMatch(ui.el('#hookGuide').textContent,HANGUL,kind)
  }
  assert.doesNotMatch(ui.el('#hookSecurityNote').textContent,HANGUL)
  assert.doesNotMatch(ui.el('#slackLoginSettings').textContent,HANGUL)

  for(const ko of [
    '휴대폰으로 알림 받기',
    '메신저로 알림을 받고 있어요',
    '메신저는 연결됐지만 작업 알림은 꺼져 있어요',
    '연결했지만 작업 알림을 켜지 못했어요. 작업 채널 알림 사용을 켜 주세요.',
    '설정으로 이동',
    '알림 받을 메신저',
    '작업이 끝나면 알림을 받을 메신저를 고르세요. 인증번호와 차단 경보도 이곳으로 옵니다.',
    '다음부터는 끝나면 휴대폰으로 알려 드릴까요?',
    '알림 받기',
    '괜찮아요',
    'Discord · 가장 쉬워요',
    '외부 접속 로그인 설정',
    '휴대폰으로 시험 알림을 보냈어요. 도착했는지 확인하세요.',
    '전송하지 못했어요. 주소를 다시 복사해 붙여 넣어 보세요.'
  ]){
    const out=translate(ko)
    assert.notEqual(out,ko,ko)
    assert.doesNotMatch(out,HANGUL,`${ko} -> ${out}`)
  }
})
