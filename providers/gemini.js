const PLAN_READS='이 실행에서는 터미널 명령이 거부됩니다. 파일을 보거나 검색할 때는 터미널 대신 파일 읽기·검색 도구만 쓰세요.\n'

export default {
  cmd:'agy',
  args:readOnly=>['--sandbox','--mode',readOnly?'plan':'accept-edits','--print-timeout','1800s','-p'],
  flags:({model,effort})=>['--output-format','stream-json','--effort',effort,...(model?['--model',model+'-'+effort]:[])],
  testArgs:['--sandbox','--mode','plan','--print-timeout','8s','-p'],
  prompt(prompt,cwd,options){
    if(options.noTools)return prompt
    // Plan mode refuses terminal commands and then ends the turn without an answer, so point it at its file tools.
    return options.chat&&!options.explain?PLAN_READS+prompt:
      '작업 루트는 현재 디렉터리입니다. 파일 도구에는 상대 경로를 사용하고 절대 경로가 필요하면 다음 루트를 정확히 복사하세요. '+cwd+'\n'+prompt
  },
  consume(state,event,log){
    const step=event.step_update
    if(step&&step.step_type!=='user_input'&&['ACTIVE','DONE'].includes(step.state)){
      const id=step.step_index+':'+step.state
      if(id!==state.lastStep){
        state.lastStep=id
        log((step.step_type==='agent_response'?'응답 작성':'작업 단계')+(step.state==='ACTIVE'?' 중':' 종료'))
      }
    }
    const e=event.event==='result'?event.result:event
    if(!e?.status)return
    state.final=true
    state.failed=!!e.is_error||e.status!=='SUCCESS'
    state.text=e.result||e.response||e.error?.message||e.error
    if(Array.isArray(e.denied_actions)&&e.denied_actions.length){
      state.failed=state.denied=true
      const labels=new Map([['command','터미널 명령'],['write_file','파일 쓰기'],['read_file','파일 읽기']])
      const denied=e.denied_actions.map(a=>labels.get(a?.action)||'도구 호출').join(', ')
      state.text='CLI가 '+denied+' 권한을 거부했습니다. '+(typeof state.text==='string'?state.text.slice(0,12000):'')
    }
    if(e.usage){
      state.usage={...e.usage}
      if(Number.isSafeInteger(e.usage.total_tokens))state.usage.input_tokens=e.usage.total_tokens-e.usage.output_tokens
    }
  }
}
