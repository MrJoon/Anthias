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

const graphemeSegmenter=typeof Intl!=='undefined'&&typeof Intl.Segmenter==='function'
  ?new Intl.Segmenter(undefined,{granularity:'grapheme'})
  :null

function clipGraphemes(text,max){
  if(text.length<=max)return text
  if(max<=1)return max===1?'…':''
  const segs=graphemeSegmenter
    ?Array.from(graphemeSegmenter.segment(text),s=>s.segment)
    :Array.from(text)
  let out=''
  for(const seg of segs){
    if(out.length+seg.length>max-1)break
    out+=seg
  }
  return out.trimEnd()+'…'
}

function clipEscaped(text,max){
  if(text.length<=max)return text
  const cut=clipGraphemes(text,max)
  let stem=cut.slice(0,-1)
  let slashes=0
  for(let i=stem.length-1;i>=0&&stem[i]==='\\';i--)slashes++
  if(slashes%2===1)stem=stem.slice(0,-1)
  return stem.trimEnd()+'…'
}

function escapeSlackMrkdwn(text){
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('*','')
}

function clipSlackMrkdwn(text,max){
  if(text.length<=max)return text
  const cut=clipGraphemes(text,max)
  const stem=cut.slice(0,-1).replace(/&(?:a(?:m(?:p)?)?|l(?:t)?|g(?:t)?)?$/,'')
  return stem.trimEnd()+'…'
}

function escapeMarkdown(text){
  return text
    .replaceAll('\\','\\\\')
    .replace(/[*_~`|[\]()<>]/g,'\\$&')
    .replace(/^([ \t]*)([#\-+])/gm,'$1\\$2')
    .replace(/^([ \t]*\d+)\.([ \t])/gm,'$1\\.$2')
    .replace(/@(?=[A-Za-z0-9_\u00C0-\u024F\uAC00-\uD7A3])/g,'@\u200B')
}

function neutralizeGoogle(text){
  return text
    .replaceAll('<','‹')
    .replaceAll('>','›')
    .replace(/@(?=[A-Za-z0-9_\u00C0-\u024F\uAC00-\uD7A3])/g,'@\u200B')
    .replace(/[*~`]/g,'')
    .replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g,'')
}

function talkIcon(job,done){
  if(!done||job.status==='완료')return '💬'
  if(['검토 필요','검토 미완료'].includes(job.status))return '⚠️'
  if(job.status==='인증 필요')return '🔐'
  return '⛔'
}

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
    let title=lines[0]
    let body=lines.slice(1).join('\n')
    if(done&&job.status!=='완료'){
      const sep=title.indexOf(' · ')
      if(sep>0){
        body=title.slice(sep+3)+(body?'\n'+body:'')
        title=title.slice(0,sep)
      }
    }
    const metaParts=['Anthias']
    if(showProjectSession===true&&labels){
      metaParts.push(...labels().filter(Boolean).map(name=>Array.from(name.replace(/\s+/g,' ').trim()).slice(0,60).join('')))
    }
    ok=Boolean(await send({icon:talkIcon(job,done),title,body,meta:metaParts.join(' · ')}))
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

function structuredBody(message,kind){
  const icon=typeof message.icon==='string'?message.icon.trim():''
  const title=typeof message.title==='string'?message.title.trim():''
  const body=typeof message.body==='string'?message.body.trim():''
  const meta=typeof message.meta==='string'?message.meta.trim():''
  const heading=[icon,title].filter(Boolean).join(' ')
  if(!heading&&!body&&!meta)return null
  const singleHeading=heading.replace(/\r?\n/g,' ')
  const singleMeta=meta.replace(/\r?\n/g,' ')
  if(kind==='slack'){
    const blocks=[]
    if(singleHeading){
      blocks.push({type:'section',text:{type:'mrkdwn',text:'*'+clipSlackMrkdwn(escapeSlackMrkdwn(singleHeading),2998)+'*'}})
    }
    if(body){
      blocks.push({type:'section',text:{type:'plain_text',text:clipGraphemes(body,3000)}})
    }
    if(singleMeta){
      blocks.push({type:'context',elements:[{type:'plain_text',text:clipGraphemes(singleMeta,2000)}]})
    }
    const text=clipGraphemes([singleHeading,body].filter(Boolean).join('\n'),3000)
    return {text,mrkdwn:false,unfurl_links:false,unfurl_media:false,blocks}
  }
  if(kind==='discord'){
    const titleLine=singleHeading?'**'+escapeMarkdown(singleHeading)+'**':''
    const metaLine=singleMeta?'-# '+clipEscaped(escapeMarkdown(singleMeta),300):''
    let bodyLine=''
    if(body){
      const room=2000-titleLine.length-metaLine.length-(titleLine?1:0)-(metaLine?1:0)
      if(room>1)bodyLine=clipEscaped(escapeMarkdown(body),room)
    }
    let content=[titleLine,bodyLine,metaLine].filter(Boolean).join('\n')
    if(content.length>2000)content=clipEscaped(content,2000)
    return {username:'Anthias',allowed_mentions:{parse:[]},flags:4,content}
  }
  if(kind==='teams'){
    const blocks=[]
    if(singleHeading)blocks.push({type:'TextBlock',text:escapeMarkdown(singleHeading),weight:'Bolder',wrap:true})
    if(body)blocks.push({type:'TextBlock',text:escapeMarkdown(body),wrap:true})
    if(singleMeta)blocks.push({type:'TextBlock',text:escapeMarkdown(singleMeta),isSubtle:true,size:'Small',wrap:true})
    return {type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:{
      type:'AdaptiveCard',version:'1.2',body:blocks
    }}]}
  }
  if(kind==='google'){
    const lines=[
      singleHeading?'*'+singleHeading.replaceAll('*','')+'*':'',
      body?neutralizeGoogle(body):'',
      singleMeta?neutralizeGoogle(singleMeta):''
    ].filter(Boolean)
    return {text:lines.join('\n')}
  }
  if(kind==='mattermost'){
    const lines=[
      singleHeading?'**'+escapeMarkdown(singleHeading)+'**':'',
      body?escapeMarkdown(body):'',
      singleMeta?escapeMarkdown(singleMeta):''
    ].filter(Boolean)
    return {text:lines.join('\n')}
  }
  return {text:[singleHeading,body,singleMeta].filter(Boolean).join('\n')}
}

export async function deliver(url,message,kind='slack',send=fetch){
  if(!endpoint(kind,url))return false
  let body
  if(message&&typeof message==='object'){
    body=structuredBody(message,kind)
    if(!body)return false
  }else{
    const text='Anthias · '+message
    body=kind==='discord'?{username:'Anthias',content:text,allowed_mentions:{parse:[]}}:
      kind==='teams'?{type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:{
        type:'AdaptiveCard',version:'1.2',body:[{type:'TextBlock',text,wrap:true}]
      }}]}:kind==='slack'?{text,mrkdwn:false,unfurl_links:false,unfurl_media:false}:{text}
  }
  try{
    const r=await send(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    return r.ok&&(kind==='slack'?(await r.text()).trim()==='ok':kind==='telegram'?(await r.json()).ok===true:true)
  }catch{return false}
}
