import test from 'node:test'
import assert from 'node:assert/strict'
import {runBridge} from '../bridge.mjs'

const id='11111111-2222-4333-8444-555555555555'
const hold={conflicts:[{file:'dag.test.js',lanes:[2,3]}],lanes:[
  {lane:1,title:'통합',dir:'/work/lane-1',files:['workspace.js']},
  {lane:2,title:'화면',dir:'/work/lane-2',files:['dag.test.js','public/app.js']},
  {lane:3,title:'테스트',dir:'/work/lane-3',files:null},
]}
const held={id,projectId:'p',status:'통합 보류',mode:'Auto',steps:[],note:'통합 충돌로 작업 폴더를 보존했습니다: dag.test.js',hold}

async function bridge(args,{job=held,diff={diff:'',hash:'h'}}={}){
  let out='',err=''
  const paths=[]
  const code=await runBridge(args,{baseUrl:'http://127.0.0.1:4317',apiKey:'',localKey:'',worker:false,
    stdout:{write:text=>{out+=text}},stderr:{write:text=>{err+=text}},
    fetchImpl:async url=>{
      const path=new URL(url).pathname
      paths.push(path)
      if(path==='/state')return Response.json({projectId:'p',project:'test',jobs:[job]})
      if(path==='/diff/'+id)return diff?Response.json(diff):Response.json({},{status:409})
      if(path==='/diff/'+id+'/lane/2')return Response.json({lane:2,diff:'diff --git a/dag.test.js b/dag.test.js\n'})
      return Response.json({reason:'레인 9의 작업 폴더를 찾을 수 없습니다.'},{status:404})
    }})
  return {code,out,err,paths}
}

for(const command of ['status','diff'])test(command+'는 통합 보류 이유와 레인별 변경 파일, 폴더를 보여 준다',async()=>{
  const {code,out,err}=await bridge([command,id])
  assert.equal(code,0,err)
  assert.match(out,/보류 이유 · 통합 충돌로/)
  assert.match(out,/충돌 파일 · dag\.test\.js \(레인 2, 레인 3\)/)
  assert.match(out,/레인 2 · 화면 · 변경 파일 2개\n  폴더: \/work\/lane-2\n  - dag\.test\.js\n  - public\/app\.js/)
  assert.match(out,/레인 3 · 테스트 · 변경 파일 확인 불가/)
  assert.match(out,/--lane <번호>/)
  assert.doesNotMatch(out,/변경된 파일이 없습니다/)
  assert.deepEqual(JSON.parse((await bridge([command,id,'--json'])).out).hold,hold)
})

test('작업 폴더를 읽지 못해도 기록된 레인을 보여 주고, 이전 기록은 서버가 계산한 값을 쓴다',async()=>{
  assert.match((await bridge(['diff',id],{diff:null})).out,/레인 1 · 통합/)
  const {hold:_,...legacy}=held
  for(const command of ['status','diff'])
    assert.match((await bridge([command,id],{job:legacy,diff:{diff:'',hold}})).out,/레인 1 · 통합/)
  const partial=await bridge(['diff',id],{diff:{diff:'diff --git a/x b/x\n'}})
  assert.match(partial.out,/보류 전에 통합된 변경 ---\ndiff --git a\/x b\/x/)
})

test('diff --lane은 해당 레인의 패치만 출력한다',async()=>{
  const lane=await bridge(['diff',id,'--lane','2'])
  assert.equal(lane.code,0,lane.err)
  assert.equal(lane.out,'diff --git a/dag.test.js b/dag.test.js\n')
  assert.equal(lane.paths.at(-1),'/diff/'+id+'/lane/2')
  const missing=await bridge(['diff',id,'--lane','9'])
  assert.equal(missing.code,1)
  assert.match(missing.err,/레인 9/)
  for(const args of [['diff',id,'--lane','0'],['diff',id,'--lane','x'],['status',id,'--lane','1']])
    assert.equal((await bridge(args)).code,2)
})

test('보류가 아닌 작업의 diff 출력은 그대로다',async()=>{
  const {out}=await bridge(['diff',id],{job:{...held,status:'완료',note:'',hold:undefined}})
  assert.match(out,/변경된 파일이 없습니다/)
  assert.doesNotMatch(out,/레인/)
})
