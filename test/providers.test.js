import test from 'node:test'
import assert from 'node:assert/strict'
import {classify,learn,recommend,assignPair} from '../public/routing.js'
import {argumentsFor,outputReader} from '../server/ai/usage.js'
import {plan} from '../public/planner.js'

const pool=['Gemini','Codex']
const pick=(prompt,stats={},quota={},preferred={})=>recommend(pool,stats,quota,{prompt},preferred)[0]?.name
test('비슷한 잔여량이면 저렴한 모델, 차이가 크면 여유가 많은 CLI',()=>{
  assert.equal(pick('일반 개발',{}, {Gemini:{five:83},Codex:{five:81}}),'Codex')
  assert.equal(pick('일반 개발',{}, {Gemini:{five:96},Codex:{five:45}}),'Gemini')
  assert.equal(pick('화면 변경',{}, {Gemini:{five:0}}, {ui:'Gemini'}),'Codex')
  assert.equal(pick('설계',{}, {Gemini:{five:1},Codex:{week:95}}, {architecture:'Gemini'}),'Codex')
})
test('개발과 검토 평가는 별도로 학습하고 다른 분야에는 전파하지 않음',()=>{
  const stats=learn([{prompt:'모바일 UI 변경',steps:[
    {name:'Gemini',role:'개발',status:'완료',rating:1},
    {name:'Codex',role:'검토',status:'완료',rating:1}
  ]}])
  assert.equal(classify('UX 변경'),'ui')
  assert.equal(pick('화면',stats),'Gemini')
  assert.equal(pick('구조 설계',stats),'Codex')
  assert.equal(pick('검토',stats),'Codex')
  assert.equal(pick('설계',stats,{}, {architecture:'Gemini'}),'Gemini')
  assert.equal(stats.ui.Codex,undefined)
})
test('비용과 성공률이 같으면 같은 유형의 토큰 소비량을 반영',()=>{
  const steps=pool.map((name,i)=>({name,role:'개발',status:'완료',usage:{input:i?100:900,output:100,usd:0.1}}))
  const stats=learn(Array(3).fill({prompt:'CSS',steps}))
  assert.equal(pick('반응형',stats),'Codex')
})
test('병렬 작업은 두 역할의 합산 점수가 가장 높은 서로 다른 CLI를 고름',()=>{
  const left=[{name:'A',score:.9},{name:'B',score:.85},{name:'C',score:.1}]
  const right=[{name:'A',score:.95},{name:'C',score:.2},{name:'B',score:.1}]
  assert.deepEqual(assignPair(left,right).map(a=>a[0]),['B','A'])
})
test('Grok은 CLI 기본 추론 강도와 plain 출력 사용',()=>{
  assert.deepEqual(argumentsFor('Grok',plan({prompt:'test'},'Grok')),[])
  const reader=outputReader('Grok')
  reader.push('ok')
  assert.deepEqual(reader.finish(),{text:'ok',failed:false})
})
