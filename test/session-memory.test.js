import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {buildContext,createSessionMemory,decideContext} from '../server/memory/session-memory.js'

function fixture(t){
  const dir=fs.mkdtempSync(path.join(process.cwd(),'.session-memory-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=path.join(dir,'memory.json')
  return {file,mem:createSessionMemory(file)}
}

const scope={projectId:'p',session:'s'}

test('목표·최근 3턴·열린 쟁점과의 겹침으로 판정하고, 첫 턴과 단서가 부족한 요청은 일반으로 둔다',()=>{
  const entry={
    goal:'실시간 영상',
    turns:['과일 장보기','서버 관리','음악 검색','자동 저장'].map(prompt=>({prompt,reply:'응답 처리'})),
    openIssues:[{text:'예약 취소'}]
  }
  assert.equal(decideContext({...entry,turns:[]},'계속 실시간 영상'),'normal')
  for(const prompt of ['','고쳐줘','로그인','서버 비용'])assert.equal(decideContext(entry,prompt),'normal',prompt)
  for(const prompt of ['과일 장보기','주말 여행'])assert.equal(decideContext(entry,prompt),'new-topic',prompt)
  for(const prompt of ['실시간 영상','서버 관리','예약 취소','응답 처리','예약 자동 영상']){
    assert.equal(decideContext(entry,prompt),'continue',prompt)
  }
})

test('참조 표현은 짧거나 무관한 요청에서도 우선하며 영어는 단어 경계를 구분한다',()=>{
  const entry={turns:[{prompt:'서버 관리',reply:'완료'}]}
  for(const ref of ['아까','그거','이어서','계속','위에','방금','THAT','Previous']){
    assert.equal(decideContext(entry,ref),'continue',ref)
    assert.equal(decideContext(entry,ref+' 바다 여행'),'continue',ref)
  }
  assert.equal(decideContext(entry,'previously thatched roof'),'new-topic')
})

test('주제어 없이 이어 묻는 말은 이어가기로 판정하고 진행 중인 주제 구간을 닫지 않는다',t=>{
  const {mem}=fixture(t)
  mem.recordTurn({...scope,prompt:'캐시 만료 방식을 비교해 줘',reply:'TTL 권장'})
  for(const prompt of ['그래서 어떻게 됐어?','다시 설명해 줘','왜?','what next']){
    assert.equal(mem.buildContext('p','s',prompt).decision,'continue',prompt)
    assert.deepEqual(mem.recordTurn({...scope,prompt,reply:'네'}).segments,[],prompt)
  }
})

test('질문과 기록 양쪽에서 긴 조사부터 한 번만 떼고 두 글자 어간을 보존한다',()=>{
  const compare=(record,request)=>decideContext({turns:[{prompt:record+' 확인',reply:''}]},request+' 확인')
  for(const suffix of '을 를 이 가 은 는 에 의 로 으로 에서 와 과 도 만 까지 부터 에게 한테 처럼'.split(' ')){
    assert.equal(compare('한도가','한도'+suffix+'.'),'continue',suffix)
    assert.equal(compare('한도'+suffix,'한도'),'continue',suffix)
  }
  assert.equal(compare('한도가','한도를'),'continue')
  assert.equal(compare('한도','한도에서만'),'normal')
  assert.equal(compare('집으로','집으'),'normal')
})

test('조사만 다른 관련 예전 턴을 일반 2개, 이어가기 4개까지 최신 3턴 앞에 넣는다',t=>{
  const {mem}=fixture(t)
  for(let i=1;i<=9;i++)mem.recordTurn({...scope,prompt:'한도가 변경 '+i,reply:'결과'+i})
  for(const [prompt,decision,start] of [['한도를 조회','normal',5],['한도를 변경','continue',3]]){
    const result=mem.buildContext('p','s',prompt,{chat:true})
    const text=mem.renderContext('p','s',prompt,{chat:true})
    assert.deepEqual(result,{text,decision,chars:text.length})
    assert.deepEqual([...text.matchAll(/Q: 한도가 변경 (\d)/g)].map(m=>Number(m[1])),
      Array.from({length:10-start},(_,i)=>start+i))
  }
})

test('대화·토론과 개발의 판정별 예산을 지키며 명시한 상한도 넘지 않는다',t=>{
  const {mem}=fixture(t)
  for(let i=0;i<9;i++)mem.recordTurn({...scope,prompt:'캐시 만료 '+ '가'.repeat(160),reply:'결과'.repeat(160)})
  const entry=mem.get('p','s')
  for(const [options,normal,expanded] of [[{chat:true},2200,3500],[{mode:'Discuss'},2200,3500],[{chat:false},1400,2200]]){
    for(const [prompt,decision,budget] of [['캐시 용량','normal',normal],['캐시 만료','continue',expanded]]){
      const result=buildContext(entry,prompt,options)
      assert.equal(result.decision,decision)
      assert.ok(result.chars<=budget&&result.chars>budget-420,`${decision} ${result.chars}/${budget}`)
      assert.deepEqual(mem.buildContext('p','s',prompt,options),result)
      assert.equal(result.text.length,result.chars)
      assert.ok(buildContext(entry,prompt,{...options,maxChars:500}).chars<=500)
    }
  }
  assert.ok(mem.renderContext('p','s','계속',{maxChars:1400}).length<=1400)
  assert.equal(mem.renderContext('p','s','',{maxChars:2400}),mem.buildContext('p','s','',{maxChars:2400}).text)
})

test('주제 전환은 목표와 표시만 남기고 기록 시에만 구간을 닫으며 재시작 뒤 관련 구간만 복원한다',t=>{
  const {mem,file}=fixture(t)
  mem.recordTurn({...scope,goal:'제품 개선',prompt:'한도가 부족',reply:'주간 초기화\n[쟁점] 미해결사항\n[결정] 결정사항'})
  mem.update({...scope,summary:'고정 메모'})
  const next='바다 여행'
  const result=mem.buildContext('p','s',next)
  assert.equal(result.decision,'new-topic')
  assert.equal(result.text,'[주제 전환]\n목표: 제품 개선')
  assert.deepEqual(mem.get('p','s').segments,[])
  const e=mem.recordTurn({...scope,prompt:next,reply:'제주 숙소'})
  assert.equal(e.segments.length,1)
  assert.equal(e.segments[0].endTurn,1)
  assert.match(e.segments[0].summary,/주간 초기화/)
  assert.doesNotMatch(e.segments[0].summary,/제주/)
  for(let i=0;i<3;i++)mem.recordTurn({...scope,prompt:'화면 색상',reply:'초록색'})
  const reloaded=createSessionMemory(file)
  const segments=reloaded.get('p','s').segments
  assert.equal(segments.length,2)
  assert.match(segments[1].summary,/제주/)
  assert.doesNotMatch(segments[1].summary,/초기화|초록색/)
  const back=reloaded.buildContext('p','s','한도를 조회')
  assert.equal(back.decision,'new-topic')
  assert.match(back.text,/관련된 이전 주제 요약.*\n.*주간 초기화/)
  assert.doesNotMatch(back.text,/제주|초록색|고정 메모|진행 요약|최근·관련 대화/)
  assert.match(reloaded.renderContext('p','s','아까 한도를 조회'),/관련된 이전 주제 요약\n.*주간 초기화/)
  assert.deepEqual(reloaded.buildContext('p','s','한도를 조회',{remote:true}),{text:'',decision:'normal',chars:0})
})

test('참조 표현만 같아도 무관한 구간을 꺼내지 않고, 같은 점수면 최근 구간을 선택한다',t=>{
  const {mem}=fixture(t)
  for(const [prompt,reply] of [
    ['서버 캐시','만료 시간'],['계속 캐시','원본'],
    ['화면 색상','캐시 조정'],['정산 내역','총액']
  ])mem.recordTurn({...scope,prompt,reply})
  const result=mem.buildContext('p','s','계속')
  assert.equal(result.decision,'continue')
  assert.doesNotMatch(result.text,/관련된 이전 주제 요약/)
  assert.match(mem.renderContext('p','s','캐시'),/관련된 이전 주제 요약\n화면 색상 → 캐시 조정/)
})

test('최근 턴이 밀려나도 구간 수와 길이가 제한되고 오래된 구간은 순서대로 빠진다',t=>{
  const {mem,file}=fixture(t)
  for(let i=0;i<11;i++){
    for(let j=0;j<5;j++)mem.recordTurn({...scope,prompt:`topic${i} item${i}`,reply:String(i).repeat(700)})
  }
  const {segments}=createSessionMemory(file).get('p','s')
  assert.deepEqual(segments.map(s=>s.endTurn),[15,20,25,30,35,40,45,50])
  assert.ok(segments.every(s=>s.summary.length<=600))
  assert.match(segments[0].summary,/topic2/)
  assert.doesNotMatch(segments[0].summary,/topic1 |topic3/)
})

test('구간 필드 없는 저장 파일은 조회만으로 바뀌지 않으며 다음 전환부터 보관한다',t=>{
  const {file}=fixture(t)
  const raw=JSON.stringify({version:1,entries:[{...scope,goal:'개발',summary:'이전 메모',turns:[{prompt:'로그인 오류',reply:'쿠키 삭제'}]}]},null,2)
  fs.writeFileSync(file,raw)
  const mem=createSessionMemory(file)
  assert.deepEqual(mem.get('p','s').segments,[])
  assert.match(mem.renderContext('p','s',''),/이전 메모/)
  assert.equal(mem.buildContext('p','s','메뉴 디자인').decision,'new-topic')
  assert.equal(fs.readFileSync(file,'utf8'),raw)
  mem.recordTurn({...scope,prompt:'메뉴 디자인',reply:'도안'})
  assert.match(createSessionMemory(file).get('p','s').segments[0].summary,/쿠키 삭제/)
})

const AGREED='합의: 포트폴리오를 먼저 정리한다.\n합의: 지원 회사는 다섯 곳으로 좁힌다.'

test('토의 바로 다음 요청은 낱말이 겹치지 않아도 합의를 이어받고, 다음 토의와 그 뒤 대화는 기존 규칙으로 판정한다',t=>{
  const {mem}=fixture(t),next='이력서 문구를 다듬어 줘'
  mem.recordTurn({...scope,prompt:'취업',reply:AGREED,agents:['Codex','Grok'],mode:'Talk'})
  for(const options of [{chat:true,mode:'Codex'},{chat:false,mode:'Auto'}]){
    const {text,decision}=mem.buildContext('p','s',next,options)
    assert.equal(decision,'normal')
    assert.match(text,/포트폴리오를 먼저 정리한다/)
    assert.match(text,/지원 회사는 다섯 곳으로 좁힌다/)
  }
  assert.equal(mem.buildContext('p','s',next,{chat:true,mode:'Talk'}).decision,'new-topic')
  for(const prompt of ['방금 결론을 다시 따져 보자','포트폴리오 순서를 정하자'])
    assert.match(mem.buildContext('p','s',prompt,{chat:true,mode:'Talk'}).text,/지원 회사는 다섯 곳으로 좁힌다/,prompt)
  // Another session, project or remote scope gets nothing.
  for(const [project,session,remote] of [['p','다른 대화',false],['다른 프로젝트','s',false],['p','s',true]])
    assert.equal(mem.buildContext(project,session,next,{chat:true,mode:'Codex',remote}).text,'')
  // Recording judges the same way, so the topic stays open. Once a chat turn follows, a new topic is one again.
  assert.deepEqual(mem.recordTurn({...scope,prompt:next,reply:'네',mode:'Codex'}).segments,[])
  assert.equal(mem.buildContext('p','s','주말 여행',{chat:true,mode:'Codex'}).decision,'new-topic')
})

test('첨부는 이름만 대화 차례에 남아 재시작 뒤에도 보이고 목표와 주제 판정에는 쓰이지 않는다',t=>{
  const {mem,file}=fixture(t)
  mem.recordTurn({...scope,prompt:'취업',reply:AGREED,mode:'Talk',attachments:['이력서 초안.txt',{name:'본문'},'','가'.repeat(200)+'.txt']})
  const plain=mem.recordTurn({...scope,prompt:'취업 준비',reply:'네',mode:'Codex'})
  assert.equal(plain.goal,'취업')
  assert.equal('attachments' in plain.turns[1],false)
  const reloaded=createSessionMemory(file),[turn]=reloaded.get('p','s').turns
  assert.equal(turn.prompt,'취업')
  assert.equal(turn.attachments.length,2)
  assert.equal(turn.attachments[0],'이력서 초안.txt')
  assert.equal(turn.attachments[1].length,80)
  assert.match(reloaded.renderContext('p','s','취업',{chat:true}),/Q: 취업 \(첨부: 이력서 초안\.txt, 가+…\) → A: 합의: 포트폴리오/)
  assert.equal(reloaded.buildContext('p','s','초안 검토',{chat:true}).decision,'new-topic')
})
