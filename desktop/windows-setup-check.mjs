// Presses the real buttons of the packaged setup window on a disposable Windows runner:
// installs every tool, then checks that Sign in leads to the official sign-in page.
// It never signs in. Usage: node desktop/windows-setup-check.mjs <folder of Anthias.exe> <output folder> <codex|claude|gemini|grok>
import {spawn,spawnSync} from 'node:child_process'
import {appendFileSync,existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

if(process.platform!=='win32'||!process.env.GITHUB_ACTIONS)throw Error('Run this only on a disposable Windows runner: it installs programs.')
const folder=resolve(process.argv[2]),out=resolve(process.argv[3])
const exe=join(folder,'Anthias.exe'),port=9333
mkdirSync(out,{recursive:true})
const results=[]
function note(name,ok,detail=''){
  results.push({name,ok,detail})
  const line=`${ok?'PASS':'FAIL'} ${name}${detail?' - '+detail:''}`
  console.log(line)
  appendFileSync(join(out,'result.txt'),line+'\n')
}

const helper=join(out,'helper.ps1')
writeFileSync(helper,String.raw`
param([string]$Action,[string]$Value,[string]$File)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,UIAutomationClient,UIAutomationTypes
Add-Type @'
using System;using System.Text;using System.Collections.Generic;using System.Runtime.InteropServices;
public static class Native{
  delegate bool Each(IntPtr h,IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e,IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
  public static List<IntPtr> Dialogs(HashSet<uint> pids){
    var found=new List<IntPtr>();
    EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);var s=new StringBuilder(64);GetClassName(h,s,64);
      if(pids.Contains(p)&&IsWindowVisible(h)&&s.ToString()=="#32770")found.Add(h);return true;},IntPtr.Zero);
    return found;
  }
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static bool Front(IntPtr h){SetForegroundWindow(h);System.Threading.Thread.Sleep(300);return GetForegroundWindow()==h;}
  public static string Windows(){
    var all=new StringBuilder();
    EnumWindows((h,l)=>{if(!IsWindowVisible(h))return true;uint p;GetWindowThreadProcessId(h,out p);
      var c=new StringBuilder(128);GetClassName(h,c,128);var t=new StringBuilder(256);GetWindowText(h,t,256);
      all.AppendLine(p+" "+c+" "+t);return true;},IntPtr.Zero);
    return all.ToString();
  }
  [StructLayout(LayoutKind.Sequential)] public struct XY{public short X,Y;}
  [StructLayout(LayoutKind.Sequential)] public struct Info{public XY Size,Cursor;public ushort Attr;public short L,T,R,B;public XY Max;}
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("kernel32.dll")] static extern bool AttachConsole(uint p);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern IntPtr CreateFile(string n,uint a,uint s,IntPtr x,uint c,uint f,IntPtr t);
  [DllImport("kernel32.dll")] static extern bool GetConsoleScreenBufferInfo(IntPtr h,out Info i);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern bool ReadConsoleOutputCharacter(IntPtr h,StringBuilder s,uint n,XY at,out uint read);
  public static string Text(uint pid){
    FreeConsole();
    if(!AttachConsole(pid))return "";
    var h=CreateFile("CONOUT$",0xC0000000,3,IntPtr.Zero,3,0,IntPtr.Zero);Info i;var all=new StringBuilder();
    if(GetConsoleScreenBufferInfo(h,out i))for(short y=0;y<=i.B&&y<400;y++){
      var s=new StringBuilder(i.Size.X+1);uint n;ReadConsoleOutputCharacter(h,s,(uint)i.Size.X,new XY{X=0,Y=y},out n);
      all.AppendLine(s.ToString(0,Math.Min((int)n,s.Length)).TrimEnd());
    }
    FreeConsole();return all.ToString();
  }
}
'@
switch($Action){
  'dialog'{
    $pids=New-Object 'System.Collections.Generic.HashSet[uint32]'
    Get-Process Anthias | ForEach-Object{[void]$pids.Add([uint32]$_.Id)}
    foreach($h in [Native]::Dialogs($pids)){
      $box=[Windows.Automation.AutomationElement]::FromHandle($h)
      $all=$box.FindAll('Descendants',[Windows.Automation.Condition]::TrueCondition)
      $text=($all | ForEach-Object{$_.Current.Name} | Where-Object{$_}) -join ' | '
      $button=$all | Where-Object{$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.Name -eq $Value} | Select-Object -First 1
      if($button){
        $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        [IO.File]::WriteAllText($File,$text)
        exit 0
      }
      # Enter presses the default button, which is Install.
      if([Native]::Front($h)){
        [Windows.Forms.SendKeys]::SendWait('{ENTER}')
        [IO.File]::WriteAllText($File,'(Enter) '+$text)
        exit 0
      }
    }
    exit 3
  }
  'windows'{
    $text=[Native]::Windows()
    foreach($p in Get-Process Anthias){
      $mine=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty,$p.Id)
      foreach($w in [Windows.Automation.AutomationElement]::RootElement.FindAll('Children',$mine)){
        foreach($e in $w.FindAll('Descendants',[Windows.Automation.Condition]::TrueCondition)){
          $text+="  "+$p.Id+" "+$e.Current.ClassName+" "+$e.Current.ControlType.ProgrammaticName+" "+$e.Current.Name+[Environment]::NewLine
        }
      }
    }
    [IO.File]::WriteAllText($File,$text)
  }
  'shot'{
    $b=[Windows.Forms.SystemInformation]::VirtualScreen
    $i=New-Object Drawing.Bitmap $b.Width,$b.Height
    [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size)
    $i.Save($File)
  }
  'processes'{
    $list=@(Get-CimInstance Win32_Process | Where-Object{$_.CommandLine} | Select-Object ProcessId,Name,CommandLine)
    [IO.File]::WriteAllText($File,(ConvertTo-Json $list -Compress))
  }
  'console'{[IO.File]::WriteAllText($File,[Native]::Text([uint32]$Value))}
}
`)
const windowsPowershell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
function help(action,value='',file=join(out,'helper.tmp')){
  // PowerShell 7 on the runner leaves a module path that Windows PowerShell cannot use.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toLowerCase()!=='psmodulepath'))
  const r=spawnSync(windowsPowershell,['-NoProfile','-ExecutionPolicy','Bypass','-File',helper,action,String(value)||'none',file],{encoding:'utf8',timeout:60000,windowsHide:true,env})
  if(r.status!==0&&r.status!==3)console.log('helper',action,r.status,r.error?.message??'',(r.stderr||'').slice(0,600))
  return r.status===0
}
const {readFileSync}=await import('node:fs')
const read=()=>readFileSync(join(out,'helper.tmp'),'utf8')
const shot=name=>help('shot','',join(out,name+'.png'))
const processes=()=>help('processes')?JSON.parse(read().replace(/^\uFEFF/,'')):[]

// --- the setup window, through the app's own debugging port
let socket,sequence=0
const waiting=new Map()
async function connect(){
  for(let i=0;i<90;i++){
    try{
      const pages=await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      const page=pages.find(x=>x.type==='page'&&/setup\.html/.test(x.url))
      if(page){
        socket=new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((ok,no)=>{socket.onopen=ok;socket.onerror=()=>no(Error('debugging connection failed'))})
        socket.onmessage=({data})=>{const m=JSON.parse(data);waiting.get(m.id)?.(m);waiting.delete(m.id)}
        return
      }
    }catch{}
    await delay(1000)
  }
  throw Error('The setup window did not open.')
}
function send(method,params={}){
  return new Promise(done=>{const id=++sequence;waiting.set(id,done);socket.send(JSON.stringify({id,method,params}))})
}
async function page(expression){
  const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(r.result?.exceptionDetails)throw Error(JSON.stringify(r.result.exceptionDetails).slice(0,400))
  return r.result?.result?.value
}
async function pageShot(name){
  const r=await send('Page.captureScreenshot',{format:'png'})
  if(r.result?.data)writeFileSync(join(out,name+'.png'),Buffer.from(r.result.data,'base64'))
}
const view=()=>page(`({message:document.getElementById('message').textContent,log:document.getElementById('log').textContent.slice(-1500),
  busy:document.getElementById('check').disabled,guide:!document.getElementById('failed').hidden,
  rows:[...document.querySelectorAll('.row')].map(r=>({name:r.querySelector('strong').textContent,status:r.children[1].textContent,buttons:[...r.querySelectorAll('button')].map(b=>b.textContent)}))})`)
const press=(row,label)=>page(`(()=>{const r=[...document.querySelectorAll('.row')].find(r=>r.querySelector('strong').textContent===${JSON.stringify(row)});
  const b=r&&[...r.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)});if(!b||b.disabled)return false;b.click();return true})()`)
async function idle(seconds){
  for(let i=0;i<seconds;i++){
    const v=await view()
    if(!v.busy)return v
    await delay(1000)
  }
  return {...await view(),timedOut:true}
}

const browsers=/^(msedge|chrome|firefox|iexplore|brave)\.exe$/i
const closeBrowsers=()=>{for(const n of ['msedge.exe','chrome.exe','firefox.exe','iexplore.exe'])spawnSync('taskkill',['/f','/t','/im',n],{stdio:'ignore'})}
const tools=[
  {row:'Codex',id:'codex',command:'codex login',hosts:/(^|\.)openai\.com$/},
  {row:'Claude Code',id:'claude',command:'claude auth login',hosts:/(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/},
  {row:'Gemini CLI (agy)',id:'gemini',command:'agy login',hosts:/(^|\.)google\.com$/},
  {row:'Grok CLI',id:'grok',command:'grok login',hosts:/(^|\.)(x\.ai|grok\.com)$/}
]
const tool=tools.find(t=>t.id===process.argv[4])
if(!tool)throw Error('Name one tool: '+tools.map(t=>t.id).join(', '))
// Only the host and path: the rest holds one-time sign-in values.
const urls=text=>[...text.matchAll(/https:\/\/[^\s"'<>|]+/g)].flatMap(([u])=>{try{const x=new URL(u);return [{host:x.hostname,path:x.pathname}]}catch{return []}})

async function install(row,id,seconds){
  const before=(await view()).rows.find(r=>r.name===row)
  if(!before?.buttons.includes('Install'))return note(`${row}: starts as not installed`,false,JSON.stringify(before))
  if(!await press(row,'Install'))throw Error(row+': Install could not be pressed')
  let asked=''
  for(let i=0;i<15&&!asked;i++){
    await delay(1200)
    if(!i)shot(id+'-1-question')
    if(help('dialog','Install'))asked=read()
  }
  note(`${row}: asks before installing`,!!asked,asked)
  if(!asked){
    shot(id+'-error')
    if(help('windows'))console.log(read())
    throw Error('The question could not be answered, so the rest was not checked.')
  }
  const v=await idle(seconds)
  await pageShot(id+'-2-installed')
  const after=v.rows.find(r=>r.name===row)
  const ok=!v.timedOut&&!!after&&!after.buttons.includes('Install')
  note(`${row}: installed and found without restarting`,ok,`${v.message} [${after?.status}]`)
  if(!ok)console.log(v.log)
}

async function signIn({row,id,command,hosts}){
  closeBrowsers()
  // Programs change the title, so a new terminal window is what counts.
  const terminals=()=>help('windows')?read().split(/\r?\n/).filter(l=>/^\d+ (ConsoleWindowClass|CASCADIA_HOSTING_WINDOW_CLASS) /.test(l)):[]
  const before=terminals().length
  if(!await press(row,'Sign in'))return note(`${row}: Sign in button`,false)
  let opened,printed,text='',terminal
  for(let i=0;i<30&&!opened;i++){
    await delay(1000)
    const list=processes()
    // Not the hidden command that starts it.
    const loginArgs=command.slice(command.indexOf(' '))
    terminal=list.find(p=>/^cmd\.exe$/i.test(p.Name)&&!/\bstart\b/.test(p.CommandLine)&&
      (p.CommandLine.includes('/k '+command)||p.CommandLine.includes('ANTHIAS_LOGIN_BIN')&&p.CommandLine.includes(loginArgs)))??terminal
    opened=list.filter(p=>browsers.test(p.Name)).flatMap(p=>urls(p.CommandLine)).find(u=>hosts.test(u.host))
    if(terminal&&help('console',terminal.ProcessId)){
      text=read()
      printed=urls(text).find(u=>hosts.test(u.host))??printed
    }
  }
  await delay(8000)
  shot(id+'-3-sign-in')
  const now=terminals()
  note(`${row}: a terminal window opened`,!!terminal&&now.length>before,now.length>before?'':now.join(' ; '))
  note(`${row}: the setup window is ready again`,!(await view()).busy,(await view()).message)
  const show=u=>u?u.host+u.path:'none'
  note(`${row}: reached the official sign-in page`,!!(opened||printed),`browser ${show(opened)}, terminal ${show(printed)}`)
  if(!opened)console.log(`--- ${row} terminal\n`+text.replace(/https:\/\/\S+/g,u=>u.split('?')[0]).replace(/\n{3,}/g,'\n\n').slice(0,3000))
  if(terminal)spawnSync('taskkill',['/f','/t','/pid',String(terminal.ProcessId)],{stdio:'ignore'})
  closeBrowsers()
  await idle(30)
}

for(const name of ['git','codex','claude','agy','grok','winget']){
  const r=spawnSync('where',[name],{encoding:'utf8'})
  console.log('before:',name,r.status===0?r.stdout.trim().replace(/\r?\n/g,' ; '):'not on this computer')
}
// Most computers have no Node.js, so the app must not find the one on the runner.
const system=process.env.SystemRoot
const bare=[join(system,'System32'),system,join(system,'System32','Wbem'),join(system,'System32','WindowsPowerShell','v1.0'),join(process.env.LOCALAPPDATA,'Microsoft','WindowsApps')].join(';')
const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(path|psmodulepath|node_.*|npm_.*)$/i.test(k))),Path:bare}
// A user folder with the characters that break unquoted commands. Many Korean computers have a Korean one.
const home=join(process.env.RUNNER_TEMP,'홍 길동 & (테스트)')
// Windows makes these with every account, and Electron cannot start without them.
for(const [key,name] of [['APPDATA','Roaming'],['LOCALAPPDATA','Local']]){
  const data=join(home,'AppData',name)
  mkdirSync(data,{recursive:true})
  for(const old of Object.keys(env))if(old.toUpperCase()===key)delete env[old]
  env[key]=data
}
for(const old of Object.keys(env))if(old.toUpperCase()==='USERPROFILE')delete env[old]
env.USERPROFILE=home
note('This computer has no Node.js or Git for the app',['node','git'].every(name=>spawnSync(join(system,'System32','where.exe'),[name],{env}).status!==0))
// A new Edge covers the page with its welcome screen.
spawnSync('reg',['add','HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge','/v','HideFirstRunExperience','/t','REG_DWORD','/d','1','/f'],{stdio:'ignore'})
const app=spawn(exe,[`--remote-debugging-port=${port}`,'--remote-allow-origins=*'],{stdio:'ignore',env})
try{
  await connect()
  for(let i=0;i<60&&(await view()).rows.length<5;i++)await delay(1000)
  const first=await idle(60)
  await pageShot('0-setup')
  shot('0-desktop')
  note('Setup window opens',first.rows.length===5,first.rows.map(r=>r.name+': '+r.status).join(', '))
  // Codex goes first, as on a computer where Git is installed last.
  const git=()=>install('Git','git',420)
  if(tool.id!=='codex')await git()
  await install(tool.row,tool.id,300)
  if(tool.id==='codex')await git()
  note('Tools went to the unusual user folder',tool.id==='gemini'||existsSync(join(home,'.anthias','tools')),home)
  await signIn(tool)
  await page(`document.getElementById('check').click()`)
  const last=await idle(90)
  await pageShot('9-end')
  note('Check again still works',!last.timedOut,last.rows.map(r=>r.name+': '+r.status).join(', '))
}catch(error){
  shot('error')
  note('Check finished',false,error.message)
}finally{
  spawnSync('taskkill',['/f','/t','/pid',String(app.pid)],{stdio:'ignore'})
}

// cloudflared: download, SHA-256 and a first start. No tunnel is opened.
const script=join(folder,'resources','server','server','remote','cloudflared.js')
const code=`const {installCloudflared}=await import(${JSON.stringify('file:///'+script.replaceAll('\\','/'))});process.stdout.write(await installCloudflared())`
const got=spawnSync(join(folder,'resources','server','bin','node.exe'),['--input-type=module','-e',code],{encoding:'utf8',timeout:180000})
const version=got.status===0&&existsSync(got.stdout)?spawnSync(got.stdout,['--version'],{encoding:'utf8',timeout:60000}):null
note('cloudflared: installs and starts',version?.status===0,(version?.stdout||got.stderr||'').trim().slice(0,300))

process.exitCode=results.every(r=>r.ok)?0:1
process.exit()
