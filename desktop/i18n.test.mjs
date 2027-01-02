import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'
import {explain,fault,languageSync,pickLanguage,strings,t} from './i18n.mjs'

const source=name=>readFileSync(new URL(name,import.meta.url),'utf8')

test('a saved language wins, then the first system language decides',()=>{
  assert.equal(pickLanguage('ko',['en-US']),'ko')
  assert.equal(pickLanguage('en',['ko-KR']),'en')
  for(const saved of [undefined,null,'','fr']){
    assert.equal(pickLanguage(saved,['ko-KR','en-US']),'ko')
    assert.equal(pickLanguage(saved,['ko']),'ko')
    assert.equal(pickLanguage(saved,['en-US','ko-KR']),'en')
    assert.equal(pickLanguage(saved,['ja-JP']),'en')
    assert.equal(pickLanguage(saved,['kok-IN']),'en')
    assert.equal(pickLanguage(saved,[]),'en')
    assert.equal(pickLanguage(saved),'en')
  }
})

test('Korean and English have the same keys, values and placeholders',()=>{
  assert.deepEqual(Object.keys(strings.ko).sort(),Object.keys(strings.en).sort())
  const slots=text=>(text.match(/\{\w+\}/g)||[]).sort()
  for(const key of Object.keys(strings.en)){
    assert.ok(strings.ko[key].trim()&&strings.en[key].trim(),key)
    assert.deepEqual(slots(strings.ko[key]),slots(strings.en[key]),key)
    assert.doesNotMatch(strings.en[key],/[가-힣]/,key)
  }
})

test('every key used by the desktop app exists',()=>{
  const files=['main.mjs','controller.mjs','tools.mjs','setup.js','setup.html'].map(source).join('\n')
  const used=[...files.matchAll(/['"]((?:error|menu|remote|update|setup|status)\.(?!m?js)[a-zA-Z]+)['"]/g)].map(match=>match[1])
  assert.ok(used.length>40)
  for(const key of used)assert.ok(Object.hasOwn(strings.en,key),key)
})

test('t substitutes values and leaves unknown placeholders alone',()=>{
  assert.equal(t('en','update.message',{version:'1.2.3'}),'Anthias 1.2.3 is available to download.')
  assert.equal(t('ko','update.message',{version:'1.2.3'}),'Anthias 1.2.3을 내려받을 수 있습니다.')
  assert.match(t('en','update.message'),/\{version\}/)
})

test('errors are worded in the language in use, including those from the server',()=>{
  const error=fault('error.port')
  assert.equal(explain(error,'ko'),strings.ko['error.port'])
  assert.equal(explain(error,'en'),strings.en['error.port'])
  assert.equal(explain(Error('원문'),'en',()=>'translated'),'translated')
  assert.equal(explain(Error('원문'),'ko',()=>'translated'),'원문')
})

test('the app and the web screen take over the latest language choice',()=>{
  assert.deepEqual(languageSync({language:'ko',languagePending:true},'en'),{push:'ko',reload:true})
  assert.deepEqual(languageSync({language:'ko',languagePending:true},null),{push:'ko',reload:true})
  assert.deepEqual(languageSync({language:'ko',languagePending:true},'ko'),{push:'ko',reload:false})
  assert.deepEqual(languageSync({language:'ko'},'en'),{save:'en'})
  assert.deepEqual(languageSync({},'ko'),{save:'ko'})
  assert.deepEqual(languageSync({language:'ko'},null),{save:null})
  assert.deepEqual(languageSync({language:'ko'},'ko'),{})
  assert.deepEqual(languageSync({},null),{})
  assert.deepEqual(languageSync({},'fr'),{})
})

test('every module the app loads is packaged',()=>{
  const {files}=JSON.parse(source('package.json')).build
  for(const file of ['main.mjs','controller.mjs','tools.mjs']){
    for(const [,name] of source(file).matchAll(/from '\.\/([^']+)'/g))assert.ok(files.includes(name),name)
  }
})

test('the setup window switches language and saves both options',async t=>{
  const dom=new JSDOM(source('setup.html'),{runScripts:'outside-only'})
  t.after(()=>dom.window.close())
  const {window}=dom,{document}=window
  const calls=[],settle=()=>new Promise(resolve=>setTimeout(resolve,10))
  let language='en',changed
  const texts=()=>({language,text:strings[language]})
  const row=(name,status,extra)=>({name,label:name,installed:true,ready:false,canTest:true,status,...extra})
  window.setup={
    log(){},changed:listener=>{changed=listener},
    language:async()=>texts(),
    setLanguage:async next=>{calls.push(next);language=next;return texts()},
    remoteOnStart:async()=>false,
    setRemoteOnStart:async on=>{calls.push(on)},
    check:async()=>({git:true,ready:true,rows:[row('Codex','ready',{ready:true}),row('Claude','off'),
      row('Gemini','exhausted'),row('Grok','check')]}),
    login:async()=>({notice:'setup.finishLogin'}),
    install:async name=>{calls.push('install '+name);return install()},
    guide:async name=>{calls.push('guide '+name);return {notice:'setup.finishInstall'}}
  }
  let install
  window.eval(source('setup.js'))
  await settle()
  const buttons=()=>[...document.querySelectorAll('#tools button')].map(button=>button.textContent)
  assert.equal(document.title,'Anthias · Setup and sign-in')
  assert.doesNotMatch(document.querySelector('main').textContent.replace('한국어',''),/[가-힣]/)
  // Tools that are off or out of quota offer no sign-in.
  assert.deepEqual(buttons(),['Sign in','Test connection'])
  assert.equal(document.querySelector('#start').disabled,false)

  document.querySelector('#tools button').click()
  await settle()
  assert.equal(document.querySelector('#message').textContent,strings.en['setup.finishLogin'])
  const select=document.querySelector('#language')
  select.value='ko'
  select.dispatchEvent(new window.Event('change'))
  await settle()
  assert.equal(document.documentElement.lang,'ko')
  assert.equal(document.querySelector('h1').textContent,'설치와 로그인')
  assert.equal(document.querySelector('#message').textContent,strings.ko['setup.finishLogin'])
  assert.deepEqual(buttons(),['로그인','연결 검사'])

  const remote=document.querySelector('#remote')
  assert.equal(remote.checked,false)
  remote.click()
  await settle()
  assert.deepEqual(calls,['ko',true])
  language='en'
  changed()
  await settle()
  assert.equal(select.value,'en')
  assert.equal(document.querySelector('h1').textContent,'Setup and sign-in')

  // Every missing tool can be installed, and a failure keeps the official page within reach.
  calls.length=0
  const missing=['Codex','Claude','Gemini','Grok'].map(name=>row(name,'missing',{installed:false}))
  window.setup.check=async()=>({git:false,ready:false,rows:missing})
  document.querySelector('#check').click()
  await settle()
  assert.deepEqual(buttons(),Array(5).fill('Install'))
  const about=[...document.querySelectorAll('#tools small')].map(item=>item.textContent)
  assert.deepEqual(about,['Git','Codex','Claude','Gemini','Grok'].map(name=>strings.en['setup.about'+name]))
  assert.ok(about.every(Boolean))
  const failed=document.querySelector('#failed'),message=document.querySelector('#message'),press=async element=>{element.click();await settle()}
  install=async()=>({canceled:true})
  await press(document.querySelector('#tools button'))
  assert.deepEqual([message.textContent,failed.hidden],['',true])
  install=async()=>{throw Error("Error invoking remote method 'install': Error: "+strings.en['error.download'])}
  await press(document.querySelectorAll('#tools button')[3])
  assert.deepEqual([message.textContent,failed.hidden],[strings.en['error.download'],false])
  await press(document.querySelector('#guide'))
  assert.deepEqual([message.textContent,failed.hidden],[strings.en['setup.finishInstall'],true])
  install=async()=>({failed:true,notice:'setup.noWinget'})
  await press(document.querySelector('#tools button'))
  assert.deepEqual([message.textContent,failed.hidden],[strings.en['setup.noWinget'],false])
  assert.deepEqual(calls,['install Git','install Gemini','guide Gemini','install Git'])
})

test('the setup window distinguishes in-progress messages and restores an active installation with cancel',async t=>{
  const dom=new JSDOM(source('setup.html'),{runScripts:'outside-only'})
  t.after(()=>dom.window.close())
  const {window}=dom,{document}=window
  const settle=()=>new Promise(resolve=>setTimeout(resolve,10))
  const row=(name,status,extra)=>({name,label:name,installed:true,ready:false,canTest:true,status,...extra})
  const lastCheck={git:false,ready:false,rows:[row('Codex','missing',{installed:false}),row('Gemini','check')]}
  let logListener,installChanged,installDone,canceled=0,releaseLogin
  window.setup={
    log:listener=>{logListener=listener},
    changed(){},
    installChanged:listener=>{installChanged=listener},
    installDone:listener=>{installDone=listener},
    language:async()=>({language:'en',text:strings.en}),
    setLanguage:async()=>({language:'en',text:strings.en}),
    remoteOnStart:async()=>false,
    setRemoteOnStart:async()=>{},
    installState:async()=>({active:true,name:'Codex',canceling:false,log:'step 1\n',lastCheck}),
    cancelInstall:async()=>{canceled++;installChanged({active:true,name:'Codex',canceling:true,log:'step 1\n',lastCheck})},
    check:async()=>lastCheck,
    login:()=>new Promise(resolve=>{releaseLogin=()=>resolve({notice:'setup.finishLogin'})}),
    test:async()=>lastCheck,
    install:async()=>lastCheck,
    guide:async()=>({notice:'setup.finishInstall'})
  }
  window.eval(source('setup.js'))
  await settle()
  const message=document.querySelector('#message'),log=document.querySelector('#log'),cancel=document.querySelector('#cancelInstall')
  assert.equal(message.textContent,strings.en['setup.installingNow'])
  assert.equal(log.hidden,false)
  assert.equal(log.textContent,'step 1\n')
  assert.equal(document.querySelector('#installing').hidden,false)
  assert.equal(cancel.disabled,false)
  assert.equal(document.querySelector('#check').disabled,true)

  logListener('step 2\n')
  assert.equal(log.textContent,'step 1\nstep 2\n')
  cancel.click()
  await settle()
  assert.equal(canceled,1)
  assert.equal(cancel.disabled,true)
  assert.equal(message.textContent,strings.en['setup.canceling'])

  installDone({canceled:true,notice:'setup.installCanceled',name:'Codex'})
  await settle()
  assert.equal(document.querySelector('#installing').hidden,true)
  assert.equal(message.textContent,strings.en['setup.installCanceled'])
  assert.equal(document.querySelector('#check').disabled,false)

  // Sign-in shows its own in-progress message instead of "Checking…".
  const signInButton=[...document.querySelectorAll('#tools button')].find(b=>b.textContent===strings.en['setup.login'])
  signInButton.click()
  await settle()
  assert.equal(message.textContent,strings.en['setup.openingLogin'])
  releaseLogin()
  await settle()
  assert.equal(message.textContent,strings.en['setup.finishLogin'])
})
