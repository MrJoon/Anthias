import {readFile,readdir,realpath} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {createSessionMemory} from '../memory/session-memory.js'
import {exportHistory,isReadable,isSession} from './history.js'

// Chats of one folder that another Anthias on this computer kept. Each server has its own data folder in
// ~/.anthias, named after the folder it was started in. Only these three files are read there, and nothing is
// written: the others hold keys, devices and webhook settings.
const PROJECTS='projects.json',JOBS='jobs.json',MEMORY='session-memory.json'

const real=async path=>{try{return await realpath(path)}catch{return null}}
const missing=error=>error?.code==='ENOENT'
async function readJson(path){return JSON.parse(await readFile(path,'utf8'))}

// The folder a server was started in, or nothing if the name is not one Anthias gives.
function startFolder(name){
  const path=Buffer.from(name,'base64url').toString('utf8')
  return Buffer.from(path).toString('base64url')===name?path:null
}

async function projectIds(dir,name,root){
  let items
  // Only a folder with a readable registry is one of Anthias.
  try{({items}=await readJson(join(dir,PROJECTS)))}catch{return []}
  const started=startFolder(name),ids=started&&await real(started)===root?['default']:[]
  for(const item of Array.isArray(items)?items:[])if(typeof item?.id==='string'&&typeof item.root==='string'&&await real(item.root)===root)ids.push(item.id)
  return [...new Set(ids)]
}

// -> {histories,failed}, in the format readHistory takes. What cannot be read is left out and sets `failed`.
export async function earlierHistories(path,{own,base=join(homedir(),'.anthias')}={}){
  const root=await real(path),histories=[]
  let folders=[],failed=false
  try{folders=(await readdir(base,{withFileTypes:true})).filter(entry=>entry.isDirectory())}catch{}
  if(!root)return {histories,failed}
  for(const {name} of folders)try{
    const dir=join(base,name)
    if(own&&await real(own)===await real(dir))continue
    const ids=await projectIds(dir,name,root)
    if(!ids.length)continue
    let rows=[]
    // The memory is a file of its own and still good when this one is damaged.
    try{rows=await readJson(join(dir,JOBS))}catch(error){if(!missing(error))failed=true}
    // Chats followed from Claude Code or Codex belong to those tools. They need their own consent here.
    const jobs=(Array.isArray(rows)?rows:[]).filter(job=>!job?.linked&&isReadable(job)).map(job=>({...job,projectId:job.projectId??'default'}))
    const memory=createSessionMemory(join(dir,MEMORY))
    for(const id of ids){
      const names=new Set()
      const sessions=memory.entriesOf(id).filter(({session})=>{
        const key=session.trim()
        return isSession(session)&&!names.has(key)&&names.add(key)
      })
      const history=exportHistory({project:{id,name},jobs,sessions,maxBytes:Infinity,maxJobs:Infinity})
      if(history.jobs.length||history.sessions.length)histories.push(history)
    }
  }catch{failed=true}
  return {histories,failed}
}
