import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {homedir} from 'node:os'

// Three-tier session memory: rolling summary (overwritten), capped decision and
// open-issue registers, and a short ring of recent turns. Stored as JSON and
// rendered on demand into a fixed-budget Markdown block for prompts.
const LIMIT={goal:240,firstGoal:180,summary:900,manual:900,item:240,decisions:12,openIssues:8,turns:24,prompt:320,reply:700,session:60,source:24,agent:40,mode:40}
const DEFAULT_SESSION='기본'
// Claude Code is the CLI behind the Claude provider, so both share one name.
export const agentLabel=name=>/^claude[ _-]?code$/i.test(String(name).trim())?'Claude':String(name).trim()

const DECISION_TAG=/^(?:\[(?:결정|합의)\]|(?:결정|합의|decision)\s*[:：])\s*(.+)$/i
const ISSUE_TAG=/^(?:\[(?:미충족|쟁점|미해결|남은\s*일|리스크)\]|(?:미해결(?:\s*(?:쟁점|사항|과제))?|남은\s*일|리스크|risk|open issue)\s*[:：])\s*(.+)$/i
const RESOLVED_TAG=/^\[(?:충족|해결)\]\s*(.+)$/
// Never keep credentials in long-term memory even if a model echoes them.
const SECRET=[
  /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi
]
const SECRET_FIELD=/\b(password|passwd|secret|token|api[_-]?key)(\s*[:=]\s*)\S+/gi

// The home path is masked before clipping so that a cut never leaves part of a user name.
const maskHome=text=>homedir().length>1?text.replaceAll(homedir(),'~'):text
const redact=text=>SECRET.reduce((s,re)=>s.replace(re,'[비공개]'),maskHome(text)).replace(SECRET_FIELD,'$1$2[비공개]')
const flat=v=>redact(String(v??'')).replace(/\s+/g,' ').trim()
function clip(v,n){
  const s=flat(v)
  return s.length>n?s.slice(0,Math.max(0,n-1))+'…':s
}
const norm=s=>String(s||'').toLowerCase().replace(/^\s*\[[^\]]{1,8}\]\s*/,'').replace(/[\s\p{P}\p{S}]+/gu,'')
// Stable short reference so that an issue can be closed explicitly despite rewording.
export const issueId=text=>createHash('sha256').update(norm(text)).digest('hex').slice(0,6)
const keyOf=(projectId,session,remote)=>`${projectId}::${remote?'remote':'local'}::${session}`
const isText=v=>typeof v==='string'

function sessionName(session){
  const s=session===undefined||session===null?DEFAULT_SESSION:session
  if(!isText(s)||!s.trim()||s.length>LIMIT.session)throw TypeError('session')
  return s.trim()
}
function projectName(projectId){
  if(!isText(projectId)||!projectId||projectId.length>200)throw TypeError('projectId')
  return projectId
}

function blank(projectId,session,remote){
  return {projectId,session,remote:!!remote,goal:'',summary:'',decisions:[],openIssues:[],turns:[],updatedAt:0}
}

function cleanItems(list,max){
  if(!Array.isArray(list))return []
  const out=[]
  for(const item of list){
    const text=clip(isText(item)?item:item?.text,LIMIT.item)
    if(!text)continue
    out.push({text,at:Number.isFinite(item?.at)?item.at:0,source:clip(item?.source||'',LIMIT.source)})
  }
  return merge([],out,max)
}

function cleanEntry(raw){
  if(!raw||typeof raw!=='object'||!isText(raw.projectId)||!isText(raw.session))return null
  const entry=blank(raw.projectId,raw.session,raw.remote===true)
  entry.goal=clip(raw.goal,LIMIT.goal)
  entry.summary=clip(raw.summary,LIMIT.summary)
  if(isText(raw.manualSummary)&&raw.manualSummary.trim())entry.manualSummary=clip(raw.manualSummary,LIMIT.manual)
  entry.decisions=cleanItems(raw.decisions,LIMIT.decisions)
  entry.openIssues=cleanItems(raw.openIssues,LIMIT.openIssues)
  entry.turns=(Array.isArray(raw.turns)?raw.turns:[]).filter(t=>t&&typeof t==='object').slice(-LIMIT.turns).map(t=>({
    at:Number.isFinite(t.at)?t.at:0,source:clip(t.source,LIMIT.source),prompt:clip(t.prompt,LIMIT.prompt),reply:clip(t.reply,LIMIT.reply),
    agents:(Array.isArray(t.agents)?t.agents:[]).filter(isText).slice(0,6).map(a=>clip(agentLabel(a),LIMIT.agent)),mode:clip(t.mode,LIMIT.mode)
  }))
  entry.totalTurns=Number.isSafeInteger(raw.totalTurns)&&raw.totalTurns>=entry.turns.length?raw.totalTurns:entry.turns.length
  entry.updatedAt=Number.isFinite(raw.updatedAt)?raw.updatedAt:0
  return entry
}

// Newer items win: a repeated decision moves to the end with a fresh timestamp.
function merge(list,items,max){
  const out=list.slice()
  for(const item of items){
    const key=norm(item.text)
    if(!key)continue
    const i=out.findIndex(x=>norm(x.text)===key)
    if(i>=0)out.splice(i,1)
    out.push(item)
  }
  return out.slice(-max)
}

function cleanLine(line){
  return line.replace(/\*\*|__|`/g,'').replace(/^\s*(?:>\s*)?(?:[-*•]|\d+[.)])?\s*/,'').trim()
}

// Only explicit tags count. Guessing from sentences stored negations and quotations as decisions.
export function extract(text){
  const decisions=[],openIssues=[],resolved=[]
  for(const raw of String(text||'').split(/\r?\n/)){
    const line=cleanLine(raw)
    if(!line||line.length>600)continue
    let m
    if((m=DECISION_TAG.exec(line)))decisions.push(m[1])
    else if((m=ISSUE_TAG.exec(line)))openIssues.push(m[1])
    else if((m=RESOLVED_TAG.exec(line)))resolved.push(m[1])
  }
  return {decisions,openIssues,resolved}
}

const firstSentence=text=>{
  const s=flat(text)
  const m=/^(.{20,}?[.!?。]|.{20,}?(?:니다|어요|해요|했다|한다)\.?)(?:\s|$)/.exec(s)
  return m?m[1]:s
}

function compress(entry){
  const parts=[]
  if(entry.manualSummary)parts.push('메모: '+clip(entry.manualSummary,420))
  if(entry.goal)parts.push('목표: '+clip(entry.goal,160))
  const decisions=entry.decisions.slice(-4).map(d=>clip(d.text,90))
  if(decisions.length)parts.push('결정: '+decisions.join(' / '))
  const issues=entry.openIssues.slice(-3).map(d=>clip(d.text,80))
  if(issues.length)parts.push('쟁점: '+issues.join(' / '))
  const flow=entry.turns.slice(-4).map(t=>{
    const who=t.agents?.length?t.agents.join('+'):t.source
    return `${who}: ${clip(t.prompt,60)} → ${clip(firstSentence(t.reply),90)}`
  })
  if(flow.length)parts.push(`최근 흐름(누적 ${entry.totalTurns}턴): `+flow.join(' | '))
  let summary=''
  for(const part of parts){
    const room=LIMIT.summary-summary.length-(summary?1:0)
    if(room<40)break
    summary+=(summary?'\n':'')+(part.length>room?clip(part,room):part)
  }
  return summary.slice(0,LIMIT.summary)
}

function keywords(prompt){
  const stop=new Set(['그리고','하지만','그래서','이거','저거','해줘','해주세요','합니다','있는','없는','이번','지금','the','and','for','with','this','that','what','how','please'])
  const words=(String(prompt||'').toLowerCase().match(/[\p{L}\p{N}_.-]{2,}/gu)||[]).filter(w=>!stop.has(w))
  return [...new Set(words)].slice(0,16)
}
const score=(words,text)=>{
  const t=String(text||'').toLowerCase()
  return words.reduce((n,w)=>n+(t.includes(w)?1:0),0)
}
const hasContent=e=>Boolean(e&&(e.goal||e.summary||e.manualSummary||e.decisions.length||e.openIssues.length||e.turns.length))

export function createSessionMemory(filePath){
  const entries=new Map()
  try{
    const raw=JSON.parse(fs.readFileSync(filePath,'utf8'))
    const rows=raw&&typeof raw==='object'?Array.isArray(raw.entries)?raw.entries:Object.values(raw.entries||{}):[]
    for(const row of rows){
      const entry=cleanEntry(row)
      if(entry)entries.set(keyOf(entry.projectId,entry.session,entry.remote),entry)
    }
  }catch{/* Missing or corrupt memory starts empty instead of blocking startup. */}

  function persist(){
    const tmp=filePath+'.tmp'
    fs.writeFileSync(tmp,JSON.stringify({version:1,entries:[...entries.values()]}),{mode:0o600})
    fs.renameSync(tmp,filePath)
  }
  const copy=entry=>structuredClone(entry)
  function locate(projectId,session,remote){
    const pid=projectName(projectId),name=sessionName(session)
    return {pid,name,key:keyOf(pid,name,!!remote)}
  }

  function get(projectId,session=DEFAULT_SESSION,remote=false){
    const {pid,name,key}=locate(projectId,session,remote)
    const entry=entries.get(key)
    return entry?copy(entry):blank(pid,name,!!remote)
  }

  function list(projectId,remote=false){
    const out={}
    for(const e of entries.values()){
      if(e.projectId!==projectId||e.remote!==!!remote)continue
      out[e.session]={goal:e.goal,summary:e.summary,decisions:e.decisions.map(d=>d.text),openIssues:e.openIssues.map(d=>d.text),
        turnCount:e.totalTurns||e.turns.length,updatedAt:e.updatedAt,sources:[...new Set(e.turns.map(t=>t.source).filter(Boolean))]}
    }
    return out
  }

  function recordTurn({projectId,session=DEFAULT_SESSION,remote=false,source='web',prompt='',reply='',agents=[],mode='',decisions=[],openIssues=[],resolved=[],goal=''}={}){
    const {pid,name,key}=locate(projectId,session,remote)
    const entry=entries.get(key)||blank(pid,name,!!remote)
    const at=Date.now()
    const src=clip(source,LIMIT.source)||'web'
    const found=extract(reply)
    const tagged=list=>(Array.isArray(list)?list:[]).filter(isText).map(text=>({text:clip(text,LIMIT.item),at,source:src})).filter(x=>x.text)
    const newDecisions=tagged([...(Array.isArray(decisions)?decisions:[]),...found.decisions])
    entry.decisions=merge(entry.decisions,newDecisions,LIMIT.decisions)
    // Close only exact matches or an explicit #ID. A partial match would drop broader open risks.
    const done=[...(Array.isArray(resolved)?resolved:[]).filter(isText),...found.resolved]
    const closed=new Set([...newDecisions.map(d=>d.text),...done.map(text=>clip(text,LIMIT.item))].map(norm).filter(Boolean))
    const ids=new Set(done.map(text=>/^#([0-9a-f]{6})\b/i.exec(text.trim())?.[1].toLowerCase()).filter(Boolean))
    const open=entry.openIssues.filter(i=>!closed.has(norm(i.text))&&!ids.has(issueId(i.text)))
    entry.openIssues=merge(open,tagged([...(Array.isArray(openIssues)?openIssues:[]),...found.openIssues]),LIMIT.openIssues)
    if(isText(goal)&&goal.trim())entry.goal=clip(goal,LIMIT.goal)
    else if(!entry.goal&&isText(prompt)&&prompt.trim())entry.goal=clip(prompt,LIMIT.firstGoal)
    if((isText(prompt)&&prompt.trim())||(isText(reply)&&reply.trim())){
      entry.turns.push({at,source:src,prompt:clip(prompt,LIMIT.prompt),reply:clip(reply,LIMIT.reply),
        agents:[...new Set((Array.isArray(agents)?agents:[]).filter(a=>isText(a)&&a.trim()).map(agentLabel))].slice(0,6).map(a=>clip(a,LIMIT.agent)),mode:clip(mode,LIMIT.mode)})
      entry.turns=entry.turns.slice(-LIMIT.turns)
      entry.totalTurns=(entry.totalTurns||0)+1
    }
    entry.summary=compress(entry)
    entry.updatedAt=at
    entries.set(key,entry)
    persist()
    return copy(entry)
  }

  function update({projectId,session=DEFAULT_SESSION,remote=false,goal,summary,decisions,openIssues}={}){
    const {pid,name,key}=locate(projectId,session,remote)
    const texts=v=>Array.isArray(v)&&v.every(isText)
    if(goal!==undefined&&!isText(goal)||summary!==undefined&&!isText(summary)||
       decisions!==undefined&&!texts(decisions)||openIssues!==undefined&&!texts(openIssues))throw TypeError('memory')
    const entry=entries.get(key)||blank(pid,name,!!remote)
    const at=Date.now()
    if(goal!==undefined)entry.goal=clip(goal,LIMIT.goal)
    if(decisions!==undefined)entry.decisions=cleanItems(decisions.map(text=>({text,at,source:'manual'})),LIMIT.decisions)
    if(openIssues!==undefined)entry.openIssues=cleanItems(openIssues.map(text=>({text,at,source:'manual'})),LIMIT.openIssues)
    if(summary!==undefined){
      // A hand-written summary survives later automatic re-compression as a pinned memo.
      // Ignore unchanged auto-compressed text echoed back by the UI form.
      const text=clip(summary,LIMIT.manual)
      if(!text)delete entry.manualSummary
      else if(text!==flat(entry.summary))entry.manualSummary=text
    }
    entry.summary=compress(entry)
    entry.updatedAt=at
    entries.set(key,entry)
    persist()
    return copy(entry)
  }

  function clear({projectId,session=DEFAULT_SESSION,remote=false}={}){
    const {key}=locate(projectId,session,remote)
    const existed=entries.delete(key)
    if(existed)persist()
    return existed
  }

  const scopes=[false,true]
  function exists(projectId,session){
    return scopes.some(remote=>hasContent(entries.get(locate(projectId,session,remote).key)))
  }
  function rename(projectId,from,to){
    let moved=false
    for(const remote of scopes){
      const old=locate(projectId,from,remote),next=locate(projectId,to,remote)
      const entry=entries.get(old.key)
      if(!entry||old.key===next.key)continue
      entries.delete(old.key)
      entry.session=next.name
      entries.set(next.key,entry)
      moved=true
    }
    if(moved)persist()
    return moved
  }

  function renderContext(projectId,session=DEFAULT_SESSION,prompt='',{remote=false,maxChars=1800}={}){
    let entry
    try{entry=entries.get(locate(projectId,session,remote).key)}catch{return ''}
    if(!hasContent(entry))return ''
    const budget=Math.max(200,Math.min(Number(maxChars)||1800,8000))
    const words=keywords(prompt)
    const lines=['[세션 장기 기억] 참고용입니다. 이전 요청을 다시 실행하지 마세요.']
    let used=lines[0].length
    const section=(title,rows)=>{
      rows=rows.filter(Boolean)
      if(!rows.length)return
      const head='## '+title
      if(used+head.length+1+rows[0].length+1>budget)return
      lines.push(head);used+=head.length+1
      for(const row of rows){
        if(used+row.length+1>budget)break
        lines.push(row);used+=row.length+1
      }
    }
    section('목표',[entry.goal])
    const summaryRoom=Math.max(120,Math.floor(budget*0.4))
    section('진행 요약',[clip(entry.summary||entry.manualSummary,Math.min(LIMIT.summary,summaryRoom))])
    const pick=(items,relevant,recent)=>{
      const ranked=items.map((x,i)=>({x,i,s:score(words,x.text)})).filter(r=>r.s>0).sort((a,b)=>b.s-a.s||b.i-a.i).slice(0,relevant).map(r=>r.x)
      const out=[...ranked]
      for(const x of items.slice(-recent).reverse())if(!out.includes(x))out.push(x)
      return out
    }
    section('합의된 결정',pick(entry.decisions,3,4).map(d=>'- '+clip(d.text,160)))
    section('미해결 쟁점',pick(entry.openIssues,2,4).map(d=>'- #'+issueId(d.text)+' '+clip(d.text,160)))
    const recent=entry.turns.slice(-3)
    const older=entry.turns.slice(0,-3).map((t,i)=>({t,i,s:score(words,t.prompt+' '+t.reply)})).filter(r=>r.s>0)
      .sort((a,b)=>b.s-a.s||b.i-a.i).slice(0,2).sort((a,b)=>a.i-b.i).map(r=>r.t)
    const turns=[...older,...recent].filter((t,i,a)=>a.indexOf(t)===i)
    section('최근·관련 대화',turns.map(t=>{
      const who=[t.source,t.agents?.length?t.agents.join('+'):''].filter(Boolean).join('/')
      return `- [${who||'web'}] Q: ${clip(t.prompt,140)} → A: ${clip(t.reply,240)}`
    }))
    const text=lines.join('\n')
    return text.length>budget?text.slice(0,budget):text
  }

  return {get,list,recordTurn,update,clear,exists,rename,renderContext}
}
