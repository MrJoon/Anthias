import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {git,prepare,branch,combine,changes,comparison,apply,project} from './workspace.js'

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

import {workflow,over} from './workflow.js'
import {AgentHealth} from './runner.js'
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
  const {destination,publish}=await import('./workspace.js')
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
