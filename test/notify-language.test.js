import {notifyTalkWebhook} from '../server/notify/webhooks.js'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import webpush from 'web-push'
import {detectConversationLanguage,detectSystemLanguage,normalizeLanguage,notifyMessages,resolveNotifyLanguage} from '../server/notify/notify-language.js'
import {phone,pushPayload} from '../server/notify/phone.js'
import {SlackAccess} from '../server/notify/slack-access.js'

const hangul=/[ㄱ-ㆎ가-힣]/
const url=['https:','','hooks.slack.com','services','TEAM','TEST','SECRETHOOK'].join('/')
const NOW=1700000000000
const events={complete:true,failed:true,approval:true,quota:true,server:true}
const hhmm=at=>new Date(at).toTimeString().slice(0,5)
const settle=()=>new Promise(resolve=>setImmediate(resolve))

function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'anthias-language-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
function access(t,{systemLanguage='en',dir=temp(t),name='slack.json'}={}){
  const file=join(dir,name)
  const sent=[]
  const state={ok:true}
  const send=async(_,message)=>{sent.push(message);return state.ok}
  const load=(system=systemLanguage)=>new SlackAccess(file,send,()=>NOW,undefined,undefined,{systemLanguage:system})
  return {file,sent,state,load,saved:()=>JSON.parse(readFileSync(file,'utf8'))}
}
const save=(extra={})=>({action:'save',url,alerts:false,mode:'request',...extra})
async function started(s,sent){
  assert.equal(await s.notifyServer('start'),true)
  return sent.at(-1)
}

// --- system language ---

function probe(options,apple=''){
  let reads=0
  const language=detectSystemLanguage({env:{},locale:'en-US',platform:'linux',readAppleLanguages:()=>{
    reads++
    if(apple instanceof Error)throw apple
    return apple
  },...options})
  return {language,reads}
}

test('시스템 언어는 Intl과 LANG·LC_ALL·LC_MESSAGES 중 하나라도 ko이면 한국어이고 그 외는 영어다',()=>{
  for(const platform of ['linux','darwin','win32']){
    assert.deepEqual(probe({platform,locale:'ko-KR'}),{language:'ko',reads:0},platform)
  }
  assert.deepEqual(probe({locale:'ko-KR',env:{LANG:'en_US.UTF-8'}}),{language:'ko',reads:0})
  for(const key of ['LANG','LC_ALL','LC_MESSAGES'])for(const platform of ['linux','darwin']){
    assert.deepEqual(probe({platform,env:{[key]:'ko_KR.UTF-8'}}),{language:'ko',reads:0},key+' '+platform)
  }
  for(const value of ['en_US.UTF-8','ja_JP.UTF-8','C','']){
    assert.deepEqual(probe({env:{LANG:value}},'ko-KR'),{language:'en',reads:0},value)
  }
  assert.equal(probe({locale:undefined}).language,'en')
})

test('macOS는 환경 값이 없거나 C/POSIX일 때만 AppleLanguages를 보고 Windows는 보지 않는다',()=>{
  for(const env of [{},{LANG:''},{LANG:'C'},{LC_ALL:'POSIX'},{LANG:'C.UTF-8',LC_MESSAGES:'C'}]){
    const note=JSON.stringify(env)
    assert.deepEqual(probe({platform:'darwin',env},'ko-KR'),{language:'ko',reads:1},note)
    assert.deepEqual(probe({platform:'darwin',env},'en-US'),{language:'en',reads:1},note)
    assert.deepEqual(probe({platform:'darwin',env},Error('failed')),{language:'en',reads:1},note)
  }
  assert.deepEqual(probe({platform:'darwin',env:{LANG:'en_US.UTF-8'}},'ko-KR'),{language:'en',reads:0})
  assert.deepEqual(probe({platform:'win32'},'ko-KR'),{language:'en',reads:0})
})

const realExec=childProcess.execFileSync
let seq=0
// A fresh module copy has its own cache; the real `defaults` command never runs.
async function withDefaults(t,output){
  const calls=[]
  childProcess.execFileSync=(command,args)=>{
    calls.push([command,args])
    if(output instanceof Error)throw output
    return output
  }
  syncBuiltinESMExports()
  t.after(()=>{childProcess.execFileSync=realExec;syncBuiltinESMExports()})
  const {detectSystemLanguage:detect}=await import('../server/notify/notify-language.js?case='+(++seq))
  return {detect,calls}
}

test('defaults 출력의 첫 언어만 읽고 실패하면 영어로 두며 한 번만 실행한다',async t=>{
  for(const [output,expected] of [
    ['(\n    "ko-KR",\n    "en-US"\n)\n','ko'],
    ['(\n    ko,\n    "en-US"\n)\n','ko'],
    ['(\n    "en-US",\n    "ko-KR"\n)\n','en'],
    ['(\n    en,\n    "ko-KR"\n)\n','en'],
    ['','en'],
    [Error('defaults failed'),'en']
  ]){
    const {detect,calls}=await withDefaults(t,output)
    const options={env:{},locale:'en-US',platform:'darwin'}
    assert.equal(detect({...options,platform:'win32'}),'en')
    assert.equal(calls.length,0)
    assert.equal(detect(options),expected,String(output))
    assert.equal(detect(options),expected,String(output))
    assert.deepEqual(calls,[['defaults',['read','-g','AppleLanguages']]])
  }
})

test('실제 시스템 언어 확인은 프로세스에서 한 번만 한다',async t=>{
  const {detect,calls}=await withDefaults(t,'')
  let locale='ko-KR'
  const intl=t.mock.method(Intl,'DateTimeFormat',()=>({resolvedOptions:()=>({locale})}))
  assert.equal(detect(),'ko')
  locale='en-US'
  assert.equal(detect(),'ko')
  assert.equal(intl.mock.callCount(),1)
  assert.equal(calls.length,0)
})

test('알림 언어 값은 ko·en과 그 지역 태그만 받는다',()=>{
  for(const value of ['ko','KO','ko-KR','ko_KR'])assert.equal(normalizeLanguage(value),'ko')
  for(const value of ['en','en-GB'])assert.equal(normalizeLanguage(value),'en')
  for(const value of ['fr','','korean','english',null,undefined,42,{},['ko']])assert.equal(normalizeLanguage(value),'')
})

// --- webhook messages ---

const expected={
  ko:{
    probe:{icon:'🔔',title:'연결됐어요! 작업이 끝나면 여기로 알려 드릴게요.',body:'',meta:'Anthias'},
    done:{icon:'✅',title:'작업이 끝났어요',body:'',meta:'Anthias · 1분 5초 · #a1b2c3d4'},
    start:'서버 시작',stop:'서버 종료',
    low:'Codex · 구독 잔여 한도 10% 이하',
    week:'Claude · 사용 한도 도달 · 주간 초기화 ',five:'Codex · 사용 한도 도달 · 5시간 초기화 ',
    code:/요청 [0-9A-F]{6} · 일회용 코드 (\d{8}) /
  },
  en:{
    probe:{icon:'🔔',title:"Connected! You'll hear from me here when a task finishes.",body:'',meta:'Anthias'},
    done:{icon:'✅',title:'Your task is done',body:'',meta:'Anthias · 1m 5s · #a1b2c3d4'},
    start:'Server started',stop:'Server stopped',
    low:'Codex · Subscription quota at or below 10%',
    week:'Claude · Usage limit reached · weekly reset ',five:'Codex · Usage limit reached · 5-hour reset ',
    code:/Request [0-9A-F]{6} · One-time code (\d{8}) /
  }
}
const secrets=['PROMPT_SECRET','TURN_SECRET','NOTE_SECRET','TRACE_SECRET','STEP_SECRET','TOKEN_SECRET','/Users/alice','private-session','SECRETHOOK','hooks.slack.com']
const job=(extra={})=>({
  id:'a1b2c3d4-e5f6-7890-abcd-ef1234567890',mode:'Auto',status:'완료',remote:true,
  date:NOW,started:NOW,finished:NOW+65000,
  prompt:'PROMPT_SECRET',turns:['TURN_SECRET'],note:'NOTE_SECRET',dir:'/Users/alice/repo',session:'private-session',
  token:'TOKEN_SECRET',url,validation:{ok:false,summary:'TRACE_SECRET'},
  steps:[{name:'Claude',status:'완료',text:'STEP_SECRET'}],...extra
})

for(const language of ['ko','en']){
  const other=language==='ko'?'en':'ko'
  const want=expected[language]

  test('저장된 알림 언어로 작업 완료·한도·서버·로그인 코드를 보낸다: '+language,async t=>{
    const {sent,load}=access(t,{systemLanguage:other})
    const s=load()
    assert.equal(await s.configure(save({language})),200)
    assert.deepEqual(sent.at(-1),want.probe)
    assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)

    assert.equal(await s.notify(job()),true)
    assert.deepEqual(sent.at(-1),want.done)
    assert.equal(await started(s,sent),want.start)
    assert.equal(await s.notifyServer('stop'),true)
    assert.equal(sent.at(-1),want.stop)

    const five=NOW+3600000,week=NOW+7200000
    assert.equal(await s.notifyQuota('Codex'),true)
    assert.equal(sent.at(-1),want.low)
    assert.equal(await s.notifyQuotaReached('Claude',{five:55,week:0,fiveResetAt:five,weekResetAt:week}),true)
    assert.equal(sent.at(-1),want.week+hhmm(week))
    assert.equal(await s.notifyQuotaReached('Codex',{five:0,week:40,fiveResetAt:five,weekResetAt:week}),true)
    assert.equal(sent.at(-1),want.five+hhmm(five))

    const [status,{id,tag}]=await s.issue()
    assert.equal(status,200)
    const code=sent.at(-1).match(/\d{8}/)[0]
    assert.equal(sent.at(-1).match(want.code)[1],code)
    if(language==='ko')assert.equal(sent.at(-1).match(/코드 (\d{8})/)[1],code)
    else assert.equal(sent.at(-1).match(/code (\d{8})/)[1],code)
    assert.match(tag,/^[0-9A-F]{6}$/)
    assert.match(sent.at(-1),new RegExp(tag))
    assert(sent.at(-1).includes(' '+tag+' '))
    assert.equal(s.verify({id,code})[0],200)
  })

  test('모든 알림에 프롬프트·토큰·경로·URL이 없고 언어가 섞이지 않는다: '+language,async t=>{
    const {sent,load}=access(t,{systemLanguage:other})
    const s=load()
    assert.equal(await s.configure(save({language,alerts:true,separate:true,notifyUrl:url+'2'})),200)
    assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
    const statuses=['승인 대기',...Object.keys(notifyMessages.ko.terminal)]
    for(const status of statuses)assert.equal(await s.notify(job({status})),true,status)
    for(const [i,outcome] of ['대체 성공','일부 단계 실패'].entries())assert.equal(await s.notify(job({id:'outcome'+i,outcome})),true)
    await s.notifyServer('start')
    await s.notifyServer('stop')
    const reading={five:0,fiveResetAt:NOW+60000,prompt:'PROMPT_SECRET',path:'/Users/alice',token:'TOKEN_SECRET',url}
    await s.notifyQuota('Claude',true,reading)
    await s.notifyQuotaReached('Claude',reading)
    for(const event of ['webhookAuthOk','externalKeyFailed','externalLoginPage','externalKeyOk'])await s.alert(event)
    const [,{id}]=await s.issue('192.0.2.9')
    for(let i=0;i<5;i++)s.verify({id,code:'bad'},'192.0.2.9')
    await settle()

    // 2 probes, jobs, 2 outcomes, 2 server, 2 quota, 4 alerts, code, mismatch, block
    assert.equal(sent.length,2+statuses.length+2+2+2+4+3)
    assert.equal(sent.filter(m=>typeof m==='string'&&m.includes('192.0.2.9')).length,1)
    for(const message of sent){
      const raw=typeof message==='string'?message:JSON.stringify(message)
      if(language==='en')assert.doesNotMatch(raw,hangul)
      else assert.match(raw,hangul)
      assert.doesNotMatch(raw,/https?:/)
      for(const secret of secrets)assert(!raw.includes(secret),secret+' in '+raw)
    }
  })
}

// --- saved preference ---

test('language 없는 기존 파일과 잘못된 저장값은 시스템 언어를 쓰고 올바른 저장값은 시스템 언어보다 우선한다',async t=>{
  const {file,sent,load}=access(t)
  const write=extra=>writeFileSync(file,JSON.stringify({url,alerts:false,mode:'off',notifications:true,events,...extra}))
  for(const extra of [{},{language:'fr'},{language:42},{language:null}]){
    write(extra)
    assert.equal(await started(load('ko'),sent),'서버 시작')
    assert.equal(await started(load('en'),sent),'Server started')
  }
  write({language:'en'})
  assert.equal(await started(load('ko'),sent),'Server started')
  write({language:'ko'})
  assert.equal(await started(load('en'),sent),'서버 시작')
})

test('저장·테스트·이벤트 저장 요청은 언어를 반영하고 잘못된 값은 기존 언어를 유지한다',async t=>{
  const {file,sent,saved,load}=access(t)
  const s=load()
  assert.equal(await s.configure(save()),200)
  assert.deepEqual(sent.at(-1),{icon:'🔔',title:"Connected! You'll hear from me here when a task finishes.",body:'',meta:'Anthias'})
  assert.equal('language' in saved(),false)

  assert.equal(await s.configure(save({language:'ko-KR'})),200)
  assert.deepEqual(sent.at(-1),{icon:'🔔',title:'연결됐어요! 작업이 끝나면 여기로 알려 드릴게요.',body:'',meta:'Anthias'})
  assert.equal(saved().language,'ko')

  assert.equal(await s.configure({action:'notifications',enabled:true,events,language:'en'}),200)
  assert.equal(saved().language,'en')
  assert.equal(await started(s,sent),'Server started')

  const before=saved()
  assert.equal(await s.configure(save({action:'test',language:'ko'})),200)
  assert.deepEqual(sent.at(-1),{icon:'🔔',title:'시험 메시지예요. 잘 도착했어요.',body:'',meta:'Anthias'})
  assert.deepEqual(saved(),{...before,language:'ko'})
  assert.equal(await started(load(),sent),'서버 시작')

  for(const language of ['fr','','korean',null,42,{}]){
    for(const body of [save({language}),save({action:'test',language}),{action:'notifications',enabled:true,events,language}]){
      assert.equal(await s.configure(body),200)
      assert.equal(saved().language,'ko')
    }
    assert.equal(await started(s,sent),'서버 시작')
  }

  assert.equal(await s.configure({action:'remove'}),200)
  assert.throws(()=>readFileSync(file))
  assert.equal(await s.configure(save()),200)
  assert.deepEqual(sent.at(-1),{icon:'🔔',title:"Connected! You'll hear from me here when a task finishes.",body:'',meta:'Anthias'})
})

test('전송에 실패한 저장·테스트 요청은 알림 언어를 바꾸지 않는다',async t=>{
  const {file,sent,state,load}=access(t)
  const s=load()
  await s.configure(save({language:'en'}))
  await s.configure({action:'notifications',enabled:true,events})
  const before=readFileSync(file,'utf8')
  state.ok=false
  for(const action of ['save','test'])assert.equal(await s.configure(save({action,language:'ko'})),422)
  state.ok=true
  assert.equal(readFileSync(file,'utf8'),before)
  assert.equal(await started(s,sent),'Server started')
})

test('프로젝트별 웹훅 파일은 서로 다른 언어를 유지한다',async t=>{
  const dir=temp(t)
  const a=access(t,{dir,name:'slack-a.json'}),b=access(t,{dir,name:'slack-b.json'})
  for(const [item,language] of [[a,'ko'],[b,'en']]){
    const s=item.load()
    await s.configure(save({language}))
    await s.configure({action:'notifications',enabled:true,events})
  }
  assert.equal(a.saved().language,'ko')
  assert.equal(b.saved().language,'en')
  assert.equal(await started(a.load('en'),a.sent),'서버 시작')
  assert.equal(await started(b.load('ko'),b.sent),'Server started')
})

// --- phone push ---

test('휴대폰 푸시는 등록 언어, 시스템 언어 순으로 쓰고 잘못된 값은 무시한다',async t=>{
  const file=join(temp(t),'phone.json')
  const payloads=[]
  t.mock.method(webpush,'sendNotification',async(sub,payload)=>{payloads.push([sub.endpoint.split('/').at(-1),JSON.parse(payload)])})
  const devices={list:()=>['plain','korean','invalid'].map(id=>({id,role:'owner'}))}
  const subscribe=(mobile,owner,language)=>mobile.push(owner,{action:'subscribe',language,subscription:{
    endpoint:'https://web.push.apple.com/'+owner,
    keys:{p256dh:Buffer.alloc(65,4).toString('base64url'),auth:Buffer.alloc(16,1).toString('base64url')}
  }})
  async function deliver(mobile){
    payloads.length=0
    await mobile.notify(job())
    return Object.fromEntries(payloads)
  }
  const id=job().id
  const ko={status:'완료',body:'앱에서 작업 내용을 확인하세요.',id}
  const en={status:'Job completed',body:'Open the app to view this job.',id}

  const mobile=phone(file,devices,{systemLanguage:'en'})
  await subscribe(mobile,'plain')
  await subscribe(mobile,'korean','ko-KR')
  await subscribe(mobile,'invalid','fr')
  assert.deepEqual(await deliver(mobile),{plain:en,korean:ko,invalid:en})
  const stored=Object.fromEntries(JSON.parse(readFileSync(file,'utf8')).subscriptions.map(s=>[s.owner,s.language]))
  assert.deepEqual(stored,{plain:undefined,korean:'ko',invalid:undefined})

  await subscribe(mobile,'korean','fr')
  assert.deepEqual((await deliver(mobile)).korean,ko)
  await subscribe(mobile,'korean','en')
  assert.deepEqual(await deliver(phone(file,devices,{systemLanguage:'ko'})),{plain:ko,korean:en,invalid:ko})
})

test('푸시 내용은 상태·안내문·작업 ID뿐이고 영어에는 한글이 남지 않는다',()=>{
  const statuses=[...Object.keys(notifyMessages.ko.terminal),'승인 대기','실패','한도 도달','복구 대기']
  const jobs=[...statuses.map(status=>job({status})),...['대체 성공','일부 단계 실패'].map(outcome=>job({outcome})),job({supersededBy:'next'})]
  for(const language of ['ko','en'])for(const item of jobs){
    const payload=pushPayload(item,language)
    assert.deepEqual(Object.keys(payload).sort(),['body','id','status'])
    const text=JSON.stringify(payload)
    for(const secret of secrets)assert(!text.includes(secret),secret)
    if(language==='en'){
      assert.doesNotMatch(text,hangul)
      assert.notEqual(payload.status,'Job update',item.status)
    }else assert.match(payload.status,hangul)
  }
  assert.equal(pushPayload(job({status:'새 상태'}),'en').status,'Job update')
})

// --- conversation language ---

test('한국어 요청은 ko, 영어 요청은 en으로 판별한다',()=>{
  assert.equal(detectConversationLanguage(['알림 언어를 최근 대화에 맞게 바꿔 주세요.']),'ko')
  assert.equal(detectConversationLanguage(['Please change the notification language to match recent chats.']),'en')
  assert.equal(detectConversationLanguage([
    '웹훅 알림이 영어로 갑니다.',
    '시스템 언어 대신 대화 언어를 쓰게 해 주세요.'
  ]),'ko')
})

test('영어 기술 용어가 섞인 한국어 요청은 ko다',()=>{
  assert.equal(detectConversationLanguage([
    'notify-language.js에 detectConversationLanguage와 resolveNotifyLanguage를 export하고 unit test를 추가해 주세요.'
  ]),'ko')
  assert.equal(detectConversationLanguage([
    '이 함수의 return 값을 JSON으로 바꾸고 webhook payload는 그대로 두세요.'
  ]),'ko')
})

test('코드 블록·인라인 백틱·URL·파일 경로는 글자 수에서 뺀다',()=>{
  const korean=[
    '이 코드를 고쳐 주세요.',
    '```javascript',
    'function hello(){ return "english words from a fenced code block should not decide language"; }',
    '```',
    '그리고 `export function detectConversationLanguage(texts)` 와',
    'https://example.com/very/long/english/path/for/docs 및',
    '/Users/alice/project/src/notify-language.js 와 ./public/language.js 를 확인하세요.'
  ].join('\n')
  assert.equal(detectConversationLanguage([korean]),'ko')

  const english=[
    'Please update the handler and keep the public API stable.',
    '```',
    '한국어 주석입니다 한글이 아주 많이 들어 있습니다 한글한글한글한글한글',
    '```',
    'See `한글변수이름` and https://example.com/한글/경로/문서 and /Users/한글/프로젝트/파일.js'
  ].join('\n')
  assert.equal(detectConversationLanguage([english]),'en')
})

test('글자 수가 부족하면 판단하지 않는다',()=>{
  for(const texts of [['ok'],['hi'],['Please'],['안녕'],['안녕하세요'],['123 !!!'],['```english only in a fence with many latin letters here```'],['https://example.com/only-url-letters']]){
    assert.equal(detectConversationLanguage(texts),'',JSON.stringify(texts))
  }
  assert.equal(detectConversationLanguage(['Please fix']),'en')
  assert.equal(detectConversationLanguage(['버그를 고쳐 주세요']),'ko')
})

test('배열이 아니거나 빈 배열·문자열이 아닌 항목은 안전하게 처리한다',()=>{
  for(const value of [null,undefined,'한국어 요청입니다 충분히 긴 문장',42,{},true]){
    assert.equal(detectConversationLanguage(value),'')
  }
  assert.equal(detectConversationLanguage([]),'')
  assert.equal(detectConversationLanguage([null,1,{},true,undefined]),'')
  assert.equal(detectConversationLanguage([null,'Please fix the webhook notification language.']),'en')
  assert.equal(detectConversationLanguage([42,'알림 언어를 최근 대화에 맞게 바꿔 주세요.']),'ko')
})

test('항목 수와 검사 길이 상한을 넘긴 나머지는 보지 않는다',()=>{
  const older=Array.from({length:5},()=>'Please rewrite every English sentence in this older request history.')
  const recent=Array.from({length:20},()=>'최근 요청은 모두 한국어로 충분히 길게 작성합니다.')
  assert.equal(detectConversationLanguage([...older,...recent]),'ko')

  const hangul='가'.repeat(4000)
  const latin='Please ignore this trailing English that sits past the inspection limit. '.repeat(20)
  assert.equal(detectConversationLanguage([hangul+latin]),'ko')
})

test('저장 언어가 있으면 최근 요청 함수를 호출하지 않고 그 값을 쓴다',()=>{
  let calls=0
  const recentPrompts=()=>{calls++;return ['알림 언어를 최근 대화에 맞게 바꿔 주세요.']}
  assert.equal(resolveNotifyLanguage({saved:'en',recentPrompts}),'en')
  assert.equal(resolveNotifyLanguage({saved:'ko-KR',recentPrompts}),'ko')
  assert.equal(calls,0)
})

test('저장 언어가 없으면 최근 요청 언어를 쓰고, 판단할 수 없으면 시스템 언어를 쓴다',()=>{
  const system=detectSystemLanguage()
  assert.equal(resolveNotifyLanguage({
    saved:'fr',
    recentPrompts:()=>['알림 언어를 최근 대화에 맞게 바꿔 주세요.']
  }),'ko')
  assert.equal(resolveNotifyLanguage({
    saved:'',
    recentPrompts:()=>['Please change the notification language to match recent chats.']
  }),'en')
  assert.equal(resolveNotifyLanguage({
    recentPrompts:()=>['ok']
  }),system)
  assert.equal(resolveNotifyLanguage({saved:null}),system)
  assert.equal(resolveNotifyLanguage(),system)
})

test('최근 요청 함수가 없거나 예외를 던지면 시스템 언어로 넘어간다',()=>{
  const system=detectSystemLanguage()
  assert.equal(resolveNotifyLanguage({saved:'korean',recentPrompts:'not a function'}),system)
  assert.equal(resolveNotifyLanguage({
    recentPrompts:()=>{throw Error('prompt lookup failed')}
  }),system)
  assert.equal(resolveNotifyLanguage({
    saved:'en',
    recentPrompts:()=>{throw Error('should not run')}
  }),'en')
})

test('토의 요약은 저장 언어 또는 최근 요청 언어를 따르고 사용자 발언은 다시 쓰지 않는다',async()=>{
  const job={mode:'Talk',status:'완료',steps:[
    {role:'user',status:'완료',round:2,text:'PRIVATE_INPUT'},
    {role:'토의 의견',name:'Gemini',status:'완료',round:1,text:'I prefer hiking. PRIVATE'},
    {role:'토의 의견',name:'Gemini',status:'완료',round:2,text:'I prefer reading. PRIVATE',stance:'agree'},
    {role:'토의 의견',status:'완료',talkPart:'합의 정리',text:'## 합의\n없음\n## 남은 이견\n- PRIVATE'}
  ]}
  const recentPrompts=()=>['Please use my recent conversation language.']
  const summaries=async saved=>{
    const sent=[]
    const options={language:resolveNotifyLanguage({saved,recentPrompts}),notifications:true,events,
      send:async message=>{sent.push(message);return true}}
    const current={...job}
    await notifyTalkWebhook(current,{...options,round:2})
    await notifyTalkWebhook(current,options)
    return sent
  }
  assert.deepEqual(await summaries('ko-KR'),[
    {icon:'💬',title:'2라운드 · 동의 1/이견 0 · 사용자 의견 반영 · 입장을 바꾼 AI: Gemini(hiking→reading)',body:'',meta:'Anthias'},
    {icon:'💬',title:'토의 완료 · 남은 이견 1개',body:'합의 내용 없음',meta:'Anthias'}
  ])
  assert.deepEqual(await summaries(),[
    {icon:'💬',title:'Round 2 · Agree 1/Disagree 0 · User input included · Changed positions: Gemini(hiking→reading)',body:'',meta:'Anthias'},
    {icon:'💬',title:'Talk completed · Remaining disagreements: 1',body:'No consensus recorded',meta:'Anthias'}
  ])
})

test('상태별 한·영 알림 문구는 모두 서로 다르고 실패·미완료 상태가 성공처럼 읽히지 않는다',()=>{
  for(const language of ['ko','en']){
    const copy=notifyMessages[language]
    const terminalEntries=Object.entries(copy.terminal)
    const terminalValues=terminalEntries.map(([,v])=>v)
    assert.equal(new Set(terminalValues).size,terminalValues.length,language+' terminal titles must be unique')
    const shownValues=Object.values(copy.shown)
    assert.equal(new Set(shownValues).size,shownValues.length,language+' shown titles must be unique')
    for(const [status,text] of terminalEntries){
      if(status==='완료')continue
      if(language==='ko')assert.doesNotMatch(text,/끝났어요/,status+': '+text)
      else assert.doesNotMatch(text,/\bdone\b|\bcompleted\b/i,status+': '+text)
    }
    for(const status of ['보완 필요','일부 단계 실패']){
      if(language==='ko')assert.doesNotMatch(copy.shown[status],/끝났어요/,status)
      else assert.doesNotMatch(copy.shown[status],/\bdone\b|\bfinished\b/i,status)
    }
  }
})

test('저장과 테스트 전송 문구가 다르고, 인증번호·차단 경보·접속 경보 문구와 시각은 그대로 유지된다',async t=>{
  for(const language of ['ko','en']){
    const {sent,load}=access(t,{systemLanguage:language})
    const s=load()
    assert.equal(await s.configure(save({action:'test',language})),200)
    const testMsg=sent.pop()
    assert.equal(await s.configure(save({action:'save',language,alerts:true})),200)
    const saveMsg=sent.pop()
    assert.notDeepEqual(testMsg,saveMsg)
    if(language==='ko'){
      assert.deepEqual(testMsg,{icon:'🔔',title:'시험 메시지예요. 잘 도착했어요.',body:'',meta:'Anthias'})
      assert.deepEqual(saveMsg,{icon:'🔔',title:'연결됐어요! 작업이 끝나면 여기로 알려 드릴게요.',body:'',meta:'Anthias'})
      assert.doesNotMatch(testMsg.title,/연결됐어요/)
    }else{
      assert.deepEqual(testMsg,{icon:'🔔',title:'This is a test message. It arrived safely.',body:'',meta:'Anthias'})
      assert.deepEqual(saveMsg,{icon:'🔔',title:"Connected! You'll hear from me here when a task finishes.",body:'',meta:'Anthias'})
      assert.doesNotMatch(testMsg.title,/Connected/i)
    }

    const [,{id,tag}]=await s.issue('192.0.2.55')
    const otpMsg=sent.pop()
    if(language==='ko'){
      assert.match(otpMsg,new RegExp(`^외부 로그인 시도 · 요청 ${tag} · 일회용 코드 \\d{8} \\(5분 유효\\)\\. 본인이 요청하지 않았다면 코드를 공유하지 마세요\\.$`))
    }else{
      assert.match(otpMsg,new RegExp(`^External login attempt · Request ${tag} · One-time code \\d{8} \\(valid for 5 minutes\\)\\. If you did not request this, do not share the code\\.$`))
    }

    await s.alert('externalLoginPage')
    const alertMsg=sent.pop()
    assert.match(alertMsg,language==='ko'?/^외부 로그인 화면 접속 · .+ \(서버 시간\)$/: /^External login page visit · .+ \(server time\)$/)

    for(let i=0;i<5;i++)s.verify({id,code:'bad'},'192.0.2.55')
    await settle()
    const blockedMsg=sent.find(m=>m.includes('192.0.2.55'))
    assert.equal(
      blockedMsg,
      language==='ko'
        ?'외부 인증번호 24시간 내 5회 실패 · IP 192.0.2.55 · 코드 요청 및 확인 24시간 차단'
        :'External verification failed 5 times within 24 hours · IP 192.0.2.55 · Code requests and checks blocked for 24 hours'
    )
  }
})
