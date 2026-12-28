import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {JSDOM} from 'jsdom'
import {needsPin} from '../server/remote/devices.js'
import {allowance} from '../public/allocation.js'
import {slotBlockReason} from '../public/conductor.js'
import {apply,changes,prepare,settle,unresolved,prepareContinuation} from '../server/projects/workspace.js'
import {undo} from '../server/projects/delivery.js'

const git=(cwd,...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd,encoding:'utf8'})
function repo(t,files){
  const base=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'final-'))),root=join(base,'root')
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:5}))
  fs.mkdirSync(root);git(root,'init','-q');git(root,'config','user.name','t');git(root,'config','user.email','t@t')
  for(const [name,data] of Object.entries(files))fs.writeFileSync(join(root,name),data)
  git(root,'add','.');git(root,'commit','-qm','init')
  return {base,root}
}
test('an owner phone confirms every action that changes the source',()=>{
  for(const action of ['apply','commit','publish','undo'])assert(needsPin('/control',{action}),action)
})
test('a change to text that is not UTF-8 can be undone',t=>{
  const euckr=Buffer.from([0xc7,0xd1,0xb1,0xdb,0x0a]),{base,root}=repo(t,{'note.txt':euckr})
  const job={dir:join(base,'work'),status:'완료'}
  prepare(job,root)
  fs.writeFileSync(join(job.dir,'note.txt'),Buffer.concat([euckr,Buffer.from([0xb0,0xa1,0x0a])]))
  const {hash}=changes(job)
  apply(job,root,hash);job.appliedHash=hash
  undo(job,root)
  assert(fs.readFileSync(join(root,'note.txt')).equals(euckr))
  assert.equal(git(root,'status','--porcelain'),'')
})
test('a heading underline is not a conflict marker and an AI does not need Git to finish',t=>{
  const {base,root}=repo(t,{'app.js':'const a = 1\n','README.md':'x\n'}),parent={dir:join(base,'parent'),status:'완료'}
  prepare(parent,root)
  fs.writeFileSync(join(parent.dir,'app.js'),'const a = 2\n')
  fs.writeFileSync(join(parent.dir,'README.md'),'x\nTitle\n==========\n')
  fs.writeFileSync(join(root,'app.js'),'const a = 3\n');git(root,'commit','-qam','newer')
  const job={dir:join(base,'next'),resolve:true}
  prepareContinuation(job,root,parent)
  assert.deepEqual(settle(job),[])
  assert(unresolved(job))
  fs.writeFileSync(join(job.dir,'app.js'),'const a = 5\n')
  assert.deepEqual(settle(job),[])
  assert(!unresolved(job))
})
test('limits count other projects and resumed tasks',()=>{
  const state={jobs:[],limits:{session:1,project:3,server:4},projectSummary:[{active:2},{active:2}]}
  assert.equal(slotBlockReason(state,{session:'a'}),'server')
  const resumed={id:'1',status:'실행 중',mode:'Codex',steps:[{name:'Codex',status:'완료'}]}
  assert.equal(allowance({Codex:{five:50}},[resumed]).Codex.five,48)
})
test('a call ends even when a background process keeps its output open',{skip:process.platform==='win32',timeout:15000},async t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'hang-')),old=process.env.PATH
  t.after(()=>{process.env.PATH=old;fs.rmSync(dir,{recursive:true,force:true})})
  fs.writeFileSync(join(dir,'claude'),`#!/bin/sh
echo '{"type":"result","subtype":"success","is_error":false,"result":"done"}'
sleep 30 &
exit 0
`,{mode:0o700})
  process.env.PATH=dir+':/usr/bin:/bin'
  const {invoke}=await import('../server/jobs/runner.js')
  const started=Date.now(),result=await invoke('Claude','x',dir,{effort:'low'},{})
  assert.equal(result.text,'done')
  assert(result.ok)
  assert(Date.now()-started<10000)
})
test('drafts and attachments survive a project switch and typing during a send',async t=>{
  const dom=new JSDOM(fs.readFileSync('public/index.html','utf8'),{url:'http://127.0.0.1:4317'}),{window}=dom
  const old={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch}
  t.after(()=>{Object.assign(globalThis,old);window.close()})
  let release
  Object.assign(globalThis,{window,document:window.document,fetch:async(url,options)=>{
    const body=JSON.parse(options.body)
    if(body.path)await new Promise(r=>{release=r})
    return Response.json({id:body.name||'path-id',name:body.name||'late.md',size:1},{status:201})
  }})
  const {mountExtras}=await import('../public/extras.js?final'),{mountAttachments,attachmentIds,addFiles}=await import('../public/attach.js?final')
  const el=q=>window.document.querySelector(q),field=el('#compose textarea'),session=el('#session')
  el('#compose').hidden=false
  mountExtras()
  const view=id=>{const first=!el('#compose').dataset.project;el('#compose').dataset.project=id
    if(first)el('#compose').dispatchEvent(new window.Event('anthias:project'))
    else session.dispatchEvent(new window.Event('change'))
    mountAttachments({remote:false,projectId:id})}
  view('a')
  field.value='draft for a';field.dispatchEvent(new window.Event('input'))
  addFiles([new window.File(['1'],'a.txt')])
  assert.deepEqual(await attachmentIds('기본'),['a.txt'])
  view('b')
  assert.equal(field.value,'')
  assert(el('#attachTray').hidden)
  view('a')
  assert.equal(field.value,'draft for a')
  assert.equal(window.document.querySelectorAll('.attach-chip').length,1)
  // A pasted path is listed at once and sending waits for it.
  const paste=new window.Event('paste',{bubbles:true,cancelable:true});paste.clipboardData={files:[],getData:type=>type==='text/plain'?'/docs/late.md':''}
  field.dispatchEvent(paste)
  let ids
  const waiting=attachmentIds('기본').then(v=>{ids=v})
  await new Promise(r=>setTimeout(r,20))
  assert.equal(ids,undefined)
  release();await waiting
  assert.deepEqual(ids,['a.txt','path-id'])
  addFiles([new window.File(['1'],'next.txt')])
  await attachmentIds('기본')
  field.value='next message'
  el('#compose').dispatchEvent(new window.CustomEvent('anthias:submitted',{detail:{session:'기본',projectId:'a',prompt:'draft for a',attachments:ids}}))
  assert.deepEqual(await attachmentIds('기본'),['next.txt'])
  view('b');view('a')
  assert.equal(field.value,'next message')
})
