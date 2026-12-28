import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'
import {adapters,policy} from '../providers/index.js'
import {translate} from '../public/language.js'

const HTML=readFileSync('public/index.html','utf8')
const AIS=Object.keys(adapters)
const DESCRIPTION='1순위 AI를 먼저 쓰고, 소진되거나 보존 한도에 걸리면 다음 순위로 넘어갑니다. 1순위 한도가 다시 차면 1순위로 돌아옵니다.'
let bootSeq=0

// The fake server validates and keeps a saved routing policy the way the real one does.
async function bootApp(t,{lang='ko',routing={}}={}){
  const state={
    remote:false,projectId:'p1',project:'demo',projects:[],preferred:{},stats:{},tiers:{},slack:{},mainChat:null,
    available:AIS,order:AIS,routingPolicy:policy(routing),quota:{},effectiveQuota:{},reserve:{},paused:{},
    depth:'standard',effort:'auto',jobs:[],
    providers:AIS.map(name=>({name,installed:true,enabled:true,ready:true,status:'사용 가능'}))
  }
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const saves=[]
  const fetch=async(url,init={})=>{
    if((init.method||'GET').toUpperCase()!=='POST')return Response.json(state)
    if(url==='/routing'){
      const body=JSON.parse(init.body)
      saves.push(body)
      state.routingPolicy=policy(body)
    }
    return Response.json({ok:true})
  }
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,fetch
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,v] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v})
  t.after(async()=>{
    await delay(10)
    for(const [k,d] of old){
      if(d)Object.defineProperty(globalThis,k,d)
      else delete globalThis[k]
    }
    window.close()
  })
  const el=s=>window.document.querySelector(s)
  const all=s=>Array.from(window.document.querySelectorAll(s))
  await import('../public/app.js?sequential-order-'+(++bootSeq))
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  return {
    window,el,all,saves,
    order:()=>all('#routeSequence li strong').map(n=>n.textContent),
    weights:()=>Object.fromEntries(all('#routeCandidates .weight select').map(n=>[n.name,Number(n.value)])),
    press:label=>all('#routeSequence li button').find(b=>b.getAttribute('aria-label')===label).click(),
    async save(){
      const status=el('#routingSaving'),count=saves.length
      status.textContent=''
      el('#saveRouting').click()
      for(let i=0;i<100&&!status.textContent;i++)await delay(10)
      await delay(20)
      assert.equal(saves.length,count+1)
      return saves.at(-1)
    }
  }
}

test('프리셋을 누르면 custom과 고른 순서의 5·4·3·2가 화면에 채워지고 저장 후 순서가 복원된다',async t=>{
  const app=await bootApp(t)
  assert.deepEqual(app.order(),AIS)
  assert.equal(app.el('#routeSequence p').textContent,DESCRIPTION)
  assert.equal(app.el('#applySequence').textContent,'한 AI씩 순서대로 쓰기')

  // Codex, Claude, Grok, Gemini -> Claude, Codex, Gemini, Grok
  app.press('Claude 위로 이동')
  app.press('Grok 아래로 이동')
  assert.deepEqual(app.order(),['Claude','Codex','Gemini','Grok'])
  // Choosing an order changes nothing until the preset is pressed.
  assert.equal(app.el('#routeStrategySelect').value,'balanced')
  assert.deepEqual(app.weights(),{Codex:3,Claude:3,Grok:3,Gemini:3})

  app.el('#applySequence').click()
  const weights={Claude:5,Codex:4,Gemini:3,Grok:2}
  assert.equal(app.el('#routeStrategySelect').value,'custom')
  assert.deepEqual(app.weights(),weights)
  assert(app.all('#routeCandidates .weight').every(n=>!n.hidden))
  assert.equal(app.saves.length,0)
  assert.equal(app.el('#routingSaving').textContent,'순서를 채웠습니다. 배정 설정 저장을 누르면 적용됩니다.')

  const body=await app.save()
  assert.equal(body.strategy,'custom')
  assert.deepEqual(body.weights,weights)
  assert.deepEqual(Object.keys(body).sort(),['auto','crossReview','effort','excluded','fallback','limitAction','queueExcluded','remoteExcluded','strategy','weights'])
  assert.deepEqual(app.order(),['Claude','Codex','Gemini','Grok'])
  assert.equal(app.el('#routeStrategySelect').value,'custom')
})

test('저장된 가중치에서 순서를 복원하고, 적용된 순서를 옮기면 가중치도 따라간다',async t=>{
  const app=await bootApp(t,{routing:{strategy:'custom',weights:{Gemini:5,Grok:4,Claude:3,Codex:2}}})
  assert.deepEqual(app.order(),['Gemini','Grok','Claude','Codex'])
  app.press('Codex 위로 이동')
  assert.deepEqual(app.order(),['Gemini','Grok','Codex','Claude'])
  const body=await app.save()
  assert.equal(body.strategy,'custom')
  assert.deepEqual(body.weights,{Gemini:5,Grok:4,Codex:3,Claude:2})
})

test('직접 정한 가중치는 순서만 옮겨서는 바뀌지 않고, 가중치를 고치면 순서 목록이 따라간다',async t=>{
  const weights={Codex:5,Claude:5,Grok:1,Gemini:1}
  const app=await bootApp(t,{routing:{strategy:'custom',weights}})
  app.press('Gemini 위로 이동')
  assert.deepEqual(app.weights(),weights)
  const grok=app.el('#routeCandidates .weight select[name="Grok"]')
  app.el('#routeCandidates .weight select[name="Codex"]').value='2'
  grok.value='4'
  grok.dispatchEvent(new app.window.Event('change',{bubbles:true}))
  assert.deepEqual(app.order(),['Claude','Grok','Codex','Gemini'])
})

test('순서 버튼은 양 끝과 자동 배정이 꺼졌을 때 비활성화되고 옮긴 AI에 초점이 남는다',async t=>{
  const app=await bootApp(t)
  const disabled=()=>app.all('#routeSequence button').filter(b=>b.disabled).map(b=>b.getAttribute('aria-label'))
  assert.deepEqual(disabled(),['Codex 위로 이동','Gemini 아래로 이동'])
  app.press('Grok 위로 이동')
  assert.equal(app.window.document.activeElement.getAttribute('aria-label'),'Grok 위로 이동')
  app.press('Grok 위로 이동')
  // The first row has no way up, so the focus moves to its other button.
  assert.equal(app.window.document.activeElement.getAttribute('aria-label'),'Grok 아래로 이동')
  assert.deepEqual(disabled(),['Grok 위로 이동','Gemini 아래로 이동'])

  const auto=app.el('#autoRoute')
  auto.checked=false
  auto.dispatchEvent(new app.window.Event('change'))
  assert(app.all('#routeSequence button').every(b=>b.disabled))
  auto.checked=true
  auto.dispatchEvent(new app.window.Event('change'))
  assert.deepEqual(disabled(),['Grok 위로 이동','Gemini 아래로 이동'])
})

test('영어 화면의 프리셋과 배정 이유에 한글이 남지 않는다',async t=>{
  const app=await bootApp(t,{lang:'en'})
  assert.equal(app.el('#applySequence').textContent,'Use one AI at a time, in order')
  app.press('Move Claude up')
  assert.deepEqual(app.order(),['Claude','Codex','Grok','Gemini'])
  app.el('#applySequence').click()
  await delay(10)
  const box=app.el('#routeSequence')
  for(const text of [box.textContent,app.el('#routingSaving').textContent,...app.all('#routeSequence button').map(b=>b.getAttribute('aria-label')||'')])
    assert.doesNotMatch(text,/[가-힣]/)
  assert.deepEqual((await app.save()).weights,{Claude:5,Codex:4,Grok:3,Gemini:2})

  assert.equal(translate('사용자 순서 1순위'),'Your order: #1')
  assert.equal(translate('사용자 순서 2순위 · 학습 전(기록 0건)'),'Your order: #2 · Not yet trained (0 records)')
  assert.equal(translate('Grok 아래로 이동'),'Move Grok down')
  // Reasons kept in older task records still translate.
  assert.equal(translate('사용자 우선순위 5 / 5'),'User priority 5 / 5')
})
