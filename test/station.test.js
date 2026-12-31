import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {devices,needsPin,ownerAction} from '../server/remote/devices.js'
import {recordQuota,projection,options,continuation,prioritize} from '../server/jobs/autonomy.js'
import {createProject} from '../server/projects/management.js'
import {apply,prepare,changes,git} from '../server/projects/workspace.js'
import {undo,deployments} from '../server/projects/delivery.js'
import {freePort} from './free-port.js'
function temp(t){
  const dir=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'station-')))
  t.after(()=>{try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})}catch{/* the server may still be writing; it must still be stopped */}})
  return dir
}
test('기기 권한 저장·확인·회수와 프로젝트별 접근 범위',t=>{
 const file=join(temp(t),'devices')
 const acl=devices(file)
 const member=acl.issue({name:'A',role:'member',days:1},'a')
 const owner=acl.issue({name:'B',role:'owner',days:7,pin:'demo-test-only'},'a')
 assert(!acl.get(member.secret,'b'))
 assert.equal(devices(file).get(owner.secret,'b').role,'owner')
 assert(!fs.readFileSync(file,'utf8').includes(owner.secret))
 assert(!acl.confirm(owner.id,'invalid'))
 assert(acl.confirm(owner.id,'demo-test-only'))
 assert(!ownerAction('/grant')&&!ownerAction('/devices')&&!ownerAction('/manage','restore'))
 assert(needsPin('/dev',{action:'git.push'}))
 acl.revoke(owner.id)
 assert(!devices(file).get(owner.secret,'a'))
})
test('자율 실행 조건과 잔여 한도 예측, 리셋 경계',()=>{
 const now=Date.now()
 assert.throws(()=>options({rounds:5}))
 assert.throws(()=>options({rounds:5,deadline:now-1,usd:1}))
 const job={...options({rounds:2,deadline:now+60000,usd:2}),round:1,steps:[],validation:{ok:true}}
 assert(continuation(job))
 job.steps.push({status:'완료',text:'[목표 완료]',role:'개발'})
 assert(!continuation(job))
 job.instruction={text:'수정'}
 assert.equal(continuation(job).text,'수정')
 const samples=recordQuota(recordQuota([],{A:{five:90}},now),{A:{five:80}},now+300000)
 assert.equal(projection(samples,'A').at,now+2700000)
 assert(!projection(recordQuota(samples,{A:{five:100}},now+600000),'A'))
 assert.deepEqual(prioritize([{name:'A'},{name:'B'}],{floor:30},{A:{five:50}}),[{name:'A'}])
})
test('검토한 변경만 반영하고 원본이 바뀌면 되돌리기를 중단한다',async t=>{
 const dir=temp(t),root=(await createProject(dir+'/source')).root
 const job={dir:dir+'/copy',status:'완료'}
 prepare(job,root)
 fs.writeFileSync(job.dir+'/hello.txt','hello')
 job.appliedHash=changes(job).hash
 apply(job,root,job.appliedHash)
 fs.writeFileSync(root+'/hello.txt','user edits')
 assert.throws(()=>undo(job,root))
 fs.writeFileSync(root+'/hello.txt','hello')
 undo(job,root)
 assert(!fs.existsSync(root+'/hello.txt'))
 fs.mkdirSync(root+'/.github/workflows',{recursive:true})
 fs.writeFileSync(root+'/.github/workflows/deploy.yml','on: workflow_dispatch\n')
 git(root,['add','.'])
 git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','test'])
 assert.deepEqual(deployments(root),['deploy.yml'])
})
test('원격 소유자와 협업자, 승인함·중간 지시·동시 프로젝트·재인증',async t=>{
 const dir=temp(t), cwd=(await createProject(dir+'/pc')).root
 fs.writeFileSync(dir+'/codex',`#!/bin/sh
if [ "$1" = login ]; then echo 'Logged in using ChatGPT'; exit 0; fi
[ "$1" = exec ] || exit 1
sleep 0.5
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done [목표 완료]"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":5}}'
`,{mode:0o700})
 const port=await freePort()
 const proc=spawn(process.execPath,[join(import.meta.dirname,'..','server.js')],{cwd,env:{HOME:dir,TMPDIR:dir,PATH:dir+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}})
 proc.stderr.on('data',x=>t.diagnostic(x.toString()))
 await once(proc.stdout,'data')
 t.after(()=>proc.kill())
 const origin='http://127.0.0.1:'+port
 let projectId='default'
 async function req(path,key,body,expected=200,pin){
   const r=await fetch(key?'http://127.0.0.1:'+(port+1)+path:origin+path,{method:body?'POST':'GET',headers:{origin,authorization:'Bearer '+key,'content-type':'application/json','x-anthias-project':projectId,...(pin?{'x-anthias-confirm':pin}:{})},body:body?JSON.stringify(body):undefined})
   assert.equal(r.status,expected,path)
   return r.json()
 }
 const pin='demo-test-only'
 const issue=role=>req('/devices',null,{action:'issue',projectId,name:role,days:1,role,pin},201)
 const owner=await issue('owner'), member=await issue('member'), guest=await issue('guest')
 const token=owner.secret
 const state=()=>req('/state',token)
 const data=await state()
 assert(!data.key&&!data.grant&&!data.devices&&!data.slack&&!data.tunnel)
 await req('/devices',token,{action:'issue'},403)
 await req('/manage',token,{action:'logs',projectId},428)
 await req('/manage',token,{action:'logs',projectId},200,pin)
 await req('/jobs',guest.secret,{mode:'Auto',prompt:'test'},403)
 const second=await req('/manage',token,{action:'create',name:'second',projectId})
 const work=await req('/jobs',member.secret,{mode:'Codex',prompt:'test'},202)
 assert.equal(work.status,'승인 대기')
 await req('/decision',token,{action:'approve',id:work.id})
 await req('/control',token,{action:'steer',id:work.id,text:'follow up',mode:'Codex'},202)
 await req('/project',token,{id:second.id})
 projectId=second.id
 await req('/state',member.secret,null,401)
 const other=await req('/jobs',token,{mode:'Codex',prompt:'test',rounds:3,tokens:1000,deadline:Date.now()+60000},202)
 assert.equal(other.status,'실행 중')
 for(let i=0;i<120&&(await state()).jobs[0]?.status==='실행 중';i++)await sleep(50)
 assert.equal((await state()).jobs[0].status,'완료')
 await req('/project',token,{id:'default'})
 projectId='default'
 for(let i=0;i<120&&(await state()).jobs[0]?.status==='실행 중';i++)await sleep(50)
 const j=(await state()).jobs.find(j=>j.id===work.id)
 assert.equal(j.round,2)
 assert.equal(j.directives[0],'follow up')
 await req('/devices',null,{action:'revoke',id:owner.id})
 await req('/state',token,null,401)
})

test('모의 Gemini 파일 접근 거부 → Codex 실제 임시 파일 변경 → 다음 Auto가 실패 경로 회피',async t=>{
 const dir=temp(t),cwd=(await createProject(dir+'/app')).root
 fs.writeFileSync(dir+'/agy',`#!/bin/sh
if [ "$1" = usage ]; then printf 'Gemini Models\\tFive Hour Limit Remaining\\t99%%\\n'; exit 0; fi
case " $* " in *" -p "*) echo '{"event":"result","result":{"status":"FAILURE","denied_actions":[{"action":"read_file"}]}}';; esac
`,{mode:0o700})
 fs.writeFileSync(dir+'/codex',`#!/bin/sh
if [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi
[ "$1" = exec ] || exit 1
echo 'ok' > result.txt
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":8,"output_tokens":2}}'
`,{mode:0o700})
 const port=await freePort()
 const proc=spawn(process.execPath,[join(import.meta.dirname,'..','server.js')],{cwd,env:{HOME:dir,TMPDIR:dir,PATH:dir+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}})
 t.after(()=>proc.kill())
 await once(proc.stdout,'data')
 const origin='http://127.0.0.1:'+port
 const state=()=>fetch(origin+'/state').then(r=>r.json())
 for(let i=0;i<80&&(await state()).available.length!==2;i++)await sleep(50)
 async function task(){
   const response=await fetch(origin+'/jobs',{method:'POST',headers:{origin,'content-type':'application/json'},
     body:JSON.stringify({prompt:'result.txt 문구 수정',mode:'Auto',strategy:'quota'})})
   assert.equal(response.status,202)
   for(let i=0;i<100;i++){
     const job=(await state()).jobs[0]
     if(job.status!=='실행 중')return job
     await sleep(50)
   }
   assert.fail('시간 초과')
 }
 const first=await task()
 assert.equal(first.outcome,'대체 성공')
 assert.equal(first.steps[0].reason,'파일 읽기 권한 거부')
 assert.equal(fs.readFileSync(join(first.dir,'result.txt'),'utf8').trim(),'ok')
 const next=await task()
 assert.deepEqual(next.steps.map(s=>s.name),['Codex'])
 assert.match(next.routing.reason,/권한 거부/)
})

test('한도 비교에서 서로 다른 두 요청을 한 번씩 실행하고 한 쌍을 기록한다',async t=>{
 const dir=temp(t),cwd=(await createProject(dir+'/app')).root
 fs.writeFileSync(dir+'/agy',`#!/bin/sh
if [ "$1" = usage ]; then printf 'Gemini Models\\tFive Hour Limit Remaining\\t92%%\\t2099-01-01T00:00:00Z\\n'; exit 0; fi
case " $* " in *" -p "*) echo done > result.txt; echo '{"event":"result","result":{"status":"SUCCESS","result":"done"}}';; esac
`,{mode:0o700})
 fs.writeFileSync(dir+'/codex',`#!/bin/sh
if [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi
if [ "$1" = app-server ]; then
 echo '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":40,"resetsAt":4070908800}}}}'
 exit 0
fi
[ "$1" = exec ] || exit 1
echo done > result.txt
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
`,{mode:0o700})
 const port=await freePort()
 const proc=spawn(process.execPath,[join(import.meta.dirname,'..','server.js')],{cwd,env:{HOME:dir,TMPDIR:dir,PATH:dir+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}})
 t.after(()=>proc.kill())
 await once(proc.stdout,'data')
 const origin='http://127.0.0.1:'+port
 const state=()=>fetch(origin+'/state').then(r=>r.json())
 const post=async(path,data)=>{
   const r=await fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({projectId:'default',...data})})
   assert.ok(r.ok,await r.text())
 }
 for(let i=0;i<80&&(await state()).available.length!==2;i++)await sleep(50)
 await post('/hub',{action:'experiment',active:true,baseline:'Codex'})
 for(const prompt of ['버튼 색상 수정','제목 색상 수정']){
   await post('/jobs',{mode:'Auto',prompt,strategy:'balanced'})
   for(let i=0;i<100;i++){
     const s=await state()
     if(s.jobs.every(j=>j.status==='완료')&&Object.values(s.savings.observed).reduce((n,r)=>n+r.five.count,0)===s.jobs.length)break
     await sleep(50)
   }
 }
 const s=await state()
 assert.deepEqual(s.jobs.map(j=>j.steps.length),[1,1])
 assert.equal(s.savings.results.five.count,1,JSON.stringify(s.savings))
 assert.equal(s.savings.results.week.count,0)
 assert.equal(s.savings.results.five.change,null)
})
