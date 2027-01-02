import {randomBytes,randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto'
import fs from 'node:fs'
const hash=secret=>createHash('sha256').update(secret).digest('hex')
const describe=({name,role,id,expires,projectId})=>({name,role,id,expires,projectId})
export function devices(file){
  let rows=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[]
  const save=()=>{
    fs.writeFileSync(file+'.tmp',JSON.stringify(rows),{mode:0o600})
    fs.renameSync(file+'.tmp',file)
  }
  const attempts=new Map()
  return {
    list:()=>rows.filter(d=>d.expires>Date.now()).map(describe),
    issue({name,role,days,pin},projectId){
      if(typeof name!=='string'||!name.trim()||name.length>48||!['owner','member','guest'].includes(role)||![1,7,30].includes(days))throw Error()
      const id=randomUUID(),secret=randomBytes(24).toString('base64url')
      const row={name:name.trim(),role,id,expires:Date.now()+86400000*days,digest:hash(secret)}
      if(role==='owner'){
        if(typeof pin!=='string'||pin.length<8||pin.length>100)throw Error()
        row.check=scryptSync(pin,id,32).toString('hex')
      }else row.projectId=projectId
      rows=rows.filter(d=>d.expires>Date.now())
      rows.push(row)
      save()
      return {secret,...describe(row)}
    },
    get(secret,projectId){
      if(!secret)return
      const d=rows.find(d=>d.digest===hash(secret)&&d.expires>Date.now()&&(!d.projectId||d.projectId===projectId))
      return d&&describe(d)
    },
    confirm(id,pin){
      const d=rows.find(d=>d.id===id&&d.check&&d.expires>Date.now())
      if(!d||typeof pin!=='string'||pin.length>100)return false
      const failures=(attempts.get(id)||[]).filter(t=>t>Date.now()-60000)
      if(failures.length>=5)return false
      if(!timingSafeEqual(scryptSync(pin,id,32),Buffer.from(d.check,'hex'))){
        attempts.set(id,[...failures,Date.now()])
        return false
      }
      attempts.delete(id)
      return true
    },
    revoke(id){
      rows=rows.filter(d=>d.id!==id)
      save()
    }
  }
}
const SCREENS=/^\/jobs\/[^/]+\/screens$/
export function ownerAction(path,action){
  if(SCREENS.test(path))return true
  if(['/routing','/design','/upload','/hub','/enroll','/push','/jobs','/preview-patch','/talk/preview','/talk/extend','/rating','/reaction','/queue/cancel','/main-chat','/project','/decision','/control','/capture','/deploy','/sessions/memory'].includes(path))return true
  if(path==='/dev')return ['read','edit','branch.create','branch.switch','git.commit','git.push','git.check','git.pr','preview.start','preview.stop','preview.status'].includes(action)
  return path==='/manage'&&['thread','create','repos','clone','environment','install','favorite','rename','dismiss','creationDecision','storage','logs','clean','remove'].includes(action)
}
export function needsPin(path,body){
  if(path==='/routing')return true
  // Taking pictures runs code of the project, like starting its preview.
  if(SCREENS.test(path))return true
  if(path==='/preview-patch')return body.action!=='cancel'
  // Waiting for the tasks to finish loses nothing. Restarting at once stops them.
  if(path==='/restart')return body.now===true
  if(path==='/design')return ['generate','save','clear'].includes(body.action)||body.action==='check'&&body.name==='claude'
  if(path==='/enroll')return body.action==='begin'
  if(path==='/push')return body.action==='subscribe'
  if(path==='/hub')return ['experiment','group','ollama','mcp','settings','timer','plugin','run','remove','accept'].includes(body.action)
  if(path==='/capture')return ['preview.start','live'].includes(body.action)
  if(path==='/dev')return !['read','preview.status','preview.stop','git.check'].includes(body.action)
  if(path==='/manage')return ['install','clone','clean','logs','remove'].includes(body.action)||body.thread?.action==='delete'
  return path==='/deploy'&&body.action==='run'||path==='/jobs'&&body.repair||path==='/decision'&&body.action==='approveSession'||path==='/control'&&['publish','commit','apply','undo'].includes(body.action)
}
