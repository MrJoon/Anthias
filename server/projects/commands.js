import fs from 'node:fs'
import {homedir} from 'node:os'
import {basename,join,relative,isAbsolute,sep} from 'node:path'
import {COMMAND_NAME} from '../../public/commands.js'
import {interactive} from '../../providers/claude.js'
import {textMask} from './history.js'
import {git} from './workspace.js'

/* The commands and skills each CLI can run in a one-shot run, per project. Claude Code names its own at the
   start of every run. Skill and command folders add names before the first run and descriptions after it.
   From those folders only the name and the `description` of a SKILL.md or a command file are used. */
const DESCRIPTION=120,HEAD=4096,MOST=300,FRESH=30000
const PROJECT_FOLDERS=['.claude/skills','.claude/commands','.agents/skills','.codex/skills']

// The `description` at the top of a skill or command file, which may be quoted or run over several lines.
export function frontmatterDescription(head){
  const lines=head.replace(/^\uFEFF/,'').split(/\r?\n/)
  if(lines[0].trim()!=='---')return ''
  const end=lines.findIndex((line,i)=>i>0&&line.trim()==='---')
  const rows=lines.slice(1,end<0?undefined:end)
  const at=rows.findIndex(line=>/^description\s*:/.test(line))
  if(at<0)return ''
  const first=rows[at].slice(rows[at].indexOf(':')+1).trim(),text=/^[|>][+\-\d]*$/.test(first)?[]:[first]
  for(const line of rows.slice(at+1)){
    if(line.trim()&&!/^\s/.test(line))break
    text.push(line.trim())
  }
  const value=text.join(' ').trim(),quoted=/^(["'])([\s\S]*)\1$/.exec(value)
  if(!quoted)return value
  return quoted[1]==='"'?quoted[2].replace(/\\(["\\])/g,'$1'):quoted[2].replaceAll("''","'")
}
function readHead(file){
  const fd=fs.openSync(file,'r')
  try{
    const buffer=Buffer.alloc(HEAD)
    return buffer.toString('utf8',0,fs.readSync(fd,buffer,0,HEAD,0))
  }finally{fs.closeSync(fd)}
}
// Copies of a project hold committed files only, so a skill that is not committed could not run there.
function committed(root){
  try{return new Set(git(root,['ls-tree','-r','-z','--name-only','HEAD','--',...PROJECT_FOLDERS]).split('\0').filter(Boolean))}
  catch{return new Set()}
}
const offered=(agent,name)=>typeof name==='string'&&COMMAND_NAME.test(name)&&!(agent==='Claude'&&interactive(name))

export function createCommands({path,projects,home=homedir(),env=process.env,now=Date.now,tracked=committed}){
  const mask=textMask(),scans=new Map()
  const describe=text=>{
    const line=typeof text==='string'?mask(text).replace(/[\s\p{Cc}]+/gu,' ').trim():'',letters=[...line]
    return letters.length>DESCRIPTION?letters.slice(0,DESCRIPTION-1).join('')+'…':line
  }
  const entry=(name,text)=>{
    const description=describe(text)
    return {name,...(description?{description}:{})}
  }
  // What each AI reported itself: {projectId:{Claude:[{name,description?}]}}
  const reported={}
  try{
    for(const [id,lists] of Object.entries(JSON.parse(fs.readFileSync(path,'utf8')).projects))
      if(Array.isArray(lists?.Claude))reported[id]={Claude:lists.Claude.filter(row=>offered('Claude',row?.name)).slice(0,MOST).map(row=>entry(row.name,row.description))}
  }catch{/* none yet, or not readable: the next run reports them again */}

  // `within` is the project folder that a linked file must not leave.
  function folder(agent,dir,kind,{within,shown=()=>true}={}){
    let rows
    try{rows=fs.readdirSync(dir,{withFileTypes:true})}catch{return []}
    const found=[]
    for(const row of rows){
      const command=kind==='commands',name=command?row.name.replace(/\.md$/,''):row.name
      if(command&&name===row.name||!offered(agent,name)||!shown(row.name,command?'':'SKILL.md'))continue
      try{
        const file=fs.realpathSync(command?join(dir,row.name):join(dir,row.name,'SKILL.md'))
        // A link must not lead to some other kind of file, such as one with settings or keys.
        if(command?!file.endsWith('.md'):basename(file)!=='SKILL.md')continue
        const rest=within&&relative(within,file)
        if(within&&(rest==='..'||rest.startsWith('..'+sep)||isAbsolute(rest))||!fs.statSync(file).isFile())continue
        found.push(entry(name,frontmatterDescription(readHead(file))))
      }catch{/* no such file, or this computer does not let Anthias read it */}
      if(found.length>=MOST)break
    }
    return found
  }
  function scan(key,read){
    const known=scans.get(key),at=now()
    if(known&&at-known.at<FRESH&&at>=known.at)return known.found
    const found=read()
    scans.set(key,{at,found})
    return found
  }
  const own=()=>scan('home',()=>{
    const roots=(variable,name)=>[...new Set([env[variable],join(home,name)].filter(Boolean))]
    return {
      Claude:roots('CLAUDE_CONFIG_DIR','.claude').flatMap(root=>['skills','commands'].flatMap(kind=>folder('Claude',join(root,kind),kind))),
      Codex:roots('CODEX_HOME','.codex').flatMap(root=>folder('Codex',join(root,'skills'),'skills'))
    }
  })
  const project=root=>scan('project:'+root,()=>{
    const present=PROJECT_FOLDERS.filter(dir=>fs.existsSync(join(root,dir)))
    if(!present.length)return {Claude:[],Codex:[]}
    const files=tracked(root),within=fs.realpathSync(root)
    // A committed link stands for everything below it.
    const kept=path=>path.split('/').some((_,i,parts)=>files.has(parts.slice(0,i+1).join('/')))
    const read=(agent,dir)=>present.includes(dir)?folder(agent,join(root,dir),dir.endsWith('commands')?'commands':'skills',
      {within,shown:(name,file)=>kept([dir,name,file].filter(Boolean).join('/'))}):[]
    return {
      Claude:[...read('Claude','.claude/skills'),...read('Claude','.claude/commands')],
      Codex:[...read('Codex','.agents/skills'),...read('Codex','.codex/skills')]
    }
  })
  function save(){
    const known=new Set(projects().map(p=>p.id))
    for(const id of Object.keys(reported))if(!known.has(id))delete reported[id]
    try{
      fs.writeFileSync(path+'.tmp',JSON.stringify({projects:reported}),{mode:0o600})
      fs.renameSync(path+'.tmp',path)
    }catch{/* kept in memory; the next run reports them again */}
  }
  // The project's own entry comes first, and the first description found stays.
  function merged(...lists){
    const rows=new Map()
    for(const row of lists.flat())if(!rows.get(row.name)?.description)rows.set(row.name,row)
    return [...rows.values()].sort((a,b)=>a.name.localeCompare(b.name,'en')).slice(0,MOST)
  }
  function get(id){
    const item=projects().find(p=>p.id===id)
    if(!item)return {Claude:[],Codex:[]}
    let local
    try{local=project(item.root)}catch{local={Claude:[],Codex:[]}}
    const {Claude,Codex}=own()
    return {Claude:merged(local.Claude,Claude,reported[id]?.Claude||[]),Codex:merged(local.Codex,Codex)}
  }
  return {
    get,
    // The names a Claude run gave at its start. An empty list says nothing about the CLI and changes nothing.
    record(id,names){
      const fresh=[...new Set(Array.isArray(names)?names:[])].filter(name=>offered('Claude',name)).slice(0,MOST)
      if(!fresh.length||!projects().some(p=>p.id===id))return
      const described=new Map(get(id).Claude.map(row=>[row.name,row.description]))
      const next=fresh.map(name=>entry(name,described.get(name)))
      if(JSON.stringify(next)===JSON.stringify(reported[id]?.Claude))return
      reported[id]={Claude:next}
      save()
    }
  }
}
