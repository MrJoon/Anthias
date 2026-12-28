import fs from 'node:fs'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {agents} from '../../providers/index.js'
import {categories} from '../../public/routing.js'
import {command} from '../platform/platform.js'
const exec=promisify(execFile)
function check(ok){if(!ok)throw Error('입력 및 작업 상태 확인 필요')}
function text(v,n,min=1){
  check(typeof v==='string'&&v.trim().length>=min&&v.length<=n&&!v.includes('\0'))
  return v.trim()
}
export function template(input){
  check(input&&input.version===1&&Object.keys(input).every(k=>['version','name','prompt','mode','strategy'].includes(k)))
  const {mode='Auto',strategy='balanced'}=input
  check(['Auto','Review','Parallel'].includes(mode)&&['balanced','quality','economy','quota'].includes(strategy))
  return {version:1,name:text(input.name,50),prompt:text(input.prompt,3200),mode,strategy}
}
export function hub(file){
  const db=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{}
  const save=()=>{
    fs.writeFileSync(file+'.tmp',JSON.stringify(db),{mode:0o600})
    fs.renameSync(file+'.tmp',file)
  }
  const get=id=>db[id]??={memory:'',roles:{},board:[],plugins:[],audit:[],timers:[]}
  function log(id,actor,event,ref){
    const p=get(id)
    p.audit.unshift({at:Date.now(),actor,event,ref})
    p.audit.length=Math.min(200,p.audit.length)
    save()
  }
  function update(id,body,actor,jobs,actorId){
    const p=get(id)
    const {action}=body
    let ref=body.id
    if(action==='experiment'){
      check(['score','Codex','Gemini'].includes(body.baseline)&&typeof body.active==='boolean')
      p.experiment={baseline:body.baseline,active:body.active}
    }else if(action==='connectors'){
      p.mcp=body.mcp||0
      p.ollama=body.ollama===true
    }else if(action==='settings'){
      const memory=text(body.memory,1800,0)
      const roles={}
      for(const [role,name] of Object.entries(body.roles)){
        check(Object.hasOwn(categories,role)&&Object.hasOwn(agents,name))
        roles[role]=name
      }
      const unknownLimit=body.unknownLimit??0
      check(Number.isInteger(unknownLimit)&&unknownLimit>=0&&unknownLimit<=500)
      Object.assign(p,{memory,roles,unknownLimit})
    }else if(action==='plugin'){
      const ext=template(body.plugin)
      check(p.plugins.length<30&&!p.plugins.some(x=>x.name===ext.name))
      ref=randomUUID()
      p.plugins.push({...ext,id:ref})
    }else if(action==='card'){
      const title=text(body.title,140),prompt=text(body.prompt,3600)
      const after=body.after||null
      check(p.board.length<100&&(!after||p.board.some(c=>c.id===after)))
      ref=randomUUID()
      p.board.push({id:ref,title,prompt,after})
    }else if(action==='timer'){
      const hours=Number(body.hours),count=Number(body.count),tokens=Number(body.tokens)
      check(p.timers.length<10&&[1,6,12,24,168].includes(hours)&&Number.isInteger(count)&&count>0&&count<=30&&Number.isInteger(tokens)&&tokens>=1000&&tokens<=1000000)
      ref=randomUUID()
      p.timers.push({id:ref,prompt:text(body.prompt,3600),tokens,hours,count,next:Date.now()+hours*3600000,actor,actorId})
    }else if(action==='accept'){
      const card=p.board.find(c=>c.id===ref)
      check(card&&jobs.some(j=>j.id===card.job&&j.status==='완료'))
      card.accepted=Date.now()
    }else if(action==='remove'){
      check(['board','plugins','timers'].includes(body.list))
      const list=p[body.list],index=list.findIndex(v=>v.id===ref)
      check(index>=0)
      if(body.list==='board')check(!list.some(c=>c.after===ref)&&!jobs.some(j=>j.id===list[index].job&&['대기열','실행 중'].includes(j.status)))
      list.splice(index,1)
    }else throw Error()
    log(id,actor,action,typeof ref==='string'?ref.slice(0,50):'')
    return {id:ref}
  }
  function launch(id,cardId,jobs,enqueue,actor){
    const p=get(id),card=p.board.find(c=>c.id===cardId)
    check(card&&!card.accepted&&(!card.after||p.board.some(c=>c.id===card.after&&c.accepted)))
    check(!jobs.some(j=>j.id===card.job&&['대기열','실행 중'].includes(j.status)))
    const job=enqueue(card.prompt,50000,actor,card.title)
    check(job)
    card.job=job.id
    log(id,actor,'run',card.id)
    return {id:job.id}
  }
  function group(id,ids,enqueue,actor){
    check(Array.isArray(ids)&&ids.length>=2&&ids.length<=5&&new Set(ids).size===ids.length)
    const board=get(id).board
    const cards=ids.map(key=>board.find(c=>c.id===key))
    const tasks=cards.map(c=>{
      check(c&&!c.accepted&&!c.job&&c.prompt.length<=2000)
      const index=ids.indexOf(c.after)
      check(!c.after||index>=0||board.some(b=>b.id===c.after&&b.accepted))
      return {title:c.title,prompt:c.prompt,dependsOn:index>=0?[index]:[]}
    })
    const prompt='선행 작업을 반영하여 다음 작업을 통합하세요.\n'+cards.map(c=>c.title).join('\n')
    const job=enqueue(prompt,100000,actor,'보드 묶음 작업',tasks)
    check(job)
    for(const c of cards)c.job=job.id
    log(id,actor,'group',job.id)
    return {id:job.id}
  }
  function tick(id,enqueue,valid,now=Date.now()){
    for(const t of get(id).timers){
      if(!t.count||t.next>now)continue
      if(!valid(t.actorId)){t.count=0;log(id,t.actor,'expired',t.id);continue}
      const old=t.next
      t.next=now+t.hours*3600000
      t.count--
      save()
      const job=enqueue(t.prompt,t.tokens,t.actor,'반복 작업')
      if(!job){t.count++;t.next=old;save();continue}
      log(id,t.actor,'scheduled',job.id)
    }
  }
  function charge(id,day=new Date().toDateString()){
    const p=get(id)
    if(!p.unknownLimit)return true
    if(p.usageDay!==day){p.usageDay=day;p.unknownCalls=0}
    if(p.unknownCalls>=p.unknownLimit)return false
    p.unknownCalls++
    save()
    return true
  }
  return {get,log,update,launch,group,tick,save,charge}
}

export async function github(root,kind,run=exec){
  const args=kind==='issues'?['issue','list','--limit','25','--json','number,title,url']:
    kind==='ci'?['run','list','--limit','20','--json','databaseId,displayTitle,conclusion,status,url,headBranch']:
    kind==='prs'?['pr','list','--limit','25','--json','number,title,url,headRefName']:null
  check(args)
  const {stdout}=await run('gh',args,{cwd:root,timeout:18000,maxBuffer:512000,env:{...process.env,GH_PROMPT_DISABLED:'1'}})
  return JSON.parse(stdout).map(v=>({name:v.title||v.displayTitle,number:v.number||v.databaseId,status:v.conclusion||v.status,branch:v.headBranch||v.headRefName,url:v.url}))
}

export async function environment(root){
  const checks=[['Node','package.json','node'],['Python','pyproject.toml','python3'],['Python','requirements.txt','python3'],['Java','pom.xml','java'],['Java','build.gradle','java'],['Go','go.mod','go'],['Rust','Cargo.toml','cargo'],['Docker','Dockerfile','docker'],['Docker','compose.yaml','docker']]
  const found=[]
  for(const [name,file,bin] of checks){
    if(!fs.existsSync(join(root,file)))continue
    let version=''
    try{
      const result=await exec(...command(bin,['--version']),{timeout:3500})
      version=(result.stdout||result.stderr).split('\n')[0].slice(0,100)
    }catch{}
    found.push({name,file,version})
  }
  return found
}

// Only the host configures loopback connectors. No arbitrary MCP tools or
// shell commands are accepted from a phone or an imported template.
export function connectorPort(value,blocked){
  check(Number.isInteger(value)&&value>=1024&&value<=65535&&!blocked.includes(value))
  return value
}
export async function resource(port,uri,blocked){
  const endpoint=new URL('http://127.0.0.1:'+connectorPort(port,blocked)+'/mcp')
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js')
  const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const client=new Client({name:'anthias',version:'1.0.0'})
  const transport=new StreamableHTTPClientTransport(endpoint,{
    fetch:(url,init)=>{
      check(new URL(url).href===endpoint.href)
      return fetch(url,{...init,redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(15000),...(init.signal?[init.signal]:[])])})
    }
  })
  try{
    await client.connect(transport,{timeout:10000})
    const {resources}=await client.listResources({},{timeout:10000})
    const rows=resources.slice(0,50).map(r=>({uri:r.uri,name:r.name}))
    if(!uri)return {rows}
    check(rows.some(r=>r.uri===uri))
    const result=await client.readResource({uri},{timeout:10000})
    const content=result.contents.map(c=>c.text||'').join('\n')
    return {text:text(content.slice(0,3000),3000)}
  }finally{await client.close().catch(()=>{})}
}

export async function localModel(body,request=fetch){
  const call=async(path,data)=>{
    const r=await request('http://127.0.0.1:11434/api/'+path,{method:data?'POST':'GET',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(90000)})
    check(r.ok)
    return r.json()
  }
  const models=(await call('tags')).models.map(m=>m.name).filter(n=>typeof n==='string'&&!/cloud/i.test(n))
  if(!body.model)return {models}
  check(models.includes(body.model))
  const result=await call('generate',{model:body.model,stream:false,prompt:text(body.prompt,4000),options:{num_predict:1600}})
  return {text:text(result.response,24000),input:result.prompt_eval_count,output:result.eval_count}
}

export async function githubDetail(root,kind,number,run=exec){
  check(Number.isSafeInteger(number)&&number>0)
  const args=kind==='issues'?['issue','view',String(number),'--json','title,body']:
    kind==='prs'?['pr','view',String(number),'--json','title,body,files']:
    kind==='ci'?['run','view',String(number),'--json','jobs']:null
  check(args)
  const {stdout}=await run('gh',args,{cwd:root,timeout:18000,maxBuffer:1024*1024,env:{...process.env,GH_PROMPT_DISABLED:'1'}})
  const result=JSON.parse(stdout)
  if(kind==='ci'){
    const failed=result.jobs.flatMap(j=>(j.steps||[]).filter(s=>s.conclusion==='failure').map(s=>j.name+' / '+s.name))
    return {text:failed.join('\n').slice(0,2800)||'실패 단계 없음'}
  }
  const files=(result.files||[]).slice(0,30).map(f=>f.path).join('\n')
  return {text:[result.title,result.body,files].filter(Boolean).join('\n').slice(0,2800)}
}
