import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {talkCommand,threadState} from './public/conversation.js'
import {isFinalAnswer,shouldWarnDirtySource,stepTitle} from './public/detail.js'
import {translate} from './public/language.js'
import {AgentHealth} from './runner.js'
import {CRITIC,REVISER,SOLO_NOTE,SYNTHESIS,TALK_ROLE,runTalk,talkOptions} from './talk.js'

// The real page script on a simulated DOM and a mocked server. No AI is called.
const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
let bootSeq=0
const PREVIEW={participants:['Codex','Claude'],excluded:[],calls:4,maxRounds:3,target:null}

async function page(t,{jobs=[],lang='ko',preview=()=>PREVIEW,onJob=()=>Response.json({id:'new',status:'실행 중'},{status:202}),...extra}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},mainChat:null,
    available:['Codex','Claude'],order:['Codex','Claude'],quota:{},depth:'standard',
    providers:['Codex','Claude'].map(name=>({name,installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true})),
    jobs,...extra
  }
  const sent=[],previews=[]
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,init={})=>{
      if(init.method!=='POST')return Response.json(state)
      const body=JSON.parse(init.body)
      if(url==='/talk/preview'){
        previews.push(body)
        const answer=await preview(body)
        return answer instanceof Response?answer:Response.json(answer)
      }
      if(url==='/jobs'){sent.push(body);return onJob(body)}
      return Response.json({})
    }
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,value] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(10)
    for(const [k,d] of old)d?Object.defineProperty(globalThis,k,d):delete globalThis[k]
    window.close()
  })
  await import('./public/app.js?talk-chat-'+(++bootSeq))
  const el=s=>window.document.querySelector(s)
  const until=async(ready,label)=>{
    for(let i=0;i<100&&!ready();i++)await delay(10)
    assert.ok(ready(),label)
  }
  await until(()=>el('#messages').children.length,'첫 화면')
  const input=el('#compose textarea')
  const type=text=>{input.value=text;input.dispatchEvent(new window.Event('input',{bubbles:true}))}
  return {
    window,state,sent,previews,el,until,type,input,
    all:(selector,root=window.document)=>[...root.querySelectorAll(selector)].map(n=>n.textContent),
    // Enter in the message box, as a user sends a message.
    send(text){
      type(text)
      input.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
    },
    choose(name,value){
      const radio=el(`#talkDialog input[name=${name}][value=${value}]`)
      radio.checked=true
      radio.dispatchEvent(new window.Event('change',{bubbles:true}))
    },
    checked:()=>until(()=>el('#talkDialog')?.open&&!el('#talkDialog').textContent.match(/확인하고 있습니다|Checking which/),'시작 전 확인'),
    refresh:()=>window.dispatchEvent(new window.Event('online'))
  }
}
const talk=(steps,extra)=>({id:'t1',prompt:'이름을 어떻게 지을까',mode:'Talk',talkStyle:'opinions',talkLevel:'auto',session:'기본',status:'완료',date:100,steps,...extra})
const turn=(name,extra)=>({name,role:TALK_ROLE,status:'완료',text:name+' 답',...extra})
// Steps written by the real engine from what each AI answers per round. Round 0 is the closing summary.
async function played(answer,names=['Codex','Claude'],options={}){
  const job=talk([],{status:'실행 중'})
  job.status=await runTalk(job,()=>{},names,async(name,prompt)=>{
    const reply=answer(name,/## 각자 최종 입장/.test(prompt)?0:Number(/지금은 (\d+)라운드/.exec(prompt)?.[1]??1))
    return typeof reply==='string'?{ok:true,text:reply}:reply
  },new AgentHealth(),options)
  return job
}
const bubble=node=>({agent:node.dataset.agent,text:node.querySelector('.talk-text').textContent,stance:node.querySelector('.talk-stance')?.textContent})

test('여러 라운드 토의를 말풍선, 라운드 구분선, 배지와 합의 정리로 보여주고 태그는 숨긴다',async t=>{
  const job=await played((name,round)=>round===0?'## 합의\n짧게 쓴다\n## 남은 이견\n없음':
    round===1?name+' 첫 의견':name+' '+round+'차 **강조**\n'+(round===2&&name==='Claude'?'[이견]':'[동의]'))
  Object.assign(job.steps[0],{model:'gpt-test',effort:'high'})
  const ui=await page(t,{jobs:[job]})
  const log=ui.el('.talk-log')
  assert.deepEqual([...log.children].map(n=>n.className),[
    'talk-round','talk-turn','talk-turn','talk-round','talk-turn','talk-turn','talk-round','talk-turn','talk-turn','talk-final'])
  assert.deepEqual(ui.all('.talk-round'),['1라운드 · 독립 의견','2라운드','3라운드'])
  assert.deepEqual([...log.querySelectorAll('.talk-turn')].map(bubble),[
    {agent:'Codex',text:'Codex 첫 의견',stance:undefined},{agent:'Claude',text:'Claude 첫 의견',stance:undefined},
    {agent:'Codex',text:'Codex 2차 강조',stance:'동의'},{agent:'Claude',text:'Claude 2차 강조',stance:'이견'},
    {agent:'Codex',text:'Codex 3차 강조',stance:'동의'},{agent:'Claude',text:'Claude 3차 강조',stance:'동의'}])
  assert.equal(log.querySelector('.talk-turn strong').textContent,'강조')
  assert.doesNotMatch(ui.el('#messages').textContent,/\[(동의|이견)\]/)
  assert.equal(log.querySelector('.talk-who b').textContent,'Codex')
  assert.equal(log.querySelector('.talk-who small').textContent,'gpt-test · high')
  const final=log.querySelector('.talk-final')
  assert.equal(final.querySelector('h3').textContent,'합의 정리')
  assert.match(final.querySelector('.talk-text').textContent,/합의.*짧게 쓴다.*남은 이견.*없음/s)
  assert.equal(final.querySelector('.talk-stance'),null)
  assert.equal(ui.el('.talk-note'),null)
  assert.equal(ui.el('#messages .question').textContent,job.prompt)
  // The task details name the round and mark the summary as the outcome.
  assert.equal(stepTitle(job,job.steps[2]),'토의 의견 · 2라운드 · Codex')
  assert.deepEqual([job.steps[5],job.steps.at(-1)].map(isFinalAnswer),[false,true])
})

test('서버가 떼지 않은 태그와 HTML도 글자로 새지 않고 태그만 있는 발언은 배지로 보인다',async t=>{
  const ui=await page(t,{jobs:[talk([
    turn('Codex',{round:1,text:'<img src=x onerror=alert(1)> 의견\n**[동의]**'}),
    turn('Claude',{round:1,text:'문장 속 [동의] 표시는 남는다'}),
    turn('Codex',{round:2,text:'',stance:'agree'}),
    turn('Claude',{round:2,text:'다르다 [이견]',stance:'constructor',model:'<b>m</b>'}),
    turn('Gemini',{round:2,text:'',stance:'constructor'})
  ])]})
  assert.deepEqual([...ui.el('.talk-log').querySelectorAll('.talk-turn')].map(bubble),[
    {agent:'Codex',text:'<img src=x onerror=alert(1)> 의견',stance:undefined},
    {agent:'Claude',text:'문장 속 [동의] 표시는 남는다',stance:undefined},
    {agent:'Codex',text:'덧붙인 말이 없습니다.',stance:'동의'},
    {agent:'Claude',text:'다르다',stance:undefined}])
  assert.deepEqual(ui.all('.talk-event'),['Gemini · 빈 답변 · 이후 토의에서 빠졌습니다.'])
  assert.equal(ui.el('.talk-log img'),null)
  assert.equal(ui.all('.talk-spec').at(-1),'<b>m</b>')
  assert.equal(shouldWarnDirtySource({sourceDirty:{count:3,files:['a.js']},mode:'Talk',prompt:'새 기능 구현'}),false)
})

test('도중 빠진 AI와 사유를 그 자리에 표시하고 검토 필요 상태와 이유를 남긴다',async t=>{
  const limit={ok:false,limited:true,text:'usage limit'}
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const job=await played((name,round)=>name==='Codex'&&round===2?limit:name==='Claude'&&round===2?{ok:false,text:'secret detail'}:name+' '+round,['Codex','Claude','Gemini'])
    assert.equal(job.status,'검토 필요')
    const ui=await page(t,{jobs:[job],lang})
    const show=lang==='en'?translate:String
    assert.deepEqual(ui.all('.talk-event'),[
      'Codex · '+['한도 도달','사용 한도 도달','이후 토의에서 빠졌습니다.'].map(show).join(' · '),
      'Claude · '+['실패','CLI 실행 실패','이후 토의에서 빠졌습니다.'].map(show).join(' · ')])
    assert.equal(ui.el('.author .phase').textContent,show('검토 필요'))
    assert.equal(ui.el('.talk-note.is-review strong').textContent,show('검토 필요'))
    assert.equal(ui.el('.talk-note span').textContent,show(job.note))
    assert.match(job.note,/Gemini 1개만 남아.*Codex\(한도 도달\)/)
    assert.equal(ui.el('.held-line').dataset.reason,'exhausted')
    assert.equal(ui.el('.talk-final'),null)
    if(lang==='en')assert.doesNotMatch(ui.el('.reply').textContent,HANGUL)
  })
  await t.test('발언 사이에 빠진 AI',async t=>{
    const job=await played((name,round)=>round?name+' '+round+'\n[이견]':'## 합의',['Codex','Claude','Gemini'])
    // Another task ran into the limit of this AI after round 1.
    job.steps=job.steps.filter(s=>s.name!=='Gemini'||s.round===1)
    job.excluded=[{name:'Gemini',reason:'exhausted',detail:'사용 한도 소진'}]
    const ui=await page(t,{jobs:[job]})
    assert.deepEqual(ui.all('.talk-event'),['Gemini · 사용 한도 소진 · 이후 토의에서 빠졌습니다.'])
    // The line follows the first round without it.
    assert.equal(ui.el('.talk-event').nextElementSibling.textContent,'3라운드')
  })
  await t.test('합의 정리 실패',async t=>{
    const job=await played((name,round)=>round?name+' [동의]':{ok:false,text:'x'})
    const ui=await page(t,{jobs:[job]})
    assert.equal(ui.el('.talk-event').textContent,'Codex · 합의 정리 · 실패 · CLI 실행 실패')
    assert.equal(ui.el('.talk-note').textContent,'검토 필요합의 정리에 실패해 개별 의견만 남았습니다.')
    assert.doesNotMatch(translate(job.note),HANGUL)
  })
})

test('엔진이 남기는 토의 안내에는 영어 번역이 있다',async()=>{
  const limit={ok:false,limited:true,text:'x'}
  const alone=await played((name,round)=>round===2&&name!=='Codex'?limit:name)
  const none=await played(name=>name,['Codex','Claude','Gemini'])
  assert.equal(translate(alone.note),'Only Codex was left during the Talk, so no consensus was summed up. Missing AI: Claude (limit reached)')
  assert.equal(none.note,undefined)
  assert.equal(translate('토의 도중 모든 AI가 빠져 합의를 정리하지 않았습니다. 빠진 AI: Codex(실패), Claude(시간 초과)'),
    'Every AI left during the Talk, so no consensus was summed up. Missing AIs: Codex (failed), Claude (timed out)')
  assert.equal(translate('12라운드'),'Round 12')
})

test('진행 중인 토의는 받은 발언부터 보여주고 새 상태가 오면 이어서 갱신한다',async t=>{
  const job=talk([],{status:'실행 중'})
  const ui=await page(t,{jobs:[job]})
  assert.deepEqual(ui.all('.talk-event'),['토의를 준비하고 있습니다…'])
  const step=async(change,ready)=>{
    change()
    ui.refresh()
    await ui.until(ready)
  }
  await step(()=>job.steps.push(turn('Codex',{round:1}),turn('Claude',{round:1,status:'실행 중',text:undefined})),()=>ui.el('.talk-turn'))
  assert.deepEqual(ui.all('.talk-text'),['Codex 답','발언 중…'])
  assert.equal(ui.el('.copyReply'),null)
  await step(()=>Object.assign(job.steps[1],{status:'완료',text:'Claude 답'}),()=>ui.el('.talk-event'))
  assert.deepEqual(ui.all('.talk-event'),['다음 발언을 준비하고 있습니다…'])
  await step(()=>job.steps.push(turn('Codex',{round:2,stance:null,status:'실행 중',text:undefined})),()=>ui.all('.talk-round').length===2)
  // Claude has not had its turn yet, so it has not left either.
  assert.deepEqual(ui.all('.talk-event'),[])
  await step(()=>{
    Object.assign(job.steps[2],{status:'완료',text:'좋다',stance:'agree'})
    job.steps.push(turn('Claude',{round:2,stance:'agree'}),turn('Codex',{talkPart:SYNTHESIS,status:'실행 중',text:undefined}))
  },()=>ui.el('.talk-final'))
  assert.equal(ui.el('.talk-final .talk-text').textContent,'합의를 정리하고 있습니다…')
  await step(()=>{Object.assign(job.steps[4],{status:'완료',text:'## 합의\n좋다'});job.status='완료'},()=>ui.el('.author').hidden)
  assert.match(ui.el('.talk-final .talk-text').textContent,/좋다/)
})

test('라운드가 없던 예전 토의와 critique 결과도 말풍선으로 보인다',async t=>{
  await t.test('이전 토의',async t=>{
    const ui=await page(t,{jobs:[talk([turn('Codex'),turn('Grok',{effort:'CLI 기본값'}),turn('Claude',{status:'실패',text:'raw error',reason:'응답 시간 초과'})],{talkStyle:undefined,talkLevel:undefined})]})
    assert.deepEqual([...ui.el('.talk-log').children].map(n=>n.className),['talk-turn','talk-turn','talk-event'])
    assert.equal(ui.el('.talk-event').textContent,'Claude · 실패 · 응답 시간 초과')
    assert.deepEqual(ui.all('.talk-spec'),['CLI 기본값'])
    assert.doesNotMatch(ui.el('.reply').textContent,/raw error|라운드/)
  })
  await t.test('critique',async t=>{
    const ui=await page(t,{jobs:[talk([turn('Codex',{talkPart:CRITIC}),turn('Codex',{talkPart:REVISER})],{talkStyle:'critique',note:SOLO_NOTE})]})
    assert.deepEqual(ui.all('.talk-part'),[CRITIC,REVISER])
    assert.deepEqual(ui.all('.talk-round,.talk-stance,.talk-final'),[])
    assert.equal(ui.el('.talk-note').textContent,SOLO_NOTE)
    assert(ui.all('.sourceBadge').includes('토의 · 적대적 검토'))
  })
  await t.test('발언 없이 끝난 토의',async t=>{
    const ui=await page(t,{jobs:[talk([{name:'Talk',role:'선택',status:'보류',text:'사용 가능한 CLI가 없습니다.'}],{status:'중단'})]})
    assert.equal(ui.el('.talk-log'),null)
    assert.match(ui.el('.reply .prose').textContent,/사용 가능한 CLI가 없습니다/)
  })
  await t.test('외부 기기',async t=>{
    const ui=await page(t,{jobs:[talk([turn('Codex',{round:1}),turn('Codex',{round:2,stance:'agree'})])],remote:true,grant:null})
    assert.match(ui.el('.talk-text').textContent,/Codex 답/)
    assert.equal(ui.el('.talk-stance').textContent,'동의')
  })
})

test('기존 대화·Discuss·개발 작업 표시는 그대로다',async t=>{
  const old=(mode,steps,extra)=>({id:mode,prompt:mode,mode,session:'기본',status:'완료',date:1,steps,...extra})
  const ui=await page(t,{jobs:[
    old('Discuss',[{name:'Codex',role:'의견',status:'완료',text:'의견'},{name:'Codex',role:'합의',status:'완료',text:'결론 [동의]'}]),
    old('Auto',[{name:'Codex',role:'개발',status:'완료',text:'고쳤다'}]),old('Codex',[{name:'Codex',role:'대화',status:'완료',text:'답'}],{chat:true})
  ]})
  assert.equal(ui.el('.talk-log'),null)
  assert.deepEqual(ui.all('.reply .prose').sort(),['고쳤다','결론 [동의]','답'].sort())
  // A finished Talk does not hide a result that still waits to be applied.
  const change={id:'d',status:'완료',changed:true,steps:[]}
  assert.equal(threadState([talk([]),change]).kind,'apply')
  assert.equal(threadState([talk([],{status:'검토 필요'}),change]).kind,'warn')
})

test('명령은 줄 앞의 /토의와 /검토만 알아본다',()=>{
  assert.deepEqual(talkCommand('/토의 이름을\n어떻게'),{style:'opinions',topic:'이름을\n어떻게'})
  assert.deepEqual(talkCommand(' /검토'),{style:'critique',topic:''})
  assert.deepEqual(talkCommand('/검토 보안 위주로 '),{style:'critique',topic:'보안 위주로'})
  for(const text of ['','토의 이름','/토의하자','그럼 /토의 이름','/tmp/a','/검토해 줘',undefined])assert.equal(talkCommand(text),null)
})

test('/토의는 방식을 미리 고르고 참여 정보를 보여준 뒤 고른 방식·수준으로 시작한다',async t=>{
  const ui=await page(t)
  ui.send('/토의 이름을 어떻게 지을까')
  assert.equal(ui.sent.length,0)
  assert.equal(ui.el('#talkSubmit').disabled,true)
  await ui.checked()
  assert.equal(ui.el('#talkDialog [name=talkStyle]:checked').value,'opinions')
  assert.equal(ui.el('#talkDialog [name=talkLevel]:checked').value,'auto')
  assert.equal(ui.el('#talkDialog textarea').value,'이름을 어떻게 지을까')
  assert.deepEqual(ui.previews,[{talkStyle:'opinions',talkLevel:'auto',prompt:'이름을 어떻게 지을까',session:'기본'}])
  assert.match(ui.el('.talk-check').textContent,/참여 AI Codex, Claude최대 3라운드까지.*AI마다 최대 4번/)
  assert.equal(ui.el('.talk-out'),null)
  ui.choose('talkLevel','deep')
  await ui.until(()=>ui.previews.length===2)
  assert.equal(ui.previews[1].talkLevel,'deep')
  await ui.until(()=>!ui.el('#talkSubmit').disabled)
  ui.el('#talkSubmit').click()
  await ui.until(()=>!ui.el('#talkDialog').open)
  assert.equal(ui.sent.length,1)
  const {requestId,...body}=ui.sent[0]
  assert.deepEqual(body,{prompt:'이름을 어떻게 지을까',mode:'Talk',talkStyle:'opinions',talkLevel:'deep',projectId:'p1',session:'기본',tokens:0,usd:0})
  assert.deepEqual(talkOptions(body).fields,{talkStyle:'opinions',talkLevel:'deep'})
  assert.equal(ui.input.value,'')
})

test('주제 없는 /토의는 작업을 만들지 않고 안내하며 빈 주제로는 시작하지 않는다',async t=>{
  const ui=await page(t)
  ui.send('/토의')
  assert.match(ui.el('#talkHint').textContent,/주제를 함께 적어 주세요/)
  assert.equal(ui.el('#talkHint').hidden,false)
  assert.equal(ui.el('#talkDialog'),null)
  ui.type('/토의 이')
  assert.equal(ui.el('#talkHint').hidden,true)
  ui.type('')
  ui.el('#talkStart').click()
  await ui.checked()
  ui.el('#talkSubmit').click()
  assert.equal(ui.el('.talk-error').textContent,'주제를 입력하세요.')
  ui.el('#talkDialog textarea').value='주제'
  ui.el('#talkDialog textarea').dispatchEvent(new ui.window.Event('input',{bubbles:true}))
  assert.equal(ui.el('.talk-error').textContent,'')
  assert.deepEqual(ui.sent,[])
})

test('메뉴는 입력한 글을 주제로 가져오고 적대적 검토로 바꿀 수 있다',async t=>{
  const target={kind:'job',id:'j',title:'결제 <b>오류</b> 수정'}
  const ui=await page(t,{preview:body=>({...PREVIEW,maxRounds:1,calls:2,target:body.talkStyle==='critique'?target:null})})
  ui.type('이 구조가 맞을까')
  ui.el('#talkStart').click()
  await ui.checked()
  assert.equal(ui.el('#talkDialog textarea').value,'이 구조가 맞을까')
  ui.choose('talkStyle','critique')
  ui.choose('talkLevel','light')
  await ui.until(()=>ui.el('.talk-target'))
  assert.equal(ui.el('.talk-target').textContent,'검토 대상 작업 답변 · 결제 <b>오류</b> 수정')
  assert.match(ui.el('.talk-check').textContent,/비판 Codex수정 답변 Claude/)
  ui.el('#talkSubmit').click()
  await ui.until(()=>ui.sent.length)
  assert.deepEqual([ui.sent[0].talkStyle,ui.sent[0].talkLevel,ui.sent[0].prompt],['critique','light','이 구조가 맞을까'])
})

test('/검토는 기본 채팅 AI나 chat 답변 없이도 대상이 있으면 시작하고 없으면 막는다',async t=>{
  for(const [kind,label] of [['chat','대화 답변'],['talk','토의 합의'],['job','작업 답변']])await t.test(kind,async t=>{
    const ui=await page(t,{preview:()=>({...PREVIEW,participants:['Codex'],calls:2,maxRounds:1,target:{kind,id:'x',title:'제목'}})})
    assert.equal(ui.state.mainChat,null)
    ui.send('/검토')
    await ui.checked()
    assert.equal(ui.el('#talkDialog [name=talkStyle]:checked').value,'critique')
    assert.equal(ui.el('.talk-target span').textContent,label+' · 제목')
    assert.match(ui.el('.talk-check').textContent,/AI가 1개라 비판과 수정 답변을 모두 맡습니다/)
    ui.el('#talkSubmit').click()
    await ui.until(()=>ui.sent.length)
    assert.equal(ui.sent[0].talkStyle,'critique')
    assert.equal(ui.sent[0].prompt,'앞 답변의 허점과 빠진 고려를 검토해 줘.')
  })
  // Neither an answer in the conversation nor a chat AI makes up for a missing target, even in the queue.
  await t.test('대상 없음',async t=>{
    const chat={id:'c',prompt:'질문',chat:true,mode:'Codex',session:'기본',status:'완료',date:1,steps:[{name:'Codex',role:'대화',status:'완료',text:'답'}]}
    const ui=await page(t,{jobs:[chat],mainChat:{name:'Codex',model:'',effort:'auto'},restart:{scheduledAt:1,jobs:1}})
    ui.send('/검토 보안')
    await ui.checked()
    assert.match(ui.el('.talk-blocked').textContent,/검토할 답변이 없습니다/)
    assert.equal(ui.el('#talkSubmit').disabled,true)
    ui.el('#talkDialog form').dispatchEvent(new ui.window.Event('submit',{bubbles:true,cancelable:true}))
    assert.deepEqual(ui.sent,[])
  })
})

test('참여 문턱으로 빠지는 AI와 이유를 미리 알리고 2개 미만이면 자유 토의를 막는다',async t=>{
  const excluded=[{agent:'Grok',reason:'토의 예상 사용량 4%p를 쓰면 보존 기준 아래로 내려감'},{agent:'<i>x</i>',reason:'사용 한도 소진'}]
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    let participants=['Codex','Claude']
    const ui=await page(t,{lang,preview:body=>({...PREVIEW,participants,excluded,target:body.talkStyle==='critique'?{kind:'talk',id:'x',title:'title'}:null})})
    const show=lang==='en'?translate:String
    ui.send('/토의 naming')
    await ui.checked()
    assert.deepEqual(ui.all('.talk-out li'),excluded.map(e=>e.agent+' · '+show(e.reason)))
    assert.equal(ui.el('#talkSubmit').disabled,false)
    // Another task used up the quota meanwhile.
    participants=['Codex']
    ui.state.checkedAt=2
    ui.refresh()
    await ui.until(()=>ui.el('.talk-blocked'))
    assert.equal(ui.el('#talkSubmit').disabled,true)
    if(lang==='en'){
      assert.doesNotMatch(ui.el('#talkDialog').textContent,HANGUL)
      assert.doesNotMatch(ui.el('#talkDialog textarea').placeholder,HANGUL)
      assert.doesNotMatch(ui.el('#talkStart').textContent+ui.el('#talkStart').title+ui.el('#talkStart').getAttribute('aria-label'),HANGUL)
    }
    ui.choose('talkStyle','critique')
    await ui.until(()=>!ui.el('#talkSubmit').disabled)
    if(lang==='en')assert.doesNotMatch(ui.el('#talkDialog').textContent,HANGUL)
  })
})

test('원격 기기도 다른 요청처럼 토의를 시작하고 조회 전용이면 시작할 수 없다',async t=>{
  await t.test('바로 실행',async t=>{
    const ui=await page(t,{remote:true,grant:{direct:true}})
    // Set on this device before it was used remotely. Remote requests have no queue.
    ui.el('#queue').checked=true
    assert.equal(ui.el('#talkStart').hidden,false)
    ui.send('/토의 이름')
    await ui.checked()
    assert.equal(ui.el('#talkSubmit').textContent,'시작')
    ui.el('#talkSubmit').click()
    await ui.until(()=>ui.sent.length)
    const {mode,talkStyle,prompt,queue}=ui.sent[0]
    assert.deepEqual([mode,talkStyle,prompt,queue],['Talk','opinions','이름',undefined])
  })
  for(const lang of ['ko','en'])await t.test('승인 후 실행 · '+lang,async t=>{
    // Who can join is checked again after the approval, so too few of them now is no obstacle.
    const ui=await page(t,{lang,remote:true,grant:{direct:false,remaining:0},preview:()=>({...PREVIEW,participants:['Codex']})})
    ui.send('/토의 name')
    await ui.checked()
    assert.equal(ui.el('#talkSubmit').textContent,lang==='en'?translate('승인 요청 보내기'):'승인 요청 보내기')
    assert.match(ui.el('.talk-check').textContent,lang==='en'?/starts once approved/:/승인된 뒤에 시작/)
    if(lang==='en')assert.doesNotMatch(ui.el('#talkDialog').textContent,HANGUL)
    ui.el('#talkSubmit').click()
    await ui.until(()=>ui.sent.length)
  })
  for(const [label,extra] of [['조회 전용',{grant:null}],['원격 요청 차단',{grant:{direct:true},requestsBlocked:true}]])await t.test(label,async t=>{
    const ui=await page(t,{remote:true,...extra})
    assert.equal(ui.el('#talkStart').hidden,true)
    ui.send('/토의 이름')
    await delay(30)
    assert.notEqual(ui.el('#talkDialog')?.open,true)
    assert.deepEqual([ui.sent,ui.previews],[[],[]])
  })
})

test('대기열로 가면 지금 참여할 AI가 적어도 예약할 수 있고 작업 옵션을 함께 보낸다',async t=>{
  const ui=await page(t,{preview:()=>({...PREVIEW,participants:['Codex'],excluded:[{agent:'Claude',reason:'사용 한도 소진'}]})})
  ui.el('#queue').checked=true
  ui.el('#tokens').value='5000'
  ui.send('/토의 이름')
  await ui.checked()
  assert.equal(ui.el('#talkSubmit').textContent,'대기열에 추가')
  assert.match(ui.el('.talk-check').textContent,/차례가 되면 시작/)
  ui.el('#talkSubmit').click()
  await ui.until(()=>ui.sent.length)
  assert.deepEqual([ui.sent[0].queue,ui.sent[0].tokens],[true,5000])
})

test('서버가 거절하면 창과 입력을 남겨 이유를 보여주고 확인에 실패하면 다시 확인할 수 있다',async t=>{
  const reason='토의에 참여할 수 있는 AI가 1개뿐이라 여러 의견을 받을 수 없습니다. 적대적 검토(critique)를 사용하세요.'
  let broken=true
  const ui=await page(t,{preview:()=>broken?new Response('',{status:500}):PREVIEW,onJob:()=>Response.json({error:'talk_single_ai',reason},{status:409})})
  ui.send('/토의 이름')
  await ui.checked()
  assert.match(ui.el('.talk-check').textContent,/확인하지 못했습니다/)
  assert.equal(ui.el('#talkSubmit').disabled,true)
  broken=false
  ui.el('.talk-check button').click()
  await ui.until(()=>!ui.el('#talkSubmit').disabled)
  ui.el('#talkSubmit').click()
  await ui.until(()=>ui.el('.talk-error').textContent)
  assert.equal(ui.el('.talk-error').textContent,reason)
  assert.equal(ui.el('#talkDialog').open,true)
  assert.equal(ui.input.value,'/토의 이름')
  await ui.until(()=>!ui.el('#talkSubmit').disabled)
  // Another AI alone would turn the Talk into a development task.
  assert.equal(ui.el('#limitSwitch').hidden,true)
})

test('한도 소진 거절은 창을 닫고 페이지의 안내로 넘기되 한 AI로 바꿔 보내기는 권하지 않는다',async t=>{
  const ui=await page(t,{onJob:()=>Response.json({error:'exhausted',exhausted:[{agent:'Codex',reason:'exhausted',windows:['five']}],alternatives:['Claude'],reservable:true},{status:409})})
  ui.send('/토의 이름')
  await ui.checked()
  ui.el('#talkSubmit').click()
  await ui.until(()=>!ui.el('#limitNotice').hidden)
  await ui.until(()=>!ui.el('#talkDialog').open)
  assert.deepEqual([ui.el('#limitSwitch').hidden,ui.el('#limitReserve').hidden],[true,false])
  assert.equal(ui.input.value,'/토의 이름')
})

test('토의가 받을 수 없는 첨부는 미리 알리고 @uploads 주제는 보내지 않는다',async t=>{
  const ui=await page(t)
  ui.el('#attachTray').append(ui.window.document.createElement('li'))
  ui.send('/토의 @uploads 검토')
  await ui.checked()
  assert.match(ui.el('.talk-check').textContent,/첨부한 파일은 토의에 전달되지 않고/)
  ui.el('#talkSubmit').click()
  assert.match(ui.el('.talk-error').textContent,/@uploads를 쓸 수 없습니다/)
  assert.deepEqual(ui.sent,[])
})

test('늦게 온 이전 방식의 확인 결과는 지금 고른 방식에 쓰지 않는다',async t=>{
  const waiting={}
  const ui=await page(t,{preview:body=>new Promise(done=>{waiting[body.talkStyle]=done})})
  ui.send('/토의 이름')
  await ui.until(()=>waiting.opinions)
  ui.choose('talkStyle','critique')
  await ui.until(()=>waiting.critique)
  waiting.opinions(PREVIEW)
  await delay(20)
  assert.equal(ui.el('#talkSubmit').disabled,true)
  waiting.critique({...PREVIEW,target:{kind:'chat',id:'x',title:'질문'}})
  await ui.until(()=>!ui.el('#talkSubmit').disabled)
  assert.equal(ui.el('.talk-target span').textContent,'대화 답변 · 질문')
})

test('기본 채팅 모드에서도 명령은 토의를 열고 일반 메시지는 그대로 대화로 보낸다',async t=>{
  const ui=await page(t,{mainChat:{name:'Codex',model:'',effort:'auto'}})
  assert.equal(ui.el('#talkIntent').getAttribute('aria-pressed'),'true')
  ui.send('/토의 이름')
  await ui.checked()
  assert.deepEqual(ui.sent,[])
  ui.el('#talkDialog button.light').click()
  assert.equal(ui.el('#talkDialog').open,false)
  assert.equal(ui.input.value,'/토의 이름')
  ui.send('안녕')
  await ui.until(()=>ui.sent.length)
  assert.deepEqual([ui.sent[0].chat,ui.sent[0].prompt,ui.sent[0].talkStyle],[true,'안녕',undefined])
})
