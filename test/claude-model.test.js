import test from 'node:test'
import assert from 'node:assert/strict'
import {plan,choices,models,pickable,validModel} from '../public/planner.js'
import claude from '../providers/claude.js'

test('Claude에서 직접 고른 모델은 실행에 쓰이고, 자동이면 Claude Code 기본 모델을 그대로 쓴다',()=>{
  assert.deepEqual(choices.Claude,[])
  assert.equal(models.Claude,undefined)
  assert.equal(plan({prompt:'버그 고쳐 줘',mode:'Claude',model:'sonnet'},'Claude').model,'sonnet')
  assert.equal(plan({prompt:'버그 고쳐 줘',mode:'Claude'},'Claude').model,undefined)
  assert.equal(plan({prompt:'버그 고쳐 줘',mode:'Claude',model:'gpt-6.2-sol'},'Claude').model,undefined)
  assert.deepEqual(claude.flags({model:'opus',effort:'high'}).slice(-2),['--model','opus'])
  assert.ok(!claude.flags({model:undefined,effort:'high'}).includes('--model'))
})

test('Claude 모델은 찾은 것만 고를 수 있고, 예전 별칭은 저장된 값으로만 받는다',()=>{
  assert.deepEqual(pickable('Claude'),[])
  assert.deepEqual(pickable('Claude',{models:{Claude:['opus','nova']}}),['opus','nova'])
  for(const alias of ['fable','opus','sonnet','haiku']){
    assert.equal(validModel('Claude',alias),true)
    assert.equal(validModel('Codex',alias),false)
    assert.equal(plan({prompt:'x',mode:'Auto',model:'',defaultLlm:'Claude',defaultModel:alias},'Claude').model,alias)
  }
  assert.equal(validModel('Claude','nova'),false)
  assert.equal(validModel('Claude','nova',{models:{Claude:['nova']}}),true)
  for(const nothing of ['',undefined,null,7,['opus']])assert.equal(validModel('Claude',nothing),false)
  for(const name of ['Grok','Auto','constructor',undefined])assert.equal(validModel(name,'opus'),false)
})
