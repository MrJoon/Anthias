import {command as cliCommand,cliEnv} from './server/platform/platform.js'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {withProvider} from './server/ai/provider-slots.js'
import {agents,adapters} from './providers/index.js'
import {quotaState,readQuota} from './quota.js'

const execute=promisify(execFile)
async function check(cmd,args,cwd){
  try{
    const {stdout,stderr}=await execute(...cliCommand(cmd,args),{cwd,env:cliEnv(),timeout:9000,maxBuffer:65536})
    return stdout.trim()||stderr.trim()
  }catch{return null}
}

// `testedAt` is when the last successful connection test started. A test after the reset shows the AI works
// again, so it lifts the check even though the usage itself is still unknown (`quotaStale`).
export function providerStatus(row, quota, accountStatus, {now=Date.now(),measuredAt=quota?.checkedAt,testedAt}={}){
  const {installed,enabled}=row
  const {exhausted,stale,resetAt}=quotaState(quota,now,measuredAt)
  let status='확인 필요'
  if(!installed)status='미설치'
  else if(!enabled)status='사용 안 함'
  else if(exhausted)status='한도 소진'
  // Signing in comes first when that is what is missing. Otherwise saved proof of access is older than the reset.
  else if(accountStatus&&(accountStatus!=='사용 가능'||!stale||testedAt>=resetAt))status=accountStatus
  return {...row,status,ready:status==='사용 가능',canTest:status==='확인 필요',quotaStale:!!(installed&&enabled&&stale)}
}

// `testedAt` maps an AI name to the start of its last successful connection test.
export async function discover(enabled,verified,claude,{testedAt={},now=Date.now}={}){
  const rows=await Promise.all(Object.entries(agents).map(async ([name,[cmd]])=>{
    const path=process.platform==='win32'?cliCommand(cmd,[])[0]!==cmd:await check('which',[cmd])
    return {name,installed:!!path,enabled:enabled[name]!==false}
  }))
  const names=rows.filter(r=>r.installed&&r.enabled).map(r=>r.name)
  // A reading that started before a reset may still describe the old window. Claude's is cached and has its own time.
  const startedAt=now()
  const [{quota:readings,quotaReasons},statuses]=await Promise.all([
    readQuota(names,claude),
    Promise.all(names.map(async name=>{
      const {cmd,statusArgs}=adapters[name]
      return [name,statusArgs?await check(cmd,statusArgs):null]
    })).then(rows=>Object.fromEntries(rows))
  ])
  const checkedAt=now(),quota={}
  const providers=rows.map(row=>{
    const name=row.name, q=readings[name], tested=verified.has(name)
    const accountStatus=adapters[name].status?adapters[name].status(statuses[name],q,tested):
      q||tested?'사용 가능':'확인 필요'
    const measuredAt=q?.checkedAt??startedAt
    if(q)quota[name]=quotaState(q,checkedAt,measuredAt).reading
    return providerStatus(row,q,accountStatus,{now:checkedAt,measuredAt,testedAt:testedAt[name]})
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
