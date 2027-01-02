import {defaultWebhookEvents,webhookEvents,notifyTalkWebhook} from '../server/notify/webhooks.js'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import webpush from 'web-push'
import {phone} from '../server/notify/phone.js'
import {SlackAccess} from '../server/notify/slack-access.js'

const hook=(...parts)=>['https:','','hooks.slack.com','services',...parts].join('/')
const otp=hook('TEAM','OTP','CHANNEL')
const notify=hook('TEAM','NOTIFY','CHANNEL')
const settings={action:'save',url:otp,mode:'request',alerts:false,language:'ko'}
const events={complete:false,failed:true,approval:false,quota:true,server:true}

async function setup(t){
  const dir=mkdtempSync(tmpdir()+'/anthias-events-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let time=1700000000000
  const sent=[]
  const file=dir+'/config.json'
  const send=async(target,message,kind)=>{sent.push({target,message,kind});return true}
  const s=new SlackAccess(file,send,()=>time,undefined,undefined,{systemLanguage:'ko'})
  assert.equal(await s.configure({...settings,notifyUrl:notify,separate:true}),200)
  sent.length=0
  return {s,sent,file,send,now:()=>time,advance:ms=>{time+=ms}}
}

test('테스트 전송은 지정 채널로만 가고 세션과 파일을 유지한다',async t=>{
  const {s,sent,file}=await setup(t)
  const [status,{id}]=await s.issue()
  assert.equal(status,200)
  const code=sent.at(-1).message.match(/코드 (\d{8})/)[1]
  const [ok,{secret}]=s.verify({id,code})
  assert.equal(ok,200)
  const before=readFileSync(file)
  const probe=hook('TEAM','PROBE','CHANNEL')
  sent.length=0
  assert.equal(await s.configure({...settings,action:'test',url:probe,notifyUrl:notify,separate:true}),200)
  assert.deepEqual(readFileSync(file),before)
  assert.ok(s.session(secret))
  assert.equal(s.status().sessions,1)
  assert.equal(sent.length,2)
  assert.deepEqual(sent.map(m=>m.target).sort(),[notify,probe].sort())
  assert.ok(sent.every(m=>m.message&&typeof m.message==='object'&&m.message.icon==='🔔'&&m.message.title.length>0&&!JSON.stringify(m.message).includes('hooks.slack.com')))
})

test('이벤트 선택을 저장하고 작업 알림을 그 선택으로 거른다',async t=>{
  const {s,sent,file,send,now}=await setup(t)
  assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
  const saved=JSON.parse(readFileSync(file,'utf8'))
  assert.equal(saved.notifications,true)
  // A client that knows only the original switches leaves the Talk ones on.
  assert.deepEqual(saved.events,{...events,'talk-round':true,'talk-done':true})
  const next=new SlackAccess(file,send,now,undefined,undefined,{systemLanguage:'ko'})
  const job=(status,id)=>({id,status,remote:true,date:'day',started:now(),finished:now()+5000,mode:'codex'})
  sent.length=0
  assert.equal(await next.notify(job('완료','done-001')),false)
  assert.equal(await next.notify(job('승인 대기','need-001')),false)
  assert.equal(sent.length,0)
  assert.equal(await next.notify(job('검증 실패','fail-001')),true)
  assert.equal(sent.length,1)
  assert.equal(sent[0].target,notify)
})

test('할당량과 서버 알림은 별도 알림 채널로만 간다',async t=>{
  const {s,sent}=await setup(t)
  assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
  sent.length=0
  await s.notifyQuota('Codex')
  await s.notifyServer('start')
  assert.deepEqual(sent.map(m=>m.target),[notify,notify])
  assert.equal(sent.some(m=>m.message.includes('Codex')),true)
  assert.equal(sent.some(m=>m.target===otp||m.message.includes(otp)),false)
})

test('알림 본문에 원문 프롬프트를 넣지 않는다',async t=>{
  const {s,sent}=await setup(t)
  const prompt='raw-prompt-must-stay-local'
  assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
  sent.length=0
  assert.equal(await s.notify({id:'fail-002',status:'검증 실패',prompt,output:prompt,command:prompt,started:1,finished:4000}),true)
  assert.equal(sent.length,1)
  assert.equal(JSON.stringify(sent[0].message).includes(prompt),false)
  assert.deepEqual(sent[0].message,{icon:'⛔',title:'작업 검증에 실패했어요',body:'',meta:'Anthias · 3초 · #fail-002'})
})

test('잘못된 분리 채널·이벤트 설정은 거부하고 전송하지 않는다',async t=>{
  const {s,sent}=await setup(t)
  assert.equal(await s.configure({...settings,action:'test',notifyUrl:otp,separate:true}),400)
  for(const wrong of [null,{},[],{...events,quota:1},{...events,extra:true}]){
    assert.equal(await s.configure({action:'notifications',enabled:true,events:wrong}),400)
  }
  assert.equal(await s.notifyServer('start'),false)
  assert.equal(await s.notifyQuota('Claude'),false)
  assert.equal(sent.length,0)
})

test('잔여 한도 경보는 한도 회복 후 재전송하고 미측정은 무시한다',async t=>{
  const {s,sent}=await setup(t)
  await s.configure({action:'notifications',enabled:true,events})
  s.observeQuota({Codex:{five:55,week:10}})
  s.observeQuota({Codex:{}})
  s.observeQuota({Codex:{five:51,week:8}})
  assert.equal(sent.length,1)
  s.observeQuota({Codex:{five:51,week:100}})
  s.observeQuota({Codex:{five:1}})
  assert.equal(sent.length,2)
  assert.equal(await s.notifyServer('other'),false)
  assert.equal(await s.notifyServer('stop'),true)
  assert.equal(sent.length,3)
})

test('7개 서비스의 알림 본문을 구분하고 HTTPS 리디렉션을 거부한다',async()=>{
  const {deliver}=await import('../server/notify/webhooks.js')
  const channels={
    slack:otp,
    discord:'https://discord.com/api/webhooks/1234/mockToken',
    teams:'https://contoso.webhook.office.com/webhookb2/mock',
    google:'https://chat.googleapis.com/v1/spaces/demo/messages?token=mock',
    mattermost:'https://example.org/hooks/demo',
    telegram:'https://api.telegram.org/bot123:example/sendMessage?chat_id=42',
    custom:'https://example.org/notify'
  }
  for(const [kind,url] of Object.entries(channels)){
    const fake=async(endpoint,init)=>{
      assert.equal(endpoint,url)
      assert.equal(init.method,'POST')
      assert.equal(init.redirect,'error')
      const body=JSON.parse(init.body)
      const text=kind==='discord'?body.content:kind==='teams'?body.attachments[0].content.body[0].text:body.text
      assert.equal(text,'Anthias · done')
      if(kind==='discord'){
        assert.equal(body.username,'Anthias')
        assert.deepEqual(body.allowed_mentions,{parse:[]})
      }else{
        assert.equal('username' in body,false,kind)
      }
      return new Response(kind==='telegram'?'{"ok":true}':'ok')
    }
    assert.equal(await deliver(url,'done',kind,fake),true,kind)
    assert.equal(await deliver(url.replace('https:', 'http:'),'done',kind,fake),false)
    assert.equal(await deliver(url,'done',kind,async()=>new Response(null,{status:302})),false)
  }
  assert.equal(await deliver(channels.telegram,'done','telegram',async()=>new Response('{"ok":false}')),false)
})

test('Claude 잔여 경고와 한도 도달은 각각 한 번씩 보내고 모든 잔여율이 회복되면 다시 보낸다',async t=>{
  const {s,sent,now}=await setup(t)
  await s.configure({action:'notifications',enabled:true,events})
  const reset=new Date(now()+3600000)
  const hhmm=reset.toTimeString().slice(0,5)
  const quota={five:55,week:0,fiveResetAt:now()+5000,weekResetAt:+reset,prompt:'private',path:'/secret',token:'mock',url:otp}
  s.observeQuota({Claude:{five:10,week:40}})
  s.observeQuota({Claude:quota})
  s.observeQuota({Claude:{week:1,five:50}})
  s.observeQuota({Claude:{}})
  assert.equal(await s.notifyQuotaReached('Claude',quota),false)
  s.observeQuota({Claude:quota})
  const messages=['Claude · 구독 잔여 한도 10% 이하','Claude · 사용 한도 도달 · 주간 초기화 '+hhmm]
  assert.deepEqual(sent.map(m=>m.message),messages)
  s.observeQuota({Claude:{five:11,week:11}})
  s.observeQuota({Claude:quota})
  assert.deepEqual(sent.map(m=>m.message),[...messages,...messages])
  assert.ok(sent.every(m=>m.target===notify))
})

test('실행 중 한도 도달과 측정값은 중복되지 않으며 초기화 시각이 지나면 다시 알린다',async t=>{
  const {s,sent,now,advance}=await setup(t)
  const at=now()+60000
  const cached={five:30,week:80,fiveResetAt:at}
  await s.configure({action:'notifications',enabled:true,events:{...events,quota:false}})
  assert.equal(await s.notifyQuotaReached('Codex',cached),false)
  s.observeQuota({Codex:{five:0}})
  assert.equal(sent.length,0)
  await s.configure({action:'notifications',enabled:true,events})
  assert.equal(await s.notifyQuotaReached('Codex',cached),true)
  s.observeQuota({Codex:cached})
  assert.equal(await s.notifyQuotaReached('Codex'),false)
  s.observeQuota({Codex:{five:0,fiveResetAt:at}})
  assert.deepEqual(sent.map(m=>m.message),[
    'Codex · 사용 한도 도달 · 5시간 초기화 '+new Date(at).toTimeString().slice(0,5),
    'Codex · 구독 잔여 한도 10% 이하'
  ])
  advance(60001)
  s.observeQuota({Codex:{five:0,fiveResetAt:at}})
  assert.equal(sent.length,2)
  s.observeQuota({Codex:{five:0,fiveResetAt:now()+60000}})
  assert.equal(sent.length,4)
  assert.equal(sent.filter(m=>m.message.includes('사용 한도 도달')).length,2)
})

test('측정값이 없는 실행과 요금제 소진도 AI별로 분리하고 전송 실패 후 재시도한다',async t=>{
  const {s,sent,send}=await setup(t)
  await s.configure({action:'notifications',enabled:true,events})
  s.send=async()=>false
  assert.equal(await s.notifyQuotaReached('Gemini'),false)
  s.send=send
  assert.equal(await s.notifyQuotaReached('Gemini'),true)
  assert.equal(await s.notifyQuotaReached('Gemini'),false)
  assert.equal(await s.notifyQuotaReached('private'),false)
  s.observeQuota({Grok:{planRemaining:-1}})
  s.observeQuota({Grok:{planRemaining:0}})
  assert.deepEqual(sent.map(m=>m.message),[
    'Gemini · 사용 한도 도달','Grok · 구독 잔여 한도 10% 이하','Grok · 사용 한도 도달'
  ])
})

test('지난 5시간 값이 남아 있어도 주간 소진과 요금제 초기화를 각각 확인한다',async t=>{
  const {s,sent,now,advance}=await setup(t)
  await s.configure({action:'notifications',enabled:true,events})
  const reset=now()+5000
  s.observeQuota({Claude:{five:0,fiveResetAt:now()-1,week:0,weekResetAt:reset},Grok:{planRemaining:0,planResetAt:reset}})
  assert.ok(sent.some(m=>m.message==='Claude · 사용 한도 도달 · 주간 초기화 '+new Date(reset).toTimeString().slice(0,5)))
  advance(5000)
  assert.equal(await s.notifyQuotaReached('Grok'),true)
  assert.equal(await s.notifyQuotaReached('Grok'),false)
})

test('화면 언어를 바꾸면 저장 없이 다음 알림부터 그 언어로 보낸다',async t=>{
  const {s,sent,file}=await setup(t)
  assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
  assert.equal(await s.configure({action:'language',language:'en'}),200)
  assert.equal(JSON.parse(readFileSync(file,'utf8')).language,'en')
  assert.equal(s.language,'en')
  sent.length=0
  await s.notifyServer('start')
  assert.equal(sent.at(-1).message,'Server started')
  assert.equal(await s.configure({action:'language',language:'ko'}),200)
  await s.notifyServer('start')
  assert.equal(sent.at(-1).message,'서버 시작')
  assert.equal(await s.configure({action:'language',language:'fr'}),400)
  assert.equal(s.language,'ko')
})

const korean=['웹훅 알림 언어를 최근 대화에 맞게 바꿔 주세요.']
const english=['Please match the webhook language to my recent requests.']

test('웹훅 언어는 저장한 언어, 최근 요청 언어, 시스템 언어 순으로 정한다',async t=>{
  const dir=mkdtempSync(tmpdir()+'/anthias-priority-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const sent=[]
  let prompts=korean,reads=0
  const s=new SlackAccess(dir+'/config.json',async(_,message)=>{sent.push(message);return true},()=>1700000000000,undefined,undefined,
    {systemLanguage:'en',recentPrompts:()=>{reads++;return prompts}})
  const start=async()=>{assert.equal(await s.notifyServer('start'),true);return sent.at(-1)}
  const {language,...unsaved}=settings
  assert.equal(await s.configure(unsaved),200)
  assert.deepEqual(sent.at(-1),{icon:'🔔',title:'연결됐어요! 작업이 끝나면 여기로 알려 드릴게요.',body:'',meta:'Anthias'})
  assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
  assert.equal(s.language,'')

  assert.equal(await start(),'서버 시작')
  prompts=english
  assert.equal(await start(),'Server started')
  for(const undecided of [[],['ok'],undefined]){
    prompts=undecided
    assert.equal(await start(),'Server started')
  }

  prompts=korean
  assert.equal(await s.configure({action:'language',language:'en'}),200)
  reads=0
  assert.equal(await start(),'Server started')
  assert.equal(reads,0)
})

test('최근 요청으로 판단할 수 없으면 고정한 시스템 언어를 쓰고 주입이 없어도 같다',async t=>{
  const dir=mkdtempSync(tmpdir()+'/anthias-priority-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const {language,...unsaved}=settings
  for(const [systemLanguage,expected] of [['ko','시험 메시지예요. 잘 도착했어요.'],['en','This is a test message. It arrived safely.']]){
    for(const options of [{systemLanguage},{systemLanguage,recentPrompts:()=>['ok']}]){
      const sent=[]
      const s=new SlackAccess(dir+'/config.json',async(_,message)=>{sent.push(message);return true},undefined,undefined,undefined,options)
      assert.equal(await s.configure({...unsaved,action:'test'}),200)
      assert.deepEqual(sent.at(-1),{icon:'🔔',title:expected,body:'',meta:'Anthias'})
    }
  }
})

test('시스템 언어를 고정하지 않아도 최근 요청 언어가 PC 언어보다 우선한다',async t=>{
  const dir=mkdtempSync(tmpdir()+'/anthias-priority-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const {language,...unsaved}=settings
  for(const [prompts,expected] of [[korean,'시험 메시지예요. 잘 도착했어요.'],[english,'This is a test message. It arrived safely.']]){
    const sent=[]
    const s=new SlackAccess(dir+'/config.json',async(_,message)=>{sent.push(message);return true},undefined,undefined,undefined,{recentPrompts:()=>prompts})
    assert.equal(await s.configure({...unsaved,action:'test'}),200)
    assert.deepEqual(sent.at(-1),{icon:'🔔',title:expected,body:'',meta:'Anthias'})
  }
})

test('푸시 언어는 등록한 언어, 최근 요청 언어, 시스템 언어 순으로 정한다',async t=>{
  const dir=mkdtempSync(tmpdir()+'/anthias-priority-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const bodies={}
  t.mock.method(webpush,'sendNotification',async(sub,payload)=>{bodies[sub.endpoint.split('/').at(-1)]=JSON.parse(payload).status})
  const owners=['saved','plain','other']
  const devices={list:()=>owners.map(id=>({id,role:'owner'}))}
  const file=dir+'/phone.json'
  let prompts=korean,reads=0
  const recentPrompts=()=>{reads++;return prompts}
  const mobile=phone(file,devices,{systemLanguage:'en',recentPrompts})
  for(const owner of owners)await mobile.push(owner,{action:'subscribe',...(owner==='saved'?{language:'en'}:{}),subscription:{
    endpoint:'https://web.push.apple.com/'+owner,
    keys:{p256dh:Buffer.alloc(65,4).toString('base64url'),auth:Buffer.alloc(16,1).toString('base64url')}
  }})
  const job={id:'push-001',status:'완료',steps:[]}
  const ko='완료',en='Job completed'

  await mobile.notify(job)
  assert.deepEqual(bodies,{saved:en,plain:ko,other:ko})
  assert.equal(reads,1)
  prompts=['ok']
  await mobile.notify(job)
  assert.deepEqual(bodies,{saved:en,plain:en,other:en})
  await phone(file,devices,{systemLanguage:'ko',recentPrompts}).notify(job)
  assert.deepEqual(bodies,{saved:en,plain:ko,other:ko})
  await phone(file,devices,{systemLanguage:'ko'}).notify(job)
  assert.deepEqual(bodies,{saved:en,plain:ko,other:ko})
  prompts=english
  await phone(file,devices,{recentPrompts}).notify(job)
  assert.deepEqual(bodies,{saved:en,plain:en,other:en})
  prompts=korean
  await phone(file,devices,{recentPrompts}).notify(job)
  assert.deepEqual(bodies,{saved:en,plain:ko,other:ko})
})

test('서버는 메모리의 최근 작업에서 사용자가 쓴 요청만 최신순으로 20개까지 넘긴다',()=>{
  const source=readFileSync(new URL('../server/state.js',import.meta.url),'utf8')
  const body=source.match(/^function recentPrompts\(limit=20\)\{\n[\s\S]*?^\}/m)[0]
  const generated=source.match(/^const RESOLVE_PROMPT='(.+)'$/m)[1]
  const collect=log=>new Function('requestLog','RESOLVE_PROMPT',body+'\nreturn recentPrompts()')(log,generated)
  assert.deepEqual(collect([]),[])
  assert.deepEqual(collect([
    {prompt:'newest'},
    {prompt:'bundle',boardTasks:[{title:'a'}]},
    {prompt:'bridge record',synced:true},
    {prompt:generated,resolve:true},
    {prompt:'my own conflict note',resolve:true},
    {},null,
    {prompt:'oldest'}
  ]),['newest','my own conflict note','oldest'])
  const many=Array.from({length:30},(_,i)=>({prompt:'p'+i}))
  assert.deepEqual(collect(many),many.slice(0,20).map(job=>job.prompt))
  assert.match(source,/phone\(base\+'\/phone\.json',accessList,\{recentPrompts\}\)/)
  assert.match(source,/quotaAlerts\.get\(id\),\{\s*recentPrompts,\s*projectFolder:\(\)=>projectFolderFor\(id\)\s*\}\)/)
  assert.ok(source.indexOf('let requestLog=[]')<source.indexOf('const mobile=phone('))
  assert.match(source,/^requestLog=jobs$/m)
})

test('기존 이벤트 설정을 유지하고 토의 알림은 명시적으로 끌 때까지 켠다',()=>{
  assert.equal(defaultWebhookEvents['talk-round'],true)
  assert.equal(defaultWebhookEvents['talk-done'],true)
  const loaded=webhookEvents(events)
  assert.deepEqual(loaded,{...events,'talk-round':true,'talk-done':true})
  for(const key of ['talk-round','talk-done']){
    const changed=webhookEvents({...loaded,[key]:false})
    const saved=JSON.parse(JSON.stringify(changed))
    assert.deepEqual(webhookEvents(saved),changed)
    assert.deepEqual(webhookEvents(events,changed),changed)
    assert.equal(webhookEvents({...saved,[key]:true})[key],true)
    assert.equal(webhookEvents({...saved,[key]:0}),null)
  }
  for(const wrong of [null,[],{}, {...events,bogus:false},{...events,quota:'yes'}])assert.equal(webhookEvents(wrong),null)
})

const talkJob=()=>({mode:'Talk',started:10,status:'완료',prompt:'PRIVATE',session:'Sample',steps:[
  {role:'토의 의견',round:1,name:'Claude',status:'완료',text:'PRIVATE'},
  {role:'토의 의견',round:2,name:'Claude',status:'완료',text:'PRIVATE',stance:'agree'},
  {role:'토의 의견',status:'완료',talkPart:'합의 정리',text:'## 합의\n결정\n## 남은 이견\n없음'}
]})

test('토의 라운드와 종료는 각각 끌 수 있고 전체 알림 설정을 따른다',async()=>{
  const sent=[],job=talkJob()
  const options={notifications:true,events,language:'ko',send:async message=>{sent.push(message);return true}}
  assert.equal(await notifyTalkWebhook(job,{...options,round:1,notifications:false}),false)
  assert.equal(await notifyTalkWebhook(job,{...options,notifications:false}),false)
  assert.equal(await notifyTalkWebhook(job,{...options,round:1,events:{...events,'talk-round':false}}),false)
  assert.equal(await notifyTalkWebhook(job,{...options,events:{...events,'talk-done':false}}),false)
  assert.equal(await notifyTalkWebhook(job,{...options,round:1,events:{...events,'talk-done':false}}),true)
  assert.equal(await notifyTalkWebhook(job,{...options,events:{...events,'talk-round':false}}),true)
  assert.deepEqual(sent,[
    {icon:'💬',title:'1라운드 · 각자 의견 1개',body:'',meta:'Anthias'},
    {icon:'💬',title:'토의 완료 · 남은 이견 0개',body:'결정',meta:'Anthias'}
  ])
})

test('프로젝트·세션 표시를 켠 경우에만 기존 경로의 표시 이름을 붙인다',async()=>{
  for(const showProjectSession of [undefined,false,'true',true]){
    const sent=[],job=talkJob()
    let reads=0
    const options={notifications:true,events,language:'ko',showProjectSession,
      labels:()=>{reads++;return ['Demo',job.session]},send:async message=>{sent.push(message);return true}}
    await notifyTalkWebhook(job,{...options,round:2})
    await notifyTalkWebhook(job,options)
    const meta=showProjectSession===true?'Anthias · Demo · Sample':'Anthias'
    assert.equal(reads,showProjectSession===true?2:0)
    assert.deepEqual(sent,[
      {icon:'💬',title:'2라운드 · 동의 1/이견 0',body:'',meta},
      {icon:'💬',title:'토의 완료 · 남은 이견 0개',body:'결정',meta}
    ])
  }
})

test('동시 호출도 라운드당 한 번만 보내며 실패한 전송은 재시도할 수 있다',async()=>{
  const job=talkJob(),sent=[]
  const options={notifications:true,events,language:'ko',round:1,send:async message=>{sent.push(message);return true}}
  const before=structuredClone(job)
  for(const send of [async()=>false,async()=>{throw Error('offline')}]){
    assert.equal(await notifyTalkWebhook(job,{...options,send}),false)
  }
  assert.deepEqual(await Promise.all([notifyTalkWebhook(job,options),notifyTalkWebhook(job,{...options})]),[true,false])
  assert.equal(await notifyTalkWebhook(job,{...options,round:2}),true)
  assert.equal(await notifyTalkWebhook(job,{...options,round:1}),false)
  assert.equal(await notifyTalkWebhook(job,{...options,round:undefined}),true)
  assert.equal(await notifyTalkWebhook(job,{...options,round:undefined}),false)
  assert.deepEqual(job,before)
  job.started++
  assert.equal(await notifyTalkWebhook(job,options),true)
  assert.equal(sent.length,4)
})

test('토의 종료는 작업 알림 대신 토의 알림으로 한 번만 가고 승인 요청과 일반 작업 알림은 그대로다',async t=>{
  const {s,sent,file,send,now}=await setup(t)
  // The switches of ordinary tasks do not decide about a Talk.
  assert.equal(await s.configure({action:'notifications',enabled:true,events:{...events,complete:false,failed:false,approval:true}}),200)
  sent.length=0
  const job={...talkJob(),id:'talk-001',remote:true,finished:5010}
  assert.equal(await s.notify({...job,status:'승인 대기',date:'day'}),true)
  assert.deepEqual(sent.pop().message,{
    icon:'🙋',
    title:'휴대폰에서 보낸 작업이 승인을 기다려요',
    body:'작업 상세 화면에서 승인하거나 거절하세요.',
    meta:'Anthias · #talk-001'
  })

  assert.equal(await s.notifyTalk(job,1),true)
  assert.equal(await s.notifyTalk(job,2),true)
  assert.equal(await s.notify(job),true)
  // A background project gets a new notifier every time, and saving the task again changes nothing either.
  const next=new SlackAccess(file,send,now,undefined,undefined,{systemLanguage:'ko'})
  for(const notifier of [s,next]){
    assert.equal(await notifier.notifyTalk(job,1),false)
    assert.equal(await notifier.notifyTalk(job,2),false)
    assert.equal(await notifier.notify(job),false)
  }
  assert.deepEqual(sent.map(m=>m.message),[
    {icon:'💬',title:'1라운드 · 각자 의견 1개',body:'',meta:'Anthias'},
    {icon:'💬',title:'2라운드 · 동의 1/이견 0',body:'',meta:'Anthias'},
    {icon:'💬',title:'토의 완료 · 남은 이견 0개',body:'결정',meta:'Anthias'}
  ])
  assert.ok(sent.every(m=>m.target===notify))
  assert.equal(await s.notify({id:'done-001',status:'완료',mode:'Codex'}),false)
})

test('토의 이벤트 설정은 다시 읽어도 유지되고 예전 화면이 저장해도 꺼진 채로 남는다',async t=>{
  const {s,sent,file,send,now}=await setup(t)
  const off={...events,'talk-round':false,'talk-done':true}
  assert.equal(await s.configure({action:'notifications',enabled:true,events:off}),200)
  assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
  const next=new SlackAccess(file,send,now,undefined,undefined,{systemLanguage:'ko'})
  assert.deepEqual(next.events,off)
  assert.equal(await next.configure({action:'notifications',enabled:true,events:{...off,'talk-done':'no'}}),400)
  sent.length=0
  const job=talkJob()
  assert.equal(await next.notifyTalk(job,1),false)
  assert.equal(await next.notify(job),true)
  assert.equal(await next.configure({action:'notifications',enabled:false}),200)
  assert.equal(await next.notify(talkJob()),false)
  assert.equal(await next.configure({action:'remove'}),200)
  assert.equal(next.events['talk-round'],true)
  assert.equal(await next.notifyTalk(talkJob(),1),false)
  assert.equal(sent.length,1)
})

const allChannels={
  slack:otp,
  discord:'https://discord.com/api/webhooks/1234/mockToken',
  teams:'https://contoso.webhook.office.com/webhookb2/mock',
  google:'https://chat.googleapis.com/v1/spaces/demo/messages?token=mock',
  mattermost:'https://example.org/hooks/demo',
  telegram:'https://api.telegram.org/bot123:example/sendMessage?chat_id=42',
  custom:'https://example.org/notify'
}

async function captureDeliver(kind,message){
  const {deliver}=await import('../server/notify/webhooks.js')
  let sent=null
  const ok=await deliver(allChannels[kind],message,kind,async(_url,init)=>{
    sent=JSON.parse(init.body)
    return new Response(kind==='telegram'?'{"ok":true}':'ok')
  })
  assert.equal(ok,true,kind)
  return sent
}

function assertNoBrokenSurrogates(text,label){
  for(let i=0;i<text.length;i++){
    const code=text.charCodeAt(i)
    if(code>=0xD800&&code<=0xDBFF){
      const next=text.charCodeAt(i+1)
      assert.ok(next>=0xDC00&&next<=0xDFFF,label+': unmatched high surrogate')
      i++
    }else{
      assert.ok(!(code>=0xDC00&&code<=0xDFFF),label+': orphan low surrogate')
    }
  }
}

test('구조화된 알림은 7개 메신저 종류별로 승인된 형식의 전체 본문을 만든다',async()=>{
  const sample={
    icon:'✅',
    title:'작업이 끝났어요',
    body:'시청 화면에 이전 화·다음 화 버튼을 넣었습니다.',
    meta:'Anthias · 프로젝트 · 세션 · 6분 15초 · #2bfe0b19'
  }
  assert.deepEqual(await captureDeliver('slack',sample),{
    text:'✅ 작업이 끝났어요\n시청 화면에 이전 화·다음 화 버튼을 넣었습니다.',
    mrkdwn:false,
    unfurl_links:false,
    unfurl_media:false,
    blocks:[
      {type:'section',text:{type:'mrkdwn',text:'*✅ 작업이 끝났어요*'}},
      {type:'section',text:{type:'plain_text',text:'시청 화면에 이전 화·다음 화 버튼을 넣었습니다.'}},
      {type:'context',elements:[{type:'plain_text',text:'Anthias · 프로젝트 · 세션 · 6분 15초 · #2bfe0b19'}]}
    ]
  })
  assert.deepEqual(await captureDeliver('discord',sample),{
    username:'Anthias',
    allowed_mentions:{parse:[]},
    flags:4,
    content:'**✅ 작업이 끝났어요**\n시청 화면에 이전 화·다음 화 버튼을 넣었습니다.\n-# Anthias · 프로젝트 · 세션 · 6분 15초 · #2bfe0b19'
  })
  assert.deepEqual(await captureDeliver('teams',sample),{
    type:'message',
    attachments:[{
      contentType:'application/vnd.microsoft.card.adaptive',
      content:{
        type:'AdaptiveCard',
        version:'1.2',
        body:[
          {type:'TextBlock',text:'✅ 작업이 끝났어요',weight:'Bolder',wrap:true},
          {type:'TextBlock',text:'시청 화면에 이전 화·다음 화 버튼을 넣었습니다.',wrap:true},
          {type:'TextBlock',text:'Anthias · 프로젝트 · 세션 · 6분 15초 · #2bfe0b19',isSubtle:true,size:'Small',wrap:true}
        ]
      }
    }]
  })
  assert.deepEqual(await captureDeliver('google',sample),{
    text:'*✅ 작업이 끝났어요*\n시청 화면에 이전 화·다음 화 버튼을 넣었습니다.\nAnthias · 프로젝트 · 세션 · 6분 15초 · #2bfe0b19'
  })
  assert.deepEqual(await captureDeliver('mattermost',sample),{
    text:'**✅ 작업이 끝났어요**\n시청 화면에 이전 화·다음 화 버튼을 넣었습니다.\nAnthias · 프로젝트 · 세션 · 6분 15초 · #2bfe0b19'
  })
  assert.deepEqual(await captureDeliver('telegram',sample),{
    text:'✅ 작업이 끝났어요\n시청 화면에 이전 화·다음 화 버튼을 넣었습니다.\nAnthias · 프로젝트 · 세션 · 6분 15초 · #2bfe0b19'
  })
  assert.deepEqual(await captureDeliver('custom',sample),{
    text:'✅ 작업이 끝났어요\n시청 화면에 이전 화·다음 화 버튼을 넣었습니다.\nAnthias · 프로젝트 · 세션 · 6분 15초 · #2bfe0b19'
  })
})

test('문자열 전송 본문은 예전과 글자까지 같고 blocks나 flags를 추가하지 않는다',async()=>{
  assert.deepEqual(await captureDeliver('slack','서버 시작'),{
    text:'Anthias · 서버 시작',mrkdwn:false,unfurl_links:false,unfurl_media:false
  })
  assert.deepEqual(await captureDeliver('discord','서버 시작'),{
    username:'Anthias',content:'Anthias · 서버 시작',allowed_mentions:{parse:[]}
  })
  assert.deepEqual(await captureDeliver('teams','서버 시작'),{
    type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:{
      type:'AdaptiveCard',version:'1.2',body:[{type:'TextBlock',text:'Anthias · 서버 시작',wrap:true}]
    }}]
  })
  for(const kind of ['google','mattermost','telegram','custom']){
    assert.deepEqual(await captureDeliver(kind,'서버 시작'),{text:'Anthias · 서버 시작'},kind)
  }
})

test('빈 본문이나 작은 글씨로는 빈 블록이나 빈 줄을 만들지 않는다',async()=>{
  const noBody={icon:'🔔',title:'연결됐어요!',body:'',meta:'Anthias'}
  const titleOnly={icon:'✅',title:'작업이 끝났어요',body:'',meta:''}

  const slackNoBody=await captureDeliver('slack',noBody)
  assert.equal(slackNoBody.text,'🔔 연결됐어요!')
  assert.deepEqual(slackNoBody.blocks,[
    {type:'section',text:{type:'mrkdwn',text:'*🔔 연결됐어요!*'}},
    {type:'context',elements:[{type:'plain_text',text:'Anthias'}]}
  ])
  const slackTitleOnly=await captureDeliver('slack',titleOnly)
  assert.deepEqual(slackTitleOnly.blocks,[
    {type:'section',text:{type:'mrkdwn',text:'*✅ 작업이 끝났어요*'}}
  ])

  const discordNoBody=await captureDeliver('discord',noBody)
  assert.equal(discordNoBody.content,'**🔔 연결됐어요!**\n-# Anthias')
  assert.equal((await captureDeliver('discord',titleOnly)).content,'**✅ 작업이 끝났어요**')

  const teamsNoBody=await captureDeliver('teams',noBody)
  assert.equal(teamsNoBody.attachments[0].content.body.length,2)
  const teamsTitleOnly=await captureDeliver('teams',titleOnly)
  assert.equal(teamsTitleOnly.attachments[0].content.body.length,1)

  for(const kind of ['google','mattermost','telegram','custom']){
    const text=(await captureDeliver(kind,noBody)).text
    assert.equal(text.includes('\n\n'),false,kind)
    assert.equal(text.split('\n').length,2,kind)
    assert.equal((await captureDeliver(kind,titleOnly)).text.split('\n').length,1,kind)
  }
})

test('상태별 아이콘이 정확하고 실패·경고·중단·승인·로그인 상태는 ✅로 표시하지 않는다',async t=>{
  const {s,sent}=await setup(t)
  assert.equal(await s.configure({action:'notifications',enabled:true,events:{complete:true,failed:true,approval:true,quota:false,server:false,'talk-round':true,'talk-done':true}}),200)
  sent.length=0

  const base=(id,extra={})=>({id,status:'완료',remote:true,date:1,started:1000,finished:7000,mode:'Auto',...extra})
  const cases=[
    ['완료',base('c01'),'✅'],
    ['대체 성공',base('c02',{outcome:'대체 성공'}),'✅'],
    ['검토 필요',base('c03',{status:'검토 필요'}),'⚠️'],
    ['보완 필요',base('c04',{quality:{evidence:{verdicts:[{item:'x',status:'미충족'}]}}}),'⚠️'],
    ['미검증',base('c05',{validation:{ok:true,unverified:true}}),'⚠️'],
    ['검토 미완료',base('c06',{status:'검토 미완료'}),'⚠️'],
    ['일부 단계 실패',base('c07',{outcome:'일부 단계 실패'}),'⚠️'],
    ['통합 보류',base('c08',{status:'통합 보류'}),'⚠️'],
    ['중단',base('c09',{status:'중단'}),'⛔'],
    ['검증 실패',base('c10',{status:'검증 실패'}),'⛔'],
    ['시간 종료',base('c11',{status:'시간 종료'}),'⛔'],
    ['예산 도달',base('c12',{status:'예산 도달'}),'⛔'],
    ['인증 필요',base('c13',{status:'인증 필요'}),'🔐'],
    ['승인 대기',base('c14',{status:'승인 대기'}),'🙋']
  ]
  for(const [label,job,icon] of cases){
    assert.equal(await s.notify(job),true,label)
    const msg=sent.pop().message
    assert.equal(msg.icon,icon,label)
    if(icon!=='✅')assert.notEqual(msg.icon,'✅',label+' must not use ✅')
  }

  // Talk icons: round 💬, done 💬, needs review ⚠️, stopped ⛔
  assert.equal(await s.notifyTalk(talkJob(),1),true)
  assert.equal(sent.pop().message.icon,'💬')
  assert.equal(await s.notify(talkJob()),true)
  assert.equal(sent.pop().message.icon,'💬')
  const stoppedTalk={...talkJob(),started:20,status:'중단',stoppedByUser:true}
  assert.equal(await s.notify(stoppedTalk),true)
  assert.deepEqual(sent.pop().message,{icon:'⛔',title:'토의 중단',body:'사용자가 중단했습니다.',meta:'Anthias'})
  const reviewTalk={...talkJob(),started:30,status:'검토 필요',note:'합의 정리에 실패'}
  assert.equal(await s.notify(reviewTalk),true)
  assert.deepEqual(sent.pop().message,{icon:'⚠️',title:'토의 검토 필요',body:'합의 정리에 실패했습니다.',meta:'Anthias'})
})

test('바깥 글에 서식·멘션·줄바꿈을 넣어도 어떤 메신저에서도 서식·멘션이 되지 않는다',async()=>{
  const hostile='<!channel> *굵게* [링크](https://example.com) @everyone\n# 제목\n-# 작은글씨\n- 항목\n> 인용'
  const hostileMeta='Anthias · *프로젝트* · <!channel> @everyone · #a1b2c3d4'
  const msg={icon:'✅',title:'A & B <C> > D',body:hostile,meta:hostileMeta}

  const slack=await captureDeliver('slack',msg)
  assert.equal(slack.mrkdwn,false)
  assert.equal(slack.unfurl_links,false)
  assert.equal(slack.unfurl_media,false)
  assert.equal(slack.blocks[0].text.type,'mrkdwn')
  assert.equal(slack.blocks[0].text.text,'*✅ A &amp; B &lt;C&gt; &gt; D*')
  assert.equal(slack.blocks[1].text.type,'plain_text')
  assert.equal(slack.blocks[1].text.text,hostile)
  assert.equal(slack.blocks[2].elements[0].type,'plain_text')
  assert.equal(slack.blocks[2].elements[0].text,hostileMeta)

  const discord=await captureDeliver('discord',msg)
  assert.equal(discord.flags,4)
  assert.deepEqual(discord.allowed_mentions,{parse:[]})
  const [, ...discordLines]=discord.content.split('\n')
  const discordBodyAndMeta=discordLines.join('\n')
  assert.ok(discordBodyAndMeta.includes('\\<!channel\\>'))
  assert.ok(discordBodyAndMeta.includes('\\*굵게\\*'))
  assert.ok(discordBodyAndMeta.includes('\\[링크\\]\\(https://example.com\\)'))
  assert.ok(discordBodyAndMeta.includes('@\u200Beveryone'))
  assert.ok(discordBodyAndMeta.includes('\n\\# 제목\n'))
  assert.ok(discordBodyAndMeta.includes('\n\\-# 작은글씨\n'))
  assert.ok(discordBodyAndMeta.includes('\n\\- 항목\n'))
  assert.ok(discordBodyAndMeta.includes('\n\\> 인용\n'))
  assert.equal(discordBodyAndMeta.includes('@everyone'),false)

  const teams=await captureDeliver('teams',msg)
  const teamsBody=teams.attachments[0].content.body[1].text
  const teamsMeta=teams.attachments[0].content.body[2].text
  assert.ok(teamsBody.includes('\\<!channel\\>')&&teamsBody.includes('\\*굵게\\*')&&teamsBody.includes('\\[링크\\]\\(https://example.com\\)'))
  assert.ok(teamsBody.includes('\n\\# 제목\n')&&teamsBody.includes('@\u200Beveryone'))
  assert.equal(teamsBody.includes('@everyone'),false)
  assert.equal(teamsMeta.includes('@everyone'),false)

  const google=await captureDeliver('google',msg)
  const [, ...googleRest]=google.text.split('\n')
  const googleBodyAndMeta=googleRest.join('\n')
  assert.equal(googleBodyAndMeta.includes('<!channel>'),false)
  assert.equal(googleBodyAndMeta.includes('*굵게*'),false)
  assert.equal(googleBodyAndMeta.includes('@everyone'),false)

  const mm=await captureDeliver('mattermost',msg)
  const [, ...mmRest]=mm.text.split('\n')
  const mmBodyAndMeta=mmRest.join('\n')
  assert.ok(mmBodyAndMeta.includes('\\<!channel\\>')&&mmBodyAndMeta.includes('\\*굵게\\*')&&mmBodyAndMeta.includes('\\[링크\\]\\(https://example.com\\)'))
  assert.ok(mmBodyAndMeta.includes('\n\\# 제목\n')&&mmBodyAndMeta.includes('@\u200Beveryone'))
  assert.equal(mmBodyAndMeta.includes('@everyone'),false)
})

test('Slack과 Discord 글자 수 한도를 그래핌 단위로 지키고 이모지나 이스케이프를 깨지 않는다',async()=>{
  const longBody=('작업 결과 요약 👨‍👩‍👧‍👦🇰🇷 *강조* ').repeat(200)
  const longMeta='Anthias · '+('프로젝트명👨‍👩‍👧‍👦').repeat(300)+' · #2bfe0b19'
  const msg={icon:'✅',title:'작업이 끝났어요',body:longBody,meta:longMeta}

  const slack=await captureDeliver('slack',msg)
  assert.ok(slack.text.length<=3000)
  assert.ok(slack.blocks[1].text.text.length<=3000)
  assert.ok(slack.blocks[1].text.text.endsWith('…'))
  assert.ok(slack.blocks[2].elements[0].text.length<=2000)
  assert.ok(slack.blocks[2].elements[0].text.endsWith('…'))
  assertNoBrokenSurrogates(slack.blocks[1].text.text,'slack body')
  assertNoBrokenSurrogates(slack.blocks[2].elements[0].text,'slack meta')

  const discord=await captureDeliver('discord',{icon:'✅',title:'작업이 끝났어요',body:longBody,meta:'Anthias · 6분 15초 · #2bfe0b19'})
  assert.ok(discord.content.length<=2000)
  assert.ok(discord.content.startsWith('**✅ 작업이 끝났어요**\n'))
  assert.ok(discord.content.endsWith('\n-# Anthias · 6분 15초 · #2bfe0b19'))
  assertNoBrokenSurrogates(discord.content,'discord content')
  const discordBody=discord.content.split('\n')[1]
  assert.ok(discordBody.endsWith('…'))
  const beforeEllipsis=discordBody.slice(0,-1)
  let trailingSlashes=0
  for(let i=beforeEllipsis.length-1;i>=0&&beforeEllipsis[i]==='\\';i--)trailingSlashes++
  assert.equal(trailingSlashes%2,0,'must not leave an unpaired trailing backslash')
})
