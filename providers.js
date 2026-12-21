import {command as cliCommand} from './platform.js'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {cliEnv,withProvider} from './runner.js'
import {agents,adapters} from './providers/index.js'
import {readQuota} from './quota.js'

const execute=promisify(execFile)
async function check(cmd,args,cwd){
  try{
    const {stdout,stderr}=await execute(...cliCommand(cmd,args),{cwd,env:cliEnv(),timeout:9000,maxBuffer:65536})
    return stdout.trim()||stderr.trim()
  }catch{return null}
}

export async function discover(enabled,verified){
  const rows=await Promise.all(Object.entries(agents).map(async ([name,[cmd]])=>{
    const path=process.platform==='win32'?cliCommand(cmd,[])[0]!==cmd:await check('which',[cmd])
    return {name,installed:!!path,enabled:enabled[name]!==false}
  }))
  const names=rows.filter(r=>r.installed&&r.enabled).map(r=>r.name)
  const [quota,statuses]=await Promise.all([
    readQuota(names),
    Promise.all(names.map(async name=>{
      const {cmd,statusArgs}=adapters[name]
      return [name,statusArgs?await check(cmd,statusArgs):null]
    })).then(rows=>Object.fromEntries(rows))
  ])
  const checkedAt=Date.now()
  const providers=rows.map(row=>{
    const {name,installed,enabled}=row
    const q=quota[name]
    const tested=verified.has(name)
    let status='확인 필요'
    if(!installed)status='미설치'
    else if(!enabled)status='사용 안 함'
    else if(q?.five===0||q?.week===0||q?.planRemaining===0)status='한도 소진'
    else if(adapters[name].status)status=adapters[name].status(statuses[name],q,tested)
    else if(tested||q)status='사용 가능'
    return {...row,status,ready:status==='사용 가능',canTest:status==='확인 필요'}
  })
  return {quota,checkedAt,providers,available:providers.filter(p=>p.ready).map(p=>p.name)}
}

// Model calls are only made by the explicit local connection test.
export async function verify(name){
  const dir=await mkdtemp(join(tmpdir(),'anthias-check-'))
  try{
    const args=adapters[name]?.testArgs
    if(!args)return false
    const result=await withProvider(name,{},()=>check(agents[name][0],[...args,'Use no tools. Return exactly OK.'],dir))
    return result==='OK'
  }finally{await rm(dir,{recursive:true,force:true})}
}
