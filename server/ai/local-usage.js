// Token use per model on this PC, split into Anthias and direct use.
// Only model ids, token counts, times and message ids are taken from the CLI logs. Message ids and file
// paths are kept as short hashes. Nothing here leaves the computer except through /state for the owner.
import {createHash} from 'node:crypto'
import {readFileSync,renameSync,writeFileSync} from 'node:fs'
import {open,readFile,readdir,stat} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {EFFORT_SUFFIX} from './catalog.js'
import {SKIP,isSynced} from './metrics.js'
import {adapters,invocation} from '../../providers/index.js'

const VERSION=1,DAY=86400000,WEEKS=4
const CHUNK=1<<20,MAX_LINE=16<<20,MAX_JSON=16<<20
const names=Object.keys(adapters)
const short=text=>createHash('sha256').update(text).digest('base64url').slice(0,14)
const count=n=>Number.isSafeInteger(n)&&n>=0
const time=v=>typeof v==='string'?Date.parse(v):Number.isFinite(v)?v<1e12?v*1000:v:NaN

// Claude and Codex run without saving a session when Anthias starts them, so their logs hold direct use only.
const logsAnthias=Object.fromEntries(names.map(name=>[name,
  !invocation(name).some(arg=>arg==='--no-session-persistence'||arg==='--ephemeral')]))

// The id Anthias records as step.model: no context-size tag, and no effort suffix for Gemini.
export function modelId(name,raw){
  if(typeof raw!=='string')return 'unknown'
  const ids=raw.split(',').map(part=>{
    const id=part.trim().replace(/\[[^\]]*\]$/,'')
    return name==='Gemini'?id.replace(EFFORT_SUFFIX,''):id
  })
  return ids.every(id=>/^[\w.:/@-]{1,80}$/.test(id))?ids.join(', '):'unknown'
}

function dayKey(at){
  const d=new Date(at)
  return [d.getFullYear(),d.getMonth()+1,d.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
}
// The last seven days, and four weeks that start on Monday like the dashboard's "이번 주".
function calendar(now){
  const d=new Date(now),y=d.getFullYear(),m=d.getMonth(),today=d.getDate()
  const at=offset=>new Date(y,m,today+offset)
  const monday=-((d.getDay()+6)%7)
  const week=start=>Array.from({length:7},(_,i)=>dayKey(at(start+i)))
  return {start:at(monday-7*(WEEKS-1)).getTime(),days:week(-6),
    weeks:Array.from({length:WEEKS},(_,i)=>week(monday-7*(WEEKS-1-i)))}
}

async function entries(dir){
  try{return await readdir(dir,{withFileTypes:true})}
  catch(error){
    if(['ENOENT','ENOTDIR'].includes(error.code))return []
    throw error
  }
}
const folders=async dir=>(await entries(dir)).filter(e=>e.isDirectory()).map(e=>join(dir,e.name))
const logs=async dir=>(await entries(dir)).filter(e=>e.isFile()&&e.name.endsWith('.jsonl')).map(e=>join(dir,e.name))
const each=async(list,read)=>{
  const found=[]
  for(const item of list)found.push(...await read(item))
  return found
}

/* One reader per CLI. `files` lists the logs, `wanted` skips other lines before they are parsed, and `line`
   (or `json` for a file that is rewritten as a whole) reports usage. `add` takes a key that is the same each
   time a call is logged. Tokens are counted the way usage.js records them for a step, so that both can be
   compared: input includes cached tokens, except for Gemini. Returning false counts as malformed. */
const readers={
  Claude:{
    roots:(home,env)=>[env.CLAUDE_CONFIG_DIR,join(home,'.claude')].filter(Boolean).map(dir=>join(dir,'projects')),
    // Subagents write the same lines one level down, in <project>/<session>/subagents.
    files:async root=>each(await folders(root),async project=>[...await logs(project),
      ...await each(await folders(project),session=>logs(join(session,'subagents')))]),
    wanted:line=>line.includes('"assistant"')&&line.includes('"usage"'),
    line(e,add){
      if(e?.type!=='assistant'||e.message?.model==='<synthetic>')return
      const {id,model,usage:u}=e.message??{}
      const read=u?.cache_read_input_tokens??0,write=u?.cache_creation_input_tokens??0
      if(![u?.input_tokens,u?.output_tokens,read,write].every(count))return false
      return add(id||[e.timestamp,u.input_tokens,u.output_tokens].join(),e.timestamp,model,
        u.input_tokens+read+write+u.output_tokens,read)
    }
  },
  Codex:{
    roots:(home,env)=>[env.CODEX_HOME,join(home,'.codex')].filter(Boolean).map(dir=>join(dir,'sessions')),
    files:async root=>{
      const walk=async(dir,depth)=>[
        ...(await logs(dir)).filter(file=>/[\\/]rollout-[^\\/]*$/.test(file)),
        ...(depth?await each(await folders(dir),sub=>walk(sub,depth-1)):[])]
      return walk(root,4)
    },
    wanted:line=>line.includes('"token_count"')||line.includes('"turn_context"'),
    line(e,add,file){
      if(e?.type==='turn_context'){
        file.model=modelId('Codex',e.payload?.model)
        return
      }
      if(e?.type!=='event_msg'||e.payload?.type!=='token_count'||!e.payload.info)return
      const {last_token_usage:u,total_token_usage:sum}=e.payload.info
      const cached=u?.cached_input_tokens??0
      if(![u?.input_tokens,u?.output_tokens,cached].every(count))return false
      // The same reading is logged again when only the limits changed. The running total shows that.
      const total=sum&&[sum.input_tokens,sum.output_tokens].join()
      if(total&&total===file.total)return
      file.total=total
      return add([e.timestamp,u.input_tokens,u.output_tokens].join(),e.timestamp,file.model,u.input_tokens+u.output_tokens,cached)
    }
  },
  Grok:{
    roots:home=>[join(home,'.grok','agent-host','sessions')],
    files:async root=>(await folders(root)).map(dir=>join(dir,'usage.json')),
    json(data,add,file,id){
      if(!Array.isArray(data?.turns))return false
      let ok=true
      for(const turn of data.turns){
        if(!turn?.endedAt)continue
        const models=Object.entries(turn.modelUsage??{})
        for(const [model,u] of models.length?models:[[turn.primaryModelId,turn]]){
          const cached=u?.cachedReadTokens??0,write=u?.cacheCreationTokens??0
          if(![u?.inputTokens,u?.outputTokens,cached,write].every(count)){ok=false;continue}
          // Unlike the CLI's stream (cacheSeparate), this file already has cache reads in inputTokens, so adding
          // them would count them twice. totalTokens tells whether any cache was left out of the input.
          const plain=u.inputTokens+u.outputTokens,total=u.totalTokens
          const tokens=count(total)&&total>plain&&total<=plain+cached+write?total:plain
          if(add([id,turn.endedAt,model].join(),turn.endedAt,model,tokens,cached)===false)ok=false
        }
      }
      return ok
    }
  },
  Gemini:{
    roots:home=>[join(home,'.gemini','antigravity-cli','brain')],
    files:async root=>(await folders(root)).map(dir=>join(dir,'.system_generated','logs','transcript.jsonl')),
    wanted:line=>line.includes('"PLANNER_RESPONSE"'),
    line(e,add,file,id){
      if(e?.source!=='MODEL'||e.type!=='PLANNER_RESPONSE')return
      const cached=e.cache_read_tokens??0
      if(![e.input_tokens,e.output_tokens,cached].every(count))return false
      // Anthias records Gemini input as total_tokens - output_tokens (providers/gemini.js), which includes
      // cache reads. This log lists them apart, so they are added to match.
      return add([id,e.created_at,e.input_tokens,e.output_tokens].join(),e.created_at,e.model,
        e.input_tokens+cached+e.output_tokens,cached)
    }
  }
}

// Reads whole lines from file.offset on. A line that is still being written waits for the next scan.
async function readLines(path,file,size,budget,use){
  const handle=await open(path,'r')
  try{
    const buffer=Buffer.allocUnsafe(CHUNK)
    let position=file.offset,held=[],length=0
    while(position<size){
      const {bytesRead}=await handle.read(buffer,0,Math.min(CHUNK,size-position),position)
      if(!bytesRead)break
      budget.bytes-=bytesRead
      const chunk=buffer.subarray(0,bytesRead)
      let from=0,end
      while((end=chunk.indexOf(10,from))!==-1){
        length+=end-from
        if(length<=MAX_LINE)use(Buffer.concat([...held,chunk.subarray(from,end)]).toString('utf8'))
        held=[];length=0
        from=end+1
        file.offset=position+from
      }
      length+=bytesRead-from
      // An oversized line is skipped without being kept in memory.
      if(length<=MAX_LINE)held.push(Buffer.from(chunk.subarray(from)))
      else held=[]
      position+=bytesRead
      if(budget.bytes<=0&&from)return position>=size
    }
    return true
  }finally{await handle.close()}
}

const object=v=>v&&typeof v==='object'&&!Array.isArray(v)
function load(path){
  try{
    const saved=JSON.parse(readFileSync(path,'utf8'))
    if(saved?.version===VERSION&&['files','days','seen','skipped'].every(key=>object(saved[key])))return saved
  }catch{} // The logs are read again.
  return {version:VERSION,files:{},days:{},seen:{},skipped:{}}
}

export function createLocalUsage({path,home=homedir(),env=process.env,now=Date.now,
  every=600000,continueAfter=1000,maxBytes=64<<20,cacheFor=5000}){
  const state=load(path)
  let sources={},scannedAt=null,running,timer,active=false,cached

  // state.days[day]['Claude claude-opus-5-6'] = [tokens, cached]
  function record(name,start,limit){
    return (key,stamp,model,tokens,cache)=>{
      const at=time(stamp)
      if(!Number.isFinite(at))return false
      if(at<start||at>limit||!tokens)return
      const id=short(name+'\0'+key)
      let day=Object.keys(state.seen).find(d=>Object.hasOwn(state.seen[d],id))
      const before=day?state.seen[day][id]:[0,0]
      if(tokens<=before[0])return
      day??=dayKey(at)
      ;(state.seen[day]??={})[id]=[tokens,cache]
      const row=(state.days[day]??={})[name+' '+modelId(name,model)]??=[0,0]
      row[0]+=tokens-before[0]
      row[1]+=cache-before[1]
    }
  }

  async function scanOne(name,start,budget,present){
    const reader=readers[name],result={status:'missing'},files=[]
    for(const root of new Set(reader.roots(home,env).map(dir=>resolve(dir)))){
      try{
        await readdir(root)
        if(result.status==='missing')result.status='ok'
        files.push(...await reader.files(root))
      }catch(error){
        if(!['ENOENT','ENOTDIR'].includes(error.code))result.status='unreadable'
      }
    }
    let failed=0,pending=false
    const changed=[]
    for(const file of files)try{
      const info=await stat(file)
      if(!info.isFile()||info.mtimeMs<start)continue
      const id=short(file),known=state.files[id]
      present.add(id)
      if(known?.size!==info.size||known.mtime!==info.mtimeMs)changed.push({file,id,size:info.size,mtime:info.mtimeMs})
    }catch(error){if(error.code!=='ENOENT')failed++}
    const add=record(name,start,now()+DAY)
    const skip=()=>{state.skipped[name]=(state.skipped[name]||0)+1}
    const use=(parse,...rest)=>{
      try{if(parse(...rest)===false)skip()}catch{skip()}
    }
    // Newest first, so today's use appears before a long history has been read.
    for(const {file,id,size,mtime} of changed.sort((a,b)=>b.mtime-a.mtime)){
      if(budget.bytes<=0){pending=true;break}
      try{
        let known=state.files[id],done=true
        // A shorter file was replaced. Its calls are recognized by their keys and not counted again.
        if(!known||size<known.offset)known=state.files[id]={offset:0}
        if(reader.json){
          budget.bytes-=size
          if(size>MAX_JSON)skip()
          else{
            const text=await readFile(file,'utf8')
            use(()=>reader.json(JSON.parse(text),add,known,id))
          }
        }else done=await readLines(file,known,size,budget,line=>{
          if(reader.wanted(line))use(()=>reader.line(JSON.parse(line),add,known,id))
        })
        budget.changed=true
        if(done)Object.assign(known,{size,mtime})
        else pending=true
      }catch(error){if(error.code!=='ENOENT')failed++}
    }
    if(pending&&result.status==='ok')result.status='reading'
    if(failed)result.failed=failed
    return result
  }

  async function read(){
    const startedAt=now(),{start}=calendar(startedAt),budget={bytes:maxBytes,changed:false},present=new Set(),next={}
    for(const name of names)next[name]=await scanOne(name,start,budget,present)
    const first=dayKey(start)
    for(const days of [state.days,state.seen])for(const day of Object.keys(days))if(day<first){
      delete days[day]
      budget.changed=true
    }
    for(const id of Object.keys(state.files))if(!present.has(id)){
      delete state.files[id]
      budget.changed=true
    }
    if(budget.changed)try{
      writeFileSync(path+'.tmp',JSON.stringify(state),{mode:0o600})
      renameSync(path+'.tmp',path)
    }catch{} // Without the file, the next start reads the logs again.
    sources=next
    scannedAt=startedAt
    cached=undefined
    return Object.values(next).some(source=>source.status==='reading')
  }
  const scan=()=>running??=read().finally(()=>{running=undefined})

  async function loop(){
    let more=false
    try{more=await scan()}catch{}
    if(!active)return
    timer=setTimeout(loop,more?continueAfter:every)
    timer.unref?.()
  }

  function anthias(jobs,first){
    const days={}
    for(const job of Array.isArray(jobs)?jobs:[]){
      if(isSynced(job))continue
      for(const step of Array.isArray(job?.steps)?job.steps:[]){
        if(!step||step.role==='user'||SKIP.has(step.status)||!names.includes(step.name))continue
        const at=step.finished
        // A call that ended after the last scan is not in the logs that were read.
        if(!Number.isFinite(at)||logsAnthias[step.name]&&sources[step.name]?.status==='ok'&&at>scannedAt)continue
        const day=dayKey(at)
        if(day<first)continue
        const row=(days[day]??={})[step.name+' '+modelId(step.name,step.model)]??=[0,0,0]
        const {input,output,cached:cache}=step.usage??{}
        if(Number.isFinite(input)&&Number.isFinite(output)){
          row[0]+=Math.max(0,input)+Math.max(0,output)
          row[1]+=Number.isFinite(cache)?Math.max(0,cache):0
        }else row[2]++
      }
    }
    return days
  }

  function summary(jobs){
    const at=now()
    if(cached&&at-cached.at<cacheFor)return cached.value
    const {start,days,weeks}=calendar(at),own=anthias(jobs,dayKey(start))
    const sum=(source,list,key,size)=>{
      const result=Array(size).fill(0)
      for(const day of list)source[day]?.[key]?.forEach((n,i)=>{result[i]+=n})
      return result
    }
    const cell=(name,key,list)=>{
      const [logged,loggedCache]=sum(state.days,list,key,2),[used,usedCache,unmeasured]=sum(own,list,key,3)
      if(!logged&&!used&&!unmeasured)return null
      const result={total:null,anthias:used,direct:null,cached:null}
      if(sources[name]?.status==='ok'){
        const apart=!logsAnthias[name]
        result.total=logged+(apart?used:0)
        result.direct=result.total-used
        result.cached=loggedCache+(apart?usedCache:0)
        if(result.direct<0)result.mismatch=true
      }
      if(unmeasured)result.unmeasured=unmeasured
      return result
    }
    const keys=new Set([state.days,own].flatMap(source=>weeks.flat().flatMap(day=>Object.keys(source[day]??{}))))
    const models=[...keys].sort().map(key=>{
      const split=key.indexOf(' '),name=key.slice(0,split)
      return {name,model:key.slice(split+1),daily:days.map(day=>cell(name,key,[day])),weekly:weeks.map(list=>cell(name,key,list))}
    })
    const value={scannedAt,days,weeks:weeks.map(([monday])=>monday),
      sources:Object.fromEntries(names.map(name=>[name,{status:'reading',...sources[name],
        ...(state.skipped[name]&&{skipped:state.skipped[name]})}])),models}
    cached={at,value}
    return value
  }

  return {scan,summary,
    start(){
      if(active)return
      active=true
      void loop()
    },
    stop(){
      active=false
      clearTimeout(timer)
    }
  }
}
