import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {JSDOM} from 'jsdom'
import {mountLanguage,translate} from '../public/language.js'
import {validationStatusLine} from '../public/detail.js'

test('영문 모드에서 index.html의 모든 정적 UI 라벨과 속성이 영어로 번역되고 사용자 원문 영역은 보호된다',t=>{
  const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const dom=new JSDOM(html,{url:'http://localhost/'})
  const props=['document','window','localStorage','MutationObserver','Node']
  const old=props.map(k=>Object.getOwnPropertyDescriptor(globalThis,k))
  for(const key of props)Object.defineProperty(globalThis,key,{configurable:true,value:dom.window[key]})
  t.after(()=>{
    dom.window.close()
    props.forEach((key,i)=>{if(old[i])Object.defineProperty(globalThis,key,old[i]);else delete globalThis[key]})
  })

  // Seed user-owned content that must never be translated
  const messages=document.querySelector('#messages')
  const q=document.createElement('div')
  q.className='question'
  q.textContent='사용자 질문 원문 대기'
  messages.append(q)

  localStorage.setItem('anthias.language','en')
  mountLanguage()

  assert.equal(document.documentElement.lang,'en')
  assert.equal(document.title,'Anthias · Workspace')
  assert.equal(q.textContent,'사용자 질문 원문 대기')

  const hangul=/[가-힣]/
  const ignore='[data-language],[translate=no],#messages .question,#messages .prose,#messages .usageItem,#jobs,#threadList,#repo,#quickRepo,.quota-tasks,script,style,pre,code,textarea'
  const missed=[]
  const walker=document.createTreeWalker(document.body,dom.window.NodeFilter.SHOW_TEXT)
  let node
  while((node=walker.nextNode())){
    const text=node.nodeValue.trim()
    if(!text||!hangul.test(text))continue
    const el=node.parentElement
    if(!el||el.closest(ignore))continue
    missed.push({type:'text',tag:el.tagName,id:el.id,text})
  }
  for(const el of document.querySelectorAll('[aria-label],[placeholder],[title]')){
    if(el.closest(ignore))continue
    for(const attr of ['aria-label','placeholder','title']){
      const val=el.getAttribute(attr)
      if(val&&hangul.test(val))missed.push({type:attr,tag:el.tagName,id:el.id,text:val})
    }
  }
  assert.deepEqual(missed,[])
})

test('translate()는 동적 상태 문구와 복합 구분자 문구를 정확히 영문 변환한다',()=>{
  assert.equal(translate('Claude · 5시간 82% · 주간 61% · 확인 필요'),'Claude · 5h 82% · Weekly 61% · Check required')
  assert.equal(translate('Grok · Plan 55% · 확인 필요'),'Grok · Plan 55% · Check required')
  assert.equal(translate('Gemini · 미설치'),'Gemini · Not installed')
  assert.equal(translate('개발 · gpt-6.2-sol · medium'),'Develop · gpt-6.2-sol · medium')
  assert.equal(translate('남은 글자 수: 3,980자'),'Remaining characters: 3,980')
  assert.equal(translate('Claude 계정 로그인 필요'),'Claude sign-in required')
  assert.equal(translate('임시 HTTPS 주소 사용 중'),'Temporary HTTPS address active')
  assert.equal(translate('오류 · cloudflared를 설치한 뒤 다시 확인하세요.'),'Error · Install cloudflared and check again.')
  assert.equal(translate('미검증'),'Unverified')
  assert.equal(translate('위험 작업'),'Risky task')
  assert.equal(translate('푸시 차단 · 독립 검토 필요'),'Push blocked · Independent review required')
  assert.equal(translate('보완 필요'),'Needs fixes')
  assert.equal(translate('승인하면 별도 작업 복사본에서 AI가 실행합니다. 원본 코드는 변경 비교 후 직접 반영할 때만 바뀝니다.'),'Approving runs the AI in a separate working copy. Your original files change only when you review the diff and apply it.')
  assert.equal(translate('다른 작업이 실행 중이라 끝난 뒤 승인할 수 있습니다.'),'Another task is running. You can approve this request once it finishes.')
  assert.equal(translate('미확인 항목 1건'),'1 unconfirmed item')
  assert.equal(translate('미확인 항목 5건'),'5 unconfirmed items')
  assert.equal(translate('외 2건'),'and 2 more')
  assert.equal(translate('방금 측정'),'Checked just now')
  assert.equal(translate('2분 전 측정'),'Checked 2m ago')
  assert.equal(translate('3시간 전 측정'),'Checked 3h ago')
  assert.equal(translate('1일 전 측정'),'Checked 1d ago')
  assert.equal(translate('잔량은 남아 있지만 한도 응답을 받아 14:35까지 배정하지 않습니다.'),'Quota remains, but a rate-limit response paused assignment until 14:35.')
  assert.equal(translate('한도 응답을 받아 14:35까지 배정하지 않습니다.'),'Paused after a rate-limit response until 14:35.')
  assert.equal(translate('인증이 필요해 14:35까지 배정하지 않습니다.'),'Sign-in required; assignment paused until 14:35.')
  assert.equal(translate('기타 사유 · 14:35까지 배정하지 않습니다.'),'기타 사유 · Paused until 14:35.')
  assert.equal(translate('최근 작업 · 보완 필요'),'Recent · Needs fixes')
  assert.equal(translate('최근 작업 · 미검증'),'Recent · Unverified')
})

test('검증 결과·시간 초과·즉시 재시작 문구가 빠짐없이 영어로 바뀐다',t=>{
  const source=file=>fs.readFileSync(new URL(file,import.meta.url),'utf8')
  const hangul=/[가-힣]/
  // Read from the source so that a reason added later cannot miss its translation.
  const reasons=source('../public/detail.js').match(/VALIDATION_REASONS=Object\.freeze\(\{([\s\S]*?)\}\)/)[1]
  const labels=[...reasons.matchAll(/(\w+):'([^']+)'/g)]
  assert.ok(labels.length>=15)
  for(const [,code,text] of labels)assert.doesNotMatch(translate(text),hangul,code)
  const note=source('../server/state.js').match(/job\.note='(테스트가 제한 시간[^']+)'/)[1]
  const pin=source('../server/routes/remote.js').match(/reason:'(바로 재시작[^']+)'/)[1]
  const prompt=source('../public/auth.js').match(/textContent='(소유자 확인[^']+)'/)[1]
  for(const text of [note,pin,prompt])assert.doesNotMatch(translate(text),hangul,text)

  const old=Object.getOwnPropertyDescriptor(globalThis,'document')
  t.after(()=>{if(old)Object.defineProperty(globalThis,'document',old);else delete globalThis.document})
  Object.defineProperty(globalThis,'document',{configurable:true,value:{documentElement:{lang:'en'}}})
  // Remote screens receive codes and counts only.
  const failed=(reason,extra)=>({ok:false,checked:3,syntaxOk:true,tests:{ran:true,ok:false,reason,...extra}})
  assert.equal(validationStatusLine(failed('timeout',{timedOut:true})),'Checks failed · Tests timed out · 3 files')
  assert.equal(validationStatusLine({...failed('failed'),checked:1}),'Checks failed · Tests failed · 1 file')
  assert.equal(validationStatusLine({ok:true,checked:2,tests:{ran:true,ok:true,reason:'passed'}},{prefix:true}),'✓ Checks passed · Tests passed · 2 files')
  assert.equal(validationStatusLine({ok:true,unverified:true,checked:0,tests:{ran:false,reason:'no_test_script'}}),'Unverified · No test script · 0 files')
  assert.equal(validationStatusLine({ok:false,checked:4,syntaxOk:false,issueCount:2}),'Checks failed · Syntax check failed · 4 files · 2 issues')
  // The host computer keeps the summary with the output as it was printed.
  assert.equal(validationStatusLine({ok:false,summary:'검증 실패: 프로젝트 테스트(npm test) 제한 시간(180초)을 초과했습니다.\n출력 · 그대로'}),
    'Checks failed · Project tests (npm test) went over the 180-second limit.\n출력 · 그대로')
  assert.equal(validationStatusLine({ok:false,summary:'검증 실패: 프로젝트 테스트(npm test) 실패 (종료 코드 1)\nnot ok 1'}),
    'Checks failed · Project tests (npm test) failed (exit code 1)\nnot ok 1')
})

test('Accept-Language 기반 data-auto-lang="en"은 저장 설정이 없을 때 자동으로 영문을 적용하고 수동 ko 선택이 우선한다',t=>{
  const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8').replace('<html lang="ko">','<html lang="en" data-auto-lang="en">')
  const runDom=saved=>{
    const dom=new JSDOM(html,{url:'http://localhost/'})
    const props=['document','window','localStorage','MutationObserver','Node']
    const old=props.map(k=>Object.getOwnPropertyDescriptor(globalThis,k))
    for(const key of props)Object.defineProperty(globalThis,key,{configurable:true,value:dom.window[key]})
    try{
      if(saved)localStorage.setItem('anthias.language',saved)
      mountLanguage()
      return {lang:document.documentElement.lang,title:document.title,btn:document.querySelector('[data-language]').textContent}
    }finally{
      dom.window.close()
      props.forEach((key,i)=>{if(old[i])Object.defineProperty(globalThis,key,old[i]);else delete globalThis[key]})
    }
  }
  const auto=runDom(null)
  assert.equal(auto.lang,'en')
  assert.equal(auto.title,'Anthias · Workspace')
  assert.equal(auto.btn,'KO')

  const manualKo=runDom('ko')
  assert.equal(manualKo.lang,'ko')
  assert.equal(manualKo.btn,'EN')
})

test('토의 문구는 영어로 바뀌고 기존 논의 문구는 그대로다',()=>{
  assert.equal(translate('토의'),'Talk')
  assert.equal(translate('토의 의견'),'Talk opinion')
  assert.equal(translate('Claude 토의 의견'),'Claude Talk opinion')
  assert.equal(translate('Codex 토의 의견 시작'),'Codex started Talk opinion')
  assert.equal(translate('사용 가능한 CLI가 없습니다. 인증 또는 사용량을 확인한 뒤 다시 요청하세요.'),'No AI CLI is available. Check sign-in and usage, then send the request again.')
  assert.equal(translate('Claude 의견'),'Claude Opinion')
  assert.equal(translate('Claude 의견 시작'),'Claude started opinion')
  assert.equal(translate('다중 논의'),'Multi-LLM Discuss')
})

test('단독 의견 안내는 빠진 AI 수와 사유에 맞춰 영어로 바뀐다',()=>{
  const note='의견이 Claude 1개만 모여 단독 의견입니다.'
  const only='Only Claude gave an opinion, so this is a single opinion.'
  assert.equal(translate(note),only)
  assert.equal(translate(note+' 빠진 AI: Grok(실패)'),only+' Missing AI: Grok (failed)')
  assert.equal(translate(note+' 빠진 AI: Codex(보존 한도), Grok(한도 도달)'),only+' Missing AIs: Codex (quota reserve), Grok (limit reached)')
  assert.equal(translate(note+' 빠진 AI: Codex(인증 필요), Grok(시간 초과), Gemini(권한 거부)'),
    only+' Missing AIs: Codex (sign-in required), Grok (timed out), Gemini (permission denied)')
  // An earlier note stays in front, even one that also ends with parentheses.
  assert.equal(translate('자동 전환 불가 · 보존 한도 적용 중 (Codex 30%(지금 기준 26%)) · '+note+' 빠진 AI: Codex(보존 한도)'),
    'Auto failover unavailable · Quota reserve active (Codex 30%(now 26%)) · '+only+' Missing AI: Codex (quota reserve)')
  assert.equal(translate('사용자 메모 · '+note),'사용자 메모 · '+only)
  // Every reason label the discussion can write has a translation.
  const source=fs.readFileSync(new URL('../server/talk/council-call.js',import.meta.url),'utf8')
  const labels=[...source.match(/EXCLUDED_LABEL=\{([^}]*)\}/)[1].matchAll(/:'([^']+)'/g)].map(m=>m[1])
  assert.ok(labels.length>=5)
  for(const label of labels)assert.doesNotMatch(translate(`${note} 빠진 AI: Grok(${label})`),/[가-힣]/,label)
})

test('설정의 언어 선택은 자동·영어·한국어를 저장하고 EN/KO 버튼과 함께 동작한다',t=>{
  const page=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const props=['document','window','localStorage','location','MutationObserver','Node']
  function open(saved,auto){
    const html=auto==='en'?page.replace('<html lang="ko">','<html lang="en" data-auto-lang="en">'):page
    const dom=new JSDOM(html,{url:'http://localhost/'})
    const old=props.map(k=>Object.getOwnPropertyDescriptor(globalThis,k))
    let reloads=0
    for(const key of props)Object.defineProperty(globalThis,key,{configurable:true,writable:true,value:key==='location'?{reload:()=>reloads++}:dom.window[key]})
    t.after(()=>{
      dom.window.close()
      props.forEach((key,i)=>{if(old[i])Object.defineProperty(globalThis,key,old[i]);else delete globalThis[key]})
    })
    if(saved)localStorage.setItem('anthias.language',saved)
    mountLanguage()
    const select=document.querySelector('#languageChoice')
    return {select,choose(value){
      select.value=value
      select.dispatchEvent(new dom.window.Event('change'))
      return [localStorage.getItem('anthias.language'),localStorage.getItem('anthias.guide.language'),reloads]
    }}
  }
  const korean=open(null,'ko')
  assert.equal(korean.select.value,'')
  assert.deepEqual(korean.choose('en'),['en','en',1])
  const english=open('en','ko')
  assert.equal(english.select.value,'en')
  assert.equal(english.select.closest('label').firstChild.data,'Language')
  assert.deepEqual([...english.select.options].map(option=>option.textContent),['Automatic (PC/browser language)','English','한국어'])
  assert.deepEqual(english.choose(''),[null,'ko',1])
  assert.deepEqual(open('ko','en').choose(''),[null,'en',1])
  const manual=open('ko','en')
  assert.equal(manual.select.value,'ko')
  document.querySelector('[data-language]').click()
  assert.equal(localStorage.getItem('anthias.language'),'en')
})

test('데스크톱 앱에도 표시되는 터널 오류가 모두 영어로 바뀐다',()=>{
  const messages=['../server/remote/tunnel.js','../server/remote/cloudflared.js','../server/routes/remote.js'].flatMap(name=>{
    const text=fs.readFileSync(new URL(name,import.meta.url),'utf8')
    return [...text.matchAll(/'([^'\n]*(?:cloudflared|임시 주소|터널)[^'\n]*[.])'/g)].map(match=>match[1])
  }).filter(text=>/[가-힣]/.test(text))
  assert.ok(messages.length>=5)
  for(const text of [...messages,'터널이 종료되었습니다. (코드 1)'])assert.doesNotMatch(translate(text),/[가-힣]/,text)
})

test('index.html에서 웹훅은 (웹훅 URL) 형태로만 나오고 메신저 문구마다 한글 없는 영어 번역이 있다',t=>{
  const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const dom=new JSDOM(html,{url:'http://localhost/'})
  t.after(()=>dom.window.close())
  const {document,NodeFilter}=dom.window
  const bad=[]
  const check=(where,value)=>{
    if(!value||!value.includes('웹훅'))return
    if(value.replaceAll('(웹훅 URL)','').includes('웹훅'))bad.push(`${where}: ${value}`)
  }
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
  let node
  while((node=walker.nextNode())){
    if(node.parentElement?.closest('script,style'))continue
    check(`text(${node.parentElement?.id||node.parentElement?.tagName})`,node.nodeValue.trim())
  }
  for(const el of document.querySelectorAll('[aria-label],[placeholder]')){
    check(`aria-label(${el.id||el.tagName})`,el.getAttribute('aria-label'))
    check(`placeholder(${el.id||el.tagName})`,el.getAttribute('placeholder'))
  }
  assert.deepEqual(bad,[])

  const phrases=[
    '메신저로 인증번호 받기',
    '메신저 인증번호',
    '메신저로 로그인해 바로 실행할 수 있는 기기 모두에 현재 프로젝트의 시안 조회·생성·교체 허용',
    '메신저 · 접속 인증과 작업 알림',
    '메신저 연결 주소 (웹훅 URL)',
    '작업 알림용 연결 주소 (웹훅 URL)',
    '메신저로 인증한 기기의 권한',
    '인증번호 발급 안 함',
    '인증번호는 5분, 연결은 24시간 유효합니다. 바로 실행을 선택하면 인증번호를 받은 사용자는 연결이 만료될 때까지 횟수 제한 없이 작업을 실행할 수 있습니다. 한도 공유 시 채널 멤버도 발급된 사전 승인 잔여 횟수만큼 작업을 실행할 수 있습니다. 인증 설정을 저장하면 기존 메신저 로그인 연결이 종료됩니다.',
    '메신저 연결 삭제',
    '연결된 메신저 없음',
    '메신저 연결됨 · 메신저로 로그인한 기기 1개',
    '메신저 연결됨 · 메신저로 로그인한 기기 3개',
    '메신저를 먼저 연결하세요.',
    '설정을 저장하지 못했습니다. 메신저 연결 상태를 확인해 주세요.',
    '켜면 프로젝트 별칭(없으면 폴더명)과 세션 이름이 연결한 메신저 서비스로 전송됩니다. 요청 본문은 전송하지 않습니다.',
    '메신저로 받은 인증번호로 로그인하면 24시간 동안 별도 승인 없이 서버에서 작업을 실행할 수 있습니다. 이 채널에 허용할까요?',
    '이 채널을 읽을 수 있는 사람은 인증번호를 요청해 프로젝트 기록을 볼 수 있습니다. 이 채널에 허용할까요?',
    '메신저 연결을 삭제하고 메신저로 로그인한 기기 연결을 모두 종료할까요?',
    '설정을 확인해 주세요. 메신저 연결 주소나 전송 상태를 확인하세요.',
    '메신저 인증 요청에 실패했습니다.',
    '인증번호가 틀렸거나 만료됐습니다.',
    '서버 설정에서 메신저 로그인을 활성화해 주세요.',
    '인증번호는 1분에 1회, 시간당 10회까지 요청할 수 있습니다.',
    '메신저 종류와 연결 주소, 선택한 프로젝트를 확인하세요.'
  ]
  for(const ko of phrases){
    const out=translate(ko)
    assert.notEqual(out,ko,ko)
    assert.doesNotMatch(out,/[가-힣]/,`${ko} -> ${out}`)
  }
})
