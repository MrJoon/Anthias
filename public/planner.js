// Standard text rates in USD per million tokens, checked 2026-12-13.
// https://developers.openai.com/api/docs/pricing
// https://ai.google.dev/gemini-api/docs/pricing
// input, cached input, output, 30-minute cache write
export const rates={
  'gpt-6.1-terra':[1,.05,5,1.25],
  'gpt-6.2-sol':[2,.1,10,2.5],
  'gpt-6.3-astra':[8,.4,40,10],
  'gemini-4-hydrogen':[1.5,.075,7.5],
  'gemini-4-neon':[3,.15,15]
}
export const efforts=['auto','low','medium','high','xhigh']
export const models={
  Codex:['gpt-6.1-terra','gpt-6.2-sol','gpt-6.3-astra'],
  Gemini:['gemini-4-hydrogen','gemini-4-neon','gemini-4-neon']
}
const categoryPatterns=[
  ['ui',/\b(ui|ux|css|html|frontend|layout|responsive)\b|화면|반응형|타이포|스타일|레이아웃|가독성|프론트|디자인/i],
  ['architecture',/설계|아키텍처|시스템 구조|데이터 모델|architecture|system design/i],
  ['debug',/버그|오류|에러|디버그|크래시|예외|고쳐|장애|실패|fix|bug|error/i],
  ['test',/테스트|검증|커버리지|test|spec/i],
  ['review',/리뷰|검토|감사|점검|보안|review|audit/i],
  ['docs',/문서|설명|요약|번역|주석|가이드|readme|doc/i],
  ['refactor',/리팩|최적화|성능|개선|refactor/i]
]
const categoryScale={
  docs:.75,review:.8,ui:1,general:1,test:1.05,debug:1.15,refactor:1.2,architecture:1.35
}
const effortLevels=['low','medium','high','xhigh']
const detectCategory=prompt=>categoryPatterns.find(([,re])=>re.test(prompt||''))?.[0]||'general'
const complexPrompt=prompt=>/보안|결제|인증|마이그레이션|아키텍처|병렬|동시성|security|migration|architecture/i.test(prompt||'')
// Keep greetings and capability questions narrow so an edit request never becomes chat.
export function followUp(prompt){
  return /^(?:그래서(?:요|\s*어떻게\s*(?:된거야|됐어))?|그럼(?:요)?|그\s*다음은?|왜(?:요|지|그런데|그런거야)?|무슨\s*(?:뜻|말)(?:이야|인가요)?|좀\s*더\s*자세히|다시\s*설명해\s*줘|what next|why|so what)[.?!？~\s]*$/i.test(String(prompt||'').trim())
}
export function smallTalk(prompt){
  if(followUp(prompt))return true
  return /^(?:(?:안녕|안녕하세요|반가워|고마워|감사합니다|hi|hello|thanks)|(?:(?:넌|너는|너|여기서)\s*)?(?:뭘|무엇을|뭐)\s*할\s*수\s*(?:있니|있어|있나요|있어용|있죠|있나)|뭐가\s*대기야|what can you do)[!.?~？\s]*$/i.test(String(prompt||'').trim())
}
export const explainOnly=prompt=>String(prompt||'').length<=160 &&
  /(?:설명|요약|알려)\s*(?:해\s*)?(?:줘|주세요|줄래|해줘)?[.?!\s]*$/i.test(prompt) &&
  !/수정|추가|생성|구현|실행해|바꿔|고쳐|변경|삭제|작성|배포|커밋|푸시|파일로|리팩|만들|설치|업데이트|적용|진행|저장|테스트해|확인하고|한 뒤|하고 나서|해주고|해 주고/.test(prompt)
const simplePrompt=prompt=>String(prompt||'').length<=160 && /오타|문구|번역|요약|색상|typo|summarize/i.test(prompt||'')
const isFailureStatus=status=>status==='실패'||status==='검증 실패'

export function estimate(model,{input,output,cached=0,write=0}){
  const rate=rates[model]
  if(!rate || ![input,output,cached,write].every(n=>Number.isSafeInteger(n)&&n>=0)
    || cached+write>input || input>200000 || (write&&!rate[3]))return null
  return ((input-cached-write)*rate[0]+cached*rate[1]+output*rate[2]+write*(rate[3]||0))/1e6
}
export function plan(job,name,reviewer=false,options={}){
  if(name==='Grok')return {effort:'CLI 기본값'}
  const prompt=String(job?.prompt||'')
  const complex=complexPrompt(prompt)
  const light=!complex&&!reviewer&&(smallTalk(prompt)||explainOnly(prompt)||(job?.chat&&prompt.length<=100&&detectCategory(prompt)==='general'))
  const simple=light||simplePrompt(prompt)
  const baseTier=complex?2:simple&&!reviewer?0:1
  const steps=Array.isArray(job?.steps)?job.steps:[]
  const failedSteps=steps.filter(s=>s&&!s.denied&&isFailureStatus(s.status)&&(reviewer?['검토','재검토'].includes(s.role):!['검토','재검토','계획'].includes(s.role)))
  const validationFail=!reviewer&&job?.validation?.ok===false&&!failedSteps.some(s=>s.status==='검증 실패')?1:0
  const explicitFail=Math.max(
    Number.isFinite(job?.failures)?Math.max(0,Math.floor(job.failures)):0,
    Number.isFinite(job?.retries)?Math.max(0,Math.floor(job.retries)):0,
    job?.retry?1:0,
    Number.isFinite(options?.failures)?Math.max(0,Math.floor(options.failures)):0,
    options?.retry?1:0
  )
  const failCount=Math.max(failedSteps.length+validationFail,explicitFail)
  let historyBump=0
  const stats=options?.stats||job?.stats
  if(stats&&baseTier<2){
    const cat=reviewer?'review':(job?.category||detectCategory(prompt))
    const baseModel=models[name]?.[baseTier]
    const stat=(baseModel&&stats[cat]?.[name]?.models?.[baseModel])||stats[cat]?.[name]
    if(stat&&stat.n>=2){
      const wSum=stat.weightSum||(1-.94**stat.n)/.06
      const passRate=wSum>0?(stat.pass||0)/wSum:1
      const reworkRate=Number.isFinite(stat.reworkRate)?stat.reworkRate:(wSum>0?(stat.rework||0)/wSum:0)
      if(passRate<0.6||reworkRate>0.35)historyBump=1
    }
  }
  const bump=light?0:failCount+historyBump
  const tier=Math.min(2,baseTier+bump)
  let effortIdx=Math.min(3,baseTier+bump)
  if(!light&&failCount>0&&failedSteps.some(s=>s.name===name&&s.effort===effortLevels[effortIdx])){
    effortIdx=Math.min(3,effortIdx+1)
  }
  const effort=job?.effort && job.effort!=='auto'?job.effort:effortLevels[effortIdx]
  const model=job?.model && models[name]?.includes(job.model)?job.model:models[name]?.[tier]
  return {model,effort}
}
const RISKY=/보안|인증|결제|마이그레이션|security|migration|payment|billing|\b(?:auth|oauth|jwt)\b/i
export const riskyPrompt=prompt=>RISKY.test(String(prompt||''))
export function needsReview(job){
  return job?.mode==='Review'||(job?.mode==='Auto'&&(job.crossReview??riskyPrompt(job?.prompt)))
}
export function hasIndependentReview(job){
  const steps=Array.isArray(job?.steps)?job.steps:[]
  const devSteps=steps.filter(s=>s&&s.status==='완료'&&(s.role==='개발'||s.role==='수정'))
  if(!devSteps.length||devSteps.some(s=>!s.name))return false
  const authors=new Set(devSteps.map(s=>s.name))
  const lastDev=steps.lastIndexOf(devSteps.at(-1))
  return steps.some((s,i)=>i>lastDev&&s&&s.status==='완료'&&(s.role==='검토'||s.role==='재검토')&&s.independent!==false&&Boolean(s.name)&&!authors.has(s.name))
}
export function publishBlock(job,options={}){
  const steps=Array.isArray(job?.steps)?job.steps:[]
  const latestReview=steps.findLast(s=>s&&s.status==='완료'&&(s.role==='검토'||s.role==='재검토'))
  const verdicts=Array.isArray(job?.quality?.evidence?.verdicts)?job.quality.evidence.verdicts
    :Array.isArray(latestReview?.verdicts)?latestReview.verdicts:[]
  if(verdicts.some(v=>v?.status==='미충족')){
    return {code:'unmet_verdict',reason:'미충족 검토 항목이 있어 푸시할 수 없습니다.'}
  }
  // A review that could confirm nothing is not a review.
  const hollow=verdicts.length>0&&verdicts.every(v=>v?.status==='미확인')
  if(job?.risky&&(hollow||!hasIndependentReview(job))){
    return {code:'risky_unreviewed',reason:'위험 작업은 다른 AI의 독립 검토 완료 후 푸시할 수 있습니다.'}
  }
  if(job?.validation?.unverified===true&&options?.acceptUnverified!==true){
    return {code:'unverified',reason:'구문 검사·테스트가 실행되지 않은 미검증 변경입니다.'}
  }
  return null
}
const GLOBAL_READ_ONLY=/읽기\s*전용|\bread[- ]?only\b|계획만|설명만|분석만|계획을?\s*세워|어떻게[^.!?\n]*[?？]\s*$|\bplan\s+only\b|\bexplain\s+(?:only|how|why|what)\b|^\s*explain\b/i
const PROHIBITED_EDIT=/(?:수정|변경|편집|삭제|작성|생성|추가|커밋|푸시|바꾸|고치|건드리)(?:(?:[\s·,/ㆍ]|및|이나|나|또는|과|와|하거나)+(?:수정|변경|편집|삭제|작성|생성|추가|커밋|푸시|셸|명령|실행|도구))*(?:[은는도을를])?(?:\s*(?:금지|불가|없이|안\s*함|하지\s*(?:마(?:세요|라|시오)?|말고|말아|않(?:고|도록|음|습니다)))|하지\s*(?:마(?:세요|라|시오)?|말고|말아|않(?:고|도록|음|습니다))|지\s*(?:마(?:세요|라|시오)?|말고|말아|않(?:고|도록|음|습니다)))|\b(?:do\s+not|don['’]?t|never|without)\s+(?:modify|modifying|edit|editing|change|changing|touch|touching|alter|altering|update|updating|write|writing|delete|deleting|remove|removing|create|creating|fix|fixing|refactor|refactoring)(?:\s+(?:or|and|\/)\s+(?:modify|modifying|edit|editing|change|changing|touch|touching|alter|altering|update|updating|write|writing|delete|deleting|remove|removing|create|creating|fix|fixing|refactor|refactoring|run|running|execute|executing))*\b|\bno\s+(?:(?:file|code)\s+)?(?:modifications?|edits?|changes?)\b/gi
const POSITIVE_EDIT=/수정|추가(?!\s*(?:지시|질문|설명))|생성|구현|바꿔|고쳐|변경|삭제|리팩|만들|업데이트|적용해|\b(?:fix|implement|add|update|remove|create|refactor|change|edit|modify)\b/i
export function readOnlyRequest(prompt){
  const text=String(prompt||'').trim()
  if(!text)return false
  if(smallTalk(text)||explainOnly(text)||GLOBAL_READ_ONLY.test(text))return true
  const stripped=text.replace(PROHIBITED_EDIT,' ')
  return stripped!==text&&!POSITIVE_EDIT.test(stripped)
}
export function expectsPatch(prompt){
  const text=String(prompt||'').trim()
  if(!text||readOnlyRequest(text))return false
  return POSITIVE_EDIT.test(text.replace(PROHIBITED_EDIT,' '))
}

function priceTokens(model,input,output){
  const rate=rates[model]
  if(!rate)return null
  const i=Math.max(0,Math.round(input)),o=Math.max(0,Math.round(output))
  return (i*rate[0]+o*rate[2])/1e6
}

export function forecast(job={},jobs=[]){
  const safeJob=job&&typeof job==='object'?job:{}
  const prompt=String(safeJob.prompt||'')
  const category=safeJob.category||detectCategory(prompt)
  const explicitProvider=safeJob.provider||safeJob.name||(safeJob.mode&&!['Auto','Review','Parallel'].includes(safeJob.mode)?safeJob.mode:null)
  const provider=explicitProvider||'Codex'
  const pick=plan(safeJob,provider,false)
  const model=pick.model||null
  const effort=pick.effort||'medium'
  const review=Boolean(safeJob.review??needsReview(safeJob))
  const parallel=safeJob.mode==='Parallel'||(safeJob.mode==='Auto'&&/병렬|동시에|in parallel/i.test(prompt))

  const baseTier=complexPrompt(prompt)?2:simplePrompt(prompt)?0:1
  const promptTok=Math.ceil(prompt.length/2.5)
  const scale=categoryScale[category]??1
  const tierIn=[4500,12000,24000][baseTier]
  const tierOut=[600,1600,3200][baseTier]
  let baseInput=Math.round((tierIn+promptTok*(baseTier+1))*scale)
  let baseOutput=Math.round(tierOut*scale)
  if(review){
    baseInput+=Math.round(baseInput*.55)
    baseOutput+=Math.round(baseOutput*.45)
  }
  if(parallel){
    baseInput=Math.round(baseInput*1.8)
    baseOutput=Math.round(baseOutput*1.8)
  }
  const baseTokens=baseInput+baseOutput

  let tokW=0,obsInSum=0,obsOutSum=0,obsTokSum=0
  let sameUsdW=0,sameUsdSum=0,anyUsdW=0,anyUsdSum=0
  let samples=0
  const list=Array.isArray(jobs)?jobs:[]
  for(let idx=0;idx<list.length;idx++){
    const h=list[idx]
    const steps=Array.isArray(h?.steps)?h.steps:[]
    const usable=steps.filter(s=>s&&s.role!=='계획'&&Number.isFinite(s.usage?.input)&&Number.isFinite(s.usage?.output))
    if(!usable.length)continue
    const hCat=h.category||detectCategory(h.prompt)
    const catMatch=hCat===category
    const hReview=Boolean(h.review??(usable.some(s=>s.role==='검토')||needsReview(h)))
    const hParallel=h.mode==='Parallel'||usable.some(s=>s.lane!=null&&s.lane>1)
    const modelMatch=Boolean(model&&usable.some(s=>s.model===model))
    const providerMatch=Boolean(explicitProvider&&usable.some(s=>s.name===explicitProvider))
    let w=0.92**idx
    w*=catMatch?1:.15
    if(modelMatch)w*=1.5
    else if(providerMatch)w*=1.3
    w*=(hReview===review&&hParallel===parallel)?1.25:.85
    const hIn=usable.reduce((sum,s)=>sum+Math.max(0,s.usage.input),0)
    const hOut=usable.reduce((sum,s)=>sum+Math.max(0,s.usage.output),0)
    const hTok=hIn+hOut
    if(hTok<=0)continue
    if(catMatch)samples++
    tokW+=w
    obsInSum+=w*hIn
    obsOutSum+=w*hOut
    obsTokSum+=w*hTok
    const pricedSteps=usable.filter(s=>Number.isFinite(s.usage?.usd))
    if(pricedSteps.length===usable.length){
      const hUsd=pricedSteps.reduce((sum,s)=>sum+Math.max(0,s.usage.usd),0)
      anyUsdW+=w
      anyUsdSum+=w*hUsd
      if(modelMatch||(!model&&providerMatch)){
        sameUsdW+=w
        sameUsdSum+=w*hUsd
      }
    }
  }

  const priorW=1
  const predTokens=Math.round((baseTokens*priorW+obsTokSum)/(priorW+tokW))
  const predInput=Math.round((baseInput*priorW+obsInSum)/(priorW+tokW))
  const predOutput=Math.max(0,predTokens-predInput)

  let usd=null
  if(model&&rates[model]){
    const rateUsd=priceTokens(model,predInput,predOutput)
    if(sameUsdW>0){
      usd=(rateUsd*priorW+sameUsdSum)/(priorW+sameUsdW)
    }else{
      usd=rateUsd
    }
  }else if(sameUsdW>0){
    usd=sameUsdSum/sameUsdW
  }else if(anyUsdW>0&&!explicitProvider){
    usd=anyUsdSum/anyUsdW
  }
  if(usd!=null)usd=Math.round(usd*1e6)/1e6

  return {tokens:Math.max(0,predTokens),usd,samples,category,model,effort}
}
