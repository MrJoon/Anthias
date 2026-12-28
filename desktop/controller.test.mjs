import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter,once} from 'node:events'
import {navigation,origin,probe,supervise} from './controller.mjs'
import {installPlan,summarize} from './tools.mjs'
import {tunnelHost,tunnelClient} from './tunnel.mjs'

test('only loopback Anthias opens inside the window',()=>{
  assert.equal(navigation(origin+'/#local=code'),'local')
  for(const url of ['http://127.0.0.1:4318','https://127.0.0.1:4317','http://localhost:4317','https://example.org'])
    assert.equal(navigation(url),'external')
  for(const url of ['file:///tmp/foo','javascript:alert(1)','data:text/html,abc','http://name@127.0.0.1:4317','blob:'+origin+'/id','bad'])
    assert.equal(navigation(url),'blocked')
})

test('probe distinguishes a vacant port, a foreign listener and a signed-in Anthias',async()=>{
  const absent=await probe('',async()=>{throw Error('fetch failed',{cause:{code:'ECONNREFUSED'}})})
  assert.equal(absent,null)
  const calls=[]
  const fetchImpl=async(url,options)=>{
    calls.push(options.headers?.authorization)
    assert.equal(url,origin+'/state')
    return calls.length===1?Response.json({local:true},{status:401}):Response.json({bootId:'a',providers:[]})
  }
  const state=await probe('test',fetchImpl)
  assert.equal(state.bootId,'a')
  assert.deepEqual(calls,[undefined,'Bearer test'])
  await assert.rejects(probe('test',async()=>Response.json({other:true})))
  await assert.rejects(probe('test',async()=>{throw Error('timeout')}))
})

test('reuse leaves an existing service running and never spawns another one',async()=>{
  const state={bootId:'service'}
  const server=supervise({detect:async()=>state,launch:assert.fail,onReady:()=>{}})
  assert.equal(await server.start(),state)
  assert.equal(server.owned,false)
  await server.stop()
})

test('an owned server restarts after exit, but quitting ends supervision',async()=>{
  const events=new EventEmitter()
  let child,launches=0
  const server=supervise({
    detect:async()=>child?{bootId:launches}:null,
    launch:()=>{
      launches++
      child=new EventEmitter()
      child.kill=()=>{child.emit('exit',0);child=null}
      return child
    },
    onReady:state=>events.emit('ready',state.bootId),onError:assert.fail,wait:async()=>{}
  })
  await Promise.all([server.start(),server.start()])
  assert.equal(launches,1)
  const next=once(events,'ready')
  child.kill()
  assert.deepEqual(await next,[2])
  await server.stop()
  assert.equal(launches,2)
  assert.equal(server.owned,false)
})

test('setup requires Git and one verified tool, and only installs known npm packages',()=>{
  const providers=[{name:'Codex',installed:true,status:'로그인 확인 필요'},
    {name:'Gemini',installed:true,canTest:true,status:'확인 필요'},
    {name:'Grok',installed:true,ready:true}]
  const result=summarize(providers,true)
  assert.equal(result.rows.length,4)
  assert.equal(result.rows[1].status,'미설치')
  assert.equal(result.rows[2].canTest,true)
  assert.equal(result.ready,true)
  assert.equal(summarize(providers,false).ready,false)
  assert.equal(summarize(providers.slice(0,2),true).ready,false)
  assert.deepEqual(installPlan('Codex'),{package:'@openai/codex'})
  assert.deepEqual(installPlan('Claude'),{package:'@anthropic-ai/claude-code'})
  for(const name of ['Gemini','Grok'])assert.match(installPlan(name).guide,/^https:/)
  assert.deepEqual(installPlan('constructor','https://example.org'),{guide:'https://example.org'})
})

test('a replacement server sees the same tunnel and can stop it through IPC',async()=>{
  const url='https://sample.trycloudflare.com'
  let current='',starts=0,stops=0
  const status=()=>({url:current,state:current?'running':'stopped'})
  const host=tunnelHost({status,start:async()=>{starts++;current=url;return status()},
    stop:()=>{stops++;current='';return status()},refresh:status})
  function connect(){
    const parent=new EventEmitter(),child=new EventEmitter()
    parent.connected=true
    parent.send=message=>child.emit('message',message)
    child.send=message=>parent.emit('message',message)
    host.attach(parent)
    return {client:tunnelClient(child,'target'),disconnect:()=>parent.emit('disconnect')}
  }
  const first=connect()
  assert.equal((await first.client.start()).url,url)
  first.client.close()
  first.disconnect()
  const next=connect()
  assert.equal(next.client.status().url,url)
  assert.equal(starts,1)
  assert.equal(stops,0)
  assert.equal((await next.client.stop()).state,'stopped')
  await next.client.start()
  host.close()
  assert.equal(stops,2)
  assert.equal(current,'')
})
