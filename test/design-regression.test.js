import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'

// Four core tasks, checked with synthetic data for people using one, two or four AIs.
// Contrast, touch size, overflow and clipping need a real browser and are not covered here.
const NAMES=['Codex','Claude','Gemini','Grok']
const OFFLINE=['미설치','로그인 필요','사용 안 함']
const cases=[1,2,4].flatMap(count=>['ko','en'].map(lang=>({count,lang,
  title:` (AI ${count}개 · ${lang==='ko'?'한국어':'영어'})`})))
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
let boots=0

async function boot(t,{count,lang,jobs=[],quota={},quotaReasons={},checkedAt,diff,onPost}){
  const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const names=NAMES.slice(0,count)
  const state={jobs,quota,quotaReasons,checkedAt,remote:false,available:names,order:names,projectId:'p',project:'demo',projects:[],
    limits:{session:1,project:3,server:4,provider:2},preferred:{},stats:{},slack:{},
    providers:NAMES.map((name,i)=>i<count
      ?{name,installed:true,enabled:true,ready:true,status:'사용 가능'}
      :{name,installed:OFFLINE[i-1]!=='미설치',enabled:OFFLINE[i-1]!=='사용 안 함',ready:false,status:OFFLINE[i-1]})}
  const sent=[],asked=[],answers=[]
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    confirm:message=>{asked.push(message);return answers.shift()??true},
    fetch:async(url,options)=>{
      if(options?.method==='POST'){
        const body=JSON.parse(options.body)
        sent.push({url,body})
        onPost?.(url,body,state)
        return Response.json({id:'new'})
      }
      return Response.json(url.startsWith('/diff/')?diff:state)
    }}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  t.after(async()=>{
    // A refresh started by the last click still needs this document.
    await pause(20)
    for(const [key,descriptor] of old){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor)
      else delete globalThis[key]
    }
    window.close()
  })
  const el=selector=>window.document.querySelector(selector)
  const all=(selector,root=window.document)=>[...root.querySelectorAll(selector)]
  const until=async(ready,label)=>{
    for(let i=0;i<100&&!ready();i++)await pause(10)
    assert(ready(),label)
    await pause(0)
  }
  await import('../public/app.js?design-regression-'+(++boots))
  await until(()=>el('#connection').textContent.startsWith('●'),'화면을 그리지 못했습니다')
  assert.equal(window.document.documentElement.lang,lang)
  const redraw=async(ready,label)=>until(()=>{
    if(ready())return true
    window.dispatchEvent(new window.Event('online'))
    return false
  },label)
  return {window,state,names,sent,asked,answers,el,all,until,redraw}
}

// The element exists, is not inside a hidden area and has a label.
function shown(node,label){
  assert(node,label+' 요소 없음')
  assert.equal(node.closest('[hidden]'),null,label+' 숨김')
  const text=node.textContent.trim()
  assert.notEqual(text,'',label+' 문구 없음')
  return text
}
const buttonNamed=(root,...labels)=>[...root.querySelectorAll('button')].find(b=>labels.includes(b.textContent.trim()))

// 1. Send a request and see who is working on it.
for(const {count,lang,title} of cases)test('요청을 보내면 진행 상태와 모든 담당 AI가 보인다'+title,async t=>{
  const prompt='README 문구 수정'
  const {names,sent,el,all,until}=await boot(t,{count,lang,onPost(url,body,state){
    if(url==='/jobs')state.jobs=[{id:'run',prompt:body.prompt,session:body.session,status:'실행 중',mode:body.mode,date:100,started:Date.now(),
      steps:state.available.map(name=>({name,role:'개발',status:'실행 중'}))}]
  }})
  const running=lang==='ko'?'실행 중':'Running'
  shown(el('#startWork'),'전송 버튼')
  assert.equal(el('#startWork').disabled,false)
  el('#compose textarea').value=prompt
  await el('#compose').onsubmit({preventDefault(){}})
  const request=sent.find(item=>item.url==='/jobs')
  assert.equal(request.body.prompt,prompt)
  assert.equal(request.body.projectId,'p')

  await until(()=>el('#messages .exchange'),'보낸 요청이 대화에 없습니다')
  assert.equal(shown(el('#messages .question'),'요청'),prompt)
  assert.equal(shown(el('#messages .phase'),'진행 상태'),running)
  const reply=shown(el('#messages .reply .prose'),'담당 AI')
  const thread=shown(el('#threadList .thread-status.is-running'),'대화 목록 상태')
  assert(thread.startsWith(running))
  for(const name of names){
    assert(reply.includes(name),name)
    assert(thread.includes(name),name)
    assert(el('#signal h2').textContent.includes(name),name)
  }

  shown(el('#messages .openDetails'),'상세 버튼')
  el('#messages .openDetails').click()
  assert.equal(shown(el('#jobs .detail-status'),'상세 상태'),running)
  const steps=all('#detailPage .detail-step')
  assert.equal(steps.length,count)
  steps.forEach((step,i)=>{
    assert(shown(step.querySelector('b'),'단계 담당').includes(names[i]))
    assert.equal(shown(step.querySelector('em'),'단계 상태'),running)
  })
})

test('영어 화면의 대화 진행 문구에 한국어가 남지 않는다',async t=>{
  const {el}=await boot(t,{count:2,lang:'en',jobs:[{id:'run',prompt:'Fix the readme',status:'실행 중',mode:'Auto',date:100,
    steps:[{name:'Codex',role:'개발',status:'실행 중'},{name:'Claude',role:'검토',status:'실행 중'}]}]})
  assert.equal(shown(el('#messages .reply .prose'),'진행 문구'),'Codex · Develop / Claude · Review in progress…')
})

// 2. Tell finished, needs fixes, unverified and failed apart, with the evidence for each.
for(const {count,lang,title} of cases)test('완료·보완 필요·미검증·실패가 서로 다르고 근거와 미확인 항목이 보인다'+title,async t=>{
  const names=NAMES.slice(0,count)
  const steps=(i,status='완료')=>[{name:names[i%count],role:'개발',status,text:status==='완료'?'작업 결과':'CLI 종료 코드 1'},
    ...(count>1&&status==='완료'?[{name:names[(i+1)%count],role:'검토',status:'완료',text:'검토 결과'}]:[])]
  const unknown={status:'미확인',item:'모바일 화면',reason:'실기기에서 확인하지 않음'}
  const base={mode:'Auto',status:'완료',baseCommit:'base',changed:true}
  const jobs=[
    {...base,validation:{ok:true,checked:2}},
    {...base,validation:{ok:true,checked:2},quality:{evidence:{verdicts:[{status:'미충족',item:'입력 검사',reason:'빈 값을 처리하지 않음'},unknown]}}},
    {...base,validation:{ok:true,unverified:true,checked:0},quality:{evidence:{verdicts:[unknown]}}},
    {...base,status:'실패',changed:false,note:'CLI가 종료 코드 1로 끝났습니다.'},
  ].map((job,i)=>({...job,id:'job'+i,prompt:'요청 '+i,date:400-i,session:'대화 '+i,steps:steps(i,job.status)}))
  const {all}=await boot(t,{count,lang,jobs})
  const cards=all('#jobs article')
  assert.equal(cards.length,4)
  const badges=cards.map(card=>card.querySelector('.detail-status'))
  assert.deepEqual(badges.map(node=>node.textContent),lang==='ko'
    ?['완료','보완 필요','미검증','실패']:['Done','Needs fixes','Unverified','Failed'])
  assert.deepEqual(badges.map(node=>['is-ok','is-warn','is-bad'].find(name=>node.classList.contains(name))),['is-ok','is-warn','is-warn','is-bad'])
  cards.forEach((card,i)=>{
    const people=all('.detail-step b',card).map(node=>node.textContent).join()
    for(const {name} of jobs[i].steps)assert(people.includes(name),name)
  })

  const [done,fix,unverified,failed]=cards
  assert.match(done.querySelector('.validation.ok').textContent,lang==='ko'?/검증 통과/:/Checks passed/)
  assert.equal(done.querySelector('.detail-alert'),null)
  assert.match(fix.querySelector('.detail-alert.is-bad').textContent,/입력 검사.*빈 값을 처리하지 않음/)
  for(const card of [fix,unverified]){
    const soft=card.querySelector('.detail-alert.is-soft')
    assert.equal(soft.querySelector('b').textContent,lang==='ko'?'미확인 항목 1건':'1 unconfirmed item')
    assert.match(soft.textContent,/실기기에서 확인하지 않음/)
  }
  assert.match(unverified.querySelector('.validation.warn').textContent,lang==='ko'?/미검증/:/Unverified/)
  assert.match(failed.querySelector('.detail-alert').textContent,/종료 코드 1/)
  for(const card of [unverified,failed])assert.equal(card.querySelector('.validation.ok'),null)
})

// 3a. Approve or reject a request before anything runs.
const waiting=count=>({id:'wait',prompt:'src/pay.js 결제 오류 수정',status:'승인 대기',mode:NAMES[count-1],date:100,steps:[]})
for(const {count,lang,title} of cases)test('실행 승인 화면에 대상·담당·영향과 승인·거절이 함께 있다'+title,async t=>{
  const job=waiting(count)
  const {sent,el,all}=await boot(t,{count,lang,jobs:[job]})
  const inbox=el('#approvalBox .manage-row')
  assert(shown(inbox,'승인 요청함').includes(job.prompt))
  assert.equal(all('button',inbox).length,2)
  for(const button of all('button',inbox))shown(button,'승인 요청함 버튼')

  shown(el('#messages .openDetails'),'승인 검토 버튼')
  el('#messages .openDetails').click()
  const card=el('#jobs article')
  assert.equal(shown(card.querySelector('.detail-prompt'),'대상'),job.prompt)
  assert(shown(card.querySelector('.detail-head'),'담당').includes(job.mode))
  assert.match(shown(card.querySelector('.actions + .detail-note'),'영향'),lang==='ko'?/별도 작업 복사본.*원본 코드/:/separate working copy.*original files/)
  for(const [labels,action] of [[['승인 및 실행','Approve and run'],'approve'],[['거절','Reject'],'reject']]){
    const button=buttonNamed(card,labels[lang==='ko'?0:1])
    shown(button,action)
    assert.equal(button.disabled,false)
    await button.onclick()
    assert.deepEqual(sent.at(-1),{url:'/decision',body:{id:job.id,action}})
  }
})

for(const lang of ['ko','en'])test('승인 요청함에서도 승인하면 무엇이 바뀌는지 보인다 · '+lang,async t=>{
  const job=waiting(1)
  const {el,all,sent}=await boot(t,{count:1,lang,jobs:[job,{...job,id:'other',prompt:'README 수정',date:99}]})
  el('#approvalBox details').open=true
  for(const row of all('#approvalBox .manage-row')){
    const approve=row.querySelector('button')
    const note=row.querySelector('.detail-note')
    assert.equal(approve.getAttribute('aria-describedby'),note.id)
    assert.match(shown(note,'실행 영향'),lang==='ko'?/별도 작업 복사본.*원본은 반영/:/separate copy.*Apply to update the original files/)
  }
  await el('#approvalBox .manage-row button').onclick()
  assert.deepEqual(sent.at(-1),{url:'/decision',body:{id:job.id,action:'approve'}})
})

// 3b. Apply exactly the change that was shown.
const files=['src/pay.js','docs/pay.md','old.js']
const patch=`diff --git a/src/pay.js b/src/pay.js
--- a/src/pay.js
+++ b/src/pay.js
@@ -1 +1 @@
-export const fee = 1
+export const fee = 2
diff --git a/docs/pay.md b/docs/pay.md
new file mode 100644
--- /dev/null
+++ b/docs/pay.md
@@ -0,0 +1 @@
+fee
diff --git a/old.js b/old.js
deleted file mode 100644
--- a/old.js
+++ /dev/null
@@ -1 +0,0 @@
-export {}
`
async function compare(t,{count,lang,sourceBranch='main'}){
  const names=NAMES.slice(0,count)
  const app=await boot(t,{count,lang,
    diff:{hash:'shown-hash',diff:patch,files:[
      {path:files[0],added:1,deleted:1},{path:files[1],added:1,deleted:0},{path:files[2],added:0,deleted:1}
    ],sourceBranch,target:null,source:{clean:true,moved:false},validation:{ok:true}},
    jobs:[{id:'pay',prompt:'수수료 변경',status:'완료',mode:'Auto',date:100,baseCommit:'base',changed:true,validation:{ok:true},
      steps:names.map((name,i)=>({name,role:i?'검토':'개발',status:'완료',text:'완료'}))}]})
  await buttonNamed(app.el('#jobs'),'바뀐 코드 보기','See the changed code').onclick()
  assert.equal(app.el('#review').open,true)
  return app
}
for(const {count,lang,title} of cases)test('변경 비교는 모든 대상 파일과 버튼을 함께 보이고 확인한 변경만 반영한다'+title,async t=>{
  const {sent,asked,answers,el}=await compare(t,{count,lang})
  const review=el('#review'),apply=el('#apply')
  assert.equal(el('#patch').textContent,patch)
  for(const file of files)assert(shown(el('#patch'),'변경 내용').includes(file),file)
  assert(review.contains(apply))
  shown(apply,'반영 버튼')
  assert.equal(apply.disabled,false)
  shown(review.querySelector('form[method=dialog] button'),'닫기 버튼')

  answers.push(false)
  await apply.onclick()
  assert.match(asked[0],lang==='ko'?/원본 작업 폴더에 반영.*커밋은 생성하지 않습니다/:/original working tree without creating a commit/)
  const controls=()=>sent.filter(item=>item.url==='/control')
  assert.equal(controls().length,0)
  assert.equal(review.open,true)
  await apply.onclick()
  assert.deepEqual(controls(),[{url:'/control',body:{id:'pay',action:'apply',hash:'shown-hash'}}])
  assert.equal(review.open,false)
})

test('변경 비교에 diff 위로 대상 파일 이름과 추가·삭제 줄 수가 보인다',async t=>{
  const {el,all,window}=await compare(t,{count:1,lang:'ko'})
  assert(el('#reviewFiles').compareDocumentPosition(el('#patch'))&window.Node.DOCUMENT_POSITION_FOLLOWING)
  const rows=all('#reviewFiles li')
  assert.deepEqual(rows.map(row=>shown(row.querySelector('span'),'파일 이름')),files)
  assert.deepEqual(rows.map(row=>shown(row.querySelector('small'),'추가·삭제 줄 수')),['+1 / −1','+1 / −0','+0 / −1'])
})

for(const lang of ['ko','en'])test('변경 비교에서 반영 버튼을 누르기 전에 원본에 미치는 영향이 보인다 · '+lang,async t=>{
  const {el,asked,window}=await compare(t,{count:1,lang,sourceBranch:lang==='en'?'개발':'main'})
  const impact=el('#reviewImpact'),apply=el('#apply')
  assert(impact.compareDocumentPosition(apply)&window.Node.DOCUMENT_POSITION_FOLLOWING)
  assert.equal(apply.getAttribute('aria-describedby'),impact.id)
  assert.match(shown(impact,'반영 영향'),lang==='ko'?/원본.*main.*파일 3개.*커밋 생성 안 함/:/Original working tree.*개발.*3 files.*No commit/)
  assert.equal(asked.length,0)
})

// 4. Read each AI's limit, or why there is no reading.
for(const {count,lang,title} of cases)test('한도 카드는 측정값·미측정·미연결을 AI마다 다른 문구로 보인다'+title,async t=>{
  const now=Date.now(),later=now+2*3600000
  const quota=Object.fromEntries(Object.entries({
    Codex:{five:72,week:40,fiveResetAt:later,weekResetAt:later},
    Claude:{five:65,week:30,fiveResetAt:later,weekResetAt:later,checkedAt:now-40*60000-5000},
    Gemini:{five:90,week:80,fiveResetAt:later,weekResetAt:later},
    Grok:{planRemaining:55,planResetAt:later},
  }).slice(0,count))
  const {state,names,el,all,redraw}=await boot(t,{count,lang,quota,checkedAt:now-2*60000-5000})
  el('[data-screen=dash]').click()
  const card=name=>el('#meters [data-provider='+name+']')
  assert.equal(all('#meters .tide-meter').length,4)
  assert.equal(shown(el('#meters .tide-head .tide-checked'),'전체 측정 시점'),lang==='ko'?'2분 전 측정':'Checked 2m ago')
  for(const name of names){
    const captions=all('.quota-caption',card(name))
    assert.equal(captions.length,name==='Grok'?1:2)
    for(const caption of captions){
      shown(caption.querySelector('small'),name+' 한도 이름')
      assert.match(shown(caption.querySelector('b'),name+' 잔량'),/^\d+%$/)
      assert.match(shown(caption.querySelector('.quota-reset'),name+' 초기화'),lang==='ko'?/\d{2}:\d{2}에 다시 채워져요$/:/^Refills (?:at |.+\s)\d{2}:\d{2}$/)
    }
    assert.equal(card(name).querySelector('.quota-missing'),null)
  }
  if(count>1)assert.equal(shown(card('Claude').querySelector('time'),'Claude 측정 시점'),lang==='ko'?'40분 전 측정':'Checked 40m ago')

  const offline=NAMES.slice(count).map(name=>{
    assert.equal(card(name).getAttribute('aria-disabled'),'true')
    assert.doesNotMatch(card(name).textContent,/\d%/)
    return shown(card(name).querySelector('.tide-status'),name+' 미연결 사유')
  })
  assert.deepEqual(offline,(lang==='ko'?OFFLINE:['Not installed','Sign in required','Off']).slice(count-1))

  state.quota={}
  await redraw(()=>el('#meters .quota-missing'),'미측정 상태로 바뀌지 않았습니다')
  for(const name of names){
    const missing=shown(card(name).querySelector('.quota-missing'),name+' 미측정')
    assert.equal(missing,lang==='ko'?'한도 미측정':'No quota reading')
    assert(!offline.includes(missing))
    assert.doesNotMatch(card(name).textContent,/\d%/)
  }
})

for(const lang of ['ko','en'])test('한도 카드는 미지원과 조회 실패를 서로 다른 문구로 구분한다 · '+lang,async t=>{
  const {el,all}=await boot(t,{count:4,lang,quota:{Claude:{five:80,checkedAt:Date.now()}},
    quotaReasons:{Codex:'unsupported',Claude:'failed',Gemini:'failed'}})
  el('[data-screen=dash]').click()
  const labels=all('#meters .quota-missing').map(node=>shown(node,'조회 상태'))
  assert.deepEqual(labels,lang==='ko'?['한도 조회 미지원','한도 조회 실패','한도 조회 실패','한도 미측정']
    :['Quota check unsupported','Quota check failed','Quota check failed','No quota reading'])
  assert.equal(shown(el('#meters [data-provider=Claude] .quota-caption b'),'마지막 잔량'),'80%')
})
