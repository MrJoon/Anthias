import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {SERVER_STOPPED,failureGuidance,failureInfo} from '../server/jobs/failure-guidance.js'
import {
  GUIDANCE_ACTIONS,
  GUIDANCE_LABELS,
  alternativeAgent,
  connectionCheckTarget,
  normalizeGuidance,
  renderFailureGuidance,
  renderSummary
} from '../public/detail.js'
import {translate} from '../public/language.js'

const HTML=readFileSync('public/index.html','utf8')
const CSS=readFileSync('public/conversation.css','utf8')
let bootSeq=0

async function bootApp(t,{lang='ko',state,onRequest,confirmFn=()=>true,promptFn=()=>''}){
  const {window}=new JSDOM(HTML,{url:state.remote?'https://anthias.example/':'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(state.remote)window.sessionStorage.setItem('anthias.access','r'.repeat(32))
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  window.confirm=confirmFn
  window.prompt=promptFn

  const requests=[]
  const fetch=async(url,init={})=>{
    const method=(init.method||'GET').toUpperCase()
    const body=typeof init.body==='string'?JSON.parse(init.body):undefined
    const entry={url,method,body,headers:init.headers||{}}
    requests.push(entry)
    if(onRequest){
      const custom=await onRequest(entry)
      if(custom!==undefined)return custom
    }
    if(method==='POST'){
      if(url==='/jobs')return Response.json({id:'new-job',status:'실행 중'},{status:202})
      if(url==='/control')return Response.json({ok:true},{status:202})
      return Response.json({ok:true},{status:200})
    }
    return Response.json(state)
  }

  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,fetch,
    confirm:confirmFn,prompt:promptFn
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,v] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v})
  t.after(async()=>{
    const err=window.document.querySelector('#error')
    if(err?.textContent)err.click()
    await delay(10)
    for(const [k,d] of old){
      if(d)Object.defineProperty(globalThis,k,d)
      else delete globalThis[k]
    }
    window.close()
  })

  const el=s=>window.document.querySelector(s)
  const all=s=>Array.from(window.document.querySelectorAll(s))
  await import('../public/app.js?failure-guidance-ui-'+(++bootSeq))
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  return {window,state,requests,el,all}
}

function baseState(jobs,extra={}){
  return {
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},
    available:['Codex','Grok'],order:['Grok','Codex'],quota:{},depth:'standard',
    providers:[
      {name:'Codex',installed:true,enabled:true,ready:false,status:'확인 필요',canTest:true},
      {name:'Grok',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true}
    ],
    jobs,
    ...extra
  }
}

test('상태별(실패·중단·시간 종료·예산 도달·한도 도달) 표시와 guidance 없는 작업의 기존 화면 유지를 확인한다',async t=>{
  const jobs=[
    {
      id:'j-fail',prompt:'실패 작업',mode:'Codex',session:'기본',status:'실패',date:500,started:10,
      baseCommit:'a'.repeat(40),dir:'/w/1',steps:[{name:'Codex',role:'개발',status:'실패',started:20}],
      guidance:{reason:'Codex 최종 응답 누락 또는 형식 오류',actions:['retry','continue','switch-agent']}
    },
    {
      id:'j-stop',prompt:'중단 작업',mode:'Codex',session:'기본',status:'중단',date:400,started:10,
      baseCommit:'a'.repeat(40),dir:'/w/2',note:'디스크 공간이 부족합니다.',
      failure:{reason:'디스크 공간이 부족합니다.',at:30},steps:[],
      guidance:{reason:'디스크 공간이 부족합니다.',actions:['retry','switch-agent']}
    },
    {
      id:'j-time',prompt:'시간 종료 작업',mode:'Auto',session:'기본',status:'시간 종료',date:300,started:10,
      baseCommit:'a'.repeat(40),dir:'/w/3',steps:[{name:'Codex',role:'개발',status:'중단',started:20}],
      guidance:{reason:'설정한 종료 시각이 지나 작업을 멈췄습니다.',actions:['retry','continue']}
    },
    {
      id:'j-budget',prompt:'예산 도달 작업',mode:'Review',session:'기본',status:'예산 도달',date:200,started:10,
      tokens:1000,baseCommit:'a'.repeat(40),dir:'/w/4',
      steps:[{name:'Codex',role:'개발',status:'완료',started:20,text:'부분 결과'}],
      guidance:{reason:'설정한 토큰 또는 비용 예산에 도달했습니다.',actions:['retry','raise-budget','switch-agent']}
    },
    {
      id:'j-limit',prompt:'한도 도달 작업',mode:'Codex',session:'기본',status:'한도 도달',date:150,started:10,
      baseCommit:'a'.repeat(40),dir:'/w/5',steps:[{name:'Codex',role:'개발',status:'한도 도달',started:20}],
      guidance:{reason:'Codex 사용 한도 도달',actions:['retry','continue','switch-agent','check-connection']}
    },
    {
      id:'j-legacy',prompt:'기존 중단 작업',mode:'Codex',session:'기본',status:'중단',date:100,started:10,
      baseCommit:'a'.repeat(40),dir:'/w/6',note:'기존 메모',steps:[]
    },
    {
      id:'j-ok',prompt:'완료 작업',mode:'Codex',session:'기본',status:'완료',date:50,started:10,
      baseCommit:'a'.repeat(40),dir:'/w/7',guidance:null,
      steps:[{name:'Codex',role:'개발',status:'완료',started:20,text:'완료 답변'}]
    }
  ]

  const {all}=await bootApp(t,{lang:'ko',state:baseState(jobs)})
  const cards=all('#jobs article')
  const exchanges=all('#messages .exchange')
  assert.equal(cards.length,jobs.length)
  assert.equal(exchanges.length,jobs.length)

  // Chat renders oldest-first, detail renders jobs order (newest-first).
  const expected=[
    {index:0,chatIndex:6,reason:'Codex 최종 응답 누락 또는 형식 오류',actions:['retry','continue','switch-agent'],warn:false},
    {index:1,chatIndex:5,reason:'디스크 공간이 부족합니다.',actions:['retry','switch-agent'],warn:false},
    {index:2,chatIndex:4,reason:'설정한 종료 시각이 지나 작업을 멈췄습니다.',actions:['retry','continue'],warn:false},
    {index:3,chatIndex:3,reason:'설정한 토큰 또는 비용 예산에 도달했습니다.',actions:['retry','raise-budget','switch-agent'],warn:true},
    {index:4,chatIndex:2,reason:'Codex 사용 한도 도달',actions:['retry','continue','switch-agent','check-connection'],warn:true}
  ]

  for(const item of expected){
    const detailBox=cards[item.index].querySelector('.failure-guidance')
    const chatBox=exchanges[item.chatIndex].querySelector('.failure-guidance')
    assert(detailBox,`detail guidance missing for #${item.index}`)
    assert(chatBox,`chat guidance missing for #${item.index}`)
    assert.equal(detailBox.classList.contains('is-warn'),item.warn)
    assert.equal(chatBox.classList.contains('is-warn'),item.warn)
    assert.equal(detailBox.querySelector('.guidance-text').textContent,item.reason)
    assert.equal(chatBox.querySelector('.guidance-text').textContent,item.reason)
    assert.deepEqual(
      Array.from(detailBox.querySelectorAll('.guidance-action')).map(b=>b.dataset.action),
      item.actions
    )
    assert.deepEqual(
      Array.from(chatBox.querySelectorAll('.guidance-action')).map(b=>b.dataset.action),
      item.actions
    )
    // No duplicate '이어서 작업' button in detail controls when guidance is shown.
    const toolButtons=Array.from(cards[item.index].querySelectorAll('.detail-actions button')).map(b=>b.textContent)
    assert(!toolButtons.includes('이어서 작업'),`duplicate resume button on #${item.index}`)
  }

  // Duplicate note === guidance.reason is not repeated in detail alert or chat prose.
  assert.equal(cards[1].querySelector('.detail-alert'),null)
  assert.equal(exchanges[5].querySelector('.prose').hidden,true)
  // Partial answer text is still preserved in chat for budget-reached job.
  assert.equal(exchanges[3].querySelector('.prose').hidden,false)
  assert.match(exchanges[3].querySelector('.prose').textContent,/부분 결과/)

  // Legacy job without guidance keeps existing detail alert, chat note, and '이어서 작업' button.
  assert.equal(cards[5].querySelector('.failure-guidance'),null)
  assert.equal(exchanges[1].querySelector('.failure-guidance'),null)
  assert.equal(cards[5].querySelector('.detail-alert p').textContent,'기존 메모')
  assert.equal(exchanges[1].querySelector('.prose').textContent,'기존 메모')
  assert(Array.from(cards[5].querySelectorAll('.detail-top button')).some(b=>b.textContent==='이어서 작업'))

  // Completed job has no failure guidance.
  assert.equal(cards[6].querySelector('.failure-guidance'),null)
  assert.equal(exchanges[0].querySelector('.failure-guidance'),null)
})

test('불가능한 행동과 알 수 없는 행동은 표시하지 않으며 actions가 비어 있으면 원인만 표시한다',async t=>{
  // Read-only remote viewer receives guidance with actions: []
  const remoteState=baseState([
    {
      id:'j-ro',prompt:'원격 실패 작업',mode:'Codex',session:'기본',status:'실패',date:200,started:10,
      steps:[{name:'Codex',role:'개발',status:'실패',started:20}],
      guidance:{reason:'Codex CLI 실행 실패',actions:['unknown-action']}
    }
  ],{remote:true,grant:null})
  const {el}=await bootApp(t,{lang:'ko',state:remoteState})

  const chatBox=el('#messages .failure-guidance')
  const detailBox=el('#jobs .failure-guidance')
  assert(chatBox&&detailBox)
  assert.equal(chatBox.querySelector('.guidance-text').textContent,'Codex CLI 실행 실패')
  assert.equal(detailBox.querySelector('.guidance-text').textContent,'Codex CLI 실행 실패')
  assert.equal(chatBox.querySelector('.guidance-next'),null)
  assert.equal(detailBox.querySelector('.guidance-next'),null)
  assert.equal(chatBox.querySelectorAll('button').length,0)
  assert.equal(detailBox.querySelectorAll('button').length,0)

  // Normalized order ignores unknown actions and deduplicates.
  const norm=normalizeGuidance({
    status:'중단',
    guidance:{reason:'이유',actions:['check-connection','bogus','retry','retry']}
  })
  assert.deepEqual(norm,{reason:'이유',actions:['retry','check-connection']})
  assert.equal(normalizeGuidance({status:'완료',guidance:{reason:'무시',actions:['retry']}}),null)
  assert.equal(normalizeGuidance({status:'실패',synced:true,guidance:{reason:'무시',actions:['retry']}}),null)
  assert.equal(normalizeGuidance({status:'실패'}),null)
})

test('5개 행동 버튼이 기존 다시 실행·이어하기·예산 변경·AI 선택·연결 검사 기능과 정확히 연결된다',async t=>{
  const confirms=[]
  const prompts=[]
  let confirmReply=true
  let promptReply='추가 지시'
  const jobs=[
    {
      id:'j-retry',prompt:'app.js를 수정해 줘',mode:'Codex',session:'작업',status:'실패',date:500,started:10,
      effort:'high',depth:'thorough',tokens:5000,usd:0.5,recover:true,repair:true,strategy:'quality',floor:15,
      baseCommit:'a'.repeat(40),dir:'/w/1',
      steps:[{name:'Codex',role:'개발',status:'실패',started:20}],
      guidance:{reason:'Codex CLI 실행 실패',actions:['retry','continue','switch-agent','check-connection']}
    },
    {
      id:'j-budget',prompt:'리팩터링해 줘',mode:'Review',session:'작업',status:'예산 도달',date:400,started:10,
      tokens:1000,baseCommit:'a'.repeat(40),dir:'/w/2',
      steps:[{name:'Codex',role:'개발',status:'완료',started:20,usage:{input:700,output:500}}],
      guidance:{reason:'설정한 토큰 또는 비용 예산에 도달했습니다.',actions:['raise-budget']}
    },
    {
      id:'j-nobody',prompt:'아무 CLI 없음',mode:'Auto',session:'작업',status:'중단',date:300,started:10,
      note:'사용 가능한 CLI를 확인하세요.',steps:[],
      guidance:{reason:'사용 가능한 CLI를 확인하세요.',actions:['check-connection']}
    }
  ]

  const {window,requests,el,all}=await bootApp(t,{
    lang:'ko',
    state:baseState(jobs,{mainChat:{name:'Codex',model:'',effort:'auto'}}),
    confirmFn:msg=>{confirms.push(msg);return confirmReply},
    promptFn:(msg,def)=>{prompts.push([msg,def]);return promptReply}
  })

  const cards=all('#jobs article')

  // 1) retry -> POST /jobs using existing retryJobPayload
  await cards[0].querySelector('[data-action="retry"]').onclick()
  const retryReq=requests.find(r=>r.url==='/jobs')
  assert(retryReq)
  assert.equal(retryReq.body.projectId,'p1')
  assert.equal(retryReq.body.prompt,'app.js를 수정해 줘')
  assert.equal(retryReq.body.mode,'Codex')
  assert.equal(retryReq.body.session,'작업')
  assert.equal(retryReq.body.effort,'high')
  assert.equal(retryReq.body.tokens,5000)
  assert.equal(retryReq.body.usd,0.5)
  assert.equal(retryReq.body.recover,true)
  assert.equal(retryReq.body.repair,true)
  assert.equal(retryReq.body.strategy,'quality')
  assert.equal(retryReq.body.floor,15)

  // 2) continue -> existing resume flow (prompt -> POST /control action:resume)
  prompts.length=0
  promptReply='마저 진행해 줘'
  await cards[0].querySelector('[data-action="continue"]').onclick()
  assert.equal(prompts.length,1)
  const resumeReq=requests.find(r=>r.url==='/control'&&r.body.id==='j-retry')
  assert.deepEqual(resumeReq?.body,{id:'j-retry',action:'resume',prompt:'마저 진행해 줘'})

  // Cancelling prompt sends nothing
  const beforeCancel=requests.length
  promptReply=null
  await cards[0].querySelector('[data-action="continue"]').onclick()
  assert.equal(requests.length,beforeCancel)

  // 3) raise-budget -> existing budget confirm + prompt -> POST /control action:resume
  confirms.length=0
  prompts.length=0
  confirmReply=false
  promptReply=''
  await cards[1].querySelector('[data-action="raise-budget"]').onclick()
  assert.equal(confirms.length,1)
  assert.match(confirms[0],/예산을 새로 배정/)
  assert.equal(prompts.length,0,'예산 확인을 취소하면 재개하지 않는다')

  confirmReply=true
  await cards[1].querySelector('[data-action="raise-budget"]').onclick()
  const budgetResume=requests.find(r=>r.url==='/control'&&r.body.id==='j-budget')
  assert.deepEqual(budgetResume?.body,{id:'j-budget',action:'resume',prompt:''})

  // 4) switch-agent -> switches from detail to chat work mode, pre-fills prompt, selects alternative AI, opens #quickOptions & focuses #mode
  window.dispatchEvent(new window.CustomEvent('anthias:detail',{detail:'j-retry'}))
  assert.equal(el('#detailPage').hidden,false)
  assert.equal(el('#chatPage').hidden,true)
  await cards[0].querySelector('[data-action="switch-agent"]').onclick()
  assert.equal(el('#chatPage').hidden,false)
  assert.equal(el('#detailPage').hidden,true)
  assert.equal(el('#dock').classList.contains('talking'),false)
  assert.equal(el('#compose textarea').value,'app.js를 수정해 줘')
  assert.equal(el('#mode').value,'Grok')
  assert.equal(el('#quickOptions').hidden,false)
  assert.equal(window.document.activeElement,el('#mode'))

  // 5a) check-connection (specific failed testable provider) -> existing confirm + POST /providers {action:'test', name}
  confirms.length=0
  confirmReply=false
  await cards[0].querySelector('[data-action="check-connection"]').onclick()
  assert.equal(confirms.length,1)
  assert.match(confirms[0],/Codex에 짧은 확인 요청/)
  assert.equal(requests.filter(r=>r.url==='/providers').length,0)

  confirmReply=true
  await cards[0].querySelector('[data-action="check-connection"]').onclick()
  const testReq=requests.find(r=>r.url==='/providers')
  assert.deepEqual(testReq?.body,{action:'test',name:'Codex'})

  // 5b) check-connection (ambiguous multiple testable providers) -> opens Settings -> #providers
  await delay(20)
  assert.equal(connectionCheckTarget(baseState(jobs),jobs[2]),'')
  await all('#jobs article')[2].querySelector('[data-action="check-connection"]').onclick()
  assert.equal(el('#prefsPage').hidden,false)
  assert.equal(el('#providers').hidden,false)
  // Codex needs a connection, so its button in the list comes first
  assert(document.activeElement.matches('#connections [data-provider=Codex] .ai-connect-btn'))
  // With nothing to connect, the tests under 더 보기 open instead
  for(const button of all('#connections .ai-connect-btn'))button.hidden=button.disabled=true
  for(const button of all('#connections .ai-connect-guide button'))button.disabled=true
  await all('#jobs article')[2].querySelector('[data-action="check-connection"]').onclick()
  assert.equal(el('#aiMore').open,true)
  assert(el('#connectionTests').contains(document.activeElement))
})

test('원인은 HTML로 해석되지 않게 안전하게 이스케이프되고 failure.reason 폴백 및 반응형 CSS를 갖춘다',t=>{
  const {window}=new JSDOM('<!doctype html><html lang="ko"><body><div id="root"></div></body></html>')
  const saved={window:globalThis.window,document:globalThis.document}
  Object.assign(globalThis,{window,document:window.document})
  t.after(()=>{Object.assign(globalThis,saved);window.close()})

  const root=document.querySelector('#root')
  const unsafe='<img src=x onerror=alert(1)><script>alert(2)</script><b>위험</b>'
  renderFailureGuidance(root,{
    id:'xss',status:'중단',prompt:'요청',steps:[],
    guidance:{reason:unsafe,actions:['retry']}
  })
  assert.equal(root.querySelector('img'),null)
  assert.equal(root.querySelector('script'),null)
  assert.equal(root.querySelector('b'),null)
  assert.equal(root.querySelector('.guidance-text').textContent,unsafe)

  // Fallback to job.failure.reason when guidance.reason is empty
  root.replaceChildren()
  renderFailureGuidance(root,{
    id:'fb',status:'중단',prompt:'요청',steps:[],
    failure:{reason:'<b>폴백 원인</b>',at:1},
    guidance:{reason:'',actions:[]}
  })
  assert.equal(root.querySelector('b'),null)
  assert.equal(root.querySelector('.guidance-text').textContent,'<b>폴백 원인</b>')
  assert.equal(root.querySelector('.guidance-next'),null)

  // Helper checks
  assert.equal(alternativeAgent({available:['Codex','Claude','Grok'],order:['Claude','Codex']},
    {mode:'Auto',status:'실패',started:10,steps:[{name:'Codex',role:'개발',status:'실패',started:20}]}),'Claude')
  assert.equal(connectionCheckTarget({providers:[{name:'Codex',canTest:true},{name:'Grok',canTest:true}]},
    {mode:'Codex',status:'한도 도달',started:10,steps:[{name:'Codex',role:'개발',status:'한도 도달',started:20}]}),'Codex')

  // Narrow-screen & keyboard accessibility styles exist in conversation.css
  assert.match(CSS,/\.failure-guidance\{[^}]*overflow-wrap:anywhere/)
  assert.match(CSS,/\.guidance-actions\{[^}]*flex-wrap:wrap/)
  assert.match(CSS,/\.guidance-action:focus-visible/)
  assert.match(CSS,/@media\(max-width:760px\)\{\n(?: {2}[^\n]*\n)*? {2}[^{\n]*\.guidance-action\{[^}]*min-height:44px/)

  // renderSummary still renders detail-alert when job.note differs from guidance.reason
  root.replaceChildren()
  renderSummary(root,{
    id:'diff-note',date:1,mode:'Auto',status:'중단',prompt:'요청',steps:[],
    note:'자동 전환 불가 · 보존 한도 적용 중 (Codex 30%(지금 기준 26%))',
    guidance:{reason:'Codex 사용 한도 도달',actions:['retry']}
  })
  assert.equal(root.querySelector('.detail-alert p').textContent,'자동 전환 불가 · 보존 한도 적용 중 (Codex 30%(지금 기준 26%))')
})

test('새 UI 문구와 서버가 만드는 모든 고정 원인 문구에 영어 번역 누락이 없고 영어 화면에 한글이 남지 않는다',async t=>{
  // 1) All new UI labels & dialogs
  const uiStrings=[
    '원인','할 수 있는 일','원인 및 할 수 있는 일',
    ...GUIDANCE_ACTIONS.map(id=>GUIDANCE_LABELS[id]),
    '재개하면 설정한 예산을 새로 배정합니다. 계속할까요?',
    '같은 작업 폴더에서 이어갑니다. 추가 지시가 없으면 그대로 확인하세요.',
    'Codex에 짧은 확인 요청 1건을 보냅니다. 사용량이 차감될 수 있습니다. 계속할까요?'
  ]
  for(const text of uiStrings){
    const translated=translate(text)
    assert.notEqual(translated,text,`missing translation for UI string: ${text}`)
    assert.doesNotMatch(translated,/[가-힣]/,`Hangul left in UI translation: ${text} -> ${translated}`)
  }

  // 2) Every fixed reason produced by failure-guidance.js
  const serverReasons=new Set([
    SERVER_STOPPED,
    failureInfo(Object.assign(Error('x'),{code:'ENOSPC'})).reason,
    failureInfo(Object.assign(Error('x'),{code:'EACCES'})).reason,
    failureInfo(Object.assign(Error('x'),{code:'ETIMEDOUT'})).reason,
    failureInfo(Object.assign(Error('x'),{code:'ENOENT',syscall:'spawnSync git'})).reason,
    failureInfo(Object.assign(Error('x'),{code:'ENOENT',syscall:'open'})).reason,
    failureInfo(Error('Command failed: git status')).reason,
    failureInfo(Error('unknown english error')).reason,
    '사용 가능한 AI가 없습니다. 로그인이나 사용량을 확인하세요.',
    '실행 가능한 도구가 없습니다.',
    '사용 가능한 CLI를 확인하세요.',
    '최소 잔여량을 충족하는 AI가 없거나 한도 미확인입니다.',
    '업로드 폴더가 비어 있거나 안전하게 복사할 수 없습니다.',
    '첨부 파일을 작업 폴더에 복사할 수 없습니다. 파일을 다시 첨부하세요.',
    '선택한 시안을 다시 확인하세요.',
    '앞 작업의 변경을 가져오지 못했습니다.',
    // Errors thrown while a work copy is prepared or merged reach the screen through failureInfo.
    failureInfo(Error('작업 폴더의 Git 설정이 안전하지 않습니다.')).reason,
    failureInfo(Error('작업 폴더의 Git 설정을 확인할 수 없습니다.')).reason,
    failureInfo(Error('작업 폴더의 Git 설정에 실행 항목이 있어 중단했습니다.')).reason,
    failureInfo(Error('작업 폴더 없음')).reason,
    failureInfo(Error('순환 의존성이 감지되었습니다.')).reason,
    failureInfo(Error('유효하지 않은 기준 커밋입니다.')).reason
  ])
  for(const status of ['시간 종료','예산 도달','검증 실패','인증 필요','한도 도달','실패','중단']){
    serverReasons.add(failureGuidance({id:'s',mode:'Auto',prompt:'p',status,steps:[]}).reason)
  }
  const stepReasons=[
    '사용 한도 도달','인증 필요','응답 시간 초과','CLI 실행 실패',
    '최종 응답 누락 또는 형식 오류','보존 한도 도달 또는 잔여량 미확인',
    '오늘 미측정 AI 호출 상한 도달','배정 권한이 없습니다.','파일 쓰기 권한 거부'
  ]
  for(const r of stepReasons){
    serverReasons.add(failureGuidance({
      id:'st',mode:'Codex',prompt:'p',status:'실패',started:10,
      steps:[{name:'Codex',role:'개발',status:'실패',started:20,reason:r}]
    }).reason)
  }
  for(const reason of serverReasons){
    const translated=translate(reason)
    assert.notEqual(translated,reason,`missing translation for server reason: ${reason}`)
    assert.doesNotMatch(translated,/[가-힣]/,`Hangul left in reason translation: ${reason} -> ${translated}`)
  }

  // 3) End-to-end English UI render check in both chat and detail
  const state=baseState([
    {
      id:'j-en',prompt:'Fix app.js',mode:'Codex',session:'기본',status:'한도 도달',date:200,started:10,
      baseCommit:'a'.repeat(40),dir:'/w/en',
      steps:[{name:'Codex',role:'개발',status:'한도 도달',started:20,reason:'사용 한도 도달'}],
      guidance:{reason:'Codex 사용 한도 도달',actions:['retry','continue','switch-agent','check-connection']}
    },
    {
      id:'j-en-budget',prompt:'Refactor module',mode:'Review',session:'기본',status:'예산 도달',date:100,started:10,
      tokens:1000,baseCommit:'a'.repeat(40),dir:'/w/en2',steps:[],
      guidance:{reason:'설정한 토큰 또는 비용 예산에 도달했습니다.',actions:['retry','raise-budget']}
    }
  ])
  const {all}=await bootApp(t,{lang:'en',state})
  for(const box of [...all('#messages .failure-guidance'),...all('#jobs .failure-guidance')]){
    assert.doesNotMatch(box.textContent,/[가-힣]/,`Hangul found in English UI: ${box.textContent}`)
    assert.doesNotMatch(box.getAttribute('aria-label')||'',/[가-힣]/)
  }
  assert.equal(all('#jobs .failure-guidance')[0].querySelector('.guidance-text').textContent,'Codex usage limit reached')
  assert.deepEqual(
    Array.from(all('#jobs .failure-guidance')[0].querySelectorAll('.guidance-action')).map(b=>b.textContent),
    ['Retry','Continue','Try another AI','Test connection']
  )
  assert.equal(all('#jobs .failure-guidance')[1].querySelector('.guidance-text').textContent,'The job reached its token or cost budget.')
  assert.deepEqual(
    Array.from(all('#jobs .failure-guidance')[1].querySelectorAll('.guidance-action')).map(b=>b.textContent),
    ['Retry','Continue with new budget']
  )
})

test('단독 의견으로 끝난 논의의 note를 채팅과 작업 상세에 글자 그대로 보여 주고 영어 화면에서는 번역한다',async t=>{
  const note='의견이 Claude 1개만 모여 단독 의견입니다. 빠진 AI: Codex(보존 한도), Grok(한도 도달)'
  const text={
    ko:['검토 필요',note],
    en:['Needs review','Only Claude gave an opinion, so this is a single opinion. Missing AIs: Codex (quota reserve), Grok (limit reached)']
  }
  const discussion=(id,note)=>({id,prompt:'구조 논의',mode:'Discuss',session:'기본',status:'검토 필요',date:500,note,
    steps:[{name:'Claude',role:'의견',status:'완료',text:'단독 분석'}]})
  for(const [lang,[status,message]] of Object.entries(text))await t.test(lang,async t=>{
    const {window,el,all}=await bootApp(t,{lang,state:baseState([discussion('d-solo',note),discussion('d-html','<img src=x> 안내')])})
    await delay(10)
    const replies=all('#messages .reply')
    const reply=replies.find(r=>r.textContent.includes(message))
    assert(reply,el('#messages').textContent)
    assert.equal(reply.querySelector('.phase').textContent,status)
    assert.equal(all('#messages .reply > p.footnote').filter(p=>p.textContent===message).length,1)
    assert(replies.some(r=>r.textContent.includes('<img src=x>')))
    assert.equal(el('#messages img'),null)

    const card=window.document.createElement('div')
    renderSummary(card,discussion('d-solo',note))
    assert.equal(card.querySelector('.detail-status').textContent,status)
    assert.equal(card.querySelector('.detail-alert p').textContent,message)
    renderSummary(card,discussion('d-html','<img src=x> 안내'))
    assert.equal(card.querySelector('img'),null)
  })
})
