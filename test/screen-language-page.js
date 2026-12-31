import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {metrics} from '../server/ai/metrics.js'
import {SKIP,place,texts,wrong} from './screen-text.js'

// Every text on the redesigned screens has to follow the chosen language. The page is walked on a simulated DOM
// with a mocked server. What a person or an AI wrote is in the other language's alphabet nowhere: English runs use
// English requests and answers, Korean runs use Korean ones, so any text in the wrong language is a missing translation.
const HTML=readFileSync('public/index.html','utf8')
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
    projects:[{id:'p1',name:'demo',root:'/tmp/demo',favorite:true},{id:'p2',name:'docs',root:'/tmp/docs',origin:'cloned'}],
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

export async function page(t,lang,extra){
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
        if(action==='deletePreview')return Response.json({dirty:2,unpushed:1,size:1572864,sizeLimited:true})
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

export function collector(lang,{el,all,asked}){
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

export const has=(shown,...list)=>{for(const text of list)assert.ok([...shown].some(s=>s.includes(text)),'Not on the screens that were checked: '+text)}
