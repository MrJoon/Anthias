import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createProject,environment,install,backup,storage,policy,manageThread,repositories} from '../server/projects/management.js'
import {git} from '../server/projects/workspace.js'

test('새 Git 저장소, npm 설치, 모의 gh 조회·복제, 변경된 복제본 보존',async t=>{
 const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-project-')))
 const oldHome=process.env.HOME, oldPath=process.env.PATH
 process.env.HOME=home
 process.env.PATH=home+':'+oldPath
 t.after(()=>{process.env.HOME=oldHome;process.env.PATH=oldPath;fs.rmSync(home,{recursive:true,force:true})})
 const p=await createProject(home+'/sample')
 assert.equal(git(p.root,['branch','--show-current']).trim(),'main')
 await assert.rejects(createProject(p.root))
 await assert.rejects(createProject(home+'/bad','../test'))
 fs.writeFileSync(p.root+'/package.json',JSON.stringify({name:'test',scripts:{postinstall:'touch unsafe'}}))
 await install(p.root)
 assert(environment(p.root).lock)
 assert(!fs.existsSync(p.root+'/unsafe'))
 fs.writeFileSync(home+'/gh',`#!/bin/sh
if [ "$2" = list ]; then echo '[{"nameWithOwner":"sample/repo"}]'; else git clone -q "$HOME/sample" "$4"; fi
`,{mode:0o700})
 assert.deepEqual(await repositories(),['sample/repo'])
 const folder=home+'/.anthias/work/w-abc123/repo'
 fs.mkdirSync(join(folder,'..'),{recursive:true})
 await createProject(folder,'sample/repo')
 const jobs=[{dir:folder,id:'one',status:'완료',steps:[],baseCommit:git(folder,['rev-parse','HEAD']).trim()}]
 fs.writeFileSync(folder+'/notes','keep')
 assert.throws(()=>storage(jobs,['one']))
 fs.unlinkSync(folder+'/notes')
 assert.deepEqual(storage(jobs,null,[folder]).ids,[])
 assert.deepEqual(storage(jobs).ids,['one'])
 storage(jobs,['one'])
 assert(!fs.existsSync(folder))
 assert(fs.existsSync(p.root))
})
test('설정 백업은 연결 키를 제외하고 대화 관리가 실행 중 작업을 보호한다',()=>{
 const settings={enabled:{Codex:true},reserve:{Codex:10},recoveryFloor:{},preferred:{},key:'secret'}
 assert(!('key' in backup(settings)))
 assert.throws(()=>backup({...settings,enabled:{Codex:1}}))
 assert.throws(()=>policy({tokens:-1}))
 const rows=[{session:'a',status:'실행 중'}]
 assert.throws(()=>manageThread(rows,{session:'a',action:'delete'}))
 rows[0].status='완료'
 manageThread(rows,{session:'a',action:'rename',name:'b'})
 manageThread(rows,{session:'b',action:'pinned',value:true})
 manageThread(rows,{session:'b',action:'archived',value:true})
 assert(rows[0].pinned&&rows[0].archived)
})
