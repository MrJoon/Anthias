import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {asarVersion,cleanUpdates,extractCommand,findApp,installedApp,installFailed,onlyAppFiles,replaceable,stagedUpdate,stageUpdate,swapPlan} from './installer.mjs'
import {UpdateRejected} from './updates.mjs'

function temporary(t){
  const folder=mkdtempSync(join(tmpdir(),'anthias install $(x) '))
  t.after(()=>rmSync(folder,{recursive:true,force:true}))
  return folder
}
// The layout electron-builder writes: two length-prefixed headers, the index, then the files.
function asar(version){
  const before=Buffer.from('main')
  const manifest=Buffer.from(JSON.stringify({name:'anthias-desktop',version}))
  const index=Buffer.from(JSON.stringify({files:{
    'main.mjs':{size:before.length,offset:'0'},
    'package.json':{size:manifest.length,offset:String(before.length)}
  }}))
  const padded=Math.ceil(index.length/4)*4
  const head=Buffer.alloc(16+padded)
  head.writeUInt32LE(4,0)
  head.writeUInt32LE(8+padded,4)
  head.writeUInt32LE(4+padded,8)
  head.writeUInt32LE(index.length,12)
  index.copy(head,16)
  return Buffer.concat([head,before,manifest])
}
function makeApp(folder,platform,version){
  const app=platform==='win32'?folder:join(folder,'Anthias.app')
  const programs=platform==='win32'?app:join(app,'Contents','MacOS')
  const resources=platform==='win32'?join(app,'resources'):join(app,'Contents','Resources')
  mkdirSync(programs,{recursive:true})
  mkdirSync(resources,{recursive:true})
  writeFileSync(join(programs,platform==='win32'?'Anthias.exe':'Anthias'),'program')
  writeFileSync(join(resources,'app.asar'),asar(version))
  return app
}

test('the installed app is found from its executable',()=>{
  assert.equal(installedApp('darwin','/Applications/My Anthias.app/Contents/MacOS/Anthias'),'/Applications/My Anthias.app')
  assert.equal(installedApp('darwin','/usr/local/bin/electron'),null)
  assert.equal(installedApp('win32','C:\\Tools\\Anthias 1\\Anthias.exe'),'C:\\Tools\\Anthias 1')
  assert.equal(installedApp('win32','D:\\Anthias.exe'),null)
  assert.equal(installedApp('win32','C:\\Tools\\electron.exe'),null)
})

test('a staged app must be complete and have the release version',t=>{
  const folder=temporary(t)
  const mac=makeApp(join(folder,'mac'),'darwin','0.2.0')
  assert.equal(asarVersion(join(mac,'Contents','Resources','app.asar')),'0.2.0')
  assert.equal(findApp(join(folder,'mac'),'darwin','0.2.0'),mac)
  assert.equal(findApp(join(folder,'mac'),'darwin','0.3.0'),null)
  rmSync(join(mac,'Contents','MacOS','Anthias'))
  assert.equal(findApp(join(folder,'mac'),'darwin','0.2.0'),null)

  const flat=makeApp(join(folder,'flat'),'win32','0.2.0')
  assert.equal(findApp(flat,'win32','0.2.0'),flat)
  const nested=makeApp(join(folder,'nested','Anthias-0.2.0'),'win32','0.2.0')
  assert.equal(findApp(join(folder,'nested'),'win32','0.2.0'),nested)
  writeFileSync(join(nested,'resources','app.asar'),'broken')
  assert.equal(findApp(join(folder,'nested'),'win32','0.2.0'),null)
  assert.equal(findApp(join(folder,'missing'),'win32','0.2.0'),null)
})

test('extraction passes paths outside the command text',()=>{
  const zip="C:\\a'; calc\\x.zip",out='C:\\out'
  const windows=extractCommand('win32',zip,out,{SystemRoot:'D:\\Win',PSModulePath:'seven'})
  assert.equal(windows.command,'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  assert.doesNotMatch(windows.args.join(' '),/calc|C:/)
  assert.deepEqual(windows.env,{SystemRoot:'D:\\Win',ANTHIAS_UPDATE_ZIP:zip,ANTHIAS_UPDATE_OUT:out})
  assert.deepEqual(extractCommand('darwin','/a b.zip','/out').args,['-x','-k','/a b.zip','/out'])
})

test('an update is staged once, and only after the download and version checks',async t=>{
  const folder=temporary(t)
  const update={version:'0.2.0',file:'Anthias-0.2.0-mac-arm64.zip'}
  const steps=[]
  const options={
    update,folder,platform:'darwin',
    download:async(_,path)=>{steps.push('download');writeFileSync(path,'zip')},
    run:async({args})=>{steps.push('extract');makeApp(args.at(-1),'darwin','0.2.0')}
  }
  const failing=change=>stageUpdate({...options,...change})
  await assert.rejects(failing({download:async()=>{throw new UpdateRejected('hash')}}),UpdateRejected)
  assert.deepEqual(steps,[])
  await assert.rejects(failing({run:async()=>{throw Error('ditto')}}),UpdateRejected)
  await assert.rejects(failing({run:async({args})=>makeApp(args.at(-1),'darwin','0.1.9')}),UpdateRejected)
  assert.deepEqual(readdirSync(folder),[])

  steps.length=0
  const staged=await stageUpdate(options)
  assert.deepEqual(staged,{version:'0.2.0',app:join(folder,'0.2.0','ready','Anthias.app')})
  assert.deepEqual(readdirSync(join(folder,'0.2.0')),['ready'])
  assert.deepEqual(await stageUpdate(options),staged)
  assert.deepEqual(steps,['download','extract'])
  writeFileSync(join(folder,'0.2.0','failed'),'')
  assert.equal(installFailed(folder,'0.2.0'),true)
  assert.equal(stagedUpdate(folder,'darwin','0.2.0'),null)
})

test('cleanup keeps only the newest update that is newer than the app',t=>{
  const folder=temporary(t)
  assert.equal(cleanUpdates(join(folder,'none'),'0.2.0'),null)
  for(const version of ['0.1.0','0.2.0','0.9.0','0.10.0'])mkdirSync(join(folder,version,'ready'),{recursive:true})
  mkdirSync(join(folder,'0.11.0'))
  mkdirSync(join(folder,'previous'))
  assert.equal(cleanUpdates(folder,'0.2.0'),'0.10.0')
  assert.deepEqual(readdirSync(folder),['0.10.0'])
  assert.equal(cleanUpdates(folder,'0.10.0'),null)
  assert.deepEqual(readdirSync(folder),[])
})

test('an app is replaced only where that is safe',t=>{
  const folder=temporary(t)
  const app=makeApp(join(folder,'apps'),'darwin','0.1.0')
  assert.equal(replaceable('darwin',app,join(folder,'updates')),true)
  assert.equal(replaceable('darwin',join(folder,'missing','Anthias.app'),join(folder,'updates')),false)
  assert.equal(replaceable('darwin',null,folder),false)
  assert.deepEqual(readdirSync(join(folder,'apps')),['Anthias.app'])

  const staged=['Anthias.exe','ffmpeg.dll','resources']
  assert.equal(onlyAppFiles(['anthias.exe','resources','desktop.ini'],staged),true)
  assert.equal(onlyAppFiles(['Anthias.exe','resources','taxes.xlsx'],staged),false)
})

test('the Windows folder is not replaced while an old copy is beside it',{skip:process.platform!=='win32'},t=>{
  const folder=temporary(t)
  const app=makeApp(join(folder,'Anthias'),'win32','0.1.0')
  assert.equal(replaceable('win32',app,folder),true)
  mkdirSync(app+'.old')
  assert.equal(replaceable('win32',app,folder),false)
})

test('swap plans keep the old app and pass paths as data',()=>{
  const mac=swapPlan({platform:'darwin',pid:7,app:'/Apps/A $(x).app',folder:'/data/updates',env:{A:'1'},
    staged:{version:'0.2.0',app:'/data/updates/0.2.0/ready/Anthias.app'}})
  assert.equal(mac.command,'/bin/sh')
  assert.equal(mac.detached,true)
  assert.deepEqual(mac.args,['/data/updates/0.2.0/install.sh','7','/Apps/A $(x).app',
    '/data/updates/0.2.0/ready/Anthias.app','/data/updates/previous','/data/updates/0.2.0/helper-ready',
    '/data/updates/0.2.0/failed','/usr/bin/open'])

  const app="C:\\Tools\\A'; calc"
  const windows=swapPlan({platform:'win32',pid:7,app,folder:'C:\\data\\updates',env:{SystemRoot:'C:\\Windows'},
    staged:{version:'0.2.0',app:'C:\\data\\updates\\0.2.0\\ready'}})
  assert.equal(windows.script,'C:\\data\\updates\\0.2.0\\install.ps1')
  assert.ok(windows.args.includes('Bypass')&&windows.args.includes('Hidden'))
  assert.deepEqual(windows.env,{
    SystemRoot:'C:\\Windows',ANTHIAS_UPDATE_SCRIPT:windows.script,ANTHIAS_UPDATE_PID:'7',ANTHIAS_UPDATE_APP:app,
    ANTHIAS_UPDATE_STAGED:'C:\\data\\updates\\0.2.0\\ready',ANTHIAS_UPDATE_OLD:app+'.old',
    ANTHIAS_UPDATE_READY:'C:\\data\\updates\\0.2.0\\helper-ready',ANTHIAS_UPDATE_FAILED:'C:\\data\\updates\\0.2.0\\failed'
  })
  assert.doesNotMatch(windows.text+windows.args.join(' '),/calc|C:\\data/)
  assert.match(windows.text,/^[\x00-\x7f]*$/)
})

test('the Mac helper swaps the app and puts the old one back if it cannot open',{skip:process.platform==='win32'},t=>{
  const root=temporary(t)
  const folder=join(root,'updates')
  const version=app=>asarVersion(join(app,'Contents','Resources','app.asar'))
  // Stands in for `open`: succeeds only if the app has the version given in the environment.
  const opener=join(root,'open')
  writeFileSync(opener,'#!/bin/sh\necho "$1" >> "$OPENED"\ngrep -q "$WORKS" "$1/Contents/Resources/app.asar"\n',{mode:0o755})
  function swap(works){
    rmSync(folder,{recursive:true,force:true})
    rmSync(join(root,'apps'),{recursive:true,force:true})
    const app=makeApp(join(root,'apps'),'darwin','0.1.0')
    const staged={version:'0.2.0',app:makeApp(join(folder,'0.2.0','ready'),'darwin','0.2.0')}
    const {pid}=spawnSync(process.execPath,['--version'])
    const plan=swapPlan({platform:'darwin',pid,app,staged,folder})
    writeFileSync(plan.script,plan.text)
    const env={...process.env,WORKS:works,OPENED:join(root,'opened')}
    const {status}=spawnSync(plan.command,[...plan.args.slice(0,-1),opener],{env,encoding:'utf8'})
    return {app,plan,status}
  }
  const good=swap('0.2.0')
  assert.equal(good.status,0)
  assert.equal(version(good.app),'0.2.0')
  assert.equal(version(good.plan.paths.old),'0.1.0')
  assert.equal(existsSync(good.plan.paths.ready),true)
  assert.equal(readFileSync(join(root,'opened'),'utf8'),good.app+'\n')

  const bad=swap('0.1.0')
  assert.equal(bad.status,1)
  assert.equal(version(bad.app),'0.1.0')
  assert.equal(existsSync(bad.plan.paths.old),false)
  assert.equal(installFailed(folder,'0.2.0'),true)
})
