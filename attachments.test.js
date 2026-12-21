import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {JSDOM} from 'jsdom'
import {attachmentPrompt,deliver,discard,imageArgs,imagePaths,resolveAttachments,share,stage} from './attachments.js'
import {prepare,changes} from './workspace.js'
import {createProject} from './management.js'

const data=text=>Buffer.from(text).toString('base64')
const wait=ms=>new Promise(r=>setTimeout(r,ms))
function temp(t){
  const dir=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'attach-')))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
test('attachments reach only their own workspace, keep duplicate names apart and stay out of Git',async t=>{
  const base=temp(t),{root}=await createProject(join(base,'project'))
  const a=stage(base,'p',{name:'화면.png',data:data('one')}),b=stage(base,'p',{name:'화면.png',data:data('two')})
  assert(a.image&&a.size===3)
  assert.throws(()=>resolveAttachments(base,'other',[a.id]))
  assert.throws(()=>resolveAttachments(base,'p',[a.id,a.id]))
  assert.throws(()=>resolveAttachments(base,'p',['../../project']))
  const list=resolveAttachments(base,'p',[a.id,b.id])
  assert.deepEqual(list.map(r=>r.name),['화면.png','화면 (2).png'])
  const job={dir:join(base,'work')},part=join(base,'part')
  prepare(job,root)
  deliver(base,'p',list,job.dir)
  assert.equal(fs.readFileSync(join(job.dir,'anthias-uploads','화면 (2).png'),'utf8'),'two')
  assert.equal(changes(job).diff,'')
  assert.throws(()=>resolveAttachments(base,'p',[a.id]))
  fs.mkdirSync(part)
  share(list,job.dir,part);share(list,job.dir,part)
  assert.equal(fs.readFileSync(join(part,'anthias-uploads','화면.png'),'utf8'),'one')
  assert.match(attachmentPrompt(list,job.dir),/anthias-uploads\/화면 \(2\)\.png \(이미지\)/)
  assert.deepEqual(imageArgs('Codex',imagePaths(list,'/w')).filter(x=>x==='--image').length,2)
  assert.deepEqual(imageArgs('Claude',['/w/a.png']),[])
})
test('staging cleans names, refuses secrets, folders and oversized files and reads host paths',t=>{
  const base=temp(t)
  assert.equal(stage(base,'p',{name:'a:b/c.txt',data:data('x')}).name,'a_b_c.txt')
  for(const input of [{name:'.env',data:data('x')},{name:'a',data:'bad'},{name:'a',data:''},{path:base},{path:'relative.txt'},{path:join(base,'none')}])assert.throws(()=>stage(base,'p',input))
  const file=join(base,'메모.txt'),secret=join(base,'.env')
  fs.writeFileSync(file,'memo');fs.writeFileSync(secret,'KEY=1')
  fs.symlinkSync(secret,join(base,'link.txt'))
  assert.throws(()=>stage(base,'p',{path:join(base,'link.txt')}))
  const row=stage(base,'p',{path:'file://'+encodeURI(file)})
  assert.equal(row.name,'메모.txt')
  fs.truncateSync(file,10*1024*1024+1)
  assert.throws(()=>stage(base,'p',{path:file}))
  discard(base,'p',row.id)
  assert.throws(()=>resolveAttachments(base,'p',[row.id]))
})
test('unsent attachments expire after a day unless a queued task needs them',t=>{
  const base=temp(t),old=new Date(Date.now()-2*86400000)
  const [gone,kept]=['a','b'].map(name=>stage(base,'p',{name,data:data('x')}))
  for(const {id} of [gone,kept])fs.utimesSync(join(base,'attachments','p',id),old,old)
  stage(base,'p',{name:'c',data:data('x')},[kept.id])
  assert.throws(()=>resolveAttachments(base,'p',[gone.id]))
  assert.equal(resolveAttachments(base,'p',[kept.id]).length,1)
})
test('the composer attaches picked, pasted and dropped files and pasted host paths',async t=>{
  const dom=new JSDOM(fs.readFileSync('public/index.html','utf8'),{url:'http://127.0.0.1:4317'}),{window}=dom
  const old={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch},sent=[]
  t.after(()=>{Object.assign(globalThis,old);window.close()})
  let n=0,fail=false
  Object.assign(globalThis,{window,document:window.document,fetch:async(url,options)=>{
    const body=JSON.parse(options.body);sent.push(body)
    if(body.discard)return Response.json({})
    if(fail||body.path?.endsWith('folder'))return Response.json({},{status:400})
    return Response.json({id:'id'+ ++n,name:body.name||body.path.split('/').at(-1),size:4},{status:201})
  }})
  const {mountAttachments,attachmentIds,addFiles,pathsIn}=await import('./public/attach.js')
  const el=q=>window.document.querySelector(q),names=()=>[...window.document.querySelectorAll('.attach-chip b')].map(b=>b.textContent)
  assert.deepEqual(pathsIn('/a/my\\ file.txt\n"~/b c.png"'),['/a/my file.txt','~/b c.png'])
  assert.deepEqual(pathsIn('C:\\x\\y.txt'),['C:\\x\\y.txt'])
  assert.deepEqual(pathsIn('/a/b.txt 파일을 고쳐 줘'),['/a/b.txt 파일을 고쳐 줘'])
  assert.deepEqual(pathsIn('open /a/b.txt'),[])
  const local={remote:false,projectId:'p'}
  mountAttachments(local)
  el('#compose').hidden=false
  const field=el('#compose textarea'),file=(name,type='')=>new window.File(['data'],name,{type})
  const fire=(target,type,key,value)=>{const e=new window.Event(type,{bubbles:true,cancelable:true});e[key]=value;target.dispatchEvent(e);return e}
  const clip=(text,files=[],html='')=>({files,getData:type=>type==='text/html'?html:text})
  addFiles([file('a.txt')])
  assert(fire(field,'paste','clipboardData',clip('shot.png',[file('shot.png')])).defaultPrevented)
  assert(!fire(field,'paste','clipboardData',clip('cell',[file('cell.png')],'<table>')).defaultPrevented)
  assert(fire(el('#chatPage'),'drop','dataTransfer',{types:['Files'],files:[file('b.pdf')]}).defaultPrevented)
  assert(!fire(field,'paste','clipboardData',clip('/docs/c.md')).defaultPrevented)
  fire(field,'paste','clipboardData',clip('/docs/folder'))
  assert(fire(field,'paste','clipboardData',clip('x'.repeat(4001))).defaultPrevented)
  await wait(60)
  assert.deepEqual(names().sort(),['a.txt','b.pdf','c.md','shot.png','붙여넣은 텍스트.txt'].sort())
  assert.equal((await attachmentIds()).length,5)
  assert.equal(sent.find(b=>b.name==='a.txt').data,data('data'))
  el('.attach-chip button').click()
  await wait(5)
  assert.equal(names().length,4)
  assert(sent.at(-1).discard)
  fail=true
  addFiles([file('bad.txt')])
  assert.equal(await attachmentIds(),null)
  assert(el('.attach-chip.failed'))
  addFiles(Array.from({length:8},(_,i)=>file(i+'.txt')))
  assert.match(el('#attachStatus').textContent,/10개/)
  el('#compose').dispatchEvent(new window.Event('anthias:submitted'))
  assert(el('#attachTray').hidden)
  mountAttachments({remote:true,projectId:'p',grant:{}})
  assert(el('#attachFile').disabled)
  const count=sent.length
  addFiles([file('x')])
  assert.equal(sent.length,count)
})
