import test from 'node:test'
import assert from 'node:assert/strict'
import {estimate,plan} from './public/planner.js'
import {outputReader,argumentsFor} from './usage.js'

test('Codex 스트림은 캐시와 추론 토큰을 한 번만 집계',()=>{
  const r=outputReader('Codex','gpt-6.3-astra')
  r.push('{"type":"item.completed","item":{"type":"agent_message","text":"ok"}}\n{"type":"turn.')
  r.push('completed","usage":{"input_tokens":1000,"cached_input_tokens":400,"output_tokens":100,"reasoning_output_tokens":60}}')
  const result=r.finish()
  assert.equal(result.text,'ok')
  assert.equal(result.usage.usd,0.00896)
})
test('Claude 비용 및 캐시 쓰기 포함',()=>{
  const r=outputReader('Claude')
  r.push(JSON.stringify({modelUsage:{opus:{}},result:'ok',total_cost_usd:0.34,usage:{input_tokens:10,cache_read_input_tokens:30,cache_creation_input_tokens:5,output_tokens:4}}))
  const result=r.finish()
  assert.equal(result.model,'opus')
  assert.equal(result.usage.input,45)
  assert.equal(result.usage.usd,0.34)
})
test('Gemini의 thinking은 출력에 포함하고 합계에서 입력 계산',()=>{
  const r=outputReader('Gemini','gemini-4-neon')
  r.push(JSON.stringify({status:'SUCCESS',response:'ok',usage:{input_tokens:100,cache_read_tokens:30,total_tokens:150,output_tokens:20,thinking_tokens:10}}))
  assert.equal(r.finish().usage.usd,0.0006045)
})
test('가격 미상과 장문 요청은 비용 미표시',()=>{
  assert.equal(estimate('unknown',{input:10,output:1}),null)
  assert.equal(estimate('gpt-6.3-astra',{input:210000,output:1}),null)
})
test('작업별 모델과 추론 강도 선택',()=>{
  assert.deepEqual(plan({prompt:'문구 수정'},'Codex'),{model:'gpt-6.1-terra',effort:'low'})
  assert.equal(plan({prompt:'보안 코드 요약'},'Codex').effort,'high')
  const selection=plan({prompt:'수정',effort:'xhigh'},'Gemini')
  assert(argumentsFor('Gemini',selection).includes('gemini-4-neon-xhigh'))
})

test('Gemini가 도구 사용을 거부한 응답은 SUCCESS라도 실패로 집계한다',()=>{
  const r=outputReader('Gemini','gemini-4-neon')
  r.push(JSON.stringify({status:'SUCCESS',response:'완료',denied_actions:[{action:'write_file'}],usage:{input_tokens:11,output_tokens:7}}))
  const result=r.finish()
  assert.equal(result.failed,true)
  assert.match(result.text,/거부/)
  assert.equal(result.usage.output,7)
})

test('Gemini 스트림은 단계만 중계하고 마지막 사용량만 집계한다',()=>{
  const logs=[]
  const r=outputReader('Gemini','gemini-4-hydrogen',s=>logs.push(s))
  for(const state of ['ACTIVE','ACTIVE','DONE']){
    const line=JSON.stringify({event:'step_update',step_update:{step_index:1,state,step_type:'agent_response',text_delta:'secret'}})
    r.push(line.slice(0,20))
    r.push(line.slice(20)+'\n')
  }
  assert.deepEqual(logs,['응답 작성 중','응답 작성 종료'])
  r.push(JSON.stringify({event:'result',result:{status:'SUCCESS',response:'ok',usage:{input_tokens:40,output_tokens:10}}}))
  const result=r.finish()
  assert.equal(result.text,'ok')
  assert.equal(result.usage.input,40)
  const incomplete=outputReader('Gemini','gemini-4-hydrogen')
  incomplete.push('{"event":"init"}\n')
  assert(incomplete.finish().failed)
})
