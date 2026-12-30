import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {finalStep,rememberOpen,renderAnswer,renderHold,renderStageText,renderSummary,renderVerdicts} from '../public/detail.js'
import {renderReply} from '../public/prose.js'

const dom=t=>{
  const {window}=new JSDOM('<!doctype html><html lang="ko"><body><div id="jobs"></div></body></html>')
  const saved={window:globalThis.window,document:globalThis.document}
  Object.assign(globalThis,{window,document:window.document})
  t.after(()=>{Object.assign(globalThis,saved);window.close()})
  return window.document.querySelector('#jobs')
}
const job={id:'a',date:1,mode:'Review',status:'완료',prompt:'짧은 요청',steps:[
  {role:'개발',name:'Gemini',status:'완료',text:'초안'},{role:'검토',name:'Claude',status:'완료',text:'[미충족] 문서'},
  {role:'수정',name:'Gemini',status:'완료',text:'## 결과\n**완료**'},{role:'재검토',name:'Claude',status:'완료',text:'[미충족] #1 없음'}]}

test('최종 답변은 검토가 아니라 마지막 작업 결과이며 논의는 합의를 쓴다',()=>{
  assert.equal(finalStep(job).role,'수정')
  assert.equal(finalStep({steps:[{role:'합의',text:'A'},{role:'반박·보완',text:'B'}]}).text,'A')
  assert.equal(finalStep({steps:[]}),undefined)
})

test('수리 인계 이유를 한국어와 영어로 단계에 표시한다',t=>{
  const card=dom(t)
  const step={name:'Codex',handoff:{from:'Claude',reason:'테스트 실패',repair:true}}
  renderStageText(card,step,false)
  assert.equal(card.textContent,'Claude · 테스트 실패 → Codex')
  card.replaceChildren()
  document.documentElement.lang='en'
  renderStageText(card,step,false)
  assert.equal(card.textContent,'Claude · Tests failed → Codex')
})

test('차단 사유와 판정은 서버 평가만 쓰고 판정이 없으면 충족으로 표시하지 않는다',t=>{
  const card=dom(t)
  renderSummary(card,job)
  assert.equal(card.querySelector('.detail-alert'),null)
  assert.equal(renderVerdicts(card,job),undefined)
  card.replaceChildren()
  const judged={...job,note:'자동 수정 후에도 해결이 확인되지 않은 [미충족] 항목이 있어 푸시를 차단합니다.',
    quality:{evidence:{verdicts:[{status:'충족',reason:'ok'},{status:'미충족',item:'README 예시: 이전 설명',reason:'아직 <b>없음</b>'}]}}}
  renderSummary(card,judged)
  const alert=card.querySelector('.detail-alert')
  assert.match(alert.textContent,/푸시 차단 · 미충족 1건README 예시아직 <b>없음<\/b>/)
  assert(!alert.textContent.includes('이전 설명'))
  assert.match(renderVerdicts(card,judged).querySelector('summary').textContent,/충족 1미충족 1/)
})

test('최종 답변은 렌더링해 한 번만 보이고 긴 글은 접으며 단계 본문은 열 때 만든다',t=>{
  const card=dom(t)
  const final=renderAnswer(card,job)
  assert.equal(card.querySelector('.detail-answer h2 + .prose h2').textContent,'결과')
  assert.equal(card.querySelector('.detail-more'),null)
  const row=document.createElement('details')
  renderStageText(row,final,true)
  assert.equal(row.querySelector('.prose'),null)
  const other=document.createElement('details')
  renderStageText(other,job.steps[0],false)
  assert.equal(other.querySelector('.prose').textContent,'')
  other.open=true;other.dispatchEvent(new window.Event('toggle'))
  assert.equal(other.querySelector('.prose').textContent,'초안')
  const long={...job,id:'b',steps:[{role:'개발',name:'Codex',status:'완료',text:'가'.repeat(900)}]}
  renderAnswer(card,long)
  const more=card.querySelector('.detail-more')
  assert.equal(more.getAttribute('aria-expanded'),'false')
  more.click()
  assert.equal(more.textContent,'접기')
  card.replaceChildren();renderAnswer(card,long)
  assert.equal(card.querySelector('.detail-more').getAttribute('aria-expanded'),'true')
  assert.equal(renderAnswer(card,{...job,status:'실행 중'}),undefined)
})

test('펼침 상태는 갱신 후에도 유지되고 새로 실행된 단계만 한 번 자동으로 펼친다',t=>{
  const list=dom(t)
  const paint=live=>{
    const keep=rememberOpen(list);list.replaceChildren()
    const d=document.createElement('details');d.id='s';list.append(d);keep(d,live);return d
  }
  assert.equal(paint(false).open,false)
  const started=paint(true)
  assert.equal(started.open,true)
  started.open=false
  assert.equal(paint(true).open,false)
  const opened=paint(false);opened.open=true
  assert.equal(paint(false).open,true)
})

test('판정 태그는 줄마다 라벨이 되고 로컬 파일 링크는 이름만 남는다',t=>{
  const root=dom(t)
  renderReply(root,'[충족] #1 확인\n**[미충족]** 문서\n- [결정] 유지\n본문 [충족] 언급\n```\n[충족] 코드\n```\n[a.js](file:///tmp/x/a.js) [링크](https://example.com)')
  assert.deepEqual([...root.querySelectorAll('.verdict')].map(n=>n.textContent),['충족','미충족','결정'])
  assert.match(root.querySelector('pre').textContent,/\[충족\] 코드/)
  assert.equal(root.lastElementChild.textContent,'a.js [링크](https://example.com)')
})

test('미검증 변경과 독립 검토 없는 위험 작업은 통과와 구분해 표시하고 영문도 번역한다',t=>{
  const card=dom(t)
  const unverified={...job,validation:{ok:true,unverified:true,checked:0,summary:'미검증: 변경 파일이 있지만 구문 검사 대상(JS/JSON)이 없고 프로젝트 테스트도 실행되지 않았습니다.'}}
  renderSummary(card,unverified)
  assert.match(card.querySelector('.detail-alert').textContent,/미검증/)
  assert(!card.querySelector('.detail-alert').textContent.includes('검증 통과'))

  card.replaceChildren()
  const risky={id:'r',date:1,mode:'Auto',status:'완료',risky:true,prompt:'결제 수정',steps:[{role:'개발',name:'Codex',status:'완료',text:'ok'}]}
  renderSummary(card,risky)
  assert.match(card.querySelector('.detail-head').textContent,/위험 작업/)
  assert.match(card.querySelector('.detail-alert').textContent,/독립 검토/)

  document.documentElement.lang='en'
  card.replaceChildren()
  renderSummary(card,unverified)
  assert.match(card.querySelector('.detail-alert').textContent,/Unverified/)
  card.replaceChildren()
  renderSummary(card,risky)
  assert.match(card.querySelector('.detail-head').textContent,/Risky task/)
  assert.match(card.querySelector('.detail-alert').textContent,/Independent review required/)
})

test('보완 필요·미검증 배지는 경고 톤을 쓰고 미확인 항목은 펼치지 않아도 최대 3건과 외 N건을 표시한다',t=>{
  const card=dom(t)
  const unmet={...job,quality:{evidence:{verdicts:[
    {status:'미충족',item:'항목 A',reason:'미충족 사유'},
    {status:'미확인',item:'확인 1',reason:'미확인 사유 1'},
    {status:'미확인',item:'확인 2',reason:'미확인 사유 2'},
    {status:'미확인',item:'확인 3',reason:'미확인 사유 3'},
    {status:'미확인',item:'확인 4',reason:'미확인 사유 4'},
    {status:'미확인',item:'확인 5',reason:'미확인 사유 5'}
  ]}},validation:{ok:true,unverified:true}}
  renderSummary(card,unmet)
  const status=card.querySelector('.detail-status')
  assert.equal(status.textContent,'보완 필요')
  assert(status.classList.contains('is-warn'))
  const soft=card.querySelector('.detail-alert.is-soft')
  assert(soft)
  assert.equal(soft.closest('details'),null)
  assert.equal(soft.querySelector('b').textContent,'미확인 항목 5건')
  assert.equal(soft.querySelectorAll('ul li').length,3)
  assert.equal(soft.querySelector('p').textContent,'외 2건')

  card.replaceChildren()
  const threeUnknown={...job,quality:{evidence:{verdicts:[
    {status:'미확인',item:'확인 1',reason:'사유 1'},
    {status:'미확인',item:'확인 2',reason:'사유 2'},
    {status:'미확인',item:'확인 3',reason:'사유 3'}
  ]}},validation:{ok:true,unverified:true}}
  renderSummary(card,threeUnknown)
  assert.equal(card.querySelector('.detail-status').textContent,'미검증')
  assert(card.querySelector('.detail-status').classList.contains('is-warn'))
  assert.equal(card.querySelectorAll('.detail-alert.is-soft ul li').length,3)
  assert.equal(card.querySelector('.detail-alert.is-soft p'),null)

  document.documentElement.lang='en'
  card.replaceChildren()
  renderSummary(card,unmet)
  assert.equal(card.querySelector('.detail-status').textContent,'Needs fixes')
  assert.equal(card.querySelector('.detail-alert.is-soft b').textContent,'5 unconfirmed items')
  assert.equal(card.querySelector('.detail-alert.is-soft p').textContent,'and 2 more')
})

test('통합 보류 작업은 충돌 파일과 레인별 변경 파일, 폴더를 한/영으로 보여 준다',t=>{
  const card=dom(t)
  const held={...job,status:'통합 보류',note:'통합 충돌로 작업 폴더를 보존했습니다: a.js (레인 1 ‘화면’, 레인 2 ‘문서’)',hold:{
    conflicts:[{file:'a.js',lanes:[1,2]}],
    lanes:[{lane:1,title:'화면',dir:'/work/1',files:['a.js','<b>.js']},{lane:2,title:'문서',files:[]},{lane:3,title:'기타',files:null}]}}
  assert.equal(renderHold(card,job),undefined)
  assert.equal(renderHold(card,{...held,hold:undefined}),undefined)
  const box=renderHold(card,held)
  assert.equal(box.querySelector('li').textContent,'a.js · 레인 1, 레인 2')
  assert.match(box.textContent,/레인 1 · 화면변경 파일 2개: a\.js, <b>\.js\/work\/1/)
  assert.match(box.textContent,/레인 2 · 문서변경된 파일이 없습니다\./)
  assert.match(box.textContent,/변경 파일을 확인할 수 없습니다/)
  assert.equal(box.querySelectorAll('code').length,1)

  document.documentElement.lang='en'
  card.replaceChildren()
  renderSummary(card,held)
  assert.equal(card.querySelector('.detail-status').textContent,'Merge on hold')
  assert.equal(card.querySelector('.detail-alert p').textContent,'Merge conflict. The task folders were kept: a.js (lane 1 ‘화면’, lane 2 ‘문서’)')
  assert.match(renderHold(card,held).textContent,/^Conflicting filesa\.js · Lane 1, Lane 2Lane results that were not mergedLane 1 · 화면2 changed files: a\.js/)
})

test('곧 초기화될 한도로 배정이 바뀐 작업만 상세 요약에 이유를 한/영으로 표시한다',t=>{
  const card=dom(t)
  const routed={...job,routing:{name:'Grok',reason:'작업 적합도·잔여 한도·실행 부하 · 곧 초기화 · 한도 여유',resetsSoon:true}}
  renderSummary(card,routed)
  assert.match(card.querySelector('.detail-head').textContent,/Grok · 곧 초기화 · 한도 여유/)
  card.replaceChildren()
  renderSummary(card,{...job,routing:{name:'Grok',reason:'작업 적합도·잔여 한도·실행 부하'}})
  assert(!card.querySelector('.detail-head').textContent.includes('Grok'))

  document.documentElement.lang='en'
  card.replaceChildren()
  renderSummary(card,routed)
  assert.match(card.querySelector('.detail-head').textContent,/Grok · Resets soon · quota to spare/)
})

test('작업 상세 요약은 실행된 작업 강도(job.depth)를 한/영으로 표시한다',t=>{
  const card=dom(t)
  renderSummary(card,{...job,depth:'lean'})
  assert(card.querySelector('.detail-head').textContent.includes('작업 강도 · 빠르게'))

  document.documentElement.lang='en'
  card.replaceChildren()
  renderSummary(card,{...job,depth:'lean'})
  assert(card.querySelector('.detail-head').textContent.includes('Work depth · Fast'))
  assert(!card.querySelector('.detail-head').textContent.includes('Economy'))
})
