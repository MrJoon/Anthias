import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {JSDOM,VirtualConsole} from 'jsdom'
import {build} from '../demo/build.mjs'
import {createDemoServer,NOTICE} from '../demo/server.js'
import {createSample,sampleDiff,sampleFile,sampleFiles} from '../demo/sample-data.js'
import {serve} from '../demo/serve.mjs'
import {SKIP,place,texts,wrong} from './screen-text.js'

const realSetTimeout=globalThis.setTimeout,realClearTimeout=globalThis.clearTimeout
const BANNER={en:'Demo — sample data, no AI connected',ko:'데모 — 예시 데이터이며 AI가 연결되어 있지 않습니다'}
const temp=t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'anthias-demo-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}

// Opens the built site, not the sources, on a simulated page. Each page has its own copy, so no module state is shared.
async function open(t,query,{languages='en-US',stored={}}={}){
  const site=build(path.join(temp(t),'site')),errors=[],timers=new Set()
  const virtualConsole=new VirtualConsole()
  virtualConsole.on('jsdomError',error=>errors.push(error))
  const {window}=new JSDOM(fs.readFileSync(path.join(site,'index.html'),'utf8'),{url:'https://demo.invalid/Anthias/'+query,virtualConsole})
  for(const [key,value] of Object.entries(stored))window.localStorage.setItem(key,value)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  Object.defineProperty(window.navigator,'language',{configurable:true,value:languages})
  let registered=0
  Object.defineProperty(window.navigator,'serviceWorker',{configurable:true,value:{register:async()=>{registered++},addEventListener(){}}})
  window.confirm=()=>true;window.prompt=()=>'';window.alert=()=>{}
  const bindings={window,document:window.document,navigator:window.navigator,location:window.location,history:window.history,Option:window.Option,Node:window.Node,
    CustomEvent:window.CustomEvent,localStorage:window.localStorage,sessionStorage:window.sessionStorage,MutationObserver:window.MutationObserver,
    confirm:window.confirm,prompt:window.prompt,alert:window.alert,setInterval:()=>0,
    // Timers are tracked and cleared after the test, so a polling loop cannot keep the test process alive.
    setTimeout:(fn,ms,...args)=>{const id=realSetTimeout(()=>{timers.delete(id);fn(...args)},ms);timers.add(id);return id},
    clearTimeout:id=>{timers.delete(id);realClearTimeout(id)},
    fetch:async url=>{errors.push(Error('Network request: '+url));throw Error('offline')}}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  const logged=console.error,rejected=error=>errors.push(error)
  console.error=(...args)=>errors.push(args[0])
  process.on('unhandledRejection',rejected)
  t.after(async()=>{
    await delay(20)
    process.off('unhandledRejection',rejected)
    console.error=logged
    for(const [key,descriptor] of old)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]
    for(const id of timers)realClearTimeout(id)
    window.close()
  })
  // The module scripts of the page, in the order the browser runs them.
  const scripts=[...window.document.querySelectorAll('script[type=module]')].map(script=>script.getAttribute('src'))
  assert.deepEqual(scripts,['./demo/entry.js','./app.js'])
  for(const src of scripts)await import(pathToFileURL(path.join(site,src)).href)
  const el=selector=>window.document.querySelector(selector),all=selector=>[...window.document.querySelectorAll(selector)]
  for(let i=0;i<200&&window.document.documentElement.dataset.demoReady!=='yes';i++)await delay(10)
  assert.equal(window.document.documentElement.dataset.demoReady,'yes',el('#connection').textContent+' '+errors.join(' | '))
  await delay(30)
  return {window,el,all,errors,registered:()=>registered}
}
const clean=view=>assert.deepEqual(view.errors.map(error=>error?.stack||String(error)),[])

const VIEWS={
  chat:['#chatPage',['AI at work','AI가 작업 중']],
  result:['#chatPage',['All done. Check it and apply','다 고쳤어요. 확인하고 반영해 주세요']],
  detail:['#detailPage',['src/cart.js','src/cart.js']],
  dashboard:['#dashPage',['Records on this PC','이 PC 기록']],
  projects:['#toolsPage',['In use now','지금 쓰는 중']],
  settings:['#prefsPage',['Connect an AI','AI 연결']]
}
for(const lang of ['en','ko'])for(const [name,[selector,words]] of Object.entries(VIEWS)){
  test(`demo ${lang}: ${name} opens from the address without errors or text in the other language`,async t=>{
    const view=await open(t,`?view=${name}&lang=${lang}&theme=${lang==='en'?'light':'dark'}`,{languages:lang==='en'?'ko-KR':'en-US'}),{window,el,all}=view
    const doc=window.document
    assert.equal(doc.documentElement.lang,lang)
    assert.equal(doc.documentElement.dataset.theme,lang==='en'?'light':'dark')
    assert.equal(el(selector).hidden,false,selector)
    assert.ok(el(selector).textContent.includes(words[lang==='en'?0:1])||name==='chat'&&el('#threadList').textContent.includes(words[lang==='en'?0:1]),words.join(' / '))
    assert.ok(el('#demoBanner').textContent.startsWith(BANNER[lang]))
    assert.equal(el('#demoBanner a').href,'https://github.com/MrJoon/Anthias/releases/latest')
    if(name==='projects')assert.equal(el('.project-current-card .project-status').textContent,lang==='en'?'✓No uncommitted changes · Ready for AI':'✓변경 사항 없음 · AI에게 맡길 준비가 됐어요')
    if(name==='settings')assert.equal(el('#workDepthBadge').textContent,el('#workDepthGroup [aria-pressed=true] .depth-plain').textContent)
    for(const box of all('details'))box.open=true
    await delay(20)
    const mixed=texts(doc.body).filter(([text,node])=>wrong[lang](text.replace(/\bsample-(?:shop|blog)\b/g,''))&&!node.closest(SKIP)&&!node.closest('#reviewFiles,#explorer'))
    assert.deepEqual(mixed.map(([text,node])=>text.slice(0,120)+' ← '+place(node)),[])
    clean(view)
  })
}

test('the demo shows conversations in every state, the quota cards and the usage charts',async t=>{
  const view=await open(t,'?view=dashboard&lang=en'),{el,all}=view
  const list=el('#threadList').textContent
  for(const text of ['AI at work','2 things left to fix','Your turn to check'])assert.ok(list.includes(text),text)
  const page=el('#dashPage').textContent
  for(const text of ['Claude','Codex','Gemini','Grok','5-hour','Weekly','Plan limit','claude-opus-5-6','gpt-6.2-sol'])assert.ok(page.includes(text),text)
  assert.ok(all('#localUsage svg').length>=4)
  clean(view)
})

test('a message gets a canned reply, and actions that need the server show a notice',async t=>{
  const view=await open(t,'?view=result&lang=en'),{window,el,all}=view
  const submit=async text=>{
    el('#compose textarea').value=text
    el('#compose').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))
    await delay(150)
  }
  await submit('Hello demo')
  assert.ok(el('#messages').textContent.includes('Hello demo'),el('#error').textContent)
  await delay(1300)
  window.dispatchEvent(new window.Event('online'))
  await delay(100)
  assert.ok(el('#messages').textContent.includes('This is a demo, so no AI is connected.'))
  // Apply opens the real comparison window with the sample change. Confirming only shows the notice.
  const apply=el('#messages [data-result=apply]')
  assert.ok(apply)
  apply.click();await delay(60)
  assert.equal(el('#review').open,true)
  assert.ok(el('#patch').textContent.includes('src/cart.js'))
  el('#apply').click();await delay(60)
  assert.equal(el('#demoNotice').textContent,NOTICE.en)
  el('#review').close()
  // Every other button on these screens may be pressed without an error.
  for(const screen of ['dash','tools','prefs']){
    el(`[data-screen=${screen}]`).click();await delay(20)
    const page={dash:'#dashPage',tools:'#toolsPage',prefs:'#prefsPage'}[screen],count=all(page+' button').length
    for(let i=0;i<count;i++){
      const button=all(page+' button')[i]
      // These reload the page on purpose, which jsdom cannot do.
      if(!button||button.disabled||button.closest('[data-language]')||button.id==='leave')continue
      button.click();await delay(3)
      for(const box of all('dialog'))if(box.open)box.close()
    }
  }
  clean(view)
})

test('the language and theme follow the visitor, and a stored choice survives a reload',async t=>{
  const view=await open(t,'?lang=ko&view=settings',{languages:'en-US'})
  assert.equal(view.window.document.documentElement.lang,'ko')
  assert.equal(view.window.location.search,'?view=settings')
  assert.equal(view.window.localStorage.getItem('anthias.language'),'ko')
  assert.equal(view.registered(),0)
})
for(const [languages,stored,lang] of [['ko-KR',{},'ko'],['fr-FR',{},'en'],['ko-KR',{'anthias.language':'en'},'en']]){
  test(`without ?lang the demo uses ${lang} for ${languages} ${JSON.stringify(stored)}`,async t=>{
    const {window,el}=await open(t,'',{languages,stored})
    assert.equal(window.document.documentElement.lang,lang)
    assert.ok(el('#demoBanner').textContent.startsWith(BANNER[lang]))
  })
}

test('the built site has only relative addresses to files that exist',t=>{
  const site=build(path.join(temp(t),'site')),files=fs.readdirSync(site,{recursive:true}).map(String).filter(file=>/\.(html|js|css|webmanifest)$/.test(file))
  assert.ok(!fs.existsSync(path.join(site,'sw.js')))
  for(const file of files){
    const text=fs.readFileSync(path.join(site,file),'utf8')
    const left=[...text.matchAll(/(?:["'(])(\/[\w-]+\.(?:js|css|svg|png|webmanifest))\b/g)].map(m=>m[1])
    // Only the app's own service worker line is left. The demo removes navigator.serviceWorker, so it never runs.
    assert.deepEqual(left,file==='app.js'?['/sw.js']:[],file)
    for(const [,target] of text.matchAll(/(?:from|import|src=|href=|"src":)\s*["'](\.{1,2}\/[^"']+)["']/g))
      assert.ok(fs.existsSync(path.join(site,path.dirname(file),target)),file+' → '+target)
  }
  const manifest=JSON.parse(fs.readFileSync(path.join(site,'manifest.webmanifest'),'utf8'))
  assert.deepEqual([manifest.start_url,manifest.scope],['./','./'])
  assert.match(fs.readFileSync(path.join(site,'index.html'),'utf8'),/connect-src 'none'; worker-src 'none'/)
})

test('the local demo server serves the site under the Pages sub-path only',async t=>{
  const site=build(path.join(temp(t),'site')),{server,url}=await serve({dir:site})
  t.after(()=>{server.close();server.closeAllConnections()})
  const status=async address=>{const r=await fetch(address);await r.arrayBuffer();return r.status}
  assert.equal(await status(url),200)
  assert.equal((await fetch(url+'app.js',{method:'HEAD'})).headers.get('content-type'),'text/javascript; charset=utf-8')
  assert.equal(await status(new URL('/app.js',url)),404)
  assert.equal(await status(url+'..%2f..%2fpackage.json'),404)
})

test('the sample data holds nothing that looks private',async()=>{
  const found=[]
  for(const ko of [true,false]){
    const server=createDemoServer({ko}),answers=[]
    for(const id of ['demo-shop','demo-blog'])answers.push(await (await server('/state',{headers:{'X-Anthias-View':id}})).text())
    const sample=createSample({ko})
    answers.push(JSON.stringify([sample.jobs,sample.jobs.map(sampleDiff),sampleFiles,sampleFiles.files.map(sampleFile)]))
    found.push(...answers)
  }
  for(const file of fs.readdirSync('demo'))found.push(fs.readFileSync('demo/'+file,'utf8'))
  for(const text of found){
    assert.doesNotMatch(text,/[\w.+-]+@[\w-]+\.[a-z]{2,}/i,'email address')
    assert.deepEqual([...text.matchAll(/\/(?:Users|home)\/([\w.-]+)/g)].map(m=>m[1]).filter(name=>name!=='demo'),[],'home folder')
    assert.doesNotMatch(text,/[A-Z]:\\+Users/i,'Windows home folder')
    assert.doesNotMatch(text,/\b(?:sk|pk|rk)-[\w-]{16,}|\bgh[opsu]_\w{20,}|\bgithub_pat_|\bxox[abp]-|\bAKIA[A-Z\d]{16}|\bAIza[\w-]{30,}|\beyJ[\w-]{20,}|Bearer \w|-----BEGIN/,'token')
    assert.doesNotMatch(text,/trycloudflare\.com|hooks\.slack\.com|\b(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+/,'address of a real machine')
  }
  // www.w3.org is the SVG namespace of the made-up screenshots, not an address that is visited.
  const urls=new Set(found.flatMap(text=>[...text.matchAll(/https?:\/\/[\w.-]+/g)].map(m=>m[0])))
  assert.deepEqual([...urls].sort(),['http://127.0.0.1','http://demo.invalid','http://localhost','http://www.w3.org','https://github.com'])
  // Access keys are 32 characters. The only long runs in the sample are made-up ids.
  const state=JSON.stringify(createSample().state())
  assert.deepEqual(state.match(/(?<![\w-])[A-Za-z\d_-]{32}(?![\w-])/g),null)
})

test('the demo banner and notice stay dark with readable text in both themes',()=>{
  const css=fs.readFileSync(new URL('../demo/demo.css',import.meta.url),'utf8')
  for(const id of ['#demoBanner','#demoNotice']){
    const match=css.match(new RegExp(`${id}\\{([^}]+)\\}`))
    assert.ok(match,id)
    assert.match(match[1],/background:var\(--code-bg\)/,id)
    assert.match(match[1],/color:var\(--code-text\)/,id)
  }
  assert.match(css,/:root\[data-theme=dark\] #demoNotice\{border:1px solid var\(--line\)\}/)
})

test('the new version notice is closed in the demo unless the address asks for it',async t=>{
  for(const [query,shown] of [['?lang=en&view=result',false],['?lang=en&view=result&toast=1',true]])await t.test(query,async t=>{
    const view=await open(t,query)
    assert.equal(view.el('#cliToast').classList.contains('is-open'),shown)
    assert.equal(view.el('#cliToast p').textContent,shown?'AI tool updates · Claude Code 2.1.358 → 2.1.360':'')
    clean(view)
  })
})
