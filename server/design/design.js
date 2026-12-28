import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {command,cliEnv} from '../platform/platform.js'
import {withProvider} from '../ai/provider-slots.js'

const exec=promisify(execFile)
const providers=['claude','stitch']
export const validDesign=name=>name===''||providers.includes(name)

const markupPrompt='Design one screen and reply with a single <main>...</main> HTML element only: no explanation, no code fence, no files. '+
  'Style it with standard Tailwind CSS v3 utility classes. Arbitrary values in square brackets, <style>, scripts, SVG, images and external resources are removed before rendering, so do not use them. '+
  'Use real <button> elements at least 44px tall and text contrast of at least 4.5:1. Show only facts given in the request; label missing values as not provided instead of inventing them. '

async function invoke(name,args,cwd,timeout=12000){
  const env=cliEnv()
  if(name==='stitch'){
    for(const k of ['STITCH_ACCESS_TOKEN','STITCH_API_KEY'])if(process.env[k])env[k]=process.env[k]
  }
  const run=()=>exec(...command(name,args),{cwd,env,timeout,maxBuffer:4*1024*1024,windowsHide:true})
  const {stdout}=await (name==='claude'&&args.includes('-p')?withProvider('Claude',{},run):run())
  return stdout
}

async function isolated(fn){
  const dir=await mkdtemp(join(tmpdir(),'anthias-design-'))
  try{return await fn(dir)}finally{await rm(dir,{force:true,recursive:true})}
}

export function designTools(run=invoke){
  const rows={},busy=new Set()
  function status(name){
    const row=rows[name]
    return {name,...row,busy:busy.has(name)}
  }
  async function check(name,probe=false){
    if(!providers.includes(name)||busy.has(name))return false
    busy.add(name)
    const row={state:'unknown',checkedAt:Date.now()}
    try{
      await isolated(async dir=>{
        const call=(args,time)=>run(name,args,dir,time)
        const version=await call(['--version'])
        row.version=version.match(/\d+\.\d+\.\d+/)?.[0]||''
        if(name==='claude'){
          const login=JSON.parse(await call(['auth','status','--json']))
          if(!login.loggedIn){row.state='login';return}
          if(login.authMethod!=='claude.ai'){row.state='account';return}
          row.state='signedIn'
          if(!probe)return
          const output=await call(['-p','--no-session-persistence','--tools','','--strict-mcp-config','--max-turns','1','--output-format','stream-json','--verbose','Return exactly OK. No tools.'],45000)
          const events=output.trim().split('\n').map(s=>JSON.parse(s))
          if(!events.some(e=>e.type==='result'&&!e.is_error&&e.subtype==='success'))throw Error()
          row.state='verified'
        }else{
          const s=JSON.parse(await call(['status','--json']))
          if(!s.canvas?.present&&!s.authenticated){row.state='login';return}
          row.state=s.canvas?.present?'credential':'signedIn'
          if(!probe)return
          const result=JSON.parse(await call(['find','projects','--limit','1','--no-cache','--json'],25000))
          if(!result||typeof result!=='object'||result.error||result.success===false)throw Error()
          row.state='verified'
        }
      })
    }catch(e){
      if(e.code==='ENOENT')row.state='missing'
      else if(name==='claude'&&e.code===1&&/"loggedIn"\s*:\s*false/.test(e.stdout))row.state='login'
      else if(name==='stitch'&&/MISSING_CANVAS_CREDENTIALS/.test(String(e.stderr)+e.stdout))row.state='canvas'
      else row.state='failed'
    }finally{rows[name]=row;busy.delete(name)}
    return true
  }
  async function loginStitch(){
    if(busy.has('stitch'))return false
    busy.add('stitch')
    try{
      await isolated(dir=>run('stitch',['login','--json'],dir,135000))
    }finally{busy.delete('stitch')}
    return check('stitch',true)
  }
  async function generate(name,brief,device,existing){
    if(!providers.includes(name)||busy.has(name)||rows[name]?.state!=='verified')throw Error()
    busy.add(name)
    try{
      return await isolated(async dir=>{
        if(name==='stitch'){
          const project=existing?{data:{id:existing}}:JSON.parse(await run(name,['create','project','--title','Anthias','--json'],dir,30000))
          const id=String(project?.data?.id||project?.data?.name||'').replace(/^projects\//,'')
          if(project.success===false||!/^[a-zA-Z0-9_-]+$/.test(id))throw Error()
          const url='https://stitch.withgoogle.com/projects/'+id
          try{
            const msg=JSON.parse(await run(name,['create','message','--project',id,'--content='+device+' UI: '+brief,'--json'],dir,45000))
            if(!msg?.success)throw Error()
            return {url,notice:'시안 요청을 접수했습니다. 생성 진행 상황은 Stitch에서 확인하세요.'}
          }catch{return {url,notice:'프로젝트는 생성됐지만 시안 접수를 확인하지 못했습니다. 다시 요청하기 전에 Stitch를 확인하세요.'}}
        }
        // Headless Claude has no design canvas, so ask for markup and render it locally.
        const result=JSON.parse(await run(name,['--no-session-persistence','--strict-mcp-config','--tools','','--max-turns','1','--output-format','json','-p',
          markupPrompt+(device==='MOBILE'?'390x844 phone':'1440x900 desktop')+' UI.\n'+brief],dir,300000))
        const html=!result.is_error&&result.result?.match(/<main\b[\s\S]*<\/main>/i)?.[0]
        if(!html)throw Error()
        return {html}
      })
    }finally{busy.delete(name)}
  }
  async function fetchScreen(id,previous=''){
    if(!/^[a-zA-Z0-9_-]+$/.test(id)||busy.has('stitch'))return
    busy.add('stitch')
    try{
      return await isolated(async dir=>{
        const call=args=>run('stitch',args,dir,30000)
        const files=JSON.parse(await call(['find','files','--project',id,'--json','--no-cache'])).data.items
        const screen=files.filter(f=>/^screens\/[\w./-]+\.html$/.test(f.path)&&!f.path.includes('..'))
          .sort((a,b)=>Date.parse(b.updateTime)-Date.parse(a.updateTime))[0]
        if(!screen)return
        const revision=screen.path+'#'+(screen.etag||screen.updateTime)
        if(revision===previous)return
        const read=path=>call(['get','file',path,'--project',id,'--stdout','--no-cache'])
        const source=await read(screen.path)
        const theme=files.some(f=>f.path==='tailwind.config.js')?await read('tailwind.config.js').catch(()=>''):''
        return {source,theme,revision}
      })
    }finally{busy.delete('stitch')}
  }
  return {check,loginStitch,generate,fetchScreen,status:()=>providers.map(status),scan:()=>Promise.all(providers.map(n=>check(n)))}
}
