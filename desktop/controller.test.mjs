import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter,once} from 'node:events'
import {isSetupSender,isWorkspaceSender,navigation,origin,permissionPolicy,probe,remoteOnce,supervise} from './controller.mjs'
import {installPlan,summarize} from './tools.mjs'
import {tunnelHost,tunnelClient} from './tunnel.mjs'

test('only loopback Anthias opens inside the window',()=>{
  assert.equal(navigation(origin+'/#local=code'),'local')
  for(const url of ['http://127.0.0.1:4318','https://127.0.0.1:4317','http://localhost:4317','https://example.org'])
    assert.equal(navigation(url),'external')
  for(const url of ['file:///tmp/foo','javascript:alert(1)','data:text/html,abc','http://name@127.0.0.1:4317','blob:'+origin+'/id','bad'])
    assert.equal(navigation(url),'blocked')
})

function renderer(url){
  return {isDestroyed:()=>false,mainFrame:{url,detached:false,isDestroyed:()=>false}}
}

test('setup IPC requires the current setup renderer, its main frame and the exact bundled file',()=>{
  const url=new URL('./setup.html',import.meta.url).href
  const setup=renderer(url)
  const event={sender:setup,senderFrame:setup.mainFrame}
  assert.equal(isSetupSender(setup,event),true)
  assert.equal(isSetupSender(null,event),false)
  assert.equal(isSetupSender(setup,{...event,sender:renderer(url)}),false)
  assert.equal(isSetupSender(setup,{...event,senderFrame:null}),false)
  assert.equal(isSetupSender(setup,{...event,senderFrame:{...setup.mainFrame}}),false)
  setup.mainFrame=renderer(url).mainFrame
  assert.equal(isSetupSender(setup,event),false)
  for(const other of [url+'?other',url+'#section','file:///elsewhere/setup.html',origin+'/setup.html']){
    setup.mainFrame.url=other
    assert.equal(isSetupSender(setup,{sender:setup,senderFrame:setup.mainFrame}),false)
  }
})

test('the folder picker answers only the workspace page on the local server',()=>{
  const main=renderer(origin+'/')
  const event={sender:main,senderFrame:main.mainFrame}
  assert.equal(isWorkspaceSender(main,event),true)
  assert.equal(isWorkspaceSender(null,event),false)
  assert.equal(isWorkspaceSender(main,{...event,sender:renderer(origin+'/')}),false)
  assert.equal(isWorkspaceSender(main,{...event,senderFrame:{...main.mainFrame}}),false)
  for(const other of ['https://example.com/','file:///tmp/index.html']){
    main.mainFrame.url=other
    assert.equal(isWorkspaceSender(main,{sender:main,senderFrame:main.mainFrame}),false)
  }
})

test('notification checks and requests require a local document in the main window',()=>{
  const main=renderer(origin+'/')
  const policy=permissionPolicy(main,true)
  const details={isMainFrame:true,requestingUrl:origin+'/#project'}
  function expectBoth(allowed,permissions,sender,permission,info){
    assert.equal(permissions.request(sender,permission,info),allowed)
    assert.equal(permissions.check(sender,permission,origin,info),allowed)
  }
  expectBoth(true,policy,main,'notifications',details)
  expectBoth(false,permissionPolicy(main,false),main,'notifications',details)
  expectBoth(false,policy,renderer(origin),'notifications',details)
  expectBoth(false,policy,null,'notifications',details)
  expectBoth(false,policy,main,'media',details)
  for(const info of [undefined,{isMainFrame:true},{requestingUrl:origin},{...details,isMainFrame:false}])
    expectBoth(false,policy,main,'notifications',info)
  for(const url of [undefined,'bad','http://127.0.0.1:4318','https://example.org','file:///setup.html']){
    assert.equal(policy.check(main,'notifications',url,details),false)
    expectBoth(false,policy,main,'notifications',{...details,requestingUrl:url})
    main.mainFrame.url=url
    expectBoth(false,policy,main,'notifications',details)
    main.mainFrame.url=origin
  }
})

test('destroyed renderers and detached or destroyed frames lose their privileges',()=>{
  for(const invalidate of [
    contents=>{contents.mainFrame.detached=true},
    contents=>{contents.mainFrame.isDestroyed=()=>true},
    contents=>{contents.isDestroyed=()=>true}
  ]){
    const setup=renderer(new URL('./setup.html',import.meta.url).href)
    const main=renderer(origin)
    const policy=permissionPolicy(main,true)
    invalidate(setup)
    invalidate(main)
    assert.equal(isSetupSender(setup,{sender:setup,senderFrame:setup.mainFrame}),false)
    assert.equal(policy.request(main,'notifications',{isMainFrame:true,requestingUrl:origin}),false)
  }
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

test('remote access on start runs once, only when enabled and no tunnel is up',async()=>{
  let enabled=true,starts=0
  const once=()=>remoteOnce(()=>enabled,async()=>{starts++})
  const ready=once()
  await ready({tunnel:{state:'stopped'}})
  await ready({tunnel:{state:'stopped'}})
  assert.equal(starts,1)
  for(const state of ['starting','running'])await once()({tunnel:{state}})
  assert.equal(starts,1)
  enabled=false
  const off=once()
  await off({})
  enabled=true
  await off({})
  assert.equal(starts,1)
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
  assert.deepEqual(result.rows.map(row=>row.status),['checkSignIn','missing','check','ready'])
  const statuses=['사용 안 함','한도 소진','로그인 필요'].map(status=>summarize([{name:'Codex',installed:true,status}],true).rows[0].status)
  assert.deepEqual(statuses,['off','exhausted','signIn'])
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
