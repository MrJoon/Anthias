import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {finalStep,stepTitle} from '../public/detail.js'
import {translate} from '../public/language.js'
import {AgentHealth} from '../server/jobs/runner.js'
import {SYNTHESIS,TALK_ROLE,USER_ROLE,USER_SPEAKER,runTalk} from '../server/talk/talk.js'

// The real page script on a simulated DOM and a mocked server. No AI is called.
const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
// Every reason the server gives for not taking a message to a Talk, read from its source so that a new one is not missed.
const REFUSALS=[...readFileSync('server/state.js','utf8').matchAll(/error:'(?:talk_steer_\w+|invalid_steer)',reason:'([^']+)'/g)].map(m=>m[1])
assert.equal(REFUSALS.length,6)
let bootSeq=0

async function page(t,{jobs=[],lang='ko',onControl=()=>new Response('',{status:202}),...extra}={}){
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
  const started=[],controls=[]
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,init={})=>{
      if(init.method!=='POST')return Response.json(state)
      const body=JSON.parse(init.body)
      if(url==='/control'){controls.push(body);return onControl(body,state)}
      if(url==='/jobs'){started.push(body);return Response.json({id:'new',status:'실행 중'},{status:202})}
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
  await import('../public/app.js?talk-steer-'+(++bootSeq))
  const el=s=>window.document.querySelector(s)
  const until=async(ready,label)=>{
    for(let i=0;i<100&&!ready();i++)await delay(10)
    assert.ok(ready(),label)
  }
  await until(()=>el('#messages').children.length,'첫 화면')
  const input=el('#compose textarea')
  const type=text=>{input.value=text;input.dispatchEvent(new window.Event('input',{bubbles:true}))}
  const enter=()=>input.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
  return {
    window,state,started,controls,el,until,type,enter,input,
    all:selector=>[...window.document.querySelectorAll(selector)].map(n=>n.textContent),
    send(text){type(text);enter()},
    // Changes what the server knows and waits until the page shows it.
    async update(change,ready,label){
      change(state)
      state.checkedAt=(state.checkedAt||0)+1
      window.dispatchEvent(new window.Event('online'))
      await until(ready,label)
    }
  }
}
const talk=(steps,extra)=>({id:'t1',prompt:'이름을 어떻게 지을까',mode:'Talk',talkStyle:'opinions',talkLevel:'auto',session:'기본',status:'실행 중',date:100,started:90,steps,...extra})
const turn=(name,extra)=>({name,role:TALK_ROLE,status:'완료',text:name+' 답',round:1,...extra})
const speaking=(name,round)=>turn(name,{round,status:'실행 중',text:undefined})
const said=(steerId,text,round=2)=>({role:USER_ROLE,speaker:USER_SPEAKER,text,round,steerId,status:'완료',started:95,finished:95,
  usage:{input:0,output:0,usd:0},events:[{at:95,message:'사용자 발언 반영'}]})
const pending=(id,text)=>({id,text,at:95,status:'pending'})
const HINT='토의에 의견 보태기'
const WORK_HINT='무엇을 만들거나 고칠까요? 편하게 적어 주세요',CHAT_HINT='궁금한 점이나 할 일을 편하게 적어 주세요'
const bubbles=ui=>[...ui.window.document.querySelectorAll('.talk-user')].map(n=>[
  n.querySelector('.talk-said').textContent,n.querySelector('.talk-wait')?.textContent??''])

test('토의가 진행되는 동안만 입력창이 의견 보태기로 바뀌고 끝나거나 중단되면 되돌아온다',async t=>{
  const chat={mainChat:{name:'Codex',model:'',effort:'auto'}}
  for(const [label,extra,normal,name,button] of [['작업 모드',{},WORK_HINT,'작업 요청','#startWork'],['대화 모드',chat,CHAT_HINT,'메시지','#cd-chat-submit']])
    for(const status of ['완료','중단'])await t.test(label+' · '+status,async t=>{
      const job=talk([turn('Codex'),speaking('Claude',1)],{status:'대기열'})
      const ui=await page(t,{jobs:[job],...extra})
      assert.equal(ui.input.placeholder,normal)
      await ui.update(()=>{job.status='실행 중'},()=>ui.input.placeholder===HINT)
      assert.equal(ui.input.getAttribute('aria-label'),HINT)
      assert.equal(ui.el('#startWork').hidden,false)
      assert.equal(ui.el('#cd-chat-submit').hidden,true)
      assert.equal(ui.el('#startWork').getAttribute('aria-label'),'의견 보내기')
      // The message does not wait in the queue, so nothing says so.
      assert.equal(ui.el('#composeQueueHint').hidden,true)
      await ui.update(()=>{job.status=status},()=>ui.input.placeholder===normal)
      assert.equal(ui.input.getAttribute('aria-label'),name)
      assert.equal(ui.el(button).hidden,false)
      ui.send('다음 일')
      await ui.until(()=>ui.started.length)
      assert.equal(ui.started[0].prompt,'다음 일')
      assert.equal(ui.started[0].chat,button==='#cd-chat-submit')
      assert.deepEqual(ui.controls,[])
    })
})

test('다른 대화의 토의, 적대적 검토, 토의가 아닌 작업에서는 입력창이 그대로다',async t=>{
  for(const [label,job] of [
    ['다른 대화',talk([turn('Codex')],{session:'다른 대화'})],
    ['적대적 검토',talk([turn('Codex',{round:undefined})],{talkStyle:'critique'})],
    ['개발 작업',talk([],{mode:'Auto'})]
  ])await t.test(label,async t=>{
    const here={id:'c',prompt:'앞 대화',mode:'Codex',chat:true,session:'기본',status:'완료',date:200,steps:[{name:'Codex',role:'대화',status:'완료',text:'답'}]}
    const ui=await page(t,{jobs:[here,job]})
    assert.equal(ui.input.placeholder,WORK_HINT)
  })
})

test('대화를 옮기면 그 대화의 상태에 맞게 입력창이 바뀐다',async t=>{
  const done={id:'c',prompt:'앞 대화',mode:'Auto',session:'다른 대화',status:'완료',date:50,steps:[]}
  const ui=await page(t,{jobs:[talk([turn('Codex')]),done]})
  assert.equal(ui.input.placeholder,HINT)
  const open=name=>[...ui.window.document.querySelectorAll('#threadList button')].find(b=>b.dataset.name===name).click()
  open('다른 대화')
  assert.equal(ui.input.placeholder,WORK_HINT)
  open('기본')
  assert.equal(ui.input.placeholder,HINT)
})

test('전송하면 새 작업 없이 steer 요청 하나만 보내고 입력창을 비운다',async t=>{
  for(const extra of [{},{mainChat:{name:'Codex',model:'',effort:'auto'}}])await t.test(extra.mainChat?'대화 모드':'작업 모드',async t=>{
    let answer
    const ui=await page(t,{jobs:[talk([turn('Codex'),speaking('Claude',1)])],...extra,onControl:()=>new Promise(done=>{answer=done})})
    ui.send('  짧은 이름만 보자\n둘째 줄 ')
    // A second Enter while the first message is on its way must not send it twice.
    ui.enter()
    await ui.until(()=>answer)
    assert.equal(ui.el('#startWork').disabled,true)
    assert.equal(ui.input.value.trim(),'짧은 이름만 보자\n둘째 줄')
    answer(new Response('',{status:202}))
    await ui.until(()=>ui.input.value===''&&!ui.el('#startWork').disabled)
    assert.deepEqual(ui.controls,[{action:'steer',id:'t1',text:'짧은 이름만 보자\n둘째 줄'}])
    ui.type('버튼으로')
    ui.el('#startWork').click()
    await ui.until(()=>ui.controls.length===2)
    assert.equal(ui.controls[1].text,'버튼으로')
    assert.deepEqual(ui.started,[])
    answer(new Response('',{status:202}))
  })
})

test('보내는 동안 새로 쓴 글과 빈 입력은 지우거나 보내지 않는다',async t=>{
  let answer
  const ui=await page(t,{jobs:[talk([turn('Codex')])],onControl:()=>new Promise(done=>{answer=done})})
  ui.send('   ')
  assert.deepEqual(ui.controls,[])
  ui.send('첫 의견')
  await ui.until(()=>answer)
  ui.type('둘째 의견')
  answer(new Response('',{status:202}))
  await ui.until(()=>!ui.el('#startWork').disabled)
  assert.equal(ui.input.value,'둘째 의견')
})

test('대기 중인 의견은 반영 예정으로 보이고 같은 steerId의 발언이 오면 중복 없이 바뀐다',async t=>{
  const job=talk([turn('Codex'),speaking('Claude',1)],{talkSteers:[]})
  const ui=await page(t,{jobs:[job],onControl:body=>{job.talkSteers=[pending('s1',body.text)];return new Response('',{status:202})}})
  ui.send('짧은 이름만 보자')
  await ui.until(()=>ui.el('.talk-user'))
  assert.deepEqual(bubbles(ui),[['짧은 이름만 보자','다음 차례에 반영']])
  assert.ok(ui.el('.talk-user').classList.contains('is-waiting'))
  assert.equal(ui.el('.talk-log').lastElementChild,ui.el('.talk-user'))
  const steps=[turn('Codex'),turn('Claude'),said('s1','짧은 이름만 보자'),speaking('Codex',2)]
  // The two lists can disagree for a moment. The statement counts.
  await ui.update(()=>{job.steps=steps},()=>!ui.el('.talk-wait'))
  assert.deepEqual(bubbles(ui),[['짧은 이름만 보자','']])
  await ui.update(()=>{
    job.talkSteers=[{...pending('s1','짧은 이름만 보자'),status:'applied'},pending('s2','영어로도')]
  },()=>ui.el('.talk-wait'))
  assert.deepEqual(bubbles(ui),[['짧은 이름만 보자',''],['영어로도','다음 차례에 반영']])
  assert.deepEqual([...ui.el('.talk-log').children].map(n=>n.dataset.agent??n.dataset.steer??n.textContent),
    ['1라운드 · 독립 의견','Codex','Claude','2라운드','s1','Codex','s2'])
  assert.ok(!ui.el('.talk-turn .talk-said')&&!ui.el('.talk-user.talk-turn'))
})

test('실제 엔진이 남긴 사용자 발언을 AI 발언 사이 제자리에 두고 빠진 AI 안내도 지킨다',async t=>{
  const job=talk([]),box=[],limit={ok:false,limited:true,text:'usage limit'}
  job.status=await runTalk(job,()=>{},['Codex','Claude','Gemini'],async(name,prompt)=>{
    const round=/## 각자 최종 입장/.test(prompt)?0:Number(/지금은 (\d+)라운드/.exec(prompt)?.[1]??1)
    if(round===1&&name==='Codex')box.push({id:'a',text:'첫 말',at:1})
    if(round===2&&name==='Codex')box.push({id:'b',text:'둘째 말',at:2})
    if(round===2&&name==='Gemini')return limit
    return {ok:true,text:round?name+round+'\n[동의]':'## 합의\n정리'}
  },new AgentHealth(),{maxRounds:3,takeSteers:()=>box.splice(0)})
  assert.equal(job.status,'완료')
  const ui=await page(t,{jobs:[job]})
  assert.deepEqual([...ui.el('.talk-log').children].map(n=>n.dataset.agent??n.dataset.steer??n.textContent),[
    '1라운드 · 독립 의견','Codex','Claude','Gemini','2라운드','a','Codex','b','Claude',
    'Gemini · 한도 도달 · 사용 한도 도달 · 이후 토의에서 빠졌습니다.','3라운드','Codex','Claude','Codex'])
  assert.equal(ui.el('.talk-final').dataset.agent,'Codex')
  assert.equal(ui.el('.talk-wait'),null)
})

test('사용자 말풍선은 HTML과 Markdown을 해석하지 않고 쓴 그대로 보여준다',async t=>{
  const text='<img src=x onerror=alert(1)> **굵게** [동의]\n둘째 줄'
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const ui=await page(t,{lang,jobs:[talk([turn('Codex'),said('s1',text)],{talkSteers:[pending('s2',text),pending('s3','완료')]})]})
    assert.deepEqual(bubbles(ui).map(b=>b[0]),[text,text,'완료'])
    assert.equal(ui.el('.talk-user img'),null)
    assert.equal(ui.el('.talk-user strong'),null)
  })
})

test('중단 버튼은 기존 stop을 한 번 보내고 중단된 뒤에도 발언과 반영되지 않은 의견을 남긴다',async t=>{
  const job=talk([turn('Codex'),turn('Claude'),said('s1','첫 말'),speaking('Codex',2)],{talkSteers:[pending('s2','늦은 말')]})
  const ui=await page(t,{jobs:[job],onControl:()=>Response.json({})})
  const button=ui.el('#messages .stopTalk')
  assert.equal(button.textContent,'토의 중단')
  button.click()
  button.click()
  assert.deepEqual([button.disabled,button.textContent],[true,'중단하는 중…'])
  await ui.until(()=>ui.controls.length)
  assert.deepEqual(ui.controls,[{action:'stop',id:'t1'}])
  // Drawn again before the server is done, it still cannot be pressed twice.
  await ui.update(()=>{job.steps=[...job.steps,{...speaking('Claude',2)}]},()=>ui.all('.talk-turn').length===4)
  assert.equal(ui.el('#messages .stopTalk').disabled,true)
  await ui.update(()=>{
    job.status='중단'
    job.steps=job.steps.map(s=>s.status==='실행 중'?{...s,status:'중단',reason:'중단'}:s)
  },()=>!ui.el('#messages .stopTalk'))
  assert.deepEqual(ui.all('.talk-turn .talk-text'),['Codex 답','Claude 답'])
  assert.deepEqual(bubbles(ui),[['첫 말',''],['늦은 말','토의에 반영되지 않음']])
  assert.equal(ui.input.placeholder,WORK_HINT)
  assert.deepEqual(ui.started,[])
})

test('적대적 검토도 중단할 수 있고 끝난 토의와 다른 작업에는 토의 중단 버튼이 없다',async t=>{
  for(const [label,job,shown] of [
    ['검토',talk([turn('Codex',{round:undefined})],{talkStyle:'critique'}),true],
    ['완료',talk([turn('Codex')],{status:'완료'}),false],
    ['대기열',talk([],{status:'대기열'}),false],
    ['개발',talk([],{mode:'Auto'}),false]
  ])await t.test(label,async t=>{
    const ui=await page(t,{jobs:[job]})
    assert.equal(Boolean(ui.el('#messages .stopTalk')),shown)
  })
})

test('중단에 실패하면 이유를 알리고 다시 누를 수 있다',async t=>{
  const ui=await page(t,{jobs:[talk([turn('Codex')])],onControl:()=>Response.json({error:'busy',reason:'작업이 처리 중입니다. 잠시 후 다시 시도하세요.'},{status:409})})
  ui.el('#messages .stopTalk').click()
  await ui.until(()=>!ui.el('#talkHint').hidden)
  assert.equal(ui.el('#talkHint').textContent,'토의를 중단하지 못했습니다. 작업이 처리 중입니다. 잠시 후 다시 시도하세요.')
  assert.deepEqual([ui.el('#messages .stopTalk').disabled,ui.all('.talk-turn .talk-text')],[false,['Codex 답']])
})

test('중단이나 전송 중 인증이 만료되어도 버튼과 입력이 잠긴 채로 남지 않는다',async t=>{
  // The page goes back to the sign-in form, so each request gets a page of its own.
  const expired={onControl:()=>new Response('',{status:401})}
  await t.test('중단',async t=>{
    const ui=await page(t,{jobs:[talk([turn('Codex')])],...expired})
    ui.el('#messages .stopTalk').click()
    await ui.until(()=>ui.controls.length&&!ui.el('#messages .stopTalk').disabled)
  })
  await t.test('전송',async t=>{
    const ui=await page(t,{jobs:[talk([turn('Codex')])],...expired})
    ui.send('의견')
    await ui.until(()=>ui.controls.length&&!ui.el('#startWork').disabled)
    assert.equal(ui.input.value,'의견')
    assert.deepEqual(ui.started,[])
  })
})

test('의견 전송이 실패하면 입력을 그대로 두고 오류를 보여주며 다시 보낼 수 있다',async t=>{
  for(const [label,fail,reason] of [
    ['사유가 있는 거절',()=>Response.json({reason:'작업이 처리 중입니다. 잠시 후 다시 시도하세요.'},{status:409}),' 작업이 처리 중입니다. 잠시 후 다시 시도하세요.'],
    ['본문 없는 오류',()=>new Response('',{status:500}),''],
    ['연결 끊김',()=>{throw Error('offline')},' 연결이 끊어졌습니다. 최근 작업을 확인해 주세요.']
  ])for(const lang of ['ko','en'])await t.test(label+' · '+lang,async t=>{
    let broken=true
    const ui=await page(t,{lang,jobs:[talk([turn('Codex')])],onControl:()=>broken?fail():new Response('',{status:202})})
    const show=text=>lang==='en'?translate(text):text
    ui.send('짧은 이름만 보자')
    await ui.until(()=>!ui.el('#talkHint').hidden)
    assert.equal(ui.el('#talkHint').textContent,show('의견을 보내지 못했습니다.')+(reason&&' '+show(reason.trim())))
    if(lang==='en')assert.doesNotMatch(ui.el('#talkHint').textContent,HANGUL)
    assert.equal(ui.input.value,'짧은 이름만 보자')
    await ui.until(()=>!ui.el('#startWork').disabled)
    broken=false
    ui.enter()
    await ui.until(()=>ui.input.value==='')
    assert.equal(ui.el('#talkHint').hidden,true)
    assert.deepEqual([ui.controls.length,ui.started.length],[2,0])
  })
})

test('서버가 받지 않는 긴 의견은 보내기 전에 알리고 입력을 남긴다',async t=>{
  const ui=await page(t,{jobs:[talk([turn('Codex')])]})
  ui.send('가'.repeat(1501))
  assert.equal(ui.el('#talkHint').textContent,'토의에 보태는 의견은 1500자까지 보낼 수 있습니다.')
  assert.equal(ui.input.value.length,1501)
  assert.deepEqual([ui.controls,ui.started],[[],[]])
  ui.send('가'.repeat(1500))
  await ui.until(()=>ui.controls.length)
})

test('쓰는 도중 토의가 끝나면 새 요청이 된다고 알리고 입력을 남긴다',async t=>{
  const job=talk([turn('Codex')])
  const ui=await page(t,{jobs:[job]})
  ui.type('쓰던 의견')
  await ui.update(()=>{job.status='완료'},()=>ui.input.placeholder!==HINT)
  assert.equal(ui.el('#talkHint').textContent,'토의가 끝났습니다. 지금 보내면 새 요청으로 시작합니다.')
  assert.equal(ui.input.value,'쓰던 의견')
})

test('합의 정리가 시작된 뒤 남은 의견은 반영 예정이라고 하지 않는다',async t=>{
  const ui=await page(t,{jobs:[talk([turn('Codex'),turn('Claude'),turn('Codex',{round:undefined,talkPart:SYNTHESIS,status:'실행 중',text:undefined})],{talkSteers:[pending('s','늦은 말')]})]})
  assert.deepEqual(bubbles(ui),[['늦은 말','토의에 반영되지 않음']])
})

test('소유자 기기는 의견을 보태고 중단하며 원격 기기는 자기 토의에 의견만 보탠다',async t=>{
  const jobs=extra=>[talk([turn('Codex'),said('s1','앞선 의견')],{talkSteers:[pending('s2','대기 의견')],...extra})]
  await t.test('소유자 기기',async t=>{
    const ui=await page(t,{jobs:jobs(),device:{name:'폰',role:'owner',expires:Date.now()+1e6}})
    assert.equal(ui.input.placeholder,HINT)
    assert.ok(ui.el('#messages .stopTalk'))
    ui.send('소유자 의견')
    await ui.until(()=>ui.controls.length)
    assert.deepEqual(ui.controls,[{action:'steer',id:'t1',text:'소유자 의견'}])
  })
  for(const [label,grant] of [['바로 실행',{direct:true}],['승인 후 실행',{direct:false,remaining:0}]])await t.test('자기 토의 · '+label,async t=>{
    const ui=await page(t,{jobs:jobs({remote:true,canSteer:true}),remote:true,grant})
    assert.equal(ui.input.placeholder,HINT)
    assert.equal(ui.el('#messages .stopTalk'),null)
    ui.send('원격 의견')
    await ui.until(()=>ui.controls.length)
    assert.deepEqual(ui.controls,[{action:'steer',id:'t1',text:'원격 의견'}])
    assert.deepEqual(ui.started,[])
  })
  for(const [label,grant] of [['요청 권한',{direct:true}],['조회 전용',null]])await t.test('남의 토의 · '+label,async t=>{
    const ui=await page(t,{jobs:jobs(),remote:true,grant})
    assert.notEqual(ui.input.placeholder,HINT)
    assert.equal(ui.el('#messages .stopTalk'),null)
    ui.send('원격 의견')
    await delay(30)
    assert.deepEqual(ui.controls,[])
    // What was said is readable, like any other result.
    assert.match(ui.el('.talk-log').textContent,/Codex 답/)
    assert.deepEqual(bubbles(ui),[['앞선 의견',''],['대기 의견','다음 차례에 반영']])
  })
})

test('영어 화면의 새 문구는 모두 영어로 나온다',async t=>{
  const job=talk([turn('Codex',{text:'answer'}),said('s1','first')],{prompt:'naming',session:'main',talkSteers:[pending('s2','second')]})
  const ui=await page(t,{lang:'en',jobs:[job]})
  await ui.until(()=>ui.input.placeholder==='Add to the Talk')
  assert.equal(ui.input.getAttribute('aria-label'),'Add to the Talk')
  assert.equal(ui.el('#startWork').title,'Send to the Talk')
  assert.deepEqual(ui.all('.talk-user b'),['You','You'])
  assert.deepEqual(bubbles(ui),[['first',''],['second','Added at the next turn']])
  assert.equal(ui.el('#messages .stopTalk').textContent,'Stop the Talk')
  assert.doesNotMatch(ui.el('.reply').textContent,HANGUL)
  assert.equal(ui.el('#activeModel').textContent,'Options')
  for(const text of ['중단하는 중…','토의에 반영되지 않음','사용자 발언 반영','의견을 보내지 못했습니다.','토의를 중단하지 못했습니다.',
    '토의에 보태는 의견은 1500자까지 보낼 수 있습니다.','토의가 끝났습니다. 지금 보내면 새 요청으로 시작합니다.',
    '다른 요청을 처리하고 있습니다. 잠시 후 다시 시도하세요.',...REFUSALS])assert.doesNotMatch(translate(text),HANGUL,text)
})

test('작업 상세와 대시보드는 사용자 발언을 AI 답변으로 다루지 않는다',async t=>{
  const job=talk([turn('Codex',{finished:94,started:91}),said('s1','내 말')],{finished:99})
  assert.equal(finalStep({...job,status:'중단'}).name,'Codex')
  assert.equal(stepTitle(job,job.steps[1]),'사용자 · 2라운드')
  assert.equal(finalStep({...job,steps:[job.steps[1]]}),undefined)
  const ui=await page(t,{jobs:[job]})
  assert.doesNotMatch(ui.el('#signal').textContent,/undefined/)
  assert.match(ui.el('#signal h2').textContent,/^Codex/)
  const rows=[...ui.window.document.querySelectorAll('#jobs .detail-step')]
  assert.match(rows[1].textContent,/사용자 · 2라운드.*내 말/s)
  assert.doesNotMatch(rows[1].textContent,/undefined|토큰|입력 0/)
  await ui.update(()=>{job.status='중단'},()=>ui.el('#jobs .detail-answer'))
  assert.equal(ui.el('#jobs .detail-answer h2').textContent,'토의 의견 · Codex')
  assert.deepEqual([...ui.window.document.querySelectorAll('#jobs .detail-step')].map(r=>Boolean(r.querySelector('.rating'))),[true,false])
})
