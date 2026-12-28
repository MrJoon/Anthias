import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import * as rules from '../public/plan-rules.js'
import {shouldPlan} from '../server/jobs/workflow.js'
import {forecast,fileScope} from '../public/planner.js'

const cases=[
  // Parallel words that only describe the data or the behaviour
  ['Auto','동시에 놓일 수 있는 노드는 이름순으로 놓는다',false],
  ['Auto','두 창이 동시에 열리는 문제를 고쳐줘',false],
  ['Auto','Show both badges at the same time',false],
  // Requests for parallel work
  ['Auto','서버와 화면을 동시에 진행해줘','parallel'],
  ['Auto','두 작업을 병렬로 처리해줘','parallel'],
  ['Auto','Build the parser and the printer in parallel','parallel'],
  ['Parallel','간단 작업','parallel'],
  // Steps
  ['Auto','먼저 구조를 분리하고 그 다음 테스트도 작성해줘','complex'],
  ['Auto','Then add and test the cache','complex'],
  ['Auto','먼저 와야 하는 노드를 앞에 두도록 수정하고 테스트를 추가해줘',false],
  ['Auto','Then address the latest feedback',false],
  // Several files, areas or bullets, and long requests
  ['Auto','src/a.js와 src/b.js를 수정해줘','complex'],
  ['Auto','Add an API endpoint and a UI component','complex'],
  ['Auto','- a.js 수정\n- 예시 추가','complex'],
  ['Auto','가'.repeat(400),'complex'],
  // Short requests
  ['Auto','단일 파일 오타 수정',false],
  ['Auto','Fix a typo',false],
  ['Auto','',false],
  // Other modes never split
  ['Review','서버와 화면을 동시에 진행해줘',false],
  ['Codex','두 작업을 병렬로 처리해줘',false],
  [undefined,'두 작업을 병렬로 처리해줘',false]
]

test('forecast predicts the same split as shouldPlan',()=>{
  for(const [mode,prompt,expected] of cases){
    const label=`${mode}: ${prompt.slice(0,60)}`
    assert.equal(shouldPlan({mode,prompt}),expected,label)
    assert.equal(forecast({mode,prompt}).split,expected,label)
  }
})

test('forecast raises the estimate only when a split is expected',()=>{
  const tokens=(prompt,options)=>forecast({mode:'Auto',prompt,category:'general'},[],options).tokens
  // Same length and difficulty, so only the split can change the estimate.
  const mention='두 창이 동시에 열리게 해줘',plain='두 창이 나란히 열리게 해줘',request='두 창을 동시에 개발 해줘요'
  assert.deepEqual([mention.length,request.length],[plain.length,plain.length])
  assert.equal(tokens(mention),tokens(plain))
  assert(tokens(request)>tokens(plain))
  assert.equal(tokens(request,{agents:1}),tokens(plain))
})

test('forecast follows the workflow when a split cannot run',()=>{
  const job={mode:'Auto',prompt:'서버와 화면을 동시에 진행해줘'}
  assert.equal(forecast(job,[],{agents:2}).split,'parallel')
  assert.equal(forecast(job,[],{agents:1}).split,false)
  assert.equal(forecast(job,[],{agents:0}).split,false)
  assert.equal(forecast(job,[],null).split,'parallel')
  assert.equal(forecast({...job,resolve:true}).split,false)
})

test('the server and the browser use one copy of the rules, which imports nothing',()=>{
  assert.equal(shouldPlan,rules.shouldPlan)
  assert.equal(fileScope,rules.fileScope)
  const source=readFileSync(new URL('../public/plan-rules.js',import.meta.url),'utf8')
  assert.doesNotMatch(source,/^\s*import\b|\bimport\s*\(|\brequire\s*\(|\bprocess\.|\bfrom\s+['"]/m)
})
