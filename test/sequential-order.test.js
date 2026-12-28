import test from 'node:test'
import assert from 'node:assert/strict'
import {prioritize} from '../server/jobs/autonomy.js'
import {decision,priority,sequentialOrder,sequentialPreset} from '../public/allocation.js'
import {previewAssignment} from '../public/assignment.js'
import {balance,learn,recommend,reserveAllows} from '../public/routing.js'
import {adapters,policy} from '../providers/index.js'

const NOW=Date.UTC(2026,11,25,12,0,0)
const HOUR=3600*1000
const PROMPT='화면 레이아웃을 개선해 줘'
const AIS=Object.keys(adapters)
const ORDER=['Claude','Codex','Gemini','Grok']
const full=()=>({five:90,fiveResetAt:NOW+3*HOUR,week:90,weekResetAt:NOW+72*HOUR})

// The server steps that decide the order: the reserve filter, recommend, balance and prioritize.
function serverPick(quota,{reserve={},preset=sequentialPreset(ORDER)}={}){
  const job={mode:'Auto',prompt:PROMPT,category:'ui',...preset,now:NOW}
  const pool=AIS.filter(name=>reserveAllows(quota[name],reserve[name],NOW))
  const rows=balance(recommend(pool,learn([]),quota,job,{}),job,quota,null,[],{})
  return decision(prioritize(rows,job,quota,reserve),false)
}
function previewPick(quota,{reserve={},preset=sequentialPreset(ORDER)}={}){
  return previewAssignment({
    remote:false,projectId:'p1',available:AIS,order:AIS,jobs:[],stats:{},tiers:{},quota,effectiveQuota:quota,
    reserve,paused:{},preferred:{},depth:'standard',effort:'auto',
    routingPolicy:policy(preset)
  },{mode:'Auto',prompt:PROMPT,now:NOW}).first
}
function expectPick(quota,options,name,place){
  for(const pick of [serverPick(quota,options),previewPick(quota,options)]){
    assert.equal(pick.name,name)
    assert.equal(pick.reason,`사용자 순서 ${place}순위 · 학습 전(기록 0건)`)
  }
}
const quotaOf=(changes={})=>Object.fromEntries(AIS.map(name=>[name,{...full(),...changes[name]}]))

test('sequentialPreset은 custom 전략과 5·4·3·2 가중치를 만들고 저장 검증을 통과한다',()=>{
  const preset=sequentialPreset(ORDER)
  assert.deepEqual(preset,{strategy:'custom',weights:{Claude:5,Codex:4,Gemini:3,Grok:2}})
  const saved=policy(preset)
  assert.equal(saved.strategy,'custom')
  assert.deepEqual(saved.weights,preset.weights)
})

test('sequentialPreset은 중복·알 수 없는 키를 무시하고 빠진 AI를 기본 순서로 뒤에 붙인다',()=>{
  assert.deepEqual(sequentialPreset(['Gemini','Gemini','unknown','constructor',null,'Claude']).weights,{Gemini:5,Claude:4,Codex:3,Grok:2})
  // The default order is written out in public/allocation.js, so it must follow the registered adapters.
  for(const empty of [[],undefined,null])assert.deepEqual(Object.keys(sequentialPreset(empty).weights),AIS)
  const order=['Grok']
  sequentialPreset(order)
  assert.deepEqual(order,['Grok'])
})

test('sequentialOrder는 가중치에서 순서를 복원하고 동점과 미설정은 기본 순서를 따른다',()=>{
  for(const order of [ORDER,[...AIS].reverse(),AIS])assert.deepEqual(sequentialOrder(sequentialPreset(order).weights),order)
  assert.deepEqual(sequentialOrder({Grok:5,Gemini:5,Claude:1}),['Grok','Gemini','Codex','Claude'])
  for(const empty of [{},undefined,null])assert.deepEqual(sequentialOrder(empty),AIS)
})

test('1순위가 소진되면 2순위에 배정하고 한도가 회복되면 1순위로 돌아온다',()=>{
  expectPick(quotaOf(),{},'Claude',1)
  for(const spent of [{five:0},{week:0}])expectPick(quotaOf({Claude:spent}),{},'Codex',2)
  expectPick(quotaOf({Claude:{five:0},Codex:{week:0}}),{},'Gemini',3)
  // Recovery needs only a little quota: the user's order comes before the remaining balance.
  expectPick(quotaOf({Claude:{five:12}}),{},'Claude',1)
})

test('1순위가 보존 한도에 걸리면 2순위에 배정하고 회복되면 1순위로 돌아온다',()=>{
  const reserve={Claude:30}
  // 72 of 168 hours remain, so a weekly reserve of 30 is about 12.9 in effect.
  expectPick(quotaOf({Claude:{week:12}}),{reserve},'Codex',2)
  expectPick(quotaOf({Claude:{week:14}}),{reserve},'Claude',1)
  expectPick(quotaOf(),{reserve},'Claude',1)
})

test('custom 이유는 순위만 표시하고 동점은 같은 순위이며 다른 전략의 문구는 그대로다',()=>{
  const rows=AIS.map(name=>({name,score:.5,quality:.5,n:9}))
  const places=weights=>Object.fromEntries(priority(rows,'custom',{},{},weights,NOW).map(r=>[r.name,r.reason]))
  assert.deepEqual(places({Codex:5,Claude:5,Grok:4,Gemini:1}),{
    Codex:'사용자 순서 1순위',Claude:'사용자 순서 1순위',Grok:'사용자 순서 2순위',Gemini:'사용자 순서 3순위'
  })
  // An AI without a saved weight counts as 3, the same as in the sort.
  assert.deepEqual(places({Codex:5,Gemini:2}),{
    Codex:'사용자 순서 1순위',Claude:'사용자 순서 2순위',Grok:'사용자 순서 2순위',Gemini:'사용자 순서 3순위'
  })
  const reasonFor=strategy=>priority(rows,strategy,{},{},sequentialPreset(ORDER).weights,NOW)[0].reason
  assert.equal(reasonFor('balanced'),'작업 적합도·잔여 한도·실행 부하')
  assert.equal(reasonFor('quality'),'작업 적합도·평가·재작업 이력')
  assert.equal(reasonFor('quota'),'보존분 제외 잔여량 우선')
  assert.equal(reasonFor('economy'),'비교 자료 부족 · 균형 배정')
})
