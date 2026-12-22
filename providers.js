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

export function providerStatus(row, quota, accountStatus){
  const {installed,enabled}=row
  let status='확인 필요'
  if(!installed)status='미설치'
  else if(!enabled)status='사용 안 함'
  else if([quota?.five,quota?.week,quota?.planRemaining].some(v=>Number.isFinite(v)&&v<=0))status='한도 소진'
  else if(accountStatus)status=accountStatus
  return {...row,status,ready:status==='사용 가능',canTest:status==='확인 필요'}
}

export async function discover(enabled,verified,claude){
  const rows=await Promise.all(Object.entries(agents).map(async ([name,[cmd]])=>{
    const path=process.platform==='win32'?cliCommand(cmd,[])[0]!==cmd:await check('which',[cmd])
    return {name,installed:!!path,enabled:enabled[name]!==false}
  }))
  const names=rows.filter(r=>r.installed&&r.enabled).map(r=>r.name)
  const [{quota,quotaReasons},statuses]=await Promise.all([
    readQuota(names,claude),
    Promise.all(names.map(async name=>{
      const {cmd,statusArgs}=adapters[name]
      return [name,statusArgs?await check(cmd,statusArgs):null]
    })).then(rows=>Object.fromEntries(rows))
  ])
  const checkedAt=Date.now()
  const providers=rows.map(row=>{
    const name=row.name, q=quota[name], tested=verified.has(name)
    const accountStatus=adapters[name].status?adapters[name].status(statuses[name],q,tested):
      q||tested?'사용 가능':'확인 필요'
    return providerStatus(row,q,accountStatus)
  })
  const claudeAccountStatus=adapters.Claude.status(statuses.Claude,undefined,true)
  return {quota,quotaReasons,checkedAt,providers,available:providers.filter(p=>p.ready).map(p=>p.name),claudeAccountStatus}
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
