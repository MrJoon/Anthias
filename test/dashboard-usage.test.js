import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {renderMeters,usageView,dashboard,learningRecordCount,learningSummary} from '../public/dashboard.js'
import {renderSavings} from '../public/hub-ui.js'
import {report,observe} from '../server/ai/savings.js'
import {metrics} from '../server/ai/metrics.js'
import {mountLanguage,translate} from '../public/language.js'

function setup(t){
  const dom=new JSDOM('<html lang="en"><body><div id="meters"></div><div id="savings"></div><div id="usageView"></div><div id="dashboard"></div></body></html>',{url:'http://localhost/'})
  const props=['document','window','Option','localStorage','MutationObserver']
  const old=props.map(k=>Object.getOwnPropertyDescriptor(globalThis,k))
  for(const key of props)Object.defineProperty(globalThis,key,{configurable:true,value:dom.window[key]})
  t.after(()=>{
    dom.window.close()
    props.forEach((key,i)=>{if(old[i])Object.defineProperty(globalThis,key,old[i]);else delete globalThis[key]})
  })
}
test('영문 대시보드에서 요금제 한도와 5시간·주간 잔여율을 구분하고 작업 원문을 보존한다',t=>{
  setup(t)
  const root=document.getElementById('meters')
  renderMeters(root,{available:['Grok','Codex','Gemini'],jobs:[{id:1,status:'실행 중',prompt:'대기'}],
    quota:{Grok:{planRemaining:52,planResetAt:Date.now()+3600000},Codex:{five:72,week:0}}})
  const grok=root.querySelector('[data-provider=Grok]')
  assert.equal(grok.querySelectorAll('progress').length,1)
  assert.match(grok.textContent,/Plan limit.*52%/)
  assert.match(grok.textContent,/No 5-hour limit/)
  assert.equal(root.querySelectorAll('[data-provider=Codex] progress').length,2)
  assert.equal(root.querySelector('[data-provider=Codex] .tide-status').textContent,'Resting')
  assert.equal(grok.querySelector('.tide-status').textContent,'Room to spare')
  assert.match(root.querySelector('[data-provider=Gemini]').textContent,/No quota reading/)
  assert.equal(root.querySelector('.quota-tasks button span').textContent,'대기')
  let id
  window.addEventListener('anthias:detail',e=>{id=e.detail})
  root.querySelector('.quota-tasks button').click()
  assert.equal(id,1)
})

test('영문 실측 보고서는 유효 표본과 제외 사유를 보여주고 읽기 전용 접속에서는 비교 설정을 노출하지 않는다',async t=>{
  setup(t)
  localStorage.setItem('anthias.language','en')
  mountLanguage()
  const job={date:Date.now(),started:500,status:'완료',steps:[{name:'Grok',status:'완료'}]}
  const snapshot={Grok:{planRemaining:88,planResetAt:3000}}
  job.meter=observe(job,snapshot,snapshot,1200)
  const state={project:'Example',remote:true,remoteExperiment:{baseline:'score',active:true},
    metrics:metrics([job]),savings:report([job,{steps:[{name:'Codex'}],meter:{reason:'동시 실행'}}])}
  renderSavings(state,()=>{})
  usageView(document.querySelector('#usageView'),state)
  dashboard(document.querySelector('#dashboard'),state.metrics)
  await new Promise(resolve=>setImmediate(resolve))
  const panel=document.querySelector('#savings')
  assert.equal(panel.querySelector('.manage-row button'),null)
  assert.match(panel.textContent,/Concurrent runs/)
  assert.doesNotMatch(document.body.textContent,/[가-힣]/)
  panel.querySelector('[data-key=plan]').click()
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(panel.textContent,/No visible change/)
  assert.doesNotMatch(panel.textContent,/Quota per completion/)
})

test('프로젝트 설정은 작업 규칙을 담은 뒤 예산·원격 허용·공개 설정까지 표시한다',async t=>{
  setup(t)
  document.body.innerHTML='<select id="quickRepo"></select><select id="repo"></select><div id="projectManager"></div><details id="projectAdvanced"><summary><span class="more-hint"></span></summary><div id="projectAdvancedBody"></div></details><div id="settingsBackup"></div><div id="switchNotice"></div><div id="creationSettings"></div><button id="threadManage"></button>'
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  const {mountManagement}=await import('../public/manage.js')
  const project={name:'Demo',id:'a',favorite:true,policy:{rules:'Use UTF-8',tokens:3000,allowRemote:false}}
  mountManagement({projectId:'a',project:'Demo',projects:[project],providers:[]})
  assert.equal(document.querySelector('#repo option').textContent,'★ Demo')
  const open=[...document.querySelectorAll('#projectAdvanced button')].find(b=>['Project settings','프로젝트 설정'].includes(b.textContent))
  await open.onclick()
  const box=document.querySelector('dialog')
  assert.equal(box.querySelector('textarea').value,'Use UTF-8')
  assert.equal(box.querySelector('input[type=number]').value,'3000')
  assert.equal(box.querySelectorAll('input[type=checkbox]').length,2)
  assert.equal(box.querySelector('input[type=checkbox]').checked,false)
  assert(box.querySelector('button.primary'))
})

test('한도 카드는 측정 시점과 잔량 유무별 일시정지 문구를 한·영으로 정확히 표시한다',t=>{
  setup(t)
  const root=document.getElementById('meters')
  const now=Date.now()
  const until=now+15*60000
  const d=new Date(until)
  const hhmm=`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
  const state={
    available:['Codex','Gemini','Claude','Grok'],
    checkedAt:now-2*60000-10000,
    quota:{Codex:{five:40,week:25},Gemini:{five:0,week:60},Grok:{planRemaining:43}},
    paused:{
      Codex:{reason:'한도 도달',until},
      Gemini:{reason:'한도 도달',until},
      Claude:{reason:'한도 도달',until},
      Grok:{reason:'한도 도달',until}
    },
    jobs:[]
  }

  document.documentElement.lang='ko'
  renderMeters(root,state)
  assert.equal(root.querySelector('.tide-checked').textContent,'2분 전 측정')
  assert.equal(root.querySelector('[data-provider=Codex] .quota-pause').textContent,`잔량은 남아 있지만 한도 응답을 받아 ${hhmm}까지 배정하지 않습니다.`)
  assert.equal(root.querySelector('[data-provider=Grok] .quota-pause').textContent,`잔량은 남아 있지만 한도 응답을 받아 ${hhmm}까지 배정하지 않습니다.`)
  assert.equal(root.querySelector('[data-provider=Gemini] .quota-pause').textContent,`한도 응답을 받아 ${hhmm}까지 배정하지 않습니다.`)
  assert.equal(root.querySelector('[data-provider=Claude] .quota-pause').textContent,`한도 응답을 받아 ${hhmm}까지 배정하지 않습니다.`)

  document.documentElement.lang='en'
  renderMeters(root,{...state,checkedAt:now-5000,quota:{...state.quota,Grok:{planRemaining:0}},paused:{...state.paused,Claude:{reason:'인증 필요',until}}})
  assert.equal(root.querySelector('.tide-checked').textContent,'Checked just now')
  assert.equal(root.querySelector('[data-provider=Codex] .quota-pause').textContent,`Quota remains, but a rate-limit response paused assignment until ${hhmm}.`)
  assert.equal(root.querySelector('[data-provider=Grok] .quota-pause').textContent,`Paused after a rate-limit response until ${hhmm}.`)
  assert.equal(root.querySelector('[data-provider=Claude] .quota-pause').textContent,`Sign-in required; assignment paused until ${hhmm}.`)
})

test('한도 카드는 시간 비례 실효 보존 기준을 한·영으로 표시하고 보존 0·미설정은 기존처럼 생략한다',t=>{
  setup(t)
  const root=document.getElementById('meters')
  const now=Date.UTC(2026,11,13,12,0,0)
  const hour=3600*1000, day=24*hour
  const state={
    available:['Codex','Gemini','Claude','Grok'],
    quota:{
      Codex:{week:24,weekResetAt:now+12*hour},
      Gemini:{week:24,weekResetAt:now+6*day},
      Claude:{week:24},
      Grok:{planRemaining:24,planResetAt:now+12*hour}
    },
    reserve:{Codex:30,Gemini:30,Claude:30,Grok:0},
    jobs:[]
  }

  document.documentElement.lang='ko'
  renderMeters(root,state,now)
  assert.equal(root.querySelector('[data-provider=Codex] .quota-reserve').textContent,'보존 30% · 지금 2%')
  assert.equal(root.querySelector('[data-provider=Gemini] .quota-reserve').textContent,'보존 30% · 지금 26%')
  assert.equal(root.querySelector('[data-provider=Claude] .quota-reserve').textContent,'보존 30% · 지금 30%')
  assert.equal(root.querySelector('[data-provider=Grok] .quota-reserve'),null)
  assert.doesNotMatch(root.querySelector('[data-provider=Grok]').textContent,/보존/)

  document.documentElement.lang='en'
  renderMeters(root,state,now)
  assert.equal(root.querySelector('[data-provider=Codex] .quota-reserve').textContent,'Reserve 30% · now 2%')
  assert.equal(root.querySelector('[data-provider=Gemini] .quota-reserve').textContent,'Reserve 30% · now 26%')
  assert.equal(root.querySelector('[data-provider=Claude] .quota-reserve').textContent,'Reserve 30% · now 30%')
  assert.equal(root.querySelector('[data-provider=Grok] .quota-reserve'),null)
  assert.doesNotMatch(root.querySelector('[data-provider=Grok]').textContent,/Reserve/)

  const missingQuotaState={
    available:['Codex','Grok','Claude'],
    quota:{Grok:{planRemaining:24,planResetAt:now+12*hour}},
    reserve:{Codex:30,Grok:30},
    jobs:[]
  }

  document.documentElement.lang='ko'
  renderMeters(root,missingQuotaState,now)
  assert.equal(root.querySelector('[data-provider=Codex] .quota-reserve').textContent,'보존 30% · 지금 30%')
  assert.equal(root.querySelector('[data-provider=Grok] .quota-reserve').textContent,'보존 30% · 지금 2%')
  assert.equal(root.querySelector('[data-provider=Claude] .quota-reserve'),null)

  document.documentElement.lang='en'
  renderMeters(root,missingQuotaState,now)
  assert.equal(root.querySelector('[data-provider=Codex] .quota-reserve').textContent,'Reserve 30% · now 30%')
  assert.equal(root.querySelector('[data-provider=Grok] .quota-reserve').textContent,'Reserve 30% · now 2%')
  assert.equal(root.querySelector('[data-provider=Claude] .quota-reserve'),null)
})

test('대시보드 AI 카드는 사전값 없이 분야별 실제 기록 합계와 기존 개발 등급을 0건 포함 한·영으로 표시한다',t=>{
  setup(t)
  const root=document.getElementById('meters')
  const stats={
    ui:{
      Codex:{n:6,pass:6,weightSum:4.5,rework:0,signal:3,votes:3},
      Claude:{n:5,pass:4.5,weightSum:4.5,rework:0.25,signal:1.5,votes:3}
    },
    debug:{
      Codex:{n:4,pass:1.5,weightSum:3,rework:0,signal:2,votes:2}
    },
    test:{
      Claude:{n:3,pass:2.5,weightSum:3,rework:0.25,signal:1,votes:2}
    },
    review:{
      Claude:{n:2,pass:2,weightSum:1.9,rework:0,signal:0,votes:0},
      Grok:{n:0,pass:0,weightSum:0,rework:0,opinions:4,opinion:0.5}
    },
    general:{
      Gemini:{n:9,pass:2,weightSum:7.5,rework:4,signal:0,votes:0}
    }
  }
  const state={
    available:['Codex','Claude','Gemini','Grok'],
    quota:{Codex:{five:80,week:70},Claude:{five:60,week:60},Gemini:{five:50,week:50},Grok:{planRemaining:90}},
    stats,
    jobs:[]
  }

  assert.equal(learningRecordCount(stats,'Codex'),10)
  assert.equal(learningRecordCount(stats,'Claude'),10)
  assert.equal(learningRecordCount(stats,'Gemini'),9)
  assert.equal(learningRecordCount(stats,'Grok'),0)
  assert.equal(learningRecordCount(null,'Codex'),0)
  assert.deepEqual(learningSummary(state,'Claude'),{count:10,tier:'light',tierLabel:'경량'})
  assert.deepEqual(learningSummary(state,'Grok'),{count:0,tier:'lead',tierLabel:'주력'})

  document.documentElement.lang='ko'
  renderMeters(root,state)
  assert.equal(root.querySelector('[data-provider=Codex] .quota-learning').textContent,'학습 기록 10건 · 개발 등급 주력')
  assert.equal(root.querySelector('[data-provider=Claude] .quota-learning').textContent,'학습 기록 10건 · 개발 등급 경량')
  assert.equal(root.querySelector('[data-provider=Gemini] .quota-learning').textContent,'학습 기록 9건 · 개발 등급 보조')
  assert.equal(root.querySelector('[data-provider=Grok] .quota-learning').textContent,'학습 기록 0건 · 개발 등급 주력')
  assert.equal(root.querySelector('[data-provider=Grok] .quota-learning').dataset.records,'0')
  assert.equal(root.querySelector('[data-provider=Gemini] .quota-learning').dataset.tier,'support')

  document.documentElement.lang='en'
  renderMeters(root,state)
  assert.equal(root.querySelector('[data-provider=Codex] .quota-learning').textContent,'Learning: 10 records · Dev tier: Lead')
  assert.equal(root.querySelector('[data-provider=Claude] .quota-learning').textContent,'Learning: 10 records · Dev tier: Light')
  assert.equal(root.querySelector('[data-provider=Gemini] .quota-learning').textContent,'Learning: 9 records · Dev tier: Support')
  assert.equal(root.querySelector('[data-provider=Grok] .quota-learning').textContent,'Learning: 0 records · Dev tier: Lead')
  assert.doesNotMatch(root.textContent,/[가-힣]/)

  // 1건 단수 표기와 stats/tiers가 없는 빈 상태도 오류 없이 표시한다.
  renderMeters(root,{available:['Codex','Grok'],stats:{ui:{Codex:{n:1,pass:1,weightSum:1,rework:0}}}})
  assert.equal(root.querySelector('[data-provider=Codex] .quota-learning').textContent,'Learning: 1 record · Dev tier: Lead')
  assert.equal(root.querySelector('[data-provider=Grok] .quota-learning').textContent,'Learning: 0 records · Dev tier: Lead')

  // stats·tiers가 제공되지 않는 일반 원격 화면에서는 부정확한 0건 표시를 생략한다.
  renderMeters(root,{remote:true,available:['Codex'],quota:{Codex:{five:50,week:50}},jobs:[]})
  assert.equal(root.querySelector('[data-provider=Codex] .quota-learning'),null)
})

test('새 UI 문구와 동적 학습 전 배정 이유 문구가 영어로 정확히 번역된다',()=>{
  const exactPhrases=[
    '개발 등급 주력',
    '개발 등급 경량',
    '개발 등급 보조',
    '첫 실행 안내',
    '처음 시작하는 순서',
    'AI 연결',
    '쓰고 있는 AI 도구를 하나만 연결해도 시작할 수 있습니다.',
    '서버 PC의 설정에서 AI 도구의 연결을 확인하세요. 소유자 기기는 확인 암호를 넣고 직접 검사할 수 있습니다.',
    '작업할 폴더 고르기',
    'AI는 이 폴더의 마지막 커밋을 복사해서 작업합니다. 원본은 바로 바뀌지 않습니다.',
    '첫 요청 보내기',
    '질문이나 하고 싶은 일을 적어 보내세요. 여러 AI의 의견이 필요하면 토론 모드를 켜세요.',
    '작업이 끝나면 변경을 확인하세요. 반영하거나 되돌리면 그 결과가 다음 배정 학습에 쓰입니다.',
    '첫 실행 안내 닫기'
  ]
  for(const text of exactPhrases){
    const translated=translate(text)
    assert.notEqual(translated,text,`missing translation: ${text}`)
    assert.doesNotMatch(translated,/[가-힣]/,`Hangul left: ${text} -> ${translated}`)
  }

  assert.equal(translate('학습 전(기록 0건)'),'Not yet trained (0 records)')
  assert.equal(translate('학습 전(기록 1건)'),'Not yet trained (1 record)')
  assert.equal(translate('학습 전(기록 4건)'),'Not yet trained (4 records)')
  assert.equal(translate(' · 학습 전(기록 2건)'),' · Not yet trained (2 records)')
  assert.equal(
    translate('작업 적합도·잔여 한도·실행 부하 · 학습 전(기록 0건)'),
    'Task fit, remaining quota and load · Not yet trained (0 records)'
  )
  assert.equal(
    translate('작업 적합도·잔여 한도·실행 부하 · 곧 초기화 · 한도 여유 · 학습 전(기록 3건)'),
    'Task fit, remaining quota and load · Resets soon · quota to spare · Not yet trained (3 records)'
  )
  assert.equal(
    translate('작업 적합도·평가·재작업 이력 · 학습 전(기록 1건)'),
    'Task fit, ratings and rework history · Not yet trained (1 record)'
  )
  assert.equal(
    translate('사용자 우선순위 5 / 5 · 학습 전(기록 4건)'),
    'User priority 5 / 5 · Not yet trained (4 records)'
  )
  assert.equal(
    translate('학습 기록 0건 · 개발 등급 주력'),
    'Learning: 0 records · Dev tier: Lead'
  )
  assert.equal(
    translate('학습 기록 1건 · 개발 등급 보조'),
    'Learning: 1 record · Dev tier: Support'
  )
})
