import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import fs,{appendFileSync,chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {basename,dirname,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {JSDOM} from 'jsdom'
import {earlierHistories} from '../server/projects/earlier-history.js'
import {createLinkedChats} from '../server/projects/linked-chats.js'
import {exportHistory,readHistory} from '../server/projects/history.js'
import {createSessionMemory} from '../server/memory/session-memory.js'
import {metrics} from '../server/ai/metrics.js'
import {translate} from '../public/language.js'
import {freePort} from './free-port.js'

// Every conversation, path and key in here is made up.
const SECRET='xoxb-'+'1'.repeat(12),HOOK='https://hooks.slack.com/services/T0/B0/abcdef'
const unix={skip:process.platform==='win32'}
const encoded=path=>Buffer.from(path).toString('base64url')
const write=(path,text)=>{mkdirSync(dirname(path),{recursive:true});writeFileSync(path,text)}
const lines=rows=>rows.map(row=>JSON.stringify(row)+'\n').join('')
function folder(t){
  const dir=realpathSync(mkdtempSync(tmpdir()+'/anthias-linked-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
let minute=0
const stamp=()=>new Date(Date.UTC(2026,0,1,0,minute++)).toISOString()

const claude=(cwd,sessionId)=>{
  const row=(type,message,more)=>({type,isSidechain:false,cwd,sessionId,timestamp:stamp(),message,...more})
  return {
    user:(content,more)=>row('user',{role:'user',content},more),
    ai:(content,more)=>row('assistant',{role:'assistant',model:'claude-sample-1',content:typeof content==='string'?[{type:'text',text:content}]:content},more)
  }
}
const claudeFile=(home,cwd,name='session-1')=>join(home,'.claude/projects',cwd.replace(/[^a-zA-Z0-9]/g,'-'),name+'.jsonl')
const codex={
  meta:(cwd,more)=>({type:'session_meta',timestamp:stamp(),payload:{cwd,base_instructions:{text:'x'.repeat(90000)},...more}}),
  model:model=>({type:'turn_context',timestamp:stamp(),payload:{model}}),
  say:(role,...text)=>({type:'response_item',timestamp:stamp(),payload:{type:'message',role,content:text.map(text=>({type:role==='assistant'?'output_text':'input_text',text}))}})
}
const codexFile=(home,name='rollout-1')=>join(home,'.codex/sessions/2026/01/02',name+'.jsonl')

// A linked-chats module on a made-up home, with the job list in memory.
function linker(t,{linkedChats={claude:true,codex:true},...options}={}){
  const home=options.home||folder(t),root=join(home,'app'),data=join(home,'data')
  for(const dir of [root,data])mkdirSync(dir,{recursive:true})
  const jobs=options.jobs||[],project={id:'p',name:'app',root,linkedChats}
  const make=()=>createLinkedChats({path:join(data,'linked-chats.json'),jobs,projects:()=>[project],home,env:{},platform:'linux',...options})
  const chats=make()
  t.after(()=>chats.stop())
  return {home,root,data,jobs,project,chats,make}
}
const summary=jobs=>jobs.map(job=>[job.session,job.prompt,job.steps[0]?.text])
// Every range that is read from a log while `run` runs -> [[file name, from, to]].
async function readsOf(t,run){
  const ranges=[],{open}=fs.promises,paths=new Map(),{readSync}=fs
  const sync=t.mock.method(fs,'readSync',(fd,buffer,offset,length,position)=>{
    const count=readSync(fd,buffer,offset,length,position)
    if(count&&paths.has(fd))ranges.push([paths.get(fd),position,position+count])
    return count
  })
  const spy=t.mock.method(fs.promises,'open',async(path,...rest)=>{
    const handle=await open(path,...rest),read=handle.read.bind(handle)
    if(String(path).endsWith('.jsonl'))paths.set(handle.fd,basename(path,'.jsonl'))
    else paths.delete(handle.fd)
    if(String(path).endsWith('.jsonl'))handle.read=async(buffer,offset,length,position)=>{
      const result=await read(buffer,offset,length,position)
      if(result.bytesRead)ranges.push([basename(path,'.jsonl'),position,position+result.bytesRead])
      return result
    }
    return handle
  })
  try{await run()}finally{spy.mock.restore();sync.mock.restore()}
  return ranges
}
function snapshot(dir){
  const found={}
  const walk=path=>{for(const entry of readdirSync(path,{withFileTypes:true})){
    const file=join(path,entry.name)
    if(entry.isDirectory())walk(file)
    else found[file]=[readFileSync(file,'utf8'),statSync(file).mtimeMs]
  }}
  walk(dir)
  return found
}

const step=(text='답변')=>({name:'Codex',role:'개발',status:'완료',started:1,finished:2,text})
const task=(id,more)=>({id,projectId:'default',session:'기본',prompt:'요청 '+id,mode:'Auto',status:'완료',date:1000,steps:[step()],...more})
const memory=(projectId,session,goal,more)=>({projectId,session,remote:false,goal,turns:[{at:1,source:'web',prompt:goal,reply:'답'}],updatedAt:1,...more})

test('같은 폴더를 쓰던 다른 데이터 폴더의 끝난 대화를 실제 경로로 찾아 읽기만 한다',unix,async t=>{
  const home=folder(t),base=join(home,'.anthias'),root=join(home,'app'),other=join(home,'other')
  for(const dir of [root,other])mkdirSync(dir)
  symlinkSync(root,join(home,'alias'))
  const store=(name,files)=>{for(const [file,value] of Object.entries(files))write(join(base,name,file),typeof value==='string'?value:JSON.stringify(value))}
  // Started in the folder itself.
  store(encoded(root),{'projects.json':{items:[{id:'default',root}]},'jobs.json':[task('own'),task('run',{status:'실행 중'}),task('wait',{status:'대기열'}),{id:'broken'},null,task('tool',{linked:{tool:'claude'}})],
    'session-memory.json':{version:1,entries:[memory('default','기본','목표'),memory('default','기본','원격',{remote:true})]},
    'local-key':'never','devices.json':'never','slack-default.json':'never'})
  // Started elsewhere, with the folder registered through a link.
  store(encoded(other),{'projects.json':{items:[{id:'default',root:other},{id:'x',root:join(home,'alias')}]},
    'jobs.json':[task('elsewhere'),task('linked',{projectId:'x',session:'둘째'})]})
  store(encoded(home),{'projects.json':'{','jobs.json':[task('corrupt',{projectId:'x'})]})
  store('work',{'jobs.json':[task('work')]})
  // Named after the folder through its link, but without a registry.
  store(encoded(join(home,'alias')),{'jobs.json':[task('unregistered')]})
  store('here',{'projects.json':{items:[{id:'here',root}]},'jobs.json':[task('mine',{projectId:'here'})]})
  // Unreadable, so that opening one of them would show up as a failure.
  const locked=['local-key','devices.json','slack-default.json'].map(name=>join(base,encoded(root),name))
  const before=snapshot(base)
  for(const file of locked)chmodSync(file,0)
  const {histories:found,failed}=await earlierHistories(join(home,'alias'),{own:join(base,'here'),base})
  for(const file of locked)chmodSync(file,0o600)
  assert.deepEqual(found.map(file=>file.jobs.map(job=>job.id)).sort(),[['linked'],['own']])
  assert.deepEqual(found.flatMap(file=>file.sessions.map(entry=>entry.goal)),['목표'])
  assert.deepEqual(snapshot(base),before)
  assert.equal(failed,false)
  assert.deepEqual(await earlierHistories(join(home,'missing'),{base}),{histories:[],failed:false})
})

test('작업 기록이 손상돼도 세션 기억은 가져오고, 5,000개를 넘는 대화와 기억도 빠뜨리지 않는다',async t=>{
  const home=folder(t),base=join(home,'.anthias'),root=join(home,'app'),many=5001
  mkdirSync(root)
  const store=(name,files)=>{for(const [file,value] of Object.entries(files))write(join(base,name,file),typeof value==='string'?value:JSON.stringify(value))}
  const items=[{id:'a',root}]
  store('damaged',{'projects.json':{items},'jobs.json':'[{','session-memory.json':{version:1,entries:[memory('a','남은 기억','목표')]}})
  store('large',{'projects.json':{items},'jobs.json':Array.from({length:many},(_,n)=>task('t'+n,{projectId:'a',date:many-n})),
    'session-memory.json':{version:1,entries:Array.from({length:many},(_,n)=>memory('a','세션 '+n,'목표 '+n))}})
  const {histories,failed}=await earlierHistories(root,{base})
  assert.equal(failed,true)
  const sessionMemory=createSessionMemory(join(home,'memory.json')),sizes=[]
  for(const history of histories){
    const {jobs,sessions}=readHistory(history,{projectId:'p',jobs:[],sessionMemory,maxJobs:Infinity})
    sizes.push([jobs.length,sessionMemory.add(sessions).count])
  }
  assert.deepEqual(sizes,[[0,1],[many,many]])
  // The same memory is recognized the second time.
  assert.equal(readHistory(histories[1],{projectId:'p',jobs:[],sessionMemory,maxJobs:Infinity}).sessions.length,0)
  // A file from another computer keeps its limit.
  assert.throws(()=>readHistory(histories[1],{projectId:'p',jobs:[],sessionMemory}))
})

test('동의하기 전에는 폴더를 알려 주는 줄까지만 읽어 세션 수를 세고 대화를 가져오지 않는다',async t=>{
  const {home,root,data,jobs,project,chats}=linker(t,{linkedChats:{}}),say=claude(root)
  const head=lines([{type:'mode',sessionId:'s',cwd:root}]),body=lines([say.user('안녕'),...Array.from({length:50},(_,n)=>say.ai('답 '+n+'가'.repeat(500)))])
  write(claudeFile(home,root),head+body)
  write(claudeFile(home,join(root,'packages/a'),'inner'),lines([claude(join(root,'packages/a')).user('안쪽 폴더')]))
  // Same folder name in the store, another folder in the log.
  write(claudeFile(home,root+'-x','outside'),lines([claude(root+'-x').user('다른 폴더')]))
  write(claudeFile(home,root,'agent-1'),lines([say.user('보조',{isSidechain:true})]))
  const meta=lines([codex.meta(root,{id:'one'})])
  write(codexFile(home),meta+lines([codex.say('user','질문 '+'나'.repeat(9000))]))
  // The same session in another log, deeper than usual, and a Claude Code folder with an unrelated name.
  write(join(home,'.codex/sessions/a/b/c/d/e/f/copy.jsonl'),meta)
  write(join(home,'.claude/projects/other-name/moved.jsonl'),lines([say.user('다른 이름의 폴더')]))
  write(codexFile(home,'rollout-2'),lines([codex.meta(root,{parent_thread_id:'c'}),codex.say('user','보조')]))
  write(codexFile(home,'rollout-3'),lines([codex.meta(home),codex.say('user','다른 곳')]))
  const reads=await readsOf(t,async()=>{
    assert.deepEqual(await chats.detect(root),{claude:{status:'ok',count:3},codex:{status:'ok',count:1}})
    await chats.scan()
  })
  const end=name=>Math.max(...reads.filter(([file])=>file===name).map(([,,to])=>to))
  // Every read must stop at or before the first newline.
  for(const [name,text] of [['session-1',head],['rollout-1',meta]])assert.equal(end(name),Buffer.byteLength(text),name)
  assert(!reads.some(([name])=>name==='agent-1'))
  assert.equal(jobs.length,0)
  assert.equal(existsSync(join(data,'linked-chats.json')),false)
  // Asking again reads nothing at all.
  assert.deepEqual(await readsOf(t,()=>chats.detect(root)),[])
  // Agreeing to one tool does not open the logs of the other.
  project.linkedChats={codex:true}
  const agreed=await readsOf(t,()=>chats.scan())
  assert(agreed.length&&agreed.every(([name])=>['rollout-1','copy'].includes(name)))
  assert(jobs.every(job=>job.linked.tool==='codex'))
  project.linkedChats={}
  jobs.length=0
  await chats.remove('p','codex')
  rmSync(join(data,'linked-chats.json'))
  chats.stop()
  assert.equal(existsSync(join(data,'linked-chats.json')),false)
  assert.deepEqual(await linker(t).chats.detect(root),{claude:{status:'missing',count:0},codex:{status:'missing',count:0}})
})

test('등록 탐지는 두 도구를 합쳐 파일 수와 바이트 상한을 지키고, 동의하면 나머지도 읽는다',async t=>{
  for(const options of [{roundBytes:80},{roundFiles:4}]){
    const {home,root,jobs,chats,project}=linker(t,{linkedChats:{},...options})
    for(let n=0;n<6;n++)write(claudeFile(home,root,'log-'+n),lines([claude(root,'s'+n).user('질문 '+n)]))
    write(codexFile(home),lines([codex.meta(root),codex.say('user','다른 도구')]))
    const reads=await readsOf(t,async()=>{
      const found=await chats.detect(root)
      assert.equal(found.claude.limited,true)
      assert.equal(found.codex.limited,true)
    })
    assert(reads.length>0)
    assert(reads.reduce((n,[,,end],i)=>n+end-reads[i][1],0)<=(options.roundBytes??Infinity))
    assert(new Set(reads.map(([name])=>name)).size<=(options.roundFiles??Infinity))
    assert.equal(jobs.length,0)
    project.linkedChats={claude:true,codex:true}
    await chats.scan()
    assert.equal(jobs.length,7)
  }
})

test('첫 줄에 폴더 정보가 없으면 다음 줄의 메시지를 읽지 않는다',async t=>{
  const {home,root,chats,project,jobs}=linker(t,{linkedChats:{}})
  const meta=lines([{type:'mode',sessionId:'s'}])
  write(claudeFile(home,root),meta+lines([claude(root).user('본문')]))
  write(claudeFile(home,join(home,'other'),'outside'),meta+lines([claude(join(home,'other')).user('다른 폴더')]))
  const reads=await readsOf(t,()=>chats.detect(root))
  assert.equal(reads.at(-1)[2],Buffer.byteLength(meta))
  project.linkedChats={claude:true}
  const agreed=await readsOf(t,()=>chats.scan())
  assert(agreed.every(([file,,to])=>file!=='outside'||to<=Buffer.byteLength(meta)))
  assert.equal(jobs[0].prompt,'본문')
})

test('읽을 수 없는 폴더는 그렇다고 알리고 건너뛴다',{skip:process.platform==='win32'||process.getuid?.()===0},async t=>{
  const {home,root,jobs,chats}=linker(t),dir=join(home,'.claude/projects')
  write(claudeFile(home,root),lines([claude(root).user('안녕')]))
  chmodSync(dir,0)
  try{
    assert.equal((await chats.detect(root)).claude.status,'unreadable')
    await chats.scan()
    assert.deepEqual(jobs,[])
    assert.deepEqual(chats.problems(),{claude:1})
  }finally{chmodSync(dir,0o700)}
  // One log that cannot be read does not hide the others, and is reported before and while following.
  const locked=claudeFile(home,root,'locked')
  write(locked,lines([claude(root).user('잠김')]))
  chmodSync(locked,0)
  assert.deepEqual((await chats.detect(root)).claude,{status:'ok',count:1,skipped:1})
  await chats.scan()
  assert.deepEqual([jobs.map(job=>job.prompt),chats.problems()],[['안녕'],{claude:1}])
  chmodSync(locked,0o600)
  await chats.scan()
  assert.deepEqual([jobs.length,chats.problems()],[2,{}])
  // A log that was already followed may be locked later.
  appendFileSync(locked,lines([claude(root).ai('답')]))
  chmodSync(locked,0)
  await chats.scan()
  assert.deepEqual(chats.problems(),{claude:1})
  chmodSync(locked,0o600)
})

test('Claude Code 기록에서 사람과 AI의 글만 요청마다 한 작업으로 읽고 비밀값과 홈 폴더를 가린다',async t=>{
  const {home,root,jobs,chats}=linker(t),say=claude(root)
  write(claudeFile(home,root),lines([
    say.user('<local-command-caveat>x</local-command-caveat>',{isMeta:true}),
    say.user('<command-name>/clear</command-name><command-args></command-args>'),
    say.user('<local-command-stdout>출력</local-command-stdout>'),
    say.user(`로그인 고쳐 줘 ${SECRET} ${HOOK}<system-reminder>숨김</system-reminder>`),
    say.ai([{type:'thinking',thinking:'생각'}]),say.ai('먼저 살펴볼게요.'),say.ai([{type:'tool_use',name:'Bash',input:{command:'도구'}}]),
    say.user([{type:'tool_result',content:'도구 출력'}]),say.ai('보조 답',{isSidechain:true}),
    say.ai('고쳤습니다.',{message:{role:'assistant',model:'claude-sample-2',content:[{type:'text',text:'고쳤습니다. '+SECRET}]}}),
    say.user('요약',{isCompactSummary:true}),say.user('알림',{origin:{kind:'task-notification'}}),
    say.user([{type:'text',text:'<pasted_content id="1">\n둘째 질문\n</pasted_content>'},{type:'image',source:{}}]),
    say.user([{type:'text',text:'[Request interrupted by user]'}]),
    say.user([{type:'image',source:{}}]),say.ai('그림 설명'),
    say.user('<command-name>/review</command-name><command-args>42</command-args>'),say.ai('살펴봤습니다.')
  ]))
  const before=snapshot(join(home,'.claude'))
  await chats.scan()
  assert.deepEqual(summary(jobs).map(row=>row.slice(1)).reverse(),[
    ['로그인 고쳐 줘 [비공개] [비공개]','먼저 살펴볼게요.\n\n고쳤습니다. [비공개]'],['둘째 질문','그림 설명'],['/review 42','살펴봤습니다.']])
  assert.equal(new Set(jobs.map(job=>job.session)).size,1)
  assert.match(jobs[0].session,/^로그인 고쳐 줘/)
  const first=jobs.at(-1)
  assert.deepEqual([first.source,first.client,first.model,first.mode,first.imported,first.recover,first.chat,first.synced,first.status,first.steps[0].model],
    ['claude-code',{app:'Claude Code'},'claude-sample-2','Claude',true,false,true,true,'완료','claude-sample-2'])
  assert.match(first.id,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
  assert(!first.dir&&!first.baseCommit&&!first.steps[0].usage)
  assert(jobs.every(job=>!job.note))
  assert.doesNotMatch(JSON.stringify(jobs),/숨김|생각|도구|보조|알림|요약|출력|첨부/)
  // Not counted as calls of this Anthias, and an export carries no trace of the log.
  assert.equal(metrics(jobs).models.length,0)
  assert(exportHistory({project:{id:'p',name:'app'},jobs,sessions:[]}).jobs.every(job=>!('linked' in job)))
  assert.deepEqual(snapshot(join(home,'.claude')),before)
})

test('Codex 기록에서 질문과 답, 모델을 읽고 편집기가 붙인 내용은 뺀다',async t=>{
  const {home,root,jobs,chats}=linker(t)
  write(codexFile(home),lines([codex.meta(join(root,'src')),
    codex.say('developer','지침'),codex.say('user','# AGENTS.md instructions for x','<environment_context>환경</environment_context>'),
    codex.model('gpt-sample'),codex.say('user','# Files mentioned by the user:\n- a.js\n\n## My request for Codex:\n설명해 줘 '+HOOK),
    {type:'response_item',timestamp:stamp(),payload:{type:'reasoning',summary:[]}},{type:'response_item',payload:{type:'function_call_output',output:'"message" 도구 출력'}},
    codex.say('assistant','살펴보는 중'),codex.say('assistant','설명입니다.')]))
  // Pictures alone are no request.
  write(codexFile(home,'rollout-2'),lines([codex.meta(root,{id:'p'}),{type:'response_item',timestamp:stamp(),payload:{type:'message',role:'user',content:[{type:'input_image',image_url:'x'}]}}]))
  await chats.scan()
  assert.deepEqual(summary(jobs),[['설명해 줘 [비공개]','설명해 줘 [비공개]','살펴보는 중\n\n설명입니다.']])
  assert.deepEqual([jobs[0].source,jobs[0].client.app,jobs[0].model,jobs[0].mode],['codex','Codex','gpt-sample','Codex'])
})

test('홈 폴더 경로를 가리고 긴 글을 자른다',async t=>{
  const {homedir}=await import('node:os'),{home,root,jobs,chats}=linker(t),say=claude(root)
  write(claudeFile(home,root),lines([say.user(homedir()+'/x '+'가'.repeat(5000)),say.ai('나'.repeat(13000)),say.ai('결론')]))
  await chats.scan()
  assert(jobs[0].prompt.startsWith('~/x ')&&jobs[0].prompt.length===4000)
  assert(jobs[0].steps[0].text.endsWith('결론')&&jobs[0].steps[0].text.length===12000)
})

test('늘어난 부분만 이어 읽고, 다시 켜도 같은 작업을 두 번 만들지 않는다',async t=>{
  const state=linker(t),{home,root,data,jobs,chats}=state,say=claude(root),file=claudeFile(home,root)
  const head=lines([say.user('첫 질문'),say.ai('첫 답')])
  write(file,head)
  await chats.scan()
  const offset=()=>Object.values(JSON.parse(readFileSync(join(data,'linked-chats.json'),'utf8')).projects.p.claude.files)[0].offset
  assert.equal(offset(),Buffer.byteLength(head))
  assert.deepEqual(await readsOf(t,()=>chats.scan()),[])

  // What was read is not looked at again: here it is replaced by text of the same length.
  writeFileSync(file,head.replace('첫 질문','딴 질문'))
  const next=lines([say.ai('이어진 답')]),half=Math.floor(next.length/2)
  appendFileSync(file,next.slice(0,half))
  const partial=statSync(file).size
  assert.deepEqual(await readsOf(t,()=>chats.scan()),[['session-1',Buffer.byteLength(head),partial]])
  assert.equal(jobs[0].steps[0].text,'첫 답')
  appendFileSync(file,next.slice(half)+lines([say.user('다음 질문')]))
  // The user renamed the chat meanwhile.
  jobs[0].session='새 이름'
  await chats.keep(jobs)
  // The half line is not read a second time.
  assert.deepEqual(await readsOf(t,()=>chats.scan()),[['session-1',partial,statSync(file).size]])
  assert.deepEqual(summary(jobs),[['새 이름','다음 질문',undefined],['새 이름','첫 질문','첫 답\n\n이어진 답']])

  // Another start goes on from the stored place, and without it nothing is doubled either.
  chats.stop()
  const stored=statSync(file).size,before=JSON.stringify(jobs)
  appendFileSync(file,lines([say.ai('다음 답')]))
  // The tasks come from the files of the chats, not from the list another part of the server keeps.
  jobs.length=0
  const again=state.make()
  assert.equal(JSON.stringify(jobs),before)
  assert.deepEqual(await readsOf(t,()=>again.scan()),[['session-1',stored,statSync(file).size]])
  assert.equal(jobs[0].steps[0].text,'다음 답')
  again.stop()
  const seen=JSON.stringify(jobs)
  writeFileSync(file,readFileSync(file,'utf8').replace('딴 질문','첫 질문'))
  rmSync(join(data,'linked-chats.json'))
  const lost=state.make()
  await lost.scan()
  assert.equal(JSON.stringify(jobs),seen)
  write(claudeFile(home,root,'session-2'),lines([say.user('첫 질문'),say.ai('다른 대화')]))
  await lost.scan()
  assert.deepEqual(summary(jobs)[0],['첫 질문','첫 질문','다른 대화'])
  lost.stop()
})

test('한 회차의 양을 나눠도 오래된 대화까지 전부 최근 것부터 가져오고, 나중에 온 답도 잇는다',async t=>{
  const {home,root,data,jobs,chats,make}=linker(t,{roundBytes:64<<10,roundFiles:7}),say=claude(root),count=130
  for(let n=0;n<count;n++){
    const file=claudeFile(home,root,'old-'+n)
    write(file,lines([say.user('질문 '+n),...(n?[say.ai('답 '+n)]:[])]))
    fs.utimesSync(file,n+1,n+1)
  }
  // One line longer than any buffer, then more text.
  write(claudeFile(home,root,'long'),lines([say.user('긴 기록'),say.ai([{type:'text',text:'x'.repeat(5<<20)}]),say.ai('긴 기록의 답')]))
  // Every log is opened at its start twice: for its folder, and in the end for the chat.
  const ranges=await readsOf(t,()=>chats.scan())
  assert(ranges.every(([,from,to])=>to-from<=64<<10))
  const starts=ranges.filter(([,from])=>!from).map(([name])=>name)
  assert.deepEqual(starts.slice(-count-1),['long',...Array.from({length:count},(_,n)=>'old-'+(count-1-n))])
  assert.equal(new Set(jobs.map(job=>job.session)).size,count+1)
  const clipped=jobs.find(job=>job.prompt==='긴 기록').steps[0].text
  assert.equal(clipped.length,12000)
  assert.match(clipped,/^…x+\n\n긴 기록의 답$/)
  // The oldest chat got only an answer since.
  appendFileSync(claudeFile(home,root,'old-0'),lines([say.ai('늦은 답')]))
  await chats.scan()
  assert.equal(jobs.find(job=>job.prompt==='질문 0').steps[0].text,'늦은 답')
  const stored=readdirSync(join(data,'linked-chats'))
  assert.equal(stored.length,count+1)
  // A damaged file costs nothing but reading that chat again.
  chats.stop()
  const seen=JSON.stringify(jobs.map(job=>job.id).sort())
  writeFileSync(join(data,'linked-chats',stored[0]),'{')
  const again=make()
  assert.equal(jobs.length,count)
  await again.scan()
  again.stop()
  assert.equal(JSON.stringify(jobs.map(job=>job.id).sort()),seen)
})

test('긴 JSON 문자열의 따옴표와 한글을 보존하고 첨부와 비밀값은 표시하지 않는다',async t=>{
  const {home,root,jobs,chats}=linker(t,{roundBytes:96<<10}),say=claude(root)
  const text='가"\\'.repeat(200000)
  write(claudeFile(home,root),lines([say.user('첫 글'),say.user('긴 글 '+text),
    say.ai([{type:'image',source:{data:'x'.repeat(500000)}},{type:'text',text:text+' 끝 '+SECRET}])]))
  await chats.scan()
  assert.equal(jobs[0].prompt.length,4000)
  assert.equal(jobs[0].steps[0].text.length,12000)
  assert.match(jobs[0].steps[0].text,/끝 \[비공개\]$/)
  assert.doesNotMatch(JSON.stringify(jobs),/xxxxx|�|xoxb-/)
})

test('요청이 2,000개를 넘어도 지우지 않고, 긴 기록을 읽는 동안에도 다른 일이 끼어든다',async t=>{
  const {home,root,jobs,chats}=linker(t),say=claude(root),count=2500
  write(claudeFile(home,root),lines(Array.from({length:count},(_,n)=>[say.user('질문 '+n),say.ai('답 '.repeat(300)+n)]).flat()))
  let turns=0,done=false
  const other=()=>{turns++;if(!done)setImmediate(other)}
  setImmediate(other)
  await chats.scan()
  done=true
  assert.equal(jobs.length,count)
  assert.equal(jobs.at(-1).prompt,'질문 0')
  assert(turns>10)
})

test('여러 파일에 나뉜 한 세션은 한 대화가 되고, 첫 요청이 이름이 되며 복사된 줄은 겹치지 않는다',async t=>{
  const {home,root,jobs,chats}=linker(t),say=claude(root,'one-session')
  const first=[say.user('처음 한 요청'),say.ai('첫 답')],second=[say.user('이어서 한 요청'),say.ai('둘째 답')]
  // The later log has the earlier file name and repeats what came before.
  write(claudeFile(home,root,'b'),lines(first))
  write(claudeFile(home,root,'a'),lines([...first,...second]))
  fs.utimesSync(claudeFile(home,root,'b'),1,1)
  // A third log only goes on with the answer.
  write(claudeFile(home,root,'c'),lines([say.ai('셋째 파일의 답')]))
  write(codexFile(home,'x'),lines([codex.meta(root,{id:'same'}),codex.model('gpt-split'),codex.say('user','코덱스 요청')]))
  write(codexFile(home,'y'),lines([codex.meta(root,{id:'same'}),codex.say('assistant','코덱스 답')]))
  const {claude:found,codex:other}=await chats.detect(root)
  assert.deepEqual([found.count,other.count],[1,1])
  await chats.scan()
  assert.deepEqual(summary(jobs),[['코덱스 요청','코덱스 요청','코덱스 답'],['처음 한 요청','이어서 한 요청','둘째 답\n\n셋째 파일의 답'],['처음 한 요청','처음 한 요청','첫 답']])
  assert.equal(chats.count('p','claude'),1)
  assert.equal(jobs[0].steps[0].model,'gpt-split')
})

test('보조 세션의 cwd는 쓰되 첨부와 그 답만으로 대화를 만들지 않고 첫 글로 이름을 정한다',async t=>{
  const {home,root,jobs,chats}=linker(t),say=claude(root,'main'),file=claudeFile(home,root)
  write(file,lines([say.ai('보조 답',{isSidechain:true}),say.user([{type:'image',source:{}}]),say.ai('그림 설명')]))
  assert.equal((await chats.detect(root)).claude.count,1)
  await chats.scan()
  assert.equal(chats.count('p','claude'),0)
  assert.deepEqual(jobs,[])
  appendFileSync(file,lines([say.user('첫 글'),say.ai('답')]))
  await chats.scan()
  assert.deepEqual(summary(jobs),[['첫 글','첫 글','답']])
  assert.equal(jobs[0].sourceKey.turn,0)
})

test('첫 요청 시간이 같으면 파일 이름과 수정 시각에 관계없이 세션 ID 순서로 이름을 정한다',async t=>{
  const {home,root,jobs,chats,make}=linker(t),timestamp=stamp()
  for(const [name,id,time] of [['a','z',10],['z','a',1]]){
    const file=claudeFile(home,root,name)
    write(file,lines([claude(root,id).user('같은 제목',{timestamp})]))
    fs.utimesSync(file,time,time)
  }
  await chats.scan()
  assert.deepEqual(jobs.map(job=>[job.sourceKey.session,job.session]),[['a','같은 제목'],['z','같은 제목 (2)']])
  chats.stop()
  const again=make()
  t.after(()=>again.stop())
  assert.deepEqual(jobs.map(job=>job.sourceKey.session),['a','z'])
})

test('Codex 모델은 세션별로 저장해 재시작 뒤 다른 파일의 답에도 이어진다',async t=>{
  const {home,root,jobs,chats,make}=linker(t)
  write(codexFile(home),lines([codex.meta(root,{id:'one'}),codex.model('gpt-one')]))
  write(codexFile(home,'other'),lines([codex.meta(root,{id:'two'}),codex.model('gpt-two')]))
  await chats.scan()
  chats.stop()
  const again=make()
  t.after(()=>again.stop())
  write(codexFile(home,'new'),lines([codex.meta(root,{id:'one'}),codex.say('user','질문'),codex.say('assistant','답')]))
  await again.scan()
  assert.deepEqual([jobs[0].model,jobs[0].steps[0].model],['gpt-one','gpt-one'])
})

test('기록 파일과 연결한 대화는 프로젝트와 작업 ID가 달라도 같은 요청을 한 번만 보여 준다',async t=>{
  const {home,root,jobs,chats,project}=linker(t,{linkedChats:{}})
  const file=claudeFile(home,root),say=claude(root,'portable')
  write(file,lines([say.user('하나'),say.ai('첫 답'),say.user('둘'),say.ai('둘째 답')]))
  const source=linker(t,{home,projects:()=>[{...project,id:'other',linkedChats:{claude:true}}],path:join(home,'other.json')})
  await source.chats.scan()
  const history=exportHistory({project:{id:'other',name:'app'},jobs:source.jobs,sessions:[]})
  assert.deepEqual(history.jobs.map(row=>row.sourceKey),[1,0].map(turn=>({tool:'claude',session:'portable',turn})))
  assert(history.jobs.every(row=>!row.linked))
  const sessionMemory=createSessionMemory(join(home,'memory.json'))
  const read=()=>readHistory(history,{projectId:'p',jobs,sessionMemory}).jobs
  const imported=read()
  imported[0].session=imported[1].session='바꾼 이름'
  jobs.push(...imported)
  const before=JSON.stringify(imported)
  project.linkedChats={claude:true}
  await chats.scan()
  assert.deepEqual(jobs,imported)
  assert.equal(chats.count('p','claude'),0)
  appendFileSync(file,lines([say.ai('추가 답'),say.user('셋'),say.ai('셋째 답')]))
  await chats.scan()
  assert.equal(jobs.length,3)
  assert.deepEqual([jobs[0].session,jobs[0].sourceKey.turn,jobs[0].steps[0].text],['바꾼 이름',2,'셋째 답'])
  assert.equal(JSON.stringify(imported),before)
  history.jobs.forEach((row,n)=>row.id='different-'+n)
  assert.deepEqual(read(),[])
  project.linkedChats={claude:false}
  assert.equal(await chats.remove('p','claude'),1)
  assert.deepEqual(jobs,imported)
  assert.equal(JSON.stringify(jobs),before)
})

test('끄면 바로 멈추고, 지운 대화는 돌아오지 않으며, 가져온 대화만 뺄 수 있다',async t=>{
  const mine=task('mine',{projectId:'p',session:'내 대화',date:1})
  const {home,root,data,jobs,project,chats}=linker(t,{jobs:[mine]}),say=claude(root)
  const one=claudeFile(home,root,'one'),two=claudeFile(home,root,'two')
  write(one,lines([say.user('하나'),say.ai('답')]))
  write(two,lines([say.user('둘'),say.ai('답')]))
  write(codexFile(home),lines([codex.meta(root),codex.say('user','코덱스'),codex.say('assistant','답')]))
  await chats.scan()
  assert.equal(chats.count('p','claude'),2)

  const gone=jobs.filter(job=>job.session==='하나')
  jobs.splice(jobs.indexOf(gone[0]),1)
  await chats.drop(gone)
  appendFileSync(one,lines([say.user('하나 더'),say.ai('답')]))
  await chats.scan()
  assert(!jobs.some(job=>job.prompt==='하나 더'))

  project.linkedChats={claude:false,codex:true}
  appendFileSync(two,lines([say.user('둘 더')]))
  await chats.scan()
  assert(!jobs.some(job=>job.prompt==='둘 더'))
  assert.equal(await chats.remove('p','claude'),1)
  assert.equal(readdirSync(join(data,'linked-chats')).length,1)
  assert.deepEqual(jobs.map(job=>job.prompt),['코덱스','요청 mine'])
  project.linkedChats={claude:true,codex:true}
  await chats.scan()
  assert.deepEqual(jobs.filter(job=>job.source==='claude-code').map(job=>job.prompt).sort(),['둘','둘 더','하나','하나 더'].sort())
})

test('감시 이벤트는 늘어난 기록만 읽게 하고, 감시가 실패하면 주기적으로 확인한다',async t=>{
  const home=folder(t),root=join(home,'app'),say=claude(root),file=claudeFile(home,root)
  write(file,lines([say.user('첫 질문')]))
  const watched=[]
  const watch=(dir,options,listener)=>{
    const watcher={dir,options,listener,closed:false,on(event,fn){this[event]=fn;return this},close(){this.closed=true}}
    watched.push(watcher)
    return watcher
  }
  const until=async check=>{for(let i=0;i<300&&!check();i++)await delay(10);assert(check())}
  const {jobs,project,chats}=linker(t,{home,platform:'darwin',watch,debounce:5,pollEvery:3600000,linkedChats:{claude:true}})
  chats.start()
  await until(()=>jobs.length===1)
  assert.deepEqual([watched.length,watched[0].dir,watched[0].options.recursive],[1,join(home,'.claude/projects'),true])
  appendFileSync(file,lines([say.ai('첫 답')]))
  watched[0].listener('change',file.slice(watched[0].dir.length+1))
  await until(()=>jobs[0].steps[0]?.text==='첫 답')
  project.linkedChats={claude:false}
  chats.refresh()
  assert.equal(watched[0].closed,true)

  const fallback=linker(t,{home:folder(t),platform:'win32',debounce:5,pollEvery:20,linkedChats:{claude:true},watch(...args){
    const watcher=watch(...args)
    setImmediate(()=>watcher.error(Object.assign(Error(),{code:'EMFILE'})))
    return watcher
  }})
  fallback.chats.start()
  // The folder may also appear later.
  write(claudeFile(fallback.home,fallback.root),lines([claude(fallback.root).user('나중 질문')]))
  await until(()=>fallback.jobs.length===1)
})

async function startServer(t,home,root){
  // An Orca without tabs, so that the real one on this computer is never asked.
  write(join(home,'bin/orca'),`#!/bin/sh\ncat '${home}/orca-'"$2"'.json'\n`)
  chmodSync(join(home,'bin/orca'),0o755)
  if(!existsSync(join(home,'orca-list.json')))write(join(home,'orca-list.json'),'{"ok":true,"result":{"agents":[]}}')
  const cwd=join(home,'desktop')
  for(const dir of [cwd,root]){
    mkdirSync(dir,{recursive:true})
    execFileSync('git',['init','-q'],{cwd:dir})
    execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test'],{cwd:dir})
  }
  const port=await freePort(),local='http://127.0.0.1:'+port,base=join(home,'.anthias',encoded(cwd))
  const proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{cwd,env:{HOME:home,TMPDIR:home,PATH:join(home,'bin')+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}})
  t.after(()=>proc.kill('SIGKILL'))
  await once(proc.stdout,'data')
  const request=async(path,body,expected=200,{key,view='default'}={})=>{
    const res=await fetch((key?'http://127.0.0.1:'+(port+1):local)+path,{method:body?'POST':'GET',body:body&&JSON.stringify(body),
      headers:{origin:local,'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{'x-anthias-view':view})}})
    const data=await res.json()
    assert.equal(res.status,expected,path+' '+JSON.stringify(data).slice(0,300))
    return data
  }
  return {request,saved:name=>JSON.parse(readFileSync(join(base,name),'utf8'))}
}

test('서버: 폴더를 등록하면 이전 대화를 가져오고, 동의한 도구의 대화만 이어서 보여 준다',unix,async t=>{
  const home=folder(t),root=join(home,'app'),say=claude(root),file=claudeFile(home,root)
  write(join(home,'.anthias',encoded(root),'projects.json'),JSON.stringify({items:[{id:'default',root}]}))
  write(join(home,'.anthias',encoded(root),'jobs.json'),JSON.stringify([task('old',{prompt:home+'/a.js 고치기'}),task('run',{status:'실행 중'}),task('old2',{session:'둘째'})]))
  write(join(home,'.anthias',encoded(root),'session-memory.json'),JSON.stringify({version:1,entries:[memory('default','기본','이전 목표')]}))
  write(file,lines([say.user('탭에서 한 질문'),say.ai('탭의 답')]))
  write(codexFile(home),lines([codex.meta(root),codex.say('user','코덱스 질문')]))
  const {request,saved}=await startServer(t,home,root)
  const reply=await request('/project',{action:'register',path:root})
  assert.deepEqual([reply.earlier,reply.linked,reply.linkedChats],[{chats:2},{claude:{status:'ok',count:1},codex:{status:'ok',count:1}},{}])
  const view={view:reply.id},state=()=>request('/state',undefined,200,view)
  const {jobs,sessionMemory,key}=await state()
  assert.deepEqual(jobs.map(job=>[job.id,job.prompt,job.imported,job.recover]),[['old','~/a.js 고치기',true,false],['old2','요청 old2',true,false]])
  assert.equal(sessionMemory.기본.goal,'이전 목표')
  assert.equal((await request('/project',{action:'register',path:root})).earlier.chats,0)

  const link=(values,expected=200,as=view)=>request('/manage',{projectId:reply.id,id:reply.id,action:'linkedChats',...values},expected,as)
  for(const linkedChats of [undefined,{},[],{claude:'yes'},{other:true}])await link({linkedChats},400)
  await link({linkedChats:{claude:true}},403,{key})
  assert.equal((await state()).jobs.length,2)
  const data=join(home,'.anthias',encoded(join(home,'desktop')))
  for(const name of readdirSync(data).filter(name=>name.endsWith('.json')))assert.doesNotMatch(readFileSync(join(data,name),'utf8'),/탭에서 한 질문|탭의 답|코덱스 질문/,name)
  assert.equal(existsSync(join(data,'linked-chats.json')),false)
  assert.deepEqual((await link({linkedChats:{claude:true,codex:false}})).linkedChats,{claude:true,codex:false})
  const wait=async check=>{
    for(let i=0;i<300;i++){
      const {jobs}=await state(),found=jobs.filter(job=>job.linked)
      if(check(found))return found
      await delay(50)
    }
    assert.fail('기다린 대화가 나타나지 않았습니다.')
  }
  const [job]=await wait(rows=>rows.length===1&&rows[0].steps.length)
  assert.deepEqual([job.prompt,job.steps[0].text,job.source,job.guidance],['탭에서 한 질문','탭의 답','claude-code',null])
  for(const action of ['resume','apply','undo','port'])await request('/control',{id:job.id,action,prompt:'',hash:'h'},409,view)
  appendFileSync(file,lines([say.user('이어진 질문'),say.ai('이어진 답')]))
  await wait(rows=>rows.length===2&&rows[0].steps[0]?.text==='이어진 답')
  assert.deepEqual(saved('projects.json').items.at(-1).linkedChats,{claude:true,codex:false})
  // Kept apart from the tasks, with the name the user gives.
  await request('/manage',{projectId:reply.id,action:'thread',thread:{action:'rename',session:job.session,name:'바꾼 이름'}},200,view)
  assert(saved('jobs.json').every(row=>!row.linked))
  const [chat]=readdirSync(join(data,'linked-chats'))
  assert.deepEqual(saved('linked-chats/'+chat).jobs.map(row=>row.session),['바꾼 이름','바꾼 이름'])

  // Never shown to a remote visitor.
  await request('/project',{action:'default',id:reply.id},200)
  const {key:remoteKey}=await state()
  const seen=(await request('/state',undefined,200,{key:remoteKey})).jobs
  assert(seen.length===2&&seen.every(row=>!row.linked))

  assert.deepEqual(await link({linkedChats:{claude:false}}),{linkedChats:{claude:false,codex:false},found:{},removed:0,kept:1})
  assert.equal((await link({linkedChats:{claude:false},remove:true})).removed,1)
  assert.deepEqual((await state()).jobs.map(row=>row.id),['old','old2'])
})

test('서버: Orca에 열린 탭과 맞는 대화를 /state에 싣고 외부 접속에는 보내지 않는다',unix,async t=>{
  const home=folder(t),root=join(home,'app')
  write(claudeFile(home,root,'open'),lines([claude(root,'open').user('열어 둔 탭의 질문'),claude(root,'open').ai('답')]))
  write(claudeFile(home,root,'closed'),lines([claude(root,'closed').user('닫은 탭의 질문'),claude(root,'closed').ai('답')]))
  write(join(home,'orca-list.json'),JSON.stringify({ok:true,result:{agents:[{orcaSessionId:'tab',kind:'terminal',agent:'claude',worktreeId:'repo::'+root}]}}))
  write(join(home,'orca-read.json'),JSON.stringify({ok:true,result:{entries:[{kind:'message',role:'user',text:'열어 둔 탭의 질문'}]}}))
  const {request}=await startServer(t,home,root),{id}=await request('/project',{action:'register',path:root}),view={view:id}
  assert.equal((await request('/state',undefined,200,view)).orcaTabs,undefined)
  await request('/manage',{projectId:id,id,action:'linkedChats',linkedChats:{claude:true}},200,view)
  let state
  for(let i=0;i<500&&!(state?.orcaTabs?.open.length);i++){await delay(50);state=await request('/state',undefined,200,view)}
  const chat=state.jobs.find(job=>job.prompt==='열어 둔 탭의 질문').linked.chat
  assert.deepEqual(state.orcaTabs,{orca:true,open:[chat]})
  assert.equal(state.jobs.length,2)
  await request('/project',{action:'default',id},200)
  // A new default project comes with a new key.
  const {key}=await request('/state',undefined,200,view),seen=await request('/state',undefined,200,{key})
  assert.deepEqual([seen.remote,seen.jobs,seen.orcaTabs],[true,[],undefined])
})

test('등록 뒤 도구마다 한 번 묻고, 프로젝트 줄의 스위치를 끄면 지울지 묻는다',async t=>{
  const {window}=new JSDOM('<select id="quickRepo"></select><select id="repo"></select><div id="projectManager"></div><details id="projectAdvanced"><summary><span class="more-hint"></span></summary><div id="projectAdvancedBody"></div></details><div id="settingsBackup"></div><div id="switchNotice"></div><div id="creationSettings"></div><button id="threadManage"></button>',{url:'http://localhost'})
  const sent=[],alerts=[],asked=[]
  let answer={},yes=true
  const bindings={window,document:window.document,Option:window.Option,localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    fetch:async(url,init)=>{sent.push(JSON.parse(init.body));return Response.json(answer)}}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  t.after(()=>{
    for(const [key,descriptor] of old)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]
    window.close()
  })
  window.alert=text=>alerts.push(text)
  window.confirm=text=>{asked.push(text);return yes}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'))}
  const {afterRegister,mountManagement}=await import('../public/manage.js')
  const box=()=>document.querySelector('dialog'),press=name=>[...box().querySelectorAll('button')].find(b=>b.textContent===name).onclick()

  const linked={claude:{status:'ok',count:2},codex:{status:'ok',count:1}}
  const first=afterRegister({id:'b',earlier:{chats:3},linked})
  assert.deepEqual(alerts.splice(0),['이전 Anthias 대화 3개를 가져왔습니다'])
  assert.match(box().textContent,/이 폴더에서 Claude Code 대화 2개, Codex 대화 1개를 찾았습니다\. Anthias에서 함께 볼까요\?/)
  assert.equal(sent.length,0)
  box().querySelectorAll('input')[1].checked=false
  await press('함께 보기')
  await first
  assert.deepEqual([sent.at(-1).action,sent.at(-1).id,sent.at(-1).linkedChats,box()],['linkedChats','b',{claude:true,codex:false},null])
  // Already answered, nothing found or not readable: no question.
  await afterRegister({id:'b',linked,linkedChats:{claude:true,codex:false}})
  await afterRegister({id:'b',earlier:{chats:0},linked:{claude:{status:'unreadable',count:0},codex:{status:'ok',count:0,skipped:2}}})
  assert.deepEqual([alerts.splice(0),box()],[['Claude Code 대화 폴더를 읽을 수 없어 건너뛰었습니다.','읽을 수 없는 Codex 기록 2개를 건너뛰었습니다.'],null])
  const partial=afterRegister({id:'b',linked:{codex:{status:'ok',count:0,limited:true}}})
  assert.match(box().textContent,/Codex 기록은 일부만 확인했습니다/)
  await press('안 함')
  await partial
  const second=afterRegister({id:'b',linked:{codex:linked.codex},linkedChats:{claude:true}})
  assert.equal(box().querySelectorAll('input').length,1)
  await press('안 함')
  await second
  assert.deepEqual(sent.at(-1).linkedChats,{codex:false})

  const mount=more=>mountManagement({projectId:'a',project:'앱',projects:[{id:'a',name:'앱',linkedChats:{claude:true}},{id:'b',name:'둘'}],providers:[],...more},()=>({}),async()=>{})
  mount()
  const switches=root=>[...document.querySelectorAll(root+' [data-linked]')]
  assert.deepEqual([switches('#projectAdvancedBody').map(s=>s.checked),switches('#settingsBackup').map(s=>s.checked)],[[false,false,true,false],[true,false]])
  assert.doesNotMatch(document.body.textContent,/건너뛰고 있습니다/)
  mount({linkedProblems:{claude:1,codex:1}})
  // Only where the tool is on.
  assert.equal(document.querySelector('#settingsBackup').textContent.match(/읽을 수 없는 Claude Code 기록 1개를 건너뛰고 있습니다/g).length,1)
  assert.doesNotMatch(document.body.textContent,/Codex 기록 1개를 건너뛰고/)
  const flip=async(on,kept)=>{
    answer={kept}
    const input=switches('#settingsBackup')[0]
    input.checked=on
    const count=sent.length
    await input.onchange()
    return sent.slice(count).map(({linkedChats,remove})=>[linkedChats,remove])
  }
  assert.deepEqual(await flip(false,2),[[{claude:false},undefined],[{claude:false},true]])
  assert.match(asked.pop(),/이미 가져온 Claude Code 대화를 목록에서 지울까요/)
  yes=false
  assert.deepEqual(await flip(false,2),[[{claude:false},undefined]])
  asked.length=0
  assert.deepEqual([await flip(false,0),await flip(true,0),asked],[[[{claude:false},undefined]],[[{claude:true},undefined]],[]])
  mount({device:{id:'d',role:'owner'}})
  assert.equal(switches('#projectAdvancedBody').length,0)

  document.documentElement.lang='en'
  assert.equal(translate('이 폴더에서 Claude Code 대화 2개, Codex 대화 1개를 찾았습니다. Anthias에서 함께 볼까요?'),'Found 2 Claude Code chats and 1 Codex chat for this folder. Show them in Anthias too?')
  assert.equal(translate('읽을 수 없는 Codex 기록 2개를 건너뛰었습니다.'),'2 Codex logs could not be read and were skipped.')
  assert.equal(translate('읽을 수 없는 Codex 기록 1개를 건너뛰고 있습니다. 이 컴퓨터의 파일 권한을 확인하세요.'),'1 Codex log could not be read. Check the file permissions on this computer.')
  assert.equal(translate('Codex 기록은 일부만 확인했습니다. 함께 보기를 선택하면 나머지 기록도 확인합니다.'),'Only some Codex logs were checked. Select Show them to check the rest.')
  assert.equal(translate('이전 Anthias 대화 1개를 가져왔습니다'),'Brought in 1 earlier Anthias chat')
})

// Real Claude Code logs start with lines such as last-prompt that carry no cwd. The log folder is named after the
// working folder, so detection counts such a log by that name.
test('Claude Code 로그의 첫 줄에 폴더가 없어도 로그 폴더 이름으로 세션을 센다',async t=>{
  const {home,root,chats}=linker(t,{linkedChats:{}})
  const say=claude(root,'real-1')
  write(claudeFile(home,root,'real-1'),lines([{type:'last-prompt',lastPrompt:'x'},say.user('실제 형식 질문'),say.ai('답')]))
  write(claudeFile(home,join(home,'other'),'other-1'),lines([{type:'last-prompt',lastPrompt:'y'},claude(join(home,'other'),'other-1').user('다른 폴더')]))
  const found=await chats.detect(root)
  assert.equal(found.claude.count,1)
})

test('서버: 새 요청은 Orca에 열린 도구 대화만 참고하고 외부 요청에는 전달하지 않는다',unix,async t=>{
  const home=folder(t),root=join(home,'app'),sent=join(home,'prompt.txt')
  write(claudeFile(home,root,'open'),lines([claude(root,'open').user('열어 둔 탭의 질문'),claude(root,'open').ai('열린 탭의 답')]))
  write(claudeFile(home,root,'closed'),lines([claude(root,'closed').user('닫은 탭의 질문'),claude(root,'closed').ai('닫힌 탭의 답')]))
  write(join(home,'orca-list.json'),JSON.stringify({ok:true,result:{agents:[{orcaSessionId:'tab',kind:'terminal',agent:'claude',worktreeId:'repo::'+root}]}}))
  write(join(home,'orca-read.json'),JSON.stringify({ok:true,result:{entries:[{kind:'message',role:'user',text:'열어 둔 탭의 질문'}]}}))
  write(join(home,'bin/codex'),`#!/bin/sh
case "$1" in
  login) echo 'Logged in using ChatGPT';;
  exec) for last do :; done; printf '%s' "$last" > '${sent}'; echo '{"type":"item.completed","item":{"type":"agent_message","text":"확인"}}';;
  *) exit 1;;
esac
`)
  chmodSync(join(home,'bin/codex'),0o755)
  const {request}=await startServer(t,home,root),{id}=await request('/project',{action:'register',path:root}),view={view:id}
  const state=()=>request('/state',undefined,200,view)
  await request('/manage',{projectId:id,id,action:'linkedChats',linkedChats:{claude:true}},200,view)
  for(let i=0;i<500&&!(await state()).orcaTabs?.open.length;i++)await delay(50)
  const finished=async job=>{
    for(let i=0;i<500;i++){
      const found=(await state()).jobs.find(row=>row.id===job)
      if(!['실행 중','승인 대기','대기열'].includes(found.status))return found.contextInfo
      await delay(20)
    }
    assert.fail('작업 시간 초과')
  }
  const ask={mode:'Codex',session:'새 대화',prompt:'화면 색을 바꿔'}
  const info=await finished((await request('/jobs',ask,202,view)).id),prompt=readFileSync(sent,'utf8')
  assert.deepEqual(info.chats,['열어 둔 탭의 질문'])
  assert.match(prompt,/최근 답변 요지: 열린 탭의 답/)
  assert.doesNotMatch(prompt,/닫은 탭|닫힌 탭/)

  await request('/project',{action:'default',id},200)
  await request('/manage',{projectId:id,id,action:'policy',policy:{allowRemote:true}},200,view)
  await request('/grant',{action:'request'},200,view)
  const key=(await state()).grant.secret,remote=await request('/jobs',{...ask,otherChats:['열어 둔 탭의 질문']},202,{key})
  await request('/decision',{id:remote.id,action:'approve'},200,view)
  assert.equal((await finished(remote.id)).chats,undefined)
  assert.doesNotMatch(readFileSync(sent,'utf8'),/열린 탭/)
})
