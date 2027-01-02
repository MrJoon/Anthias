import {command as cliCommand,cliEnv} from '../platform/platform.js'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {withProvider} from './provider-slots.js'
import {agents,adapters} from '../../providers/index.js'
import {quotaState,readQuota} from './quota.js'

const execute=promisify(execFile)
const TRANSIENT_ERRORS=new Set(['ETIMEDOUT','EAGAIN','EMFILE','ENFILE','ENOMEM','EBUSY'])
export const SCAN_RETRY_MS=[30_000,60_000,120_000,300_000]
export const INCONCLUSIVE_LIMIT_MS=10*60_000

// Distinguishes a definitive command failure (non-zero exit, ENOENT) from getting no answer
// (timeout/signal kill, transient resource exhaustion like EAGAIN or EMFILE).
export async function check(cmd,args,cwd,{exec=execute}={}){
  try{
    const {stdout='',stderr=''}=await exec(...cliCommand(cmd,args),{cwd,env:cliEnv(),timeout:9000,maxBuffer:65536})
    return {ok:true,inconclusive:false,output:stdout.trim()||stderr.trim()}
  }catch(error){
    const inconclusive=Boolean(error?.killed||error?.signal||TRANSIENT_ERRORS.has(error?.code))
    return {ok:false,inconclusive,output:null}
  }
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
export async function discover(enabled,verified,claude,{testedAt={},now=Date.now,exec=execute,readQuotaImpl=readQuota,platform=process.platform}={}){
  const rows=await Promise.all(Object.entries(agents).map(async ([name,[cmd]])=>{
    const isEnabled=enabled[name]!==false
    if(platform==='win32')return {name,installed:cliCommand(cmd,[],platform)[0]!==cmd,enabled:isEnabled,whichInconclusive:false}
    const found=await check('which',[cmd],undefined,{exec})
    return {name,installed:Boolean(found.ok&&found.output),enabled:isEnabled,whichInconclusive:found.inconclusive}
  }))
  const names=rows.filter(r=>r.installed&&r.enabled).map(r=>r.name)
  // A reading that started before a reset may still describe the old window. Claude's is cached and has its own time.
  const startedAt=now()
  const [{quota:readings,quotaReasons},statuses]=await Promise.all([
    readQuotaImpl(names,claude),
    Promise.all(names.map(async name=>{
      const {cmd,statusArgs}=adapters[name]
      return [name,statusArgs?await check(cmd,statusArgs,undefined,{exec}):null]
    })).then(rows=>Object.fromEntries(rows))
  ])
  const checkedAt=now(),quota={},inconclusive=[]
  const providers=rows.map(row=>{
    const name=row.name, q=readings[name], tested=verified.has(name), statusCheck=statuses[name]
    // A fresh quota reading proves Codex is signed in even if `login status` timed out.
    // Claude's quota comes from a cache, so a timed-out `auth status` stays inconclusive.
    const statusInconclusive=Boolean(statusCheck?.inconclusive&&(name==='Claude'||!q))
    if(row.whichInconclusive||statusInconclusive){
      inconclusive.push(name)
      if(!row.enabled)return {name,installed:row.installed,enabled:false,status:'사용 안 함',ready:false,canTest:false,quotaStale:false}
      return {name,installed:true,enabled:true,status:'확인 필요',ready:false,canTest:true,quotaStale:false}
    }
    const accountStatus=adapters[name].status?adapters[name].status(statusCheck?.output??null,q,tested):
      q||tested?'사용 가능':'확인 필요'
    const measuredAt=q?.checkedAt??startedAt
    if(q)quota[name]=quotaState(q,checkedAt,measuredAt).reading
    return providerStatus({name,installed:row.installed,enabled:row.enabled},q,accountStatus,{now:checkedAt,measuredAt,testedAt:testedAt[name]})
  })
  const claudeAccountStatus=inconclusive.includes('Claude')?undefined:adapters.Claude.status(statuses.Claude?.output??null,undefined,true)
  return {quota,quotaReasons,checkedAt,providers,available:providers.filter(p=>p.ready).map(p=>p.name),claudeAccountStatus,inconclusive}
}

// Reconciles inconclusive AI rows with the last confirmed state, applying disabled priority,
// quota reset re-evaluation at `now`, and the 10-minute consecutive inconclusive limit.
export function reconcileScan(result,prev={},{enabled={},testedAt={},inconclusiveSince=new Map()}={}){
  const inconclusiveSet=new Set(result.inconclusive||[])
  const now=result.checkedAt
  const quota={...result.quota}
  const quotaReasons={...result.quotaReasons}
  let claudeAccountStatus=result.claudeAccountStatus
  const providers=result.providers.map(row=>{
    const name=row.name
    if(!inconclusiveSet.has(name)){
      inconclusiveSince.delete(name)
      return row
    }
    if(!inconclusiveSince.has(name))inconclusiveSince.set(name,now)
    const expired=now-inconclusiveSince.get(name)>=INCONCLUSIVE_LIMIT_MS
    const isEnabled=enabled[name]!==false
    const prevRow=prev.providers?.find(p=>p.name===name)
    const prevQ=prev.quota?.[name]
    const prevMeasuredAt=prevQ?.checkedAt??prev.quotaMeasuredAt?.get(name)
    const qState=prevQ?quotaState(prevQ,now,prevMeasuredAt):null
    if(!isEnabled){
      delete quota[name]
      delete quotaReasons[name]
      if(name==='Claude')claudeAccountStatus=undefined
      return {name,installed:prevRow?.installed??true,enabled:false,status:'사용 안 함',ready:false,canTest:false,quotaStale:false}
    }
    if(!prevRow||expired){
      delete quota[name]
      delete quotaReasons[name]
      if(name==='Claude')claudeAccountStatus=undefined
      return {name,installed:true,enabled:true,status:'확인 필요',ready:false,canTest:true,quotaStale:Boolean(qState?.stale)}
    }
    if(prevQ){
      quota[name]=qState.reading
      if(prev.quotaReasons?.[name])quotaReasons[name]=prev.quotaReasons[name]
      else delete quotaReasons[name]
    }else{
      delete quota[name]
    }
    if(name==='Claude')claudeAccountStatus=prev.claudeAccountStatus
    const prevAccountStatus=prevRow.status==='한도 소진'?'사용 가능':
      ['미설치','사용 안 함'].includes(prevRow.status)?undefined:prevRow.status
    const next=providerStatus({name,installed:prevRow.installed,enabled:true},prevQ,prevAccountStatus,{now,measuredAt:prevMeasuredAt,testedAt:testedAt[name]})
    return prevRow.quotaStale&&!next.quotaStale?{...next,quotaStale:true}:next
  })
  return {...result,providers,quota,quotaReasons,claudeAccountStatus,available:providers.filter(p=>p.ready).map(p=>p.name)}
}

export function createScanRetry({setTimer=setTimeout,clearTimer=clearTimeout,delays=SCAN_RETRY_MS}={}){
  let timer=null,step=0,stopped=false
  const cancel=()=>{
    clearTimer(timer)
    timer=null
  }
  return {
    schedule(hasInconclusive,run){
      cancel()
      if(stopped||!hasInconclusive){
        if(!hasInconclusive)step=0
        return null
      }
      const delay=delays[Math.min(step,delays.length-1)]
      if(step<delays.length-1)step++
      timer=setTimer(()=>{
        timer=null
        if(!stopped)run()
      },delay)
      timer?.unref?.()
      return delay
    },
    stop(){
      stopped=true
      cancel()
    }
  }
}

// Model calls are only made by the explicit local connection test.
export async function verify(name){
  const dir=await mkdtemp(join(tmpdir(),'anthias-check-'))
  try{
    const args=adapters[name]?.testArgs
    if(!args)return false
    const result=await withProvider(name,{},()=>check(agents[name][0],[...args,'Use no tools. Return exactly OK.'],dir))
    return result.ok&&result.output==='OK'
  }finally{await rm(dir,{recursive:true,force:true})}
}
