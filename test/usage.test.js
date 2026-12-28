import test from 'node:test'
import assert from 'node:assert/strict'
import {estimate,plan} from '../public/planner.js'
import {outputReader,argumentsFor} from '../server/ai/usage.js'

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
test('Claude 단계는 본문과 인자를 숨기고 최종 사용량만 반영한다',()=>{
  const logs=[],r=outputReader('Claude','opus',line=>logs.push(line))
  assert(argumentsFor('Claude',{effort:'low'}).includes('--verbose'))
  const lines=[
    {type:'assistant',message:{content:[{type:'tool_use',name:'Read',input:{path:'private'}}]}},
    {type:'user',message:{content:[{type:'tool_result',content:'secret'}]}},
    {type:'result',result:'ok',usage:{input_tokens:2,output_tokens:3}}
  ].map(e=>JSON.stringify(e)).join('\n')
  r.push(lines.slice(0,15));r.push(lines.slice(15)+'\n')
  assert.deepEqual(logs,['파일 읽기 요청','도구 실행 완료'])
  assert.equal(r.finish().usage.output,3)
  const missing=outputReader('Claude')
  missing.push('{"type":"assistant"}\n')
  assert(missing.finish().failed)
})
test('Grok plain 출력은 본문을 노출하지 않고 수신 진행 이벤트만 기록한다',()=>{
  const logs=[],r=outputReader('Grok','',line=>logs.push(line))
  r.push('   ')
  assert.deepEqual(logs,[])
  r.push('비밀 본문 1\n')
  r.push('비밀 본문 2')
  assert.deepEqual(logs,['응답 수신 중'])
  const result=r.finish()
  assert.equal(result.failed,false)
  assert.equal(result.text,'비밀 본문 1\n비밀 본문 2')
  assert.deepEqual(logs,['응답 수신 중','응답 수신 완료'])
})

test('Grok 스트림은 도구 인자·사고 내용을 숨기고 최종 토큰만 집계한다',()=>{
  const logs=[],r=outputReader('Grok','',line=>logs.push(line),true)
  const stream=[
    {type:'system',model:'example'},
    {type:'thinking',text:'hidden'},
    {type:'tool_call',subtype:'started',tool_call:{readToolCall:{path:'hidden'}}},
    {type:'tool_call',subtype:'completed',tool_call:{readToolCall:{contents:'hidden'}}},
    {type:'assistant',message:{content:[{type:'text',text:'intermediate'}]}},
    {type:'result',subtype:'success',result:'ok',usage:{inputTokens:10,cacheReadTokens:20,cacheWriteTokens:4,outputTokens:6,reasoningTokens:2}}
  ].map(e=>JSON.stringify(e)).join('\n')
  for(let i=0;i<stream.length;i+=10)r.push(stream.slice(i,i+10))
  const result=r.finish()
  assert.deepEqual(logs,['응답 수신 중','파일 읽기 중','파일 읽기 종료','응답 수신 완료'])
  assert.equal(result.text,'ok')
  assert.equal(result.usage.input,34)
  assert.equal(result.usage.cached,20)
  assert.equal(result.usage.output,6)
  assert.equal(result.model,'example')
  assert.equal(result.usage.usd,null)
  const missing=outputReader('Grok','',undefined,true)
  missing.push('{"type":"thinking","text":"hidden"}\n')
  assert.deepEqual(missing.finish(),{text:'CLI 응답 분석 실패',failed:true})
})
test('Claude의 도구 거부를 성공으로 표시하지 않는다',()=>{
  const reader=outputReader('Claude')
  reader.push('{"type":"result","subtype":"success","result":"ok","permission_denials":[{"tool_input":{"secret":"hidden"}}]}')
  const result=reader.finish()
  assert.equal(result.failed,true)
  assert.equal(result.denied,true)
  assert(!result.text.includes('hidden'))
})
