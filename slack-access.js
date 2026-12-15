import {endpoint,deliver} from './webhooks.js'
import {createHash,randomBytes,randomInt,timingSafeEqual} from 'node:crypto'
import fs from 'node:fs'

const minute=60000
const blockDuration=24*60*minute
const ipKey=ip=>createHash('sha256').update(ip).digest('hex')
const token=()=>randomBytes(24).toString('base64url')
const match=(a,b)=>typeof a==='string'&&/^\d{8}$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b))
const terminal=new Map([
  ['완료','작업 완료'],
  ['검토 필요','작업 검토 필요'],
  ['검토 미완료','검토 미완료'],
  ['시간 종료','작업 시간 종료'],
  ['검증 실패','작업 검증 실패'],
  ['예산 도달','작업 예산 도달'],
  ['중단','작업 중단']
])
const safeMode=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,20}$/.test(v)?v:''
const shortId=v=>typeof v==='string'?v.replace(/[^A-Za-z0-9-]/g,'').slice(0,8):''
const formatDuration=(started,finished)=>{
  if(!Number.isFinite(started)||!Number.isFinite(finished)||finished<started)return ''
  const sec=Math.floor((finished-started)/1000)
  return sec>=60?Math.floor(sec/60)+'분 '+(sec%60)+'초':sec+'초'
}

export class SlackAccess{
  #url=''
  #notifyUrl=''
  kind='slack'
  notifyKind='slack'
  get separate(){return !!this.#notifyUrl}
  #codes=new Map()
  #attempts=new Map()
  #sessions=new Map()
  #alerts=new Map()
  #notified=new Set()
  #sent=[]
  #version=0
  #blockFile
  constructor(file,send=deliver,now=Date.now,blockFile=file+'.blocks'){
    this.#blockFile=blockFile
    if(fs.existsSync(blockFile)){
      for(const [key,until] of JSON.parse(fs.readFileSync(blockFile,'utf8'))){
        if(Number.isFinite(until)&&until>now())this.#attempts.set(key,{times:[],until})
      }
    }
    this.file=file
    this.send=send
    this.now=now
    this.alerts=false
    this.notifications=false
    this.mode='off'
    if(fs.existsSync(file)){
      const s=JSON.parse(fs.readFileSync(file,'utf8'))
      if(endpoint(s.kind??'slack',s.url)){
        this.kind=s.kind??'slack'
        if(endpoint(s.notifyKind,s.notifyUrl)){this.#notifyUrl=s.notifyUrl;this.notifyKind=s.notifyKind}
        this.#url=s.url
        this.alerts=s.alerts===true
        this.notifications=s.notifications===true
        this.mode=['view','request','away','direct'].includes(s.mode)?s.mode:'off'
      }
    }
  }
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
    fs.writeFileSync(tmp,JSON.stringify({kind:this.kind,notifyKind:this.notifyKind,notifyUrl:this.#notifyUrl,...data}),{mode:0o600,flag:'wx'})
    fs.renameSync(tmp,this.file)
  }
  async configure({action,url,alerts,mode,enabled,kind=this.kind,notifyKind=this.notifyKind,notifyUrl,separate=this.separate}){
    if(action==='revoke'){this.clear();return 200}
    if(action==='remove'){
      fs.rmSync(this.file,{force:true})
      this.clear()
      this.#url=''
      this.#notifyUrl=''
      this.kind=this.notifyKind='slack'
      this.alerts=false
      this.notifications=false
      this.mode='off'
      this.#notified.clear()
      return 200
    }
    if(action==='notifications'){
      if(typeof enabled!=='boolean'||!this.#url)return 400
      this.#persist({url:this.#url,alerts:this.alerts,mode:this.mode,notifications:enabled})
      this.notifications=enabled
      return 200
    }
    if(action!=='save'||typeof alerts!=='boolean'||!['off','view','request','away','direct'].includes(mode))return 400
    const hook=url||this.#url
    const other=separate?(notifyUrl||this.#notifyUrl):''
    if(!endpoint(kind,hook)||(!url&&kind!==this.kind)||typeof separate!=='boolean'||(separate&&(!endpoint(notifyKind,other)||(!notifyUrl&&notifyKind!==this.notifyKind))))return 400
    const version=this.#version
    if(!await this.send(hook,'접속 설정 확인 · 웹훅 연결 테스트입니다. 인증 정보는 포함되지 않습니다.',kind))return 422
    if(other&&!await this.send(other,'작업 알림 전송 확인',notifyKind))return 422
    if(version!==this.#version)return 409
    this.#persist({url:hook,alerts,mode,notifications:this.notifications,kind,notifyKind,notifyUrl:other})
    this.kind=kind
    this.notifyKind=notifyKind
    this.#notifyUrl=other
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
  alert(event){
    if(!this.alerts||!this.#url)return
    const now=this.now()
    if(now-(this.#alerts.get(event)??-Infinity)<minute)return
    this.#alerts.set(event,now)
    void this.send(this.#url,event+' · '+new Date(now).toLocaleString('ko-KR')+' (서버 시간)',this.kind)
  }
  async notify(job){
    if(!this.notifications||!this.#url||!job||typeof job!=='object')return false
    const pending=job.status==='승인 대기'
    if(pending&&job.remote===false)return false
    const title=pending?'원격 승인 요청':terminal.get(job.status)
    if(!title)return false
    const id=shortId(job.id)
    const stamp=pending?(job.date??''):(job.finished??'')
    const dedupKey=id?`${id}:${job.status}:${stamp}`:''
    if(dedupKey&&this.#notified.has(dedupKey))return false
    if(dedupKey){
      if(this.#notified.size>=200)this.#notified.clear()
      this.#notified.add(dedupKey)
    }
    const parts=[job.status==='완료'&&['대체 성공','일부 단계 실패'].includes(job.outcome)?job.outcome:title]
    if(id)parts.push('작업 #'+id)
    const mode=safeMode(job.mode)
    if(mode)parts.push('방식 '+mode)
    if(!pending){
      const elapsed=formatDuration(job.started,job.finished)
      if(elapsed)parts.push('소요 '+elapsed)
    }else{
      parts.push('작업 상세 화면에서 승인하거나 거절하세요.')
    }
    parts.push(new Date(this.now()).toLocaleString('ko-KR')+' (서버 시간)')
    try{
      const ok=Boolean(await this.send(this.#notifyUrl||this.#url,parts.join(' · '),this.#notifyUrl?this.notifyKind:this.kind))
      if(!ok&&dedupKey)this.#notified.delete(dedupKey)
      return ok
    }catch{
      if(dedupKey)this.#notified.delete(dedupKey)
      return false
    }
  }
  #saveBlocks(){
    const rows=[]
    for(const [key,{until}] of this.#attempts)if(until>this.now())rows.push([key,until])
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
    const ok=await this.send(this.#url,'외부 로그인 시도 · 요청 '+tag+' · 일회용 코드 '+code+' (5분 유효). 본인이 요청하지 않았다면 코드를 공유하지 마세요.',this.kind)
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
          this.#saveBlocks()
          const text='외부 인증번호 24시간 내 5회 실패 · IP '+ip+' · 코드 요청 및 확인 24시간 차단'
          void Promise.resolve().then(()=>this.send(this.#url,text,this.kind)).catch(()=>{})
          return this.#blocked(ip)
        }
      }
      return [401,{}]
    }
    this.#attempts.delete(ipKey(ip))
    this.#codes.delete(id)
    const secret=token()
    const expires=this.now()+24*60*minute
    this.#sessions.set(secret,{expires,remaining:0,direct:this.mode==='direct',request:this.mode!=='view',away:this.mode==='away'})
    this.alert('Slack 인증 성공')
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
