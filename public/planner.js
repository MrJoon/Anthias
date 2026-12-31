import {fileScope,expectsSplit} from './plan-rules.js'
export {fileScope}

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
// The fixed part of what a person can pick; `pickable` adds the rest. Claude has none: its models are the ones
// found in Claude Code, and automatic work keeps Claude Code's own default, so it has no steps in `models` either.
export const choices={...models,Claude:[]}
// Aliases Claude was offered before its list came from Claude Code. Saved choices and tasks may still name them.
const LEGACY={Claude:['fable','opus','sonnet','haiku']}
// Gemini lists a model once per effort. The effort is picked apart from the model, so only the model is offered.
export const EFFORT_SUFFIX=/-(?:none|low|medium|high|xhigh|max)$/i
// Every model a person can pick for one AI: the fixed list first, then what its installed CLI offers.
// `catalog.models` holds the discovered lists by AI name.
export function pickable(name,catalog){
  if(!Object.hasOwn(choices,name))return []
  const found=Array.isArray(catalog?.models?.[name])?catalog.models[name].filter(id=>typeof id==='string'&&id.trim()):[]
  return [...new Set([...choices[name],...found.map(id=>name==='Gemini'?id.trim().replace(EFFORT_SUFFIX,''):id.trim())])]
}
// Whether one AI may be asked for this model: anything it can be offered, and the aliases saved by earlier versions.
export const validModel=(name,model,catalog)=>typeof model==='string'&&Boolean(model)&&
  (pickable(name,catalog).includes(model)||Object.hasOwn(LEGACY,name)&&LEGACY[name].includes(model))
/* Models the account cannot use, learned from refused runs: [{agent,model,reason,until}]. A job carries a function
   that returns the current list under this symbol, so it is never saved with the job. */
export const LOCKED=Symbol('locked models')
export const lockOf=(locks,name,model)=>model&&Array.isArray(locks)?locks.find(l=>l?.agent===name&&l.model===model):undefined
export const isLocked=(job,name,model)=>Boolean(lockOf(job?.[LOCKED]?.(),name,model))
// Names whose last sound is a consonant take 은. A model id has no spelling rule for it, so this goes by common endings.
const topic=id=>/(?:[lmn]e?|ng|[aeiou][bckgpt]|[013678])$/i.test(id)?'은':'는'
export const lockedNote=model=>model+topic(model)+' 요금제에서 쓸 수 없어 CLI 기본 모델로 실행했어요'
// The entries of a model picker: {model,text}, and for a locked one the `reason` it cannot be chosen.
// `keep` is a saved or picked model, which stays listed when its CLI no longer offers it.
export function modelEntries(name,state,keep=''){
  const list=pickable(name,{models:state?.catalogModels})
  if(keep&&!list.includes(keep))list.push(keep)
  return list.map(model=>{
    const lock=lockOf(state?.lockedModels,name,model)
    return lock?{model,text:'🔒 '+model+' · 요금제에서 쓸 수 없음',reason:String(lock.reason||'')}:{model,text:model}
  })
}
// What a picker says when no model is chosen. Without automatic steps, the CLI is the one that decides.
export const noModelLabel=name=>Object.hasOwn(choices,name)&&!Object.hasOwn(models,name)?'CLI 기본값':'자동 선택'
// The models of a request that are not in the fixed list, kept on the task once they have been checked.
// Its run then still uses them after a restart or a CLI update, when the discovered list may differ.
export function pickedModels({mode,model,defaultLlm,defaultModel}){
  const picked={}
  for(const [name,id] of [[mode,model],[defaultLlm,defaultModel]])
    if(id&&Object.hasOwn(choices,name)&&!choices[name].includes(id))(picked[name]??=[]).push(id)
  return Object.keys(picked).length?{pickedModels:picked}:{}
}
// The model of one automatic step. A locked one gives way to the next step down, then up. With none left, the CLI decides.
function stepModel(job,name,tier){
  const list=models[name]||[]
  return [...list.slice(0,tier+1).reverse(),...list.slice(tier+1)].find(id=>!isLocked(job,name,id))
}
// A model a person picked or saved. A locked one leaves the choice to the CLI, and `lockedModel` says which it was.
const pickedModel=(job,name,model)=>isLocked(job,name,model)?{model:undefined,lockedModel:model}:{model}
// Grok's CLI takes neither a model nor an effort, so nothing can be picked for it.
export const takesOptions=name=>name!=='Grok'
// Lays the saved model and effort of a default AI over what was chosen automatically. Values that are empty,
// automatic or unknown leave the automatic choice in place. `job` knows the locked models.
export function withSaved(name,selection,{model,effort,pickedModels:picked}={},job){
  if(!takesOptions(name))return selection
  const {effort:planned,...automatic}=selection
  return {
    ...(validModel(name,model,{models:picked})?pickedModel(job,name,model):automatic),
    effort:effort!=='auto'&&efforts.includes(effort)?effort:planned
  }
}
// The part of a default AI's saved model and effort that a request carries. What the user picked for this
// request is left out here, so `plan` can put the rest before its own choice.
export function defaultPicks({defaultLlm,defaultModel,defaultEffort,model,effort}){
  if(!defaultLlm)return {}
  return {
    ...(defaultModel&&!model?{defaultModel}:{}),
    ...(defaultEffort&&defaultEffort!=='auto'&&(!effort||effort==='auto')?{defaultEffort}:{})
  }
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
// A stated action decides first: fixing a bug on a screen is debugging, not interface design.
const actionPatterns=[
  ['debug',/(?:버그|오류|에러|크래시)(?:를|을|가)?\s*(?:[^\s.,\n]+\s*){0,2}(?:고쳐|고치|수정|해결|잡아)|\bfix(?:es|ing)?\b[^.\n]*\b(?:bug|error|crash)/i],
  ['test',/테스트(?:를|코드를|\s*코드)?\s*(?:[^\s.,\n]+\s*)?(?:추가|작성|보강|만들)|\b(?:add|write)\b[^.\n]*\btests?\b/i]
]
export const classify=prompt=>[...actionPatterns,...categoryPatterns].find(([,re])=>re.test(prompt||''))?.[0]||'general'
const detectCategory=classify
const complexPrompt=prompt=>/보안|결제|인증|마이그레이션|아키텍처|병렬|\b(?:security|migrations?|architecture)\b/i.test(prompt||'')
const trickyAreas=[
  /금액|화폐|반올림|소수점|\b(?:money|monetary|amounts?|currenc(?:y|ies)|prices?|cents?|rounding|decimals?)\b|\bround\s*\(/i,
  /경로.{0,16}(?:정규화|탈출|이탈|순회)|\b(?:path|directory)[ .-]+(?:normali[sz](?:e|ation)|traversal|escapes?)\b|\b(?:normali[sz](?:e|ing)|escap(?:e|ing))\s+(?:the\s+)?(?:file\s+)?paths?\b/i,
  /쿼리|질의\s*문자열|\b(?:query|queries|querystring|csv|URLSearchParams)\b/i,
  /인코딩|디코딩|\b(?:encod(?:e|ing)|decod(?:e|ing)|utf-?(?:8|16|32)|unicode|base64)\b/i,
  /날짜|시간대|타임존|서머타임|\b(?:dates?|datetime|time[ -]?zones?|DST|daylight saving time)\b/i,
  /동시성|재진입|경쟁\s*상태|\b(?:concurren(?:t|cy|tly)|re-?entr(?:y|ant|ancy)|race conditions?)\b/i,
  /리스너.{0,16}(?:해제|제거|정리)|\bremoveEventListener\b|\b(?:remov(?:e|ing|al)|detach|clean[ -]?up|unregister)\b.{0,24}\blisteners?\b|\blisteners?\s+(?:removal|cleanup|teardown)\b/i
]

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
  if(!takesOptions(name))return {effort:'CLI 기본값'}
  const prompt=String(job?.prompt||'')
  const level=workLevel(job)
  const light=level==='simple'&&!reviewer&&(job?.chat||smallTalk(prompt)||explainOnly(prompt))
  const baseTier=initialTier(level,job?.depth)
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
  let effortIdx=Math.min(3,initialEffort(level,job?.depth)+bump)
  if(!light&&failCount>0&&failedSteps.some(s=>s.name===name&&s.effort===effortLevels[effortIdx])){
    effortIdx=Math.min(3,effortIdx+1)
  }
  const effort=job?.effort && job.effort!=='auto'?job.effort:effortLevels[effortIdx]
  const chosen=validModel(name,job?.model,{models:job?.pickedModels})?pickedModel(job,name,job.model):{model:stepModel(job,name,tier)}
  const selection={...chosen,effort}
  return job?.defaultLlm===name?withSaved(name,selection,{model:job.defaultModel,effort:job.defaultEffort,pickedModels:job.pickedModels},job):selection
}
// How much each AI spends in a Talk. Every level after auto is one step of `models` and `effortLevels`.
export const talkLevels=['auto','light','balanced','deep']
// A pick for one AI comes before the level. Grok has no model or effort option, so both are ignored for it.
// The values saved for the default AI are only for the summary, which adds them itself.
export function talkPlan(job,name,options={}){
  const base=plan({...job,defaultLlm:undefined},name,false,options)
  if(!takesOptions(name))return base
  const tier=talkLevels.indexOf(job?.talkLevel)-1,pick=job?.talkPicks?.[name]
  const chosen=tier<0?base:{model:stepModel(job,name,tier),effort:effortLevels[tier]}
  return {...chosen,...(pick?.model?pickedModel(job,name,pick.model):{}),effort:pick?.effort&&pick.effort!=='auto'?pick.effort:chosen.effort}
}
// The model an AI uses to question its own answer: the chosen one if it differs from the model that
// answered, else the next step up, else a step down. Without another step it stays the same model.
export function rivalModel(name,chosen,answered,job){
  // A reported id can carry a newer version than the list, so only the family and step are compared.
  const step=id=>String(id||'').toLowerCase().replace(/\d+(?:\.\d+)*/,'').replace(/-(?:low|medium|high|xhigh)$/,'')
  const list=models[name]||[]
  const known=list.some(id=>step(id)===step(answered))?answered:chosen
  if(step(chosen)!==step(known))return chosen
  const at=list.findIndex(id=>step(id)===step(known)),other=id=>step(id)!==step(known)&&!isLocked(job,name,id)
  return list.slice(at+1).find(other)??list.slice(0,Math.max(0,at)).findLast(other)??chosen
}
const RISKY=/보안|인증(?!서)|결제|마이그레이션|security|migration|payments?\b|billing|\b(?:auth|authentication|authorization|oauth2?|jwt)\b/i
const SENSITIVE=/로그인|로그아웃|비밀번호|패스워드|암호화|권한|환불|개인정보|passwords?\b|permissions?\b|\b(?:sso|log-?in|sign-?in)\b/i
// Fixing the words on a sign-in screen is not a security change.
const WORDING=/오타|문구|번역|색상|typo|wording/i,LOGIC=/로직|검증|검사|처리|저장|삭제|토큰|세션|logic|check|token|session/i
export function riskyPrompt(prompt){
  const text=String(prompt||'')
  return RISKY.test(text)||SENSITIVE.test(text)&&!(text.length<=60&&WORDING.test(text)&&!LOGIC.test(text))
}
// Keep workLevel's string interface for routing, with file scope available for review.
export function workProfile(job){
  const prompt=String(job?.prompt||'')
  const multiFile=!job?.chat&&job?.mode!=='Discuss'&&fileScope(prompt).count>=2&&!readOnlyRequest(prompt)
  const hard=job?.risky||riskyPrompt(prompt)||complexPrompt(prompt)||trickyAreas.some(re=>re.test(prompt))
  const simple=!multiFile&&(simplePrompt(prompt)||smallTalk(prompt)||explainOnly(prompt)||
    (job?.chat&&prompt.length<=100&&detectCategory(prompt)==='general'))
  return {level:hard?'hard':simple?'simple':'normal',multiFile}
}
export const workLevel=job=>workProfile(job).level
function initialTier(level,depth){
  const tier={simple:0,normal:1,hard:2}[level]
  return depth==='thorough'?2:depth==='lean'?Math.max(0,tier-1):tier
}
// Effort follows difficulty at every depth, so Thorough runs easy work on the top model without
// paying for deep reasoning; only Lean lowers it a step.
function initialEffort(level,depth){
  const effort={simple:0,normal:1,hard:2}[level]
  return depth==='lean'?Math.max(0,effort-1):effort
}
export const nonEditJob=job=>job?.chat||job?.mode==='Discuss'||!job?.resolve&&(smallTalk(job?.prompt)||explainOnly(job?.prompt))
export function autoReview(job){
  if(nonEditJob(job))return false
  if(job?.risky||riskyPrompt(job?.prompt))return true
  if(job?.depth&&!['standard','thorough'].includes(job.depth))return false
  const {level,multiFile}=workProfile(job)
  // Reviews of easy work found nothing to fix in the pilots, so Thorough skips them too.
  if(job?.depth==='thorough')return level!=='simple'
  return level==='hard'&&multiFile
}
export function needsReview(job){
  return job?.mode==='Review'||(job?.mode==='Auto'&&(job.crossReview??autoReview(job)))
}
export function canContinue(job,{projectId,session,remote}){
  return Boolean(job&&job.projectId===projectId&&(job.session||'기본')===session&&(!remote||job.remote)&&
    job.status==='완료'&&job.baseCommit&&!job.chat&&!job.synced&&job.mode!=='Discuss'&&
    !job.commit&&!job.undone&&(!job.parts||job.merged)&&job.changed!==false&&!job.noPatch)
}
export const reviewRequest=job=>job.parentPrompt?'[앞 작업 요청]\n'+job.parentPrompt+'\n[새 요청]\n'+job.prompt:job.prompt

// Anyone whose edits are still in the change is an author, even when their call failed afterwards.
export const authorsOf=(steps,inherited=[])=>new Set([...inherited,...steps.filter(s=>s&&s.name&&['개발','수정'].includes(s.role)&&(s.status==='완료'||s.touched)).map(s=>s.name)])
// Reviews of single lanes do not count: they never saw the merged result.
export function hasIndependentReview(job){
  const steps=Array.isArray(job?.steps)?job.steps:[]
  const devSteps=steps.filter(s=>s&&s.status==='완료'&&(s.role==='개발'||s.role==='수정'))
  if(!devSteps.length||devSteps.some(s=>!s.name))return false
  const authors=authorsOf(steps,job.parentAuthors)
  const lastDev=steps.lastIndexOf(devSteps.at(-1))
  return steps.some((s,i)=>i>lastDev&&s&&s.lane==null&&s.status==='완료'&&(s.role==='검토'||s.role==='재검토')&&s.independent!==false&&Boolean(s.name)&&!authors.has(s.name))
}
export function publishBlock(job,options={}){
  const steps=Array.isArray(job?.steps)?job.steps:[]
  const latestReview=steps.findLast(s=>s&&s.lane==null&&s.status==='완료'&&(s.role==='검토'||s.role==='재검토'))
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
// The whole request is read-only, no matter which edit words it quotes.
const GLOBAL_READ_ONLY=/(?:^|[.!\n]\s*)읽기\s*전용(?:으로|\s*(?:검토|분석|조사|점검|작업|요청)|\s*[.:,]|\s*$)|(?:계획|설명|분석)만(?!\s*(?:하지|말고|이\s*아니))|^\s*(?:in\s+)?read[- ]?only\b(?!\s+(?:mode|badge|flag|field|view|option|setting|user|role|access))|\bplan\s+only\b|\bexplain\s+(?:only|how|why|what)\b|^\s*explain\b|어떻게[^.!?\n]*[?？]\s*$/i
// These only describe the topic, so an edit request elsewhere wins.
const SOFT_READ_ONLY=/읽기\s*전용|\bread[- ]?only\b|계획을?\s*세워/i
// "변경 내역" and similar name what to look at, not an edit.
const CHANGE_NOUN=/(?:변경|수정|추가|삭제)\s*(?:된\s*)?(?:내역|사항|이력|기록|점|분|파일|코드)(?!\s*(?:을|를)?\s*(?:추가|작성|생성|만들|수정|반영|적용))/g
const PROHIBITED_EDIT=/(?:수정|변경|편집|삭제|작성|생성|추가|커밋|푸시|바꾸|고치|건드리)(?:(?:[\s·,/ㆍ]|및|이나|나|또는|과|와|하거나)+(?:수정|변경|편집|삭제|작성|생성|추가|커밋|푸시|셸|명령|실행|도구)(?:[을를](?=\s*(?:수정|변경|편집|삭제|작성|생성|추가|커밋|푸시|실행)))?)*(?:[은는도을를])?(?:\s*(?:금지|불가|없이|안\s*함|하지\s*(?:마(?:세요|라|시오)?|말고|말아|않(?:고|도록|음|습니다)))|하지\s*(?:마(?:세요|라|시오)?|말고|말아|않(?:고|도록|음|습니다))|지\s*(?:마(?:세요|라|시오)?|말고|말아|않(?:고|도록|음|습니다)))|\b(?:do\s+not|don['’]?t|never|without)\s+(?:modify|modifying|edit|editing|change|changing|touch|touching|alter|altering|update|updating|write|writing|delete|deleting|remove|removing|create|creating|fix|fixing|refactor|refactoring)(?:\s+(?:or|and|\/)\s+(?:modify|modifying|edit|editing|change|changing|touch|touching|alter|altering|update|updating|write|writing|delete|deleting|remove|removing|create|creating|fix|fixing|refactor|refactoring|run|running|execute|executing))*\b|\bno\s+(?:(?:file|code)\s+)?(?:modifications?|edits?|changes?)\b/gi
const POSITIVE_EDIT=/수정|추가(?!\s*(?:지시|질문|설명))|생성|구현|바꿔|고쳐|변경|삭제|리팩|만들|업데이트|적용해|\b(?:fix|implement|add|update|remove|create|refactor|change|edit|modify)\b/i
export function readOnlyRequest(prompt){
  const text=String(prompt||'').trim()
  if(!text)return false
  if(smallTalk(text)||explainOnly(text)||GLOBAL_READ_ONLY.test(text))return true
  const stripped=text.replace(PROHIBITED_EDIT,' ')
  return (stripped!==text||SOFT_READ_ONLY.test(text))&&!POSITIVE_EDIT.test(stripped.replace(CHANGE_NOUN,' '))
}
export function isEditableRequest(job){
  if(!job||job.chat||job.mode==='Discuss'||job.mode==='Chat')return false
  if(job.resolve||job.boardTasks?.length)return true
  return Boolean(String(job.prompt||'').trim())&&!readOnlyRequest(job.prompt)
}
export function expectsPatch(prompt){
  const text=String(prompt||'').trim()
  if(!text||readOnlyRequest(text))return false
  return POSITIVE_EDIT.test(text.replace(PROHIBITED_EDIT,' ').replace(CHANGE_NOUN,' '))
}

// Says outright that the earlier result is wrong, so it counts even next to an addition.
const COMPLAINT=[
  /고쳐(?!졌|진|지)|고쳐지지\s*않|고치(?!지\s*(?:말|않|마))|틀렸(?!을|다면|으면)|잘못\s*(?:됐|되었|된\s*(?:것|거|듯)|했|나(?:와|온|옴|오))/,
  /(?:^|[^가-힣])안\s*(?:(?:돼|됩|된다|됨|됐|나와|나옴|나온다|보여|보임|보인다|열려|열린다|눌려|눌린다|고쳐)(?!도|야|면)|되(?:네|고|는데|어))/,
  /(?:(?:동작|작동|일치)하|되|보이|나오|열리|맞|바뀌)지\s*않(?:아(?!야|도)|습|는다(?!면)|네|음|고\s*있)/,
  /깨(?:져|졌|짐|진다|지네|지고)|망가(?:져|졌|짐|진)|먹통|여전히|아직도|재발|누락(?:됐|되었)|빠뜨렸|빼먹었|빠졌(?!을|다면|으면)|되돌려\s*(?:줘|주|놔)|원래대로/,
  /(?:버그|오류|에러|예외|문제)(?:\s*(?:메시지|문구|화면|페이지|로그))?(?:\s*(?:이|가|도|는)\s*|\s+)(?:나(?=$|[\s.,!?~요네고서]|는데)|난다|났|납니다|떠|뜨네|뜨고|뜨는데|뜬다|떴|있어|있다|있습|있네|있음|생겨|생겼|생긴다|발생해|발생했|발생한다|발생합|발생함|계속)(?!도|야|을|면|다면|으면)/,
  /(?:버그|오류|에러|예외)(?:를|을|도|부터)?\s*(?:[^\s.,]+\s+)?(?:수정|해결|잡아)(?!(?:하|되)?면|(?:하|되)?지\s*(?:말|않|마)|\s*(?:이력|기록|내역|목록))/,
  /\bfix(?:es|ing)?\b|\bnot\s+(?:working|fixed|correct|right)\b|\bno longer\s+(?:works?|loads?|opens?|shows?)\b/i,
  /\b(?:does|did|is|are|was)(?:n['’]?t|\s+not)\s+(?:\w+\s+)?(?:work|open|load|show|render|save|respond|match|fixed|correct|right)(?:s|ing|ed)?\b/i,
  /(?:\b(?:is|are|was|were|looks?|seems?|got|gets|went|still)|['’](?:s|re))\s+(?:\w+\s+)?(?:wrong|broken|incorrect)\b/i,
  /\bstill\s+(?:\w+\s+)?(?:fail|crash|show)(?:s|es|ing)?\b|\b(?:it|this|that|you)\s+(?:broke|breaks|fails|failed|crashes|crashed)\b/i
]
// These words also describe features ("add an error page"), so an addition outweighs them.
const DEFECT=/버그|오류|에러|틀[렸린려리]|잘못|(?:^|[^가-힣])안\s*[되돼됩된됨됐]|실패|깨[지진]|누락|이상(?:해|하게)|문제(?:를|점)?\s*해결|\b(?:bugs?|errors?|wrong(?:ly)?|broken?|incorrect(?:ly)?|crash(?:es|ed|ing)?|fail(?:s|ed|ing|ures?)?|regressions?|revert|mistakes?)\b/i
const DEFECT_LABEL=/(?:오류|에러|버그|실패|예외)\s*(?:메시지|문구|안내|알림|페이지|화면|로그|기록|목록|신고|제보)|다시\s*(?:시도|시작|보기|열기|하기|듣기|재생|불러오기)\s*(?:버튼|기능|메뉴|링크|화면|옵션)|\b(?:errors?|bugs?|crash|failure)\s+(?:messages?|pages?|logs?|reports?|reporting|tracker|states?|codes?)\b/gi
const ADDITION=/추가(?!한|된|했|하신|해\s*준)|만들(?:자|고|어(?:\s*(?:줘|주세|주시|달|라)|\s*$))|구현(?!한|된|했|이|은)|넣어\s*(?:줘|주)|확장|지원(?:해|하)|\b(?:add|create|implement|introduce|support|extend|expand|include|enable)\b/i
const STYLE_OR_CHANGE=/바꿔|바꾸|변경해|변경하|교체해|다듬어|키워|줄여|넓혀|좁혀|늘려|옮겨|이동해|정렬해|숨겨|감춰|표시해|적용해|분리해|합쳐|통합해|리팩|제거해|삭제해|빼\s*줘|없애|둥글게|굵게|진하게|연하게|크게|작게|스타일|색상|색깔|배경색?|글꼴|폰트|여백|간격|레이아웃|테마|다크\s*모드|라이트\s*모드|반응형|애니메이션|\b(?:change\s+(?:the|this|that|it\s+to)|style|restyle|theme|switch\s+to|use\s+(?:a|an|the)|make\s+(?:it|the|this|that)\s+(?!work\b)\w+|move|rename|resize|reorder|align|center|show\s+(?:a|an|the)|hide|remove|delete|replace|swap|adjust|increase|decrease|widen|narrow|darken|lighten|bold|round|wrap|split|merge|refactor|extract|polish|tweak|update\s+(?:the|this|that))\b/i
const UNCLEAR_FOLLOW_UP=/^(?:(?:(?:ok|okay|yes|yep|sure|alright|good|fine|nice|great|네|응|예|좋아(?:요)?|알겠(?:어|어요|습니다)|오케이|확인|그럼|자|이제)[\s,!.~]*)*(?:(?:다시|이어서|계속|마저|나머지(?:도)?|한\s*번\s*더|그대로|그냥|좀\s*더|다음(?:으로|에|도)?)(?:\s*(?:해|진행해|작업해|시도해|만들어|작성해|써|짜|부탁해|가|가자|해보|해\s*보))?(?:\s*(?:줘|주세(?:요)?|주시(?:오|게)?|봐|달라|라|요|자))?|(?:진행|계속|이어서\s*진행|작업)(?:\s*해)?(?:\s*(?:줘|주세(?:요)?|봐|요|자))?|(?:please\s+)?(?:continue|keep\s+going|go\s+(?:on|ahead)|proceed|next|try\s+again|do\s+(?:it|this|that)\s+again|redo(?:\s+(?:it|this|that))?|retry|again|one\s+more\s+time|once\s+more|same\s+again))|(?:ok|okay|yes|yep|sure|alright|lgtm|sounds\s+good|네|응|예|좋아(?:요)?|알겠(?:어|어요|습니다)|오케이|확인))[.?!~…\s]*$/i
const CONDITION=/[^\s.,!?]*(?:면|서는?)\s*안\s*[되돼됩된][^\s.,!?]*|\b(?:when(?:ever)?|if|in case|once)\b[^.,;\n]*/gi
const THANKS=/\bthank(?:s| you) for[^.,!\n]*/gi
// Classifies a follow-up as a defect report, an addition/style change, or unclear.
export function followUpKind(prompt){
  const text=String(prompt||'').replace(THANKS,' ').trim()
  if(!text||smallTalk(text)||explainOnly(text)||(text.length<=60&&UNCLEAR_FOLLOW_UP.test(text)))return 'unclear'
  const complains=value=>COMPLAINT.some(re=>re.test(value))
  if(ADDITION.test(text))return complains(text.replace(CONDITION,' '))?'defect':'addition'
  if(complains(text)||DEFECT.test(text.replace(DEFECT_LABEL,' ')))return 'defect'
  if(STYLE_OR_CHANGE.test(text))return 'addition'
  return 'unclear'
}
// Whether a follow-up asks to correct the earlier result rather than to extend or restyle it.
export const fixRequest=prompt=>followUpKind(prompt)==='defect'

const ACK='(?:(?:ok|okay|yes|yep|sure|alright|great|good|ㅇㅇ|ㅇㅋ|넵|넹|웅|네|응|예|그래(?:요)?|좋아(?:요)?|오케이|그럼|자|이제)[\\s,!.~]*)*'
const ONLY_ACK=new RegExp('^'+ACK+'$','i')
// Tells the AI to do what was just said. It names nothing to do, so it means something only after an answer.
const GO_AHEAD=new RegExp('^'+ACK+'(?:(?:(?:그렇게|그대로|이대로|그걸로|이걸로|그거|그것도|(?:말한|제안한?|추천한?|설명한)\\s*대로)\\s*)?(?:진행|적용|작업|반영|시작|수정)?\\s*(?:좀\\s*)?(?:해(?:라|요)?|하자|합시다|해\\s*(?:줘|주세요|주라|줄래(?:요)?)|부탁해(?:요)?)|(?:진행|적용|시작)'+
  '|(?:please\\s+)?(?:do\\s+(?:it|that|this|so)|go\\s+(?:ahead|for\\s+it)|proceed|let[\'’]?s\\s+(?:do\\s+(?:it|that|this)|go)|make\\s+(?:it\\s+(?:so|happen)|(?:the|that|this|those|these)\\s+changes?)|apply\\s+(?:it|that|this|them|those))(?:\\s+(?:now|please|then|for\\s+me))*)[.!~\\s]*$','i')
// Edits already made or only supposed, and "the last update" as a thing, ask for nothing.
const NOT_ASKED=/(?:수정|추가|생성|구현|변경|삭제|업데이트)(?:된|한|했|하신|되었|됐|하면|되면|할지|해야)[가-힣]*|만들(?:어진|어졌|었|면)[가-힣]*|\b(?:the|this|that|your|last|latest|recent)\s+(?:\w+\s+)?(?:fix|update|change|edit|refactor)s?\b/gi
// A request in Korean ends in one of these, in a question ("고쳐 줄래?") or not.
const ORDER_KO=/(?:줘(?:요|라|봐)?|주세요|주라|주시(?:오|죠|면\s*(?:돼요|됩니다|좋겠[가-힣]*|감사[가-힣]*))|줄래(?:요)?|주실래(?:요)?|주시겠(?:어요|습니까)|줄\s*수\s*(?:있|없)[가-힣]*|주실\s*수\s*(?:있|없)[가-힣]*|주면\s*(?:안\s*[돼될][가-힣]*|좋겠[가-힣]*)|부탁(?:해|해요|드려요|드립니다|합니다)?|달라|하자|합시다|해라|하세요|하시오|하기|할\s*것|바랍니다|바꾸자|고치자|만들자|바꿔|옮겨|키워|줄여|늘려|넓혀|좁혀|숨겨|없애|합쳐|다듬어|지워|돌려|넣어|(?:실행|재시작|빌드|설치|배포|커밋|푸시|제거|교체|이동|개선|최적화|작성|저장)(?:해)?)[.!~?？\s]*$/
const DO_KO=/(?:작성|저장|실행|재시작|빌드|설치|배포|커밋|푸시|제거|교체|이동|정렬|분리|통합|개선|최적화|디자인|보강|완성|통일|등록|연결|설정|전환|초기화|테스트)(?:[을를])?\s*(?:좀\s*)?(?:해|하[자세시기라]|부탁|$|[.!~])|돌려|써\s*[줘주]|적어\s*[줘주]|짜\s*[줘주]|넣어|지워|붙여|띄워|잡아\s*[줘주]/
const DO_EN=/^(?:move|rename|delete|replace|run|execute|build|install|deploy|commit|push|write|make|set|use|turn|put|hide|swap|migrate|convert|extract|split|merge|apply|enable|disable|restart|revert|undo|redo|generate|implement|introduce|support|extend|polish|clean|optimi[sz]e|improve|align|center|resize)\b/i
// "버튼을 추가하고 이유를 알려 줘" does something before it tells.
const THEN_KO=/(?:고치|바꾸|만들|지우|넣|(?:수정|추가|삭제|구현|변경|적용|생성|작성|실행)하)고(?!\s*(?:싶|있))/
const THEN_EN=/\b(?:and|then)\s+(?:then\s+)?(?:fix|add|update|remove|create|change|edit|implement|refactor|delete|apply|write)\b/i
const TELL_KO=/(?:알려|설명해?|말해|보여|가르쳐|요약해?|비교해?|검토해?|리뷰해?|분석해?|찾아|확인해?|점검해?|추천해?|조사해?|번역해?|봐|답해?)\s*(?:봐\s*)?(?:주|줘|줄|부탁|달라)[^.!?？]*[.!~?？\s]*$|(?:궁금|모르겠)[가-힣]*[.!~\s]*$/
const TELL_EN=/^(?:tell|explain|describe|show\s+me|list|summari[sz]e|compare|review|check|find|look|analy[sz]e|help\s+me\s+understand|walk\s+me|give\s+me|let\s+me\s+know)\b/i
const QUESTION=/[?？]\s*$|(?:인가요?|[은는던한]가요?|[가-힣]나요|까요?|습니까|니까|[은는]지요?|어때요?|뭐야|뭐지|뭔가요?|뭔데|왜\s*이래|있나|없나|되나|했나)[.!~\s]*$|^(?:왜|what|why|how|when|where|who|which)(?=[\s'’])/i
const POLITE_EN=/^(?:(?:hey|hi|ok|okay|yes|please|and|also|so|then|now|just)[\s,]+)*(?:(?:can|could|would|will)\s+you\s+(?:(?:please|kindly|also|just)\s+)*)?/i
// What one sentence asks for: something to do, an answer, or neither for sure.
// A casual Korean request can end in "…봐" ("돌려봐", "고쳐 봐"), which asks to try it.
const TRY_KO=/[아어여워쳐려해]\s*봐(?:요|라|줘)?\s*[.!~]*$/
function sentenceKind(line){
  const polite=POLITE_EN.exec(line)[0],text=line.slice(polite.length)
  const order=ORDER_KO.test(text)||TRY_KO.test(text),then=order&&THEN_KO.test(text)||THEN_EN.test(text)
  if(!then&&(TELL_KO.test(text)||TELL_EN.test(text)))return 'ask'
  if(!order&&!/\byou\b/i.test(polite)&&QUESTION.test(text))return 'ask'
  if(then||expectsPatch(text.replace(NOT_ASKED,' '))||DO_EN.test(text)||order&&(DO_KO.test(text)||followUpKind(text)!=='unclear'))return 'work'
  return 'unsure'
}
// Whether a message wants an answer ('ask') or something done ('work'), or 'unsure' when its words do not tell.
// `last` is what came before it in the conversation, 'chat' or 'work'. After an answer "do it" is work, and
// after a task so are "keep going" and a report that something is still wrong.
export function requestKind(prompt,last){
  const text=String(prompt||'').trim()
  if(!text)return 'unsure'
  if(last&&!ONLY_ACK.test(text)&&(GO_AHEAD.test(text)||/^(?:ㄱㄱ+|ㄱ|고고|go|gogo)[\s!.~]*$/i.test(text)||last==='work'&&!smallTalk(text)&&text.length<=60&&UNCLEAR_FOLLOW_UP.test(text)))return 'work'
  if(readOnlyRequest(text))return 'ask'
  const kinds=text.split(/(?<=[.!?？])\s+|\n+/).map(line=>line.trim()).filter(Boolean).map(sentenceKind)
  if(kinds.includes('work'))return 'work'
  if(kinds.includes('ask'))return 'ask'
  return last==='work'&&followUpKind(text)!=='unclear'?'work':'unsure'
}

function priceTokens(model,input,output){
  const rate=rates[model]
  if(!rate)return null
  const i=Math.max(0,Math.round(input)),o=Math.max(0,Math.round(output))
  return (i*rate[0]+o*rate[2])/1e6
}

// Predicts the tokens and cost of a request before it is sent, using the same split rule as the server.
// job: {prompt:string, mode:'Auto'|'Review'|'Parallel'|<AI name>, resolve?:boolean, ...plan() inputs}
//   A missing mode never predicts a split. resolve is true for a conflict-resolution job, which is never split.
// jobs: earlier jobs, newest first.
// options.agents?: number of AIs that can take work now (integer, e.g. state.available.length).
//   Splitting needs two; when omitted, enough AIs are assumed.
// Returns split: 'parallel' | 'complex' | false, the value shouldPlan gives when the split can run.
export function forecast(job={},jobs=[],options={}){
  const safeJob=job&&typeof job==='object'?job:{}
  const prompt=String(safeJob.prompt||'')
  const category=safeJob.category||detectCategory(prompt)
  const explicitProvider=safeJob.provider||safeJob.name||(safeJob.mode&&!['Auto','Review','Parallel'].includes(safeJob.mode)?safeJob.mode:null)
  const provider=explicitProvider||'Codex'
  const pick=plan(safeJob,provider,false)
  const model=pick.model||null
  const effort=pick.effort||'medium'
  const review=Boolean(safeJob.review??needsReview(safeJob))
  const split=expectsSplit({...safeJob,prompt},options?.agents)
  const parallel=Boolean(split)

  const baseTier=initialTier(workLevel(safeJob),safeJob.depth)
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

  return {tokens:Math.max(0,predTokens),usd,samples,category,model,effort,split}
}
