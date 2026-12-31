import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {ensureLocalKey,localCodes,localKeyPath} from '../server/remote/local-auth.js'
import {isolatedCommand} from '../server/review/verify.js'
import {publishBlock} from '../public/planner.js'
import {runBridge} from '../bridge.mjs'
import {run} from '../server/jobs/runner.js'
import {freePort} from './free-port.js'

function temp(t){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'local-auth-')))
  t.after(()=>{try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})}catch{/* still stop the server */}})
  return dir
}
const git=(cwd,...args)=>execFileSync('git',['-c','user.name=t','-c','user.email=t@t','-c','core.hooksPath=/dev/null',...args],{cwd,encoding:'utf8'})

test('키 파일은 본인만 읽을 수 있고 링크나 손상된 값은 새로 만든다',t=>{
  const home=temp(t),key=ensureLocalKey(home),file=localKeyPath(home)
  assert.match(key,/^[\w-]{32}$/)
  assert.equal(ensureLocalKey(home),key)
  if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o600)
  const other=path.join(home,'other');fs.writeFileSync(other,key)
  fs.rmSync(file);fs.symlinkSync(other,file)
  assert.notEqual(ensureLocalKey(home),key)
  assert.equal(fs.readFileSync(other,'utf8'),key)
})

test('일회용 코드는 한 번만, 1분 안에만 쓸 수 있다',()=>{
  let now=1000
  const codes=localCodes(()=>now),a=codes.issue(),b=codes.issue()
  assert.equal(codes.redeem(a),true)
  assert.equal(codes.redeem(a),false)
  now+=60001
  assert.equal(codes.redeem(b),false)
  assert.equal(codes.redeem(undefined),false)
})

test('키가 없으면 Origin을 위조해도 조회·키 발급·푸시를 모두 거부한다',async t=>{
  const home=temp(t),repo=path.join(home,'repo')
  fs.mkdirSync(repo);git(repo,'init','-q');fs.writeFileSync(path.join(repo,'a.js'),'1\n');git(repo,'add','.');git(repo,'commit','-qm','i')
  const port=await freePort()
  const proc=spawn(process.execPath,[path.resolve('server.js')],{cwd:repo,env:{HOME:home,TMPDIR:home,PATH:'/usr/bin:/bin',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}})
  t.after(()=>proc.kill())
  await once(proc.stdout,'data')
  const origin='http://127.0.0.1:'+port
  const post=(url,body,headers={})=>fetch(origin+url,{method:'POST',headers:{'content-type':'application/json',origin,...headers},body:JSON.stringify(body)})
  assert.equal((await fetch(origin+'/')).status,200)
  const denied=await fetch(origin+'/state')
  assert.deepEqual([denied.status,await denied.json()],[401,{local:true}])
  const owner={action:'issue',projectId:'default',name:'X',role:'owner',days:1,pin:'12345678'}
  assert.equal((await post('/devices',owner)).status,401)
  assert.equal((await post('/control',{action:'publish',id:'x'})).status,401)
  assert.equal((await post('/local-auth',{action:'code'})).status,401)
  assert.equal((await post('/local-auth',{action:'redeem',code:'x'.repeat(32)})).status,401)

  const key=fs.readFileSync(localKeyPath(home),'utf8').trim(),auth={authorization:'Bearer '+key}
  assert.equal((await fetch(origin+'/state',{headers:auth})).status,200)
  assert.equal((await post('/local-auth',{action:'code'},{...auth,origin:'http://evil.test'})).status,403)
  let opened=''
  const quiet={write(){}}
  assert.equal(await runBridge(['open'],{baseUrl:origin,localKey:key,open:url=>{opened=url},stdout:quiet,stderr:quiet,worker:false}),0)
  assert.ok(!opened.includes(key))
  const code=opened.split('#local=')[1]
  assert.deepEqual(await (await post('/local-auth',{action:'redeem',code})).json(),{secret:key})
  assert.equal((await post('/local-auth',{action:'redeem',code})).status,401)
  assert.equal(await runBridge(['pull'],{baseUrl:origin,localKey:'',stdout:quiet,stderr:quiet}),1)
  assert.equal(await runBridge(['pull'],{baseUrl:origin,localKey:key,stdout:quiet,stderr:quiet}),0)
})

test('macOS에서 AI가 만든 테스트는 로컬 키와 제어 포트에 접근하지 못한다',{skip:process.platform!=='darwin'},async t=>{
  const home=temp(t)
  ensureLocalKey(home)
  const servers=[0,1].map(()=>http.createServer((_,res)=>res.end('ok')).listen(0,'127.0.0.1'))
  t.after(()=>servers.forEach(s=>s.close()))
  await Promise.all(servers.map(s=>once(s,'listening')))
  const [blocked,open]=servers.map(s=>s.address().port)
  const wrapped=isolatedCommand(['/bin/sh','-c','true'],{port:blocked,home})
  if(wrapped[0]==='/bin/sh')return t.skip('이미 격리된 환경')
  const exec=script=>new Promise(resolve=>{
    const [cmd,...args]=isolatedCommand(['/bin/sh','-c',script],{port:blocked,home})
    spawn(cmd,args,{stdio:'ignore'}).on('close',resolve)
  })
  assert.notEqual(await exec(`cat "${localKeyPath(home)}"`),0)
  assert.notEqual(await exec(`curl -s -m 3 http://127.0.0.1:${blocked}/`),0)
  assert.notEqual(await exec(`curl -s -m 3 http://localhost:${blocked}/`),0)
  assert.equal(await exec(`curl -s -m 3 http://127.0.0.1:${open}/`),0)
  assert.equal(await exec(`echo ok > "${home}/out.txt"`),0)
})

test('검토자는 긴 변경과 새 파일을 끝까지 받고, 전부 미확인인 검토는 위험 작업을 풀지 않는다',async t=>{
  const dir=temp(t)
  git(dir,'init','-q');fs.writeFileSync(path.join(dir,'a.js'),'1\n');git(dir,'add','.');git(dir,'commit','-qm','i')
  const job={mode:'Review',prompt:'기능 추가',dir,baseCommit:git(dir,'rev-parse','HEAD').trim(),steps:[]}
  let seen=''
  await run(job,()=>{},['Gemini','Claude'],async(name,prompt)=>{
    if(name==='Gemini'){
      fs.writeFileSync(path.join(dir,'a.js'),'// '+'x'.repeat(9000)+'\n// END-OF-CHANGE\n')
      fs.writeFileSync(path.join(dir,'new.js'),'// NEW-FILE\n')
    }else seen=prompt
    return {ok:true,text:'완료'}
  })
  assert.match(seen,/END-OF-CHANGE/)
  assert.match(seen,/NEW-FILE/)
  const risky=statuses=>({risky:true,steps:[{name:'Gemini',role:'개발',status:'완료'},{name:'Claude',role:'검토',status:'완료'}],
    quality:{evidence:{verdicts:statuses.map(status=>({status}))}}})
  assert.equal(publishBlock(risky(['미확인','미확인'])).code,'risky_unreviewed')
  assert.equal(publishBlock(risky(['충족','미확인'])),null)
})
