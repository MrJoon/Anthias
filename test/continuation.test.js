import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {git,prepare,prepareContinuation,changes,reviewDiff,unresolved} from '../server/projects/workspace.js'
import {hasIndependentReview} from '../public/planner.js'
import {workflow} from '../server/jobs/workflow.js'
import {AgentHealth} from '../server/jobs/runner.js'

const write=(dir,file,value)=>fs.writeFileSync(join(dir,file),value)
const read=(dir,file)=>fs.readFileSync(join(dir,file),'utf8')
function repo(t){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-continue-')))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:5}))
  const root=join(home,'source')
  git(home,['init','-q','source'])
  const g=(...args)=>git(root,args).trim()
  g('config','user.name','Test')
  g('config','user.email','test@localhost')
  const save=()=>{g('add','-A');g('commit','-qm','fixture');return g('rev-parse','HEAD')}
  write(root,'app.js','const base = 1\n')
  write(root,'delete.txt','old\n')
  write(root,'binary.dat',Buffer.from([0,255,1]))
  save()
  return {root,home,g,save}
}

test('이전 인덱스와 객체를 보존하며 새 파일·삭제·바이너리를 최신 HEAD에 옮긴다',t=>{
  const {root,home,save}=repo(t)
  const parent={dir:join(home,'first')}
  prepare(parent,root)
  write(parent.dir,'binary.dat',Buffer.from([0,254,2]))
  write(parent.dir,'new.txt','added\n')
  fs.unlinkSync(join(parent.dir,'delete.txt'))
  const index=fs.readFileSync(join(parent.dir,'.git/index'))
  const objects=()=>fs.readdirSync(join(parent.dir,'.git/objects'),{recursive:true}).sort()
  const before=objects()
  for(const moved of [false,true]){
    if(moved)write(root,'later.txt','later')
    const head=moved?save():parent.baseCommit
    const job={dir:join(home,'next-'+moved)}
    prepareContinuation(job,root,parent)
    assert.equal(job.baseCommit,head)
    if(moved)assert.equal(read(job.dir,'later.txt'),'later')
    assert.deepEqual(fs.readFileSync(join(job.dir,'binary.dat')),Buffer.from([0,254,2]))
    assert.equal(read(job.dir,'new.txt'),'added\n')
    assert(!fs.existsSync(join(job.dir,'delete.txt')))
    assert.match(changes(job).diff,/GIT binary patch/)
    assert.deepEqual(fs.readFileSync(join(parent.dir,'.git/index')),index)
    assert.deepEqual(objects(),before)
  }
})

test('미병합 파일은 검토용 diff를 읽어도 그대로 남는다',t=>{
  const {root,home,save}=repo(t)
  const parent={dir:join(home,'first')}
  prepare(parent,root)
  write(parent.dir,'app.js','const base = 2\n')
  write(root,'app.js','const base = 3\n')
  save()
  const job={dir:join(home,'next'),resolve:true}
  prepareContinuation(job,root,parent)
  assert.match(read(job.dir,'app.js'),/<<<<<<</)
  write(job.dir,'app.js','const base = 5\n')
  assert.match(reviewDiff(job).text,/base = 5/)
  changes(job)
  assert(unresolved(job))
  git(job.dir,['add','app.js'])
  assert(!unresolved(job))
})

test('원본에서 삭제된 파일도 앞 작업의 수정본과 함께 충돌로 표시한다',t=>{
  const {root,home,save}=repo(t)
  const parent={dir:join(home,'first')}
  prepare(parent,root)
  write(parent.dir,'app.js','const changed = 1\n')
  fs.unlinkSync(join(root,'app.js'))
  save()
  const job={dir:join(home,'next'),resolve:true}
  prepareContinuation(job,root,parent)
  assert.deepEqual(job.conflictFiles,['app.js'])
  assert.match(read(job.dir,'app.js'),/changed/)
  assert(unresolved(job))
})

test('순차·병렬 모두 앞 작성자를 피해 누적 변경과 두 요청을 검토한다',async t=>{
  const {root,home}=repo(t)
  const parent={dir:join(home,'first')}
  prepare(parent,root)
  write(parent.dir,'inherited.js','const inherited = 1\n')
  for(const mode of ['Review','Parallel']){
    const job={dir:join(home,mode),mode,steps:[],parentId:'parent',parentAuthors:['Claude'],
      prompt:'두 번째 요청',parentPrompt:'처음 요청',crossReview:true}
    prepareContinuation(job,root,parent)
    const reviews=[]
    const call=async(name,prompt,dir,choice,options)=>{
      if(prompt.includes('작업 DAG'))return {ok:true,text:'["one","two"]'}
      if(options.chat)reviews.push({name,prompt})
      else{
        assert.match(read(dir,'inherited.js'),/inherited/)
        write(dir,name+'.js','const next = 2\n')
      }
      return {ok:true,text:'[충족] 근거'}
    }
    const pool=['Codex','Claude','Gemini']
    const route=()=>pool.map(name=>({name}))
    assert.equal(await workflow(job,()=>{},pool,new AgentHealth(),null,'',call,route),'완료')
    // Lanes are reviewed first; the last review sees the inherited change and the whole result.
    assert.equal(reviews.length,mode==='Parallel'?3:1)
    const last=reviews.at(-1)
    assert.equal(last.name,'Gemini')
    for(const part of ['처음 요청','두 번째 요청','+const inherited','+const next'])assert(last.prompt.includes(part),part)
    assert(hasIndependentReview(job))
    job.steps.at(-1).name='Claude'
    assert(!hasIndependentReview(job))
  }
})

// Run real server processes with in-memory HTTP transport, including a stop and restart.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[]
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,body,secret})=>{
  const host='127.0.0.1:4317'
  const headers={host,origin:'http://'+host,'content-type':'application/json','x-anthias-project':'default'}
  if(secret)headers.authorization='Bearer '+secret
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method:body?'POST':'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handlers[Number(!!secret)](req,{setHeader(){},writeHead(code){status=code},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
async function server(t){
  let child
  t.after(stop)
  const fixture=repo(t),{root,home}=fixture
  for(const tool of ['codex','claude'])write(home,tool,`#!/bin/sh
case "$1" in
  --version) echo 2.1.347; exit 0;;
  login) echo 'Logged in using ChatGPT'; exit 0;;
  auth) echo '{"loggedIn":true,"subscriptionType":"team"}'; exit 0;;
  app-server) exit 1;;
esac
for arg do prompt="$arg"; done
answer=done
case "$prompt" in
  *'이전 교차 검토의 모든 항목'*TAG-review*)
    if test -f "$HOME/rechecked"; then answer='[충족] #1 확인'; else
      touch "$HOME/rechecked"
      answer='[미충족] #1 여전히 누락'
    fi
    ;;
  *'개발자 요약만 믿지 말고'*|*'이전 교차 검토의 모든 항목'*) answer=$(cat "$HOME/verdict");;
  *'해당 부분만 정확히'*) ;;
  *TAG-repair*)
    if grep -q 'second attempt' bad.js 2>/dev/null; then
      echo 'const repaired = 1' > bad.js
    elif test -f bad.js; then
      echo 'const = // second attempt' > bad.js
    else
      echo 'const =' > bad.js
    fi
    ;;
  *'[충돌 파일]'*)
    echo "$prompt" > "$HOME/conflict"
    grep -q '<<<<<<<' app.js || exit 1
    if test -f "$HOME/solve"; then echo 'const merged = 5' > app.js; fi
    ;;
  *TAG-third) echo 'const third = 3' > third.js;;
  *TAG-first) echo 'const first = 2' > app.js;;
  *TAG-review) echo 'const reviewed = 2' > app.js;;
  *TAG-bad) echo 'const =' > app.js;;
  *TAG-fresh) grep -q 'base = 1' app.js || exit 1; echo 'const fresh = 1' > fresh.js;;
  *TAG-wait)
    if ! test -f partial.js; then
      echo 'const partial = 1' > partial.js
      touch "$HOME/started"
      while test ! -f "$HOME/restart"; do sleep 0.05; done
    fi
    grep -q first app.js || exit 1
    echo 'const done = 1' > done.js;;
  *) grep -q first app.js || exit 1; echo 'const second = 3' > second.js;;
esac
if test "$(basename "$0")" = codex; then
  printf '{"type":"item.completed","item":{"type":"agent_message","text":"%s"}}\\n{"type":"turn.completed","usage":{"input_tokens":2,"output_tokens":1}}\\n' "$answer"
else
  printf '{"type":"result","subtype":"success","is_error":false,"result":"%s","usage":{"input_tokens":2,"output_tokens":1}}\\n' "$answer"
fi
`)
  for(const tool of ['codex','claude'])fs.chmodSync(join(home,tool),0o700)
  async function stop(){
    if(child?.exitCode===null&&child.signalCode===null){
      child.kill()
      await once(child,'exit')
    }
  }
  async function request(url,body,expected=200,secret){
    child.send({url,body,secret})
    const [{status,data}]=await once(child,'message')
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  }
  async function boot(){
    child=spawn(process.execPath,['--input-type=module','-e',serve,pathToFileURL(resolve('server.js')).href],{
      cwd:root,stdio:['ignore','ignore','inherit','ipc'],env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off'}
    })
    assert.equal((await once(child,'message'))[0],'ready')
    assert.equal((await request('/state')).available.length,2)
  }
  await boot()
  const find=async job=>(await request('/state')).jobs.find(j=>j.id===job.id)
  const wait=async(job,status='완료')=>{
    for(let i=0;i<300;i++){
      const current=await find(job)
      if(!['실행 중','대기열','복구 대기'].includes(current.status)){
        assert.equal(current.status,status,JSON.stringify(current))
        return current
      }
      await delay(30)
    }
    assert.fail('작업 시간 초과')
  }
  const submit=(tag,extra={},code=202,secret)=>request('/jobs',{mode:'Codex',prompt:'코드 수정 TAG-'+tag,...extra},code,secret)
  const diff=job=>request('/diff/'+job.id)
  const control=(job,action,extra={})=>request('/control',{id:job.id,action,...extra})
  return {...fixture,request,submit,find,wait,diff,control,boot,stop}
}
const unix={skip:process.platform==='win32',timeout:30000}

test('미커밋 변경은 작업 시작 시 다시 세고 원격 /state에는 개수만 보낸다',unix,async t=>{
  const {root,request,submit,wait,find}=await server(t)
  assert.deepEqual((await request('/state')).sourceDirty,{count:0,files:[]})
  const files=Array.from({length:7},(_,i)=>'private/file '+i+'.txt')
  fs.mkdirSync(join(root,'private'))
  for(const path of files)write(root,path,'local')

  // 직전 /state의 clean 캐시가 남아 있어도 시작 시점의 변경을 기록한다.
  const first=await wait(await submit('first'))
  assert.deepEqual(first.dirtyAtStart,{count:7})
  await request('/grant',{action:'request'})
  const local=await request('/state')
  assert.deepEqual(local.sourceDirty,{count:7,files:files.slice(0,5)})
  const remote=await request('/state',undefined,200,local.grant.secret)
  assert.equal(remote.remote,true)
  assert.deepEqual(remote.sourceDirty,{count:7})
  assert.ok(!JSON.stringify(remote).includes('private/file'))

  fs.unlinkSync(join(root,files[0]))
  const next=await wait(await submit('next',{continueFrom:first.id}))
  assert.deepEqual(next.dirtyAtStart,{count:6})
  fs.rmSync(join(root,'private'),{recursive:true})
  const clean=await wait(await submit('fresh'))
  assert.equal('dirtyAtStart' in clean,false)
  assert.deepEqual((await find(first)).dirtyAtStart,{count:7})
})

test('구문 오류만 있는 검증 수리는 원래 작성자가 먼저 고치고 다시 실패하면 다른 AI로 넘긴다',unix,async t=>{
  const {request,submit,wait}=await server(t)
  await request('/routing',{depth:'thorough'})
  const job=await wait(await submit('repair',{repair:true}))
  // 구문 오류만 있는 검증 실패는 원래 작성자가 먼저 한 번 고치고, 다시 실패하면 다른 AI로 인계 요약과 함께 넘긴다.
  assert.deepEqual(job.steps.map(step=>step.name),['Codex','Codex','Claude'])
  assert.equal(job.steps[1].handoff,undefined)
  assert.equal(job.steps[2].handoff.from,'Codex')
  assert.equal(job.steps[2].handoff.reason,'자동 검증 실패')
  assert.equal(job.steps[2].handoff.repair,true)
  assert.match(job.steps[2].handoff.summary,/이전 담당자의 마지막 보고\ndone/)
  assert.equal(job.validation.ok,true)
})

test('교차 검토는 첫 수정을 개발자에게 맡기고 재확인 후 두 번째 수정을 요약과 함께 넘긴다',unix,async t=>{
  const {home,request,submit,wait}=await server(t)
  await request('/routing',{depth:'thorough'})
  write(home,'verdict','[미충족] #1 예외 처리')
  const job=await wait(await submit('review',{mode:'Review'}))
  const [developer,reviewer,firstFix,firstRecheck,secondFix,secondRecheck]=job.steps
  assert.equal(firstFix.role,'수정')
  assert.equal(firstFix.name,developer.name)
  assert.equal(secondFix.role,'수정')
  assert.notEqual(secondFix.name,developer.name)
  assert.equal(secondFix.handoff.reason,'재검토 후 미충족')
  assert.match(secondFix.handoff.summary,/검토 미충족 사유/)
  assert.equal(firstRecheck.name,reviewer.name)
  assert.equal(secondRecheck.name,reviewer.name)
  assert.equal(job.quality.evidence.verdicts[0].status,'충족')
})

test('자동 후속 수정에서 이전 개발자는 제외하고 직접 지정하면 그대로 사용한다',unix,async t=>{
  const {home,submit,wait}=await server(t)
  const parent=await wait(await submit('first'))
  write(home,'verdict','[충족] 수정 확인')
  for(const mode of ['Review','Codex']){
    const next=await wait(await submit('next',{mode,prompt:'이전 오류를 고쳐 주세요 TAG-next',continueFrom:parent.id}))
    assert.equal(next.steps.find(step=>step.role==='개발').name,mode==='Review'?'Claude':'Codex')
    assert.equal(next.steps.find(step=>step.role==='검토')?.name,mode==='Review'?'Codex':undefined)
  }
})

test('실패한 후속 작업은 앞 변경 반영을 막지 않고 새로 시작은 HEAD를 사용한다',unix,async t=>{
  const {root,submit,request,wait,find,diff,control}=await server(t)
  const first=await wait(await submit('first'))
  const from={continueFrom:first.id}
  const old=await diff(first)
  await wait(await submit('bad',from),'검증 실패')
  assert.equal((await find(first)).supersededBy,undefined)
  const fresh=await wait(await submit('fresh'))
  assert.doesNotMatch((await diff(fresh)).diff,/const first/)
  assert((await submit('next',{...from,session:'other'},409)).reason)
  await request('/grant',{action:'request'})
  assert((await submit('next',from,409,(await request('/state')).grant.secret)).reason)
  assert.match((await submit('next',{...from,resolve:true},409)).reason,/최신 원본에 맞추기/)
  await control(first,'apply',{hash:old.hash})
  assert.match(read(root,'app.js'),/first/)
  await control(first,'undo')
  assert((await submit('next',from,409)).reason)
})

test('원격 요청은 원격 결과만 승계하며 충돌 없는 HEAD 이동은 해결 요청을 거절한다',unix,async t=>{
  const {root,request,submit,wait,save,diff}=await server(t)
  await request('/grant',{action:'away'})
  const {secret}=(await request('/state')).grant
  const first=await wait(await submit('first',{},202,secret))
  const from={continueFrom:first.id}
  write(root,'latest.txt','latest')
  const latest=save()
  assert.match((await request('/jobs',{...from,resolve:true},409,secret)).reason,/최신 원본에 맞추기/)
  const second=await wait(await submit('next',from,202,secret))
  assert(second.remote)
  assert.equal(second.baseCommit,latest)
  assert.equal(read(second.dir,'latest.txt'),'latest')
  const patch=await diff(second)
  assert.match(patch.diff,/first/)
  assert.match(patch.diff,/second/)
  assert.doesNotMatch(patch.diff,/latest.txt/)
})

test('이어서 실행하다 중지해도 앞 결과는 대체되지 않는다',unix,async t=>{
  const {home,submit,wait,control,find}=await server(t)
  const first=await wait(await submit('first'))
  const next=await submit('wait',{continueFrom:first.id})
  for(let i=0;i<200&&!fs.existsSync(join(home,'started'));i++)await delay(30)
  assert(fs.existsSync(join(home,'started')))
  await control(next,'stop')
  await wait(next,'중단')
  assert.equal((await find(first)).supersededBy,undefined)
  assert(!fs.existsSync(join(first.dir,'partial.js')))
})

test('누적 결과와 검토 승계, 대기 중 커밋된 작업 거절',unix,async t=>{
  const {home,root,submit,wait,diff,find,control}=await server(t)
  write(home,'verdict','[미충족] #1 예외 처리')
  const first=await wait(await submit('first',{mode:'Review',prompt:'로그인 로직 수정 TAG-first'}))
  const original=await diff(first)
  write(home,'verdict','[충족] 일반 답변')
  const second=await wait(await submit('second',{mode:'Review',continueFrom:first.id}))
  assert.equal(second.parentId,first.id)
  assert(second.risky)
  assert.equal(second.openFrom,0)
  assert.equal(second.openVerdicts[0].reason,'예외 처리')
  assert.equal(second.quality.evidence.verdicts[0].status,'미충족')
  assert.equal((await find(first)).supersededBy,second.id)
  assert.deepEqual(await diff(first),original)
  const patch=await diff(second)
  assert.match(patch.diff,/const first/)
  assert.match(patch.diff,/const second/)
  write(home,'verdict','[충족] #1 예외 처리 확인')
  const third=await wait(await submit('third',{mode:'Review',continueFrom:second.id}))
  assert.equal(third.quality.evidence.verdicts[0].status,'충족')
  const from={continueFrom:third.id}
  const queued=await submit('later',{...from,queue:true,when:Date.now()+1200})
  await control(third,'commit',{message:'fixture',hash:(await diff(third)).hash})
  assert.match(read(root,'app.js'),/first/)
  assert.match(read(root,'second.js'),/second/)
  assert((await submit('next',from,409)).reason)
  assert.match((await wait(queued,'중단')).note,/이어갈 수 있는/)
})

test('충돌 시 기준 커밋으로 복귀하고 해결 요청에서 표시가 남으면 실패한다',unix,async t=>{
  const {home,root,submit,wait,save,request,find,diff}=await server(t)
  const first=await wait(await submit('first'))
  const from={continueFrom:first.id}
  write(root,'app.js','const source = 3\n')
  const latest=save()
  const solve=()=>request('/jobs',{...from,resolve:true,mode:'Codex'},202)
  const failed=await wait(await solve(),'검증 실패')
  assert.equal(failed.validation.ok,false)
  assert.equal((await find(first)).supersededBy,undefined)
  const fallback=await wait(await submit('next',from))
  assert.equal(fallback.baseCommit,first.baseCommit)
  assert.match(fallback.note,/최신 원본에 맞추기가 필요합니다/)
  write(home,'solve','yes')
  const solved=await wait(await solve())
  assert.equal(solved.baseCommit,latest)
  assert.deepEqual(solved.conflictFiles,['app.js'])
  assert.match(read(home,'conflict'),/app\.js.*\n양쪽 의도를 모두 살리고 충돌 표시를 남기지 마라/)
  assert.match((await diff(solved)).diff,/merged = 5/)
  assert.match(read(root,'app.js'),/source = 3/)
})

test('서버를 재시작해도 이어간 복사본과 미완료 변경을 복구한다',unix,async t=>{
  const {home,submit,wait,stop,boot,find,diff}=await server(t)
  const first=await wait(await submit('first'))
  const child=await submit('wait',{continueFrom:first.id,recover:true})
  for(let i=0;i<200&&!fs.existsSync(join(home,'started'));i++)await delay(30)
  assert(fs.existsSync(join(home,'started')))
  const dir=(await find(child)).dir
  await stop()
  write(home,'restart','yes')
  await boot()
  const recovered=await wait(child)
  assert.equal(recovered.dir,dir)
  assert(recovered.recovered)
  const patch=await diff(child)
  for(const change of ['const first','const partial','const done'])assert(patch.diff.includes(change))
  assert.equal((await find(first)).supersededBy,child.id)
})
