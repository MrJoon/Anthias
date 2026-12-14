import {command as cliCommand} from './platform.js'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {agents,cliEnv} from './runner.js'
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
  const [quota,codex,claude]=await Promise.all([
    readQuota(names),
    names.includes('Codex')?check('codex',['login','status']):null,
    names.includes('Claude')?check('claude',['auth','status','--json']):null
  ])
  let account
  try{account=JSON.parse(claude)}catch{}
  const checkedAt=Date.now()
  const providers=rows.map(row=>{
    const {name,installed,enabled}=row
    const q=quota[name]
    const tested=verified.has(name)
    let status='확인 필요'
    if(!installed)status='미설치'
    else if(!enabled)status='사용 안 함'
    else if(q?.five===0||q?.week===0)status='한도 소진'
    else if(name==='Claude'&&!account?.loggedIn)status='로그인 필요'
    else if(name==='Codex'&&!q&&!/logged in/i.test(codex||''))status='로그인 확인 필요'
    else if(tested||q||name==='Codex'||(name==='Claude'&&/^(pro|max|team|enterprise)$/i.test(account.subscriptionType||'')))status='사용 가능'
    return {...row,status,ready:status==='사용 가능',canTest:status==='확인 필요'}
  })
  return {quota,checkedAt,providers,available:providers.filter(p=>p.ready).map(p=>p.name)}
}

// Model calls are only made by the explicit local connection test.
export async function verify(name){
  const dir=await mkdtemp(join(tmpdir(),'anthias-check-'))
  try{
    const args={
      Grok:['--no-auto-update','--output-format','plain','--max-turns','1','-p'],
      Claude:['--no-session-persistence','--tools','','--max-turns','1','-p'],
      Gemini:['--sandbox','--mode','plan','--print-timeout','8s','-p']
    }[name]
    if(!args)return false
    const result=await check(agents[name][0],[...args,'Use no tools. Return exactly OK.'],dir)
    return result==='OK'
  }finally{await rm(dir,{recursive:true,force:true})}
}
