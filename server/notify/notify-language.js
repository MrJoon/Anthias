import {execFileSync} from 'node:child_process'

const APPLE_TIMEOUT_MS=400
let cachedSystemLanguage
let appleLanguagesRead=false
let appleLanguagesValue=''

const unsetLocale=value=>{
  if(value==null)return true
  const text=String(value).trim()
  if(!text)return true
  const lower=text.toLowerCase()
  return lower==='c'||lower==='posix'||lower.startsWith('c.')||lower.startsWith('posix.')
}
const startsWithKo=value=>typeof value==='string'&&value.trim().toLowerCase().replaceAll('_','-').startsWith('ko')
const envUnsetOrC=env=>['LANG','LC_ALL','LC_MESSAGES'].every(key=>unsetLocale(env?.[key]))
const envStartsWithKo=env=>['LANG','LC_ALL','LC_MESSAGES'].some(key=>startsWithKo(env?.[key]))

export function normalizeLanguage(value){
  if(typeof value!=='string')return ''
  const primary=value.trim().toLowerCase().split(/[-_]/)[0]
  return primary==='ko'||primary==='en'?primary:''
}

function parseAppleLanguages(text){
  if(typeof text!=='string'||!text)return ''
  // `defaults` quotes only values such as "ko-KR"; a plain ko is printed bare.
  const first=text.match(/^[\s(]*"?([A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*)/)
  return first?first[1]:''
}

function readAppleLanguagesDefault(){
  try{
    return parseAppleLanguages(execFileSync('defaults',['read','-g','AppleLanguages'],{
      encoding:'utf8',timeout:APPLE_TIMEOUT_MS,stdio:['ignore','pipe','ignore']
    }))
  }catch{return ''}
}

function resolveLanguage({env,locale,platform,readAppleLanguages}){
  if(platform==='win32')return startsWithKo(locale)?'ko':'en'
  if(startsWithKo(locale)||envStartsWithKo(env))return 'ko'
  if(platform==='darwin'&&envUnsetOrC(env)){
    let apple=''
    try{apple=readAppleLanguages()}catch{apple=''}
    return startsWithKo(apple)?'ko':'en'
  }
  return 'en'
}

export function detectSystemLanguage(options){
  const injected=!!options&&typeof options==='object'&&(
    'env' in options||'locale' in options||'platform' in options||'readAppleLanguages' in options
  )
  if(!injected&&cachedSystemLanguage)return cachedSystemLanguage
  const env=injected?(options.env??process.env):process.env
  const locale=injected&&'locale' in options?options.locale:Intl.DateTimeFormat().resolvedOptions().locale
  const platform=injected&&'platform' in options?options.platform:process.platform
  const readAppleLanguages=injected&&typeof options.readAppleLanguages==='function'
    ?options.readAppleLanguages
    :()=>{
      if(!appleLanguagesRead){
        appleLanguagesRead=true
        appleLanguagesValue=readAppleLanguagesDefault()
      }
      return appleLanguagesValue
    }
  const language=resolveLanguage({env,locale,platform,readAppleLanguages})
  if(!injected)cachedSystemLanguage=language
  return language
}

export const notifyMessages={
  ko:{
    connected:'연결됐어요! 작업이 끝나면 여기로 알려 드릴게요.',
    connectedAuth:'연결됐어요! 인증번호와 접속 알림을 여기로 보내 드릴게요.',
    testAuth:'시험 메시지예요. 잘 도착했어요.',
    testNotify:'작업 알림 시험 메시지예요. 잘 도착했어요.',
    serverStart:'서버 시작',
    serverStop:'서버 종료',
    serverRestart:'서버 종료 · 예약 재시작',
    quotaLow:name=>name+' · 구독 잔여 한도 10% 이하',
    quotaReached:name=>name+' · 사용 한도 도달',
    quotaReset:(label,hhmm)=>' · '+label+' 초기화 '+hhmm,
    windowFive:'5시간',
    windowWeek:'주간',
    pending:'휴대폰에서 보낸 작업이 승인을 기다려요',
    talk:{
      round:(n,agree,disagree)=>n+'라운드 · 동의 '+agree+'/이견 '+disagree,
      opening:n=>'1라운드 · 각자 의견 '+n+'개',
      details:n=>'결론 이견 없음 · 세부 차이 '+n+'개',
      changed:'입장을 바꾼 AI: ',
      steered:'사용자 의견 반영',
      done:'토의 완료',
      remaining:n=>'남은 이견 '+n+'개',
      noConsensus:'합의 내용 없음',
      extend:'이견이 남아 연장 논의를 할 수 있습니다.',
      stopped:'토의 중단',
      review:'토의 검토 필요',
      userStop:'사용자가 중단했습니다.',
      tooFew:'토의에 참여할 수 있는 AI가 2개 미만입니다.',
      summaryFailed:'합의 정리에 실패했습니다.',
      noRevision:'수정 답변을 받지 못했습니다.',
      noTarget:'검토할 원래 답변을 찾을 수 없습니다.',
      interrupted:'토의를 끝까지 진행하지 못했습니다.',
      incomplete:'토의 결과를 확인해 주세요.'
    },
    terminal:{
      '완료':'작업이 끝났어요',
      '검토 필요':'작업을 확인해 주세요',
      '검토 미완료':'검토가 끝나지 않았어요',
      '시간 종료':'제한 시간이 지나 작업이 멈췄어요',
      '검증 실패':'작업 검증에 실패했어요',
      '예산 도달':'정한 예산에 도달해 작업이 멈췄어요',
      '중단':'작업이 중간에 멈췄어요',
      '통합 보류':'변경 합치기가 보류됐어요',
      '인증 필요':'AI에 다시 로그인해 주세요'
    },
    shown:{
      '보완 필요':'고칠 곳이 남았어요',
      '미검증':'작업이 끝났어요 (자동 확인 없음)',
      '대체 성공':'다른 AI가 대신 작업을 끝냈어요',
      '일부 단계 실패':'일부 단계가 실패했어요'
    },
    push:{body:'앱에서 작업 내용을 확인하세요.'},
    jobId:id=>'#'+id,
    elapsed:text=>text+' 걸렸어요',
    duration:(sec,min)=>min?min+'분 '+(sec%60)+'초':sec+'초',
    defaultSession:'기본',
    approveHint:'작업 상세 화면에서 승인하거나 거절하세요.',
    serverTime:' (서버 시간)',
    dateLocale:'ko-KR',
    otp:(tag,code)=>'외부 로그인 시도 · 요청 '+tag+' · 일회용 코드 '+code+' (5분 유효). 본인이 요청하지 않았다면 코드를 공유하지 마세요.',
    blocked:ip=>'외부 인증번호 24시간 내 5회 실패 · IP '+ip+' · 코드 요청 및 확인 24시간 차단',
    alerts:{
      otpMismatch:'외부 인증번호 불일치',
      webhookAuthOk:'메신저 인증 성공',
      externalKeyFailed:'외부 접속 키 인증 실패',
      externalLoginPage:'외부 로그인 화면 접속',
      externalKeyOk:'외부 키 인증 성공',
      '외부 인증번호 불일치':'외부 인증번호 불일치',
      '웹훅 인증 성공':'메신저 인증 성공',
      '외부 접속 키 인증 실패':'외부 접속 키 인증 실패',
      '외부 로그인 화면 접속':'외부 로그인 화면 접속',
      '외부 키 인증 성공':'외부 키 인증 성공'
    }
  },
  en:{
    connected:"Connected! You'll hear from me here when a task finishes.",
    connectedAuth:"Connected! Sign-in codes and access alerts will arrive here.",
    testAuth:'This is a test message. It arrived safely.',
    testNotify:'This is a test job alert. It arrived safely.',
    serverStart:'Server started',
    serverStop:'Server stopped',
    serverRestart:'Server stopped · Scheduled restart',
    quotaLow:name=>name+' · Subscription quota at or below 10%',
    quotaReached:name=>name+' · Usage limit reached',
    quotaReset:(label,hhmm)=>' · '+label+' reset '+hhmm,
    windowFive:'5-hour',
    windowWeek:'weekly',
    pending:'A task from your phone is waiting for approval',
    talk:{
      round:(n,agree,disagree)=>'Round '+n+' · Agree '+agree+'/Disagree '+disagree,
      opening:n=>'Round 1 · '+n+' independent opinions',
      details:n=>'No disagreement on the conclusion · '+n+' detail differences',
      changed:'Changed positions: ',
      steered:'User input included',
      done:'Talk completed',
      remaining:n=>'Remaining disagreements: '+n,
      noConsensus:'No consensus recorded',
      extend:'Disagreements remain. You can extend the Talk.',
      stopped:'Talk stopped',
      review:'Talk needs review',
      userStop:'Stopped by the user.',
      tooFew:'Fewer than two AIs could participate.',
      summaryFailed:'The consensus summary failed.',
      noRevision:'No revised answer was received.',
      noTarget:'The original answer could not be found.',
      interrupted:'The discussion ended early.',
      incomplete:'Check the discussion results.'
    },
    terminal:{
      '완료':'Your task is done',
      '검토 필요':'Please check your task',
      '검토 미완료':'Review did not finish',
      '시간 종료':'Your task timed out',
      '검증 실패':'Task checks failed',
      '예산 도달':'Your task reached its budget',
      '중단':'Your task stopped midway',
      '통합 보류':'Merging changes is on hold',
      '인증 필요':'Please sign in to your AI again'
    },
    shown:{
      '보완 필요':'Some things still need fixing',
      '미검증':'Task finished without automatic checks',
      '대체 성공':'Another AI finished your task',
      '일부 단계 실패':'Some steps failed'
    },
    push:{
      body:'Open the app to view this job.',
      fallback:'Job update',
      status:{
        '완료':'Job completed',
        '검토 필요':'Job needs review',
        '검토 미완료':'Review incomplete',
        '시간 종료':'Job timed out',
        '검증 실패':'Job verification failed',
        '예산 도달':'Job budget reached',
        '중단':'Job stopped',
        '통합 보류':'Job merge on hold',
        '인증 필요':'AI sign-in required',
        '보완 필요':'Needs fixes',
        '미검증':'Unverified',
        '대체 성공':'Successful failover',
        '일부 단계 실패':'Some steps failed',
        '승인 대기':'Awaiting approval',
        '실패':'Job failed',
        '한도 도달':'Usage limit reached',
        '복구 대기':'Waiting to resume',
        '다음 작업에 포함됨':'Included in the next job'
      }
    },
    jobId:id=>'#'+id,
    elapsed:text=>'took '+text,
    duration:(sec,min)=>min?min+'m '+(sec%60)+'s':sec+'s',
    defaultSession:'Default',
    approveHint:'Approve or reject this job on the job details screen.',
    serverTime:' (server time)',
    dateLocale:'en-US',
    otp:(tag,code)=>'External login attempt · Request '+tag+' · One-time code '+code+' (valid for 5 minutes). If you did not request this, do not share the code.',
    blocked:ip=>'External verification failed 5 times within 24 hours · IP '+ip+' · Code requests and checks blocked for 24 hours',
    alerts:{
      otpMismatch:'External verification code mismatch',
      webhookAuthOk:'Chat app sign-in succeeded',
      externalKeyFailed:'External access key authentication failed',
      externalLoginPage:'External login page visit',
      externalKeyOk:'External key authentication succeeded',
      '외부 인증번호 불일치':'External verification code mismatch',
      '웹훅 인증 성공':'Chat app sign-in succeeded',
      '외부 접속 키 인증 실패':'External access key authentication failed',
      '외부 로그인 화면 접속':'External login page visit',
      '외부 키 인증 성공':'External key authentication succeeded'
    }
  }
}

export function messagesFor(language){
  return notifyMessages[language==='en'?'en':'ko']
}

const MAX_PROMPTS=20
const MAX_PROMPT_CHARS=4000
const MIN_LETTERS=8
const MIN_HANGUL=5
const KO_RATIO=0.12

const isSpace=ch=>ch===' '||ch==='\n'||ch==='\r'||ch==='\t'||ch==='\f'||ch==='\v'
const isHangulCode=code=>(code>=0xac00&&code<=0xd7a3)||(code>=0x1100&&code<=0x11ff)||
  (code>=0x3130&&code<=0x318f)||(code>=0xa960&&code<=0xa97f)||(code>=0xd7b0&&code<=0xd7ff)
const isLatinCode=code=>(code>=65&&code<=90)||(code>=97&&code<=122)
const isBoundary=ch=>!ch||isSpace(ch)||ch==='"'||ch==="'"||ch==='('||ch==='['||ch==='{'||ch==='<'||ch===','||ch===':'||ch==='|'

function skipMarked(text,from,mark){
  const at=text.indexOf(mark,from)
  return at<0?text.length:at+mark.length
}

function skipUntilSpace(text,from){
  let i=from
  while(i<text.length&&!isSpace(text[i])&&text[i]!=='`')i++
  return i
}

function startsWithIgnoreCase(text,i,prefix){
  if(i+prefix.length>text.length)return false
  for(let n=0;n<prefix.length;n++){
    const a=text.charCodeAt(i+n),b=prefix.charCodeAt(n)
    const left=a>=65&&a<=90?a+32:a
    if(left!==b)return false
  }
  return true
}

function isUrlStart(text,i){
  return startsWithIgnoreCase(text,i,'https://')||startsWithIgnoreCase(text,i,'http://')||
    startsWithIgnoreCase(text,i,'www.')
}

function isDrivePath(text,i){
  const code=text.charCodeAt(i)
  const letter=(code>=65&&code<=90)||(code>=97&&code<=122)
  return letter&&text[i+1]===':'&&(text[i+2]==='\\'||text[i+2]==='/')
}

function isPathStart(text,i){
  if(!isBoundary(i>0?text[i-1]:''))return false
  if(isDrivePath(text,i))return true
  if(text[i]==='~'&&(text[i+1]==='/'||text[i+1]==='\\'))return true
  if(text[i]==='.'&&text[i+1]==='/')return true
  if(text[i]==='.'&&text[i+1]==='.'&&(text[i+2]==='/'||text[i+2]==='\\'))return true
  if((text[i]==='/'||text[i]==='\\')&&text[i+1]&&!isSpace(text[i+1])&&text[i+1]!==text[i])return true
  return false
}

function tokenStart(out){
  let start=out.length
  while(start>0&&!isSpace(out[start-1]))start--
  return start
}

function stripConversationNoise(text){
  let out=''
  let i=0
  while(i<text.length){
    if(text.startsWith('```',i)){
      i=skipMarked(text,i+3,'```')
      out+=' '
      continue
    }
    if(text[i]==='`'){
      i=skipMarked(text,i+1,'`')
      out+=' '
      continue
    }
    if(isUrlStart(text,i)){
      i=skipUntilSpace(text,i)
      out+=' '
      continue
    }
    if(isPathStart(text,i)||((text[i]==='/'||text[i]==='\\')&&i>0&&!isSpace(text[i-1])&&text[i-1]!=='`')){
      out=out.slice(0,tokenStart(out))
      i=skipUntilSpace(text,i)
      out+=' '
      continue
    }
    out+=text[i]
    i++
  }
  return out
}

function countLetters(text){
  let hangul=0,latin=0
  for(const ch of text){
    const code=ch.codePointAt(0)
    if(isHangulCode(code))hangul++
    else if(isLatinCode(code))latin++
  }
  return {hangul,latin}
}

function languageFromCounts(hangul,latin){
  const total=hangul+latin
  if(total<MIN_LETTERS)return ''
  if(hangul>=MIN_HANGUL&&hangul/total>=KO_RATIO)return 'ko'
  if(latin>hangul)return 'en'
  if(hangul>latin)return 'ko'
  return ''
}

export function detectConversationLanguage(texts){
  if(!Array.isArray(texts)||!texts.length)return ''
  const start=texts.length>MAX_PROMPTS?texts.length-MAX_PROMPTS:0
  let hangul=0,latin=0
  for(let i=start;i<texts.length;i++){
    const item=texts[i]
    if(typeof item!=='string'||!item)continue
    const slice=item.length>MAX_PROMPT_CHARS?item.slice(0,MAX_PROMPT_CHARS):item
    const counts=countLetters(stripConversationNoise(slice))
    hangul+=counts.hangul
    latin+=counts.latin
  }
  return languageFromCounts(hangul,latin)
}

export function resolveNotifyLanguage(options){
  const saved=normalizeLanguage(options?.saved)
  if(saved)return saved
  const recentPrompts=options?.recentPrompts
  if(typeof recentPrompts==='function'){
    try{
      const language=detectConversationLanguage(recentPrompts())
      if(language)return language
    }catch{}
  }
  return detectSystemLanguage()
}
