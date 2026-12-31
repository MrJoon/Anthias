import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {devices} from '../server/remote/devices.js'
import {git} from '../server/projects/workspace.js'
import {AgentHealth,recentDialogue,run,sentChars,sessionContext} from '../server/jobs/runner.js'
import {buildContext} from '../server/memory/session-memory.js'

const count=(text,part)=>text.split(part).length-1
const past=(i,prompt,text)=>({id:'j'+i,projectId:'p',session:'s',date:i,status:'완료',prompt,steps:[{role:'대화',status:'완료',text}]})
const now={id:'now',projectId:'p',session:'s',date:99}
const turn=j=>({source:'web',agents:['Codex'],prompt:j.prompt.slice(0,320),reply:j.steps[0].text.slice(0,700)})
const dialogue=text=>text.split('\n').filter(l=>l.startsWith('{')).map(l=>JSON.parse(l))

test('최근 대화는 새 주제에서 빠지고 이어가기에서 늘며 일반에서는 지금과 같다',()=>{
  const history=[5,4,3,2,1].map(i=>past(i,'질문'+i+'가'.repeat(500),'답'+i+'나'.repeat(2000)+'끝'+i))
  const normal=recentDialogue(now,history)
  assert.deepEqual(dialogue(normal).map(d=>[d.question.length,d.answer.length]),[[280,848],[280,848]])
  assert.equal(recentDialogue(now,history,undefined,{decision:'normal'}),normal)
  const more=dialogue(recentDialogue(now,history,'',{decision:'continue'}))
  assert.deepEqual(more.map(d=>d.question.slice(0,3)),['질문2','질문3','질문4','질문5'])
  assert.ok(more.every(d=>d.question.length===400&&d.answer.length>1190&&/끝\d$/.test(d.answer)))
  assert.equal(recentDialogue(now,history,undefined,{decision:'new-topic'}),'')
  assert.match(recentDialogue(now,[]),/이전 대화가 없습니다/)
})

test('최근 대화는 예산이 부족하면 오래된 답부터 줄이고 글자 수를 넘지 않는다',()=>{
  // Quotes, line breaks and split emoji take more room once written as JSON.
  const history=[2,1].map(i=>past(i,'질문'+i,('"줄"\n😀').repeat(400)+'끝'+i))
  for(const maxChars of [0,40,200,400,900,1500,2600]){
    const text=recentDialogue(now,history,'',{decision:'continue',maxChars})
    assert.ok(text.length<=maxChars+1,`${text.length}/${maxChars}`)
    const rows=dialogue(text)
    if(rows.length)assert.match(rows.at(-1).answer,/끝2$/)
  }
})

test('세션 기억과 최근 대화를 합쳐도 판정별 예산을 지키고 같은 턴을 두 번 넣지 않는다',()=>{
  for(const size of [30,400,2000]){
    const history=[6,5,4,3,2,1].map(i=>past(i,`캐시 만료 질문${i}번 ${homedir()}/x`,`답변${i}번 `+'나'.repeat(size)+'끝'+i))
    const entry={goal:'캐시 만료 정책',summary:'최근 흐름(누적 6턴): '+history.slice(0,4).reverse().map(j=>`Codex: ${j.prompt.replaceAll(homedir(),'~')} → 답변${j.id.slice(1)}번…`).join(' | '),
      decisions:[{text:'만료는 5분'}],openIssues:[],turns:history.toReversed().map(turn).map(t=>({...t,prompt:t.prompt.replaceAll(homedir(),'~')}))}
    for(const [prompt,decision,totals] of [['캐시 용량','normal',{true:2200,false:1400}],['이어서','continue',{true:3500,false:2200}]]){
      for(const chat of [true,false]){
        const memory=buildContext(entry,prompt,{chat})
        assert.equal(memory.decision,decision)
        const {text}=sessionContext(now,history,memory,{dialogue:true,chat})
        const label=[size,decision,chat].join()
        assert.ok(text.length<=totals[chat],label+' '+text.length)
        assert.match(text,/캐시 만료 정책/)
        const rows=dialogue(text)
        assert.ok(rows.length)
        for(const {question} of rows)assert.equal(count(text,/질문\d번/.exec(question)[0]),1,label)
        assert.doesNotMatch(text,/^## .*\n## /m)
        // Without the dialogue the memory is passed on unchanged.
        assert.equal(sessionContext(now,history,memory,{chat}).text,memory.text.trimEnd())
      }
    }
    const long=chat=>decision=>sessionContext(now,history,buildContext(entry,decision,{chat}),{dialogue:true,chat}).text.length
    if(size===2000)for(const chat of [true,false])assert.ok(long(chat)('이어서')>long(chat)('캐시 용량')+500)
    const fresh=sessionContext(now,history,buildContext(entry,'주말 여행',{chat:true}),{dialogue:true,chat:true})
    assert.deepEqual(fresh,{text:'[주제 전환]\n목표: 캐시 만료 정책',decision:'new-topic'})
  }
  // Tasks finished before session memory existed still give a dialogue.
  assert.match(sessionContext(now,[past(1,'처음','옛 답변')],buildContext(null,''),{dialogue:true,chat:true}).text,/옛 답변/)
  assert.deepEqual(sessionContext(now,[],buildContext(null,''),{dialogue:true}),{text:'',decision:'normal'})
})

test('실제 프롬프트에 들어간 맥락만 센다: 인사말은 0자, 인계는 남은 만큼',async()=>{
  const session='[세션 장기 기억]'+'가'.repeat(1300)
  const context='규'.repeat(900)+'\n'+session+'\n'+'저'.repeat(3000)
  const prompts=[]
  const send=(job,options={})=>run({steps:[],...job},()=>{},['Codex','Gemini'],async(name,prompt)=>{
    prompts.push(prompt)
    return name==='Codex'&&options.limited?{ok:false,limited:true,policy:true,text:'보존 한도'}:{ok:true,text:'ok'}
  },new AgentHealth(),{context,retry:true})
  await send({mode:'Auto',prompt:'app.js 고쳐 줘',crossReview:false})
  assert.equal(sentChars(prompts.at(-1),context,session),session.length)
  await send({mode:'Auto',prompt:'안녕',crossReview:false})
  assert.equal(sentChars(prompts.at(-1),context,session),0)
  await send({mode:'Auto',prompt:'app.js 고쳐 줘',crossReview:false},{limited:true})
  const kept=sentChars(prompts.at(-1),context,session)
  assert.equal(kept,1600-901)
  assert.ok(prompts.at(-1).includes(session.slice(0,kept)+'…'))
  assert.equal(sentChars('아무 내용',context,session),0)
  assert.equal(sentChars('x','x',''),0)
})

// Real server and authentication with in-memory HTTP transport, like remote-owner.test.js.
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
const LAST='맨끝결론'

test('서버는 판정별 맥락을 전달하고 실제 글자 수를 남기며 원격에는 숫자만 보낸다',{skip:process.platform==='win32',timeout:60000},async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-context-')))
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
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT';;
  exec) for last; do :; done
    printf '%s' "$last" > "${sent}"
    case "$last" in *'대화만 하세요'*) ;; *) echo '// edit' >> app.js;; esac
    echo '{"type":"item.completed","item":{"type":"agent_message","text":"${'설명 '.repeat(200)}${LAST}"}}';;
  *) exit 1;;
esac
`,{mode:0o700})
  const base=join(home,'.anthias',Buffer.from(root).toString('base64url')),file=join(base,'jobs.json')
  fs.mkdirSync(base,{recursive:true})
  const old={projectId:'default',mode:'Codex',status:'완료',date:1,finished:2,session:'예전',prompt:'옛 요청',steps:[]}
  fs.writeFileSync(file,JSON.stringify([
    {...old,id:randomUUID(),remote:false},{...old,id:randomUUID(),remote:true},
    {...old,id:randomUUID(),remote:true,session:'손상',contextInfo:{chars:'본문',decision:'continue',text:'본문'}}
  ]))
  const issue=role=>devices(join(base,'devices.json')).issue({name:'Phone',role,days:1,pin:randomUUID()},'default')
  const {secret:member}=issue('member'),{secret:owner}=issue('owner')
  async function request(url,body,secret,expected=body?202:200){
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
  await request('/state')
  await request('/main-chat',{name:'Codex'},undefined,200)
  // What other chats add has its own tests.
  await request('/other-chats',{enabled:false},undefined,200)
  async function finished(id){
    for(let i=0;i<600;i++){
      const job=(await request('/state')).jobs.find(j=>j.id===id)
      if(!['실행 중','대기열','승인 대기'].includes(job.status)){
        assert.equal(job.status,'완료',JSON.stringify(job))
        return {info:job.contextInfo,prompt:fs.readFileSync(sent,'utf8')}
      }
      await delay(25)
    }
    assert.fail('작업 시간 초과')
  }
  const work=async body=>finished((await request('/jobs',body)).id)
  // What the prompt really holds, cut out by its first and last characters instead of the reported number.
  const between=(prompt,start,end)=>prompt.slice(prompt.indexOf(start),prompt.lastIndexOf(end)+end.length)

  const talk=prompt=>work({session:'대화',chat:true,prompt})
  assert.deepEqual((await talk('캐시 만료 방식을 비교해 줘')).info,{chars:0,decision:'normal'})
  const follow=await talk('그래서 어떻게 됐어?')
  assert.equal(follow.info.decision,'continue')
  assert.equal(count(follow.prompt,LAST),1)
  assert.equal(follow.info.chars,between(follow.prompt,'[세션 장기 기억]',LAST+'"}').length)
  assert.ok(follow.info.chars<=3500)
  // The decision made for the prompt also holds when the turn is stored.
  const stored=async()=>(await request('/sessions/memory?session='+encodeURIComponent('대화'))).entry.segments
  assert.deepEqual(await stored(),[])
  const fresh=await talk('주말 여행 일정 추천')
  const only='[주제 전환]\n목표: 캐시 만료 방식을 비교해 줘'
  assert.deepEqual(fresh.info,{chars:only.length,decision:'new-topic'})
  assert.ok(fresh.prompt.includes(only))
  assert.equal((await stored()).length,1)
  assert.doesNotMatch(fresh.prompt,/설명 설명|이전 대화입니다|최근 작업 요약|그래서 어떻게/)

  const develop=prompt=>work({session:'개발',mode:'Codex',prompt})
  for(let i=1;i<=6;i++)await develop(`캐시 만료 처리 ${i}단계 `+'상세 조건 '.repeat(25))
  const normal=await develop('캐시 용량 화면 고쳐')
  const more=await develop('방금 캐시 만료 이어서 고쳐')
  assert.equal(normal.info.decision,'normal')
  assert.equal(more.info.decision,'continue')
  for(const {info,prompt} of [normal,more])
    assert.equal(info.chars,between(prompt,'[세션 장기 기억]','\n[코딩 에이전트 컨텍스트]').length-'\n[코딩 에이전트 컨텍스트]'.length)
  assert.ok(normal.info.chars<=1400&&more.info.chars<=2200&&more.info.chars>normal.info.chars+400,`${normal.info.chars} ${more.info.chars}`)
  const moved=await develop('주말 여행 일정 추천')
  assert.equal(moved.info.decision,'new-topic')
  assert.match(moved.prompt,/\[저장소 개요\]/)
  assert.doesNotMatch(moved.prompt,/최근 작업 요약|[2-6]단계|설명 설명/)
  // A greeting is sent without any context, whatever was prepared for it.
  const hello=await develop('안녕')
  assert.equal(hello.info.chars,0)
  assert.doesNotMatch(hello.prompt,/세션 장기 기억|이전 대화/)

  const remote=async prompt=>{
    const {id}=await request('/jobs',{session:'원격',mode:'Codex',prompt},member)
    await request('/decision',{id,action:'approve'},undefined,200)
    return {id,...await finished(id)}
  }
  await remote('로그인 화면 문구를 고쳐')
  const last=await remote('방금 로그인 화면 이어서 고쳐')
  assert.equal(last.info.decision,'continue')
  assert.ok(last.info.chars>0)
  const phone=await request('/state',undefined,member)
  assert.equal(phone.remote,true)
  assert.deepEqual(phone.jobs.find(j=>j.id===last.id).contextInfo,{chars:last.info.chars})
  const outside=(await request('/state',undefined,owner)).jobs
  for(const rows of [phone.jobs,outside]){
    assert.ok(rows.some(j=>j.contextInfo))
    for(const j of rows)if('contextInfo' in j)assert.deepEqual(Object.keys(j.contextInfo),['chars'])
    for(const j of rows.filter(j=>['예전','손상'].includes(j.session)))assert.ok(!('contextInfo' in j))
    assert.doesNotMatch(JSON.stringify(rows),/세션 장기 기억|주제 전환|new-topic/)
  }
  // Memory of conversations on this computer stays separate from what other remote devices can open.
  assert.doesNotMatch(JSON.stringify(await request('/sessions/memory?session='+encodeURIComponent('대화'),undefined,member)),/캐시|주말/)
  const local=(await request('/state')).jobs
  assert.ok(local.filter(j=>j.session==='예전').every(j=>!('contextInfo' in j)))
  // The record itself never holds the text.
  for(const j of JSON.parse(fs.readFileSync(file,'utf8')))if(j.contextInfo&&j.session!=='손상')
    assert.deepEqual(Object.keys(j.contextInfo).sort(),['chars','decision'])
})
