import test from 'node:test'
import assert from 'node:assert/strict'
import {metrics,rank} from '../server/ai/metrics.js'
import {agentLabel} from '../server/memory/session-memory.js'
import {parseGemini} from '../server/ai/quota.js'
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

test('토의에 보탠 사용자 발언은 AI 호출로 집계하지 않는다',()=>{
 const said={role:'user',speaker:'사용자',status:'완료',text:'짧게',usage:{input:0,output:0,usd:0}}
 const steps=[{name:'Codex',role:'토의 의견',status:'완료',usage:{input:10,output:5,usd:0.01}},said]
 const m=metrics([{date:Date.now(),mode:'Talk',status:'완료',steps}]),p=m.periods[0]
 assert.deepEqual(Object.keys(p.byAgent),['Codex'])
 assert.deepEqual([p.byAgent.Codex.calls,p.tokens,p.measured,p.missing],[1,15,1,0])
 assert.equal(m.models.length,1)
})

test('브리지 동기화 기록은 AI 호출로 집계하지 않고 실제 브리지 요청은 센다',()=>{
 const now=Date.now(),usage={input:10,output:5,usd:0.01}
 const note={date:now,source:'orca',chat:true,status:'완료',steps:[{name:'Claude Code',role:'대화',status:'완료',started:now,finished:now}]}
 const flagged={...note,synced:true,steps:[{...note.steps[0],name:'Claude'}]}
 const asked={...note,steps:[{name:'Claude',role:'대화',status:'완료',started:now-900,finished:now,usage}]}
 const m=metrics([note,flagged,asked]),p=m.periods[0]
 assert.deepEqual(Object.keys(p.byAgent),['Claude'])
 assert.deepEqual([p.count,p.completed,p.missing,p.byAgent.Claude.calls,p.tokens],[1,1,0,1,15])
 assert.equal(m.models.length,1)
})

test('Claude Code는 Claude로 표시하고 다른 이름은 유지한다',()=>{
 assert.deepEqual(['Claude Code','claude-code',' Claude ','Orca','Gemini'].map(agentLabel),['Claude','Claude','Claude','Orca','Gemini'])
})
