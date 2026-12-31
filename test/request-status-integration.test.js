import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {devices} from '../server/remote/devices.js'
import {readLocalKey} from '../server/remote/local-auth.js'
import {REQUESTS_KEY} from '../public/auth.js'

// The real page (simulated DOM) talks to the real server and its authentication.
// Only the HTTP transport is replaced, so no port is opened.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[]
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({seq,external,url,method,headers,body})=>{
  const req=Object.assign(Readable.from(body===undefined?[]:[body]),{url,method,headers,socket:{remoteAddress:'127.0.0.1'}})
  let status,cookie
  handlers[Number(external)](req,{
    setHeader(name,value){if(name==='Set-Cookie')cookie=value},
    writeHead(code){status=code},
    end(raw){process.send({seq,status,cookie,raw:String(raw)})}
  })
})
process.send('ready')
`
const unix={skip:process.platform==='win32',timeout:60000}
const HTML=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
const origin='https://phone.example'
let tabs=0

async function fixture(t){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-request-')))
  let child,log='',seq=0
  const waiting=new Map(),secrets=new Set(),remoteReplies=[]
  async function stop(){
    if(child?.exitCode===null&&child.signalCode===null){
      child.kill('SIGKILL')
      await once(child,'exit')
    }
  }
  t.after(async()=>{await stop();fs.rmSync(home,{recursive:true,force:true,maxRetries:5})})
  const cwd=join(home,'repo')
  execFileSync('git',['-c','advice.detachedHead=false','clone','-q','--no-local','--depth=1',join(import.meta.dirname,'..'),cwd])
  const base=join(home,'.anthias',Buffer.from(cwd).toString('base64url'))
  fs.mkdirSync(base,{recursive:true})
  const file=join(base,'jobs.json')
  fs.writeFileSync(join(base,'projects.json'),JSON.stringify({selected:'default',items:[{id:'default',name:'default',root:cwd}]}))
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT';;
  exec) while [ -d "$HOME" ] && [ ! -e "$HOME/release" ]; do sleep 0.05; done
    echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}';;
  *) exit 1;;
esac
`,{mode:0o700})
  // The server reads registered devices when it starts.
  const member=devices(join(base,'devices.json')).issue({name:'Phone',role:'member',days:1,pin:randomUUID()},'default')
  secrets.add(member.secret)
  async function boot(){
    await stop()
    child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
      cwd,env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_CLI_CHECK:'off'},stdio:['ignore','pipe','pipe','ipc']
    })
    for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{log+=data})
    assert.equal((await Promise.race([once(child,'message'),once(child,'exit')]))[0],'ready',log)
    child.on('message',reply=>{waiting.get(reply.seq)?.(reply);waiting.delete(reply.seq)})
    secrets.add(readLocalKey(home))
  }
  function send(message){
    const id=++seq
    return new Promise(resolve=>{waiting.set(id,resolve);child.send({...message,seq:id})})
  }
  async function host(url,input){
    const address='127.0.0.1:4317'
    const {status,raw}=await send({external:false,url,method:input?'POST':'GET',body:input&&JSON.stringify(input),headers:{
      host:address,origin:'http://'+address,'content-type':'application/json',authorization:'Bearer '+readLocalKey(home)}})
    assert.equal(status,200,url)
    return JSON.parse(raw)
  }
  // What a phone's browser sends, including its cookies.
  async function remote(phone,url,init={}){
    const headers={host:new URL(origin).host,origin}
    for(const [name,value] of Object.entries(init.headers||{}))headers[name.toLowerCase()]=value
    if(phone.cookie)headers.cookie=phone.cookie
    const {status,raw,cookie}=await send({external:true,url,method:init.method||'GET',headers,body:init.body})
    if(cookie){
      assert.match(cookie,/; Secure; HttpOnly; SameSite=Strict;/)
      phone.cookie=cookie.split(';')[0]
      secrets.add(phone.cookie.split('.')[1])
    }
    remoteReplies.push(raw)
    return new Response(raw,{status,headers:{'Content-Type':'application/json'}})
  }
  async function keys(){
    await host('/grant',{action:'request'})
    const {key,grant}=await host('/state')
    secrets.add(key).add(grant.secret)
    return {view:key,request:grant.secret}
  }
  await boot()
  return {boot,stop,host,remote,keys,member,
    jobs:async()=>(await host('/state')).jobs,
    seed:rows=>fs.writeFileSync(file,JSON.stringify(rows)),
    release:()=>fs.writeFileSync(join(home,'release'),''),
    // Credentials must not end up on the phone, in the log, in saved tasks or in a remote answer.
    clean(...phones){
      const places={log,jobs:fs.readFileSync(file,'utf8'),replies:remoteReplies.join('\n'),storage:JSON.stringify(phones.map(phone=>phone.local))}
      assert.ok(secrets.size>1)
      for(const [place,text] of Object.entries(places))for(const secret of secrets)assert.ok(!text.includes(secret),place)
    }}
}

const phone=()=>({local:{'anthias.intro.v1':'done','anthias.language':'ko'},cookie:''})

// A new tab shares localStorage and cookies with the phone's other tabs, but not the key.
async function open(t,s,device){
  const {window}=new JSDOM(HTML,{url:origin+'/'})
  for(const [key,value] of Object.entries(device.local))window.localStorage.setItem(key,value)
  const keep=()=>{device.local=Object.fromEntries(Object.entries(window.localStorage))}
  const calls=[]
  const tab={window,calls,lose:''}
  async function fetch(url,init={}){
    if(closed)throw new TypeError('Failed to fetch')
    if(url==='/jobs'&&tab.lose==='request')throw new TypeError('Failed to fetch')
    const response=await s.remote(device,url,init)
    calls.push({url,input:init.body&&JSON.parse(init.body),output:await response.clone().json()})
    if(url==='/jobs'&&tab.lose==='response')throw new TypeError('Failed to fetch')
    return response
  }
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,
    sessionStorage:window.sessionStorage,MutationObserver:window.MutationObserver,setInterval:()=>0,fetch}
  const old=Object.keys(bindings).map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)])
  for(const [name,value] of Object.entries(bindings))Object.defineProperty(globalThis,name,{configurable:true,writable:true,value})
  let closed=false
  const el=selector=>window.document.querySelector(selector)
  const until=async(check,label)=>{
    for(let i=0;i<600;i++){if(check())return;await delay(10)}
    assert.fail(label+' · '+el('#requestBanner').textContent+' · '+el('#error').textContent)
  }
  Object.assign(tab,{el,until,
    async close(){
      if(closed)return
      el('#error').click()
      await delay(30)
      closed=true
      keep()
      for(const [name,descriptor] of old){
        if(descriptor)Object.defineProperty(globalThis,name,descriptor)
        else delete globalThis[name]
      }
      window.close()
    },
    row:id=>el(`#requestList [data-request="${id}"]`),
    label:id=>tab.row(id)?.querySelector('.request-state').textContent,
    resend:id=>tab.row(id).querySelector('.request-resend'),
    shows:(id,text)=>until(()=>tab.label(id)===text,text+' 표시 안 됨'),
    stored:()=>JSON.parse(window.localStorage.getItem(REQUESTS_KEY)||'[]'),
    refresh:()=>window.dispatchEvent(new window.Event('online')),
    async login(key){
      await until(()=>!el('#login').hidden,'로그인 화면 없음')
      el('#unlock input').value=key
      await el('#unlock').onsubmit({preventDefault(){}})
      await until(()=>el('#connection').textContent.startsWith('●'),'로그인 실패')
    },
    async send(prompt){
      el('#compose textarea').value=prompt
      await el('#compose').onsubmit({preventDefault(){}})
      keep()
      return tab.stored().find(row=>row.summary===prompt)?.id
    }
  })
  t.after(tab.close)
  await import('../public/app.js?request-integration-'+(++tabs))
  await until(()=>!el('#login').hidden,'로그인 화면 없음')
  return tab
}

test('응답이 끊긴 요청은 새 탭에서 승인 대기로 보이고 승인하면 실행 중과 완료로 바뀐다',unix,async t=>{
  const s=await fixture(t),device=phone(),{secret}=s.member
  const first=await open(t,s,device)
  await first.login(secret)
  first.lose='response'
  const id=await first.send('승인이 필요한 요청')
  await first.close()
  assert.ok(device.local[REQUESTS_KEY].includes(id))

  const tab=await open(t,s,device)
  await tab.until(()=>!tab.el('#login').hidden,'로그인 화면 없음')
  // The notice stays while the request is unconfirmed. Under load the new tab may confirm it before it asks
  // to sign in, and then no notice is needed. A slow runner may not have drawn it yet.
  await tab.until(()=>tab.el('#requestLogin').hidden===false||tab.stored().some(row=>row.id===id&&row.confirmed),'요청 확인 로그인 안내 없음')
  await tab.login(secret)
  await tab.shows(id,'승인 대기')
  assert.equal(tab.resend(id).hidden,true)
  const [job]=await s.jobs()
  assert.equal(job.requestId,id)
  assert.equal(tab.stored()[0].jobId,job.id)
  assert.equal(tab.stored()[0].body,undefined)

  await s.host('/decision',{id:job.id,action:'approve'})
  tab.refresh()
  await tab.shows(id,'실행 중')
  s.release()
  for(let i=0;i<300&&(await s.jobs())[0].status==='실행 중';i++)await delay(40)
  tab.refresh()
  await tab.shows(id,'완료')
  assert.equal((await s.jobs()).length,1)
  await tab.close()
  s.clean(device)
})

test('재인증 뒤 미접수 요청을 같은 ID로 다시 보내고 응답이 또 끊겨도 작업은 하나다',unix,async t=>{
  const s=await fixture(t),device=phone(),before=await s.keys()
  const tab=await open(t,s,device)
  await tab.login(before.request)
  tab.lose='request'
  const id=await tab.send('닿지 않은 요청')
  await tab.shows(id,'미접수')
  assert.deepEqual(await s.jobs(),[])

  // Temporary keys end with the server, so the phone has to sign in again.
  await s.boot()
  const after=await s.keys()
  assert.notEqual(before.request,after.request)
  tab.refresh()
  await tab.until(()=>!tab.el('#login').hidden,'재인증 화면 없음')
  assert.equal(tab.el('#requestLogin').hidden,false)
  await tab.login(after.request)
  await tab.shows(id,'미접수')
  const {body}=tab.stored()[0]
  assert.equal(body.requestId,id)

  tab.lose='response'
  await tab.resend(id).onclick()
  await tab.shows(id,'승인 대기')
  const [job]=await s.jobs()
  assert.equal(job.requestId,id)
  // Another tab that still has the original sends it once more.
  const again=await s.remote(device,'/jobs',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+after.request},body:JSON.stringify(body)})
  assert.equal(again.status,202)
  assert.equal((await again.json()).id,job.id)
  assert.equal((await s.jobs()).length,1)
  await tab.close()
  s.clean(device)
})

test('같은 휴대폰에서 조회 키나 등록 기기 키로 바꿔도 접수된 요청을 미접수로 보이지 않는다',unix,async t=>{
  const s=await fixture(t),device=phone(),{view,request}=await s.keys(),{secret}=s.member
  const first=await open(t,s,device)
  await first.login(request)
  first.lose='response'
  const id=await first.send('키를 바꿀 요청')
  await first.close()
  for(const key of [view,secret]){
    const saved=structuredClone(device)
    const tab=await open(t,s,saved)
    await tab.login(key)
    await tab.shows(id,'승인 대기')
    await tab.close()
  }
  // The other way round: sent with the device key, then signed in with a temporary key.
  const second=await open(t,s,device)
  await second.login(secret)
  second.lose='response'
  const other=await second.send('기기 키로 보낸 요청')
  await second.close()
  const tab=await open(t,s,device)
  await tab.login(request)
  await tab.shows(other,'승인 대기')
  assert.equal((await s.jobs()).length,2)
  await tab.close()
  s.clean(device)
})

test('다른 기기는 요청 ID를 알아도 접수 여부를 알 수 없다',unix,async t=>{
  const s=await fixture(t),device=phone(),{view,request}=await s.keys(),{secret}=s.member
  const mine=await open(t,s,device)
  await mine.login(request)
  const id=await mine.send('내 휴대폰 요청')
  await mine.close()
  const [job]=await s.jobs()
  // The ID and the original were copied, and the same temporary key may be shared.
  const copied={id,at:Date.now()-60000,summary:'복사한 요청',projectId:'default',sentAt:0,confirmed:false}
  for(const key of [request,secret,view]){
    const stranger=phone()
    stranger.local[REQUESTS_KEY]=JSON.stringify([copied])
    const tab=await open(t,s,stranger)
    await tab.login(key)
    await tab.shows(id,'미접수')
    const status=tab.calls.filter(call=>call.url==='/request-status')
    assert.ok(status.length)
    for(const {output} of status)assert.deepEqual(output,{requests:[{requestId:id,status:'missing'}]})
    for(const {output} of tab.calls.filter(call=>call.url==='/state'))for(const row of output.jobs||[]){
      for(const field of ['requestId','requestOwner','requestBrowser','receipt'])assert.ok(!Object.hasOwn(row,field),field)
    }
    await tab.close()
    s.clean(stranger)
  }
  // Without a cookie, a view-only key must not borrow the identity of the temporary key.
  const answer=await s.remote({},'/request-status',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+view},body:JSON.stringify({requestIds:[id]})})
  assert.deepEqual(await answer.json(),{requests:[{requestId:id,status:'missing'}]})
  assert.deepEqual((await s.jobs()).map(row=>row.id),[job.id])
})

test('서버의 모든 작업 상태가 화면의 접수 상태로 표시된다',unix,async t=>{
  const labels={'승인 대기':'승인 대기','완료':'완료','검토 필요':'완료','거절':'취소됨','취소됨':'취소됨','실패':'실패','검증 실패':'실패',
    '시간 종료':'실패','예산 도달':'실패','한도 도달':'실패','인증 필요':'실패','검토 미완료':'실패','통합 보류':'실패','중단':'실패','새로운 상태':'접수됨'}
  const s=await fixture(t),{id:deviceId,secret}=s.member
  await s.stop()
  const rows=Object.keys(labels).map(status=>({id:randomUUID(),projectId:'default',mode:'Codex',prompt:status,session:'기본',date:Date.now(),
    steps:[],status,requestId:randomUUID(),requestOwner:'device:'+deviceId}))
  rows.push({...rows[13],id:randomUUID(),requestId:randomUUID(),stoppedByUser:true})
  const expected=[...Object.values(labels),'취소됨']
  s.seed(rows)
  await s.boot()
  for(let i=0;i<rows.length;i+=10){
    const part=rows.slice(i,i+10),device=phone()
    device.local[REQUESTS_KEY]=JSON.stringify(part.map(row=>({id:row.requestId,at:Date.now(),summary:'요청',projectId:'default',sentAt:0,confirmed:false})))
    const tab=await open(t,s,device)
    await tab.login(secret)
    await tab.until(()=>part.every(row=>!['접수 확인 중',undefined].includes(tab.label(row.requestId))),'조회 안 됨')
    assert.deepEqual(part.map(row=>[row.status,tab.label(row.requestId)]),part.map((row,n)=>[row.status,expected[i+n]]))
    await tab.close()
  }
})
