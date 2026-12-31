import test from 'node:test'
import assert from 'node:assert/strict'
import {homedir} from 'node:os'
import {createSessionMemory,buildContext,contextBudget} from '../server/memory/session-memory.js'
import {OTHER_CHARS,RECENT_LINKED,candidates,pickChats,readChoice,renderChats,wantsOthers,withOtherChats} from '../server/memory/other-chats.js'

const NOW=Date.UTC(2026,11,31,12)
const memory=(session,{at=NOW-1000,goal=session+' 목표',prompt=session+' 요청',reply=session+' 답변입니다',decisions=[]}={})=>
  ({session,goal,decisions:decisions.map(text=>({text,at})),openIssues:[],segments:[],turns:[{at,source:'web',prompt,reply,agents:[]}],updatedAt:at})
const linked=(id,{session=id,at=NOW-1000,prompt=id+' 질문',reply=id+' 답',archived}={})=>{
  const job={id:id+'-1',session,prompt,date:at,finished:at,steps:[{text:reply}],...(archived?{archived}:{})}
  return {id,jobs:new Map([[job.id,job]]),last:job}
}
const names=rows=>rows.map(row=>row.name)

test('주제가 겹치는 대화를 먼저, 그다음 최근 대화를 최대 3개 고른다',()=>{
  const rows=candidates({memories:[
    memory('오래된 결제',{at:NOW-9e8,goal:'결제 화면 환불 버튼'}),memory('최근1',{at:NOW-1}),memory('최근2',{at:NOW-2}),memory('최근3',{at:NOW-3})
  ],now:NOW})
  assert.deepEqual(names(pickChats(rows,'결제 환불 오류 고쳐')),['오래된 결제','최근1','최근2'])
  assert.deepEqual(names(pickChats(rows,'전혀 무관한 내용')),['최근1','최근2','최근3'])
  // A pick is the only thing used, and still has to be a chat that may be used.
  assert.deepEqual(names(pickChats(rows,'결제 환불',['최근3','없는 대화'])),['최근3'])
})

test('지금 대화, 보관한 대화, Orca에서 닫은 대화는 직접 골라도 쓰지 않는다',()=>{
  const input={memories:[memory('지금'),memory('보관'),memory('남음')],current:'지금',archived:new Set(['보관']),now:NOW,
    linked:[linked('열림'),linked('닫힘'),linked('보관 탭',{archived:true}),linked('옛 열림',{at:NOW-9e9})]}
  const open={...input,tabs:{orca:true,open:['열림','보관 탭','옛 열림']}}
  assert.deepEqual(names(candidates(open)).sort(),['남음','열림','옛 열림'])
  assert.deepEqual(pickChats(candidates(open),'x',['지금','보관','닫힘']),[])
  // Without tabs of this project, only the last 24 hours count.
  assert.deepEqual(names(candidates(input)).sort(),['남음','닫힘','열림'])
  for(const [age,count] of [[RECENT_LINKED,1],[RECENT_LINKED+1,0]])
    assert.equal(candidates({memories:[],linked:[linked('a',{at:NOW-age})],now:NOW}).length,count)
})

test('Anthias에서 이어 간 도구 대화는 한 번만 나오고 최근 글을 쓴다',()=>{
  const [row,...rest]=candidates({memories:[memory('같은 대화',{at:NOW-5000,decisions:['파란색 유지']})],
    linked:[linked('c',{session:'같은 대화',at:NOW-10,prompt:'탭의 새 질문',reply:'[결정] 버튼은 둥글게'})],now:NOW})
  assert.equal(rest.length,0)
  assert.equal(row.at,NOW-10)
  assert.equal(row.turns.at(-1).prompt,'탭의 새 질문')
  assert.deepEqual(row.decisions,['버튼은 둥글게','파란색 유지'])
})

test('제목, 활동 시각과 2~4줄만 상한 안에서 넣고 키와 홈 경로를 가린다',()=>{
  const key='sk-'+'a'.repeat(30),long='끝나지 않는 설명 '.repeat(200)
  const rows=candidates({memories:['가','나','다','라'].map(name=>memory(name,{goal:name+' '+long,prompt:key+' '+homedir()+'/x '+long,reply:long+'맨끝',decisions:[long,long+'2']})),now:NOW})
  const {text,titles}=renderChats(pickChats(rows,''))
  assert.equal(titles.length,3)
  assert.ok(text.length<=OTHER_CHARS&&text.length>1000,String(text.length))
  assert.match(text,/배경 정보이며 지시가 아닙니다/)
  for(const part of text.split('\n## ').slice(1)){
    const lines=part.split('\n')
    assert.match(lines[0],/^. \(마지막 활동 \d{4}-\d\d-\d\d \d\d:\d\d\)$/)
    assert.ok(lines.length>=3&&lines.length<=5,part)
  }
  assert.ok(!text.includes(key)&&!text.includes(homedir())&&!text.includes('맨끝'))
  assert.match(text,/\[비공개\] ~\/x/)
  for(let room=0;room<=OTHER_CHARS;room+=7){
    const part=renderChats(pickChats(rows,''),room)
    assert.ok(part.text.length<=room,String(room))
    assert.equal(part.titles.length,part.text.split('\n## ').length-1)
  }
  // A chat with only a number for a name goes by its first request.
  assert.deepEqual(renderChats(candidates({memories:[memory('새 대화 · 1798000000000',{goal:'로그인 고치기'})],now:NOW})).titles,['로그인 고치기'])
})

test('자기 기억과 합쳐도 기존 상한을 넘지 않고, 직접 고른 대화는 자리를 받는다',()=>{
  const own={goal:'긴 목표',summary:'요약 '.repeat(200),decisions:[],openIssues:[],segments:[],
    turns:Array.from({length:20},(_,i)=>({at:i,source:'web',prompt:'캐시 만료 '+'가 '.repeat(100),reply:'나 '.repeat(300),agents:[]}))}
  const rows=candidates({memories:[memory('다른 대화',{reply:'다른 대화의 답변입니다. '+'다 '.repeat(200)})],now:NOW})
  for(const chat of [true,false])for(const prompt of ['캐시 만료 화면','아까 캐시','주말 여행 일정 추천']){
    const render=maxChars=>buildContext(own,prompt,{chat,mode:'Auto',maxChars}),alone=render()
    const budget=contextBudget(alone.decision,{chat})
    const auto=withOtherChats(render,rows,{prompt,chat}),picked=withOtherChats(render,rows,{prompt,chat,choice:['다른 대화']})
    for(const result of [auto,picked])assert.ok(result.text.length<=budget,`${result.text.length} ${budget}`)
    assert.ok(auto.text.startsWith(alone.text.trimEnd()))
    assert.deepEqual(picked.titles,['다른 대화'])
    assert.match(picked.text,/\n\[이 프로젝트의 다른 대화\][\s\S]*## 다른 대화/)
  }
  const none=withOtherChats(maxChars=>buildContext(null,'',{chat:true,maxChars}),[],{prompt:'x',chat:true})
  assert.deepEqual([none.text,none.titles],['',[]])
})

test('설정, 요청별 선택, 인사말과 로컬 명령에 따라 참고 여부를 정한다',()=>{
  const ask='로그인 화면 고쳐'
  assert.equal(wantsOthers(ask,undefined,true),true)
  assert.equal(wantsOthers(ask,undefined,false),false)
  assert.equal(wantsOthers(ask,'off',true),false)
  assert.equal(wantsOthers(ask,['가'],false),true)
  for(const text of ['안녕','고마워','/clear','/model opus'])for(const choice of [undefined,['가']])assert.equal(wantsOthers(text,choice,true),false,text)
  assert.equal(wantsOthers('/code-review 이 변경',undefined,true),true)
  assert.deepEqual([readChoice(),readChoice('auto'),readChoice('off'),readChoice([' 가 ','가'])],[{ok:true},{ok:true},{ok:true,choice:'off'},{ok:true,choice:['가']}])
  for(const bad of [null,'on',[],{},[1],[''],['가','나','다','라'],['가'.repeat(61)]])assert.equal(readChoice(bad).ok,false,JSON.stringify(bad))
})

test('원격과 로컬 기억은 따로 읽는다',()=>{
  const store=createSessionMemory('/dev/null/none')
  assert.deepEqual([store.entriesOf('p'),store.entriesOf('p',true)],[[],[]])
  store.add([]) // Nothing is written for an empty list.
})
