import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {changes,git,prepare} from '../server/projects/workspace.js'
import {AgentHealth,run} from '../server/jobs/runner.js'
import {workflow} from '../server/jobs/workflow.js'
import {fixUnmet,reReview} from '../server/review/review-fix.js'
import {MAX_SPEC_BYTES,REQUEST_FILES,argumentRoom,attachmentSection,requestFiles,requestText,reviewMaterial} from '../server/review/review-input.js'

function setup(t){
  const base=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'review-input-')))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:5}))
  const root=join(base,'root'),docs=join(base,'docs'),dir=join(base,'work')
  fs.mkdirSync(root);fs.mkdirSync(docs)
  git(root,['init','-q'])
  fs.writeFileSync(join(root,'app.js'),'export const x = 1\n')
  git(root,['add','.']);git(root,['-c','user.name=t','-c','user.email=t@t','commit','-qm','init'])
  const job={dir}
  prepare(job,root)
  const write=(name,text)=>{const path=join(docs,name);fs.mkdirSync(join(path,'..'),{recursive:true});fs.writeFileSync(path,text);return path}
  return {base,root,docs,dir,write,baseCommit:job.baseCommit,find:text=>requestFiles(text,{dir,root,home:join(base,'home')})}
}
const usage={input:10,output:5,usd:.001}
const folders=dir=>fs.readdirSync(dir).filter(name=>name.startsWith('anthias-review-'))

test('요청에 적힌 작업 폴더 밖 텍스트 파일을 조사·따옴표·공백·줄 번호가 붙어도 찾는다',t=>{
  const {write,find}=setup(t),spec=write('기획 문서/spec.md','요구사항 A\n'),plain=write('plan.md','요구사항 B\n')
  const one=(text,path)=>assert.deepEqual(find(text).files.map(f=>f.path),[path],text)
  for(const text of [plain,plain+'를 읽고 구현하세요',plain+'에 적힌 대로.','('+plain+') 참고','스펙:'+plain+', 그리고 테스트','`'+plain+'`대로','[스펙]('+plain+')을 보세요',plain+':12 참고'])one(text,plain)
  for(const text of ['"'+spec+'"를 구현',spec+'를 구현'])one(text,spec)
  if(process.platform!=='win32')one(spec.replaceAll(' ','\\ ')+' 구현',spec)
  assert.deepEqual(find(plain+' 와 '+spec+'\n다시 '+plain).files.map(f=>f.text),['요구사항 B\n','요구사항 A\n'])
})

test('없는 경로, 폴더, URL, 상대 경로와 작업 폴더 안 파일은 첨부하지 않는다',t=>{
  const {docs,dir,root,write,find}=setup(t)
  write('note.md','x')
  for(const text of [join(docs,'none.md'),docs,'https://example.com'+join(docs,'note.md'),'docs/note.md',join(dir,'app.js'),join(docs,'note.md.bak'),''])
    assert.deepEqual(find(text),{files:[],skipped:[]},text)
  // The work copy already has the same file; an uncommitted edit in the source is news to it.
  assert.deepEqual(find(join(root,'app.js')).files,[])
  fs.writeFileSync(join(root,'app.js'),'export const x = 9\n')
  assert.equal(find(join(root,'app.js')).files[0].text,'export const x = 9\n')
})

test('64 KB를 넘거나 텍스트가 아닌 파일은 이유만 남긴다',t=>{
  const {write,find}=setup(t)
  assert.equal(find(write('limit.md','a'.repeat(MAX_SPEC_BYTES))).files.length,1)
  for(const [path,reason] of [[write('big.md','a'.repeat(MAX_SPEC_BYTES+1)),/64 KB/],[write('image.md',Buffer.from([0x89,0,1])),/텍스트/],[write('empty.md',''),/빈/]]){
    const {files,skipped}=find(path)
    assert.equal(files.length,0)
    assert.match(skipped[0].reason,reason)
  }
})

test('비밀 정보로 보이는 파일은 링크로 가리켜도 내용을 읽지 않는다',t=>{
  const {base,docs,write,find}=setup(t)
  const paths=['.env','.env.local','id_rsa','server.pem','api-key.txt','credentials.json','auth.token','.ssh/notes.md','.aws/config','.config/gh/hosts.yml','.netrc'].map(name=>write(name,'SECRET-VALUE'))
  paths.push(write('pasted.md','-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET-VALUE'))
  for(const name of ['.ssh/readme.md','.anthias/project/access.md']){
    const path=join(base,'home',name)
    fs.mkdirSync(join(path,'..'),{recursive:true});fs.writeFileSync(path,'SECRET-VALUE');paths.push(path)
  }
  if(process.platform!=='win32'){
    fs.symlinkSync(join(docs,'.env'),join(docs,'spec.md'))
    paths.push(join(docs,'spec.md'))
  }
  for(const path of paths){
    const found=find(path+' 참고')
    assert.deepEqual(found.files,[],path)
    assert.equal(found.skipped.length,1,path)
    assert.doesNotMatch(attachmentSection(found),/SECRET-VALUE/)
  }
  // Plan documents of AI tools live in hidden folders.
  assert.equal(find(write('.claude/plans/plan.md','계획')).files.length,1)
})

test('원격 요청자의 글에서는 이 컴퓨터의 파일 경로를 찾지 않는다',()=>{
  const job={prompt:'P',parentPrompt:'OLD',directives:['D'],boardTasks:[{prompt:'B'}]}
  assert.equal(requestText(job),'OLD\nP\nB\nD')
  assert.equal(requestText({...job,remote:true}),'')
  assert.equal(requestText({...job,remote:true,directRequest:true}),'OLD\nP\nB\nD')
  assert.equal(requestText({...job,parentRemote:true}),'P\nB\nD')
  assert.equal(requestText({...job,chat:true}),'')
})

test('첨부 구역은 내용을 표시하고 한도를 넘을 때만 잘라 알린다',()=>{
  assert.equal(attachmentSection({files:[],skipped:[]}),'')
  const section=attachmentSection({files:[{path:'/a/spec.md',text:'요구사항'}],skipped:[{path:'/a/.env',reason:'비밀'}]})
  assert.match(section,/^\[요청 첨부 자료 · Request attachment\]/)
  assert.match(section,/--- 파일 시작: \/a\/spec\.md ---\n요구사항\n--- 파일 끝/)
  assert.match(section,/- \/a\/\.env · 비밀/)
  assert.doesNotMatch(section,/생략/)
  const files=[{path:'/a/long.md',text:'가'.repeat(60000)},{path:'/a/short.md',text:'짧은 요구사항'}]
  for(const platform of ['win32','linux','darwin']){
    const cut=attachmentSection({files},platform),room=argumentRoom(platform)
    assert((room.chars?cut.length:Buffer.byteLength(cut))<(room.chars||room.bytes)*.7,platform)
    assert.match(cut,/이 파일의 나머지 \d+자 생략/)
    assert.match(cut,/짧은 요구사항/)
  }
})

test('짧은 변경은 그대로 넘기고 긴 변경은 전체를 Git이 무시하는 파일로 넘긴다',t=>{
  const {dir,baseCommit}=setup(t),job={dir,baseCommit,prompt:'수정'}
  assert.equal(reviewMaterial(job).text,'')
  fs.writeFileSync(join(dir,'app.js'),'export const x = 2\n')
  const short=reviewMaterial(job)
  assert.match(short.text,/\+export const x = 2/)
  assert.equal(short.file,undefined)
  fs.writeFileSync(join(dir,'big.js'),'// 긴 줄입니다\n'.repeat(9000)+'export const LAST = 1\n')
  const before=changes(job),long=reviewMaterial(job)
  const full=fs.readFileSync(long.file,'utf8')
  assert(full.includes(before.diff.slice(before.diff.indexOf('+// 긴 줄'))))
  assert.match(full,/# 변경 파일 2개\nM app\.js\nA big\.js/)
  assert.match(full,/\+export const LAST = 1/)
  assert.doesNotMatch(full,/생략/)
  assert(long.text.length<1500)
  assert.match(long.text,/anthias-review-[^/\\]+\/review\.md/)
  assert.match(long.text,/M app\.js\nA big\.js/)
  // The file must never become part of the result.
  assert.equal(changes(job).hash,before.hash)
  assert.equal(git(dir,['status','--porcelain','--','anthias-review-*']),'')
  long.dispose()
  assert.deepEqual(folders(dir),[])
  // A long attachment leaves less room, so the same change moves to a file on Linux.
  fs.writeFileSync(join(dir,'big.js'),'// filler\n'.repeat(4000))
  const inline=reviewMaterial(job,{platform:'linux',limit:60000})
  const moved=reviewMaterial({...job,[REQUEST_FILES]:'a'.repeat(60000)},{platform:'linux',limit:60000})
  assert.equal(inline.file,undefined)
  assert(moved.file)
  moved.dispose()
})

test('검토 파일을 쓸 수 없으면 잘린 변경과 직접 열어 보라는 안내를 준다',{skip:process.platform==='win32'||process.getuid?.()===0},t=>{
  const {dir,baseCommit}=setup(t)
  fs.writeFileSync(join(dir,'big.js'),'// filler\n'.repeat(9000))
  fs.chmodSync(dir,0o500)
  try{
    const material=reviewMaterial({dir,baseCommit,prompt:'수정'})
    assert.equal(material.truncated,true)
    assert.match(material.text,/직접 열어 확인하세요/)
  }finally{fs.chmodSync(dir,0o700)}
})

test('개발·검토·수정·재검토가 같은 첨부를 받고, 검토자는 호출 중에만 전체 변경 파일을 읽는다',async t=>{
  const {dir,baseCommit}=setup(t),calls=[]
  const section=attachmentSection({files:[{path:'/outside/spec.md',text:'SPEC-LINE'}]})
  const job={dir,baseCommit,mode:'Review',prompt:'구현하세요',steps:[],[REQUEST_FILES]:section}
  assert.doesNotMatch(JSON.stringify(job),/SPEC-LINE/)
  const call=async(name,prompt,cwd,selection,options)=>{
    const [folder]=folders(cwd)
    calls.push({name,prompt,chat:options.chat,full:folder&&fs.readFileSync(join(cwd,folder,'review.md'),'utf8')})
    if(!options.chat)fs.writeFileSync(join(cwd,'big.js'),'// filler '+calls.length+'\n// filler\n'.repeat(9000)+'export const LAST = 1\n')
    return {ok:true,text:options.chat?'[미충족] 기능 누락':'개발함',usage}
  }
  const health=new AgentHealth(),shared={call,health,save(){},signal:undefined}
  assert.equal(await run(job,()=>{},['Codex','Claude'],call,health),'완료')
  await fixUnmet({...shared,job,review:job.steps[1],judged:[{status:'미충족',reason:'기능 누락'}],limit:1,
    fixable:rows=>rows.filter(v=>v.status==='미충족'),assign:()=>({name:'Codex'}),over:()=>false,
    recheck:(reviewer,prior)=>reReview({...shared,job,reviewer,prior,brief:''})})
  assert.equal(calls.length,4)
  for(const {prompt} of calls)assert.equal(prompt.split('SPEC-LINE').length,2)
  for(const {prompt,full} of [calls[1],calls[3]]){
    assert.match(full,/\+export const LAST = 1/)
    assert(prompt.indexOf('SPEC-LINE')<prompt.indexOf('[현재 변경]'))
    assert.match(prompt,/저장소 복사본에서 실행 중/)
    assert.match(prompt,/생략을 이유로 \[미확인\]이라고 쓰지 마세요/)
    assert.doesNotMatch(prompt,/자 생략\]|도구나 명령을 실행하지 마세요/)
  }
  assert.deepEqual(folders(dir),[])
  // A call that throws must not leave the file behind either.
  await assert.rejects(reReview({...shared,job,reviewer:'Claude',prior:[],brief:'',call:async()=>{throw Error('x')}}))
  assert.deepEqual(folders(dir),[])
})

test('나눈 작업의 계획·레인 개발·레인 검토·통합 검토도 첨부와 전체 변경을 받는다',async t=>{
  const {dir,baseCommit}=setup(t),calls=[]
  const job={dir,baseCommit,mode:'Parallel',crossReview:true,depth:'standard',prompt:'두 기능 구현',steps:[],
    [REQUEST_FILES]:attachmentSection({files:[{path:'/outside/spec.md',text:'SPEC-LINE'}]})}
  const call=async(name,prompt,cwd,selection,options)=>{
    const plan=prompt.includes('작업 DAG'),[folder]=folders(cwd)
    calls.push({kind:plan?'plan':!options.chat?'dev':prompt.includes('[갈래 요청]')?'lane':'merged',prompt,full:folder&&fs.readFileSync(join(cwd,folder,'review.md'),'utf8')})
    if(plan)return {ok:true,usage,text:JSON.stringify([{title:'A',prompt:'one.js 작성',dependsOn:[]},{title:'B',prompt:'two.js 작성',dependsOn:[]}])}
    if(!options.chat)fs.writeFileSync(join(cwd,prompt.includes('one.js 작성')?'one.js':'two.js'),'// filler\n'.repeat(9000)+'export const LAST = 1\n')
    return {ok:true,usage,text:options.chat?'[충족] 구현됨':'개발함'}
  }
  assert.equal(await workflow(job,()=>{},['Codex','Claude','Grok'],new AgentHealth(),undefined,'',call),'완료')
  assert.deepEqual(calls.map(c=>c.kind).sort(),['dev','dev','lane','lane','merged','plan'])
  for(const {kind,prompt,full} of calls){
    assert.equal(prompt.split('SPEC-LINE').length,2,kind)
    if(['lane','merged'].includes(kind))assert.match(full,/\+export const LAST = 1/)
  }
  assert.doesNotMatch(changes(job).diff,/anthias-review/)
  for(const folder of [dir,...job.parts.map(p=>p.dir)])assert.deepEqual(folders(folder),[])
})
