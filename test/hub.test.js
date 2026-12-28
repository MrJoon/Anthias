import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import http from 'node:http'
import {once} from 'node:events'
import {hub,template,resource,connectorPort,github,environment,localModel} from '../server/projects/hub.js'
import {phone,pushEndpoint} from '../server/notify/phone.js'
import {distribute} from '../public/station.js'
import {needsPin} from '../server/remote/devices.js'

function setup(t){
  const dir=fs.mkdtempSync(join(tmpdir(),'hub-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'workspace.json')
  const h=hub(file),jobs=[]
  const update=b=>h.update('p',b,'PC',jobs)
  return {dir,file,h,jobs,update}
}
test('프로젝트별 역할·기억·플러그인 격리 및 실행 코드 배제',t=>{
  const {file,update}=setup(t)
  update({action:'settings',memory:'keep',roles:{ui:'Gemini'}})
  assert.throws(()=>update({action:'settings',memory:'x',roles:{fake:'Codex'}}))
  const plugin={version:1,name:'demo',prompt:'{{입력}}',mode:'Review'}
  update({action:'plugin',plugin})
  assert.throws(()=>template({...plugin,command:'no'}))
  const h=hub(file)
  assert.equal(h.get('p').plugins[0].name,'demo')
  assert.equal(h.get('p').roles.ui,'Gemini')
  assert.equal(h.get('p').memory,'keep')
  assert.equal(h.get('b').memory,'')
})
test('선행 카드 완료 확인 전에는 후속 실행과 삭제를 막는다',t=>{
  const {update,h,jobs}=setup(t)
  const a=update({action:'card',title:'a',prompt:'a'}).id
  const b=update({action:'card',title:'b',prompt:'b',after:a}).id
  const launch=id=>h.launch('p',id,jobs,()=>({id}), 'pc')
  assert.throws(()=>launch(b))
  assert.throws(()=>update({action:'remove',list:'board',id:a}))
  launch(a)
  jobs.push({id:a,status:'완료'})
  update({action:'accept',id:a})
  assert.equal(launch(b).id,b)
  assert.equal(h.get('p').audit[0].event,'run')
})
test('묶음 작업 선행 순서 유지와 재접수 방지',t=>{
  const {update,h,jobs}=setup(t)
  const a=update({action:'card',title:'a',prompt:'a'}).id
  const b=update({action:'card',title:'b',prompt:'b',after:a}).id
  const group=()=>h.group('p',[a,b],(_p,_t,_a,_s,tasks)=>{
    assert.deepEqual(tasks[1].dependsOn,[0]);return {id:'batch'}
  },'pc')
  group()
  assert.throws(group)
})
test('예약은 재시작 후 한 번만 처리하고 권한 만료 시 중지',t=>{
  const {update,file}=setup(t)
  update({action:'timer',hours:1,count:3,tokens:10000,prompt:'test'})
  const h=hub(file),now=Date.now()+7200000
  let n=0
  for(let i=0;i<2;i++)h.tick('p',()=>({id:String(n++)}),()=>true,now)
  assert.equal(n,1)
  h.tick('p',()=>assert.fail(),()=>false,now+3600001)
  assert.equal(hub(file).get('p').timers[0].count,0)
})
test('PC 부하 순 분담 및 푸시 대상 제한',async t=>{
  const {dir}=setup(t)
  const result=distribute([['a',{load:2}],['b',{load:0}]],['one','two'])
  assert.deepEqual(result.map(r=>r.origin),['b','a'])
  assert(pushEndpoint('https://web.push.apple.com/example'))
  for(const host of ['http://fcm.googleapis.com/','https://push.apple.com.invalid/','https://127.0.0.1/'])assert(!pushEndpoint(host))
  assert(needsPin('/capture',{action:'live'}))
  assert(needsPin('/hub',{action:'group'}))
  const mobile=phone(join(dir,'m.json'),{list:()=>[{role:'owner',id:'owner'}]})
  const {key}=await mobile.push('owner',{action:'key'})
  assert.equal(Buffer.from(key,'base64url').length,65)
  await assert.rejects(mobile.push('owner',{subscription:{endpoint:'http://127.0.0.1/'}}))
  await assert.rejects(mobile.auth('http://example.org',{action:'begin'}))
  const opts=await mobile.auth('https://example.org',{action:'begin'})
  await assert.rejects(mobile.auth('https://example.org',{id:opts.id,response:{}}))
})
test('GitHub 및 Ollama 모의 응답과 환경 파일 진단',async t=>{
  const {dir}=setup(t)
  const rows=await github(dir,'issues',async(cmd,args)=>{
    assert.equal(cmd,'gh');assert.equal(args[0],'issue')
    return {stdout:'[{"number":1,"title":"sample"}]'}
  })
  assert.equal(rows[0].name,'sample')
  await assert.rejects(github(dir,'push'))
  const result=await localModel({model:'local',prompt:'hello'},async url=>({ok:true,json:async()=>url.endsWith('/tags')?{models:[{name:'local'}]}:{response:'answer'}}))
  assert.equal(result.text,'answer')
  fs.writeFileSync(join(dir,'package.json'),'{}')
  assert.equal((await environment(dir))[0].name,'Node')
})
test('임시 로컬 MCP 서버에서 목록에 있는 텍스트 자료만 읽는다',async t=>{
  assert.throws(()=>connectorPort(4317,[4317]))
  const srv=http.createServer(async(req,res)=>{
    if(req.method!=='POST'){res.writeHead(405);res.end();return}
    let data=''
    for await(const part of req)data+=part
    const {id,method}=JSON.parse(data)
    if(id===undefined){res.writeHead(202);res.end();return}
    const result=method==='initialize'?{protocolVersion:'2025-03-26',capabilities:{resources:{}},serverInfo:{name:'test',version:'1'}}:
      method==='resources/list'?{resources:[{uri:'memo://test',name:'test'}]}:{contents:[{uri:'memo://test',text:'hello'}]}
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id,result}))
  })
  srv.listen(0,'127.0.0.1')
  await once(srv,'listening')
  t.after(()=>{srv.close();srv.closeAllConnections()})
  const port=srv.address().port
  assert.equal((await resource(port,'memo://test',[])).text,'hello')
  await assert.rejects(resource(port,'memo://other',[]))
})
test('미측정 모델의 프로젝트별 일일 상한은 재시작 후 유지되고 다음 날 풀린다',t=>{
  const {h,update,file}=setup(t)
  update({action:'settings',memory:'',roles:{},unknownLimit:1})
  assert(h.charge('p','day1'))
  assert(!hub(file).charge('p','day1'))
  assert(h.charge('other','day1'))
  assert(h.charge('p','day2'))
})
test('GitHub CI 실패 단계만 가져오고 임의 실행 인수를 거부한다',async()=>{
  const {githubDetail}=await import('../server/projects/hub.js')
  await assert.rejects(githubDetail('.','ci','--help'))
  const r=await githubDetail('.','ci',41,async(cmd,args)=>{
    assert.deepEqual(args,['run','view','41','--json','jobs'])
    return {stdout:JSON.stringify({jobs:[{name:'ci',steps:[{name:'lint',conclusion:'success'},{name:'build',conclusion:'failure'}]}]})}
  })
  assert.equal(r.text,'ci / build')
})
