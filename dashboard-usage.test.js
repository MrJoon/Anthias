import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {renderMeters,usageView,dashboard} from './public/dashboard.js'
import {renderSavings} from './public/hub-ui.js'
import {report,observe} from './savings.js'
import {metrics} from './metrics.js'
import {mountLanguage} from './public/language.js'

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
  assert.match(grok.textContent,/Plan left.*52%/)
  assert.equal(root.querySelectorAll('[data-provider=Codex] progress').length,2)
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
  document.body.innerHTML='<select id="quickRepo"></select><select id="repo"></select><div id="projectManager"></div><div id="settingsBackup"></div><div id="switchNotice"></div><div id="creationSettings"></div><button id="threadManage"></button>'
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  const {mountManagement}=await import('./public/manage.js')
  const project={name:'Demo',id:'a',favorite:true,policy:{rules:'Use UTF-8',tokens:3000,allowRemote:false}}
  mountManagement({projectId:'a',project:'Demo',projects:[project],providers:[]})
  assert.equal(document.querySelector('#repo option').textContent,'★ Demo')
  const open=[...document.querySelectorAll('#projectManager button')].find(b=>['Project settings','프로젝트 설정'].includes(b.textContent))
  await open.onclick()
  const box=document.querySelector('dialog')
  assert.equal(box.querySelector('textarea').value,'Use UTF-8')
  assert.equal(box.querySelector('input[type=number]').value,'3000')
  assert.equal(box.querySelectorAll('input[type=checkbox]').length,2)
  assert.equal(box.querySelector('input[type=checkbox]').checked,false)
  assert(box.querySelector('button.primary'))
})

test('한도 카드는 측정 시점과 잔량 유무별 일시중지 문구를 한·영으로 정확히 표시한다',t=>{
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
