import test from 'node:test'
import assert from 'node:assert/strict'
import {blocked,limits} from '../server/jobs/slots.js'

const job=(session,projectId='a',chat=false)=>({session,projectId,chat,status:'실행 중'})
test('실행 중인 작업만 대화, 프로젝트, 서버 순으로 제한한다',()=>{
  assert.deepEqual(limits,{session:1,project:3,server:4,provider:2})
  const jobs=['대기열','승인 대기','중단','완료','복구 대기'].map(status=>({...job('one'),status}))
  assert.equal(blocked(jobs,job('one')),null)
  jobs.push(job('one'))
  assert.equal(blocked(jobs,job('one','b')),null)
  assert.equal(blocked(jobs,job('two')),null)
  assert.equal(blocked(jobs,job('one')),'session')
  jobs.push(job('two'))
  assert.equal(blocked(jobs,job('three')),null)
  jobs.push(job('three'))
  assert.equal(blocked(jobs,job('four')),'project')
  assert.equal(blocked(jobs,job('one','b')),null)
  jobs.push(job('one','b'))
  assert.equal(blocked(jobs,job('one')),'session')
  assert.equal(blocked(jobs,job('four')),'project')
  assert.equal(blocked(jobs,job('two','b')),'server')
})

test('가벼운 대화도 같은 대화와 서버 자리를 차지한다',()=>{
  const chat=job('talk','a',true)
  const jobs=[job('one'),job('two'),job('three')]
  assert.equal(blocked(jobs,chat),null)
  assert.equal(blocked([chat,job('one')],job('two')),null)
  assert.equal(blocked([chat],job('talk')),'session')
  assert.equal(blocked(jobs,job('one','a',true)),'session')
  assert.equal(blocked([...jobs,chat],job('more','a',true)),'server')
})
