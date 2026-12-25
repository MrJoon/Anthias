import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import {once} from 'node:events'
import {freePort} from './free-port.js'

test('테스트 서버 포트는 둘 중 하나라도 사용 중이면 건너뛴다',async t=>{
  const port=await freePort()
  const next=await freePort()
  for(const taken of [port,port+1]){
    const holder=net.createServer().listen(taken,'127.0.0.1')
    await once(holder,'listening')
    // The first draw is the taken pair, the second one is free.
    const draws=[port,next===port?port+2:next].map(p=>((p-20000)/2+.5)/14500)
    const real=Math.random
    const random=t.mock.method(Math,'random',()=>draws.length?draws.shift():real())
    const chosen=await freePort()
    random.mock.restore()
    holder.close()
    await once(holder,'close')
    assert.notEqual(chosen,port)
    assert.ok(chosen>=20000&&chosen+1<49152)
  }
})
