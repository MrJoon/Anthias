import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {update,install} from '../setup.mjs'
test('실행기 옵션 변경과 깨끗한 main 전용 업데이트',t=>{
 const base=mkdtempSync(join(tmpdir(),'anthias-up-'))
 t.after(()=>rmSync(base,{recursive:true,force:true}))
 const launcher=install(base,true)
 assert.match(readFileSync(launcher,'utf8'),/start\(true\)/)
 assert.match(readFileSync(install(base,false),'utf8'),/start\(false\)/)
 const src=join(base,'src'),dest=join(base,'dest')
 const git=(cwd,...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.test','-c','commit.gpgsign=false',...args],{cwd,stdio:'pipe'})
 git(base,'init','-b','main',src)
 git(src,'commit','--allow-empty','-m','base')
 git(base,'clone',src,dest)
 assert.equal(update(dest),'current')
 writeFileSync(join(src,'test.txt'),'new')
 git(src,'add','test.txt')
 git(src,'commit','-m','next')
 writeFileSync(join(dest,'local'),'mine')
 assert.equal(update(dest),'skipped')
 rmSync(join(dest,'local'))
 git(dest,'switch','-c','feature')
 assert.equal(update(dest),'skipped')
 git(dest,'switch','main')
 assert.equal(update(dest),'updated')
 assert.equal(readFileSync(join(dest,'test.txt'),'utf8'),'new')
})
