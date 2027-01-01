import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {browserPaths,findBrowser} from '../server/projects/delivery.js'
import {baseCopy,git,removeBaseCopies} from '../server/projects/workspace.js'
import {createScreens,isScreenChange,pagesOf,readPages,shootPages} from '../server/projects/screens.js'

// No browser and no dev server start here: both are replaced.
function folder(t){
  const dir=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-screens-')))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}))
  return dir
}

test('화면 파일이 바뀐 것만 화면 변경이고 테스트와 node_modules는 뺀다',()=>{
  for(const file of ['index.html','styles/site.css','a.SCSS','theme.less','x/App.vue','x/Card.svelte','src/main.js','public/app.js','app/page.tsx','web/components/Card.jsx','packages/ui/index.ts','Views/Home.ts','client\\start.js'])
    assert.equal(isScreenChange([file]),true,file)
  for(const file of ['server/app.js','main.js','README.md','docs/guide.md','lib/tool.ts','package.json','src/data.json','src/app.test.js','src/Card.spec.tsx','test/page.html','src/__tests__/Card.jsx','node_modules/x/style.css','src/style.css.map'])
    assert.equal(isScreenChange([file]),false,file)
  assert.equal(isScreenChange(['server/app.js','public/style.css']),true)
  for(const none of [[],undefined])assert.equal(isScreenChange(none),false)
})

test('확인할 주소는 /로 시작하는 3개까지이고 다른 서버로 나가는 것은 받지 않는다',()=>{
  assert.deepEqual(readPages(['/','/login?next=1','/']),['/','/login?next=1'])
  assert.deepEqual(readPages([]),[])
  for(const bad of [['login'],['//evil.example'],['/\\evil.example'],['/a b'],['/\n'],['http://x/'],[1],['/1','/2','/3','/4'],['/'+'a'.repeat(200)],'/',null])
    assert.equal(readPages(bad),null,JSON.stringify(bad))
  assert.deepEqual(pagesOf({},'p'),['/'])
  assert.deepEqual(pagesOf({screenPages:{p:['/a'],q:'x'}},'p'),['/a'])
  for(const id of ['q','toString'])assert.deepEqual(pagesOf({screenPages:{q:'x'}},id),['/'])
})

test('브라우저는 Chrome, Chromium, Edge 순서로 찾고 환경 변수로 바꾸거나 끈다',()=>{
  const names=where=>browserPaths({home:'/h',...where})
  const order=(paths,...words)=>{const at=words.map(word=>paths.findIndex(path=>path.includes(word)));assert.ok(at.every((n,i)=>n>=0&&(!i||n>at[i-1])),JSON.stringify(paths))}
  order(names({platform:'darwin'}),'Google Chrome.app','Chromium.app','Microsoft Edge.app')
  order(names({platform:'win32',env:{LOCALAPPDATA:'C:\\L'}}),'Google\\Chrome','C:\\L\\Google\\Chrome','Chromium\\','Microsoft\\Edge')
  order(names({platform:'linux',env:{PATH:'/opt/bin:relative'}}),'/opt/bin/google-chrome','/usr/bin/chromium','/usr/bin/microsoft-edge')
  assert.ok(!names({platform:'linux',env:{PATH:'relative'}}).some(path=>path.startsWith('relative')))
  const edge='/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  assert.equal(findBrowser({platform:'darwin',env:{},exists:path=>path===edge}),edge)
  assert.equal(findBrowser({platform:'darwin',env:{},exists:()=>false}),null)
  assert.equal(findBrowser({env:{ANTHIAS_BROWSER:'off'},exists:()=>true}),null)
  assert.equal(findBrowser({env:{ANTHIAS_BROWSER:'/my/browser'},exists:()=>true}),'/my/browser')
  assert.equal(findBrowser({env:{ANTHIAS_BROWSER:'/gone'},exists:path=>path!=='/gone'}),null)
})

// A dev server and a browser that only write down what was asked of them.
function fakes({running=false,url='http://127.0.0.1:5999/',start,shot=()=>Buffer.from('jpeg'),leaves}={}){
  const log=[]
  let on=running,at='',closed=0
  const dev=async(root,{action})=>{
    log.push(action)
    if(action==='preview.start'){if(start)await start();on=true}
    if(action==='preview.stop')on=false
    return {running:on,url:on?url:null}
  }
  const open=async({exec,origin,args})=>{
    log.push('open '+exec+' '+origin)
    return {size:async(...size)=>{log.push('size '+size.join())},go:async to=>{at=to;log.push('go '+to)},address:async()=>leaves?'http://elsewhere.example/':at,
      call:async(method,params)=>({data:shot(params).toString('base64')}),close:async()=>{closed++}}
  }
  return {log,deps:{dev,open},state:()=>({on,closed})}
}

test('찍기: 두 크기로 모든 주소를 JPEG로 남기고 직접 켠 개발 서버와 브라우저를 끈다',async t=>{
  const out=folder(t),fake=fakes()
  const shots=await shootPages({root:'/r',paths:['/','/login'],exec:'chrome',out,prefix:'before',deps:fake.deps})
  assert.deepEqual(shots.map(s=>[s.path,s.device,s.file]),[['/','desktop','before-desktop-0.jpg'],['/login','desktop','before-desktop-1.jpg'],['/','mobile','before-mobile-0.jpg'],['/login','mobile','before-mobile-1.jpg']])
  assert.deepEqual(fs.readdirSync(out).sort(),shots.map(s=>s.file).sort())
  assert.ok(fake.log.includes('size 1280,800,false')&&fake.log.includes('size 390,844,true'))
  assert.ok(fake.log.includes('go http://127.0.0.1:5999/login'))
  assert.deepEqual(fake.state(),{on:false,closed:1})
})

test('찍기: 켜져 있던 개발 서버는 그대로 쓰고 끄지 않는다',async t=>{
  const fake=fakes({running:true})
  assert.equal((await shootPages({root:'/r',exec:'chrome',out:folder(t),deps:fake.deps})).length,2)
  assert.ok(!fake.log.includes('preview.start')&&!fake.log.includes('preview.stop'))
  assert.deepEqual(fake.state(),{on:true,closed:1})
})

test('찍기: 이유를 정해진 말로만 남기고 개발 서버의 출력은 남기지 않는다',async t=>{
  const shoot=(options,more)=>shootPages({root:'/r',exec:'chrome',out:folder(t),deps:fakes(options).deps,...more})
  const failing=code=>({start:()=>{throw Object.assign(Error('SECRET'),{code,details:'SECRET'})}})
  assert.deepEqual(await shoot({},{exec:null}),{skipped:'브라우저 없음'})
  assert.deepEqual(await shoot(failing('MISSING_DEV_SCRIPT')),{skipped:'package.json에 dev 스크립트가 없음'})
  assert.deepEqual(await shoot(failing('PREVIEW_START_FAILED')),{skipped:'개발 서버를 시작하지 못함'})
  assert.deepEqual(await shoot(failing('ODD')),{skipped:'화면을 찍지 못함'})
  for(const url of ['http://192.168.0.2:3000/','https://127.0.0.1:3000/','http://127.0.0.1:4317/'])
    assert.deepEqual(await shootPages({root:'/r',exec:'chrome',out:folder(t),deps:{...fakes({url}).deps,ports:[4317]}}),{skipped:'화면을 열지 못함'},url)
  // A page that sends the browser to another site is not kept.
  assert.deepEqual(await shoot({leaves:true}),{skipped:'화면을 열지 못함'})
})

test('찍기: 멈춘 개발 서버도 제한 시간이 지나면 포기하고 정리한다',async t=>{
  let release
  const fake=fakes({start:()=>new Promise((_,reject)=>{release=reject})})
  const {dev}=fake.deps
  // Stopping the preview ends a start that hangs, like the real one.
  fake.deps.dev=async(root,body)=>{if(body.action==='preview.stop')release(Error('stopped'));return dev(root,body)}
  assert.deepEqual(await shootPages({root:'/r',exec:'chrome',out:folder(t),totalMs:30,deps:fake.deps}),{skipped:'제한 시간을 넘김'})
  assert.equal(fake.state().on,false)
})

test('찍기: 자리를 넘는 그림은 품질을 낮추고 그래도 크면 뺀다',async t=>{
  const shrink=fakes({shot:({quality})=>Buffer.alloc(quality>50?90:40)}),out=folder(t)
  assert.equal((await shootPages({root:'/r',exec:'chrome',out,maxBytes:85,deps:shrink.deps})).length,2)
  assert.deepEqual(fs.readdirSync(out).map(name=>fs.statSync(join(out,name)).size),[40,40])
  assert.deepEqual(await shootPages({root:'/r',exec:'chrome',out:folder(t),maxBytes:10,deps:shrink.deps}),{skipped:'화면을 열지 못함'})
})

// The keeper of the pictures, with a fake shooter.
function keeper(t,{settings={},shoot,...options}={}){
  const base=folder(t),dir=join(base,'work'),jobs=[],calls=[],saves=[]
  fs.mkdirSync(dir)
  fs.writeFileSync(join(dir,'package.json'),'{"scripts":{"dev":"vite"}}')
  const take=shoot||(async({out,prefix,paths})=>paths.flatMap((path,i)=>['desktop','mobile'].map(device=>{
    const file=`${prefix}-${device}-${i}.jpg`
    fs.writeFileSync(join(out,file),prefix)
    return {path,device,file}
  })))
  const screens=createScreens({base,jobs,settings,save:()=>saves.push(JSON.stringify(jobs.map(j=>j.screens))),copy:async()=>({dir:'/before',remove:async()=>calls.push('removed')}),
    shoot:options=>{calls.push(options.root);return take(options)},auto:true,...options})
  const job=change=>{const row={id:'job-'+jobs.length,projectId:'p',repair:true,status:'완료',dir,baseCommit:'base',...change};jobs.push(row);return row}
  return {base,dir,jobs,calls,saves,screens,job,stored:id=>{try{return fs.readdirSync(join(base,'screens',id)).sort()}catch{return null}}}
}

test('조건이 모두 맞을 때만 저절로 찍고, 아니면 버튼만 두며 아무것도 실행하지 않는다',async t=>{
  const k=keeper(t),done=k.job(),files=['public/app.css']
  k.screens.settle(done,files)
  // The task is not held up: the pictures come later.
  assert.equal(done.screens.state,'taking')
  assert.deepEqual(k.calls,[])
  await k.screens.idle()
  assert.deepEqual([done.screens.state,done.screens.reason,done.screens.shots],['done',undefined,[
    {path:'/',device:'desktop',before:'before-desktop-0.jpg',after:'after-desktop-0.jpg'},{path:'/',device:'mobile',before:'before-mobile-0.jpg',after:'after-mobile-0.jpg'}]])
  assert.deepEqual(k.calls,['/before','removed',k.dir])
  assert.deepEqual(k.stored(done.id),['after-desktop-0.jpg','after-mobile-0.jpg','before-desktop-0.jpg','before-mobile-0.jpg'])
  assert.match(k.saves.at(-1),/"done"/)
  for(const change of [{repair:false},{remote:true},{dir:'/nowhere'}]){
    const row=k.job(change)
    k.screens.settle(row,files)
    assert.deepEqual(row.screens,{state:'offer'},JSON.stringify(change))
  }
  // Any result counts, but a task that was cut off waits for the button.
  for(const [status,state] of [['검토 필요','taking'],['검증 실패','taking'],['검토 미완료','taking'],['중단','offer'],['시간 종료','offer']]){
    const other=keeper(t),row=other.job({status})
    other.screens.settle(row,files)
    assert.equal(row.screens.state,state,status)
    await other.screens.idle()
    assert.deepEqual([row.status,row.screens.state,other.calls.length],[status,state==='taking'?'done':'offer',state==='taking'?3:0])
  }
  for(const [change,changed] of [[{},['server/app.js']],[{},[]],[{chat:true},files]]){
    const row=k.job(change)
    k.screens.settle(row,changed)
    assert.equal(row.screens,undefined)
  }
  for(const options of [{settings:{screenCheck:false}},{auto:false}]){
    const off=keeper(t,options),row=off.job()
    off.screens.settle(row,files)
    await off.screens.idle()
    assert.deepEqual([row.screens,off.calls,off.stored(row.id)],[{state:'offer'},[],null])
  }
  assert.equal(k.calls.length,3)
})

test('버튼은 제안 상태에서만 찍고 프로젝트의 주소를 쓴다',async t=>{
  const k=keeper(t,{settings:{screenCheck:false,screenPages:{p:['/a','/b']}}}),row=k.job()
  assert.equal(k.screens.take(row),false)
  k.screens.settle(row,['a.css'])
  assert.equal(k.screens.take(row),true)
  assert.match(k.saves.at(-1),/"taking"/)
  assert.equal(k.screens.take(row),false)
  await k.screens.idle()
  assert.deepEqual(row.screens.shots.map(s=>s.path),['/a','/a','/b','/b'])
})

test('찍기가 실패해도 작업 기록은 그대로이고 이유만 남는다',async t=>{
  t.mock.method(console,'error',()=>{})
  const broken=keeper(t,{shoot:async()=>{throw Error('boom /Users/me')}}),row=broken.job()
  broken.screens.settle(row,['a.css'])
  await broken.screens.idle()
  assert.deepEqual([row.status,row.screens.state,row.screens.reason],['완료','skipped','화면을 찍지 못함'])
  assert.equal(broken.stored(row.id),null)
  const none=keeper(t,{shoot:async()=>({skipped:'브라우저 없음'})}),other=none.job()
  none.screens.settle(other,['a.css'])
  await none.screens.idle()
  assert.deepEqual([other.screens.state,other.screens.reason],['skipped','브라우저 없음'])
  // Without the earlier version, the new screen is still worth showing.
  const half=keeper(t,{copy:async()=>{throw Error('git')}}),last=half.job()
  half.screens.settle(last,['a.css'])
  await half.screens.idle()
  assert.deepEqual([last.screens.state,last.screens.reason,last.screens.shots[0].before],['done','화면을 찍지 못함',null])
  // The next one still runs after a failure.
  const again=half.job()
  half.screens.settle(again,['a.css'])
  await half.screens.idle()
  assert.equal(again.screens.state,'done')
})

test('다시 시작한 작업, 지운 작업, 서버 종료는 찍기를 멈추고 그림을 남기지 않는다',async t=>{
  let go
  const waiting=()=>new Promise(resolve=>{go=resolve})
  const shoot=async({signal})=>{await waiting();return signal.aborted?{skipped:'x'}:[{path:'/',device:'desktop',file:'after-desktop-0.jpg'}]}
  const started=async k=>{for(let i=0;i<50&&!k.calls.length;i++)await new Promise(setImmediate)}
  for(const end of [(k,row)=>k.screens.discard(row),(k,row)=>{k.jobs.splice(k.jobs.indexOf(row),1);k.screens.sweep()},k=>k.screens.stop()]){
    const k=keeper(t,{shoot}),row=k.job()
    k.screens.settle(row,['a.css'])
    await started(k)
    end(k,row)
    go()
    await k.screens.idle()
    assert.notEqual(row.screens?.state,'done')
    assert.deepEqual([k.calls,k.stored(row.id)],[['/before','removed'],null])
  }
  const k=keeper(t)
  k.screens.stop()
  const late=k.job()
  k.screens.settle(late,['a.css'])
  assert.deepEqual(late.screens,{state:'offer'})
})

test('그림은 작업 기록과 함께 지우고, 찍다가 꺼진 작업은 다시 찍을 수 있게 한다',async t=>{
  const k=keeper(t),[a,b]=[k.job(),k.job()]
  for(const row of [a,b])k.screens.settle(row,['a.css'])
  await k.screens.idle()
  k.jobs.splice(0,1)
  k.screens.sweep()
  assert.equal(k.stored(a.id),null)
  assert.equal(k.stored(b.id).length,4)
  k.screens.discard(b)
  assert.deepEqual([b.screens,k.stored(b.id)],[undefined,null])
  const cut=k.job({screens:{state:'taking',at:1}})
  fs.mkdirSync(join(k.base,'screens',cut.id+'.new'),{recursive:true})
  fs.mkdirSync(k.dir+'-before-abc')
  k.screens.recover()
  assert.deepEqual([cut.screens,k.stored(cut.id+'.new'),fs.existsSync(k.dir+'-before-abc'),fs.existsSync(k.dir)],[{state:'offer'},null,false,true])
})

test('읽기는 이 작업이 남긴 이름만 받는다',async t=>{
  const k=keeper(t),row=k.job()
  k.screens.settle(row,['a.css'])
  await k.screens.idle()
  fs.writeFileSync(join(k.base,'screens',row.id,'after-desktop-2.jpg'),'not listed')
  fs.writeFileSync(join(k.base,'secret.jpg'),'secret')
  assert.equal(String(k.screens.read(row,'before-mobile-0.jpg')),'before')
  for(const name of ['after-desktop-2.jpg','after-desktop-3.jpg','../secret.jpg','..%2fsecret.jpg','after-desktop-0.jpg/','after-tablet-0.jpg','after-desktop-0.png',''])
    assert.equal(k.screens.read(row,name),null,name)
  assert.equal(k.screens.read({...row,id:'../'+row.id},'after-desktop-0.jpg'),null)
})

test('전 화면은 작업 시작 커밋의 별도 사본에서 찍고 작업 폴더의 변경은 건드리지 않는다',async t=>{
  const dir=join(folder(t),'repo')
  fs.mkdirSync(dir)
  git(dir,['init','-q'])
  fs.writeFileSync(join(dir,'index.html'),'old')
  fs.writeFileSync(join(dir,'.gitignore'),'node_modules/\n')
  git(dir,['add','-A'])
  git(dir,['-c','user.name=T','-c','user.email=t@localhost','-c','commit.gpgsign=false','commit','-qm','base'])
  const job={dir,baseCommit:git(dir,['rev-parse','HEAD']).trim()}
  fs.writeFileSync(join(dir,'index.html'),'new')
  const copy=await baseCopy(job)
  assert.equal(fs.readFileSync(join(copy.dir,'index.html'),'utf8'),'old')
  // The dev server only starts in the top folder of a repository.
  assert.equal(fs.realpathSync(git(copy.dir,['rev-parse','--show-toplevel']).trim()),copy.dir)
  await copy.remove()
  assert.equal(fs.existsSync(copy.dir),false)
  assert.equal(git(dir,['worktree','list']).trim().split('\n').length,1)
  assert.equal(fs.readFileSync(join(dir,'index.html'),'utf8'),'new')
  const left=await baseCopy(job)
  removeBaseCopies(job)
  assert.equal(fs.existsSync(left.dir),false)
  // A repository the AI gave a command to run is refused.
  fs.appendFileSync(join(dir,'.git/config'),'[filter "x"]\n\tsmudge = touch hacked\n')
  await assert.rejects(baseCopy(job))
})
