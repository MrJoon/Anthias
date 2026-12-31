import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import {tmpdir} from 'node:os'
import {basename,join,resolve} from 'node:path'
import {Readable} from 'node:stream'
import {pathToFileURL} from 'node:url'
import {JSDOM} from 'jsdom'
import {git} from '../server/projects/workspace.js'
import {createSessionMemory} from '../server/memory/session-memory.js'
import {moveToTrash,previewFolder,removableFolder,WINDOWS_SCRIPT} from '../server/projects/remove-folder.js'

const identity=['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false']
const commit=root=>git(root,[...identity,'commit','--allow-empty','-qm','fixture'])
function temporary(t){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-remove-')))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:5}))
  return home
}
function repository(path){
  fs.mkdirSync(path,{recursive:true})
  git(path,['init','-q','-b','main'])
  commit(path)
  return path
}

test('휴지통으로 옮길 수 있는 폴더는 Anthias가 만든 프로젝트의 실제 폴더뿐이다',t=>{
  const home=temporary(t),root=join(home,'made')
  fs.mkdirSync(join(root,'inner'),{recursive:true})
  const item={id:'a',root,origin:'created'}
  const check=(target=item,options={})=>removableFolder(target,{items:[target],home,...options})
  assert.equal(check(),root)
  assert.equal(check({...item,origin:'cloned'}),root)
  for(const origin of [undefined,'registered',true])assert.throws(()=>check({...item,origin}))
  for(const path of [home,join(home,'..'),'/','made',undefined,join(home,'missing')])assert.throws(()=>check({...item,root:path}),String(path))
  fs.writeFileSync(join(home,'file'),'')
  assert.throws(()=>check({...item,root:join(home,'file')}))

  // A link, or a folder that is now reached through one.
  fs.symlinkSync(root,join(home,'link'))
  assert.throws(()=>check({...item,root:join(home,'link')}))
  assert.throws(()=>check({...item,root:join(home,'link','inner')}))

  // Other projects, the server's own folders and a link that leads into this one.
  const inner={id:'b',root:join(root,'inner')}
  assert.throws(()=>check(item,{items:[item,inner]}))
  assert.throws(()=>check(item,{detached:[inner]}))
  assert.throws(()=>check(item,{items:[item,{id:'b',root:join(home,'link','inner')}]}))
  assert.equal(check(item,{detached:[{id:'old',root},{id:'gone',root:join(root,'gone')}]}),root)
  assert.equal(check(item,{items:[item,{id:'c',root:home},{id:'d',root:join(home,'made-too')}]}),root)
  assert.throws(()=>check(item,{keep:[join(root,'inner')]}))
  for(const platform of ['darwin','win32'])assert.throws(()=>check(item,{platform,items:[item,{id:'b',root:join(home,'MADE','x')}]}))

  const data=join(home,'.anthias'),inData={...item,root:join(data,'projects','app')}
  fs.mkdirSync(inData.root,{recursive:true})
  assert.throws(()=>check({...item,root:data}))
  assert.throws(()=>check(inData))
  assert.equal(check(inData,{items:[inData,{id:'c',root:home,creation:{root:join(data,'projects')}}]}),inData.root)
})

test('미리보기가 커밋하지 않은 변경, 원격에 없는 커밋과 크기를 센다',async t=>{
  const home=temporary(t),root=repository(join(home,'app'))
  assert.deepEqual([(await previewFolder(root)).dirty,(await previewFolder(root)).unpushed],[0,'no remote'])
  git(home,['init','-q','--bare','remote.git'])
  git(root,['remote','add','origin',join(home,'remote.git')])
  assert.equal((await previewFolder(root)).unpushed,1)
  git(root,['push','-q','origin','main'])
  git(root,['fetch','-q'])
  assert.equal((await previewFolder(root)).unpushed,0)
  // Work on another branch counts too.
  git(root,['switch','-qc','side'])
  commit(root)
  commit(root)
  git(root,['switch','-q','main'])
  const before=(await previewFolder(root)).size
  fs.writeFileSync(join(root,'one.bin'),Buffer.alloc(5000))
  fs.writeFileSync(join(root,'two.txt'),'x')
  fs.symlinkSync(home,join(root,'up'))
  const seen=await previewFolder(root)
  assert.deepEqual([seen.dirty,seen.unpushed,seen.sizeLimited],[3,2,undefined])
  assert(seen.size>=before+5001&&seen.size<before+6000)
  assert.equal((await previewFolder(root,{maxEntries:2})).sizeLimited,true)
})

test('휴지통 이동은 이름을 겹치지 않게 하고 실패하면 폴더를 그대로 둔다',async t=>{
  const home=temporary(t),make=()=>{
    const path=join(home,'내 앱 %')
    fs.mkdirSync(path)
    fs.writeFileSync(join(path,'keep.txt'),'keep')
    return path
  }
  const kept=path=>fs.readFileSync(join(path,'keep.txt'),'utf8')==='keep'
  for(const name of ['내 앱 %','내 앱 % 2']){
    const path=make()
    await moveToTrash(path,{platform:'darwin',home})
    assert(!fs.existsSync(path)&&kept(join(home,'.Trash',name)))
  }

  const data=join(home,'xdg'),now=new Date(2026,11,29,9,5,7)
  for(const name of ['내 앱 %','내 앱 % 2']){
    const path=make()
    await moveToTrash(path,{platform:'linux',home,env:{XDG_DATA_HOME:data},now})
    assert(!fs.existsSync(path)&&kept(join(data,'Trash','files',name)))
    assert.equal(fs.readFileSync(join(data,'Trash','info',name+'.trashinfo'),'utf8'),
      `[Trash Info]\nPath=${path.split('/').map(encodeURIComponent).join('/')}\nDeletionDate=2026-12-29T09:05:07\n`)
  }

  const path=make(),calls=[]
  await assert.rejects(moveToTrash(path,{platform:'win32',env:{A:'1'},run:async(...call)=>{calls.push(call)}}))
  await assert.rejects(moveToTrash(path,{platform:'win32',env:{},run:async()=>{throw Error('bin')}}))
  assert(kept(path))
  const [[command,args,options]]=calls
  assert.deepEqual([command,args.at(-1),options.windowsHide,options.env],['powershell.exe',WINDOWS_SCRIPT,true,{A:'1',ANTHIAS_TRASH_PATH:path}])
  assert(!args.join(' ').includes(path)&&WINDOWS_SCRIPT.includes("'SendToRecycleBin'"))

  const late=join(home,'late')
  fs.mkdirSync(late)
  await moveToTrash(late,{platform:'win32',env:{},run:async()=>{fs.renameSync(late,join(home,'bin'));throw Error('timeout')}})

  // A move that fails, as between two disks.
  const rename=t.mock.method(fs,'renameSync',()=>{throw Object.assign(Error('EXDEV'),{code:'EXDEV'})})
  await assert.rejects(moveToTrash(path,{platform:'darwin',home}))
  await assert.rejects(moveToTrash(path,{platform:'linux',home,env:{XDG_DATA_HOME:data}}))
  rename.mock.restore()
  assert(kept(path))
  assert.equal(fs.readdirSync(join(data,'Trash','info')).length,2)
})

test('서버가 만든 프로젝트를 표시하고, 제거와 폴더 이동을 조건에 맞을 때만 한다',{timeout:30000},async t=>{
  const home=temporary(t),cwd=process.cwd()
  const names=['HOME','USERPROFILE','PATH','ANTHIAS_LOCAL_AUTH','ANTHIAS_CLI_CHECK','XDG_DATA_HOME'],env=names.map(name=>[name,process.env[name]])
  t.after(()=>{
    process.chdir(cwd)
    for(const [name,value] of env)if(value===undefined)delete process.env[name];else process.env[name]=value
  })
  const first=repository(join(home,'first')),mine=repository(join(home,'mine'))
  const base=join(home,'.anthias',Buffer.from(first).toString('base64url'))
  fs.mkdirSync(base,{recursive:true})
  const job=(id,projectId,status='완료')=>({id,projectId,session:'기본',prompt:id,mode:'Codex',status,date:1,steps:[]})
  fs.writeFileSync(join(base,'projects.json'),JSON.stringify({selected:'default',items:[
    {id:'default',name:'First',root:first},{id:'mine',name:'Mine',root:mine}
  ]}))
  fs.writeFileSync(join(home,'gh'),`#!/bin/sh\ngit clone -q "${mine}" "$4"\n`,{mode:0o700})
  process.chdir(first)
  Object.assign(process.env,{HOME:home,USERPROFILE:home,PATH:home+':/usr/bin:/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off'})
  delete process.env.XDG_DATA_HOME
  const handlers=[]
  const listener=t.mock.method(http,'createServer',handle=>{
    handlers.push(handle)
    return {once(){return this},listen(port,host,ready){ready()}}
  })
  await import(pathToFileURL(resolve(cwd,'server.js')))
  listener.mock.restore()
  const {state:live}=await import('../server/state.js')

  const local='http://127.0.0.1:4317',external='https://anthias.example'
  async function request(path,{body,view,origin=local,secret}={}){
    const {host,pathname}=new URL(origin+path)
    const req=Object.assign(Readable.from(body?[JSON.stringify(body)]:[]),{url:pathname,method:body?'POST':'GET',headers:{
      host,origin,'content-type':'application/json',...(view?{'x-anthias-view':view}:{}),'x-anthias-project':view||'default',...(secret?{authorization:'Bearer '+secret}:{})
    }})
    let status=200
    return new Promise((finish,reject)=>{
      const res={setHeader(){},writeHead(code){status=code},end(text){finish({status,data:JSON.parse(text||'{}')})}}
      Promise.resolve(handlers[Number(origin===external)](req,res)).catch(reject)
    })
  }
  const manage=async(action,values={},status=200,options={})=>{
    const answer=await request('/manage',{...options,body:{projectId:options.view||'default',action,...values}})
    assert.equal(answer.status,status,action+' '+JSON.stringify(answer.data))
    return answer.data
  }
  const projects=async()=>(await request('/state')).data.projects
  const saved=()=>JSON.parse(fs.readFileSync(join(base,'projects.json'),'utf8'))
  const trashFolder=process.platform==='darwin'?join(home,'.Trash'):join(home,'.local','share','Trash','files')

  const parent=join(home,'work')
  fs.mkdirSync(parent)
  const {id:made}=await manage('create',{name:'새 앱',parent})
  const {id:cloned}=await manage('clone',{path:join(parent,'copy'),slug:'sample/repo'})
  assert.equal((await request('/project',{body:{action:'register',path:repository(join(home,'other'))}})).status,200)
  const origins=async()=>Object.fromEntries((await projects()).map(({name,origin})=>[name,origin]))
  assert.deepEqual(await origins(),{First:undefined,Mine:undefined,other:undefined,'새 앱':'created',copy:'cloned'})

  // Off the list and back again, the folder, the mark and the id stay.
  await manage('rename',{id:made,name:'My app'})
  await manage('favorite',{id:made})
  await manage('remove',{id:made})
  assert(fs.existsSync(join(parent,'새 앱')))
  assert(!(await projects()).some(({id})=>id===made))
  await request('/project',{body:{action:'register',path:join(parent,'새 앱')}})
  const back=(await projects()).find(({id})=>id===made)
  assert.deepEqual([back.name,back.origin,back.favorite],['My app','created',true])
  await manage('remove',{id:'default'},409)

  const seen=await manage('deletePreview',{id:made})
  assert.deepEqual([seen.dirty,seen.unpushed,seen.size>0],[0,'no remote',true])
  const stays=()=>assert(fs.existsSync(join(parent,'새 앱','.git'))&&saved().items.some(({id})=>id===made))
  for(const action of ['deletePreview','deleteFolder'])await manage(action,{id:'mine',confirm:'Mine'},403)
  assert(fs.existsSync(mine))
  for(const confirm of [undefined,'','my app','My app ','새 앱'])await manage('deleteFolder',{id:made,confirm},400)
  await manage('deleteFolder',{id:made,confirm:'My app',records:'yes'},400)
  await manage('deleteFolder',{id:made,confirm:'My app'},409,{view:made})
  live.jobs.push(job('waiting',made,'대기열'))
  for(const action of ['remove','deletePreview','deleteFolder'])await manage(action,{id:made,confirm:'My app'},409)
  live.jobs.pop()
  // An owner's phone may take a project off the list, but not touch its folder.
  const {secret}=(await request('/devices',{body:{action:'issue',role:'owner',name:'Phone',days:1,pin:'test-pin-1',projectId:'default'}})).data
  for(const action of ['deletePreview','deleteFolder'])await manage(action,{id:made,confirm:'My app'},403,{origin:external,secret,view:'default'})
  stays()

  // The Trash does not take it: nothing changes.
  const {renameSync}=fs
  const rename=t.mock.method(fs,'renameSync',(from,to)=>{
    if(from===join(parent,'새 앱'))throw Object.assign(Error('EXDEV'),{code:'EXDEV'})
    return renameSync(from,to)
  })
  const quiet=t.mock.method(console,'error',()=>{})
  const order=(await projects()).map(({id})=>id)
  assert.deepEqual(await manage('deleteFolder',{id:made,confirm:'My app',records:true},422),{error:'trash'})
  rename.mock.restore()
  quiet.mock.restore()
  stays()
  assert.deepEqual((await projects()).map(({id})=>id),order)
  assert.equal((await origins())['My app'],'created')

  // Without the box ticked the records stay. With it, only those of this project go.
  const remember=projectId=>live.sessionMemory.recordTurn({projectId,session:'기본',prompt:'질문',reply:'답변'})
  for(const id of ['mine',made,cloned]){live.jobs.push(job('job-'+id,id));remember(id)}
  live.save()
  const jobs=()=>JSON.parse(fs.readFileSync(join(base,'jobs.json'),'utf8')).map(({id})=>id).sort()
  assert.deepEqual(await manage('deleteFolder',{id:made,confirm:'My app'}),{trashed:true,incomplete:false})
  assert(!fs.existsSync(join(parent,'새 앱'))&&fs.existsSync(join(trashFolder,'새 앱','.git')))
  assert.deepEqual(jobs(),['job-'+cloned,'job-'+made,'job-mine'].sort())
  assert(live.sessionMemory.exists(made,'기본'))
  const aside=saved().detached.find(({id})=>id===made)
  assert(aside&&!('origin' in aside))

  const unlinked=t.mock.method(live.linkedChats,'remove')
  assert.deepEqual(await manage('deleteFolder',{id:cloned,confirm:'copy',records:true}),{trashed:true,incomplete:false})
  assert(fs.existsSync(join(trashFolder,basename('copy'))))
  assert.deepEqual(jobs(),['job-'+made,'job-mine'].sort())
  assert.deepEqual([live.sessionMemory.exists(cloned,'기본'),live.sessionMemory.exists('mine','기본')],[false,true])
  assert.deepEqual(unlinked.mock.calls.map(call=>call.arguments),[[cloned,'claude'],[cloned,'codex']])
  assert.deepEqual((await projects()).map(({name})=>name),['First','Mine','other'])
})

test('세션 기억을 프로젝트 단위로 지운다',t=>{
  const path=join(temporary(t),'memory.json'),memory=createSessionMemory(path)
  for(const projectId of ['a','b'])for(const remote of [false,true])memory.recordTurn({projectId,session:'기본',remote,prompt:'질문',reply:'답변'})
  assert.equal(memory.clearProject('a'),2)
  const again=createSessionMemory(path)
  assert.deepEqual([again.exists('a','기본'),again.exists('b','기본')],[false,true])
})

test('제거 창은 등록한 폴더와 Anthias가 만든 폴더를 다르게 다룬다',async t=>{
  const {window}=new JSDOM(fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),{url:'http://127.0.0.1:4317/'})
  const sent=[],alerts=[]
  let respond=()=>Response.json({})
  const bindings={window,document:window.document,Option:window.Option,localStorage:window.localStorage,sessionStorage:window.sessionStorage,
    fetch:async(url,init)=>{const body=JSON.parse(init.body);sent.push(body);return respond(body)}}
  const old=Object.keys(bindings).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])
  for(const [key,value] of Object.entries(bindings))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  t.after(()=>{
    for(const [key,descriptor] of old)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key]
    window.close()
  })
  window.alert=text=>alerts.push(text)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'))}
  const {mountManagement}=await import('../public/manage.js')
  const {translate}=await import('../public/language.js')
  const mount=more=>mountManagement({projectId:'a',project:'앱',defaultProjectId:'d',providers:[],projects:[
    {id:'a',name:'앱',origin:'created'},{id:'b',name:'등록',root:'/x/b'},{id:'c',name:'만든 앱',root:'/x/c',origin:'created'},{id:'d',name:'기본',root:'/x/d'}
  ],...more},()=>({}),async()=>{})
  const settle=()=>new Promise(resolve=>setTimeout(resolve,5))
  const card=id=>document.querySelector(`.project-card[data-project-id=${id}] .project-remove-btn`)
  const box=()=>document.querySelector('dialog.manage-box')
  const press=(name,root=box())=>[...root.querySelectorAll('button')].find(b=>b.textContent===name)
  mount()
  assert.equal(document.querySelector('.project-current-card .project-remove-btn'),null)
  assert.deepEqual([card('b').disabled,card('c').disabled,card('d').disabled],[false,false,true])

  await card('b').onclick()
  assert.match(box().textContent,/폴더와 대화 기록, Orca·Cursor 원본은 그대로 남고/)
  assert.deepEqual([box().querySelector('.project-trash'),sent.length],[null,0])
  await press('취소').onclick()
  assert.deepEqual([box(),sent.length],[null,0])
  await card('b').onclick()
  await press('제거').onclick()
  assert.deepEqual([box(),sent.pop()],[null,{action:'remove',projectId:'a',id:'b'}])

  respond=body=>Response.json(body.action==='deletePreview'?{dirty:2,unpushed:3,size:1572864}:{trashed:true,incomplete:true})
  await card('c').onclick()
  const go=press('폴더를 휴지통으로 옮기기'),[records,name]=box().querySelectorAll('.project-trash input')
  const type=value=>{name.value=value;name.oninput();return go.disabled}
  // Not before what would be lost is on the screen.
  assert.equal(type('만든 앱'),true)
  await settle()
  assert.equal(go.disabled,false)
  assert.match(box().textContent,/커밋하지 않은 변경 2개가 있습니다\.원격 저장소에 없는 커밋 3개가 있습니다\.폴더 크기 1\.5MB/)
  assert.deepEqual(['','만든','만든 앱 ','만든 앱'].map(type),[true,true,true,false])
  assert.equal(records.checked,false)
  records.checked=true
  await go.onclick()
  assert.deepEqual(sent.at(-1),{action:'deleteFolder',projectId:'a',id:'c',confirm:'만든 앱',records:true})
  assert.equal(box(),null)
  assert.match(alerts.pop(),/모두 정리하지 못했습니다/)

  // Refused by the Trash: the window stays and says so.
  respond=body=>body.action==='deletePreview'?Response.json({dirty:0,unpushed:'no remote',size:0}):Response.json({error:'trash'},{status:422})
  await card('c').onclick()
  await settle()
  assert.match(box().textContent,/원격 저장소가 없어/)
  const again=box().querySelectorAll('.project-trash input')[1]
  again.value='만든 앱'
  again.oninput()
  await press('폴더를 휴지통으로 옮기기').onclick()
  assert.match(alerts.pop(),/그대로 있습니다/)
  assert.deepEqual([Boolean(box()),again.disabled],[true,false])
  box().close()

  // Without a preview the folder cannot go, but the project can still leave the list.
  respond=()=>Response.json({},{status:400})
  await card('c').onclick()
  await settle()
  const blind=box().querySelectorAll('.project-trash input')[1]
  blind.value='만든 앱'
  blind.oninput()
  assert.deepEqual([press('폴더를 휴지통으로 옮기기').disabled,press('제거').disabled],[true,false])
  box().close()

  const listed=[...document.querySelectorAll('#projectAdvancedBody button')].filter(b=>b.textContent==='등록 해제')
  assert.equal(listed.length,2)
  await listed[0].onclick()
  assert(box().dataset.removeProject)
  box().close()
  mount({device:{id:'d',role:'owner'}})
  await card('c').onclick()
  assert.equal(box().querySelector('.project-trash'),null)
  box().close()

  document.documentElement.lang='en'
  assert.equal(translate('커밋하지 않은 변경 1개가 있습니다.'),'There is 1 uncommitted change.')
  assert.equal(translate('원격 저장소에 없는 커밋 3개가 있습니다.'),'There are 3 commits that are not on any remote.')
  assert.equal(translate('폴더 크기 1.5MB 이상'),'Folder size: at least 1.5 MB')
})
