import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git,prepare,changes,apply} from '../server/projects/workspace.js'
import {AgentHealth} from '../server/jobs/runner.js'
import {workflow,parsePlan,buildWaves,assignWave,shouldPlan,over} from '../server/jobs/workflow.js'

function setupRepo(){
  const base=mkdtempSync(join(tmpdir(),'dag-test-'))
  const root=join(base,'repo')
  const work=join(base,'work')
  git(base,['init',root])
  writeFileSync(join(root,'base.txt'),'initial\n')
  git(root,['add','.'])
  git(root,['-c','commit.gpgsign=false','-c','user.name=test','-c','user.email=test@local','commit','-m','init'])
  const job={dir:work,mode:'Auto',effort:'medium',prompt:'',steps:[]}
  prepare(job,root)
  return {base,root,job,cleanup:()=>rmSync(base,{recursive:true,force:true})}
}

const okUsage={input:100,output:50,usd:0.01}
const makeHealth=()=>new AgentHealth()

test('shouldPlan triggers on Parallel, keywords, long Auto, and multi-bullet Auto',()=>{
  assert.equal(shouldPlan({mode:'Parallel',prompt:'간단 작업'}),'parallel')
  assert.equal(shouldPlan({mode:'Auto',prompt:'두 파일을 동시에 수정해줘'}),'parallel')
  assert.equal(shouldPlan({mode:'Auto',prompt:'a.js와 b.js 수정'}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'- a.js 수정\n- 예시 추가'}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'서버에서 응답을 추가하고 화면에도 표시해줘'}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'Add an API endpoint and a UI component'}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'먼저 구조를 분리하고 그 다음 테스트도 작성해줘'}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'가'.repeat(230)}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'단일 파일 오타 수정'}),false)
})

test('shouldPlan keeps implementation and its tests in one task',()=>{
  const prompt='src/lru.js에 LRUCache 클래스를 만들어라. constructor(capacity)는 양의 정수가 아니면 RangeError. get(key)는 없으면 undefined이고 조회한 항목을 최근 사용으로 만든다. set(key, value)는 용량을 넘으면 가장 오래 사용하지 않은 항목을 지운다. has(key)와 size 속성도 제공한다. 테스트도 추가하라.'
  assert.equal(shouldPlan({mode:'Auto',prompt}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:'Add server support for capacity'}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:'Add an integration test for the server'}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:'Update server.js and add tests in ui/auth.test.js, ui/auth.test.mjs, and ui/auth.spec.vue'}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:'Then address the latest feedback'}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:'Then add and test the cache'}),'complex')
})

test('shouldPlan relaxes the length threshold only for one source file without bullets or phases',()=>{
  const atLength=(length,prefix)=>prefix+'가'.repeat(length-prefix.length)
  const auto=prompt=>shouldPlan({mode:'Auto',prompt})
  assert.equal(auto(atLength(399,'lru.js와 lru.test.js 수정: ')),false)
  assert.equal(auto(atLength(400,'lru.js 수정: ')),'complex')
  assert.equal(auto(atLength(219,'lru.test.js 수정: ')),false)
  assert.equal(auto(atLength(220,'lru.test.js 수정: ')),'complex')
  assert.equal(auto(atLength(220,'- lru.js 수정: ')),'complex')
  assert.equal(auto(atLength(220,'먼저 lru.js 수정: ')),'complex')
})

test('shouldPlan avoids single-file false positives and keeps real complex cases',()=>{
  const lruPrompt='src/lru.js에 LRUCache 클래스를 만들어라. constructor(capacity)는 양의 정수가 아니면 RangeError. get(key)는 없으면 undefined이고 조회한 항목을 최근 사용으로 만든다. set(key, value)는 용량을 넘으면 가장 오래 사용하지 않은 항목을 지운다. has(key)와 size 속성도 제공한다. 테스트도 추가하라.'
  assert.equal(shouldPlan({mode:'Auto',prompt:lruPrompt}),false)

  // 영어 키워드·동사의 부분 문자열 오탐 방지 (capacity->ci, author->auth, address->add, latest->test)
  assert.equal(shouldPlan({mode:'Auto',prompt:'src/cache.js에서 capacity와 author 처리를 구현해줘'}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:'먼저 address와 latest 상태를 확인해줘'}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:'먼저 address 필드의 latest 값을 수정해줘'}),false)

  // 구현 파일과 해당 테스트 파일 요청은 단일 작업으로 판정
  assert.equal(shouldPlan({mode:'Auto',prompt:'src/lru.js에 캐시를 구현하고 src/lru.test.js에 테스트를 추가해줘'}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:'src/auth.js에 토큰 검증을 추가하고 src/auth.test.js에 단위 테스트를 작성해줘'}),false)

  // 단일 대상 파일(불릿·단계 표현 없음)은 400자 기준 적용
  assert.equal(shouldPlan({mode:'Auto',prompt:`src/lru.js ${'가'.repeat(300)}`}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:`src/lru.js 구현과 src/lru.test.js 테스트 추가 ${'가'.repeat(260)}`}),false)
  assert.equal(shouldPlan({mode:'Auto',prompt:`src/lru.js ${'가'.repeat(400)}`}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:`src/lru.js를 먼저 정리하고 ${'가'.repeat(220)}`}),'complex')

  // 기존 complex 사례 유지 (여러 구현 파일, 불릿 2개, 백엔드+프론트)
  assert.equal(shouldPlan({mode:'Auto',prompt:'src/a.js와 src/b.js를 수정해줘'}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'src/lru.js 수정\n- get 구현\n- set 구현'}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'백엔드 API와 프론트 화면을 함께 수정해줘'}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'서버에서 응답을 바꾸고 화면도 갱신해줘'}),'complex')
})

test('parsePlan validates two-string fallback, DAG objects, and detects cycles',()=>{
  const pair=parsePlan('["a.txt 작성","b.txt 작성"]')
  assert.equal(pair.ok,true)
  assert.equal(pair.tasks.length,2)
  assert.deepEqual(pair.tasks[0].dependsOn,[])

  const dag=parsePlan('```json\n[{"title":"A","prompt":"a.txt","dependsOn":[]},{"title":"B","prompt":"b.txt","dependsOn":[0]}]\n```')
  assert.equal(dag.ok,true)
  assert.deepEqual(dag.tasks[1].dependsOn,[0])

  assert.deepEqual(parsePlan('[{"title":"A","dependsOn":[1]},{"title":"B","dependsOn":[0]}]'),{ok:false,reason:'cycle'})
  assert.deepEqual(parsePlan('[{"title":"A","dependsOn":[0]},{"title":"B","dependsOn":[]}]'),{ok:false,reason:'cycle'})
  assert.equal(parsePlan('[{"title":"only one","dependsOn":[]}]').ok,false)
})

test('assignWave picks distinct primaries maximizing score for 3+ agents',()=>{
  const ranked=[
    [{name:'a',score:0.9},{name:'b',score:0.8},{name:'c',score:0.1}],
    [{name:'a',score:0.85},{name:'b',score:0.4},{name:'c',score:0.3}],
    [{name:'a',score:0.2},{name:'b',score:0.7},{name:'c',score:0.95}]
  ]
  const orders=assignWave(ranked,['a','b','c'])
  assert.deepEqual(orders.map(o=>o[0]),['b','a','c'])
})

test('preserves two-string array fallback and runs two tasks concurrently',async()=>{
  const {root,job,cleanup}=setupRepo()
  try{
    job.mode='Parallel'
    job.prompt='a.txt와 b.txt를 각각 작성'
    let active=0,maxActive=0
    const call=async(name,prompt,dir)=>{
      if(prompt.includes('작업 DAG')){
        return {ok:true,text:JSON.stringify(['a.txt 생성','b.txt 생성']),usage:okUsage}
      }
      active++
      maxActive=Math.max(maxActive,active)
      await new Promise(r=>setTimeout(r,40))
      if(prompt.includes('a.txt 생성'))writeFileSync(join(dir,'a.txt'),'from A\n')
      if(prompt.includes('b.txt 생성'))writeFileSync(join(dir,'b.txt'),'from B\n')
      active--
      return {ok:true,text:`${name} 완료`,usage:okUsage}
    }
    const status=await workflow(job,()=>{},['claude','codex'],makeHealth(),new AbortController().signal,'',call)
    assert.equal(status,'완료')
    assert.equal(job.merged,true)
    assert.equal(maxActive,2)
    assert.equal(readFileSync(join(job.dir,'a.txt'),'utf8'),'from A\n')
    assert.equal(readFileSync(join(job.dir,'b.txt'),'utf8'),'from B\n')
    assert.equal(git(root,['rev-list','--count','HEAD']).trim(),'1')
  }finally{cleanup()}
})

test('multi-wave DAG isolates worktrees off integrated checkpoint, passes summaries, and preserves baseCommit',async()=>{
  const {root,job,cleanup}=setupRepo()
  try{
    const originalHead=git(root,['rev-parse','HEAD']).trim()
    job.mode='Auto'
    job.prompt='- a.txt 작성\n- b.txt 작성\n- a.txt와 b.txt를 통합해 c.txt 작성'
    const seenPrompts={}
    let sawPriorFiles=false

    const call=async(name,prompt,dir)=>{
      if(prompt.includes('작업 DAG')){
        return {
          ok:true,
          text:JSON.stringify([
            {title:'모듈 A',prompt:'a.txt 작성',dependsOn:[]},
            {title:'모듈 B',prompt:'b.txt 작성',dependsOn:[]},
            {title:'통합 C',prompt:'c.txt 작성 및 a.txt 보강',dependsOn:[0,1]}
          ]),
          usage:okUsage
        }
      }
      if(prompt.includes('요청\na.txt 작성\n')){
        writeFileSync(join(dir,'a.txt'),'A1\n')
        return {ok:true,text:'A 요약 완료',usage:okUsage}
      }
      if(prompt.includes('요청\nb.txt 작성\n')){
        writeFileSync(join(dir,'b.txt'),'B1\n')
        return {ok:true,text:'B 요약 완료',usage:okUsage}
      }
      seenPrompts.c=prompt
      sawPriorFiles=existsSync(join(dir,'a.txt'))&&existsSync(join(dir,'b.txt'))
      const a=readFileSync(join(dir,'a.txt'),'utf8')
      const b=readFileSync(join(dir,'b.txt'),'utf8')
      writeFileSync(join(dir,'a.txt'),a+'A2\n')
      writeFileSync(join(dir,'c.txt'),a+b)
      return {ok:true,text:'C 통합 완료',usage:okUsage}
    }

    const status=await workflow(job,()=>{},['claude','codex'],makeHealth(),new AbortController().signal,'',call)
    assert.equal(status,'완료')
    assert.equal(job.merged,true)
    assert.equal(sawPriorFiles,true)
    assert.match(seenPrompts.c,/모듈 A: A 요약 완료/)
    assert.match(seenPrompts.c,/모듈 B: B 요약 완료/)
    assert.equal(job.baseCommit,originalHead)
    assert.equal(git(root,['rev-parse','HEAD']).trim(),originalHead)
    assert.equal(git(root,['rev-list','--count','HEAD']).trim(),'1')
    assert.equal(git(root,['status','--porcelain']).trim(),'')

    const wave2Step=job.steps.find(s=>s.wave===2)
    assert.equal(wave2Step.taskTitle,'통합 C')
    assert.deepEqual(wave2Step.dependsOn,[0,1])

    job.status='완료'
    const diff=changes(job)
    apply(job,root,diff.hash)
    assert.equal(readFileSync(join(root,'a.txt'),'utf8'),'A1\nA2\n')
    assert.equal(readFileSync(join(root,'c.txt'),'utf8'),'A1\nB1\n')
  }finally{cleanup()}
})

test('bounded concurrency caps at pool size and scales to 3+ agents with distinct routing',async()=>{
  const {job,cleanup}=setupRepo()
  try{
    job.mode='Parallel'
    job.prompt='세 독립 파일 작성'
    job.category='general'
    let active=0,maxActive=0
    const primaries=[]
    const call=async(name,prompt,dir)=>{
      if(prompt.includes('작업 DAG')){
        return {
          ok:true,
          text:JSON.stringify([
            {title:'T1',prompt:'f1.txt 작성',dependsOn:[]},
            {title:'T2',prompt:'f2.txt 작성',dependsOn:[]},
            {title:'T3',prompt:'f3.txt 작성',dependsOn:[]}
          ]),
          usage:okUsage
        }
      }
      active++
      maxActive=Math.max(maxActive,active)
      primaries.push(name)
      await new Promise(r=>setTimeout(r,30))
      const m=prompt.match(/f\d\.txt/)
      if(m)writeFileSync(join(dir,m[0]),name+'\n')
      active--
      return {ok:true,text:'ok',usage:okUsage}
    }
    const route=lane=>{
      if(lane.prompt===job.prompt&&lane.category!=='review'){
        // The planner should come from the original field, even when the pool starts with another AI.
        assert.equal(lane.category,'general')
        return [{name:'codex',score:1},{name:'claude',score:0.8},{name:'gemini',score:0.7}]
      }
      if(lane.prompt.includes('f1.txt'))return [{name:'claude',score:0.95},{name:'codex',score:0.5},{name:'gemini',score:0.4}]
      if(lane.prompt.includes('f2.txt'))return [{name:'codex',score:0.95},{name:'claude',score:0.5},{name:'gemini',score:0.4}]
      return [{name:'gemini',score:0.95},{name:'claude',score:0.5},{name:'codex',score:0.4}]
    }
    const status=await workflow(job,()=>{},['claude','codex','gemini'],makeHealth(),new AbortController().signal,'',call,route)
    assert.equal(status,'완료')
    assert.deepEqual([job.steps[0].role,job.steps[0].name],['계획','codex'])
    assert.equal(maxActive,3)
    assert.equal(new Set(primaries).size,3)
    assert.deepEqual(buildWaves([{dependsOn:[]},{dependsOn:[]},{dependsOn:[]}],2),[[0,1],[2]])
  }finally{cleanup()}
})

test('cycle in planner output falls back to sequential run',async()=>{
  const {job,cleanup}=setupRepo()
  try{
    job.mode='Parallel'
    job.prompt='순환 테스트'
    let seqRan=false
    const call=async(name,prompt,dir)=>{
      if(prompt.includes('작업 DAG')){
        return {
          ok:true,
          text:JSON.stringify([
            {title:'A',prompt:'a.txt',dependsOn:[1]},
            {title:'B',prompt:'b.txt',dependsOn:[0]}
          ]),
          usage:okUsage
        }
      }
      seqRan=true
      writeFileSync(join(dir,'seq.txt'),'ok\n')
      return {ok:true,text:'순차 완료',usage:okUsage}
    }
    const status=await workflow(job,()=>{},['claude','codex'],makeHealth(),new AbortController().signal,'',call)
    assert.equal(status,'완료')
    assert.equal(seqRan,true)
    assert.match(job.note,/순환/)
  }finally{cleanup()}
})

test('handles wave file conflicts, budget exhaustion, and cancellation robustly',async()=>{
  // 1. Conflicting file edits in same wave
  {
    const {job,cleanup}=setupRepo()
    try{
      job.mode='Parallel'
      job.prompt='충돌 테스트'
      const call=async(name,prompt,dir)=>{
        if(prompt.includes('작업 DAG')){
          return {ok:true,text:JSON.stringify(['same.txt A','same.txt B']),usage:okUsage}
        }
        writeFileSync(join(dir,'same.txt'),prompt+'\n')
        return {ok:true,text:'ok',usage:okUsage}
      }
      const status=await workflow(job,()=>{},['claude','codex'],makeHealth(),new AbortController().signal,'',call)
      assert.equal(status,'통합 보류')
      assert.notEqual(job.merged,true)
      assert.match(job.note,/same\.txt \(레인 1 ‘작업 1’, 레인 2 ‘작업 2’\)/)
      assert.deepEqual(job.hold.conflicts,[{file:'same.txt',lanes:[1,2]}])
      assert.deepEqual(job.hold.lanes,job.parts.map((part,i)=>({lane:i+1,title:'작업 '+(i+1),dir:part.dir,files:['same.txt']})))
      assert(job.parts.every(part=>existsSync(join(part.dir,'same.txt'))))
      assert.equal(existsSync(join(job.dir,'same.txt')),false)
    }finally{cleanup()}
  }
  // 2. Budget stops before wave 2
  {
    const {job,cleanup}=setupRepo()
    try{
      job.mode='Parallel'
      job.prompt='예산 테스트'
      job.tokens=250
      let wave2Ran=false
      const call=async(name,prompt,dir)=>{
        if(prompt.includes('작업 DAG')){
          return {
            ok:true,
            text:JSON.stringify([
              {title:'W1',prompt:'w1.txt 작성',dependsOn:[]},
              {title:'W2',prompt:'w2.txt 작성',dependsOn:[0]}
            ]),
            usage:{input:50,output:50,usd:0.01}
          }
        }
        if(prompt.includes('w2.txt'))wave2Ran=true
        writeFileSync(join(dir,'w1.txt'),'done\n')
        return {ok:true,text:'ok',usage:{input:150,output:50,usd:0.01}}
      }
      const status=await workflow(job,()=>{},['claude','codex'],makeHealth(),new AbortController().signal,'',call)
      assert.equal(status,'예산 도달')
      assert.equal(wave2Ran,false)
    }finally{cleanup()}
  }
  // 3. Cancellation returns 중단
  {
    const {job,cleanup}=setupRepo()
    try{
      job.mode='Parallel'
      job.prompt='취소 테스트'
      const ac=new AbortController()
      const call=async(name,prompt)=>{
        if(prompt.includes('작업 DAG')){
          ac.abort()
          return {ok:true,text:JSON.stringify(['a.txt','b.txt']),usage:okUsage}
        }
        return {ok:true,text:'ok',usage:okUsage}
      }
      const status=await workflow(job,()=>{},['claude','codex'],makeHealth(),ac.signal,'',call)
      assert.equal(status,'중단')
    }finally{cleanup()}
  }
})

test('같은 단계의 레인이 한 파일의 다른 위치를 고치면 통합을 마친다',async t=>{
  const {job,cleanup}=setupRepo()
  t.after(cleanup)
  job.mode='Parallel'
  job.prompt='목록 정리'
  const list=Array.from({length:12},(_,i)=>'item '+(i+1))
  const call=async(name,prompt,dir)=>{
    if(prompt.includes('작업 DAG'))return {ok:true,usage:okUsage,text:JSON.stringify([
      {title:'목록',prompt:'CREATE-LIST',dependsOn:[]},
      {title:'처음',prompt:'EDIT-FIRST',dependsOn:[0]},
      {title:'끝',prompt:'EDIT-LAST',dependsOn:[0]},
    ])}
    const write=rows=>writeFileSync(join(dir,'list.txt'),rows.join('\n')+'\n')
    if(prompt.includes('CREATE-LIST'))write(list)
    if(prompt.includes('EDIT-FIRST'))write(['first',...list.slice(1)])
    if(prompt.includes('EDIT-LAST'))write([...list.slice(0,-1),'last'])
    return {ok:true,text:'ok',usage:okUsage}
  }
  const status=await workflow(job,()=>{},['claude','codex'],makeHealth(),new AbortController().signal,'',call)
  assert.equal(status,'완료',job.note)
  assert.equal(job.merged,true)
  assert.equal(job.hold,undefined)
  assert.equal(readFileSync(join(job.dir,'list.txt'),'utf8'),['first',...list.slice(1,-1),'last'].join('\n')+'\n')
})

test('레인이 실패해도 끝난 레인의 결과를 기록한다',async t=>{
  const {job,cleanup}=setupRepo()
  t.after(cleanup)
  job.mode='Parallel'
  job.prompt='부분 실패'
  job.fallback=false
  const call=async(name,prompt,dir)=>{
    if(prompt.includes('작업 DAG'))return {ok:true,text:JSON.stringify(['DONE-LANE','BROKEN-LANE']),usage:okUsage}
    if(prompt.includes('BROKEN-LANE'))return {ok:false,text:'실패',usage:okUsage}
    writeFileSync(join(dir,'done.txt'),'done\n')
    return {ok:true,text:'ok',usage:okUsage}
  }
  assert.equal(await workflow(job,()=>{},['claude','codex'],makeHealth(),new AbortController().signal,'',call),'통합 보류')
  assert.deepEqual(job.hold.conflicts,[])
  assert.deepEqual(job.hold.lanes.map(l=>l.files),[['done.txt'],[]])
})

test('blocks planner when budget already exhausted and guards malformed usage/baseCommit',async()=>{
  assert.equal(over({steps:[{status:'완료',usage:{input:NaN,output:10,usd:0.01}}],tokens:100}),true)
  assert.equal(over({steps:[{status:'완료',usage:{input:10,output:10,usd:NaN}}],usd:1}),true)

  const {job,cleanup}=setupRepo()
  try{
    job.mode='Parallel'
    job.prompt='사전 예산 초과 테스트'
    job.tokens=100
    job.steps=[{status:'완료',usage:{input:60,output:50,usd:0.01}}]
    let called=false
    const call=async()=>{called=true;return {ok:true,text:'["a","b"]',usage:okUsage}}
    const status=await workflow(job,()=>{},['claude','codex'],makeHealth(),new AbortController().signal,'',call)
    assert.equal(status,'예산 도달')
    assert.equal(called,false)

    const badJob={...job,tokens:0,steps:[],baseCommit:'--evil-flag'}
    const badStatus=await workflow(badJob,()=>{},['claude','codex'],makeHealth(),new AbortController().signal,'',async()=>({ok:true,text:'["a.txt","b.txt"]',usage:okUsage}))
    assert.equal(badStatus,'통합 보류')
  }finally{cleanup()}
})

test('동일 지시를 다른 이름으로 동시에 실행하지 않는다',()=>{
  const plan=parsePlan(JSON.stringify([{title:'가',prompt:'구조 분석'},{title:'나',prompt:' 구조 분석 '}]))
  assert.deepEqual(plan,{ok:false,reason:'duplicate'})
})

test('보드 묶음은 추가 계획 호출 없이 한 모델에서도 선행 변경을 통합한다',async t=>{
  const {job,cleanup}=setupRepo()
  t.after(cleanup)
  job.prompt='작업 보드 통합'
  job.depth='thorough'
  job.effort='auto'
  job.crossReview=false
  job.boardTasks=[{title:'선행',prompt:'첫 문서 작성'},{title:'후속',prompt:'둘째 문서 작성',dependsOn:[0]}]
  const calls=[]
  const status=await workflow(job,()=>{},['Codex'],makeHealth(),new AbortController().signal,'',async(name,prompt,dir)=>{
    calls.push(name)
    if(calls.length===1)writeFileSync(join(dir,'one.txt'),'one')
    else writeFileSync(join(dir,'two.txt'),readFileSync(join(dir,'one.txt'),'utf8')+'two')
    return {ok:true,text:'완료',usage:okUsage}
  })
  assert.equal(status,'완료')
  assert.equal(calls.length,2)
  // Both lanes inherit the parent's depth, even when the board skips planning.
  for(const step of job.steps){
    assert.equal(step.model,'gpt-6.3-astra')
    assert.equal(step.effort,'medium')
  }
  assert.equal(readFileSync(join(job.dir,'two.txt'),'utf8'),'onetwo')
})

test('shouldPlan ignores order words, parallel words and dotted keys that describe the data',()=>{
  const auto=prompt=>shouldPlan({mode:'Auto',prompt})
  // From the 2026-12-23 holdout run: each one-file task was split into lanes.
  assert.equal(auto("src/topo.js에 topoSort(graph)를 만들어라. graph는 {노드: [먼저 와야 하는 노드들]} 형태다. 의존 대상이 먼저 오도록 정렬한다. 동시에 놓일 수 있는 노드는 이름의 사전순으로 놓는다. 테스트도 추가하라."),false)
  assert.equal(auto("src/flatten.js에 flattenObject(obj)를 만들어라. 중첩 객체를 'a.b.c' 형태 키로 펼친다. 테스트도 추가하라."),false)
  assert.equal(auto('src/semver.js에 compareSemver(a, b)를 만들어라. '+'가'.repeat(200)+' 빌드 메타데이터(+이후)는 무시한다.'),false)
  assert.equal(auto('서버와 화면을 동시에 진행해줘'),'parallel')
  assert.equal(auto('src/a.c와 src/b.c를 고쳐줘'),'complex')
  assert.equal(auto('먼저 스키마를 고친 뒤 마이그레이션을 추가하고 테스트를 작성해줘'),'complex')
})
