import test from 'node:test'
import assert from 'node:assert/strict'
import {command} from './platform.js'
import {practice} from './start.mjs'
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git} from './workspace.js'

test('Windows npm CLI는 공백이 있는 경로와 특수 문자를 셸 해석 없이 전달한다',()=>{
  const path=String.raw`C:\My Apps\npm`
  const args=['exec','A & B %PATH%']
  const [cmd,params]=command('codex',args,'win32',path,f=>!f.endsWith('.exe'))
  assert.equal(cmd,process.execPath)
  assert.deepEqual(params,[path+'\\node_modules\\@openai\\codex\\bin\\codex.js',...args])
  assert.equal(command('agy',[],'win32',path,()=>true)[0],path+'\\agy.exe')
  assert.deepEqual(command('codex',args,'darwin'),['codex',args])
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
