import test from 'node:test'
import assert from 'node:assert/strict'
import {cliEnv,command} from '../server/platform/platform.js'
import {practice} from '../start.mjs'
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git} from '../server/projects/workspace.js'

test('Windows npm CLI는 공백이 있는 경로와 특수 문자를 셸 해석 없이 전달한다',()=>{
  const path=String.raw`C:\My Apps\npm`
  const args=['exec','A & B %PATH%']
  const [cmd,params]=command('codex',args,'win32',path,f=>!f.endsWith('.exe'))
  assert.equal(cmd,process.execPath)
  assert.deepEqual(params,[path+'\\node_modules\\@openai\\codex\\bin\\codex.js',...args])
  assert.equal(command('agy',[],'win32',path,()=>true)[0],path+'\\agy.exe')
  assert.deepEqual(command('codex',args,'darwin'),['codex',args])
  // Packages without the old entry file name their program in package.json.
  const installed=(name,bin)=>command(name,args,'win32',path,file=>!file.endsWith(name+'.exe')&&!file.endsWith('cli.js')||file.endsWith('bin\\'+name+'.exe'),()=>JSON.stringify({bin}))
  assert.deepEqual(installed('claude',{claude:'bin/claude.exe'}),[path+'\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',args])
  assert.deepEqual(installed('grok',{grok:'bin/grok'}),[process.execPath,[path+'\\node_modules\\@xai-official\\grok\\bin\\grok',...args]])
  assert.deepEqual(installed('grok',{grok:'../../other.js'}),['grok',args])
  assert.deepEqual(installed('grok',{}),['grok',args])
})
test('cliEnv는 Electron 메인 프로세스에서도 ANTHIAS_DESKTOP 없이 ELECTRON_RUN_AS_NODE를 켠다',()=>{
  assert.equal(cliEnv({PATH:'C:\\bin'},{electron:'42.0.0'},'win32').ELECTRON_RUN_AS_NODE,'1')
  assert.equal(cliEnv({PATH:'C:\\bin',ANTHIAS_DESKTOP:'1'},{},'win32').ELECTRON_RUN_AS_NODE,'1')
  assert.equal(cliEnv({PATH:'C:\\bin'},{},'win32').ELECTRON_RUN_AS_NODE,undefined)
})
test('연습 프로젝트는 최초 1회만 만들고 사용자 변경을 보존한다',async t=>{
  const home=mkdtempSync(join(tmpdir(),'Anthias Test '))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const root=await practice(home)
  assert.match(git(root,['show','HEAD:README.md']),/Welcome/)
  writeFileSync(join(root,'README.md'),'mine')
  assert.equal(await practice(home),root)
  assert.equal(readFileSync(join(root,'README.md'),'utf8'),'mine')
})

import {ensureRuntime,missing} from '../bootstrap.mjs'
import {mkdirSync} from 'node:fs'
test('첫 실행은 잠금 파일로 설치하고 재실행은 네트워크 없이 설치 상태를 확인한다',t=>{
  const root=mkdtempSync(join(tmpdir(),'Anthias Install '))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  writeFileSync(join(root,'package-lock.json'),JSON.stringify({packages:{'':{dependencies:{demo:'^1'}},'node_modules/demo':{version:'1.1.0'}}}))
  assert.deepEqual(missing(root),['demo'])
  assert.throws(()=>ensureRuntime(root,()=>({status:1})))
  ensureRuntime(root,(_cmd,args,options)=>{
    assert(args.includes('--ignore-scripts')&&args.includes('ci')&&args.includes('--omit=dev'))
    assert.equal(options.cwd,root)
    mkdirSync(join(root,'node_modules/demo'),{recursive:true})
    writeFileSync(join(root,'node_modules/demo/package.json'),'{"version":"1.1.0"}')
    return {status:0}
  })
  ensureRuntime(root,()=>assert.fail('unexpected repeated install'))
})
