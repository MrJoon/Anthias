import {estimate} from './public/planner.js'

export function argumentsFor(name,{model,effort}){
  if(name==='Codex')return ['--json','--model',model,'-c','model_reasoning_effort="'+effort+'"']
  if(name==='Grok')return []
  const flags=['--output-format','stream-json','--effort',effort]
  if(name==='Claude') flags.push('--verbose')
  if(name==='Gemini') flags.push('--model',model+'-'+effort)
  return flags
}

export function outputReader(name,model,log=()=>{}){
  let buffer='', text='', usage, cost, failed=false, reported
  let finalResult, lastStep, denied, grokStarted=false
  function event(line){
    try{
      const e=JSON.parse(line)
      if(name==='Claude'){
        if(e.type==='result'||(!e.type&&typeof e.result==='string'))finalResult=e
        else if(e.type==='assistant'&&Array.isArray(e.message?.content)){
          for(const part of e.message.content){
            if(part.type==='tool_use'){
              const labels=new Map([['Read','파일 읽기'],['Write','파일 작성'],['Edit','파일 수정'],['Glob','파일 검색'],['Grep','내용 검색']])
              log((labels.get(part.name)||'도구 호출')+' 요청')
            }else if(part.type==='text')log('응답 작성')
          }
        }else if(e.type==='user'&&Array.isArray(e.message?.content)){
          for(const part of e.message.content)if(part.type==='tool_result')log(part.is_error?'도구 실행 실패':'도구 실행 완료')
        }
        return
      }
      if(name==='Gemini'){
        if(e.event==='result')finalResult=e.result
        else if(e.status)finalResult=e
        const step=e.step_update
        if(step && step.step_type!=='user_input' && ['ACTIVE','DONE'].includes(step.state)){
          const id=step.step_index+':'+step.state
          if(id!==lastStep){
            lastStep=id
            log((step.step_type==='agent_response'?'응답 작성':'작업 단계')+(step.state==='ACTIVE'?' 중':' 종료'))
          }
        }
        return
      }
      if(e.type==='item.started'||e.type==='item.completed'){
        const label=({command_execution:'명령 실행',file_change:'파일 변경',agent_message:'응답 작성',mcp_tool_call:'도구 호출'})[e.item?.type]
        if(label)log(label+(e.type==='item.started'?' 중':' 종료'))
      }
      if(e.type==='turn.completed') usage=e.usage
      if(e.type==='item.completed'&&e.item?.type==='agent_message') text=e.item.text
      if(e.type==='turn.failed'){failed=true;text=e.error?.message||'요청 실패'}
      if(e.type==='error') text=e.message
    }catch{}
  }
  return {
    push(chunk){
      buffer+=chunk
      if(name!=='Grok'){
        const lines=buffer.split('\n')
        buffer=lines.pop()
        for(const l of lines)event(l)
      }else if(!grokStarted&&String(chunk||'').trim()){
        grokStarted=true
        log('응답 수신 중')
      }
      if(buffer.length>4000000)buffer=buffer.slice(-4000000)
    },
    finish(){
      if(name==='Grok'){
        if(grokStarted)log('응답 수신 완료')
        return {text:buffer.trim().slice(-16000),failed:false}
      }
      if(name==='Codex')event(buffer)
      else {
        try {
          event(buffer)
          const e=finalResult
          if(!e)throw new Error('결과 누락')
          failed=!!e.is_error || (name==='Gemini'&&e.status!=='SUCCESS')
          text=e.result||e.response||e.error?.message||e.error
          if(name==='Gemini'&&e.denied_actions?.length){
            failed=true
            denied=e.denied_actions.map(a=>({command:'터미널 명령',write_file:'파일 쓰기',read_file:'파일 읽기'})[a?.action]||'도구 호출').join(', ')
            text='CLI가 '+denied+' 권한을 거부했습니다. '+(typeof text==='string'?text.slice(0,12000):'')
          }
          usage=e.usage
          if(name==='Claude'){
            const names=Object.keys(e.modelUsage||{})
            reported=names.join(', ')||undefined
            if(Number.isFinite(e.total_cost_usd)) cost=e.total_cost_usd
          }
        }catch{failed=true;text=name==='Claude'||buffer.trim().startsWith('{')?'CLI 응답 분석 실패':buffer}
      }
      const result={text:typeof text==='string'?text.slice(-16000):'',failed}
      if(denied)result.denied=true
      if(reported)result.model=reported
      if(!usage||!Number.isSafeInteger(usage.input_tokens)||!Number.isSafeInteger(usage.output_tokens))return result
      const cached=usage.cached_input_tokens??usage.cache_read_tokens??usage.cache_read_input_tokens??0
      const write=usage.cache_write_input_tokens??usage.cache_creation_input_tokens??0
      const output=usage.output_tokens
      const input=name==='Claude'?usage.input_tokens+cached+write:
        name==='Gemini'&&Number.isSafeInteger(usage.total_tokens)?usage.total_tokens-output:usage.input_tokens
      const counts={input,output,cached,write,reasoning:usage.reasoning_output_tokens??usage.thinking_tokens}
      result.usage={...counts,usd:cost??estimate(model,counts),source:cost!=null?'CLI':'API'}
      return result
    }
  }
}
