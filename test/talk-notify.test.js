import {test} from 'node:test'
import assert from 'node:assert/strict'
import {TALK_ROLE,USER_ROLE,SYNTHESIS,runTalk} from '../server/talk/talk.js'
import {talkRoundSummary,talkDoneSummary} from '../server/notify/talk-notify.js'

const turn=(name,round,text,stance,status='완료')=>({name,role:TALK_ROLE,round,text,stance,status})
const closing=text=>({...turn('Claude',undefined,text),talkPart:SYNTHESIS})
const done=text=>({mode:'Talk',status:'완료',steps:[closing(text)]})

test('실제 토의 모의 호출에서 라운드별 동의·이견과 반영된 사용자 의견만 집계한다',async()=>{
  const job={mode:'Talk',prompt:'PRIVATE_TOPIC',steps:[]}
  const calls=new Map(),steers=[{id:'s1',text:'PRIVATE_INPUT'}]
  job.status=await runTalk(job,()=>{},['Gemini','Claude','Codex'],async name=>{
    const n=(calls.get(name)||0)+1
    calls.set(name,n)
    const text=n===1?'저는 등산을 추천합니다. PRIVATE_FIRST':
      n===2?(name==='Gemini'?'독서가 더 좋습니다.':'여전히 등산이 좋습니다.')+' PRIVATE_SECOND\n'+(name==='Codex'?'[이견]':'[동의]'):
      n===3?'같은 의견입니다.\n[동의]':'## 합의\n독서\n## 남은 이견\n없음'
    return {ok:true,text}
  },null,{maxRounds:2,takeSteers:()=>steers.splice(0)})
  assert.equal(job.status,'완료')
  assert.equal(talkRoundSummary(job,1),'1라운드 · 각자 의견 3개')
  assert.equal(talkRoundSummary(job,2),'2라운드 · 동의 2/이견 1 · 사용자 의견 반영 · 입장을 바꾼 AI: Gemini(등산→독서)')
  assert.equal(talkRoundSummary(job,3),'3라운드 · 동의 3/이견 0')
  assert.equal(talkDoneSummary(job),'토의 완료 · 남은 이견 0개\n독서')
})

test('직전 라운드의 같은 AI만 비교하고 실패·미정·다른 역할을 구분한다',()=>{
  const steps=[
    turn('Gemini',1,'등산을 추천합니다.'),
    turn('Gemini',3,'독서를 추천합니다.','agree'),
    turn('Claude',2,'등산이 좋습니다.',null,'실패'),
    turn('Claude',3,'독서가 좋습니다.','disagree'),
    turn('Codex',2,'등산을 선택합니다.'),
    turn('Codex',3,'독서를 선택합니다.','agree','한도 도달'),
    turn('Grok',3,'영화가 좋습니다.',null),
    {...closing('PRIVATE_CLOSING'),round:3,stance:'agree'},
    {role:USER_ROLE,status:'중단',round:3,text:'PRIVATE_INPUT'}
  ]
  assert.equal(talkRoundSummary({steps},3),'3라운드 · 동의 1/이견 1')
  assert.equal(talkRoundSummary({steps},0),'')
  assert.equal(talkRoundSummary({steps,talkStyle:'critique'},3),'')
})

test('표현·태그·뒷문장만 다르거나 선택이 불분명하면 입장 변화로 표시하지 않는다',()=>{
  for(const [before,after] of [
    ['저는 등산을 추천합니다. 다음은 독서입니다.','**등산**이 더 좋습니다! 다른 설명'],
    ['등산이 좋습니다.','가벼운 등산을 선호합니다.'],
    ['I prefer hiking.','I still recommend Hiking!'],
    ['등산을 추천합니다.','독서를 추천하지 않습니다.'],
    ['비용을 고려할 필요가 있습니다.','비용도 고려해 봅시다.'],
    ['','독서를 선호합니다.']
  ]){
    const steps=[turn('Grok',2,before,'disagree'),turn('Grok',3,after,'agree')]
    assert.equal(talkRoundSummary({steps},3),'3라운드 · 동의 1/이견 0')
  }
})

test('라운드별 요약은 두 줄 이내이며 첫 문장의 짧은 선택만 보낸다',()=>{
  const steps=['Claude','Gemini','Codex','Grok'].flatMap(name=>[
    turn(name,1,'I prefer mountain climbing. PRIVATE_FIRST'),
    turn(name,2,'I choose reading a new novel. PRIVATE_SECOND','agree')
  ])
  const message=talkRoundSummary({steps},2,'en')
  assert.match(message,/Changed positions: Claude, Gemini, Codex, Grok$/)
  assert.ok(message.split('\n').length<=2)
  assert.ok(message.split('\n').every(line=>line.length<=140))
  assert.doesNotMatch(message,/PRIVATE|I prefer|I choose/)
})

test('합의 두 줄만 발췌하고 남은 이견은 항목 수로만 표시한다',()=>{
  const job=done(['PRIVATE_INTRO','## 합의','- **첫 결정**','2. 둘째 결정','PRIVATE_THIRD',
    '## 남은 이견','- PRIVATE_A','','- PRIVATE_B','## 각자 최종 입장','PRIVATE_FINAL'].join('\r\n'))
  job.steps.unshift(turn('Claude',1,'PRIVATE_OPINION'))
  assert.equal(talkDoneSummary(job),'토의 완료 · 남은 이견 2개\n첫 결정\n둘째 결정')
  const long=talkDoneSummary(done('## 합의\n'+'가'.repeat(500)+'PRIVATE_TAIL\n- token=PRIVATE_VALUE\n## 남은 이견\n- 없음'))
  assert.doesNotMatch(long,/PRIVATE|token/)
  assert.ok(long.split('\n').every(line=>line.length<=100))
})

test('비어 있거나 누락된 합의는 다른 발언·실패한 정리로 대체하지 않는다',()=>{
  for(const text of ['',null,'## 합의\n없음','## 합의\n\n## 각자 최종 입장\nPRIVATE','PRIVATE']){
    const job=done(text)
    job.steps.push({...closing('## 합의\nPRIVATE_FAILED'),status:'실패'})
    assert.equal(talkDoneSummary(job),'토의 완료 · 남은 이견 0개\n합의 내용 없음')
  }
  assert.equal(talkDoneSummary(done('## 남은 이견\n1. PRIVATE')),'토의 완료 · 남은 이견 1개\n합의 내용 없음')
  assert.equal(talkDoneSummary({...done('## 합의\nPRIVATE'),talkStyle:'critique'}),'토의 완료')
  assert.equal(talkDoneSummary({status:'실행 중'}),'')
})

test('중단 및 검토 필요 알림은 상태와 원인 한 줄만 보낸다',()=>{
  const job={...done('## 합의\nPRIVATE'),status:'중단',note:'PRIVATE_NOTE'}
  assert.equal(talkDoneSummary({...job,stoppedByUser:true}),'토의 중단 · 사용자가 중단했습니다.')
  assert.equal(talkDoneSummary({...job,failure:{reason:'서버가 종료되어 작업이 중단되었습니다.'}},'en'),
    'Talk stopped · Reason: The server stopped before the job finished.')
  job.status='검토 필요'
  job.note='토의 도중 Claude 1개만 남아 합의를 정리하지 않았습니다. 빠진 AI: PRIVATE'
  assert.equal(talkDoneSummary(job),'토의 검토 필요 · 토의에 참여할 수 있는 AI가 2개 미만입니다.')
  job.note='합의 정리에 실패해 개별 의견만 남았습니다.'
  assert.equal(talkDoneSummary(job,'en'),'Talk needs review · The consensus summary failed.')
})

test('재개한 토의에서 이전 실행의 발언·합의·사용자 의견을 재사용하지 않는다',()=>{
  const job={mode:'Talk',resumes:[3],status:'완료',steps:[
    turn('Gemini',1,'등산을 선호합니다.'),
    {role:USER_ROLE,status:'완료',round:2,text:'PRIVATE'},
    closing('## 합의\nPRIVATE\n## 남은 이견\nPRIVATE'),
    turn('Gemini',2,'독서를 선호합니다.','agree')
  ]}
  assert.equal(talkRoundSummary(job,2),'2라운드 · 동의 1/이견 0')
  assert.equal(talkDoneSummary(job),'토의 완료 · 남은 이견 0개\n합의 내용 없음')
})

test('줄바꿈으로 이어지는 이견은 한 항목으로 세고 명시적 비교에서 새 선택을 읽는다',()=>{
  const job=done('## 합의\n없음\n## 남은 이견\n1. 첫째\n   PRIVATE\n2. 둘째\n## 각자 최종 입장\nPRIVATE')
  assert.equal(talkDoneSummary(job),'토의 완료 · 남은 이견 2개\n합의 내용 없음')
  const steps=[turn('Gemini',1,'등산을 추천합니다.'),turn('Gemini',2,'이제는 등산보다 독서가 더 좋습니다.','agree')]
  assert.match(talkRoundSummary({steps},2),/Gemini\(등산→독서\)/)
  steps[0].text='오전 등산을 추천합니다.'
  steps[1].text='아침 등산을 추천합니다.'
  assert.doesNotMatch(talkRoundSummary({steps},2),/→/)
})

// Every AI repeats one line, so only `answer` decides how a round goes.
async function rounds({answer=()=>'같은 의견입니다.\n[이견]',onRound,...options}){
  const job={mode:'Talk',prompt:'주제',steps:[]},heard=[],calls=new Map()
  job.status=await runTalk(job,()=>{},['Gemini','Claude'],async name=>{
    const n=(calls.get(name)||0)+1
    calls.set(name,n)
    const text=await answer(name,n,job)
    return text===null?{ok:false,text:''}:{ok:true,text}
  },null,{maxRounds:3,...options,onRound:round=>{heard.push([round,talkRoundSummary(job,round)]);return onRound?.(round)}})
  return {job,heard}
}

test('끝난 라운드마다 한 번 알리고 수신자의 예외와 지연은 토의를 바꾸지 않는다',async()=>{
  const plain=await rounds({})
  assert.equal(plain.job.status,'완료')
  assert.deepEqual(plain.heard.map(([round])=>round),[1,2,3])
  const said=({job})=>job.steps.map(s=>[s.name,s.round,s.text,s.stance])
  for(const onRound of [()=>{throw Error('listener')},()=>new Promise(()=>{})]){
    const other=await rounds({onRound})
    assert.deepEqual(other.heard,plain.heard)
    assert.equal(other.job.status,'완료')
    assert.deepEqual(said(other),said(plain))
  }
  // Everyone agrees in round 2.
  assert.deepEqual((await rounds({answer:()=>'같은 의견입니다.\n[동의]'})).heard,[[1,'1라운드 · 각자 의견 2개'],[2,'2라운드 · 동의 2/이견 0']])
})

test('추가 라운드 도중 들어온 사용자 의견도 그 라운드의 알림에 표시한다',async()=>{
  const waiting=[]
  const {heard}=await rounds({maxRounds:2,takeSteers:()=>waiting.splice(0),answer:(name,n)=>{
    if(name==='Claude'&&(n===2||n===3))waiting.push({id:'s'+n,text:'의견 '+n})
    return '같은 의견입니다.\n[이견]'
  }})
  assert.deepEqual(heard.map(([,text])=>text),['1라운드 · 각자 의견 2개','2라운드 · 동의 0/이견 2','3라운드 · 동의 0/이견 2 · 사용자 의견 반영'])
})

test('도중에 끊긴 라운드는 알리지 않고 예산이 끝난 라운드는 알린다',async()=>{
  const controller=new AbortController()
  const stopped=await rounds({signal:controller.signal,answer:(name,n)=>{
    if(name==='Claude'&&n===2)controller.abort()
    return '의견입니다.\n[이견]'
  }})
  assert.equal(stopped.job.status,'중단')
  assert.deepEqual(stopped.heard.map(([round])=>round),[1])

  const alone=await rounds({answer:(name,n)=>name==='Claude'&&n===2?null:'의견입니다.\n[이견]'})
  assert.equal(alone.job.status,'검토 필요')
  assert.deepEqual(alone.heard.map(([round])=>round),[1])

  let spent=false
  const budget=await rounds({over:()=>spent,answer:(name,n)=>{
    if(name==='Claude'&&n===2)spent=true
    return '의견입니다.\n[이견]'
  }})
  assert.equal(budget.job.status,'예산 도달')
  assert.deepEqual(budget.heard.map(([round])=>round),[1,2])

  const silent=await rounds({answer:()=>null})
  assert.equal(silent.job.status,'중단')
  assert.deepEqual(silent.heard,[])
})

test('짧은 선택지는 바뀐 방향을 보이고, 명시적으로 철회한 AI도 입장 변화로 센다',()=>{
  const steps=[
    turn('Claude',1,'등산을 추천합니다. 이유는 많습니다.'),turn('Claude',2,'독서를 추천합니다. 무릎 때문입니다.','agree'),
    turn('Gemini',1,'둘 다 좋습니다.'),turn('Gemini',2,'1라운드 입장을 철회하고 동의합니다.','agree')
  ]
  assert.equal(talkRoundSummary({steps},2),'2라운드 · 동의 2/이견 0 · 입장을 바꾼 AI: Claude(등산→독서), Gemini')
})

test('결론에 이견이 없다고 밝힌 정리는 세부 차이로, 일부만 언급한 내용과 하위 항목은 이견으로 세지 않는다',()=>{
  const closing=text=>({mode:'Talk',status:'완료',steps:[{role:'토의 의견',talkPart:'합의 정리',status:'완료',text}]})
  const settled=closing('## 합의\n- 독서\n\n## 남은 이견\n- 결론에는 이견이 없습니다. 아래는 세부 차이입니다.\n- 시작 시간\n- 장소\n')
  assert.match(talkDoneSummary(settled),/^토의 완료 · 결론 이견 없음 · 세부 차이 2개/)
  const open=closing('## 합의\n- 통일\n\n## 남은 이견\n- 협업 기록 처리\n- 손글씨 이동\n- 일부만 언급한 내용(전원 합의는 아님):\n  - 예외 앱 제한\n  - 회의록 보관\n')
  assert.match(talkDoneSummary(open),/^토의 완료 · 남은 이견 2개/)
})

test('연장 가능한 토의의 완료 알림에만 언어별 안내를 한 줄 붙인다',()=>{
  const job=done('## 합의\n짧은 이름')
  for(const [lang,line] of [['ko','이견이 남아 연장 논의를 할 수 있습니다.'],['en','Disagreements remain. You can extend the Talk.']]){
    assert.equal(talkDoneSummary({...job,extendable:true},lang),talkDoneSummary(job,lang)+'\n'+line)
    assert.ok(!talkDoneSummary({...job,status:'중단',extendable:true},lang).includes(line))
  }
})
