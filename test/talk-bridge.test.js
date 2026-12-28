import test from 'node:test'
import assert from 'node:assert/strict'
import {runBridge} from '../bridge.mjs'
import {filterTalkParticipants} from '../server/talk/talk.js'

const id='11111111-2222-4333-8444-555555555555'
const defaultTalkJob={
  id,projectId:'p',session:'기본',mode:'Talk',talkStyle:'opinions',talkLevel:'auto',status:'완료',
  steps:[
    {name:'Codex',role:'토의 의견',status:'완료',model:'gpt-6.2-sol',effort:'medium',text:'짧게 쓰자'},
    {name:'Grok',role:'토의 의견',status:'완료',effort:'CLI 기본값',text:'길게 쓰자'},
  ],
}

async function bridge(args,{job=defaultTalkJob,post,available=['Codex','Grok'],remote=false,sourceDirty,worker=false}={}){
  let out='',err='',postBody
  const requests=[]
  const code=await runBridge(args,{
    baseUrl:'http://127.0.0.1:4317',apiKey:'',localKey:'',worker,
    sleep:async()=>{},stdout:{write:text=>{out+=text}},stderr:{write:text=>{err+=text}},
    fetchImpl:async(url,init={})=>{
      const path=new URL(url).pathname
      const method=init.method||'GET'
      const body=init.body?JSON.parse(init.body):undefined
      requests.push({method,path,body})
      if(path==='/state')return Response.json({projectId:'p',project:'test',available,remote,sourceDirty,jobs:job?[job]:[]})
      if(path==='/jobs'||path==='/talk/extend'){
        postBody=body
        return post?post(body):Response.json({id,status:'실행 중'},{status:202})
      }
      return Response.json({},{status:404})
    },
  })
  return {code,out,err,postBody,requests}
}

test('ask --mode Talk는 기본값 opinions·auto를 보내고 미커밋 경고를 띄우지 않는다',async()=>{
  const res=await bridge(['ask','--mode','Talk','변수','이름','규칙'],{sourceDirty:{count:4,files:['a.js']}})
  assert.equal(res.code,0,res.err)
  assert.equal(res.postBody.mode,'Talk')
  assert.equal(res.postBody.talkStyle,'opinions')
  assert.equal(res.postBody.talkLevel,'auto')
  assert.equal(res.postBody.prompt,'변수 이름 규칙')
  assert.doesNotMatch(res.err,/경고:/)
  assert.match(res.out,/\[완료\] Talk · Codex, Grok/)

  const literal=await bridge(['ask','--mode','Talk','--','--talk-style','critique','질문'])
  assert.equal(literal.code,0,literal.err)
  assert.equal(literal.postBody.talkStyle,'opinions')
  assert.equal(literal.postBody.talkLevel,'auto')
  assert.equal(literal.postBody.prompt,'--talk-style critique 질문')
})

test('--talk-style과 --talk-level의 모든 허용값을 서버 필드로 전달한다',async()=>{
  for(const [flags,talkStyle,talkLevel] of [
    [['--talk-style','opinions'],'opinions','auto'],
    [['--talk-style=critique'],'critique','auto'],
    [['--talk-level','auto'],'opinions','auto'],
    [['--talk-level','light'],'opinions','light'],
    [['--talk-level=balanced'],'opinions','balanced'],
    [['--talk-level','deep'],'opinions','deep'],
    [['--talk-style','critique','--talk-level','deep'],'critique','deep'],
    [['--talk-level=light','--talk-style=opinions'],'opinions','light'],
  ]){
    const res=await bridge(['ask','--mode','Talk',...flags,'이','주제를','토의해','줘'])
    assert.equal(res.code,0,flags.join(' ')+': '+res.err)
    assert.equal(res.postBody.mode,'Talk')
    assert.equal(res.postBody.talkStyle,talkStyle)
    assert.equal(res.postBody.talkLevel,talkLevel)
    assert.equal(res.postBody.prompt,'이 주제를 토의해 줘')
  }

  // Flags placed after the prompt still parse without leaking into prompt.
  const trailing=await bridge(['ask','--mode','Talk','답변','검토해','줘','--talk-style','critique','--talk-level','balanced'])
  assert.equal(trailing.code,0,trailing.err)
  assert.equal(trailing.postBody.talkStyle,'critique')
  assert.equal(trailing.postBody.talkLevel,'balanced')
  assert.equal(trailing.postBody.prompt,'답변 검토해 줘')
})

test('잘못된 --talk-style·--talk-level 값이나 다른 명령·모드 사용은 요청 전에 거절한다',async()=>{
  const cases=[
    [['ask','--mode','Talk','--talk-style','debate','질문'],/--talk-style은 opinions\|critique/],
    [['ask','--mode','Talk','--talk-style=','질문'],/--talk-style은 opinions\|critique/],
    [['ask','--mode','Talk','--talk-style','--talk-level','deep','질문'],/--talk-style은 opinions\|critique/],
    [['ask','--mode','Talk','--talk-style'],/값이 필요한 옵션: --talk-style/],
    [['ask','--mode','Talk','--talk-level','max','질문'],/--talk-level은 auto\|light\|balanced\|deep/],
    [['ask','--mode','Talk','--talk-level','high','질문'],/--talk-level은 auto\|light\|balanced\|deep/],
    [['ask','--mode','Talk','--talk-level=','질문'],/--talk-level은 auto\|light\|balanced\|deep/],
    [['ask','--mode','Talk','--talk-level'],/값이 필요한 옵션: --talk-level/],
    [['ask','--talk-style','critique','질문'],/--talk-style은 ask --mode Talk에서만/],
    [['ask','--talk-level','deep','질문'],/--talk-level은 ask --mode Talk에서만/],
    [['ask','--mode','Auto','--talk-style','opinions','질문'],/--talk-style은 ask --mode Talk에서만/],
    [['ask','--mode','Discuss','--talk-level','light','질문'],/--talk-level은 ask --mode Talk에서만/],
    [['ask','--mode','Chat','--talk-level','balanced','안녕'],/--talk-level은 ask --mode Talk에서만/],
    [['status',id,'--talk-style','opinions'],/--talk-style은 ask --mode Talk에서만/],
    [['sessions','--talk-level','deep'],/--talk-level은 ask --mode Talk에서만/],
    [['ask','--mode','Talk','--continue','질문'],/--continue는 개발 작업에서/],
  ]
  for(const [args,pattern] of cases){
    const res=await bridge(args)
    assert.equal(res.code,2,args.join(' '))
    assert.match(res.err,pattern,args.join(' '))
    assert.equal(res.requests.length,0,args.join(' '))
  }
})

test('도움말에 Talk 모드와 --talk-style·--talk-level 옵션이 표시된다',async()=>{
  const res=await bridge(['--help'])
  assert.equal(res.code,0)
  assert.match(res.out,/--mode [^\n]*\|Talk/)
  assert.match(res.out,/--talk-style opinions\|critique/)
  assert.match(res.out,/--talk-level auto\|light\|balanced\|deep/)
})

test('서버가 409를 반환하면 이유를 사용자에게 그대로 출력한다',async()=>{
  const reasons=[
    {error:'talk_single_ai',reason:'토의에 참여할 수 있는 AI가 1개뿐이라 여러 의견을 받을 수 없습니다. 적대적 검토(critique)를 사용하세요.'},
    {error:'talk_no_answer',reason:'이 대화에 검토할 AI 답변이 없습니다. 먼저 대화로 답변을 받은 뒤 다시 요청하세요.'},
  ]
  for(const payload of reasons){
    for(const extra of [[],['--json']]){
      const res=await bridge(['ask','--mode','Talk',...extra,'이름 규칙 토의'],{
        post:()=>Response.json(payload,{status:409})
      })
      assert.equal(res.code,1)
      assert.equal(res.out,'')
      assert.equal(res.err,payload.reason+'\n')
    }
  }

  const withMessage=await bridge(['ask','--mode','Talk','이름 규칙 토의'],{
    post:()=>Response.json({error:'talk_conflict',message:'지금은 토의를 시작할 수 없습니다.'},{status:409})
  })
  assert.equal(withMessage.code,1)
  assert.equal(withMessage.out,'')
  assert.equal(withMessage.err,'지금은 토의를 시작할 수 없습니다.\n')
})

test('status는 Talk의 각 발언 step에 실제 model·effort를 작게 표시하고 Grok은 CLI 기본값으로 보여 준다',async()=>{
  const opinionsJob={
    id,projectId:'p',session:'기본',mode:'Talk',talkStyle:'opinions',talkLevel:'balanced',status:'완료',
    steps:[
      {name:'Codex',role:'토의 의견',status:'완료',model:'gpt-6.2-sol',effort:'medium',text:'의견 1'},
      {name:'Claude',role:'토의 의견',status:'완료',effort:'medium',text:'의견 2'},
      {name:'Gemini',role:'토의 의견',status:'완료',model:'gemini-4-neon',effort:'high',text:'의견 3'},
      {name:'Grok',role:'토의 의견',status:'완료',effort:'CLI 기본값',text:'의견 4'},
      {name:'Grok',role:'토의 의견',status:'완료',model:'grok-4',effort:'CLI 기본값',text:'의견 5'},
    ],
  }
  const res=await bridge(['status',id],{job:opinionsJob})
  assert.equal(res.code,0,res.err)
  assert.deepEqual(res.out.trim().split('\n'),[
    `[완료] 기본 · Talk · ${id} · 미충족 0건`,
    '- Codex · 토의 의견 · 완료 (gpt-6.2-sol · medium)',
    '- Claude · 토의 의견 · 완료 (medium)',
    '- Gemini · 토의 의견 · 완료 (gemini-4-neon · high)',
    '- Grok · 토의 의견 · 완료 (CLI 기본값)',
    '- Grok · 토의 의견 · 완료 (grok-4 · CLI 기본값)',
  ])

  const json=JSON.parse((await bridge(['status',id,'--json'],{job:opinionsJob})).out)
  assert.deepEqual(json.steps,[
    {name:'Codex',role:'토의 의견',status:'완료',model:'gpt-6.2-sol',effort:'medium'},
    {name:'Claude',role:'토의 의견',status:'완료',effort:'medium'},
    {name:'Gemini',role:'토의 의견',status:'완료',model:'gemini-4-neon',effort:'high'},
    {name:'Grok',role:'토의 의견',status:'완료',effort:'CLI 기본값'},
    {name:'Grok',role:'토의 의견',status:'완료',model:'grok-4',effort:'CLI 기본값'},
  ])

  const critiqueJob={
    id,projectId:'p',session:'기본',mode:'Talk',talkStyle:'critique',talkLevel:'deep',status:'완료',
    note:'단일 AI 검토(역할 분담)',
    steps:[
      {name:'Codex',role:'토의 의견',talkPart:'비판',status:'완료',model:'gpt-6.3-astra',effort:'high',text:'반례'},
      {name:'Codex',role:'토의 의견',talkPart:'수정 답변',status:'완료',model:'gpt-6.2-sol',effort:'high',text:'수정'},
    ],
  }
  const critiqueRes=await bridge(['status',id],{job:critiqueJob})
  assert.equal(critiqueRes.code,0,critiqueRes.err)
  assert.deepEqual(critiqueRes.out.trim().split('\n'),[
    `[완료] 기본 · Talk · ${id} · 미충족 0건`,
    '- Codex · 토의 의견 · 비판 · 완료 (gpt-6.3-astra · high)',
    '- Codex · 토의 의견 · 수정 답변 · 완료 (gpt-6.2-sol · high)',
    '참고: 단일 AI 검토(역할 분담)',
  ])

  const critiqueJson=JSON.parse((await bridge(['status',id,'--json'],{job:critiqueJob})).out)
  assert.deepEqual(critiqueJson.steps,[
    {name:'Codex',role:'토의 의견',status:'완료',talkPart:'비판',model:'gpt-6.3-astra',effort:'high'},
    {name:'Codex',role:'토의 의견',status:'완료',talkPart:'수정 답변',model:'gpt-6.2-sol',effort:'high'},
  ])
})

test('status는 model·effort가 없는 예전 작업과 불완전한 step도 오류 없이 출력한다',async()=>{
  const legacyTalk={
    id,projectId:'p',session:'기본',mode:'Talk',status:'완료',
    steps:[
      {name:'Codex',role:'토의 의견',status:'완료',text:'예전 의견'},
      {name:'Claude',role:'토의 의견',status:'완료',model:null,effort:'',text:'예전 의견 2'},
      {name:'Grok',role:'토의 의견',status:'완료',text:'예전 Grok 의견'},
    ],
  }
  const res=await bridge(['status',id],{job:legacyTalk})
  assert.equal(res.code,0,res.err)
  assert.deepEqual(res.out.trim().split('\n'),[
    `[완료] 기본 · Talk · ${id} · 미충족 0건`,
    '- Codex · 토의 의견 · 완료',
    '- Claude · 토의 의견 · 완료',
    '- Grok · 토의 의견 · 완료 (CLI 기본값)',
  ])
  assert.doesNotMatch(res.out,/undefined|null|\(\)/)

  const json=JSON.parse((await bridge(['status',id,'--json'],{job:legacyTalk})).out)
  assert.deepEqual(json.steps,[
    {name:'Codex',role:'토의 의견',status:'완료'},
    {name:'Claude',role:'토의 의견',status:'완료'},
    {name:'Grok',role:'토의 의견',status:'완료',effort:'CLI 기본값'},
  ])

  const empty=await bridge(['status',id],{job:{id,projectId:'p',session:'기본',mode:'Talk',status:'대기열',steps:[]}})
  assert.equal(empty.code,0,empty.err)
  assert.match(empty.out,/^\[대기열\] 기본 · Talk/)
})

test('ask 결과는 비판과 수정 답변을 구분하고 --json은 발언별 model·effort와 전문을 담는다',async()=>{
  const long='반례 '+'가'.repeat(300)
  const job={
    id,projectId:'p',session:'기본',mode:'Talk',talkStyle:'critique',talkLevel:'auto',status:'완료',
    steps:[
      {name:'Grok',role:'토의 의견',talkPart:'비판',status:'완료',effort:'CLI 기본값',text:long},
      {name:'Codex',role:'토의 의견',talkPart:'수정 답변',status:'완료',model:'gpt-6.2-sol',effort:'medium',text:'고친 답'},
    ],
  }
  const res=await bridge(['ask','--mode','Talk','--talk-style','critique','봐 줘'],{job})
  assert.equal(res.code,0,res.err)
  assert.match(res.out,/^- Grok 비판 · 완료 · 반례 /m)
  assert.match(res.out,/--- 수정 답변 \(Codex\) ---\n고친 답/)
  assert.ok(!res.out.includes(long))
  const {steps}=JSON.parse((await bridge(['ask','--mode','Talk','--talk-style','critique','--json','봐 줘'],{job})).out)
  assert.deepEqual(steps,[
    {name:'Grok',role:'토의 의견',talkPart:'비판',status:'완료',effort:'CLI 기본값',text:long},
    {name:'Codex',role:'토의 의견',talkPart:'수정 답변',status:'완료',model:'gpt-6.2-sol',effort:'medium',text:'고친 답'},
  ])
})

test('사용자가 토의에 보탠 의견은 AI의 답변이 아니라 사용자 발언으로 출력한다',async()=>{
  const said={role:'user',speaker:'사용자',round:2,steerId:'s1',status:'완료',text:'짧은 이름만 보자',usage:{input:0,output:0,usd:0}}
  // Stopped right after the user spoke, so the user's words are the last finished step.
  const job={...defaultTalkJob,status:'중단',steps:[...defaultTalkJob.steps,said,{name:'Codex',role:'토의 의견',round:2,status:'중단'}]}
  const status=await bridge(['status',id],{job})
  assert.match(status.out,/^- 사용자 · 토의에 보탠 의견 · 완료$/m)
  assert.deepEqual(JSON.parse((await bridge(['status',id,'--json'],{job})).out).steps[2],{role:'user',status:'완료',speaker:'사용자'})

  const waited=await bridge(['wait',id],{job})
  assert.match(waited.out,/^\[중단\] Talk · Codex, Grok · /)
  assert.match(waited.out,/^- 사용자 토의에 보탠 의견 · 완료 · 짧은 이름만 보자$/m)
  assert.match(waited.out,/--- 토의 의견 \(Grok\) ---\n길게 쓰자/)
  const json=JSON.parse((await bridge(['wait',id,'--json'],{job})).out)
  assert.equal(json.reply,'길게 쓰자')
  assert.deepEqual(json.agents,['Codex','Grok'])
  assert.deepEqual(json.steps[2],{role:'user',status:'완료',speaker:'사용자',text:'짧은 이름만 보자'})
  for(const {out} of [status,waited])assert.doesNotMatch(out,/undefined/)
})

test('기존 모드의 요청 필드와 status 동작은 바뀌지 않는다',async()=>{
  for(const [mode,expected] of [['Auto',{mode:'Auto'}],['Discuss',{mode:'Discuss'}],['Chat',{chat:true}]]){
    const res=await bridge(['ask','--mode',mode,'질문'],{
      job:{id,projectId:'p',session:'기본',mode:mode==='Chat'?'Codex':mode,status:'완료',steps:[{name:'Codex',role:'개발',status:'완료',text:'끝'}]}
    })
    assert.equal(res.code,0,res.err)
    for(const [key,val] of Object.entries(expected))assert.equal(res.postBody[key],val)
    assert.equal('talkStyle' in res.postBody,false)
    assert.equal('talkLevel' in res.postBody,false)
  }

  // Completed non-Talk job still shows only the last step, with the same three fields as before.
  const multiAuto={
    id,projectId:'p',session:'기본',mode:'Review',status:'완료',
    steps:[
      {name:'Codex',role:'개발',status:'완료',model:'gpt-6.2-sol',effort:'medium',text:'개발'},
      {name:'Claude',role:'검토',status:'완료',model:'claude-sonnet',effort:'high',text:'검토'},
    ],
  }
  const st=await bridge(['status',id],{job:multiAuto})
  assert.equal(st.code,0,st.err)
  assert.deepEqual(st.out.trim().split('\n'),[
    `[완료] 기본 · Review · ${id} · 미충족 0건`,
    '- Claude · 검토 · 완료',
  ])
  assert.deepEqual(JSON.parse((await bridge(['status',id,'--json'],{job:multiAuto})).out).steps,[{name:'Claude',role:'검토',status:'완료'}])

  // Failed Talk job retry command preserves Talk flags unless talkPicks is set.
  const failedTalk={
    id,projectId:'p',session:'기본',mode:'Talk',talkStyle:'critique',talkLevel:'deep',status:'중단',
    guidance:{reason:'실행 실패',actions:['retry']},steps:[],
  }
  const retryable=await bridge(['status',id],{job:failedTalk})
  assert.equal(retryable.code,0,retryable.err)
  assert.match(retryable.out,/다시 실행 예시: node bridge\.mjs ask --mode Talk --talk-style critique --talk-level deep/)

  const withPicks=await bridge(['status',id],{job:{...failedTalk,talkPicks:{Codex:{effort:'xhigh'}}}})
  assert.equal(withPicks.code,0,withPicks.err)
  assert.match(withPicks.out,/웹 화면에서 할 수 있는 일 · 다시 실행/)
  assert.doesNotMatch(withPicks.out,/다시 실행 예시/)
})

// Entries written by the real threshold check.
const talkExcluded=()=>filterTalkParticipants(['Codex','Grok'],{reserve:{Codex:30,Grok:30},talkLevel:'deep',
  quota:{Codex:{five:20,fiveResetAt:Date.now()+5*3600000},Grok:{}}}).excluded

test('status는 토의 문턱으로 빠진 AI와 이유를 보존 제외와 구분해 보여 준다',async()=>{
  const excluded=[...talkExcluded(),{name:'Claude',reason:'reserve',detail:'보존 한도 적용 중'}]
  const res=await bridge(['status',id],{job:{...defaultTalkJob,excluded}})
  assert.equal(res.code,0,res.err)
  assert.deepEqual(res.out.split('\n').filter(line=>line.startsWith('빠진 AI')),[
    '빠진 AI · Codex · 토의에서 제외 · 토의 예상 사용량 3%p를 쓰면 보존 기준 아래로 내려감',
    '빠진 AI · Grok · 토의에서 제외 · 잔여량 미확인으로 보존 한도 적용',
    '빠진 AI · Claude · 보존 한도로 이번 작업에서 제외',
  ])
  assert.deepEqual(JSON.parse((await bridge(['status',id,'--json'],{job:{...defaultTalkJob,excluded}})).out).excluded,excluded)

  const older=await bridge(['status',id])
  assert.equal(older.code,0,older.err)
  assert.doesNotMatch(older.out,/빠진 AI/)
  assert.equal('excluded' in JSON.parse((await bridge(['status',id,'--json'])).out),false)
})

test('참여자가 부족해 409를 받으면 서버의 이유와 critique 안내를 그대로 출력한다',async()=>{
  const excluded=talkExcluded()
  const reason=`토의 참여 기준을 충족하는 AI가 2개 미만이라 여러 의견을 받을 수 없습니다. 빠진 AI: ${excluded.map(e=>`${e.name}(${e.detail})`).join(', ')}. 적대적 검토(critique)를 사용하세요.`
  for(const extra of [[],['--json']]){
    const res=await bridge(['ask','--mode','Talk',...extra,'이름 규칙 토의'],{post:()=>Response.json({error:'talk_quota',reason,excluded},{status:409})})
    assert.equal(res.code,1)
    assert.equal(res.out,'')
    assert.equal(res.err,reason+'\n')
  }
})

test('talk-extend는 원본 ID로 연장을 요청하고 새 작업 ID를 출력한다',async()=>{
  const result=await bridge(['talk-extend',id,'--json'],{post:()=>Response.json({id:'next',status:'실행 중'},{status:202})})
  assert.equal(result.code,0)
  assert.deepEqual(result.requests.at(-1),{method:'POST',path:'/talk/extend',body:{jobId:id}})
  assert.equal(JSON.parse(result.out).id,'next')
  assert.equal((await bridge(['talk-extend'])).code,2)
  const worker=await bridge(['talk-extend',id],{worker:true})
  assert.equal(worker.code,2)
  assert.deepEqual(worker.requests,[])
})
