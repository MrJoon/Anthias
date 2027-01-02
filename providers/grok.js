export default {
  cmd:'grok',
  args:(readOnly,options={})=>options?.noTools
    ?['--permission-mode','plan','--tools','','--no-auto-update','--output-format','stream-json','-p']
    :[...(readOnly?[]:['--allow','Edit(./**)','--allow','Write(./**)']),
      '--no-auto-update','--output-format','stream-json','-p'],
  flags:()=>[],
  testArgs:['--no-auto-update','--output-format','plain','--max-turns','1','-p'],
  cacheSeparate:true,
  legacyPlain:true,
  consume(state,e,log){
    if(e.type==='result'){
      state.final=true
      state.failed=!!e.is_error||!!e.subtype&&e.subtype!=='success'
      state.text=e.result||e.response||e.error?.message||e.error
      const u=e.usage
      if(u)state.usage={input_tokens:u.inputTokens,output_tokens:u.outputTokens,
        cache_read_tokens:u.cacheReadTokens,cache_write_input_tokens:u.cacheWriteTokens,reasoning_output_tokens:u.reasoningTokens}
    }else if(e.type==='system'&&typeof e.model==='string')state.model=e.model
    else if(e.type==='tool_call'){
      const labels={readToolCall:'파일 읽기',writeToolCall:'파일 작성',editToolCall:'파일 수정',searchToolCall:'내용 검색'}
      const label=Object.entries(labels).find(([k])=>e.tool_call?.[k])?.[1]||'도구 실행'
      if(e.subtype==='started'||e.subtype==='completed')log(label+(e.subtype==='started'?' 중':' 종료'))
    }
  }
}
