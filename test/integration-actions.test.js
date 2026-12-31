import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Readable} from 'node:stream'
import http from 'node:http'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {branch,git,prepare} from '../server/projects/workspace.js'
import {runBridge} from '../bridge.mjs'

test('반영 관문과 최신 원본 옮기기',async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-integration-')))
  const root=join(home,'source')
  const write=(dir,name,content)=>fs.writeFileSync(join(dir,name),content)
  const read=(dir,name)=>fs.readFileSync(join(dir,name),'utf8')
  const g=(...args)=>git(root,args).trim()
  const head=()=>g('rev-parse','HEAD')
  const commitSource=message=>{g('add','-A');g('commit','-qm',message)}
  const serverUrl=pathToFileURL(resolve('server.js'))
  const cwd=process.cwd()
  const envKeys=['HOME','ANTHIAS_LOCAL_AUTH','ANTHIAS_CLI_CHECK','PATH']
  const previousEnv=envKeys.map(key=>[key,process.env[key]])
  t.after(()=>{
    process.chdir(cwd)
    for(const [key,value] of previousEnv){
      if(value===undefined)delete process.env[key]
      else process.env[key]=value
    }
    fs.rmSync(home,{recursive:true,force:true})
  })
  process.chdir(home)
  process.env.HOME=home
  process.env.ANTHIAS_LOCAL_AUTH='off'
  process.env.ANTHIAS_CLI_CHECK='off'
  if(process.platform!=='win32')process.env.PATH='/usr/bin:/bin'
  git(home,['init','-q','source'])
  for(const [key,value] of [['user.name','Test'],['user.email','test@localhost'],['commit.gpgsign','false']])g('config',key,value)
  for(const [name,value] of [['first.js',1],['second.js',0],['delete.js',7],['rename.js',6]])
    write(root,name,'export const value = '+value+'\n')
  write(root,'binary.dat',Buffer.from([0,255,254,1]))
  commitSource('base')
  const jobs=[]
  function task(edit,extra={}){
    const id=randomUUID()
    const job={id,dir:join(home,id),prompt:'Test',mode:'Review',status:'완료',validation:{ok:true},
      steps:[{role:'개발',name:'Codex',status:'완료'},{role:'검토',name:'Claude',status:'완료',text:'[충족] 내용 확인'}],...extra}
    prepare(job,root)
    edit(job.dir)
    jobs.push(job)
    return job
  }
  const change=(file,value)=>dir=>write(dir,file,'export const value = '+value+'\n')
  const first=task(change('first.js',2))
  const second=task(dir=>{
    change('second.js',2)(dir)
    write(dir,'new.js','export const added = true\n')
    fs.rmSync(join(dir,'delete.js'))
    fs.renameSync(join(dir,'rename.js'),join(dir,'renamed.js'))
    write(dir,'binary.dat',Buffer.from([0,128,129,2]))
  },{steps:[{role:'개발',status:'완료'},{role:'검토',status:'완료',text:'[충족] 내용 확인\n[미충족] 예외 처리'}]})
  const conflict=task(change('first.js',3))
  const empty=task(change('first.js',2))
  const failed=task(change('second.js',4),{status:'검증 실패',validation:{ok:false}})
  const history=task(change('first.js',3))
  // Saved before lane results were recorded: only the folders are known.
  const held=task(()=>{},{status:'통합 보류',note:'이전 버전에서 보류됨'})
  held.parts=[0,1].map(index=>{
    const dir=branch(held)
    change('first.js',index+20)(dir)
    return {index,title:'단계 '+(index+1),dir}
  })
  // An unrelated history omits even the original blob needed to merge first.js.
  g('checkout','--orphan','alternate')
  write(root,'first.js','export const value = 8\n')
  commitSource('unrelated')
  const unrelated=head()
  g('checkout','--detach',first.baseCommit)
  const late=task(change('second.js',5))

  process.chdir(root)
  const data=join(home,'.anthias',Buffer.from(root).toString('base64url'))
  fs.mkdirSync(data,{recursive:true})
  write(data,'jobs.json',JSON.stringify(jobs))
  let handle
  // Exercise the real request handler with an in-memory HTTP transport.
  const createServer=t.mock.method(http,'createServer',handler=>{
    handle??=handler
    const listener={once:()=>listener,listen:(port,host,ready)=>ready()}
    return listener
  })
  await import(serverUrl)
  createServer.mock.restore()
  const origin='http://127.0.0.1:4317'
  async function fetchImpl(url,options={}){
    const path=new URL(url).pathname
    const headers={host:'127.0.0.1:4317',...options.headers}
    const req=Object.assign(Readable.from(options.body?[options.body]:[]),{
      url:path,method:options.method||'GET',headers,socket:{remoteAddress:'127.0.0.1'}
    })
    let status=200
    return new Promise((resolve,reject)=>{
      Promise.resolve(handle(req,{setHeader(){},writeHead(code){status=code},end(body){resolve(new Response(body,{status}))}})).catch(reject)
    })
  }
  async function request(path,body,status=200){
    const response=await fetchImpl(origin+path,body&&{method:'POST',body:JSON.stringify(body),
      headers:{origin,'content-type':'application/json','x-anthias-project':'default'}})
    const result=await response.json()
    assert.equal(response.status,status,JSON.stringify(result))
    return result
  }
  const diff=job=>request('/diff/'+job.id)
  const control=(job,action,extra,status)=>request('/control',{id:job.id,action,...extra},status)
  const state=async job=>(await request('/state')).jobs.find(item=>item.id===job.id)

  const heldDiff=await diff(held)
  assert.equal(heldDiff.diff,'')
  assert.deepEqual(heldDiff.hold,{conflicts:[],lanes:held.parts.map(({index,title,dir})=>({lane:index+1,title,dir,files:['first.js']}))})
  assert.match((await request('/diff/'+held.id+'/lane/2')).diff,/^\+export const value = 21$/m)
  await request('/diff/'+held.id+'/lane/3',undefined,404)
  const failedHash=(await diff(failed)).hash
  for(const action of ['apply','commit'])assert.equal((await control(failed,action,{hash:failedHash,acceptUnmet:true},409)).error,'validation_failed')
  const old=await diff(second)
  assert.deepEqual(old.source,{clean:true,moved:false})
  assert.equal(old.sourceBranch,null)
  assert.equal(old.target,null)
  assert.deepEqual(old.files,[
    {path:'binary.dat',added:null,deleted:null},
    {path:'delete.js',added:0,deleted:1},
    {path:'new.js',added:1,deleted:0},
    {path:'renamed.js',added:0,deleted:0},
    {path:'second.js',added:1,deleted:1},
  ])
  const blocked=await control(second,'apply',{hash:old.hash},409)
  assert.equal(blocked.error,'unmet_verdict')
  assert.equal((await control(second,'apply',{hash:old.hash,acceptUnmet:'true'},409)).error,'unmet_verdict')
  let stderr=''
  assert.equal(await runBridge(['apply',second.id],{baseUrl:origin,fetchImpl,apiKey:'',worker:false,localKey:'',
    stderr:{write:line=>{stderr+=line}}}),1)
  assert.equal(stderr,blocked.reason+'\n')

  g('checkout','--detach',unrelated)
  const historyResult=await control(history,'port',{},409)
  assert.equal(historyResult.error,'history',JSON.stringify(historyResult))
  g('checkout','--detach',first.baseCommit)
  write(root,'.git/hooks/pre-commit','#!/bin/sh\nexit 1\n')
  fs.chmodSync(join(root,'.git/hooks/pre-commit'),0o700)
  const firstHash=(await diff(first)).hash
  const lock=join(root,'.git','HEAD.lock')
  write(root,'.git/HEAD.lock','')
  assert.equal((await control(first,'commit',{hash:firstHash,message:'one'},409)).error,'git_failed')
  fs.rmSync(lock)
  assert.equal(g('status','--porcelain'),'')
  assert.equal(head(),first.baseCommit)
  await control(first,'commit',{hash:firstHash,message:'one'})
  assert.equal((await state(first)).commit,head())
  await control(first,'undo',{},409)
  const firstCommit=head()
  assert.deepEqual((await diff(second)).source,{clean:true,moved:true})
  assert.equal((await control(second,'apply',{hash:old.hash,acceptUnmet:true},409)).error,'moved')
  assert.equal((await control(empty,'port',{},409)).error,'empty')

  const before=await state(conflict)
  const index=fs.readFileSync(join(conflict.dir,'.git/index'))
  const objects=fs.readdirSync(join(conflict.dir,'.git/objects'),{recursive:true}).sort()
  const problem=await control(conflict,'port',{},409)
  assert.equal(problem.error,'conflict')
  assert.deepEqual(problem.files,['first.js'])
  assert.equal(g('status','--porcelain'),'')
  assert.equal(head(),firstCommit)
  assert.equal(read(conflict.dir,'first.js'),'export const value = 3\n')
  assert.deepEqual(fs.readFileSync(join(conflict.dir,'.git/index')),index)
  assert.deepEqual(fs.readdirSync(join(conflict.dir,'.git/objects'),{recursive:true}).sort(),objects)
  assert.deepEqual(await state(conflict),before)

  await control(second,'port')
  const moved=await state(second)
  assert.notEqual(moved.dir,second.dir)
  assert.equal(moved.baseCommit,firstCommit)
  assert.deepEqual(moved.ports.map(({from,to,dir})=>({from,to,dir})),[{from:second.baseCommit,to:firstCommit,dir:second.dir}])
  assert.deepEqual(moved.quality.evidence.verdicts.map(v=>v.status),['미확인','미충족'])
  const fresh=await diff(second)
  assert.equal(fresh.diff,old.diff)
  assert.notEqual(fresh.hash,old.hash)
  assert.equal((await control(second,'apply',{hash:old.hash,acceptUnmet:true},409)).error,'changed')
  assert.equal((await control(second,'apply',{hash:fresh.hash},409)).error,'unmet_verdict')
  await control(second,'apply',{hash:fresh.hash,acceptUnmet:true})
  assert.equal(read(root,'first.js'),'export const value = 2\n')
  assert.equal(read(root,'second.js'),'export const value = 2\n')
  assert.equal(read(root,'new.js'),'export const added = true\n')
  assert(!fs.existsSync(join(root,'delete.js')))
  assert(!fs.existsSync(join(root,'rename.js')))
  assert.equal(read(root,'renamed.js'),'export const value = 6\n')
  assert.deepEqual(fs.readFileSync(join(root,'binary.dat')),Buffer.from([0,128,129,2]))
  await control(second,'undo')
  assert.equal(g('status','--porcelain'),'')
  await control(second,'apply',{hash:fresh.hash,acceptUnmet:true})
  write(root,'staged.js','export const staged = true\n')
  g('add','staged.js')
  const staged=g('diff','--cached','--binary')
  const requestCommit={hash:fresh.hash,message:'two',acceptUnmet:true}
  assert.equal((await diff(second)).appliedDirty,true)
  assert.equal((await control(second,'commit',requestCommit,409)).error,'dirty')
  assert.equal(g('diff','--cached','--binary'),staged)
  g('reset','-q','HEAD','--','staged.js')
  fs.rmSync(join(root,'staged.js'))
  const appliedStatus=g('status','--porcelain')
  write(root,'.git/HEAD.lock','')
  assert.equal((await control(second,'commit',requestCommit,409)).error,'git_failed')
  fs.rmSync(lock)
  assert.equal(g('status','--porcelain'),appliedStatus)
  assert.equal(g('diff','--cached','--binary'),'')
  await control(second,'commit',requestCommit)
  assert.equal(g('status','--porcelain'),'')
  assert.equal((await state(second)).commit,head())

  // Move HEAD again while verification yields to another request.
  g('checkout','--detach',firstCommit)
  const moving=control(late,'port')
  assert.equal((await control(late,'resume',{prompt:''},409)).error,'busy')
  write(root,'later.js','export const later = true\n')
  commitSource('later')
  await moving
  const lateDiff=await diff(late)
  assert.equal(lateDiff.source.moved,true)
  assert.equal((await control(late,'apply',{hash:lateDiff.hash},409)).error,'moved')
})

test('변경 비교에서 충돌을 안내하고 옮긴 변경의 미충족 항목을 다시 확인한다',async t=>{
  const {JSDOM}=await import('jsdom')
  const {window}=new JSDOM(fs.readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const job={id:'job',prompt:'요청'.repeat(40)+'\n두 번째 줄',status:'완료',mode:'Review',date:100,session:'기본',
    baseCommit:'old',validation:{ok:true},steps:[{status:'완료',role:'개발',name:'Codex',text:'개발 완료'}]}
  const state={jobs:[job],remote:false,available:['Codex'],order:['Codex'],quota:{},projectId:'p',
    project:'test',projects:[],providers:[],preferred:{},stats:{},slack:{}}
  const verdict={status:'미충족',item:'입력 처리',reason:'빈 값 확인 필요'}
  let attempts=0
  const sent=[]
  const fetch=async (url,options)=>{
    if(url==='/diff/job')return Response.json({hash:attempts<2?'old':'new',diff:'patch',target:{branch:'main'},
      source:{clean:true,moved:attempts<2},unmet:[verdict],quality:{evidence:{verdicts:[verdict]}}})
    if(url==='/jobs'){sent.push(JSON.parse(options.body));return Response.json({id:'resolve'})}
    if(url==='/control'){
      const body=JSON.parse(options.body)
      sent.push(body)
      if(body.action==='port'&&++attempts===1)
        return Response.json({error:'conflict',reason:'최신 원본에 옮기는 중 충돌했습니다.',files:['app.js']},{status:409})
      return Response.json({})
    }
    return Response.json(state)
  }
  const bindings={window,document:window.document,Option:window.Option,setInterval:()=>0,fetch,confirm:()=>true}
  const saved=Object.fromEntries(Object.keys(bindings).map(key=>[key,globalThis[key]]))
  Object.assign(globalThis,bindings)
  t.after(()=>{Object.assign(globalThis,saved);window.close()})
  await import('../public/app.js?integration-actions')
  await new Promise(resolve=>setImmediate(resolve))
  const el=selector=>document.querySelector(selector)
  const compare=[...document.querySelectorAll('#jobs button')].find(button=>button.textContent==='바뀐 코드 보기')
  await compare.onclick()
  assert.match(el('#reviewStatus').textContent,/원본의 커밋이 바뀌었습니다/)
  assert.equal(el('#commitMessage').value,'요청'.repeat(36))
  assert.equal(el('#publish').hidden,true)
  assert.equal(el('#port').hidden,false)
  await el('#port').onclick()
  assert.match(el('#reviewStatus').textContent,/충돌했습니다/)
  assert.equal(el('#resolveConflict').hidden,false)
  assert.equal(el('#reviewConflicts li').textContent,'app.js')
  await el('#resolveConflict').onclick()
  assert.equal(sent.at(-1).continueFrom,job.id)
  assert.equal(sent.at(-1).resolve,true)
  assert.equal(el('#review').open,false)
  await compare.onclick()
  assert.equal(el('#resolveConflict').hidden,true)
  await el('#port').onclick()
  assert.equal(el('#reviewConflicts').hidden,true)
  assert.equal(el('#port').hidden,true)
  assert.equal(el('#apply').disabled,true)
  assert.match(el('#reviewUnmet li').textContent,/빈 값 확인 필요/)
  el('#acceptUnmet').click()
  assert.equal(el('#apply').disabled,false)
  await el('#apply').onclick()
  assert.equal(sent.at(-1).hash,'new')
  assert.equal(sent.at(-1).acceptUnmet,true)
  assert.equal(el('#review').open,false)
})
