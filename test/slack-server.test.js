import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {freePort} from './free-port.js'

async function fixture(t,lang='ko_KR.UTF-8'){
  const cwd=mkdtempSync(tmpdir()+'/anthias-auth-')
  const port=await freePort()
  writeFileSync(cwd+'/mock.mjs',`
    import fs from 'node:fs'
    globalThis.fetch=async(url,opts)=>{
      fs.appendFileSync('out',JSON.stringify(JSON.parse(opts.body))+'\\n')
      return new Response('ok')
    }
  `)
  writeFileSync(cwd+'/codex','#!/bin/sh\nif [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi\nexit 1\n',{mode:0o700})
  const child=spawn(process.execPath,['--import',cwd+'/mock.mjs',fileURLToPath(new URL('../server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port),LANG:lang,LC_ALL:lang}
  })
  t.after(()=>{child.kill();rmSync(cwd,{recursive:true,force:true})})
  await once(child.stdout,'data')
  async function request(remote,path,body,status,secret,ip){
    const origin='http://127.0.0.1:'+(port+Number(remote))
    const r=await fetch(origin+path,{method:body?'POST':'GET',headers:{origin,...(ip?{'cf-connecting-ip':ip}:{}),'content-type':'application/json',...(secret?{authorization:'Bearer '+secret}:{})},body:body?JSON.stringify(body):undefined})
    assert.equal(r.status,status,path)
    return r.json()
  }
  const url=['https:','','hooks.slack.com','services','TEST','CHANNEL','FAKE'].join('/')
  return {request,url,cwd}
}
test('Slack 로그인, 조회와 승인 권한 분리, 한도 공유 및 회수',async t=>{
  const {request,url,cwd}=await fixture(t)
  await request(true,'/auth/code',{},403)
  await request(false,'/slack',{action:'save',url,alerts:true,mode:'away',language:'ko'},200)
  const local=await request(false,'/state',null,200)
  assert(!JSON.stringify(local).includes(url))
  assert.equal((await request(true,'/state',null,401)).slack,true)
  const codeRequest=await request(true,'/auth/code',{},200)
  assert.equal(codeRequest.code,undefined)
  const code=readFileSync(cwd+'/out','utf8').match(/코드 (\d{8})/)[1]
  const input={id:codeRequest.id,code}
  const {secret}=await request(true,'/auth/verify',input,200)
  await request(true,'/auth/verify',input,401)
  await request(true,'/slack',{action:'remove'},403,secret)
  const state=()=>request(true,'/state',null,200,secret)
  assert.equal((await state()).grant.remaining,0)
  await request(false,'/grant',{action:'away',hours:24,limit:20},200)
  assert.equal((await state()).grant.remaining,20)
  assert.equal((await request(true,'/jobs',{prompt:'test',mode:'Auto'},202,secret)).status,'실행 중')
  await wait(100)
  assert.equal((await state()).grant.remaining,19)
  await request(false,'/grant',{action:'revoke'},200)
  assert.equal((await request(true,'/jobs',{prompt:'test',mode:'Auto'},202,secret)).status,'승인 대기')
  await request(false,'/slack',{action:'revoke'},200)
  await request(true,'/state',null,401,secret)
})

for(const mode of ['request','direct'])test('Slack 인증 후 연결 실행 권한 '+mode,async t=>{
  const {request,url,cwd}=await fixture(t)
  await request(false,'/slack',{action:'save',url,alerts:true,mode,language:'ko'},200)
  const login=await request(true,'/auth/code',{},200)
  const code=readFileSync(cwd+'/out','utf8').match(/코드 (\d{8})/)[1]
  const {secret}=await request(true,'/auth/verify',{id:login.id,code},200)
  const submit=()=>request(true,'/jobs',{prompt:'test',mode:'Auto'},202,secret)
  const first=await submit()
  if(mode==='request'){
    assert.equal(first.status,'승인 대기')
    const decision={id:first.id,action:'approveSession'}
    await request(true,'/decision',decision,403,secret)
    const ownerState=await request(false,'/state',null,200)
    assert(ownerState.jobs.find(j=>j.id===first.id).sessionApprovalUntil)
    assert(!JSON.stringify(ownerState).includes(secret))
    await request(false,'/decision',decision,200)
  }else assert.equal(first.status,'실행 중')
  for(let i=0;i<40;i++){
    if(!(await request(true,'/state',null,200,secret)).jobs.some(j=>j.status==='실행 중'))break
    await wait(50)
  }
  assert.equal((await request(true,'/state',null,200,secret)).grant.direct,true)
  assert.equal((await submit()).status,'실행 중')
  await request(true,'/auth/logout',{},200,secret)
  await request(true,'/state',null,401,secret)
})

test('Cloudflare IP별 OTP 차단과 Slack 경보는 일반 알림 설정과 독립적이다',async t=>{
  const {request,url,cwd}=await fixture(t)
  await request(false,'/slack',{action:'save',url,alerts:false,mode:'direct',language:'ko'},200)
  const {id}=await request(true,'/auth/code',{},200,null,'192.0.2.20')
  for(let i=1;i<=5;i++)await request(true,'/auth/verify',{id,code:'bad'},i===5?429:401,null,'192.0.2.20')
  assert.equal((await request(true,'/auth/code',{},429,null,'192.0.2.20')).blocked,true)
  assert.equal((await request(true,'/auth/code',{},429,null,'192.0.2.21')).blocked,undefined)
  const out=readFileSync(cwd+'/out','utf8').split('\n').filter(line=>line.includes('차단'))
  assert.equal(out.length,1)
  assert.match(out[0],/192\.0\.2\.20/)
  assert(!out[0].includes(id))
})

test('웹훅 테스트, 설정 및 이벤트 전송은 PC와 현재 프로젝트로 제한한다',async t=>{
  const {request,url,cwd}=await fixture(t)
  const projectId=(await request(false,'/state',null,200)).projectId
  const body={action:'test',projectId,url,mode:'view',alerts:false,language:'ko'}
  await request(false,'/slack',{...body,projectId:'different'},409)
  await request(false,'/slack',body,200)
  assert.equal((await request(false,'/state',null,200)).slack.registered,false)
  await request(false,'/slack',{...body,action:'save'},200)
  const events={complete:false,failed:true,approval:true,quota:false,server:false}
  await request(false,'/slack',{action:'notifications',enabled:true,events,projectId},200)
  const local=await request(false,'/state',null,200)
  assert.deepEqual(local.webhooks.events,{...events,'talk-round':true,'talk-done':true})
  assert(!JSON.stringify(local).includes(url))
  const remote=await request(true,'/state',null,200,local.key)
  assert.equal(remote.webhooks,undefined)
  await request(true,'/slack',body,403,local.key)
  assert.equal(readFileSync(cwd+'/out','utf8').trim().split('\n').length,2)
})

test('서버는 시스템 언어로 시작하고 요청에 담긴 알림 언어를 이후 전송에 쓴다',async t=>{
  const {request,url,cwd}=await fixture(t,'en_US.UTF-8')
  const last=()=>JSON.parse(readFileSync(cwd+'/out','utf8').trim().split('\n').at(-1)).text
  const body={action:'save',url,alerts:false,mode:'view'}
  await request(false,'/slack',body,200)
  // System language is Korean when the host Intl locale starts with ko.
  assert.match(last(),/Connected! You'll hear from me here when a task finishes\.|연결됐어요! 작업이 끝나면 여기로 알려 드릴게요\./)
  await request(false,'/slack',{...body,language:'en'},200)
  assert.match(last(),/Connected! You'll hear from me here when a task finishes\./)
  await request(false,'/slack',{...body,language:'ko'},200)
  assert.match(last(),/연결됐어요! 작업이 끝나면 여기로 알려 드릴게요\./)
  const events={complete:true,failed:true,approval:true,quota:false,server:false}
  await request(false,'/slack',{action:'notifications',enabled:true,events,language:'en'},200)
  await request(false,'/slack',{...body,language:'fr'},200)
  assert.match(last(),/Connected! You'll hear from me here when a task finishes\./)
  const {id}=await request(true,'/auth/code',{},200)
  const code=last().match(/code (\d{8})/)[1]
  assert.doesNotMatch(last(),/[가-힣]/)
  await request(true,'/auth/verify',{id,code},200)
})

test('서버의 승인 요청 알림은 기본으로 이름을 빼고, 켜면 폴더명이나 별칭과 세션 이름만 더한다',async t=>{
  const {request,url,cwd}=await fixture(t)
  const payloads=()=>readFileSync(cwd+'/out','utf8').trim().split('\n').map(line=>JSON.parse(line))
  await request(false,'/slack',{action:'save',url,alerts:false,mode:'request',language:'ko'},200)
  const login=await request(true,'/auth/code',{},200)
  const {secret}=await request(true,'/auth/verify',{id:login.id,code:payloads().at(-1).text.match(/코드 (\d{8})/)[1]},200)
  const configure=(extra,status=200)=>request(false,'/slack',{action:'notifications',enabled:true,...extra},status)
  async function pending(){
    const count=payloads().length
    const job=await request(true,'/jobs',{prompt:'PROMPT_SECRET',mode:'Auto',session:'Checkout fixes'},202,secret)
    assert.equal(job.status,'승인 대기')
    for(let i=0;i<100&&payloads().length===count;i++)await wait(20)
    const added=payloads().slice(count)
    assert.equal(added.length,1)
    const raw=JSON.stringify(added[0])
    assert.doesNotMatch(raw,/PROMPT_SECRET|https?:/)
    assert(!raw.includes(cwd))
    return {payload:added[0],id:'#'+job.id.slice(0,8)}
  }
  const folder=cwd.split('/').at(-1)

  await configure({})
  const {webhooks}=await request(false,'/state',null,200)
  assert.equal(webhooks.showProjectSession,false)
  assert.equal(webhooks.projectAlias,'')
  assert.equal(webhooks.projectFolder,folder)
  const off=await pending()
  assert.deepEqual(off.payload,{
    text:'🙋 휴대폰에서 보낸 작업이 승인을 기다려요\n작업 상세 화면에서 승인하거나 거절하세요.',
    mrkdwn:false,unfurl_links:false,unfurl_media:false,
    blocks:[
      {type:'section',text:{type:'mrkdwn',text:'*🙋 휴대폰에서 보낸 작업이 승인을 기다려요*'}},
      {type:'section',text:{type:'plain_text',text:'작업 상세 화면에서 승인하거나 거절하세요.'}},
      {type:'context',elements:[{type:'plain_text',text:`Anthias · ${off.id}`}]}
    ]
  })
  assert(!JSON.stringify(off.payload).includes(folder)&&!JSON.stringify(off.payload).includes('Checkout fixes'))

  await configure({showProjectSession:true})
  const named=await pending()
  assert.equal(named.payload.blocks[2].elements[0].text,`Anthias · ${folder} · Checkout fixes · ${named.id}`)

  await configure({projectAlias:'Store',language:'en'})
  const alias=await pending()
  assert.deepEqual(alias.payload,{
    text:'🙋 A task from your phone is waiting for approval\nApprove or reject this job on the job details screen.',
    mrkdwn:false,unfurl_links:false,unfurl_media:false,
    blocks:[
      {type:'section',text:{type:'mrkdwn',text:'*🙋 A task from your phone is waiting for approval*'}},
      {type:'section',text:{type:'plain_text',text:'Approve or reject this job on the job details screen.'}},
      {type:'context',elements:[{type:'plain_text',text:`Anthias · Store · Checkout fixes · ${alias.id}`}]}
    ]
  })
  assert(!JSON.stringify(alias.payload).includes(folder))

  await configure({projectAlias:'https://example.org'},400)
  assert.equal((await request(false,'/state',null,200)).webhooks.projectAlias,'Store')
  assert.equal((await request(true,'/state',null,200,secret)).webhooks,undefined)
  await request(true,'/slack',{action:'notifications',enabled:true,showProjectSession:false},403,secret)
})
