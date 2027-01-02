import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter,once} from 'node:events'
import {existsSync,readFileSync} from 'node:fs'
import {delimiter} from 'node:path'
import {checkTools,createInstallSession,installNotice,isSetupSender,isWorkspaceSender,navigation,nextExternalTunnel,openBrowserLink,origin,permissionPolicy,probe,remoteOnce,requireServer,supervise,turnOnRemote} from './controller.mjs'
import {checkGit,downloadScript,hasGit,install,installPlan,killTree,login,prefix,recoverInstall,summarize,toolPath} from './tools.mjs'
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

test('setup requires Git and one verified tool, and offers every missing tool',()=>{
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
})

test('each tool has an installation plan for Mac and Windows with its source and place',()=>{
  const windows={platform:'win32',home:'C:\\Users\\A B',env:{SystemRoot:'C:\\Windows',ProgramFiles:'C:\\Program Files',LOCALAPPDATA:'C:\\Users\\A B\\AppData\\Local'}}
  const mac={platform:'darwin',home:'/Users/a b',env:{}}
  for(const [name,packageName] of [['Codex','@openai/codex'],['Claude','@anthropic-ai/claude-code'],['Grok','@xai-official/grok']])
    for(const system of [windows,mac]){
      const plan=installPlan(name,system)
      assert.equal(plan.package,packageName)
      assert.equal(plan.target,prefix)
      assert.ok(plan.source.includes(packageName))
    }

  const sh=installPlan('Gemini',mac),ps=installPlan('Gemini',windows)
  assert.deepEqual([sh.script,sh.command,sh.args,sh.target],
    ['https://antigravity.google/cli/install.sh','/bin/bash',[],'/Users/a b/.local/bin'])
  assert.deepEqual([ps.script,ps.args,ps.target],['https://antigravity.google/cli/install.ps1',
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File'],'C:\\Users\\A B\\AppData\\Local\\agy\\bin'])
  assert.match(ps.command,/^C:\\Windows\\.*powershell\.exe$/)

  const winget=installPlan('Git',windows),xcode=installPlan('Git',mac)
  assert.equal(winget.command,'winget')
  assert.deepEqual(winget.args,['install','--id','Git.Git','-e','--source','winget','--accept-package-agreements','--accept-source-agreements'])
  assert.equal(winget.openGuide,true)
  assert.match(winget.target,/Program Files\\Git.*Programs\\Git$/)
  assert.deepEqual([xcode.command,xcode.args,xcode.notice],['/usr/bin/xcode-select',['--install'],'setup.finishInstall'])

  for(const name of ['Git','Codex','Claude','Gemini','Grok'])for(const system of [windows,mac,{platform:'linux'}])
    assert.match(installPlan(name,system).guide,/^https:/)
  // Without an installer for the system, only the official page is left.
  for(const name of ['Git','Gemini'])assert.equal(installPlan(name,{platform:'linux'}).source,undefined)
  for(const name of ['constructor','',undefined])assert.equal(installPlan(name),null)
})

test('a new Git is found in both Windows folders without opening the app again',()=>{
  const path=toolPath(null,{platform:'win32',home:'/home',env:{LOCALAPPDATA:'/local',APPDATA:'/roaming',ProgramFiles:'/programs',PATH:'/old'}}).split(delimiter)
  for(const folder of ['/home/.anthias/tools','/local/agy/bin','/roaming/npm','/local/Programs/Git/cmd','/programs/Git/cmd','/old'])
    assert.ok(path.map(item=>item.replaceAll('\\','/')).includes(folder),folder)
  const macPath=toolPath(null,{platform:'darwin',home:'/custom-home',env:{PATH:'/old'}}).split(delimiter)
  assert.ok(macPath.includes('/custom-home/.anthias/tools/bin'))
})

test('Mac Git check avoids Apple popup when developer tools are missing and accepts Homebrew Git',()=>{
  const calls=[]
  const missing=hasGit({
    platform:'darwin',env:{PATH:'/usr/bin:/bin'},existsSyncImpl:()=>false,
    spawnSyncImpl:(cmd,args)=>{calls.push([cmd,...args]);return {status:2,stdout:'',stderr:'no developer tools'}}
  })
  assert.equal(missing,false)
  assert.deepEqual(calls,[['/usr/bin/xcode-select','-p']])

  calls.length=0
  const brew=hasGit({
    platform:'darwin',env:{PATH:'/usr/bin:/bin'},existsSyncImpl:p=>p==='/opt/homebrew/bin/git',
    spawnSyncImpl:(cmd,args)=>{calls.push([cmd,...args]);return {status:0,stdout:'git version 2.48\n'}}
  })
  assert.equal(brew,true)
  assert.deepEqual(calls,[['/opt/homebrew/bin/git','--version']])

  const license=checkGit({
    platform:'darwin',env:{PATH:'/usr/bin:/bin'},existsSyncImpl:()=>false,
    spawnSyncImpl:(cmd,args)=>{
      if(cmd==='/usr/bin/xcode-select')return {status:0,stdout:'/Applications/Xcode.app/Contents/Developer\n'}
      return {status:69,stdout:'',stderr:'You have not agreed to the Xcode license agreements. Please run sudo xcodebuild -license'}
    }
  })
  assert.deepEqual(license,{installed:false,license:true})
})

test('Mac xcode-select already-installed failure rechecks and reports license issues',async()=>{
  const plan=installPlan('Git',{platform:'darwin'})
  const already='xcode-select: error: command line tools are already installed\n'
  const found=await recoverInstall({
    plan,error:Error('install'),output:already,
    recheck:async()=>({git:true,ready:false,rows:[]})
  })
  assert.equal(found.git,true)
  assert.equal(found.notice,'setup.installed')

  const license=await recoverInstall({
    plan,error:Error('install'),output:already,
    recheck:async()=>({git:false,ready:false,rows:[],notice:'setup.xcodeLicense'})
  })
  assert.equal(license.git,false)
  assert.equal(license.notice,'setup.xcodeLicense')

  const directLicense=await recoverInstall({
    plan,error:Error('install'),output:'Please run sudo xcodebuild -license',
    recheck:assert.fail
  })
  assert.deepEqual(directLicense,{notice:'setup.xcodeLicense'})
})

const gemini=installPlan('Gemini',{platform:'darwin'})
const answers=(...list)=>async(url,options)=>{
  assert.equal(options.redirect,'manual')
  const next=list.shift()
  return typeof next==='function'?next(url):next
}
const redirect=location=>new Response(null,{status:302,headers:{location}})

test('an installation script comes only from its own HTTPS host, up to a limit',async()=>{
  const script='#!/bin/bash\necho ok\n'
  assert.equal(String(await downloadScript(gemini.script,{fetchImpl:answers(new Response(script))})),script)
  assert.equal(String(await downloadScript(gemini.script,{fetchImpl:answers(redirect('/cli/v2/install.sh'),url=>{
    assert.equal(url,'https://antigravity.google/cli/v2/install.sh')
    return new Response(script)
  })})),script)
  for(const location of ['https://example.org/install.sh','http://antigravity.google/cli/install.sh','https://antigravity.google.example.org/','https://antigravity.google:8443/','/other/install.sh','/cli','/cli-2/install.sh','/cli/../other.sh','/cli/%2e%2e/other.sh'])
    await assert.rejects(downloadScript(gemini.script,{fetchImpl:answers(redirect(location),()=>assert.fail(location))}),{key:'error.script'})
  await assert.rejects(downloadScript(gemini.script,{fetchImpl:async()=>redirect(gemini.script)}),{key:'error.script'})
  await assert.rejects(downloadScript(gemini.script,{fetchImpl:answers(new Response('x'.repeat(1024*1024+1)))}),{key:'error.script'})
  for(const body of ['','<!DOCTYPE html><title>Sign in</title>'])
    await assert.rejects(downloadScript(gemini.script,{fetchImpl:answers(new Response(body))}),{key:'error.script'})
  await assert.rejects(downloadScript(gemini.script,{fetchImpl:answers(new Response('',{status:404}))}),{key:'error.download'})
  await assert.rejects(downloadScript(gemini.script,{fetchImpl:async()=>{throw TypeError('offline')}}),{key:'error.download'})
})

function fakeSpawn(end){
  const calls=[]
  const spawnImpl=(command,args,options)=>{
    const child=new EventEmitter()
    calls.push({command,args,options,child})
    setImmediate(()=>end?.(child,args))
    return child
  }
  return {calls,spawnImpl}
}

test('a script runs from a temporary file that is gone afterwards, also after a failure',async()=>{
  for(const code of [0,1]){
    let text
    const {calls,spawnImpl}=fakeSpawn((child,args)=>{
      text=readFileSync(args.at(-1),'utf8')
      child.emit('close',code)
    })
    const running=install(gemini,{platform:'darwin',spawnImpl,fetchImpl:answers(new Response('#!/bin/bash\n'))})
    if(code)await assert.rejects(running,{key:'error.install'})
    else await running
    assert.equal(text,'#!/bin/bash\n')
    assert.equal(calls[0].command,'/bin/bash')
    assert.equal(calls[0].args.length,1)
    assert.equal(calls[0].options.shell,undefined)
    assert.equal(existsSync(calls[0].args[0]),false)
  }
  const {calls,spawnImpl}=fakeSpawn()
  await assert.rejects(install(gemini,{spawnImpl,fetchImpl:answers(redirect('https://example.org'))}),{key:'error.script'})
  assert.equal(calls.length,0)
})

test('a missing installer and a stopped installation are both reported, and nothing keeps running',async()=>{
  const git=installPlan('Git',{platform:'win32'})
  const missing=fakeSpawn(child=>child.emit('error',Object.assign(Error('spawn'),{code:'ENOENT'})))
  await assert.rejects(install(git,{platform:'win32',spawnImpl:missing.spawnImpl}),{key:'error.installStart'})

  const stopper=new AbortController(),killed=[]
  const held=fakeSpawn(()=>stopper.abort())
  await assert.rejects(install(git,{platform:'win32',signal:stopper.signal,spawnImpl:held.spawnImpl,kill:child=>{
    killed.push(child)
    child.emit('close',null)
  }}),{key:'error.install'})
  assert.deepEqual(killed,[held.calls[0].child])
  // Quitting while the script is still on its way starts nothing.
  const late=fakeSpawn()
  await assert.rejects(install(gemini,{signal:stopper.signal,spawnImpl:late.spawnImpl,fetchImpl:answers(new Response('#!/bin/bash\n'))}))
  assert.equal(late.calls.length,0)
})

test('remote access asks before it installs cloudflared, and a no leaves it off',async()=>{
  const run=async(first,{agree=true,replies=[],stopped}={})=>{
    const calls=[],say=name=>async action=>{calls.push(action??name);return action==='refresh'?first:replies.shift()}
    const result=await turnOnRemote({tunnel:say(),status:say('status'),stopped,wait:async()=>{},
      confirm:async()=>{calls.push('confirm');return agree},onInstalled:()=>calls.push('installed')}).catch(error=>error.message)
    return {calls,result}
  }
  const missing={installed:false,installable:true,state:'stopped'},on={installed:true,state:'running'}
  assert.deepEqual(await run(missing,{agree:false}),{calls:['refresh','confirm'],result:null})
  assert.deepEqual(await run(missing,{replies:[on]}),{calls:['refresh','confirm','install','installed'],result:on})
  assert.deepEqual((await run({...on,state:'stopped'},{replies:[on]})).calls,['refresh','start'])
  assert.deepEqual((await run({...missing,installable:false},{replies:[on]})).calls,['refresh','start'])
  // Someone already agreed to the installation in progress: wait on status, never re-request install.
  assert.deepEqual((await run({...missing,installing:true},{replies:[on]})).calls,['refresh','status','installed'])
  assert.deepEqual((await run({...missing,installing:true},{replies:[{installed:false,installing:false,state:'stopped'}]})).calls,['refresh','status'])
  // A long download is followed to its end.
  assert.deepEqual((await run(missing,{replies:[{installing:true},{state:'starting'},on]})).calls,
    ['refresh','confirm','install','status','status','installed'])
  assert.equal((await run(missing,{replies:[{installing:true},{state:'error',error:'이유'}]})).result,'이유')
  assert.deepEqual((await run(missing,{replies:[{installing:true},{state:'stopped'}]})).calls,['refresh','confirm','install','status'])
  assert.deepEqual((await run(missing,{stopped:()=>true})).calls,['refresh','confirm'])

  // Server restart while downloading: no raw connection error, and outcome matches reality.
  const offline=()=>Object.assign(TypeError('fetch failed'),{cause:{code:'ECONNREFUSED'}})
  const survivedCalls=[]
  let poll=0
  const survived=await turnOnRemote({
    tunnel:async action=>{survivedCalls.push(action);return action==='refresh'?missing:{installing:true,state:'stopped'}},
    confirm:async()=>true,
    status:async()=>{
      survivedCalls.push('status')
      if(++poll===1)throw offline()
      return poll===2?{installing:true,state:'stopped'}:on
    },
    onInstalled:()=>survivedCalls.push('installed'),
    wait:async()=>{}
  })
  assert.deepEqual(survived,on)
  assert.deepEqual(survivedCalls,['refresh','install','status','status','status','installed'])

  const interruptedCalls=[]
  let dropped=false
  await assert.rejects(turnOnRemote({
    tunnel:async action=>action==='refresh'?missing:{installing:true,state:'stopped'},
    confirm:async()=>true,
    status:async()=>{
      if(!dropped){dropped=true;throw offline()}
      return {installed:false,installing:false,state:'stopped'}
    },
    onInstalled:()=>interruptedCalls.push('installed'),
    wait:async()=>{}
  }),{key:'error.remoteInterrupted'})
  assert.deepEqual(interruptedCalls,[])

  await assert.rejects(turnOnRemote({
    tunnel:async action=>{
      if(action==='refresh')return missing
      throw offline()
    },
    confirm:async()=>true,
    status:async()=>{throw offline()},
    wait:async()=>{},
    retries:2
  }),{key:'error.remoteInterrupted'})
})

test('externalTunnel is true only when the tunnel is actually installing, starting or running',()=>{
  assert.equal(nextExternalTunnel(false,{owned:false,action:'install',tunnel:{installing:true,state:'stopped'}}),true)
  assert.equal(nextExternalTunnel(false,{owned:false,action:'start',tunnel:{installing:false,state:'starting'}}),true)
  assert.equal(nextExternalTunnel(false,{owned:false,action:'start',tunnel:{installing:false,state:'running'}}),true)
  assert.equal(nextExternalTunnel(true,{owned:false,action:'start',tunnel:{installing:false,state:'stopped'}}),false)
  assert.equal(nextExternalTunnel(true,{owned:false,action:'install',tunnel:{installing:false,state:'error'}}),false)
  assert.equal(nextExternalTunnel(false,{owned:false,action:'refresh',tunnel:{installing:false,state:'running'}}),false)
  assert.equal(nextExternalTunnel(true,{owned:false,action:'refresh',tunnel:{installing:false,state:'stopped'}}),true)
  assert.equal(nextExternalTunnel(true,{owned:true,action:'start',tunnel:{installing:false,state:'running'}}),false)
})

test('remote menu actions tell the user to finish setup when no server is running yet',async()=>{
  let ran=false
  await assert.rejects(requireServer(async()=>false,async()=>{ran=true}),{key:'error.finishSetup'})
  assert.equal(ran,false)
  assert.equal(await requireServer(async()=>true,async()=>'ok'),'ok')
})

test('Open in browser requires a running server, opens a one-time link, and hides the link on error',async()=>{
  let linked=0,opened=[]
  await assert.rejects(openBrowserLink({
    available:async()=>false,
    link:async()=>{linked++;return origin+'/#local=secretcode'},
    openExternal:async url=>{opened.push(url)}
  }),{key:'error.finishSetup'})
  assert.equal(linked,0)
  assert.deepEqual(opened,[])

  await openBrowserLink({
    available:async()=>true,
    link:async()=>{linked++;return origin+'/#local=oneTimeCode12345678901234567890'},
    openExternal:async url=>{opened.push(url)}
  })
  assert.equal(linked,1)
  assert.deepEqual(opened,[origin+'/#local=oneTimeCode12345678901234567890'])

  await assert.rejects(openBrowserLink({
    available:async()=>true,
    link:async()=>origin+'/#local=secretCodeMustNotLeak123456789',
    openExternal:async url=>{throw Error('failed to open '+url)}
  }),error=>{
    assert.equal(error.key,'error.openBrowser')
    assert.equal(error.message.includes('secretCodeMustNotLeak'),false)
    return true
  })

  // Tray menu disables Open in browser when serverUp is false and uses openInBrowser without clipboard.
  const mainSource=readFileSync(new URL('./main.mjs',import.meta.url),'utf8')
  assert.match(mainSource,/\{label:tr\('menu\.openBrowser'\),enabled:serverUp,click:run\(openInBrowser\)\}/)
  assert.match(mainSource,/onExit:\(\)=>\{\s*serverUp=false\s*\n\s*refreshMenus\(\)/)
  const openFn=mainSource.match(/async function openInBrowser\(\)\{[\s\S]*?\n\}/)?.[0]||''
  assert.match(openFn,/localLink\(origin\)/)
  assert.match(openFn,/shell\.openExternal\(url\)/)
  assert.equal(openFn.includes('clipboard'),false)
  assert.equal(openFn.includes('console.'),false)
})

test('supervise invokes onExit when an owned server exits so menu state can disable',async()=>{
  let child,ready=0,exits=0
  const server=supervise({
    detect:async()=>child?{bootId:1}:null,
    launch:()=>{
      child=new EventEmitter()
      child.kill=()=>{child.emit('exit',0);child=null}
      return child
    },
    onReady:()=>{ready++},
    onExit:()=>{exits++},
    onError:assert.fail,
    wait:async()=>{}
  })
  await server.start()
  assert.equal(ready,1)
  assert.equal(exits,0)
  await server.stop()
  assert.equal(exits,1)
})

test('Mac killTree confirms the whole process group exited and sends SIGKILL to surviving grandchildren',async()=>{
  const sent=[]
  const exitedChild={pid:4242,exitCode:0,signalCode:'SIGTERM'}
  await killTree(exitedChild,'darwin',{
    send:(pid,sig)=>{sent.push([pid,sig])},
    wait:async()=>{},
    graceMs:0,pollMs:1
  })
  assert.deepEqual(sent,[[-4242,'SIGTERM'],[-4242,0],[-4242,'SIGKILL']])

  sent.length=0
  await killTree(exitedChild,'darwin',{
    send:(pid,sig)=>{
      sent.push([pid,sig])
      if(sig===0)throw Object.assign(Error('gone'),{code:'ESRCH'})
    },
    wait:async()=>{},
    graceMs:50,pollMs:1
  })
  assert.deepEqual(sent,[[-4242,'SIGTERM'],[-4242,0]])
})

test('setup check handles 409 while a task runs and runs connection tests without Git',async()=>{
  const busyResult=await checkTools({
    action:'refresh',
    gitState:()=>({installed:true,license:false}),
    summarize,
    startServer:async()=>{},
    api:async path=>{
      if(path==='/providers')throw Object.assign(Error('Anthias HTTP 409'),{status:409})
      return {providers:[{name:'Codex',installed:true,ready:true}]}
    },
    knownTool:()=>true
  })
  assert.equal(busyResult.busy,true)
  assert.equal(busyResult.notice,'setup.checkBusy')
  assert.equal(installNotice('Grok',busyResult),'setup.installedWait')
  assert.equal(installNotice('Codex',busyResult),'setup.installed')

  const verified=new Set(),tested=[]
  const noGit=await checkTools({
    action:'test',name:'Gemini',
    gitState:()=>({installed:false,license:false}),
    summarize,
    verify:async name=>{tested.push(name);return true},
    discover:async(_,v)=>({providers:[{name:'Gemini',installed:true,ready:v.has('Gemini'),canTest:!v.has('Gemini'),status:v.has('Gemini')?'사용 가능':'확인 필요'}]}),
    verified,
    knownTool:name=>name==='Gemini'
  })
  assert.deepEqual(tested,['Gemini'])
  assert.equal(noGit.rows.find(row=>row.name==='Gemini').ready,true)
  assert.equal(noGit.ready,false)

  await assert.rejects(checkTools({
    action:'test',name:'Gemini',
    gitState:()=>({installed:false,license:false}),
    summarize,
    verify:async()=>false,
    discover:assert.fail,
    verified:new Set(),
    knownTool:()=>true
  }),{key:'error.testFailed'})
})

test('installSession keeps progress and log across window reopen and cancels cleanly',async()=>{
  const events=[],logs=[],done=[]
  const session=createInstallSession({
    onChange:state=>events.push({...state}),
    onLog:chunk=>logs.push(chunk),
    onDone:outcome=>done.push(outcome)
  })
  session.rememberCheck({git:false,ready:false,rows:[]})
  let release
  const running=session.begin('Codex',({signal,markStarted,append})=>{
    markStarted()
    append('downloading\n')
    return new Promise(resolve=>{
      release=()=>resolve({canceled:true,notice:'setup.installCanceled'})
      signal.addEventListener('abort',()=>release(),{once:true})
    })
  })
  assert.equal(session.active,true)
  assert.deepEqual(session.snapshot(),{active:true,name:'Codex',canceling:false,log:'downloading\n',lastCheck:{git:false,ready:false,rows:[]}})
  assert.equal(session.cancel(),true)
  assert.equal(events.at(-1).canceling,true)
  assert.deepEqual(await running,{canceled:true,notice:'setup.installCanceled'})
  assert.equal(session.active,false)
  assert.deepEqual(logs,['downloading\n'])
  assert.deepEqual(done,[{canceled:true,notice:'setup.installCanceled',name:'Codex'}])
})

test('a replacement server sees the same tunnel and can stop it through IPC',async()=>{
  const url='https://sample.trycloudflare.com'
  let current='',starts=0,stops=0
  const status=()=>({url:current,state:current?'running':'stopped'})
  const host=tunnelHost({status,start:async()=>{starts++;current=url;return status()},
    stop:()=>{stops++;current='';return status()},refresh:status,install:async()=>{starts++;current=url;return status()}})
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
  assert.equal((await next.client.install()).url,url)
  assert.equal(starts,2)
  host.close()
  assert.equal(stops,2)
  assert.equal(current,'')
})

test('Windows sign-in opens a titled terminal and ends with its starter',async()=>{
  for(const [name,command] of [['Codex','codex login'],['Claude','claude auth login'],['Gemini','agy login'],['Grok','grok login']]){
    let call
    const done=login(name,{platform:'win32',env:{PATH:''},spawnImpl:(...values)=>{
      call=values
      const child=new EventEmitter()
      queueMicrotask(()=>child.emit('exit',0))
      return child
    }})
    await done
    assert.equal(call[0],'cmd.exe')
    // Without the quotes Windows looks for a program named Anthias.
    assert.deepEqual(call[1],['/d /c start "Anthias" cmd.exe /d /k '+command])
    assert.equal(call[2].windowsVerbatimArguments,true)
  }
})

test('Windows sign-in handles &, parentheses, spaces and Korean paths without shell interpolation',async()=>{
  const toolsDir='C:\\Users\\홍길동 & (1)\\.anthias\\tools'
  const agyDir='C:\\Users\\홍길동 & (1)\\AppData\\Local\\agy\\bin'
  const nodeDir='C:\\Program Files (x86)\\Anthias & 앱\\bin'
  const env={PATH:[toolsDir,agyDir,nodeDir].join(';')}
  const files=new Set([
    nodeDir+'\\node.exe',
    agyDir+'\\agy.exe',
    toolsDir+'\\codex.cmd',
    toolsDir+'\\node_modules\\@openai\\codex\\bin\\codex.js',
    toolsDir+'\\claude.cmd',
    toolsDir+'\\node_modules\\@anthropic-ai\\claude-code\\cli.js',
    toolsDir+'\\grok.cmd',
    toolsDir+'\\node_modules\\@xai-official\\grok\\bin\\grok.js'
  ])
  const read=file=>file.endsWith('package.json')?JSON.stringify({bin:{grok:'bin/grok.js'}}):''
  for(const [name,bin,script,suffix] of [
    ['Codex',nodeDir+'\\node.exe',toolsDir+'\\node_modules\\@openai\\codex\\bin\\codex.js','login'],
    ['Claude',nodeDir+'\\node.exe',toolsDir+'\\node_modules\\@anthropic-ai\\claude-code\\cli.js','auth login'],
    ['Gemini',agyDir+'\\agy.exe',undefined,'login'],
    ['Grok',nodeDir+'\\node.exe',toolsDir+'\\node_modules\\@xai-official\\grok\\bin\\grok.js','login']
  ]){
    let call
    await login(name,{
      platform:'win32',env,existsSyncImpl:p=>files.has(p),readFileSyncImpl:read,
      spawnImpl:(...values)=>{
        call=values
        const child=new EventEmitter()
        queueMicrotask(()=>child.emit('exit',0))
        return child
      }
    })
    assert.equal(call[0],'cmd.exe')
    const expected=script
      ?`/d /c start "Anthias" cmd.exe /d /v:on /k ""!ANTHIAS_LOGIN_BIN!" "!ANTHIAS_LOGIN_SCRIPT!" ${suffix}"`
      :`/d /c start "Anthias" cmd.exe /d /v:on /k ""!ANTHIAS_LOGIN_BIN!" ${suffix}"`
    assert.deepEqual(call[1],[expected])
    assert.doesNotMatch(call[1][0],/홍길동|&|\(1\)|C:\\/)
    assert.equal(call[2].windowsVerbatimArguments,true)
    assert.equal(call[2].env.ANTHIAS_LOGIN_BIN,bin)
    assert.equal(call[2].env.ANTHIAS_LOGIN_SCRIPT,script)
  }
})
