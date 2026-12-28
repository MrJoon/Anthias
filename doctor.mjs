import {missing} from './bootstrap.mjs'
import {spawnSync} from 'node:child_process'
import {agents} from './providers/index.js'
import {command} from './server/platform/platform.js'
const version=Number(process.versions.node.split('.')[0])
function check(cmd){
  const p=spawnSync(...command(cmd,['--version']),{encoding:'utf8',timeout:10000,windowsHide:true})
  const ok=p.status===0
  console.log(cmd,ok?'✓ '+(p.stdout?.match(/\d+\.\d+\.\d+/)?.[0]||'found'):'— not found / 설치 확인 필요')
  return ok
}
console.log('Node.js',process.version,version>=24?'✓':'24+ required')
const packages=missing()
console.log(packages.length?'Run npm ci --ignore-scripts / 시작 파일을 다시 여세요. '+packages.join(', '):'Runtime packages ✓')
const git=check('git')
const found=Object.values(agents).map(([cmd])=>check(cmd)).some(Boolean)
check('stitch')
check('cloudflared')
if(!found)console.log('Sign in to one AI CLI / AI CLI 하나를 설치하고 로그인하세요. docs/start-ko.md')
console.log('Stitch and cloudflared are optional / 디자인과 원격 접속은 선택 기능입니다.')
if(packages.length||!git||version<24)process.exitCode=1
