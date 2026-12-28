import test from 'node:test'
import assert from 'node:assert/strict'
import {prioritize} from '../server/jobs/autonomy.js'
import {allowance,decision,deferDenied,deniedRecently,priority,REVIEW_ROLE_REASON,SHARE_REASON,SPARE_REASON,TIER_REASON} from '../public/allocation.js'
import {previewAssignment} from '../public/assignment.js'
import {translate} from '../public/language.js'
import {balance,devTiers,learn,recommend} from '../public/routing.js'

const NOW=Date.UTC(2026,11,25,12,0,0)
const PROMPT='화면 레이아웃을 개선해 줘'
const note=n=>` · 학습 전(기록 ${n}건)`
// Two days old, so the records count for learning but not as recent load or share.
const records=(name,n,category='ui',step={})=>Array.from({length:n},(_,i)=>{
  const at=NOW-48*3600*1000-i*1000
  return {id:`${name}-${category}-${i}`,projectId:'p1',date:at,finished:at+500,status:'완료',prompt:'기록',mode:'Auto',category,
    steps:[{name,role:'개발',category,status:'완료',started:at,finished:at+500,...step}]}
})
// The same calls, in the same order, as server.js route().
function serverRank(jobs,{pool=['Codex'],strategy='balanced',weights={},quota={}}={}){
  const stats=learn(jobs),effective=allowance(quota,jobs)
  const job={mode:'Auto',prompt:PROMPT,category:'ui',strategy,weights,now:NOW}
  const rows=recommend(pool,stats,effective,job,{})
  const ranked=prioritize(balance(rows,job,effective,null,jobs,devTiers(stats)),job,effective,{})
  return deferDenied(ranked,deniedRecently(jobs,'개발',NOW))
}
function previewFirst(jobs,{pool=['Codex'],strategy='balanced',weights={},quota={}}={}){
  const stats=learn(jobs)
  return previewAssignment({
    remote:false,projectId:'p1',available:pool,order:pool,jobs,stats,tiers:devTiers(stats),
    quota,effectiveQuota:allowance(quota,jobs),reserve:{},paused:{},preferred:{},depth:'standard',effort:'auto',
    routingPolicy:{auto:true,fallback:true,crossReview:false,strategy,weights,excluded:[],remoteExcluded:[],queueExcluded:[]}
  },{mode:'Auto',prompt:PROMPT,now:NOW}).first
}
const reasonOf=(jobs,options)=>decision(serverRank(jobs,options),false).reason

test('선택된 AI의 해당 분야 기록이 5건 미만일 때만 이유 끝에 학습 전 문구를 붙인다',()=>{
  const base='작업 적합도·잔여 한도·실행 부하'
  for(const n of [0,1,4])assert.equal(reasonOf(records('Codex',n)),base+note(n))
  for(const n of [5,6,40])assert.equal(reasonOf(records('Codex',n)),base)
})

test('다른 분야·다른 AI의 기록과 실제 작업이 아닌 단계는 세지 않는다',()=>{
  const others=[...records('Codex',8,'docs'),...records('Gemini',8)]
  assert(reasonOf(others).endsWith(note(0)))
  assert(reasonOf([...others,...records('Codex',4)]).endsWith(note(4)))
  assert(!reasonOf([...others,...records('Codex',5)]).includes('학습 전'))
  // A sign-in failure is not a result, so learn() leaves it out of the count.
  const login=records('Codex',5,'ui',{status:'실패',text:'Failed to authenticate: OAuth session expired'})
  assert(reasonOf(login).endsWith(note(0)))
})

test('모든 배정 기준에 붙고 직접 지정에는 배정 이유 자체가 없다',()=>{
  const weights={Codex:5}
  for(const [strategy,base] of [
    ['quality','작업 적합도·평가·재작업 이력'],['quota','보존분 제외 잔여량 우선'],['custom','사용자 순서 1순위']
  ])assert.equal(reasonOf(records('Codex',2),{strategy,weights}),base+note(2))
  assert.equal(decision(serverRank([]),true),undefined)
})

test('문구는 순위와 점수를 바꾸지 않는다',()=>{
  const row={score:.5,quality:.5,tokens:10,usd:1}
  // Equal records on both sides, so only the note differs between 4 and 5.
  const view=(n,strategy)=>priority([{...row,name:'Codex',n},{...row,name:'Gemini',n,score:.6,quality:.55}],strategy,{},{},{Codex:4,Gemini:2},NOW)
    .map(({name,priority,score})=>({name,priority,score}))
  for(const strategy of ['balanced','quality','economy','quota','custom'])assert.deepEqual(view(4,strategy),view(5,strategy),strategy)

  const jobs=[...records('Codex',4),...records('Gemini',2)]
  const pool=['Codex','Gemini'],stats=learn(jobs)
  const job={mode:'Auto',prompt:PROMPT,category:'ui',strategy:'balanced',now:NOW}
  const balanced=balance(recommend(pool,stats,{},job,{}),job,{},null,jobs,devTiers(stats))
  const ranked=serverRank(jobs,{pool})
  assert.deepEqual(ranked.map(r=>[r.name,r.score]),balanced.map(r=>[r.name,r.score]))
})

test('다른 이유가 함께 붙어도 학습 전 문구는 한 번만, 맨 끝에 온다',()=>{
  const moved=priority([
    {name:'Gemini',n:3,score:.6,quality:.5,spare:.2},{name:'Codex',n:9,score:.5,quality:.5,spare:0}
  ],'balanced',{},{},{},NOW)
  assert.equal(moved[0].name,'Gemini')
  assert(moved[0].reason.endsWith(` · ${SPARE_REASON}${note(3)}`))
  assert(!moved[1].reason.includes('학습 전'))

  // Codex is deferred, so Gemini becomes the pick after ranking and must report its own count.
  const [first]=deferDenied(priority([{name:'Codex',n:1,score:.9},{name:'Gemini',n:3,score:.5}],'balanced',{},{},{},NOW),['Codex'])
  assert.equal(first.name,'Gemini')
  assert(first.reason.endsWith(' · 최근 권한 거부 도구 후순위'+note(3)))
  assert.equal(first.reason.split('학습 전').length,2)

  // The server drops the previous editor before decision(), which leaves the second row as the pick.
  const ranked=priority([{name:'Codex',n:7,score:.9},{name:'Gemini',n:2,score:.5}],'balanced',{},{},{},NOW)
  assert(decision(ranked.filter(r=>r.name!=='Codex'),false).reason.endsWith(note(2)))
})

test('서버 배정과 요청 미리보기가 같은 이유 문구를 낸다',()=>{
  const pool=['Codex','Gemini']
  const denied={id:'d',projectId:'p1',date:NOW-60000,status:'실패',prompt:PROMPT,category:'ui',
    steps:[{name:'Codex',role:'개발',status:'실패',denied:true,finished:NOW-60000}]}
  for(const jobs of [[],records('Codex',4),records('Codex',5),[...records('Codex',5),...records('Gemini',2)],[denied,...records('Codex',3)]]){
    for(const strategy of ['balanced','quality','economy','quota','custom']){
      const options={pool,strategy,weights:{Codex:4,Gemini:2},quota:{Codex:{five:80,week:80},Gemini:{five:60,week:60}}}
      const server=decision(serverRank(jobs,options),false),shown=previewFirst(jobs,options)
      assert.deepEqual([shown.name,shown.reason],[server.name,server.reason])
      assert.equal(server.reason.includes('학습 전'),server.n<5)
    }
  }
})

test('실제로 만들어진 모든 배정 이유가 학습 전 문구까지 영어로 번역된다',()=>{
  const row={score:.5,quality:.5}
  const reasons=[]
  for(const n of [0,1,4]){
    for(const strategy of ['balanced','quality','quota','custom','economy'])reasons.push([n,reasonOf(records('Codex',n),{strategy,weights:{Codex:5}})])
    for(const cost of [{tokens:10},{usd:1}])reasons.push([n,priority([{...row,...cost,name:'Codex',n}],'economy',{},{},{},NOW)[0].reason])
    const suffixes=[SPARE_REASON,SHARE_REASON,TIER_REASON,REVIEW_ROLE_REASON,'최근 권한 거부 도구 후순위']
    reasons.push([n,['작업 적합도·잔여 한도·실행 부하',...suffixes].join(' · ')+note(n)])
    // Remote devices get the custom reason without the priority number.
    reasons.push([n,'사용자 우선순위'+note(n)])
  }
  for(const [n,reason] of reasons){
    const english=translate(reason)
    assert.doesNotMatch(english,/[가-힣]/,reason)
    assert(english.endsWith(` · Not yet trained (${n} ${n===1?'record':'records'})`),english)
  }
})
