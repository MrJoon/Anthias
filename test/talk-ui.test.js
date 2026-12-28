import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {excludedLine,excludedLines,finalStep,hasReserveExclusion,isFinalAnswer,modeLabel,rerunWithoutReservePayload,retryJobPayload,specification,stepTitle,talkRefusal} from '../public/detail.js'
import {translate} from '../public/language.js'
import {CHECK,CRITIC,REVISER,SOLO_NOTE,SYNTHESIS,TALK_ROLE,filterTalkParticipants,talkBlock,talkOptions} from '../server/talk/talk.js'

const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
let bootSeq=0

// Loads the real page script on a mocked server state and returns the detail card of the only task.
async function card(t,job,lang='ko',onJob=()=>Response.json({})){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},
    available:['Codex','Grok'],order:['Codex','Grok'],quota:{},depth:'standard',
    providers:['Codex','Grok'].map(name=>({name,installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true})),
    jobs:[job]
  }
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,init={})=>init.method!=='POST'?Response.json(state):url==='/jobs'?onJob(JSON.parse(init.body)):Response.json({})
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,value] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(10)
    for(const [k,d] of old)d?Object.defineProperty(globalThis,k,d):delete globalThis[k]
    window.close()
  })
  await import('../public/app.js?talk-ui-'+(++bootSeq))
  for(let i=0;i<100&&!window.document.querySelector('#jobs article');i++)await delay(10)
  const article=window.document.querySelector('#jobs article')
  assert(article)
  return article
}
const step=(name,extra)=>({name,role:TALK_ROLE,status:'완료',started:10,finished:20,text:name+' 답',...extra})
const talk=(steps,extra)=>({id:'t1',prompt:'이름을 어떻게 지을까',mode:'Talk',talkStyle:'opinions',talkLevel:'auto',session:'기본',status:'완료',date:100,started:10,finished:20,steps,...extra})
const critique=(steps,extra)=>talk(steps,{talkStyle:'critique',...extra})
const texts=(root,selector)=>[...root.querySelectorAll(selector)].map(n=>n.textContent)
const specs=root=>[...root.querySelectorAll('.detail-step>summary')].map(n=>n.querySelector('small')?.textContent)

test('합의 확인은 상세에 표시하고 최종 답변은 마지막 의견으로 유지한다',async t=>{
  const root=await card(t,talk([
    step('Codex',{round:1}),step('Grok',{round:1}),
    step('Codex',{talkPart:CHECK,text:'이름의 길이에 이견이 있습니다.'})
  ],{status:'중단'}))
  assert.deepEqual(texts(root,'.detail-step>summary b'),[
    '토의 의견 · 1라운드 · Codex','토의 의견 · 1라운드 · Grok','합의 확인 · Codex'])
  assert.equal(root.querySelector('.detail-answer h2').textContent,'토의 의견 · Grok')
})

test('각 발언에 실제 모델과 추론을 작게 표시하고 값이 없는 예전 작업과 Grok도 표시한다',async t=>{
  const root=await card(t,talk([
    step('Codex',{model:'gpt-test',effort:'medium'}),
    step('Claude',{model:'<img src=x onerror=alert(1)>',effort:'high'}),
    step('Gemini'),
    step('Grok',{effort:'CLI 기본값'})
  ]))
  assert.deepEqual(specs(root),['gpt-test · medium','<img src=x onerror=alert(1)> · high',undefined,'CLI 기본값'])
  assert.equal(root.querySelector('img'),null)
  assert.deepEqual(texts(root,'.detail-step>summary b'),['Codex','Claude','Gemini','Grok'].map(name=>TALK_ROLE+' · '+name))
  // One opinion among several is not the final answer.
  assert.equal(root.querySelector('.detail-answer h2').textContent,'토의 의견 · Grok')
  assert.deepEqual(texts(root,'.detail-step>summary i'),[])
  assert.equal(root.querySelector('.detail-head').children[1].textContent,'토의')
})

test('모델과 추론은 있는 값만 쓰고 토의가 아닌 단계는 예전과 같다',()=>{
  assert.equal(specification({name:'Codex',model:'m'}),'m')
  assert.equal(specification({name:'Codex',effort:'low'}),'low')
  for(const empty of [undefined,null,{},{name:'Codex',model:null,effort:''}])assert.equal(specification(empty),'')
  assert.equal(specification({name:'Grok',role:TALK_ROLE}),'CLI 기본값')
  assert.equal(specification({name:'Grok',role:TALK_ROLE,model:'grok-x',effort:'CLI 기본값'}),'grok-x · CLI 기본값')
  assert.equal(specification({name:'Grok',role:'개발'}),'')
  assert.equal(stepTitle({mode:'Auto'},{name:'Codex',role:'개발'}),'개발 · Codex')
  assert.equal(stepTitle({mode:'Discuss'},{name:'Codex',role:'의견'}),'Codex')
  assert.equal(modeLabel({mode:'Discuss'}),'다중 논의')
  assert.equal(isFinalAnswer({role:'개발'}),true)
})

test('비판과 수정 답변을 구분하고 AI가 1개면 단일 AI 검토로 표시한다',async t=>{
  const turns=[step('Codex',{talkPart:CRITIC,model:'gpt-a',effort:'high'}),step('Codex',{talkPart:REVISER,model:'gpt-b',effort:'medium'})]
  const root=await card(t,critique(turns,{note:SOLO_NOTE}))
  assert.deepEqual(texts(root,'.detail-step>summary b'),['비판 · Codex','수정 답변 · Codex'])
  assert.deepEqual(specs(root),['gpt-a · high','gpt-b · medium'])
  assert.equal(root.querySelector('.detail-answer h2').textContent,'수정 답변 · Codex')
  assert.deepEqual(texts(root,'.detail-step>summary i'),['최종'])
  assert.equal(root.querySelector('.detail-alert').textContent,'단일 AI 검토(역할 분담)')
  assert.equal(root.querySelector('.detail-head').children[1].textContent,'토의 · 적대적 검토')
})

test('두 AI의 검토에는 단일 AI 표시가 없다',async t=>{
  const root=await card(t,critique([step('Grok',{talkPart:CRITIC}),step('Codex',{talkPart:REVISER})]))
  assert(!root.textContent.includes(SOLO_NOTE))
})

test('수정 답변이 실패하면 오류 대신 받은 비판을 비판으로 보여준다',async t=>{
  const job=critique([step('Grok',{talkPart:CRITIC,text:'반례가 있습니다'}),step('Codex',{talkPart:REVISER,status:'실패',text:'CLI 실행 실패'})],
    {status:'검토 필요',note:'수정 답변을 받지 못해 비판만 남았습니다.'})
  assert.equal(finalStep(job).talkPart,CRITIC)
  const root=await card(t,job)
  assert.equal(root.querySelector('.detail-answer h2').textContent,'비판 · Grok')
  assert.match(root.querySelector('.detail-answer .prose').textContent,/반례가 있습니다/)
  assert.deepEqual(texts(root,'.detail-step>summary i'),[])
})

test('토의를 다시 실행하면 방식·수준·AI별 지정을 그대로 보내고 서버가 받아들인다',()=>{
  const state={projectId:'p1',available:['Codex','Grok']},talkPicks={Codex:{effort:'high'}}
  const job=critique([],{status:'중단',talkLevel:'deep',talkPicks,talkTarget:{id:'c1',agent:'Codex'}})
  for(const payload of [retryJobPayload(state,job),rerunWithoutReservePayload(state,job)]){
    assert.deepEqual(talkOptions(payload).fields,{talkStyle:'critique',talkLevel:'deep',talkPicks})
    // The server looks for the answer to review again.
    assert.equal('talkTarget' in payload,false)
  }
  // Tasks from before these options, and every other mode, send none of them.
  for(const old of [talk([],{talkStyle:undefined,talkLevel:undefined}),{...job,mode:'Auto'}])
    assert.deepEqual(Object.keys(retryJobPayload(state,old)).filter(key=>key.startsWith('talk')),[])
})

test('영어 화면에서도 단계, Grok 값, 단일 AI 표시가 영어로 보인다',async t=>{
  const root=await card(t,critique([step('Grok',{talkPart:CRITIC,effort:'CLI 기본값'}),step('Grok',{talkPart:REVISER})],{note:SOLO_NOTE}),'en')
  assert.deepEqual(texts(root,'.detail-step>summary b'),['Critique · Grok','Revised answer · Grok'])
  assert.deepEqual(specs(root),['CLI default','CLI default'])
  assert.equal(root.querySelector('.detail-answer h2').textContent,'Revised answer · Grok')
  assert.equal(root.querySelector('.detail-alert').textContent,'Single-AI review (split roles)')
  assert.equal(root.querySelector('.detail-head').children[1].textContent,'Talk · Adversarial review')
})

test('서버가 보내는 토의 오류와 안내에는 모두 영어 번역이 있다',()=>{
  const reasons=[
    talkBlock({talkStyle:'opinions'},['Codex']),talkBlock({talkStyle:'critique'},['Codex','Grok']),
    ...[
      {mode:'Auto',talkLevel:'deep'},{talkStyle:'x'},{talkLevel:'x'},{talkPicks:[]},{talkPicks:{Codex:{other:1}}},
      {talkPicks:{Unknown:{}}},{talkPicks:{Codex:{model:'x'}}},{talkPicks:{Codex:{effort:'x'}}}
    ].map(body=>talkOptions({mode:'Talk',...body}).refused)
  ].map(refused=>refused.reason)
  assert.equal(new Set(reasons).size,9)
  assert.equal(translate(reasons.at(-2)),'This model is not available for Codex.')
  assert.equal(translate(reasons.at(-1)),'This effort level is not available for Codex.')
  // Read from the source so that a sentence added later cannot miss its translation.
  const source=readFileSync('server/talk/talk.js','utf8')
  const notes=[...source.matchAll(/^(?:export )?const (?:SOLO_NOTE|NO_\w+)='([^']+)'/gm)].map(m=>m[1])
  const written=[...source.matchAll(/(?:\bbad\(|reason:)'([^']+)'/g)].map(m=>m[1])
  assert.equal(notes.length,3)
  assert.ok(written.length>=7)
  for(const text of [...reasons,...notes,...written,CRITIC,REVISER,SYNTHESIS,TALK_ROLE+' 중','CLI 기본값','토의 · 적대적 검토','작업 중단 또는 예산 도달','원격 작업에서 제외','예약·대기열 작업에서 제외'])assert.doesNotMatch(translate(text),HANGUL,text)
  assert.equal(translate(notes.join(' · ')),notes.map(translate).join(' · '))
})

const translateFor=(lang,text)=>lang==='en'?translate(text):text
// Entries written by the real threshold check, so a change of its wording or fields shows up here.
const DAY=86400000
const leftOut=(reserve,quota)=>filterTalkParticipants(Object.keys(quota),{reserve,quota}).excluded
const shortOnQuota=()=>leftOut({Codex:30,Grok:30},{Codex:{week:10,weekResetAt:Date.now()+6*DAY},Grok:{}})
const quotaRefusal=excluded=>({error:'talk_quota',excluded,
  reason:`토의 참여 기준을 충족하는 AI가 2개 미만이라 여러 의견을 받을 수 없습니다. 빠진 AI: ${excluded.map(e=>`${e.name}(${e.detail})`).join(', ')}. 적대적 검토(critique)를 사용하세요.`})

test('토의 문턱으로 빠진 AI는 보존 제외와 구분하고 숫자가 바뀌어도 영어로 나온다',()=>{
  const [codex,grok]=shortOnQuota(),[empty]=leftOut({},{Codex:{five:1.5}})
  const level=filterTalkParticipants(['Codex'],{quota:{Codex:{five:1}},talkLevel:'light'}).excluded[0]
  for(const [entry,ko,en] of [
    [codex,'Codex · 토의에서 제외 · 토의 예상 사용량 1%p를 쓰면 보존 기준 아래로 내려감','Codex · Left out of the Talk · An estimated 1 pp for this Talk would take it below its quota reserve'],
    [grok,'Grok · 토의에서 제외 · 잔여량 미확인으로 보존 한도 적용','Grok · Left out of the Talk · Quota reserve active (quota unknown)'],
    [empty,'Codex · 토의에서 제외 · 남은 양이 토의 예상 사용량 2%p보다 적음','Codex · Left out of the Talk · Less quota left than the estimated 2 pp for this Talk'],
    [level,'Codex · 토의에서 제외 · 남은 양이 토의 예상 사용량 1.4%p보다 적음','Codex · Left out of the Talk · Less quota left than the estimated 1.4 pp for this Talk'],
    [{name:'Grok',reason:'talk-quota'},'Grok · 토의에서 제외 · 토의에 쓸 한도가 부족함','Grok · Left out of the Talk · Not enough quota for a Talk'],
  ]){
    assert.equal(excludedLine(entry),ko)
    assert.equal(translate(ko),en)
  }
  // Only a saved reserve offers to run again without it.
  assert.equal(hasReserveExclusion({excluded:[codex]}),false)
  assert.equal(hasReserveExclusion({excluded:[codex,{name:'Grok',reason:'reserve'}]}),true)
  assert.deepEqual(excludedLines({mode:'Talk'}),[])
})

test('작업 상세에 토의에서 빠진 AI와 이유를 글자로만 표시하고 없는 작업에는 안내가 없다',async t=>{
  const steps=[step('Codex')],[quota]=shortOnQuota()
  for(const [lang,label] of [['ko','토의에서 제외'],['en','Left out of the Talk']])await t.test(lang,async t=>{
    const unsafe={name:'Grok',reason:'talk-quota',detail:'<img src=x onerror=alert(1)>'}
    const root=await card(t,talk(steps,{excluded:[quota,unsafe]}),lang)
    const lines=texts(root,'.held-line')
    assert.deepEqual(lines,[translateFor(lang,excludedLine(quota)),`Grok · ${label} · <img src=x onerror=alert(1)>`])
    assert.equal(root.querySelector('.held-notice img'),null)
    assert.equal(root.querySelector('.held-rerun'),null)
    assert.equal(root.querySelector('.held-line').dataset.reason,'talk-quota')
  })
  await t.test('이전 작업',async t=>assert.equal((await card(t,talk(steps))).querySelector('.held-notice'),null))
})

test('토의를 시작하지 못하면 화면에 이유와 critique 안내가 남는다',async t=>{
  const answer=quotaRefusal(shortOnQuota())
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const sent=[]
    const root=await card(t,talk([],{status:'중단',guidance:{reason:'중단됨',actions:['retry']}}),lang,body=>{
      sent.push(body)
      return Response.json(answer,{status:409})
    })
    const el=id=>root.ownerDocument.querySelector(id)
    root.querySelector('[data-action=retry]').click()
    for(let i=0;i<100&&el('#limitNotice').hidden;i++)await delay(10)
    assert.equal(sent.length,1)
    assert.equal(sent[0].mode,'Talk')
    assert.equal(el('#limitNotice').hidden,false)
    assert.equal(el('#limitTitle').textContent,translateFor(lang,'토의를 시작하지 못했습니다.'))
    assert.deepEqual(texts(el('#limitLines'),'li'),[translateFor(lang,answer.reason)])
    if(lang==='en')assert.doesNotMatch(el('#limitText').textContent.replace(sent[0].prompt,''),HANGUL)
    // Another AI or a later start would not make this Talk possible.
    for(const id of ['#limitAlternative','#limitSwitch','#limitReserve'])assert.equal(el(id).hidden,true)
    assert.equal(el('#error').textContent,'')
  })
})

test('거절 문장은 숫자와 AI에 맞춰 영어로 바뀌고 문장에 없는 AI만 따로 알린다',()=>{
  const excluded=shortOnQuota(),{reason}=quotaRefusal(excluded)
  assert.equal(translate(reason),'Fewer than two AIs have enough quota for this Talk. Left out: '+
    'Codex (An estimated 1 pp for this Talk would take it below its quota reserve), Grok (Quota reserve active (quota unknown)). '+
    'Use an adversarial review (critique) instead.')
  // AIs left out for another quota reason are listed too.
  assert.equal(translate(quotaRefusal([{name:'Gemini',detail:'보존 한도 적용 중'},{name:'Claude',detail:'사용 한도 소진'},
    {name:'Grok',detail:'진행 중인 작업의 예상 사용량을 빼면 남은 한도 없음'}]).reason),'Fewer than two AIs have enough quota for this Talk. Left out: '+
    'Gemini (Quota reserve active), Claude (Quota used up), Grok (No quota left after the estimated use of running tasks). Use an adversarial review (critique) instead.')

  assert.deepEqual(talkRefusal({reason,excluded}).lines,[reason])
  assert.deepEqual(talkRefusal({reason:'시작할 수 없습니다.',excluded:[...excluded,null,{}]}).lines,['시작할 수 없습니다.',...excluded.map(e=>excludedLine(e))])
  assert.deepEqual(talkRefusal(talkBlock({talkStyle:'opinions'},['Codex'])).lines,[talkBlock({talkStyle:'opinions'},['Codex']).reason])
  for(const answer of [undefined,{},{reason:' ',excluded:'x'}])assert.equal(talkRefusal(answer),null)
})
