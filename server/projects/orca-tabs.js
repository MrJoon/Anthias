import {execFile} from 'node:child_process'
import {realpath} from 'node:fs/promises'
import {isAbsolute,relative,sep} from 'node:path'
import {promisify} from 'node:util'
import {textMask} from './history.js'
import {LINKED_TOOLS,typedText} from './linked-chats.js'

/* Finds out which Claude Code and Codex chats of a project are open as tabs in Orca. Orca has its own session ids
   and tells nothing about those of the tools, so the newest messages of a tab are compared with the chats that
   were already read. Message text stays in memory for the comparison and is never stored or logged. */
const MAC_APP='/Applications/Orca.app/Contents/Resources/bin/orca'
const TIMEOUT=10000,EVERY=60000,GAP=10000,MESSAGES=20
const PREFIX=200,SHORT=20
// A tab shows its newest messages, so only the newest turns of a chat can hold them.
const TURNS=40

const missing=error=>['ENOENT','EACCES','ENOTDIR'].includes(error?.code)
const flat=text=>text.replace(/\[Image\b[^\]]*\]/gi,' ').replace(/\s+/g,' ').trim()

// The messages of a tab in the form the chats are stored in -> [{role,text}].
function spoken(tool,entries,mask){
  const found=new Map()
  for(const entry of entries){
    if(entry?.kind!=='message'||typeof entry.text!=='string'||!['user','assistant'].includes(entry.role))continue
    const text=flat(mask(entry.role==='user'?typedText(tool,entry.text):entry.text))
    if(text)found.set(entry.role+'\0'+text,{role:entry.role,text})
  }
  return [...found.values()]
}
function said({role,text},{prompt,reply,clipped}){
  if(role==='user')return text.length>PREFIX?prompt.startsWith(text.slice(0,PREFIX)):prompt===text
  // A stored reply joins all messages of the turn. A word like "Done." would be found inside many of them.
  if(text.length<SHORT)return reply===text||reply.startsWith(text+' ')||reply.endsWith(' '+text)
  // Only the end of a long reply is stored, which can cut off the start of the message.
  return reply.includes(text.slice(0,PREFIX))||clipped&&text.length>PREFIX&&reply.includes(text.slice(-PREFIX))
}
function turnsOf(chat){
  return [...chat.jobs.values()].sort((a,b)=>b.date-a.date).slice(0,TURNS).map(({prompt,steps})=>{
    const text=steps[0]?.text??''
    return {prompt:flat(prompt),reply:flat(text),clipped:text.startsWith('…')}
  })
}

// `chatsOf(projectId,tool)` gives the linked chats: [{id,jobs:Map,last}].
export function createOrcaTabs({projects,chatsOf,exec=promisify(execFile),platform=process.platform,every=EVERY,gap=GAP,now=Date.now}){
  const results=new Map(),mask=textMask()
  const same=platform==='win32'||platform==='darwin'?text=>text.toLowerCase():text=>text
  let active=false,stopped=false,timer,due=0,ended=-Infinity,running,again=false,asked=false

  async function orca(...args){
    const options={timeout:TIMEOUT,maxBuffer:16<<20,windowsHide:true,encoding:'utf8'}
    let output
    try{output=await exec('orca',args,options)}
    catch(error){
      if(!missing(error)||platform!=='darwin')throw error
      output=await exec(MAC_APP,args,options)
    }
    const {ok,result}=JSON.parse(output.stdout)
    if(ok===false||!result)throw Error('orca')
    return result
  }
  const real=path=>realpath(path).catch(()=>path)
  // "<repoId>::<absolute path>". A "folder:<id>" names no path.
  async function folderOf({worktreeId}){
    const at=typeof worktreeId==='string'&&!worktreeId.startsWith('folder:')?worktreeId.indexOf('::'):-1
    const path=at<0?'':worktreeId.slice(at+2)
    return isAbsolute(path)?real(path):null
  }
  function within(root,dir){
    const rest=relative(same(root),same(dir))
    return !rest||rest!=='..'&&!rest.startsWith('..'+sep)&&!isAbsolute(rest)
  }

  async function match(project,agents){
    const open=new Set()
    for(const tool of LINKED_TOOLS){
      const chats=chatsOf(project.id,tool),tabs=[]
      if(!chats.length)continue
      for(const {agent,orcaSessionId} of agents)if(agent===tool){
        const {entries}=await orca('agent','read',orcaSessionId,'--limit',String(MESSAGES),'--json')
        if(!Array.isArray(entries))throw Error('orca')
        tabs.push({messages:spoken(tool,entries,mask),most:0,chats:[]})
      }
      if(!tabs.some(tab=>tab.messages.length))continue
      for(const chat of chats){
        const turns=turnsOf(chat)
        for(const tab of tabs){
          const count=tab.messages.filter(message=>turns.some(turn=>said(message,turn))).length
          if(!count||count<tab.most)continue
          if(count>tab.most){tab.most=count;tab.chats=[]}
          tab.chats.push(chat)
        }
        // Long chats take a while, and other requests should get their turn.
        await new Promise(resolve=>setImmediate(resolve))
      }
      // Tabs with the same messages get different chats where there are enough of them.
      for(const tab of tabs.sort((a,b)=>a.chats.length-b.chats.length)){
        const newest=tab.chats.sort((a,b)=>(b.last?.date??0)-(a.last?.date??0))
        const chat=newest.find(chat=>!open.has(chat.id))??newest[0]
        if(chat)open.add(chat.id)
      }
    }
    return {orca:true,open:[...open]}
  }

  async function update(){
    // Orca is only asked about projects that show such chats.
    const wanted=projects().filter(project=>LINKED_TOOLS.some(tool=>chatsOf(project.id,tool).length))
    for(const id of results.keys())if(!wanted.some(project=>project.id===id))results.delete(id)
    if(!wanted.length)return
    asked=true
    let list
    try{list=await orca('agent','list','--json')}
    catch(error){
      if(missing(error))results.clear()
      return
    }
    // With a part of the list, open chats would be taken for closed ones.
    if(!Array.isArray(list.agents)||list.truncated)return
    const agents=[]
    for(const agent of list.agents){
      if(!LINKED_TOOLS.includes(agent?.agent)||typeof agent.orcaSessionId!=='string')continue
      const folder=await folderOf(agent)
      if(folder)agents.push({agent:agent.agent,orcaSessionId:agent.orcaSessionId,folder})
    }
    for(const project of wanted){
      if(stopped)return
      const root=await real(project.root),own=agents.filter(({folder})=>within(root,folder))
      if(!own.length){results.delete(project.id);continue}
      try{results.set(project.id,await match(project,own))}catch{} // The last good result stays.
    }
  }
  function schedule(ms){
    if(!active||running)return
    const at=now()+ms
    if(timer&&due<=at)return
    clearTimeout(timer)
    due=at
    timer=setTimeout(()=>{timer=undefined;void refresh()},ms)
    timer.unref?.()
  }
  // One at a time.
  const refresh=()=>running??=update().catch(()=>{}).finally(()=>{
    running=undefined
    // Before the first chat is linked there was nothing to ask, so that chat need not wait.
    if(asked)ended=now()
    schedule(again?gap:every)
    again=false
  })
  return {
    refresh,
    // {orca:true,open:[chat ids]} if Orca has tabs of this project, else undefined: then all chats are shown.
    get:id=>results.get(id),
    // Linked chats changed. A running chat changes all the time, so there is a pause between two looks.
    changed(){
      if(running)again=true
      else schedule(Math.max(0,ended+gap-now()))
    },
    start(){if(!active&&!stopped){active=true;schedule(0)}},
    stop(){stopped=true;active=false;clearTimeout(timer)}
  }
}
