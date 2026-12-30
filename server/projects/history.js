import {homedir} from 'node:os'
import {realpathSync} from 'node:fs'
import {maskSecrets} from '../memory/session-memory.js'
import {busy} from './management.js'

// A project's chats as one file, to be read on another computer. The file is a record only: nothing in it
// lets a task be resumed, applied or run again.
export const HISTORY_BYTES=20*1024*1024
export const HISTORY_JOBS=5000
const KIND='anthias-history'
const SUFFIX='가져옴'
const DEFAULT_SESSION='기본'

// Only what the screens show about a finished task. A field that is not listed never leaves the computer:
// owners, devices, request ids, checkouts, quota readings and permission to extend or rerun stay behind.
const FIELDS=['id','session','prompt','mode','model','effort','depth','strategy','defaultLlm','defaultModel','defaultEffort','chat','source','client','synced','remote',
  'status','date','started','finished','steps','note','failure','stoppedByUser','category','tokens','usd','contextInfo','routing','selection','fallback',
  'validation','quality','outcome','changed','noPatch','applied','undone','commit','pushed','grade','reaction','risky','crossReview','review',
  'supersededBy','parentId','continueFrom','parentAuthors','parentPrompt','resolve','turns','directives','resumes','round','rounds','openVerdicts','openFrom',
  'plan','parts','merged','hold','agentCount','boardTasks','talkStyle','talkLevel','talkPicks','talkParticipants','talkSteers','talkTarget','extendOf',
  'pinned','archived','sourceKey']
const LOCAL_KEYS=new Set(['dir','baseCommit','startStamp'])

const escape=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
function homePattern(){
  const found=new Set([homedir()])
  try{found.add(realpathSync(homedir()))}catch{}
  // Windows paths also appear with forward slashes, or escaped inside quoted JSON.
  for(const path of [...found]){found.add(path.replaceAll('\\','/'));found.add(path.replaceAll('\\','\\\\'))}
  const paths=[...found].filter(path=>path.length>1).sort((a,b)=>b.length-a.length)
  // /Users/ann must not match inside /Users/anna.
  return paths.length?new RegExp('(?:'+paths.map(escape).join('|')+')(?![\\p{L}\\p{N}_-])','gu'):null
}
function scrub(value,home){
  if(typeof value==='string')return maskSecrets(home?value.replace(home,'~'):value)
  if(Array.isArray(value))return value.map(item=>scrub(item,home))
  if(!value||typeof value!=='object')return value
  return Object.fromEntries(Object.entries(value).filter(([key])=>!LOCAL_KEYS.has(key)).map(([key,item])=>[key,scrub(item,home)]))
}
// Masks secrets, webhook addresses and the home folder in one text.
export function textMask(){
  const home=homePattern()
  return text=>scrub(String(text),home)
}
function record(job,home){
  const row=scrub(Object.fromEntries(FIELDS.filter(key=>job[key]!==undefined).map(key=>[key,job[key]])),home)
  if(Array.isArray(job.attachments))row.attachments=job.attachments.filter(file=>typeof file?.name==='string')
    .map(({name,image})=>({name:scrub(name,home).split(/[\\/]/).pop(),image:Boolean(image)}))
  return row
}
const size=value=>Buffer.byteLength(JSON.stringify(value))

export function exportHistory({project,jobs,sessions,now=Date.now(),maxBytes=HISTORY_BYTES,maxJobs=HISTORY_JOBS}){
  const home=homePattern()
  const finished=jobs.filter(job=>job.projectId===project.id&&!busy(job))
  const file={version:1,kind:KIND,exportedAt:now,project:{name:scrub(project.name,home)},jobs:[],
    sessions:sessions.map(({projectId,remote,...entry})=>scrub(entry,home))}
  let rows=finished.map(job=>record(job,home))
  const room=maxBytes-size(file)-100
  let sizes=rows.map(row=>size(row)+1)
  if(sizes.reduce((sum,n)=>sum+n,0)>room){
    // Step logs are the bulk of a long history, and the answers read well without them.
    rows=rows.map(row=>({...row,steps:row.steps?.map(({events,...step})=>step)}))
    sizes=rows.map(row=>size(row)+1)
  }
  // Newest first, so only the oldest tasks are left out of a file that would be too large to import.
  let used=0,count=0
  while(count<rows.length&&count<maxJobs&&used+sizes[count]<=room)used+=sizes[count++]
  file.jobs=rows.slice(0,count)
  if(count<rows.length)file.omitted=rows.length-count
  return file
}

const check=ok=>{if(!ok)throw Error('대화 기록 파일의 형식을 확인하세요.')}
const isObject=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)
const isSession=value=>typeof value==='string'&&Boolean(value.trim())&&value.length<=60

// A turn keeps its identity when the project, task id or chat title changes.
export function turnKey(job){
  const {tool,session,turn}=job.sourceKey??{}
  if((tool==='claude'&&job.source==='claude-code'||tool==='codex'&&job.source==='codex')&&
    typeof session==='string'&&session.length>0&&session.length<=256&&Number.isSafeInteger(turn)&&turn>=0)
    return JSON.stringify([tool,session,turn])
}

function readJob(job,home){
  check(isObject(job)&&typeof job.id==='string'&&/^[\w-]{1,80}$/.test(job.id)&&typeof job.prompt==='string'&&Number.isFinite(job.date))
  check(typeof job.status==='string'&&job.status&&job.status.length<=40&&!busy(job))
  check(job.session===undefined||isSession(job.session))
  check(Array.isArray(job.steps)&&job.steps.every(step=>isObject(step)&&(step.text==null||typeof step.text==='string')))
  const row={...record(job,home),session:(job.session??DEFAULT_SESSION).trim(),recover:false,imported:true}
  if(!turnKey(row))delete row.sourceKey
  for(const step of row.steps)if(step.status==='실행 중')step.status='중단'
  return row
}

export const isReadable=job=>{try{return Boolean(readJob(job,null))}catch{return false}}
export {isSession}

// Works out what an import adds, without changing anything -> {jobs,sessions}. Throws on a malformed file.
// The limit is for files from elsewhere. Chats of this computer come in whole.
export function readHistory(history,{projectId,jobs,sessionMemory,maxJobs=HISTORY_JOBS}){
  check(isObject(history)&&history.version===1&&history.kind===KIND&&Array.isArray(history.jobs)&&Array.isArray(history.sessions))
  check(history.jobs.length<=maxJobs&&history.sessions.length<=maxJobs)
  check(history.sessions.every(entry=>isObject(entry)&&isSession(entry.session)))
  const home=homePattern(),known=new Map(jobs.map(job=>[job.id,job]))
  const turns=new Map()
  for(const job of jobs){
    const key=turnKey(job)
    if(job.projectId===projectId&&key)turns.set(key,job)
  }
  const names=new Set(jobs.filter(job=>job.projectId===projectId).map(job=>job.session||DEFAULT_SESSION))
  const read=history.jobs.map(job=>readJob(job,home))
  // A later export of the same chats goes on in the chat its earlier tasks were imported to.
  const target=new Map(),continued=new Set()
  for(const job of read){
    const {id,session}=job,own=turns.get(turnKey(job))??known.get(id)
    if(own?.projectId!==projectId||target.has(session))continue
    target.set(session,own.session||DEFAULT_SESSION)
    continued.add(session)
  }
  const place=name=>{
    if(target.has(name))return target.get(name)
    let free=name
    for(let n=1;names.has(free)||sessionMemory.exists(projectId,free);n++){
      const suffix=` (${SUFFIX}${n>1?' '+n:''})`
      free=name.slice(0,60-suffix.length).trimEnd()+suffix
    }
    names.add(free)
    target.set(name,free)
    return free
  }
  const sessions=[],seen=new Set(),included=sessionMemory.includes(projectId)
  for(const entry of history.sessions){
    const name=entry.session.trim()
    check(!seen.has(name))
    seen.add(name)
    if(continued.has(name)?sessionMemory.exists(projectId,target.get(name)):included(entry))continue
    sessions.push({...entry,projectId,session:place(name),remote:false})
  }
  const added=[]
  for(const job of read){
    const key=turnKey(job)
    if(known.has(job.id)||turns.has(key))continue
    if(key)turns.set(key,job)
    known.set(job.id,job)
    added.push({...job,projectId,session:place(job.session)})
  }
  return {jobs:added,sessions}
}

// Equal timestamps must give the same order after a restart as during a scan.
export function compareJobs(a,b){
  const date=(b.date||0)-(a.date||0)
  if(date||!a.sourceKey||!b.sourceKey)return date
  const left=a.sourceKey.session,right=b.sourceKey.session
  return left<right?-1:left>right?1:a.sourceKey.turn-b.sourceKey.turn
}

// The task list is newest first, and the screens and the queue rely on that order.
export function mergeByDate(current,added){
  const rows=[...added].sort(compareJobs),merged=[]
  let index=0
  for(const job of current){
    while(index<rows.length&&compareJobs(rows[index],job)<0)merged.push(rows[index++])
    merged.push(job)
  }
  return [...merged,...rows.slice(index)]
}
