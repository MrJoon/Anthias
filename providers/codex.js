export default {
  cmd:'codex',
  args:(readOnly,options={})=>options?.noTools
    ?['exec','--ephemeral','--sandbox','read-only','--disable','shell_tool','--disable','unified_exec','--disable','apps','--disable','plugins','--disable','view_image','--disable','hooks']
    :['exec','--ephemeral','--sandbox',readOnly?'read-only':'workspace-write'],
  // Codex refuses to start outside a Git repository unless it is told that this is intended.
  outsideRepoArgs:['--skip-git-repo-check'],
  flagIndex:1,
  flags:({model,effort})=>['--json',...(model?['--model',model]:[]),'-c','model_reasoning_effort="'+effort+'"'],
  statusArgs:['login','status'],
  status:(raw,quota)=>quota||/logged in/i.test(raw||'')?'사용 가능':'로그인 확인 필요',
  consume(state,e,log){
    if(e.type==='item.started'||e.type==='item.completed'){
      const label=({command_execution:'명령 실행',file_change:'파일 변경',agent_message:'응답 작성',mcp_tool_call:'도구 호출'})[e.item?.type]
      if(typeof label==='string')log(label+(e.type==='item.started'?' 중':' 종료'))
    }
    if(e.type==='turn.completed')state.usage=e.usage
    if(e.type==='item.completed'&&e.item?.type==='agent_message'){
      state.failed=false
      state.text=e.item.text
      state.final=true
    }
    if(e.type==='turn.failed'||e.type==='error'){
      state.failed=true
      state.text=e.error?.message||e.message||'요청 실패'
      state.final=true
    }
  }
}
