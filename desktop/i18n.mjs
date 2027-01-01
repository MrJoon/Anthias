export const strings={
  ko:{
    'folder.pick':'Git 프로젝트 폴더 선택',
    'error.request':'잘못된 요청입니다.',
    'error.tool':'설치할 도구를 확인하세요.',
    'error.install':'설치에 실패했습니다. 설치 기록을 확인하세요.',
    'error.installStart':'설치 프로그램을 실행하지 못했습니다.',
    'error.busy':'다른 설치가 진행 중입니다. 끝난 뒤 다시 누르세요.',
    'error.download':'설치 파일을 내려받지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.',
    'error.script':'받은 설치 파일이 공식 파일인지 확인할 수 없어 실행하지 않았습니다.',
    'error.noAddress':'먼저 외부 접속을 켜세요.',
    'error.restart':'서버 재시작을 확인하지 못했습니다.',
    'error.localKey':'Anthias 로컬 키를 찾을 수 없습니다.',
    'error.port':'4317 포트의 Anthias를 인증할 수 없습니다.',
    'error.start':'서버를 시작할 수 없습니다.',
    'error.response':'서버가 응답하지 않습니다.',
    'error.unsupported':'지원하지 않는 도구입니다.',
    'error.terminal':'터미널을 열지 못했습니다.',
    'menu.open':'창 열기',
    'menu.setup':'설치와 로그인 다시 점검',
    'menu.remoteOn':'외부 접속 켜기',
    'menu.remoteOff':'외부 접속 끄기',
    'menu.remoteOnStart':'Anthias를 시작할 때 외부 웹 접속 켜기',
    'menu.copy':'주소 복사',
    'menu.restart':'서버 재시작',
    'menu.language':'언어',
    'menu.login':'로그인 시 자동 실행',
    'menu.updates':'업데이트 확인',
    'menu.install':'지금 업데이트 설치',
    'menu.quit':'종료',
    'remote.message':'외부 접속에 필요한 프로그램을 설치할까요?',
    'remote.detail':'무엇을: cloudflared (Cloudflare의 무료 연결 프로그램)\n어디서: Cloudflare 공식 GitHub (github.com/cloudflare/cloudflared)\n어디에: {folder}\n\n설치가 끝나면 외부 접속을 켭니다.',
    'remote.install':'설치하고 켜기',
    'remote.ready':'cloudflared를 설치하고 외부 접속을 켰습니다.',
    'remote.readyDetail':'메뉴의 주소 복사를 누르면 다른 기기에서 열 주소를 복사합니다.',
    'update.message':'Anthias {version}을 내려받을 수 있습니다.',
    'update.download':'다운로드',
    'update.later':'나중에',
    'update.manual':'앱이 직접 설치할 수 없습니다. 다운로드를 누르면 릴리스 페이지가 열립니다.',
    'update.ready':'Anthias {version} 설치 준비가 끝났습니다.',
    'update.readyDetail':'지금 다시 시작하면 앱이 시작한 서버와 실행 중인 작업이 멈춥니다. 나중에를 누르면 앱을 종료할 때 설치하고 다시 엽니다.',
    'update.restart':'지금 다시 시작',
    'update.progress':'{version} 내려받는 중 {percent}%',
    'setup.title':'설치와 로그인',
    'setup.help':'Git과 AI 도구 하나를 준비하세요. 로그인 후 다시 확인을 누르세요.',
    'setup.language':'언어',
    'setup.tools':'도구 상태',
    'setup.remote':'Anthias를 시작할 때 외부 웹 접속 켜기',
    'setup.remoteHelp':'앱을 시작할 때마다 주소가 바뀝니다. 메뉴의 주소 복사로 복사해 다른 기기에서 열고 접속 키나 웹훅 코드로 로그인하세요.',
    'setup.check':'다시 확인',
    'setup.start':'시작하기',
    'setup.helpApps':'ChatGPT나 Claude 데스크톱 앱이 있어도 여기서 따로 설치해야 합니다. 하나만 있으면 됩니다.',
    'setup.install':'설치하기',
    'setup.installMessage':'{name} 설치를 시작할까요?',
    'setup.installDetail':'출처: {source}\n설치 위치: {target}',
    'setup.cancel':'취소',
    'setup.aboutGit':'파일이 바뀐 기록을 남기는 무료 프로그램',
    'setup.aboutCodex':'ChatGPT 계정으로 사용',
    'setup.aboutClaude':'Claude 계정으로 사용',
    'setup.aboutGemini':'Google 계정으로 사용',
    'setup.aboutGrok':'Grok 계정으로 사용',
    'setup.installed':'설치를 마쳤습니다.',
    'setup.notFound':'설치는 끝났지만 아직 찾지 못했습니다. Anthias를 종료했다가 다시 열어 확인하세요.',
    'setup.noWinget':'이 컴퓨터에서 winget을 실행할 수 없어 공식 안내 페이지를 열었습니다. 설치를 마치고 다시 확인을 누르세요.',
    'setup.openedGuide':'자동으로 설치하지 못해 공식 안내 페이지를 열었습니다. 설치를 마치고 다시 확인을 누르세요.',
    'setup.guide':'설치 안내',
    'setup.login':'로그인',
    'setup.test':'연결 검사',
    'setup.checking':'확인 중…',
    'setup.installing':'설치 준비 중…',
    'setup.finishLogin':'터미널에서 로그인을 마치고 다시 확인을 누르세요.',
    'setup.finishInstall':'설치를 마치고 다시 확인을 누르세요.',
    'status.ready':'사용 가능',
    'status.installed':'설치됨',
    'status.missing':'미설치',
    'status.off':'사용 안 함',
    'status.exhausted':'한도 소진',
    'status.signIn':'로그인 필요',
    'status.checkSignIn':'로그인 확인 필요',
    'status.check':'확인 필요'
  },
  en:{
    'folder.pick':'Choose a Git project folder',
    'error.request':'The request is not valid.',
    'error.tool':'Check which tool you want to install.',
    'error.install':'Installation failed. Check the installation log.',
    'error.installStart':'The installer could not be started.',
    'error.busy':'Another installation is running. Try again when it has finished.',
    'error.download':'The installer could not be downloaded. Check your internet connection and try again.',
    'error.script':'The installer was not run because it could not be confirmed as the official file.',
    'error.noAddress':'Turn on remote access first.',
    'error.restart':'Could not confirm that the server restarted.',
    'error.localKey':'The Anthias local key was not found.',
    'error.port':'Could not authenticate Anthias on port 4317.',
    'error.start':'The server could not be started.',
    'error.response':'The server is not responding.',
    'error.unsupported':'This tool is not supported.',
    'error.terminal':'Could not open a terminal.',
    'menu.open':'Open window',
    'menu.setup':'Check setup and sign-in again',
    'menu.remoteOn':'Turn on remote access',
    'menu.remoteOff':'Turn off remote access',
    'menu.remoteOnStart':'Turn on remote web access when Anthias starts',
    'menu.copy':'Copy address',
    'menu.restart':'Restart server',
    'menu.language':'Language',
    'menu.login':'Start at login',
    'menu.updates':'Check for updates',
    'menu.install':'Install update now',
    'menu.quit':'Quit',
    'remote.message':'Install the program that remote access needs?',
    'remote.detail':'What: cloudflared (Cloudflare’s free connection program)\nFrom: Cloudflare’s official GitHub (github.com/cloudflare/cloudflared)\nTo: {folder}\n\nRemote access turns on when the installation is done.',
    'remote.install':'Install and turn on',
    'remote.ready':'cloudflared was installed and remote access is on.',
    'remote.readyDetail':'Select Copy address in the menu to copy the address to open on another device.',
    'update.message':'Anthias {version} is available to download.',
    'update.download':'Download',
    'update.later':'Later',
    'update.manual':'The app cannot install it by itself. Download opens the release page.',
    'update.ready':'Anthias {version} is ready.',
    'update.readyDetail':'Restarting now stops the server the app started and any running tasks. Later installs the update when you quit, then opens the app again.',
    'update.restart':'Restart now',
    'update.progress':'Downloading {version}: {percent}%',
    'setup.title':'Setup and sign-in',
    'setup.help':'Set up Git and one AI tool. After signing in, select Check again.',
    'setup.language':'Language',
    'setup.tools':'Tool status',
    'setup.remote':'Turn on remote web access when Anthias starts',
    'setup.remoteHelp':'The address changes each time the app starts. Use Copy address in the menu, open it on the other device and sign in with an access key or webhook code.',
    'setup.check':'Check again',
    'setup.start':'Start',
    'setup.helpApps':'Even if you have the ChatGPT or Claude desktop app, you need to install a tool here separately. One is enough.',
    'setup.install':'Install',
    'setup.installMessage':'Install {name}?',
    'setup.installDetail':'Source: {source}\nInstalls to: {target}',
    'setup.cancel':'Cancel',
    'setup.aboutGit':'A free program that keeps a record of file changes',
    'setup.aboutCodex':'Use with a ChatGPT account',
    'setup.aboutClaude':'Use with a Claude account',
    'setup.aboutGemini':'Use with a Google account',
    'setup.aboutGrok':'Use with a Grok account',
    'setup.installed':'Installation finished.',
    'setup.notFound':'The installation finished, but the tool was not found yet. Quit Anthias, open it again and check.',
    'setup.noWinget':'winget cannot run on this computer, so the official page was opened. Finish the installation, then select Check again.',
    'setup.openedGuide':'It could not be installed automatically, so the official page was opened. Finish the installation, then select Check again.',
    'setup.guide':'Installation guide',
    'setup.login':'Sign in',
    'setup.test':'Test connection',
    'setup.checking':'Checking…',
    'setup.installing':'Preparing to install…',
    'setup.finishLogin':'Finish signing in in the terminal, then select Check again.',
    'setup.finishInstall':'Finish the installation, then select Check again.',
    'status.ready':'Ready',
    'status.installed':'Installed',
    'status.missing':'Not installed',
    'status.off':'Off',
    'status.exhausted':'Quota used up',
    'status.signIn':'Sign-in required',
    'status.checkSignIn':'Check sign-in',
    'status.check':'Check required'
  }
}

export const isLanguage=value=>value==='ko'||value==='en'

// The first system language decides, as the server does with Accept-Language.
export function pickLanguage(saved,systemLanguages){
  if(isLanguage(saved))return saved
  return /^ko(?![a-z])/i.test(systemLanguages?.[0]??'')?'ko':'en'
}

export function t(language,key,values={}){
  const text=strings[isLanguage(language)?language:'en'][key]??key
  return text.replace(/\{(\w+)\}/g,(match,name)=>Object.hasOwn(values,name)?String(values[name]):match)
}

// Errors carry a key, so they are worded in the language in use when they are shown.
export function fault(key){
  return Object.assign(Error(t('en',key)),{key})
}

// The server reports tunnel errors in Korean. `translate` is the web UI's own dictionary.
export function explain(error,language,translate=text=>text){
  if(error.key)return t(language,error.key)
  return language==='en'?translate(error.message):error.message
}

// What to do once the main window's saved web language is known. A choice made in
// the app waits in `languagePending` until a main window has received it.
export function languageSync(settings,web){
  const saved=isLanguage(settings.language)?settings.language:null
  const chosen=isLanguage(web)?web:null
  if(settings.languagePending&&saved)return {push:saved,reload:saved!==chosen}
  return saved===chosen?{}:{save:chosen}
}
