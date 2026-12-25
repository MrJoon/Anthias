#!/usr/bin/env node
// Orca ↔ Anthias bridge. Never prints the /state access key or grant.
import {realpathSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {localLink,openBrowser,readLocalKey} from './local-auth.js'
import {canContinue} from './public/planner.js'
import {statusLabel} from './public/allocation.js'
import {evaluateQuality} from './verify.js'
import {agents} from './providers/index.js'

const AI_NAMES=Object.keys(agents)
const USAGE=`사용법: node bridge.mjs <명령> [옵션]
  pull   [--url <주소>] [--session <이름>] [--json]
  sync   [--url <주소>] [--session <이름>] [--agent <이름>] [--prompt <텍스트>] [--reply <텍스트|->] [--goal <텍스트>]
         [--work <유형> --result pass|fail [--model <모델>]] (직접 한 작업의 결과를 배정 학습에 기록)
         [--decision <텍스트>]... [--issue <텍스트>]... [--resolve <#ID|텍스트>]... [--no-timeline] [--json]
  ask    [--url <주소>] [--session <이름>] [--mode Discuss|Auto|Review|Chat] [--timeout <초>] [--continue [ID]]
         [--repair] [--recover] [--ignore-reserve [이름,...]] [--json] <요청...>
         --repair: 신뢰하는 프로젝트에서 npm test를 실행하고 실패 시 한 번 수정 후 재검사합니다(꼼꼼은 최대 두 번).
         --recover: 서버 재시작 시 복구 가능한 작업을 복구 대기 상태로 두고 한 번 자동 재개합니다.
         두 옵션은 기본 꺼짐이며 --continue에도 적용됩니다. 새 개발 작업은 --mode Auto 또는 --mode Review를 지정하세요.
         원격 연결에서는 서버가 두 옵션을 모두 무시합니다.
         --ignore-reserve: 이 작업에서만 해당 AI의 보존 한도를 무시합니다. 이름이 없으면 사용 가능한 모든 AI에 적용합니다.
         바로 뒤 인수가 AI 이름(${AI_NAMES.join(', ')})만 쉼표로 이은 목록일 때만 이름으로 읽고, 아니면 요청 내용으로 봅니다.
         --ignore-reserve=이름,... 형식은 항상 이름으로 읽습니다. 요청이 AI 이름으로 시작하면 이 형식이나 -- 로 구분하세요.
  sessions           대화의 상태와 최근 작업 ID 보기
  status <작업 ID>   담당 AI, 단계, 대기 이유 및 미충족 수 보기
  wait   <작업 ID> [--timeout <초>] [--json]   작업이 끝날 때까지 기다리기
  diff   <작업 ID> [--lane <번호>]   작업이 만든 변경과 검증 결과 보기 (--lane은 나눠 진행한 레인 하나의 패치)
  apply  <작업 ID>   확인한 변경을 원본에 반영 (커밋하지 않음)
  grade  <작업 ID> --result pass|fail [--note <텍스트>] [--json]   외부에서 확인한 결과를 배정 학습에 기록 (이 PC에서만)
  open   이 PC의 브라우저를 로그인된 상태로 열기
  memory [--url <주소>] [--session <이름>] [--goal <텍스트>] [--summary <텍스트>] [--clear] [--json]
프로젝트 옵션: --project <이름|ID|경로> (로컬에서는 현재 폴더로 자동 선택)
환경 변수: ANTHIAS_URL (원격 HTTPS 또는 로컬), ANTHIAS_KEY (원격 Bearer 키), ANTHIAS_PORT 또는 PORT (기본 4317)`

const VALUE_FLAGS=new Set(['url','session','agent','prompt','reply','goal','decision','issue','resolve','mode','timeout','summary','work','result','model','project','lane','note'])
const MULTI_FLAGS=new Set(['decision','issue','resolve'])
const LOCAL_ASK_FLAGS=['repair','recover']
const BOOL_FLAGS=new Set(['json','no-timeline','clear','help',...LOCAL_ASK_FLAGS])
const MODES=['Discuss','Auto','Review','Chat']
const RUNNING=new Set(['실행 중','대기열','승인 대기','복구 대기'])
const JOB_ID=/^[a-f0-9-]{36}$/i
const LOOPBACK=new Set(['127.0.0.1','localhost','[::1]'])

const splitNames=text=>text.split(',').map(s=>s.trim()).filter(Boolean)
  .map(name=>AI_NAMES.find(known=>known.toLowerCase()===name.toLowerCase())??name)
const isNameList=text=>{
  const names=splitNames(text||'')
  return names.length>0&&names.every(name=>AI_NAMES.includes(name))
}

export function parseArgs(argv){
  const out={_:[],decision:[],issue:[],resolve:[]}
  for(let i=0;i<argv.length;i++){
    const arg=argv[i]
    if(arg==='--'){out._.push(...argv.slice(i+1));break}
    if(!arg.startsWith('--')){out._.push(arg);continue}
    let [name,value]=arg.slice(2).split(/=(.*)/s,2)
    if(name==='continue'){
      out.continue=value??(JOB_ID.test(argv[i+1]||'')?argv[++i]:true)
      continue
    }
    if(name==='ignore-reserve'){
      // Without "=", only a list made up of known AI names is taken, so the request is never swallowed.
      if(value===undefined&&isNameList(argv[i+1]))value=argv[++i]
      // An unquoted "Codex, Grok" arrives as two arguments.
      while(value?.trim().endsWith(',')&&isNameList(argv[i+1]))value+=argv[++i]
      const names=value===undefined?true:splitNames(value)
      if(names!==true&&!names.length)throw Error('--ignore-reserve= 뒤에 AI 이름을 적으세요.')
      const before=out['ignore-reserve']
      out['ignore-reserve']=names===true||before===true?true:[...new Set([...(before||[]),...names])]
      continue
    }
    if(value!==undefined&&LOCAL_ASK_FLAGS.includes(name))throw Error('--'+name+'는 값 없이 사용하세요.')
    if(BOOL_FLAGS.has(name)){out[name]=true;continue}
    if(!VALUE_FLAGS.has(name))throw Error('알 수 없는 옵션: --'+name)
    if(value===undefined){
      if(i+1>=argv.length)throw Error('값이 필요한 옵션: --'+name)
      value=argv[++i]
    }
    if(MULTI_FLAGS.has(name))out[name].push(value)
    else out[name]=value
  }
  return out
}

function defaultBase(){
  return process.env.ANTHIAS_URL||'http://127.0.0.1:'+(process.env.ANTHIAS_PORT||process.env.PORT||4317)
}

async function readStdin(stream){
  let text=''
  stream.setEncoding?.('utf8')
  for await(const chunk of stream)text+=chunk
  return text
}

const clip=(text,n)=>{
  const s=String(text??'').trim()
  return s.length>n?s.slice(0,n-1)+'…':s
}
const finalStep=job=>{
  const done=(job?.steps||[]).filter(s=>s.status==='완료'&&s.text&&s.role!=='계획')
  return (job?.mode==='Discuss'&&done.findLast(s=>s.role==='합의'))||done.at(-1)
}
function rootPath(path){
  try{return realpathSync(path)}catch{return undefined}
}

function projectAt(projects,path,parents=false){
  const roots=new Map(projects.filter(p=>p.root).map(p=>[rootPath(p.root),p]))
  for(let folder=rootPath(path);folder;folder=dirname(folder)){
    if(roots.has(folder))return roots.get(folder)
    if(!parents||dirname(folder)===folder)break
  }
}
const lastJob=jobs=>jobs.reduce((recent,job)=>!recent||job.date>recent.date?job:recent,null)
const waitingReason=job=>job.status==='승인 대기'?'approval':job.status==='복구 대기'?'recovery':
  job.status==='대기열'?(job.when>Date.now()?'scheduled':job.waiting||'queue'):null
const waitingLabel={approval:'승인 필요',recovery:'재시작 후 복구',scheduled:'예약 시간 대기',
  session:'같은 대화의 작업',project:'프로젝트 실행 한도',server:'서버 실행 한도',queue:'순서 대기'}
const unmetCount=job=>(job.quality?.evidence?.verdicts??evaluateQuality(job).evidence.verdicts).filter(v=>v.status==='미충족').length

function jobStatus(job){
  const steps=(job.steps||[]).filter(s=>s.status==='실행 중')
  if(!steps.length&&job.steps?.length)steps.push(job.steps.at(-1))
  return {id:job.id,projectId:job.projectId,session:job.session||'기본',status:job.status,label:statusLabel(job),mode:job.mode,
    steps:steps.map(({name,role,status})=>({name,role,status})),waiting:waitingReason(job),unmet:unmetCount(job)}
}

const isHeld=job=>job.status==='통합 보류'
function holdText(job,hold){
  const lines=['보류 이유 · '+(job.note||'나눠 진행한 결과를 통합하지 못했습니다.')]
  for(const {file,lanes} of hold?.conflicts||[])lines.push('충돌 파일 · '+file+' ('+lanes.map(n=>'레인 '+n).join(', ')+')')
  if(!hold?.lanes?.length)return [...lines,'확인할 수 있는 레인 결과가 없습니다.'].join('\n')
  for(const {lane,title,dir,files} of hold.lanes){
    lines.push(`레인 ${lane} · ${title} · ${files?'변경 파일 '+files.length+'개':'변경 파일 확인 불가'}`)
    if(dir)lines.push('  폴더: '+dir)
    for(const file of files||[])lines.push('  - '+file)
  }
  return [...lines,'레인별 패치 보기: node bridge.mjs diff '+job.id+' --lane <번호>'].join('\n')
}

function sessionList(state){
  const groups=new Map()
  for(const job of state.jobs||[]){
    const name=job.session||'기본'
    if(!groups.has(name))groups.set(name,[])
    groups.get(name).push(job)
  }
  for(const session of Object.keys(state.sessionMemory||{}))if(!groups.has(session))groups.set(session,[])
  return [...groups].map(([session,jobs])=>{
    const result=jobs.find(job=>!job.supersededBy&&!job.applied&&!job.undone&&!job.archived&&!job.chat&&!job.synced&&
      job.mode!=='Discuss'&&job.status==='완료'&&job.changed===true)
    const states=[]
    if(jobs.some(job=>job.status==='실행 중'))states.push('실행 중')
    if(jobs.some(job=>['대기열','복구 대기'].includes(job.status)))states.push('대기')
    if(jobs.some(job=>job.status==='승인 대기')||result&&['보완 필요','검토 필요'].includes(statusLabel(result))||
       ['실패','검증 실패'].includes(lastJob(jobs)?.status))states.push('확인 필요')
    if(result)states.push('반영 대기')
    return {session,status:states[0]||lastJob(jobs)?.status||'기록 없음',states,recentId:lastJob(jobs)?.id??null}
  })
}
const compactJob=job=>({id:job.id,date:job.date,mode:job.mode,status:job.status,source:job.source||'',prompt:job.prompt,
  note:job.note||'',reply:finalStep(job)?.text||'',agents:[...new Set((job.steps||[]).map(s=>s.name).filter(Boolean))]})

export async function runBridge(argv,{fetchImpl=globalThis.fetch,baseUrl=defaultBase(),apiKey=process.env.ANTHIAS_KEY||'',stdout=process.stdout,stderr=process.stderr,
  stdin=process.stdin,sleep=ms=>new Promise(r=>setTimeout(r,ms)),pollMs=2000,now=Date.now,localKey=readLocalKey(),open=openBrowser,worker=!!process.env.ANTHIAS_WORKER,cwd=process.cwd()}={}){
  const print=text=>stdout.write(text.endsWith('\n')?text:text+'\n')
  const fail=(text,code=1)=>{stderr.write(text+'\n');return code}
  let args
  try{args=parseArgs(argv)}catch(e){return fail(e.message+'\n'+USAGE,2)}
  const [command,...rest]=args._
  if(!command||args.help)return command||args.help?(print(USAGE),0):fail(USAGE,2)

  if(worker&&['ask','apply','open'].includes(command))return fail('Anthias가 실행한 작업 안에서는 새 작업을 맡기거나 반영할 수 없습니다. 직접 처리하세요.',2)
  if(worker&&command==='grade')return fail('Anthias가 실행한 작업은 결과를 직접 채점할 수 없습니다.',2)

  const targetUrl=args.url||baseUrl
  let origin,isLoopback=false
  try{
    const url=new URL(targetUrl)
    isLoopback=LOOPBACK.has(url.hostname)
    if(isLoopback){
      if(url.protocol!=='http:'&&url.protocol!=='https:')throw Error()
    }else if(url.protocol!=='https:')throw Error()
    if(url.username||url.password)throw Error()
    origin=url.origin
  }catch{return fail('로컬 주소(http://127.0.0.1:<포트>) 또는 외부 HTTPS 주소만 사용할 수 있습니다.',2)}
  if(!isLoopback&&!apiKey)return fail('외부 HTTPS 연결에는 ANTHIAS_KEY 환경 변수가 필요합니다.',2)

  let selected
  async function request(path,body,projectId=selected){
    let res
    const headers=apiKey?{authorization:'Bearer '+apiKey}:isLoopback&&localKey?{authorization:'Bearer '+localKey}:{}
    if(projectId)headers['x-anthias-view']=projectId
    if(body!==undefined&&apiKey&&projectId)headers['x-anthias-project']=projectId
    try{
      res=await fetchImpl(origin+path,body===undefined?{method:'GET',headers}:{
        method:'POST',body:JSON.stringify(body),headers:{...headers,'content-type':'application/json',origin}
      })
    }catch{throw Error('Anthias 서버에 연결할 수 없습니다 ('+origin+')')}
    let data={}
    try{data=await res.json()}catch{}
    if(res.status===401&&data.local)throw Error('로컬 인증 키가 맞지 않습니다. 서버를 실행한 사용자 계정에서 다시 실행하세요.')
    if(!res.ok)throw Object.assign(Error(typeof data?.reason==='string'&&data.reason?data.reason:'요청 실패 '+path+' ('+res.status+')'),{status:res.status,code:data?.error})
    return data
  }

  function selectProject(state){
    const projects=state.projects??[{id:state.projectId,name:state.project}]
    if(args.project!==undefined){
      const byId=projects.find(p=>p.id===args.project)
      if(byId)return byId.id
      const byName=projects.filter(p=>p.name===args.project)
      if(byName.length>1)throw Error('프로젝트 이름이 중복됩니다. ID 또는 경로를 지정하세요.')
      const match=byName[0]??(isLoopback?projectAt(projects,resolve(cwd,args.project)):undefined)
      if(!match)throw Error('등록된 프로젝트를 찾을 수 없습니다. ('+args.project+')')
      return match.id
    }
    if(isLoopback&&!state.remote&&projects.some(p=>p.root)){
      const match=projectAt(projects,cwd,true)
      if(match)return match.id
      // A task ID already says which project it belongs to.
      if(!idCommand)stderr.write('현재 폴더에 등록된 프로젝트가 없어 기본 프로젝트를 사용합니다. ('+state.project+')\n')
    }
    return state.projectId
  }

  async function findJob(id,state){
    let job=state.jobs?.find(j=>j.id===id)
    // An explicit --project must never be replaced by the task's own project.
    if(!job&&!state.remote&&args.project===undefined){
      let location
      try{location=await request('/jobs/project/'+id)}catch(error){if(error.status!==404)throw error}
      if(location){
        selected=location.projectId
        state=await request('/state')
        job=state.jobs?.find(j=>j.id===id)
      }
    }
    if(!job)throw Error('작업을 찾을 수 없습니다. ('+id+')')
    return job
  }

  // The merged folder of a held task may be unreadable while its lanes are still intact.
  async function heldChange(job){
    try{return await request('/diff/'+job.id)}
    catch(error){if(error.status!==409)throw error;return {}}
  }

  async function waitForJob(id,timeout,job){
    const deadline=now()+timeout*1000
    for(;;){
      job??=(await request('/state')).jobs?.find(j=>j.id===id)
      if(!job)throw Error('작업을 찾을 수 없습니다. ('+id+')')
      if(!RUNNING.has(job.status))break
      if(now()>=deadline)return fail('시간 초과 · 작업은 계속 실행 중입니다 ('+id+', '+job.status+')',3)
      job=undefined
      await sleep(Math.min(pollMs,Math.max(0,deadline-now())))
    }
    if(args.json){print(JSON.stringify({...compactJob(job),steps:(job.steps||[]).map(({name,role,status,text,model})=>({name,role,status,model,text}))},null,2))}
    else{
      const agents=[...new Set((job.steps||[]).map(s=>s.name).filter(Boolean))]
      print(`[${job.status}] ${job.mode} · ${agents.join(', ')||'-'} · ${id}`)
      if(job.note)print('참고: '+job.note)
      const final=finalStep(job)
      for(const s of job.steps||[])if(s!==final)print(`- ${s.name} ${s.role||''} · ${s.status}${s.status==='완료'&&s.text?' · '+clip(s.text.replace(/\s+/g,' '),160):''}`)
      if(final)print(`\n--- ${final.role||'결과'} (${final.name}) ---\n${final.text.trim()}`)
    }
    return job.status==='완료'?0:1
  }

  const session=args.session===undefined?'기본':String(args.session).trim()
  if(!session||session.length>60)return fail('세션 이름은 1~60자여야 합니다.',2)
  const memoryPath='/sessions/memory?session='+encodeURIComponent(session)

  const idCommand=['diff','apply','status','wait','grade'].includes(command)
  const timeout=args.timeout===undefined?180:Number(args.timeout)
  if(idCommand&&!JOB_ID.test(rest[0]||''))return fail('작업 ID가 필요합니다.\n'+USAGE,2)
  if(args.lane!==undefined&&(command!=='diff'||!/^[1-9]\d{0,2}$/.test(args.lane)))return fail('--lane은 diff에서 1 이상의 레인 번호와 함께 사용하세요.',2)
  if(['ask','wait'].includes(command)&&(!Number.isFinite(timeout)||timeout<=0))return fail('--timeout은 양수(초)여야 합니다.',2)
  if(args.continue!==undefined&&(command!=='ask'||args.continue!==true&&!JOB_ID.test(args.continue)))return fail('--continue는 ask에서 작업 ID와 함께 또는 단독으로 사용하세요.',2)
  if(args['ignore-reserve']!==undefined&&command!=='ask')return fail('--ignore-reserve는 ask에서만 사용할 수 있습니다.',2)
  for(const name of LOCAL_ASK_FLAGS)if(args[name]&&command!=='ask')return fail('--'+name+'는 ask에서만 사용할 수 있습니다.',2)
  if(command==='grade'){
    if(!isLoopback)return fail('grade는 이 PC의 로컬 주소에서만 사용할 수 있습니다.',2)
    if(!['pass','fail'].includes(args.result))return fail('--result는 pass 또는 fail이어야 합니다.',2)
  }
  if(!['pull','sync','diff','apply','status','wait','grade','sessions','ask','memory','open'].includes(command))return fail('알 수 없는 명령: '+command+'\n'+USAGE,2)
  const prompt=rest.join(' ').trim()
  const mode=args.mode||(args.continue?'Auto':'Discuss')
  if(command==='ask'){
    if(!prompt)return fail('요청 내용이 필요합니다.\n'+USAGE,2)
    if(!MODES.includes(mode))return fail('--mode는 '+MODES.join('|')+' 중 하나여야 합니다.',2)
    if(args.continue&&['Chat','Discuss'].includes(mode))return fail('--continue는 개발 작업에서 사용하세요.',2)
  }

  try{
    if(command==='open'){
      if(!isLoopback)return fail('이 PC의 주소만 열 수 있습니다.',2)
      open(await localLink(origin,localKey,fetchImpl))
      print('브라우저를 열었습니다.')
      return 0
    }

    const initial=await request('/state')
    selected=selectProject(initial)
    const state=selected===initial.projectId?initial:await request('/state')

    if(command==='sessions'){
      const sessions=sessionList(state)
      if(args.json)print(JSON.stringify(sessions,null,2))
      else if(!sessions.length)print('저장된 대화가 없습니다.')
      else for(const item of sessions)print(`${item.session} · ${item.states.join(' / ')||item.status} · ${item.recentId||'-'}`)
      return 0
    }
    if(command==='pull'){
      const memory=await request(memoryPath)
      const messages=(state.jobs||[]).filter(j=>j.projectId===state.projectId&&j.session===session).slice(0,5).reverse().map(compactJob)
      if(args.json){print(JSON.stringify({project:state.project,projectId:state.projectId,session,memory,messages},null,2));return 0}
      print(memory.markdown||'[세션 장기 기억] (비어 있음)')
      if(messages.length){
        print('\n## 최근 메시지 ('+session+')')
        for(const m of messages){
          const who=m.agents.join('+')||m.mode
          print(`- [${new Date(m.date).toLocaleString()}] ${who} · ${m.status}\n  Q: ${clip(m.prompt,300)}\n  A: ${clip(m.reply,600)||'(응답 없음)'}`)
        }
      }
      return 0
    }

    if(command==='sync'){
      let reply=args.reply
      if(reply==='-')reply=await readStdin(stdin)
      const body={action:'sync',session,addToTimeline:!args['no-timeline']}
      if(args.agent!==undefined)body.agent=args.agent
      if(args.prompt!==undefined)body.prompt=args.prompt
      if(reply!==undefined)body.reply=reply
      if(args.goal!==undefined)body.goal=args.goal
      for(const key of ['work','result','model'])if(args[key]!==undefined)body[key]=args[key]
      if(args.decision.length)body.decisions=args.decision
      if(args.issue.length)body.openIssues=args.issue
      if(args.resolve.length)body.resolved=args.resolve
      if(!String(body.reply||'').trim()&&!args.decision.length&&!args.issue.length&&!args.resolve.length)return fail('--reply, --decision, --issue, --resolve 중 하나가 필요합니다.',2)
      const result=await request('/sessions/memory',body)
      if(args.json){print(JSON.stringify(result,null,2));return 0}
      const e=result.entry||{}
      print(`동기화 완료 · 세션 ${session} · 결정 ${e.decisions?.length||0} · 쟁점 ${e.openIssues?.length||0} · 기록 ${e.turns?.length||0}`)
      return 0
    }

    if(idCommand){
      const id=rest[0]
      if(command==='grade'){
        // The server looks through every project. An explicit --project must still match the task.
        if(args.project!==undefined)await findJob(id,state)
        const result=await request('/jobs/'+id+'/grade',{result:args.result,source:'bridge',note:args.note||''})
        if(args.json)print(JSON.stringify(result,null,2))
        else print(`채점을 기록했습니다 · ${args.result==='pass'?'통과':'실패'} · ${id}`)
        return 0
      }
      const job=await findJob(id,state)
      if(command==='wait')return await waitForJob(id,timeout,job)
      if(command==='status'){
        const status=jobStatus(job)
        const hold=isHeld(job)?job.hold??(await heldChange(job)).hold:undefined
        if(args.json)print(JSON.stringify(isHeld(job)?{...status,note:job.note||'',hold}:status,null,2))
        else{
          print(`[${status.label}] ${status.session} · ${status.mode||'-'} · ${id} · 미충족 ${status.unmet}건`)
          for(const step of status.steps)print(`- ${step.name||'-'} · ${step.role||'-'} · ${step.status}`)
          if(status.waiting)print('대기 이유 · '+(waitingLabel[status.waiting]||status.waiting))
          if(isHeld(job))print(holdText(job,hold))
        }
        return 0
      }
      if(command==='diff'&&args.lane!==undefined){
        const {diff}=await request('/diff/'+id+'/lane/'+args.lane)
        if(args.json)print(JSON.stringify({id,lane:Number(args.lane),diff},null,2))
        else print(diff||'이 레인에서 변경된 파일이 없습니다.')
        return 0
      }
      if(command==='diff'&&isHeld(job)){
        const change=await heldChange(job),hold=job.hold??change.hold
        if(args.json){print(JSON.stringify({id,status:job.status,note:job.note||'',hold,diff:change.diff||''},null,2));return 0}
        print(`[${job.status}] ${id}`)
        print(holdText(job,hold))
        if(change.diff)print('\n--- 보류 전에 통합된 변경 ---\n'+change.diff)
        return 0
      }
      const change=await request('/diff/'+id)
      if(command==='diff'){
        const open=change.unmet??(job.quality?.evidence?.verdicts||[]).filter(v=>v.status==='미충족')
        const validation=change.validation??job.validation
        if(args.json){print(JSON.stringify({id,status:job.status,validation,open,hash:change.hash,diff:change.diff,source:change.source},null,2));return 0}
        print(`[${job.status}] 검증 ${!validation?'없음':!validation.ok?'실패':validation.unverified?'미검증':'통과'} · 미충족 ${open.length}건${job.applied?' · 반영됨':''}`)
        for(const v of open)print('- [미충족] '+(v.item||v.reason))
        print(change.diff||'변경된 파일이 없습니다.')
        return 0
      }
      await request('/control',{action:'apply',id,hash:change.hash})
      print('원본에 반영했습니다(커밋 안 함) · '+id)
      return 0
    }

    if(command==='ask'){
      const body={prompt,session,projectId:state.projectId,requestId:randomUUID(),source:'orca',...(mode==='Chat'?{chat:true}:{mode})}
      if(args.continue){
        const target={projectId:state.projectId,session,remote:state.remote}
        const candidates=(state.jobs||[]).filter(job=>canContinue(job,target)&&job.steps?.some(s=>s.role==='개발'&&s.status==='완료'))
        let parent
        if(args.continue===true){
          for(const candidate of candidates.filter(job=>!job.supersededBy).sort((a,b)=>(b.date??0)-(a.date??0))){
            if(state.remote){
              if(!candidate.changed)continue
            }else{
              try{if(!(await request('/diff/'+candidate.id)).diff)continue}
              catch(error){if(error.status===409)continue;throw error}
            }
            parent=candidate
            break
          }
        }else parent=candidates.find(job=>job.id===args.continue)
        if(!parent)return fail('이 대화에서 이어갈 수 있는 완료된 작업이 없습니다.')
        body.continueFrom=parent.id
      }
      for(const name of LOCAL_ASK_FLAGS){
        if(!args[name])continue
        if(state.remote)stderr.write('경고: 원격 연결에서는 서버가 --'+name+' 옵션을 무시합니다. 이 옵션 없이 요청합니다.\n')
        else body[name]=true
      }
      const ignored=args['ignore-reserve']===true?state.available||[]:args['ignore-reserve']
      if(ignored){
        if(!ignored.length)return fail('보존 한도를 무시할 수 있는 AI가 없습니다. 사용 가능한 AI가 있는지 확인하세요.')
        body.ignoreReserve=ignored
      }
      let id
      try{({id}=await request('/jobs',body))}
      catch(error){
        const unknown=error.code==='invalid_ignore_reserve'?ignored?.filter(name=>!state.available?.includes(name)):[]
        if(!unknown?.length)throw error
        return fail('--ignore-reserve에 사용할 수 없는 AI 이름이 있습니다: '+unknown.join(', ')+'\n사용 가능한 AI: '+(state.available?.join(', ')||'없음'))
      }
      if(!id)return fail('작업 ID를 받지 못했습니다.')
      stderr.write('작업 ID: '+id+'\n')
      if(ignored)stderr.write('이 작업에서만 보존 한도 무시: '+ignored.join(', ')+'\n')
      return await waitForJob(id,timeout)
    }

    if(command==='memory'){
      if(args.clear){
        const result=await request('/sessions/memory',{action:'clear',session})
        if(args.json)print(JSON.stringify(result,null,2))
        else print('세션 기억을 지웠습니다 · '+session)
        return 0
      }
      if(args.goal!==undefined||args.summary!==undefined){
        const body={action:'save',session}
        if(args.goal!==undefined)body.goal=args.goal
        if(args.summary!==undefined)body.summary=args.summary
        const result=await request('/sessions/memory',body)
        if(args.json)print(JSON.stringify(result,null,2))
        else print('세션 기억을 저장했습니다 · '+session)
        return 0
      }
      const memory=await request(memoryPath)
      if(args.json)print(JSON.stringify(memory,null,2))
      else print(memory.markdown||'[세션 장기 기억] (비어 있음)')
      return 0
    }
  }catch(e){return fail(e.message)}
}

function invokedDirectly(){
  try{return !!process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href}catch{return false}
}
if(invokedDirectly())process.exitCode=await runBridge(process.argv.slice(2))
