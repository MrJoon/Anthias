import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {evaluateQuality,mergeVerdicts,openPrompt,parseVerdicts,verifyChanges} from '../server/review/verify.js'
import {classify,expectsPatch,hasIndependentReview,publishBlock,readOnlyRequest,requestKind,riskyPrompt} from '../public/planner.js'
import {learn,peerScores} from '../public/routing.js'
import {statusLabel} from '../public/allocation.js'
import {continuation} from '../server/jobs/autonomy.js'
import {over} from '../server/jobs/workflow.js'
import {metrics} from '../server/ai/metrics.js'
import {run} from '../server/jobs/runner.js'
import {prepare,publish,changes,destination} from '../server/projects/workspace.js'

const dev={name:'Codex',role:'개발',status:'완료',text:'x'}
const review=(text,extra={})=>({name:'Claude',role:'검토',status:'완료',text,...extra})
const judge=extra=>{const job={status:'완료',risky:true,validation:{ok:true,checked:1,syntaxOk:true},...extra};job.quality=evaluateQuality(job);return job}
const states=rows=>rows.map(v=>v.status)
const git=(cwd,...args)=>execFileSync('git',['-c','user.name=t','-c','user.email=t@t','-c','core.hooksPath=/dev/null',...args],{cwd,encoding:'utf8'}).trim()
function repo(t){
  const base=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'judge-'))),root=join(base,'root')
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  fs.mkdirSync(root);git(root,'init','-q');git(root,'config','user.name','t');git(root,'config','user.email','t@t')
  fs.writeFileSync(join(root,'app.js'),'export const x = 1\n');git(root,'add','.');git(root,'commit','-qm','init')
  return {base,root}
}

test('an unmet finding is read in every common format and blocks publishing',()=>{
  for(const line of ['[미충족] 로그아웃','1) [미충족] 로그아웃','• [미충족] 로그아웃','### [미충족] 로그아웃','요구사항 1: [미충족] 로그아웃','| 로그아웃 | [미충족] | 근거 |',
    '[ 미충족 ] 로그아웃','로그아웃 — [미충족]','- **[미충족]** 로그아웃','> [미충족] 로그아웃','`[미충족]` 로그아웃','- [ ] [미충족] 로그아웃','[미충족]','[미충족]\n- 로그아웃']){
    const job=judge({steps:[dev,review('[충족] 저장 확인\n'+line)]})
    assert.equal(publishBlock(job)?.code,'unmet_verdict',line)
    assert.equal(statusLabel(job),'보완 필요')
  }
  for(const line of ['이전의 [미충족] 지적은 해결되었습니다','[미충족]\n없음','[충족], [미충족] 중 하나를 고릅니다','```\n[미충족] 예시\n```'])
    assert.deepEqual(states(parseVerdicts('[충족] 확인\n'+line)),['충족'],line)
  const many=judge({steps:[dev,review('[충족] a\n'.repeat(70)+'[미충족] 마지막')]})
  assert.equal(publishBlock(many)?.code,'unmet_verdict')
})
test('a review without a readable verdict confirms nothing',()=>{
  const job=judge({steps:[dev,review('인증 우회 취약점이 있어 배포하면 안 됩니다.')]})
  assert.equal(job.quality.evidence.reviewOk,false)
  assert.equal(publishBlock(job)?.code,'risky_unreviewed')
  assert.equal(statusLabel(job),'검토 필요')
  assert.equal(statusLabel(judge({steps:[dev]})),'검토 필요')
  assert.equal(statusLabel(judge({steps:[dev,review('[충족] 확인')]})),'완료')
  assert.equal(judge({steps:[dev,review('[충족] 확인')]}).quality.evidence.reviewIndependent,true)
})
test('numbers inside a sentence never release an open finding',()=>{
  const open=[{status:'미충족',reason:'헤더 검증'}]
  for(const text of ['[충족] 1.2초 안에 응답','[충족] 1:2 비율 확인','[충족] 요구사항 확인'])assert.deepEqual(states(mergeVerdicts(open,text)),['미충족'],text)
  for(const text of ['[충족] #1 헤더 검사 추가','[충족] 1. 헤더 검사 추가','#1: [충족] 헤더 검사 추가'])assert.deepEqual(states(mergeVerdicts(open,text)),['충족'],text)
})
test('resuming with another request keeps earlier findings until they are answered by number',()=>{
  const steps=[dev,review('[미충족] 로그아웃 누락')],open=[{status:'미충족',reason:'로그아웃 누락'}]
  const resumed=extra=>judge({openVerdicts:open,openFrom:2,steps:[...steps,...extra]})
  for(const extra of [[],[dev],[dev,review('[충족] 버튼 색 변경')],[dev,review('판정 없음')]])assert.equal(publishBlock(resumed(extra))?.code,'unmet_verdict')
  const done=resumed([dev,review('[충족] #1 모든 기기 세션 삭제\n[충족] 버튼 색 변경')])
  assert.deepEqual(states(done.quality.evidence.verdicts),['충족','충족'])
  assert.equal(publishBlock(done),null)
  assert.match(openPrompt(open),/#1 \[미충족\] 로그아웃 누락/)
  assert.equal(openPrompt([]),'')
})
test('an AI whose failed attempt left edits is an author, not an independent reviewer',async t=>{
  const {base,root}=repo(t),job={prompt:'값 수정해 줘',mode:'Auto',steps:[],dir:join(base,'work')}
  prepare(job,root)
  let edit=true
  await run(job,()=>{},['Codex','Gemini'],async name=>{
    if(name==='Codex'){if(edit)fs.writeFileSync(join(job.dir,'app.js'),'export const x = 2\n');return {ok:false,text:'stopped'}}
    return {ok:true,text:'done'}
  },undefined,{retry:true})
  assert.deepEqual(job.steps.map(s=>!!s.touched),[true,false])
  const verdict={name:'Codex',role:'검토',status:'완료'}
  assert.equal(hasIndependentReview({steps:[...job.steps,verdict]}),false)
  assert.equal(hasIndependentReview({steps:[{...job.steps[0],touched:undefined},job.steps[1],verdict]}),true)
})
test('requests are read by intent: risk, read-only and category',()=>{
  for(const p of ['Fix authentication bug','로그인 유지 시간 변경','비밀번호 재설정 추가','권한 검사 추가','OAuth2 연동','로그인 문구와 세션 처리 변경'])assert(riskyPrompt(p),p)
  for(const p of ['로그인 문구 수정','버튼 색상 수정','author 이름 변경','README 오타'])assert(!riskyPrompt(p),p)
  for(const p of ['Add a read-only mode to settings','읽기 전용 배지를 추가해 줘','분석만 하지 말고 README를 수정해 줘','계획을 세워서 구현해 줘','변경 사항을 README에 추가해 줘'])assert(expectsPatch(p)&&!readOnlyRequest(p),p)
  for(const p of ['파일을 수정하지 말고 변경 내역을 검토해 줘','파일을 수정하거나 명령을 실행하지 마. 코드 검토해 줘.','읽기 전용 검토다. 수정 방법을 추가로 제안해 줘','분석만 해 줘','계획을 세워 줘'])assert(readOnlyRequest(p)&&!expectsPatch(p),p)
  assert.deepEqual(['화면 버그 고쳐','화면 테스트 추가','오류 화면 디자인','add unit tests for the UI'].map(classify),['debug','test','ui','test'])
  for(const p of ['로그인은 어떻게 동작해?','이 함수 설명해 줘','안녕','파일을 수정하지 말고 코드 검토해 줘'])assert.equal(requestKind(p),'ask',p)
  for(const p of ['로그인 버튼 고쳐 줘','새 설정 파일 만들어 줘','안 쓰는 import 제거해 줘','테스트 실행해 줘','Can you add a dark mode?','Run npm test'])assert.equal(requestKind(p),'work',p)
  // Casual requests that end in "…봐", and short go-aheads after an answer.
  for(const p of ['테스트 돌려봐','고쳐봐'])assert.equal(requestKind(p),'work',p)
  for(const p of ['ㅇㅇ 진행해','ㄱㄱ'])assert.equal(requestKind(p,'chat'),'work',p)
  assert.equal(requestKind('ㅇㅇ','chat'),'unsure')
  assert.equal(requestKind('이거 한번 봐 줘'),'ask')
  for(const p of ['로그인 화면','그렇게 해 줘'])assert.equal(requestKind(p),'unsure',p)
  for(const p of ['그렇게 고쳐 줘','그렇게 해 줘','do it','go ahead'])assert.equal(requestKind(p,'chat'),'work',p)
  assert.equal(requestKind('좋아','chat'),'unsure')
  assert.equal(requestKind('왜 그런 거야?','chat'),'ask')
  for(const p of ['계속해 줘','버튼이 아직 안 눌려'])assert.equal(requestKind(p,'work'),'work',p)
})
test('learning counts failures, review fixes and new requests for what they are',()=>{
  const rework=(role,extra={})=>learn([{category:'ui',status:'완료',validation:{ok:true},steps:[dev,{...dev,role}],...extra}]).ui.Codex.reworkRate
  assert(rework('수정')>0)
  assert(rework('개발')>0)
  assert.equal(rework('개발',{resumes:[1]}),0)
  assert.equal(learn([{synced:true,category:'debug',validation:{ok:false},steps:[dev]}]).debug.Codex.pass,0)
  assert.deepEqual(peerScores('[평가] Gemini: 5/10\n[평가] Claude: 4/5',['Claude','Gemini'],'Codex').scores,{Claude:4})
  const first=extra=>metrics([{date:Date.now(),status:'완료',validation:{ok:true},steps:[dev],...extra}]).periods[0].firstPass
  assert.equal(first({}),1)
  for(const extra of [{validation:{ok:true,unverified:true}},{quality:{evidence:{verdicts:[{status:'미충족'}]}}},{steps:[dev,{...dev,role:'수정'}]}])assert.equal(first(extra),0)
})
test('one lane cannot finish the whole goal and an interrupted call does not spend the budget',()=>{
  const goal={rounds:3,round:1,validation:{ok:true}}
  assert(continuation({...goal,steps:[{...dev,lane:2,text:'[목표 완료]'}]}))
  assert.equal(continuation({...goal,steps:[{...dev,text:'[목표 완료]'}]}),undefined)
  assert.equal(over({tokens:50000,steps:[{...dev,status:'중단'}]}),false)
  assert.equal(over({tokens:100,steps:[{...dev,status:'중단',usage:{input:90,output:20}}]}),true)
})
test('changes outside the syntax check are reported as unverified',async t=>{
  const {root}=repo(t),base=git(root,'rev-parse','HEAD')
  fs.writeFileSync(join(root,'app.js'),'export const x = 2\n');fs.writeFileSync(join(root,'style.css'),'a{}')
  assert.equal((await verifyChanges(root,base)).unverified,undefined)
  fs.writeFileSync(join(root,'tool.py'),'def (')
  const mixed=await verifyChanges(root,base)
  assert(mixed.ok&&mixed.unverified&&/코드 파일 1개/.test(mixed.summary))
  fs.rmSync(join(root,'tool.py'))
  for(let i=0;i<101;i++)fs.writeFileSync(join(root,'f'+i+'.json'),'{}')
  assert.equal((await verifyChanges(root,base)).unverified,true)
})
test('a failed commit takes the change back out so the task can be published again',{skip:process.platform==='win32'},t=>{
  const {base,root}=repo(t),bare=join(base,'remote.git'),job={dir:join(base,'work'),status:'완료',validation:{ok:true}}
  git(base,'init','-q','--bare',bare);git(root,'remote','add','origin',bare);git(root,'push','-q','-u','origin','HEAD')
  prepare(job,root)
  fs.writeFileSync(join(job.dir,'app.js'),'export const x = 2\n')
  const request={hash:changes(job).hash,target:destination(root),message:'t'},lock=join(root,'.git','refs','heads',destination(root).branch+'.lock')
  fs.writeFileSync(lock,'')
  assert.throws(()=>publish(job,root,request))
  assert.equal(job.applied,undefined)
  assert.equal(git(root,'status','--porcelain'),'')
  fs.rmSync(lock)
  publish(job,root,request)
  assert(job.pushed)
})
