import test from 'node:test'
import assert from 'node:assert/strict'
import {webcrypto} from 'node:crypto'
import {pendingRequest} from '../public/auth.js'

test('manual retries after reload retain only a digest, random ID and expiry in the tab',async()=>{
  let raw='',at=150
  const storage={get:()=>raw,set:x=>raw=x}
  const reload=()=>pendingRequest(storage,webcrypto,()=>at)
  const body={prompt:'private prompt text',projectId:'personal-project',image:'private image'}
  const session='private bearer'
  const first=await reload().forBody(body,session)
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(),['at','fingerprint','id'])
  for(const value of [session,...Object.values(body)])assert(!raw.includes(value))
  at+=599999
  assert.equal(await reload().forBody(body,session),first)
  at+=1
  const second=await reload().forBody(body,session)
  assert.notEqual(second,first)
  const other=await reload().forBody(body,'another session')
  assert.notEqual(other,second)
  const changed=await reload().forBody({...body,projectId:'other'},'another session')
  assert.notEqual(changed,other)
  reload().reset()
  assert.equal(raw,'')
})

test('an app browser without SubtleCrypto can still retry during the current page lifetime',async()=>{
  let raw=''
  const pending=pendingRequest({get:()=>raw,set:x=>raw=x},{randomUUID:()=>webcrypto.randomUUID()})
  const send=()=>pending.forBody({prompt:'secret'},'key')
  const id=await send()
  assert.equal(raw,'')
  assert.equal(await send(),id)
  pending.reset()
  assert.notEqual(await send(),id)
})
