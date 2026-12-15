import test from 'node:test'
import assert from 'node:assert/strict'
import {parseGrokQuota,readQuota} from './quota.js'

test('Grok plan reading preserves precision and never labels unknown periods as 5h/week',()=>{
  const resetsAt='2026-02-16T04:30:00Z'
  const input={status:'ok',plan:'test',period:null,usedPercent:23.75,resetsAt,payAsYouGo:{balance:42}}
  assert.deepEqual(parseGrokQuota(JSON.stringify(input)),{planRemaining:76.25,planResetAt:Date.parse(resetsAt)})
  assert.deepEqual(parseGrokQuota(JSON.stringify({...input,resetsAt:null,usedPercent:100})),{planRemaining:0})
  assert.deepEqual(parseGrokQuota(JSON.stringify({...input,usedPercent:0})).planRemaining,100)
})

test('Grok missing or invalid usage does not count as exhausted',async()=>{
  for(const input of [null,'',{}, {status:'error',usedPercent:0},...[null,101,-1,'0'].map(usedPercent=>({status:'ok',usedPercent}))]){
    assert.deepEqual(parseGrokQuota(JSON.stringify(input)),{})
  }
  assert.deepEqual(parseGrokQuota('not JSON'),{})
  assert.deepEqual(await readQuota([]),{})
})
