// Runs before the real app.js on the demo page: replaces the server with sample data, adds the banner and
// opens the screen named in the address. The app files themselves are not changed.
import {createDemoServer} from './server.js'
import {JOBS} from './sample-data.js'

const DOWNLOAD='https://github.com/MrJoon/Anthias/releases/latest'
const TABS={chat:'chat',result:'chat',detail:'chat',dashboard:'dash',projects:'tools',settings:'prefs'}
const root=document.documentElement,address=new URL(location.href),query=address.searchParams
const keep=(key,value)=>{try{value===null?localStorage.removeItem(key):localStorage.setItem(key,value)}catch{}}

// The installed app gets the browser's language from its server. A choice made on the page or in the address wins.
if(!/^ko\b/i.test(navigator.language||''))root.dataset.autoLang='en'
const asked=query.get('lang'),theme=query.get('theme')
if(['en','ko'].includes(asked))keep('anthias.language',asked)
if(['light','dark'].includes(theme))keep('anthias:theme',theme)
// Once stored, these leave the address, so the switches on the page still work after they reload it.
query.delete('lang');query.delete('theme')
history.replaceState(null,'',address.pathname+address.search)
let saved=asked
try{saved=localStorage.getItem('anthias.language')}catch{}
const ko=(['en','ko'].includes(saved)?saved:root.dataset.autoLang==='en'?'en':'ko')==='ko'

// Sample data starts over on every load, so requests remembered from the last visit no longer exist.
keep('anthias.requests',null)
keep('anthias.intro.v1','done')
Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:undefined})

const line=document.createElement('div')
line.id='demoBanner'
line.setAttribute('role','note')
const words=document.createElement('span')
words.textContent=ko?'데모 — 예시 데이터이며 AI가 연결되어 있지 않습니다':'Demo — sample data, no AI connected'
const link=document.createElement('a')
link.href=DOWNLOAD
link.target='_blank'
link.rel='noopener'
link.textContent=ko?'내려받기':'Download'
line.append(words,link)
const notice=document.createElement('div')
notice.id='demoNotice'
notice.setAttribute('role','status')
notice.setAttribute('popover','manual')
document.body.prepend(line)
document.body.append(notice)

let hide
function notify(text){
  notice.textContent=text
  notice.classList.add('open')
  // A popover also shows above an open window.
  try{notice.hidePopover?.();notice.showPopover?.()}catch{}
  clearTimeout(hide)
  hide=setTimeout(()=>{notice.classList.remove('open');try{notice.hidePopover?.()}catch{}},4000)
}
const server=createDemoServer({ko,notify})
// The corner notice about a newer AI tool would cover part of the screenshots. ?toast=1 shows it.
keep('anthias.cliUpdateDismissed',query.get('toast')==='1'?null:
  server.sample.state().cliUpdates.filter(row=>row.updateAvailable).map(row=>row.name+'@'+row.latest).sort().join())
globalThis.fetch=server
// ?screens=1 adds before and after pictures to the result, for checking that block.
if(query.get('screens')==='1'){
  const job=server.sample.jobs.find(item=>item.id===JOBS.ready)
  job.screens={state:'done',at:Date.now(),shots:['desktop','mobile'].map(device=>({path:'/',device,before:`before-${device}-0.jpg`,after:`after-${device}-0.jpg`}))}
}
window.open=()=>{notify(ko?'데모에서는 다른 주소를 열지 않습니다.':'The demo does not open other addresses.');return null}

function openView(view){
  document.querySelector(`[data-screen=${TABS[view]}]`)?.click()
  const job=view==='chat'?JOBS.running:['result','detail'].includes(view)?JOBS.ready:''
  if(!job)return
  const session=server.sample.jobs.find(item=>item.id===job).session
  ;[...document.querySelectorAll('#threadList .thread')].find(row=>row.dataset.name===session)?.click()
  if(view==='detail')window.dispatchEvent(new window.CustomEvent('anthias:detail',{detail:{id:job,session}}))
}
// The app writes ● here once the first state is on screen.
const connection=document.querySelector('#connection')
const watch=new MutationObserver(()=>{
  if(!connection.textContent.startsWith('●'))return
  watch.disconnect()
  const view=query.get('view')
  openView(Object.hasOwn(TABS,view??'')?view:'result')
  // The screenshot script waits for this.
  root.dataset.demoReady='yes'
})
watch.observe(connection,{childList:true,characterData:true,subtree:true})
