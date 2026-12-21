#!/usr/bin/env node
// Orca ↔ Anthias local bridge. Talks only to the loopback Anthias server and
// never prints the local /state access key or grant.
import {realpathSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {localLink,openBrowser,readLocalKey} from './local-auth.js'

const USAGE=`사용법: node bridge.mjs <명령> [옵션]
  pull   [--url <주소>] [--session <이름>] [--json]
  sync   [--url <주소>] [--session <이름>] [--agent <이름>] [--prompt <텍스트>] [--reply <텍스트|->] [--goal <텍스트>]
         [--work <유형> --result pass|fail [--model <모델>]] (직접 한 작업의 결과를 배정 학습에 기록)
         [--decision <텍스트>]... [--issue <텍스트>]... [--resolve <#ID|텍스트>]... [--no-timeline] [--json]
  ask    [--url <주소>] [--session <이름>] [--mode Discuss|Auto|Review|Chat] [--timeout <초>] [--json] <요청...>
  diff   <작업 ID>   작업이 만든 변경과 검증 결과 보기
  apply  <작업 ID>   확인한 변경을 원본에 반영 (커밋하지 않음)
  open   이 PC의 브라우저를 로그인된 상태로 열기
  memory [--url <주소>] [--session <이름>] [--goal <텍스트>] [--summary <텍스트>] [--clear] [--json]
환경 변수: ANTHIAS_URL (원격 HTTPS 또는 로컬), ANTHIAS_KEY (원격 Bearer 키), ANTHIAS_PORT 또는 PORT (기본 4317)`

const VALUE_FLAGS=new Set(['url','session','agent','prompt','reply','goal','decision','issue','resolve','mode','timeout','summary','work','result','model'])
const MULTI_FLAGS=new Set(['decision','issue','resolve'])
const BOOL_FLAGS=new Set(['json','no-timeline','clear','help'])
const MODES=['Discuss','Auto','Review','Chat']
const RUNNING=new Set(['실행 중','대기열','승인 대기','복구 대기'])
const LOOPBACK=new Set(['127.0.0.1','localhost','[::1]'])

export function parseArgs(argv){
  const out={_:[],decision:[],issue:[],resolve:[]}
  for(let i=0;i<argv.length;i++){
    const arg=argv[i]
    if(arg==='--'){out._.push(...argv.slice(i+1));break}
    if(!arg.startsWith('--')){out._.push(arg);continue}
    let [name,value]=arg.slice(2).split(/=(.*)/s,2)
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
const compactJob=job=>({id:job.id,date:job.date,mode:job.mode,status:job.status,source:job.source||'',prompt:job.prompt,
  note:job.note||'',reply:finalStep(job)?.text||'',agents:[...new Set((job.steps||[]).map(s=>s.name).filter(Boolean))]})

export async function runBridge(argv,{fetchImpl=globalThis.fetch,baseUrl=defaultBase(),apiKey=process.env.ANTHIAS_KEY||'',stdout=process.stdout,stderr=process.stderr,
  stdin=process.stdin,sleep=ms=>new Promise(r=>setTimeout(r,ms)),pollMs=2000,now=Date.now,localKey=readLocalKey(),open=openBrowser,worker=!!process.env.ANTHIAS_WORKER}={}){
  const print=text=>stdout.write(text.endsWith('\n')?text:text+'\n')
  const fail=(text,code=1)=>{stderr.write(text+'\n');return code}
  let args
  try{args=parseArgs(argv)}catch(e){return fail(e.message+'\n'+USAGE,2)}
  const [command,...rest]=args._
  if(!command||args.help)return command||args.help?(print(USAGE),0):fail(USAGE,2)

  if(worker&&['ask','apply','open'].includes(command))return fail('Anthias가 실행한 작업 안에서는 새 작업을 맡기거나 반영할 수 없습니다. 직접 처리하세요.',2)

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

  let cachedProjectId=''
  async function request(path,body){
    let res
    const headers=apiKey?{authorization:'Bearer '+apiKey}:isLoopback&&localKey?{authorization:'Bearer '+localKey}:{}
    if(body!==undefined&&apiKey){
      if(!cachedProjectId){
        const st=await request('/state')
        if(st?.projectId)cachedProjectId=st.projectId
      }
      if(cachedProjectId)headers['x-anthias-project']=cachedProjectId
    }
    try{
      res=await fetchImpl(origin+path,body===undefined?{method:'GET',headers}:{
        method:'POST',body:JSON.stringify(body),headers:{...headers,'content-type':'application/json',origin}
      })
    }catch{throw Error('Anthias 서버에 연결할 수 없습니다 ('+origin+')')}
    let data={}
    try{data=await res.json()}catch{}
    if(res.status===401&&data.local)throw Error('로컬 인증 키가 맞지 않습니다. 서버를 실행한 사용자 계정에서 다시 실행하세요.')
    if(!res.ok)throw Error('요청 실패 '+path+' ('+res.status+')')
    return data
  }

  const session=args.session===undefined?'기본':String(args.session).trim()
  if(!session||session.length>60)return fail('세션 이름은 1~60자여야 합니다.',2)
  const memoryPath='/sessions/memory?session='+encodeURIComponent(session)

  try{
    if(command==='open'){
      if(!isLoopback)return fail('이 PC의 주소만 열 수 있습니다.',2)
      open(await localLink(origin,localKey,fetchImpl))
      print('브라우저를 열었습니다.')
      return 0
    }

    if(command==='pull'){
      const [memory,state]=await Promise.all([request(memoryPath),request('/state')])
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

    if(command==='diff'||command==='apply'){
      const id=rest[0]
      if(!/^[a-f0-9-]{36}$/i.test(id||''))return fail('작업 ID가 필요합니다.\n'+USAGE,2)
      const job=((await request('/state')).jobs||[]).find(j=>j.id===id)
      if(!job)return fail('작업을 찾을 수 없습니다. ('+id+')')
      const change=await request('/diff/'+id)
      const open=(job.quality?.evidence?.verdicts||[]).filter(v=>v.status==='미충족')
      if(command==='diff'){
        if(args.json){print(JSON.stringify({id,status:job.status,validation:job.validation,open,hash:change.hash,diff:change.diff},null,2));return 0}
        print(`[${job.status}] 검증 ${!job.validation?'없음':!job.validation.ok?'실패':job.validation.unverified?'미검증':'통과'} · 미충족 ${open.length}건${job.applied?' · 반영됨':''}`)
        for(const v of open)print('- [미충족] '+(v.item||v.reason))
        print(change.diff||'변경된 파일이 없습니다.')
        return 0
      }
      if(!change.diff)return fail('반영할 변경이 없습니다.')
      if(job.validation?.ok===false||open.length)return fail('검증 실패 또는 미충족 항목이 있어 반영하지 않았습니다. diff로 확인하세요.')
      try{await request('/control',{action:'apply',id,hash:change.hash})}
      catch(e){return fail(/\(409\)/.test(e.message)?'반영할 수 없습니다. 원본에 미커밋 변경이 있거나, 작업 이후 커밋이 바뀌었거나, 다른 작업이 실행 중입니다.':e.message)}
      print('원본에 반영했습니다(커밋 안 함) · '+id)
      return 0
    }

    if(command==='ask'){
      const prompt=rest.join(' ').trim()
      if(!prompt)return fail('요청 내용이 필요합니다.\n'+USAGE,2)
      const mode=args.mode||'Discuss'
      if(!MODES.includes(mode))return fail('--mode는 '+MODES.join('|')+' 중 하나여야 합니다.',2)
      const timeout=args.timeout===undefined?180:Number(args.timeout)
      if(!Number.isFinite(timeout)||timeout<=0)return fail('--timeout은 양수(초)여야 합니다.',2)
      const body={prompt,session,requestId:randomUUID(),source:'orca',...(mode==='Chat'?{chat:true}:{mode})}
      const {id}=await request('/jobs',body)
      if(!id)return fail('작업 ID를 받지 못했습니다.')
      const deadline=now()+timeout*1000
      let job
      for(;;){
        const state=await request('/state')
        job=(state.jobs||[]).find(j=>j.id===id)
        if(!job)return fail('작업을 찾을 수 없습니다. 선택된 프로젝트가 바뀌었는지 확인하세요. ('+id+')')
        if(!RUNNING.has(job.status))break
        if(now()>=deadline)return fail('시간 초과 · 작업은 계속 실행 중입니다 ('+id+', '+job.status+')',3)
        await sleep(pollMs)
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
  return fail('알 수 없는 명령: '+command+'\n'+USAGE,2)
}

function invokedDirectly(){
  try{return !!process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href}catch{return false}
}
if(invokedDirectly())process.exitCode=await runBridge(process.argv.slice(2))
