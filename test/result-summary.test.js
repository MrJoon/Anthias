import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import webpush from 'web-push'
import {finalAnswerText,resultSummary,summarizeAnswer} from '../server/notify/result-summary.js'
import {SlackAccess} from '../server/notify/slack-access.js'
import {phone} from '../server/notify/phone.js'
import {translate} from '../public/language.js'
import {metrics} from '../server/ai/metrics.js'
import {freePort} from './free-port.js'

const HOOK=['https:','','hooks.slack.com','services','T1','B1','SECRET123'].join('/')
const DISCORD_HOOK=['https:','','discord.com','api','webhooks','123456','SECRET_TOKEN_ABC'].join('/')
const FAKE_SK=['sk','proj','1234567890abcdef123456'].join('-')
const FAKE_GH=['ghp','abcdefghijklmnopqrstuvwxyz1234'].join('_')
const FAKE_SLACK_TOK=['xoxb','1234567890','abcdefghijkl'].join('-')
const FAKE_PASS=['pass','word'].join('')+'='+'SuperSecret999!'
const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
const NOW=1700000000000
let seq=0

test('요약 함수: 마크다운·표·제목·내부 꼬리표·명령어 줄을 제거하고 최대 2문장·140자로 추출한다',()=>{
  const answer=[
    '## 변경 요약',
    '[결정] 헤더 스타일을 통일합니다.',
    '```js',
    'const color = "blue"',
    '```',
    '| 항목 | 결과 |',
    '| --- | --- |',
    '| 버튼 | 파란색 |',
    '$ npm test',
    '`git status`',
    '**헤더 버튼** 색을 [파란색](https://example.com/ui)으로 바꾸고 모바일 화면도 맞췄습니다. `server/notify/slack-access.js`도 함께 정리했습니다. 세 번째 문장은 포함하지 않습니다.'
  ].join('\n')
  const out=summarizeAnswer(answer)
  assert.equal(out,'헤더 스타일을 통일합니다. 헤더 버튼 색을 파란색으로 바꾸고 모바일 화면도 맞췄습니다.')
  assert(!out.includes('```'))
  assert(!out.includes('|'))
  assert(!out.includes('npm test'))
  assert(!out.includes('세 번째 문장'))
  assert(!out.includes('[결정]'))
  assert(!out.includes('https://'))
})

test('요약 함수: 코드만 있는 답과 빈 답은 빈 문자열을 반환한다',()=>{
  assert.equal(summarizeAnswer(''),'')
  assert.equal(summarizeAnswer('   \n\t  '),'')
  assert.equal(summarizeAnswer(null),'')
  assert.equal(summarizeAnswer('```js\nconsole.log("hello")\n```'),'')
  assert.equal(summarizeAnswer('## 제목만 있음\n\n| A | B |\n| - | - |\n| 1 | 2 |\n'),'')
  assert.equal(summarizeAnswer('$ npm run build\n$ npm test'),'')
})

test('요약 함수: 내용 없는 첫 문장은 뒤에 내용 있는 문장이 있으면 건너뛰고, 제목 뒤 목록만 있으면 첫 목록을 쓴다',()=>{
  assert.equal(
    summarizeAnswer('네.\n요청하신 작업을 완료했습니다. 헤더 버튼 색을 파란색으로 바꿨습니다.'),
    '헤더 버튼 색을 파란색으로 바꿨습니다.'
  )
  assert.equal(
    summarizeAnswer('Sure. Done. Updated the header button color and fixed mobile spacing.'),
    'Updated the header button color and fixed mobile spacing.'
  )
  assert.equal(
    summarizeAnswer('## 변경 사항\n- 헤더 버튼 색을 파란색으로 바꿨습니다.\n- 모바일 여백도 맞췄습니다.'),
    '헤더 버튼 색을 파란색으로 바꿨습니다. 모바일 여백도 맞췄습니다.'
  )
  assert.equal(
    summarizeAnswer('요청하신 작업을 완료했습니다.\n\n## 수정 내용\n- 로그인 버튼 정렬을 고쳤습니다.'),
    '로그인 버튼 정렬을 고쳤습니다.'
  )
  assert.equal(summarizeAnswer('요청하신 작업을 완료했습니다.'),'요청하신 작업을 완료했습니다.')
})

test('요약 함수: 한·영 140자 자르기와 이모지·한글 경계 보존',()=>{
  const longKo='헤더 버튼 색상을 파란색으로 변경하고 '.repeat(15)
  const cutKo=summarizeAnswer(longKo)
  assert(cutKo.endsWith('…'))
  assert(cutKo.length<=140)
  assert(!/[\uD800-\uDFFF]/.test(cutKo))

  const longEn='Updated the notification layout and verified every responsive breakpoint across desktop and mobile screens carefully. '.repeat(3)
  const cutEn=summarizeAnswer(longEn)
  assert(cutEn.endsWith('…'))
  assert(cutEn.length<=140)

  // ZWJ family emoji + flags + Korean around the 140-char boundary must never produce broken surrogates.
  const emojiText='작업 완료 알림 테스트 '.repeat(9)+'👨‍👩‍👧‍👦🇰🇷🎉'+' 추가 설명이 이어집니다.'
  const cutEmoji=summarizeAnswer(emojiText)
  assert(cutEmoji.length<=140)
  assert(cutEmoji.endsWith('…'))
  for(let i=0;i<cutEmoji.length;i++){
    const code=cutEmoji.charCodeAt(i)
    if(code>=0xD800&&code<=0xDBFF){
      const next=cutEmoji.charCodeAt(i+1)
      assert(next>=0xDC00&&next<=0xDFFF,'high surrogate must have matching low surrogate')
      i++
    }else{
      assert(!(code>=0xDC00&&code<=0xDFFF),'orphan low surrogate must not appear')
    }
  }
})

test('요약 함수: HTML/CSS/JS처럼 빗금으로 나열한 이름은 그대로 둔다',()=>{
  assert.equal(summarizeAnswer('HTML/CSS/JS 파일을 나눴습니다.'),'HTML/CSS/JS 파일을 나눴습니다.')
  assert.equal(summarizeAnswer('src/ui/button.js 색을 바꿨습니다.'),'button.js 색을 바꿨습니다.')
})

test('요약 함수: 20만 자 긴 답변에서도 선형 시간으로 동작한다',()=>{
  const huge='```txt\n'+'a'.repeat(5000)+'\n```\n'+('헤더 버튼을 고쳤습니다. '.repeat(20000))
  assert(huge.length>200000)
  const t0=performance.now()
  const out=summarizeAnswer(huge)
  const ms=performance.now()-t0
  assert(out.length>0&&out.length<=140)
  assert(ms<500,`took ${ms.toFixed(1)}ms`)
})

test('요약 함수: 키·웹훅 주소·이메일·절대 경로·홈 폴더·파일 URL을 제거하고 상대 경로는 파일 이름만 남긴다',()=>{
  const home=homedir()
  const text=[
    `키 ${FAKE_SK}와 ${FAKE_GH}와 ${FAKE_SLACK_TOK}와 ${FAKE_PASS}를 확인했습니다.`,
    `웹훅 ${DISCORD_HOOK} 및 ${HOOK}, 이메일 alice@example.com, 주소 https://internal.example.org/secret, 파일 file:///Users/alice/app.js를 정리했습니다.`,
    `경로 ${home}/private/repo/app.js 와 /Users/alice/secret/main.js 와 C:\\Users\\alice\\work\\index.js 대신 server/notify/slack-access.js를 수정했습니다.`
  ].join(' ')
  const out=summarizeAnswer(text)
  for(const forbidden of [FAKE_SK,FAKE_GH,FAKE_SLACK_TOK,'SuperSecret999',DISCORD_HOOK,HOOK,'alice@example.com','internal.example.org','file://','/Users/alice','C:\\Users\\alice',home]){
    assert(!out.includes(forbidden),`must not include ${forbidden}: ${out}`)
  }

  const relOut=summarizeAnswer('server/notify/slack-access.js와 ./public/notifications.js를 수정했습니다.')
  assert(relOut.includes('slack-access.js'))
  assert(relOut.includes('notifications.js'))
  assert(!relOut.includes('server/notify/'))
  assert(!relOut.includes('./public/'))

  // 가린 뒤 의미 있는 글이 없으면 빈 문자열
  assert.equal(summarizeAnswer(FAKE_SK),'')
  assert.equal(summarizeAnswer(`${DISCORD_HOOK} alice@example.com /Users/alice/secret.txt`),'')
})

test('요약 함수: Discord·Slack·Google·Teams·Telegram 멘션과 서식 문자를 무력화한다',()=>{
  const out=summarizeAnswer('공지 @everyone @here <!channel> <@U12345> <users/all> `code` *bold* _italic_ snake_case 처리를 마쳤습니다.')
  assert(!out.includes('@everyone'))
  assert(!out.includes('@here'))
  assert(!out.includes('<!channel>'))
  assert(!out.includes('<@'))
  assert(!out.includes('<users/'))
  assert(!out.includes('`'))
  assert(!out.includes('*'))
  assert(!out.includes('_'))
  assert(out.includes('처리를 마쳤습니다.'))
})

test('최종 답변 선택: 마지막 완료된 개발/답변 단계만 고르고 검토·채점·계획 단계는 제외한다',()=>{
  const job={
    status:'완료',
    steps:[
      {name:'Claude',role:'계획',status:'완료',text:'계획 내용입니다.'},
      {name:'Codex',role:'개발',status:'완료',text:'첫 번째 개발 답변입니다.'},
      {name:'Claude',role:'검토',status:'완료',text:'검토 의견입니다.'},
      {name:'Codex',role:'수정',status:'완료',text:'최종 수정 답변입니다.'},
      {name:'Gemini',role:'재검토',status:'완료',text:'재검토 판정입니다.'},
      {name:'Claude',role:'채점',status:'완료',text:'채점 결과입니다.'}
    ]
  }
  assert.equal(finalAnswerText(job),'최종 수정 답변입니다.')
  assert.equal(resultSummary(job),'최종 수정 답변입니다.')

  // 검토·계획 단계만 있으면 요약하지 않는다
  const reviewOnly={
    status:'완료',
    steps:[
      {name:'Claude',role:'계획',status:'완료',text:'계획만 있습니다.'},
      {name:'Codex',role:'검토',status:'완료',text:'검토만 있습니다.'}
    ]
  }
  assert.equal(resultSummary(reviewOnly),'')
})

function setupSlack(t,language='ko'){
  const dir=mkdtempSync(join(tmpdir(),'anthias-summary-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'slack.json')
  const sent=[]
  const load=()=>new SlackAccess(file,async(_,message)=>{sent.push(message);return true},()=>NOW,undefined,undefined,{systemLanguage:language})
  return {dir,file,sent,load,saved:()=>JSON.parse(readFileSync(file,'utf8'))}
}

test('SlackAccess: 기본 꺼짐이면 기존 문구와 글자까지 같고, 켜면 완료된 일반 작업에만 줄바꿈 뒤 요약을 붙인다',async t=>{
  const item=setupSlack(t,'ko')
  const s=item.load()
  assert.equal(s.resultSummary,false)
  assert.equal(await s.configure({action:'save',url:HOOK,alerts:false,mode:'request',language:'ko'}),200)
  assert.equal(await s.configure({action:'notifications',enabled:true,events:{complete:true,failed:true,approval:true,quota:true,server:true}}),200)
  item.sent.length=0

  const baseJob={
    id:'aafc3b23-0000-0000-0000-000000000000',
    mode:'Auto',
    status:'완료',
    remote:true,
    date:NOW,
    started:NOW,
    finished:NOW+4000,
    prompt:'SECRET_PROMPT_NEVER_SEND',
    steps:[{name:'Claude',role:'개발',status:'완료',text:'헤더 버튼 색을 파란색으로 바꾸고 모바일 화면도 맞췄습니다.'}]
  }

  // 기본 꺼짐: 본문 비어 있음
  assert.equal(await item.load().notify(baseJob),true)
  assert.deepEqual(item.sent.at(-1),{
    icon:'✅',
    title:'작업이 끝났어요',
    body:'',
    meta:'Anthias · 4초 · #aafc3b23'
  })

  // 켬: 완료 일반 작업에 본문으로 요약만 붙음(머리말 없음, 요청 글 없음)
  assert.equal(await s.configure({action:'notifications',enabled:true,resultSummary:true}),200)
  assert.equal(await item.load().notify(baseJob),true)
  assert.deepEqual(item.sent.at(-1),{
    icon:'✅',
    title:'작업이 끝났어요',
    body:'헤더 버튼 색을 파란색으로 바꾸고 모바일 화면도 맞췄습니다.',
    meta:'Anthias · 4초 · #aafc3b23'
  })
  assert(!JSON.stringify(item.sent.at(-1)).includes('SECRET_PROMPT_NEVER_SEND'))
  assert(!item.sent.at(-1).body.includes('결과:'))

  // '보완 필요' 표시 상태(status==='완료')에도 붙는다
  const needsFixJob={...baseJob,quality:{evidence:{verdicts:[{item:'x',status:'미충족',reason:'r'}]}}}
  assert.equal(await item.load().notify(needsFixJob),true)
  assert.deepEqual(item.sent.at(-1),{
    icon:'⚠️',
    title:'고칠 곳이 남았어요',
    body:'헤더 버튼 색을 파란색으로 바꾸고 모바일 화면도 맞췄습니다.',
    meta:'Anthias · 4초 · #aafc3b23'
  })

  // 답변이 비어 있으면 요청 글 없이 본문을 비운다
  const emptyAnswerJob={...baseJob,steps:[{name:'Claude',role:'개발',status:'완료',text:'```js\n1+1\n```'}]}
  assert.equal(await item.load().notify(emptyAnswerJob),true)
  assert.deepEqual(item.sent.at(-1),{
    icon:'✅',
    title:'작업이 끝났어요',
    body:'',
    meta:'Anthias · 4초 · #aafc3b23'
  })
  assert(!JSON.stringify(item.sent.at(-1)).includes('SECRET_PROMPT_NEVER_SEND'))

  // 실패·중단·승인 대기·토의·서버·한도·인증번호·차단 경보에는 붙이지 않는다
  for(const status of ['검증 실패','중단','시간 종료','예산 도달','승인 대기']){
    assert.equal(await item.load().notify({...baseJob,status}),true,status)
    assert(!JSON.stringify(item.sent.at(-1)).includes('헤더 버튼 색'),status)
    assert(!item.sent.at(-1).body.includes('\n'),status)
  }
  const talkJob={
    ...baseJob,mode:'Talk',
    steps:[
      {role:'토의 의견',round:1,name:'Claude',status:'완료',text:'헤더 버튼 색을 파란색으로 바꿨습니다.'},
      {role:'토의 의견',status:'완료',talkPart:'합의 정리',text:'## 합의\n파란색 채택\n## 남은 이견\n없음'}
    ]
  }
  assert.equal(await item.load().notify(talkJob),true)
  assert.deepEqual(item.sent.at(-1),{
    icon:'💬',
    title:'토의 완료 · 남은 이견 0개',
    body:'파란색 채택',
    meta:'Anthias'
  })

  assert.equal(await s.notifyServer('start'),true)
  assert.equal(typeof item.sent.at(-1),'string')
  assert(!item.sent.at(-1).includes('\n'))
  assert.equal(await s.notifyQuota('Codex'),true)
  assert.equal(typeof item.sent.at(-1),'string')
  assert(!item.sent.at(-1).includes('\n'))
  assert.equal((await s.issue())[0],200)
  assert.equal(typeof item.sent.at(-1),'string')
  assert(!item.sent.at(-1).includes('헤더 버튼 색'))

  // 휴대폰 푸시에는 상태만 담고 결과 요약을 넣지 않는다
  const pushBodies=[]
  t.mock.method(webpush,'sendNotification',async(_sub,payload)=>{pushBodies.push(JSON.parse(payload))})
  const mobile=phone(join(item.dir,'phone.json'),{list:()=>[{id:'dev1',role:'owner'}]},{systemLanguage:'ko'})
  await mobile.push('dev1',{action:'subscribe',subscription:{
    endpoint:'https://web.push.apple.com/dev1',
    keys:{p256dh:Buffer.alloc(65,4).toString('base64url'),auth:Buffer.alloc(16,1).toString('base64url')}
  }})
  await mobile.notify(baseJob)
  assert.equal(pushBodies.length,1)
  assert(!JSON.stringify(pushBodies[0]).includes('헤더 버튼 색'))
  assert(!JSON.stringify(pushBodies[0]).includes('SECRET_PROMPT_NEVER_SEND'))
})

test('SlackAccess: resultSummary 저장·생략 유지·잘못된 형식 400·손상 파일·삭제 초기화',async t=>{
  const item=setupSlack(t,'ko')
  const s=item.load()
  assert.equal(await s.configure({action:'save',url:HOOK,alerts:false,mode:'off',language:'ko'}),200)
  assert.equal(await s.configure({action:'notifications',enabled:true,resultSummary:true}),200)
  assert.equal(s.resultSummary,true)
  assert.equal(item.load().resultSummary,true)

  // 생략 시 유지
  assert.equal(await s.configure({action:'notifications',enabled:false}),200)
  assert.equal(s.resultSummary,true)
  assert.equal(item.load().resultSummary,true)

  // save / language 후에도 유지
  assert.equal(await s.configure({action:'save',url:HOOK,alerts:true,mode:'view',language:'ko'}),200)
  assert.equal(item.load().resultSummary,true)
  assert.equal(await s.configure({action:'language',language:'en'}),200)
  assert.equal(item.load().resultSummary,true)

  // 잘못된 형식은 400 및 기존 값 유지
  const before=readFileSync(item.file,'utf8')
  for(const wrong of ['true',1,null,{},[]]){
    assert.equal(await s.configure({action:'notifications',enabled:true,resultSummary:wrong}),400,JSON.stringify(wrong))
  }
  assert.equal(readFileSync(item.file,'utf8'),before)
  assert.equal(s.resultSummary,true)

  // 손상된 파일값은 꺼짐으로 읽음
  for(const bad of ['true',1,null,{},[]]){
    writeFileSync(item.file,JSON.stringify({...item.saved(),resultSummary:bad}))
    assert.equal(item.load().resultSummary,false,JSON.stringify(bad))
  }

  // 삭제하면 꺼짐
  assert.equal(await s.configure({action:'remove'}),200)
  assert.equal(s.resultSummary,false)
  assert.equal(item.load().resultSummary,false)
})

test('서버 /state와 /slack: resultSummary는 로컬에만 노출되고 원격 변경은 403으로 거부한다',async t=>{
  const cwd=mkdtempSync(tmpdir()+'/anthias-summary-srv-')
  const port=await freePort()
  writeFileSync(cwd+'/mock.mjs',`
    import fs from 'node:fs'
    globalThis.fetch=async(url,opts)=>{
      fs.appendFileSync('out',JSON.parse(opts.body).text+'\\n')
      return new Response('ok')
    }
  `)
  writeFileSync(cwd+'/codex','#!/bin/sh\nif [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi\nexit 1\n',{mode:0o700})
  const child=spawn(process.execPath,['--import',cwd+'/mock.mjs',fileURLToPath(new URL('../server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port),LANG:'ko_KR.UTF-8',LC_ALL:'ko_KR.UTF-8'}
  })
  t.after(()=>{child.kill();rmSync(cwd,{recursive:true,force:true})})
  await once(child.stdout,'data')
  async function req(remote,path,body,status,secret){
    const origin='http://127.0.0.1:'+(port+Number(remote))
    const r=await fetch(origin+path,{
      method:body?'POST':'GET',
      headers:{origin,'content-type':'application/json',...(secret?{authorization:'Bearer '+secret}:{})},
      body:body?JSON.stringify(body):undefined
    })
    assert.equal(r.status,status,path)
    return r.json()
  }
  await req(false,'/slack',{action:'save',url:HOOK,alerts:false,mode:'view',language:'ko'},200)
  const localInitial=await req(false,'/state',null,200)
  assert.equal(localInitial.webhooks.resultSummary,false)

  await req(false,'/slack',{action:'notifications',enabled:true,resultSummary:true},200)
  assert.equal((await req(false,'/state',null,200)).webhooks.resultSummary,true)
  await req(false,'/slack',{action:'notifications',enabled:true,resultSummary:'yes'},400)
  assert.equal((await req(false,'/state',null,200)).webhooks.resultSummary,true)

  const remoteState=await req(true,'/state',null,200,localInitial.key)
  assert.equal(remoteState.webhooks,undefined)
  await req(true,'/slack',{action:'notifications',enabled:true,resultSummary:false},403,localInitial.key)
})

function makeState({lang='ko',slack={registered:false,alerts:false,mode:'off',sessions:0},webhooks={kind:'slack',notifyKind:'slack',separate:false,language:lang,resultSummary:false},notifications=false}={}){
  const now=Date.now()
  return {
    remote:false,
    device:null,
    projectId:'p1',
    project:'anthias-app',
    defaultProjectId:'p1',
    projects:[{id:'p1',name:'anthias-app',root:'/Users/test/anthias-app',favorite:true}],
    projectSummary:[{id:'p1',name:'anthias-app',running:0,active:0,attention:0,applied:0,periods:metrics([],now).periods}],
    available:['Claude'],
    order:['Claude'],
    providers:[{name:'Claude',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true}],
    quota:{Claude:{five:80,fiveResetAt:now+3600000,week:70,weekResetAt:now+86400000}},
    reserve:{Claude:0},
    metrics:metrics([],now),
    preferred:{},
    stats:{},
    slack,
    webhooks,
    notifications,
    depth:'standard',
    effort:'auto',
    routingPolicy:{auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
    jobs:[]
  }
}

async function bootApp(t,{lang='ko',stateOptions={}}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const state=makeState({lang,...stateOptions})
  const posts=[]
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,CustomEvent:window.CustomEvent,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    confirm:()=>true,
    fetch:async(url,init={})=>{
      if(init.method==='POST'){
        posts.push({url,body:JSON.parse(init.body)})
        return Response.json({})
      }
      return Response.json(state)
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
  await import(`../public/app.js?result-summary-${++seq}`)
  const el=s=>window.document.querySelector(s)
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  await delay(10)
  return {window,state,posts,el}
}

test('화면: 첫 연결 체크박스는 기본 꺼짐이며 체크하면 notifications 요청에 resultSummary:true를 함께 보내고, 연결 후에는 숨긴다',async t=>{
  // 1) 체크하지 않으면 기존 요청과 동일
  const uiOff=await bootApp(t)
  assert.equal(uiOff.el('#firstResultSummaryBox').hidden,false)
  assert.equal(uiOff.el('#firstResultSummary').checked,false)
  uiOff.el('#hook').value=DISCORD_HOOK
  uiOff.el('#saveSlack').click()
  for(let i=0;i<50&&uiOff.posts.length<2;i++)await delay(10)
  assert.deepEqual(uiOff.posts[1],{url:'/slack',body:{action:'notifications',enabled:true,projectId:'p1',language:'ko'}})

  // 2) 체크하고 저장하면 resultSummary:true 포함
  const uiOn=await bootApp(t)
  uiOn.el('#firstResultSummary').checked=true
  uiOn.el('#hook').value=DISCORD_HOOK
  uiOn.el('#saveSlack').click()
  for(let i=0;i<50&&uiOn.posts.length<2;i++)await delay(10)
  assert.deepEqual(uiOn.posts[1],{url:'/slack',body:{action:'notifications',enabled:true,projectId:'p1',language:'ko',resultSummary:true}})

  // 3) 이미 연결된 뒤에는 첫 연결 체크박스를 숨긴다
  const uiConn=await bootApp(t,{stateOptions:{slack:{registered:true,alerts:false,mode:'off',sessions:0},notifications:true}})
  assert.equal(uiConn.el('#firstResultSummaryBox').hidden,true)
})

test('화면: 작업 채널 알림 사용 바로 아래 결과 요약 스위치는 작업 알림 꺼짐 시 비활성이고 한·영 문구가 일치한다',async t=>{
  const ui=await bootApp(t,{stateOptions:{slack:{registered:true,alerts:false,mode:'off',sessions:0},notifications:false}})
  const jobToggle=ui.el('#slackJobNotify')
  const summaryBox=ui.el('#slackResultSummaryBox')
  const summaryToggle=ui.el('#slackResultSummary')
  assert.equal(jobToggle.parentElement.nextElementSibling,summaryBox)
  assert.equal(summaryToggle.getAttribute('role'),'switch')
  assert.equal(summaryToggle.checked,false)
  assert.equal(summaryToggle.disabled,true)

  // 작업 알림이 켜져 있으면 활성화되고 토글 시 resultSummary 전송
  const uiOn=await bootApp(t,{stateOptions:{slack:{registered:true,alerts:false,mode:'off',sessions:0},notifications:true}})
  const toggleOn=uiOn.el('#slackResultSummary')
  assert.equal(toggleOn.disabled,false)
  toggleOn.checked=true
  toggleOn.dispatchEvent(new uiOn.window.Event('change',{bubbles:true}))
  for(let i=0;i<50&&!uiOn.posts.some(p=>p.body.resultSummary===true);i++)await delay(10)
  assert.deepEqual(uiOn.posts.at(-1),{url:'/slack',body:{action:'notifications',enabled:true,projectId:'p1',language:'ko',resultSummary:true}})
  assert.equal(uiOn.el('#slackResultSummaryBox label span').textContent,'알림에 결과 요약 넣기')
  assert.equal(uiOn.el('#slackResultSummaryHint').textContent,'무엇을 했는지 한두 줄로 보여 줘요. 이 채널을 보는 사람은 모두 읽을 수 있으니 나만 보는 채널에서 켜세요.')

  // 영어 화면 확인
  const uiEn=await bootApp(t,{lang:'en',stateOptions:{slack:{registered:false,alerts:false,mode:'off',sessions:0},notifications:false}})
  assert.equal(uiEn.el('#slackResultSummaryBox label span').textContent,'Include a short result in alerts')
  assert.equal(uiEn.el('#slackResultSummaryHint').textContent,'Shows what was done in a line or two. Everyone who can see the channel can read it, so turn it on only for a channel just for you.')
  assert.doesNotMatch(uiEn.el('#firstResultSummaryBox').textContent,HANGUL)
  assert.doesNotMatch(uiEn.el('#slackResultSummaryBox').textContent,HANGUL)

  for(const ko of [
    '알림에 결과 요약 넣기',
    '무엇을 했는지 한두 줄로 보여 줘요. 이 채널을 보는 사람은 모두 읽을 수 있으니 나만 보는 채널에서 켜세요.',
    '선택 즉시 적용됩니다. 요청 글, 코드, 파일 경로는 보내지 않으며, 결과 요약은 켠 경우에만 한두 줄로 보냅니다.'
  ]){
    const out=translate(ko)
    assert.notEqual(out,ko,ko)
    assert.doesNotMatch(out,HANGUL,`${ko} -> ${out}`)
  }
})
