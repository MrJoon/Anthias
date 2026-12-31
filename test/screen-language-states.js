import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {collector,has,page} from './screen-language-page.js'

// Screen language tests of limits, remote screens, owner devices and other states.
export function states(lang){
  const say=(ko,en)=>lang==='ko'?ko:en

  test(`${lang}: 한도 소진·재시작 예약·터널·기기 상태에 다른 언어가 섞이지 않는다`,async t=>{
    const later=Date.now()+3600000
    const view=await page(t,lang,{
      paused:{Claude:{reason:'한도 도달',until:later},Codex:{reason:'한도 도달',until:later,windows:['five']},Grok:{reason:'인증 필요',until:later}},
      reserve:{Claude:50,Codex:30,Gemini:100,Grok:0},
      restart:{scheduledAt:Date.now()},tunnel:{installed:true,state:'running',url:'https://demo-one-two.trycloudflare.com'},
      devices:[{id:'d1',name:'phone',role:'owner',expires:later},{id:'d2',name:'tablet',role:'guest',expires:later}],
      switchRequest:'p2',slack:{enabled:true,configured:true,kind:'slack',direct:true}
    }),walk=collector(lang,view)
    await walk.tabs()
    await walk.buttons('#prefsPage button')
    walk.check()
  })

  test(`${lang}: 소유자 기기 화면에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang,{device:{name:'phone',role:'owner',expires:Date.now()+3600000},localUsage:undefined}),walk=collector(lang,view)
    await walk.tabs()
    await walk.open('tools')
    await walk.buttons('#projectManager button, #projectAdvancedBody button')
    await walk.open('prefs')
    await walk.buttons('#prefsPage button')
    walk.check()
  })

  for(const remote of [false,true])test(`${lang}: 기본 AI와 요청에 Grok을 고른 ${remote?'원격':'로컬'} 화면에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang,{available:['Claude','Codex','Grok'],mainChat:{name:'Grok',model:'',effort:'high'},
      ...(remote?{remote,grant:{requests:true,direct:true,remaining:0,expires:Date.now()+3600000},localUsage:undefined,projects:[]}:{})}),walk=collector(lang,view),{el,window}=view
    const choose=(selector,value)=>{el(selector).value=value;el(selector).dispatchEvent(new window.Event('change',{bubbles:true}))}
    choose(remote?'#cd-remote-provider':'#cd-provider','Grok')
    choose('#mode','Grok')
    await delay(5)
    walk.scan('Grok')
    await walk.tabs()
    for(const note of [el('#cliDefaultHint'),el(remote?'#cd-remote-options-note':'#cd-options-note')]){
      assert.equal(note.hidden,false)
      assert.equal(note.textContent,say('Grok은 CLI 기본값으로 실행돼요','Grok runs with its CLI defaults'))
    }
    walk.check()
  })

  const grants={
    '조회 전용':undefined,
    '승인 후 실행':{requests:true,remaining:0,expires:Date.now()+3600000},
    '바로 실행':{requests:true,direct:true,remaining:0,expires:Date.now()+3600000}
  }
  for(const [name,grant] of Object.entries(grants))test(`${lang}: 외부 접속(${name}) 화면에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang,{remote:true,grant,localUsage:undefined,choices:[{id:'p2',name:'docs'}],projects:[],creationMode:'ask',creationResult:{status:'created',name:'docs',id:'n1'}}),walk=collector(lang,view)
    await walk.tabs()
    await walk.open('tools')
    await walk.buttons('#projectManager button')
    walk.check()
  })

  test(`${lang}: 원격 요청이 꺼진 프로젝트의 전환 안내에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang,{remote:true,requestsBlocked:true,grant:{requests:true,remaining:0,expires:Date.now()+3600000},localUsage:undefined,choices:[{id:'p2',name:'docs'}],projects:[]}),walk=collector(lang,view),{el}=view
    await walk.open('tools')
    const notice=el('#switchNotice')
    assert.equal(notice.hidden,false)
    assert.ok(notice.textContent.trim())
    walk.scan('requests blocked')
    has(walk.shown,say('현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.','Remote requests are disabled for this project.'))
    assert.equal(notice.textContent.includes(say('현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.','Remote requests are disabled for this project.')),true)
    assert.equal(notice.textContent.includes(say('Remote requests are disabled for this project.','현재 프로젝트는 외부 작업 요청이 꺼져 있습니다.')),false)
    walk.check()
  })

  test(`${lang}: 비용이 없는 단계의 작업 상세에 다른 언어가 섞이지 않는다`,async t=>{
    const now=Date.now(),usage={input:1200,output:300,cached:400,write:0,reasoning:50,usd:null}
    const view=await page(t,lang,{jobs:[['cost',{mode:'Auto',status:'완료',changed:true,baseCommit:'base',depth:'standard',started:now-90000,finished:now-1000,steps:[{name:'Codex',role:'개발',status:'완료',text:say('답변입니다','The answer'),model:'gpt-6.2-sol',effort:'medium',started:now-90000,finished:now-30000,usage}]}]]}),walk=collector(lang,view),{el,all}=view
    el('[data-screen=chat]').click();await delay(15)
    all('#threadList .thread')[0].click();await delay(3)
    const details=el('#messages .openDetails')
    assert.ok(details)
    details.click();await delay(12)
    for(const box of all('details'))box.open=true
    await delay(3)
    const log=el('#jobLog').textContent
    assert.ok(log.includes(say('입력','Input')))
    walk.scan('task details cost')
    has(walk.shown,say('비용 미제공','Cost unavailable'))
    assert.equal(log.includes(say('비용 미제공','Cost unavailable')),true)
    assert.equal(log.includes(say('Cost unavailable','비용 미제공')),false)
    walk.check()
  })

  for(const status of ['실패','중단'])test(`${lang}: ${status} 뒤 다른 모델로 넘어간 현황 행에 다른 언어가 섞이지 않는다`,async t=>{
    const now=Date.now()
    const view=await page(t,lang,{jobs:[['failover',{mode:'Auto',status:'실행 중',started:now-60000,steps:[
      {name:'Codex',role:'개발',status,text:'',model:'gpt-6.2-sol',effort:'medium',started:now-90000,finished:now-30000},
      {name:'Claude',role:'개발',status:'실행 중',text:say('이어서 작업합니다','Continuing'),model:'claude-opus-5-6',effort:'medium',started:now-20000}
    ]}]]}),walk=collector(lang,view),{el}=view
    await walk.open('dash')
    assert.equal(el('#monitor').hidden,false)
    const row=[...el('#signal').querySelectorAll('small')].map(node=>node.textContent).find(text=>text.includes('→'))
    assert.ok(row,'dashboard failover row')
    assert.ok(row.includes('Codex')&&row.includes('Claude'))
    walk.scan('dashboard failover '+status)
    const expected=say('Codex '+status+' → Claude','Codex '+(status==='실패'?'Failed':'Stopped')+' → Claude')
    has(walk.shown,expected)
    assert.equal(row.includes(expected),true)
    assert.equal(row.includes(say('Codex '+(status==='실패'?'Failed':'Stopped')+' → Claude','Codex '+status+' → Claude')),false)
    walk.check()
  })

  test(`${lang}: 기기 목록과 권한 안내에 세 역할 표시명이 나온다`,async t=>{
    const later=Date.now()+3600000
    const roles=[['owner',say('소유자','Owner')],['member',say('협업자','Collaborator')],['guest',say('게스트','Guest')]]
    const listed=await page(t,lang,{devices:[{id:'d1',name:'phone',role:'owner',expires:later},{id:'d2',name:'tablet',role:'member',expires:later},{id:'d3',name:'admin',role:'guest',expires:later}]}),listWalk=collector(lang,listed)
    await listWalk.open('prefs')
    listed.el('[data-prefs-group=advanced]')?.click();await delay(8)
    for(const box of listed.all('details'))box.open=true
    await delay(5)
    const rows=listed.all('#teamSettings .manage-row strong').map(node=>node.textContent)
    assert.equal(rows.length,3)
    for(const [role,label] of roles){
      assert.ok(rows.some(text=>text.includes(label)),role+' '+label)
      assert.equal(rows.some(text=>text.includes(' · '+role)),false)
    }
    listWalk.scan('device roles')
    has(listWalk.shown,...roles.map(([,label])=>label))
    listWalk.check()
    for(const [role,label] of roles){
      const view=await page(t,lang,{device:{name:'phone',role,expires:later},localUsage:undefined}),walk=collector(lang,view)
      await walk.open('prefs')
      const hint=view.el('#hint').textContent
      assert.ok(hint.includes('phone'))
      assert.ok(hint.includes(label),hint)
      assert.equal(hint.includes(' · '+role+' ·')||hint.endsWith(' · '+role),false)
      walk.scan('permission '+role)
      has(walk.shown,label)
      walk.check()
    }
  })

  test(`${lang}: 소유자 기기 미리보기가 화면 검토 경로를 안내한다`,async t=>{
    const view=await page(t,lang,{device:{name:'phone',role:'owner',expires:Date.now()+3600000},localUsage:undefined,preview:{running:true,url:'http://127.0.0.1:4173'}}),walk=collector(lang,view),{el,all}=view
    await walk.open('tools')
    const tools=el('#devTools')
    assert.ok(tools)
    tools.open=true
    const status=all('#devTools button').find(button=>[say('상태','Status')].includes(button.textContent.trim())||['상태','Status'].includes(button.textContent.trim()))
    assert.ok(status)
    status.click();await delay(12)
    const info=el('#devPreviewInfo')
    assert.ok(info)
    assert.ok(info.textContent.includes(say('실행 중','Running')))
    walk.scan('screen review path')
    const path=say('프로젝트의 화면 검토에서 PC와 모바일 화면을 확인하세요.','Check the desktop and mobile screens in Projects → Screen review.')
    has(walk.shown,path)
    assert.equal(info.textContent.includes(path),true)
    assert.equal(info.textContent.includes(say('Projects → Screen review','Review screen')),false)
    walk.check()
  })
}
