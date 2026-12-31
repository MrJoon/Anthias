import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {commandNames} from '../providers/claude.js'
import {commandAgent,localCommand,menuItems,typedCommand} from '../public/commands.js'
import {createCommands,frontmatterDescription} from '../server/projects/commands.js'
import {outputReader} from '../server/ai/usage.js'
import {run} from '../server/jobs/runner.js'

const INIT={type:'system',subtype:'init',
  slash_commands:['dataviz','code-review','anthropic-skills:pdf','compact','clear','model','config','usage','context','effort','fast','init','mcp','rename','doctor','__internal','custom-terminal'],
  skills:['dataviz','anthropic-skills:pdf','deep-research'],terminal_slash_commands:['doctor','color','focus','reload-plugins','custom-terminal']}

test('Claude의 init 이벤트에서 스킬과 명령을 읽고 터미널용과 대화형 명령은 뺀다',()=>{
  assert.deepEqual(commandNames(INIT),['dataviz','anthropic-skills:pdf','deep-research','code-review'])
  assert.deepEqual(commandNames({slash_commands:'x',skills:[1,null,'ok']}),['ok'])
  const seen=[]
  const reader=outputReader('Claude','',()=>{},true,undefined,names=>seen.push(names))
  reader.push(JSON.stringify(INIT)+'\n'+JSON.stringify({type:'result',subtype:'success',result:'끝'})+'\n')
  assert.equal(reader.finish().text,'끝')
  assert.deepEqual(seen,[commandNames(INIT)])
})

function fixture(t){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-commands-'))),root=join(home,'app')
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  fs.mkdirSync(root)
  const write=(path,text='')=>{
    fs.mkdirSync(dirname(join(home,path)),{recursive:true})
    fs.writeFileSync(join(home,path),text)
  }
  const skill=(description,extra='')=>`---\nname: other\n${extra}description: ${description}\n---\n본문은 읽지 않습니다`
  let time=1
  const items=[{id:'p',root}]
  const make=(options={})=>createCommands({path:join(home,'commands.json'),projects:()=>items,home,env:{},now:()=>time,tracked:()=>new Set(['.claude','.agents','.codex']),...options})
  return {home,root,write,skill,items,make,later:()=>{time+=60000}}
}
const names=rows=>rows.map(row=>row.name)

test('스킬과 명령 폴더에서는 이름과 설명만 읽고 다른 파일은 열지 않는다',t=>{
  const s=fixture(t),opened=[]
  s.write('.claude/skills/chart/SKILL.md',s.skill('차트를 그립니다','allowed-tools: Bash\n'))
  s.write('.claude/skills/chart/secret.md','열면 안 됨')
  s.write('.claude/skills/no-file/README.md','x')
  s.write('.claude/skills/bad name/SKILL.md',s.skill('이름 오류'))
  s.write('.claude/skills/model/SKILL.md',s.skill('대화형 명령과 같은 이름'))
  s.write('.claude/commands/ship.md','설명 없는 명령')
  s.write('.claude/commands/notes.txt','x')
  s.write('.claude/settings.json','{"key":"비밀"}')
  s.write('.claude/.credentials.json','{"token":"비밀"}')
  s.write('extra/skills/configured/SKILL.md',s.skill('"따옴표 \\"설명\\""'))
  s.write('.codex/skills/tidy/SKILL.md',s.skill('>-\n  여러 줄\n  설명'))
  s.write('.codex/auth.json','비밀')
  s.write('app/.claude/skills/local/SKILL.md',s.skill("'it''s'"))
  s.write('app/.agents/skills/shared/SKILL.md',s.skill('공유'))
  s.write('app/.codex/skills/own/SKILL.md',s.skill('x'.repeat(300)))
  const open=fs.openSync
  t.mock.method(fs,'openSync',(path,...rest)=>{opened.push(String(path));return open(path,...rest)})
  const lists=s.make({env:{CLAUDE_CONFIG_DIR:join(s.home,'extra')}}).get('p')
  assert.deepEqual(lists.Claude,[{name:'chart',description:'차트를 그립니다'},{name:'configured',description:'따옴표 "설명"'},{name:'local',description:"it's"},{name:'ship'}])
  assert.deepEqual(names(lists.Codex),['own','shared','tidy'])
  assert.equal(lists.Codex[0].description.length,120)
  assert.equal(lists.Codex[2].description,'여러 줄 설명')
  assert(opened.length&&opened.every(path=>/\/(SKILL|ship)\.md$/.test(path)),opened.join())
})

test('링크가 다른 파일이나 프로젝트 밖을 가리키면 따라가지 않는다',{skip:process.platform==='win32'},t=>{
  const s=fixture(t)
  s.write('.claude/.credentials.json','---\ndescription: 비밀\n---')
  s.write('outside/SKILL.md',s.skill('밖'))
  s.write('.claude/skills/key/x','')
  fs.symlinkSync(join(s.home,'.claude/.credentials.json'),join(s.home,'.claude/skills/key/SKILL.md'))
  // A skill folder shared by link is common in the home folder, but a project may not reach out of itself.
  fs.symlinkSync(join(s.home,'outside'),join(s.home,'.claude/skills/linked'))
  s.write('app/.claude/skills/fine/SKILL.md',s.skill('안'))
  fs.symlinkSync(join(s.home,'outside'),join(s.root,'.claude/skills/escape'))
  assert.deepEqual(names(s.make().get('p').Claude),['fine','linked'])
})

test('프로젝트 스킬은 작업 복사본에 들어가는 커밋된 것만 보인다',t=>{
  const s=fixture(t),git=(...args)=>execFileSync('git',['-C',s.root,'-c','user.name=T','-c','user.email=t@localhost','-c','commit.gpgsign=false',...args])
  s.write('app/.claude/skills/kept/SKILL.md',s.skill('커밋함'))
  git('init','-q');git('add','-A');git('commit','-qm','x')
  s.write('app/.claude/skills/draft/SKILL.md',s.skill('커밋 안 함'))
  assert.deepEqual(names(s.make({tracked:undefined}).get('p').Claude),['kept'])
})

test('실행이 알린 목록은 프로젝트별로 이름과 설명만 저장하고, 잘못된 이름과 빈 목록은 무시한다',t=>{
  const s=fixture(t),commands=s.make(),file=join(s.home,'commands.json')
  s.items.push({id:'q',root:s.home})
  s.write('.claude/skills/chart/SKILL.md',s.skill('차트 '+homedir()+'/a'))
  commands.record('p',['chart','anthropic-skills:pdf','나쁜 이름','../x','-x','a'.repeat(82),'clear',7])
  assert.deepEqual(names(commands.get('p').Claude),['anthropic-skills:pdf','chart'])
  assert.deepEqual(names(commands.get('q').Claude),['chart'])
  const saved=fs.readFileSync(file,'utf8')
  assert.deepEqual(JSON.parse(saved),{projects:{p:{Claude:[{name:'chart',description:'차트 ~/a'},{name:'anthropic-skills:pdf'}]}}})
  if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o600)
  commands.record('p',[])
  commands.record('gone',['x'])
  assert.equal(fs.readFileSync(file,'utf8'),saved)
  assert.deepEqual(names(s.make().get('p').Claude),['anthropic-skills:pdf','chart'])
  // A new skill shows up before the next run, and a removed project leaves nothing behind.
  s.write('.claude/skills/added/SKILL.md',s.skill('새 스킬'))
  s.later()
  assert.deepEqual(names(commands.get('p').Claude),['added','anthropic-skills:pdf','chart'])
  s.items.shift()
  commands.record('q',['only'])
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file)).projects),['q'])
  fs.writeFileSync(file,'깨진 파일')
  assert.deepEqual(names(s.make().get('q').Claude),['added','chart'])
})

test('설명은 문서 머리의 description에서만 읽는다',()=>{
  for(const [head,text] of [['description: x',''],['---\nname: a\n---\ndescription: 본문',''],['---\ndescription: |\n  한\n  둘\nname: a\n---','한 둘'],['---\r\ndescription: 끝이 없음','끝이 없음'],['','']])
    assert.equal(frontmatterDescription(head),text)
})

test('글의 첫 단어로 명령과 담당 AI를 찾고 경로는 명령으로 보지 않는다',()=>{
  const lists={Claude:[{name:'dataviz'}],Codex:[{name:'tidy'}]}
  for(const [text,mode,agent] of [['/dataviz 차트','Auto','Claude'],['  /dataviz','Auto','Claude'],['$tidy','Auto','Codex'],['/tidy','Auto'],['/data 차트','Auto'],
    ['/src/app.js 고쳐','Auto'],['그 /dataviz','Auto'],['/api 고쳐','Auto'],['/api 고쳐','Grok','Grok'],['/src/app.js 고쳐','Grok'],['/토의 주제','Grok'],['$tidy','Grok','Codex']])
    assert.equal(commandAgent(text,lists,mode),agent,text+' '+mode)
  assert.equal(typedCommand(undefined),null)
  assert.deepEqual(['/model','/model opus','/clear ','/clear 뒤','/model 화면을 고쳐 줘','/modelx','model'].map(localCommand),['model','model','clear','','','',''])
})

test('메뉴는 고른 AI의 명령만 이름으로 거르고 $에서는 Codex만 보인다',()=>{
  const lists={Claude:[{name:'code-review'},{name:'review'},{name:'preview'}],Codex:[{name:'review'}]},all=['Claude','Codex']
  const texts=(head,agents=all)=>menuItems(head,lists,agents).map(item=>item.text)
  assert.deepEqual(texts('/rev'),['/review','$review','/code-review','/preview'])
  assert.deepEqual(texts('$'),['$review'])
  assert.deepEqual(texts('/',['Codex']),['/model','/clear','$review'])
  assert.deepEqual(texts('/',['Grok']),['/model','/clear'])
  for(const head of ['','글 /rev','/review ','/토의','/src/a'])assert.deepEqual(texts(head),[],head)
})

async function prompts(job,{pool=[job.mode],context='\n세션 기억\n',results=[]}={}){
  const calls=[]
  await run({steps:[],dir:'copy',...job},()=>{},pool,async(name,prompt,dir,selection,options)=>{
    calls.push({name,prompt,options})
    return {ok:true,text:'결과',...results.shift()}
  },undefined,{context})
  return calls
}
test('명령은 고치지 않은 채 프롬프트 맨 앞에 오고 규칙과 맥락은 그 뒤에 붙는다',async()=>{
  for(const [name,prompt] of [['Claude','/code-review high 로그인  화면'],['Codex','$tidy src'],['Grok','/x 값']]){
    const [{prompt:sent}]=await prompts({mode:name,command:name,prompt})
    assert(sent.startsWith(prompt+'\n\n'),sent.slice(0,60))
    assert(sent.indexOf('현재 작업')>prompt.length||sent.indexOf('이 작업 폴더')>prompt.length)
    assert.match(sent,/세션 기억/)
    assert.equal(sent.split(prompt).length,2)
  }
  // The CLI has to see where a bare name ends.
  assert((await prompts({mode:'Claude',command:'Claude',prompt:'/dataviz'}))[0].prompt.startsWith('/dataviz \n\n'))
  // What reads like a question is still a command to run.
  assert.equal((await prompts({mode:'Claude',command:'Claude',prompt:'/chart 설명해 줘'}))[0].options.explain,false)
  // Only a recognised command goes first.
  assert((await prompts({mode:'Claude',prompt:'/api 고쳐 줘'}))[0].prompt.endsWith('\n요청\n/api 고쳐 줘'))
})
test('대화에서도 명령이 맨 앞에 오고 읽기만 허용한다. 검토하는 AI에는 일반 글로 간다',async()=>{
  const [chat]=await prompts({mode:'Claude',command:'Claude',chat:true,prompt:'/dataviz 차트'})
  assert(chat.prompt.startsWith('/dataviz 차트\n\n'))
  assert.match(chat.prompt,/파일은 읽기만/)
  assert.equal(chat.options.chat,true)
  const [edit,review]=await prompts({mode:'Review',command:'Claude',prompt:'/dataviz 차트'},{pool:['Claude','Codex']})
  assert(edit.prompt.startsWith('/dataviz 차트\n\n'))
  assert.equal(review.name,'Codex')
  assert(!review.prompt.startsWith('/'))
})
