import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {SlackAccess} from './slack-access.js'
const url=['https:','','hooks.slack.com','services','TEAM','TEST','EXAMPLE'].join('/')
const settings={action:'save',url,mode:'request',alerts:true}
async function setup(t){
  const dir=mkdtempSync(tmpdir()+'/anthias-slack-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let time=0
  const messages=[]
  const file=dir+'/config.json'
  const send=async(_,message)=>{messages.push(message);return true}
  const s=new SlackAccess(file,send,()=>time)
  assert.equal((await s.issue())[0],403)
  assert.equal(await s.configure({...settings,url:'https://example.org'}),400)
  assert.equal(await s.configure(settings),200)
  assert.equal(statSync(file).mode&0o777,0o600)
  assert(!JSON.stringify(s.status()).includes(url))
  assert.equal(new SlackAccess(file,send).status().mode,'request')
  return {s,messages,tick:n=>time+=n}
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
  for(let i=0;i<5;i++)assert.equal(s.verify({id,code:'invalid'})[0],401)
  assert.equal(s.verify({id,code})[0],401)
  assert.equal(messages.filter(m=>m.includes('실패')).length,1)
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
