import {estimate} from '../../public/planner.js'
import {adapters} from '../../providers/index.js'

export function argumentsFor(name,selection){
  return adapters[name].flags(selection)
}

export function outputReader(name,model,log=()=>{},strict=false,reportTokens,reportCommands){
  const adapter=adapters[name]
  const state={failed:false,final:false}
  let buffer='',started=false,stream=strict||!adapter.legacyPlain
  function event(line){
    let parsed
    try{parsed=JSON.parse(line)}catch{return}
    if(parsed&&typeof parsed==='object')adapter.consume(state,parsed,log,reportTokens,reportCommands)
  }
  return {
    push(chunk){
      buffer+=chunk
      if(adapter.legacyPlain&&!started&&buffer.trim()){
        started=true
        stream||=buffer.trimStart().startsWith('{')
        log('응답 수신 중')
      }
      if(stream){
        const lines=buffer.split('\n')
        buffer=lines.pop()
        for(const l of lines)event(l)
      }
      if(buffer.length>4000000)buffer=buffer.slice(-4000000)
    },
    finish(){
      if(started)log('응답 수신 완료')
      if(!stream)return {text:buffer.trim().slice(-16000),failed:false}
      event(buffer)
      if(!state.final)return {text:'CLI 응답 분석 실패',failed:true}
      const {text,failed,usage,cost}=state
      const result={text:typeof text==='string'?text.slice(-16000):'',failed}
      if(state.denied)result.denied=true
      if(state.model)result.model=state.model
      if(!usage)return result
      const cached=usage.cached_input_tokens??usage.cache_read_tokens??usage.cache_read_input_tokens??0
      const write=usage.cache_write_input_tokens??usage.cache_creation_input_tokens??0
      const output=usage.output_tokens
      if(![usage.input_tokens,output,cached,write].every(n=>Number.isSafeInteger(n)&&n>=0))return result
      const input=adapter.cacheSeparate?usage.input_tokens+cached+write:usage.input_tokens
      if(!Number.isSafeInteger(input))return result
      const counts={input,output,cached,write,reasoning:usage.reasoning_output_tokens??usage.thinking_tokens}
      result.usage={...counts,usd:cost??estimate(model,counts),source:cost!=null?'CLI':'API'}
      return result
    }
  }
}
