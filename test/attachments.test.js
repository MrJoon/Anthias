import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {JSDOM} from 'jsdom'
import {attachmentPrompt,deliver,discard,imageArgs,imagePaths,readTalkAttachments,resolveAttachments,share,stage} from '../server/files/attachments.js'
import {prepare,changes} from '../server/projects/workspace.js'
import {createProject} from '../server/projects/management.js'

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
test('the long text notice leaves by itself and no notice outlives a sent message',async t=>{
  const {window}=new JSDOM(fs.readFileSync('public/index.html','utf8'),{url:'http://127.0.0.1:4317'})
  const old={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch}
  t.after(()=>{Object.assign(globalThis,old);window.close()})
  let n=0
  Object.assign(globalThis,{window,document:window.document,fetch:async(url,options)=>
    Response.json({id:'id'+ ++n,name:JSON.parse(options.body).name,size:4},{status:201})})
  const {mountAttachments,attachmentIds,addFiles}=await import('../public/attach.js?notice')
  const el=q=>window.document.querySelector(q),notice=()=>el('#attachStatus').hidden?'':el('#attachStatus').textContent
  const paste=()=>{
    const e=new window.Event('paste',{bubbles:true,cancelable:true})
    e.clipboardData={files:[],getData:type=>type==='text/html'?'':'x'.repeat(4001)}
    el('#compose textarea').dispatchEvent(e)
  }
  const submitted=attachments=>el('#compose').dispatchEvent(new window.CustomEvent('anthias:submitted',{detail:{session:el('#session').value,projectId:'p',attachments}}))
  const fill=count=>addFiles(Array.from({length:count},(_,i)=>new window.File(['data'],i+'.txt')))
  mountAttachments({remote:false,projectId:'p'})
  el('#compose').hidden=false
  for(const [lang,long] of [['ko',/긴 텍스트를 파일로 첨부/],['en',/Long text was attached/]])await t.test(lang,async t=>{
    window.document.documentElement.lang=lang
    await t.test('leaves after a few seconds and keeps the file',t=>{
      t.mock.timers.enable({apis:['setTimeout']})
      paste()
      assert.match(notice(),long)
      t.mock.timers.tick(2000)
      assert.match(notice(),long)
      t.mock.timers.tick(4000)
      assert.equal(notice(),'')
      assert(!el('#attachTray').hidden)
      // A refusal stays until the user acts on it.
      fill(10)
      assert.match(notice(),/10/)
      t.mock.timers.tick(60000)
      assert.match(notice(),/10/)
    })
    submitted()
    assert.equal(notice(),'')

    paste()
    const ids=await attachmentIds()
    assert.equal(ids.length,1)
    paste()
    submitted(ids)
    assert.match(notice(),long,'the second file is not sent yet')
    submitted(await attachmentIds())
    assert.equal(notice(),'')
    assert(el('#attachTray').hidden)

    paste()
    const sent=await attachmentIds()
    fill(10)
    assert.match(notice(),/10/)
    submitted(sent)
    assert.equal(notice(),'','a refusal goes with the message too')
  })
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
  const {mountAttachments,attachmentIds,addFiles,pathsIn}=await import('../public/attach.js')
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

const pdf=text=>data('%PDF-1.7\n\x00'+text)
// The library itself is covered by pdf-text.test.js.
const fakePdf=async bytes=>String(bytes).split('\x00')[1]
test('PDF 글은 첨부 순서대로 본문에 들어가고 글이 없거나 추출에 실패한 PDF는 파일만 넘긴다',async t=>{
  const base=temp(t),read=async(rows,options)=>readTalkAttachments(base,'p',resolveAttachments(base,'p',rows.map(([name,data])=>stage(base,'p',{name,data}).id)),[],options)
  const {texts,files}=await read([['가.pdf',pdf('PDF 글')],['나.txt',data('메모')],['스캔.pdf',pdf(' \n')],['암호.pdf',pdf('LOCKED')],['이름없음',pdf('다른 글')]],
    {extract:async(bytes,options)=>{
      assert.ok(options.timeout>0&&options.timeout<=20000)
      const text=await fakePdf(bytes)
      if(text==='LOCKED')throw Error()
      return text
    }})
  assert.deepEqual(texts,[{name:'가.pdf (본문)',text:'PDF 글'},{name:'나.txt',text:'메모'},{name:'이름없음 (본문)',text:'다른 글'}])
  assert.deepEqual(files.map(({name,extracted})=>[name,extracted]),[['가.pdf',true],['스캔.pdf',undefined],['암호.pdf',undefined],['이름없음',true]])
  // An all-ASCII PDF larger than the text limit is still a PDF, not an oversized text.
  const big=await read([['큰.pdf',data('%PDF-1.7\n'+'a'.repeat(480001))]],{extract:async()=>''})
  assert.deepEqual([big.texts,big.files.length],[[],1])
})
test('PDF 글도 120,000자 합계에 들어가고 정확히 상한까지는 받는다',async t=>{
  const base=temp(t),read=n=>{
    const ids=[stage(base,'p',{name:'a.txt',data:data('가'.repeat(60000))}).id,stage(base,'p',{name:'b.pdf',data:pdf('b'.repeat(n))}).id]
    return readTalkAttachments(base,'p',resolveAttachments(base,'p',ids),[],{extract:fakePdf})
  }
  assert.equal((await read(60000)).texts.length,2)
  const {refused}=await read(60001)
  assert.equal(refused.error,'talk_attachment')
  assert.match(refused.reason,/120,000자/)
})
test('여러 PDF는 한 번에 3개까지만 읽고 중단 신호가 오면 기다리지 않는다',async t=>{
  const base=temp(t),list=resolveAttachments(base,'p',Array.from({length:7},(_,i)=>stage(base,'p',{name:i+'.pdf',data:pdf('x')}).id))
  let running=0,peak=0,calls=0
  await readTalkAttachments(base,'p',list,[],{extract:async()=>{
    calls++;peak=Math.max(peak,++running)
    await wait(5)
    running--
    return 'x'
  }})
  assert.deepEqual([calls,peak],[7,3])
  const stop=new AbortController()
  calls=0
  const reading=readTalkAttachments(base,'p',list,[],{signal:stop.signal,extract:()=>{calls++;return new Promise(()=>{})}})
  stop.abort()
  await reading
  assert.equal(calls,3)
})
