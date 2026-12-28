import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {git,prepare,branch,combine,holdReport,lanePatch,changes,comparison,apply,project,parseDirtyStatus,dirtySummary,clearDirtyCache} from '../server/projects/workspace.js'

test('미커밋 요약은 이름 변경·복사마다 한 건을 세고 앞의 다섯 경로만 보존한다',()=>{
  assert.deepEqual(parseDirtyStatus(''),{count:0,files:[]})
  // -z의 원래 경로가 상태 코드처럼 보여도 별도 변경으로 세지 않는다.
  const raw=[' M a b.js','R  renamed.js',' M original.js','C  copy.js','?? source.js',
    ' D old.txt','?? 폴더/줄\n바꿈.txt','MM sixth.js','?? seventh.js',''].join('\0')
  assert.deepEqual(parseDirtyStatus(raw),{
    count:7,files:['a b.js','renamed.js','copy.js','old.txt','폴더/줄\n바꿈.txt']
  })
})

test('미커밋 요약은 5초 동안 git status를 한 번만 읽고 만료 시 다시 읽는다',t=>{
  const root=mkdtempSync(tmpdir()+'/anthias-dirty-')
  const ttl=process.env.ANTHIAS_DIRTY_CACHE_TTL_MS
  delete process.env.ANTHIAS_DIRTY_CACHE_TTL_MS
  t.after(()=>{
    if(ttl!==undefined)process.env.ANTHIAS_DIRTY_CACHE_TTL_MS=ttl
    clearDirtyCache(root)
    rmSync(root,{recursive:true,force:true})
  })
  let time=0,reads=0
  const summary=()=>dirtySummary(root,{now:()=>time,readStatus:()=>++reads===1?'?? new.txt\0':''})
  const first=summary()
  assert.deepEqual(first,{count:1,files:['new.txt']})
  first.files.length=0
  time=4999
  assert.deepEqual(summary(),{count:1,files:['new.txt']})
  assert.equal(reads,1)
  time=5000
  assert.deepEqual(summary(),{count:0,files:[]})
  assert.equal(reads,2)
  time=9999
  assert.deepEqual(summary(),{count:0,files:[]})
  assert.equal(reads,2)
})

for(const overlap of [true,false])test('병렬 워크트리 통합 및 원본 보호 '+overlap,t=>{
  const dir=mkdtempSync(tmpdir()+'/anthias-git-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  git(dir,['init','-q','source'])
  const root=dir+'/source'
  writeFileSync(root+'/a','original')
  git(root,['add','.'])
  git(root,['-c','commit.gpgsign=false','-c','user.name=test','-c','user.email=a@b','commit','-qm','base'])
  const job={dir:dir+'/copy',status:'완료'}
  prepare(job,project(root).root)
  job.parts=[{dir:branch(job)},{dir:branch(job)}]
  writeFileSync(job.parts[0].dir+'/a','updated')
  writeFileSync(job.parts[1].dir+(overlap?'/a':'/b'),'new')
  if(overlap){
    assert.throws(()=>combine(job))
    assert.equal(changes(job).diff,'')
    return
  }
  combine(job)
  const {hash,diff}=changes(job)
  assert.match(diff,/updated/)
  assert(!existsSync(root+'/b'))
  assert.throws(()=>apply(job,root,'wrong'))
  writeFileSync(root+'/a','local')
  assert.throws(()=>apply(job,root,hash))
  writeFileSync(root+'/a','original')
  apply(job,root,hash)
  assert.equal(readFileSync(root+'/b','utf8'),'new')
  assert.throws(()=>apply(job,root,hash))
})

const lines=(changes={})=>Array.from({length:12},(_,i)=>changes[i+1]??'line '+(i+1)).join('\n')+'\n'
function laneJob(t,count){
  const dir=mkdtempSync(tmpdir()+'/anthias-lanes-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  git(dir,['init','-q','source'])
  const root=dir+'/source'
  writeFileSync(root+'/shared.txt',lines())
  writeFileSync(root+'/old.txt','old\n')
  git(root,['add','.'])
  git(root,['-c','commit.gpgsign=false','-c','user.name=test','-c','user.email=a@b','commit','-qm','base'])
  const job={dir:dir+'/copy',status:'완료'}
  prepare(job,root)
  job.parts=Array.from({length:count},(_,index)=>({index,title:'단계 '+(index+1),dir:branch(job)}))
  return job
}
const worktrees=job=>git(job.dir,['worktree','list','--porcelain']).match(/^worktree /gm).length

test('같은 파일의 다른 위치를 고친 레인은 통합한다',t=>{
  const job=laneJob(t,3)
  const [a,b,c]=job.parts.map(p=>p.dir)
  writeFileSync(a+'/shared.txt',lines({1:'first'}))
  writeFileSync(b+'/shared.txt',lines({12:'last'}))
  writeFileSync(b+'/new.txt','same\n')
  // An identical edit in two lanes is not a conflict either.
  writeFileSync(c+'/shared.txt',lines({12:'last'}))
  writeFileSync(c+'/new.txt','same\n')
  writeFileSync(c+'/data.bin',Buffer.from([0,255,1,128]))
  rmSync(c+'/old.txt')
  combine(job)
  assert.equal(readFileSync(job.dir+'/shared.txt','utf8'),lines({1:'first',12:'last'}))
  assert.equal(readFileSync(job.dir+'/new.txt','utf8'),'same\n')
  assert.deepEqual(readFileSync(job.dir+'/data.bin'),Buffer.from([0,255,1,128]))
  assert(!existsSync(job.dir+'/old.txt'))
  assert.equal(worktrees(job),4)
})

test('실제 충돌이면 작업 폴더를 그대로 두고 파일과 해당 레인만 알린다',t=>{
  const job=laneJob(t,3)
  const [a,b,c]=job.parts.map(p=>p.dir)
  writeFileSync(a+'/shared.txt',lines({1:'first'}))
  writeFileSync(a+'/added.txt','added\n')
  writeFileSync(b+'/shared.txt',lines({12:'two'}))
  writeFileSync(c+'/shared.txt',lines({12:'three'}))
  assert.throws(()=>combine(job),error=>{
    assert.equal(error.code,'lane_conflict')
    assert.deepEqual(error.conflicts,[{file:'shared.txt',lanes:[2,3]}])
    assert.match(error.message,/shared\.txt \(레인 2 ‘단계 2’, 레인 3 ‘단계 3’\)/)
    return true
  })
  assert.equal(git(job.dir,['status','--porcelain']),'')
  assert.equal(readFileSync(job.dir+'/shared.txt','utf8'),lines())
  assert.equal(worktrees(job),4)
  const {lanes}=holdReport(job)
  assert.deepEqual(lanes.map(l=>[l.lane,l.title,l.dir,l.files]),[
    [1,'단계 1',a,['added.txt','shared.txt']],[2,'단계 2',b,['shared.txt']],[3,'단계 3',c,['shared.txt']],
  ])
  assert.match(lanePatch(job,3),/^\+three$/m)
  assert.equal(lanePatch(job,4),undefined)
})

test('한 레인이 지운 파일을 다른 레인이 고치면 충돌이다',t=>{
  const job=laneJob(t,2)
  rmSync(job.parts[0].dir+'/old.txt')
  writeFileSync(job.parts[1].dir+'/old.txt','edited\n')
  assert.throws(()=>combine(job),error=>{
    assert.deepEqual(error.conflicts,[{file:'old.txt',lanes:[1,2]}])
    return true
  })
  assert.equal(git(job.dir,['status','--porcelain']),'')
})

test('레인이 설정한 병합 드라이버는 실행하지 않는다',t=>{
  const job=laneJob(t,2)
  for(const [i,part] of job.parts.entries()){
    writeFileSync(part.dir+'/shared.txt',lines({1:'edit '+i}))
    writeFileSync(part.dir+'/.gitattributes','* merge=custom\n')
  }
  git(job.parts[0].dir,['config','merge.custom.driver','touch '+job.dir+'/ran'])
  assert.throws(()=>combine(job),/Git 설정/)
  assert(!existsSync(job.dir+'/ran'))
})

import {workflow,over} from '../server/jobs/workflow.js'
import {AgentHealth} from '../server/jobs/runner.js'
test('자동 분할 후 독립 개발을 동시에 시작하고 통합',async t=>{
  const dir=mkdtempSync(tmpdir()+'/anthias-split-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  git(dir,['init','-q','source'])
  git(dir+'/source',['-c','commit.gpgsign=false','-c','user.name=test','-c','user.email=a@b','commit','--allow-empty','-qm','base'])
  const job={dir:dir+'/copy',prompt:'병렬 개발',steps:[],mode:'Auto'}
  prepare(job,dir+'/source')
  let active=0,max=0
  const call=async(name,prompt,cwd)=>{
    if(cwd===job.dir)return {ok:true,text:'["one","two"]'}
    max=Math.max(max,++active)
    await new Promise(resolve=>setTimeout(resolve,30))
    active--
    writeFileSync(cwd+'/'+name,name)
    return {ok:true,text:'done'}
  }
  const result=await workflow(job,()=>{},['Gemini','Codex'],new AgentHealth(),new AbortController().signal,'',call)
  assert.equal(max,2)
  assert.equal(result,'완료')
  assert(existsSync(job.dir+'/Gemini')&&existsSync(job.dir+'/Codex'))
})
test('토큰과 비용 한도 도달 시 다음 호출 차단',()=>{
  const steps=[{status:'완료',usage:{input:15,output:85,usd:0.3}}]
  assert(over({steps,tokens:100}))
  assert(over({steps,usd:0.29}))
  assert(!over({steps,tokens:200,usd:1}))
})

test('검토한 변경만 현재 브랜치로 커밋하고 로컬 bare 원격에 푸시한다',async t=>{
  const {destination,publish}=await import('../server/projects/workspace.js')
  const dir=mkdtempSync(tmpdir()+'/anthias-publish-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  git(dir,['init','-q','-b','main','source'])
  git(dir,['init','--bare','-q','remote'])
  const root=dir+'/source'
  git(root,['config','user.name','Test'])
  git(root,['config','user.email','test@localhost'])
  git(root,['config','commit.gpgsign','false'])
  git(root,['commit','--allow-empty','-qm','base'])
  git(root,['remote','add','origin',dir+'/remote'])
  const job={dir:dir+'/copy',status:'완료',validation:{ok:true}}
  prepare(job,root)
  writeFileSync(job.dir+'/file','content')
  const args={target:destination(root),message:'검토 완료',hash:changes(job).hash}
  assert.throws(()=>publish(job,root,{...args,hash:'stale'}))
  assert.throws(()=>publish(job,root,{...args,target:{...args.target,branch:'other'}}))
  publish(job,root,args)
  assert.equal(git(dir+'/remote',['show','main:file']),'content')
  assert(job.pushed)
})

test('변경 비교 파일 목록은 이름 바꾼 파일과 새 파일을 모두 센다',t=>{
  const dir=mkdtempSync(tmpdir()+'/anthias-cmp-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  git(dir,['init','-q','source'])
  const root=dir+'/source'
  writeFileSync(root+'/old.txt','one\ntwo\nthree\nfour\nfive\n')
  git(root,['add','.'])
  git(root,['-c','commit.gpgsign=false','-c','user.name=test','-c','user.email=a@b','commit','-qm','base'])
  const job={dir:dir+'/copy',status:'완료'}
  prepare(job,project(root).root)
  git(job.dir,['mv','old.txt','new.txt'])
  writeFileSync(job.dir+'/new.txt','one\ntwo\nthree\nfour\nfive\nsix\n')
  writeFileSync(job.dir+'/added.txt','x\n')
  const {files}=comparison(job,root)
  assert.deepEqual(files.map(f=>f.path).sort(),['added.txt','new.txt'])
  assert.deepEqual(files.find(f=>f.path==='new.txt'),{path:'new.txt',added:1,deleted:0})
})
