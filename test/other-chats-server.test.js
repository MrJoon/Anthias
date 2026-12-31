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

// Real server and authentication with mock CLIs and in-memory HTTP transport, like context-delivery.test.js.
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
process.on('message',({url,body,secret})=>{
  const external=secret!==undefined,host=external?'phone.example':'127.0.0.1:4317'
  const headers={host,origin:(external?'https://':'http://')+host,'content-type':'application/json','x-anthias-project':'default'}
  if(secret)headers.authorization='Bearer '+secret
  const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url,method:body?'POST':'GET',headers,socket:{remoteAddress:'127.0.0.1'}})
  let status
  handlers[Number(external)](req,{setHeader(){},writeHead(value){status=value},end(raw){process.send({status,data:JSON.parse(raw)})}})
})
process.send('ready')
`
const BLOCK='[이 프로젝트의 다른 대화]'

test('서버: 다른 대화를 설정과 요청별 선택대로 전달하고 제목은 이 PC에만 보인다',{skip:process.platform==='win32',timeout:60000},async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-others-')))
  let child
  t.after(async()=>{
    if(child?.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit')}
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
  })
  const root=join(home,'source'),sent=join(home,'prompt.txt')
  git(home,['init','-q','source'])
  fs.writeFileSync(join(root,'app.js'),'const base = 1\n')
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])
  const quota=JSON.stringify({status:'ok',usedPercent:10,resetsAt:new Date(Date.now()+6*86400000).toISOString()})
  const keep=`for last do :; done; printf '%s\\n' "$last" >> "${sent}"`
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT';;
  exec) ${keep}; echo '{"type":"item.completed","item":{"type":"agent_message","text":"확인했습니다. [동의]"}}';;
  *) exit 1;;
esac
`,{mode:0o700})
  fs.writeFileSync(join(home,'grok'),`#!/bin/sh
case "$*" in
*"usage --json"*) echo '${quota}';;
*stream-json*) ${keep}; echo '{"type":"result","subtype":"success","is_error":false,"result":"확인했습니다. [동의]"}';;
*) echo OK;;
esac
`,{mode:0o700})
  // No Orca, so that the real one on this computer is never asked.
  fs.writeFileSync(join(home,'orca'),`#!/bin/sh\necho '{"ok":true,"result":{"agents":[]}}'\n`,{mode:0o700})
  const base=join(home,'.anthias',Buffer.from(root).toString('base64url'))
  fs.mkdirSync(base,{recursive:true})
  const now=Date.now()
  const entry=(session,text,remote=false,ago=1000)=>({projectId:'default',session,remote,goal:text,summary:'',decisions:[],openIssues:[],
    turns:[{at:now-ago,source:'web',prompt:text,reply:text+' 완료했습니다',agents:[]}],updatedAt:now-ago})
  fs.writeFileSync(join(base,'session-memory.json'),JSON.stringify({version:1,entries:[
    entry('결제','결제 환불 LOCAL-PAY',false,9e8),entry('색상','브랜드 색상 LOCAL-COLOR'),entry('치운 대화','결제 환불 ARCHIVED'),
    entry('외부 대화','결제 환불 REMOTE-PAY',true),{...entry('다른 프로젝트','결제 환불 ELSEWHERE'),projectId:'elsewhere'}
  ]}))
  fs.writeFileSync(join(base,'jobs.json'),JSON.stringify([{id:randomUUID(),projectId:'default',session:'치운 대화',mode:'Codex',status:'완료',date:1,finished:2,prompt:'x',steps:[],archived:true}]))
  const issue=role=>devices(join(base,'devices.json')).issue({name:'Phone',role,days:1,pin:randomUUID()},'default').secret
  const member=issue('member'),owner=issue('owner')
  async function request(url,body,secret,expected=url==='/jobs'?202:200){
    const answer=once(child,'message')
    child.send({url,body,secret})
    const [{status,data}]=await answer
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  }
  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8'}
  })
  assert.equal((await once(child,'message'))[0],'ready')
  assert.equal((await request('/state')).otherChats,true)
  await request('/main-chat',{name:'Codex'})
  async function finished(id){
    for(let i=0;i<800;i++){
      const job=(await request('/state')).jobs.find(j=>j.id===id)
      if(!['실행 중','대기열','승인 대기'].includes(job.status))return {job,info:job.contextInfo,prompt:fs.readFileSync(sent,'utf8')}
      await delay(25)
    }
    assert.fail('작업 시간 초과')
  }
  let n=0
  const work=async(body,secret)=>{
    fs.writeFileSync(sent,'')
    const {id}=await request('/jobs',{session:'새 '+(++n),mode:'Codex',prompt:'결제 환불 화면 고쳐',...body},secret)
    if(secret===member)await request('/decision',{id,action:'approve'})
    return finished(id)
  }
  const nothing=({info,prompt})=>{
    assert.equal(info.chats,undefined)
    assert.ok(!prompt.includes(BLOCK))
  }

  // A task: the chat on the same topic comes before a newer one.
  const task=await work()
  assert.deepEqual(task.info.chats,['결제','색상'])
  assert.ok(task.prompt.indexOf('LOCAL-PAY')<task.prompt.indexOf('LOCAL-COLOR'))
  assert.doesNotMatch(task.prompt,/ARCHIVED|REMOTE-PAY|ELSEWHERE/)
  const block=task.prompt.slice(task.prompt.indexOf(BLOCK),task.prompt.indexOf('\n[코딩 에이전트 컨텍스트]'))
  assert.equal(task.info.chars,block.length)
  assert.ok(block.length<=1400)
  // A chat with the default LLM.
  const chat=await work({chat:true,prompt:'브랜드 색상이 뭐였는지 말해 봐'})
  assert.equal(chat.info.chats[0],'색상')
  nothing(await work({chat:true,prompt:'안녕'}))
  nothing(await work({otherChats:'off'}))
  assert.deepEqual((await work({otherChats:['색상','치운 대화','외부 대화']})).info.chats,['색상'])
  await request('/jobs',{mode:'Codex',prompt:'x',otherChats:['a','b','c','d']},undefined,400)

  // A Talk, in every call of its rounds.
  const talk=await work({mode:'Talk',talkStyle:'opinions',prompt:'결제 환불 정책 토의',otherChats:['결제']})
  assert.deepEqual(talk.info.chats,['결제'])
  assert.equal(talk.prompt.split(BLOCK).length-1,talk.job.steps.length)
  assert.doesNotMatch(talk.prompt,/LOCAL-COLOR/)
  nothing(await work({mode:'Talk',talkStyle:'opinions',prompt:'결제 환불 정책 토의',otherChats:'off'}))

  // A remote request learns about remote chats only, even when it names a local one.
  const remote=await work({},member)
  assert.match(remote.prompt,/REMOTE-PAY/)
  assert.doesNotMatch(remote.prompt,/LOCAL-/)
  nothing(await work({otherChats:['결제']},member))
  for(const secret of [member,owner]){
    const state=await request('/state',undefined,secret)
    assert.equal(state.otherChats,true)
    for(const {id} of [task.job,remote.job].filter(job=>state.jobs.some(j=>j.id===job.id)))
      assert.deepEqual(Object.keys(state.jobs.find(j=>j.id===id).contextInfo),['chars'])
    if(secret===member)assert.ok(state.jobs.every(j=>!Array.isArray(j.otherChats)||j.remote))
  }

  // Only this computer changes the setting. A pick still applies while it is off.
  for(const secret of [member,owner])await request('/other-chats',{enabled:false},secret,403)
  await request('/other-chats',{enabled:'no'},undefined,400)
  assert.deepEqual(await request('/other-chats',{enabled:false}),{otherChats:false})
  assert.equal((await request('/state',undefined,owner)).otherChats,false)
  assert.equal(JSON.parse(fs.readFileSync(join(home,'.anthias/preferences.json'),'utf8')).otherChats,false)
  nothing(await work())
  assert.deepEqual((await work({otherChats:['결제']})).info.chats,['결제'])
})
