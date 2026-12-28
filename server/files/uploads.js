import fs from 'node:fs'
import {join} from 'node:path'

export const folder='anthias-uploads',marker='# Anthias private uploads\n*\n'
export const maxFile=10*1024*1024
export function directory(root,create){
  if(fs.realpathSync(root)!==root)throw Error()
  const dir=join(root,folder),ignore=join(dir,'.gitignore')
  if(create&&!fs.existsSync(dir)){
    fs.mkdirSync(dir,{mode:0o700})
    fs.writeFileSync(ignore,marker,{flag:'wx',mode:0o600})
  }
  if(!fs.lstatSync(dir).isDirectory()||!fs.lstatSync(ignore).isFile()||
     fs.statSync(ignore).size!==marker.length||fs.readFileSync(ignore,'utf8')!==marker)throw Error()
  return dir
}
export function check(name){
  if(typeof name!=='string'||!name||Buffer.byteLength(name)>200||/^[. ]|[. ]$|[\x00-\x1f\x7f/\\:*?"<>|]|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))throw Error()
}
function files(dir){
  let size=0
  const names=fs.readdirSync(dir).filter(n=>n!=='.gitignore')
  for(const name of names){
    check(name)
    const stat=fs.lstatSync(join(dir,name))
    if(!stat.isFile()||stat.nlink!==1||stat.size>maxFile)throw Error()
    size+=stat.size
  }
  return {names,size}
}
export function upload(root,{name,data}){
  check(name)
  if(typeof data!=='string')throw Error()
  const bytes=Buffer.from(data,'base64')
  if(bytes.length>maxFile||bytes.toString('base64')!==data)throw Error()
  const dir=directory(root,true),{names,size}=files(dir)
  if(names.length>=100||size+bytes.length>10*maxFile)return 413
  const path=join(dir,name)
  let fd
  try{fd=fs.openSync(path,'wx',0o600)}catch(e){if(e.code==='EEXIST')return 409;throw e}
  try{fs.writeFileSync(fd,bytes)}catch(e){fs.unlinkSync(path);throw e}finally{fs.closeSync(fd)}
  return 201
}
export function includeUploads(root,work){
  const src=directory(root,false),{names,size}=files(src)
  if(!names.length||names.length>100||size>10*maxFile||fs.existsSync(join(work,folder)))throw Error()
  const dest=directory(fs.realpathSync(work),true)
  for(const name of names)fs.copyFileSync(join(src,name),join(dest,name),fs.constants.COPYFILE_EXCL)
}
