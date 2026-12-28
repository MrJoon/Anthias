const byId=id=>document.getElementById(id)
const list=byId('tools'),message=byId('message'),log=byId('log')
let ready=false
window.setup.log(text=>{
  log.hidden=false
  log.textContent=(log.textContent+text).slice(-12000)
  log.scrollTop=log.scrollHeight
})
async function run(action,name){
  for(const button of document.querySelectorAll('button'))button.disabled=true
  message.textContent=action==='install'?'설치 준비 중…':'확인 중…'
  if(action==='install')log.textContent=''
  try{
    const result=await window.setup[action](name)
    if(result?.rows)render(result)
    message.textContent=result?.message||''
  }catch(error){
    message.textContent=error.message
  }finally{
    for(const button of document.querySelectorAll('button'))button.disabled=false
    byId('start').disabled=!ready
  }
}
function render(result){
  ready=result.ready
  list.replaceChildren()
  for(const tool of [{name:'Git',label:'Git',installed:result.git,ready:result.git,status:result.git?'설치됨':'미설치',manual:true},...result.rows]){
    const row=document.createElement('div')
    row.className='row'
    const title=document.createElement('strong'),status=document.createElement('span')
    title.textContent=tool.label
    status.textContent=tool.status
    if(tool.ready)status.className='ready'
    row.append(title,status)
    function button(label,action){
      const element=document.createElement('button')
      element.textContent=label
      element.onclick=()=>run(action,tool.name)
      row.append(element)
    }
    if(!tool.installed)button(tool.manual?'설치 안내':'설치','install')
    else if(!tool.ready&&tool.status!=='사용 안 함'&&tool.status!=='한도 소진'){
      button('로그인','login')
      if(tool.canTest)button('연결 검사','test')
    }
    list.append(row)
  }
}
byId('check').onclick=()=>run('check')
byId('start').onclick=()=>run('start')
void run('check')
