import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {designTools} from '../server/design/design.js'
import {designBoard,designOptions} from '../server/design/design-board.js'
import {tokens,staticMarkup,previewDocument} from '../server/design/design-render.js'
import {suggest,pixelDiff} from '../public/design-flow.js'
import {needsPin} from '../server/remote/devices.js'

test('Stitch alternatives survive reload, are project scoped, can be revised and do not accept stale screens',async t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'board-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'board.json')
  let id=0,revision=1
  const calls=[]
  const tools=designTools(async(name,args)=>{
    calls.push(args)
    if(args[0]==='--version')return '0.14.1'
    if(args[0]==='status')return '{"authenticated":true}'
    if(args[1]==='projects')return '{}'
    if(args[1]==='project')return JSON.stringify({data:{id:String(++id)}})
    if(args[1]==='message')return '{"success":true}'
    if(args[1]==='files')return JSON.stringify({data:{items:[{path:'screens/../bad.html'},{path:'screens/ui/main.html',etag:revision}]}})
    assert.equal(args[2],'screens/ui/main.html')
    return '<main>Usage '+revision+'</main>'
  })
  await tools.check('stitch',true)
  const open=()=>designBoard(path,tools,async()=> 'data:image/png;base64,AA==')
  const act=(action,body={})=>open().update('p','stitch',{action,device:'MOBILE',brief:'dashboard',...body})
  const rows=await act('generate',{count:3})
  assert.equal(rows.length,3)
  assert.equal(new Set(rows.map(r=>r.url)).size,3)
  const first=rows[0].id
  assert.throws(()=>open().reference('p','stitch',first))
  const ready=await act('refresh',{id:first})
  assert(!ready[0].pending&&!ready[0].reference&&ready[0].image)
  assert.match(open().reference('p','stitch',first),/Usage 1/)
  assert.throws(()=>open().reference('q','stitch',first))
  assert.throws(()=>open().reference('p','claude',first))
  const next=(await act('generate',{id:first,brief:'compact'}))[0]
  assert.equal(next.url,rows[0].url)
  assert.equal(id,3)
  assert.throws(()=>open().reference('p','stitch',first))
  assert((await act('refresh',{id:next.id}))[0].pending)
  revision++
  assert(!(await act('refresh',{id:next.id}))[0].pending)
  assert.match(open().reference('p','stitch',next.id),/Usage 2/)
  await act('clear')
  assert.deepEqual(open().list('p','stitch'),[])
  await assert.rejects(act('generate',{count:4}))
  assert.equal(id,3)
})
test('static preview strips active content, external resources and nonliteral theme values',async()=>{
  const html=staticMarkup('<script>steal()</script><meta http-equiv="refresh"><link href="http://bad"><form><iframe srcdoc="x"></iframe><img src="http://bad"><div class="flex" style="width:70%;background:url(http://bad)" onclick="x">safe</div></form>')
  assert.doesNotMatch(html,/steal|refresh|src|http|iframe|onclick|url\(/)
  assert.match(html,/safe/)
  const theme=tokens("colors: {\n 'primary': '#7766ff',\n 'untrusted': 'url(any)'\n      },")
  assert.deepEqual(theme.colors,{primary:'#7766ff'})
  const page=await previewDocument(html,theme)
  assert.match(page,/default-src 'none'/)
  assert.match(page,/display: flex/)
})
test('design actions respect defaults, small requests, permissions and scaled image comparison',()=>{
  assert(!designOptions().remote&&!designOptions().start)
  assert.throws(()=>designOptions({count:0}))
  assert(!suggest('first','버튼 문구만 수정'))
  assert(!suggest('manual','dashboard'))
  assert(suggest('suggest','모바일 대시보드 개선'))
  assert(!suggest('off','layout'))
  assert.equal(pixelDiff([0,0,0,255,1,2,3,255],[1,1,1,255,2,200,3,255]),50)
  for(const action of ['save','clear','generate'])assert(needsPin('/design',{action}))
})
test('generating designs preserves existing project board rows across tools',async t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'board-keep-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'board.json')
  let id=0
  const prompts=[]
  const tools=designTools(async(name,args)=>{
    if(args[0]==='--version')return name==='claude'?'2.1.265':'0.14.1'
    if(name==='claude'){
      if(args[0]==='auth')return '{"loggedIn":true,"authMethod":"claude.ai"}'
      if(args.includes('Return exactly OK. No tools.'))return '{"type":"system","subtype":"init","slash_commands":[]}\n{"type":"result","subtype":"success","is_error":false,"result":"OK"}'
      prompts.push(args.at(-1))
      return JSON.stringify({result:'<main class="p-4" onclick="x">Usage<script>steal()</script></main>'})
    }
    if(args[0]==='status')return '{"authenticated":true}'
    if(args[1]==='projects')return '{}'
    if(args[1]==='project')return JSON.stringify({data:{id:String(++id)}})
    if(args[1]==='message')return '{"success":true}'
    return '{}'
  })
  await tools.check('stitch',true)
  await tools.check('claude',true)
  const board=designBoard(path,tools,async()=> 'data:image/png;base64,AA==')
  const first=await board.update('p','stitch',{action:'generate',device:'MOBILE',brief:'one',count:1})
  const second=await board.update('p','claude',{action:'generate',device:'MOBILE',brief:'two',count:1})
  assert.equal(first.length,1)
  assert.equal(second.length,1)
  assert.equal(board.list('p','stitch').length,1)
  assert.equal(board.list('p','claude').length,1)
  assert(second[0].image&&second[0].ready&&!second[0].pending&&!second[0].reference)
  assert.match(board.reference('p','claude',second[0].id),/Usage/)
  assert.doesNotMatch(board.reference('p','claude',second[0].id),/steal|onclick/)
  await board.update('p','claude',{action:'generate',id:second[0].id,device:'MOBILE',brief:'compact'})
  assert.match(prompts.at(-1),/Revise[\s\S]*Usage[\s\S]*Changes: compact/)
  const broken=designBoard(path,tools,async()=>{throw Error()})
  const row=(await broken.update('p','claude',{action:'generate',device:'MOBILE',brief:'three',count:1}))[0]
  assert(!row.image&&row.ready)
})
