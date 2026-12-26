import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {councilCall,missingOpinions} from './council-call.js'
import {clip} from './session-memory.js'

// Conversation between several AIs. This first stage asks each one once and stops there.
// It never sees the project: the calls run in an empty folder and get only the session memory.
export const TALK_ROLE='토의 의견'
export const isTalk=job=>job?.mode==='Talk'

const MAX_PARTICIPANTS=4
const ANSWER_LIMIT=1200
const SUMMARY_LINE=120
const INSTRUCTION=[
  '여러 AI가 사용자의 대화 주제에 각자 독립적으로 의견을 내는 토의입니다. 다른 참여자의 의견은 보이지 않습니다.',
  '코드나 파일을 읽지 마세요. 현재 폴더는 비어 있습니다. 파일 검색, 명령 실행, 파일 수정, 네트워크 접근도 하지 말고 요청과 아래 세션 기억만으로 답하세요.',
  '확인하지 않은 코드 내용을 사실처럼 쓰지 말고, 모르는 것은 모른다고 쓰세요. 요청과 같은 언어로 답하세요(기본 한국어).',
  '의견과 이유를 먼저 쓰고 가정이나 우려가 있으면 덧붙이세요. 12줄, '+ANSWER_LIMIT+'자 이내로 쓰세요.'
].join('\n')

const opinions=job=>(job.steps||[]).filter(s=>s.role===TALK_ROLE&&s.status==='완료'&&String(s.text||'').trim())

// One line for the session memory. It stays a single line that starts with its own label, so a
// [결정] or [쟁점] tag inside one opinion is never stored as something the session agreed on.
export function talkSummary(job){
  const rows=opinions(job).map(({name,text})=>{
    const line=String(text).split(/\r?\n/).map(l=>l.replace(/^[\s>#*-]+/,'').replace(/\*\*|`/g,'').trim()).find(Boolean)
    // Clipped with the memory's own helper, which masks credentials before it cuts.
    return name+': '+clip(line,SUMMARY_LINE)
  })
  return rows.length?'토의 의견(합의 아님) '+rows.join(' / '):''
}

export async function runTalk(job,save,pool,call,health,options={}){
  const paused=health?.snapshot?.()||{}
  const limit=Number.isInteger(options.maxParticipants)&&options.maxParticipants>0?Math.min(MAX_PARTICIPANTS,options.maxParticipants):MAX_PARTICIPANTS
  const invited=[...new Set(pool||[])],names=invited.filter(name=>!paused[name]).slice(0,limit)
  if(!names.length){
    job.steps.push({name:'Talk',role:'선택',status:'보류',text:'사용 가능한 CLI가 없습니다. 인증 또는 사용량을 확인한 뒤 다시 요청하세요.'})
    save()
    return '중단'
  }
  if(options.signal?.aborted)return '중단'
  if(options.over?.())return '예산 도달'

  const firstStep=job.steps.length
  const prompt=[INSTRUCTION,options.context,'요청',job.prompt].filter(Boolean).join('\n')
  const dir=fs.mkdtempSync(join(tmpdir(),'anthias-talk-'))
  try{
    await Promise.all(names.map(name=>councilCall({
      job,save,health,name,prompt,dir,role:TALK_ROLE,stats:options.stats,signal:options.signal,
      call:(name,prompt,dir,selection,opts)=>call(name,prompt,dir,selection,{...opts,outsideRepo:true})
    })))
  }finally{
    // A leftover empty folder must not hide what the participants said.
    try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})}catch{}
  }
  if(options.signal?.aborted)return '중단'

  const steps=job.steps.slice(firstStep),answered=opinions({steps}).map(s=>s.name)
  if(answered.length<names.length&&options.over?.())return '예산 도달'
  if(!answered.length)return '중단'
  if(answered.length===1){
    const missing=missingOpinions(job,invited.filter(n=>paused[n]).map(n=>[n,paused[n].reason]),steps.filter(s=>!answered.includes(s.name)),answered[0])
    const note=`의견이 ${answered[0]} 1개만 모여 단독 의견입니다.`+
      (missing.size?' 빠진 AI: '+[...missing].map(([n,reason])=>`${n}(${reason})`).join(', '):'')
    job.note=[job.note,note].filter(Boolean).join(' · ')
    save()
    if(missing.size)return '검토 필요'
  }
  return '완료'
}
