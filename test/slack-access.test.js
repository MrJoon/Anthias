import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {SlackAccess} from '../server/notify/slack-access.js'
const url=['https:','','hooks.slack.com','services','TEAM','TEST','EXAMPLE'].join('/')
const settings={action:'save',url,mode:'request',alerts:true,language:'ko'}
async function setup(t){
  const dir=mkdtempSync(tmpdir()+'/anthias-slack-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let time=0
  const messages=[]
  const file=dir+'/config.json'
  const send=async(_,message)=>{messages.push(message);return true}
  const s=new SlackAccess(file,send,()=>time,undefined,undefined,{systemLanguage:'ko'})
  assert.equal((await s.issue())[0],403)
  assert.equal(await s.configure({...settings,url:'https://example.org'}),400)
  assert.equal(await s.configure(settings),200)
  assert.equal(statSync(file).mode&0o777,0o600)
  assert(!JSON.stringify(s.status()).includes(url))
  assert.equal(new SlackAccess(file,send,()=>time,undefined,undefined,{systemLanguage:'ko'}).status().mode,'request')
  return {s,messages,tick:n=>time+=n,restart:()=>new SlackAccess(file,send,()=>time,undefined,undefined,{systemLanguage:'ko'})}
}
test('일회용 코드 요청을 브라우저에 묶고 재사용 차단, 세션 만료',async t=>{
  const {s,messages,tick}=await setup(t)
  const [status,{id}]=await s.issue()
  assert.equal(status,200)
  const code=messages.at(-1).match(/\d{8}/)[0]
  assert.equal((await s.issue())[0],429)
  assert.equal(s.verify({id:'wrong',code})[0],401)
  const [ok,{secret}]=s.verify({id,code})
  assert.equal(ok,200)
  assert.equal(s.session(secret).remaining,0)
  assert.equal(s.session(secret).request,true)
  assert.equal(s.verify({id,code})[0],401)
  tick(86400000)
  assert(!s.session(secret))
})
test('실패 5회, 5분 만료, 회수와 중복 경고 제한',async t=>{
  const {s,messages,tick}=await setup(t)
  const [,{id}]=await s.issue()
  const code=messages.at(-1).match(/\d{8}/)[0]
  for(let i=0;i<4;i++)assert.equal(s.verify({id,code:'invalid'})[0],401)
  assert.equal(s.verify({id,code:'invalid'})[0],429)
  assert.equal((await s.issue())[1].retryAfter,86400)
  assert.equal(s.verify({id,code})[0],429)
  tick(86400000)
  assert.equal(s.verify({id,code})[0],401)
  assert.equal(messages.filter(m=>typeof m==='string'&&m.includes('실패')).length,1)
  tick(61000)
  const [,second]=await s.issue()
  const next=messages.at(-1).match(/\d{8}/)[0]
  tick(300000)
  assert.equal(s.verify({...second,code:next})[0],401)
  await s.configure({...settings,mode:'view'})
  const [,third]=await s.issue()
  const [,{secret}]=s.verify({...third,code:messages.at(-1).match(/\d{8}/)[0]})
  assert.equal(s.session(secret).request,false)
  s.clear()
  assert(!s.session(secret))
})
test('같은 IP는 재발급 후에도 누적, 성공 시 초기화, 다른 IP와 분리',async t=>{
  const {s,messages,tick}=await setup(t)
  const a='192.0.2.1',b='192.0.2.2'
  const issue=async ip=>{
    const [status,{id}]=await s.issue(ip)
    assert.equal(status,200)
    return {id,code:messages.at(-1).match(/코드 (\d{8})/)[1]}
  }
  const bad=(item,ip)=>s.verify({...item,code:'bad'},ip)[0]
  const one=await issue(a)
  for(let i=0;i<4;i++)assert.equal(bad(one,a),401)
  assert.equal(s.verify(one,a)[0],200)
  tick(61000)
  const two=await issue(a)
  for(let i=0;i<4;i++)assert.equal(bad(two,a),401)
  tick(23*3600000)
  const three=await issue(a)
  assert.equal(bad(three,a),429)
  assert.equal(s.verify(three,a)[0],429)
  tick(61000)
  assert.equal((await s.issue(a))[0],429)
  assert.equal(s.verify(await issue(b),b)[0],200)
  assert.equal(messages.filter(m=>typeof m==='string'&&m.includes(a)&&m.includes('차단')).length,1)
  tick(86400000-61000)
  assert.equal(s.verify(await issue(a),a)[0],200)
})

test('24시간 차단은 재시작 후에도 유지되고 만료 시각에 해제된다',async t=>{
  const {s,tick,restart,messages}=await setup(t)
  const ip='192.0.2.4'
  const [,{id}]=await s.issue(ip)
  for(let i=0;i<5;i++)s.verify({id,code:'bad'},ip)
  tick(300000)
  const next=restart()
  assert.equal((await next.issue(ip))[1].retryAfter,86100)
  assert.match(messages.at(-1),/24시간 차단/)
  tick(86100000-1)
  assert.equal(next.verify({id,code:'bad'},ip)[1].retryAfter,1)
  tick(1)
  assert.equal((await next.issue(ip))[0],200)
})

test('누적 실패와 성공 초기화가 재시작 후에도 유지된다',async t=>{
  const {s,messages,restart}=await setup(t)
  const wrong=(a,id)=>a.verify({id,code:'bad'})[0]
  const [,{id}]=await s.issue()
  for(let i=0;i<3;i++)assert.equal(wrong(s,id),401)
  const next=restart()
  const [,other]=await next.issue()
  const code=messages.at(-1).match(/코드 (\d{8})/)[1]
  assert.equal(wrong(next,other.id),401)
  assert.equal(next.verify({id:other.id,code})[0],200)
  const last=restart()
  const [,third]=await last.issue()
  for(let i=0;i<4;i++)assert.equal(wrong(last,third.id),401)
  const fourth=restart()
  const [,challenge]=await fourth.issue()
  assert.equal(wrong(fourth,challenge.id),429)
})
