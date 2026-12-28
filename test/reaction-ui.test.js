import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {
  REACTION_KIND_LABELS,
  REACTION_ORDER,
  canCorrectReaction,
  reactionGivenLine,
  reactionReceivedLine,
  reactionSummaryText,
  renderReaction
} from '../public/detail.js'
import {translate} from '../public/language.js'

const HTML=readFileSync('public/index.html','utf8')
const CSS=readFileSync('public/conversation.css','utf8')
let bootSeq=0

function dom(t,lang='ko'){
  const {window}=new JSDOM(`<!doctype html><html lang="${lang}"><body><div id="jobs"></div></body></html>`)
  const saved={window:globalThis.window,document:globalThis.document}
  Object.assign(globalThis,{window,document:window.document})
  t.after(()=>{Object.assign(globalThis,saved);window.close()})
  return window.document.querySelector('#jobs')
}

async function bootApp(t,{lang='ko',state,onRequest}){
  const {window}=new JSDOM(HTML,{url:state.remote?'https://anthias.example/':'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(state.remote||state.device)window.sessionStorage.setItem('anthias.access','r'.repeat(32))
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}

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
    if(method==='POST')return Response.json({},{status:200})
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
  await import('../public/app.js?reaction-ui-'+(++bootSeq))
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  return {window,state,requests,el,all}
}

function baseState(jobs,extra={}){
  return {
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},
    available:['Codex','Grok'],order:['Codex','Grok'],quota:{},depth:'standard',
    providers:[
      {name:'Codex',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true},
      {name:'Grok',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true}
    ],
    jobs,
    ...extra
  }
}

const devJob=(id,prompt,extra={})=>({
  id,prompt,mode:'Codex',session:'기본',status:'완료',date:100,started:10,finished:20,
  steps:[{name:'Codex',role:'개발',status:'완료',text:'완료'}],
  ...extra
})

test('낸 반응·받은 반응의 표시/숨김 조건과 AI·사용자 출처 문구를 정확히 렌더링한다',t=>{
  const card=dom(t)
  const target=devJob('t1','로그인 버튼 버그 수정')
  const follower=devJob('f1','아까 버튼이 여전히 안 눌려',{
    date:200,
    reaction:{target:'t1',kind:'negative',source:'ai'}
  })
  const jobs=[follower,target]

  // 1) 반응을 낸 작업: 조용한 한 줄 + [만족][불만][무관] 버튼 + 선택 상태 + 접근성 이름
  const givenBox=renderReaction(card,follower,jobs,{canCorrect:true})
  assert(givenBox)
  const givenRow=givenBox.querySelector('.detail-reaction.is-given')
  assert(givenRow)
  assert.equal(givenBox.querySelector('.detail-reaction.is-received'),null)
  assert.equal(
    givenRow.querySelector('.detail-reaction-text').textContent,
    '직전 작업(로그인 버튼 버그 수정)에 대한 반응: 불만 · AI 판정'
  )
  const group=givenRow.querySelector('.detail-reaction-actions')
  assert.equal(group.getAttribute('role'),'group')
  assert.equal(group.getAttribute('aria-label'),'반응 정정')
  const btns=Array.from(group.querySelectorAll('.detail-reaction-btn'))
  assert.deepEqual(btns.map(b=>b.textContent),['만족','불만','무관'])
  assert.deepEqual(btns.map(b=>b.dataset.kind),['positive','negative','none'])
  assert.deepEqual(btns.map(b=>b.getAttribute('aria-pressed')),['false','true','false'])
  assert.deepEqual(
    btns.map(b=>b.getAttribute('aria-label')),
    ['반응을 만족으로 정정','반응을 불만으로 정정','반응을 무관으로 정정']
  )

  // 2) 반응 대상 작업: 이후 반응 한 줄만 표시, 정정 버튼 없음
  card.replaceChildren()
  const recvBox=renderReaction(card,target,jobs,{canCorrect:true})
  assert(recvBox)
  assert.equal(recvBox.querySelector('.detail-reaction.is-given'),null)
  const recvRow=recvBox.querySelector('.detail-reaction.is-received')
  assert(recvRow)
  assert.equal(
    recvRow.querySelector('.detail-reaction-text').textContent,
    '이 결과에 대한 이후 반응: 불만(AI 판정)'
  )
  assert.equal(recvRow.querySelectorAll('button').length,0)

  // 3) 사용자 정정 후에는 두 줄 모두 출처 문구가 '사용자 정정'으로 바뀐다
  const userFollower={...follower,reaction:{target:'t1',kind:'positive',source:'user'}}
  card.replaceChildren()
  renderReaction(card,userFollower,[userFollower,target],{canCorrect:true})
  assert.equal(
    card.querySelector('.is-given .detail-reaction-text').textContent,
    '직전 작업(로그인 버튼 버그 수정)에 대한 반응: 만족 · 사용자 정정'
  )
  assert.deepEqual(
    Array.from(card.querySelectorAll('.detail-reaction-btn')).map(b=>b.getAttribute('aria-pressed')),
    ['true','false','false']
  )
  card.replaceChildren()
  renderReaction(card,target,[userFollower,target],{canCorrect:true})
  assert.equal(
    card.querySelector('.is-received .detail-reaction-text').textContent,
    '이 결과에 대한 이후 반응: 만족(사용자 정정)'
  )
  assert.equal(card.querySelectorAll('button').length,0)

  // 4) keyword 출처는 AI 판정으로 표시하고, 하나의 작업이 낸 반응과 받은 반응을 동시에 표시할 수 있다
  const first=devJob('j0','캐시 로직 수정')
  const middle=devJob('j1','검색 기능 추가',{date:150,reaction:{target:'j0',kind:'none',source:'keyword'}})
  const last=devJob('j2','검색이 잘 동작해',{date:250,reaction:{target:'j1',kind:'positive',source:'ai'}})
  card.replaceChildren()
  renderReaction(card,middle,[last,middle,first],{canCorrect:true})
  assert.equal(
    card.querySelector('.is-given .detail-reaction-text').textContent,
    '직전 작업(캐시 로직 수정)에 대한 반응: 무관 · AI 판정'
  )
  assert.equal(card.querySelectorAll('.is-given .detail-reaction-btn').length,3)
  assert.equal(
    card.querySelector('.is-received .detail-reaction-text').textContent,
    '이 결과에 대한 이후 반응: 만족(AI 판정)'
  )
  assert.equal(card.querySelectorAll('.is-received button').length,0)

  // 5) 반응 없음·판정 전·대상 없음·제외 상태(거절/취소/동기화/충돌 해결)에서는 아무것도 표시하지 않는다
  const hiddenCases=[
    devJob('none','일반 작업'),
    devJob('pending','판정 전',{reaction:{target:'t1',kind:null,source:'ai'}}),
    devJob('bad-kind','잘못된 판정',{reaction:{target:'t1',kind:'bad',source:'ai'}}),
    devJob('missing-target','대상 삭제됨',{reaction:{target:'gone',kind:'positive',source:'ai'}}),
    devJob('rejected','거절됨',{status:'거절',reaction:{target:'t1',kind:'negative',source:'ai'}}),
    devJob('cancelled','취소됨',{status:'취소됨',reaction:{target:'t1',kind:'negative',source:'ai'}}),
    devJob('synced','동기화됨',{synced:true,reaction:{target:'t1',kind:'negative',source:'ai'}}),
    devJob('resolve','충돌 해결',{resolve:true,reaction:{target:'t1',kind:'negative',source:'ai'}})
  ]
  for(const item of hiddenCases){
    card.replaceChildren()
    assert.equal(renderReaction(card,item,[item,target],{canCorrect:true}),null,item.id)
    assert.equal(card.children.length,0,item.id)
  }
})

test('권한에 따라 정정 버튼 표시 여부를 제어한다(로컬·소유자·원격 요청자 vs 조회 전용·차단·타 작업)',async t=>{
  const remoteTarget=devJob('rt1','원격 직전 작업',{remote:true})
  const remoteFollower=devJob('rf1','원격 후속 작업',{date:200,remote:true,reaction:{target:'rt1',kind:'negative',source:'ai'}})
  const localFollower=devJob('lf1','로컬 후속 작업',{date:200,remote:false,reaction:{target:'rt1',kind:'negative',source:'ai'}})

  // 단위 권한 규칙 검증
  assert.equal(canCorrectReaction({remote:false},localFollower),true)
  assert.equal(canCorrectReaction({remote:false,device:{role:'owner'}},localFollower),true)
  assert.equal(canCorrectReaction({remote:true,grant:{expires:Date.now()+60000,remaining:3}},remoteFollower),true)
  assert.equal(canCorrectReaction({remote:true,grant:{expires:Date.now()+60000,remaining:3}},localFollower),false)
  assert.equal(canCorrectReaction({remote:true,grant:null},remoteFollower),false)
  assert.equal(canCorrectReaction({remote:true,grant:{expires:Date.now()+60000,remaining:3},requestsBlocked:true},remoteFollower),false)
  assert.equal(canCorrectReaction({remote:true,grant:{expires:Date.now()+60000,remaining:3},device:{role:'guest'}},remoteFollower),false)
  assert.equal(canCorrectReaction(null,remoteFollower),false)

  // 조회 전용 원격 기기: 반응 정보가 있어도 정정 버튼을 숨긴다
  await t.test('조회 전용 원격 기기는 정정 버튼을 숨긴다',async t=>{
    const viewOnly=await bootApp(t,{
      lang:'ko',
      state:baseState([remoteFollower,remoteTarget],{remote:true,grant:null})
    })
    const viewCards=viewOnly.all('#jobs article')
    assert.equal(viewCards[0].querySelector('.is-given .detail-reaction-text').textContent,'직전 작업(원격 직전 작업)에 대한 반응: 불만 · AI 판정')
    assert.equal(viewCards[0].querySelectorAll('.detail-reaction-btn').length,0)
    assert.equal(viewCards[1].querySelector('.is-received .detail-reaction-text').textContent,'이 결과에 대한 이후 반응: 불만(AI 판정)')
    assert.equal(viewCards[1].querySelectorAll('.detail-reaction-btn').length,0)
  })

  // 원격 요청이 꺼진 프로젝트(requestsBlocked): 정정 버튼을 숨긴다
  await t.test('원격 요청이 꺼진 프로젝트는 정정 버튼을 숨긴다',async t=>{
    const blocked=await bootApp(t,{
      lang:'ko',
      state:baseState([remoteFollower,remoteTarget],{remote:true,requestsBlocked:true})
    })
    assert.equal(blocked.all('#jobs article')[0].querySelectorAll('.detail-reaction-btn').length,0)
  })

  // 권한 있는 원격 요청 기기(자기 원격 작업): 정정 버튼을 표시하고 POST /reaction 호출 가능
  await t.test('권한 있는 원격 요청 기기는 자기 작업의 정정 버튼을 표시한다',async t=>{
    const requester=await bootApp(t,{
      lang:'ko',
      state:baseState([remoteFollower,remoteTarget],{
        remote:true,
        grant:{expires:Date.now()+3600000,remaining:3}
      })
    })
    assert.equal(requester.all('#jobs article')[0].querySelectorAll('.detail-reaction-btn').length,3)
    assert.equal(requester.all('#jobs article')[1].querySelectorAll('.detail-reaction-btn').length,0)
  })
})

test('반응이 없거나 대상 작업이 삭제돼도 작업 상세가 모두 그려지고 대상 상세는 남은 반응만 보여준다',async t=>{
  const orphan=devJob('o1','대상이 삭제된 후속 작업',{date:300,reaction:{target:'gone',kind:'negative',source:'ai'}})
  const follower=devJob('f1','잘 되네요',{date:200,reaction:{target:'t1',kind:'positive',source:'ai'}})
  const target=devJob('t1','검색 기능 추가')
  const {el,all}=await bootApp(t,{state:baseState([orphan,follower,target,devJob('n1','반응 없는 작업',{reaction:null})])})
  const cards=all('#jobs article')
  assert.equal(cards.length,4)
  assert.deepEqual(cards.map(c=>Array.from(c.querySelectorAll('.detail-reaction-text')).map(n=>n.textContent)),
    [[],['직전 작업(검색 기능 추가)에 대한 반응: 만족 · AI 판정'],['이 결과에 대한 이후 반응: 만족(AI 판정)'],[]])
  assert.deepEqual(cards.map(c=>c.querySelectorAll('.detail-reaction-btn').length),[0,3,0,0])
  assert.equal(el('#error').textContent,'')
})

test('정정 버튼은 POST /reaction 호출, 중복 클릭 방지, 오류 표시, 상태 갱신 패턴을 따른다',async t=>{
  const target=devJob('t1','결제 오류 수정')
  const follower=devJob('f1','아직 결제가 실패해',{
    date:200,
    reaction:{target:'t1',kind:'negative',source:'ai'}
  })
  const state=baseState([follower,target])

  let gateResolve=null
  let mode='hold'
  const {requests,el,all}=await bootApp(t,{
    lang:'ko',
    state,
    onRequest:async entry=>{
      if(entry.method==='POST'&&entry.url==='/reaction'){
        if(mode==='hold'){
          await new Promise(resolve=>{gateResolve=resolve})
          const job=state.jobs.find(j=>j.id===entry.body.id)
          job.reaction={...job.reaction,kind:entry.body.kind,source:'user'}
          return Response.json({},{status:200})
        }
        if(mode==='409'){
          return Response.json({error:'busy',reason:'작업이 처리 중입니다. 잠시 후 다시 시도하세요.'},{status:409})
        }
        if(mode==='403'){
          return Response.json({},{status:403})
        }
        if(mode==='network'){
          throw new Error('offline')
        }
      }
      return undefined
    }
  })

  // 1) 요청 진행 중 중복 클릭 방지 + 완료 후 /state 갱신으로 두 카드 모두 업데이트
  const btns=all('#jobs article')[0].querySelectorAll('.detail-reaction-btn')
  const click1=btns[0].onclick()
  for(let i=0;i<50&&!gateResolve;i++)await delay(5)
  assert(gateResolve,'POST /reaction 요청이 시작되어야 한다')
  assert.equal(btns[0].disabled,true)
  assert.equal(btns[1].disabled,true)
  assert.equal(btns[2].disabled,true)
  await btns[2].onclick()
  assert.equal(requests.filter(r=>r.url==='/reaction').length,1,'진행 중 중복 요청을 보내지 않는다')

  gateResolve()
  await click1
  for(let i=0;i<100&&!all('#jobs article')[0].querySelector('.is-given .detail-reaction-text').textContent.includes('사용자 정정');i++){
    await delay(10)
  }
  const postReq=requests.find(r=>r.url==='/reaction')
  assert.deepEqual(postReq?.body,{id:'f1',kind:'positive'})
  assert.equal(
    all('#jobs article')[0].querySelector('.is-given .detail-reaction-text').textContent,
    '직전 작업(결제 오류 수정)에 대한 반응: 만족 · 사용자 정정'
  )
  assert.deepEqual(
    Array.from(all('#jobs article')[0].querySelectorAll('.detail-reaction-btn')).map(b=>b.getAttribute('aria-pressed')),
    ['true','false','false']
  )
  assert.equal(
    all('#jobs article')[1].querySelector('.is-received .detail-reaction-text').textContent,
    '이 결과에 대한 이후 반응: 만족(사용자 정정)'
  )

  // 2) 409 오류 시 서버 사유 표시 및 버튼 복구
  mode='409'
  const btnsAfter=all('#jobs article')[0].querySelectorAll('.detail-reaction-btn')
  await btnsAfter[1].onclick()
  assert.equal(el('#error').textContent,'작업이 처리 중입니다. 잠시 후 다시 시도하세요.')
  assert.equal(btnsAfter[1].disabled,false)

  // 3) 403 오류 시 권한 안내 표시
  mode='403'
  await btnsAfter[2].onclick()
  assert.equal(el('#error').textContent,'권한 또는 확인 암호를 확인하세요.')

  // 4) 네트워크 오류 시 연결 오류 안내 표시
  mode='network'
  await btnsAfter[2].onclick()
  assert.equal(el('#error').textContent,'연결이 끊어졌습니다. 최근 작업을 확인해 주세요.')
})

test('요청 요약은 HTML 이스케이프와 길이 축약을 보장하고 좁은 휴대폰 화면용 CSS를 갖춘다',t=>{
  const card=dom(t)
  const unsafe='<img src=x onerror=alert(1)><script>alert(2)</script>'
  const xssTarget=devJob('x1',unsafe)
  const xssFollower=devJob('x2','확인',{date:200,reaction:{target:'x1',kind:'negative',source:'ai'}})
  renderReaction(card,xssFollower,[xssFollower,xssTarget],{canCorrect:true})
  assert.equal(card.querySelector('img'),null)
  assert.equal(card.querySelector('script'),null)
  assert.equal(
    card.querySelector('.is-given .detail-reaction-text').textContent,
    `직전 작업(${unsafe})에 대한 반응: 불만 · AI 판정`
  )

  // 긴 요약(줄바꿈·공백 포함)은 한 줄로 정리해 축약하고 말줄임표를 중복하지 않는다
  const longPrompt='로그인\n  버튼이  모바일에서 '+'아주길게'.repeat(30)
  const longTarget=devJob('l1',longPrompt)
  const longFollower=devJob('l2','다시 확인',{date:200,reaction:{target:'l1',kind:'positive',source:'ai'}})
  card.replaceChildren()
  renderReaction(card,longFollower,[longFollower,longTarget],{canCorrect:true})
  const rendered=card.querySelector('.is-given .detail-reaction-text').textContent
  assert(!rendered.includes('\n'))
  assert.match(rendered,/^직전 작업\(로그인 버튼이 모바일에서 .+…\)에 대한 반응: 만족 · AI 판정$/)
  assert(!rendered.includes('……'))
  assert([...reactionSummaryText('가'.repeat(120))].length<=61)

  // 좁은 휴대폰 화면에서도 넘치지 않도록 줄바꿈·최소 너비·터치 영역 규칙이 포함된다
  assert.match(CSS,/#jobs \.detail-reaction\{[^}]*flex-wrap:wrap/)
  assert.match(CSS,/#jobs \.detail-reaction-text\{[^}]*overflow-wrap:anywhere/)
  assert.match(CSS,/#jobs \.detail-reaction-btn:focus-visible/)
  assert.match(CSS,/@media\(max-width:760px\)\{\n(?: {2}[^\n]*\n)*? {2}#jobs \.detail-reaction-btn\{[^}]*min-height:44px/)
})

test('새 반응 UI 문구와 가변 요청 요약 문구를 영어로 완전히 번역한다',async t=>{
  // 1) 고정 UI 문구 및 접근성 라벨 번역
  const fixedLabels=[
    ...REACTION_ORDER.map(k=>REACTION_KIND_LABELS[k]),
    'AI 판정',
    '사용자 정정',
    '반응 정정',
    '반응을 만족으로 정정',
    '반응을 불만으로 정정',
    '반응을 무관으로 정정',
    '연결이 끊어졌습니다. 최근 작업을 확인해 주세요.'
  ]
  for(const text of fixedLabels){
    const en=translate(text)
    assert.notEqual(en,text,`missing translation: ${text}`)
    assert.doesNotMatch(en,/[가-힣]/,`Hangul left in translation: ${text} -> ${en}`)
  }

  // 2) 요청 요약이 포함된 가변 문구(괄호·중점·영문·한글·빈 요약 포함) 번역
  assert.equal(
    translate(reactionGivenLine({summary:'Fix login (mobile) · retry',kind:'negative',source:'ai'})),
    'Reaction to previous task (Fix login (mobile) · retry): Dissatisfied · AI verdict'
  )
  assert.equal(
    translate(reactionGivenLine({summary:'로그인 수정',kind:'positive',source:'user'})),
    'Reaction to previous task (로그인 수정): Satisfied · User corrected'
  )
  assert.equal(
    translate(reactionGivenLine({summary:'',kind:'none',source:'ai'})),
    'Reaction to previous task: Unrelated · AI verdict'
  )
  assert.equal(
    translate(reactionReceivedLine({kind:'positive',source:'ai'})),
    'Later reaction to this result: Satisfied (AI verdict)'
  )
  assert.equal(
    translate(reactionReceivedLine({kind:'negative',source:'user'})),
    'Later reaction to this result: Dissatisfied (User corrected)'
  )

  // 3) 영어 화면 전체 렌더링(작업 상세 양쪽 카드 + 접근성 라벨)에서 한글 잔존 없음 확인
  const target=devJob('e1','Fix checkout button')
  const follower=devJob('e2','Still broken',{
    date:200,
    reaction:{target:'e1',kind:'negative',source:'ai'}
  })
  const {all}=await bootApp(t,{lang:'en',state:baseState([follower,target])})
  const cards=all('#jobs article')
  const givenRow=cards[0].querySelector('.detail-reaction.is-given')
  const recvRow=cards[1].querySelector('.detail-reaction.is-received')
  assert.equal(
    givenRow.querySelector('.detail-reaction-text').textContent,
    'Reaction to previous task (Fix checkout button): Dissatisfied · AI verdict'
  )
  assert.equal(
    recvRow.querySelector('.detail-reaction-text').textContent,
    'Later reaction to this result: Dissatisfied (AI verdict)'
  )
  assert.equal(givenRow.querySelector('.detail-reaction-actions').getAttribute('aria-label'),'Correct reaction')
  const enBtns=Array.from(givenRow.querySelectorAll('.detail-reaction-btn'))
  assert.deepEqual(enBtns.map(b=>b.textContent),['Satisfied','Dissatisfied','Unrelated'])
  assert.deepEqual(
    enBtns.map(b=>b.getAttribute('aria-label')),
    ['Set reaction to Satisfied','Set reaction to Dissatisfied','Set reaction to Unrelated']
  )
  for(const node of [givenRow,recvRow]){
    assert.doesNotMatch(node.textContent,/[가-힣]/)
    for(const el of node.querySelectorAll('[aria-label]')){
      assert.doesNotMatch(el.getAttribute('aria-label'),/[가-힣]/)
    }
  }
})
