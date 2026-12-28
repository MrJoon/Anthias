import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'
import postcss from 'postcss'
import {CONTEXT_DECISION_LABELS,contextInfoLine,renderSummary} from '../public/detail.js'
import {translate} from '../public/language.js'

function dom(t,lang='ko'){
  const {window}=new JSDOM(`<!doctype html><html lang="${lang}"><body><div id="jobs"></div></body></html>`)
  const saved={window:globalThis.window,document:globalThis.document}
  Object.assign(globalThis,{window,document:window.document})
  t.after(()=>{Object.assign(globalThis,saved);window.close()})
  return window.document.querySelector('#jobs')
}
const job=(contextInfo,extra={})=>({
  id:'c1',date:1,mode:'Auto',status:'완료',prompt:'짧은 요청',steps:[],
  ...(contextInfo===undefined?{}:{contextInfo}),...extra
})
const shown=(card,entry)=>{
  card.replaceChildren()
  renderSummary(card,entry)
  return Array.from(card.querySelectorAll('.detail-context')).map(n=>n.textContent)
}

test('작업 상세에 전달한 맥락 글자 수와 세 판단을 보조 텍스트로 한 번 표시한다',t=>{
  const card=dom(t)
  assert.deepEqual(shown(card,job({chars:120,decision:'new-topic'})),['전달한 맥락 120자 · 주제 전환'])
  assert.deepEqual(shown(card,job({chars:1840,decision:'continue'})),['전달한 맥락 1,840자 · 이어가기'])
  assert.deepEqual(shown(card,job({chars:1400,decision:'normal'})),['전달한 맥락 1,400자 · 일반'])
  assert(card.querySelector('.detail-context').classList.contains('detail-note'))
  assert.equal(card.querySelector('button,select,input'),null)
  // Chat tasks receive session context too.
  assert.deepEqual(shown(card,job({chars:3500,decision:'continue'},{chat:true})),['전달한 맥락 3,500자 · 이어가기'])
})

test('판단이 없거나 모르는 값이면 글자 수만 표시하고 0자도 표시한다',t=>{
  const card=dom(t)
  assert.deepEqual(shown(card,job({chars:1840},{remote:true})),['전달한 맥락 1,840자'])
  assert.deepEqual(shown(card,job({chars:0})),['전달한 맥락 0자'])
  assert.deepEqual(shown(card,job({chars:0,decision:'new-topic'})),['전달한 맥락 0자 · 주제 전환'])
  for(const decision of ['other','toString',null])
    assert.deepEqual(shown(card,job({chars:10,decision})),['전달한 맥락 10자'],String(decision))
})

test('맥락 기록이 없는 기존 작업과 잘못된 글자 수에는 아무것도 표시하지 않는다',t=>{
  const card=dom(t)
  assert.deepEqual(shown(card,job()),[])
  assert.equal(contextInfoLine(undefined),'')
  for(const info of [null,{},{decision:'continue'},...[null,'1840','',NaN,Infinity,-1].map(chars=>({chars,decision:'continue'}))])
    assert.deepEqual(shown(card,job(info)),[],JSON.stringify(info))
})

test('맥락 문구를 숫자와 함께 영어로 표시한다',t=>{
  const card=dom(t,'en')
  assert.deepEqual(shown(card,job({chars:120,decision:'new-topic'})),['Context sent: 120 characters · New topic'])
  assert.deepEqual(shown(card,job({chars:1840,decision:'continue'})),['Context sent: 1,840 characters · Continued'])
  assert.deepEqual(shown(card,job({chars:1400,decision:'normal'})),['Context sent: 1,400 characters · Standard'])
  assert.deepEqual(shown(card,job({chars:1234567})),['Context sent: 1,234,567 characters'])
  assert.deepEqual(shown(card,job({chars:0})),['Context sent: 0 characters'])
  assert.deepEqual(shown(card,job({chars:1})),['Context sent: 1 character'])
  // A decision added later must not miss its translation.
  for(const decision of Object.keys(CONTEXT_DECISION_LABELS))
    assert.doesNotMatch(translate(contextInfoLine(job({chars:10,decision}))),/[가-힣]|undefined/,decision)
})

test('맥락 문구는 좁은 화면에서 줄을 넘기지 않고 접힌다',()=>{
  const css=postcss.parse(readFileSync(new URL('../public/conversation.css',import.meta.url),'utf8'))
  const rule=css.nodes.find(n=>n.type==='rule'&&n.selector==='#jobs .detail-context')
  assert(rule.nodes.some(d=>d.prop==='overflow-wrap'&&d.value==='anywhere'))
  assert(!rule.nodes.some(d=>d.prop==='white-space'))
})
