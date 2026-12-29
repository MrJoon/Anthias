import test from 'node:test'
import codex from '../providers/codex.js'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {metrics} from '../server/ai/metrics.js'
import {aggregateLocalModels,aggregateLocalTrend,renderLocalUsage,renderMeters} from '../public/dashboard.js'

const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
let bootSeq=0

function sampleLocalUsage(){
  return {
    scannedAt:new Date(2026,11,16,12,30).getTime(),
    days:['2026-12-10','2026-12-11','2026-12-12','2026-12-13','2026-12-14','2026-12-15','2026-12-16'],
    weeks:['2026-11-23','2026-11-30','2026-12-07','2026-12-14'],
    sources:{
      Claude:{status:'ok'},
      Codex:{status:'ok'},
      Gemini:{status:'ok'},
      Grok:{status:'missing'}
    },
    models:[
      {
        name:'Claude',
        model:'claude-opus-5-6',
        daily:[null,null,null,null,{total:6000,anthias:4000,direct:2000,cached:1500},null,{total:4000,anthias:1000,direct:3000,cached:500}],
        weekly:[null,null,{total:20000,anthias:12000,direct:8000,cached:5000},{total:10000,anthias:5000,direct:5000,cached:2000}]
      },
      {
        name:'Codex',
        model:'gpt-6.2-sol',
        daily:[null,null,null,null,null,{total:2500,anthias:1500,direct:1000,cached:400,unmeasured:2},null],
        weekly:[null,null,null,{total:2500,anthias:1500,direct:1000,cached:400,unmeasured:2}]
      },
      {
        name:'Gemini',
        model:'gemini-4-neon',
        daily:[null,null,null,null,null,null,{total:330,anthias:550,direct:-220,cached:100,mismatch:true}],
        weekly:[null,null,null,{total:330,anthias:550,direct:-220,cached:100,mismatch:true}]
      },
      {
        name:'Grok',
        model:'grok-4.7',
        daily:[null,null,null,null,null,null,{total:null,anthias:900,direct:null,cached:null}],
        weekly:[null,null,null,{total:null,anthias:900,direct:null,cached:null}]
      }
    ]
  }
}

async function boot(t,{lang='ko',codexStatus='사용 가능'}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const now=Date.now()
  const jobs=[{id:'j1',prompt:'Improve the status screen',mode:'Auto',status:'실행 중',date:now,steps:[{name:'Claude',role:'개발',status:'실행 중'}]}]
  // The same shape as the server sends, including periods without any request.
  const {periods}=metrics(jobs,now)
  const base={
    remote:false,
    projectId:'p1',
    project:'anthias-app',
    defaultProjectId:'p1',
    sourceDirty:{count:2,files:['a.js','b.js']},
    projects:[
      {id:'p1',name:'anthias-app',root:'/Users/test/anthias-app',favorite:true},
      {id:'p2',name:'docs-site',root:'/Users/test/docs-site',favorite:false}
    ],
    projectSummary:[
      {id:'p1',name:'anthias-app',running:1,active:1,attention:0,applied:2,periods},
      {id:'p2',name:'docs-site',running:0,active:0,attention:1,applied:0,periods:metrics([],now).periods}
    ],
    available:['Claude','Codex','Grok'],
    order:['Claude','Codex','Grok'],
    providers:[
      {name:'Claude',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true},
      {name:'Codex',installed:true,enabled:true,ready:codexStatus==='사용 가능',status:codexStatus,canTest:false},
      {name:'Gemini',installed:true,enabled:true,ready:false,status:'로그인 필요',canTest:true},
      {name:'Grok',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true}
    ],
    quota:{
      Claude:{five:82,fiveResetAt:now+2*3600000,week:64,weekResetAt:now+3*86400000},
      Codex:{five:18,fiveResetAt:now+3600000,week:24,weekResetAt:now+6*86400000},
      Grok:{planRemaining:55,planResetAt:now+4*3600000}
    },
    reserve:{Claude:0,Codex:30,Gemini:0,Grok:0},
    localUsage:sampleLocalUsage(),
    metrics:metrics(jobs,now),
    savings:{observed:{Codex:{five:{seen:0,count:0},week:{seen:0,count:0}}},results:{},plan:{seen:0,count:0}},
    quotaTrend:{Claude:{series:[[now-3600000,90],[now,82]],projection:null}},
    preferred:{},stats:{},slack:{},depth:'standard',effort:'auto',
    routingPolicy:{auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
    jobs
  }
  const posts=[],reads=[],ui={window,state:base,posts,reads,refuse:false}
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,CustomEvent:window.CustomEvent,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    confirm:()=>true,
    fetch:async(url,init={})=>{
      if(init.method==='POST'){
        const body=JSON.parse(init.body)
        posts.push({url,body})
        if(ui.refuse)return Response.json({},{status:409})
        if(url==='/providers'&&body.action==='reserve'){
          base.reserve={...(base.reserve||{}),[body.name]:body.percent}
        }
        return Response.json({})
      }
      reads.push(url)
      if(url==='/files')return Response.json({branch:'feature/ui'})
      return Response.json(base)
    }
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,v] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v})
  t.after(async()=>{
    await delay(20)
    for(const [k,d] of old)d?Object.defineProperty(globalThis,k,d):delete globalThis[k]
    window.close()
  })
  await import('../public/app.js?phase4-'+(++bootSeq))
  const el=s=>window.document.querySelector(s)
  const all=s=>[...window.document.querySelectorAll(s)]
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  await delay(10)
  return Object.assign(ui,{el,all})
}

test('현황: 한도 카드가 5시간·주간·Grok 요금제·재충전 시각·상태 칩과 20% 빨강을 표시한다',t=>{
  const dom=new JSDOM('<html lang="ko"><body><div id="meters"></div></body></html>',{url:'http://localhost/'})
  t.after(()=>dom.window.close())
  const now=new Date(2026,11,16,12,0).getTime()
  const root=dom.window.document.getElementById('meters')
  renderMeters(root,{
    available:['Claude','Codex','Gemini','Grok'],
    quota:{
      Claude:{five:82,fiveResetAt:new Date(2026,11,16,15,30).getTime(),week:64,weekResetAt:new Date(2026,11,20,9,0).getTime()},
      Codex:{five:18,fiveResetAt:new Date(2026,11,16,14,0).getTime(),week:24,weekResetAt:now+6*86400000},
      Gemini:{five:0,fiveResetAt:new Date(2026,11,16,16,15).getTime(),week:40},
      Grok:{planRemaining:55,planResetAt:new Date(2026,11,16,20,45).getTime()}
    },
    reserve:{Codex:30},
    jobs:[]
  },now)

  const card=name=>root.querySelector(`[data-provider=${name}]`)
  assert.equal(card('Claude').querySelector('.tide-status').textContent,'여유 있어요')
  assert.equal(card('Claude').querySelectorAll('.quota-caption').length,2)
  assert.equal(card('Claude').querySelector('.quota-reset').textContent,'15:30에 다시 채워져요')

  // Codex is held by reserve (24% <= ~26% effective reserve) and five <= 20% is red
  assert.equal(card('Codex').querySelector('.tide-status').textContent,'쉬는 중이에요')
  assert.equal(card('Codex').querySelector('progress').dataset.low,'true')

  // Gemini has 0% left -> resting
  assert.equal(card('Gemini').querySelector('.tide-status').textContent,'쉬는 중이에요')

  // Grok shows 1 row "요금제 한도" and note that it has no 5-hour limit
  assert.equal(card('Grok').querySelectorAll('.quota-caption').length,1)
  assert.equal(card('Grok').querySelector('.quota-caption small').textContent,'요금제 한도')
  assert.equal(card('Grok').querySelector('.quota-reset').textContent,'20:45에 다시 채워져요')
  assert.equal(card('Grok').querySelector('.quota-plan-note').textContent,'5시간 한도가 없어요')
  assert.equal(card('Grok').querySelector('.tide-status').textContent,'여유 있어요')

  // Nothing measured: never claim that there is room
  renderMeters(root,{available:['Claude'],quota:{},jobs:[]},now)
  assert.equal(card('Claude').querySelector('.tide-status').textContent,'대기')
  assert.equal(card('Claude').querySelector('.quota-missing').textContent,'한도 미측정')
})

test('사용량 카드: localUsage 차트·AI별 추이·표·툴팁·불일치·미측정·출처·각주를 표시하고 원격에서는 숨긴다',t=>{
  const dom=new JSDOM('<html lang="ko"><body><section id="localUsage" hidden></section></body></html>',{url:'http://localhost/'})
  t.after(()=>dom.window.close())
  const root=dom.window.document.getElementById('localUsage')
  const usage=sampleLocalUsage()

  // Hidden when absent or remote
  renderLocalUsage(root,{remote:false,localUsage:null})
  assert.equal(root.hidden,true)
  renderLocalUsage(root,{remote:true,localUsage:usage})
  assert.equal(root.hidden,true)

  // Shown for local/owner
  renderLocalUsage(root,{remote:false,localUsage:usage})
  assert.equal(root.hidden,false)
  assert.match(root.textContent,/이 PC 기록/)
  assert.match(root.textContent,/Anthias/)
  assert.match(root.textContent,/직접 사용/)

  // Sorted descending by total: Claude (10,000) -> Codex (2,500) -> Grok (900) -> Gemini (330/550)
  const rows=[...root.querySelectorAll('.lu-model-row')]
  assert.deepEqual(rows.map(r=>r.dataset.model),['claude-opus-5-6','gpt-6.2-sol','grok-4.7','gemini-4-neon'])
  // The models are grouped by AI, and each group says what is counted
  const groups=[...root.querySelectorAll('.lu-group')]
  assert.deepEqual(groups.map(g=>g.querySelector('h3').textContent),['Claude','Codex','Grok','Gemini'])
  assert.equal(groups[0].querySelector('.lu-group-head small').textContent,'Anthias + 이 PC의 Claude Code')
  assert.ok(groups[0].contains(rows[0]))
  assert.match(rows[0].querySelector('.lu-model-val').textContent,/10k.*Anthias 50%/)
  // Mismatch never clamped
  const gemRow=rows.find(r=>r.dataset.ai==='Gemini')
  assert.match(gemRow.textContent,/집계 불일치/)
  gemRow.dispatchEvent(new dom.window.Event('focus'))
  assert.equal(root.querySelector('.lu-tooltip').hidden,false)
  assert.match(root.querySelector('.lu-tooltip').textContent,/-220 토큰.*집계 불일치/)
  assert.match(root.querySelector('.lu-tooltip').textContent,/캐시 읽기 \(별도\): 100 토큰/)
  assert.match(gemRow.getAttribute('aria-label'),/-220 토큰.*캐시 읽기 \(별도\): 100 토큰/)
  gemRow.dispatchEvent(new dom.window.Event('blur'))
  assert.equal(root.querySelector('.lu-tooltip').hidden,true)

  // Unmeasured note, missing source notice, and footnote
  assert.match(root.querySelector('.lu-unmeasured-notice').textContent,/2건은 Anthias 몫에서 빠져.*직접 사용/)
  assert.match(root.querySelector('.lu-source-notice').textContent,/Grok: 로그 폴더 없음/)
  assert.match(root.querySelector('.lu-footnote').textContent,/CLI 로그만 집계.*캐시는 따로 표시.*웹·휴대폰 앱·다른 PC.*구독 한도와는 별개/)

  // Switch to AI별 추이 -> 4 small multiples with independent axes; the style sheet widens the days to 44px on phones
  root.querySelector('[data-usage-view=trend]').click()
  assert.equal(dom.window.document.activeElement,root.querySelector('[data-usage-view=trend]'))
  const multiples=[...root.querySelectorAll('.lu-multiple')]
  assert.equal(multiples.length,4)
  assert.deepEqual(multiples.map(m=>m.dataset.ai),['Claude','Codex','Gemini','Grok'])
  assert.notEqual(multiples[0].dataset.axisMax,multiples[1].dataset.axisMax)
  assert.match(multiples[2].textContent,/집계 불일치/)
  assert.match(multiples[3].textContent,/로그 폴더 없음/)
  const dailySvg=multiples[0].querySelector('.lu-chart-scroll .lu-vbar-svg')
  assert.ok(dailySvg)
  assert.equal(dailySvg.getAttribute('data-cols'),'7')
  assert.equal(dailySvg.getAttribute('viewBox'),'0 0 234 148')
  const dailyHits=[...multiples[0].querySelectorAll('.lu-col .lu-hit')]
  assert.equal(dailyHits.length,7)
  for(const hit of dailyHits){
    assert.equal(Number(hit.getAttribute('width')),28)
    assert.ok(Number(hit.getAttribute('height'))>=44)
  }

  // Switch period to 4주
  root.querySelector('[data-usage-period=weekly]').click()
  assert.equal(root.querySelector('[data-usage-period=weekly]').getAttribute('aria-pressed'),'true')
  const weeklyCols=[...root.querySelectorAll('.lu-multiple[data-ai=Claude] .lu-col')]
  assert.equal(weeklyCols.length,4)
  for(const col of weeklyCols){
    const hit=col.querySelector('.lu-hit')
    assert.ok(Number(hit.getAttribute('width'))>=44)
    assert.ok(Number(hit.getAttribute('height'))>=44)
  }

  // Table view toggle shows exact numbers (never clamps -220)
  root.querySelector('[data-usage-table]').click()
  assert.equal(root.querySelector('[data-usage-table]').getAttribute('aria-pressed'),'true')
  assert.ok(root.querySelector('.lu-table'))
  assert.match(root.querySelector('.lu-table').textContent,/-220/)
  assert.match(root.querySelector('.lu-table').textContent,/집계 불일치/)

  // Switch back to 모델별 table view -> 4주 totals include 30,000 for Claude
  root.querySelector('[data-usage-view=models]').click()
  assert.match(root.querySelector('.lu-table').textContent,/30,000/)

  // Pure helper checks
  const models=aggregateLocalModels(usage,'daily')
  assert.equal(models.find(m=>m.name==='Gemini').direct,-220)
  const trend=aggregateLocalTrend(usage,'daily')
  assert.equal(trend.length,4)

  // English mode leaves no Hangul
  dom.window.document.documentElement.lang='en'
  renderLocalUsage(root,{remote:false,localUsage:usage})
  assert.doesNotMatch(root.textContent,HANGUL)
})

test('현황·프로젝트·설정 전체 화면 통합: 자세히 접힘, 프로젝트 카드, 설정 5개 분류와 보존 켜기/끄기',async t=>{
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const ui=await boot(t,{lang})
    const ko=lang==='ko'

    // 1. 현황: 한도 카드 → 사용량 → 접힌 줄 순서. 진행 중 작업, 이번 주 한 일, 알림도 접힌 줄에 있음
    ui.el('[data-screen=dash]').click()
    assert.equal(ui.el('#dashLead').hidden,false)
    assert.equal(ui.el('#localUsage').hidden,false)
    assert.deepEqual([...ui.el('#dashPage').children].filter(n=>!n.hidden).map(n=>n.id||n.className),['page-head','meters','localUsage','dashMore'])
    assert.equal(ui.el('#meters .quota-tasks'),null)
    for(const [row,inside] of [['#dashWork','#dashTasks .quota-tasks'],['#dashWork','#monitor'],['#dashWeek','#weekSummary'],['#dashNotify','#alerts']]){
      assert.equal(ui.el(row).open,false,row)
      assert.equal(ui.el(row).hidden,false,row)
      assert.ok(ui.el(row).contains(ui.el(inside)),inside)
    }
    // The closed row still says that something is running
    assert.equal(ui.el('#workHint').textContent,ko?'실행 중 1건':'1 running')
    assert.match(ui.el('#weekHint').textContent,ko?/^요청 1건 · 반영 0건$/:/^1 requested · 0 applied$/)
    assert.equal(ui.el('#dashStatsDetails').open,false)
    assert.equal(ui.el('#savingsDetails').open,false)
    assert.equal(ui.el('#dashHistory').open,false)

    // 2. 프로젝트: 상단 기존 폴더 등록(primary) + 새 프로젝트 만들기, 현재 프로젝트 카드, 다른 프로젝트 카드, 자세히 경고
    // The branch is read only when the screen opens.
    assert(!ui.reads.includes('/files'))
    ui.el('[data-screen=tools]').click()
    for(let i=0;i<50&&(!ui.reads.includes('/files')||ui.el('#currentProjectBranch').hidden);i++)await delay(10)
    assert.equal(ui.reads.filter(url=>url==='/files').length,1)
    assert.equal(ui.el('#addRepo').classList.contains('light'),false)
    assert.equal(ui.el('#newProjectTop').hidden,false)
    const curCard=ui.el('.project-current-card')
    assert.ok(curCard)
    assert.match(curCard.textContent,/anthias-app/)
    assert.match(curCard.textContent,/\/Users\/test\/anthias-app/)
    assert.match(curCard.textContent,/feature\/ui/)
    assert.match(curCard.textContent,ko?/지금 쓰는 중/:/In use now/)
    assert.equal(curCard.querySelector('.project-status').textContent,ko?'저장 안 한 변경 2개 · AI는 마지막 커밋에서 시작해요':'2 unsaved changes · AIs start from the last commit')
    assert.equal(curCard.querySelector('.project-running').textContent,ko?'진행 중인 작업1개':'Running tasks1')
    assert.equal(curCard.querySelector('button'),null)
    assert.ok(ui.el('#toolsPage .page-head').contains(ui.el('#addRepo')))
    // Current project, the others, then the closed rows with everything else inside
    assert.deepEqual([...ui.el('#projectManager').children].map(n=>n.id||n.className),['project-current-card','project-other-section','projectCopies'])
    // Two closed rows only: the design request and the tools are inside Advanced
    assert.deepEqual(ui.all('#toolsPage>details,#projectManager>details').map(n=>n.id),['projectCopies','projectAdvanced'])
    for(const id of ['#designRequest','#projectToolsDetails'])assert.ok(ui.el('#projectAdvanced').contains(ui.el(id)),id)
    ui.el('#projectAdvanced').open=true
    await delay(5)
    assert.equal(ui.el('#projectManager').dataset.advOpen,'yes')
    ui.el('#projectAdvanced').open=false
    await delay(5)
    assert.equal(ui.el('#projectManager').dataset.advOpen,'no')
    ui.el('#openProjectTools').click()
    assert.ok(ui.el('#projectAdvanced').open&&ui.el('#projectToolsDetails').open)
    ui.el('#projectAdvanced').open=ui.el('#projectToolsDetails').open=false
    const uploads=ui.all('#projectAdvanced button').map(n=>n.textContent)
    for(const label of ko?['파일 업로드','프로젝트 설정']:['Upload files','Project settings'])assert.ok(uploads.includes(label),label)
    assert.equal(ui.el('#projectToolsDetails').open,false)
    for(const id of ['#explorer','#devTools','#delivery','#workspaceHub'])assert.ok(ui.el('#projectToolsDetails').contains(ui.el(id)),id)
    const otherCards=ui.all('.project-card')
    assert.equal(otherCards.length,1)
    assert.equal(otherCards[0].querySelector('.project-card-status').textContent,ko?'확인 필요 1건':'1 need attention')
    assert.match(otherCards[0].querySelector('.project-switch-btn').textContent,ko?/이 프로젝트로 바꾸기/:/Switch to this project/)
    assert.equal(ui.el('#projectAdvanced').open,false)
    assert.equal(ui.el('#projectCopies').open,false)
    assert.match(ui.el('#projectCopies .project-clean-warn').textContent,ko?/재개할 수 없습니다/:/cannot be resumed/)

    // 3. 설정: 5개 그룹, AI 연결 상태 점·연결하기, 작업 방식 빠르게/보통/꼼꼼하게 + 보존 on/off, 고급 안에 키·기기·배정·다른 PC
    ui.el('[data-screen=prefs]').click()
    assert.equal(ui.all('#prefsNav [data-prefs-group]').length,5)
    assert.match(ui.el('#prefsGroupAi #prefsLead').textContent,ko?/함께 일할 AI/:/\w/)
    assert.equal(ui.el('#connections [data-provider=Claude] .ai-dot').dataset.state,'ready')
    assert.equal(ui.el('#connections [data-provider=Gemini] .ai-dot').dataset.state,'warn')
    const gemini=ui.el('#connections [data-provider=Gemini]'),connect=gemini.querySelector('.ai-connect-btn')
    assert.equal(ui.el('#connections [data-provider=Claude] .ai-login-state').textContent,ko?'Claude Code · 로그인됨':'Claude Code · Signed in')
    assert.equal(ui.el('#connections [data-provider=Claude] button'),null)
    assert.equal(gemini.querySelector('.ai-login-state').textContent,ko?'로그인이 필요해요':'Sign-in needed')
    assert.ok(gemini.classList.contains('needs-connect'))
    // The guide, the test and the toggle of an AI that is not connected come with the button
    connect.click()
    assert.ok(gemini.classList.contains('is-open'))
    assert.equal(gemini.querySelector('.ai-connect-guide').hidden,false)
    assert.ok(gemini.querySelector('.ai-connect-guide button'))
    connect.click()
    assert.equal(gemini.querySelector('.ai-connect-guide').hidden,true)
    // Everything else about AIs is one click away
    assert.equal(ui.el('#aiMore').open,false)
    for(const id of ['#rescan','#preferred','#conductor','#connectionTests'])assert.ok(ui.el('#aiMore').contains(ui.el(id)),id)
    assert.equal(ui.all('#connectionTests button').length,2)
    assert.equal(ui.el('#connectionsBusy').hidden,false)
    assert.equal(ui.el('#workDepthDesc').textContent,ui.el('[data-depth=standard] .depth-desc').textContent)
    assert.equal(ui.all('#connections select').length,0)
    assert.ok(ui.el('#reserveAdvanced select'))
    assert.deepEqual(ui.all('#workDepthGroup .depth-plain').map(n=>n.textContent),ko?['빠르게','보통','꼼꼼하게']:['Fast','Medium','Careful'])
    assert.equal(ui.el('#workReservePanel').hidden,false)
    assert.equal(ui.el('#reserveToggle').checked,true)
    assert.ok(ui.el('#advancedSettings').contains(ui.el('#access')))
    assert.ok(ui.el('#advancedSettings').contains(ui.el('#advancedDevices')))
    assert.ok(ui.el('#advancedSettings').contains(ui.el('#routingAdvanced')))
    assert.ok(ui.el('#advancedSettings').contains(ui.el('#pcPanel')))

    // A refused change redraws the list alone and keeps the cards and the reserve controls in place
    ui.state.jobs=[]
    ui.window.dispatchEvent(new ui.window.Event('online'))
    await delay(20)
    ui.refuse=true
    const use=ui.el('#connections [data-provider=Claude] input')
    use.checked=false
    await use.onchange()
    await delay(10)
    ui.refuse=false
    assert.equal(ui.el('#connections [data-provider=Claude] .ai-dot').dataset.state,'ready')
    assert.equal(ui.all('#connections select').length,0)
    assert.equal(ui.all('#reserveAdvanced strong').length,4)

    // Toggle reserve off -> posts percent:0 for Codex
    const toggle=ui.el('#reserveToggle')
    toggle.checked=false
    await toggle.onchange()
    assert.deepEqual(ui.posts.find(p=>p.url==='/providers'&&p.body.action==='reserve')?.body,{action:'reserve',name:'Codex',percent:0})

    if(!ko){
      await delay(10)
      for(const id of ['#dashPage','#toolsPage','#prefsPage']){
        const clone=ui.el(id).cloneNode(true)
        for(const node of clone.querySelectorAll('[translate=no],.quota-tasks,.week-prompt,#signal'))node.remove()
        assert.doesNotMatch(clone.textContent,HANGUL,id)
      }
    }
  })
})

test('현황: 하는 일이 없으면 작업 줄을 숨기고, 한도 카드의 더 보기는 다시 그려도 열려 있다',t=>{
  const dom=new JSDOM('<html lang="ko"><body><div id="meters"></div><details id="dashWork"><summary><span id="workHint"></span></summary><div id="dashTasks"></div></details></body></html>',{url:'http://localhost/'})
  t.after(()=>dom.window.close())
  const doc=dom.window.document,root=doc.getElementById('meters')
  const state={available:['Claude','Codex'],quota:{Claude:{five:82,week:64},Codex:{five:90,week:12}},reserve:{Codex:30},jobs:[]}
  renderMeters(root,state)
  assert.equal(doc.getElementById('dashWork').hidden,true)
  const card=name=>root.querySelector(`[data-provider=${name}]`)
  // Each limit is one block: name, what is left, the bar, then the refill time
  assert.equal(card('Claude').querySelector('.quota-caption').textContent,'5시간82% 남음')
  assert.ok(card('Claude').querySelector('.quota-caption progress'))
  assert.equal(card('Codex').querySelector('.quota-rest').textContent,'남겨 두는 몫에 닿아 쉬어요')
  assert.ok(card('Codex').querySelector('.tide-more .quota-reserve'))
  card('Codex').querySelector('.tide-more').open=true
  renderMeters(root,{...state,jobs:[{id:'a',status:'대기열',prompt:'x'},{id:'b',status:'승인 대기',prompt:'y'}]})
  assert.equal(card('Codex').querySelector('.tide-more').open,true)
  assert.equal(card('Claude').querySelector('.tide-more').open,false)
  assert.equal(doc.getElementById('dashWork').hidden,false)
  assert.equal(doc.getElementById('workHint').textContent,'대기열 1건 · 확인할 작업 1건')
  assert.equal(doc.querySelectorAll('#dashTasks .quota-tasks button').length,1)
})

for(const lang of ['ko','en']){
  test(`설정: 로그인하지 않은 Codex도 같은 안내와 연결 버튼을 보여 준다 (${lang})`,async t=>{
    const codexStatus=codex.status('Not logged',null)
    assert.equal(codexStatus,'로그인 확인 필요')
    const ui=await boot(t,{lang,codexStatus}),row=ui.el('#connections [data-provider=Codex]')
    assert.equal(row.querySelector('.ai-login-state').textContent,lang==='ko'?'로그인이 필요해요':'Sign-in needed')
    assert.ok(row.querySelector('.ai-connect-btn'))
    assert.equal(row.querySelector('.ai-dot').dataset.state,'warn')
  })
}
