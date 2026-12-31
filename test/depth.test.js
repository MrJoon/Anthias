import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {JSDOM} from 'jsdom'
import {
  DEPTH_PRESETS,
  applyDepthPreset,
  depthAfterAdvanced,
  depthBehavior,
  depthLabel,
  maxFixPasses,
  resolveDepth,
  resolveJobEffort
} from '../public/depth.js'
import {plan,models,needsReview,workLevel,workProfile,autoReview} from '../public/planner.js'
import {runDiscussion} from '../server/talk/discuss.js'
import {backup} from '../server/projects/management.js'
import {freePort} from './free-port.js'

test('놓치기 쉬운 영역은 어려움, 영어는 단어 일부로 일치하지 않는다',()=>{
  for(const term of [
    '금액','반올림','money','currency','rounding','amount',
    '경로 정규화','경로 탈출','path normalization','normalize paths','directory traversal','path escape',
    '쿼리 파싱','CSV 파싱','query string','parse csv','인코딩','encoding','UTF-8',
    '날짜','시간대','date','time zone','timezone','동시성','재진입','concurrency','re-entrancy','reentrant',
    '이벤트 리스너 해제','remove event listeners','event listener cleanup','removeEventListener'
  ])assert.equal(workLevel({prompt:term+' 문구 수정'}),'hard',term)
  for(const term of ['update','validate','candidate','surrounding','paramount','jQuery','myCSVFile',
    'transcoding','author','capacity','dateless','path label','event listener label']){
    assert.equal(workLevel({prompt:'Fix typo in '+term}),'simple',term)
  }
})

test('개발 대상 파일만 중복 없이 세고 두 파일부터 최소 보통으로 배정한다',()=>{
  for(const prompt of [
    'src/a.js와 ./src/a.js 문구 수정',
    'src\\a.js와 src/a.js, tests\\a.js 문구 수정',
    'src/a.js와 a.test.js, a.spec.tsx, tests/b.js, __tests__/c.js 문구 수정',
    'a.py와 test_a.py, a_test.py 문구 수정',
    'a.js와 b.js 요약해 줘'
  ])assert.deepEqual(workProfile({prompt}),{level:'simple',multiFile:false},prompt)
  const prompt='src/a.js와 lib/a.js 문구 수정'
  assert.deepEqual(workProfile({prompt}),{level:'normal',multiFile:true})
  assert.equal(workProfile({prompt:'목록.js와 상세.js 문구 수정'}).multiFile,true)
  assert.deepEqual(workProfile({prompt:'금액 '+prompt}),{level:'hard',multiFile:true})
  assert.equal(workProfile({prompt,chat:true}).multiFile,false)
  assert.equal(workProfile({prompt,mode:'Discuss'}).multiFile,false)
})

test('난이도와 작업 강도에 따른 최초 모델과 추론 강도는 프리셋 저장값에 고정되지 않는다',()=>{
  const prompts=['오타 수정','기능 구현','금액 계산']
  // Thorough raises the model tier only; effort follows difficulty so easy work stays light.
  const effortTiers={lean:[0,0,1],standard:[0,1,2],thorough:[0,1,2]}
  for(const [depth,tiers] of Object.entries({lean:[0,0,1],standard:[0,1,2],thorough:[2,2,2]})){
    const settings=applyDepthPreset({},depth)
    for(const [i,tier] of tiers.entries()){
      const job={prompt:prompts[i],depth,strategy:settings.routing.strategy,effort:'auto'}
      job.effort=resolveJobEffort(job,settings)
      const effort=['low','medium','high'][effortTiers[depth][i]]
      for(const name of ['Codex','Gemini']){
        const pick={model:models[name][tier],effort}
        assert.deepEqual(plan(job,name),pick,depth+' '+job.prompt)
        assert.deepEqual(plan(job,name,true),pick)
      }
      assert.deepEqual(plan(job,'Claude'),{model:undefined,effort})
      assert.deepEqual(plan(job,'Grok'),{effort:'CLI 기본값'})
    }
  }
})

test('절약 보정 후 해당 모델의 실패 이력과 재시도를 합산하고 명시한 설정을 우선한다',()=>{
  const stats={general:{Codex:{models:{'gpt-6.1-terra':{n:2,pass:0}}}}}
  const job={prompt:'기능 구현',depth:'lean',stats}
  assert.deepEqual(plan(job,'Codex'),{model:'gpt-6.2-sol',effort:'medium'})
  assert.deepEqual(plan({...job,retry:true},'Codex'),{model:'gpt-6.3-astra',effort:'high'})
  assert.deepEqual(plan({...job,retries:4},'Codex'),{model:'gpt-6.3-astra',effort:'xhigh'})
  const pinned={...job,depth:'thorough',effort:'low',model:'gpt-6.1-terra',failures:2}
  assert.equal(resolveJobEffort(pinned,applyDepthPreset({},'thorough')),'low')
  assert.deepEqual(plan(pinned,'Codex'),{model:'gpt-6.1-terra',effort:'low'})
  assert.deepEqual(plan({...job,effort:'xhigh',model:'gpt-6.3-astra'},'Codex'),{model:'gpt-6.3-astra',effort:'xhigh'})
  assert.equal(plan({...pinned,effort:'auto'},'Codex').effort,'xhigh')
  assert.equal(plan(pinned,'Claude').effort,'low')
  assert.deepEqual(plan(pinned,'Grok'),{effort:'CLI 기본값'})
})

test('표준은 위험 작업 외에 어려운 다중 파일 작업만 자동 검토한다',()=>{
  const multi='a.js와 b.js 금액 반올림 수정'
  for(const [prompt,expected] of [
    ['인증 로직 수정',[true,true,true]],
    [multi,[false,true,true]],
    ['a.js와 a.test.js 금액 수정',[false,false,true]],
    ['a.js와 b.js 문구 수정',[false,false,true]]
  ]){
    assert.deepEqual(['lean','standard','thorough'].map(depth=>needsReview({prompt,depth,mode:'Auto'})),expected)
  }
  assert.equal(needsReview({prompt:multi,mode:'Auto'}),true)
  assert.equal(needsReview({prompt:multi,depth:'standard',mode:'Auto',crossReview:false}),false)
  assert.equal(needsReview({prompt:multi,depth:'thorough',mode:'Codex'}),false)
  assert.equal(needsReview({prompt:'목록 구조 설명해 줘',depth:'thorough',mode:'Auto'}),false)
  assert.equal(needsReview({prompt:multi,depth:'lean',mode:'Review'}),true)
})

test('작업 강도 3단계 프리셋 표와 표준 기본 동작 일치 확인',()=>{
  assert.deepEqual(DEPTH_PRESETS.lean,{crossReview:false,effort:'low',strategy:'economy',fixPasses:'risky',discussMax:2,talkRounds:3})
  assert.deepEqual(DEPTH_PRESETS.standard,{crossReview:false,effort:'auto',strategy:'balanced',fixPasses:1,discussMax:4,talkRounds:5})
  assert.deepEqual(DEPTH_PRESETS.thorough,{crossReview:true,effort:'high',strategy:'quality',fixPasses:2,discussMax:4,talkRounds:5})

  assert.equal(maxFixPasses('lean',false),0)
  assert.equal(maxFixPasses('lean',true),1)
  assert.equal(maxFixPasses('standard',false),1)
  assert.equal(maxFixPasses('standard',true),1)
  assert.equal(maxFixPasses('thorough',false),2)
  assert.equal(maxFixPasses('thorough',true),2)
  assert.equal(maxFixPasses('custom',false),1)

  assert.equal(depthBehavior('lean').discussMax,2)
  assert.equal(depthBehavior('standard').discussMax,4)
  assert.equal(depthBehavior('thorough').discussMax,4)
  assert.equal(depthBehavior('custom').discussMax,4)
  // Rounds of a Talk are separate from the number of AIs in a Discuss.
  assert.deepEqual(['lean','standard','thorough','custom'].map(d=>depthBehavior(d).talkRounds),[3,5,5,5])

  // depth가 없는 이전 호출과 사용자 정의 설정은 저장된 강도와 전략을 계속 따른다.
  const normalPrompt='기능 구현해 줘'
  const leanEffort=resolveJobEffort({effort:'auto',strategy:'economy'},{effort:'low'})
  const standardEffort=resolveJobEffort({effort:'auto',strategy:'balanced'},{effort:'auto'})
  const thoroughEffort=resolveJobEffort({effort:'auto',strategy:'quality'},{effort:'high'})
  assert.equal(leanEffort,'low')
  assert.equal(standardEffort,'auto')
  assert.equal(thoroughEffort,'high')
  assert.equal(plan({prompt:normalPrompt,effort:leanEffort},'Codex').effort,'low')
  assert.equal(plan({prompt:normalPrompt,effort:standardEffort},'Codex').effort,plan({prompt:normalPrompt},'Codex').effort)
  assert.equal(plan({prompt:normalPrompt,effort:thoroughEffort},'Codex').effort,'high')
  assert.equal(resolveJobEffort({effort:'xhigh',strategy:'economy'},{effort:'low'}),'xhigh')
  assert.equal(resolveJobEffort({effort:'auto',strategy:'quota'},{effort:'low'}),'low')
  assert.equal(resolveJobEffort({effort:'auto',strategy:'custom'},{effort:'high'}),'high')
  assert.equal(resolveJobEffort({effort:'auto',strategy:'economy',manual:false},{effort:'auto'}),'low')
  assert.equal(resolveJobEffort({effort:'auto',strategy:'quality',manual:false},{effort:'auto'}),'high')

  assert.equal(depthLabel('lean',false),'빠르게')
  assert.equal(depthLabel('lean',true),'Fast')
  assert.equal(depthLabel('standard',false),'보통')
  assert.equal(depthLabel('standard',true),'Medium')
  assert.equal(depthLabel('thorough',false),'꼼꼼하게')
  assert.equal(depthLabel('thorough',true),'Careful')
  assert.equal(depthLabel('custom',false),'사용자 정의')
  assert.equal(depthLabel('custom',true),'Custom')
})

test('기존 설정 이전, 잔여 한도/사용자 정의 전략 보존, 고급 변경 시 사용자 정의 전환',()=>{
  // 기존 preferences.json (depth, effort 없음)
  assert.equal(resolveDepth({routing:{auto:true,fallback:true,crossReview:false,strategy:'balanced'}}),'standard')
  assert.equal(resolveDepth({routing:{crossReview:true,strategy:'balanced'}}),'custom')
  assert.equal(resolveDepth({routing:{crossReview:false,strategy:'economy'}}),'custom')
  assert.equal(resolveDepth({routing:{crossReview:false,strategy:'quality'}}),'custom')
  assert.equal(resolveDepth({routing:{crossReview:false,strategy:'quota'}}),'custom')
  assert.equal(resolveDepth({routing:{crossReview:false,strategy:'custom'}}),'custom')

  // 잔여 한도(quota)·사용자 정의(custom) 전략은 프리셋 선택 시 덮어쓰지 않는다.
  for(const kept of ['quota','custom']){
    const base={routing:{auto:true,fallback:true,crossReview:false,strategy:kept},effort:'auto'}
    for(const preset of ['lean','standard','thorough']){
      const next=applyDepthPreset(base,preset)
      assert.equal(next.depth,preset)
      assert.equal(next.routing.strategy,kept)
      assert.equal(next.routing.crossReview,DEPTH_PRESETS[preset].crossReview)
      assert.equal(next.effort,DEPTH_PRESETS[preset].effort)
      assert.equal(resolveDepth(next),preset)
    }
  }

  // 일반 전략은 프리셋 전략으로 바뀐다.
  const std={routing:{auto:true,fallback:true,crossReview:false,strategy:'balanced'},effort:'auto',depth:'standard'}
  const lean=applyDepthPreset(std,'lean')
  assert.equal(lean.routing.strategy,'economy')
  assert.equal(lean.effort,'low')
  const thorough=applyDepthPreset(lean,'thorough')
  assert.equal(thorough.routing.strategy,'quality')
  assert.equal(thorough.routing.crossReview,true)
  assert.equal(thorough.effort,'high')

  // 고급 값을 프리셋과 다르게 바꾸면 사용자 정의가 된다.
  assert.equal(depthAfterAdvanced(std,{...std.routing,crossReview:true},'auto'),'custom')
  assert.equal(depthAfterAdvanced(std,{...std.routing,strategy:'quota'},'auto'),'custom')
  assert.equal(depthAfterAdvanced(std,std.routing,'medium'),'custom')
  assert.equal(depthAfterAdvanced(thorough,{...thorough.routing,crossReview:false},'high'),'custom')
  // 이미 보존된 quota 전략을 유지한 채 무관한 필드(excluded)만 바꾸면 프리셋이 유지된다.
  const leanQuota=applyDepthPreset({routing:{auto:true,fallback:true,crossReview:false,strategy:'quota'}},'lean')
  assert.equal(depthAfterAdvanced(leanQuota,{...leanQuota.routing,excluded:['Grok']},'low'),'lean')
  assert.equal(depthAfterAdvanced(leanQuota,{...leanQuota.routing,strategy:'custom'},'low'),'custom')
  // 표준 기본값으로 되돌리면 다시 standard가 된다.
  assert.equal(depthAfterAdvanced({routing:{crossReview:true,strategy:'balanced'},effort:'auto',depth:'custom'},{crossReview:false,strategy:'balanced'},'auto'),'standard')

  // 백업 하위 호환: 기존 설정도 통과하고 depth/effort도 보존·검증한다.
  const baseBackup={enabled:{Codex:true},reserve:{Codex:0},recoveryFloor:{},preferred:{}}
  assert.equal(backup(baseBackup).depth,undefined)
  assert.equal(backup({...baseBackup,depth:'lean',effort:'low'}).depth,'lean')
  assert.throws(()=>backup({...baseBackup,depth:'invalid'}))
  assert.throws(()=>backup({...baseBackup,effort:'extreme'}))
})

test('Discuss 참여 인원은 절약 최대 2, 표준·꼼꼼 최대 4를 따른다',async()=>{
  const pool=['Codex','Claude','Gemini','Grok']
  for(const [depth,expected] of [['lean',2],['standard',4],['thorough',4],[undefined,4]]){
    const job={prompt:'구조 논의',mode:'Discuss',steps:[]}
    const round1=[]
    const status=await runDiscussion(job,()=>{},pool,async(name,prompt)=>{
      if(prompt.includes('토론의 1라운드입니다'))round1.push(name)
      return {ok:true,text:'## 합의된 결론\n[결정] 완료'}
    },null,depth?{maxParticipants:depthBehavior(depth).discussMax}:{})
    assert.equal(status,'완료')
    assert.equal(round1.length,expected,String(depth))
  }
})

async function startMockServer(t,{providers,preferences}){
  const cwd=mkdtempSync(tmpdir()+'/anthias-depth-')
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','init')
  if(preferences){
    mkdirSync(cwd+'/.anthias',{recursive:true})
    writeFileSync(cwd+'/.anthias/preferences.json',JSON.stringify(preferences))
  }
  const emitScript=`#!/bin/sh
NAME="$0"
NAME="\${NAME##*/}"
if [ "$NAME" = "codex" ] && [ "$1" = "login" ]; then echo "Logged in using ChatGPT"; exit 0; fi
if [ "$NAME" = "codex" ] && [ "$1" = "app-server" ]; then exit 1; fi
if [ "$NAME" = "claude" ] && [ "$1" = "auth" ]; then echo '{"loggedIn":true,"subscriptionType":"pro"}'; exit 0; fi
if [ "$NAME" = "agy" ] && [ "$1" = "usage" ]; then printf 'Gemini Models\\tFive Hour Limit Remaining\\t90%%\\t\\n'; exit 0; fi
PROMPT=""
for arg in "$@"; do PROMPT="$arg"; done
emit() {
  TEXT="$1"
  if [ "$NAME" = "codex" ]; then
    printf '{"type":"item.completed","item":{"type":"agent_message","text":"%s"}}\\n' "$TEXT"
  elif [ "$NAME" = "claude" ]; then
    printf '{"type":"result","subtype":"success","is_error":false,"result":"%s"}\\n' "$TEXT"
  else
    printf '{"event":"result","result":{"status":"SUCCESS","is_error":false,"result":"%s"}}\\n' "$TEXT"
  fi
}
case "$PROMPT" in
  *"토론의 1라운드"*|*"토론 2라운드"*|*"토론 결과를 중립적으로 종합"*)
    emit "## 합의된 결론\\n[결정] 완료"
    exit 0
    ;;
  *"이전 교차 검토의 모든 항목을"*)
    COUNT_FILE="$HOME/recheck.count"
    N=$(cat "$COUNT_FILE" 2>/dev/null || echo 0)
    N=$((N + 1))
    echo "$N" > "$COUNT_FILE"
    case "$PROMPT" in
      *"두번수정"*)
        if [ "$N" -eq 1 ]; then
          emit "[미충족] #1 아직 누락"
        else
          emit "[충족] #1 두 번째 수정으로 해결됨"
        fi
        ;;
      *)
        emit "[충족] #1 해결됨"
        ;;
    esac
    exit 0
    ;;
  *"개발자 요약"*)
    emit "[미충족] 예외 처리 누락"
    exit 0
    ;;
esac
case "$PROMPT" in
  *"구문오류"*)
    COUNT_FILE="$HOME/repair.count"
    N=$(cat "$COUNT_FILE" 2>/dev/null || echo 0)
    N=$((N + 1))
    echo "$N" > "$COUNT_FILE"
    if [ "$N" -le 2 ]; then
      printf 'export const broken = (;\\n' > bad.js
    else
      printf 'export const broken = 1;\\n' > bad.js
    fi
    emit "수정 시도 $N"
    ;;
  *)
    printf 'export const ok = 1;\\n' > ok.js
    emit "개발 완료"
    ;;
esac
`
  for(const bin of providers)writeFileSync(cwd+'/'+bin,emitScript,{mode:0o700})
  const port=await freePort()
  const proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}
  })
  t.after(()=>{
    proc.kill()
    rmSync(cwd,{recursive:true,force:true})
  })
  await once(proc.stdout,'data')
  const base='http://127.0.0.1:'+port
  const request=async(path,body,expected=200)=>{
    const res=await fetch(base+path,{
      method:body?'POST':'GET',
      body:body?JSON.stringify(body):undefined,
      headers:{origin:base,'content-type':'application/json'}
    })
    assert.equal(res.status,expected,path)
    return res.json()
  }
  const waitJob=async id=>{
    for(let i=0;i<150;i++){
      const job=(await request('/state')).jobs.find(j=>j.id===id)
      if(job&&!['실행 중','대기열','승인 대기'].includes(job.status))return job
      await delay(30)
    }
    assert.fail('작업 미완료: '+id)
  }
  const resetCount=name=>rmSync(cwd+'/'+name,{force:true})
  return {cwd,request,waitJob,resetCount}
}

test('서버 통합: 기존 설정 이전, 단계별 교차 검토·자동 수정·Discuss·effort·전략·고급 전환 검증',async t=>{
  // 1. 기존 사용자 설정(crossReview:true, depth 없음)은 사용자 정의로 이전된다.
  const migrated=await startMockServer(t,{
    providers:['codex'],
    preferences:{enabled:{},preferred:{},reserve:{},routing:{auto:true,fallback:true,crossReview:true,strategy:'balanced'}}
  })
  const migState=await migrated.request('/state')
  assert.equal(migState.depth,'custom')
  assert.equal(migState.routingPolicy.crossReview,true)

  // 2. 기본 기존 설정(depth 없음)은 표준으로 이전되며 3개 AI로 전 단계 동작을 검증한다.
  const srv=await startMockServer(t,{
    providers:['codex','claude','agy'],
    preferences:{enabled:{},preferred:{},reserve:{},routing:{auto:true,fallback:true,crossReview:false,strategy:'balanced'}}
  })
  const initial=await srv.request('/state')
  assert.equal(initial.depth,'standard')
  assert.equal(initial.effort,'auto')
  assert.equal(initial.available.length,3)

  // [표준] 일반 작업: 교차 검토 없음, 표준 effort 규칙(medium), 전략 balanced, job.depth 기록
  const stdNormal=await srv.waitJob((await srv.request('/jobs',{prompt:'화면 버튼 추가해 줘',mode:'Auto',session:'std1'},202)).id)
  assert.equal(stdNormal.depth,'standard')
  assert.equal(stdNormal.strategy,'balanced')
  assert.equal(stdNormal.steps.filter(s=>s.role==='검토').length,0)
  assert.equal(stdNormal.steps[0].effort,'medium')

  // 두 구현 파일의 금액 계산은 위험 작업으로 분류하지 않아도 표준에서 검토한다.
  const stdMulti=await srv.waitJob((await srv.request('/jobs',{prompt:'a.js와 b.js 금액 반올림 수정',mode:'Auto',session:'multi'},202)).id)
  assert.equal(stdMulti.routing.level,'hard')
  assert(!stdMulti.risky)
  assert.equal(stdMulti.steps.filter(s=>s.role==='검토').length,1)
  assert.equal(stdMulti.steps.find(s=>s.role==='개발').effort,'high')

  // [표준] 위험 작업: 교차 검토 + 자동 수정 1회 + 재검토 1회
  srv.resetCount('recheck.count')
  const stdRisky=await srv.waitJob((await srv.request('/jobs',{prompt:'결제 검증 로직 수정해 줘',mode:'Auto',session:'std2'},202)).id)
  assert.equal(stdRisky.depth,'standard')
  assert.equal(stdRisky.risky,true)
  assert.equal(stdRisky.steps.filter(s=>s.role==='검토').length,1)
  assert.equal(stdRisky.steps.filter(s=>s.role==='수정').length,1)
  assert.equal(stdRisky.steps.filter(s=>s.role==='재검토').length,1)

  // [표준] Discuss: 최대 4개 참여(모의 AI가 3개라 3개)
  const stdDiscuss=await srv.waitJob((await srv.request('/jobs',{prompt:'아키텍처 비교',mode:'Discuss',session:'std3'},202)).id)
  assert.equal(stdDiscuss.depth,'standard')
  assert.equal(stdDiscuss.steps.filter(s=>s.role==='의견').length,3)

  // [절약] 프리셋 선택
  await srv.request('/routing',{depth:'lean'})
  const leanState=await srv.request('/state')
  assert.equal(leanState.depth,'lean')
  assert.equal(leanState.effort,'low')
  assert.equal(leanState.routingPolicy.strategy,'economy')
  assert.equal(leanState.routingPolicy.crossReview,false)

  // [절약] 일반 Auto: 교차 검토 없음, effort=low
  const leanNormal=await srv.waitJob((await srv.request('/jobs',{prompt:'버튼 스타일 변경해 줘',mode:'Auto',session:'lean1'},202)).id)
  assert.equal(leanNormal.depth,'lean')
  assert.equal(leanNormal.strategy,'economy')
  assert.equal(leanNormal.steps.filter(s=>s.role==='검토').length,0)
  assert.equal(leanNormal.steps[0].effort,'low')

  // [절약] 요청별 Review 선택은 프리셋보다 우선(검토 실행), 일반 작업이므로 자동 수정은 0회
  const leanReview=await srv.waitJob((await srv.request('/jobs',{prompt:'일반 목록 정렬 수정해 줘',mode:'Review',session:'lean2'},202)).id)
  assert.equal(leanReview.depth,'lean')
  assert.equal(leanReview.steps.filter(s=>s.role==='검토').length,1)
  assert.equal(leanReview.steps.filter(s=>s.role==='수정').length,0)

  // [절약] 위험 작업: 절약에서도 검토 유지 + 자동 수정 1회
  srv.resetCount('recheck.count')
  const leanRisky=await srv.waitJob((await srv.request('/jobs',{prompt:'인증 토큰 보안 수정해 줘',mode:'Auto',session:'lean3'},202)).id)
  assert.equal(leanRisky.depth,'lean')
  assert.equal(leanRisky.risky,true)
  assert.equal(leanRisky.steps.filter(s=>s.role==='검토').length,1)
  assert.equal(leanRisky.steps.filter(s=>s.role==='수정').length,1)
  assert.equal(leanRisky.steps.filter(s=>s.role==='재검토').length,1)

  // [절약] Discuss: 최대 2개 참여
  const leanDiscuss=await srv.waitJob((await srv.request('/jobs',{prompt:'설계 비교',mode:'Discuss',session:'lean4'},202)).id)
  assert.equal(leanDiscuss.depth,'lean')
  assert.equal(leanDiscuss.steps.filter(s=>s.role==='의견').length,2)

  // [꼼꼼] 프리셋 선택
  await srv.request('/routing',{depth:'thorough'})
  const thoroughState=await srv.request('/state')
  assert.equal(thoroughState.depth,'thorough')
  assert.equal(thoroughState.effort,'high')
  assert.equal(thoroughState.routingPolicy.strategy,'quality')
  assert.equal(thoroughState.routingPolicy.crossReview,true)

  // [꼼꼼] 일반 개발 작업도 교차 검토, 최상위 모델에 난이도만큼의 effort(보통=medium), 미충족 2회 자동 수정 + 같은 검토자 2회 재검토
  srv.resetCount('recheck.count')
  const thoroughJob=await srv.waitJob((await srv.request('/jobs',{prompt:'일반 유틸 함수 추가해 줘 두번수정',mode:'Auto',session:'tho1'},202)).id)
  assert.equal(thoroughJob.depth,'thorough')
  assert.equal(thoroughJob.strategy,'quality')
  assert.equal(thoroughJob.steps[0].effort,'medium')
  const reviews=thoroughJob.steps.filter(s=>s.role==='검토')
  const fixes=thoroughJob.steps.filter(s=>s.role==='수정')
  const rechecks=thoroughJob.steps.filter(s=>s.role==='재검토')
  assert.equal(reviews.length,1)
  assert.equal(fixes.length,2)
  assert.equal(rechecks.length,2)
  assert.equal(rechecks[0].name,reviews[0].name)
  assert.equal(rechecks[1].name,reviews[0].name)
  assert.equal(thoroughJob.quality.evidence.verdicts.every(v=>v.status==='충족'),true)

  // [꼼꼼] Discuss: 최대 4개 참여(모의 AI가 3개라 3개)
  const thoroughDiscuss=await srv.waitJob((await srv.request('/jobs',{prompt:'방안 비교',mode:'Discuss',session:'tho2'},202)).id)
  assert.equal(thoroughDiscuss.steps.filter(s=>s.role==='의견').length,3)

  // [고급 변경 -> 사용자 정의] 및 [잔여 한도 전략 보존]
  await srv.request('/routing',{auto:true,fallback:true,excluded:[],remoteExcluded:[],queueExcluded:[],strategy:'quota',crossReview:true,weights:{},effort:'high'})
  assert.equal((await srv.request('/state')).depth,'custom')
  await srv.request('/routing',{depth:'lean'})
  const keptQuota=await srv.request('/state')
  assert.equal(keptQuota.depth,'lean')
  assert.equal(keptQuota.routingPolicy.strategy,'quota')
  assert.equal(keptQuota.routingPolicy.crossReview,false)
  assert.equal(keptQuota.effort,'low')
  // 고급에서 교차 검토만 다르게 바꾸면 사용자 정의로 전환
  await srv.request('/routing',{auto:true,fallback:true,excluded:[],remoteExcluded:[],queueExcluded:[],strategy:'quota',crossReview:true,weights:{},effort:'low'})
  assert.equal((await srv.request('/state')).depth,'custom')
})

test('서버 통합: AI가 1개면 모델·추론 강도·자동 수정 횟수가 바뀌고 검토는 생략한다',async t=>{
  const srv=await startMockServer(t,{providers:['codex']})
  assert.deepEqual((await srv.request('/state')).available,['Codex'])

  // 절약: effort=low, 테스트 실패 자동 수정은 모든 단계에서 1회
  await srv.request('/routing',{depth:'lean'})
  srv.resetCount('repair.count')
  const leanNormal=await srv.waitJob((await srv.request('/jobs',{prompt:'일반 코드 구문오류 수정',mode:'Auto',repair:true,session:'s1'},202)).id)
  assert.equal(leanNormal.depth,'lean')
  assert.equal(leanNormal.steps.length,2)
  assert.equal(leanNormal.steps[0].model,'gpt-6.1-terra')
  assert.equal(leanNormal.steps[0].effort,'low')
  assert.equal(leanNormal.status,'검증 실패')

  // 절약 + 위험 작업: 자동 수정 1회 (총 2단계)
  srv.resetCount('repair.count')
  const leanRisky=await srv.waitJob((await srv.request('/jobs',{prompt:'보안 인증 구문오류 수정',mode:'Auto',repair:true,session:'s2'},202)).id)
  assert.equal(leanRisky.steps.length,2)
  // 위험 작업은 어려움이므로 절약에서도 한 단계만 낮춘 Sol과 medium으로 시작한다.
  assert.equal(leanRisky.steps[0].model,'gpt-6.2-sol')
  assert.equal(leanRisky.steps[0].effort,'medium')
  assert.equal(leanRisky.status,'검증 실패')

  // 꼼꼼: effort=high, 최대 2회 자동 수정 (3번째 시도에서 정상 수정 -> 완료), 교차 검토 없음
  await srv.request('/routing',{depth:'thorough'})
  srv.resetCount('repair.count')
  const thorough=await srv.waitJob((await srv.request('/jobs',{prompt:'일반 코드 구문오류 수정',mode:'Auto',repair:true,session:'s3'},202)).id)
  assert.equal(thorough.depth,'thorough')
  assert.equal(thorough.steps.filter(s=>s.role==='검토').length,0)
  assert.equal(thorough.steps.length,3)
  assert.equal(thorough.steps[0].model,'gpt-6.3-astra')
  // Normal difficulty keeps medium effort even on the top model.
  assert.equal(thorough.steps[0].effort,'medium')
  assert.equal(thorough.status,'완료')
})

let uiBootCount=0
async function bootSettings(t,{lang='ko',available=['Codex','Claude'],depth='standard',effort='auto',routingPolicy,jobs=[]}){
  const {window}=new JSDOM(readFileSync('public/index.html','utf8'),{url:'http://localhost:4317'})
  window.localStorage.setItem('anthias.intro.v1','done')
  window.localStorage.setItem('anthias.language',lang)
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const state={
    jobs,remote:false,available,order:available,quota:{},checkedAt:Date.now(),
    projectId:'p',project:'demo',projects:[],preferred:{},stats:{},slack:{},
    depth,effort,
    routingPolicy:routingPolicy||{auto:true,fallback:true,crossReview:false,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
    providers:['Codex','Claude','Gemini','Grok'].map(name=>({
      name,installed:available.includes(name),enabled:available.includes(name),
      ready:available.includes(name),status:available.includes(name)?'사용 가능':'미설치'
    }))
  }
  const sent=[]
  const bindings={
    window,document:window.document,Option:window.Option,Node:window.Node,
    localStorage:window.localStorage,MutationObserver:window.MutationObserver,setInterval:()=>0,
    fetch:async(url,options)=>{
      if(options?.method==='POST'){
        const body=JSON.parse(options.body)
        sent.push({url,body})
        if(url==='/routing'){
          if(Object.hasOwn(body,'depth')){
            const applied=applyDepthPreset({routing:state.routingPolicy,effort:state.effort,depth:state.depth},body.depth)
            state.routingPolicy={...state.routingPolicy,...applied.routing}
            state.effort=applied.effort
            state.depth=applied.depth
          }else{
            const prev={routing:{...state.routingPolicy},effort:state.effort,depth:state.depth}
            const {effort:nextEffort,...routingBody}=body
            state.routingPolicy={...state.routingPolicy,...routingBody}
            state.effort=nextEffort??state.effort
            state.depth=depthAfterAdvanced(prev,state.routingPolicy,state.effort)
          }
        }
        return Response.json({})
      }
      return Response.json(state)
    }
  }
  const old=Object.keys(bindings).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
  for(const [k,v] of Object.entries(bindings))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v})
  t.after(async()=>{
    await delay(20)
    for(const [k,d] of old){
      if(d)Object.defineProperty(globalThis,k,d)
      else delete globalThis[k]
    }
    window.close()
  })
  const el=s=>window.document.querySelector(s)
  await import('../public/app.js?depth-ui-'+(++uiBootCount))
  for(let i=0;i<100&&!el('#connection').textContent.startsWith('●');i++)await delay(10)
  assert(el('#connection').textContent.startsWith('●'))
  el('[data-screen=prefs]').click()
  return {window,state,sent,el}
}

test('설정 화면 UI(한국어 · AI 2개): 3단 프리셋, 한 줄 설명, 고급 변경 시 사용자 정의, 상세 depth 표시',async t=>{
  const ko=await bootSettings(t,{
    lang:'ko',
    available:['Codex','Claude'],
    jobs:[{id:'j1',prompt:'작업',mode:'Auto',depth:'lean',status:'완료',date:100,steps:[{name:'Codex',role:'개발',status:'완료',text:'ok'}]}]
  })
  assert.equal(ko.el('#workDepthPanel').hidden,false)
  assert.equal(ko.el('#workDepthPanel').previousElementSibling.id,'modelSection')
  assert.equal(ko.el('#workDepthBadge').textContent,'보통')
  assert.equal(ko.el('[data-depth=standard]').getAttribute('aria-pressed'),'true')
  assert.equal(ko.el('#workDepthSingleNote').hidden,true)
  // 프리셋은 이제 모델 단계도 바꾸며 표준은 어려운 다중 파일 작업을 검토한다.
  assert.equal(ko.el('[data-depth=lean] .depth-desc').textContent,'모델과 추론 강도를 한 단계 낮추고 위험한 작업만 검토합니다. 토의는 최대 3라운드입니다.')
  assert.equal(ko.el('[data-depth=standard] .depth-desc').textContent,'난이도에 맞춰 배정하고 위험한 작업과 여러 파일에 걸친 어려운 작업을 검토합니다. 토의는 최대 5라운드입니다.')
  assert.equal(ko.el('[data-depth=thorough] .depth-desc').textContent,'최상위 모델에 맡기고 쉬운 작업 외에는 모두 검토합니다. 토의는 최대 5라운드입니다.')
  assert.doesNotMatch(ko.el('#workDepthPanel').textContent,/%/)
  // 세부 설정은 '고급' 안에 있다.
  assert(ko.el('#advancedSettings').contains(ko.el('#routingOptions')))
  assert(ko.el('#advancedSettings').contains(ko.el('#routeEffortSelect')))
  assert.match(ko.el('#signal').textContent,/난이도 · 보통/)
  assert.match(ko.el('#jobs .detail-head').textContent,/난이도 · 보통/)
  const input=ko.el('#compose textarea')
  input.value='a.js와 b.js 금액 반올림 수정'
  input.oninput()
  assert.match(ko.el('#preview').textContent,/난이도 · 어려움/)
  // 두 파일 요청은 서버가 나누므로 미리보기도 검토가 아니라 개발 담당 둘을 보여준다.
  const roles=()=>Array.from(ko.window.document.querySelectorAll('#preview b'),b=>b.textContent.split(' · ')[0])
  assert.deepEqual(roles(),['개발','개발'])

  // 나뉘지 않는 한 파일 요청은 꼼꼼에서 검토가 붙는다.
  await ko.el('[data-depth=thorough]').onclick()
  input.value='a.js 기능 구현'
  input.oninput()
  assert.deepEqual(roles(),['개발','검토'])

  // 절약 클릭 -> /routing {depth:'lean'} 전송 및 반영
  await ko.el('[data-depth=lean]').onclick()
  assert.deepEqual(ko.sent.at(-1),{url:'/routing',body:{depth:'lean'}})
  assert.equal(ko.el('#workDepthBadge').textContent,'빠르게')
  assert.equal(ko.el('[data-depth=lean]').getAttribute('aria-pressed'),'true')
  input.oninput()
  assert.deepEqual(roles(),['개발'])
  // 작업 강도는 분할 여부를 바꾸지 않고 추론 강도만 한 단계 낮춘다.
  input.value='a.js와 b.js 금액 반올림 수정'
  input.oninput()
  assert.deepEqual(roles(),['개발','개발'])
  assert.match(ko.el('#preview b').textContent,/medium/)

  // 고급에서 교차 검토 토글을 바꾸고 저장 -> 사용자 정의
  ko.el('#crossReview').checked=true
  await ko.el('#saveRouting').onclick()
  assert.equal(ko.sent.at(-1).body.effort,'low')
  assert.equal(ko.el('#workDepthBadge').textContent,'사용자 정의')
  assert.equal(ko.el('[data-depth=lean]').getAttribute('aria-pressed'),'false')
  assert.equal(ko.el('[data-depth=standard]').getAttribute('aria-pressed'),'false')
  assert.equal(ko.el('[data-depth=thorough]').getAttribute('aria-pressed'),'false')

  // 작업 상세 요약 및 기술 정보에 job.depth 표시
  assert(ko.el('#jobs .detail-head').textContent.includes('작업 강도 · 빠르게'))
  assert(ko.el('#jobs .detail-tech').textContent.includes('작업 강도 · 빠르게'))
})

test('설정 화면 UI(한국어 · AI 1개): 1개 AI 안내 한 줄 표시',async t=>{
  const koSingle=await bootSettings(t,{lang:'ko',available:['Codex']})
  assert.equal(koSingle.el('#workDepthSingleNote').hidden,false)
  // AI가 하나여도 지원되는 모델 단계는 바뀐다.
  assert.match(koSingle.el('#workDepthSingleNote').textContent,/교차 검토는 생략.*모델 단계와 추론 강도/)
})

test('설정 화면 UI(영어 · AI 1개): Fast 표기, 1개 AI 안내, 상세 depth 영어 표시',async t=>{
  const enSingle=await bootSettings(t,{
    lang:'en',
    available:['Codex'],
    depth:'lean',
    effort:'low',
    routingPolicy:{auto:true,fallback:true,crossReview:false,strategy:'economy',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
    jobs:[{id:'j2',prompt:'task',mode:'Auto',depth:'lean',routing:{name:'Codex',level:'hard',reason:'작업 적합도·평가·재작업 이력'},status:'완료',date:100,steps:[{name:'Codex',role:'개발',status:'완료',text:'ok'}]}]
  })
  assert.equal(enSingle.el('#workDepthBadge').textContent,'Fast')
  assert.equal(enSingle.el('[data-depth=lean] .depth-plain').textContent,'Fast')
  assert.equal(enSingle.el('[data-depth=standard] .depth-plain').textContent,'Medium')
  assert.equal(enSingle.el('[data-depth=thorough] .depth-plain').textContent,'Careful')
  assert.equal(enSingle.el('#workDepthSingleNote').hidden,false)
  assert.match(enSingle.el('#workDepthSingleNote').textContent,/Only one AI is available.*Model tier and effort/)
  // Preserve the difficulty at assignment even if the visible prompt changes.
  assert.match(enSingle.el('#signal').textContent,/Difficulty · hard/)
  assert.match(enSingle.el('#jobs .detail-head').textContent,/Difficulty · hard/)
  assert.match(enSingle.el('#jobs .detail-tech').textContent,/Initial pick Codex · Difficulty · hard/)
  assert(enSingle.el('#jobs .detail-head').textContent.includes('Work depth · Fast'))
  assert(!enSingle.el('#jobs .detail-head').textContent.includes('Economy'))
  assert(enSingle.el('#jobs .detail-tech').textContent.includes('Work depth · Fast'))
})

test('꼼꼼은 쉬운 작업을 검토하지 않고 위험 작업은 항상 검토한다',()=>{
  assert.equal(autoReview({prompt:'README 오타 수정',mode:'Auto',depth:'thorough'}),false)
  assert.equal(autoReview({prompt:'기능 구현',mode:'Auto',depth:'thorough'}),true)
  assert.equal(autoReview({prompt:'로그인 화면 인증 토큰 검증 로직 변경',mode:'Auto',depth:'thorough'}),true)
})

test('Discuss 참여자는 저장소를 읽고 검색할 수 있지만 수정·설치·실행은 금지된다',async()=>{
  const prompts=[],options=[]
  await runDiscussion({prompt:'구조 논의',mode:'Discuss',steps:[]},()=>{},['Codex','Claude','Gemini','Grok'],async(name,prompt,dir,selection,opts)=>{
    prompts.push(prompt);options.push(opts)
    return {ok:true,text:'## 합의된 결론\n[결정] 완료'}
  },null,{})
  // Four opinions, four rebuttals and one synthesis.
  assert.equal(prompts.length,9)
  for(const prompt of prompts){
    assert.match(prompt,/파일을 읽고 검색하세요/)
    assert.match(prompt,/파일 수정, 패키지 설치, 네트워크 접근, 테스트·빌드·서버 실행은 하지 마세요/)
    assert.doesNotMatch(prompt,/읽기 전용 검토입니다/)
  }
  // chat:true keeps every CLI in its read-only mode.
  assert(options.every(o=>o.chat===true))
})
