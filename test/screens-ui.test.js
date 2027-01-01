import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM} from 'jsdom'

// The screen check on the result card and its settings, on a simulated DOM with a mocked server.
const HTML=readFileSync('public/index.html','utf8'),HANGUL=/[가-힣]/
const shots=['desktop','mobile'].map(device=>({path:'/로그인',device,before:`before-${device}-0.jpg`,after:`after-${device}-0.jpg`}))
const step={name:'Codex',role:'개발',status:'완료',text:'Fixed it',started:1000,finished:61000}
let boots=0
async function page(t,screens,{lang='ko',job={},images=true,agree=true,...extra}={}){
  const {window}=new JSDOM(HTML,{url:'http://localhost:4317/'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  const id='job-'+(++boots)
  const state={remote:false,projectId:'p',project:'demo',projects:[{id:'p',name:'demo',policy:{}}],preferred:{},stats:{},slack:{},available:['Codex'],order:['Codex'],quota:{},providers:[],screenCheck:true,screenPages:['/a'],
    jobs:[{id,prompt:'Fix it',mode:'Auto',session:'s',status:'완료',changed:true,baseCommit:'b',date:100,started:1000,finished:91000,steps:[step],screens,...job}],...extra}
  const sent=[],loaded=[],asked=[],ui={window,state,sent,loaded,asked,refuse:false}
  let urls=0
  const bindings={window,document:window.document,Option:window.Option,Node:window.Node,localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    MutationObserver:window.MutationObserver,setInterval:()=>0,confirm:text=>{asked.push(text);return agree},alert:()=>{},
    fetch:async(url,init={})=>{
      if(init.method==='POST'){
        sent.push([url,JSON.parse(init.body)])
        return ui.refuse?Response.json({},{status:400}):Response.json({})
      }
      if(url.includes('/screens/')){
        loaded.push(url)
        return images?new Response('jpeg',{headers:{'content-type':'image/jpeg'}}):new Response('{}',{status:404})
      }
      return Response.json(state)
    }}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  const {createObjectURL,revokeObjectURL}=URL
  Object.assign(URL,{createObjectURL:()=>'blob:'+(++urls),revokeObjectURL(){}})
  t.after(async()=>{
    await delay(20)
    for(const [key,d] of old)d?Object.defineProperty(globalThis,key,d):delete globalThis[key]
    Object.assign(URL,{createObjectURL,revokeObjectURL})
    window.close()
  })
  await import('../public/app.js?screens-'+boots)
  ui.el=selector=>window.document.querySelector(selector)
  ui.all=selector=>[...window.document.querySelectorAll(selector)]
  ui.until=async ready=>{for(let i=0;i<200&&!ready();i++)await delay(10);assert.ok(ready(),String(ready))}
  ui.refresh=async change=>{
    Object.assign(state.jobs[0],change)
    window.dispatchEvent(new window.Event('online'))
    await delay(40)
  }
  await ui.until(()=>ui.el('#messages').children.length)
  await delay(20)
  return ui
}

test('찍은 화면은 결과 카드에 전과 후로 나란히 나오고 PC와 모바일을 바꿔 크게 볼 수 있다',async t=>{
  for(const lang of ['ko','en'])await t.test(lang,async t=>{
    const ui=await page(t,{state:'done',at:1,shots},{lang}),ko=lang==='ko',id=ui.state.jobs[0].id
    await ui.until(()=>ui.all('.screen-open img').length===2)
    // In the card, after what was checked and before the buttons.
    for(const [a,b] of [['.result-checks','.screen-check'],['.screen-check','.result-actions']])assert.ok(ui.el('.reply>'+a).compareDocumentPosition(ui.el('.reply>'+b))&4,a)
    assert.equal(ui.el('.screen-check h4').textContent,ko?'화면 확인':'Screen check')
    assert.deepEqual(ui.all('.screen-check figcaption').map(n=>n.textContent),ko?['전','후']:['Before','After'])
    assert.deepEqual(ui.loaded,['before','after'].map(side=>`/jobs/${id}/screens/${side}-desktop-0.jpg`))
    const buttons=()=>ui.all('.screen-devices button')
    assert.deepEqual(buttons().map(b=>[b.textContent,b.getAttribute('aria-pressed')]),[['PC','true'],[ko?'모바일':'Mobile','false']])
    buttons()[1].click()
    await ui.until(()=>ui.all('.is-mobile .screen-open img').length===2)
    assert.equal(ui.loaded.length,4)
    // Drawing the conversation again keeps the chosen size and the pictures already read.
    await ui.refresh({finished:92000})
    assert.deepEqual(buttons().map(b=>b.getAttribute('aria-pressed')),['false','true'])
    assert.equal(ui.all('.is-mobile .screen-open img').length,2)
    assert.equal(ui.loaded.length,4)
    ui.all('.screen-open')[1].click()
    const full=ui.el('dialog.screen-full')
    assert.ok(full.open)
    assert.equal(full.querySelector('strong').textContent,(ko?'후':'After')+' · /로그인')
    assert.equal(full.querySelector('img').src,ui.all('.screen-open img')[1].src)
    full.querySelector('button').click()
    assert.equal(ui.el('dialog.screen-full'),null)
    if(!ko)assert.doesNotMatch(ui.el('.screen-check').textContent.replaceAll('/로그인',''),HANGUL)
  })
})

test('없는 화면과 불러오지 못한 화면은 글로 알린다',async t=>{
  const ui=await page(t,{state:'done',at:1,reason:'개발 서버를 시작하지 못함',shots:shots.map(s=>({...s,before:null}))},{images:false})
  await ui.until(()=>ui.all('.screen-none').length===2)
  assert.deepEqual(ui.all('.screen-none').map(n=>n.textContent),['찍은 화면 없음','화면을 불러오지 못했습니다.'])
  assert.equal(ui.el('.screen-check>.screen-note').textContent,'작업 전 화면 없음 · 개발 서버를 시작하지 못함')
})

test('찍는 중과 찍지 못한 이유는 한 줄로만 나온다',async t=>{
  for(const [lang,taking,skipped] of [['ko','화면을 찍는 중','화면 확인 없음 · 브라우저 없음'],['en','Taking screenshots','No screen check · No browser found']])await t.test(lang,async t=>{
    const ui=await page(t,{state:'taking',at:1},{lang})
    assert.equal(ui.el('.reply .screen-note').textContent,taking)
    await ui.refresh({screens:{state:'skipped',reason:'브라우저 없음',at:1}})
    assert.deepEqual(ui.all('.reply .screen-note').map(n=>n.textContent),[skipped])
    assert.equal(ui.el('.screen-check'),null)
    await ui.refresh({screens:undefined})
    assert.equal(ui.el('.reply .screen-note'),null)
  })
})

test('화면 찍기 버튼은 물어본 뒤에만 보내고 외부 화면에는 나오지 않는다',async t=>{
  const ui=await page(t,{state:'offer'}),id=ui.state.jobs[0].id
  ui.el('.screen-offer button').click()
  await ui.until(()=>ui.sent.length)
  assert.deepEqual(ui.asked,['프로젝트 코드(npm run dev)를 실행해 화면을 찍습니다. 계속할까요?'])
  assert.deepEqual(ui.sent,[[`/jobs/${id}/screens`,{action:'take'}]])
  const no=await page(t,{state:'offer'},{agree:false,lang:'en'})
  assert.equal(no.el('.screen-offer button').textContent,'Take screenshots')
  no.el('.screen-offer button').click()
  await delay(20)
  assert.match(no.asked[0],/^This runs project code/)
  assert.deepEqual(no.sent,[])
  assert.equal((await page(t,{state:'offer'},{remote:true})).el('.screen-offer'),null)
  // A record without a work folder has nothing to take.
  assert.equal((await page(t,{state:'offer'},{job:{baseCommit:undefined}})).el('.screen-offer'),null)
})

test('끝까지 통과하지 못한 작업의 카드에도 화면이 나온다',async t=>{
  const ui=await page(t,{state:'done',at:1,shots},{job:{status:'검토 필요'}})
  for(const status of ['검토 필요','검토 미완료','검증 실패']){
    await ui.refresh({status})
    assert.ok(ui.el('.reply .screen-check'),status)
  }
  // A later task took this result over.
  await ui.refresh({status:'검토 필요',supersededBy:'later'})
  assert.equal(ui.el('.reply .screen-check'),null)
})

test('작업 방식의 스위치는 이 PC에서만 바꾸고 영어로도 나온다',async t=>{
  const ui=await page(t),toggle=ui.el('#screenCheckToggle')
  assert.ok(ui.el('#prefsGroupWork').contains(toggle))
  assert.deepEqual([ui.el('#screenCheckPanel').hidden,toggle.checked,toggle.disabled,ui.el('#screenCheckTitle').textContent],[false,true,false,'작업 후 전후 화면'])
  toggle.checked=false
  await toggle.onchange()
  assert.deepEqual(ui.sent.at(-1),['/screen-check',{enabled:false}])
  const phone=await page(t,undefined,{lang:'en',screenCheck:false,device:{name:'phone',role:'owner',expires:Date.now()+3600000}})
  assert.deepEqual([phone.el('#screenCheckToggle').checked,phone.el('#screenCheckToggle').disabled,phone.el('#screenCheckLocal').hidden],[false,true,false])
  assert.doesNotMatch(phone.el('#screenCheckPanel').textContent,HANGUL)
})

test('프로젝트 설정에서 확인할 주소를 바꾸고, 그대로면 보내지 않는다',async t=>{
  const ui=await page(t)
  const open=()=>{
    ui.all('#projectAdvanced button').find(b=>b.textContent==='프로젝트 설정').click()
    const box=ui.all('dialog').find(d=>d.open&&/확인할 주소/.test(d.textContent))
    return {box,input:[...box.querySelectorAll('input')].find(i=>i.placeholder==='/ /login'),save:()=>[...box.querySelectorAll('button')].find(b=>b.textContent==='저장').click()}
  }
  const paths=()=>ui.sent.filter(([url])=>url==='/screen-check').map(([,body])=>body)
  let form=open()
  assert.equal(form.input.value,'/a')
  form.save()
  await ui.until(()=>!form.box.open)
  assert.deepEqual(paths(),[])
  form=open()
  form.input.value=' /  /login,/a '
  form.save()
  await ui.until(()=>!form.box.open)
  assert.deepEqual(paths(),[{projectId:'p',pages:['/','/login','/a']}])
})
