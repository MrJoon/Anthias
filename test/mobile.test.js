import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'
import {setImmediate as turn} from 'node:timers/promises'

for(const blocked of [false,true])test('모바일 첫 접속과 재인증 · 저장소 차단 '+blocked,async t=>{
  const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'https://example.org',pretendToBeVisual:true})
  if(blocked)for(const name of ['sessionStorage','localStorage']){
    Object.defineProperty(window,name,{get(){throw new Error('blocked')}})
  }
  const key='v'.repeat(32)
  const state={slackEnabled:true,project:'test',projectId:'default',remote:true,jobs:[],available:['Gemini'],order:['Gemini'],quota:{}}
  const calls=[]
  const fetch=async(path,init)=>{
    const auth=new Headers(init.headers).get('authorization')
    calls.push({path,auth})
    if(path==='/auth/code')return Response.json({id:'challenge',tag:'ABCDEF'})
    if(path==='/auth/verify'){
      assert.deepEqual(JSON.parse(init.body),{id:'challenge',code:'01234567'})
      return Response.json({secret:key})
    }
    if(auth!=='Bearer '+key)return Response.json({slack:true},{status:401})
    return Response.json(state)
  }
  const old={}
  for(const [name,value] of Object.entries({window,document:window.document,Option:window.Option,fetch,setInterval:()=>0})){
    old[name]=globalThis[name]
    globalThis[name]=value
  }
  t.after(()=>{Object.assign(globalThis,old);window.close()})
  await import('../public/app.js?blocked='+blocked)
  await turn()
  const el=s=>window.document.querySelector(s)
  assert.deepEqual(calls,[{path:'/state',auth:null}])
  assert(!el('#login').hidden)
  async function login(value){
    el('#unlock input').value=value
    await el('#unlock').onsubmit({preventDefault(){}})
  }
  await login('not a valid key')
  assert.equal(calls.length,1)
  await login('w'.repeat(32))
  assert(!el('#login').hidden)
  await login(key)
  assert.equal(el('#connection').textContent,'● 연결됨')
  assert(!el('#room').hidden)
  assert(el('#compose').hidden)
  assert(el('#providers').hidden)
  assert.equal(calls.at(-1).auth,'Bearer '+key)
  el('#changeKey').click()
  assert(!el('#login').hidden)
  assert(el('#room').hidden)
  if(!blocked)assert.equal(window.sessionStorage.getItem('anthias.access'),null)
  assert(!el('#slackLogin').hidden)
  await el('#sendCode').onclick()
  assert.match(el('#codeTag').textContent,/ABCDEF/)
  el('#otp').value='01234567'
  await el('#codeForm').onsubmit({preventDefault(){}})
  assert(!el('#room').hidden)
  assert(el('#slackPanel').hidden)
})
