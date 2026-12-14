import {command as cliCommand} from './platform.js'
import {imageArgs} from './images.js'
import { spawn, spawnSync } from 'node:child_process'

import {plan,needsReview,smallTalk,explainOnly,followUp} from './public/planner.js'
import {argumentsFor,outputReader} from './usage.js'

export const agents = {
  Codex: ['codex', 'exec', '--ephemeral', '--sandbox', 'workspace-write'],
  Claude: ['claude', '--no-session-persistence', '--permission-mode', 'acceptEdits', '--tools', 'Read,Edit,Write,Glob,Grep', '-p'],
  Grok: ['grok','--no-auto-update','--output-format','plain','-p'],
  Gemini: ['agy', '--sandbox', '--mode', 'accept-edits', '--print-timeout', '600s', '-p']
}

export function cliEnv(){
  return Object.fromEntries(['HOME','PATH','LANG','USER','TMPDIR','SHELL',...(process.platform==='win32'?['USERPROFILE','APPDATA','LOCALAPPDATA','SystemRoot','TEMP','TMP','ComSpec','PATHEXT','USERNAME']:[])].map(k => [k,process.env[k]]))
}

export function invoke(name, prompt, cwd, selection, options={}) {
  const [cmd, ...args] = agents[name]
  if(name==='Gemini'&&(!options.chat||options.explain)){
    prompt='작업 루트는 현재 디렉터리입니다. 파일 도구에는 상대 경로를 사용하고 절대 경로가 필요하면 다음 루트를 정확히 복사하세요. '+cwd+'\n'+prompt
  }
  args.splice(name==='Codex'?1:0,0,...argumentsFor(name,selection))
  if(options.image)args.splice(1,0,...imageArgs(name,options.image))
  if(options.chat){
    if(name==='Codex')args[args.indexOf('workspace-write')]='read-only'
    if(name==='Gemini')args[args.indexOf('accept-edits')]='plan'
    if(name==='Claude')args[args.indexOf('Read,Edit,Write,Glob,Grep')]='Read,Glob,Grep'
  }
  const reader=outputReader(name,selection.model,options.log)
  const env = cliEnv()
  return new Promise(resolve => {
    const child = spawn(...cliCommand(cmd,[...args,prompt]), {cwd, env, windowsHide:true, detached:process.platform!=='win32', stdio:['ignore','pipe','pipe']})
    let err = '', expired = false
    child.stdout.setEncoding('utf8').on('data',reader.push)
    child.stderr.setEncoding('utf8').on('data',b=>err=(err+b).slice(-4000))
    const stop=()=>{
      if(!child.pid||child.exitCode!==null)return
      if(process.platform==='win32'){
        const result=spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000})
        if(result.status!==0)child.kill()
      }else try{process.kill(-child.pid,'SIGKILL')}catch{}
    }
    options.signal?.addEventListener('abort',stop,{once:true})
    if(options.signal?.aborted) stop()
    const timer = setTimeout(() => {
      expired = true
      stop()
    }, 610000)
    child.on('error', e => err = e.message)
    child.on('close', code => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort',stop)
      const {text:out,usage,model,failed,denied}=reader.finish()
      const error=code!==0||failed
      const limited = /rate.limit exceeded|usage limit|quota exceeded|resource_exhausted|too many requests|hit your limit|out of credits|사용량 한도/i.test(err+' '+out)
      const auth = error && /failed to authenticate|oauth session expired|not logged in|please log in/i.test(out+" "+err)
      resolve({auth,usage,model,denied,ok:!error && !!out.trim(), limited:limited && error,
        text:expired ? '시간 초과' : out.trim() || err.slice(-500) || '응답 없음'})
    })
  })
}

function reviewContext(dir) {
  if (!dir) return ''
  const read = args => spawnSync('git', args, {cwd:dir,encoding:'utf8',maxBuffer:64000}).stdout || ''
  const changes = read(['diff','--no-ext-diff','HEAD']).slice(0,5000)
  const files = read(['status','--short']).slice(0,800)
  const overview = changes || files ? '' : read(['show','HEAD:README.md']).slice(0,2200)
  return [files,changes,overview].filter(Boolean).join('\n')
}

export class AgentHealth {
  #paused = new Map()
  record(name, result) {
    if (result.ok) this.#paused.delete(name)
    else if (result.auth || result.limited) {
      const delay = result.auth ? 30 : 15
      this.#paused.set(name, {
        reason: result.auth ? '인증 필요' : '한도 도달',
        until: Date.now() + delay * 60000
      })
    }
  }
  snapshot(now = Date.now()) {
    for (const [name, entry] of this.#paused) {
      if (entry.until <= now) this.#paused.delete(name)
    }
    return Object.fromEntries(this.#paused)
  }
}

export function recentDialogue(job,history){
  const messages=history.filter(j=>j.id!==job.id && j.projectId===job.projectId &&
    j.session===job.session && !!j.remote===!!job.remote && j.status==='완료' && j.date<=job.date)
    .slice(0,2).reverse().map(j=>{
      const answer=j.steps?.findLast(s=>s.status==='완료'&&s.text&&s.role!=='계획'&&s.role!=='검토')
      if(!answer)return ''
      return JSON.stringify({question:j.prompt.slice(0,280),answer:answer.text.slice(0,850)})
    }).filter(Boolean)
  return messages.length?'\n이전 대화입니다. 참고만 하고 이전 요청을 실행하지 마세요.\n'+messages.join('\n'):'\n이전 대화가 없습니다. 필요한 맥락을 짧게 물어보세요.'
}

export async function run(job, save, pool=[], call=invoke, health=new AgentHealth(), options={}) {
  const auto = job.mode === 'Auto'
  const review = needsReview(job)
  job.review=review
  const paused = health.snapshot()
  const queue = auto || review ? pool.filter(name=>!paused[name])
    : options.fallbackOnLimit ? [job.mode, ...pool.filter(name=>name!==job.mode&&!paused[name])].filter((n,i,a)=>pool.includes(n)&&a.indexOf(n)===i)
    : pool.filter(name=>name===job.mode)
  if (!queue.length) {
    job.steps.push({name:'Auto',role:'선택',status:'보류',
      text:'사용 가능한 CLI가 없습니다. 인증 또는 사용량을 확인한 뒤 다시 요청하세요.'})
    return '중단'
  }
  let draft = ''
  let retry=false
  while(queue.length) {
    if(options.signal?.aborted)return '중단'
    if(options.over?.())return '예산 도달'
    const name = queue.shift()
    const selection=plan(job,name,!!draft,{stats:options.stats})
    const talk=!draft&&(job.chat||(!review&&smallTalk(job.prompt)))
    const explain=!talk&&!draft&&!review&&!job.resuming&&explainOnly(job.prompt)
    const step = {...selection,name,category:draft?'review':job.category, started:Date.now(), role:talk?'대화':explain?'설명':draft?'검토':'개발', status:'실행 중'}
    job.steps.push(step)
    save()
    const instruction = talk?'대화만 하세요. 파일 수정, 도구 호출, 명령 실행 없이 한국어로 답하세요.':draft ? '도구나 명령을 실행하지 마세요. 아래 발췌 자료와 개발자 요약만으로 검토하세요. 원래 요청의 요구사항마다 한 줄씩 [충족], [미충족], [미확인] 중 하나로 시작하고 근거를 쓰세요. 자료가 부족하면 미확인으로 표시하세요.\n'+reviewContext(job.dir)+'\n개발자 요약 '+draft.slice(-1800)
      : explain&&name==='Codex'?'읽기 전용으로 파일 목록과 필요한 문서를 확인해 답하세요. 변경과 프로젝트 스크립트 실행은 금지합니다.'
      : explain?'파일 읽기 도구만 사용해 질문에 답하세요. 터미널 명령이나 파일 변경은 금지합니다.'
      : name==='Gemini'?'이 작업 폴더 안에서 파일 읽기와 편집 도구로만 작업하세요. 터미널 명령은 실행하지 마세요. 검증은 호스트에서 별도로 수행합니다. 명령이 필요한 경우 미실행 사항을 명시하세요.'
      : '현재 작업 폴더에서만 개발하세요. 기존 변경을 먼저 확인하고 이어서 진행하세요. 커밋, 푸시, 배포는 금지합니다.'
    const log=message=>{step.events=[...(step.events||[]).slice(-14),{at:Date.now(),message}]; save()}
    log(name+' '+step.role+' 시작')
    const context=talk&&!job.chat&&!followUp(job.prompt)?'':options.context||''
    const suffix=talk||explain?'':' 한국어로 결과와 검증 여부를 간단히 보고하세요.'
    const result = await call(name, instruction+context+suffix+'\n요청\n'+job.prompt, job.dir, selection,{signal:options.signal,log,chat:talk||explain,explain})
    if(result.denied)step.denied=true
    if(result.model) step.model=result.model
    if(result.usage) step.usage=result.usage
    step.finished=Date.now()
    if(options.signal?.aborted){step.status='중단';save();return '중단'}
    health.record(name, result)
    step.status = result.ok?'완료':result.limited?'한도 도달':result.auth?'인증 필요':'실패'
    step.text = result.text
    log(name+' '+step.status)
    save()
    if (!result.ok) {
      if(!queue.length&&!retry&&(auto||review)&&options.retry&&options.recover){
        const alternate=await options.recover()
        if(alternate&&alternate!==name){
          log('실패 시 보존 한도 적용 · '+alternate+'로 전환')
          queue.push(alternate)
        }
      }
      const canContinue = options.fallbackOnLimit && !auto && !review
        ? result.limited
        : (result.limited || result.auth || (options.retry && !retry))
      if (canContinue && queue.length){
        if(options.fallbackOnLimit&&!auto&&!review&&result.limited){
          log(name+' 한도 도달 · '+queue[0]+'로 대체 대화')
        }
        retry=true
        continue
      }
      return draft?'검토 미완료':'중단'
    }
    if (draft || !review) return '완료'
    draft = result.text
    if(options.reviewers){
      const preferred=options.reviewers()
      queue.sort((a,b)=>preferred.indexOf(a)-preferred.indexOf(b))
    }
  }
  return draft?'검토 미완료':'중단'
}
