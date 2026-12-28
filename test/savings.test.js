import test from 'node:test'
import assert from 'node:assert/strict'
import {reading,observe,report,assignTrial} from '../server/ai/savings.js'
import {hub} from '../server/projects/hub.js'
import {needsPin} from '../server/remote/devices.js'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const windowAt=n=>({five:n,week:n,fiveResetAt:3000,weekResetAt:4000})
const snapshot=(a,b)=>({Codex:windowAt(a),Gemini:windowAt(b)})
const rows=()=>[{name:'Gemini',score:.5},{name:'Codex',score:.8}]
const task=()=>({projectId:'one',category:'ui',started:1000,prompt:'버튼 색상 수정',mode:'Auto',strategy:'balanced',effort:'auto'})
test('변화 없음과 미측정·초기화·잔량 증가를 구분한다',()=>{
  assert.equal(reading(windowAt(90),windowAt(90),'five',1000,1200).delta,0)
  assert.equal(reading(windowAt(90),{},'five',1000,1200).reason,'미측정')
  assert.equal(reading(windowAt(90),windowAt(91),'five',1000,1200).reason,'잔여량 증가')
  assert.equal(reading(windowAt(90),windowAt(81),'five',1000,3010).reason,'한도 창 변경')
  assert.equal(reading(windowAt(90),windowAt(81),'week',1000,3010).delta,9)
  assert.equal(reading({five:91},{five:90},'five',0,1).reason,'초기화 시각 미확인')
})
test('같은 프로젝트와 작업군에서만 서로 다른 두 요청을 양쪽에 한 번씩 배정한다',()=>{
  const before=snapshot(90,90),jobs=[]
  const list=rows(),a=task()
  a.trial=assignTrial(a,list,'score',jobs,before,()=>0)
  assert.equal(list[0].name,'Codex')
  jobs.push(a)
  const b=task(),next=rows()
  b.trial=assignTrial(b,next,'score',jobs,before,()=>0)
  assert.equal(next[0].name,'Gemini')
  assert.equal(a.trial.pair,b.trial.pair)
  assert.notEqual(a.trial.arm,b.trial.arm)
  for(const field of [{projectId:'other'},{category:'docs'}])
    assert.notEqual(assignTrial({...task(),...field},rows(),'score',jobs,before).pair,a.trial.pair)
  jobs.push(b)
  assert.notEqual(assignTrial(task(),rows(),'score',jobs,before).pair,a.trial.pair)
  for(const field of [{mode:'Codex'},{remote:true},{strategy:'economy'},{resuming:true},{prompt:'결제 인증 오류 수정'}])
    assert.equal(assignTrial({...task(),...field},rows(),'score',jobs,before),undefined)
  assert.equal(assignTrial(task(),rows(),null,jobs,before),undefined)
  assert.equal(assignTrial(task(),rows(),'score',jobs,{}),undefined)
})
function pair(i){
  return ['control','auto'].map(arm=>{
    const first=arm==='control'
    const j={...task(),status:'완료',validation:{ok:true},steps:[{name:first?'Codex':'Gemini'}],
      trial:{baseline:'score',arm,pair:i,control:'Codex',auto:'Gemini'}}
    j.meter=observe(j,snapshot(90,90),first?snapshot(88,90):snapshot(90,89),1200)
    return j
  })
}
test('완료당 한도 비교에서 실패 비용을 유지하고 짝 한쪽 오염 시 양쪽을 제외한다',()=>{
  const jobs=Array.from({length:20},(_,i)=>pair(i)).flat()
  const result=()=>report(jobs,'score').results.five
  assert.equal(result().change,50)
  jobs[1].status='중단'
  assert.equal(result().auto.wins,19)
  assert.equal(result().auto.totals[1],20)
  assert(result().change<50)
  jobs[3].meter.rows.Codex.five.reason='다른 사용 감지'
  assert.equal(result().count,19)
  assert.equal(result().change,null)
  assert.equal(report(jobs,'score').results.week.count,20)
  jobs[5].meter={reason:'동시 실행'}
  assert.equal(result().count,18)
  assert.equal(report([{quotaUsed:{Codex:2}}]).observed.Codex.five.legacyDelta,2)
})
test('명시적으로 켜고 끌 수 있으며 원격 변경은 확인 암호가 필요하다',t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'trial-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'data.json'),h=hub(file)
  assert(!h.get('p').experiment)
  for(const active of [true,false]){
    const b={action:'experiment',baseline:'score',active}
    assert(needsPin('/hub',b))
    h.update('p',b,'PC',[])
    assert.equal(hub(file).get('p').experiment.active,active)
  }
})
test('추천이 모두 같으면 관측한 소비 차이를 배정 절감으로 표시하지 않는다',()=>{
  const jobs=Array.from({length:20},(_,i)=>pair(i)).flat()
  for(const j of jobs)j.trial.control=j.trial.auto=j.steps[0].name
  const r=report(jobs,'score').results.five
  assert.equal(r.different,0)
  assert.equal(r.change,null)
})
test('즉시 실행 원격 실측은 PC와 별도 비교하고 승인 대기 요청은 제외한다',()=>{
  const remote={...task(),remote:true,directRequest:true}
  const trial=assignTrial(remote,rows(),'score',[],snapshot(90,90))
  assert(trial)
  const next=assignTrial(task(),rows(),'score',[{...remote,trial}],snapshot(90,90))
  assert.notEqual(next.pair,trial.pair)
})
