const byId=id=>document.getElementById(id)
const list=byId('tools'),message=byId('message'),log=byId('log'),language=byId('language'),remote=byId('remote'),failed=byId('failed')
let ready=false,busy=false,text={},result,notice
const tr=key=>text[key]??key
const about={Git:'setup.aboutGit',Codex:'setup.aboutCodex',Claude:'setup.aboutClaude',Gemini:'setup.aboutGemini',Grok:'setup.aboutGrok'}
window.setup.log(chunk=>{
  log.hidden=false
  log.textContent=(log.textContent+chunk).slice(-12000)
  log.scrollTop=log.scrollHeight
})
// A key is worded again when the language changes. An error arrives already translated.
function say(key,error=''){
  notice=key
  message.textContent=key?tr(key):error
}
function enable(){
  for(const button of document.querySelectorAll('button'))button.disabled=busy
  byId('start').disabled=busy||!ready
}
// Electron puts its own words before the message of a failed call.
const reason=error=>error.message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/,'')
function offerGuide(name){
  failed.hidden=false
  byId('guide').onclick=()=>run('guide',name)
}
async function run(action,name){
  busy=true
  failed.hidden=true
  enable()
  say(action==='install'?'setup.installing':'setup.checking')
  if(action==='install')log.textContent=''
  try{
    const next=await window.setup[action](name)
    if(next?.rows)render(next)
    say(next?.notice)
    if(next?.failed)offerGuide(name)
  }catch(error){
    say(null,reason(error))
    if(action==='install')offerGuide(name)
  }finally{
    busy=false
    enable()
  }
}
function render(next){
  result=next
  ready=result.ready
  list.replaceChildren()
  for(const tool of [{name:'Git',label:'Git',installed:result.git,ready:result.git,status:result.git?'installed':'missing'},...result.rows]){
    const row=document.createElement('div')
    row.className='row'
    const title=document.createElement('strong'),status=document.createElement('span')
    const note=document.createElement('small'),label=document.createElement('div')
    label.className='name'
    title.textContent=tool.label
    note.textContent=tr(about[tool.name])
    label.append(title,note)
    status.textContent=tr('status.'+tool.status)
    if(tool.ready)status.className='ready'
    row.append(label,status)
    function button(key,action){
      const element=document.createElement('button')
      element.textContent=tr(key)
      element.onclick=()=>run(action,tool.name)
      row.append(element)
    }
    if(!tool.installed)button('setup.install','install')
    else if(!tool.ready&&tool.status!=='off'&&tool.status!=='exhausted'){
      button('setup.login','login')
      if(tool.canTest)button('setup.test','test')
    }
    list.append(row)
  }
}
function translate(next){
  text=next.text
  language.value=next.language
  document.documentElement.lang=next.language
  document.title='Anthias · '+tr('setup.title')
  for(const element of document.querySelectorAll('[data-text]'))element.textContent=tr(element.dataset.text)
  for(const element of document.querySelectorAll('[data-label]'))element.setAttribute('aria-label',tr(element.dataset.label))
  if(result)render(result)
  if(notice)say(notice)
  enable()
}
async function refresh(){
  translate(await window.setup.language())
  remote.checked=await window.setup.remoteOnStart()
}
const attempt=action=>action().catch(error=>say(null,reason(error)))
language.onchange=()=>attempt(async()=>translate(await window.setup.setLanguage(language.value)))
remote.onchange=()=>attempt(()=>window.setup.setRemoteOnStart(remote.checked))
window.setup.changed(()=>attempt(refresh))
byId('check').onclick=()=>run('check')
byId('start').onclick=()=>run('start')
void attempt(refresh).then(()=>run('check'))
