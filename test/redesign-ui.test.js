import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import postcss from 'postcss'
import {threadState} from '../public/conversation.js'
import {models} from '../public/planner.js'

// Tabs, conversation list and the switch above the message box, on a simulated DOM with a mocked server.
const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
const CHAT={name:'Codex',model:'',effort:'auto'}
let boots=0

async function page(t,{jobs=[],lang='ko',phone=false,...extra}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.matchMedia=query=>({matches:phone&&query.includes('max-width:760px'),media:query,addEventListener(){},removeEventListener(){}})
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const state={remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},slack:{},mainChat:null,
    available:['Codex','Claude'],order:['Codex','Claude'],quota:{},depth:'standard',
    providers:['Codex','Claude'].map(name=>({name,installed:true,enabled:true,ready:true,status:'사용 가능'})),jobs,...extra}
  const sent=[],controls=[]
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,
    sessionStorage:window.sessionStorage,matchMedia:window.matchMedia,MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,init={})=>{
      if(init.method!=='POST')return Response.json(state)
      const body=JSON.parse(init.body)
      if(url==='/talk/preview')return Response.json({participants:['Codex','Claude'],excluded:[],calls:7,maxRounds:5,target:null})
      if(url==='/jobs'&&state.refuse){sent.push(body);return Response.json(state.refuse,{status:409})}
      if(url==='/jobs'){sent.push(body);return Response.json({id:'new',status:'실행 중'},{status:202})}
      if(url==='/control'){controls.push(body);return new Response('',{status:202})}
      return Response.json({})
    }}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(10)
    for(const [key,descriptor] of old)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]
    window.close()
  })
  await import('../public/app.js?redesign-'+(++boots))
  const el=selector=>window.document.querySelector(selector)
  const all=selector=>[...window.document.querySelectorAll(selector)]
  const until=async(ready,label)=>{
    for(let i=0;i<100&&!ready();i++)await delay(10)
    assert.ok(ready(),label)
  }
  await until(()=>el('#connection').textContent.startsWith('●'),'첫 화면')
  const input=el('#compose textarea')
  const type=text=>{input.value=text;input.dispatchEvent(new window.Event('input',{bubbles:true}))}
  const enter=()=>input.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
  return {window,state,sent,controls,el,all,until,
    on:()=>el('#talkStart').getAttribute('aria-checked')==='true',
    // What the visible send button is called.
    sends:()=>all('#startWork,#cd-chat-submit').filter(button=>!button.hidden).map(button=>button.getAttribute('aria-label')).join(),
    type,enter,send(text){type(text);enter()}}
}
const talk=extra=>({id:'t1',prompt:'이름 정하기',mode:'Talk',talkStyle:'opinions',talkLevel:'auto',session:'기본',status:'실행 중',date:100,
  steps:[{name:'Codex',role:'토의 의견',status:'실행 중',round:1}],...extra})

test('탭 4개는 대화 목록 밖에 있어 휴대폰에서 목록이 닫혀 있거나 열려 있어도 쓸 수 있다',async t=>{
  for(const [lang,names] of [['ko',['대화','현황','프로젝트','설정']],['en',['Chat','Dashboard','Projects','Settings']]])await t.test(lang,async t=>{
    const {el,all}=await page(t,{lang,phone:true})
    const tabs=all('#destinations [data-screen]')
    assert.deepEqual(tabs.map(tab=>tab.dataset.screen),['chat','dash','tools','prefs'])
    assert.deepEqual(tabs.map(tab=>tab.textContent),names)
    assert.equal(all('[data-screen]').length,4)
    assert.equal(el('#rail [data-screen]'),null)
    assert.equal(el('#rail').inert,true)
    const usable=()=>{for(let node=el('#destinations');node;node=node.parentElement)if(node.inert)return false;return true}
    assert.equal(usable(),true)
    tabs[1].click()
    assert.equal(el('#dashPage').hidden,false)
    assert.deepEqual(tabs.map(tab=>tab.getAttribute('aria-current')),['false','true','false','false'])
    // The English text follows a moment later.
    await delay(0)
    assert.equal(el('#pageName').textContent,names[1])

    assert.equal(el('#menuToggle').hidden,true)
    tabs[0].click()
    el('#menuToggle').click()
    assert.deepEqual([el('#rail').inert,el('#surface').inert,el('#topline').inert,usable()],[false,true,true,true])
    tabs[3].click()
    assert.deepEqual([el('#rail').inert,el('#surface').inert,Boolean(el('#topline').inert)],[true,false,false])
    assert.equal(el('#prefsPage').hidden,false)
  })
})

test('탭은 PC에서 로고 옆 아이콘 없는 44px 알약이고 휴대폰에서 안전 영역을 비운 56px 고정 막대다',()=>{
  const css=postcss.parse(readFileSync('public/conversation.css','utf8'))
  const phone=css.nodes.filter(node=>node.type==='atrule'&&node.params==='(max-width:760px)').flatMap(node=>node.nodes)
  const style=(selector,scope=css.nodes)=>Object.fromEntries(scope.filter(node=>node.type==='rule'&&node.selectors.includes(selector))
    .flatMap(node=>node.nodes.filter(d=>d.type==='decl').map(d=>[d.prop,d.value])))
  const link=style('#destinations button'),current=style('#destinations button[aria-current=true]')
  assert.deepEqual([link['min-height'],link.background,link['border-radius']],['44px','transparent','999px'])
  // The C mockup marks the open tab with the light accent background, not an underline.
  assert.deepEqual([current.color,current.background,current['box-shadow']],['var(--brand)','var(--pill)',undefined])
  assert.equal(style('header b img').display,undefined)
  assert.deepEqual([style('#destinations svg').display,style('#destinations svg',phone).display],['none','block'])
  const bar=style('#destinations',phone)
  assert.deepEqual([bar.position,bar.inset,bar.height],['fixed','auto 0 0','var(--tabs)'])
  assert.equal(style(':root',phone)['--tabs'],'calc(56px + env(safe-area-inset-bottom,0px))')
  assert.match(bar.padding,/env\(safe-area-inset-bottom/)
  // The page and the open list both end where the bar starts, and the options sheet covers it.
  assert.match(style('#room:not([hidden])').height,/- var\(--tabs\)/)
  assert.equal(style('#room.drawer #rail',phone).inset,'0 0 var(--tabs)')
  assert.ok(Number(bar['z-index'])<Number(style('#sheetShade')['z-index']))
  assert.equal(style(':root[data-keyboard]')['--tabs'],'0px')
  assert.equal(style(':root[data-keyboard] #destinations',phone).display,'none')
  for(const [selector,scope] of [['#dock #talkStart',css.nodes],['#room #rail #fresh',css.nodes],['#firstRunGuide .first-run-go',css.nodes]])
    assert.ok(parseInt(style(selector,scope)['min-height'])>=44,selector)
})

const verdict=status=>({status,item:'입력 검사',reason:'빈 값'})
const checked=(...verdicts)=>({quality:{evidence:{verdicts}}})
const base={mode:'Auto',status:'완료',changed:true,steps:[{name:'Codex',role:'개발',status:'완료',text:'고쳤습니다'}]}
const STATES=[
  ['실행',{status:'실행 중',steps:[{name:'Codex',role:'개발',status:'실행 중'}]},'AI가 작업 중','AI at work','실행 중 · Codex · 개발'],
  ['토의',talk(),'AI들이 의논 중','AIs are talking it over',/^실행 중 · Codex/],
  ['논의',{mode:'Discuss',status:'실행 중',steps:[]},'AI들이 의논 중','AIs are talking it over','실행 중 · 준비 중'],
  ['보완',checked(verdict('미충족'),verdict('충족'),verdict('미충족')),'고칠 곳이 2개 남았어요','2 things left to fix','보완 필요'],
  ['보완 1개',checked(verdict('미충족')),'고칠 곳이 1개 남았어요','1 thing left to fix','보완 필요'],
  ['반영',{},'확인할 차례예요','Your turn to check','반영 대기'],
  ['승인',{status:'승인 대기',steps:[]},'시작을 승인해 주세요','Approve to start','승인 대기 1건'],
  ['실패',{status:'실패',changed:false},'끝내지 못했어요','Could not finish','실패'],
  ['검증 실패',{status:'검증 실패'},'끝내지 못했어요','Could not finish','검증 실패'],
  ['미검증',{validation:{ok:true,unverified:true,checked:0,tests:{ran:false,reason:'no_test_script'},summary:'미검증: 긴 설명'}},'테스트 스크립트 없음','No test script','미검증'],
]

test('대화 목록은 제목과 쉬운 말 한 줄이고 보완 필요·미검증만 상태 이름을 함께 보인다',async t=>{
  const jobs=STATES.map(([name,job],i)=>({...base,...job,id:'j'+i,session:name,prompt:'요청 '+i,date:500-i}))
  jobs.push({...base,id:'idle',session:'끝남',prompt:'끝난 요청',changed:false,date:1})
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const {all}=await page(t,{lang,jobs})
    const row=name=>all('#threadList .thread').find(button=>button.dataset.name===name)
    for(const [name,,ko,en,label] of STATES){
      const lines=[...row(name).children].slice(1)
      assert.equal(lines.length,1,name+' 한 줄')
      assert.equal(row(name).querySelector('.thread-plain').textContent,lang==='ko'?ko:en,name)
      const word=row(name).querySelector('.thread-status').textContent
      assert.equal(row(name).querySelector('.thread-status').classList.contains('x-sr-only'),!/^(보완|미검증)/.test(name),name)
      if(lang==='en')assert.doesNotMatch(word,HANGUL,name)
      else if(label instanceof RegExp)assert.match(word,label)
      else assert.equal(word,label)
    }
    assert.match(row('끝남').querySelector('.thread-line').textContent,lang==='ko'?/^답변 완료 · /:/^Answered · /)
  })
})

test('확인하지 못한 이유나 개수가 없으면 지어내지 않고 원격 기기에는 승인하라고 하지 않는다',()=>{
  const state=(job,remote)=>threadState([{...base,...job}],{},null,remote)
  assert.deepEqual([state({validation:{ok:true,unverified:true}}).label,state({validation:{ok:true,unverified:true}}).plain],['미검증',''])
  assert.equal(state({validation:{ok:true,unverified:true,summary:'미검증: 검사할 파일 없음'}}).plain,'검사할 파일 없음')
  assert.equal(state({outcome:'보완 필요'}).plain,'고칠 곳이 남았어요')
  assert.equal(state({status:'승인 대기'},true).plain,'승인을 기다리고 있어요')
})

test('새로 시작하기는 목록 맨 위의 주요 버튼이고 새 대화를 연다',async t=>{
  for(const [lang,name] of [['ko','새로 시작하기'],['en','Start something new']])await t.test(lang,async t=>{
    const {el}=await page(t,{lang,jobs:[{...base,id:'a',session:'기본',prompt:'앞 요청',date:1}]})
    const fresh=el('#fresh')
    assert.equal(fresh.textContent,name)
    assert.ok(fresh.compareDocumentPosition(el('#threadList'))&4)
    assert.equal(el('#newThread').getAttribute('aria-label'),name)
    fresh.click()
    assert.match(el('#session').value,/^새 대화 · \d+$/)
    assert.equal(el('.exchange'),null)
  })
})

const answered={id:'c1',chat:true,mode:'Codex',session:'기본',status:'완료',prompt:'왜 안 눌려?',date:50,steps:[{name:'Codex',role:'대화',status:'완료',text:'이벤트가 빠졌습니다. 고칠까요?'}]}

test('입력창 위에는 토론 모드 스위치 하나가 있고 켜면 토의를 시작하고 끄면 자동으로 정한다',async t=>{
  for(const [lang,name] of [['ko','토론 모드'],['en','Debate mode']])await t.test(lang,async t=>{
    const ui=await page(t,{lang,mainChat:CHAT}),button=ui.el('#talkStart')
    await delay(0)
    assert.deepEqual([button.tagName,button.getAttribute('role'),button.getAttribute('aria-checked'),button.textContent,button.hidden],['BUTTON','switch','false',name,false])
    assert.equal(button.closest('#compose'),null)
    assert.ok(button.compareDocumentPosition(ui.el('#compose'))&4)
    for(const gone of ['#modeChips','#intentSwitch','#workIntent','#talkIntent'])assert.equal(ui.el(gone),null,gone)
    if(lang==='en')assert.doesNotMatch(button.title+ui.el('#compose textarea').placeholder,HANGUL)
    button.click()
    assert.equal(ui.on(),true)
    // The English text follows a moment later.
    await delay(0)
    assert.equal(ui.sends(),lang==='ko'?'토의 시작':'Start a Talk')
    await ui.until(()=>/Codex, Claude/.test(ui.el('#talkInfo').textContent))
    ui.send('로그인 버튼 고쳐 줘')
    await ui.until(()=>ui.sent.length===1)
    assert.deepEqual([ui.sent[0].mode,ui.sent[0].talkStyle,ui.sent[0].chat],['Talk','opinions',undefined])
    await ui.until(()=>!ui.el('#startWork').disabled)
    button.click()
    assert.equal(ui.on(),false)
    ui.send('로그인은 어떻게 동작해?')
    await ui.until(()=>ui.sent.length===2)
    assert.equal(ui.sent[1].chat,true)
  })
})

test('토론 모드가 꺼져 있으면 글마다 질문과 작업을 스스로 정하고 보내기 전에 버튼 이름으로 알린다',async t=>{
  const ui=await page(t,{mainChat:CHAT})
  assert.equal(ui.el('#compose textarea').placeholder,'궁금한 점이나 할 일을 편하게 적어 주세요')
  for(const [text,chat] of [['로그인은 어떻게 동작해?',true],['로그인 버튼 고쳐 줘',false],['로그인 화면',true],['Can you add a dark mode?',false],['안녕',true]]){
    const before=ui.sent.length
    ui.type(text)
    assert.equal(ui.sends(),chat?'질문 보내기':'작업 시작',text)
    ui.enter()
    await ui.until(()=>ui.sent.length===before+1&&!ui.el('#compose textarea').value,text)
    const {chat:sent,mode}=ui.sent.at(-1)
    assert.deepEqual([sent,mode],[chat,'Auto'],text)
    await ui.until(()=>!ui.el('#startWork').disabled)
  }
  // Filled in without an input event, the text is still judged when it is sent.
  ui.el('#compose textarea').value='README 오타 수정'
  ui.el('#cd-chat-submit').hidden=true
  ui.el('#startWork').click()
  await ui.until(()=>ui.sent.length===6)
  assert.equal(ui.sent[5].chat,false)
})

test('답변 뒤의 "그렇게 해 줘"는 작업이 되고 앞 대화가 없으면 질문으로 둔다',async t=>{
  for(const [label,jobs,text,chat] of [
    ['답변 뒤 고쳐 줘',[answered],'그렇게 고쳐 줘',false],['답변 뒤 해 줘',[answered],'그렇게 해 줘',false],['답변 뒤 do it',[answered],'do it',false],
    ['답변 뒤 질문',[answered],'왜 그런 거야?',true],['답변 뒤 맞장구',[answered],'좋아',true],
    ['다른 대화의 답변',[{...answered,session:'다른 대화',date:10},{...base,id:'w',session:'끝난 일',prompt:'앞 작업',changed:false,date:90}],'질문이 있어',true],
    ['처음부터 해 줘',[],'그렇게 해 줘',true],
    ['작업 뒤 문제',[{...base,id:'w',session:'기본',prompt:'앞 작업',changed:false,date:90}],'버튼이 아직 안 눌려',false]
  ])await t.test(label,async t=>{
    const ui=await page(t,{mainChat:CHAT,jobs})
    ui.send(text)
    await ui.until(()=>ui.sent.length===1)
    assert.equal(ui.sent[0].chat,chat)
  })
})

test('기본 LLM이 없거나 쓸 수 없으면 모두 작업으로 보낸다',async t=>{
  for(const [label,extra] of [['없음',{}],['연결 안 됨',{mainChat:{name:'Gemini',model:'',effort:'auto'}}]])await t.test(label,async t=>{
    const ui=await page(t,extra)
    assert.equal(ui.el('#compose textarea').placeholder,'무엇을 만들거나 고칠까요? 편하게 적어 주세요')
    ui.type('로그인은 어떻게 동작해?')
    assert.equal(ui.sends(),'작업 시작')
    ui.enter()
    await ui.until(()=>ui.sent.length===1)
    assert.equal(ui.sent[0].chat,false)
  })
})

test('직접 고른 AI와 명령, 예약, 다른 화면이 넣은 초안은 작업이고 기본 LLM을 고른 질문만 대화다',async t=>{
  const commands={Codex:[{name:'tidy'}],Claude:[{name:'review'}]}
  const pick=(id,value)=>ui=>{ui.el(id).value=value;ui.el(id).dispatchEvent(new ui.window.Event('change',{bubbles:true}))}
  for(const [label,setup,text,chat] of [
    ['기본 LLM을 골라 질문',pick('#mode','Codex'),'로그인은 어떻게 동작해?',true],
    ['기본 LLM을 골라 애매한 글',pick('#mode','Codex'),'로그인 화면',false],
    ['다른 AI를 골라 질문',pick('#mode','Claude'),'로그인은 어떻게 동작해?',false],
    ['개발 + 검토',pick('#mode','Review'),'로그인은 어떻게 동작해?',false],
    ['모델까지 고른 질문',ui=>{pick('#mode','Codex')(ui);pick('#model',models.Codex[0])(ui)},'로그인은 어떻게 동작해?',false],
    ['다른 AI의 명령',()=>{},'/review',false],
    ['기본 LLM의 명령',()=>{},'$tidy',false],
    ['기본 LLM의 명령으로 질문',()=>{},'$tidy 왜 이렇게 나뉘어 있어?',true],
    ['예약',ui=>{ui.el('#queue').checked=true},'로그인은 어떻게 동작해?',false]
  ])await t.test(label,async t=>{
    const ui=await page(t,{mainChat:CHAT,commands})
    setup(ui)
    ui.send(text)
    await ui.until(()=>ui.sent.length===1)
    assert.equal(ui.sent[0].chat,chat)
  })
  await t.test('초안',async t=>{
    const ui=await page(t,{mainChat:CHAT})
    ui.type('아래 자료를 요약해 줘.')
    assert.equal(ui.sends(),'질문 보내기')
    ui.window.dispatchEvent(new ui.window.Event('anthias:task-draft'))
    assert.equal(ui.sends(),'작업 시작')
    ui.type('아래 자료를 짧게 요약해 줘.')
    assert.equal(ui.sends(),'작업 시작')
    ui.type('')
    ui.type('아래 자료를 요약해 줘.')
    assert.equal(ui.sends(),'질문 보내기')
  })
})

test('토의가 진행 중이면 스위치는 켜진 채로 있고 바꾼 선택은 끝난 뒤 적용된다',async t=>{
  const job=talk()
  const ui=await page(t,{jobs:[job],mainChat:CHAT})
  assert.equal(ui.on(),true)
  ui.el('#talkStart').click()
  assert.deepEqual([ui.on(),ui.el('#talkHint').textContent],[true,'진행 중인 토의가 끝난 뒤에도 토론 모드를 켜 둡니다.'])
  ui.el('#talkStart').click()
  assert.deepEqual([ui.on(),ui.el('#talkHint').textContent],[true,'진행 중인 토의가 끝나면 토론 모드를 끕니다.'])
  ui.send('짧게 고쳐 줘')
  await ui.until(()=>ui.controls.length)
  assert.deepEqual(ui.controls,[{action:'steer',id:'t1',text:'짧게 고쳐 줘'}])
  assert.deepEqual(ui.sent,[])
  job.status='완료'
  await ui.until(()=>{
    if(!ui.on())return true
    ui.window.dispatchEvent(new ui.window.Event('online'))
    return false
  },'끝난 뒤 꺼짐')
})

test('원격 기기는 지금처럼 모두 작업으로 보내고 요청을 보낼 수 없으면 스위치를 숨긴다',async t=>{
  const remote={remote:true,providers:undefined,mainChat:undefined}
  await t.test('조회 전용',async t=>assert.equal((await page(t,{...remote,grant:null})).el('#talkStart').hidden,true))
  await t.test('요청 차단',async t=>assert.equal((await page(t,{...remote,requestsBlocked:true,grant:{remaining:3,expires:Date.now()+600000}})).el('#talkStart').hidden,true))
  await t.test('승인 후 실행',async t=>{
    const ui=await page(t,{...remote,grant:{remaining:0,expires:Date.now()+600000}})
    assert.deepEqual([ui.el('#talkStart').hidden,ui.on()],[false,false])
    assert.equal(ui.el('#dock').dataset.policy,'승인 후 실행')
    ui.type('로그인은 어떻게 동작해?')
    assert.equal(ui.sends(),'승인 요청 보내기')
    ui.enter()
    await ui.until(()=>ui.sent.length===1)
    assert.equal(ui.sent[0].chat,false)
    await ui.until(()=>!ui.el('#startWork').disabled)
    ui.el('#talkStart').click()
    assert.equal(ui.sends(),'승인 요청 보내기')
  })
})

test('대화 목록은 대화 화면에만 있고 현황·프로젝트·설정·상세는 전체 폭을 쓴다',async t=>{
  const {window,el,all}=await page(t,{jobs:[{...base,id:'a',session:'기본',prompt:'요청',date:1}]})
  const shown=()=>[window.document.body.dataset.page,el('#room').dataset.page,el('#rail').hidden,el('#menuToggle').hidden]
  assert.deepEqual(shown(),['chat','chat',false,false])
  for(const screen of ['dash','tools','prefs']){
    el(`#destinations [data-screen=${screen}]`).click()
    assert.deepEqual(shown(),[screen,screen,true,true])
  }
  window.dispatchEvent(new window.CustomEvent('anthias:detail',{detail:'a'}))
  assert.deepEqual(shown(),['detail','detail',true,true])
  el('#goBack').click()
  assert.deepEqual(shown(),['chat','chat',false,false])
  const css=postcss.parse(readFileSync('public/conversation.css','utf8'))
  const value=(selector,prop)=>css.nodes.filter(n=>n.type==='rule'&&n.selector===selector).flatMap(n=>n.nodes).findLast(d=>d.prop===prop)?.value
  assert.equal(value('#room:not([hidden],[data-page=chat])','grid-template-columns'),'minmax(0,1fr)')
  assert.match(value('#surface>section:not(#chatPage)','width'),/1120px/)
  assert.equal(all('#rail').length,1)
})

test('프로젝트 선택·검색·관리는 버튼 하나 뒤에 있고 닫으면 검색을 지운다',async t=>{
  const {window,el,all}=await page(t,{jobs:[{...base,id:'a',session:'하나',prompt:'하나',date:2},{...base,id:'b',session:'둘',prompt:'둘',date:1}]})
  const tools=el('#listTools'),more=el('#listMore')
  for(const id of ['quickRepo','findThread','searchThread','threadManage','attentionFilter'])assert.ok(tools.contains(el('#'+id)),id)
  assert.deepEqual([tools.hidden,more.getAttribute('aria-expanded'),more.getAttribute('aria-controls')],[true,'false','listTools'])
  more.click()
  assert.deepEqual([tools.hidden,more.getAttribute('aria-expanded')],[false,'true'])
  assert.equal(window.document.activeElement,el('#searchThread'))
  const visible=()=>all('#threadList .thread').filter(b=>!b.hidden).map(b=>b.dataset.name)
  const before=visible()
  el('#searchThread').value='하나'
  el('#searchThread').dispatchEvent(new window.Event('input',{bubbles:true}))
  assert.deepEqual(visible(),['하나'])
  more.click()
  assert.deepEqual([tools.hidden,el('#searchThread').value,visible()],[true,'',before])
  // The shortcut works from every screen.
  el('#destinations [data-screen=dash]').click()
  window.document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))
  assert.deepEqual([el('#chatPage').hidden,tools.hidden,window.document.activeElement===el('#searchThread')],[false,false,true])
})

test('머리글 오른쪽은 연결된 AI 수와 프로젝트를 한 줄로 적고 프로젝트를 누르면 프로젝트 화면이 열린다',async t=>{
  const provider=(name,ready=true,enabled=true)=>({name,ready,enabled})
  for(const [lang,ais] of [['ko','AI 2개 연결됨'],['en','2 AIs connected']])await t.test(lang,async t=>{
    const {el}=await page(t,{lang,providers:[provider('Codex'),provider('Claude'),provider('Gemini',false),provider('Grok',true,false)]})
    assert.equal(el('#headAis').textContent,ais)
    assert.equal(el('#headInfo').textContent,ais+' · '+el('#project').textContent)
    assert.equal(el('#connection').classList.contains('is-ok'),true)
    el('#headProject').click()
    assert.equal(el('#toolsPage').hidden,false)
  })
})

test('입력창에는 첨부·옵션·보내기만 있고 이어서 작업은 옵션 안에 있다',async t=>{
  for(const [lang,send] of [['ko','보내기'],['en','Send']])await t.test(lang,async t=>{
    const {el,all}=await page(t,{lang,mainChat:CHAT})
    assert.ok(el('#quickOptions').contains(el('#continueChoice')))
    assert.deepEqual(all('#compose>footer>*').map(n=>n.id).sort(),['activeModel','attachFile','cd-chat-submit','startWork'].sort())
    assert.deepEqual([el('#startWork').dataset.send,el('#cd-chat-submit').dataset.send],[send,send])
    el('#activeModel').click()
    assert.equal(el('#quickOptions').hidden,false)
  })
})

test('요청 옵션의 모델 목록은 CLI가 알려 준 모델을 보여 주고, 목록이 바뀌어도 고른 모델을 지킨다',async t=>{
  const {window,el,state,sent,send,until}=await page(t,{catalogModels:{Codex:['gpt-7-sol']}})
  const options=()=>[...el('#model').options].map(option=>option.value)
  el('#mode').value='Codex'
  el('#mode').dispatchEvent(new window.Event('change',{bubbles:true}))
  assert.deepEqual(options(),['',...models.Codex,'gpt-7-sol'])
  el('#model').value='gpt-7-sol'
  el('#model').dispatchEvent(new window.Event('change',{bubbles:true}))
  assert.match(el('#preview').textContent,/gpt-7-sol/)
  state.catalogModels={Codex:['gpt-8-sol']}
  send('버튼 색을 바꿔 줘')
  await until(()=>options().includes('gpt-8-sol'),'새 모델 표시')
  assert.equal(sent[0].model,'gpt-7-sol')
  assert.equal(el('#model').value,'gpt-7-sol')
  assert.deepEqual(options(),['',...models.Codex,'gpt-8-sol','gpt-7-sol'])
  el('#mode').value='Claude'
  el('#mode').dispatchEvent(new window.Event('change',{bubbles:true}))
  // Nothing was found for Claude yet, so its list only has the CLI's own choice.
  assert.deepEqual([el('#model').value,options()],['',['']])
  assert.equal(el('#model').options[0].text,'CLI 기본값')
  assert.equal(el('#modelLabel').hidden,false)
  state.catalogModels={Claude:['opus','nova']}
  send('버튼 색을 바꿔 줘')
  await until(()=>options().includes('nova'),'Claude 모델 표시')
  assert.deepEqual(options(),['','opus','nova'])
})

test('요청 옵션은 잠긴 모델을 고를 수 없게 보여 주고, 서버가 거절하면 이유를 알린다',async t=>{
  const reason='Fable 5.2 requires usage credits',fable={agent:'Claude',model:'fable',reason,until:Date.now()+1000}
  for(const [lang,label,empty] of [['ko','🔒 fable · 요금제에서 쓸 수 없음','CLI 기본값'],['en','🔒 fable · Not on your plan','CLI default']])await t.test(lang,async t=>{
    const {window,el,state,send,sent,until}=await page(t,{lang,catalogModels:{Claude:['fable','opus']}})
    const options=()=>[...el('#model').options].map(o=>[o.value,o.text,o.disabled,o.title])
    el('#mode').value='Claude'
    el('#mode').dispatchEvent(new window.Event('change',{bubbles:true}))
    await until(()=>options()[0][1]===empty,'기본 항목')
    assert.deepEqual(options(),[['',empty,false,''],['fable','fable',false,''],['opus','opus',false,'']])
    el('#model').value='fable'
    el('#model').dispatchEvent(new window.Event('change',{bubbles:true}))
    // The refusal is learned while the page is open.
    state.lockedModels=[fable]
    state.refuse={error:'model_locked',...fable}
    send('버튼 색을 바꿔 줘')
    await until(()=>options()[1][1]===label,'잠긴 모델 표시')
    assert.deepEqual(options()[1],['fable',label,true,reason])
    await until(()=>window.document.body.textContent.includes(label+' · '+reason),'거절 이유')
    assert.equal(el('#model').value,'')
    assert.equal(sent[0].model,'fable')
  })
})
