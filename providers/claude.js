// Cache reads barely move the subscription limit, so they do not count toward a mid-task reading.
function tokens(usage){
  const counts=[usage?.input_tokens,usage?.output_tokens,usage?.cache_creation_input_tokens??0]
  if(!counts.every(n=>Number.isSafeInteger(n)&&n>=0))return 0
  const total=counts.reduce((sum,count)=>sum+count,0)
  return Number.isSafeInteger(total)?total:0
}

// Edit jobs may run commands such as tests, but only inside the OS sandbox: writes stay in the work folder,
// outbound network is blocked, and local ports may open so server tests can run instead of hanging.
export const SANDBOX=JSON.stringify({sandbox:{enabled:true,autoAllowBashIfSandboxed:true,allowUnsandboxedCommands:false,network:{allowLocalBinding:true}}})

// Commands of the interactive screen. They do nothing useful in a one-shot run, or Anthias has its own control for them.
const INTERACTIVE=new Set(['clear','compact','model','config','color','effort','fast','focus','heapdump','init','mcp','import','rename',
  'agents','auto-mode-setup','autocompact','output-style','reload-skills','reload-plugins','doctor','usage','usage-credits','extra-usage',
  'insights','recap','list-agents','team-onboarding','context','login','logout','resume','exit','help','status','cost','theme','vim','ide',
  'hooks','permissions','memory','add-dir','terminal-setup','advisor','goal','workflow-launch-exec'])
export const interactive=name=>name.startsWith('__')||INTERACTIVE.has(name.toLowerCase())
// The commands and skills the first event of a run names, without those that need the terminal.
export function commandNames(event){
  const names=value=>Array.isArray(value)?value.filter(name=>typeof name==='string'):[]
  const terminal=new Set(names(event.terminal_slash_commands))
  return [...new Set([...names(event.skills),...names(event.slash_commands)])].filter(name=>!terminal.has(name)&&!interactive(name))
}

export default {
  cmd:'claude',
  args:(readOnly,options={})=>options?.noTools
    ?['--no-session-persistence','--permission-mode','acceptEdits','--tools','','--max-turns','1','-p']
    :readOnly
    ?['--no-session-persistence','--permission-mode','acceptEdits','--tools','Read,Glob,Grep','-p']
    :['--no-session-persistence','--permission-mode','acceptEdits','--tools','Read,Edit,Write,Glob,Grep,Bash','--settings',SANDBOX,'-p'],
  flags:({model,effort})=>['--output-format','stream-json','--effort',effort,'--verbose',...(model?['--model',model]:[])],
  testArgs:['--no-session-persistence','--tools','','--max-turns','1','-p'],
  statusArgs:['auth','status','--json'],
  status(raw,quota,tested){
    let account
    try{account=JSON.parse(raw)}catch{}
    if(!account?.loggedIn)return '로그인 필요'
    return tested||quota||/^(pro|max|team|enterprise)$/i.test(account.subscriptionType||'')?'사용 가능':'확인 필요'
  },
  cacheSeparate:true,
  consume(state,e,log,reportTokens,reportCommands){
    if(e.type==='result'||(!e.type&&typeof e.result==='string')){
      state.final=true
      state.failed=!!e.is_error||!!e.subtype&&e.subtype!=='success'
      state.text=e.result||e.response||e.error?.message||e.error
      // Sandboxed commands run without asking, so a denied Bash call is a request to leave the sandbox.
      // Refusing it is the sandbox working; the step's own result still decides success.
      const denials=(e.permission_denials||[]).filter(d=>d?.tool_name!=='Bash')
      if(e.permission_denials?.length>denials.length)state.sandboxRefused=e.permission_denials.length-denials.length
      if(denials.length){
        state.failed=state.denied=true
        state.text='CLI가 도구 권한을 거부했습니다. '+(typeof state.text==='string'?state.text:'')
      }
      if(reportTokens)reportTokens(Math.max(0,tokens(e.usage)-(state.streamTokens||0)),false)
      state.usage=e.usage
      state.model=Object.keys(e.modelUsage||{}).join(', ')||undefined
      if(Number.isFinite(e.total_cost_usd))state.cost=e.total_cost_usd
    }else if(e.type==='system'&&e.subtype==='init')reportCommands?.(commandNames(e))
    else if(e.type==='assistant'&&Array.isArray(e.message?.content)){
      const {id,usage}=e.message
      if(reportTokens&&id&&usage){
        state.messageTokens??=new Map()
        const previous=state.messageTokens.get(id)||0, current=tokens(usage)
        if(current>previous){
          state.messageTokens.set(id,current)
          const delta=current-previous
          state.streamTokens=(state.streamTokens||0)+delta
          reportTokens(delta,true)
        }
      }
      for(const part of e.message.content){
        if(part.type==='tool_use'){
          const labels=new Map([['Read','파일 읽기'],['Write','파일 작성'],['Edit','파일 수정'],['Glob','파일 검색'],['Grep','내용 검색'],['Bash','명령 실행']])
          log((labels.get(part.name)||'도구 호출')+' 요청')
        }else if(part.type==='text')log('응답 작성')
      }
    }else if(e.type==='user'&&Array.isArray(e.message?.content)){
      for(const part of e.message.content)if(part.type==='tool_result')log(part.is_error?'도구 실행 실패':'도구 실행 완료')
    }
  }
}
