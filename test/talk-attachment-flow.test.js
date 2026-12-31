import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {git} from '../server/projects/workspace.js'

// The real page (simulated DOM) talks to the real server, and mock CLIs record what each AI is given.
// Only the HTTP transport is replaced, so no port is opened and no AI is called.
const serve=`
import http from 'node:http'
import {Readable} from 'node:stream'
const handlers=[]
http.createServer=fn=>{
  handlers.push(fn)
  return {once(){return this},listen(port,host,ready){ready()}}
}
await import(process.argv[1])
process.on('message',({seq,url,method,headers,body})=>{
  const host='127.0.0.1:4317'
  const req=Object.assign(Readable.from(body===undefined?[]:[body]),{url,method,headers:{...headers,host,origin:'http://'+host},socket:{remoteAddress:'127.0.0.1'}})
  let status
  handlers[0](req,{setHeader(){},writeHead(code){status=code},end(raw){process.send({seq,status,raw:String(raw)})}})
})
process.send('ready')
`
const unix={skip:process.platform==='win32',timeout:60000}
const HTML=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
const HANGUL=/[가-힣]/
let pages=0

async function server(t){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-talk-flow-')))
  let child,seq=0
  const waiting=new Map()
  t.after(async()=>{
    if(child?.exitCode===null&&child.signalCode===null){
      child.kill('SIGKILL')
      await once(child,'exit')
    }
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
  })
  const root=join(home,'source')
  git(home,['init','-q','source'])
  fs.writeFileSync(join(root,'app.js'),'const base = 1\n')
  git(root,['add','-A'])
  git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])
  fs.mkdirSync(join(home,'calls'))
  const summary='## 합의\n- 포트폴리오를 먼저 정리한다.\n\n## 남은 이견\n없음\n\n## 각자 최종 입장\n- Codex: 동의\n- Grok: 동의'
  const replies={
    codex:text=>({type:'item.completed',item:{type:'agent_message',text}}),
    grok:text=>({type:'result',subtype:'success',is_error:false,result:text})
  }
  for(const [name,reply] of Object.entries(replies)){
    fs.writeFileSync(join(home,name+'.say'),JSON.stringify(reply(name+' 의견'))+'\n')
    fs.writeFileSync(join(home,name+'.sum'),JSON.stringify(reply(summary))+'\n')
  }
  // "<name>.hold" keeps a CLI running until it is removed.
  const mock=name=>`
  for last do :; done
  # A request too long for one argument comes as a file in the working folder.
  [ -f anthias-request.md ] && last=$(cat anthias-request.md)
  printf '%s' "$last" > "${home}/calls/${name}-$$"
  while [ -f "${home}/${name}.hold" ]; do sleep 0.05; done
  case "$last" in *'## 각자 최종 입장'*) cat "${home}/${name}.sum";; *) cat "${home}/${name}.say";; esac`
  const quota=JSON.stringify({status:'ok',usedPercent:10,resetsAt:new Date(Date.now()+6*86400000).toISOString()})
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
login) echo 'Logged in using ChatGPT';;
exec) ${mock('codex')};;
*) exit 1;;
esac
`,{mode:0o700})
  fs.writeFileSync(join(home,'grok'),`#!/bin/sh
case "$*" in
*"usage --json"*) echo '${quota}';;
*stream-json*) ${mock('grok')};;
*) echo OK;;
esac
`,{mode:0o700})
  child=spawn(process.execPath,['--input-type=module','-e',serve,new URL('../server.js',import.meta.url).href],{
    cwd:root,stdio:['ignore','ignore','inherit','ipc'],
    env:{HOME:home,TMPDIR:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',LANG:'ko_KR.UTF-8'}
  })
  assert.equal((await once(child,'message'))[0],'ready')
  child.on('message',reply=>{waiting.get(reply.seq)?.(reply);waiting.delete(reply.seq)})
  async function fetch(url,{method='GET',headers={},body}={}){
    const id=++seq
    const {status,raw}=await new Promise(done=>{
      waiting.set(id,done)
      child.send({seq:id,url,method,body,headers:Object.fromEntries(Object.entries(headers).map(([k,v])=>[k.toLowerCase(),v]))})
    })
    return new Response(raw,{status,headers:{'Content-Type':'application/json'}})
  }
  const jobs=async()=>(await (await fetch('/state')).json()).jobs
  for(let i=0;(await (await fetch('/state')).json()).available.length<2;i++){
    assert.ok(i<400,'서버 준비 실패')
    await delay(25)
  }
  const saved=await fetch('/main-chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Codex',model:'',effort:'auto'})})
  assert.equal(saved.status,200)
  return {home,fetch,jobs,
    hold:name=>fs.writeFileSync(join(home,name+'.hold'),''),
    release:name=>fs.rmSync(join(home,name+'.hold'),{force:true}),
    prompts(){
      const dir=join(home,'calls')
      return fs.readdirSync(dir).map(file=>{
        const row={name:file.split('-')[0],prompt:fs.readFileSync(join(dir,file),'utf8')}
        fs.rmSync(join(dir,file))
        return row
      })
    }}
}

async function open(t,s,lang='ko'){
  const {window}=new JSDOM(HTML,{url:'http://127.0.0.1:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  const sent=[]
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,
    sessionStorage:window.sessionStorage,MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,init={})=>{
      const response=await s.fetch(url,init)
      if(['/jobs','/control'].includes(url))sent.push({url,status:response.status,body:JSON.parse(init.body)})
      return response
    }}
  const old=Object.keys(bindings).map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)])
  for(const [name,value] of Object.entries(bindings))Object.defineProperty(globalThis,name,{configurable:true,writable:true,value})
  const el=selector=>window.document.querySelector(selector),input=el('#compose textarea')
  t.after(async()=>{
    await delay(50)
    // The page scripts are shared between pages, and so are the files they still hold.
    el('#compose').dispatchEvent(new window.CustomEvent('anthias:submitted'))
    for(const [name,descriptor] of old)descriptor?Object.defineProperty(globalThis,name,descriptor):delete globalThis[name]
    window.close()
  })
  await import('../public/app.js?talk-flow-'+(++pages))
  const refresh=()=>window.dispatchEvent(new window.Event('online'))
  const until=async(ready,label)=>{
    for(let i=0;i<800;i++){
      if(await ready())return
      if(i%20===19)refresh()
      await delay(10)
    }
    assert.fail(label+' · '+el('#talkHint').textContent+' · '+el('#error').textContent)
  }
  await until(()=>el('#messages').children.length,'첫 화면')
  const files=()=>[...window.document.querySelectorAll('#attachTray li')]
  return {window,el,input,sent,until,
    files:()=>files().map(row=>row.querySelector('b').textContent),
    async turnOn(){
      el('#talkStart').click()
      await until(()=>/Codex/.test(el('#talkInfo').textContent),'참여 AI 확인')
    },
    async paste(text){
      const count=files().length,event=new window.Event('paste',{bubbles:true,cancelable:true})
      event.clipboardData={files:[],getData:type=>type==='text/plain'?text:''}
      input.dispatchEvent(event)
      assert.equal(event.defaultPrevented,true)
      await until(()=>files().length===count+1&&files().every(row=>/KB/.test(row.textContent)),'붙여넣은 글 첨부')
    },
    send(text){
      input.value=text
      input.dispatchEvent(new window.Event('input',{bubbles:true}))
      input.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
    }}
}

test('긴 글 두 개를 붙여넣고 취업이라고만 보내도 모든 AI가 읽고, 끼어든 말과 합의가 이어진다',unix,async t=>{
  const s=await server(t),ui=await open(t,s)
  const first='경력 자료 '+'A'.repeat(20*1024)+' END-A',second='공고 자료 '+'B'.repeat(15*1024)+' END-B'
  await ui.turnOn()
  assert.match(ui.el('#talkInfo').textContent,/참여 AI .*Codex.*Grok|참여 AI .*Grok.*Codex/)
  await ui.paste(first)
  await ui.paste(second)
  assert.deepEqual(ui.files(),['붙여넣은 텍스트.txt','붙여넣은 텍스트.txt'])
  s.prompts()
  s.hold('grok')
  ui.send('취업')
  await ui.until(()=>ui.sent.length&&!ui.input.value&&!ui.files().length,'토의 전송')
  const [{url,status,body}]=ui.sent
  assert.deepEqual([url,status,body.mode,body.talkStyle,body.talkLevel,body.prompt,body.attachments.length],['/jobs',202,'Talk','opinions','auto','취업',2])

  // While it runs, the same message box adds to it.
  await ui.until(()=>ui.input.placeholder==='토의에 의견 보태기'&&!ui.el('#startWork').disabled,'진행 중 표시')
  ui.send('신입 기준으로 말해 줘')
  await ui.until(()=>ui.sent.length===2&&!ui.input.value,'의견 전송')
  assert.deepEqual([ui.sent[1].url,ui.sent[1].status,ui.sent[1].body.action,ui.sent[1].body.text],['/control',202,'steer','신입 기준으로 말해 줘'])
  s.release('grok')
  await ui.until(async()=>(await s.jobs())[0].status==='완료','토의 완료')

  const calls=s.prompts()
  assert.deepEqual([...new Set(calls.map(call=>call.name))].sort(),['codex','grok'])
  assert.equal(calls.length,11)
  for(const {name,prompt} of calls){
    assert.ok(prompt.includes(first)&&prompt.includes(second),name)
    assert.ok(prompt.includes('붙여넣은 텍스트.txt')&&prompt.includes('붙여넣은 텍스트 (2).txt'),name)
    assert.ok(prompt.includes('요청\n취업'),name)
    assert.equal(prompt.includes('신입 기준으로 말해 줘'),!prompt.includes('독립적으로 의견'),name)
  }
  // The request, its files, what was added and the consensus stand in the same conversation.
  await ui.until(()=>ui.el('#messages .talk-final'),'합의 표시')
  assert.equal(ui.el('#messages .question').textContent,'취업')
  assert.deepEqual([...ui.window.document.querySelectorAll('#messages .sent-files li')].map(n=>n.textContent),['붙여넣은 텍스트.txt','붙여넣은 텍스트 (2).txt'])
  assert.match(ui.el('#messages .talk-user').textContent,/신입 기준으로 말해 줘/)

  // With Talk off, the normal chat continues from the consensus without the pasted text.
  ui.el('#talkStart').click()
  ui.send('이력서에는 무엇을 먼저 써야 해?')
  await ui.until(()=>ui.sent.length===3&&!ui.input.value,'일반 대화 전송')
  assert.deepEqual([ui.sent[2].status,ui.sent[2].body.chat,ui.sent[2].body.talkStyle],[202,true,undefined])
  await ui.until(async()=>(await s.jobs())[0].status==='완료','대화 완료')
  const [chat,...rest]=s.prompts()
  assert.equal(rest.length,0)
  assert.match(chat.prompt,/포트폴리오를 먼저 정리한다/)
  assert.ok(chat.prompt.includes('Q: 취업 (첨부: 붙여넣은 텍스트.txt, 붙여넣은 텍스트 (2).txt)'))
  assert.doesNotMatch(chat.prompt,/END-A|END-B|AAAA|BBBB/)
})

test('서버가 첨부를 거절한 이유가 화면 언어로 보이고 글과 첨부가 남는다',unix,async t=>{
  const s=await server(t)
  for(const [lang,shown] of [['ko',/합계 120,000자까지/],['en',/up to 120,000 characters/]])await t.test(lang,async t=>{
    const ui=await open(t,s,lang),before=(await s.jobs()).length
    await ui.turnOn()
    await ui.paste('가'.repeat(60001))
    await ui.paste('나'.repeat(60000))
    const files=ui.files()
    s.prompts()
    ui.send('취업')
    await ui.until(()=>!ui.el('#talkHint').hidden,'거절 이유')
    assert.equal(ui.sent[0].status,409)
    assert.match(ui.el('#talkHint').textContent,shown)
    if(lang==='en')assert.doesNotMatch(ui.el('#talkHint').textContent,HANGUL)
    assert.deepEqual([ui.input.value,ui.files(),files.length],['취업',files,2])
    assert.deepEqual([(await s.jobs()).length,s.prompts()],[before,[]])
    // Removing one file is enough to send the rest.
    ui.el('#attachTray button').click()
    await ui.until(()=>!ui.el('#startWork').disabled,'다시 보내기')
    ui.send('취업')
    await ui.until(()=>ui.sent.length===2&&!ui.input.value&&!ui.files().length,'재전송')
    assert.equal(ui.sent[1].status,202)
    await ui.until(async()=>(await s.jobs())[0].status==='완료','토의 완료')
    assert.ok(s.prompts().every(({prompt})=>prompt.includes('나'.repeat(60000))&&!prompt.includes('가가가')))
  })
})
