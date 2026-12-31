import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {collector,has,page} from './screen-language-page.js'

// Screen language tests of the tabs, results and windows.
export function windows(lang){
  const say=(ko,en)=>lang==='ko'?ko:en

  test(`${lang}: 네 탭·모든 대화·결과 카드·작업 상세에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang),walk=collector(lang,view),{el,all}=view
    await walk.tabs()
    el('[data-screen=chat]').click()
    const names=all('#threadList .thread').map(row=>row.dataset.name)
    assert.equal(names.length,18)
    for(const name of names){
      all('#threadList .thread').find(row=>row.dataset.name===name).click();await delay(3)
      walk.scan('conversation '+name)
      const details=el('#messages .openDetails')
      if(!details)continue
      details.click();await delay(12)
      for(const box of all('details'))box.open=true
      await delay(3)
      walk.scan('task details '+name)
      if(name===names[0]){
        const review=all('#jobs button').find(button=>button.textContent===say('작업 폴더 화면 검토','Check workspace screen'))
        assert.ok(review)
        review.click()
        for(const button of [...all('dialog.station')].flatMap(box=>[...box.querySelectorAll('button')]).slice(1)){button.click();await delay(5);walk.scan('screen review')}
        for(const box of all('dialog.station'))box.close()
      }
      el('#goBack').click()
    }
    has(walk.shown,...say(
      ['확인할 차례예요','고칠 곳','실행 중','작업 상세','이 PC 기록','직접 사용','현재 프로젝트','작업 방식','휴대폰 연결 · 알림'],
      ['Your turn to check','To fix','Running','Task details','Records on this PC','Direct use','Current project','How AI works','Phone access & alerts']))
    walk.check()
  })

  test(`${lang}: 첫 실행 화면에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang,{jobs:[],projectSummary:[]}),walk=collector(lang,view)
    await walk.tabs()
    walk.check()
  })

  test(`${lang}: 프로젝트·설정에서 여는 창과 확인 질문에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang),walk=collector(lang,view)
    await walk.open('tools')
    await walk.buttons('#toolsPage #projects button, #projectManager button, #projectAdvancedBody button')
    await walk.open('prefs')
    await walk.buttons('#prefsPage button')
    await walk.open('chat')
    await walk.buttons('#threadManage, #modeChips button')
    assert.ok(view.asked.length>=3)
    has(walk.shown,...say(['새 프로젝트','저장 공간 정리','개발 환경','대화 관리','Anthias 시작하기 · '],['New project','Clean up storage','Development environment','Manage chats','Get started · ']))
    walk.check()
  })

  test(`${lang}: 작업 관리와 배포 도구에서 여는 창과 확인 질문에 다른 언어가 섞이지 않는다`,async t=>{
    const view=await page(t,lang),walk=collector(lang,view),{el,all}=view
    await walk.open('tools')
    // Every button inside a window is pressed once, and so are the buttons of the windows it opens.
    const count=all('#workspaceHub button, #delivery button').length
    assert.ok(count>=8)
    for(let i=0;i<count;i++){
      const before=all('dialog').length
      all('#workspaceHub button, #delivery button')[i].click();await delay(8)
      for(const box of all('details'))box.open=true
      walk.scan('project tools '+i)
      const pressed=new Set()
      for(const box of all('dialog.station input[type=checkbox]'))box.click()
      for(let round=0;round<3;round++)for(const box of all('dialog.station')){
        for(const button of [...box.querySelectorAll('button')]){
          if(pressed.has(button)||button.closest('.manage-row')?.querySelector('h2'))continue
          pressed.add(button);button.click();await delay(4)
          walk.scan('project tools '+i+' button')
        }
      }
      for(const box of all('dialog.station'))box.close()
      el('[data-screen=tools]').click();await delay(8)
    }
    for(const button of all('#devTools button')){button.click();await delay(4);walk.scan('developer tools')}
    has(view.asked,...say(['선택한 작업을 최대 1시간','목록에서 삭제할까요?','신뢰할 수 있는 프로젝트 코드(npm run dev)를 실행합니다'],['Run the selected tasks for up to 1 hour','Delete this from the list?','Caution: this runs project code']))
    has(walk.shown,...say(['작업 보드','실패 단계 조회','실시간 조작','작업 접수'],['Task board','Show failed steps','Live control','Request received']))
    walk.check()
  })
}
