import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {sharePackages} from '../server/projects/workspace.js'

const repo=(ignore)=>{
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'anthias-pkg-')))
  execFileSync('git',['init','-q',dir])
  if(ignore)writeFileSync(join(dir,'.gitignore'),'node_modules/\n')
  return dir
}

test('작업 복사본은 무시된 패키지 폴더를 쓰기 시 복사로 받고 원본은 그대로다',{skip:!['darwin','linux'].includes(process.platform)},t=>{
  const root=repo(true),copy=repo(true)
  mkdirSync(join(root,'node_modules/demo'),{recursive:true})
  writeFileSync(join(root,'node_modules/demo/index.js'),'original')
  const copied=sharePackages(root,copy)
  // Linux file systems without reflink support skip the copy instead of filling the disk.
  if(!copied){assert.equal(existsSync(join(copy,'node_modules')),false);t.skip('no copy-on-write support');return}
  writeFileSync(join(copy,'node_modules/demo/index.js'),'changed in copy')
  assert.equal(readFileSync(join(root,'node_modules/demo/index.js'),'utf8'),'original')
  assert.equal(execFileSync('git',['-C',copy,'status','--porcelain'],{encoding:'utf8'}).includes('node_modules'),false)
})

test('패키지 폴더를 무시하지 않는 저장소와 이미 있는 폴더에는 복사하지 않는다',()=>{
  const root=repo(true)
  mkdirSync(join(root,'node_modules/demo'),{recursive:true})
  const tracked=repo(false)
  assert.equal(sharePackages(root,tracked),false)
  assert.equal(existsSync(join(tracked,'node_modules')),false)
  const existing=repo(true)
  mkdirSync(join(existing,'node_modules'))
  assert.equal(sharePackages(root,existing),false)
  assert.equal(sharePackages(repo(true),repo(true)),false)
})
