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

// Real server and authentication with a mock CLI and in-memory HTTP transport, like other-chats-server.test.js.
// The browser is turned off, so nothing is opened and no dev server starts.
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

test('서버: 화면을 바꾼 작업의 상태, 그림 주소의 권한, 찍기 버튼, 설정과 삭제',{skip:process.platform==='win32',timeout:60000},async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-screens-server-')))
  let child
  const stop=async()=>{if(child?.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit')}}
  t.after(async()=>{await stop();fs.rmSync(home,{recursive:true,force:true,maxRetries:5})})
  const root=join(home,'source')
  git(home,['init','-q','source'])
  fs.mkdirSync(join(root,'public'))
  fs.writeFileSync(join(root,'public/page.css'),'a{}\n')
  fs.writeFileSync(join(root,'server.js'),'const base = 1\n')
  fs.writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{dev:'vite',test:`test ! -f '${home}/failing'`}}))
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT';;
  exec) if [ -f '${home}/server-only' ]; then echo '// edit' >> server.js; else echo 'b{}' >> public/page.css; fi
    [ ! -f '${home}/broken' ] || exit 1
    echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
    echo '{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":5}}';;
  *) exit 1;;
esac
`,{mode:0o700})
  // Writes down every run, so that a dev server that starts would be seen.
  fs.writeFileSync(join(home,'npm'),`#!/bin/sh\necho "$*" >> '${home}/npm.log'\n`,{mode:0o700})
  fs.writeFileSync(join(home,'orca'),`#!/bin/sh\necho '{"ok":true,"result":{"agents":[]}}'\n`,{mode:0o700})
  const base=join(home,'.anthias',Buffer.from(root).toString('base64url')),stored=join(base,'screens')
  const shots=[{path:'/',device:'desktop',before:'before-desktop-0.jpg',after:'after-desktop-0.jpg'}]
  const old=(session,more)=>({id:randomUUID(),projectId:'default',session,mode:'Codex',status:'완료',date:1,finished:2,prompt:'x',steps:[],changed:true,...more})
  const own=old('내 것',{screens:{state:'done',at:1,shots}}),phone=old('폰',{remote:true,screens:{state:'done',at:1,shots}})
  const chat=old('대화',{chat:true,screens:{state:'done',at:1,shots}}),cut=old('끊김',{screens:{state:'taking',at:1}})
  fs.mkdirSync(stored,{recursive:true})
  fs.writeFileSync(join(base,'jobs.json'),JSON.stringify([own,phone,chat,cut]))
  for(const {id} of [own,phone,chat]){
    fs.mkdirSync(join(stored,id))
    for(const name of ['before-desktop-0.jpg','after-desktop-0.jpg','after-desktop-1.jpg'])fs.writeFileSync(join(stored,id,name),name)
  }
  const pin=randomUUID(),issue=role=>devices(join(base,'devices.json')).issue({name:'Phone',role,days:1,pin},'default').secret
  const member=issue('member'),owner=issue('owner')
  async function request(url,body,secret,expected=200,proof){
    const answer=once(child,'message')
    child.send({url,body,secret,proof})
    const [{status,data}]=await answer
    assert.equal(status,expected,url+' '+JSON.stringify(data))
    return data
  }
  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',ANTHIAS_BROWSER:'off',LANG:'ko_KR.UTF-8'}
  })
  assert.equal((await once(child,'message'))[0],'ready')
  const find=async id=>(await request('/state')).jobs.find(j=>j.id===id)
  const until=async(id,done)=>{
    for(let i=0;i<400;i++){
      const job=await find(id)
      if(done(job))return job
      await delay(25)
    }
    assert.fail('시간 초과')
  }

  // Pictures: only the names this task kept, and only for who sees the task.
  const url=(job,name='after-desktop-0.jpg')=>'/jobs/'+job.id+'/screens/'+name
  assert.equal(await request(url(own)),'jpeg:after-desktop-0.jpg')
  assert.equal(await request(url(own,'before-desktop-0.jpg')),'jpeg:before-desktop-0.jpg')
  for(const name of ['after-desktop-1.jpg','../../jobs.json','..%2f..%2fjobs.json','after-desktop-0.jpg?x','after-desktop-0.png',''])
    await request(url(own,name),undefined,undefined,404)
  await request(url({id:'..'}),undefined,undefined,404)
  await request(url({id:randomUUID()}),undefined,undefined,404)
  await request(url(own),undefined,'wrong-secret',401)
  assert.equal(await request(url(phone),undefined,member),'jpeg:after-desktop-0.jpg')
  // A direct chat is not in the list of a remote device, and neither are its pictures.
  assert.equal((await request('/state',undefined,member)).jobs.some(j=>j.id===chat.id),false)
  await request(url(chat),undefined,member,404)
  await request(url(own),undefined,owner)

  // A restart in the middle leaves the button, and a button without a work folder is refused.
  assert.deepEqual((await find(cut.id)).screens,{state:'offer'})
  const take=(id,secret,expected,body={action:'take'})=>request('/jobs/'+id+'/screens',body,secret,expected)
  await take(cut.id,undefined,409)
  await take(own.id,undefined,409)
  await take(own.id,undefined,400,{action:'other'})
  await take(randomUUID(),undefined,404)
  await take(own.id,member,403)
  // It runs project code, so an owner device needs its PIN.
  await take(own.id,owner,428)
  await request('/jobs/'+own.id+'/screens',{action:'take'},owner,403,'wrong')
  await request('/jobs/'+own.id+'/screens',{action:'take'},owner,409,pin)

  let n=0
  const work=async body=>{
    const {id}=await request('/jobs',{session:'새 '+(++n),mode:'Codex',prompt:'화면을 고쳐 줘',...body},undefined,202)
    return until(id,job=>!['실행 중','대기열'].includes(job.status)&&job.screens?.state!=='taking')
  }
  const runs=()=>{try{return fs.readFileSync(join(home,'npm.log'),'utf8').split('\n').filter(Boolean)}catch{return []}}
  const auto=await work({repair:true})
  assert.deepEqual([auto.status,auto.changed,auto.screens.state,auto.screens.reason],['완료',true,'skipped','브라우저 없음'])
  fs.writeFileSync(join(home,'server-only'),'')
  const plain=await work({repair:true})
  assert.deepEqual([plain.changed,plain.screens],[true,undefined])
  fs.rmSync(join(home,'server-only'))
  // A result that did not pass also changed the screen.
  fs.writeFileSync(join(home,'failing'),'')
  const failing=await work({repair:true})
  assert.deepEqual([failing.status,failing.screens?.state,failing.screens?.reason],['검증 실패','skipped','브라우저 없음'])
  fs.rmSync(join(home,'failing'))
  const unmet=await work({repair:true,rounds:2,deadline:Date.now()+3600000,tokens:1e6})
  assert.deepEqual([unmet.status,unmet.screens?.state,unmet.screens?.reason],['검토 필요','skipped','브라우저 없음'])
  // The AI edited the page and then failed, so the task was cut off.
  fs.writeFileSync(join(home,'broken'),'')
  const cutOff=await work({repair:true})
  assert.deepEqual([cutOff.status,cutOff.screens],['중단',{state:'offer'}])
  fs.rmSync(join(home,'broken'))
  const manual=await work({})
  assert.deepEqual(manual.screens,{state:'offer'})
  assert.equal((await take(manual.id,undefined,202)).screens.state,'taking')
  assert.equal((await until(manual.id,job=>job.screens.state!=='taking')).screens.reason,'브라우저 없음')
  assert.equal(fs.existsSync(join(stored,manual.id)),false)

  // Settings: only this computer changes them.
  const fresh=await request('/state')
  assert.deepEqual([fresh.screenCheck,fresh.screenPages],[true,[]])
  assert.equal('screenPages' in await request('/state',undefined,member),false)
  for(const secret of [member,owner])await request('/screen-check',{enabled:false},secret,403)
  for(const body of [{},{enabled:'no'},{projectId:'default',pages:['login']},{projectId:'default',pages:['/'],enabled:true}])await request('/screen-check',body,undefined,400)
  await request('/screen-check',{projectId:'other',pages:['/']},undefined,409)
  assert.deepEqual(await request('/screen-check',{enabled:false}),{screenCheck:false,screenPages:[]})
  assert.deepEqual((await request('/screen-check',{projectId:'default',pages:['/','/login']})).screenPages,['/','/login'])
  const saved=()=>JSON.parse(fs.readFileSync(join(home,'.anthias/preferences.json'),'utf8'))
  assert.deepEqual([saved().screenCheck,saved().screenPages],[false,{default:['/','/login']}])
  await request('/screen-check',{projectId:'default',pages:[]})
  assert.deepEqual(saved().screenPages,{})
  assert.deepEqual((await work({repair:true})).screens,{state:'offer'})
  assert.ok(runs().every(line=>!/\bdev\b/.test(line)),runs().join())

  // Deleting the chat deletes its pictures with the record.
  await request('/manage',{projectId:'default',action:'thread',thread:{action:'delete',session:'내 것'}})
  assert.equal(fs.existsSync(join(stored,own.id)),false)
  assert.equal(fs.existsSync(join(stored,phone.id)),true)
})
