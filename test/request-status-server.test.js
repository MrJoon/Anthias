import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {isoCBOR} from '@simplewebauthn/server/helpers'
import {devices} from '../server/remote/devices.js'
import {readLocalKey} from '../server/remote/local-auth.js'

// Real server and authentication, in-memory HTTP transport like continuation.test.js.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[]
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({external,url,headers,body})=>{
  const req=Object.assign(Readable.from(body===undefined?[]:[body]),{
    url,method:body===undefined?'GET':'POST',headers,socket:{remoteAddress:'127.0.0.1'}
  })
  let status,cookie
  handlers[Number(external)](req,{
    setHeader(name,value){if(name==='Set-Cookie')cookie=value},
    writeHead(code){status=code},
    end(raw){process.send({status,cookie,data:JSON.parse(raw)})}
  })
})
process.send('ready')
`
const unix={skip:process.platform==='win32',timeout:30000}
const origin='https://phone.example'
const task={mode:'Codex',prompt:'test request'}
const queued={...task,queue:true,when:Date.now()+3600000}
const missing=requestId=>({requestId,status:'missing'})
const hash=data=>createHash('sha256').update(data).digest()

async function fixture(t,rows=[]){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-status-')))
  let child
  async function stop(){
    if(child?.exitCode===null&&child.signalCode===null){
      child.kill('SIGKILL')
      await once(child,'exit')
    }
  }
  t.after(async()=>{await stop();fs.rmSync(home,{recursive:true,force:true,maxRetries:5})})
  const cwd=join(home,'repo')
  execFileSync('git',['clone','-q','--no-local','--depth=1','--no-checkout',join(import.meta.dirname,'..'),cwd])
  const base=join(home,'.anthias',Buffer.from(cwd).toString('base64url'))
  fs.mkdirSync(base,{recursive:true})
  const file=join(base,'jobs.json')
  fs.writeFileSync(file,JSON.stringify(rows))
  fs.writeFileSync(join(base,'projects.json'),JSON.stringify({selected:'default',
    items:['default','other'].map(id=>({id,name:id,root:cwd}))}))
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT';;
  exec) while [ -d "$HOME" ] && [ ! -e "$HOME/release" ]; do sleep 0.05; done
    echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}';;
  *) exit 1;;
esac
`,{mode:0o700})
  const issue=role=>devices(join(base,'devices.json')).issue({name:'Phone',role,days:1,pin:randomUUID()},'default')
  const owner=issue('owner'),member=issue('member'),other=issue('member')

  // Simulated authenticator for the registered owner. The server verifies each
  // fresh challenge via the real passkey endpoint and issues a new bearer.
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'})
  const {x,y}=publicKey.export({format:'jwk'})
  const cose=isoCBOR.encode(new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(x,'base64url')],[-3,Buffer.from(y,'base64url')]]))
  const id=randomUUID()
  fs.writeFileSync(join(base,'phone.json'),JSON.stringify({keys:[
    {owner:owner.id,id,origin,counter:0,publicKey:Buffer.from(cose).toString('base64url')}
  ],subscriptions:[]}))
  async function login(){
    const begin=await request('/auth/passkey',{action:'begin'},'')
    const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin,challenge:begin.options.challenge}))
    const auth=Buffer.concat([hash(new URL(origin).hostname),Buffer.from([5,0,0,0,0])])
    const signature=sign('sha256',Buffer.concat([auth,hash(client)]),privateKey)
    const response={id,rawId:id,type:'public-key',response:{
      clientDataJSON:client.toString('base64url'),authenticatorData:auth.toString('base64url'),signature:signature.toString('base64url')
    }}
    return (await request('/auth/passkey',{id:begin.id,response},'')).secret
  }
  async function boot(){
    await stop()
    child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
      cwd,env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_CLI_CHECK:'off'},stdio:['ignore','ignore','inherit','ipc']
    })
    assert.equal((await Promise.race([once(child,'message'),once(child,'exit')]))[0],'ready')
  }
  async function request(url,input,secret,status=200,extra={},jar){
    const external=secret!==undefined
    const host=external?new URL(origin).host:'127.0.0.1:4317'
    const headers={host,origin:external?origin:'http://'+host,'content-type':'application/json',
      'x-anthias-project':'default',authorization:'Bearer '+(secret??readLocalKey(home)),...extra}
    const result=once(child,'message')
    child.send({external,url,headers,body:JSON.stringify(input)})
    const [{status:actual,data,cookie}]=await result
    assert.equal(actual,status,url)
    if(jar&&cookie)jar.cookie=cookie.split(';')[0]
    return data
  }
  await boot()
  const check=(requestIds,secret)=>request('/request-status',{requestIds},secret)
  const submit=(body,secret)=>request('/jobs',body,secret,202)
  const state=secret=>request('/state',undefined,secret)
  return {request,check,submit,state,owner,member,other,login,boot,saved:()=>fs.readFileSync(file,'utf8'),
    release:()=>fs.writeFileSync(join(home,'release'),'')}
}

test('조회는 인증·출처·프로젝트를 확인하고 요청 ID를 최대 10개까지 입력 순서대로 돌려준다',unix,async t=>{
  const {request,check,owner}=await fixture(t)
  const ids=Array.from({length:10},()=>randomUUID())
  const input={requestIds:ids}
  const path='/request-status'
  await request(path,input,'',401)
  await request(path,input,'invalid',401)
  await request(path,input,undefined,401,{authorization:''})
  await request(path,input,undefined,403,{origin:'https://other.example'})
  await request(path,input,undefined,403,{'content-type':'text/plain'})
  await request(path,input,owner.secret,409,{'x-anthias-project':'other'})
  for(const bad of [null,[],{},'bad',{requestIds:ids[0]},...[null,{},1,'','bad','-'.repeat(36)].map(v=>({requestIds:[ids[0],v]})),
    {requestIds:[...ids,ids[0]]}])await request(path,bad,undefined,400)
  assert.deepEqual(await check(ids),{requests:ids.map(missing)})
})

test('승인 대기·거절과 중복 방지는 재시작 뒤에도 기기별로 분리된다',unix,async t=>{
  const s=await fixture(t)
  const {member,other,owner}=s
  const requestId=randomUUID(),body={...task,requestId,deviceId:other.id}
  assert.deepEqual(await s.check([requestId],member.secret),{requests:[missing(requestId)]})
  const first=await s.submit(body,member.secret)
  const expected=status=>({requests:[{requestId,status,jobId:first.id}]})
  assert.deepEqual(await s.check([requestId],member.secret),expected('approval'))
  assert.equal((await s.state(member.secret)).jobs[0].requestId,requestId)
  assert.deepEqual(await s.check([requestId]),expected('approval'))
  assert.ok(!s.saved().includes(member.secret))
  await s.boot()
  assert.equal((await s.submit({...body,prompt:'retry'},member.secret)).id,first.id)
  assert.equal((await s.state()).jobs.length,1)
  for(const secret of [other.secret,owner.secret,(await s.state()).key]){
    const input={requestIds:[requestId],deviceId:member.id,requestOwner:'device:'+member.id}
    assert.deepEqual(await s.request('/request-status',input,secret,200,{'x-anthias-device':member.id}),{requests:[missing(requestId)]})
    const jobs=(await s.state(secret)).jobs
    assert.ok(!JSON.stringify(jobs).includes(requestId))
    assert.ok(jobs.every(j=>!('requestOwner' in j)&&!('receipt' in j)))
  }
  const second=await s.submit(body,other.secret)
  assert.notEqual(second.id,first.id)
  await s.request('/decision',{id:first.id,action:'reject'})
  await s.boot()
  assert.deepEqual(await s.check([requestId],member.secret),expected('cancelled'))
  assert.equal((await s.submit(body,member.secret)).id,first.id)
  assert.deepEqual(await s.check([requestId],other.secret),{requests:[{requestId,status:'approval',jobId:second.id}]})
  assert.equal((await s.state()).jobs.length,2)
})

test('같은 소유자 기기의 패스키 재인증과 서버 재시작 후 대기 작업 하나만 유지한다',unix,async t=>{
  const s=await fixture(t)
  const requestId=randomUUID(),body={...queued,requestId}
  const first=await s.login()
  const {id}=await s.submit(body,first)
  const expected=status=>({requests:[{requestId,status,jobId:id}]})
  await s.request('/auth/logout',{},first)
  await s.request('/request-status',{requestIds:[requestId]},first,401)
  const next=await s.login()
  assert.ok(first!==next)
  assert.deepEqual(await s.check([requestId],next),expected('waiting'))
  assert.equal((await s.submit(body,next)).id,id)
  assert.deepEqual(await s.check([requestId],s.member.secret),{requests:[missing(requestId)]})
  assert.deepEqual(await s.request('/request-status',{requestIds:[requestId]},undefined,200,{'x-anthias-view':'other'}),{requests:[missing(requestId)]})
  await s.boot()
  const again=await s.login()
  assert.deepEqual(await s.check([requestId],again),expected('waiting'))
  assert.equal((await s.submit(body,again)).id,id)
  assert.equal((await s.state()).jobs.length,1)
  assert.ok([first,next,again].every(value=>!s.saved().includes(value)))
  await s.request('/queue/cancel',{id},s.owner.secret)
  assert.deepEqual(await s.check([requestId],again),expected('cancelled'))
})

test('임시 키를 공유해도 브라우저별로 분리하고 재인증 후 서명된 식별자만 인정한다',unix,async t=>{
  const s=await fixture(t)
  async function grant(){
    await s.request('/grant',{action:'request'})
    return (await s.state()).grant.secret
  }
  const key=await grant(),a={},b={}
  await s.request('/state',undefined,key,200,{},a)
  await s.request('/state',undefined,key,200,{},b)
  assert.ok(a.cookie&&b.cookie&&a.cookie!==b.cookie)
  const requestId=randomUUID(),body={...task,requestId},input={requestIds:[requestId]}
  const {id}=await s.request('/jobs',body,key,202,a)
  const path='/request-status'
  const altered={cookie:a.cookie.split('.')[0]+'.'+b.cookie.split('.')[1]}
  for(const headers of [b,altered,{}]){
    assert.deepEqual(await s.request(path,input,key,200,headers),{requests:[missing(requestId)]})
  }
  await s.request(path,input,'',401,a)
  await s.boot()
  const next=await grant()
  await s.request(path,input,key,401,a)
  assert.deepEqual(await s.request(path,input,next,200,a),{requests:[{requestId,status:'approval',jobId:id}]})
  assert.equal((await s.request('/jobs',body,next,202,a)).id,id)
  assert.equal((await s.state()).jobs.length,1)
})

test('승인 후 실행 중과 완료를 같은 요청에서 조회하고 재전송해도 다시 실행하지 않는다',unix,async t=>{
  const s=await fixture(t)
  const requestId=randomUUID(),secret=s.member.secret,body={...task,requestId}
  const {id}=await s.submit(body,secret)
  await s.request('/decision',{id,action:'approve'})
  const check=()=>s.check([requestId],secret)
  assert.deepEqual(await check(),{requests:[{requestId,status:'running',jobId:id}]})
  s.release()
  for(let i=0;i<200&&(await check()).requests[0].status==='running';i++)await delay(40)
  assert.deepEqual(await check(),{requests:[{requestId,status:'done',jobId:id}]})
  assert.equal((await s.submit(body,secret)).id,id)
  assert.equal((await s.state()).jobs.length,1)
})

test('이전 저장 형식과 상태 없는 접수, 실패, 중복 ID, 미접수 요청을 함께 처리한다',unix,async t=>{
  const body={...queued,requestId:randomUUID()}
  const receipt=hash(JSON.stringify(['local','default',body])).toString('hex')
  const old={...task,id:randomUUID(),steps:[],status:'완료',receipt}
  const row=status=>({...task,id:randomUUID(),steps:[],requestId:randomUUID(),requestOwner:'local',status})
  const failed=row('검증 실패'),accepted=row(),unknown=randomUUID()
  const s=await fixture(t,[old,failed,accepted])
  assert.deepEqual(await s.check([body.requestId]),{requests:[missing(body.requestId)]})
  assert.equal((await s.submit(body)).id,old.id)
  assert.deepEqual(await s.check([accepted.requestId,unknown,failed.requestId,body.requestId,unknown]),{requests:[
    {requestId:accepted.requestId,status:'accepted',jobId:accepted.id},missing(unknown),
    {requestId:failed.requestId,status:'failed',jobId:failed.id},
    {requestId:body.requestId,status:'done',jobId:old.id},missing(unknown)
  ]})
})
