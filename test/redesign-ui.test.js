import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import postcss from 'postcss'
import {threadState} from '../public/conversation.js'

// Tabs, conversation list and the choices above the message box, on a simulated DOM with a mocked server.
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
  return {window,state,sent,controls,el,all,until,
    chip:kind=>el(`#modeChips [data-ask=${kind}]`),
    picked:()=>all('#modeChips [aria-pressed=true]').map(chip=>chip.dataset.ask),
    send(text){
      const input=el('#compose textarea')
      input.value=text
      input.dispatchEvent(new window.Event('input',{bubbles:true}))
      input.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
    }}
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

    el('#menuToggle').click()
    assert.deepEqual([el('#rail').inert,el('#surface').inert,el('#topline').inert,usable()],[false,true,true,true])
    tabs[3].click()
    assert.deepEqual([el('#rail').inert,el('#surface').inert,Boolean(el('#topline').inert)],[true,false,false])
    assert.equal(el('#prefsPage').hidden,false)
  })
})

test('탭은 PC에서 44px 알약이고 휴대폰에서 안전 영역을 비운 56px 고정 막대다',()=>{
  const css=postcss.parse(readFileSync('public/conversation.css','utf8'))
  const phone=css.nodes.filter(node=>node.type==='atrule'&&node.params==='(max-width:760px)').flatMap(node=>node.nodes)
  const style=(selector,scope=css.nodes)=>Object.fromEntries(scope.filter(node=>node.type==='rule'&&node.selectors.includes(selector))
    .flatMap(node=>node.nodes.filter(d=>d.type==='decl').map(d=>[d.prop,d.value])))
  const pill=style('#destinations button')
  assert.deepEqual([pill['min-height'],pill['border-radius']],['44px','999px'])
  assert.equal(style('#destinations button[aria-current=true]').background,'var(--pill)')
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
  for(const [selector,scope] of [['#modeChips button',css.nodes],['#modeChips button',phone],['#room #rail #fresh',css.nodes],['#firstRunGuide .first-run-go',css.nodes]])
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

test('대화 목록은 상태 이름 옆에 쉬운 말 한 줄을 한·영으로 적고 상태가 없으면 최근 답변을 보인다',async t=>{
  const jobs=STATES.map(([name,job],i)=>({...base,...job,id:'j'+i,session:name,prompt:'요청 '+i,date:500-i}))
  jobs.push({...base,id:'idle',session:'끝남',prompt:'끝난 요청',changed:false,date:1})
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const {all}=await page(t,{lang,jobs})
    const row=name=>all('#threadList .thread').find(button=>button.dataset.name===name)
    for(const [name,,ko,en,label] of STATES){
      const lines=[...row(name).children].slice(2)
      assert.equal(lines.length,1,name+' 한 줄')
      assert.equal(row(name).querySelector('.thread-plain').textContent,lang==='ko'?ko:en,name)
      const word=row(name).querySelector('.thread-status').textContent
      if(lang==='en')assert.doesNotMatch(word,HANGUL,name)
      else if(label instanceof RegExp)assert.match(word,label)
      else assert.equal(word,label)
    }
    assert.equal(row('끝남').querySelector('.thread-line'),null)
    assert.equal(row('끝남').querySelector('.thread-excerpt').textContent,'고쳤습니다')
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

test('입력창 위 세 칩은 작업·대화·토의로 보내고 기존 버튼과 상태가 같다',async t=>{
  const ui=await page(t,{mainChat:CHAT})
  assert.equal(ui.el('#compose #modeChips'),null)
  assert.ok(ui.el('#modeChips').compareDocumentPosition(ui.el('#compose'))&4)
  assert.deepEqual(ui.picked(),['chat'])
  ui.send('질문')
  await ui.until(()=>ui.sent.length===1)
  assert.equal(ui.sent[0].chat,true)

  ui.chip('work').click()
  assert.deepEqual(ui.picked(),['work'])
  assert.equal(ui.el('#workIntent').getAttribute('aria-pressed'),'true')
  assert.equal(ui.el('#compose textarea').placeholder,'무엇을 만들거나 고칠까요? 편하게 적어 주세요')
  await ui.until(()=>!ui.el('#startWork').disabled)
  ui.send('고쳐 줘')
  await ui.until(()=>ui.sent.length===2)
  assert.deepEqual([Boolean(ui.sent[1].chat),ui.sent[1].mode],[false,'Auto'])

  ui.chip('talk').click()
  assert.deepEqual(ui.picked(),['talk'])
  assert.equal(ui.el('#talkStart').getAttribute('aria-pressed'),'true')
  await ui.until(()=>ui.el('#talkInfo').textContent==='참여 AI Codex, Claude')
  ui.send('의논해 줘')
  await ui.until(()=>ui.sent.length===3)
  assert.equal(ui.sent[2].mode,'Talk')
  // The older controls move the chips too.
  await ui.until(()=>!ui.el('#startWork').disabled)
  ui.el('#talkStart').click()
  assert.deepEqual(ui.picked(),['work'])
  ui.el('#talkIntent').click()
  assert.deepEqual(ui.picked(),['chat'])
})

test('토의가 진행 중이면 칩은 의논하기에 머물고 바꾼 선택은 끝난 뒤 적용된다',async t=>{
  const job=talk()
  const ui=await page(t,{jobs:[job],mainChat:CHAT})
  assert.deepEqual(ui.picked(),['talk'])
  ui.chip('work').click()
  assert.deepEqual(ui.picked(),['talk'])
  assert.equal(ui.el('#talkHint').textContent,'진행 중인 토의가 끝난 뒤부터 고른 방식으로 보냅니다.')
  ui.send('짧게 정하자')
  await ui.until(()=>ui.controls.length)
  assert.deepEqual(ui.controls,[{action:'steer',id:'t1',text:'짧게 정하자'}])
  assert.deepEqual(ui.sent,[])
  job.status='완료'
  await ui.until(()=>{
    if(ui.picked()[0]==='work')return true
    ui.window.dispatchEvent(new ui.window.Event('online'))
    return false
  },'끝난 뒤 작업으로 바뀜')
})

test('기본 LLM이 없으면 물어보기는 이유를 알리고 선택을 바꾸지 않는다',async t=>{
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const ui=await page(t,{lang})
    assert.deepEqual(ui.picked(),['work'])
    assert.equal(ui.chip('chat').getAttribute('aria-disabled'),'true')
    ui.chip('chat').click()
    assert.deepEqual(ui.picked(),['work'])
    assert.match(ui.el('#talkHint').textContent,lang==='ko'?/기본 LLM이 있어야/:/needs a default LLM/)
    if(lang==='en'){
      await delay(0)
      assert.doesNotMatch(ui.el('#modeChips').textContent+ui.el('#compose textarea').placeholder+ui.el('#modeChips').getAttribute('aria-label')
        +ui.all('#modeChips button').map(chip=>chip.title).join(''),HANGUL)
    }
  })
})

test('원격 기기에는 보낼 수 있는 칩만 보이고 조회 전용이면 숨긴다',async t=>{
  const remote={remote:true,providers:undefined,mainChat:undefined}
  const visible=ui=>ui.el('#modeChips').hidden?[]:ui.all('#modeChips button:not([hidden])').map(chip=>chip.dataset.ask)
  await t.test('조회 전용',async t=>assert.deepEqual(visible(await page(t,{...remote,grant:null})),[]))
  await t.test('요청 차단',async t=>assert.deepEqual(visible(await page(t,{...remote,requestsBlocked:true,grant:{remaining:3,expires:Date.now()+600000}})),[]))
  await t.test('승인 후 실행',async t=>{
    const ui=await page(t,{...remote,grant:{remaining:0,expires:Date.now()+600000}})
    assert.deepEqual(visible(ui),['work','talk'])
    assert.equal(ui.el('#dock').dataset.policy,'승인 후 실행')
    assert.equal(ui.el('#startWork').getAttribute('aria-label'),'승인 요청 보내기')
    ui.chip('talk').click()
    assert.equal(ui.el('#startWork').getAttribute('aria-label'),'승인 요청 보내기')
  })
})
