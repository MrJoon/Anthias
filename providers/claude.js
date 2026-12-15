export default {
  cmd:'claude',
  args:readOnly=>['--no-session-persistence','--permission-mode','acceptEdits','--tools',
    readOnly?'Read,Glob,Grep':'Read,Edit,Write,Glob,Grep','-p'],
  flags:({effort})=>['--output-format','stream-json','--effort',effort,'--verbose'],
  testArgs:['--no-session-persistence','--tools','','--max-turns','1','-p'],
  statusArgs:['auth','status','--json'],
  status(raw,quota,tested){
    let account
    try{account=JSON.parse(raw)}catch{}
    if(!account?.loggedIn)return '로그인 필요'
    return tested||quota||/^(pro|max|team|enterprise)$/i.test(account.subscriptionType||'')?'사용 가능':'확인 필요'
  },
  cacheSeparate:true,
  consume(state,e,log){
    if(e.type==='result'||(!e.type&&typeof e.result==='string')){
      state.final=true
      state.failed=!!e.is_error||!!e.subtype&&e.subtype!=='success'
      state.text=e.result||e.response||e.error?.message||e.error
      if(e.permission_denials?.length){
        state.failed=state.denied=true
        state.text='CLI가 도구 권한을 거부했습니다. '+(typeof state.text==='string'?state.text:'')
      }
      state.usage=e.usage
      state.model=Object.keys(e.modelUsage||{}).join(', ')||undefined
      if(Number.isFinite(e.total_cost_usd))state.cost=e.total_cost_usd
    }else if(e.type==='assistant'&&Array.isArray(e.message?.content)){
      for(const part of e.message.content){
        if(part.type==='tool_use'){
          const labels=new Map([['Read','파일 읽기'],['Write','파일 작성'],['Edit','파일 수정'],['Glob','파일 검색'],['Grep','내용 검색']])
          log((labels.get(part.name)||'도구 호출')+' 요청')
        }else if(part.type==='text')log('응답 작성')
      }
    }else if(e.type==='user'&&Array.isArray(e.message?.content)){
      for(const part of e.message.content)if(part.type==='tool_result')log(part.is_error?'도구 실행 실패':'도구 실행 완료')
    }
  }
}
