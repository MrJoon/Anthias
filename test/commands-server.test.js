import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {freePort} from './free-port.js'

// Mock CLIs that keep the arguments they were given. No AI is called.
const unix={skip:process.platform==='win32',timeout:120000}
async function start(t){
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-commands-server-')))
  const repo=name=>{
    const root=join(home,name),git=(...args)=>execFileSync('git',['-C',root,'-c','user.name=T','-c','user.email=t@localhost','-c','commit.gpgsign=false',...args])
    fs.mkdirSync(root+'/.claude/skills/'+name+'-skill',{recursive:true})
    fs.writeFileSync(root+'/.claude/skills/'+name+'-skill/SKILL.md','---\ndescription: '+name+' 전용\n---\n')
    git('init','-q');git('add','-A');git('commit','-qm','x')
    return root
  }
  const cwd=repo('first'),second=repo('second')
  fs.mkdirSync(home+'/.codex/skills/tidy',{recursive:true})
  fs.writeFileSync(home+'/.codex/skills/tidy/SKILL.md','---\ndescription: 정리\n---\n')
  const init=JSON.stringify({type:'system',subtype:'init',slash_commands:['dataviz','compact','doctor'],skills:['anthropic-skills:pdf'],terminal_slash_commands:['doctor']})
  const script=(name,answers)=>fs.writeFileSync(join(home,name),`#!/bin/sh
case "$1 $2" in
${answers}
esac
for last; do :; done
printf '%s' "$last" > "${home}/${name}.prompt.tmp" && mv "${home}/${name}.prompt.tmp" "${home}/${name}.prompt"
printf '%s ' "$@" > "${home}/${name}.args"
${name==='claude'?`echo '${init}'
echo '{"type":"result","subtype":"success","result":"claude done"}'`:`echo '{"type":"item.completed","item":{"type":"agent_message","text":"codex done"}}'`}
`,{mode:0o700})
  script('claude',`"auth status") echo '{"loggedIn":true,"subscriptionType":"max"}'; exit;;
--version*|--help*) echo 2.1.358; exit;;`)
  script('codex',`"login status") echo "Logged in using ChatGPT"; exit;;
app-server*|debug*|--version*|--help*|models*) exit 1;;`)
  const store=home+'/.anthias/'+Buffer.from(cwd).toString('base64url')
  fs.mkdirSync(store,{recursive:true})
  fs.writeFileSync(store+'/projects.json',JSON.stringify({selected:'default',items:[{id:'default',name:'first',root:cwd},{id:'two',name:'second',root:second}]}))
  const port=await freePort(),base='http://127.0.0.1:'+port,outside='http://127.0.0.1:'+(port+1)
  const proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{cwd,stdio:'ignore',
    env:{HOME:home,TMPDIR:home,PATH:home+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}})
  t.after(()=>{proc.kill();fs.rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:50})})
  const request=async(path,{body,view,secret,status=body?202:200}={})=>{
    const root=secret?outside:base
    const res=await fetch(root+path,{method:body?'POST':'GET',body:body&&JSON.stringify(body),headers:{origin:root,'content-type':'application/json',
      ...(view?{'x-anthias-view':view}:{}),...(secret?{authorization:'Bearer '+secret}:{})}})
    const data=await res.json()
    assert.equal(res.status,status,path+' '+JSON.stringify(data))
    return data
  }
  const until=async(check,label)=>{
    for(let i=0;i<1500;i++){
      const value=await check().catch(()=>null)
      if(value)return value
      await delay(40)
    }
    assert.fail(label)
  }
  await until(async()=>(await request('/state')).available.length===2,'서버 준비 실패')
  const done=(id,view)=>until(async()=>(await request('/state',{view})).jobs.find(j=>j.id===id&&!['실행 중','대기열'].includes(j.status)),'작업이 끝나지 않음')
  return {home,store,request,done,
    async send(body,view){
      const {id}=await request('/jobs',{body:{effort:'low',...body},view})
      return done(id,view)
    },
    prompt:name=>fs.readFileSync(join(home,name+'.prompt'),'utf8'),
    args:name=>fs.readFileSync(join(home,name+'.args'),'utf8')}
}
const names=rows=>rows?.map(row=>row.name)

test('/state는 프로젝트별 명령을 담고, 명령으로 시작한 자동 요청은 그 AI가 받은 그대로 실행한다',unix,async t=>{
  const s=await start(t)
  assert.deepEqual((await s.request('/state')).commands,{Claude:[{name:'first-skill',description:'first 전용'}],Codex:[{name:'tidy',description:'정리'}]})
  assert.deepEqual(names((await s.request('/state',{view:'two'})).commands.Claude),['second-skill'])

  const first=await s.send({mode:'Auto',prompt:'/first-skill  이 부분'})
  assert.equal(first.mode,'Claude')
  assert.deepEqual([...new Set(first.steps.map(step=>step.name))],['Claude'])
  assert(s.prompt('claude').startsWith('/first-skill  이 부분\n\n'),s.prompt('claude').slice(0,80))
  assert.match(s.prompt('claude'),/현재 작업 폴더에서만 개발하세요/)

  // The run named its own commands, for this project only.
  assert.deepEqual(names((await s.request('/state')).commands.Claude),['anthropic-skills:pdf','dataviz','first-skill'])
  assert.deepEqual(names((await s.request('/state',{view:'two'})).commands.Claude),['second-skill'])
  assert.deepEqual(JSON.parse(fs.readFileSync(s.store+'/commands.json')),{projects:{default:{Claude:[{name:'anthropic-skills:pdf'},{name:'dataviz'}]}}})

  assert.equal((await s.send({mode:'Auto',prompt:'$tidy src'})).mode,'Codex')
  assert(s.prompt('codex').startsWith('$tidy src\n\n'))
  // Scheduled and board work has no chosen AI either.
  const {id}=await s.request('/hub',{body:{projectId:'default',action:'card',title:'카드',prompt:'/first-skill 카드'},status:200})
  const run=await s.request('/hub',{body:{projectId:'default',action:'run',id},status:200})
  assert.equal((await s.request('/state')).jobs.find(j=>j.id===run.id).mode,'Claude')
  await s.done(run.id)
  assert(s.prompt('claude').startsWith('/first-skill 카드\n\n'))
  // An AI chosen by name keeps the request, and text that only looks like a command stays an ordinary request.
  assert.equal((await s.send({mode:'Codex',prompt:'/dataviz 차트'})).mode,'Codex')
  assert(s.prompt('codex').endsWith('\n요청\n/dataviz 차트'))
  assert.equal((await s.send({mode:'Auto',prompt:'/api 고쳐 줘'})).mode,'Auto')
})

test('대화의 명령은 읽기 전용으로 실행하고, 꺼진 AI와 보기 전용 키에는 명령을 주지 않는다',unix,async t=>{
  const s=await start(t)
  await s.request('/main-chat',{body:{name:'Claude',model:'',effort:'auto'},status:200})
  const chat=await s.send({chat:true,prompt:'/first-skill 질문'})
  assert.equal(chat.steps[0].name,'Claude')
  assert(s.prompt('claude').startsWith('/first-skill 질문\n\n'))
  assert.match(s.args('claude'),/--tools Read,Glob,Grep /)

  await s.request('/grant',{body:{action:'request'},status:200})
  const {key,grant}=await s.request('/state')
  assert.equal((await s.request('/state',{secret:key})).commands,undefined)
  assert.deepEqual(names((await s.request('/state',{secret:grant.secret})).commands.Codex),['tidy'])

  await s.request('/providers',{body:{action:'toggle',name:'Claude',enabled:false},status:200})
  assert.deepEqual(Object.keys((await s.request('/state')).commands),['Codex'])
})
