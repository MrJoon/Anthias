// Finds the logs the CLIs keep on this PC. Only folders and .jsonl files are listed, and links are not followed.
import {readdir} from 'node:fs/promises'
import {join} from 'node:path'

async function entries(dir){
  try{return await readdir(dir,{withFileTypes:true})}
  catch(error){
    if(['ENOENT','ENOTDIR'].includes(error.code))return []
    throw error
  }
}
export const folders=async dir=>(await entries(dir)).filter(e=>e.isDirectory()).map(e=>join(dir,e.name))
export const logs=async dir=>(await entries(dir)).filter(e=>e.isFile()&&e.name.endsWith('.jsonl')).map(e=>join(dir,e.name))
export const each=async(list,read)=>{
  const found=[]
  for(const item of list)found.push(...await read(item))
  return found
}

export const claudeRoots=(home,env)=>[env.CLAUDE_CONFIG_DIR,join(home,'.claude')].filter(Boolean).map(dir=>join(dir,'projects'))
// Subagents write the same lines one level down, in <project>/<session>/subagents.
export const claudeLogs=async root=>each(await folders(root),async project=>[...await logs(project),
  ...await each(await folders(project),session=>logs(join(session,'subagents')))])
