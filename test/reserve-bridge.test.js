import test from 'node:test'
import assert from 'node:assert/strict'
import {parseArgs,runBridge} from '../bridge.mjs'
import {estimatedHold} from '../server/ai/usage-estimate.js'

const id='11111111-2222-4333-8444-555555555555'
const parentId='66666666-7777-4888-8999-000000000000'
const done={projectId:'p',session:'기본',status:'완료',mode:'Auto',steps:[{name:'Codex',role:'개발',status:'완료',text:'끝'}]}
const parent={...done,id:parentId,date:1,changed:true,baseCommit:'b',dir:'/work/a'}

// A fake server that checks ignoreReserve the way POST /jobs does.
async function bridge(args,{available=['Codex','Grok'],job=done,remote=false,sourceDirty,now=Date.now}={}){
  let out='',err='',body,errAtSubmit
  const code=await runBridge(args,{baseUrl:'http://127.0.0.1:4317',apiKey:'',localKey:'',worker:false,sleep:async()=>{},now,
    stdout:{write:text=>{out+=text}},stderr:{write:text=>{err+=text}},
    fetchImpl:async(url,init)=>{
      const path=new URL(url).pathname
      if(path==='/state')return Response.json({projectId:'p',project:'test',available,remote,sourceDirty,jobs:[{...job,id},{...parent,remote}]})
      if(path==='/diff/'+parentId)return Response.json({diff:'diff --git a/x b/x\n'})
      assert.equal(path,'/jobs')
      errAtSubmit=err
      body=JSON.parse(init.body)
      if(body.ignoreReserve?.some(name=>!available.includes(name)))
        return Response.json({error:'invalid_ignore_reserve',reason:'서버 거부 이유'},{status:400})
      return Response.json({id},{status:202})
    }})
  return {code,out,err,body,errAtSubmit}
}

test('미커밋 변경이 있으면 ask가 전송 전 stderr로 한 번 경고하고 결과까지 받는다',async()=>{
  const prompt='코드를 고쳐 줘'
  const warning='경고: 원본에 커밋하지 않은 변경 7개가 있습니다. AI는 마지막 커밋 기준으로 작업하고, 반영 전에 정리해야 합니다.'
  for(const mode of ['Auto','Review','Parallel']){
    const remote=mode==='Parallel'
    const sourceDirty=remote?{count:7}:{count:7,files:['private.txt']}
    const {code,out,err,body,errAtSubmit}=await bridge(['ask','--json','--mode',mode,prompt],{remote,sourceDirty})
    assert.equal(code,0,err)
    assert.equal(errAtSubmit.trim(),warning)
    assert.equal(err.match(/경고:/g).length,1)
    assert.equal(body.prompt,prompt)
    assert.equal(body.mode,mode)
    assert.equal(JSON.parse(out).id,id)
    assert.doesNotMatch(out,/경고/)
  }
})

test('미커밋 경고는 --quiet-dirty, 대화·논의·읽기 전용, 변경 0건에서 생략한다',async()=>{
  const edit='코드를 고쳐 줘'
  for(const [mode,prompt,count,options=[]] of [
    ['Auto',edit,3,['--quiet-dirty']],['Chat',edit,3],['Discuss',edit,3],
    ['Review','Do not modify any files. Audit server.js.',3],['Parallel',edit,0]
  ]){
    const {code,out,err,body}=await bridge(['ask','--json','--mode',mode,...options,prompt],{sourceDirty:{count}})
    assert.equal(code,0,err)
    assert.doesNotMatch(err,/경고/)
    assert.equal(body.prompt,prompt)
    assert.equal('quiet-dirty' in body,false)
    assert.equal(JSON.parse(out).id,id)
  }
})

test('ask는 요청 앞뒤의 --repair와 --recover를 값 없이 읽고 지정한 필드만 보낸다',async()=>{
  for(const [args,expected] of [
    [['고쳐','줘'],{}],
    [['--repair','고쳐','줘'],{repair:true}],
    [['고쳐','줘','--recover'],{recover:true}],
    [['--recover','고쳐','줘','--repair'],{repair:true,recover:true}],
  ]){
    const {code,err,body}=await bridge(['ask','--mode','Auto',...args])
    assert.equal(code,0,err)
    assert.equal(body.prompt,'고쳐 줘')
    for(const key of ['repair','recover']){
      assert.equal(key in body,key in expected)
      assert.equal(body[key],expected[key])
    }
    assert.doesNotMatch(err,/경고/)
  }
})

test('ask --continue는 자동 선택과 ID 지정 모두 이번 요청의 검증·복구 옵션을 보낸다',async()=>{
  for(const args of [['--continue'],['--continue',parentId]]){
    const {code,err,body}=await bridge(['ask',...args,'--repair','--recover','더 고쳐 줘'])
    assert.equal(code,0,err)
    assert.equal(body.continueFrom,parentId)
    assert.equal(body.prompt,'더 고쳐 줘')
    assert.equal(body.repair,true)
    assert.equal(body.recover,true)
  }
})

test('원격 ask는 지정한 옵션만 stderr에 경고하고 두 필드 없이 요청을 완료한다',async()=>{
  for(const args of [['--repair'],['--recover'],['--continue','--repair','--recover']]){
    const {code,out,err,body}=await bridge(['ask','--json','--mode','Auto',...args,'고쳐 줘'],{remote:true})
    assert.equal(code,0,err)
    assert.equal(JSON.parse(out).id,id)
    assert.equal(body.prompt,'고쳐 줘')
    if(args.includes('--continue'))assert.equal(body.continueFrom,parentId)
    for(const key of ['repair','recover']){
      assert.equal(key in body,false)
      assert.equal(err.includes('경고: 원격 연결에서는 서버가 --'+key+' 옵션을 무시합니다.'),args.includes('--'+key))
    }
  }
})

test('검증·복구 옵션은 ask에서만 값 없이 사용한다',async()=>{
  for(const flag of ['--repair','--recover']){
    assert.throws(()=>parseArgs(['ask',flag+'=false','요청']),/값 없이/)
    assert.equal((await bridge(['sessions',flag])).code,2)
  }
  const {out}=await bridge(['ask','--help'])
  assert.match(out,/--repair: .*npm test.*재검사/)
  assert.match(out,/--recover: .*재시작.*복구 대기/)
  assert.match(out,/기본 꺼짐.*--continue/)
  assert.match(out,/원격.*두 옵션.*무시/)
})

for(const [label,args,ignoreReserve,prompt] of [
  ['이름 하나',['--ignore-reserve','Codex','고쳐 줘'],['Codex'],'고쳐 줘'],
  ['여러 이름의 공백·중복·대소문자 정리',['--ignore-reserve',' Codex, grok,,Codex ','고쳐 줘'],['Codex','Grok'],'고쳐 줘'],
  ['따옴표 없이 쉼표 뒤를 띄운 목록',['--ignore-reserve','Codex,','Grok','고쳐 줘'],['Codex','Grok'],'고쳐 줘'],
  ['반복한 옵션은 합친다',['--ignore-reserve=Codex','--ignore-reserve','Grok','고쳐 줘'],['Codex','Grok'],'고쳐 줘'],
  ['이름 없이 본문',['--ignore-reserve','고쳐 줘'],['Codex','Grok'],'고쳐 줘'],
  ['AI 이름으로 시작하는 한 덩어리 본문',['--ignore-reserve','Codex, Grok 결과를 비교해 줘'],['Codex','Grok'],'Codex, Grok 결과를 비교해 줘'],
  ['이름 없이 다른 옵션',['--ignore-reserve','--mode','Review','고쳐 줘'],['Codex','Grok'],'고쳐 줘'],
  ['이름 없이 -- 구분',['--ignore-reserve','--','Codex','설명'],['Codex','Grok'],'Codex 설명'],
  ['이름 없이 맨 끝',['고쳐 줘','--ignore-reserve'],['Codex','Grok'],'고쳐 줘'],
  ['= 형식',['--ignore-reserve=Codex, Grok','고쳐 줘'],['Codex','Grok'],'고쳐 줘'],
  ['= 형식 뒤의 AI 이름은 본문',['--ignore-reserve=Grok','Codex','설명'],['Grok'],'Codex 설명'],
])test('ask --ignore-reserve · '+label,async()=>{
  const {code,err,body}=await bridge(['ask',...args])
  assert.equal(code,0,err)
  assert.deepEqual(body.ignoreReserve,ignoreReserve)
  assert.equal(body.prompt,prompt)
  assert.match(err,new RegExp('보존 한도 무시: '+ignoreReserve.join(', ')))
})

test('옵션이 없으면 ignoreReserve를 보내지 않는다',async()=>{
  const {code,err,body}=await bridge(['ask','Codex','고쳐 줘'])
  assert.equal(code,0,err)
  assert.equal('ignoreReserve' in body,false)
  assert.equal(body.prompt,'Codex 고쳐 줘')
  assert.doesNotMatch(err,/보존 한도/)
})

test('--continue, --mode, --timeout, --session, --json과 함께 동작한다',async()=>{
  for(const args of [
    ['--continue','--ignore-reserve','--mode','Review','--timeout','5','--session','기본','--json','더 고쳐 줘'],
    ['--mode=Review','--timeout=5','--json','--ignore-reserve','--continue',parentId,'더 고쳐 줘'],
  ]){
    const {code,out,err,body}=await bridge(['ask',...args])
    assert.equal(code,0,err)
    assert.equal(body.continueFrom,parentId)
    assert.equal(body.mode,'Review')
    assert.equal(body.session,'기본')
    assert.equal(body.prompt,'더 고쳐 줘')
    assert.deepEqual(body.ignoreReserve,['Codex','Grok'])
    assert.equal(JSON.parse(out).id,id)
  }
  const chat=await bridge(['ask','--mode','Chat','--ignore-reserve','Grok','안녕'])
  assert.equal(chat.body.chat,true)
  assert.deepEqual(chat.body.ignoreReserve,['Grok'])
  // The timeout still applies.
  const slow=await bridge(['ask','--ignore-reserve','--timeout','0.01','고쳐 줘'],{job:{...done,status:'실행 중'}})
  assert.equal(slow.code,3)
  assert.equal(parseArgs(['ask','--ignore-reserve','--timeout','5','x']).timeout,'5')
})

test('사용할 수 없는 이름은 서버의 400을 어떤 이름이 문제인지와 함께 보여 준다',async()=>{
  for(const [args,name] of [[['--ignore-reserve=Codex,Codx'],'Codx'],[['--ignore-reserve','Claude'],'Claude']]){
    const {code,err,body}=await bridge(['ask',...args,'고쳐 줘'])
    assert.equal(code,1)
    assert.ok(body.ignoreReserve.includes(name))
    assert.match(err,new RegExp('사용할 수 없는 AI 이름이 있습니다: '+name+'\\n사용 가능한 AI: Codex, Grok'))
    assert.doesNotMatch(err,/작업 ID/)
  }
})

test('빈 이름, 다른 명령, 사용 가능한 AI가 없는 경우는 요청을 보내지 않는다',async()=>{
  for(const [args,options,code,message] of [
    [['ask','--ignore-reserve=','고쳐 줘'],{},2,/AI 이름을 적으세요/],
    [['ask','--ignore-reserve','Codex'],{},2,/요청 내용이 필요합니다/],
    [['status',id,'--ignore-reserve'],{},2,/ask에서만/],
    [['ask','--ignore-reserve','고쳐 줘'],{available:[]},1,/무시할 수 있는 AI가 없습니다/],
  ]){
    const result=await bridge(args,options)
    assert.equal(result.code,code)
    assert.match(result.err,message)
    assert.equal(result.body,undefined)
  }
})

test('도움말에 이름 구분 규칙이 있다',async()=>{
  const {code,out}=await bridge(['--help'])
  assert.equal(code,0)
  assert.match(out,/--ignore-reserve \[이름,\.\.\.\]/)
  assert.match(out,/AI 이름\(Codex, Claude, Grok, Gemini\)/)
  assert.match(out,/--ignore-reserve=이름,\.\.\. 형식은 항상 이름으로/)
})

test('apply --accept-unmet는 미충족 수락을 서버에 보낸다',async()=>{
  const {parseArgs}=await import('../bridge.mjs')
  assert.equal(parseArgs(['apply','x','--accept-unmet'])['accept-unmet'],true)
})

const at=(day,hour,minute)=>new Date(2026,0,day,hour,minute).getTime()
const now=()=>at(5,13,0)
const codexHeld={name:'Codex',reserve:30,floor:26,remaining:24,window:'week'}
const codexHeldLine='빠진 AI · Codex는 보존 한도(30%, 지금 기준 26%, 남은 24%)로 이번 작업에서 빠졌습니다.'
const plainStatus=`[완료] 기본 · Auto · ${id} · 미충족 0건\n- Codex · 개발 · 완료\n`
const status=(extra,...flags)=>bridge(['status',id,...flags],{job:{...done,...extra},now})
const excludedOf=out=>out.split('\n').filter(line=>line.startsWith('빠진 AI'))

test('status는 빠진 AI마다 이유와 해결 방법을 한 줄로 보여 준다',async()=>{
  for(const [reason,until,text] of [
    ['auth',undefined,'인증 만료 · 설정 → AI 연결에서 연결 검사'],
    ['auth',at(5,13,30),'인증 만료 · 설정 → AI 연결에서 연결 검사'],
    ['exhausted',at(5,14,5),'한도 소진 · 초기화 14:05'],
    ['exhausted',at(8,9,0),'한도 소진 · 초기화 1월 8일 09:00'],
    ['exhausted',undefined,'한도 소진'],
    ['paused',at(5,13,15),'일시정지 · 해제 13:15'],
    ['paused',undefined,'일시정지'],
    ['denied',undefined,'최근 권한 거부로 후순위'],
    ['disabled',undefined,'꺼짐 · 설정에서 켜기'],
    ['policy',undefined,'배정 정책으로 제외 · 설정에서 배정 정책 확인'],
    ['reserve',undefined,'보존 한도로 이번 작업에서 제외'],
    ['later',undefined,'서버 설명'],
  ]){
    const {code,out,err}=await status({excluded:[{name:'Grok',reason,...(until?{until}:{}),detail:'서버 설명'}]})
    assert.equal(code,0,err)
    assert.equal(out,plainStatus+'빠진 AI · Grok · '+text+'\n')
  }
})

test('status는 held와 excluded에 같이 있는 AI를 한 번만 보여 주고 held만 있는 예전 작업도 안내한다',async()=>{
  const reserve={name:'Codex',reason:'reserve',detail:'보존 한도 적용 중'}
  const grok={name:'Grok',reason:'disabled',detail:'설정에서 꺼짐'}
  const grokLine='빠진 AI · Grok · 꺼짐 · 설정에서 켜기'
  for(const [job,lines] of [
    [{held:[codexHeld]},[codexHeldLine]],
    [{held:[codexHeld],excluded:[reserve,grok]},[codexHeldLine,grokLine]],
    [{held:[codexHeld],excluded:[grok]},[grokLine,codexHeldLine]],
    // A more decisive reason found later replaces the reserve.
    [{held:[codexHeld],excluded:[{name:'Codex',reason:'paused',until:at(5,13,15)}]},['빠진 AI · Codex · 일시정지 · 해제 13:15']],
    [{held:[{name:'Codex'}]},['빠진 AI · Codex · 보존 한도로 이번 작업에서 제외']],
  ]){
    const {code,out,err}=await status(job)
    assert.equal(code,0,err)
    assert.deepEqual(excludedOf(out),lines)
    const json=JSON.parse((await status(job,'--json')).out)
    assert.deepEqual([json.held,json.excluded],[job.held,job.excluded])
  }
})

test('status는 이번 작업 예상 때문에 빠진 AI에 예상 사용량을 보여 준다',async()=>{
  const held=estimatedHold([],'Codex',{week:26},25,0)
  const line='빠진 AI · Codex · 보존 한도 적용 중 (설정 25%, 지금 기준 25%, 남은 26%, 이번 작업 예상 1%p 포함)'
  for(const job of [{held:[held]},{held:[held],excluded:[{name:'Codex',reason:'reserve',detail:held.detail}]}]){
    const {code,out,err}=await status(job)
    assert.equal(code,0,err)
    assert.deepEqual(excludedOf(out),[line])
  }
})

test('빠진 AI가 없으면 status 출력은 그대로다',async()=>{
  for(const job of [{},{held:[],excluded:[]},{held:null,excluded:[null,{}]}]){
    const {code,out,err}=await status(job)
    assert.equal(code,0,err)
    assert.equal(out,plainStatus)
    const json=JSON.parse((await status(job,'--json')).out)
    assert.equal('held' in json||'excluded' in json,false)
  }
})
