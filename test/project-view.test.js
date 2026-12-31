import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {Readable} from 'node:stream'
import {pathToFileURL} from 'node:url'
import {runBridge} from '../bridge.mjs'
import {git} from '../server/projects/workspace.js'

test('프로젝트 보기, 소유자 대화, 대기열과 브리지 작업이 프로젝트별로 유지된다',{timeout:20000},async t=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-view-')))
  const cwd=process.cwd()
  const env=['HOME','USERPROFILE','PATH','ANTHIAS_LOCAL_AUTH','ANTHIAS_CLI_CHECK'].map(name=>[name,process.env[name]])
  t.after(()=>{
    process.chdir(cwd)
    for(const [name,value] of env){
      if(value===undefined)delete process.env[name]
      else process.env[name]=value
    }
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
  })
  const roots=['first','second'].map(name=>{
    const root=join(home,name)
    git(home,['init','-q',name])
    fs.mkdirSync(join(root,'nested'))
    fs.writeFileSync(join(root,'nested','app.js'),`export const project = "${name}"\n`)
    git(root,['add','.'])
    git(root,['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','fixture'])
    return root
  })
  const [first,second]=roots
  const alias=join(home,'linked')
  fs.symlinkSync(second,alias,'junction')
  const base=join(home,'.anthias',Buffer.from(first).toString('base64url'))
  fs.mkdirSync(base,{recursive:true})
  fs.writeFileSync(join(home,'.anthias','preferences.json'),JSON.stringify({design:'claude',routing:{crossReview:false}}))
  fs.writeFileSync(join(base,'design-board.json'),JSON.stringify(['default','second'].map(project=>[
    project,[{id:'design-'+project,name:'claude',reference:'Design '+project,device:'DESKTOP'}],
  ])))
  fs.writeFileSync(join(base,'projects.json'),JSON.stringify({selected:'default',items:[
    {id:'default',name:'First',root:first},{id:'second',name:'Second',root:second},
  ]}))
  fs.writeFileSync(join(home,'codex'),`#!/bin/sh
if [ "$1" = login ]; then echo 'Logged in using ChatGPT'; exit 0; fi
if [ "$1" = --version ]; then echo 'codex-cli 0.135.0'; exit 0; fi
[ "$1" = exec ] || exit 1
sleep 0.2
printf '%s\n' '// added by test' >> nested/app.js
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"Fixture completed"}}'
`,{mode:0o700})
  process.chdir(first)
  Object.assign(process.env,{HOME:home,USERPROFILE:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off'})
  const handlers=[]
  const listener=t.mock.method(http,'createServer',handle=>{
    handlers.push(handle)
    return {once(){return this},listen(port,host,ready){ready()}}
  })
  await import(pathToFileURL(resolve(cwd,'server.js')))
  listener.mock.restore()

  const local='http://127.0.0.1:4317'
  const external='https://anthias.example'
  async function fetchImpl(url,options={}){
    const {origin,host,pathname,search}=new URL(url)
    const req=Object.assign(Readable.from(options.body?[options.body]:[]),{
      url:pathname+search,method:options.method||'GET',headers:{host,...options.headers}}
    )
    return respond(origin,req)
  }
  function respond(origin,req){
    let status=200
    return new Promise((finish,reject)=>{
      const res={setHeader(){},writeHead(code){status=code},end(body){finish(new Response(body,{status}))}}
      Promise.resolve(handlers[Number(origin===external)](req,res)).catch(reject)
    })
  }
  function requestHeaders(origin,view,secret,project=view){
    return {origin,'content-type':'application/json',...(view?{'x-anthias-view':view}:{}),
      ...(project?{'x-anthias-project':project}:{}),...(secret?{authorization:'Bearer '+secret}:{})}
  }
  async function request(path,{body,view,origin=local,secret,project,status=200}={}){
    const res=await fetchImpl(origin+path,{method:body?'POST':'GET',body:body&&JSON.stringify(body),headers:requestHeaders(origin,view,secret,project)})
    const data=await res.json()
    assert.equal(res.status,status,JSON.stringify(data))
    return data
  }
  const state=(options)=>request('/state',options)
  const post=(path,body,options)=>request(path,{...options,body})
  const owner=(await post('/devices',{action:'issue',role:'owner',name:'Phone',days:1,pin:'test-pin-1',projectId:'default'},{status:201})).secret
  const phone={origin:external,secret:owner,view:'second'}
  const member=(await post('/devices',{action:'issue',role:'member',name:'Member',days:1,projectId:'default'},{status:201})).secret
  await post('/grant',{action:'request'})
  const {key,grant}=await state()
  assert.equal((await state(phone)).remote,false)
  assert.equal((await state(phone)).projectId,'second')
  assert.equal((await state({view:'second'})).defaultProjectId,'default')
  assert.equal((await state()).projectId,'default')
  assert.deepEqual(await state({view:'gone',status:409}),{error:'project'})
  for(const secret of [key,grant.secret,member]){
    const seen=await state({origin:external,secret,view:'second'})
    assert.equal(seen.projectId,'default')
    assert.equal(seen.remote,true)
    assert.equal(seen.projects,undefined)
  }

  const session='공유 대화'
  const memory='/sessions/memory?session='+encodeURIComponent(session)
  const sameThread={action:'save',session}
  const stream=new Readable({read(){}})
  Object.assign(stream,{method:'POST',url:'/sessions/memory',headers:{host:'127.0.0.1:4317',...requestHeaders(local,'default')}})
  let reading
  const bodyReading=new Promise(resolve=>{reading=resolve})
  stream._read=()=>reading()
  const slow=respond(local,stream)
  stream.push(JSON.stringify({...sameThread,goal:'PC'}).slice(0,-1))
  await bodyReading
  await post('/sessions/memory',{...sameThread,goal:'Phone'},phone)
  stream.push('}')
  stream.push(null)
  assert.equal((await slow).status,200)
  assert.equal((await request(memory,{view:'default'})).entry.goal,'PC')
  assert.equal((await request(memory,{view:'second'})).entry.goal,'Phone')
  assert.equal((await request(memory,phone)).entry.goal,'Phone')
  await post('/sessions/memory',{...sameThread,goal:'Mismatch'},{...phone,project:'default',status:409})

  const inFirst={view:'default'}
  const inSecond={view:'second'}
  const listDesign=(projectId,options)=>post('/design',{action:'list',name:'claude',projectId},options)
  const [firstDesign,secondDesign]=await Promise.all([listDesign('default',inFirst),listDesign('second',phone)])
  assert.deepEqual(firstDesign.rows.map(d=>d.id),['design-default'])
  assert.deepEqual(secondDesign.rows.map(d=>d.id),['design-second'])
  const stage=(projectId,text,options)=>post('/upload',{projectId,staged:true,name:'same.txt',data:Buffer.from(text).toString('base64')},{...options,status:201})
  const [firstAttachment,secondAttachment]=await Promise.all([stage('default','PC content',inFirst),stage('second','Phone content',phone)])
  const task={prompt:'app.js를 수정해 줘',session,mode:'Auto'}
  await post('/jobs',{...task,designId:'design-default'},{...phone,status:409})
  await post('/jobs',{...task,attachments:[firstAttachment.id]},{...phone,status:400})
  const [firstJob,secondJob]=await Promise.all([
    post('/jobs',{...task,attachments:[firstAttachment.id],designId:'design-default'},{...inFirst,status:202}),
    post('/jobs',{...task,attachments:[secondAttachment.id],designId:'design-second',queue:true},{...phone,status:202}),
  ])
  assert.equal(secondJob.status,'대기열')
  const states=await Promise.all([state(inFirst),state(phone)])
  assert.deepEqual(states.map(s=>s.jobs.map(j=>[j.projectId,j.remote])),[[['default',false]],[['second',false]]])

  async function bridge(args,options={}){
    let out='',err=''
    const code=await runBridge(args,{baseUrl:local,fetchImpl,apiKey:'',localKey:'',cwd:first,worker:false,pollMs:10,
      stdout:{write:value=>{out+=value}},stderr:{write:value=>{err+=value}},...options})
    return {code,out,err}
  }
  async function jsonBridge(args,options){
    const {code,out,err}=await bridge([...args,'--json'],options)
    assert.equal(code,0,err)
    return JSON.parse(out)
  }
  for(const [id,root,text] of [[firstJob.id,first,'PC content'],[secondJob.id,second,'Phone content']]){
    assert.equal((await jsonBridge(['wait',id,'--timeout','5'])).id,id)
    const {jobs}=await state({view:root===first?'default':'second'})
    assert.equal(fs.readFileSync(join(jobs[0].dir,'anthias-uploads','same.txt'),'utf8'),text)
  }

  await request('/diff/'+secondJob.id,{...inFirst,status:409})
  await post('/control',{action:'apply',id:secondJob.id},{...inFirst,status:404})
  await request('/jobs/project/'+secondJob.id,{origin:external,secret:key,view:'second',status:403})
  const completed=await jsonBridge(['status',secondJob.id])
  assert.equal(completed.projectId,'second')
  assert.deepEqual(completed.steps,[{name:'Codex',role:'개발',status:'완료'}])
  assert.equal(completed.unmet,0)
  assert.match((await jsonBridge(['diff',secondJob.id])).diff,/project = "second"/)
  assert.equal((await state()).projectSummary.find(row=>row.id==='second').attention,1)
  const nested=join(alias,'nested')
  assert.equal((await jsonBridge(['pull','--session',session],{cwd:nested})).projectId,'second')
  assert.equal((await jsonBridge(['pull','--project','Second'])).projectId,'second')
  assert.equal((await jsonBridge(['pull','--project',alias])).projectId,'second')
  assert.equal((await jsonBridge(['pull','--project','second'])).projectId,'second')
  assert.equal((await jsonBridge(['pull'],{baseUrl:external,apiKey:owner,cwd:second})).projectId,'default')
  assert.equal((await jsonBridge(['pull','--project','Second'],{baseUrl:external,apiKey:owner})).projectId,'second')
  const fallback=await bridge(['pull','--json'],{cwd:home})
  assert.equal(JSON.parse(fallback.out).projectId,'default')
  assert.match(fallback.err,/^[^\n]*기본 프로젝트[^\n]*\n$/)
  const sessions=await jsonBridge(['sessions'],{cwd:nested})
  assert.deepEqual(sessions.find(s=>s.session===session),{session,status:'반영 대기',states:['반영 대기'],recentId:secondJob.id})

  const firstContinuation=await jsonBridge(['ask','--continue','--session',session,'추가 수정'],{cwd:nested})
  assert.equal((await state(phone)).jobs.find(j=>j.id===firstContinuation.id).parentId,secondJob.id)
  let accepted=false
  const interrupted=await bridge(['ask','--continue',firstContinuation.id,'--session',session,'다시 수정'],{
    cwd:nested,fetchImpl:async (url,options)=>{
      if(accepted&&url.endsWith('/state'))throw Error('중단 모의')
      const response=await fetchImpl(url,options)
      if(url.endsWith('/jobs')&&response.status===202)accepted=true
      return response
    },
  })
  assert.equal(interrupted.code,1)
  assert.equal(interrupted.out,'')
  const interruptedId=/작업 ID: ([a-f0-9-]{36})/.exec(interrupted.err)?.[1]
  assert.ok(interruptedId,interrupted.err)
  assert.equal((await jsonBridge(['wait',interruptedId,'--timeout','5'])).id,interruptedId)
  assert.equal((await state(phone)).jobs.find(j=>j.id===interruptedId).parentId,firstContinuation.id)
  assert.equal((await bridge(['apply',interruptedId])).code,0)
  assert.match(fs.readFileSync(join(second,'nested','app.js'),'utf8'),/test\n\/\/ added by test\n\/\/ added by test/)
  assert.doesNotMatch(fs.readFileSync(join(first,'nested','app.js'),'utf8'),/added by test/)

  assert.equal((await state({origin:external,secret:grant.secret,view:'second'})).projectId,'default')
  const total=async field=>Object.values((await state()).stats).reduce((sum,group)=>sum+(group.Codex?.[field]||0),0)
  const measure=async()=>({pass:await total('pass'),signal:await total('signal'),n:await total('n')})
  const saved=id=>JSON.parse(fs.readFileSync(join(base,'jobs.json'),'utf8')).find(job=>job.id===id)
  const gradePath='/jobs/'+secondJob.id+'/grade'
  const ungraded=await measure()
  // The task belongs to the second project, while the command runs in the first one's folder.
  const failing=await jsonBridge(['grade',secondJob.id,'--result','fail','--note',' 숨은 테스트 실패 '])
  assert.equal(failing.id,secondJob.id)
  const {at,...recorded}=saved(secondJob.id).grade
  assert.deepEqual(recorded,{result:'fail',source:'bridge',note:'숨은 테스트 실패'})
  assert(at>0)
  const failedStats=await measure()
  assert(failedStats.pass<ungraded.pass&&failedStats.signal<ungraded.signal&&failedStats.n===ungraded.n)
  assert.doesNotMatch(JSON.stringify((await state()).stats),/숨은 테스트/)
  const passing=await bridge(['grade',secondJob.id,'--result','pass'],{cwd:home})
  assert.equal(passing.code,0,passing.err)
  assert.match(passing.out,/통과/)
  const passedStats=await measure()
  assert(passedStats.pass>failedStats.pass&&passedStats.signal>failedStats.signal)

  for(const [args,options,code] of [[[secondJob.id]],[[secondJob.id,'--result','maybe']],[['not-an-id','--result','pass']],
    [[secondJob.id,'--result','fail'],{worker:true}],[[secondJob.id,'--result','fail'],{baseUrl:external,apiKey:owner}],
    [[secondJob.id,'--result','fail','--project','First'],{},1]])
    assert.equal((await bridge(['grade',...args],options)).code,code??2,args.join(' '))
  for(const secret of [key,grant.secret,member])await post(gradePath,{result:'fail'},{origin:external,secret,view:'second',status:403})
  await post(gradePath,{result:'fail'},{...phone,status:403})
  const foreign=await fetchImpl(local+gradePath,{method:'POST',body:JSON.stringify({result:'fail'}),
    headers:{...requestHeaders(local,'second'),origin:'https://evil.example'}})
  assert.equal(foreign.status,403)
  for(const body of [{result:'maybe'},{result:'fail',note:'x'.repeat(501)},{result:'fail',note:1},{result:'fail',source:'<b>'}])
    await post(gradePath,body,{status:400})
  await post('/jobs/unknown/grade',{result:'fail'},{status:404})
  assert.equal(saved(secondJob.id).grade.result,'pass')
  // Notes about a grade stay on this computer.
  await post('/jobs/'+firstJob.id+'/grade',{result:'pass',note:'비공개 메모'})
  assert.equal((await state()).jobs.find(j=>j.id===firstJob.id).grade.source,'local')
  const seenRemotely=(await state({origin:external,secret:key})).jobs.find(j=>j.id===firstJob.id)
  assert(seenRemotely&&!('grade' in seenRemotely))

  await post('/project',{action:'default',id:'second'},phone)
  assert.equal((await state()).projectId,'second')
  assert.equal((await state(inFirst)).projectId,'default')
  for(const secret of [key,grant.secret,member])await state({origin:external,secret,status:401})
  assert.equal((await state(phone)).projectId,'second')
  await post('/manage',{action:'remove',projectId:'second',id:'default'},inSecond)
  assert.deepEqual(await state({...inFirst,status:409}),{error:'project'})
  const reserved=await post('/jobs',{...task,queue:true,when:Date.now()+60000},{...inSecond,status:202})
  await post('/jobs/'+reserved.id+'/grade',{result:'pass'},{...inSecond,status:409})
  const queued=await jsonBridge(['status',reserved.id],{cwd:second})
  assert.equal(queued.waiting,'scheduled')
  assert.equal((await jsonBridge(['sessions'],{cwd:second})).find(row=>row.session===session).status,'대기')
  const waiting=await bridge(['wait',reserved.id,'--timeout','0.001'],{now:(()=>{let at=0;return ()=>++at})()})
  assert.equal(waiting.code,3,waiting.err)
  await post('/queue/cancel',{id:reserved.id},inSecond)
})
