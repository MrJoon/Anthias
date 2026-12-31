import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import postcss from 'postcss'
import {addFiles} from '../public/attach.js'
import {talkCommand,threadState} from '../public/conversation.js'
import {isFinalAnswer,shouldWarnDirtySource,stepTitle} from '../public/detail.js'
import {translate} from '../public/language.js'
import {AgentHealth} from '../server/jobs/runner.js'
import {CHECK,CRITIC,REVISER,SOLO_NOTE,SYNTHESIS,TALK_ROLE,runTalk,talkOptions} from '../server/talk/talk.js'

// The real page script on a simulated DOM and a mocked server. No AI is called.
const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
let bootSeq=0
const translateFor=(lang,text)=>lang==='en'?translate(text):text
const PREVIEW={participants:['Codex','Claude'],excluded:[],calls:7,maxRounds:5,target:null}

async function page(t,{jobs=[],lang='ko',preview=()=>PREVIEW,onJob=()=>Response.json({id:'new',status:'실행 중'},{status:202}),onUpload,onState,stored={},viewport,...extra}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  if(viewport)window.visualViewport=viewport
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  for(const [key,value] of Object.entries(stored))window.localStorage.setItem(key,value)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},mainChat:null,
    available:['Codex','Claude'],order:['Codex','Claude'],quota:{},depth:'standard',
    providers:['Codex','Claude'].map(name=>({name,installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true})),
    jobs,...extra
  }
  const sent=[],previews=[],controls=[]
  let uploads=0
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,init={})=>{
      if(init.method!=='POST'){
        await onState?.()
        return Response.json(state)
      }
      const body=JSON.parse(init.body)
      if(url==='/talk/preview'){
        previews.push(body)
        const answer=await preview(body)
        return answer instanceof Response?answer:Response.json(answer)
      }
      if(url==='/jobs'||url==='/talk/extend'){sent.push(body);return onJob(body,state)}
      if(url==='/control'){controls.push(body);return new Response('',{status:202})}
      if(url==='/upload'&&!body.discard)return onUpload?onUpload(body):Response.json({id:'file-'+(++uploads),name:body.name,size:5},{status:201})
      return Response.json({})
    }
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,value] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(10)
    // The page scripts are shared between the tests, and so are the files they still hold.
    window.document.querySelector('#compose').dispatchEvent(new window.CustomEvent('anthias:submitted'))
    for(const [k,d] of old)d?Object.defineProperty(globalThis,k,d):delete globalThis[k]
    window.close()
  })
  await import('../public/app.js?talk-chat-'+(++bootSeq))
  const el=s=>window.document.querySelector(s)
  const until=async(ready,label)=>{
    for(let i=0;i<100&&!ready();i++)await delay(10)
    assert.ok(ready(),label)
  }
  await until(()=>el('#messages').children.length,'첫 화면')
  const input=el('#compose textarea')
  const type=text=>{input.value=text;input.dispatchEvent(new window.Event('input',{bubbles:true}))}
  return {
    window,state,sent,previews,controls,el,until,type,input,
    // Attaches text files the way the file button does and waits for the upload.
    async attach(...names){
      addFiles(names.map(name=>new window.File(['내용'],name,{type:'text/plain'})))
      await until(()=>![...window.document.querySelectorAll('#attachTray small')].some(n=>/올리는 중|Uploading/.test(n.textContent)),'첨부')
    },
    files:()=>[...window.document.querySelectorAll('#attachTray b')].map(n=>n.textContent),
    on:()=>el('#talkStart').getAttribute('aria-checked')==='true',
    // Turns Talk on and waits until who can take part is known.
    async turnOn(){
      el('#talkStart').click()
      await until(()=>el('#talkInfo').textContent&&!/확인하고 있습니다|Checking which/.test(el('#talkInfo').textContent),'참여 AI 확인')
    },
    open:name=>[...window.document.querySelectorAll('#threadList button')].find(b=>b.dataset.name===name).click(),
    all:(selector,root=window.document)=>[...root.querySelectorAll(selector)].map(n=>n.textContent),
    // Enter in the message box, as a user sends a message.
    send(text){
      type(text)
      input.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
    },
    choose(level){
      const radio=el(`#talkDialog input[name=talkLevel][value=${level}]`)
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
    if(job.steps.at(-1).talkPart===CHECK)return {ok:true,text:'[논의 필요]'}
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
    'talk-round','talk-turn','talk-turn','talk-turn','talk-round','talk-turn','talk-turn','talk-round','talk-turn','talk-turn','talk-final'])
  assert.deepEqual(ui.all('.talk-part'),[CHECK])
  assert.deepEqual(ui.all('.talk-round'),['1라운드 · 독립 의견','2라운드','3라운드'])
  assert.deepEqual([...log.querySelectorAll('.talk-turn')].map(bubble),[
    {agent:'Codex',text:'Codex 첫 의견',stance:undefined},{agent:'Claude',text:'Claude 첫 의견',stance:undefined},
    {agent:'Codex',text:'의견이 갈려 토의를 이어 갑니다.',stance:undefined},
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
  assert.equal(stepTitle(job,job.steps[2]),'합의 확인 · Codex')
  assert.equal(stepTitle(job,job.steps[3]),'토의 의견 · 2라운드 · Codex')
  assert.deepEqual(job.steps.map(isFinalAnswer),[false,false,false,false,false,false,false,true])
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
    assert.deepEqual(job.steps.filter(s=>s.talkPart).map(s=>[s.talkPart,s.status]),[[CHECK,'완료'],[SYNTHESIS,'실패']])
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

test('합의 확인 중에는 진행 문구를, 의견이 갈리면 다음 라운드 앞에 안내를 표시한다',async t=>{
  for(const [lang,label,waiting,split] of [
    ['ko','합의 확인','의견이 모였는지 확인하고 있습니다…','의견이 갈려 토의를 이어 갑니다.'],
    ['en','Consensus check','Checking whether the opinions agree…','The opinions differ, so the Talk goes on.']
  ])await t.test(lang,async t=>{
    const opinions=[turn('Codex',{round:1}),turn('Claude',{round:1})]
    const check=turn('Codex',{talkPart:CHECK,status:'실행 중',text:undefined,finished:undefined})
    const job=talk([...opinions,check],{status:'실행 중',finished:undefined})
    const ui=await page(t,{jobs:[job],lang})
    assert.deepEqual(ui.all('.talk-part'),[label])
    assert.deepEqual(ui.all('.talk-turn .talk-empty'),[waiting])
    assert.equal(ui.el('.talk-final'),null)

    Object.assign(check,{status:'완료',text:'',finished:30})
    job.steps.push(turn('Codex',{round:2,status:'실행 중',text:undefined}))
    ui.refresh()
    await ui.until(()=>ui.all('.talk-round').length===2)
    const row=ui.el('.talk-round[data-round="2"]').previousElementSibling
    assert.equal(row.querySelector('.talk-part').textContent,label)
    assert.equal(row.querySelector('.talk-empty').textContent,split)
    assert.equal(ui.el('.talk-final'),null)
  })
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

const CHAT={mainChat:{name:'Codex',model:'',effort:'auto'}}
const done=(session,extra)=>({id:'d-'+session,prompt:session+' 질문',mode:'Codex',chat:true,session,status:'완료',date:50,steps:[{name:'Codex',role:'대화',status:'완료',text:'답'}],...extra})
const WORK_HINT='무엇을 만들거나 고칠까요? 편하게 적어 주세요',CHAT_HINT='궁금한 점이나 할 일을 편하게 적어 주세요'
const KEPT='보내지 않았습니다. 입력한 글과 첨부는 그대로 있습니다.'

test('토의를 켜고 보내면 창 없이 입력한 글과 첨부가 그대로 토의로 가고 끄면 일반 대화로 돌아간다',async t=>{
  for(const [label,extra,normal] of [['기본 LLM 없음',{},WORK_HINT],['기본 LLM 있음',CHAT,CHAT_HINT]])await t.test(label,async t=>{
    const ui=await page(t,extra)
    assert.deepEqual([ui.on(),ui.el('#talkLevelPick').hidden,ui.el('#talkInfo').hidden,ui.previews.length],[false,true,true,0])
    await ui.turnOn()
    assert.deepEqual([ui.on(),ui.el('#talkLevelPick').hidden,ui.el('#talkLevelPick').value],[true,false,'auto'])
    assert.equal(ui.el('#talkInfo').textContent,'참여 AI Codex, Claude')
    assert.equal(ui.input.placeholder,'토의할 내용')
    assert.equal(ui.el('#startWork').getAttribute('aria-label'),'토의 시작')
    await ui.attach('붙여넣은 텍스트.txt','이력서.md')
    ui.send(' 취업 ')
    await ui.until(()=>ui.sent.length&&!ui.input.value&&!ui.files().length)
    const {requestId,...body}=ui.sent[0]
    assert.deepEqual(body,{prompt:'취업',mode:'Talk',talkStyle:'opinions',talkLevel:'auto',projectId:'p1',session:'기본',
      attachments:['file-1','file-2'],tokens:0,usd:0})
    assert.deepEqual(talkOptions(body).fields,{talkStyle:'opinions',talkLevel:'auto'})
    // Checked when it was turned on and again right before sending, with what is being sent.
    assert.deepEqual(ui.previews.at(-1),{talkStyle:'opinions',talkLevel:'auto',prompt:'취업',session:'기본'})
    assert.ok(ui.previews.length>=2)
    assert.equal(ui.el('#talkDialog'),null)
    await ui.until(()=>!ui.el('#startWork').disabled)
    assert.equal(ui.on(),true)
    ui.el('#talkStart').click()
    assert.deepEqual([ui.on(),ui.input.placeholder,ui.el('#talkLevelPick').hidden,ui.el('#talkInfo').hidden],[false,normal,true,true])
    ui.send('다음 일')
    await ui.until(()=>ui.sent.length===2)
    assert.deepEqual([ui.sent[1].prompt,ui.sent[1].chat,ui.sent[1].talkStyle],['다음 일',Boolean(extra.mainChat),undefined])
    assert.notEqual(ui.sent[1].mode,'Talk')
  })
})

test('토의가 시작되면 바로 다음 글부터 새 토의가 아니라 진행 중인 토의에 들어간다',async t=>{
  const running=talk([],{id:'new',status:'실행 중'})
  let arrive,held
  const ui=await page(t,{...CHAT,onState:()=>held,onJob:(body,state)=>{
    held=new Promise(done=>{arrive=done})
    state.jobs=[{...running,prompt:body.prompt,attachments:[{name:'자료.txt'}]}]
    return Response.json({id:'new',status:'실행 중'},{status:202})
  }})
  await ui.turnOn()
  await ui.attach('자료.txt')
  ui.send('이름 짓기')
  // The page has not heard of the running Talk yet, so this must neither start a second one nor be lost.
  await ui.until(()=>ui.sent.length&&!ui.input.value)
  ui.send('짧은 이름만')
  await delay(30)
  assert.deepEqual([ui.sent.length,ui.controls.length,ui.el('#startWork').disabled],[1,0,true])
  arrive()
  await ui.until(()=>ui.input.placeholder==='토의에 의견 보태기'&&!ui.el('#startWork').disabled)
  assert.equal(ui.input.value,'짧은 이름만')
  // The message, its files and the Talk stand in the same conversation as every other answer.
  assert.deepEqual(ui.all('#messages .request .sent-files li'),['자료.txt'])
  assert.equal(ui.el('#messages .request .question').textContent,'이름 짓기')
  assert.ok(ui.el('#messages .exchange .reply .talk-log'))
  assert.deepEqual([ui.on(),ui.el('#talkInfo').hidden,ui.el('#talkLevelPick').hidden],[true,true,true])
  ui.send('짧은 이름만')
  await ui.until(()=>ui.controls.length&&!ui.input.value)
  assert.deepEqual(ui.controls,[{action:'steer',id:'new',text:'짧은 이름만'}])
  // The command means the same as sending with Talk on.
  await ui.until(()=>!ui.el('#startWork').disabled)
  ui.send('/토의 영어로도')
  await ui.until(()=>ui.controls.length===2)
  assert.equal(ui.controls[1].text,'영어로도')
  assert.equal(ui.sent.length,1)
})

test('진행 중인 토의에는 첨부를 버리지 않고 이유를 알리며 입력을 남긴다',async t=>{
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const ui=await page(t,{lang,jobs:[talk([turn('Codex',{round:1})],{status:'실행 중'})]})
    await ui.attach('note.txt')
    ui.send('이것도 봐 줘')
    assert.equal(ui.el('#talkHint').textContent,translateFor(lang,'진행 중인 토의에는 파일을 보탤 수 없습니다. 파일을 빼고 보내거나 토의가 끝난 뒤 보내세요.'))
    assert.deepEqual([ui.input.value,ui.files(),ui.controls,ui.sent],['이것도 봐 줘',['note.txt'],[],[]])
    ui.el('#attachTray button').click()
    ui.send('이것도 봐 줘')
    await ui.until(()=>ui.controls.length)
  })
})

test('토의를 켠 채 토의가 끝나면 참여 AI를 다시 확인하고 새 토의가 된다고 알린다',async t=>{
  const job=talk([turn('Codex',{round:1})],{status:'실행 중'})
  const ui=await page(t,{jobs:[job]})
  ui.el('#talkStart').click()
  assert.deepEqual([ui.on(),ui.previews.length],[true,0])
  ui.type('쓰던 글')
  job.status='완료'
  ui.refresh()
  await ui.until(()=>ui.el('#talkInfo').textContent==='참여 AI Codex, Claude')
  assert.equal(ui.el('#talkHint').textContent,'토의가 끝났습니다. 지금 보내면 새 토의를 시작합니다.')
  job.status='실행 중'
  ui.refresh()
  await ui.until(()=>ui.el('#talkInfo').hidden)
  // Turned off during a Talk, the message box says when that takes effect.
  ui.el('#talkStart').click()
  assert.equal(ui.el('#talkHint').textContent,'진행 중인 토의가 끝나면 토론 모드를 끕니다.')
})

test('토의 켜짐과 수준은 대화마다 따로 기억하고 대화를 옮기거나 새로 열어도 되돌린다',async t=>{
  const jobs=[done('가',{date:90}),done('나')]
  let stored
  await t.test('대화 이동',async t=>{
    const ui=await page(t,{jobs})
    assert.equal(ui.el('#session').value,'가')
    await ui.turnOn()
    const pick=ui.el('#talkLevelPick')
    pick.value='deep'
    pick.dispatchEvent(new ui.window.Event('change',{bubbles:true}))
    await ui.until(()=>ui.previews.at(-1).talkLevel==='deep')
    ui.open('나')
    assert.deepEqual([ui.on(),ui.el('#talkInfo').hidden,ui.input.placeholder],[false,true,WORK_HINT])
    ui.open('가')
    assert.deepEqual([ui.on(),pick.value],[true,'deep'])
    // Coming back asks again, as the quota may have changed.
    await ui.until(()=>ui.el('#talkInfo').textContent==='참여 AI Codex, Claude')
    assert.equal(ui.previews.at(-1).session,'가')
    stored={'anthias.talk.v1':ui.window.localStorage.getItem('anthias.talk.v1')}
  })
  await t.test('새로 연 화면',async t=>{
    const ui=await page(t,{jobs,stored})
    assert.deepEqual([ui.on(),ui.el('#talkLevelPick').value],[true,'deep'])
    ui.send('이어서')
    await ui.until(()=>ui.sent.length)
    assert.deepEqual([ui.sent[0].mode,ui.sent[0].talkLevel,ui.sent[0].session],['Talk','deep','가'])
  })
  await t.test('이름이 같은 다른 프로젝트',async t=>assert.equal((await page(t,{jobs,stored,projectId:'p2'})).on(),false))
  await t.test('이름 변경과 삭제',async t=>{
    const ui=await page(t,{jobs,stored})
    const change=detail=>ui.window.dispatchEvent(new ui.window.CustomEvent('anthias:thread-changed',{detail}))
    const saved=()=>JSON.parse(ui.window.localStorage.getItem('anthias.talk.v1'))
    change({from:'가',to:'다'})
    assert.deepEqual(saved(),{'["p1","다"]':{on:true,level:'deep'}})
    change({from:'다'})
    assert.deepEqual(saved(),{})
  })
  for(const [label,value] of [['깨진 값','{'],['다른 형식','[1]'],['모르는 수준','{"[\\"p1\\",\\"가\\"]":{"on":"yes","level":"max"}}']])
    await t.test(label,async t=>{
      const ui=await page(t,{jobs,stored:{'anthias.talk.v1':value}})
      assert.equal(ui.on(),false)
      await ui.turnOn()
      assert.deepEqual([ui.on(),ui.el('#talkLevelPick').value],[true,'auto'])
    })
  await t.test('저장할 수 없는 브라우저',async t=>{
    const ui=await page(t,{jobs})
    ui.window.Storage.prototype.setItem=()=>{throw Error('full')}
    await ui.turnOn()
    ui.open('나')
    assert.equal(ui.on(),false)
    ui.open('가')
    assert.equal(ui.on(),true)
  })
})

test('새 대화에서 켠 토의는 첫 메시지로 대화가 생긴 뒤에도 이어진다',async t=>{
  const ui=await page(t,{jobs:[done('가')],onJob:(body,state)=>{
    state.jobs=[talk([turn('Codex',{round:1})],{id:'new',session:body.session,prompt:body.prompt,date:200}),...state.jobs]
    return Response.json({id:'new',status:'실행 중'},{status:202})
  }})
  ui.el('#fresh').click()
  const name=ui.el('#session').value
  assert.match(name,/^새 대화 · \d+$/)
  assert.equal(ui.on(),false)
  await ui.turnOn()
  ui.send('첫 주제')
  await ui.until(()=>ui.el('#messages .talk-log'))
  assert.equal(ui.sent[0].session,name)
  assert.deepEqual([ui.on(),ui.el('#session').value],[true,name])
  await ui.until(()=>!ui.el('#startWork').disabled)
  ui.send('둘째 주제')
  await ui.until(()=>ui.sent.length===2)
  assert.deepEqual([ui.sent[1].mode,ui.sent[1].session],['Talk',name])
})

test('빠지는 AI와 이유를 입력창 위에 보여주고 참여할 AI가 2개보다 적으면 보내지 않는다',async t=>{
  const excluded=[{agent:'Grok',reason:'토의 예상 사용량 4%p를 쓰면 보존 기준 아래로 내려감'},{agent:'<i>x</i>',reason:'사용 한도 소진'}]
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    let participants=['Codex','Claude']
    const show=text=>translateFor(lang,text)
    const ui=await page(t,{lang,preview:()=>({...PREVIEW,participants,excluded})})
    await ui.turnOn()
    const left=show('이번에 빠지는 AI')+' '+excluded.map(e=>e.agent+' ('+show(e.reason)+')').join(', ')
    assert.equal(ui.el('#talkInfo').textContent,show('참여 AI')+' Codex, Claude · '+left)
    assert.equal(ui.el('#talkInfo i'),null)
    // Another task used up the quota since then. Only the check right before sending can tell.
    participants=['Codex']
    await ui.attach('note.txt')
    ui.send('naming')
    await ui.until(()=>!ui.el('#talkHint').hidden)
    assert.equal(ui.el('#talkHint').textContent,show(KEPT))
    assert.equal(ui.el('#talkInfo .talk-blocked').textContent,show('참여할 AI가 2개보다 적어 토의를 시작할 수 없습니다. 토의를 끄고 보내거나 /검토를 써 보세요.'))
    assert.match(ui.el('#talkInfo').textContent,/Codex · /)
    assert.deepEqual([ui.input.value,ui.files(),ui.sent],['naming',['note.txt'],[]])
    if(lang==='en'){
      const own=ui.el('#talkInfo').textContent.replace('/검토','')+ui.el('#talkStart').textContent+ui.input.placeholder+ui.el('#startWork').title+ui.el('#activeModel').textContent
      assert.doesNotMatch(own,HANGUL)
      for(const id of ['#talkStart','#talkLevelPick'])assert.doesNotMatch(ui.el(id).title+(ui.el(id).getAttribute('aria-label')??''),HANGUL)
    }
    // Sending checks again, so the Talk starts once there is room for it.
    participants=['Codex','Claude']
    ui.send('naming')
    await ui.until(()=>ui.sent.length)
    assert.equal(ui.el('#talkHint').hidden,true)
  })
})

test('참여 AI를 확인하지 못하면 보내지 않고 다시 확인할 수 있다',async t=>{
  for(const fail of [()=>new Response('',{status:500}),()=>{throw Error('offline')},()=>Response.json({participants:'x'})])await t.test(String(fail),async t=>{
    let broken=true
    const ui=await page(t,{preview:()=>broken?fail():PREVIEW})
    await ui.turnOn()
    assert.match(ui.el('#talkInfo').textContent,/확인하지 못했습니다/)
    ui.send('이름')
    await ui.until(()=>!ui.el('#talkHint').hidden)
    assert.equal(ui.el('#talkHint').textContent,KEPT+' 참여할 AI를 확인하지 못했습니다.')
    assert.deepEqual([ui.input.value,ui.sent],['이름',[]])
    broken=false
    ui.el('#talkInfo button').click()
    await ui.until(()=>ui.el('#talkInfo').textContent==='참여 AI Codex, Claude')
  })
})

test('늦게 온 확인 결과는 옮겨 간 대화나 바뀐 수준에 보이지 않는다',async t=>{
  const waiting=[]
  const ui=await page(t,{jobs:[done('가',{date:90}),done('나')],stored:{'anthias.talk.v1':'{"[\\"p1\\",\\"나\\"]":{"on":true,"level":"auto"}}'},
    preview:body=>new Promise(answer=>waiting.push({...body,answer}))})
  const answer=(i,...participants)=>waiting[i].answer({...PREVIEW,participants})
  ui.el('#talkStart').click()
  await ui.until(()=>waiting.length===1)
  ui.open('나')
  await ui.until(()=>waiting.length===2)
  assert.deepEqual(waiting.map(w=>w.session),['가','나'])
  answer(0,'Old','Other')
  await delay(20)
  assert.match(ui.el('#talkInfo').textContent,/확인하고 있습니다/)
  const pick=ui.el('#talkLevelPick')
  pick.value='light'
  pick.dispatchEvent(new ui.window.Event('change',{bubbles:true}))
  await ui.until(()=>waiting.length===3)
  answer(1,'Old','Other')
  await delay(20)
  assert.match(ui.el('#talkInfo').textContent,/확인하고 있습니다/)
  answer(2,'Codex','Claude')
  await ui.until(()=>ui.el('#talkInfo').textContent==='참여 AI Codex, Claude')
  // Turned off meanwhile, nothing appears either.
  ui.open('가')
  await ui.until(()=>waiting.length===4)
  ui.el('#talkStart').click()
  answer(3,'Codex','Claude')
  await delay(20)
  assert.deepEqual([ui.el('#talkInfo').hidden,ui.el('#talkInfo').textContent],[true,''])
})

test('보내는 동안 대화를 옮기면 보낸 대화에서 시작하고 옮겨 간 대화의 입력은 건드리지 않는다',async t=>{
  let answer,refuse=false
  const reason='토의에 첨부한 텍스트는 합계 120,000자까지 보낼 수 있습니다. 분량을 줄여 다시 요청하세요.'
  const ui=await page(t,{jobs:[done('가',{date:90}),done('나')],preview:()=>answer===undefined?PREVIEW:new Promise(done=>{answer=done}),
    onJob:()=>refuse?Response.json({error:'talk_attachment',reason},{status:409}):Response.json({id:'new',status:'실행 중'},{status:202})})
  await ui.turnOn()
  for(const refused of [false,true]){
    refuse=refused
    answer=null
    ui.send('가의 주제')
    ui.input.dispatchEvent(new ui.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
    await ui.until(()=>answer)
    ui.open('나')
    ui.type('나의 글')
    // The other conversation stays usable, but two requests cannot leave at once.
    assert.equal(ui.el('#startWork').disabled,false)
    answer(PREVIEW)
    await ui.until(()=>ui.sent.length===(refused?2:1))
    assert.equal(ui.sent.at(-1).session,'가')
    await delay(30)
    assert.deepEqual([ui.input.value,ui.el('#talkHint').hidden],['나의 글',true])
    answer=undefined
    ui.open('가')
    // What was refused is said once its conversation is open again.
    assert.equal(ui.input.value,refused?'가의 주제':'')
    assert.equal(ui.el('#talkHint').textContent,refused?'토의를 시작하지 못했습니다. '+reason:'')
  }
})

test('서버가 거절하면 이유를 보여주고 글과 첨부를 남긴다',async t=>{
  const long='토의에 첨부한 텍스트는 합계 120,000자까지 보낼 수 있습니다. 분량을 줄여 다시 요청하세요.'
  for(const [label,answer,shown] of [
    ['첨부 상한 409',Response.json({error:'talk_attachment',reason:long},{status:409}),long],
    ['첨부 상한 400',Response.json({error:'talk_attachment',reason:long},{status:400}),long],
    ['문장에 없는 AI',Response.json({error:'talk_quota',reason:'시작할 수 없습니다.',excluded:[{name:'Grok',reason:'talk-quota'}]},{status:409}),
      '시작할 수 없습니다. Grok · 토의에서 제외 · 토의에 쓸 한도가 부족함'],
    ['이유 없음',new Response('',{status:500}),'']
  ])await t.test(label,async t=>{
    let refused=true
    const ui=await page(t,{onJob:()=>refused?answer:Response.json({id:'new',status:'실행 중'},{status:202})})
    await ui.turnOn()
    await ui.attach('긴 글.txt')
    ui.send('취업')
    await ui.until(()=>!ui.el('#talkHint').hidden)
    assert.equal(ui.el('#talkHint').textContent,'토의를 시작하지 못했습니다.'+(shown&&' '+shown))
    assert.deepEqual([ui.input.value,ui.files(),ui.on()],['취업',['긴 글.txt'],true])
    assert.equal(ui.el('#limitNotice').hidden,true)
    await ui.until(()=>!ui.el('#startWork').disabled)
    refused=false
    ui.send('취업')
    await ui.until(()=>ui.sent.length===2&&!ui.input.value)
    assert.deepEqual(ui.sent[1].attachments,['file-1'])
  })
})

test('한도 소진 거절은 페이지의 안내로 넘기되 한 AI로 바꿔 보내기는 권하지 않는다',async t=>{
  const exhausted={error:'exhausted',exhausted:[{agent:'Codex',reason:'exhausted',windows:['five']}],alternatives:['Claude'],reservable:true}
  let reserved
  const ui=await page(t,{onJob:body=>{
    if(!body.reserveOnLimit)return Response.json(exhausted,{status:409})
    reserved=body
    return Response.json({id:'new',status:'대기열'},{status:202})
  }})
  await ui.turnOn()
  await ui.attach('자료.txt')
  ui.send('이름')
  await ui.until(()=>!ui.el('#limitNotice').hidden)
  assert.deepEqual([ui.el('#limitSwitch').hidden,ui.el('#limitReserve').hidden],[true,false])
  assert.deepEqual([ui.input.value,ui.files()],['이름',['자료.txt']])
  await ui.until(()=>!ui.el('#startWork').disabled)
  // Reserving it sends the same text and files, and only then clears them.
  ui.el('#limitReserve').click()
  await ui.until(()=>!ui.input.value&&!ui.files().length)
  assert.deepEqual([reserved.mode,reserved.attachments],['Talk',['file-1']])
})

test('올리지 못한 첨부, @uploads, 빈 글은 보내지 않고 입력을 남긴다',async t=>{
  const ui=await page(t,{onUpload:()=>new Response('',{status:413})})
  await ui.turnOn()
  for(const [text,hint] of [['@uploads 검토','토의에서는 @uploads를 쓸 수 없습니다. 내용을 직접 적거나 파일로 첨부해 주세요.'],['  ','주제를 입력하세요.']]){
    ui.type(text)
    ui.el('#startWork').click()
    assert.equal(ui.el('#talkHint').textContent,hint)
    assert.equal(ui.input.value,text)
  }
  await ui.attach('큰 파일.txt')
  ui.send('주제')
  await ui.until(()=>!ui.el('#attachStatus').hidden)
  await ui.until(()=>ui.el('#talkHint').textContent==='토의를 시작하지 못했습니다.')
  assert.match(ui.el('#attachStatus').textContent,/첨부하지 못한 파일을 제거/)
  assert.deepEqual([ui.input.value,ui.files(),ui.sent],['주제',['큰 파일.txt'],[]])
})

test('/토의 <주제>는 토의를 켜고 창 없이 바로 보내며 일반 메시지는 그대로 대화로 간다',async t=>{
  const ui=await page(t,CHAT)
  ui.send('안녕')
  await ui.until(()=>ui.sent.length&&!ui.input.value)
  assert.deepEqual([ui.sent[0].chat,ui.sent[0].talkStyle],[true,undefined])
  await ui.attach('자료.txt')
  ui.send('/토의 이름을\n어떻게 지을까')
  await ui.until(()=>ui.sent.length===2&&!ui.input.value)
  const {mode,talkStyle,talkLevel,prompt,attachments}=ui.sent[1]
  assert.deepEqual([mode,talkStyle,talkLevel,prompt,attachments],['Talk','opinions','auto','이름을\n어떻게 지을까',['file-1']])
  assert.deepEqual([ui.on(),ui.el('#talkDialog')],[true,null])
})

test('주제 없는 /토의는 아무것도 보내지 않고 안내한다',async t=>{
  const ui=await page(t)
  ui.send('/토의')
  assert.match(ui.el('#talkHint').textContent,/주제를 함께 적어 주세요/)
  assert.deepEqual([ui.on(),ui.sent,ui.input.value],[false,[],'/토의'])
  ui.type('/토의 이')
  assert.equal(ui.el('#talkHint').hidden,true)
})

test('원격 기기도 다른 요청처럼 토의를 시작하고 조회 전용이면 켤 수 없다',async t=>{
  await t.test('바로 실행',async t=>{
    const ui=await page(t,{remote:true,grant:{direct:true}})
    // Set on this device before it was used remotely. Remote requests have no queue.
    ui.el('#queue').checked=true
    await ui.turnOn()
    await ui.attach('자료.txt')
    ui.send('이름')
    await ui.until(()=>ui.sent.length)
    const {mode,talkStyle,prompt,queue,attachments}=ui.sent[0]
    assert.deepEqual([mode,talkStyle,prompt,queue,attachments],['Talk','opinions','이름',undefined,['file-1']])
  })
  for(const lang of ['ko','en'])await t.test('승인 후 실행 · '+lang,async t=>{
    // Who can join is checked again after the approval, so too few of them now is no obstacle.
    const ui=await page(t,{lang,remote:true,grant:{direct:false,remaining:0},preview:()=>({...PREVIEW,participants:['Codex']})})
    await ui.turnOn()
    assert.equal(ui.el('#startWork').title,translateFor(lang,'승인 요청 보내기'))
    assert.match(ui.el('#talkInfo').textContent,lang==='en'?/starts once approved/:/승인된 뒤에 시작/)
    if(lang==='en')assert.doesNotMatch(ui.el('#talkInfo').textContent,HANGUL)
    ui.send('name')
    await ui.until(()=>ui.sent.length)
  })
  for(const [label,extra] of [['조회 전용',{grant:null}],['원격 요청 차단',{grant:{direct:true},requestsBlocked:true}]])await t.test(label,async t=>{
    const jobs=[talk([turn('Codex',{talkPart:SYNTHESIS})],{extendable:true})]
    const ui=await page(t,{remote:true,...extra,jobs,stored:{'anthias.talk.v1':'{"[\\"p1\\",\\"기본\\"]":{"on":true,"level":"auto"}}'}})
    assert.equal(ui.el('.talk-extend'),null)
    assert.deepEqual([ui.el('#talkStart').hidden,ui.el('#talkLevelPick').hidden,ui.el('#talkInfo').hidden],[true,true,true])
    ui.send('/토의 이름')
    await delay(30)
    assert.deepEqual([ui.sent,ui.previews,ui.el('#talkDialog')],[[],[],null])
  })
})

test('대기열로 가면 지금 참여할 AI가 적어도 예약할 수 있고 작업 옵션을 함께 보낸다',async t=>{
  const ui=await page(t,{preview:()=>({...PREVIEW,participants:['Codex'],excluded:[{agent:'Claude',reason:'사용 한도 소진'}]})})
  await ui.turnOn()
  assert.ok(ui.el('#talkInfo .talk-blocked'))
  ui.el('#queue').checked=true
  ui.el('#queue').dispatchEvent(new ui.window.Event('change',{bubbles:true}))
  assert.match(ui.el('#talkInfo').textContent,/차례가 되면 시작/)
  assert.equal(ui.el('#startWork').title,'대기열에 추가')
  ui.el('#tokens').value='5000'
  ui.send('이름')
  await ui.until(()=>ui.sent.length)
  assert.deepEqual([ui.sent[0].queue,ui.sent[0].tokens],[true,5000])
})

test('/검토는 기본 채팅 AI나 chat 답변 없이도 대상이 있으면 창에서 시작하고 없으면 막는다',async t=>{
  for(const [kind,label] of [['chat','대화 답변'],['talk','토의 합의'],['job','작업 답변']])await t.test(kind,async t=>{
    const ui=await page(t,{preview:()=>({...PREVIEW,participants:['Codex'],calls:2,maxRounds:1,target:{kind,id:'x',title:'결제 <b>오류</b>'}})})
    assert.equal(ui.state.mainChat,null)
    ui.send('/검토')
    await ui.checked()
    assert.equal(ui.el('#talkDialog [name=talkStyle]'),null)
    assert.equal(ui.el('.talk-target span').textContent,label+' · 결제 <b>오류</b>')
    assert.match(ui.el('.talk-check').textContent,/AI가 1개라 비판과 수정 답변을 모두 맡습니다/)
    ui.el('#talkSubmit').click()
    await ui.until(()=>ui.sent.length)
    assert.deepEqual([ui.sent[0].talkStyle,ui.sent[0].prompt],['critique','앞 답변의 허점과 빠진 고려를 검토해 줘.'])
    // A review is a single request, so it does not turn Talk on.
    assert.equal(ui.on(),false)
  })
  // Neither an answer in the conversation nor a chat AI makes up for a missing target, even in the queue.
  await t.test('대상 없음',async t=>{
    const ui=await page(t,{jobs:[done('기본')],...CHAT,restart:{scheduledAt:1,jobs:1}})
    ui.send('/검토 보안')
    await ui.checked()
    assert.match(ui.el('.talk-blocked').textContent,/검토할 답변이 없습니다/)
    assert.equal(ui.el('#talkSubmit').disabled,true)
    ui.el('#talkDialog form').dispatchEvent(new ui.window.Event('submit',{bubbles:true,cancelable:true}))
    assert.deepEqual(ui.sent,[])
  })
})

test('검토 창은 집중할 점, 수준, 첨부를 함께 보내고 늦게 온 다른 수준의 결과는 쓰지 않는다',async t=>{
  const target={kind:'chat',id:'x',title:'title'},waiting={}
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const ui=await page(t,{lang,preview:body=>new Promise(done=>{waiting[body.talkLevel]=done})})
    await ui.attach('note.txt')
    ui.send('/검토 security')
    await ui.until(()=>waiting.auto)
    assert.equal(ui.el('#talkDialog textarea').value,'security')
    ui.choose('light')
    await ui.until(()=>waiting.light)
    waiting.auto({...PREVIEW,target})
    await delay(20)
    assert.equal(ui.el('#talkSubmit').disabled,true)
    waiting.light({...PREVIEW,target,excluded:[{agent:'Grok',reason:'사용 한도 소진'}]})
    await ui.until(()=>!ui.el('#talkSubmit').disabled)
    assert.match(ui.el('.talk-check').textContent,lang==='en'?/Critique Codex.*Revised answer Claude/:/비판 Codex수정 답변 Claude/)
    assert.deepEqual(ui.all('.talk-out li'),['Grok · '+translateFor(lang,'사용 한도 소진')])
    assert.ok(ui.all('.talk-check p').includes(translateFor(lang,'첨부한 파일도 함께 보냅니다.')))
    if(lang==='en')assert.doesNotMatch(ui.el('#talkDialog').textContent+ui.el('#talkDialog textarea').placeholder,HANGUL)
    ui.el('#talkSubmit').click()
    await ui.until(()=>ui.sent.length&&!ui.el('#talkDialog').open)
    const {talkStyle,talkLevel,prompt,attachments}=ui.sent[0]
    assert.deepEqual([talkStyle,talkLevel,prompt,attachments],['critique','light','security',['file-1']])
  })
})

test('검토를 거절하면 창과 입력을 남겨 이유를 보여주고 확인에 실패하면 다시 확인할 수 있다',async t=>{
  const reason='이 대화에 검토할 AI 답변이 없습니다. 먼저 대화로 답변을 받은 뒤 다시 요청하세요.'
  let broken=true
  const ui=await page(t,{preview:()=>broken?new Response('',{status:500}):{...PREVIEW,target:{kind:'chat',id:'x',title:'질문'}},
    onJob:()=>Response.json({error:'talk_no_target',reason},{status:409})})
  ui.send('/검토')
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
  assert.equal(ui.input.value,'/검토')
  await ui.until(()=>!ui.el('#talkSubmit').disabled)
  ui.el('#talkDialog textarea').value='@uploads 검토'
  ui.el('#talkSubmit').click()
  assert.match(ui.el('.talk-error').textContent,/@uploads를 쓸 수 없습니다/)
  assert.equal(ui.sent.length,1)
})

test('좁은 폭에서 토론 모드와 수준 선택은 입력창 위 한 줄에 있고 참여 AI는 그 아래로 넘어간다',()=>{
  const css=postcss.parse(readFileSync('public/conversation.css','utf8'))
  const mobile=css.nodes.filter(n=>n.type==='atrule'&&n.params==='(max-width:760px)').flatMap(n=>n.nodes)
  const own=(selector,scope)=>Object.fromEntries(scope.filter(n=>n.type==='rule'&&n.selectors.includes(selector))
    .flatMap(n=>n.nodes.filter(d=>d.type==='decl').map(d=>[d.prop,d.value])))
  const style=selector=>({...own(selector,css.nodes),...own(selector,mobile)})
  // Everything in the form shares one row.
  for(const [selector,area] of [['#dock footer #attachFile','2/1'],['#dock textarea','2/2'],['#dock footer #activeModel','2/3'],['#dock footer :is(#startWork,#cd-chat-submit)','2/4']])
    assert.equal(style(selector)['grid-area'],area,selector)
  assert.equal(own('#dock footer :is(#cd-chat-submit,#startWork)',mobile)['grid-area'],undefined)
  const {window}=new JSDOM(HTML),el=q=>window.document.querySelector(q)
  assert.equal(el('#talkLevelPick').parentElement,el('#talkInfo').parentElement)
  assert.equal(el('#talkLevelPick').closest('#compose'),null)
  assert.equal(el('#talkStart').nextElementSibling,el('#talkLevelPick'))
  window.close()
  const pick=style('#dock #talkLevelPick'),info=style('.talk-info')
  assert.deepEqual([style('#talkReady:has(>:not([hidden]))').display,style('#talkReady:has(>:not([hidden]))')['flex-wrap'],info.flex],['flex','wrap','1 1 220px'])
  // Smaller text makes iPhones zoom in when the list opens.
  assert.deepEqual([pick.height,pick['font-size'],pick.position],['44px','16px',undefined])
  assert.deepEqual([info['overflow-wrap'],info.overflow,info['min-width'],Boolean(info['max-height'])],['anywhere','auto','0',true])
})

test('390×844 화면에서 탭과 토론 모드 스위치까지 빼도 본문이 60% 이상이고 작업 띠가 접혀 있거나 토의를 준비할 때도 절반을 넘는다',()=>{
  const css=postcss.parse(readFileSync('public/conversation.css','utf8'))
  const mobile=css.nodes.filter(n=>n.type==='atrule'&&n.params==='(max-width:760px)').flatMap(n=>n.nodes)
  const get=(selector,prop)=>[...css.nodes,...mobile].filter(n=>n.type==='rule'&&n.selectors.includes(selector))
    .flatMap(n=>n.nodes.filter(d=>d.prop===prop)).at(-1).value
  // Notch and home indicator of an iPhone app opened from the home screen.
  const top=47,bottom=34
  const banner=parseInt(get('#requestBanner button','min-height'))+2*parseInt(get('#requestBanner:not([hidden])','padding'))+1
  const dock=parseInt(get('#dock','padding'))+parseInt(get('#dock textarea','height'))+parseInt(get('#room','--bottom'))
    +2*parseInt(get('#dock #compose','padding'))+2
  // Two lines of names below the switch and the level.
  const ready=Math.ceil(parseFloat(get('.talk-info','max-height'))*parseInt(get('.talk-info','font-size')))
  // The tab bar holds the home indicator's space, so the message box only adds its own margin.
  const tabs=parseInt(get(':root','--tabs').match(/calc\((\d+)px/)[1])+bottom
  const line=parseInt(get('#dock #talkStart','min-height'))+parseInt(get('#talkReady:has(>:not([hidden]))','margin-bottom'))
  const body=844-top-parseInt(get(':root','--head'))-tabs-line-dock
  assert.ok(body>=507,`본문 ${body}px`)
  assert.ok(body-banner-ready>=422,`작업 띠와 토의 준비 중 본문 ${body-banner-ready}px`)
})

test('옵션 버튼은 모델과 토의 수준을 다른 이름으로 알리고 진행 중에는 수준을 숨긴다',async t=>{
  for(const [lang,model,options,level] of [['ko','모델과 작업 옵션 · Codex','메시지 옵션','수준 · 자동'],['en','Model and task options · Codex','Message options','Level · Auto']])await t.test(lang,async t=>{
    const ui=await page(t,{lang,...CHAT}),button=ui.el('#activeModel')
    assert.ok(button.getAttribute('aria-label').startsWith(model))
    assert.equal(button.classList.contains('is-options'),false)
    await ui.turnOn()
    await delay(0)
    assert.deepEqual([button.textContent,button.getAttribute('aria-label'),button.classList.contains('is-options')],[lang==='en'?'Options':'옵션',options,true])
    assert.equal(ui.el('#talkLevelPick').selectedOptions[0].textContent,level)
    assert.equal(ui.el('#talkLevelPick').getAttribute('aria-label'),lang==='en'?'Talk level':'토의 수준')
    ui.state.jobs=[talk([turn('Codex')],{status:'실행 중',session:ui.el('#session').value})]
    ui.refresh()
    await ui.until(()=>ui.el('#talkLevelPick').hidden,'진행 중 수준 숨김')
    assert.deepEqual([ui.el('#talkStart').hidden,ui.el('#talkInfo').hidden],[false,true])
    ui.el('#talkStart').click()
    ui.state.jobs=[]
    ui.refresh()
    await ui.until(()=>!button.classList.contains('is-options'),'모델 이름 복귀')
    assert.ok(button.getAttribute('aria-label').startsWith(model))
  })
})

test('토의를 켜면 쓰이지 않는 모델과 추론 강도 선택을 숨기고 끄면 고른 값과 함께 되돌린다',async t=>{
  const ui=await page(t),{el,window}=ui,change=(selector,value)=>{
    el(selector).value=value
    el(selector).dispatchEvent(new window.Event('change',{bubbles:true}))
  }
  const hidden=()=>['#effortLabel','#modelLabel'].map(selector=>el(selector).hidden)
  assert.deepEqual(hidden(),[false,true])
  change('#mode','Codex')
  change('#model',el('#model').options[1].value)
  change('#effort','high')
  assert.deepEqual(hidden(),[false,false])
  const picked=el('#model').value
  await ui.turnOn()
  assert.deepEqual(hidden(),[true,true])
  // Choosing another way to run or a new state from the server does not bring them back.
  change('#mode','Codex')
  await ui.refresh()
  await delay(20)
  assert.deepEqual(hidden(),[true,true])
  change('#model',picked)
  el('#talkStart').click()
  assert.deepEqual(hidden(),[false,false])
  assert.deepEqual([el('#model').value,el('#effort').value],[picked,'high'])
})

for(const [lang,note] of [['ko','Grok은 CLI 기본값으로 실행돼요'],['en','Grok runs with its CLI defaults']])
test(lang+': 요청 옵션에서 Grok을 고르면 추론 강도를 고를 수 없고 이유를 알린다',async t=>{
  const ui=await page(t,{lang,available:['Codex','Grok'],order:['Codex','Grok']}),{el,window}=ui
  const choose=(selector,value)=>{
    el(selector).value=value
    el(selector).dispatchEvent(new window.Event('change',{bubbles:true}))
  }
  const seen=()=>[el('#effort').disabled,el('#cliDefaultHint').hidden]
  assert.deepEqual(seen(),[false,true])
  choose('#effort','high')
  choose('#mode','Grok')
  await delay(5)
  assert.deepEqual(seen(),[true,false])
  assert.equal(el('#modelLabel').hidden,true)
  assert.equal(el('#cliDefaultHint').textContent,note)
  ui.send('Fix app.js')
  await ui.until(()=>ui.sent.length,'요청')
  assert.deepEqual([ui.sent[0].mode,ui.sent[0].model,ui.sent[0].effort],['Grok','','auto'])
  await ui.turnOn()
  assert.equal(el('#cliDefaultHint').hidden,true)
  el('#talkStart').click()
  choose('#mode','Codex')
  assert.deepEqual(seen(),[false,true])
})

test('긴 텍스트를 붙여 넣고 토의를 보내면 첨부 안내가 사라진다',async t=>{
  for(const [lang,notice] of [['ko',/긴 텍스트를 파일로 첨부/],['en',/Long text was attached/]])await t.test(lang,async t=>{
    const ui=await page(t,{lang}),status=ui.el('#attachStatus')
    await ui.turnOn()
    const paste=new ui.window.Event('paste',{bubbles:true,cancelable:true})
    paste.clipboardData={files:[],getData:type=>type==='text/html'?'':'가'.repeat(ui.input.maxLength+1)}
    ui.input.dispatchEvent(paste)
    assert.match(status.textContent,notice)
    assert.equal(status.hidden,false)
    ui.send('이 글을 검토해 줘')
    await ui.until(()=>ui.sent.length&&!ui.files().length,'전송')
    assert.equal(ui.sent[0].attachments.length,1)
    assert.deepEqual([status.hidden,status.textContent],[true,''])
  })
})

test('키보드가 열리면 화면 높이를 보이는 영역에 맞추고 닫히면 되돌린다',async t=>{
  const viewport=Object.assign(new EventTarget(),{scale:1,height:768,offsetTop:0})
  const ui=await page(t,{viewport})
  const root=ui.window.document.documentElement
  assert.equal(root.hasAttribute('data-keyboard'),false)
  viewport.height=430
  viewport.offsetTop=20
  viewport.dispatchEvent(new Event('resize'))
  assert.deepEqual([root.style.getPropertyValue('--view-h'),root.style.getPropertyValue('--view-y'),root.hasAttribute('data-keyboard')],['430px','20px',true])
  viewport.height=768
  viewport.offsetTop=0
  viewport.dispatchEvent(new Event('resize'))
  assert.deepEqual([root.style.getPropertyValue('--view-h'),root.hasAttribute('data-keyboard')],['768px',false])
})

test('토의 화면이 쓰는 문구에는 모두 영어 번역이 있다',()=>{
  const chat=readFileSync('public/conversation.js','utf8')
  const parts=[chat.slice(chat.indexOf('const TALK_LEVELS='),chat.indexOf('const expanded=new Set()')),
    /async function startTalk[\s\S]*?\n}\n/.exec(readFileSync('public/app.js','utf8'))[0]]
  const texts=[...new Set(parts.flatMap(part=>[...part.matchAll(/'([^'\n]*[가-힣][^'\n]*)'/g)].map(m=>m[1])))]
  assert.ok(texts.length>30)
  // The commands themselves are Korean in every language.
  for(const text of texts)if(text!=='기본')assert.doesNotMatch(translate(text).replace(/\/(토의|검토)/g,''),HANGUL,text)
})

for(const [lang,label] of [['ko','연장 논의'],['en','Extend Talk']]){
  test('대화와 작업 상세에서 연장 가능한 완료 토의만 버튼을 표시하고 원본 ID를 보낸다 · '+lang,async t=>{
    const steps=[turn('Codex',{round:5,stance:'disagree'}),turn('Grok',{talkPart:SYNTHESIS})]
    const job=talk(steps,{extendable:true})
    const ui=await page(t,{lang,jobs:[job,talk(steps,{id:'t2',date:101,extendable:false}),talk(steps,{id:'t3',date:102,status:'검토 필요',extendable:true})],
      onJob:()=>{job.extendable=false;return Response.json({id:'new',status:'실행 중'},{status:202})}})
    assert.deepEqual(ui.all('#messages .talk-extend'),[label])
    assert.deepEqual(ui.all('#jobs .talk-extend'),[label])
    ui.el(lang==='ko'?'#messages .talk-extend':'#jobs .talk-extend').click()
    await ui.until(()=>!ui.el('.talk-extend'),'연장 버튼 숨김')
    assert.deepEqual(ui.sent,[{jobId:job.id}])
  })
}
