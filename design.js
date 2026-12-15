import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {command} from './platform.js'
import {cliEnv} from './runner.js'

const exec=promisify(execFile)
const providers=['claude','stitch']
export const validDesign=name=>name===''||providers.includes(name)

async function invoke(name,args,cwd,timeout=12000){
  const env=cliEnv()
  if(name==='stitch'){
    for(const k of ['STITCH_ACCESS_TOKEN','STITCH_API_KEY'])if(process.env[k])env[k]=process.env[k]
  }
  const {stdout}=await exec(...command(name,args),{cwd,env,timeout,maxBuffer:4*1024*1024,windowsHide:true})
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
          const [major,minor,patch]=row.version.split('.').map(Number)
          if(major<2||major===2&&(minor<1||minor===1&&patch<265)){row.state='upgrade';return}
          row.state='signedIn'
          if(!probe)return
          const output=await call(['-p','--no-session-persistence','--tools','','--strict-mcp-config','--max-turns','1','--output-format','stream-json','--verbose','Return exactly OK. No tools.'],45000)
          const events=output.trim().split('\n').map(s=>JSON.parse(s))
          const init=events.find(e=>e.type==='system'&&e.subtype==='init')
          if(!events.some(e=>e.type==='result'&&!e.is_error&&e.subtype==='success'))throw Error()
          row.state=init?.slash_commands?.includes('design')||init?.skills?.includes('design')?'verified':'unavailable'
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
  async function generate(name,brief,device,staticPreview=false,existing){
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
        const raw=staticPreview?await run(name,['--no-session-persistence','--strict-mcp-config','--tools','','--max-turns','1','--output-format','json','-p',
          'Return one static SVG document with xmlns="http://www.w3.org/2000/svg", inline styles, no scripts or external resources, no files. '+(device==='MOBILE'?'390x760':'1280x800')+' UI. '+brief],dir,180000):await run(name,['--no-session-persistence','--strict-mcp-config','--tools','Artifact','--max-turns','6','--output-format','json','-p',
          '/design '+device+' UI. Create a private design artifact and return its claude.ai URL. Do not publish publicly. If artifacts are unavailable, reply with a self-contained static SVG mockup inline, including width and height, no external resources, no scripts or file writes.\n'+brief],dir,180000)
        const result=JSON.parse(raw)
        if(result.is_error)throw Error()
        const url=!staticPreview&&result.result?.match(/https:\/\/claude\.ai\/(?:artifacts|design|share)\/[A-Za-z0-9/_-]+/)?.[0]
        const svg=result.result?.match(/<svg\b[^>]*>[\s\S]*?<\/svg>/i)?.[0]
        if(!url&&svg&&svg.length<400000&&/xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(svg)){
          return {preview:Buffer.from(svg).toString('base64'),notice:'Claude가 반환한 정적 시안입니다. 이 페이지에서만 표시됩니다.'}
        }
        if(!url)return {notice:'Claude가 시안 링크를 반환하지 않았습니다. 조직의 Artifacts 권한과 비대화형 실행 설정을 확인하거나 Claude Code에서 /design 으로 요청하세요.'}
        return {url}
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
