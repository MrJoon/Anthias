import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {
  mergedIgnoreReserve,
  renderSummary,
  rerunWithoutReservePayload,
  retryJobPayload,
  validationDetailParts,
  validationStatusLine
} from '../public/detail.js'

const HTML=readFileSync('public/index.html','utf8')
let bootSeq=0

function mountDom(t,lang='ko'){
  const {window}=new JSDOM(`<!doctype html><html lang="${lang}"><body><div id="jobs"></div></body></html>`)
  const saved={window:globalThis.window,document:globalThis.document}
  Object.assign(globalThis,{window,document:window.document})
  t.after(()=>{Object.assign(globalThis,saved);window.close()})
  return window.document.querySelector('#jobs')
}

async function bootApp(t,{lang='ko',state,onPost}){
  const {window}=new JSDOM(HTML,{url:state.remote?'https://anthias.example/':'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(state.remote)window.sessionStorage.setItem('anthias.access','r'.repeat(32))
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}

  const requests=[]
  const fetch=async(url,init)=>{
    if(init?.method==='POST'){
      const body=JSON.parse(init.body)
      requests.push({url,body})
      if(onPost)return onPost(url,body)
      if(url==='/request-status')return Response.json({requests:[]})
      return Response.json({id:'new-job-'+(requests.length),status:state.remote&&!state.grant?.direct&&!state.grant?.remaining?'승인 대기':'실행 중'},{status:202})
    }
    return Response.json(state)
  }

  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,fetch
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
  await import('../public/app.js?rerun-validation-ui-'+(++bootSeq))
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  return {window,state,requests,el,all}
}

const codexHeld={name:'Codex',reserve:30,floor:26,remaining:24,window:'week'}
const grokHeld={name:'Grok',reserve:20,floor:18,remaining:15,window:'plan'}

test('ignoreReserve에서 현재 available에 없는 AI를 제거하고 빈 목록이어도 유효한 요청을 만든다',()=>{
  const job={
    id:'j1',prompt:'app.js 값을 고쳐 줘',mode:'Auto',session:'작업',effort:'high',
    ignoreReserve:['Claude','Codex'],
    held:[codexHeld,grokHeld],
    excluded:[
      {name:'Gemini',reason:'reserve',detail:'보존 한도 적용 중'},
      {name:'Claude',reason:'auth',detail:'로그인 확인 필요'}
    ]
  }

  assert.deepEqual(mergedIgnoreReserve(job),['Claude','Codex','Grok','Gemini'])
  assert.deepEqual(mergedIgnoreReserve(job,['Codex','Grok']),['Codex','Grok'])
  assert.deepEqual(mergedIgnoreReserve(job,['Other']),[])
  assert.deepEqual(mergedIgnoreReserve(job,[]),[])

  const partial=rerunWithoutReservePayload({projectId:'p1',available:['Grok']},job)
  assert.deepEqual(partial.ignoreReserve,['Grok'])
  assert.equal(partial.prompt,'app.js 값을 고쳐 줘')
  assert.equal(partial.mode,'Auto')

  const empty=rerunWithoutReservePayload({projectId:'p1',available:['Other']},job)
  assert.equal('ignoreReserve' in empty,false)
  assert.equal(empty.projectId,'p1')
  assert.equal(empty.prompt,'app.js 값을 고쳐 줘')
  assert.equal(empty.mode,'Auto')
  assert.equal(empty.session,'작업')

  const explicitFiltered=retryJobPayload({projectId:'p1',available:['Codex']},job,{ignoreReserve:['Offline','Codex','Codex']})
  assert.deepEqual(explicitFiltered.ignoreReserve,['Codex'])

  const explicitEmpty=retryJobPayload({projectId:'p1',available:['Other']},job,{ignoreReserve:['Offline']})
  assert.equal('ignoreReserve' in explicitEmpty,false)
})

test('보존 무시 재실행 UI는 사용할 수 없는 AI를 빼고, 걸러낸 목록이 비어도 유효한 /jobs 요청을 보낸다',async t=>{
  await t.test('일부 AI가 비활성화되면 현재 available에 있는 AI만 ignoreReserve로 보낸다',async st=>{
    const state={
      remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
      available:['Grok'],order:['Grok'],quota:{},depth:'standard',
      jobs:[{
        id:'j-partial',prompt:'public/app.js를 고쳐 줘',mode:'Auto',session:'기본',status:'완료',date:200,
        ignoreReserve:['Claude'],
        held:[codexHeld,grokHeld],
        steps:[{name:'Grok',role:'개발',status:'완료',text:'완료'}]
      }]
    }
    const {requests,el}=await bootApp(st,{lang:'ko',state})
    await el('#messages .held-rerun').onclick()
    const sent=requests.find(r=>r.url==='/jobs')
    assert(sent)
    assert.deepEqual(sent.body.ignoreReserve,['Grok'])
  })

  await t.test('보존 제외 AI가 모두 available에서 빠졌어도 ignoreReserve 없는 유효한 /jobs 요청을 보낸다',async st=>{
    const state={
      remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
      available:['Gemini'],order:['Gemini'],quota:{},depth:'standard',
      jobs:[{
        id:'j-empty',prompt:'public/detail.js를 고쳐 줘',mode:'Auto',session:'기본',status:'완료',date:200,
        ignoreReserve:['Claude'],
        held:[codexHeld],
        steps:[{name:'Gemini',role:'개발',status:'완료',text:'완료'}]
      }]
    }
    const {requests,el}=await bootApp(st,{lang:'ko',state})
    await el('#jobs .held-rerun').onclick()
    const sent=requests.find(r=>r.url==='/jobs')
    assert(sent)
    assert.equal('ignoreReserve' in sent.body,false)
    assert.equal(sent.body.projectId,'p1')
    assert.equal(sent.body.prompt,'public/detail.js를 고쳐 줘')
    assert.equal(sent.body.mode,'Auto')
  })
})

test('보존 무시 재실행도 미커밋 변경 확인을 거치며 취소하면 전송하지 않고 승인하면 전송한다',async t=>{
  await t.test('로컬: 취소 시 미전송, 승인 시 전송, 세션 다시 묻지 않기 반영',async st=>{
    const state={
      remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
      available:['Codex','Grok'],order:['Grok'],quota:{},depth:'standard',
      sourceDirty:{count:2,files:['public/app.js','public/detail.js']},
      jobs:[{
        id:'j-dirty',prompt:'public/app.js를 수정해 줘',mode:'Auto',session:'기본',status:'완료',date:200,
        held:[codexHeld],
        steps:[{name:'Grok',role:'개발',status:'완료',text:'완료'}]
      }]
    }
    const {requests,el}=await bootApp(st,{lang:'ko',state})
    const jobPosts=()=>requests.filter(r=>r.url==='/jobs')
    const btn=el('#messages .held-rerun')
    const dialog=el('#dirtyConfirm')

    // 1) Cancel blocks submission
    const cancelled=btn.onclick()
    await delay(10)
    assert.equal(dialog.open,true)
    assert.match(el('#dirtyConfirmMessage').textContent,/변경 2개/)
    assert.deepEqual(Array.from(el('#dirtyConfirmFiles').children).map(n=>n.textContent),['public/app.js','public/detail.js'])
    assert.equal(jobPosts().length,0)
    el('#dirtyConfirmCancel').click()
    await cancelled
    assert.equal(dialog.open,false)
    assert.equal(jobPosts().length,0)
    assert.equal(btn.disabled,false)

    // 2) Continue sends /jobs
    const approved=btn.onclick()
    await delay(10)
    assert.equal(dialog.open,true)
    el('#dirtyConfirmContinue').click()
    await approved
    assert.equal(dialog.open,false)
    assert.equal(jobPosts().length,1)
    assert.deepEqual(jobPosts()[0].body.ignoreReserve,['Codex'])

    // 3) Checking session skip avoids asking on the next rerun
    const withSkip=btn.onclick()
    await delay(10)
    assert.equal(dialog.open,true)
    el('#dirtyConfirmSkip').checked=true
    el('#dirtyConfirmContinue').click()
    await withSkip
    assert.equal(jobPosts().length,2)

    await btn.onclick()
    assert.equal(dialog.open,false)
    assert.equal(jobPosts().length,3)
  })

  await t.test('읽기 전용 또는 Discuss 재실행은 일반 전송과 동일하게 미커밋 확인을 묻지 않는다',async st=>{
    const state={
      remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
      available:['Codex','Grok'],order:['Grok'],quota:{},depth:'standard',
      sourceDirty:{count:3,files:['a.js']},
      jobs:[{
        id:'j-discuss',prompt:'구조를 비교해 줘',mode:'Discuss',session:'기본',status:'완료',date:200,
        held:[codexHeld],
        steps:[{name:'Grok',role:'합의',status:'완료',text:'합의'}]
      }]
    }
    const {requests,el}=await bootApp(st,{lang:'ko',state})
    await el('#messages .held-rerun').onclick()
    assert.equal(el('#dirtyConfirm').open,false)
    assert.equal(requests.filter(r=>r.url==='/jobs').length,1)
  })

  await t.test('원격(count만 있는 sourceDirty)에서도 취소 시 미전송, 승인 시 전송한다',async st=>{
    const state={
      remote:true,projectId:'p1',project:'demo',
      device:{id:'d1',name:'member-phone',role:'member',expires:Date.now()+3600000},
      grant:{expires:Date.now()+3600000,remaining:1},
      available:['Codex','Grok'],order:['Grok'],quota:{},
      sourceDirty:{count:4},
      jobs:[{
        id:'rj-dirty',prompt:'public/detail.js 버그를 고쳐 줘',mode:'Auto',session:'기본',status:'완료',date:200,
        held:[codexHeld],
        steps:[{name:'Grok',role:'개발',status:'완료',text:'완료'}]
      }]
    }
    const {requests,el}=await bootApp(st,{lang:'ko',state})
    const jobPosts=()=>requests.filter(r=>r.url==='/jobs')
    const btn=el('#jobs .held-rerun')
    const dialog=el('#dirtyConfirm')

    const cancelRun=btn.onclick()
    await delay(10)
    assert.equal(dialog.open,true)
    assert.equal(el('#dirtyConfirmFileBox').hidden,true)
    el('#dirtyConfirmCancel').click()
    await cancelRun
    assert.equal(jobPosts().length,0)

    const okRun=btn.onclick()
    await delay(10)
    assert.equal(dialog.open,true)
    el('#dirtyConfirmContinue').click()
    await okRun
    assert.equal(jobPosts().length,1)
  })
})

test('로그·summary가 없는 원격 validation을 오류나 undefined 없이 표시하고 로컬 로그는 유지한다',async t=>{
  const card=mountDom(t,'ko')
  const base={id:'v1',date:1,mode:'Auto',status:'검증 실패',prompt:'수정 요청',steps:[{role:'개발',name:'Codex',status:'완료',text:'완료'}]}

  // 1) Unit checks for logless remote validation shapes
  assert.equal(
    validationStatusLine({ok:false,checked:2,syntaxOk:true,tests:{ran:true,skipped:false,ok:false,code:1,timedOut:false,reason:'failed'}}),
    '검증 실패 · 테스트 실패 · 2개 파일'
  )
  assert.equal(
    validationStatusLine({ok:false,checked:1,syntaxOk:true,tests:{ran:true,ok:false,timedOut:true,reason:'timeout'}}),
    '검증 실패 · 테스트 시간 초과 · 1개 파일'
  )
  assert.equal(
    validationStatusLine({ok:false,checked:3,syntaxOk:false,issueCount:2,tests:{ran:false,skipped:true,ok:null,reason:'not_enabled'}}),
    '검증 실패 · 구문 검사 실패 · 3개 파일 · 문제 2건'
  )
  assert.equal(
    validationStatusLine({ok:true,checked:4,syntaxOk:true,tests:{ran:true,ok:true,code:0,reason:'passed'}},{prefix:true}),
    '✓ 검증 통과 · 테스트 통과 · 4개 파일'
  )
  assert.equal(
    validationStatusLine({ok:true,unverified:true,checked:0,syntaxOk:true,tests:{ran:false,skipped:true,ok:null,reason:'not_enabled'}}),
    '미검증 · 테스트 미실행 · 0개 파일'
  )
  assert.equal(validationStatusLine({ok:false}),'검증 실패')
  assert.equal(validationStatusLine({ok:true},{prefix:true}),'✓ 검증 통과')
  assert.equal(validationStatusLine({ok:true,unverified:true},{prefix:true}),'! 미검증')
  assert.deepEqual(validationDetailParts({ok:false,summary:null,checked:Number.NaN,tests:null}),[])
  assert.equal(validationStatusLine({ok:false,summary:null,checked:Number.NaN,tests:null}),'검증 실패')

  // renderSummary with logless failed validation
  renderSummary(card,{...base,validation:{ok:false,checked:2,syntaxOk:true,tests:{ran:true,ok:false,reason:'failed'}}})
  assert.equal(card.querySelector('.detail-alert b').textContent,'검증 실패 · 테스트 실패 · 2개 파일')
  assert(!card.textContent.includes('undefined'))

  // renderSummary preserves local summary + raw test failure log
  card.replaceChildren()
  renderSummary(card,{
    ...base,
    validation:{
      ok:false,checked:2,syntaxOk:true,
      summary:'검증 실패: 프로젝트 테스트(npm test) 실패 (종료 코드 1)\nAssertionError: expected 1 to equal 2',
      tests:{ran:true,ok:false,reason:'failed',output:'AssertionError: expected 1 to equal 2'}
    }
  })
  assert.match(card.querySelector('.detail-alert b').textContent,/AssertionError: expected 1 to equal 2/)

  // 2) End-to-end remote detail rendering without summary or tests.output
  await t.test('원격 상세 화면에서 로그 없는 통과·실패·미검증 결과를 깨짐 없이 렌더링한다',async st=>{
    const remoteState={
      remote:true,projectId:'p1',project:'demo',
      grant:{expires:Date.now()+3600000,direct:true},
      available:['Codex','Grok'],order:['Codex'],quota:{},
      jobs:[
        {
          id:'rv-fail',prompt:'테스트 실패 작업',mode:'Auto',session:'기본',status:'검증 실패',date:400,
          validation:{ok:false,checked:2,syntaxOk:true,tests:{ran:true,skipped:false,ok:false,code:1,timedOut:false,reason:'failed'}},
          steps:[{name:'Codex',role:'개발',status:'완료',text:'수정 완료'}]
        },
        {
          id:'rv-pass',prompt:'테스트 통과 작업',mode:'Auto',session:'기본',status:'완료',date:300,
          validation:{ok:true,checked:3,syntaxOk:true,tests:{ran:true,skipped:false,ok:true,code:0,timedOut:false,reason:'passed'}},
          steps:[{name:'Codex',role:'개발',status:'완료',text:'통과 완료'}]
        },
        {
          id:'rv-unverified',prompt:'미검증 작업',mode:'Auto',session:'기본',status:'완료',date:200,
          validation:{ok:true,unverified:true,checked:0,syntaxOk:true,tests:{ran:false,skipped:true,ok:null,reason:'not_enabled'}},
          steps:[{name:'Codex',role:'개발',status:'완료',text:'문서 수정'}]
        },
        {
          id:'rv-minimal',prompt:'최소 검증 실패 작업',mode:'Auto',session:'기본',status:'검증 실패',date:100,
          validation:{ok:false},
          steps:[{name:'Codex',role:'개발',status:'완료',text:'완료'}]
        }
      ]
    }
    const {all}=await bootApp(st,{lang:'ko',state:remoteState})
    const cards=all('#jobs article')
    assert.equal(cards.length,4)
    assert.equal(cards[0].querySelector('.detail-alert b').textContent,'검증 실패 · 테스트 실패 · 2개 파일')
    assert.equal(cards[1].querySelector('p.validation.ok').textContent,'✓ 검증 통과 · 테스트 통과 · 3개 파일')
    assert.equal(cards[2].querySelector('.detail-alert b').textContent,'미검증 · 테스트 미실행 · 0개 파일')
    assert.equal(cards[2].querySelector('p.validation.warn').textContent,'! 미검증 · 테스트 미실행 · 0개 파일')
    assert.equal(cards[3].querySelector('.detail-alert b').textContent,'검증 실패')
    for(const item of cards){
      assert(!item.textContent.includes('undefined'),`undefined found in card: ${item.textContent}`)
      assert(!item.textContent.includes('NaN'),`NaN found in card: ${item.textContent}`)
    }
  })

  // 3) End-to-end local detail rendering preserves local summary logs
  await t.test('로컬 상세 화면에서는 validation.summary의 로그 표시를 유지한다',async st=>{
    const localState={
      remote:false,projectId:'p1',project:'demo',projects:[],providers:[],preferred:{},stats:{},slack:{},
      available:['Codex'],order:['Codex'],quota:{},depth:'standard',
      jobs:[
        {
          id:'lv-fail',prompt:'로컬 실패',mode:'Auto',session:'기본',status:'검증 실패',date:200,
          validation:{
            ok:false,checked:1,syntaxOk:true,
            summary:'검증 실패: 프로젝트 테스트(npm test) 실패 (종료 코드 1)\nnot ok 1 - local test log',
            tests:{ran:true,ok:false,reason:'failed',output:'not ok 1 - local test log'}
          },
          steps:[{name:'Codex',role:'개발',status:'완료',text:'수정'}]
        },
        {
          id:'lv-pass',prompt:'로컬 통과',mode:'Auto',session:'기본',status:'완료',date:100,
          validation:{
            ok:true,checked:2,syntaxOk:true,
            summary:'검증 통과: 총 2개 파일의 구문 검사 및 git diff --check를 통과했습니다. 프로젝트 테스트(npm test)를 통과했습니다.'
          },
          steps:[{name:'Codex',role:'개발',status:'완료',text:'완료'}]
        }
      ]
    }
    const {all}=await bootApp(st,{lang:'ko',state:localState})
    const cards=all('#jobs article')
    assert.equal(cards.length,2)
    assert.match(cards[0].querySelector('.detail-alert b').textContent,/not ok 1 - local test log/)
    assert.match(cards[1].querySelector('p.validation.ok').textContent,/총 2개 파일의 구문 검사/)
  })
})
