import test from 'node:test'
import assert from 'node:assert/strict'
import {plan,choices,models} from '../public/planner.js'
import claude from '../providers/claude.js'

test('Claude에서 직접 고른 모델은 실행에 쓰이고, 자동이면 Claude Code 기본 모델을 그대로 쓴다',()=>{
  assert.deepEqual(choices.Claude,['fable','opus','sonnet','haiku'])
  assert.equal(models.Claude,undefined)
  assert.equal(plan({prompt:'버그 고쳐 줘',mode:'Claude',model:'sonnet'},'Claude').model,'sonnet')
  assert.equal(plan({prompt:'버그 고쳐 줘',mode:'Claude'},'Claude').model,undefined)
  assert.equal(plan({prompt:'버그 고쳐 줘',mode:'Claude',model:'gpt-6.2-sol'},'Claude').model,undefined)
  assert.deepEqual(claude.flags({model:'opus',effort:'high'}).slice(-2),['--model','opus'])
  assert.ok(!claude.flags({model:undefined,effort:'high'}).includes('--model'))
})
