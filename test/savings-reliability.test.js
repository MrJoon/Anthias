import test from 'node:test'
import assert from 'node:assert/strict'
const {reading,observe,report}=await import('../server/ai/savings.js')
const {translate}=await import('../public/language.js')

const windowAt=n=>({five:n,week:n,fiveResetAt:3000,weekResetAt:4000})
const snapshot=(codex,gemini)=>({Codex:windowAt(codex),Gemini:windowAt(gemini)})
const task=()=>({projectId:'one',category:'ui',started:1000,prompt:'버튼 색상 수정',mode:'Auto',strategy:'balanced',effort:'auto'})
const after=(name,drop)=>name==='Codex'?snapshot(90-drop,90):snapshot(90,90-drop)

// Each arm runs exactly the provider its trial label says, so pairs with the same pick
// (auto===control) differ only by measurement noise, as they would in production.
function pair(id,{autoPick,controlPick,autoDrop=1,controlDrop=2}){
  return [['control',controlPick,controlDrop],['auto',autoPick,autoDrop]].map(([arm,name,drop])=>{
    const j={...task(),status:'완료',validation:{ok:true},steps:[{name}],
      trial:{baseline:'score',arm,pair:id,auto:autoPick,control:controlPick}}
    j.meter=observe(j,snapshot(90,90),after(name,drop),1200)
    return j
  })
}

test('한 쌍만 추천이 달라도 같은 추천 쌍의 소비 차이를 배정 절감으로 보고하지 않는다',()=>{
  // Control check: 20 pairs that really chose different providers should be reportable.
  const discordant=Array.from({length:20},(_,i)=>pair(i,{autoPick:'Gemini',controlPick:'Codex'})).flat()
  assert.equal(report(discordant,'score').results.five.change,50)

  // 19 pairs both ran Codex (the routing choice did not differ); only pair 0 differed.
  // The 50% "saving" is noise between two Codex runs and should not count as a routing effect.
  const jobs=[
    ...pair(0,{autoPick:'Gemini',controlPick:'Codex'}),
    ...Array.from({length:19},(_,i)=>pair(i+1,{autoPick:'Codex',controlPick:'Codex'})).flat(),
  ]
  const r=report(jobs,'score').results.five
  assert.equal(r.count,20)
  assert.equal(r.different,2,'different counts jobs, so one discordant pair counts as 2')
  assert.equal(r.change,null,
    `change=${r.change}% was reported from only 1 pair with a different pick; it needs enough discordant pairs`)
})

test('영어 UI에서 측정 제외 사유가 한국어로 남지 않는다',()=>{
  const reasons=new Set()
  // reading(): one reason for each way a quota reading can be invalid
  reasons.add(reading(windowAt(90),{},'five',1000,1200).reason)
  reasons.add(reading(windowAt(90),windowAt(91),'five',1000,1200).reason)
  reasons.add(reading({five:91},{five:90},'five',0,1).reason)
  reasons.add(reading(windowAt(90),windowAt(81),'five',1000,3010).reason)
  // observe(): a provider the trial job never called still lost quota
  const probe={...task(),steps:[{name:'Codex'}],trial:{baseline:'score'}}
  reasons.add(observe(probe,snapshot(90,90),snapshot(88,89),1200).rows.Gemini.five.reason)
  // report(): reasons a pair was left out of the comparison
  const make=(id,patch)=>{
    const [control,auto]=pair(id,{autoPick:'Gemini',controlPick:'Codex'})
    patch(auto)
    return [control,auto]
  }
  const jobs=[
    pair('solo',{autoPick:'Gemini',controlPick:'Codex'})[1],
    ...make('resumed',j=>{j.resuming=true}),
    ...make('pending',j=>{delete j.meter}),
    ...make('foreign',j=>{j.meter.used=['Claude']}),
  ]
  for(const key of Object.keys(report(jobs,'score').results.five.reasons))reasons.add(key)

  assert(reasons.size>=9,'expected every exclusion path to produce a reason: '+[...reasons].join(', '))
  const untranslated=[...reasons].filter(r=>typeof r!=='string'||translate(r)===r)
  assert.deepEqual(untranslated,[],'reasons left in Korean in the English UI: '+untranslated.join(', '))
})

test('추천 일치 쌍은 절감률의 분모와 분자에서 모두 제외하고 관측 품질을 분리한다',()=>{
  const jobs=Array.from({length:20},(_,i)=>pair(i,{autoPick:'Gemini',controlPick:'Codex'})).flat()
  jobs.push(...pair(20,{autoPick:'Codex',controlPick:'Codex',autoDrop:80,controlDrop:1}))
  jobs.push({steps:[{name:'Codex'}],meter:{reason:'동시 실행'}})
  jobs[0].remote=true
  const result=report(jobs,'score')
  assert.equal(result.results.five.count,21)
  assert.equal(result.results.five.informative,20)
  assert.equal(result.results.five.change,50)
  assert.equal(result.observed.Codex.five.remote,1)
  assert.deepEqual(result.observed.Codex.five.reasons,{'동시 실행':1})
})

test('Grok 요금제의 관측치와 주간 또는 5시간 실험을 섞지 않는다',()=>{
  const job={...task(),steps:[{name:'Grok'}],remote:true}
  const q=n=>({Grok:{planRemaining:n,planResetAt:3000}})
  job.meter=observe(job,q(19.3),q(18.2),1200)
  const result=report([job])
  assert.equal(result.plan.used,1.1)
  assert.equal(result.plan.remote,1)
  assert.equal(result.results.week.count,0)
  assert.equal(result.observed.Grok,undefined)
  assert.equal(observe(job,q(12),q(10),3500).rows.Grok.plan.reason,'한도 창 변경')
  const noReset=observe(job,{Grok:{planRemaining:90}},{Grok:{planRemaining:88}},1200)
  assert.equal(noReset.rows.Grok.plan.delta,2)
  assert.equal(observe(job,{Grok:{planRemaining:90,planResetAt:3000}},{Grok:{planRemaining:88}},1200).rows.Grok.plan.reason,'초기화 시각 미확인')
})

test('설치된 AI가 4개여도 비교는 상위 두 후보가 Codex와 Gemini일 때만 실행한다',async()=>{
  const {assignTrial}=await import('../server/ai/savings.js')
  const rows=['Gemini','Codex','Claude','Grok'].map((name,i)=>({name,score:i}))
  const test=(rows,job=task())=>assignTrial(job,rows,'score',[],snapshot(80,80),()=>0)
  assert.equal(test([...rows].reverse()),undefined)
  assert.equal(test(rows,{...task(),crossReview:true}),undefined)
  assert.equal(test(rows).control,'Codex')
  assert.deepEqual(rows.map(r=>r.name),['Codex','Gemini','Claude','Grok'])
})
