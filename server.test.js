import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

test('원격 요청 권한, 승인, 사전 승인 한도와 회수', async t=>{
  const cwd=mkdtempSync(tmpdir()+'/anthias-test-')
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test')
  writeFileSync(cwd+'/codex','#!/bin/sh\nif [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi\n[ "$1 $2" = "exec --json" ] || exit 1\nsleep 0.1\necho \'{"type":"item.completed","item":{"type":"agent_message","text":"done"}}\'\n',{mode:0o700})
  writeFileSync(cwd+'/claude','#!/bin/sh\nexit 99\n',{mode:0o700})
  const port=20000+Math.floor(Math.random()*20000)
  const proc=spawn(process.execPath,[fileURLToPath(new URL('./server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,PATH:cwd+':/bin:/usr/bin',PORT:String(port)}
  })
  t.after(()=>{
    proc.kill()
    rmSync(cwd,{recursive:true,force:true})
  })
  await once(proc.stdout,'data')
  const local='http://127.0.0.1:'+port
  const remote='http://127.0.0.1:'+(port+1)
  const request=async(path,key,body,expected=200)=>{
    const res=await fetch((key?remote:local)+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{origin:local,authorization:'Bearer '+key,'content-type':'application/json'}
    })
    assert.equal(res.status,expected,path)
    return res.json()
  }
  const state=()=>request('/state')
  const grant=async action=>{
    await request('/grant',null,{action})
    return (await state()).grant?.secret
  }
  const task={prompt:'test',mode:'Auto'}
  const {key,available}=await state()
  assert.deepEqual(available,['Codex'])
  assert.equal((await state()).providers.find(p=>p.name==='Claude').status,'로그인 필요')
  await request('/providers',key,{action:'toggle',name:'Codex',enabled:false},403)
  await request('/providers',null,{action:'toggle',name:'Codex',enabled:false})
  assert.deepEqual((await state()).available,[])
  await request('/jobs',null,task,400)
  await request('/providers',null,{action:'toggle',name:'Codex',enabled:true})
  await request('/providers',null,{action:'prefer',category:'ui',name:'Codex'})
  assert.equal((await state()).preferred.ui,'Codex')
  writeFileSync(cwd+'/grok','#!/bin/sh\necho OK\n',{mode:0o700})
  await request('/providers',null,{action:'refresh'})
  assert.deepEqual((await state()).available,['Codex'])
  await request('/providers',null,{action:'test',name:'Grok'})
  assert((await state()).available.includes('Grok'))
  await request('/providers',null,{action:'toggle',name:'Grok',enabled:false})
  await request('/jobs',null,{...task,mode:'Grok'},400)
  await request('/jobs',null,{...task,mode:'Claude'},400)
  await request('/jobs',null,{...task,usd:-1},400)
  await request('/project',key,{path:cwd},403)
  await request('/state','wrong',undefined,401)
  await request('/jobs',key,task,403)
  await request('/files',key,undefined,403)
  await request('/providers',null,{action:'reserve',name:'Codex',percent:100})
  assert.deepEqual((await state()).order,[])
  await request('/jobs',null,task,409)
  await request('/providers',null,{action:'reserve',name:'Codex',percent:0})
  const queuedLocal=await request('/jobs',null,{...task,queue:true,when:Date.now()+60000},202)
  assert.equal(queuedLocal.status,'대기열')
  await request('/queue/cancel',null,{id:queuedLocal.id})
  assert.equal((await state()).jobs[0].status,'취소됨')
  const token=await grant('request')
  await request('/grant',token,{action:'away'},403)
  const queued=await request('/jobs',token,task,202)
  assert.equal(queued.status,'승인 대기')
  const approve={id:queued.id,action:'approve'}
  await request('/decision',token,approve,403)
  assert.equal((await state()).jobs[0].dir,undefined)
  await request('/decision',null,approve)
  await request('/decision',null,approve,409)
  async function finish(){
    for(let i=0;i<80;i++){
      const job=(await state()).jobs[0]
      if(job.status==='완료')return
      await delay(30)
    }
    assert.fail('작업 미완료')
  }
  await finish()
  const completed=(await state()).jobs[0]
  const rating={id:completed.id,index:0,rating:1}
  await request('/rating',token,rating,403)
  await request('/rating',null,rating)
  assert.equal((await state()).stats.test.Codex.signal,1)
  const remoteState=await request('/state',token)
  assert(!remoteState.stats&&!remoteState.preferred&&!remoteState.providers&&!remoteState.jobs[0].steps[0].rating)
  await request('/rating',null,{...rating,rating:0})
  assert.equal((await state()).stats.test.Codex.signal,0)
  assert(completed.validation.ok)
  assert.equal(completed.steps[0].model,'gpt-6.2-sol')
  assert(completed.started<=completed.steps[0].started)
  assert(completed.steps[0].finished<=completed.finished)
  const away=await grant('away')
  await request('/jobs',token,task,401)
  for(let i=0;i<3;i++){
    const started=await request('/jobs',away,task,202)
    assert.equal(started.status,'실행 중')
    if(i<2) await request('/jobs',away,task,409)
    await finish()
  }
  const fourth=await request('/jobs',away,task,202)
  assert.equal(fourth.status,'승인 대기')
  await request('/decision',null,{id:fourth.id,action:'reject'})
  await request('/jobs',away,{...task,defaultLlm:'Claude'},400)
  const withDefault=await request('/jobs',away,{...task,defaultLlm:'Codex'},202)
  assert.equal(withDefault.status,'승인 대기')
  await request('/decision',null,{id:withDefault.id,action:'reject'})
  const data=await request('/state',away)
  assert.equal(data.jobs[0].status,'거절')
  assert.equal(data.jobs[0].defaultLlm,'Codex')
  assert(!data.key && !data.grant.secret && !data.jobs.some(j=>j.dir))
  await request('/control',away,{id:queued.id,action:'resume',prompt:'x'},403)
  await request('/diff/'+queued.id,away,undefined,403)
  await grant('revoke')
  await request('/jobs',away,task,401)
  const started=await request('/jobs',null,{...task,session:'demo'},202)
  await request('/control',null,{id:started.id,action:'stop'})
  for(let i=0;i<60&&(await state()).jobs[0].status==='실행 중';i++)await delay(20)
  assert.equal((await state()).jobs[0].status,'중단')
  await request('/control',null,{id:started.id,action:'resume',prompt:'추가 지시'},202)
  await finish()
  assert.deepEqual((await state()).jobs[0].turns,['test'])
  assert.equal((await state()).jobs[0].session,'demo')
  await request('/main-chat',key,{name:'Codex'},403)
  await request('/tunnel',key,{action:'start'},403)
  assert.equal((await request('/state',key)).tunnel,undefined)
  assert.equal((await state()).tunnel.state,'stopped')
  assert.equal((await state()).tunnel.target,'http://127.0.0.1:'+(port+1))
  await request('/tunnel',null,{action:'refresh'})
  await request('/tunnel',null,{action:'stop'})
  await request('/tunnel',null,{action:'invalid'},400)
  await request('/dev',key,{action:'read'},403)
  await request('/dev',null,{action:'read',projectId:'other'},409)
  await request('/main-chat',null,{name:'Claude'},400)
  await request('/main-chat',null,{name:'Codex',model:'invalid'},400)
  await request('/main-chat',null,{name:'Codex',effort:'high'})
  assert.equal((await state()).mainChat.name,'Codex')
  assert.equal((await request('/state',key)).mainChat,undefined)
  await request('/jobs',null,{...task,chat:true,session:'채팅'},202)
  await finish()
  const chat=(await state()).jobs[0]
  assert.equal(chat.steps[0].role,'대화')
  assert.equal(chat.steps[0].effort,'high')
  assert.equal(chat.validation,undefined)
  const worker=await request('/jobs',null,{...task,session:'병렬 확인'},202)
  const dialog=await request('/jobs',null,{...task,chat:true},202)
  await request('/control',null,{id:dialog.id,action:'stop'})
  for(let i=0;i<100&&(await state()).jobs.some(j=>j.status==='실행 중');i++)await delay(30)
  const after=(await state()).jobs
  assert.equal(after.find(j=>j.id===dialog.id).status,'중단')
  assert.equal(after.find(j=>j.id===worker.id).status,'완료')
  await request('/main-chat',null,{name:''})
  await request('/jobs',null,{...task,chat:true},409)
  git('clone','-q',cwd,cwd+'/second')
  await request('/project',null,{path:cwd+'/second'})
  assert.equal((await state()).jobs.length,0)
  await request('/state',key,undefined,401)
  await request('/project',null,{id:'default'})
  assert.equal((await state()).jobs[0].id,dialog.id)
  assert((await state()).jobs.some(job=>job.id===started.id))
})

test('중단된 로컬 작업은 명시한 경우만 재시작 후 한 번 재개', async t=>{
  const cwd=mkdtempSync(tmpdir()+'/anthias-recovery-')
  const base=cwd+'/.anthias/'+Buffer.from(execFileSync('pwd',['-P'],{cwd,encoding:'utf8'}).trim()).toString('base64url')
  const {mkdirSync,readFileSync}=await import('node:fs')
  mkdirSync(base+'/recover',{recursive:true})
  writeFileSync(cwd+'/codex','#!/bin/sh\nif [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi\necho \'{"type":"item.completed","item":{"type":"agent_message","text":"resumed"}}\'\n',{mode:0o700})
  const git=(...args)=>execFileSync('git',args,{cwd:base+'/recover',encoding:'utf8'}).trim()
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test')
  const job={id:'recover',mode:'Auto',status:'실행 중',recover:true,steps:[],prompt:'work',baseCommit:git('rev-parse','HEAD')}
  writeFileSync(base+'/jobs.json',JSON.stringify([job,{...job,id:'skip',recover:false}]))
  const proc=spawn(process.execPath,[fileURLToPath(new URL('./server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,PATH:cwd+':/bin:/usr/bin',PORT:String(41000+Math.floor(Math.random()*9000))}
  })
  t.after(()=>{proc.kill();rmSync(cwd,{recursive:true,force:true})})
  await once(proc.stdout,'data')
  for(let i=0;i<100;i++){
    const [auto,skip]=JSON.parse(readFileSync(base+'/jobs.json'))
    if(auto.status==='완료'){
      assert(auto.recovered)
      assert.equal(auto.steps.length,1)
      assert.equal(skip.status,'중단')
      return
    }
    await delay(30)
  }
  assert.fail('재개 실패')
})
