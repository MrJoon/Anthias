import test from 'node:test'
import assert from 'node:assert/strict'
import {metrics,rank} from './metrics.js'
import {parseGemini} from './quota.js'
test('설치된 CLI별 실제 잔여량과 실행 기록으로 우선순위 계산',()=>{
  const Gemini=parseGemini('Gemini Models\tFive Hour Limit Remaining\t94%\tdate\nClaude and GPT models\tWeekly Limit Remaining\t99%\nGemini Models\tWeekly Limit Remaining\t95%')
  assert.deepEqual(Gemini,{five:94,week:95})
  assert.deepEqual(rank(['Codex','Gemini'],[],{Gemini,Codex:{five:67,week:93}}),['Gemini','Codex'])
  assert.deepEqual(rank(['Gemini','Codex'],[],{Gemini:{week:0}}),['Codex'])
  const history=[{date:Date.now(),steps:[{role:'개발',lane:1,name:'Gemini',status:'완료',usage:{input:300,output:100,usd:0.005}},{role:'개발',lane:2,name:'Codex',status:'실패'}]}]
  assert.equal(rank(['Codex','Gemini'],history,{})[0],'Gemini')
  const m=metrics(history)
  assert(m.periods.every(p=>p.tokens===400&&p.missing===1))
  assert(m.models.every(x=>x.retries===0))
})

test('Gemini 한도별 UTC 초기화 시각을 분리한다',()=>{
  const q=parseGemini('Gemini Models\tFive Hour Limit Remaining\t52%\t2026-12-14T01:00:00Z\nGemini Models\tWeekly Limit Remaining\t70%\t2026-12-20T01:00:00Z')
  assert.equal(q.fiveResetAt,Date.parse('2026-12-14T01:00:00Z'))
  assert.equal(q.weekResetAt,Date.parse('2026-12-20T01:00:00Z'))
})

test('기간별 입력·출력·캐시를 중복 합산하지 않고 미측정 시도도 센다',()=>{
 const steps=[{name:'Gemini',status:'완료',usage:{input:40,output:5,cached:20,usd:0.1}},{name:'Grok',status:'실패'}]
 const p=metrics([{date:Date.now(),steps}]).periods[0]
 assert.deepEqual([p.tokens,p.input,p.output,p.cached,p.measured,p.priced,p.missing],[45,40,5,20,1,1,1])
 assert.equal(p.byAgent.Grok.calls,1)
 assert.equal(p.byAgent.Grok.measured,0)
})
