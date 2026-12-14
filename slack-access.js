import {randomBytes,randomInt,timingSafeEqual} from 'node:crypto'
import fs from 'node:fs'

const minute=60000
const token=()=>randomBytes(24).toString('base64url')
const valid=url=>typeof url==='string'&&/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(url)
const match=(a,b)=>typeof a==='string'&&/^\d{8}$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b))
const terminal=new Map([
  ['완료','작업 완료'],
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

async function deliver(url,message){
  try{
    const r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'Anthias · '+message,mrkdwn:false,unfurl_links:false,unfurl_media:false})})
    return r.ok&&(await r.text()).trim()==='ok'
  }catch{return false}
}

export class SlackAccess{
  #url=''
  #codes=new Map()
  #sessions=new Map()
  #alerts=new Map()
  #notified=new Set()
  #sent=[]
  #version=0
  constructor(file,send=deliver,now=Date.now){
    this.file=file
    this.send=send
    this.now=now
    this.alerts=false
    this.notifications=false
    this.mode='off'
    if(fs.existsSync(file)){
      const s=JSON.parse(fs.readFileSync(file,'utf8'))
      if(valid(s.url)){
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
    fs.writeFileSync(tmp,JSON.stringify(data),{mode:0o600,flag:'wx'})
    fs.renameSync(tmp,this.file)
  }
  async configure({action,url,alerts,mode,enabled}){
    if(action==='revoke'){this.clear();return 200}
    if(action==='remove'){
      fs.rmSync(this.file,{force:true})
      this.clear()
      this.#url=''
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
    if(!valid(hook))return 400
    const version=this.#version
    if(!await this.send(hook,'접속 설정 확인 · 웹훅 연결 테스트입니다. 인증 정보는 포함되지 않습니다.'))return 422
    if(version!==this.#version)return 409
    this.#persist({url:hook,alerts,mode,notifications:this.notifications})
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
    void this.send(this.#url,event+' · '+new Date(now).toLocaleString('ko-KR')+' (서버 시간)')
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
    const parts=[title]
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
      const ok=Boolean(await this.send(this.#url,parts.join(' · ')))
      if(!ok&&dedupKey)this.#notified.delete(dedupKey)
      return ok
    }catch{
      if(dedupKey)this.#notified.delete(dedupKey)
      return false
    }
  }
  async issue(){
    if(this.mode==='off')return [403,{}]
    this.clean()
    const now=this.now()
    if(this.#sent.length>=10||now-(this.#sent.at(-1)??-Infinity)<minute)return [429,{}]
    this.#sent.push(now)
    const version=this.#version
    const id=token()
    const tag=randomBytes(3).toString('hex').toUpperCase()
    const code=String(randomInt(100000000)).padStart(8,'0')
    const ok=await this.send(this.#url,'외부 로그인 시도 · 요청 '+tag+' · 일회용 코드 '+code+' (5분 유효). 본인이 요청하지 않았다면 코드를 공유하지 마세요.')
    if(!ok||version!==this.#version)return [503,{}]
    this.#codes.set(id,{code,tries:5,expires:now+5*minute})
    return [200,{id,tag}]
  }
  verify({id,code}){
    this.clean()
    const item=this.#codes.get(id)
    if(!item||!match(code,item.code)){
      if(item&&--item.tries<=0)this.#codes.delete(id)
      this.alert('Slack 코드 인증 실패')
      return [401,{}]
    }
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
