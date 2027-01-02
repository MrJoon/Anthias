import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {devices} from '../server/remote/devices.js'
import {git} from '../server/projects/workspace.js'

// Real server + real openBrowser/devtools/preview-patch pipeline with fake CDP browser, fake npm dev server, and fake Codex CLI.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[]
globalThis.fetch=async()=>{throw Error('network disabled in test')}
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({url,body,secret,proof})=>{
  const external=secret!==undefined,host=external?'phone.example':'127.0.0.1:4317'
  const headers={host,origin:(external?'https://':'http://')+host,'content-type':'application/json','x-anthias-project':'default'}
  if(secret)headers.authorization='Bearer '+secret
  if(proof)headers['x-anthias-confirm']=proof
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method:body?'POST':'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status,type
  handlers[Number(external)](req,{setHeader(){},writeHead(value,head){status=value;type=head?.['Content-Type']},
    end(raw){process.send({status,data:type==='image/jpeg'?'jpeg:'+raw:raw?JSON.parse(raw):null})}})
})
process.send('ready')
`

const fakeBrowserScript=`
import fs from 'node:fs'
const inp=fs.createReadStream(null,{fd:3})
const out=fs.createWriteStream(null,{fd:4})
let buf='',currentUrl='about:blank',applied=false
const send=msg=>out.write(JSON.stringify(msg)+'\\0')
process.on('SIGTERM',()=>process.exit(0))
inp.setEncoding('utf8').on('data',chunk=>{
  buf+=chunk
  const parts=buf.split('\\0')
  buf=parts.pop()
  for(const raw of parts){
    if(!raw)continue
    const msg=JSON.parse(raw)
    const {id,method,params={},sessionId}=msg
    if(method==='Target.createTarget')send({id,result:{targetId:'t1'}})
    else if(method==='Target.attachToTarget')send({id,result:{sessionId:'s1'}})
    else if(method==='Page.navigate'){
      currentUrl=params.url||'about:blank'
      send({id,sessionId,result:{}})
      send({method:'Page.loadEventFired',sessionId,params:{}})
    }else if(method==='Page.getFrameTree')send({id,sessionId,result:{frameTree:{frame:{id:'f1',url:currentUrl}}}})
    else if(method==='Runtime.evaluate'){
      const expr=String(params.expression||'')
      if(expr.includes('outerHTML'))send({id,sessionId,result:{result:{value:{html:'<html><body><button class="cta">Start</button></body></html>',urls:['/assets/logo.png']}}}})
      else {applied=true;send({id,sessionId,result:{result:{value:{ok:true,applied:1}}}})}
    }else if(method==='Page.captureScreenshot'){
      send({id,sessionId,result:{data:Buffer.from(applied?'expected-shot':'now-shot').toString('base64')}})
    }else send({id,sessionId,result:{}})
  }
})
inp.on('end',()=>process.exit(0))
`

test('서버: 미리보기 패치 생성·권한·보존 한도·잘못된 JSON·1회 진행·원본 보존·취소·정리',{skip:process.platform==='win32',timeout:60000},async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-preview-server-')))
  let child
  const stop=async()=>{if(child?.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit')}}
  t.after(async()=>{await stop();fs.rmSync(home,{recursive:true,force:true,maxRetries:5})})

  const root=join(home,'source')
  git(home,['init','-q','source'])
  fs.mkdirSync(join(root,'public'))
  fs.writeFileSync(join(root,'public/page.css'),'.cta{color:#000}\n')
  fs.writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{dev:'vite'}}))
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])

  const browserJs=join(home,'fake-browser.mjs')
  fs.writeFileSync(browserJs,fakeBrowserScript)
  const browserBin=join(home,'fake-browser')
  fs.writeFileSync(browserBin,`#!/bin/sh\nexec '${process.execPath}' '${browserJs}'\n`,{mode:0o700})

  // Fake codex CLI that logs every exec call and writes the received prompt to a file.
  const codexJs=join(home,'fake-codex.mjs')
  fs.writeFileSync(codexJs,`
import fs from 'node:fs'
const args=process.argv.slice(2)
if(args[0]==='login'){console.log('Logged in using ChatGPT');process.exit(0)}
if(args[0]!=='exec')process.exit(1)
const prompt=args.at(-1)||''
fs.appendFileSync(${JSON.stringify(join(home,'ai-calls.log'))},'call\\n')
fs.writeFileSync(${JSON.stringify(join(home,'last-prompt.txt'))},prompt)
if(prompt.includes('<page-html>')){
  let text
  if(fs.existsSync(${JSON.stringify(join(home,'bad-json'))}))text='not valid json'
  else if(fs.existsSync(${JSON.stringify(join(home,'possible-false'))}))text=JSON.stringify({css:'',edits:[],plan:'동작 변경이라 미리보기 불가',possible:false})
  else text=JSON.stringify({
    css:'.cta{background:#0f5cc8;color:#fff;border-image:url("/logout")}@import url("https://evil.example/a.css");',
    edits:[{selector:'body > button.cta',action:'replace',html:'<button class="cta" onclick="alert(1)"><img src="/assets/logo.png"><img src="/api/reset">Go</button><script>alert(1)</script>'}],
    plan:'시작 버튼을 파란색으로 바꿉니다.',
    possible:true
  })
  console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}))
  console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:300,output_tokens:60}}))
  process.exit(0)
}
fs.appendFileSync('public/page.css','.cta{background:#0f5cc8}\\n')
console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'done'}}))
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:20,output_tokens:10}}))
`)
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh\nexec '${process.execPath}' '${codexJs}' "$@"\n`,{mode:0o700})
  fs.writeFileSync(join(home,'npm'),`#!/bin/sh
echo "$*" >> '${home}/npm.log'
if [ "$1" = "run" ] && [ "$2" = "dev" ]; then
  exec '${process.execPath}' -e "console.log('Local: http://127.0.0.1:5999/');process.on('SIGTERM',()=>process.exit(0));process.on('SIGINT',()=>process.exit(0));setInterval(()=>{},60000)"
fi
`,{mode:0o700})
  fs.writeFileSync(join(home,'orca'),`#!/bin/sh\necho '{"ok":true,"result":{"agents":[]}}'\n`,{mode:0o700})

  const base=join(home,'.anthias',Buffer.from(root).toString('base64url'))
  fs.mkdirSync(base,{recursive:true})
  // Seed a stale preview folder to verify restart recovery removes it.
  const staleDir=join(base,'preview-patches','stale-before-restart')
  fs.mkdirSync(staleDir,{recursive:true})
  fs.writeFileSync(join(staleDir,'now-desktop.jpg'),'stale')

  const pin=randomUUID()
  const issue=role=>devices(join(base,'devices.json')).issue({name:'Phone',role,days:1,pin},'default').secret
  const member=issue('member'),owner=issue('owner')

  async function request(url,body,secret,expected=200,proof){
    const answer=once(child,'message')
    child.send({url,body,secret,proof})
    const [{status,data}]=await answer
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  }
  const aiCalls=()=>{try{return fs.readFileSync(join(home,'ai-calls.log'),'utf8').split('\n').filter(Boolean).length}catch{return 0}}
  const npmRuns=()=>{try{return fs.readFileSync(join(home,'npm.log'),'utf8').split('\n').filter(Boolean).length}catch{return 0}}

  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',ANTHIAS_BROWSER:browserBin,LANG:'ko_KR.UTF-8'}
  })
  assert.equal((await once(child,'message'))[0],'ready')

  // Startup recovery cleaned leftover preview folder, and /state exposes hasDevScript.
  assert.equal(fs.existsSync(staleDir),false)
  const initState=await request('/state')
  assert.equal(initState.hasDevScript,true)
  assert.equal('hasDevScript' in await request('/state',undefined,member),false)
  assert.equal(aiCalls(),0)
  assert.equal(npmRuns(),0)

  // Reserve baseline refusal: when reserve > 0 and quota is unmeasured, Auto refuses with 409 and 0 AI/dev calls.
  await request('/providers',{action:'reserve',name:'Codex',percent:50})
  const reserved=await request('/preview-patch',{action:'create',projectId:'default',session:'기본',prompt:'버튼을 파란색으로',mode:'Auto'},undefined,409)
  assert.equal(reserved.error,'exhausted')
  assert.equal(aiCalls(),0)
  assert.equal(npmRuns(),0)
  await request('/providers',{action:'reserve',name:'Codex',percent:0})

  // Permissions: collaborator/member cannot create; owner requires PIN (428 -> 403 wrong -> 202 right).
  await request('/preview-patch',{action:'create',projectId:'default',session:'기본',prompt:'버튼 변경'},member,403)
  await request('/preview-patch',{action:'create',projectId:'default',session:'기본',prompt:'버튼 변경'},owner,428)
  await request('/preview-patch',{action:'create',projectId:'default',session:'기본',prompt:'버튼 변경'},owner,403,'wrong-pin')

  // A real browser takes longer while the rest of the suite runs.
  const waitPreview=async id=>{
    for(const end=Date.now()+30000;Date.now()<end;){
      const p=await request('/preview-patch/'+id)
      if(p.state!=='running')return p
      await delay(10)
    }
    assert.fail('미리보기 시간 초과')
  }

  // Happy path on owner device with PIN -> poll until done -> fetch images -> proceed once -> second proceed 409 -> images cleaned.
  const created=await request('/preview-patch',{action:'create',projectId:'default',session:'기본',prompt:'버튼을 파란색으로',mode:'Auto'},owner,202,pin)
  const done=await waitPreview(created.id)
  assert.equal(done.state,'done')
  assert.equal(done.possible,true)
  assert.equal(done.plan,'시작 버튼을 파란색으로 바꿉니다.')
  assert.equal(done.agent,'Codex')
  assert.deepEqual(done.usage,{input:300,output:60,cached:0,write:0,usd:0.0006,source:'API'})
  assert.equal(done.shots.length,2)
  assert.equal(aiCalls(),1)
  // Project files were never modified during preview.
  assert.equal(git(root,['status','--porcelain']).trim(),'')

  // Image permissions: local & owner succeed, member gets 404, traversal gets 404.
  assert.equal(await request('/preview-patch/'+created.id+'/screens/now-desktop.jpg'),'jpeg:now-shot')
  assert.equal(await request('/preview-patch/'+created.id+'/screens/expected-desktop.jpg',undefined,owner),'jpeg:expected-shot')
  await request('/preview-patch/'+created.id+'/screens/now-desktop.jpg',undefined,member,404)
  await request('/preview-patch/'+created.id,undefined,member,404)
  await request('/preview-patch/'+created.id+'/screens/..%2fjobs.json',undefined,undefined,404)

  // Proceed attaches sanitized preview reference to the job, deletes images, and rejects second proceed.
  const jobRes=await request('/jobs',{session:'기본',mode:'Codex',prompt:'버튼을 파란색으로',previewPatchId:created.id},undefined,202)
  assert.ok(jobRes.id)
  await request('/preview-patch/'+created.id+'/screens/now-desktop.jpg',undefined,undefined,404)
  const secondProceed=await request('/jobs',{session:'기본',mode:'Codex',prompt:'버튼을 파란색으로',previewPatchId:created.id},undefined,409)
  assert.equal(secondProceed.error,'preview_used')

  for(let i=0;i<500;i++){
    const job=(await request('/state')).jobs.find(j=>j.id===jobRes.id)
    if(job&&!['실행 중','대기열'].includes(job.status))break
    await delay(10)
  }
  const jobPrompt=fs.readFileSync(join(home,'last-prompt.txt'),'utf8')
  assert.match(jobPrompt,/버튼을 파란색으로/)
  assert.match(jobPrompt,/<preview-patch>/)
  assert.match(jobPrompt,/이 모양을 목표로/)
  assert.match(jobPrompt,/body > button\.cta/)
  assert.match(jobPrompt,/\/assets\/logo\.png/)
  assert.doesNotMatch(jobPrompt,/<script|onclick|@import|\/logout|\/api\/reset/i)

  // Invalid JSON from AI -> fails immediately with exactly 1 AI call (no retry).
  const beforeBad=aiCalls()
  fs.writeFileSync(join(home,'bad-json'),'')
  const badCreated=await request('/preview-patch',{action:'create',projectId:'default',session:'기본',prompt:'헤더 변경',mode:'Codex'},undefined,202)
  const badDone=await waitPreview(badCreated.id)
  fs.rmSync(join(home,'bad-json'))
  assert.equal(badDone.state,'failed')
  assert.equal(badDone.reason,'예상 화면 형식이 올바르지 않음')
  assert.equal(aiCalls(),beforeBad+1)

  // Cancel cleans up images.
  const toCancel=await request('/preview-patch',{action:'create',projectId:'default',session:'기본',prompt:'취소할 미리보기',mode:'Codex'},undefined,202)
  await waitPreview(toCancel.id)
  assert.equal(fs.existsSync(join(base,'preview-patches',toCancel.id)),true)
  await request('/preview-patch',{action:'cancel',id:toCancel.id})
  assert.equal(fs.existsSync(join(base,'preview-patches',toCancel.id)),false)
  await request('/preview-patch/'+toCancel.id+'/screens/now-desktop.jpg',undefined,undefined,404)

  // Deleting a thread deletes its preview images too.
  const delJobRes=await request('/jobs',{session:'지울 대화',mode:'Codex',prompt:'대화용 작업'},undefined,202)
  assert.ok(delJobRes.id)
  for(let i=0;i<500;i++){
    const job=(await request('/state')).jobs.find(j=>j.id===delJobRes.id)
    if(job&&!['실행 중','대기열'].includes(job.status))break
    await delay(10)
  }
  const toDelete=await request('/preview-patch',{action:'create',projectId:'default',session:'지울 대화',prompt:'버튼 색 변경',mode:'Codex'},undefined,202)
  await waitPreview(toDelete.id)
  assert.equal(fs.existsSync(join(base,'preview-patches',toDelete.id)),true)
  await request('/manage',{projectId:'default',action:'thread',thread:{action:'delete',session:'지울 대화'}})
  assert.equal(fs.existsSync(join(base,'preview-patches',toDelete.id)),false)
})

test('서버 state: askPreviewAI는 보존 한도가 0이어도 일시정지·한도 소진을 다시 확인해 AI 호출과 사용량 기록을 막는다',{skip:process.platform==='win32',timeout:30000},async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-preview-authz-')))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:5}))
  const root=join(home,'source')
  git(home,['init','-q','source'])
  fs.writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{dev:'vite'}}))
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])

  const callLog=join(home,'ai-calls.log')
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
if [ "$1" = "login" ]; then echo "Logged in using ChatGPT"; exit 0; fi
echo "$*" >> '${callLog}'
exit 0
`,{mode:0o700})
  fs.writeFileSync(join(home,'orca'),`#!/bin/sh\necho '{"ok":true,"result":{"agents":[]}}'\n`,{mode:0o700})

  const script=`
import assert from 'node:assert/strict'
import fs from 'node:fs'
const {state}=await import(process.argv[1])
await state.ready
state.settings.reserve.Codex=0
const picked=state.pickPreviewAgent({mode:'Codex',projectId:'default',prompt:'버튼 변경'})
assert.equal(picked.ok,true)
const beforeUsage=state.previews.usageRecords().length

// Paused while waiting in queue (reserve = 0): must not spawn CLI or record usage.
state.health.record('Codex',{ok:false,auth:true})
const pausedRes=await state.askPreviewAI({prompt:'p',projectId:'default',agentInfo:picked})
assert.equal(pausedRes.ok,false)
assert.match(pausedRes.reason,/인증/)
assert.equal(state.previews.usageRecords().length,beforeUsage)

// Quota exhausted while waiting in queue (reserve = 0): must not spawn CLI or record usage.
state.health.releaseAuth('Codex',Date.now()+1)
state.quota.Codex={five:0,fiveResetAt:Date.now()+3600000}
const limitRes=await state.askPreviewAI({prompt:'p',projectId:'default',agentInfo:picked})
assert.equal(limitRes.ok,false)
assert.match(limitRes.reason,/한도|소진/)
assert.equal(state.previews.usageRecords().length,beforeUsage)

// The server itself asks for the version and the quota as it starts. Only exec is a call to the AI.
const calls=fs.existsSync(process.argv[2])?fs.readFileSync(process.argv[2],'utf8').split('\\n'):[]
assert.deepEqual(calls.filter(line=>line.startsWith('exec')),[])
process.exit(0)
`
  const child=spawn(process.execPath,['--input-type=module','-e',script,new URL('../server/state.js',import.meta.url).href,callLog],{
    cwd:root,stdio:['ignore','ignore','inherit'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8'}
  })
  const [code]=await once(child,'exit')
  assert.equal(code,0)
})

test('서버 state: shutdown은 previews.idle() 등 미리보기 정리가 끝날 때까지 기다린 뒤 종료한다',{skip:process.platform==='win32',timeout:30000},async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-preview-shutdown-')))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:5}))
  const root=join(home,'source')
  git(home,['init','-q','source'])
  fs.writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{dev:'vite'}}))
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])

  const marker=join(home,'cleanup-finished')
  const script=`
import fs from 'node:fs'
const {state}=await import(process.argv[1])
await state.ready
let release
state.screens.enqueue(()=>new Promise(resolve=>{release=resolve}))
state.previews.start({projectId:'default',root:process.cwd(),session:'s',prompt:'p'})
setTimeout(()=>{
  fs.writeFileSync(process.argv[2],'done')
  release()
},650)
state.shutdown(false)
`
  const child=spawn(process.execPath,['--input-type=module','-e',script,new URL('../server/state.js',import.meta.url).href,marker],{
    cwd:root,stdio:['ignore','ignore','inherit'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8'}
  })
  const [code]=await once(child,'exit')
  assert.equal(code,0)
  assert.equal(fs.existsSync(marker),true)
})
