import {endpoint,deliver,defaultWebhookEvents as defaults,webhookEvents,notifyTalkWebhook} from './webhooks.js'
import {createHash,randomBytes,randomInt,timingSafeEqual} from 'node:crypto'
import fs from 'node:fs'
import {statusLabel} from '../../public/allocation.js'
import {agents} from '../../providers/index.js'
import {noticeReason} from '../jobs/failure-guidance.js'
import {isTalk} from '../talk/talk.js'
import {detectConversationLanguage,messagesFor,normalizeLanguage,resolveNotifyLanguage} from './notify-language.js'
import {resultSummary} from './result-summary.js'

const minute=60000
function quotaWindow(reading,now){
  return [
    {value:reading?.five,at:reading?.fiveResetAt,label:'5시간'},
    {value:reading?.week,at:reading?.weekResetAt,label:'주간'},
    {value:reading?.planRemaining,at:reading?.planResetAt}
  ].filter(w=>Number.isFinite(w.value)&&(!Number.isFinite(w.at)||w.at>now))
    .sort((a,b)=>a.value-b.value||(b.at||0)-(a.at||0))[0]
}
const blockDuration=24*60*minute
const ipKey=ip=>createHash('sha256').update(ip).digest('hex')
const token=()=>randomBytes(24).toString('base64url')
const match=(a,b)=>typeof a==='string'&&/^\d{8}$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b))
const shortId=v=>typeof v==='string'?v.replace(/[^A-Za-z0-9-]/g,'').slice(0,8):''
const ALIAS_MAX=60
const validAlias=value=>typeof value==='string'&&value.length<=ALIAS_MAX*2&&
  !/[\x00-\x1f\x7f]/.test(value)&&!/https?:\/\//i.test(value)&&value.trim().length<=ALIAS_MAX
const safeLabel=(value,max=ALIAS_MAX)=>{
  if(typeof value!=='string')return ''
  const cleaned=value.replace(/[\x00-\x1f\x7f]+/g,' ').replace(/\s+/g,' ').trim()
  if(!cleaned)return ''
  const chars=Array.from(cleaned)
  return chars.length>max?chars.slice(0,max-1).join('')+'…':cleaned
}
const folderName=value=>{
  if(typeof value!=='string')return ''
  const base=value.trim().replace(/[\\/]+$/,'').split(/[\\/]/).at(-1)||''
  return safeLabel(base)
}
const shownStatuses=['보완 필요','미검증','대체 성공','일부 단계 실패']
const statusIcons={
  '완료':'✅',
  '대체 성공':'✅',
  '검토 필요':'⚠️',
  '보완 필요':'⚠️',
  '미검증':'⚠️',
  '검토 미완료':'⚠️',
  '일부 단계 실패':'⚠️',
  '통합 보류':'⚠️',
  '중단':'⛔',
  '검증 실패':'⛔',
  '시간 종료':'⛔',
  '예산 도달':'⛔',
  '인증 필요':'🔐',
  '승인 대기':'🙋'
}

export class SlackAccess{
  #url=''
  #notifyUrl=''
  kind='slack'
  notifyKind='slack'
  events=defaults
  showProjectSession=false
  resultSummary=false
  projectAlias=''
  #quotaAlerts
  #language=''
  #systemLanguage=''
  #recentPrompts
  #projectFolder
  get separate(){return !!this.#notifyUrl}
  #codes=new Map()
  #attempts=new Map()
  #sessions=new Map()
  #alerts=new Map()
  #notified=new Set()
  #sent=[]
  #version=0
  #blockFile
  constructor(file,send=deliver,now=Date.now,blockFile=file+'.blocks',quotaAlerts=new Map(),options={}){
    this.#quotaAlerts=quotaAlerts
    this.#blockFile=blockFile
    this.#systemLanguage=normalizeLanguage(options?.systemLanguage)
    this.#recentPrompts=options?.recentPrompts
    this.#projectFolder=options?.projectFolder
    let blockRows=[]
    if(fs.existsSync(blockFile)){
      try{blockRows=JSON.parse(fs.readFileSync(blockFile,'utf8'))}catch{blockRows=[]}
      if(!Array.isArray(blockRows))blockRows=[]
      for(const row of blockRows){
        if(!Array.isArray(row))continue
        const [key,until,previous=[]]=row
        if(!Array.isArray(previous))continue
        const times=previous.filter(at=>Number.isFinite(at)&&at>now()-blockDuration&&at<=now())
        if(Number.isFinite(until)&&(until>now()||times.length))this.#attempts.set(key,{times,until})
      }
    }
    this.file=file
    this.send=send
    this.now=now
    this.alerts=false
    this.notifications=false
    this.showProjectSession=false
    this.resultSummary=false
    this.projectAlias=''
    this.mode='off'
    if(fs.existsSync(file)){
      // A corrupt registry degrades to "unregistered" instead of crashing startup.
      let s={}
      try{s=JSON.parse(fs.readFileSync(file,'utf8'))||{}}catch{s={}}
      if(typeof s!=='object')s={}
      this.#language=normalizeLanguage(s.language)
      if(endpoint(s.kind??'slack',s.url)){
        this.kind=s.kind??'slack'
        if(endpoint(s.notifyKind,s.notifyUrl)){this.#notifyUrl=s.notifyUrl;this.notifyKind=s.notifyKind}
        this.#url=s.url
        this.alerts=s.alerts===true
        // Never silently reroute events to the OTP URL if a saved split
        // channel becomes invalid. Require a fresh save before opting in.
        this.notifications=s.notifications===true&&(!s.notifyUrl||this.separate)
        this.events=webhookEvents(s.events)??defaults
        this.showProjectSession=s.showProjectSession===true
        this.resultSummary=s.resultSummary===true
        if(validAlias(s.projectAlias))this.projectAlias=s.projectAlias.trim()
        this.mode=['view','request','away','direct'].includes(s.mode)?s.mode:'off'
      }
    }
  }
  #lang(){
    const recentPrompts=this.#recentPrompts
    // An injected system language stands in for detection, so it still ranks below recent requests.
    const pinned=!this.#language&&this.#systemLanguage&&(detectConversationLanguage(recentPrompts?.())||this.#systemLanguage)
    return resolveNotifyLanguage({saved:this.#language||pinned,recentPrompts})
  }
  #text(){
    return messagesFor(this.#lang())
  }
  #stamp(now=this.now()){
    const text=this.#text()
    return new Date(now).toLocaleString(text.dateLocale)+text.serverTime
  }
  #windowLabel(label){
    const text=this.#text()
    if(label==='5시간')return text.windowFive
    if(label==='주간')return text.windowWeek
    return label||''
  }
  #applyLanguage(value){
    const language=normalizeLanguage(value)
    if(!language)return false
    this.#language=language
    return true
  }
  #saved(){
    return {
      url:this.#url,alerts:this.alerts,mode:this.mode,notifications:this.notifications,
      kind:this.kind,notifyKind:this.notifyKind,notifyUrl:this.#notifyUrl,events:this.events,
      showProjectSession:this.showProjectSession,resultSummary:this.resultSummary,projectAlias:this.projectAlias
    }
  }
  get language(){return this.#language}
  status(){
    this.clean()
    return {registered:!!this.#url,alerts:this.alerts,mode:this.mode,sessions:this.#sessions.size}
  }
  clear(){
    this.#version++
    this.#codes.clear()
    this.#sessions.clear()
  }
  #persist(data){
    const tmp=this.file+'.'+token()
    const language=this.#language?{language:this.#language}:{}
    fs.writeFileSync(tmp,JSON.stringify({
      kind:this.kind,notifyKind:this.notifyKind,notifyUrl:this.#notifyUrl,events:this.events,
      showProjectSession:this.showProjectSession,resultSummary:this.resultSummary,projectAlias:this.projectAlias,...language,...data
    }),{mode:0o600,flag:'wx'})
    fs.renameSync(tmp,this.file)
  }
  async configure({action,url,alerts,mode,enabled,events=this.events,kind=this.kind,notifyKind=this.notifyKind,notifyUrl,separate=this.separate,language,showProjectSession=this.showProjectSession,resultSummary=this.resultSummary,projectAlias=this.projectAlias}={}){
    if(action==='revoke'){this.clear();return 200}
    if(action==='remove'){
      fs.rmSync(this.file,{force:true})
      this.clear()
      this.#url=''
      this.#notifyUrl=''
      this.kind=this.notifyKind='slack'
      this.alerts=false
      this.notifications=false
      this.events=defaults
      this.showProjectSession=false
      this.resultSummary=false
      this.projectAlias=''
      this.#quotaAlerts.clear()
      this.mode='off'
      this.#notified.clear()
      this.#language=''
      return 200
    }
    // The web display language overrides recent requests and the system default as soon as it changes.
    if(action==='language'){
      if(!this.#applyLanguage(language))return 400
      if(this.#url)this.#persist(this.#saved())
      return 200
    }
    if(action==='notifications'){
      const chosen=webhookEvents(events,this.events)
      if(typeof enabled!=='boolean'||!this.#url||!chosen||typeof showProjectSession!=='boolean'||typeof resultSummary!=='boolean'||!validAlias(projectAlias))return 400
      const alias=projectAlias.trim()
      this.#applyLanguage(language)
      this.#persist({url:this.#url,alerts:this.alerts,mode:this.mode,notifications:enabled,events:chosen,showProjectSession,resultSummary,projectAlias:alias})
      this.events=chosen
      this.showProjectSession=showProjectSession
      this.resultSummary=resultSummary
      this.projectAlias=alias
      if(!enabled||!chosen.quota)this.#quotaAlerts.clear()
      this.notifications=enabled
      return 200
    }
    if(action!=='test'&&(action!=='save'||typeof alerts!=='boolean'||!['off','view','request','away','direct'].includes(mode)))return 400
    const hook=url||this.#url
    const other=separate?(notifyUrl||this.#notifyUrl):''
    if(!endpoint(kind,hook)||(!url&&kind!==this.kind)||typeof separate!=='boolean'||(separate&&(!endpoint(notifyKind,other)||(!notifyUrl&&notifyKind!==this.notifyKind))))return 400
    if(separate&&new URL(hook).href===new URL(other).href)return 400
    // Keep the saved language until delivery succeeds, like every other setting.
    const copy=messagesFor(normalizeLanguage(language)||this.#lang())
    const version=this.#version
    const isSave=action==='save'
    const primaryMsg=isSave?(other?copy.connectedAuth:copy.connected):copy.testAuth
    const notifyMsg=isSave?copy.connected:copy.testNotify
    if(!await this.send(hook,{icon:'🔔',title:primaryMsg,body:'',meta:'Anthias'},kind))return 422
    if(other&&!await this.send(other,{icon:'🔔',title:notifyMsg,body:'',meta:'Anthias'},notifyKind))return 422
    if(version!==this.#version)return 409
    const applied=this.#applyLanguage(language)
    if(action==='test'){
      if(applied&&this.#url)this.#persist(this.#saved())
      return 200
    }
    this.#persist({url:hook,alerts,mode,notifications:this.notifications,kind,notifyKind,notifyUrl:other})
    this.kind=kind
    this.notifyKind=notifyKind
    this.#notifyUrl=other
    this.#quotaAlerts.clear()
    this.clear()
    this.#url=hook
    this.alerts=alerts
    this.mode=mode
    return 200
  }
  clean(){
    const now=this.now()
    for(const map of [this.#codes,this.#sessions])for(const [id,item] of map)if(item.expires<=now)map.delete(id)
    this.#sent=this.#sent.filter(at=>at>now-60*minute)
  }
  async alert(event){
    if(!this.alerts||!this.#url)return
    const now=this.now()
    if(now-(this.#alerts.get(event)??-Infinity)<minute)return
    this.#alerts.set(event,now)
    const copy=this.#text()
    const label=copy.alerts[event]||event
    try{await this.send(this.#url,label+' · '+this.#stamp(now),this.kind)}catch{}
  }
  async #sendEvent(text){
    try{return Boolean(await this.send(this.#notifyUrl||this.#url,text,this.#notifyUrl?this.notifyKind:this.kind))}
    catch{return false}
  }
  async notifyServer(event,scheduled=false){
    if(!this.notifications||!this.events.server||!['start','stop'].includes(event))return false
    const copy=this.#text()
    return this.#sendEvent(event==='start'?copy.serverStart:scheduled?copy.serverRestart:copy.serverStop)
  }
  async #quotaEvent(name,reached,reading,window=quotaWindow(reading,this.now())){
    if(!this.notifications||!this.events.quota||!Object.hasOwn(agents,name))return false
    const key=name+(reached?':reached':':low')
    const prior=this.#quotaAlerts.get(key)
    const now=this.now()
    const at=Number.isFinite(window?.at)?window.at:undefined
    if(prior&&(!prior.at||prior.at>now)){
      // A CLI failure can precede the first reading with a known reset.
      if(!prior.at&&at&&window.value<=(reached?0:10))prior.at=at
      return false
    }
    // A cached pre-call balance cannot establish recovery after a CLI failure.
    const entry={at,cached:reached&&window?.value>10?reading:undefined}
    this.#quotaAlerts.set(key,entry)
    const copy=this.#text()
    let text=reached?copy.quotaReached(name):copy.quotaLow(name)
    if(reached&&at&&window.label){
      const date=new Date(at)
      const pad=n=>String(n).padStart(2,'0')
      text+=copy.quotaReset(this.#windowLabel(window.label),pad(date.getHours())+':'+pad(date.getMinutes()))
    }
    const ok=await this.#sendEvent(text)
    if(!ok&&this.#quotaAlerts.get(key)===entry)this.#quotaAlerts.delete(key)
    return ok
  }
  async notifyQuota(name,low=true,reading){
    if(!low){
      this.#quotaAlerts.delete(name+':low')
      if(!reading||this.#quotaAlerts.get(name+':reached')?.cached!==reading)this.#quotaAlerts.delete(name+':reached')
      return false
    }
    return this.#quotaEvent(name,false,reading)
  }
  async notifyQuotaReached(name,reading){
    return this.#quotaEvent(name,true,reading)
  }
  observeQuota(readings){
    for(const [name,reading] of Object.entries(readings)){
      const window=quotaWindow(reading,this.now())
      if(!window)continue
      if(window.value>10)void this.notifyQuota(name,false,reading)
      else {
        void this.#quotaEvent(name,false,reading,window)
        if(window.value<=0)void this.#quotaEvent(name,true,reading,window)
      }
    }
  }
  #projectLabel(job){
    const alias=safeLabel(this.projectAlias)
    if(alias)return alias
    let folder=''
    if(typeof this.#projectFolder==='function'){
      try{folder=this.#projectFolder(job)}catch{folder=''}
    }else if(typeof this.#projectFolder==='string'){
      folder=this.#projectFolder
    }
    return folderName(folder)||folderName(job?.projectFolder)
  }
  #sessionLabel(job,copy){
    const raw=typeof job?.session==='string'?job.session:''
    const cleaned=safeLabel(raw)
    if(!cleaned||cleaned==='기본')return copy.defaultSession
    return cleaned
  }
  // Reports a finished round of a running Talk or, without a round, how the Talk ended.
  async notifyTalk(job,round){
    if(!this.#url)return false
    const language=this.#lang()
    return notifyTalkWebhook(job,{
      round,language,notifications:this.notifications,events:this.events,showProjectSession:this.showProjectSession,
      labels:()=>[this.#projectLabel(job),this.#sessionLabel(job,messagesFor(language))],
      send:text=>this.#sendEvent(text)
    })
  }
  async notify(job){
    if(!this.notifications||!this.#url||!job||typeof job!=='object')return false
    const pending=job.status==='승인 대기'
    // A Talk asks for approval like any other task, but has its own switch and wording for how it ended.
    if(isTalk(job)&&!pending)return this.notifyTalk(job)
    if(!this.events[pending?'approval':job.status==='완료'?'complete':'failed'])return false
    if(pending&&job.remote===false)return false
    const copy=this.#text()
    const title=pending?copy.pending:copy.terminal[job.status]
    if(!title)return false
    const id=shortId(job.id)
    const stamp=pending?(job.date??''):(job.finished??'')
    const dedupKey=id?`${id}:${job.status}:${stamp}`:''
    if(dedupKey&&this.#notified.has(dedupKey))return false
    if(dedupKey){
      if(this.#notified.size>=200)this.#notified.clear()
      this.#notified.add(dedupKey)
    }
    const shown=statusLabel(job)
    const effective=pending?'승인 대기':(job.status==='완료'&&shownStatuses.includes(shown)?shown:job.status)
    const heading=job.status==='완료'&&shownStatuses.includes(shown)?(copy.shown[shown]||shown):title
    const icon=statusIcons[effective]||'⚠️'
    const bodyParts=[]
    if(pending){
      bodyParts.push(copy.approveHint)
    }else{
      const reason=noticeReason(job,this.#lang())
      if(reason)bodyParts.push(reason)
      if(this.resultSummary&&job.status==='완료'){
        const summary=resultSummary(job)
        if(summary)bodyParts.push(summary)
      }
    }
    const metaParts=['Anthias']
    if(this.showProjectSession){
      const project=this.#projectLabel(job)
      const session=this.#sessionLabel(job,copy)
      if(project)metaParts.push(project)
      if(session)metaParts.push(session)
    }
    if(!pending){
      const elapsed=this.#formatDuration(job.started,job.finished)
      if(elapsed)metaParts.push(elapsed)
    }
    if(id)metaParts.push(copy.jobId(id))
    const message={icon,title:heading,body:bodyParts.join('\n'),meta:metaParts.join(' · ')}
    const ok=await this.#sendEvent(message)
    if(!ok&&dedupKey)this.#notified.delete(dedupKey)
    return ok
  }
  #formatDuration(started,finished){
    if(!Number.isFinite(started)||!Number.isFinite(finished)||finished<started)return ''
    const sec=Math.floor((finished-started)/1000)
    return this.#text().duration(sec,sec>=60?Math.floor(sec/60):0)
  }
  #saveBlocks(){
    const rows=[]
    for(const [key,{until,times}] of this.#attempts)if(until>this.now()||times.length)rows.push([key,until,times])
    const tmp=this.#blockFile+'.'+token()
    try{
      fs.writeFileSync(tmp,JSON.stringify(rows),{mode:0o600,flag:'wx'})
      fs.renameSync(tmp,this.#blockFile)
    }catch{
      console.error('Slack 인증 차단 목록 저장 실패. 현재 메모리의 차단은 유지됩니다.')
    }
  }
  #blocked(ip){
    const now=this.now()
    for(const [key,a] of this.#attempts){
      a.times=a.times.filter(t=>t>now-blockDuration)
      if(!a.times.length&&a.until<=now)this.#attempts.delete(key)
    }
    const until=this.#attempts.get(ipKey(ip))?.until
    if(until>now)return [429,{blocked:true,retryAfter:Math.ceil((until-now)/1000)}]
  }
  async issue(ip='local'){
    const blocked=this.#blocked(ip)
    if(blocked)return blocked
    if(this.mode==='off')return [403,{}]
    this.clean()
    const now=this.now()
    if(this.#sent.length>=10||now-(this.#sent.at(-1)??-Infinity)<minute)return [429,{}]
    this.#sent.push(now)
    const version=this.#version
    const id=token()
    const tag=randomBytes(3).toString('hex').toUpperCase()
    const code=String(randomInt(100000000)).padStart(8,'0')
    const ok=await this.send(this.#url,this.#text().otp(tag,code),this.kind)
    if(!ok||version!==this.#version)return [503,{}]
    this.#codes.set(id,{code,tries:5,expires:now+5*minute})
    return [200,{id,tag}]
  }
  verify({id,code},ip='local'){
    const blocked=this.#blocked(ip)
    if(blocked)return blocked
    this.clean()
    const item=this.#codes.get(id)
    if(!item||!match(code,item.code)){
      if(item&&--item.tries<=0)this.#codes.delete(id)
      if(item){
        const a=this.#attempts.get(ipKey(ip))||{times:[],until:0}
        a.times.push(this.now())
        this.#attempts.set(ipKey(ip),a)
        if(a.times.length>=5){
          a.until=this.now()+blockDuration
          a.times=[]
          this.#saveBlocks()
          const text=this.#text().blocked(ip)
          void Promise.resolve().then(()=>this.send(this.#url,text,this.kind)).catch(()=>{})
          return this.#blocked(ip)
        }
        this.#saveBlocks()
        this.alert('otpMismatch')
      }
      return [401,{}]
    }
    if(this.#attempts.delete(ipKey(ip)))this.#saveBlocks()
    this.#codes.delete(id)
    const secret=token()
    const expires=this.now()+24*60*minute
    this.#sessions.set(secret,{expires,remaining:0,direct:this.mode==='direct',request:this.mode!=='view',away:this.mode==='away'})
    this.alert('webhookAuthOk')
    return [200,{secret,expires}]
  }
  contains(session){
    this.clean()
    return [...this.#sessions.values()].includes(session)
  }
  session(secret){
    this.clean()
    return this.#sessions.get(secret)
  }
  logout(secret){this.#sessions.delete(secret)}
}
