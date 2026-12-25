// Decides whether a request is split into several tasks. The server and the browser preview share this file,
// so keep it free of Node APIs and server modules.
const DOMAIN_PATTERNS=[
  /백엔드|서버|엔드포인트|라우트|미들웨어|데이터베이스|스키마|\b(?:api|db|backend|server|endpoint|database|schema)\b/i,
  /프론트|화면|레이아웃|컴포넌트|스타일|\b(?:ui|ux|css|frontend|component|page)\b/i,
  /인증|권한|보안|세션|\b(?:oauth|jwt|auth|security)\b/i,
  /마이그레이션|아키텍처|설계|리팩터링|분리|모듈화|\b(?:migration|architecture|refactor)\b/i,
  /문서|설정|배포|파이프라인|\b(?:readme|ci|config)\b/i
]
// "먼저" that describes order in data ("먼저 와야 하는 노드") is not a request to work in steps.
// A bare "이후" also means "after" inside a spec ("+ 이후는 무시"), so only sequencing phrases count.
const PHASE_CUE_RE=/먼저(?!\s*(?:와야|와서|오는|오도록|오게|온\s|나와|나오|놓|위치|등장))|그\s*다음|(?:그|이|완료|끝난|마친)\s*(?:이후|후에)|한\s*(?:이후|후에)|단계별|1단계|2단계|차례로|순차적으로|and then|after that|step by step|then\s+(?:add|update|write|run|test|integrate)/i
const ACTION_VERB_RE=/구현|작성|추가|수정|연동|검증|테스트|분리|적용|리팩터링|생성|개선|설계|통합|\b(?:implement|add|update|write|build|refactor|integrate|test|design|migrate)\b/gi
const TRIVIAL_EDIT_RE=/^(?:단일\s*파일\s*)?(?:오타|문구|번역|요약|색상|주석|typo|copy|color).{0,24}$/i

// Planning and difficulty should agree about repeated paths and supporting tests.
const FILE_TOKEN=/(?<![\w가-힣./\\-])[\w가-힣./\\-]+\.(?:[cm]?[jt]sx?|json|s?css|html?|vue|svelte|py|go|rs|md|sql|ya?ml|java|kt|swift|rb|php|[ch](?:pp)?|cs|sh|txt|csv)\b/gi
const TEST_FILE=/(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:^|\/)test_|(?:^|[./_-])(?:tests?|spec)\.[^./]+$/i
export function fileScope(prompt){
  const files=new Set()
  const domainPrompt=prompt.replace(FILE_TOKEN,file=>{
    const path=file.replaceAll('\\','/').replace(/^\.\//,'')
    // Dotted keys such as 'a.b.c' read like a C file named a.b; a real name has a longer part somewhere.
    if(!path.includes('/')&&/^(?:\w\.)+\w$/.test(path))return file
    if(TEST_FILE.test(path))return ' '
    files.add(path.toLowerCase())
    return file
  })
  return {count:files.size,domainPrompt}
}

export function shouldPlan(job){
  const prompt=(job.prompt||'').trim()
  if(job.mode==='Parallel')return 'parallel'
  if(job.mode!=='Auto')return false
  // "동시에" alone also describes the data ("nodes that can sit side by side"); ask for parallel work only
  // when it is tied to doing the work.
  if(/병렬|동시에\s*(?:진행|작업|처리|실행|개발|수정|구현|맡|나눠|돌려)|in parallel/i.test(prompt))return 'parallel'
  if(prompt.length>=400)return 'complex'
  const bullets=(prompt.match(/^\s*(?:[-*•]|\d+[.)])\s+\S/gm)||[]).length
  if(bullets>=2)return 'complex'
  if(!prompt||TRIVIAL_EDIT_RE.test(prompt))return false
  const {count,domainPrompt}=fileScope(prompt)
  if(count>=2)return 'complex'
  const hasPhaseCue=PHASE_CUE_RE.test(prompt)
  const singleFileWithoutSteps=count===1&&bullets===0&&!hasPhaseCue
  if(prompt.length>=220&&!singleFileWithoutSteps)return 'complex'
  const domainHits=DOMAIN_PATTERNS.reduce((n,re)=>n+(re.test(domainPrompt)?1:0),0)
  const verbs=new Set((prompt.match(ACTION_VERB_RE)||[]).map(v=>v.toLowerCase()))
  if(domainHits>=2&&(verbs.size>=1||prompt.length>=18))return 'complex'
  if(hasPhaseCue&&verbs.size>=2)return 'complex'
  return false
}

// What the workflow does with that decision: a conflict stays in one tree, and lanes need two free AIs.
export function expectsSplit(job,agents){
  if(job.resolve||Number.isFinite(agents)&&agents<2)return false
  return shouldPlan(job)
}
