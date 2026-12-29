import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import postcss from 'postcss'

const css=postcss.parse(readFileSync(new URL('../public/conversation.css',import.meta.url),'utf8'))
const dark=':root[data-theme=dark]'
const mobile=css.nodes.filter(rule=>rule.type==='atrule'&&rule.name==='media'&&rule.params==='(max-width:760px)')
const style=(selector,scope=css.nodes)=>Object.fromEntries(scope
  .filter(rule=>rule.type==='rule'&&rule.selectors.includes(selector))
  .flatMap(rule=>rule.nodes.filter(node=>node.type==='decl').map(({prop,value})=>[prop,value])))
const rgba=hex=>{
  const digits=hex.slice(1)
  const full=digits.length<=4?[...digits].map(digit=>digit.repeat(2)).join(''):digits
  return full.padEnd(8,'f').match(/../g).map(channel=>parseInt(channel,16)/255)
}
const over=([r,g,b,alpha],base)=>[r,g,b].map((channel,i)=>channel*alpha+base[i]*(1-alpha))
const luminance=([r,g,b])=>[r,g,b].map(channel=>channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4)
  .reduce((sum,channel,i)=>sum+channel*[0.2126,0.7152,0.0722][i],0)

test('모바일 터치 영역과 입력 행 높이를 유지하는 스타일을 적용한다',()=>{
  const rules=mobile.flatMap(rule=>rule.nodes)
  for(const selector of [':is(button,select,summary)',':is(a.light,a[role=button],.pc-row a,#intro .guide-language,#designResult a,#designGallery a)']){
    const target=style(selector,rules)
    assert.equal(target['min-width'],'44px')
    assert.equal(target['min-height'],'44px')
    assert.equal(target['max-width'],'100%')
  }
  for(const selector of ['#menuToggle','#newThread','.lang-pill','#messages .footnote button','.st-ios-guide-btn']){
    assert.equal(style(selector,rules)['min-height'],'44px',selector)
  }
  for(const selector of ['#dock footer #activeModel','#dock footer #attachFile','#quickOptions #talkStart','.head-right #headProject','#jobs .detail-trace','#jobs .detail-record .copyReply'])
    assert.equal(style(selector)['min-height'],'44px',selector)
  assert.ok(parseInt(style('#rail .libraryHead #listMore')['min-height'])>=44)
  const choice=style('#continueChoice button')
  assert.equal(choice['min-height'],'44px')
  assert.equal(choice['min-width'],'44px')
  assert.equal(choice['max-width'],'100%')
  assert.equal(choice['overflow-wrap'],'anywhere')
  for(const selector of ['#surface .result-actions button','#jobs .detail-files-head button']){
    assert.equal(style(selector)['min-height'],'44px',selector)
    assert.equal(style(selector)['min-width'],'44px',selector)
  }
  assert.match(style('#surface .result-actions button:focus-visible').outline,/^2px solid/)
  const input=style('#dock textarea',rules)
  const send=style('#dock footer :is(#cd-chat-submit,#startWork)',rules)
  assert.ok(parseInt(send['min-width'])>=44)
  assert.equal(send.height,'44px')
  assert.equal(parseInt(send.height)+2*parseInt(send.margin),parseInt(input.height))
  assert.equal(style('#quickOptions',rules).position,'fixed')
  assert.equal(style('.range-tabs',rules)['flex-wrap'],'wrap')
  const review=postcss.parse(readFileSync(new URL('../public/style.css',import.meta.url),'utf8')).nodes
  assert.equal(style('#reviewFiles li span',review)['min-width'],'0')
  assert.equal(style('#reviewFiles li span',review)['overflow-wrap'],'anywhere')
  assert.equal(style('#reviewFiles small',review).flex,'none')
  assert.equal(style('#review button',review)['min-height'],'44px')
  assert.equal(style('#approvalBox button')['min-height'],'44px')
})

test('입력창은 첨부·글·옵션·보내기가 겹치지 않는 흰 상자 하나다',()=>{
  const box=style('#dock #compose')
  assert.equal(box.background,'var(--paper)')
  assert.equal(box['grid-template-columns'],'auto minmax(0,1fr) auto auto')
  assert.deepEqual(['#dock footer #attachFile','#dock textarea','#dock footer #activeModel','#dock footer :is(#startWork,#cd-chat-submit)'].map(s=>style(s)['grid-area']),['2/1','2/2','2/3','2/4'])
  assert.equal(style('#dock textarea').background,'transparent')
  assert.equal(style('#dock footer :is(#startWork,#cd-chat-submit)::before').content,'attr(data-send)')
  assert.match(style('#dock #compose:not([hidden]):has(>textarea:focus)').outline,/^2px solid/)
})

test('표면에 합성한 배경 기준으로 작업실의 지정 색이 4.5:1 이상이다',()=>{
  for(const theme of [':root',dark]){
    const palette={...style(':root'),...style(theme),...style('#dashPage'),...style(theme+' #dashPage')}
    const resolve=value=>value.startsWith('var(')?resolve(palette[value.slice(4,-1)]):value
    const colors=(...layers)=>layers.map(resolve).map(rgba)
    const check=(label,fg,...layers)=>{
      const background=colors(...layers).reduce((base,layer)=>over(layer,base),[1,1,1])
      const levels=[luminance(colors(fg)[0]),luminance(background)].sort((a,b)=>b-a)
      const ratio=(levels[0]+0.05)/(levels[1]+0.05)
      assert(ratio>=4.5,`${theme} ${label} ${ratio.toFixed(2)}:1`)
    }
    const chip=style('#meters .tide-status')
    check('대기',chip.color,'var(--st-card)',chip.background)
    check('미측정 대기',chip.color,'var(--canvas)','var(--mist)',chip.background)
    check('일시정지',style('#meters .tide-meter.paused .tide-status').color,'var(--st-card)',chip.background)
    check('개발 중',style('#meters .tide-meter.active .tide-status').color,'var(--st-card)',chip.background)
    const dashSurface=style(theme+' #surface:has(#dashPage:not([hidden]))').background||'var(--canvas)'
    check('승인 요청함',style('#approvalBox summary').color,dashSurface,'var(--mist)')
    check('승인 영향 안내',style('#approvalBox .detail-note').color,dashSurface,'var(--mist)')
    check('대시보드 버튼',style('#surface :is(#toolsPage,#prefsPage,#dashPage) button.light:not([aria-pressed])').color,dashSurface,'var(--pill)')
    check('설정 안내문',style('#hint').color,'var(--paper)')
    check('파란 버튼','#ffffff','var(--bubble)')
    const narrow=mobile.flatMap(rule=>rule.nodes),strip=style('#requestBanner:not([hidden])').background
    check('완료 칩',style('#requestBanner #requestFold:not([hidden])',narrow).color,'var(--paper)',strip)
    check('요청 닫기',style('#requestList .request-close',narrow).color,'var(--paper)',strip)
    check('토의 켜짐',style('#quickOptions #talkStart[aria-pressed=true]').color,style('#quickOptions #talkStart[aria-pressed=true]').background)
    for(const [label,rule] of [['탭','#destinations button[aria-current=true]'],['선택 칩','#modeChips button[aria-pressed=true]']]){
      const on=style(rule),off=style(rule.replace(/\[.*/,''))
      check(label+' 켜짐',on.color,'var(--paper)',...on.background?[on.background]:[])
      check(label,off.color,'var(--paper)','var(--mist)')
    }
    check('쓸 수 없는 칩',style('#modeChips button[aria-disabled=true]').color,'var(--paper)','var(--mist)')
    check('새로 시작하기',style('#room #rail #fresh').color,style('#room #rail #fresh').background)
    const guide=style('#firstRunGuide .first-run-go')
    check('첫 실행 버튼',guide.color,'var(--paper)',guide.background)
    for(const rank of ['is-primary','is-secondary','is-quiet']){
      const button=style('#surface .result-actions .'+rank)
      check('결과 버튼 '+rank,button.color,'var(--paper)',button.background==='transparent'?'var(--paper)':button.background)
    }
    for(const [label,mark] of [['확인됨','.is-ok>.check-icon'],['고칠 곳','.is-fix>.check-icon'],['직접 확인','.check-icon'],['끝난 단계','.result-steps .is-done .step-mark'],['지금 단계','.result-steps .is-current .step-mark'],['남은 단계','.step-mark']])
      check(label,style(mark).color,'var(--paper)','var(--mist)',style(mark).background)
    check('확인 목록',style('.result-checks li').color,'var(--paper)',style('.result-checks').background)
    for(const selector of ['.author .people','.result-steps','.result-steps .is-current','.result-title','#jobs .detail-plain','#jobs .timeline-state','#jobs .detail-files .is-added','#jobs .detail-files .is-deleted'])
      check(selector,style(selector).color,'var(--paper)')
    for(const kind of ['running','queued','warn','failed'])for(const row of ['var(--mist)','var(--pill)'])
      check('목록 '+kind,style('#threadList .thread-status.is-'+kind).color,'var(--canvas)',row)
    // The selected chat is a white card, the others lie on the page.
    for(const kind of ['.is-running','.is-warn','.is-failed',':is(.is-approval,.is-apply)'])for(const row of ['var(--paper)','var(--canvas)'])
      check('목록 쉬운 말 '+kind,style('#threadList .thread-plain'+kind).color,row,'var(--mist)')
    for(const surface of ['var(--paper)','var(--canvas)'])check('목록 끝난 대화',style('.thread span').color,surface)
    for(const selector of ['.head-right #headProject','.head-right','.result-card>.request','.result-people li','.result-people b','#jobs .timeline-time','#jobs .detail-trace','#jobs .verdict-head','#jobs .verdict-head b','#jobs .verdict-head b.is-충족','#jobs .verdict-head b.is-미충족','#jobs .verdict-text'])
      check(selector,style(selector).color,'var(--paper)')
    check('함께한 AI',style('.result-people h4').color,'var(--canvas)')
    const sendButton=style('#dock footer :is(#startWork,#cd-chat-submit)')
    check('보내기','#ffffff',sendButton.background)
    const step=style('#firstRunGuide .first-run-steps .is-done strong::before')
    check('끝낸 순서',step.color,'var(--paper)',step.background)
    check('옵션 버튼',style('#dock footer #activeModel').color,'var(--paper)','var(--mist)')
    check('토의 수준',style('#dock #talkLevelPick').color,'var(--paper)','var(--mist)')
    for(const status of ['ok','bad']){
      const chip=style(`#jobs .detail-status.is-${status}`)
      check(`상태 ${status}`,chip.color,'var(--paper)',chip.background)
    }
    check('대시보드 민트','var(--st-mint)','var(--st-card)')
    check('대시보드 주의','var(--st-warn)','var(--st-card)')
    const warning=style('#jobs .detail-status.is-warn')
    check('보완 필요·미검증',warning.color,'var(--paper)',warning.background)
    check('미확인 요약',style('#jobs .detail-alert.is-soft :is(b,li,p)').color,'var(--paper)',style('#jobs .detail-alert').background)

    // Phase 4: 현황, 프로젝트, 설정 대비 검증
    const readyChip=style('#meters .tide-meter.ready .tide-status')
    check('여유 있어요 칩',readyChip.color,'var(--paper)',readyChip.background)
    const restingChip=style('#meters .tide-meter.resting .tide-status')
    check('쉬는 중이에요 칩',restingChip.color,'var(--paper)',restingChip.background)
    check('차트 축 글자',style('#localUsage .lu-axis-text').fill,'var(--paper)')
    const mismatchBadge=style('#localUsage .lu-mismatch-badge')
    check('집계 불일치 배지',mismatchBadge.color,'var(--paper)',mismatchBadge.background)
    check('사용량 툴팁',style('#localUsage .lu-tooltip').color,'var(--paper)',style('#localUsage .lu-tooltip').background)
    const cleanWarn=style('.project-clean-warn')
    check('임시 작업본 경고',cleanWarn.color,'var(--paper)',cleanWarn.background)
    const prefsNavOn=style('#surface #prefsPage #prefsNav button[aria-current=true]')
    check('설정 선택 항목',prefsNavOn.color,'var(--paper)',prefsNavOn.background)
    const depthOn=style('#surface #prefsPage .depth-option[aria-pressed=true]')
    check('고른 작업 강도',depthOn.color,'var(--paper)',depthOn.background)
    for(const selector of ['.page-lead','.prefs-lead','#surface .more-head','.more-hint','.more-go'])for(const surface of ['var(--paper)','var(--canvas)'])
      check(selector,style(selector).color,surface)
    for(const selector of ['.project-status.is-ok','.project-status.is-warn','.project-where','.project-running','.project-card-status','.project-card-status.is-active','#connections .ai-login-state','#connections .needs-connect .ai-login-state','#connections .ai-use','#meters .tide-meter .quota-rest','#meters .quota-left','#localUsage .lu-subtitle','#localUsage .lu-group-head small'])
      check(selector,style(selector).color,'var(--paper)')
    check('설정 기본 항목',style('#surface #prefsPage #prefsNav button').color,'var(--paper)')
  }
})

test('4단계 화면의 주요 버튼은 44px 이상이고 움직임 줄이기 규칙을 갖춘다',()=>{
  for(const selector of [
    '#localUsage .lu-switch button',
    '#localUsage .lu-table-toggle',
    '#localUsage .lu-model-row',
    '#surface #toolsPage .project-top-actions button',
    '#surface #toolsPage .project-switch-btn',
    '#surface #prefsPage #prefsNav button',
    '#connections .ai-card button',
    '.project-adv-section button',
    '.reserve-adv-row select',
    '#surface .more-head',
    '#surface #prefsPage .depth-option',
    '#meters .tide-more summary',
    '#connections .ai-use',
    '#surface #prefsPage #connectionTests button',
    '#reopenIntro',
    '.reserve-switch',
    '#dashAlerts #alerts',
    '#surface #dashPage .week-item'
  ]){
    assert.ok(parseInt(style(selector)['min-height'])>=44,selector)
  }
  assert.equal(style('#localUsage .lu-chart-scroll')['overflow-x'],'auto')
  // Four quota cards in one row, 2×2 on a tablet, one column on a phone. Other projects are three to a row.
  assert.equal(style('#meters .tide-grid')['grid-template-columns'],'repeat(4,minmax(0,1fr))')
  const at=width=>css.nodes.filter(rule=>rule.type==='atrule'&&rule.params===`(max-width:${width}px)`).flatMap(rule=>rule.nodes)
  assert.equal(style('#meters .tide-grid',at(1100))['grid-template-columns'],'repeat(2,minmax(0,1fr))')
  assert.equal(style('#meters .tide-grid',at(650))['grid-template-columns'],'minmax(0,1fr)')
  assert.equal(style('.project-card-grid')['grid-template-columns'],'repeat(3,minmax(0,1fr))')
  // Four trend charts in one row on a computer, two on a tablet and one on a phone, where each day is 44px wide or more
  assert.equal(style('#localUsage .lu-multiples')['grid-template-columns'],'repeat(4,minmax(0,1fr))')
  assert.equal(style('#localUsage .lu-multiples',at(1100))['grid-template-columns'],'repeat(2,minmax(0,1fr))')
  assert.equal(style('#localUsage .lu-multiples',at(760))['grid-template-columns'],'1fr')
  assert.equal(style('#localUsage .lu-vbar-svg')['min-width'],undefined)
  assert.ok(parseInt(style('#localUsage .lu-vbar-svg',at(760))['min-width'])*49/234>=44)
  assert.ok(parseInt(style('#localUsage .lu-vbar-svg[data-cols="7"]',at(760))['min-width'])*28/234>=44)
  const reduced=css.nodes.filter(rule=>rule.type==='atrule'&&rule.name==='media'&&rule.params==='(prefers-reduced-motion:reduce)')
  assert.ok(reduced.length>=1,'prefers-reduced-motion media query missing')
})

test('한도 막대는 AI별 색을 쓰고 20% 이하는 빨강이며 다크 모드에서 트랙과 3:1 이상이다',()=>{
  const fill=selector=>style(selector)['--quota-fill']
  const light={Codex:'#2563eb',Claude:'#ea710c',Gemini:'#8150d9',Grok:'#202124'}
  for(const [name,color] of Object.entries(light))assert.equal(fill(`#meters .tide-meter[data-provider=${name}]`),color,name)
  assert.equal(fill('#meters .tide-meter .quota-level[data-low=true]'),'#dc2626')
  // Low is set on the bar itself, so it wins over the AI color set on the card for both engines.
  for(const pseudo of ['::-webkit-progress-value','::-moz-progress-bar'])assert.equal(style('#meters .quota-level'+pseudo).background.split(';')[0].includes('var(--quota-fill)'),true,pseudo)
  const palette={...style(':root'),...style(dark),...style('#dashPage')}
  const resolve=value=>value.startsWith('var(')?resolve(palette[value.slice(4,-1)]):value
  const track=resolve('var(--st-track)')
  const ratio=(a,b)=>{const levels=[a,b].map(hex=>luminance(rgba(hex))).sort((x,y)=>y-x);return (levels[0]+0.05)/(levels[1]+0.05)}
  for(const selector of [...Object.keys(light).map(name=>`${dark} #meters .tide-meter[data-provider=${name}]`),`${dark} #meters .tide-meter .quota-level[data-low=true]`]){
    const color=fill(selector)
    assert(color&&ratio(color,track)>=3,`${selector} ${color}`)
  }
})

test('공유 색은 어느 배경에 놓아도 4.5:1 이상이다',()=>{
  for(const theme of [':root',dark]){
    const palette={...style(':root'),...style(theme)}
    const resolve=value=>value.startsWith('var(')?resolve(palette[value.slice(4,-1)]):value
    const color=name=>rgba(resolve(`var(--${name})`))
    const check=(fg,...layers)=>{
      const background=layers.reduce((base,name)=>over(color(name),base),[1,1,1])
      const levels=[luminance(color(fg)),luminance(background)].sort((a,b)=>b-a)
      const ratio=(levels[0]+0.05)/(levels[1]+0.05)
      assert(ratio>=4.5,`${theme} ${fg} / ${layers.join('+')} ${ratio.toFixed(2)}:1`)
    }
    const surfaces=[['paper'],['canvas'],['paper','mist'],['canvas','mist'],['canvas','mist','mist'],['pill']]
    for(const fg of ['ink','quiet','brand','ok-text','warn-text','bad-text'])for(const layers of surfaces)check(fg,...layers)
    for(const status of ['ok','warn','bad'])for(const fg of ['ink','quiet',`${status}-text`])check(fg,`${status}-bg`)
    check('on-brand','brand')
    for(const fg of ['code-text','code-quiet','code-accent'])check(fg,'code-bg')
    for(const bg of ['bubble','grok-bg'])check('on-bubble',bg)
    for(const name of ['claude','gemini'])check(name+'-text',name+'-bg')
  }
})

test('색상 값은 conversation.css에만 적는다',()=>{
  const folder=new URL('../public/',import.meta.url)
  for(const file of readdirSync(folder).filter(name=>name.endsWith('.css')&&name!=='conversation.css')){
    postcss.parse(readFileSync(new URL(file,folder),'utf8')).walkDecls(({prop,value})=>{
      assert.doesNotMatch(value,/#[\da-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(|(?<![\w-])(?:white|black|red|green|blue|gray|grey|orange|yellow|purple)(?![\w-])/i,`${file} ${prop}`)
    })
  }
})

test('다른 CSS의 색 이름은 공유 색을 가리키고 옛 브랜드 색은 남지 않는다',()=>{
  const folder=new URL('../public/',import.meta.url)
  for(const file of readdirSync(folder).filter(name=>name.endsWith('.css'))){
    const text=readFileSync(new URL(file,folder),'utf8')
    assert.doesNotMatch(text,/#(?:0058bb|0065d5|68afff|f2f2f7)/i,file)
    postcss.parse(text).walkDecls(/^--(?:x|exp|st)-/,({prop,value})=>{
      // The words on the chat bubble stay white in both themes.
      if(!/-(?:shadow|radius|fg)$/.test(prop))assert.match(value,/^var\(--[\w-]+\)$/,`${file} ${prop}`)
    })
  }
})
