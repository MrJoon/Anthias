import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {homedir} from 'node:os'
import {basename,dirname,join,relative,isAbsolute,sep} from 'node:path'
import {compareJobs,mergeByDate,textMask,turnKey} from './history.js'

/* Shows the Claude Code and Codex conversations of a project as chats, one task per user turn, and follows
   them while they go on. The logs are only ever opened for reading. Before the user agrees, a log is read up to
   the first newline, and only from then on beyond it.

   A log can be hundreds of megabytes and there can be thousands, so the work is done in short rounds. What was
   read is kept in one file per chat, apart from jobs.json, which is rewritten as a whole for every task. */
export const LINKED_TOOLS=['claude','codex']
export const isLinked=job=>Boolean(job?.linked)

const VERSION=2
// A log is read in STEPs. SLICE is how long, in ms, lines are worked through before other requests get a turn.
// One round ends after so many bytes or files.
const STEP=256<<10,SLICE=8,ROUND_BYTES=4<<20,ROUND_FILES=200,PAUSE=50
const MAX_HEAD=1<<20
const PROMPT=4000,REPLY=12000,TITLE=40
const RECENT=86400000,FULL_EVERY=6
export const NO_REPLY='아직 답변이 없습니다.'

const files=fs.promises
const sha=text=>createHash('sha256').update(text).digest('hex')
const short=text=>sha(text).slice(0,16)
// The screens expect ids in this form. The same turn always gets the same one.
const turnId=(...parts)=>sha(parts.join('\0')).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/,'$1-$2-$3-$4-$5')
const chatId=(projectId,tool,session)=>sha([projectId,tool,session].join('\0')).slice(0,32)
const isObject=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)
const gone=error=>['ENOENT','ENOTDIR'].includes(error?.code)
const pause=()=>new Promise(resolve=>setImmediate(resolve))
const texts=(content,type)=>(Array.isArray(content)?content:[]).filter(block=>block?.type===type&&typeof block.text==='string').map(block=>block.text)

// What a person typed in Claude Code, without the notes the program adds around it -> {text,command}.
function claudeText(raw){
  const command=/<command-name>([^<]*)<\/command-name>/.exec(raw)
  if(command)return {text:[command[1],/<command-args>([\s\S]*?)<\/command-args>/.exec(raw)?.[1]].filter(Boolean).join(' ').trim(),command:true}
  if(/^\s*(?:<(?:local-command-|task-notification|bash-std)|\[Request interrupted|Caveat: )/.test(raw))return {text:''}
  return {text:raw.replace(/<(system-reminder|ide_\w+)>[\s\S]*?<\/\1>/g,'').replace(/<\/?pasted_content\b[^>]*>\n?/g,'').trim()}
}
// The request in a Codex message, without pictures and what editors put in front of it.
function codexText(raw){
  const typed=raw.replace(/<\/?image\b[^>]*>\n?/g,'')
  return (typed.split(/^## My request for Codex:\s*$/m)[1]??typed).trim()
}
const CODEX_NOTE=/^\s*(?:<(?:[a-z]+(?:_[a-z]+)+|heartbeat|skill|permissions[ a-z]*)>|# AGENTS\.md instructions)/

// What a chat keeps of a message a person sent, or '' for a note of the program.
export const typedText=(tool,raw)=>tool==='claude'?claudeText(raw).text:CODEX_NOTE.test(raw)?'':codexText(raw)

/* `holds` tells what to look for in a folder that many levels below the root. `head` finds the folder and the
   session of a log: {cwd,session}, null for a log that is no conversation of the user, or undefined to read on.
   `wanted` and `unwanted` sort lines out before they are parsed; quotes inside a text are escaped, so they only
   match the structure of a line. `read` turns a line into {user}, {reply} or {model}. Tool calls, their output,
   thinking, subagents and attachments never get past it. */
const SOURCES={
  claude:{
    source:'claude-code',label:'Claude Code',agent:'Claude',
    roots:(home,env)=>[env.CLAUDE_CONFIG_DIR,join(home,'.claude')].filter(Boolean).map(dir=>join(dir,'projects')),
    // <folder>/<session>.jsonl. Subagent logs lie deeper.
    holds:level=>({dirs:level===0,logs:level===1}),
    own:name=>name.endsWith('.jsonl')&&!name.startsWith('agent-'),
    head:e=>typeof e.cwd!=='string'?undefined:{cwd:e.cwd,session:e.sessionId},
    wanted:['"user"','"assistant"'],unwanted:['"tool_result"'],
    read(e){
      const {type,message,uuid:id}=e
      if(e.isSidechain||e.isMeta||e.isCompactSummary||!isObject(message))return
      const {content}=message
      if(type==='assistant'){
        if(message.model==='<synthetic>')return
        return {id,reply:typeof content==='string'?content:texts(content,'text').join('\n\n'),model:message.model}
      }
      if(type!=='user'||e.origin?.kind&&e.origin.kind!=='human')return
      if(Array.isArray(content)&&content.some(block=>block?.type==='tool_result'))return
      const {text,command}=claudeText(typeof content==='string'?content:texts(content,'text').join('\n'))
      if(text)return {id,user:text,command}
    }
  },
  codex:{
    source:'codex',label:'Codex',agent:'Codex',
    roots:(home,env)=>[env.CODEX_HOME,join(home,'.codex')].filter(Boolean).map(dir=>join(dir,'sessions')),
    holds:()=>({dirs:true,logs:true}),
    own:name=>name.endsWith('.jsonl'),
    head(e){
      if(e.type!=='session_meta')return
      const {id,cwd,parent_thread_id:parent,thread_source:thread,source}=e.payload??{}
      return parent||thread==='subagent'||source?.subagent||typeof cwd!=='string'?null:{cwd,session:id}
    },
    wanted:['"message"','"turn_context"'],unwanted:['"function_call_output"'],
    read({type,payload}){
      if(type==='turn_context')return {model:payload?.model}
      if(type!=='response_item'||payload?.type!=='message')return
      const {id}=payload
      if(payload.role==='assistant')return {id,reply:texts(payload.content,'output_text').join('\n\n')}
      if(payload.role!=='user')return
      const text=codexText(texts(payload.content,'input_text').filter(text=>!CODEX_NOTE.test(text)).join('\n'))
      if(text)return {id,user:text}
    }
  }
}

// Long lines can contain a picture or a tool result as well as a message.
// Keep the ends of each string and the fields following it, including the model.
// Do this as the chunks arrive so a multi-megabyte string does not fill memory.
const EDGE=64<<10
function edges(parts){
  const first=Buffer.concat(parts,EDGE)
  let right=parts.length,bytes=0
  while(bytes<EDGE)bytes+=parts[--right].length
  return [first,Buffer.concat(parts.slice(right)).subarray(-EDGE)]
}
function clipString(parts,length){
  if(length<=2*EDGE)return Buffer.concat(parts,length)
  const [first,last]=edges(parts)
  // Avoid cutting through a UTF-8 character or a JSON escape.
  let end=first.length
  while((first[end-1]&0xc0)===0x80)end--
  if(first[end-1]>=0xc0)end--
  const start=last.findIndex(byte=>(byte&0xc0)!==0x80)
  const prefix=first.subarray(0,end).toString().replace(/(?:^|[^\\])(?:\\\\)*\\(?:u[\da-fA-F]{0,3})?$/,match=>match.slice(0,match.lastIndexOf('\\')))
  const suffix=last.subarray(start).toString().replace(/^\\+/,slashes=>slashes.length%2?slashes.slice(1):slashes)
  return Buffer.from(prefix+'…'+suffix)
}

function keepString(line,part){
  line.parts.push(part)
  line.length+=part.length
  if(line.length<=4*EDGE)return
  // Keep the first and last edges plus room for the next chunk.
  line.parts=edges(line.parts)
  line.length=2*EDGE+1
}

function compact(line,chunk){
  let start=0,at=0
  while((at=chunk.indexOf(34,at))!==-1){
    let slash=at
    while(slash>0&&chunk[slash-1]===92)slash--
    const quoted=(at-slash+(slash===0&&line.escaped?1:0))%2
    at++
    if(quoted)continue
    if(line.string){
      keepString(line,chunk.subarray(start,at-1))
      line.result.push(clipString(line.parts,line.length))
      line.parts=[]
      line.length=0
      start=at-1
    }else{
      line.result.push(chunk.subarray(start,at))
      start=at
    }
    line.string=!line.string
  }
  let slash=chunk.length
  while(slash>0&&chunk[slash-1]===92)slash--
  line.escaped=(chunk.length-slash+(slash===0&&line.escaped?1:0))%2
  const rest=chunk.subarray(start)
  if(line.string)keepString(line,rest)
  else line.result.push(rest)
}

function addPart(tail,part){
  if(!tail.compact&&tail.length+part.length<=STEP){
    tail.held.push(part)
    tail.length+=part.length
    return
  }
  if(!tail.compact){
    tail.compact={parts:[],length:0,result:[]}
    for(const chunk of tail.held)compact(tail.compact,chunk)
    tail.held=[]
  }
  compact(tail.compact,part)
}

function load(path){
  try{
    const saved=JSON.parse(fs.readFileSync(path,'utf8'))
    if(saved?.version===VERSION&&isObject(saved.projects)&&isObject(saved.heads))return saved
  }catch{} // Without it the logs are read again. What is known is recognized, so nothing appears twice.
  return {version:VERSION,heads:{},projects:{}}
}

export function createLinkedChats({path,jobs,projects,taken=()=>false,home=homedir(),env=process.env,platform=process.platform,
  watch=fs.watch,now=Date.now,onChange=()=>{},debounce=400,pollEvery=10000,roundBytes=ROUND_BYTES,roundFiles=ROUND_FILES}){
  const state=load(path),mask=textMask(),folder=path.replace(/\.json$/,'')
  const same=platform==='win32'||platform==='darwin'?text=>text.toLowerCase():text=>text
  // id -> {id,projectId,tool,jobs:Map,seen:Set}. `seen` holds the replies a chat already has.
  const chats=new Map(),groups=new Map()
  const groupKey=(projectId,tool)=>JSON.stringify([projectId,tool])
  function addChat(chat){
    const key=groupKey(chat.projectId,chat.tool)
    if(!groups.has(key))groups.set(key,new Set())
    groups.get(key).add(chat.id)
    chats.set(chat.id,chat)
  }
  // tool -> what is still to do: folders to list, logs to look at, and logs of linked projects to read.
  const queues=new Map()
  // Unfinished last lines, so that only what follows is read. They are not stored: a restart begins at the line.
  const tails=new Map(),headers=new Map()
  const watchers=new Map(),unwatchable=new Set(),recent=new Map(),real=new Map(),faults=new Map()
  let active=false,stopped=false,timer,poller,polls=0,running,disk=Promise.resolve()
  // What is in memory but not in the files yet. It stays marked if writing fails.
  const unsaved=new Set()
  let moved=false,noted=new Set(Object.keys(state.heads))

  const rootsOf=tool=>[...new Set(SOURCES[tool].roots(home,env))]
  const enabled=(project,tool)=>project?.linkedChats?.[tool]===true
  const enabledFor=tool=>projects().filter(project=>enabled(project,tool))
  const isOn=(id,tool)=>projects().some(project=>project.id===id&&enabled(project,tool))
  const headsOf=tool=>state.heads[tool]??={}
  const linkOf=(id,tool)=>(state.projects[id]??={})[tool]??={files:{},dropped:{}}
  const replaceJobs=rows=>{jobs.length=0;for(const job of rows)jobs.push(job)}

  // One writer at a time, in the order of the calls.
  function onDisk(write){
    const done=disk.then(write)
    disk=done.catch(()=>{})
    return done
  }
  // Stream one record at a time. Serializing the entire set of offsets or
  // a long chat in a single JSON.stringify can stall all HTTP requests.
  async function replaceFile(target,data){
    const handle=await files.open(target+'.tmp','w',0o600)
    try{
      let chunk='',began=performance.now()
      for(const part of data){
        chunk+=part
        if(chunk.length<STEP&&performance.now()-began<SLICE)continue
        await handle.writeFile(chunk)
        chunk=''
        began=performance.now()
      }
      if(chunk)await handle.writeFile(chunk)
    }finally{await handle.close()}
    await files.rename(target+'.tmp',target)
  }
  const chatFile=id=>join(folder,id+'.json')
  function* arrayText(rows){
    yield '['
    let first=true
    for(const row of rows){
      yield (first?'':',')+JSON.stringify(row)
      first=false
    }
    yield ']'
  }
  function* chatText({projectId,tool,jobs,seen}){
    yield JSON.stringify({version:VERSION,projectId,tool}).slice(0,-1)+',"seen":'
    yield* arrayText(seen)
    yield ',"jobs":'
    yield* arrayText(jobs.values())
    yield '}'
  }
  function* objectText(value){
    if(!isObject(value)){yield JSON.stringify(value);return}
    yield '{'
    let first=true
    for(const key in value){
      if(!Object.hasOwn(value,key))continue
      yield (first?'':',')+JSON.stringify(key)+':'
      yield* objectText(value[key])
      first=false
    }
    yield '}'
  }
  function stateText(){
    // Nothing is noted down about the logs of a tool that nobody agreed to.
    noted=new Set(LINKED_TOOLS.filter(tool=>enabledFor(tool).length))
    return objectText({...state,heads:Object.fromEntries([...noted].map(tool=>[tool,headsOf(tool)]))})
  }
  // The places are taken down before the chats are written, and stored after them: a line that is read twice is
  // recognized, one that was skipped would be lost.
  const persist=()=>onDisk(async()=>{
    const places=moved?stateText():null
    moved=false
    try{
      if(unsaved.size)await files.mkdir(folder,{recursive:true,mode:0o700})
      for(const id of unsaved){
        unsaved.delete(id)
        const chat=chats.get(id)
        if(chat)try{await replaceFile(chatFile(id),chatText(chat))}catch(error){unsaved.add(id);throw error}
      }
      if(places)await replaceFile(path,places)
    }catch(error){
      if(places)moved=true
      throw error
    }
  })

  function loadChats(){
    let names=[]
    const damaged=new Set(),rows=[],sessions=new Map()
    try{names=fs.readdirSync(folder)}catch{}
    for(const name of names){
      const id=/^([a-f0-9]{32})\.json$/.exec(name)?.[1]
      if(id)try{
        const {version,projectId,tool,jobs:list,seen}=JSON.parse(fs.readFileSync(chatFile(id),'utf8'))
        if(version!==VERSION||!LINKED_TOOLS.includes(tool))throw Error()
        // Older chat files predate the portable key. The log header still
        // identifies their session and the saved jobs are in turn order.
        if(list.some(job=>!job.sourceKey)){
          if(!sessions.has(projectId)){
            const ids=new Map()
            for(const [name,heads] of Object.entries(state.heads))for(const head of Object.values(heads))
              if(head.session)ids.set(chatId(projectId,name,head.session),head.session)
            sessions.set(projectId,ids)
          }
          const session=sessions.get(projectId).get(id)
          if(session)for(const [turn,job] of list.entries())job.sourceKey??={tool,session,turn}
        }
        const last=list.reduce((last,job)=>!last||job.date>=last.date?job:last,undefined)
        addChat({id,projectId,tool,jobs:new Map(list.map(job=>[job.id,job])),seen:new Set(seen),last})
        rows.push(...list)
      }catch{chats.delete(id);damaged.add(id)}
    }
    // Their logs are read from the start again.
    if(damaged.size)for(const [projectId,tools] of Object.entries(state.projects))for(const [tool,link] of Object.entries(tools))
      for(const key of Object.keys(link.files)){
        const id=chatId(projectId,tool,state.heads[tool]?.[key]?.session)
        if(damaged.has(id)){delete link.files[key];delete link.sessions?.[id]}
      }
    // These files are the only place such tasks are kept in.
    if(rows.length||jobs.some(isLinked))replaceJobs(mergeByDate(jobs.filter(job=>!isLinked(job)),rows))
  }
  loadChats()

  // Logs and folders this computer does not let Anthias read.
  function fault(tool,path,error){
    if(gone(error))faults.get(tool)?.delete(path)
    else (faults.get(tool)??faults.set(tool,new Set()).get(tool)).add(path)
  }
  async function look(tool,{dir,level,more},budget){
    const {holds,own}=SOURCES[tool],{dirs,logs}=holds(level),found={dirs:[],logs:[]}
    const directory=more??await files.opendir(dir)
    try{
      while(budget.files>0){
        const entry=await directory.read()
        if(!entry)break
        budget.files--
        if(logs&&entry.isFile()&&own(entry.name))found.logs.push(join(dir,entry.name))
        else if(dirs&&entry.isDirectory())found.dirs.push({dir:join(dir,entry.name),level:level+1})
      }
      if(!budget.files)found.more=directory
    }finally{
      if(!found.more)await directory.close()
    }
    return found
  }

  // Before consent, a read past the newline would expose the next message.
  // Read one byte at a time and yield between short batches. Only the
  // metadata goes into the header cache, never a message.
  async function readHead(tool,path,size,budget,following,pending=headers){
    let head=pending.get(path)
    if(!head||head.at>size)head={at:0,parts:[]}
    if(!following&&head.at>=MAX_HEAD)return {limited:true}
    const handle=await files.open(path,'r')
    let began=performance.now()
    try{
      while(head.at<size&&budget.bytes>0){
        if(head.at>=MAX_HEAD){
          if(!following){pending.set(path,head);return {limited:true}}
          // The first message itself can be very long. Once enabled, read
          // its remaining chunks with the same bounded parser as the body.
          const length=Math.min(STEP,size-head.at,budget.bytes)
          const {buffer,bytesRead}=await handle.read(Buffer.allocUnsafe(length),0,length,head.at)
          if(!bytesRead)break
          const end=buffer.subarray(0,bytesRead).indexOf(10)
          budget.bytes-=bytesRead
          head.at+=bytesRead
          if(!head.tail){
            head.tail={held:[],length:0}
            for(const part of head.parts)addPart(head.tail,part)
            head.parts=[]
          }
          addPart(head.tail,buffer.subarray(0,end<0?bytesRead:end))
          if(end<0)continue
        }else{
          const index=head.at%4096
          if(!index)head.parts.push(Buffer.allocUnsafe(4096))
          const buffer=head.parts.at(-1)
          if(!fs.readSync(handle.fd,buffer,index,1,head.at))break
          if(index%128===127&&performance.now()-began>=SLICE){
            await pause()
            began=performance.now()
          }
          budget.bytes--
          head.at++
          if(buffer[index]!==10)continue
        }
        pending.delete(path)
        let entry
        const line=head.tail?Buffer.concat(head.tail.compact.result):Buffer.concat(head.parts,head.at)
        try{entry=JSON.parse(line.toString('utf8'))}catch{return {none:true}}
        const meta=isObject(entry)&&SOURCES[tool].head(entry)
        if(meta===undefined)return {unknown:true}
        return metadata(meta,entry,path)
      }
      pending.set(path,head)
      if(head.at<size)return null
      return {size}
    }finally{await handle.close()}
  }
  // A Claude log can start with a mode change without a cwd. After the
  // project is enabled, look for its first cwd within the header limit.
  async function findFolder(tool,path,size,budget,allowed){
    const handle=await files.open(path,'r')
    let tail=headers.get(path)??{at:0,held:[],length:0}
    try{
      while(tail.at<Math.min(size,MAX_HEAD)&&budget.bytes>0){
        if(!allowed())return {unknown:true}
        const length=Math.min(STEP,MAX_HEAD-tail.at,size-tail.at,budget.bytes)
        const {buffer,bytesRead}=await handle.read(Buffer.allocUnsafe(length),0,length,tail.at)
        if(!bytesRead)break
        budget.bytes-=bytesRead
        tail.at+=bytesRead
        const chunk=buffer.subarray(0,bytesRead)
        let from=0,end
        while((end=chunk.indexOf(10,from))!==-1){
          const line=Buffer.concat([...tail.held,chunk.subarray(from,end)])
          tail.held=[]
          from=end+1
          let entry
          try{entry=JSON.parse(line.toString('utf8'))}catch{continue}
          const meta=isObject(entry)&&SOURCES[tool].head(entry)
          if(meta===undefined)continue
          headers.delete(path)
          return metadata(meta,entry,path)
        }
        if(from<bytesRead)tail.held.push(chunk.subarray(from))
        await pause()
      }
      if(tail.at===MAX_HEAD){headers.delete(path);return {none:true}}
      headers.set(path,tail)
      return tail.at<size?null:{unknown:true,size}
    }finally{await handle.close()}
  }
  function metadata(meta,entry,path){
    if(!meta)return {none:true}
    const started=Date.parse(entry.timestamp)
    return {cwd:meta.cwd,session:typeof meta.session==='string'&&meta.session||basename(path,'.jsonl'),at:Number.isFinite(started)?started:0}
  }
  async function examine(tool,path,budget,following=false){
    const key=short(path),heads=headsOf(tool),{size,mtimeMs}=await files.stat(path)
    if(enabledFor(tool).some(({id})=>state.projects[id]?.[tool]?.files[key]?.offset>size))delete heads[key]
    let head=heads[key]
    if(!head||head.size!==undefined&&head.size!==size&&!head.unknown){
      head=await readHead(tool,path,size,budget,following)
      if(!head)return null
      if(!head.limited)heads[key]=head
      if(enabledFor(tool).length)moved=true
    }
    // Only Claude's project directory can identify a linked folder when
    // the first line has no cwd. Never probe another folder's messages.
    if(following&&head.unknown&&head.size!==size&&tool==='claude'){
      const dir=same(basename(dirname(path)))
      const allowed=()=>enabledFor(tool).some(({root})=>{
        const prefix=same(root.replace(/[^a-zA-Z0-9]/g,'-'))
        return dir===prefix||dir.startsWith(prefix+'-')
      })
      if(allowed()){
        head=await findFolder(tool,path,size,budget,allowed)
        if(!head)return null
        heads[key]=head
        moved=true
      }
    }
    return {path,key,size,mtime:mtimeMs,head}
  }
  // Whether a log belongs to a project folder: its folder as written, or as it is on disk.
  async function belongs({cwd},root){
    if(!cwd)return false
    if(!real.has(cwd))real.set(cwd,await files.realpath(cwd).catch(()=>cwd))
    return [cwd,real.get(cwd)].some(dir=>{
      const rest=relative(same(root),same(dir))
      return !rest||rest!=='..'&&!rest.startsWith('..'+sep)&&!isAbsolute(rest)
    })
  }

  // Usage scans run independently of chat imports. Only a matching first
  // line grants access, and the switch must still be on at each body read.
  const usageHeaders={claude:new Map(),codex:new Map()}
  function usageScope(tool){
    const pending=usageHeaders[tool]
    if(!enabledFor(tool).length){pending.clear();return null}
    return async(path,size,budget)=>{
      if(!enabledFor(tool).length)return
      const head=await readHead(tool,path,size,budget,false,pending)
      if(!head)return null
      for(const project of enabledFor(tool)){
        if(await belongs(head,project.root)&&isOn(project.id,tool))
          return ()=>isOn(project.id,tool)
      }
    }
  }

  // How many conversations of this folder each tool has -> {claude:{status,count},codex:{…}}. `skipped` counts
  // logs and folders that could not be read. Whose they are is unknown.
  async function detect(root,tools=LINKED_TOOLS){
    const result={},budget={bytes:roundBytes,files:roundFiles}
    // Claude Code names each log folder after the working folder, and its first line has no cwd.
    // A log in such a folder whose first line has no cwd is counted by that name, without reading further.
    const prefixes=[...new Set([root,await files.realpath(root).catch(()=>root)].map(dir=>same(dir.replace(/[^a-zA-Z0-9]/g,'-'))))]
    const claudeFolder=path=>{
      const dir=same(basename(dirname(path)))
      return prefixes.some(prefix=>dir===prefix||dir.startsWith(prefix+'-'))
    }
    for(const tool of tools){
      const found=result[tool]={status:'missing',count:0},sessions=new Set(),queue=rootsOf(tool).map(dir=>({dir,level:0}))
      let skipped=0,denied=false
      while(queue.length&&budget.files&&budget.bytes){
        const item=queue.pop()
        budget.files--
        let inside
        try{inside=await look(tool,item,budget)}
        catch(error){
          if(gone(error))continue
          if(item.level)skipped++
          else denied=true
          continue
        }
        if(!item.level)found.status='ok'
        queue.push(...inside.dirs)
        if(inside.more){
          await inside.more.close()
          found.limited=true
        }
        for(const path of inside.logs)try{
          if(!budget.bytes){found.limited=true;break}
          const log=await examine(tool,path,budget)
          if(!log||log.head.limited){found.limited=true;break}
          if(log.head.unknown){
            if(tool==='claude'&&claudeFolder(path)){sessions.add(basename(path,'.jsonl'));continue}
            found.limited=true
          }
          if(await belongs(log.head,root))sessions.add(log.head.session)
        }catch(error){if(!gone(error))skipped++}
      }
      if(queue.length)found.limited=true
      if(denied&&found.status==='ok')skipped++
      else if(denied)found.status='unreadable'
      if(skipped)found.skipped=skipped
      found.count=sessions.size
    }
    return result
  }

  const names=new Map()
  async function collectNames(){
    names.clear()
    imports.clear()
    let began=performance.now()
    for(const job of jobs){
      indexImports(job)
      if(!names.has(job.projectId))names.set(job.projectId,new Set(['기본']))
      names.get(job.projectId).add(job.session)
      if(performance.now()-began>=SLICE){await pause();began=performance.now()}
    }
  }
  function title(projectId,text){
    const flat=text.replace(/[\x00-\x1f\s]+/g,' ').trim(),base=flat.length>TITLE?flat.slice(0,TITLE-1).trimEnd()+'…':flat
    if(!names.has(projectId))names.set(projectId,new Set(['기본']))
    const used=names.get(projectId)
    let name=base
    for(let n=2;used.has(name)||taken(projectId,name);n++)name=`${base} (${n})`
    used.add(name)
    return name
  }
  const clean=(text,max)=>{
    const masked=mask(text)
    return masked.length>max?masked.slice(0,max-1)+'…':masked
  }
  const cleanModel=model=>typeof model==='string'&&/^[\w.:/@[\]-]{1,80}$/.test(model)&&model||''

  // One model and one turn sequence per session, even when its logs are split.
  // Imported turns are anchors for new messages. Only the linked jobs are writable.
  function apply({project,tool,id,file,key,session,sequence},entry,start){
    const {source,label,agent}=SOURCES[tool],said=SOURCES[tool].read(entry)
    if(!said)return
    const model=cleanModel(said.model)
    if(model)sequence.model=model
    const text=said.user??said.reply?.trim()
    if(!text)return
    const stamp=Date.parse(entry.timestamp),at=Number.isFinite(stamp)?Math.min(stamp,now()):now()
    // The same for every copy of a line, whichever log of the session it is in.
    const line=typeof said.id==='string'&&said.id||short(Number.isFinite(stamp)?entry.timestamp+'\0'+text:key+'\0'+start)
    const turn=(line,prompt,at)=>{
      const job={id:file.turn=turnId(id,line),projectId:project.id}
      let chat=chats.get(id)
      const known=chat?.jobs.get(job.id)
      if(known){
        known.sourceKey??={tool,session,turn:sequence.next}
        sequence.next=Math.max(sequence.next,known.sourceKey.turn+1)
        return
      }
      if(sequence.copies[job.id]!==undefined)return
      const sourceKey=job.sourceKey={tool,session,turn:sequence.next++}
      const existing=imports.get(id)?.get(sourceKey.turn)
      if(existing){
        sequence.copies[job.id]=sourceKey.turn
        return
      }
      if(!chat)addChat(chat={id,projectId:project.id,tool,jobs:new Map(),seen:new Set()})
      // The user may have renamed or pinned the chat since.
      const before=chat.last??imports.get(id)?.values().next().value
      Object.assign(job,{session:before?.session??title(project.id,prompt||label+' 대화'),chat:true,source,client:{app:label},imported:true,synced:true,linked:{tool,chat:id},
        prompt,mode:agent,model:sequence.model||'',effort:'auto',remote:false,recover:false,date:at,started:at,finished:at,status:'완료',note:NO_REPLY,steps:[],
        ...(before?.pinned?{pinned:true}:{}),...(before?.archived?{archived:true}:{})})
      chat.jobs.set(job.id,job)
      if(!chat.last||chat.last.date<=at)chat.last=job
      // The shared list is newest first. Insert without rebuilding it for
      // every chunk, keeping the first turns of tied sessions in id order.
      let low=0,high=jobs.length
      while(low<high){
        const mid=(low+high)>>1,other=jobs[mid]
        if(compareJobs(other,job)<=0)low=mid+1
        else high=mid
      }
      jobs.splice(low,0,job)
      unsaved.add(id)
    }
    if(said.user){
      const prompt=clean(text,PROMPT)
      // Most slash commands change a setting and get no answer. They wait for one.
      if(said.command)file.command={line,prompt,at}
      else{delete file.command;turn(line,prompt,at)}
      return
    }
    if(chats.get(id)?.seen.has(short(line)))return
    if(file.command){
      const {command}=file
      delete file.command
      turn(command.line,command.prompt,command.at)
    }
    // A session can go on in another log, or begin with an attachment, which leaves no request.
    if(sequence.copies[file.turn]!==undefined)return
    if(!chats.get(id)?.jobs.has(file.turn)){
      const before=chats.get(id)?.last
      if(!before)return
      file.turn=before.id
    }
    const chat=chats.get(id),job=chat.jobs.get(file.turn)
    chat.seen.add(short(line))
    unsaved.add(id)
    const answer=[job.steps[0]?.text,mask(text)].filter(Boolean).join('\n\n')
    job.model=sequence.model||job.model
    job.finished=Math.max(job.finished,at)
    // The end of a long turn holds its conclusion.
    job.steps=[{name:agent,role:'대화',...(job.model?{model:job.model}:{}),status:'완료',started:job.started,finished:job.finished,
      text:answer.length>REPLY?'…'+answer.slice(1-REPLY):answer}]
    delete job.note
  }

  const imports=new Map()
  function indexImports(job){
    if(isLinked(job)||!turnKey(job))return
    const {tool,session,turn}=job.sourceKey,id=chatId(job.projectId,tool,session)
    if(!imports.has(id))imports.set(id,new Map())
    imports.get(id).set(turn,job)
  }
  function sessionState(link,id,file){
    const sessions=link.sessions??={}
    return sessions[id]??={model:file.model||'',next:file.offset?chats.get(id)?.jobs.size??0:0,copies:{}}
  }

  // Reads what was added to one log since the last time. Returns false if the round's share ended first.
  async function follow(project,tool,{path,key,size,head},budget){
    const link=linkOf(project.id,tool),id=chatId(project.id,tool,head.session),place=project.id+' '+key
    if(link.dropped[id])return true
    let file=link.files[key]??={offset:0},tail=tails.get(place)
    if(size<Math.max(file.offset,tail?.at??0)){
      file=link.files[key]={offset:0}
      tail=undefined
    }
    // After a restart, or with nothing held, the stored place is where to go on.
    if(tail?.start!==file.offset)tail={start:file.offset,at:file.offset,held:[],length:0}
    if(size===tail.at)return true
    tails.delete(place)
    // The switch may be turned off, or the chat deleted, while the log is being read.
    const live=()=>!stopped&&state.projects[project.id]?.[tool]===link&&!link.dropped[id]&&isOn(project.id,tool)
    const {wanted,unwanted}=SOURCES[tool]
    const sequence=sessionState(link,id,file),session=head.session
    const handle=await files.open(path,'r')
    try{
      while(tail.at<size){
        if(budget.bytes<=0)return false
        const length=Math.min(STEP,size-tail.at,budget.bytes),{bytesRead,buffer}=await handle.read(Buffer.allocUnsafe(length),0,length,tail.at)
        if(!bytesRead||!live())return true
        budget.bytes-=bytesRead
        moved=true
        const base=tail.at,chunk=buffer.subarray(0,bytesRead)
        let from=0,end,began=performance.now()
        while((end=chunk.indexOf(10,from))!==-1){
          const part=chunk.subarray(from,end),start=file.offset
          addPart(tail,part)
          const line=tail.compact?Buffer.concat(tail.compact.result):
            tail.held.length===1?part:Buffer.concat(tail.held)
          from=end+1
          delete file.skipping
          file.offset=base+from
          tail={start:file.offset,at:file.offset,held:[],length:0}
          if(line&&wanted.some(word=>line.includes(word))&&!unwanted.some(word=>line.includes(word)))try{
            const entry=JSON.parse(line.toString('utf8'))
            if(isObject(entry))apply({project,tool,id,file,key,session,sequence},entry,start)
          }catch{} // Not a whole line of JSON, or not in a known form.
          if(performance.now()-began<SLICE)continue
          await pause()
          if(!live())return true
          began=performance.now()
        }
        tail.at=base+bytesRead
        if(from<bytesRead)addPart(tail,chunk.subarray(from))
        await pause()
        if(!live())return true
      }
      return true
    }finally{
      if(tail.at>tail.start&&state.projects[project.id]?.[tool]===link)tails.set(place,tail)
      await handle.close()
    }
  }

  // The chat with the latest message first, and the logs of one chat in the order they were begun, so that its
  // first request names it.
  async function orderLogs(ready){
    const last=new Map(),logs=[],first=new Map(),ties=new Map()
    let began=performance.now()
    for(const log of ready.values()){
      const {head,mtime}=log
      last.set(head.session,Math.max(mtime,last.get(head.session)??0))
      first.set(head.session,Math.min(head.at,first.get(head.session)??Infinity))
      logs.push(log)
      if(performance.now()-began>=SLICE){await pause();began=performance.now()}
    }
    // Equal first timestamps share a priority even if one file was copied
    // later. The session id then decides which chat gets the unsuffixed name.
    for(const [session,time] of first)if(time)
      ties.set(time,Math.max(ties.get(time)??0,last.get(session)))
    const priority=session=>ties.get(first.get(session))??last.get(session)
    const order=(a,b)=>priority(b.head.session)-priority(a.head.session)||
      (a.head.session<b.head.session?-1:a.head.session>b.head.session?1:a.head.at-b.head.at||(a.path<b.path?-1:1))
    return logs.sort(order).reverse()
  }
  async function work(tool,queue,budget){
    while(!stopped&&budget.bytes>0&&budget.files>0&&enabledFor(tool).length){
      if(queue.dirs.length){
        const item=queue.dirs.shift()
        if(!item.more)budget.files--
        try{
          const {dirs,logs,more}=await look(tool,item,budget)
          if(more)queue.dirs.unshift({...item,more})
          faults.get(tool)?.delete(item.dir)
          queue.dirs.push(...dirs)
          for(const path of logs){
            queue.logs.add(path)
            queue.listed.add(short(path))
          }
        }catch(error){
          fault(tool,item.dir,error)
          if(!gone(error))queue.partial=true
        }
      }else if(queue.logs.size){
        const [path]=queue.logs
        queue.logs.delete(path)
        budget.files--
        try{
          const log=await examine(tool,path,budget,true)
          if(!log){queue.logs.add(path);return}
          faults.get(tool)?.delete(path)
          queue.listed.add(log.key)
          for(const project of enabledFor(tool))if(await belongs(log.head,project.root)){
            queue.ready.set(path,log)
            ;(recent.get(tool)??recent.set(tool,new Map()).get(tool)).set(path,log.mtime)
            break
          }
        }catch(error){fault(tool,path,error)}
      }else if(queue.ready.size){
        if(!queue.ordered?.length){
          await collectNames()
          queue.ordered=await orderLogs(queue.ready)
        }
        const log=queue.ordered.at(-1)
        if(log!==queue.ready.get(log.path)){queue.ordered.pop();continue}
        budget.files--
        let done=true
        try{
          for(const project of enabledFor(tool))if(await belongs(log.head,project.root))done=await follow(project,tool,log,budget)&&done
        }catch(error){fault(tool,log.path,error)}
        if(done){
          queue.ordered.pop()
          if(queue.ready.get(log.path)===log)queue.ready.delete(log.path)
        }
      }else{
        // Logs that are gone need no place any more.
        if(queue.full&&queue.listed.size&&!queue.partial)for(const map of [headsOf(tool),...Object.values(state.projects).map(tools=>tools[tool]?.files??{})])
          for(const key in map){
            if(!queue.listed.has(key)){delete map[key];moved=true}
            if(--budget.files<=0){await pause();budget.files=roundFiles}
          }
        if(!noted.has(tool))moved=true
        const again=queue.again
        queues.delete(tool)
        if(again)add(tool,true)
        return
      }
    }
  }
  async function round(){
    const budget={bytes:roundBytes,files:roundFiles}
    for(const [tool,queue] of [...queues]){
      if(enabledFor(tool).length)await work(tool,queue,budget)
      else{closeDirs(tool);queues.delete(tool)}
    }
    const changed=unsaved.size>0
    if(!stopped&&(changed||moved))await persist()
    if(changed)onChange()
  }
  // `logs` is true for all of them.
  function add(tool,logs){
    let queue=queues.get(tool)
    if(!queue)queues.set(tool,queue={dirs:[],logs:new Set(),ready:new Map(),listed:new Set()})
    if(logs!==true)for(const path of logs)queue.logs.add(path)
    else if(queue.full)queue.again=true
    else{
      queue.full=true
      queue.dirs.push(...rootsOf(tool).map(dir=>({dir,level:0})))
    }
  }
  // One round at a time.
  const drain=()=>running??=(async()=>{
    try{await round()}catch(error){
      // For example a full disk. The next round writes again.
      console.error('Claude Code/Codex 대화를 저장하지 못했습니다: '+(error?.code||error?.name))
    }finally{running=undefined}
  })()
  function schedule(ms){
    if(!active||timer)return
    timer=setTimeout(async()=>{
      await drain()
      timer=undefined
      if(queues.size)schedule(PAUSE)
    },ms)
    timer.unref?.()
  }

  function closeDirs(tool){
    for(const item of queues.get(tool)?.dirs??[])if(item.more)void item.more.close().catch(()=>{})
  }
  function closeWatchers(tool){
    for(const watcher of watchers.get(tool)||[])try{watcher.close()}catch{}
    watchers.delete(tool)
  }
  function watchTool(tool){
    if(!active||watchers.has(tool)||unwatchable.has(tool)||!['darwin','win32'].includes(platform))return
    const open=[],fail=()=>{
      unwatchable.add(tool)
      for(const watcher of open)try{watcher.close()}catch{}
      closeWatchers(tool)
    }
    try{
      for(const root of rootsOf(tool)){
        if(!fs.existsSync(root))continue
        const watcher=watch(root,{recursive:true,persistent:false},(event,name)=>{
          if(!name)add(tool,true)
          else{
            const file=String(name)
            if(!SOURCES[tool].own(basename(file))||!SOURCES[tool].holds(file.split(/[\\/]/).length-1).logs)return
            add(tool,[join(root,file)])
          }
          schedule(debounce)
        })
        watcher.on('error',fail)
        open.push(watcher)
      }
      if(open.length)watchers.set(tool,open)
    }catch{fail()}
  }
  async function poll(){
    polls++
    for(const tool of LINKED_TOOLS){
      if(!enabledFor(tool).length)continue
      watchTool(tool)
      // Some systems report a change only when the log is closed, so the ones in use are looked at as well.
      if(!watchers.has(tool)||polls%FULL_EVERY===0)add(tool,true)
      else{
        const paths=[],cutoff=now()-RECENT
        let began=performance.now()
        for(const [path,at] of recent.get(tool)??[]){
          if(at>=cutoff)paths.push(path)
          if(performance.now()-began>=SLICE){await pause();began=performance.now()}
        }
        if(!stopped&&enabledFor(tool).length)add(tool,paths)
      }
    }
    schedule(0)
  }
  // After a switch or the project list changed.
  function refresh(){
    let any=false
    for(const tool of LINKED_TOOLS){
      if(!enabledFor(tool).length){
        closeWatchers(tool)
        closeDirs(tool)
        for(const map of [queues,recent,faults])map.delete(tool)
        continue
      }
      any=true
      add(tool,true)
      watchTool(tool)
    }
    if(!active)return
    if(any&&!poller){poller=setInterval(poll,pollEvery);poller.unref?.()}
    if(!any){clearInterval(poller);poller=undefined}
    if(any)schedule(0)
  }

  const chatsOf=(projectId,tool)=>groups.get(groupKey(projectId,tool))??new Set()
  // Takes chats out of memory at once, then off the disk.
  async function forget(ids){
    for(const id of ids){
      const chat=chats.get(id)
      if(chat)chatsOf(chat.projectId,chat.tool).delete(id)
      chats.delete(id)
      unsaved.delete(id)
    }
    moved=true
    await persist()
    await onDisk(async()=>{for(const id of ids)if(!chats.has(id))await files.rm(chatFile(id),{force:true})})
  }
  return {detect,refresh,indexImports,usageScope,
    count:(projectId,tool)=>chatsOf(projectId,tool).size,
    // The chats themselves, to be read only -> [{id,jobs:Map,last}].
    chats:(projectId,tool)=>[...chatsOf(projectId,tool)].map(id=>chats.get(id)),
    // Which tools have logs that cannot be read at the moment -> {claude:2}.
    problems:()=>Object.fromEntries([...faults].filter(([,paths])=>paths.size).map(([tool,paths])=>[tool,paths.size])),
    // Reads everything that is waiting, for tests and for a first look.
    async scan(){
      refresh()
      do await drain();while(queues.size&&!stopped)
    },
    // Takes the chats of one tool out of a project -> how many. They are read anew if it is turned on again.
    async remove(projectId,tool){
      const ids=chatsOf(projectId,tool),count=ids.size
      let began=performance.now()
      for(let end=jobs.length;end>0;){
        let start=end
        while(start&&ids.has(jobs[start-1].linked?.chat))start--
        if(start<end)jobs.splice(start,end-start)
        end=start-1
        if(performance.now()-began>=SLICE){await pause();began=performance.now()}
      }
      groups.delete(groupKey(projectId,tool))
      if(state.projects[projectId])delete state.projects[projectId][tool]
      await forget(ids)
      return count
    },
    // A chat the user deleted stays deleted, whatever is written to its log.
    async drop(rows){
      for(const job of rows)if(turnKey(job)&&!isLinked(job)){
        const {tool,session,turn}=job.sourceKey
        imports.get(chatId(job.projectId,tool,session))?.delete(turn)
      }
      const ids=new Set()
      for(const {projectId,linked} of rows)if(linked){
        linkOf(projectId,linked.tool).dropped[linked.chat]=true
        ids.add(linked.chat)
      }
      if(ids.size)await forget(ids)
    },
    // Stores what the user changed about tasks of these chats, such as their name.
    async keep(rows){
      for(const {linked} of rows)if(chats.has(linked?.chat))unsaved.add(linked.chat)
      if(unsaved.size)await persist()
    },
    start(){if(!active&&!stopped){active=true;refresh()}},
    stop(){
      stopped=true
      active=false
      clearTimeout(timer)
      clearInterval(poller)
      for(const tool of LINKED_TOOLS){closeWatchers(tool);closeDirs(tool)}
    }
  }
}
