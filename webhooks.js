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
  const body=kind==='discord'?{content:text,allowed_mentions:{parse:[]}}:
    kind==='teams'?{type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:{
      type:'AdaptiveCard',version:'1.2',body:[{type:'TextBlock',text,wrap:true}]
    }}]}:kind==='slack'?{text,mrkdwn:false,unfurl_links:false,unfurl_media:false}:{text}
  try{
    const r=await send(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    return r.ok&&(kind==='slack'?(await r.text()).trim()==='ok':kind==='telegram'?(await r.json()).ok===true:true)
  }catch{return false}
}
