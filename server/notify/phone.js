import fs from 'node:fs'
import {randomBytes} from 'node:crypto'
import {statusLabel} from '../../public/allocation.js'
import {detectConversationLanguage,messagesFor,normalizeLanguage,resolveNotifyLanguage} from './notify-language.js'
const token=()=>randomBytes(24).toString('base64url')
const check=b=>{if(!b)throw Error('등록 정보 확인 필요')}
export function pushEndpoint(endpoint){
  try{
    const u=new URL(endpoint)
    return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&
      /^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com)$/.test(u.hostname)
  }catch{return false}
}
// Status only. Never add prompts, tokens, paths or URLs here.
export function pushPayload(job,language){
  const copy=messagesFor(language),label=statusLabel(job)
  const status=language==='en'?copy.push.status[label]||copy.shown[label]||copy.terminal[label]||copy.push.fallback:label
  return {status,body:copy.push.body,id:job.id}
}
export function phone(file,devices,{systemLanguage,recentPrompts}={}){
  const db=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{keys:[],subscriptions:[]}
  const sessions=new Map(),pending=new Map()
  function save(){
    fs.writeFileSync(file+'.tmp',JSON.stringify(db),{mode:0o600})
    fs.renameSync(file+'.tmp',file)
  }
  const active=id=>devices.list().find(d=>d.id===id&&d.role==='owner')
  function find(secret){
    const s=sessions.get(secret)
    if(s?.until>Date.now())return active(s.owner)
    sessions.delete(secret)
  }
  async function auth(origin,body,owner){
    const url=new URL(origin)
    check(url.protocol==='https:'&&origin===url.origin)
    const rpID=url.hostname
    const web=await import('@simplewebauthn/server')
    const enroll=!!owner
    if(body.action==='begin'){
      for(const [id,v] of pending)if(v.until<Date.now())pending.delete(id)
      check(pending.size<200)
      const options=enroll?await web.generateRegistrationOptions({
        rpName:'Anthias',rpID,userID:Buffer.from(owner),userName:'Anthias '+owner.slice(0,8),
        authenticatorSelection:{residentKey:'required',userVerification:'required'}
      }):await web.generateAuthenticationOptions({rpID,userVerification:'required'})
      const id=token()
      pending.set(id,{owner,origin,challenge:options.challenge,until:Date.now()+120000})
      return {id,options}
    }
    const c=pending.get(body.id)
    pending.delete(body.id)
    check(c&&c.owner===owner&&c.origin===origin&&c.until>Date.now())
    const common={expectedOrigin:origin,expectedRPID:rpID,expectedChallenge:c.challenge,requireUserVerification:true,response:body.response}
    if(enroll){
      const result=await web.verifyRegistrationResponse(common)
      check(result.verified&&active(owner))
      const {id,publicKey,counter}=result.registrationInfo.credential
      db.keys=db.keys.filter(k=>k.owner!==owner||k.origin!==origin)
      db.keys.push({id,publicKey:Buffer.from(publicKey).toString('base64url'),counter,origin,owner})
      save()
      return {ok:true}
    }
    const key=db.keys.find(k=>k.origin===origin&&k.id===body.response?.id)
    check(key&&active(key.owner))
    const result=await web.verifyAuthenticationResponse({...common,credential:{id:key.id,publicKey:new Uint8Array(Buffer.from(key.publicKey,'base64url')),counter:key.counter}})
    check(result.verified&&active(key.owner)&&db.keys.includes(key))
    key.counter=result.authenticationInfo.newCounter
    save()
    const secret=token()
    sessions.set(secret,{owner:key.owner,until:Date.now()+12*3600000})
    return {secret}
  }
  async function push(owner,body){
    check(active(owner))
    if(body.action==='remove'){
      db.subscriptions=db.subscriptions.filter(s=>s.owner!==owner)
      save();return {}
    }
    const {default:web}=await import('web-push')
    if(!db.vapid){db.vapid=web.generateVAPIDKeys();save()}
    if(body.action==='key')return {key:db.vapid.publicKey}
    const {endpoint,keys}=body.subscription||{}
    check(pushEndpoint(endpoint)&&typeof keys?.p256dh==='string'&&typeof keys.auth==='string'&&
      Buffer.from(keys.p256dh,'base64url').length===65&&Buffer.from(keys.auth,'base64url').length===16)
    const language=normalizeLanguage(body.language)||normalizeLanguage(db.subscriptions.find(s=>s.owner===owner)?.language)
    db.subscriptions=db.subscriptions.filter(s=>s.owner!==owner)
    db.subscriptions.push({owner,sub:{endpoint,keys:{auth:keys.auth,p256dh:keys.p256dh}},...(language?{language}:{})})
    save();return {}
  }
  async function notify(job){
    if(!db.subscriptions.length)return
    const {default:web}=await import('web-push')
    // Registrations without a language follow recent requests, then the host language.
    // Read once per notification, and only when such a registration exists.
    let shared
    const fallback=()=>{
      if(shared)return shared
      // An injected system language stands in for detection, so it still ranks below recent requests.
      const system=normalizeLanguage(systemLanguage)
      const pinned=system&&(detectConversationLanguage(recentPrompts?.())||system)
      return shared=resolveNotifyLanguage({saved:pinned,recentPrompts})
    }
    for(const item of db.subscriptions.slice()){
      if(!active(item.owner))continue
      const language=normalizeLanguage(item.language)||fallback()
      try{
        await web.sendNotification(item.sub,JSON.stringify(pushPayload(job,language)),{
          TTL:3600,timeout:10000,vapidDetails:{subject:'https://github.com/MrJoon/Anthias',...db.vapid}})
      }catch(e){
        if([404,410].includes(e.statusCode)){db.subscriptions=db.subscriptions.filter(s=>s!==item);save()}
      }
    }
  }
  function revoke(id){
    db.keys=db.keys.filter(k=>k.owner!==id)
    db.subscriptions=db.subscriptions.filter(s=>s.owner!==id)
    for(const [secret,v] of sessions)if(v.owner===id)sessions.delete(secret)
    save()
  }
  return {auth,push,notify,find,revoke,logout:secret=>sessions.delete(secret),
    enabled:id=>db.subscriptions.some(s=>s.owner===id)}
}
