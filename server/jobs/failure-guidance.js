import {agents} from '../../providers/index.js'
import {over} from './workflow.js'

export const ACTIONS=Object.freeze(['retry','continue','raise-budget','switch-agent','check-connection'])
export const REASON_LIMIT=160
export const SERVER_STOPPED='서버가 종료되어 작업이 중단되었습니다.'
const UNKNOWN='작업을 실행하는 중 오류가 발생했습니다. 자세한 내용은 서버 로그를 확인하세요.'
const NO_AGENT='사용 가능한 AI가 없습니다. 로그인이나 사용량을 확인하세요.'
const NO_TOOL='실행 가능한 도구가 없습니다.'
const NO_CLI=['사용 가능한 CLI를 확인하세요.','최소 잔여량을 충족하는 AI가 없거나 한도 미확인입니다.']

// Fixed sentences only: these can go into notifications, in either language.
const english=new Map([
  [UNKNOWN,'The job hit an unexpected error. Check the server log for details.'],
  [SERVER_STOPPED,'The server stopped before the job finished.'],
  [NO_AGENT,'No AI is available. Check sign-in and usage.'],
  [NO_TOOL,'No AI could run the next step.'],
  [NO_CLI[0],'No AI CLI is available.'],
  [NO_CLI[1],'No AI meets the minimum quota, or its quota is unknown.'],
  ['디스크 공간이 부족합니다.','The disk is full.'],
  ['파일이나 폴더에 접근할 권한이 없습니다.','A file or folder could not be accessed.'],
  ['필요한 프로그램을 찾을 수 없습니다.','A required program was not found.'],
  ['필요한 파일이나 폴더를 찾을 수 없습니다.','A required file or folder was not found.'],
  ['내부 명령의 실행 시간이 초과되었습니다.','An internal command timed out.'],
  ['Git 작업을 처리하지 못했습니다. 저장소 상태를 확인하세요.','A Git operation failed. Check the repository.'],
  ['업로드 폴더가 비어 있거나 안전하게 복사할 수 없습니다.','The upload folder is empty or could not be copied safely.'],
  ['첨부 파일을 작업 폴더에 복사할 수 없습니다. 파일을 다시 첨부하세요.','The attachments could not be copied. Attach them again.'],
  ['선택한 시안을 다시 확인하세요.','The selected design is not available.'],
  ['앞 작업의 변경을 가져오지 못했습니다.','The earlier job’s changes could not be loaded.']
])
const stepEnglish={
  '사용 한도 도달':'usage limit reached','인증 필요':'sign-in required','응답 시간 초과':'response timed out',
  'CLI 실행 실패':'CLI run failed','최종 응답 누락 또는 형식 오류':'no usable final answer',
  '보존 한도 도달 또는 잔여량 미확인':'quota reserve reached or quota unknown',
  '오늘 미측정 AI 호출 상한 도달':'daily limit for unmetered calls reached','배정 권한이 없습니다.':'not allowed for this job'
}

const HIDDEN='[제외]'
// Removed before the text is cut, so a shortened secret cannot slip past a pattern.
const sensitive=[
  [/-----BEGIN [\s\S]*?(?:-----END [^-]*-----|$)/g,HIDDEN],
  [/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi,HIDDEN],
  [/[^\s@<>"'(),:;=]+@[^\s@<>"'(),:;=]+/g,HIDDEN],
  [/\b(?:Bearer|Basic)\s+\S+/gi,HIDDEN],
  [/(?:[\w-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|credential)[\w-]*|비밀번호|토큰|인증\s?키)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|\S+)/gi,HIDDEN],
  [/\b(?:sk-|gh[pousr]_|github_pat_|glpat-|npm_|AKIA|AIza|xox[a-z]-|eyJ)[\w.-]{6,}/g,HIDDEN],
  // Quoted paths may contain spaces.
  [/(["'`])[^"'`\n]*[\\/][^"'`\n]*\1/g,HIDDEN],
  [/(?<![\p{L}\p{N}])(?:[A-Za-z]:|~|\.{1,2})?[\\/][^\s"'`,;)]+(?:(?:[ ][\w.-]+){1,4}[\\/][^\s"'`,;)]*)*/gu,HIDDEN],
  [/[\w.@-]+(?:[\\/][\w.@-]+)+/g,HIDDEN],
  [/(?<![\w-])(?=[\w+=-]*\d)[\w+=-]{20,}/g,HIDDEN]
]
export function cleanReason(value){
  if(typeof value!=='string')return ''
  let text=value.slice(0,2000)
  for(const [pattern,shown] of sensitive)text=text.replace(pattern,shown)
  text=(text.split(/\r?\n/).find(line=>line.trim()&&!/^\s*at\s/.test(line))||'')
    .replace(/\s+at\s+(?:async\s+)?[\w.<>$]+\s*\(.*$/,'').replace(/^\s*(?:\w*Error):\s*/,'')
    .replace(/[\p{Cc}<>]/gu,' ').replace(/\s+/g,' ').trim()
  return text.length>REASON_LIMIT?text.slice(0,REASON_LIMIT-1).trimEnd()+'…':text
}

const hangul=/[가-힣]{2}/
// Raw system and Git messages are never shown. Only messages written for people in this codebase are kept.
export function failureInfo(error,at=Date.now()){
  const message=typeof error?.message==='string'?error.message:typeof error==='string'?error:''
  const code=error?.code
  let reason
  if(['ENOSPC','EDQUOT'].includes(code)||/no space left on device|disk quota exceeded/i.test(message))reason='디스크 공간이 부족합니다.'
  else if(['EACCES','EPERM','EROFS'].includes(code)||/permission denied|operation not permitted/i.test(message))reason='파일이나 폴더에 접근할 권한이 없습니다.'
  else if(code==='ETIMEDOUT')reason='내부 명령의 실행 시간이 초과되었습니다.'
  else if(code==='ENOENT')reason=/^spawn/.test(error.syscall||'')?'필요한 프로그램을 찾을 수 없습니다.':'필요한 파일이나 폴더를 찾을 수 없습니다.'
  else if(/^Command failed: git\b/.test(message))reason='Git 작업을 처리하지 못했습니다. 저장소 상태를 확인하세요.'
  else{
    const text=cleanReason(message)
    reason=hangul.test(text.replaceAll(HIDDEN,''))?text:UNKNOWN
  }
  return {reason,at}
}

const statusReason={
  '시간 종료':'설정한 종료 시각이 지나 작업을 멈췄습니다.',
  '예산 도달':'설정한 토큰 또는 비용 예산에 도달했습니다.',
  '검증 실패':'자동 검증을 통과하지 못했습니다.',
  '인증 필요':'AI 로그인이 필요합니다.',
  '한도 도달':'AI 사용 한도에 도달했습니다.',
  '실패':'작업을 완료하지 못했습니다.',
  '중단':'작업이 완료되기 전에 중단되었습니다.'
}
const stepFailures=['한도 도달','인증 필요','실패']
const isAgent=name=>typeof name==='string'&&Object.hasOwn(agents,name)

function runSteps(job){
  const steps=Array.isArray(job.steps)?job.steps.filter(Boolean):[]
  return steps.filter(s=>(s.started??job.started??0)>=(job.started??0))
}
// The step that ended the run. An earlier failure that another AI took over is not the cause.
function failedStep(job){
  const steps=runSteps(job)
  if(job.status==='인증 필요')return steps.findLast(s=>s.status==='인증 필요')
  if(!['중단','실패','한도 도달'].includes(job.status))return
  const last=steps.at(-1)
  return stepFailures.includes(last?.status)||last?.status==='보류'?last:undefined
}
function cause(job){
  const saved=cleanReason(job.failure?.reason)
  if(saved)return {ko:saved,en:english.get(saved)??english.get(UNKNOWN),notice:true}
  const step=failedStep(job)
  if(step?.status==='보류')return {ko:NO_AGENT,en:english.get(NO_AGENT),notice:true}
  if(step){
    const reason=cleanReason(step.reason)||({'한도 도달':'사용 한도 도달','인증 필요':'인증 필요'})[step.status]||'CLI 실행 실패'
    const name=isAgent(step.name)?step.name+' ':''
    return {ko:name+reason,en:name+(stepEnglish[reason]||(/권한 거부$/.test(reason)?'permission denied':'step failed')),notice:true}
  }
  // Notes also carry progress remarks. Before any AI call, or for a known sentence, the note is the cause.
  const note=cleanReason(job.note)
  if(['중단','실패'].includes(job.status)&&note&&(!runSteps(job).length||note===NO_TOOL))
    return {ko:note,en:english.get(note)??'',notice:english.has(note)}
  return {ko:statusReason[job.status],en:'',notice:false}
}
const guided=job=>Boolean(job&&typeof job==='object'&&!job.synced&&Object.hasOwn(statusReason,job.status))

// For webhook alerts. Adds only what the status does not already say, and never free text from a note.
export function noticeReason(job,language){
  if(!guided(job))return ''
  const {ko,en,notice}=cause(job)
  if(!notice)return ''
  return language==='en'?en&&'Reason: '+en:'원인: '+ko
}

/* What a stopped job can do next, in the fixed order of ACTIONS.
   The caller answers for the server's current state:
   resume    POST /control resume would be accepted
   submit    mode => POST /jobs with this request and mode would be accepted
   available AIs that can be chosen by name
   testable  AIs whose connection test can run now */
export function failureGuidance(job,{resume=false,submit=()=>false,available=[],testable=[]}={}){
  if(!guided(job))return null
  const steps=runSteps(job),failed=failedStep(job)
  const found=new Set()
  // Board bundles and conflict copies carry more than a prompt, so only POST /control can run a bundle again.
  if(!job.boardTasks&&submit(job.mode))found.add('retry')
  if(resume&&job.baseCommit&&job.dir&&!job.chat&&!job.applied&&(!job.parts||job.merged)){
    const spent=(job.tokens||job.usd)&&(job.status==='예산 도달'||over({...job,steps:job.steps||[]}))
    found.add(spent?'raise-budget':'continue')
  }
  const last=failed||steps.findLast(s=>['개발','수정'].includes(s.role))||steps.at(-1)
  const tried=[last?.name,job.mode]
  // A discussion is read-only and chat always uses the main AI; one named AI cannot stand in for either.
  if(!job.chat&&!job.boardTasks&&!['Discuss','Talk'].includes(job.mode)&&available.some(name=>!tried.includes(name)&&submit(name)))found.add('switch-agent')
  const nobody=failed?.status==='보류'||!steps.length&&NO_CLI.includes(job.note)
  const suspects=nobody?isAgent(job.mode)?[job.mode]:testable:failed?[failed.name]:[]
  if(suspects.some(name=>testable.includes(name)))found.add('check-connection')
  return {reason:cause(job).ko,actions:ACTIONS.filter(id=>found.has(id))}
}
