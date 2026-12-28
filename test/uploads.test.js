import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {upload,includeUploads} from '../server/files/uploads.js'
import {prepare,changes} from '../server/projects/workspace.js'
import {createProject} from '../server/projects/management.js'

test('파일은 지정한 작업에만 복사되고 Git 변경에 섞이지 않는다',async t=>{
  const base=fs.mkdtempSync(tmpdir()+'/upload-')
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  const {root}=await createProject(base+'/project')
  const file={name:'참고 (2).png',data:'AQI='}
  for(const name of ['.env','../file','a/b','a\\b','CON.txt','a:stream'])assert.throws(()=>upload(root,{...file,name}))
  assert.throws(()=>upload(root,{...file,data:'bad'}))
  assert.equal(upload(root,file),201)
  const job={dir:base+'/task'}
  prepare(job,root)
  assert(!fs.existsSync(job.dir+'/anthias-uploads'))
  includeUploads(root,job.dir)
  assert.deepEqual(fs.readFileSync(job.dir+'/anthias-uploads/'+file.name),Buffer.from([1,2]))
  assert.equal(changes(job).diff,'')
  fs.symlinkSync(root,root+'/anthias-uploads/link')
  assert.throws(()=>upload(root,{...file,name:'more'}))
  fs.renameSync(root+'/anthias-uploads',root+'/other')
  fs.symlinkSync(root+'/other',root+'/anthias-uploads')
  assert.throws(()=>upload(root,file))
})
