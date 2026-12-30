import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {prioritize} from '../server/jobs/autonomy.js'
import {candidates} from '../providers/index.js'
import {allowance,deferDenied,deniedRecently} from '../public/allocation.js'
import {
  assignmentMismatch,
  eligiblePool,
  formatAssignmentMismatch,
  previewAssignment,
  renderAssignmentMismatch,
  reservesFor
} from '../public/assignment.js'
import {translate} from '../public/language.js'
import {expectsSplit,shouldPlan} from '../public/plan-rules.js'
import {explainOnly,forecast,smallTalk} from '../public/planner.js'
import {balance,devTiers,learn,recommend,reserveAllows} from '../public/routing.js'

const HTML=readFileSync('public/index.html','utf8')
const APP_SRC=readFileSync('public/app.js','utf8')
const LANG_SRC=readFileSync('public/language.js','utf8')
let bootSeq=0

// Mirrors server.js route() using the same server modules and inputs.
function serverRoute(job,{
  available=['Codex','Gemini'],
  enabled={},
  routing={auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
  paused={},
  quota={},
  jobs=[],
  reserve={},
  preferred={},
  roles={},
  mainChat=null,
  projectPreferred=null,
  hub={},
  projectId='p1',
  now=Date.now()
}={}){
  const reserves=Object.fromEntries(Object.entries(reserve).filter(([name])=>!job?.ignoreReserve?.includes(name)))
  const effective=allowance(quota,jobs,job.id)
  const permitted=candidates(available.filter(n=>enabled[n]!==false),routing,job,true)
  const capped=Boolean(hub.unknownLimit&&hub.usageDay===new Date(now).toDateString()&&hub.unknownCalls>=hub.unknownLimit)
  const pool=permitted.filter(n=>
    !paused[n]&&
    reserveAllows(effective[n],reserves[n],now)&&
    (!capped||Number.isFinite(effective[n]?.five)||Number.isFinite(effective[n]?.week)||Number.isFinite(effective[n]?.planRemaining))
  )
  const stats=learn(jobs)
  const tiers=devTiers(stats)
  const preferredDefault=job?.defaultLlm&&available.includes(job.defaultLlm)?job.defaultLlm:projectPreferred||mainChat?.name
  const rows=recommend(pool,stats,effective,job,{...preferred,...roles})
  const request={...job,strategy:job.strategy||routing.strategy,weights:routing.weights,now}
  const ranked=prioritize(balance(rows,request,effective,preferredDefault,jobs,tiers),request,effective,reserves)
  if(!job.prompt||job.chat||smallTalk(job.prompt)||explainOnly(job.prompt)||job.category==='architecture')return ranked
  const role=job.category==='review'?'검토':'개발'
  return deferDenied(ranked,deniedRecently(jobs.filter(j=>(j.projectId??projectId)===projectId),role,now))
}

function makeTierHistory(now){
  const oldAt=now-48*3600*1000
  const jobs=[]
  for(let i=0;i<10;i++){
    const at=oldAt-i*1000
    jobs.push({
      id:'g-'+i,projectId:'p1',date:at,started:at,finished:at+500,
      status:'완료',applied:true,validation:{ok:true,tests:{ran:true,ok:true}},
      prompt:'기능 구현',mode:'Auto',
      steps:[{name:'Gemini',role:'개발',category:'general',status:'완료',started:at,finished:at+500}]
    })
    jobs.push({
      id:'c-'+i,projectId:'p1',date:at-500,started:at-500,finished:at,
      status:'완료',grade:{result:'fail'},
      prompt:'기능 구현',mode:'Auto',
      steps:[{name:'Codex',role:'개발',category:'general',status:'완료',started:at-500,finished:at}]
    })
  }
  return jobs
}

async function bootApp(t,{lang='ko',state,onRequest}){
  const {window}=new JSDOM(HTML,{url:state.remote?'https://anthias.example/':'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  if(state.remote)window.sessionStorage.setItem('anthias.access','r'.repeat(32))
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}

  const requests=[]
  const fetch=async(url,init={})=>{
    const method=(init.method||'GET').toUpperCase()
    const body=typeof init.body==='string'?JSON.parse(init.body):undefined
    const entry={url,method,body,headers:init.headers||{}}
    requests.push(entry)
    if(onRequest){
      const custom=await onRequest(entry)
      if(custom!==undefined)return custom
    }
    if(method==='POST'){
      if(url==='/jobs')return Response.json({id:'new-job',status:'실행 중'},{status:202})
      return Response.json({ok:true},{status:200})
    }
    return Response.json(state)
  }

  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,fetch
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,v] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v})
  t.after(async()=>{
    const err=window.document.querySelector('#error')
    if(err?.textContent)err.click()
    await delay(10)
    for(const [k,d] of old){
      if(d)Object.defineProperty(globalThis,k,d)
      else delete globalThis[k]
    }
    window.close()
  })

  const el=s=>window.document.querySelector(s)
  const all=s=>Array.from(window.document.querySelectorAll(s))
  await import('../public/app.js?preview-parity-'+(++bootSeq))
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  return {window,state,requests,el,all}
}

test('미리보기와 서버 route()는 개발 등급(tiers)이 반영된 순위가 일치한다',()=>{
  const now=Date.UTC(2026,11,25,12,0,0)
  const jobs=makeTierHistory(now)
  const stats=learn(jobs)
  const tiers=devTiers(stats)
  assert.equal(tiers.Codex,'support')
  assert.equal(tiers.Gemini,'lead')

  // Neither AI has 'ui' history; Codex has much higher quota so it would win without devTiers.
  const quota={Codex:{five:95,week:95},Gemini:{five:25,week:25}}
  const routing={auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]}
  const prompt='화면 레이아웃을 개선해 줘'
  const job={mode:'Auto',prompt,category:'ui',effort:'auto',depth:'standard'}

  const serverRanked=serverRoute(job,{available:['Codex','Gemini'],routing,quota,jobs,now})
  const state={
    remote:false,projectId:'p1',available:['Codex','Gemini'],order:['Codex','Gemini'],
    routingPolicy:routing,quota,effectiveQuota:allowance(quota,jobs),
    reserve:{},paused:{},preferred:{},stats,tiers,jobs,depth:'standard',effort:'auto'
  }
  const previewWithTiers=previewAssignment(state,{...job,now})
  const previewWithoutTiers=previewAssignment({...state,tiers:{}},{...job,now})

  assert.equal(previewWithoutTiers.rows[0].name,'Codex','개발 등급이 빠지면 Codex가 먼저 온다')
  assert.equal(serverRanked[0].name,'Gemini','서버 route()는 개발 등급으로 Gemini를 우선한다')
  assert.deepEqual(
    previewWithTiers.rows.map(r=>r.name),
    serverRanked.map(r=>r.name)
  )
  assert.equal(previewWithTiers.rows[1].tier,'support')
  assert.equal(previewWithTiers.expected?.agent,'Gemini')
})

test('미리보기와 서버 route()는 시간 비례 보존 한도와 보존 무시(ignoreReserve)에서 순위가 일치한다',()=>{
  const now=Date.UTC(2026,11,25,12,0,0)
  const hour=3600*1000
  const day=24*hour
  const routing={auto:true,fallback:true,crossReview:false,strategy:'quota',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]}
  const reserve={Codex:30,Gemini:0}
  const prompt='함수 로직을 정리해 줘'

  // 1) Far from weekly reset (6 days left): effective reserve ≈ 25.7% >= 24% -> Codex excluded
  const farQuota={
    Codex:{five:90,fiveResetAt:now+4*hour,week:24,weekResetAt:now+6*day},
    Gemini:{five:20,fiveResetAt:now+4*hour,week:20,weekResetAt:now+4*day}
  }
  const farState={
    remote:false,projectId:'p1',available:['Codex','Gemini'],order:['Gemini'],
    routingPolicy:routing,quota:farQuota,effectiveQuota:allowance(farQuota,[]),
    reserve,paused:{},preferred:{},stats:{},tiers:{},jobs:[],depth:'standard',effort:'auto'
  }
  const serverFar=serverRoute({mode:'Auto',prompt,strategy:'quota'},{available:['Codex','Gemini'],routing,quota:farQuota,reserve,now})
  const previewFar=previewAssignment(farState,{mode:'Auto',prompt,strategy:'quota',now})
  assert.deepEqual(serverFar.map(r=>r.name),['Gemini'])
  assert.deepEqual(previewFar.rows.map(r=>r.name),serverFar.map(r=>r.name))

  // 2) Near weekly reset (12 hours left): effective reserve ≈ 2.1% < 24% -> Codex allowed and leads headroom
  const nearQuota={
    Codex:{five:90,fiveResetAt:now+4*hour,week:24,weekResetAt:now+12*hour},
    Gemini:{five:20,fiveResetAt:now+4*hour,week:20,weekResetAt:now+4*day}
  }
  // Even if cached state.order was stale ['Gemini'], preview recomputes with reserveAllows(now).
  const nearState={...farState,quota:nearQuota,effectiveQuota:allowance(nearQuota,[])}
  const serverNear=serverRoute({mode:'Auto',prompt,strategy:'quota'},{available:['Codex','Gemini'],routing,quota:nearQuota,reserve,now})
  const previewNear=previewAssignment(nearState,{mode:'Auto',prompt,strategy:'quota',now})
  assert.deepEqual(serverNear.map(r=>r.name),['Codex','Gemini'])
  assert.deepEqual(previewNear.rows.map(r=>r.name),serverNear.map(r=>r.name))

  // 3) ignoreReserve restores Codex even when far from weekly reset (effective reserve >= remaining)
  const serverIgnored=serverRoute(
    {mode:'Auto',prompt,strategy:'quota',ignoreReserve:['Codex']},
    {available:['Codex','Gemini'],routing,quota:farQuota,reserve,now}
  )
  const previewIgnored=previewAssignment(farState,{mode:'Auto',prompt,strategy:'quota',ignoreReserve:['Codex'],now})
  assert.deepEqual(serverIgnored.map(r=>r.name),['Codex','Gemini'])
  assert.deepEqual(previewIgnored.rows.map(r=>r.name),serverIgnored.map(r=>r.name))
  assert.deepEqual(reservesFor(reserve,['Codex']),{Gemini:0})
  assert.deepEqual(eligiblePool(farState,{ignoreReserve:['Codex']},now),['Codex','Gemini'])
})

test('previewAssignment와 app이 넘기는 문맥에서 forecast 분할 예측이 shouldPlan·expectsSplit과 일치한다',()=>{
  const routing={auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]}
  const twoState={
    remote:false,projectId:'p1',available:['Codex','Gemini'],order:['Codex','Gemini'],
    routingPolicy:routing,quota:{Codex:{five:80,week:80},Gemini:{five:80,week:80}},
    reserve:{},paused:{},preferred:{},stats:{},tiers:{},jobs:[],depth:'standard',effort:'auto'
  }
  const oneState={
    ...twoState,
    reserve:{Gemini:90},
    quota:{Codex:{five:80,week:80},Gemini:{five:20,week:20}}
  }

  const cases=[
    {name:'데이터 설명용 동시에(단일 파일)',state:twoState,input:{mode:'Auto',prompt:'src/topo.js에 topoSort(graph)를 만들어라. 동시에 놓일 수 있는 노드는 사전순으로 놓는다.'},agents:2},
    {name:'명시적 병렬 작업 동사',state:twoState,input:{mode:'Auto',prompt:'서버와 화면을 동시에 진행해줘'},agents:2},
    {name:'복수 파일 complex 요청',state:twoState,input:{mode:'Auto',prompt:'src/a.js와 src/b.js를 수정해줘'},agents:2},
    {name:'보존 한도로 가용 AI가 1개뿐인 complex 요청',state:oneState,input:{mode:'Auto',prompt:'src/a.js와 src/b.js를 수정해줘'},agents:1},
    {name:'충돌 해결(resolve) 요청은 분할 안 함',state:twoState,input:{mode:'Auto',prompt:'src/a.js와 src/b.js를 수정해줘',resolve:true},agents:2},
    {name:'Parallel 모드(2개 가용)',state:twoState,input:{mode:'Parallel',prompt:'간단 작업'},agents:2},
    {name:'Parallel 모드(1개 가용)',state:oneState,input:{mode:'Parallel',prompt:'간단 작업'},agents:1},
    {name:'AI 직접 지정은 분할 안 함',state:twoState,input:{mode:'Codex',prompt:'두 파일을 동시에 수정해줘'},agents:1}
  ]

  for(const tc of cases){
    const preview=previewAssignment(tc.state,tc.input)
    const directForecast=forecast(preview.forecastJob,tc.state.jobs,preview.forecastOptions)
    const expectedSplit=expectsSplit({mode:tc.input.mode,prompt:tc.input.prompt,resolve:Boolean(tc.input.resolve)},tc.agents)
    assert.equal(preview.forecastOptions.agents,tc.agents,tc.name)
    assert.equal(preview.split,expectedSplit,tc.name)
    assert.equal(directForecast.split,expectedSplit,tc.name)
    assert.equal(preview.parallel,Boolean(expectedSplit),tc.name)
  }
  assert.equal(shouldPlan({mode:'Auto',prompt:'src/topo.js에 topoSort(graph)를 만들어라. 동시에 놓일 수 있는 노드는 사전순으로 놓는다.'}),false)
})

test('예상과 실제 담당이 같을 때는 숨기고, 다를 때는 작업 기록 근거에 따라 이유별 한 줄을 반환한다',()=>{
  // Hidden cases
  assert.equal(assignmentMismatch({mode:'Auto',steps:[{name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료'}]}),null)
  assert.equal(assignmentMismatch({
    mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
    steps:[
      {name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료'},
      {name:'Gemini',role:'검토',model:'gemini-4-neon',status:'완료'}
    ]
  }),null,'검토 단계만 다른 AI여도 개발 담당이 같으면 숨긴다')
  assert.equal(assignmentMismatch({
    mode:'Auto',expected:{agent:'Claude'},
    steps:[{name:'Claude',role:'개발',model:'claude-sonnet-4-6',status:'완료'}]
  }),null,'예상 모델이 비어 있는 Claude는 CLI 보고 모델 때문에 불일치로 치지 않는다')
  assert.equal(assignmentMismatch({
    mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
    steps:[{name:'Codex',role:'개발',status:'완료'}]
  }),null,'실제 모델이 기록되지 않았고 에이전트가 같으면 숨긴다')
  assert.equal(assignmentMismatch({
    mode:'Auto',status:'대기열',expected:{agent:'Codex',model:'gpt-6.2-sol'},steps:[]
  }),null,'실행 전 단계가 없으면 숨긴다')

  // Mismatch cases with evidence-based reasons
  const reasons=[
    {
      name:'실패 전환',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        steps:[
          {name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'실패',reason:'CLI 실행 실패'},
          {name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료',handoff:{from:'Codex',reason:'CLI 실행 실패'}}
        ]
      },
      code:'failover',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 실패 전환'
    },
    {
      name:'한도 도달로 전환',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        steps:[
          {name:'Codex',role:'개발',status:'한도 도달',reason:'사용 한도 도달'},
          {name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료',handoff:{from:'Codex',reason:'사용 한도 도달'}}
        ]
      },
      code:'quota_handoff',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 한도 도달로 전환'
    },
    {
      name:'인증 필요로 전환',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        steps:[
          {name:'Codex',role:'개발',status:'인증 필요',reason:'인증 필요'},
          {name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료',handoff:{from:'Codex',reason:'인증 필요'}}
        ]
      },
      code:'auth_handoff',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 인증 필요로 전환'
    },
    {
      name:'재검토 후 전환',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        steps:[
          {name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'완료'},
          {name:'Gemini',role:'수정',model:'gemini-4-neon',status:'완료',handoff:{from:'Codex',reason:'재검토 후 미충족',repair:true}}
        ]
      },
      code:'review_handoff',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 재검토 후 전환'
    },
    {
      name:'실패 후 모델 변경',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        steps:[
          {name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'실패'},
          {name:'Codex',role:'개발',model:'gpt-6.3-astra',status:'완료'}
        ]
      },
      code:'retry_model',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Codex (gpt-6.3-astra) · 실패 후 모델 변경'
    },
    {
      name:'보존 한도 제외',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        excluded:[{name:'Codex',reason:'reserve',detail:'보존 한도 적용 중'}],
        steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료'}]
      },
      code:'reserve',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 한도 변화 · 보존 한도 적용'
    },
    {
      name:'한도 소진 제외',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        excluded:[{name:'Codex',reason:'exhausted',detail:'사용 한도 소진'}],
        steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료'}]
      },
      code:'exhausted',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 한도 변화 · 한도 소진'
    },
    {
      name:'한도 일시정지 제외',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        excluded:[{name:'Codex',reason:'paused',detail:'한도 도달로 일시정지'}],
        steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료'}]
      },
      code:'paused',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 한도 변화 · 일시정지'
    },
    {
      name:'라우팅 한도 변화(동시 작업 예약량)',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        routing:{name:'Gemini',held:2,reason:'작업 적합도·잔여 한도·실행 부하'},
        steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료'}]
      },
      code:'quota_change',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 한도 변화'
    },
    {
      name:'한도 비교 실험',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        trial:{arm:'control',auto:'Codex',control:'Gemini'},
        steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료'}]
      },
      code:'trial',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 한도 비교 실험'
    },
    {
      name:'앞 작업 담당자 제외',
      job:{
        mode:'Auto',continueFrom:'prev-1',parentAuthors:['Codex'],prompt:'버그 고쳐줘',
        expected:{agent:'Codex',model:'gpt-6.2-sol'},
        steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료'}]
      },
      code:'continuation',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 앞 작업 담당자 제외'
    },
    {
      name:'근거 없는 변경은 확인되지 않음 표시',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료'}]
      },
      code:'unknown',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 이유 확인되지 않음'
    },
    {
      name:'근거 없는 모델 변경도 단정하지 않음',
      job:{
        mode:'Auto',expected:{agent:'Codex',model:'gpt-6.2-sol'},
        steps:[{name:'Codex',role:'개발',model:'gpt-6.3-astra',status:'완료'}]
      },
      code:'unknown',
      text:'예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Codex (gpt-6.3-astra) · 이유 확인되지 않음'
    }
  ]

  for(const item of reasons){
    const mismatch=assignmentMismatch(item.job)
    assert(mismatch,`mismatch missing for ${item.name}`)
    assert.equal(mismatch.code,item.code,item.name)
    assert.equal(formatAssignmentMismatch(mismatch),item.text,item.name)

    // Both direct translate(line) and formatAssignmentMismatch(mismatch, translate) must have English without Hangul.
    const enDirect=translate(item.text)
    const enFormatted=formatAssignmentMismatch(mismatch,translate)
    assert.notEqual(enDirect,item.text,`missing translation for ${item.name}`)
    assert.doesNotMatch(enDirect,/[가-힣]/,`Hangul left in direct translation: ${enDirect}`)
    assert.doesNotMatch(enFormatted,/[가-힣]/,`Hangul left in formatted translation: ${enFormatted}`)
  }
})

test('새 UI 문구 번역이 모두 존재하고 UI 코드에 개발 등급 미반영 주의 문구가 없다',()=>{
  const keys=[
    '예상 담당','실제 담당','한도 변화','실패 전환','한도 도달로 전환',
    '인증 필요로 전환','재검토 후 전환','실패 후 모델 변경','보존 한도 적용',
    '인증 만료로 제외','권한 거부로 후순위','설정에서 꺼짐','배정 정책으로 제외',
    '한도 비교 실험','앞 작업 담당자 제외','이유 확인되지 않음'
  ]
  for(const key of keys){
    const out=translate(key)
    assert.notEqual(out,key,`missing translation for key: ${key}`)
    assert.doesNotMatch(out,/[가-힣]/,`Hangul left in translation for ${key}: ${out}`)
  }
  for(const src of [HTML,APP_SRC,LANG_SRC]){
    assert.doesNotMatch(src,/개발 등급.*미반영|개발 등급을 반영하지/)
  }
})

test('웹 UI에서 미리보기·expected 전송·상세 불일치 표시·이스케이프·영어 번역이 동작한다',async t=>{
  const now=Date.UTC(2026,11,25,12,0,0)
  const historyJobs=makeTierHistory(now)
  const stats=learn(historyJobs)
  const tiers=devTiers(stats)
  const quota={Codex:{five:95,week:95},Gemini:{five:25,week:25}}
  const routing={auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]}

  const jobs=[
    {
      id:'j-same',prompt:'같은 담당 작업',mode:'Auto',session:'기본',status:'완료',date:500,started:10,finished:20,
      expected:{agent:'Gemini',model:'gemini-4-neon'},
      steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료',text:'완료'}]
    },
    {
      id:'j-failover',prompt:'실패 전환 작업',mode:'Auto',session:'기본',status:'완료',date:400,started:10,finished:20,
      expected:{agent:'Codex',model:'gpt-6.2-sol'},
      steps:[
        {name:'Codex',role:'개발',model:'gpt-6.2-sol',status:'실패',reason:'CLI 실행 실패'},
        {name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료',handoff:{from:'Codex',reason:'CLI 실행 실패'},text:'완료'}
      ]
    },
    {
      id:'j-xss',prompt:'이스케이프 확인',mode:'Auto',session:'기본',status:'완료',date:300,started:10,finished:20,
      expected:{agent:'Codex',model:'<img src=x onerror=alert(1)>'},
      steps:[{name:'Gemini',role:'개발',model:'<script>alert(2)</script>',status:'완료',text:'완료'}]
    }
  ]

  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},
    stats,tiers,slack:{},mainChat:null,
    available:['Codex','Gemini'],order:['Codex','Gemini'],
    routingPolicy:routing,quota,effectiveQuota:allowance(quota,jobs),
    reserve:{},paused:{},depth:'standard',effort:'auto',
    providers:[
      {name:'Codex',installed:true,enabled:true,ready:true,status:'사용 가능'},
      {name:'Gemini',installed:true,enabled:true,ready:true,status:'사용 가능'}
    ],
    jobs
  }

  const {window,requests,el,all}=await bootApp(t,{lang:'ko',state})

  // 1) Preview uses state.tiers (Gemini wins over Codex) and shouldPlan (no split on data-describing '동시에').
  const textarea=el('#compose textarea')
  textarea.value='화면 레이아웃을 개선해 줘. 동시에 놓일 수 있는 항목은 사전순으로 정렬한다.'
  textarea.dispatchEvent(new window.Event('input',{bubbles:true}))
  assert.match(el('#preview').textContent,/개발 · gemini-4-neon/)
  assert.doesNotMatch(el('#preview').textContent,/계획 후 세부 작업별로 다시 배정합니다/)

  // 2) Submitting Auto job sends expected({agent, model}) matching preview.
  el('#compose').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))
  for(let i=0;i<50&&!requests.some(r=>r.url==='/jobs');i++)await delay(10)
  const autoReq=requests.find(r=>r.url==='/jobs')
  assert(autoReq,'POST /jobs should be sent')
  assert.deepEqual(autoReq.body.expected,{agent:'Gemini',model:'gemini-4-neon'})

  // Wait for sending flag to clear before next submit.
  await delay(30)

  // 3) Discuss mode has no single expected developer -> omits expected.
  el('#mode').value='Discuss'
  el('#mode').dispatchEvent(new window.Event('change',{bubbles:true}))
  textarea.value='아키텍처 방안을 논의해 줘'
  textarea.dispatchEvent(new window.Event('input',{bubbles:true}))
  el('#compose').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))
  for(let i=0;i<50&&requests.filter(r=>r.url==='/jobs').length<2;i++)await delay(10)
  const discussReq=requests.filter(r=>r.url==='/jobs')[1]
  assert(discussReq,'Discuss POST /jobs should be sent')
  assert.equal('expected' in discussReq.body,false,'미리보기 단일 담당이 없으면 expected를 생략한다')

  // 4) Task detail cards: hidden when same, shown when different, HTML escaped.
  const cards=all('#jobs article')
  assert.equal(cards[0].querySelector('.detail-assignment-diff'),null)
  assert.equal(
    cards[1].querySelector('.detail-assignment-diff')?.textContent,
    '예상 담당 Codex (gpt-6.2-sol) → 실제 담당 Gemini (gemini-4-neon) · 실패 전환'
  )
  const xssNode=cards[2].querySelector('.detail-assignment-diff')
  assert(xssNode)
  assert.equal(xssNode.querySelector('img'),null)
  assert.equal(xssNode.querySelector('script'),null)
  assert.equal(
    xssNode.textContent,
    '예상 담당 Codex (<img src=x onerror=alert(1)>) → 실제 담당 Gemini (<script>alert(2)</script>) · 이유 확인되지 않음'
  )

  // 5) Direct renderAssignmentMismatch helper also escapes unsafe input.
  const container=window.document.createElement('div')
  renderAssignmentMismatch(container,jobs[2])
  assert.equal(container.querySelector('img'),null)
  assert.equal(container.querySelector('script'),null)
})

test('휴대폰의 자동 작업은 기본 AI의 모델과 추론 강도를 함께 보내고 미리보기에도 보여 준다',async t=>{
  const state={
    remote:true,grant:{direct:true,remaining:0,expires:Date.now()+3600000},projectId:'p1',project:'demo',
    available:['Codex','Gemini'],order:['Codex','Gemini'],quota:{},paused:{},depth:'standard',effort:'auto',
    routingPolicy:{auto:true,fallback:true,crossReview:false,strategy:'balanced'},jobs:[]
  }
  const {window,requests,el}=await bootApp(t,{state})
  const change=(selector,value)=>{
    el(selector).value=value
    el(selector).dispatchEvent(new window.Event('change',{bubbles:true}))
  }
  const send=async count=>{
    const box=el('#compose textarea')
    box.value='로그인 버튼 색을 바꿔 줘'
    box.dispatchEvent(new window.Event('input',{bubbles:true}))
    const shown=el('#preview').textContent
    el('#compose').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))
    for(let i=0;i<50&&requests.filter(r=>r.url==='/jobs').length<count;i++)await delay(10)
    await delay(30)
    const {mode,model,effort,defaultLlm,defaultModel,defaultEffort,expected}=requests.filter(r=>r.url==='/jobs')[count-1].body
    return {shown,sent:[mode,model,effort,defaultLlm,defaultModel,defaultEffort],expected}
  }
  change('#cd-remote-provider','Codex')
  change('#cd-remote-model','gpt-6.3-astra')
  change('#cd-remote-effort','xhigh')
  const auto=await send(1)
  assert.match(auto.shown,/개발 · gpt-6\.3-astra · xhigh/)
  assert.deepEqual(auto.sent,['Auto','','auto','Codex','gpt-6.3-astra','xhigh'])
  assert.deepEqual(auto.expected,{agent:'Codex',model:'gpt-6.3-astra'})
  // Another AI picked by hand does not take over the effort saved for the default one.
  change('#mode','Gemini')
  const other=await send(2)
  assert.doesNotMatch(other.shown,/xhigh/)
  assert.deepEqual(other.sent.slice(0,3),['Gemini','','auto'])
})

test('영어 화면에서도 작업 상세 불일치 문구에 한글이 남지 않는다',async t=>{
  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},
    stats:{},tiers:{},slack:{},mainChat:null,
    available:['Codex','Gemini'],order:['Codex','Gemini'],
    routingPolicy:{auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
    quota:{Codex:{five:80,week:80},Gemini:{five:80,week:80}},
    reserve:{},paused:{},depth:'standard',effort:'auto',
    providers:[
      {name:'Codex',installed:true,enabled:true,ready:true,status:'사용 가능'},
      {name:'Gemini',installed:true,enabled:true,ready:true,status:'사용 가능'}
    ],
    jobs:[
      {
        id:'j-en-reserve',prompt:'Update layout',mode:'Auto',session:'기본',status:'완료',date:200,started:10,finished:20,
        expected:{agent:'Codex',model:'gpt-6.2-sol'},
        excluded:[{name:'Codex',reason:'reserve',detail:'보존 한도 적용 중'}],
        steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료',text:'Done'}]
      },
      {
        id:'j-en-unknown',prompt:'Fix parser',mode:'Auto',session:'기본',status:'완료',date:100,started:10,finished:20,
        expected:{agent:'Codex',model:'gpt-6.2-sol'},
        steps:[{name:'Gemini',role:'개발',model:'gemini-4-neon',status:'완료',text:'Done'}]
      }
    ]
  }
  const {all}=await bootApp(t,{lang:'en',state})
  const lines=all('#jobs .detail-assignment-diff').map(n=>n.textContent)
  assert.deepEqual(lines,[
    'Expected Codex (gpt-6.2-sol) → Actual Gemini (gemini-4-neon) · Quota changed · Quota reserve active',
    'Expected Codex (gpt-6.2-sol) → Actual Gemini (gemini-4-neon) · Reason not confirmed'
  ])
  for(const line of lines)assert.doesNotMatch(line,/[가-힣]/)
})
