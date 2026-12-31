import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'

test('원격 iPhone 다크 모드에서 PWA 가이드·힌트·대화 토큰/한도 표시를 검증한다',async t=>{
  const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{
    url:'https://anthias.example',
  })
  Object.defineProperty(window.navigator,"userAgent",{value:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  })
  window.matchMedia=q=>({
    matches:q.includes('prefers-color-scheme: dark'),
    media:q,
    addEventListener(){},
    removeEventListener(){},
    addListener(){},
    removeListener(){},
  })
  const state={
    remote:true,
    authorized:true,
    grant:{remaining:0,expires:Date.now()+300000},
    jobs:[{
      id:'1',
      prompt:'모바일 레이아웃 확인 '.repeat(20),
      status:'완료',
      mode:'Auto',
      date:10,
      session:'기본',
      steps:[
        {name:'Codex',role:'개발',status:'완료',text:'레이아웃을 정리했습니다.',usage:{input:32465,output:0}},
        {name:'Gemini',role:'검토',status:'완료',text:'이상 없습니다.',usage:{input:32465,output:0}},
      ],
      quotaUsed:{Codex:0.3},
    }],
    available:['Codex','Gemini'],
    order:['Codex','Gemini'],
    quota:{},
    projectId:'p',
    project:'test',
    projects:[],
    providers:[],
    preferred:{},
    stats:{},
    slack:{},
    mainChat:{name:'Codex',effort:'auto'},
  }
  const saved={}
  const navDesc=Object.getOwnPropertyDescriptor(globalThis,'navigator')
  for(const [key,value] of Object.entries({
    window,
    document:window.document,
    Option:window.Option,
    matchMedia:window.matchMedia,
    localStorage:window.localStorage,
    setInterval:()=>0,
    fetch:async()=>Response.json(state),
  })){
    saved[key]=globalThis[key]
    globalThis[key]=value
  }
  Object.defineProperty(globalThis,'navigator',{value:window.navigator,configurable:true})
  t.after(()=>{
    Object.assign(globalThis,saved)
    if(navDesc)Object.defineProperty(globalThis,'navigator',navDesc)
    else delete globalThis.navigator
    window.close()
  })
  await import('../public/app.js?mobile-layout')
  await new Promise(r=>setImmediate(r))

  const el=s=>document.querySelector(s)
  assert.equal(el('header #studio-pwa'),null)
  assert(el('#prefsPage #hint'))

  // The switch stands above the message box; the Talk level waits next to it until Debate mode is on.
  assert.deepEqual([...document.querySelectorAll('#talkStart,#compose footer>button')].map(n=>n.id).slice(0,3),['talkStart','attachFile','activeModel'])
  assert.equal(el('#compose #talkLevelPick'),null)
  assert.equal(el('#talkLevelPick').hidden,true)
  assert.equal(el('#requestBanner').hidden,true)
  assert.equal(el('#talkStart').textContent,'토론 모드')
  for(const id of ['attachFile','activeModel','talkLevelPick'])assert(el('#'+id).getAttribute('aria-label'),id)

  assert(el('.question.excerpt'))
  el('.expand').click()
  assert.equal(el('.expand').getAttribute('aria-expanded'),'true')
  assert(!el('.question.excerpt'))
  assert(el('#destinations [data-screen=dash]'))
  const footnote=el('#messages .footnote')?.textContent||''
  assert.match(footnote,/32k/)
  assert.match(footnote,/0\.3%/)

  el('[data-screen=prefs]').click()
  assert.equal(el('#prefsPage').hidden,false)
  const guideBtn=el('#prefsPage .st-ios-guide-btn')
  assert(guideBtn)
  guideBtn.click()
  const guide=el('#prefsPage #studio-ios-guide')
  assert(guide)
  assert.equal(guide.hidden,false)
  if('open' in guide)assert.equal(guide.open,true)
})
