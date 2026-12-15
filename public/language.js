// Only interface labels are translated. Never inspect chat text or model outputs.
const en={}
function group(ko,english){
  const labels=english.split('|')
  const keys=ko.split('|')
  if(labels.length!==keys.length)throw Error('Language label count mismatch: '+keys[0])
  keys.forEach((key,i)=>{en[key]=labels[i]})
}
group('연결 중|다시 연결|Anthias에 연결|웹훅으로 인증 코드 받기|인증하고 연결|패스키로 로그인|연결|새 대화|대화|대시보드|프로젝트|설정|최근 대화|관리|대화 세션|실행 방식|자동 선택|개발 + 검토|병렬 개발|추론 강도|모델|작업 예산 설정|토큰|USD 환산액|서버 재시작 시 작업 한 번 자동 재개|모델별 예상 비용 비교|작업|작업 시작 ↗|완료 알림 켜기|현재 프로젝트 · 기간별 및 모델별 통계|실행 히스토리와 로그|전환|기존 폴더 등록','Connecting|Reconnect|Connect to Anthias|Get a code via webhook|Verify and connect|Use passkey|Connect|New chat|Chat|Dashboard|Projects|Settings|Recent chats|Manage|Session|Execution|Auto|Develop + review|Parallel|Effort|Model|Task budget|Tokens|USD equivalent|Resume once after restart|Compare estimated costs|Task|Start task ↗|Enable notifications|Project statistics by period and model|History and logs|Switch|Add existing folder')
group('디자인 시안 ·|화면 크기|모바일|데스크톱|Claude 출력|Claude Code · 정적 SVG 시안|Claude Design · Artifact 링크 (권한 필요)|디자인 요청|시안 요청|화면 및 설치|접속 권한|연결 끊기|키 변경|모델과 도구|에이전트 연결 및 자동 선택|이 컴퓨터의 CLI|다시 확인|AI 자동 배정|실패·한도 도달 시 다른 AI로 전환|배정 설정 저장|작업별 선호 에이전트|디자인|기본 디자인 도구|사용 안 함|기본값 저장|다른 PC|저장한 PC|PC 이름|Anthias 주소|등록|외부 연결','Design draft ·|Screen size|Mobile|Desktop|Claude output|Claude Code · static SVG|Claude Design · Artifact (permission required)|Design brief|Generate draft|Display and installation|Access|Disconnect|Change key|Models and tools|Agent connections and routing|Local CLIs|Refresh|Automatic routing|Switch AI on failure or quota limit|Save routing|Preferred agents by task|Design|Default design tool|Off|Save default|Other computers|Saved computers|Computer name|Anthias URL|Add|Remote access')
group('웹훅 · 접속 인증과 작업 알림|인증 채널|작업 알림은 다른 채널로 보내기|작업 채널|외부 접속 시도와 인증 결과 알림|웹훅으로 인증한 기기의 권한|코드 발급 안 함|조회 전용|인증 후 바로 실행 (24시간)|요청마다 승인|기존 사전 승인 한도 공유|테스트 후 저장|연결 회수|웹훅 삭제|Cloudflare 임시 외부 접속 (선택)|주소 복사|임시 터널 시작|터널 중지|설치 다시 확인|외부 접속 · 키 관리|조회 키|조회 키 복사|요청 키|유효 시간|즉시 실행 한도|일반 요청 키 발급|사전 승인 키 발급|요청 키 복사|요청 키 회수|‹ 대화|실행 상세|변경 비교|닫기|검토한 변경 반영|반영 · 커밋 · 푸시','Webhooks · sign-in and jobs|Sign-in channel|Separate job notifications|Job channel|Notify on sign-in attempts and results|Webhook session permissions|Disable codes|Read only|Run immediately for 24 hours|Approve each request|Share existing allowance|Test and save|Revoke sessions|Delete webhook|Temporary Cloudflare tunnel (optional)|Copy URL|Start tunnel|Stop tunnel|Check installation|Remote access keys|Read-only key|Copy read-only key|Request key|Valid for|Immediate run limit|Issue request key|Issue preapproved key|Copy request key|Revoke request key|‹ Chat|Execution details|Compare changes|Close|Apply reviewed changes|Apply, commit and push')
group('기본 LLM · 메인 대화 설정|기본 LLM 설정|기본 LLM (메인 대화)|기본 LLM|기본 LLM 저장|자동 선택 사용 중|기본값 해제|모델 선택|자동 모델|자동 추론|연결 확인|로그인 필요|미설치|사용 가능|확인 필요|연결 확인 필요|Google 로그인|기본 디자인 도구를 저장했습니다.|프로젝트 조회 확인|응답 및 /design 확인|로그인됨 · 연결 확인 필요|자동 배정|자동 모드 보존 한도|새 프로젝트 만들기|새 프로젝트|프로젝트 이름|바로 만들기|만들고 등록|파일 업로드|GitHub 가져오기|목록 관리|원격 생성 권한|승인|거절|복사|작업 요청|작업 요청 · 승인 필요|메시지|예약할 작업|작업 옵션|첨부 및 작업 옵션|검색|대화 검색|라이트|다크|앱 설치|앱 업데이트 확인','Default LLM · Chat|Default LLM settings|Default chat LLM|Default LLM|Save default LLM|Auto enabled|Clear default|Select model|Automatic model|Auto effort|Check connection|Sign in required|Not installed|Ready|Check required|Check connection|Google sign-in|Default design tool saved.|Project access verified|Response and /design verified|Signed in · verify connection|Auto routing|Quota reserve|Create project|New project|Project name|Create now|Create and register|Upload files|Import from GitHub|Manage list|Remote creation|Approve|Reject|Copy|Request a task|Request a task · approval required|Message|Schedule a task|Task options|Attachments and options|Search|Search chats|Light|Dark|Install app|Check for updates')
group('5시간 잔여 한도|구독 한도 실측|비교 설정|비교 시작|기본 점수|5시간|주간|표본 수집 중|사용 토큰|입력|출력|API 환산액|요청|최근 7일|최근 30일|오늘|전체|전체 프로젝트|미측정|미확인|전송|보내기|완료|대기|개발|검토|구독 잔여량|연결됨|● 연결됨|지금 실행|취소|저장|적용|확인 후 실행','5-hour quota remaining|Measured quota|Compare|Start comparison|Base score|5 hours|Weekly|Collecting samples|Tokens|Input|Output|API equivalent|Requests|Last 7 days|Last 30 days|Today|All|All projects|Unmeasured|Unknown|Send|Send|Done|Idle|Develop|Review|Quota remaining|Connected|● Connected|Run now|Cancel|Save|Apply|Confirm and run')
Object.assign(en,{
  '자동 배정을 끄면 직접 선택한 AI만 사용하고 예약 실행은 멈춥니다. 대화는 기본 LLM을 사용합니다.':'When off, tasks use your chosen AI, schedules pause and chat uses the default LLM.',
  '대화와 개발에 쓰는 기본 LLM은 그대로 유지됩니다.':'Your default chat and development LLM stays the same.',
  '또는 접속 키로 연결하세요.':'Or connect using an access key.',
  '서버의 설정 → 외부 접속에서 키를 복사하세요.':'Copy the key from Settings → Remote access on the host.',
  '무엇을 도와드릴까요?':'How can I help?',
  'Claude 연결 확인은 짧은 모델 요청 1회를 사용합니다. Stitch는 프로젝트 목록 접근만 확인합니다. 시안은 생성하지 않습니다.':'Claude checks use one short model request. Stitch checks only read project access. Neither creates a design.',
  '요청 내용과 화면 크기를 선택한 서비스에 전송합니다. 사용량이 차감될 수 있습니다. Stitch는 새 프로젝트를 만듭니다.':'Your brief and screen size go to the selected service and may consume quota. Stitch creates a project.'
})
group('다크|라이트|이번 주|이번 달|측정 대기|프로젝트별 사용량과 진행 상황|지정 안 함 (자동 선택)|잔여율의 표시 단위와 반영 지연, 다른 앱의 사용이 영향을 줍니다. 표시 변화가 없어도 사용량이 있을 수 있습니다.','Dark|Light|This week|This month|Waiting for data|Usage and progress by project|No preference (automatic)|Rounding, delayed updates and other apps affect quota readings. No visible change does not mean zero usage.')
export function translate(value){return Object.hasOwn(en,value)?en[value]:value}

export function mountLanguage(){
  let english=false
  try{english=localStorage.getItem('anthias.language')==='en'}catch{}
  for(const button of document.querySelectorAll('[data-language]')){
    button.textContent=english?'한국어':'English'
    button.onclick=()=>{
      const next=english?'ko':'en'
      localStorage.setItem('anthias.language',next)
      localStorage.setItem('anthias.guide.language',next)
      location.reload()
    }
  }
  if(!english)return
  document.documentElement.lang='en'
  document.title='Anthias · Workspace'
  const controls='button,option,label,summary,h1,h2,h3,#connection,#pageName,#designPanel small,#designPanel p,#designRequest small,#routingOptions p,#login p,#usageView small,#usageView p,#savings small,#savings p,#savings .quota-readout strong,#meters small,#savings strong,.cd-summary-title,.cd-badge'
  const skip='#messages,#threads,#jobs,#timeline,#intro,pre,code,textarea,.prose,#repo,#quickRepo'
  function convert(node){
    if(node.nodeType===3){
      if(!node.parentElement?.matches(controls)||node.parentElement.closest(skip))return
      const key=node.data.trim()
      const value=translate(key)
      if(key!==value)node.data=node.data.replace(key,value)
      return
    }
    if(node.nodeType!==1||node.closest(skip))return
    if(node.tagName==='OPTION'&&!node.hasAttribute('value'))node.value=node.textContent
    for(const attr of ['aria-label','placeholder','title']){
      const text=node.getAttribute(attr)
      if(text&&text!==translate(text))node.setAttribute(attr,translate(text))
    }
    for(const child of node.childNodes)convert(child)
  }
  convert(document.body)
  new MutationObserver(records=>{
    for(const r of records){
      if(r.type==='childList'){for(const node of r.addedNodes)convert(node)}
      else convert(r.target)
    }
  }).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['placeholder','aria-label','title']})
}
