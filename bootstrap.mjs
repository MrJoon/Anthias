import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {command} from './server/platform/platform.js'

export function missing(root=import.meta.dirname){
  const lock=JSON.parse(readFileSync(join(root,'package-lock.json'),'utf8')).packages
  return Object.keys(lock[''].dependencies).filter(name=>{
    const path='node_modules/'+name
    try{return JSON.parse(readFileSync(join(root,path,'package.json'),'utf8')).version!==lock[path].version}
    catch{return true}
  })
}

export function ensureRuntime(root=import.meta.dirname,run=spawnSync){
  if(!missing(root).length)return
  const fresh=!existsSync(join(root,'node_modules'))
  console.log('Installing Anthias dependencies from npm… / 실행에 필요한 패키지를 설치하고 있습니다.')
  const args=[...(fresh?['ci','--omit=dev']:['install','--no-save']),'--ignore-scripts','--no-audit','--no-fund']
  const r=run(...command('npm',args),{cwd:root,stdio:'inherit',timeout:180000,windowsHide:true})
  if(r.status!==0||missing(root).length)throw Error('Check your network and Node.js installation, then retry. / 인터넷 연결과 Node.js 설치를 확인한 뒤 다시 시작하세요. npm ci --ignore-scripts')
}
