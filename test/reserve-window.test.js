import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {freePort} from './free-port.js'

const HOUR=3600000,DAY=24*HOUR

// Real server with mock CLIs. Each CLI reports the quota written to its file.
async function start(t){
  const cwd=mkdtempSync(tmpdir()+'/anthias-reserve-')
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test')
  // A pending ".next" file replaces the quota after one more reading. The server kills the CLI
  // as soon as it has the answer, so the swap happens before printing.
  writeFileSync(cwd+'/codex',`#!/bin/sh
case "$1" in
login) echo "Logged in using ChatGPT";;
app-server) Q=$(cat "${cwd}/codex.json")
[ -f "${cwd}/codex.next" ] && mv "${cwd}/codex.next" "${cwd}/codex.json"
echo "$Q";;
exec) [ -f "${cwd}/codex.fail" ] && exit 1
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}';;
*) exit 1;;
esac
`,{mode:0o700})
  writeFileSync(cwd+'/grok',`#!/bin/sh
case "$*" in
*"usage --json"*) cat "${cwd}/grok.json";;
*stream-json*) [ -f "${cwd}/grok.fail" ] && exit 1
echo '{"type":"result","subtype":"success","is_error":false,"result":"grok done"}';;
*) echo OK;;
esac
`,{mode:0o700})
  const codexQuota=(week,left,file='codex.json')=>writeFileSync(cwd+'/'+file,JSON.stringify({id:2,result:{rateLimits:{
    primary:{usedPercent:10,resetsAt:Math.round((Date.now()+4*HOUR)/1000)},
    secondary:{usedPercent:100-week,resetsAt:Math.round((Date.now()+left)/1000)}
  }}})+'\n')
  const grokQuota=(plan,left)=>writeFileSync(cwd+'/grok.json',JSON.stringify({status:'ok',usedPercent:100-plan,resetsAt:new Date(Date.now()+left).toISOString()}))
  codexQuota(90,6*DAY)
  grokQuota(90,6*DAY)
  const port=await freePort(),base='http://127.0.0.1:'+port
  const proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)},stdio:'ignore'
  })
  t.after(()=>{proc.kill();rmSync(cwd,{recursive:true,force:true,maxRetries:5,retryDelay:50})})
  const state=async()=>(await fetch(base+'/state')).json()
  const post=async(path,body,expected=200)=>{
    const res=await fetch(base+path,{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(body)})
    assert.equal(res.status,expected,path+' '+JSON.stringify(body))
    return res.json()
  }
  const until=async(check,label)=>{
    for(let i=0;i<200;i++){
      const value=await check().catch(()=>null)
      if(value)return value
      await delay(40)
    }
    assert.fail(label)
  }
  const provider=body=>post('/providers',body)
  await until(async()=>(await state()).available.length===2,'서버 준비 실패')
  return {
    codexQuota,grokQuota,state,post,provider,
    fail:name=>writeFileSync(cwd+'/'+name+'.fail',''),
    refresh:async()=>{await provider({action:'refresh'});return state()},
    // The usage reading after a job must settle before the next quota change.
    work:async body=>{
      const {id}=await post('/jobs',{prompt:'app.js 값을 고쳐 줘',mode:'Auto',...body},202)
      return until(async()=>{
        const job=(await state()).jobs.find(j=>j.id===id)
        return !['실행 중','대기열'].includes(job?.status)&&job?.meter?.reason!=='조회 대기'&&job
      },'작업 미완료')
    }
  }
}

test('보존 한도는 주간 24%에서 12시간 남으면 실행하고 6일 남으면 보류하며 job.floor는 절대값이다',async t=>{
  const s=await start(t)
  await s.provider({action:'toggle',name:'Grok',enabled:false})
  await s.provider({action:'reserve',name:'Codex',percent:30})

  s.codexQuota(24,12*HOUR)
  const soon=await s.refresh()
  assert.deepEqual(soon.order,['Codex'])
  // The dashboard computes the effective reserve from these fields.
  for(const q of [soon.quota.Codex,soon.effectiveQuota.Codex]){
    assert.equal(q.week,24)
    assert.ok(q.weekResetAt>Date.now()&&q.fiveResetAt>Date.now())
  }
  const ran=await s.work()
  assert.deepEqual(ran.steps.map(x=>[x.name,x.reason]),[['Codex',undefined]])
  assert.equal(ran.steps[0].status,'완료')

  // The task's own floor ignores the imminent reset, for automatic and manual selection.
  const auto=await s.work({floor:30})
  assert.equal(auto.status,'중단')
  assert.equal(auto.steps.length,0)
  assert.match(auto.note,/최소 잔여량/)
  const manual=await s.work({mode:'Codex',floor:30})
  assert.equal(manual.steps[0].status,'한도 도달')
  assert.match(manual.steps[0].reason,/보존 한도 도달/)
  assert.equal((await s.work({floor:20})).steps[0].status,'완료')

  // The reading taken right before the call is checked again with the same rule.
  s.codexQuota(24,6*DAY,'codex.next')
  const changed=await s.work()
  assert.equal(changed.steps[0].status,'한도 도달')
  assert.match(changed.steps[0].reason,/보존 한도 도달/)

  const later=await s.refresh()
  assert.equal(later.quota.Codex.week,24)
  assert.deepEqual(later.order,[])
  await s.post('/jobs',{prompt:'test',mode:'Auto'},409)
  // Choosing the AI directly still bypasses the saved reserve.
  assert.equal((await s.work({mode:'Codex'})).steps[0].status,'완료')
})

test('recoveryFloor도 시간 비례로 적용한다',async t=>{
  const s=await start(t)
  s.fail('codex')
  await s.provider({action:'reserve',name:'Grok',percent:30})
  await s.provider({action:'recoveryFloor',name:'Grok',percent:10})

  // 8% is under the absolute 10% but over 10% x 3/7 = 4.3%.
  s.grokQuota(8,3*DAY)
  const ready=await s.refresh()
  assert.deepEqual(ready.order,['Codex'])
  assert.ok(ready.quota.Grok.planResetAt>Date.now())
  const recovered=await s.work()
  assert.deepEqual(recovered.steps.map(x=>[x.name,x.status]),[['Codex','실패'],['Grok','완료']])

  // 10% x 6.5/7 = 9.3%, so the same 8% stays held.
  s.grokQuota(8,6.5*DAY)
  await s.provider({action:'refresh'})
  const held=await s.work({session:'held'})
  assert.equal(held.status,'중단')
  assert.ok(held.steps.every(x=>x.name==='Codex'))
  assert.match(held.note,/Grok 30%\(지금 기준 28%\)/)
})

test('보류 안내 문구에 지금의 실효 기준을 함께 표시한다',async t=>{
  const s=await start(t)
  s.fail('grok')
  await s.provider({action:'reserve',name:'Codex',percent:30})
  s.codexQuota(1,12*HOUR)
  assert.deepEqual((await s.refresh()).order,['Grok'])
  const job=await s.work()
  assert.equal(job.steps.at(-1).status,'실패')
  assert.equal(job.note,'자동 전환 불가 · 보존 한도 적용 중 (Codex 30%(지금 기준 2%))')
})
