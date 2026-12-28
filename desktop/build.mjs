import {cpSync, existsSync, mkdirSync, readdirSync, rmSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'

const desktop=import.meta.dirname
const root=join(desktop,'..')
const runtime=join(desktop,'runtime')
const target=process.argv[2]
const npm=process.env.npm_execpath
const env={...process.env,CSC_IDENTITY_AUTO_DISCOVERY:'false'}
function run(script,args,cwd=desktop){
  const child=spawnSync(process.execPath,[script,...args],{cwd,env,stdio:'inherit'})
  if(child.error)throw child.error
  if(child.status!==0)process.exit(child.status??1)
}

const modules=join(desktop,'node_modules')
const electron=join(modules,'electron','cli.js')
const builder=join(modules,'electron-builder','cli.js')
if(!existsSync(electron)||!existsSync(builder)||!existsSync(join(modules,'electron','path.txt'))){
  run(npm,['install','--prefix',desktop,'--include=dev','--no-audit','--no-fund','--fetch-retries=1'])
}
if(target==='dev')run(electron,['.'])
else{
  const version=process.env.GITHUB_REF_NAME?.replace(/^v/,'')||'0.0.0'
  if(!/^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(version))throw Error('Expected a version tag such as v1.2.3')
  rmSync(runtime,{recursive:true,force:true})
  mkdirSync(runtime)
  for(const name of readdirSync(root)){
    if((name.endsWith('.js')&&!name.endsWith('.test.js'))||
      ['providers','public','start.mjs','bootstrap.mjs','package.json','package-lock.json','LICENSE'].includes(name)){
      cpSync(join(root,name),join(runtime,name),{recursive:true})
    }
  }
  cpSync(join(desktop,'tunnel.mjs'),join(runtime,'desktop','tunnel.mjs'))
  run(npm,['ci','--prefix',runtime,'--omit=dev','--ignore-scripts','--no-audit','--no-fund'],runtime)
  // npm-installed tools use a node shebang even on machines without Node.js.
  mkdirSync(join(runtime,'bin'))
  cpSync(process.execPath,join(runtime,'bin',process.platform==='win32'?'node.exe':'node'))
  run(builder,['--'+target,'--publish','never','--config.extraMetadata.version='+version])
}
