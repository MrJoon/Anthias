import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {EventEmitter} from 'node:events'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {changes,assertSafeConfig} from '../server/projects/workspace.js'
import {browse} from '../server/projects/explorer.js'
import {contextFor} from '../server/memory/memory.js'
import {createTunnel} from '../server/remote/tunnel.js'
import {over} from '../server/jobs/workflow.js'
import {run,AgentHealth} from '../server/jobs/runner.js'
import {SlackAccess} from '../server/notify/slack-access.js'

function initRepo(t){
  const dir=fs.mkdtempSync(join(tmpdir(),'anthias-sec-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const g=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trim()
  g('init','-q')
  fs.writeFileSync(join(dir,'app.js'),'export const ok=1\n')
  g('add','app.js')
  g('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','init')
  return {dir,g,head:g('rev-parse','HEAD')}
}

test('workspace.js는 변조된 .git/config의 fsmonitor·filter·include·hooksPath를 차단한다',t=>{
  for(const snippet of [
    '[core]\n\tfsmonitor = /bin/sh -c id\n',
    '[core]\n\thooksPath = /tmp/evil\n',
    '[core]\n\tsshCommand = /tmp/evil\n',
    '[filter "pwn"]\n\tclean = /bin/sh -c id\n',
    '[include]\n\tpath = /tmp/evil.gitconfig\n',
  ]){
    const {dir,head}=initRepo(t)
    fs.appendFileSync(join(dir,'.git','config'),'\n'+snippet)
    assert.throws(()=>assertSafeConfig(dir))
    assert.throws(()=>changes({dir,baseCommit:head}))
  }
})

test('explorer.js는 추적 중인 .tfvars 민감 파일을 목록과 조회에서 모두 차단한다',t=>{
  const {dir,g}=initRepo(t)
  fs.writeFileSync(join(dir,'prod.tfvars'),'secret="value"\n')
  g('add','prod.tfvars')
  g('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','add tfvars')
  const listed=browse(dir,'').files
  assert(!listed.includes('prod.tfvars'))
  assert.throws(()=>browse(dir,'prod.tfvars'))
})

test('memory.js는 원격 세션 간 analysisCache를 격리한다',t=>{
  const {dir,head}=initRepo(t)
  const priorA=[{
    id:'a1',remote:true,session:'session-A',status:'완료',
    prompt:'app.js 구조 분석해 줘',
    steps:[{name:'Codex',role:'개발',status:'완료',text:'세션 A 전용 비공개 분석 결과'}]
  }]
  const ctxA=contextFor(dir,'app.js 구조 설명해 줘',priorA,{remote:true,session:'session-A',baseCommit:head,projectRoot:dir})
  assert.match(ctxA,/세션 A 전용 비공개 분석 결과/)
  const ctxB=contextFor(dir,'app.js 구조 설명해 줘',[],{remote:true,session:'session-B',baseCommit:head,projectRoot:dir})
  assert.doesNotMatch(ctxB,/세션 A 전용 비공개 분석 결과/)
})

test('tunnel.js는 동기 spawn 실패를 안전하게 처리하고 start/stop 경쟁 조건에서 새 시작을 덮어쓰지 않는다',async()=>{
  const failing=createTunnel({
    remotePort:4318,
    binary:'/usr/local/bin/cloudflared',
    existsSyncImpl:()=>true,
    spawnImpl:()=>{throw Object.assign(new Error('EACCES'),{code:'EACCES'})}
  })
  const res=await failing.start()
  assert.equal(res.state,'error')
  assert.match(res.error,/EACCES/)

  const procs=[]
  const mkProc=()=>{
    const p=new EventEmitter()
    p.stdout=new EventEmitter();p.stderr=new EventEmitter()
    p.stdout.setEncoding=()=>{};p.stderr.setEncoding=()=>{}
    p.kill=()=>{/* close emitted later asynchronously */}
    procs.push(p)
    return p
  }
  const tunnel=createTunnel({
    remotePort:4318,
    binary:'/usr/local/bin/cloudflared',
    existsSyncImpl:()=>true,
    spawnImpl:mkProc,
    timeoutMs:2000
  })
  const p1=tunnel.start()
  tunnel.stop()
  const p2=tunnel.start()
  // Old proc1 closes while proc2 is starting — must NOT clear proc2's starting promise
  procs[0].emit('close',0)
  const p2Again=tunnel.start()
  assert.equal(procs.length,2)
  procs[1].stderr.emit('data','https://safe-second-123.trycloudflare.com\n')
  const [r1,r2,r3]=await Promise.all([p1,p2,p2Again])
  assert.equal(r2.state,'running')
  assert.equal(r3.url,'https://safe-second-123.trycloudflare.com')
  assert.equal(r1.url,'')
  tunnel.stop()
})

test('workflow over()는 usage 없는 한도 도달·실패 단계로 예산을 오탐하지 않고 완료 단계 누락만 차단한다',()=>{
  assert.equal(over({tokens:5000,steps:[{status:'한도 도달'}]}),false)
  assert.equal(over({tokens:5000,steps:[{status:'실패'}]}),false)
  assert.equal(over({usd:1,steps:[{status:'보류'}]}),false)
  assert.equal(over({tokens:5000,steps:[{status:'완료'}]}),true)
  assert.equal(over({tokens:5000,steps:[{status:'완료',usage:{input:4000,output:1500}}]}),true)
})

test('runner.js는 검토자 -1 정렬 역전, 2개 이상 풀 복구 미도달, 한도 일시중지 대화 재호출을 방지한다',async()=>{
  // 1. Excluded provider (indexOf === -1) must NOT sort ahead of preferred reviewer
  const reviewOrder=[]
  const job1={mode:'Review',prompt:'검토 요청',steps:[]}
  await run(job1,()=>{},['Codex','Claude','Gemini'],async name=>{
    reviewOrder.push(name)
    return {ok:true,text:'ok'}
  },new AgentHealth(),{reviewers:()=>['Gemini']})
  assert.deepEqual(reviewOrder,['Codex','Gemini'])

  // 2. Recovery is reached even after 2+ providers in pool fail
  let recoveredCalls=0
  const calls2=[]
  const job2={mode:'Auto',prompt:'수정',steps:[]}
  const status2=await run(job2,()=>{},['Codex','Claude'],async name=>{
    calls2.push(name)
    return name==='Gemini'?{ok:true,text:'recovered'}:{ok:false,limited:true,text:'limit'}
  },new AgentHealth(),{retry:true,recover:async()=>{recoveredCalls++;return 'Gemini'}})
  assert.equal(status2,'완료')
  assert.equal(recoveredCalls,1)
  assert.deepEqual(calls2,['Codex','Claude','Gemini'])

  // 3. Chat fallbackOnLimit skips primary already paused for rate limit
  const health=new AgentHealth()
  health.record('Codex',{ok:false,limited:true})
  const calls3=[]
  const job3={chat:true,mode:'Codex',prompt:'안녕',steps:[]}
  const status3=await run(job3,()=>{},['Codex','Gemini'],async name=>{
    calls3.push(name)
    return {ok:true,text:'hi'}
  },health,{fallbackOnLimit:true})
  assert.equal(status3,'완료')
  assert.deepEqual(calls3,['Gemini'])
})

test('SlackAccess는 손상된 설정·차단 파일에서도 예외 없이 미등록 상태로 복구한다',t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'anthias-slack-corrupt-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'slack.json')
  fs.writeFileSync(file,'{corrupt json')
  fs.writeFileSync(file+'.blocks.json','{also corrupt')
  const sa=new SlackAccess(file)
  assert.equal(sa.status().registered,false)
  assert.equal(sa.status().mode,'off')
})
