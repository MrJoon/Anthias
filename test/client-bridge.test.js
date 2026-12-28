import test from 'node:test'
import assert from 'node:assert/strict'
import {clientLabel,detectClient,parseArgs,resolveClient,runBridge} from '../bridge.mjs'

const id='11111111-2222-4333-8444-555555555555'
const secret='super-secret-token-do-not-send'
const home='/Users/private-home'
const done={id,projectId:'p',session:'기본',status:'완료',mode:'Codex',date:1,steps:[{name:'Codex',role:'개발',status:'완료',text:'끝'}]}

test('detectClient는 호출 도구와 에이전트만 읽고 다른 환경 값은 쓰지 않는다',()=>{
  assert.deepEqual(detectClient({TERM_PROGRAM:'Orca',CLAUDECODE:'1',ANTHIAS_KEY:secret,HOME:home}),{app:'Orca',agent:'Claude Code'})
  assert.deepEqual(detectClient({ORCA_APP_VERSION:'1.2.3',AI_AGENT:'claude-code_2-1-347_agent'}),{app:'Orca',agent:'Claude Code'})
  assert.deepEqual(detectClient({CURSOR_TRACE_ID:'trace-1',CURSOR_AGENT:'1',PATH:home}),{app:'Cursor',agent:'Cursor Agent'})
  assert.deepEqual(detectClient({TERM_PROGRAM:'vscode',CURSOR_LAYOUT:'agent',CODEX_SANDBOX:'1'}),{app:'Cursor',agent:'Codex'})
  assert.deepEqual(detectClient({TERM_PROGRAM:'vscode',CODEX_HOME:home+'/.codex'}),{app:'VS Code',agent:'Codex'})
  assert.deepEqual(detectClient({TERM_PROGRAM:'Apple_Terminal',HOME:home}),{app:'Terminal',agent:''})
  assert.deepEqual(detectClient({TERMINAL_EMULATOR:'JetBrains-JediTerm',GEMINI_CLI:'1'}),{app:'JetBrains',agent:'Gemini CLI'})
  assert.deepEqual(detectClient({TERM_PROGRAM:'WarpTerminal',AI_AGENT:'codex_1'}),{app:'Warp',agent:'Codex'})
  assert.deepEqual(detectClient({AI_AGENT:home+'/agent'}),{app:'Terminal',agent:''})
  assert.deepEqual(detectClient({ANTHIAS_CLIENT:'Cursor/Claude Code',TERM_PROGRAM:'Orca',CLAUDECODE:'1'}),{app:'Cursor',agent:'Claude Code'})
  assert.deepEqual(resolveClient('Warp/Codex',{ANTHIAS_CLIENT:'Orca',TERM_PROGRAM:'Orca'}),{app:'Warp',agent:'Codex'})
  assert.equal(clientLabel({app:'Orca',agent:'Claude Code'}),'Orca · Claude Code')
  assert.equal(clientLabel({app:'Terminal',agent:''}),'Terminal')
  assert.equal(parseArgs(['ask','--client','Cursor/Cursor Agent','요청']).client,'Cursor/Cursor Agent')
})

async function bridge(args,{env={},jobs=[done]}={}){
  let out='',err='',body
  const code=await runBridge(args,{
    baseUrl:'http://127.0.0.1:4317',apiKey:'',localKey:'',worker:false,env,sleep:async()=>{},
    stdout:{write:text=>{out+=text}},stderr:{write:text=>{err+=text}},
    fetchImpl:async(url,init)=>{
      const path=new URL(url).pathname
      if(path==='/state')return Response.json({projectId:'p',project:'test',available:['Codex'],jobs})
      if(path==='/jobs'){
        body=JSON.parse(init.body)
        return Response.json({id},{status:202})
      }
      if(path==='/sessions/memory'){
        body=JSON.parse(init.body)
        return Response.json({ok:true,entry:{decisions:[],openIssues:[],turns:[{}]}})
      }
      return Response.json({},{status:404})
    }
  })
  return {code,out,err,body}
}

test('ask와 sync는 client 라벨만 보내고 다른 환경 값은 넣지 않는다',async()=>{
  const env={TERM_PROGRAM:'Orca',CLAUDECODE:'1',ANTHIAS_KEY:secret,HOME:home,LEAK_PATH:home+'/secret'}
  const asked=await bridge(['ask','--mode','Auto','--json','고쳐 줘'],{env})
  assert.equal(asked.code,0,asked.err)
  assert.equal(asked.body.source,'orca')
  assert.deepEqual(asked.body.client,{app:'Orca',agent:'Claude Code'})
  assert.doesNotMatch(JSON.stringify(asked.body),new RegExp(secret+'|private-home|LEAK_PATH'))

  const flagged=await bridge(['ask','--client','VS Code/Codex','--mode','Auto','--json','고쳐 줘'],{env})
  assert.equal(flagged.code,0,flagged.err)
  assert.deepEqual(flagged.body.client,{app:'VS Code',agent:'Codex'})

  const synced=await bridge(['sync','--reply','기록','--json'],{env:{TERM_PROGRAM:'Apple_Terminal',CODEX_MANAGED_BY_NPM:'1',HOME:home}})
  assert.equal(synced.code,0,synced.err)
  assert.deepEqual(synced.body.client,{app:'Terminal',agent:'Codex'})
  assert.doesNotMatch(JSON.stringify(synced.body),/private-home/)
})

test('sessions와 status는 저장된 client 라벨을 출력한다',async()=>{
  const job={...done,client:{app:'Cursor',agent:'Cursor Agent'}}
  const listed=await bridge(['sessions'],{jobs:[job]})
  assert.equal(listed.code,0,listed.err)
  assert.match(listed.out,/Cursor · Cursor Agent/)
  const json=JSON.parse((await bridge(['sessions','--json'],{jobs:[job]})).out)
  assert.deepEqual(json[0].client,{app:'Cursor',agent:'Cursor Agent'})

  const status=await bridge(['status',id],{jobs:[job]})
  assert.equal(status.code,0,status.err)
  assert.match(status.out,/요청한 곳 · Cursor · Cursor Agent/)
  const payload=JSON.parse((await bridge(['status',id,'--json'],{jobs:[job]})).out)
  assert.deepEqual(payload.client,{app:'Cursor',agent:'Cursor Agent'})
})
