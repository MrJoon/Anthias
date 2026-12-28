import fs from 'node:fs'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {randomBytes,timingSafeEqual} from 'node:crypto'
import {spawn} from 'node:child_process'

// The local port runs work and issues owner keys, so being on this computer is not enough.
// The key only lives in a private file. Browsers receive it once through a short-lived code.
const KEY=/^[A-Za-z0-9_-]{32}$/
export const localKeyPath=(home=homedir())=>join(home,'.anthias','local-key')
export function readLocalKey(home){
  try{
    const path=localKeyPath(home),stat=fs.lstatSync(path)
    if(!stat.isFile())return ''
    const value=fs.readFileSync(path,'utf8').trim()
    return KEY.test(value)?value:''
  }catch{return ''}
}
export function ensureLocalKey(home){
  const found=readLocalKey(home)
  if(found){fs.chmodSync(localKeyPath(home),0o600);return found}
  const path=localKeyPath(home),value=randomBytes(24).toString('base64url')
  fs.mkdirSync(join(path,'..'),{recursive:true,mode:0o700})
  // Never write through a link or reuse a damaged file.
  fs.rmSync(path,{force:true})
  fs.writeFileSync(path,value+'\n',{flag:'wx',mode:0o600})
  return value
}
export function localCodes(now=Date.now){
  const codes=new Map()
  return {
    issue(){
      for(const [code,expires] of codes)if(expires<=now())codes.delete(code)
      if(codes.size>=20)codes.delete(codes.keys().next().value)
      const code=randomBytes(24).toString('base64url')
      codes.set(code,now()+60000)
      return code
    },
    redeem(code){
      const expires=typeof code==='string'?codes.get(code):0
      codes.delete(code)
      return Boolean(expires&&expires>now())
    }
  }
}
export function sameKey(a,b){
  const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''))
  return x.length>0&&x.length===y.length&&timingSafeEqual(x,y)
}
export async function localLink(origin,key=readLocalKey(),fetchImpl=globalThis.fetch){
  const res=await fetchImpl(origin+'/local-auth',{method:'POST',headers:{'content-type':'application/json',origin,authorization:'Bearer '+key},body:'{"action":"code"}'})
  if(!res.ok)throw Error('로컬 인증에 실패했습니다 ('+res.status+')')
  return origin+'/#local='+(await res.json()).code
}
export function openBrowser(url){
  const [cmd,...args]=process.platform==='win32'?['rundll32.exe','url.dll,FileProtocolHandler',url]:[process.platform==='darwin'?'open':'xdg-open',url]
  spawn(cmd,args,{stdio:'ignore'}).on('error',()=>console.log(url)).unref()
}
