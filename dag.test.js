import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git,prepare,changes,apply} from './workspace.js'
import {AgentHealth} from './runner.js'
import {workflow,parsePlan,buildWaves,assignWave,shouldPlan,over} from './workflow.js'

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
  assert.equal(shouldPlan({mode:'Auto',prompt:'- a.js 수정\n- b.js 수정'}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'가'.repeat(230)}),'complex')
  assert.equal(shouldPlan({mode:'Auto',prompt:'단일 파일 오타 수정'}),false)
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
      if(lane.category==='architecture')return [{name:'claude',score:1},{name:'codex',score:0.8},{name:'gemini',score:0.7}]
      if(lane.prompt.includes('f1.txt'))return [{name:'claude',score:0.95},{name:'codex',score:0.5},{name:'gemini',score:0.4}]
      if(lane.prompt.includes('f2.txt'))return [{name:'codex',score:0.95},{name:'claude',score:0.5},{name:'gemini',score:0.4}]
      return [{name:'gemini',score:0.95},{name:'claude',score:0.5},{name:'codex',score:0.4}]
    }
    const status=await workflow(job,()=>{},['claude','codex','gemini'],makeHealth(),new AbortController().signal,'',call,route)
    assert.equal(status,'완료')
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
  assert.equal(readFileSync(join(job.dir,'two.txt'),'utf8'),'onetwo')
})
