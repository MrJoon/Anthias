import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {metrics} from '../server/ai/metrics.js'
import {translate} from '../public/language.js'

// Every text on the redesigned screens has to follow the chosen language. The page is walked on a simulated DOM
// with a mocked server. What a person or an AI wrote is in the other language's alphabet nowhere: English runs use
// English requests and answers, Korean runs use Korean ones, so any text in the wrong language is a missing translation.
const HTML=readFileSync('public/index.html','utf8')
const HANGUL=/[가-힣]/
let boots=0

function fixture(ko,extra){
  const now=Date.now(),say=(a,b)=>ko?a:b
  const usage={input:1200,output:300,cached:400,write:0,reasoning:50,usd:.02}
  const step=(name,role,status='완료',more)=>({name,role,status,text:say('답변입니다','The answer'),model:'gpt-6.2-sol',effort:'medium',started:now-90000,finished:now-30000,usage,...more})
  const verdict=(status,item=say('입력 검사','Input check'),reason=say('빈 값','Empty value'))=>({status,item,reason})
  const judged=(...verdicts)=>({quality:{evidence:{verdicts}}})
  const passed={ok:true,checked:2,tests:{ran:true,ok:true,reason:'passed',durationMs:65000,output:'ℹ pass 12'}}
  const work=[step('Codex','개발'),step('Claude','검토')]
  const done={mode:'Auto',status:'완료',changed:true,baseCommit:'base',depth:'standard',started:now-90000,finished:now-1000,steps:work,validation:passed}
  const list=[
    ['ready',{...done,...judged(verdict('충족')),tokens:50000,usd:1,turns:[say('앞 요청','Earlier request')]}],
    ['unreviewed',{...done,steps:[step('Codex','개발')],validation:{ok:true,checked:1,tests:{ran:false,ok:null,reason:'not_enabled'}}}],
    ['self',{...done,...judged(verdict('충족')),steps:[step('Codex','개발'),step('Codex','검토')]}],
    ['lanes',{...done,merged:true,parts:[{index:0,title:say('화면','Screen'),prompt:say('화면 고치기','Fix the screen'),review:{status:'통과',reviewer:'Claude'}},{index:1,title:say('서버','Server'),prompt:say('서버 고치기','Fix the server'),review:{status:'건너뜀',reason:'예산에 도달했습니다.'}}],
      steps:[step('Codex','개발','완료',{lane:1}),step('Gemini','개발','완료',{lane:2}),step('Claude','검토','완료',{lane:1})]}],
    ['fix',{...done,...judged(verdict('미충족'),verdict('충족'),verdict('미확인'))}],
    ['risky',{...done,risky:true,steps:[step('Codex','개발')]}],
    ['unverified',{...done,validation:{ok:true,unverified:true,checked:0,tests:{ran:false,reason:'no_test_script'}}}],
    ['timeout',{...done,status:'검증 실패',validation:{ok:false,checked:2,tests:{ran:true,ok:false,timedOut:true,reason:'timeout'}}}],
    ['applied',{...done,...judged(verdict('충족')),applied:now-500}],
    ['undone',{...done,...judged(verdict('충족')),undone:now-500}],
    ['failed',{...done,status:'실패',changed:false,validation:undefined,steps:[step('Codex','개발','실패',{text:'',usage:undefined})],guidance:{reason:'AI 로그인이 필요합니다.',actions:['check-connection','retry']}}],
    ['stopped',{...done,status:'중단',validation:undefined,steps:[step('Codex','개발','중단',{usage:undefined})]}],
    ['approval',{mode:'Auto',status:'승인 대기',steps:[],remote:true}],
    ['running',{mode:'Auto',status:'실행 중',started:now-60000,steps:[step('Codex','개발'),step('Claude','검토','실행 중',{finished:undefined,usage:undefined})]}],
    ['talk',{mode:'Talk',talkStyle:'opinions',talkLevel:'auto',status:'실행 중',started:now-60000,steps:[step('Codex','토의 의견','완료',{round:1}),step('Claude','토의 의견','실행 중',{round:1,finished:undefined})]}],
    ['discuss',{mode:'Discuss',status:'실행 중',steps:[]}],
    ['queued',{mode:'Auto',status:'대기열',waiting:'session',when:now+3600000,steps:[]}],
    ['chat',{mode:'Auto',chat:true,status:'완료',steps:[step('Codex','대화')]}]
  ]
  const jobs=(extra?.jobs??list).map(([name,job],i)=>({id:name,session:say('대화 이름 ','Conversation ')+(i+1),prompt:say('로그인 고쳐 줘','Fix the login'),date:now-1000-i,...job}))
  const cell=(total,anthias,more)=>({total,anthias,direct:total-anthias,cached:10,...more})
  const model=(name,id,last)=>({name,model:id,daily:[...Array(6).fill(null),last],weekly:[null,null,null,last]})
  const {jobs:_,...rest}=extra||{}
  return {
    remote:false,projectId:'p1',project:'demo',defaultProjectId:'p1',sourceDirty:{count:2,files:['a.js','b.js']},
    projects:[{id:'p1',name:'demo',root:'/tmp/demo',favorite:true},{id:'p2',name:'docs',root:'/tmp/docs'}],
    projectSummary:[{id:'p1',name:'demo',running:2,active:2,attention:1,applied:2,periods:metrics(jobs,now).periods},{id:'p2',name:'docs',running:1,active:1,attention:2,applied:0,periods:metrics([],now).periods}],
    creationFolder:'/tmp/new',creationMode:'ask',threads:{},available:['Claude','Codex','Grok'],order:['Claude','Codex','Grok'],
    providers:[
      {name:'Claude',installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true},
      {name:'Codex',installed:true,enabled:true,ready:true,status:'사용 가능'},
      {name:'Gemini',installed:true,enabled:true,ready:false,status:'로그인 필요',canTest:true},
      {name:'Grok',installed:false,enabled:false,ready:false,status:'미설치'}],
    quota:{Claude:{five:82,fiveResetAt:now+7200000,week:64,weekResetAt:now+3*86400000},Codex:{five:0,fiveResetAt:now+3600000,week:24,weekResetAt:now+6*86400000},Grok:{planRemaining:55,planResetAt:now+4*3600000}},
    reserve:{Claude:0,Codex:30,Gemini:0,Grok:0},paused:{},
    localUsage:{scannedAt:now,days:Array.from({length:7},(_,i)=>'2026-12-'+(10+i)),weeks:['2026-11-23','2026-11-30','2026-12-07','2026-12-14'],
      sources:{Claude:{status:'ok',failed:1,skipped:2},Codex:{status:'reading'},Gemini:{status:'unreadable'},Grok:{status:'missing'}},
      models:[model('Claude','claude-opus-5-6',cell(4000,1000)),model('Codex','gpt-6.2-sol',cell(2500,1500,{unmeasured:2})),model('Gemini','gemini-4-neon',cell(330,550,{mismatch:true}))]},
    metrics:metrics(jobs,now),allMetrics:metrics(jobs,now),savings:{observed:{Codex:{five:{seen:0,count:0},week:{seen:0,count:0}}},results:{},plan:{seen:0,count:0}},
    quotaTrend:{Claude:{series:[[now-3600000,90],[now,82]],projection:null}},
    preferred:{},stats:{},slack:{},hub:{roles:{},memory:'',mcp:3000,ollama:true,
      board:[{id:'c1',title:say('첫 할 일','First item'),prompt:say('설명','Notes'),job:'ready'},{id:'c2',title:say('둘째','Second'),prompt:say('설명','Notes'),after:'c1'},{id:'c3',title:say('셋째','Third'),prompt:say('설명','Notes')},{id:'c4',title:say('넷째','Fourth'),prompt:say('설명','Notes'),job:'ready',accepted:true}],
      timers:[{id:'t1',prompt:say('매일 점검','Daily check'),count:2,next:now+3600000},{id:'t2',prompt:say('끝난 점검','Old check'),count:0}],
      plugins:[{id:'g1',version:1,name:say('점검','Check'),mode:'Review',strategy:'balanced',prompt:say('살펴봐 줘','Look at it')}],
      audit:['experiment','group','connectors','request','ollama','settings','plugin','timer','card','accept','remove','run','scheduled','expired','approve','reject','approveSession'].map(event=>({event,actor:'phone',at:now,ref:event==='request'?'chat':''}))},mainChat:{name:'Codex',model:'',effort:'auto'},depth:'standard',effort:'auto',
    routingPolicy:{auto:true,fallback:true,crossReview:true,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
    jobs,...rest
  }
}

const realSetTimeout=globalThis.setTimeout,realClearTimeout=globalThis.clearTimeout

async function page(t,lang,extra){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.localStorage.setItem('anthias.pcs.v1',JSON.stringify([{name:lang==='ko'?'집 PC':'Home PC',origin:'https://home.example.com'}]))
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  const preview=extra?.preview
  const rest=extra?{...extra}:extra
  if(rest)delete rest.preview
  const state=fixture(lang==='ko',rest),asked=[]
  const ask=answer=>text=>{asked.push(text);return answer}
  const issue=lang==='ko'?'로그인 오류':'Login error'
  const timers=new Set()
  const files=[{path:'src/login.js',added:3,deleted:1},{path:'logo.png',added:null,deleted:null}]
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,CustomEvent:window.CustomEvent,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,MutationObserver:window.MutationObserver,setInterval:()=>0,
    // Timers are tracked and cleared after the test, so a polling loop cannot keep the test process alive.
    setTimeout:(fn,ms,...args)=>{const id=realSetTimeout(()=>{timers.delete(id);fn(...args)},ms);timers.add(id);return id},
    clearTimeout:id=>{timers.delete(id);realClearTimeout(id)},location:{reload(){},hash:'',href:'http://localhost:4317/',origin:'http://localhost:4317',protocol:'http:',hostname:'localhost'},
    confirm:ask(false),prompt:ask(null),
    fetch:async(url,init={})=>{
      if(init.method==='POST'){
        const {action}=JSON.parse(init.body||'{}')
        const reply={
          'git.check':{repository:'a/b',branch:'main',base:'main',login:'phone',author:'phone',permission:'admin'},
          environment:url==='/hub'&&{rows:[{name:'Node',file:'node.js',version:'v24'},{name:'Git',file:'git.js'}]},
          issues:{rows:[{number:1,name:issue,url:'https://github.com/a/b/issues/1'}]},prs:{rows:[]},ci:{rows:[{number:2,name:issue,url:'https://github.com/a/b/actions/runs/2'}]},
          githubDetail:{text:issue},mcp:{rows:[]},ollama:{models:['llama-3'],text:issue},list:url==='/deploy'&&{names:['deploy.yml'],branch:'main',commit:'0123456789'},
          'preview.status':preview,'preview.start':preview,'preview.stop':preview&&{running:false}
        }[action]
        if(reply)return Response.json(reply)
        return Response.json(action==='storage'?{ids:['a','b'],logs:3}:action==='environment'?{node:'24.0.0',package:true,lock:true,modules:false}:action==='repos'?{repos:[]}:{})
      }
      if(url.startsWith('/diff/'))return Response.json({hash:'h',diff:'diff',files,source:{clean:false,moved:true},validation:{ok:true}})
      if(url==='/files')return Response.json({branch:'feature/ui',files:[]})
      return Response.json(state)
    }}
  window.alert=ask();window.confirm=bindings.confirm
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  t.after(async()=>{
    await delay(20)
    for(const [key,descriptor] of old)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]
    for(const id of timers)realClearTimeout(id)
    window.close()
  })
  await import('../public/app.js?screen-language-'+(++boots))
  const el=selector=>window.document.querySelector(selector),all=selector=>[...window.document.querySelectorAll(selector)]
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert.ok(el('#connection').textContent.startsWith('●'),el('#connection').textContent+' '+el('#error').textContent)
  await delay(10)
  return {window,state,asked,el,all}
}

// The depth panel is hidden and not filled in for remote connections.
const SKIP='[data-language],.guide-language,option[lang],script,style,code,pre,#workDepthPanel[hidden]'
// Every text and label below the root, shown or hidden, with the element it belongs to.
function texts(root){
  const walker=root.ownerDocument.createTreeWalker(root,4),found=[]
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    const text=node.data.trim()
    if(text)found.push([text,node.parentElement])
  }
  for(const node of root.querySelectorAll('[aria-label],[title],[placeholder]'))for(const name of ['aria-label','title','placeholder']){
    const text=node.getAttribute(name)
    if(text)found.push([text,node])
  }
  return found
}

const place=node=>{const names=[];for(let n=node;n&&names.length<4&&n.tagName!=='BODY';n=n.parentElement)names.unshift(n.tagName.toLowerCase()+(n.id?'#'+n.id:n.className?'.'+String(n.className).split(' ')[0]:''));return names.join('>')}


// Names, model ids, effort levels, paths, formats and the values of the fixture stay as they are in both languages.
// Korean text is checked for English words even when only part of it is English.
const NAMES=/https?:\/\/\S+|[\w.@-]*\/[\w.@/-]+|\b(?:claude|gpt|gemini|grok)-[\w.-]+|\b[\w-]+\.(?:js|json|png|md)\b|\bnode_modules\b|@uploads|\banthias-uploads\b|\bnpm (?:test|run dev|dev)\b|\bllama-3\b|\"origin\"|\bdeploy\.yml\b|\b(?:npm|gh)\b|\bmain(?= 브랜치| [·→])|\d+MB|\b(?:AI|PC|LLM|CLI|API|URL|PWA|README|IP|MCP|OK|HEAD)(?![A-Za-z])|\b(?:Anthias|Claude|Codex|Gemini|Grok|Orca|Cursor|Google Chat|Google|Stitch|Cloudflare|Slack|Discord|Microsoft|Windows|Mac|Spotlight|Ollama|Docker|CI|Teams|Mattermost|Telegram|GitHub|Actions|Git|PR|UI|UX|HTTPS|LTS|Custom|JSON|Node|USD|MCP|AM|PM|Auto|low|medium|high|xhigh|max|demo|docs|phone|tablet|admin|chat$)\b/g
const wrong={
  en:text=>HANGUL.test(text),
  ko:text=>/[A-Za-z]{2}/.test(text.replace(NAMES,''))
}

function collector(lang,{el,all,asked}){
  const doc=document,seen=new Map(),shown=new Set()
  const add=(text,where,node)=>{
    shown.add(text)
    if(!seen.has(text)&&wrong[lang](text)&&!node?.closest(SKIP))seen.set(text,where+(node?' '+place(node):''))
  }
  // On phones a style draws the policy label from its attribute.
  const scan=where=>{for(const [text,node] of texts(doc.body))add(text,where,node);add(el('#dock').dataset.policyLabel||'',where,el('#dock'))}
  const open=async screen=>{el(`[data-screen=${screen}]`).click();await delay(15);for(const box of doc.querySelectorAll('details'))box.open=true;await delay(5);scan(screen)}
  return {
    scan,open,shown,
    async tabs(){for(const screen of ['chat','dash','tools','prefs'])await open(screen)},
    // Opens every window and asks every question behind the buttons; the mocked answers are always "no".
    async buttons(selector,skip='[data-language]'){
      const count=all(selector).length
      for(let i=0;i<count;i++){
        const button=all(selector)[i]
        if(!button||button.disabled||button.closest(skip))continue
        const name=button.textContent.trim()
        button.click();await delay(5)
        scan('after "'+name+'"')
        for(const box of all('dialog'))if(box.open)box.close()
      }
    },
    check(){
      for(const text of asked)add(String(text),'question')
      assert.deepEqual([...seen].map(([text,where])=>text.slice(0,160)+'  ←  '+where),[],lang==='en'?'Korean text left in the English UI':'English text left in the Korean UI')
    }
  }
}

for(const lang of ['en','ko']){
  const say=(ko,en)=>lang==='ko'?ko:en
  const has=(shown,...list)=>{for(const text of list)assert.ok([...shown].some(s=>s.includes(text)),'Not on the screens that were checked: '+text)}

  test(`${lang}: 네 탭·모든 대화·결과 카드·작업 상세에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang),walk=collector(lang,view),{el,all}=view
    await walk.tabs()
    el('[data-screen=chat]').click()
    const names=all('#threadList .thread').map(row=>row.dataset.name)
    assert.equal(names.length,18)
    for(const name of names){
      all('#threadList .thread').find(row=>row.dataset.name===name).click();await delay(3)
      walk.scan('conversation '+name)
      const details=el('#messages .openDetails')
      if(!details)continue
      details.click();await delay(12)
      for(const box of all('details'))box.open=true
      await delay(3)
      walk.scan('task details '+name)
      if(name===names[0]){
        const review=all('#jobs button').find(button=>button.textContent===say('작업 폴더 화면 검토','Check workspace screen'))
        assert.ok(review)
        review.click()
        for(const button of [...all('dialog.station')].flatMap(box=>[...box.querySelectorAll('button')]).slice(1)){button.click();await delay(5);walk.scan('screen review')}
        for(const box of all('dialog.station'))box.close()
      }
      el('#goBack').click()
    }
    has(walk.shown,...say(
      ['확인할 차례예요','고칠 곳','실행 중','작업 상세','이 PC 기록','직접 사용','현재 프로젝트','작업 방식','휴대폰 연결 · 알림'],
      ['Your turn to check','To fix','Running','Task details','Records on this PC','Direct use','Current project','How AI works','Phone access & alerts']))
    walk.check()
  })

  test(`${lang}: 첫 실행 화면에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang,{jobs:[],projectSummary:[]}),walk=collector(lang,view)
    await walk.tabs()
    walk.check()
  })

  test(`${lang}: 프로젝트·설정에서 여는 창과 확인 질문에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang),walk=collector(lang,view)
    await walk.open('tools')
    await walk.buttons('#toolsPage #projects button, #projectManager button')
    await walk.open('prefs')
    await walk.buttons('#prefsPage button')
    await walk.open('chat')
    await walk.buttons('#threadManage, #modeChips button')
    assert.ok(view.asked.length>=3)
    has(walk.shown,...say(['새 프로젝트','저장 공간 정리','개발 환경','대화 관리','Anthias 시작하기 · '],['New project','Clean up storage','Development environment','Manage chats','Get started · ']))
    walk.check()
  })

  test(`${lang}: 작업 관리와 배포 도구에서 여는 창과 확인 질문에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang),walk=collector(lang,view),{el,all}=view
    await walk.open('tools')
    // Every button inside a window is pressed once, and so are the buttons of the windows it opens.
    const count=all('#workspaceHub button, #delivery button').length
    assert.ok(count>=8)
    for(let i=0;i<count;i++){
      const before=all('dialog').length
      all('#workspaceHub button, #delivery button')[i].click();await delay(8)
      for(const box of all('details'))box.open=true
      walk.scan('project tools '+i)
      const pressed=new Set()
      for(const box of all('dialog.station input[type=checkbox]'))box.click()
      for(let round=0;round<3;round++)for(const box of all('dialog.station')){
        for(const button of [...box.querySelectorAll('button')]){
          if(pressed.has(button)||button.closest('.manage-row')?.querySelector('h2'))continue
          pressed.add(button);button.click();await delay(4)
          walk.scan('project tools '+i+' button')
        }
      }
      for(const box of all('dialog.station'))box.close()
      el('[data-screen=tools]').click();await delay(8)
    }
    for(const button of all('#devTools button')){button.click();await delay(4);walk.scan('developer tools')}
    has(view.asked,...say(['선택한 작업을 최대 1시간','목록에서 삭제할까요?','신뢰할 수 있는 프로젝트 코드(npm run dev)를 실행합니다'],['Run the selected tasks for up to 1 hour','Delete this from the list?','Caution: this runs project code']))
    has(walk.shown,...say(['작업 보드','실패 단계 조회','실시간 조작','작업 접수'],['Task board','Show failed steps','Live control','Request received']))
    walk.check()
  })

  test(`${lang}: 한도 소진·재시작 예약·터널·기기 상태에 다른 언어가 섞이지 않는다`,async t=>{
    const later=Date.now()+3600000
    const view=await page(t,lang,{
      paused:{Claude:{reason:'한도 도달',until:later},Codex:{reason:'한도 도달',until:later,windows:['five']},Grok:{reason:'인증 필요',until:later}},
      reserve:{Claude:50,Codex:30,Gemini:100,Grok:0},
      restart:{scheduledAt:Date.now()},tunnel:{installed:true,state:'running',url:'https://demo-one-two.trycloudflare.com'},
      devices:[{id:'d1',name:'phone',role:'owner',expires:later},{id:'d2',name:'tablet',role:'guest',expires:later}],
      switchRequest:'p2',slack:{enabled:true,configured:true,kind:'slack',direct:true}
    }),walk=collector(lang,view)
    await walk.tabs()
    await walk.buttons('#prefsPage button')
    walk.check()
  })

  test(`${lang}: 소유자 기기 화면에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang,{device:{name:'phone',role:'owner',expires:Date.now()+3600000},localUsage:undefined}),walk=collector(lang,view)
    await walk.tabs()
    await walk.open('tools')
    await walk.buttons('#projectManager button')
    await walk.open('prefs')
    await walk.buttons('#prefsPage button')
    walk.check()
  })

  const grants={
    '조회 전용':undefined,
    '승인 후 실행':{requests:true,remaining:0,expires:Date.now()+3600000},
    '바로 실행':{requests:true,direct:true,remaining:0,expires:Date.now()+3600000}
  }
  for(const [name,grant] of Object.entries(grants))test(`${lang}: 외부 접속(${name}) 화면에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang,{remote:true,grant,localUsage:undefined,choices:[{id:'p2',name:'docs'}],projects:[],creationMode:'ask',creationResult:{status:'created',name:'docs',id:'n1'}}),walk=collector(lang,view)
    await walk.tabs()
    await walk.open('tools')
    await walk.buttons('#projectManager button')
    walk.check()
  })

  test(`${lang}: 원격 요청이 꺼진 프로젝트의 전환 안내에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang,{remote:true,requestsBlocked:true,grant:{requests:true,remaining:0,expires:Date.now()+3600000},localUsage:undefined,choices:[{id:'p2',name:'docs'}],projects:[]}),walk=collector(lang,view),{el}=view
    await walk.open('tools')
    const notice=el('#switchNotice')
    assert.equal(notice.hidden,false)
    assert.ok(notice.textContent.trim())
    walk.scan('requests blocked')
    has(walk.shown,say('현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.','Remote requests are disabled for this project.'))
    assert.equal(notice.textContent.includes(say('현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.','Remote requests are disabled for this project.')),true)
    assert.equal(notice.textContent.includes(say('Remote requests are disabled for this project.','현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.')),false)
    walk.check()
  })

  test(`${lang}: 비용이 없는 단계의 작업 상세에 다른 언어가 섞이지 않는다`,async t=>{
    const now=Date.now(),usage={input:1200,output:300,cached:400,write:0,reasoning:50,usd:null}
    const view=await page(t,lang,{jobs:[['cost',{mode:'Auto',status:'완료',changed:true,baseCommit:'base',depth:'standard',started:now-90000,finished:now-1000,steps:[{name:'Codex',role:'개발',status:'완료',text:say('답변입니다','The answer'),model:'gpt-6.2-sol',effort:'medium',started:now-90000,finished:now-30000,usage}]}]]}),walk=collector(lang,view),{el,all}=view
    el('[data-screen=chat]').click();await delay(15)
    all('#threadList .thread')[0].click();await delay(3)
    const details=el('#messages .openDetails')
    assert.ok(details)
    details.click();await delay(12)
    for(const box of all('details'))box.open=true
    await delay(3)
    const log=el('#jobLog').textContent
    assert.ok(log.includes(say('입력','Input')))
    walk.scan('task details cost')
    has(walk.shown,say('비용 미제공','Cost unavailable'))
    assert.equal(log.includes(say('비용 미제공','Cost unavailable')),true)
    assert.equal(log.includes(say('Cost unavailable','비용 미제공')),false)
    walk.check()
  })

  for(const status of ['실패','중단'])test(`${lang}: ${status} 뒤 다른 모델로 넘어간 현황 행에 다른 언어가 섞이지 않는다`,async t=>{
    const now=Date.now()
    const view=await page(t,lang,{jobs:[['failover',{mode:'Auto',status:'실행 중',started:now-60000,steps:[
      {name:'Codex',role:'개발',status,text:'',model:'gpt-6.2-sol',effort:'medium',started:now-90000,finished:now-30000},
      {name:'Claude',role:'개발',status:'실행 중',text:say('이어서 작업합니다','Continuing'),model:'claude-opus-5-6',effort:'medium',started:now-20000}
    ]}]]}),walk=collector(lang,view),{el}=view
    await walk.open('dash')
    assert.equal(el('#monitor').hidden,false)
    const row=[...el('#signal').querySelectorAll('small')].map(node=>node.textContent).find(text=>text.includes('→'))
    assert.ok(row,'dashboard failover row')
    assert.ok(row.includes('Codex')&&row.includes('Claude'))
    walk.scan('dashboard failover '+status)
    const expected=say('Codex '+status+' → Claude','Codex '+(status==='실패'?'Failed':'Stopped')+' → Claude')
    has(walk.shown,expected)
    assert.equal(row.includes(expected),true)
    assert.equal(row.includes(say('Codex '+(status==='실패'?'Failed':'Stopped')+' → Claude','Codex '+status+' → Claude')),false)
    walk.check()
  })

  test(`${lang}: 기기 목록과 권한 안내에 세 역할 표시명이 나온다`,async t=>{
    const later=Date.now()+3600000
    const roles=[['owner',say('소유자','Owner')],['member',say('협업자','Collaborator')],['guest',say('게스트','Guest')]]
    const listed=await page(t,lang,{devices:[{id:'d1',name:'phone',role:'owner',expires:later},{id:'d2',name:'tablet',role:'member',expires:later},{id:'d3',name:'admin',role:'guest',expires:later}]}),listWalk=collector(lang,listed)
    await listWalk.open('prefs')
    listed.el('[data-prefs-group=advanced]')?.click();await delay(8)
    for(const box of listed.all('details'))box.open=true
    await delay(5)
    const rows=listed.all('#teamSettings .manage-row strong').map(node=>node.textContent)
    assert.equal(rows.length,3)
    for(const [role,label] of roles){
      assert.ok(rows.some(text=>text.includes(label)),role+' '+label)
      assert.equal(rows.some(text=>text.includes(' · '+role)),false)
    }
    listWalk.scan('device roles')
    has(listWalk.shown,...roles.map(([,label])=>label))
    listWalk.check()
    for(const [role,label] of roles){
      const view=await page(t,lang,{device:{name:'phone',role,expires:later},localUsage:undefined}),walk=collector(lang,view)
      await walk.open('prefs')
      const hint=view.el('#hint').textContent
      assert.ok(hint.includes('phone'))
      assert.ok(hint.includes(label),hint)
      assert.equal(hint.includes(' · '+role+' ·')||hint.endsWith(' · '+role),false)
      walk.scan('permission '+role)
      has(walk.shown,label)
      walk.check()
    }
  })

  test(`${lang}: 소유자 기기 미리보기가 화면 검토 경로를 안내한다`,async t=>{
    const view=await page(t,lang,{device:{name:'phone',role:'owner',expires:Date.now()+3600000},localUsage:undefined,preview:{running:true,url:'http://127.0.0.1:4173'}}),walk=collector(lang,view),{el,all}=view
    await walk.open('tools')
    const tools=el('#devTools')
    assert.ok(tools)
    tools.open=true
    const status=all('#devTools button').find(button=>[say('상태','Status')].includes(button.textContent.trim())||['상태','Status'].includes(button.textContent.trim()))
    assert.ok(status)
    status.click();await delay(12)
    const info=el('#devPreviewInfo')
    assert.ok(info)
    assert.ok(info.textContent.includes(say('실행 중','Running')))
    walk.scan('screen review path')
    const path=say('프로젝트의 화면 검토에서 PC와 모바일 화면을 확인하세요.','Check the desktop and mobile screens in Projects → Screen review.')
    has(walk.shown,path)
    assert.equal(info.textContent.includes(path),true)
    assert.equal(info.textContent.includes(say('Projects → Screen review','Review screen')),false)
    walk.check()
  })
}

// Messages that need a failure or a rare state never appear in the walks above, so they are read from the source.
test('화면 코드의 한국어 문장에는 모두 영어판이 있다',()=>{
  const ENGLISH=/[eE]nglish\(\)|\b[iI]ntroEnglish\b|\ben\s*\?|lang ?===? ?'en'|\blocal\(|\bt\('|['"]: ?['"][A-Z]|\btr\('[^']*',\s*'/
  // Instructions for an AI, not text for a person. sw.js is left out because the server sends every push in the reader's language.
  const FOR_AI=['답변 맨 끝 줄에 직전 결과에 대한 사용자의 반응을','앞 답변의 허점과 빠진 고려를 검토해 줘.']
  const missing=[]
  let sentences=0
  for(const file of readdirSync('public').filter(name=>name.endsWith('.js')&&!['language.js','sw.js'].includes(name))){
    const source=readFileSync('public/'+file,'utf8'),lines=source.split('\n')
    lines.forEach((line,i)=>{
      if(/^\s*\/\//.test(line))return
      for(const m of line.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)){
        const text=(m[1]??m[2]).trim()
        if(!HANGUL.test(text)||!/[.?!…]$/.test(text)||/\+ ?$/.test(line.slice(0,m.index))||/^·/.test(text)||FOR_AI.some(start=>text.startsWith(start)))continue
        sentences++
        if(!HANGUL.test(translate(text).replace(/\/(?:토의|검토)/g,'')))continue
        // The English half can stand on the same line or just above, or in the file's own word list.
        if(ENGLISH.test(lines.slice(Math.max(0,i-3),i+1).join('\n'))||source.includes('"'+text+'": "'))continue
        missing.push(file+':'+(i+1)+' '+text)
      }
    })
  }
  assert.ok(sentences>=300,String(sentences))
  assert.deepEqual(missing,[])
})
