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
    testAuth:'접속 설정 확인 · 웹훅 연결 테스트입니다. 인증 정보는 포함되지 않습니다.',
    testNotify:'작업 알림 전송 확인',
    serverStart:'서버 시작',
    serverStop:'서버 종료',
    quotaLow:name=>name+' · 구독 잔여 한도 10% 이하',
    quotaReached:name=>name+' · 사용 한도 도달',
    quotaReset:(label,hhmm)=>' · '+label+' 초기화 '+hhmm,
    windowFive:'5시간',
    windowWeek:'주간',
    pending:'원격 승인 요청',
    terminal:{
      '완료':'작업 완료',
      '검토 필요':'작업 검토 필요',
      '검토 미완료':'검토 미완료',
      '시간 종료':'작업 시간 종료',
      '검증 실패':'작업 검증 실패',
      '예산 도달':'작업 예산 도달',
      '중단':'작업 중단',
      '통합 보류':'작업 통합 보류',
      '인증 필요':'AI 로그인 필요'
    },
    shown:{
      '보완 필요':'보완 필요',
      '미검증':'미검증',
      '대체 성공':'대체 성공',
      '일부 단계 실패':'일부 단계 실패'
    },
    push:{body:'앱에서 작업 내용을 확인하세요.'},
    jobId:id=>'작업 #'+id,
    mode:mode=>'방식 '+mode,
    elapsed:text=>'소요 '+text,
    duration:(sec,min)=>min?min+'분 '+(sec%60)+'초':sec+'초',
    approveHint:'작업 상세 화면에서 승인하거나 거절하세요.',
    serverTime:' (서버 시간)',
    dateLocale:'ko-KR',
    otp:(tag,code)=>'외부 로그인 시도 · 요청 '+tag+' · 일회용 코드 '+code+' (5분 유효). 본인이 요청하지 않았다면 코드를 공유하지 마세요.',
    blocked:ip=>'외부 인증번호 24시간 내 5회 실패 · IP '+ip+' · 코드 요청 및 확인 24시간 차단',
    alerts:{
      otpMismatch:'외부 인증번호 불일치',
      webhookAuthOk:'웹훅 인증 성공',
      externalKeyFailed:'외부 접속 키 인증 실패',
      externalLoginPage:'외부 로그인 화면 접속',
      externalKeyOk:'외부 키 인증 성공',
      '외부 인증번호 불일치':'외부 인증번호 불일치',
      '웹훅 인증 성공':'웹훅 인증 성공',
      '외부 접속 키 인증 실패':'외부 접속 키 인증 실패',
      '외부 로그인 화면 접속':'외부 로그인 화면 접속',
      '외부 키 인증 성공':'외부 키 인증 성공'
    }
  },
  en:{
    testAuth:'Connection check · This is a webhook test. No credentials are included.',
    testNotify:'Job notification delivery check',
    serverStart:'Server started',
    serverStop:'Server stopped',
    quotaLow:name=>name+' · Subscription quota at or below 10%',
    quotaReached:name=>name+' · Usage limit reached',
    quotaReset:(label,hhmm)=>' · '+label+' reset '+hhmm,
    windowFive:'5-hour',
    windowWeek:'weekly',
    pending:'Remote approval requested',
    terminal:{
      '완료':'Job completed',
      '검토 필요':'Job needs review',
      '검토 미완료':'Review incomplete',
      '시간 종료':'Job timed out',
      '검증 실패':'Job verification failed',
      '예산 도달':'Job budget reached',
      '중단':'Job stopped',
      '통합 보류':'Job merge on hold',
      '인증 필요':'AI sign-in required'
    },
    shown:{
      '보완 필요':'Needs fixes',
      '미검증':'Unverified',
      '대체 성공':'Successful failover',
      '일부 단계 실패':'Some steps failed'
    },
    push:{
      body:'Open the app to view this job.',
      fallback:'Job update',
      status:{
        '승인 대기':'Awaiting approval',
        '실패':'Job failed',
        '한도 도달':'Usage limit reached',
        '복구 대기':'Waiting to resume',
        '다음 작업에 포함됨':'Included in the next job'
      }
    },
    jobId:id=>'Job #'+id,
    mode:mode=>'Mode '+mode,
    elapsed:text=>'Took '+text,
    duration:(sec,min)=>min?min+' min '+(sec%60)+' sec':sec+' sec',
    approveHint:'Approve or reject this job on the job details screen.',
    serverTime:' (server time)',
    dateLocale:'en-US',
    otp:(tag,code)=>'External login attempt · Request '+tag+' · One-time code '+code+' (valid for 5 minutes). If you did not request this, do not share the code.',
    blocked:ip=>'External verification failed 5 times within 24 hours · IP '+ip+' · Code requests and checks blocked for 24 hours',
    alerts:{
      otpMismatch:'External verification code mismatch',
      webhookAuthOk:'Webhook authentication succeeded',
      externalKeyFailed:'External access key authentication failed',
      externalLoginPage:'External login page visit',
      externalKeyOk:'External key authentication succeeded',
      '외부 인증번호 불일치':'External verification code mismatch',
      '웹훅 인증 성공':'Webhook authentication succeeded',
      '외부 접속 키 인증 실패':'External access key authentication failed',
      '외부 로그인 화면 접속':'External login page visit',
      '외부 키 인증 성공':'External key authentication succeeded'
    }
  }
}

export function messagesFor(language){
  return notifyMessages[language==='en'?'en':'ko']
}
