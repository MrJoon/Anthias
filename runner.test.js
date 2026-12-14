import test from 'node:test'
import assert from 'node:assert/strict'
import {run, AgentHealth} from './runner.js'

for (const [mode,prompt,results,count,status] of [
  ['Auto','문구 수정',['ok'],1,'완료'],
  ['Auto','인증 추가',['limit','ok','ok'],3,'완료'],
  ['Claude','수정',['limit'],1,'중단'],
  ['Review','수정',['ok','fail'],2,'검토 미완료'],
  ['Auto','수정',['fail'],1,'중단']
]) test(mode+' '+prompt+' '+results,async()=>{
  const job={mode,prompt,steps:[],dir:'copy'}
  const state=await run(job,()=>{},['Codex','Claude','Gemini'],async(name,p,dir)=>{
    assert.equal(dir,'copy')
    const r=results.shift()
    return {ok:r==='ok',limited:r==='limit',text:'summary'}
  })
  assert.equal(job.steps.length,count)
  assert.equal(state,status)
  if(mode==='Claude') assert.equal(job.steps[0].name,'Claude')
})

test('검토자의 인증 만료 시 다른 검토자로 전환', async()=>{
  const job={mode:'Review',prompt:'검토',steps:[]}
  const status=await run(job,()=>{},['Codex','Claude','Gemini'],async name=>
    ({ok:name!=='Claude',auth:name==='Claude',text:'결과'}))
  assert.equal(status,'완료')
  assert.equal(job.steps[1].status,'인증 필요')
  assert.equal(job.steps[2].role,'검토')
})


test('인증과 한도 오류는 다음 자동 작업에서 제외하고 직접 선택 성공 시 복구', async()=>{
  const health=new AgentHealth()
  const pool=['Codex','Claude','Gemini']
  const calls=[]
  const execute=mode=>run({mode,prompt:'수정',steps:[]},()=>{},pool,async name=>{
    calls.push(name)
    return {ok:calls.length>2,limited:calls.length===1,auth:calls.length===2,text:'result'}
  },health)
  await execute('Auto')
  assert.deepEqual(calls,pool)
  assert.equal(health.snapshot().Codex.reason,'한도 도달')
  assert.equal(health.snapshot().Claude.reason,'인증 필요')
  await execute('Auto')
  assert.deepEqual(calls.slice(3),['Gemini'])
  await execute('Claude')
  assert.deepEqual(Object.keys(health.snapshot()),['Codex'])
  assert.deepEqual(health.snapshot(Date.now()+16*60000),{})
})

test('모든 CLI가 일시 중지 상태면 자동 호출하지 않음',async()=>{
  const health=new AgentHealth()
  health.record('Codex',{limited:true})
  const job={mode:'Auto',prompt:'수정',steps:[]}
  assert.equal(await run(job,()=>{},['Codex'],()=>assert.fail(),health),'중단')
  assert.equal(job.steps[0].status,'보류')
})
