import {talkRoundSummary,talkDoneSummary} from './talk-notify.js'

const originalEvents={complete:true,failed:true,approval:true,quota:false,server:false}
export const defaultWebhookEvents=Object.freeze({...originalEvents,'talk-round':true,'talk-done':true})

// Older clients send only the original switches. Preserve explicit opt-outs on a later save.
export function webhookEvents(value,previous=defaultWebhookEvents){
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  if(!Object.keys(originalEvents).every(key=>Object.hasOwn(value,key)))return null
  if(!Object.keys(value).every(key=>Object.hasOwn(defaultWebhookEvents,key)&&typeof value[key]==='boolean'))return null
  return Object.freeze({...originalEvents,'talk-round':previous?.['talk-round']!==false,
    'talk-done':previous?.['talk-done']!==false,...value})
}

// Background projects can get a fresh notifier each round. Track the live job
// instead of the notifier, without adding notification state to job history.
const talkSent=new WeakMap()

// The caller supplies the existing channel sender, resolved notification
// language and label getters so no URLs or personal settings enter the summary.
export async function notifyTalkWebhook(job,{round,notifications,events=defaultWebhookEvents,
  language,showProjectSession,labels,send}={}){
  if(job?.mode!=='Talk'||notifications!==true||typeof send!=='function')return false
  const done=round===undefined
  const event=done?'talk-done':'talk-round'
  if(!webhookEvents(events)?.[event])return false
  const key=done?event:round
  let sent=talkSent.get(job)
  if(!sent||sent.started!==job.started){
    sent={started:job.started,keys:new Set()}
    talkSent.set(job,sent)
  }
  if(sent.keys.has(key))return false
  sent.keys.add(key)
  let ok=false
  try{
    const summary=done?talkDoneSummary(job,language):talkRoundSummary(job,round,language)
    if(!summary)return false
    const lines=summary.split('\n')
    if(showProjectSession===true&&labels){
      const names=labels().filter(Boolean).map(name=>Array.from(name.replace(/\s+/g,' ').trim()).slice(0,60).join(''))
      lines[0]=[lines[0],...names].join(' · ')
    }
    ok=Boolean(await send(lines.join('\n')))
    return ok
  }catch{return false}
  finally{if(!ok)sent.keys.delete(key)}
}

// Local administrator input only. Never follow redirects or return webhook URLs to clients.
export function endpoint(kind,value){
  try{
    if(typeof value!=='string'||value.length>4096||/[\s\\]/.test(value))return false
    const u=new URL(value)
    if(u.protocol!=='https:'||u.username||u.password||u.hash||u.port)return false
    switch(kind){
      case 'slack':return /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(value)
      case 'discord':return u.hostname==='discord.com'&&/^\/api\/webhooks\/\d+\/[\w.-]+$/.test(u.pathname)
      case 'google':return u.hostname==='chat.googleapis.com'&&/^\/v1\/spaces\/[^/]+\/messages$/.test(u.pathname)&&!!u.searchParams.get('token')
      case 'teams':return /\.(?:webhook\.office\.com|logic\.azure\.com|environment\.api\.powerplatform\.com)$/.test(u.hostname)&&u.pathname.length>1
      case 'mattermost':return /^\/hooks\/[\w-]+$/.test(u.pathname)
      case 'telegram':return u.hostname==='api.telegram.org'&&/^\/bot\d+:[\w-]+\/sendMessage$/.test(u.pathname)&&!!u.searchParams.get('chat_id')
      case 'custom':return u.hostname.includes('.')&&u.pathname.length>1
      default:return false
    }
  }catch{return false}
}
export async function deliver(url,message,kind='slack',send=fetch){
  if(!endpoint(kind,url))return false
  const text='Anthias · '+message
  const body=kind==='discord'?{username:'Anthias',content:text,allowed_mentions:{parse:[]}}:
    kind==='teams'?{type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:{
      type:'AdaptiveCard',version:'1.2',body:[{type:'TextBlock',text,wrap:true}]
    }}]}:kind==='slack'?{text,mrkdwn:false,unfurl_links:false,unfurl_media:false}:{text}
  try{
    const r=await send(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    return r.ok&&(kind==='slack'?(await r.text()).trim()==='ok':kind==='telegram'?(await r.json()).ok===true:true)
  }catch{return false}
}
