import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {passedTests,peopleRows,resultActions,resultChecks,resultView,timelineRows} from '../public/detail.js'

// The result card and the task page, on a simulated DOM with a mocked server.
const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
const verdict=(status,item='Input check',reason='Empty value')=>({status,item,reason})
const passed={ok:true,checked:2,tests:{ran:true,ok:true,reason:'passed',durationMs:65000,output:'ℹ tests 12\nℹ pass 12\nℹ fail 0'}}
const steps=[
  {name:'Codex',role:'개발',status:'완료',text:'Fixed it',started:1000,finished:61000,usage:{input:1000,output:200}},
  {name:'Claude',role:'검토',status:'완료',text:'[충족] ok',started:61000,finished:91000}]
const base={id:'a',prompt:'Fix the login\nmore detail',mode:'Auto',session:'기본',status:'완료',changed:true,baseCommit:'base',date:100,started:1000,finished:91000,steps,validation:passed}
const judged=(...verdicts)=>({quality:{evidence:{verdicts}}})
const met=judged(verdict('충족'),verdict('충족'))
const unmet=judged(verdict('미충족'),verdict('충족'),verdict('미확인','Phone','Not checked'))
const states=job=>resultChecks({...base,...job}).map(row=>row.state+' '+row.text)

test('테스트 통과는 실제로 실행해 통과했을 때만 적고 개수는 출력에서 하나로 읽힐 때만 쓴다',()=>{
  assert.deepEqual(states(met),['ok 테스트 12개 모두 통과','ok 다른 AI 1개가 검토해서 문제없음'])
  const tests=change=>states({...met,validation:{...passed,tests:{...passed.tests,...change}}})[0]
  assert.equal(tests({output:undefined}),'ok 테스트 모두 통과')
  assert.equal(tests({output:'ℹ pass 0'}),'ask 실행된 테스트가 없어요')
  assert.equal(tests({ran:false,ok:null,reason:'not_enabled'}),'ask 자동 테스트를 하지 않았어요')
  assert.equal(tests({ran:false,ok:null,reason:'no_test_script'}),'ask 자동 테스트를 하지 않았어요 · 테스트 스크립트 없음')
  assert.equal(tests({ok:false}),'fix 테스트 실패')
  for(const validation of [undefined,{ok:true},{ok:true,unverified:true}])assert.equal(states({...met,validation})[0],'ask 자동 테스트를 하지 않았어요')
  for(const [output,count] of [['# pass 3',3],['Tests:       1 skipped, 12 passed, 13 total',12],[' Tests  7 passed (7)',7],['  9 passing (2s)',9],['==== 5 passed in 0.1s ====',5],['ℹ pass 1\nℹ pass 2',null],['pass 4 of them',null]])
    assert.equal(passedTests({output}),count,output)
})

test('다른 AI의 검토는 마지막 수정 뒤에 만든 AI가 아닌 AI가 모두 충족으로 봤을 때만 문제없음이다',()=>{
  const review=change=>states({...met,...change})[1]
  assert.equal(review({steps:[steps[0],steps[1],{...steps[1],name:'Gemini'}]}),'ok 다른 AI 2개가 검토해서 문제없음')
  assert.equal(review({steps:[steps[0],{...steps[1],name:'Gemini',text:'[미충족] x'},steps[1]]}),'ok 다른 AI 1개가 검토해서 문제없음')
  assert.match(review({steps:[steps[0],{...steps[1],name:'Codex'}]}),/^ask 만든 AI가 스스로/)
  assert.match(review({steps:[...steps,{...steps[0],role:'수정'}]}),/^ask/)
  assert.equal(review({steps:[steps[0]],quality:undefined}),'ask 다른 AI가 검토하지 않았어요')
  assert.match(review({steps:[steps[0],{...steps[1],lane:1}],quality:undefined}),/^ask 나눈 작업만/)
  assert.deepEqual(states(unmet).slice(1),['fix 고칠 곳 · Input check — Empty value','ask 직접 확인 필요 · Phone — Not checked'])
})

test('카드의 주요 버튼은 하나이고 상태와 권한에 맞는 것만 나온다',()=>{
  const view=(job,remote)=>resultView({...base,...job},remote)
  const actions=(job,remote)=>resultActions({...base,...job},remote).map(a=>a.id+' '+a.rank)
  assert.deepEqual(actions(met),['apply primary','changes secondary','redo quiet'])
  assert.deepEqual(actions(unmet),['redo primary','apply secondary','changes quiet'])
  assert.deepEqual(actions({applied:92000}),['changes secondary'])
  assert.deepEqual(actions({applied:92000,commit:'c'}),[])
  assert.deepEqual(actions({undone:93000}),['changes secondary','redo quiet'])
  assert.deepEqual(actions({status:'실패',changed:false}),['redo primary'])
  assert.deepEqual(actions({status:'실패',changed:true,guidance:{reason:'x',actions:['retry']}}),['changes secondary'])
  assert.deepEqual(actions({parts:[{}],status:'통합 보류'}),[])
  assert.deepEqual(actions(met,true),[])
  assert.equal(view({}).title,'다 고쳤어요. 확인하고 반영해 주세요')
  assert.match(view({},true).title,/서버 PC/)
  assert.match(view({risky:true,steps:[steps[0]]}).title,/검토가 더 필요/)
  assert.equal(view({outcome:'보완 필요'}).title,'고칠 곳이 남았어요')
  for(const job of [{changed:false},{chat:true},{synced:true},{mode:'Talk'},{mode:'Discuss'},{supersededBy:'b'},{status:'실행 중'},{status:'취소됨'}])assert.equal(view(job),null,JSON.stringify(job))
})

test('진행 기록은 개발·자동 테스트·검토·내 확인과 걸린 시간을 적고 모르는 시간은 비운다',()=>{
  const rows=job=>timelineRows({...base,...job}).map(r=>[r.label,r.names.join(),r.status,r.ms])
  assert.deepEqual(rows(met),[['개발','Codex','완료',60000],['자동 테스트','','통과',65000],['검토','Claude','완료',30000],['내 확인','','기다리는 중',undefined]])
  assert.deepEqual(rows({applied:101000}).at(-1),['내 확인','','반영함',10000])
  const lanes=[1,2].map(lane=>({...steps[0],lane,name:lane===1?'Codex':'Gemini',started:lane*1000,finished:lane*5000}))
  assert.deepEqual(rows({steps:lanes})[0],['개발','Codex,Gemini','완료',9000])
  assert.equal(rows({steps:[{...steps[0],finished:undefined}]})[0][3],undefined)
  assert.deepEqual(rows({validation:{ok:true,tests:{ran:false}}})[1],['자동 테스트','','실행하지 않음',undefined])
})

const FILES=[{path:'src/로그인.js',added:3,deleted:1},{path:'logo.png',added:null,deleted:null}]
let boots=0
async function page(t,jobs,{lang='ko',diff={hash:'h',diff:'diff',files:FILES,source:{clean:true,moved:false},validation:{ok:true}},...extra}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const state={remote:false,projectId:'p',project:'demo',projects:[],preferred:{},stats:{},slack:{},available:['Codex','Claude'],order:['Codex','Claude'],
    quota:{},providers:[],jobs:[].concat(jobs).map(job=>({...base,...job})),...extra}
  const sent=[],diffs=[],asked=[]
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,confirm:text=>{asked.push(text);return true},prompt:text=>{asked.push(text);return 'again'},
    fetch:async(url,init={})=>{
      if(init.method==='POST'){sent.push([url,JSON.parse(init.body)]);return Response.json({id:'new'})}
      if(url.startsWith('/diff/')){diffs.push(url);return diff?Response.json(diff):new Response('{}',{status:409})}
      return Response.json(state)
    }}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(20)
    for(const [key,descriptor] of old)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]
    window.close()
  })
  await import('../public/app.js?result-card-'+(++boots))
  const el=selector=>window.document.querySelector(selector),all=selector=>[...window.document.querySelectorAll(selector)]
  const until=async(ready,label)=>{for(let i=0;i<100&&!ready();i++)await delay(10);assert.ok(ready(),label)}
  await until(()=>el('#connection').textContent.startsWith('●'),'first screen')
  await delay(0)
  const refresh=async change=>{
    Object.assign(state.jobs[0],change)
    window.dispatchEvent(new window.Event('online'))
    await delay(40)
  }
  return {window,state,sent,diffs,asked,el,all,until,refresh}
}

test('단계는 카드 위에, 카드는 요청·제목·답변·확인 목록·버튼 순서로, 함께한 AI는 카드 옆에 있다',async t=>{
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const {el,all}=await page(t,met,{lang}),ko=lang==='ko'
    const order=['.result-steps','.reply>.request','.reply>.result-title','.reply>.prose','.reply>.result-checks','.reply>.result-actions','.reply>.footnote','.result-people'].map(s=>el('#messages '+s))
    order.forEach((node,i)=>assert.ok(node&&(!i||order[i-1].compareDocumentPosition(node)&4),String(i)))
    assert.equal(el('#messages .reply .result-steps'),null)
    assert.equal(el('#messages .reply .result-people'),null)
    assert.equal(el('#messages .reply .ask-label').textContent,ko?'요청:':'Request:')
    assert.deepEqual(all('#messages .result-people li').map(li=>[...li.children].map(n=>n.textContent)),ko
      ?[['Codex','코드를 고쳤어요 · 1분'],['Claude','검토했어요 · 문제 없음']]:[['Codex','Changed the code · 1m'],['Claude','Reviewed it · No problem']])
    // Tokens and the copy button wait on the task page.
    assert.equal(el('#messages .usageItem'),null)
    assert.equal(el('#messages .copyReply'),null)
    assert.equal(all('#messages [aria-current=step]').length,1)
    assert.match(el('#messages [aria-current=step]').textContent,ko?/내가 확인/:/Your check/)
    assert.equal(el('#messages .result-title').textContent,ko?'다 고쳤어요. 확인하고 반영해 주세요':'All done. Check it and apply')
    assert.deepEqual(all('#messages .result-actions button').map(b=>b.textContent),ko?['반영하기','무엇이 바뀌었나요?','다시 고쳐 줘']:['Apply','What changed?','Fix it again'])
    assert.equal(all('#messages .is-primary').length,1)
    if(!ko)assert.doesNotMatch(el('#messages .reply').textContent+el('#messages .result-steps').getAttribute('aria-label')+el('#messages .result-checks').getAttribute('aria-label'),HANGUL)
  })
})

test('반영하기는 비교 창을 거쳐야 반영하고 다시 고쳐 줘는 같은 작업을 이어 간다',async t=>{
  const ui=await page(t,met),click=id=>ui.el(`#messages [data-result=${id}]`).onclick()
  await click('apply')
  assert.equal(ui.el('#review').open,true)
  assert.equal(ui.window.document.activeElement,ui.el('#apply'))
  assert.deepEqual(ui.sent,[])
  await ui.el('#apply').onclick()
  assert.deepEqual(ui.sent,[['/control',{id:'a',action:'apply',hash:'h'}]])
  await click('changes')
  assert.equal(ui.el('#review').open,true)
  await click('redo')
  assert.deepEqual(ui.sent.at(-1),['/control',{id:'a',action:'resume',prompt:'again'}])
})

test('미충족이 남으면 다시 고쳐 줘가 주요 버튼이고 확인란을 켜야 그래도 반영할 수 있다',async t=>{
  const ui=await page(t,unmet)
  assert.equal(ui.el('#messages .phase').textContent,'보완 필요')
  assert.equal(ui.el('#messages .result-title').textContent,'고칠 곳이 1개 남았어요')
  assert.equal(ui.el('#messages .is-primary').textContent,'다시 고쳐 줘')
  ui.state.jobs[0].quality=unmet.quality
  await ui.el('#messages [data-result=apply]').onclick()
  assert.equal(ui.el('#apply').disabled,true)
  assert.equal(ui.window.document.activeElement,ui.el('#acceptUnmet'))
})

test('승인 대기 카드는 승인 화면을 여는 버튼이 주요 버튼이고 원격 기기에는 기다린다고 알린다',async t=>{
  const job={status:'승인 대기',steps:[],validation:undefined,baseCommit:undefined,changed:undefined}
  await t.test('서버 PC',async t=>{
    const {el,all}=await page(t,job)
    assert.equal(el('#messages .result-title').textContent,'시작을 승인해 주세요')
    assert.deepEqual(all('#messages .is-primary').map(b=>b.textContent),['승인 검토'])
    el('#messages .openDetails').click()
    assert.equal(el('#detailPage').hidden,false)
    assert.equal(el('#jobs .detail-plain').textContent,'시작을 승인해 주세요')
  })
  await t.test('원격',async t=>{
    const {el}=await page(t,job,{remote:true,grant:null})
    assert.equal(el('#messages .result-title').textContent,'승인을 기다리고 있어요')
    assert.equal(el('#messages .is-primary'),null)
  })
})

test('원격 기기의 결과 카드에는 할 수 없는 버튼과 바뀐 파일이 없다',async t=>{
  const {el,diffs}=await page(t,met,{remote:true,grant:null})
  assert.equal(el('#messages .result-actions'),null)
  el('#messages .openDetails').click()
  await delay(20)
  assert.equal(el('#jobs .detail-files'),null)
  assert.deepEqual(diffs,[])
})

test('상세는 요약과 주요 버튼, 검토, 바뀐 파일, 진행 기록을 보이고 로그는 접어 둔다',async t=>{
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const ui=await page(t,unmet,{lang}),{el,all}=ui,ko=lang==='ko'
    assert.deepEqual(ui.diffs,[])
    el('#messages .openDetails').click()
    assert.equal(el('#goBack').textContent,ko?'‹ 대화로 돌아가기':'‹ Back to the chat')
    assert.equal(all('#detailPage h1').length,1)
    assert.equal(el('#jobs .detail-title').textContent,'Fix the login')
    assert.equal(el('#jobs .detail-plain').textContent,ko?'고칠 곳이 1개 남았어요':'1 thing left to fix')
    assert.deepEqual(all('#jobs .detail-top button').map(b=>b.dataset.result),['redo','apply'])
    assert.equal(all('#detailPage button').filter(b=>b.textContent==='이어서 작업').length,0)

    assert.equal(el('#jobs .detail-verdicts').open,true)
    assert.match(el('#jobs .detail-verdicts summary').textContent,ko?/^다른 AI의 검토/:/^Review by another AI/)
    assert.deepEqual(all('#jobs .detail-verdicts li').map(li=>[...li.querySelectorAll('.check-icon,b,.verdict-name,.verdict-by')].map(n=>n.textContent)),ko
      ?[['!','고칠 곳','미충족','Claude'],['✓','문제없음','충족','Claude'],['?','직접 확인 필요','미확인','Claude']]
      :[['!','To fix','Unmet','Claude'],['✓','No problem','Met','Claude'],['?','Check it yourself','Unconfirmed','Claude']])

    await ui.until(()=>el('#jobs .detail-files li'),'files')
    assert.equal(el('#jobs .detail-files h2').textContent,ko?'바뀐 파일 2개':'2 changed files')
    assert.deepEqual(all('#jobs .detail-files li').map(li=>[...li.querySelectorAll('span')].map(n=>n.textContent)),[['src/로그인.js','+3','−1'],['logo.png']])
    assert.equal(el('#jobs .detail-files button').textContent,ko?'바뀐 코드 보기':'See the changed code')
    assert.deepEqual([...el('#jobs .detail-columns').children].map(n=>n.className),['detail-main','detail-timeline'])
    assert.deepEqual([...el('#jobs .detail-main').children].map(n=>n.classList[0]).slice(-3),['detail-verdicts','detail-files','detail-record'])
    assert.equal(el('#jobs .detail-record').open,false)
    assert.deepEqual(all('#jobs .detail-timeline li').map(li=>[...li.children].map(n=>n.textContent)),ko
      ?[['개발','1분 0초','Codex · 코드를 고쳤어요'],['자동 테스트','1분 5초','테스트 12개 모두 통과'],['검토','30초','Claude · 확인했어요'],['내 확인','지금','고칠 곳을 확인해 주세요']]
      :all('#jobs .detail-timeline li').map(li=>[...li.children].map(n=>n.textContent)))

    assert.equal(el('#jobTrace').open,false)
    assert.equal(all('#jobTrace .detail-step').length,2)
    assert.match(el('#jobLog').textContent,/1,200/)
    assert.doesNotMatch(el('#jobs').textContent,/1,200/)
    assert.ok(el('#jobTrace #jobGraph'))
    assert.equal(el('#jobs .detail-trace').textContent,ko?'자세한 실행 기록과 로그':'Detailed run record and logs')
    el('#jobs .detail-trace').click()
    assert.equal(el('#jobTrace').open,true)
    assert.equal(ui.window.document.activeElement,el('#jobTrace>summary'))
    if(!ko)assert.doesNotMatch(el('#jobs article').textContent.replace('로그인',''),HANGUL)
  })
})

test('새로 고쳐도 펼친 로그와 파일 목록이 유지되고 작업을 바꾸면 그 작업의 로그만 보인다',async t=>{
  const ui=await page(t,[met,{...met,id:'b',date:50,prompt:'Other',session:'기본'}]),{el,all}=ui
  const open=id=>ui.window.dispatchEvent(new ui.window.CustomEvent('anthias:detail',{detail:id}))
  open('a')
  await ui.until(()=>el('#jobs article:not([hidden]) .detail-files li'),'files')
  el('#jobTrace').open=true
  el('#jobLog .detail-step').open=true
  el('#jobs article:not([hidden]) .detail-verdicts').open=false
  await ui.refresh({pinned:true})
  assert.deepEqual([el('#jobTrace').open,el('#jobLog .detail-step').open,el('#jobs article:not([hidden]) .detail-verdicts').open],[true,true,false])
  assert.equal(all('#jobs article:not([hidden]) .detail-files li').length,2)
  assert.deepEqual(ui.diffs,['/diff/a'])
  open('b')
  assert.equal(all('#jobLog .detail-log').length,1)
  assert.equal(el('#jobLog .detail-step').id,'step50-0')
  open('a')
  assert.equal(el('#jobLog .detail-step').id,'step100-0')
  assert.equal(all('#detailPage .detail-log').length,2)
})

test('바뀐 파일을 읽지 못하면 없다고 하지 않고 못 읽었다고 알린다',async t=>{
  const ui=await page(t,met,{diff:null})
  ui.el('#messages .openDetails').click()
  await ui.until(()=>/불러오지 못했습니다/.test(ui.el('#jobs .detail-files').textContent),'failure')
})

test('상세의 승인 버튼과 실패 작업의 할 수 있는 일은 설명과 함께 오른쪽 위에 한 번만 있다',async t=>{
  const names=(all,selector)=>all(selector).map(b=>b.textContent)
  await t.test('승인',async t=>{
    const {el,all,sent}=await page(t,{status:'승인 대기',steps:[],validation:undefined,baseCommit:undefined,changed:undefined,sessionApprovalUntil:Date.now()+60000})
    assert.deepEqual(names(all,'#jobs .detail-top button'),['승인 및 실행','실행 및 이 연결 허용','거절'])
    assert.deepEqual(names(all,'#jobs .is-primary'),['승인 및 실행'])
    assert.ok(el('#jobs .detail-top .detail-note'))
    assert.equal(all('#jobs .actions').length,1)
    await el('#jobs .detail-top .is-primary').onclick()
    assert.deepEqual(sent.at(-1),['/decision',{id:'a',action:'approve'}])
  })
  const failed={status:'실패',changed:false,validation:undefined}
  await t.test('실패 안내',async t=>{
    const {all,el}=await page(t,{...failed,guidance:{reason:'Codex CLI 실행 실패',actions:['retry','continue']}})
    assert.deepEqual(names(all,'#jobs .detail-top .guidance-action'),['다시 실행','이어하기'])
    assert.equal(el('#jobs .detail-top .guidance-text').textContent,'Codex CLI 실행 실패')
    assert.equal(all('#jobs .failure-guidance').length,1)
  })
  await t.test('안내 없는 실패',async t=>{
    const {all}=await page(t,failed)
    assert.deepEqual(names(all,'#jobs .detail-top button'),['이어서 작업'])
    assert.equal(all('#jobs button').filter(b=>b.textContent==='이어서 작업').length,1)
  })
  await t.test('원격',async t=>{
    const {el}=await page(t,{...failed,guidance:{reason:'Codex CLI 실행 실패',actions:[]}},{remote:true,grant:null})
    assert.equal(el('#jobs .detail-top button'),null)
    assert.equal(el('#jobs .detail-side'),null)
    assert.ok(el('#jobs .failure-guidance .guidance-text'))
  })
})

test('함께한 AI는 기록에 있는 일만 적고 판정이 없으면 문제 없음이라고 하지 않는다',()=>{
  const rows=job=>peopleRows({...base,...job}).map(p=>[p.name,...p.lines])
  assert.deepEqual(rows({}),[['Codex','코드를 고쳤어요 · 1분'],['Claude','검토했어요']])
  assert.deepEqual(rows(unmet)[1],['Claude','검토했어요 · 고칠 곳 1개'])
  assert.deepEqual(rows(judged(verdict('충족'),verdict('미확인')))[1],['Claude','검토했어요 · 직접 확인할 점 1개'])
  assert.deepEqual(rows({steps:[{...steps[0],finished:undefined}]}),[['Codex','코드를 고쳤어요']])
  assert.deepEqual(rows({steps:[{...steps[0],finished:21000}]}),[['Codex','코드를 고쳤어요 · 20초']])
  assert.deepEqual(rows({steps:[{...steps[0],status:'실패'}]}),[['Codex','끝내지 못했어요']])
  // The verdicts belong to the last review of the whole result, not to an earlier one.
  assert.deepEqual(rows({...met,steps:[steps[0],{...steps[1],name:'Gemini'},steps[1]]}).slice(1),[['Gemini','검토했어요'],['Claude','검토했어요 · 문제 없음']])
  assert.deepEqual(peopleRows({...base,mode:'Talk'}),[])
})

test('검토와 바뀐 파일이 없는 작업은 요청과 답변이 펼쳐져 있다',async t=>{
  const {el}=await page(t,{chat:true,changed:false,baseCommit:undefined,validation:undefined,steps:[{name:'Codex',status:'완료',text:'Answer'}]})
  el('#messages .openDetails').click()
  assert.equal(el('#jobs .detail-record').open,true)
  assert.equal(el('#jobs .detail-timeline'),null)
  assert.equal(el('#jobs .detail-trace'),null)
})
