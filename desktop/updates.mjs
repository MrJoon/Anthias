import {createHash} from 'node:crypto'
import {renameSync,rmSync} from 'node:fs'
import {open} from 'node:fs/promises'

const repository='MrJoon/Anthias'
const endpoint='https://api.github.com/repos/'+repository+'/releases/latest'
const releases='https://github.com/'+repository+'/releases'
const stable=/^(?:0|[1-9]\d{0,15})\.(?:0|[1-9]\d{0,15})\.(?:0|[1-9]\d{0,15})$/

export const isStable=value=>typeof value==='string'&&stable.test(value)

export function newer(next,current){
  const left=next.split('.').map(BigInt)
  const right=current.split('.').map(BigInt)
  const difference=left.findIndex((part,i)=>part!==right[i])
  return difference>=0&&left[difference]>right[difference]
}

export const releasePage=version=>releases+'/tag/v'+version

export async function availableUpdate({version,platform,arch,fetchImpl=fetch}){
  const windows=platform==='win32'&&arch==='x64'
  const mac=platform==='darwin'&&['arm64','x64'].includes(arch)
  if(!isStable(version)||(!windows&&!mac))return null

  const response=await fetchImpl(endpoint,{
    headers:{accept:'application/vnd.github+json'},
    redirect:'error',
    signal:AbortSignal.timeout(10000)
  })
  if(!response.ok)return null

  const release=await response.json()
  const tag=release?.tag_name
  if(typeof tag!=='string'||!tag.startsWith('v'))return null
  const next=tag.slice(1)
  if(release.draft||release.prerelease||!isStable(next)||!newer(next,version))return null

  const file=windows?`Anthias-${next}-win-x64.zip`:`Anthias-${next}-mac-${arch}.zip`
  if(!Array.isArray(release.assets)||!release.assets.some(asset=>asset?.name===file&&asset.state==='uploaded'))return null
  return {
    version:next,file,
    url:`${releases}/download/${tag}/${file}`,
    sums:`${releases}/download/${tag}/SHA256SUMS`
  }
}

// The release cannot be installed as it is, so trying again will not help.
// Any other error, such as a lost connection, is worth another try later.
export class UpdateRejected extends Error{}

const maxZip=600*1024*1024
const maxSums=64*1024
const assetHosts=['release-assets.githubusercontent.com','objects.githubusercontent.com']

export function allowedUrl(value,redirected=false){
  let url
  try{url=new URL(value)}catch{return false}
  if(url.protocol!=='https:'||url.username||url.password||url.port)return false
  if(url.hostname==='github.com')return url.pathname.startsWith(`/${repository}/releases/download/`)
  return redirected&&assetHosts.includes(url.hostname)
}

// Redirects are followed by hand so that every address is checked before it is requested.
async function request(url,{fetchImpl,signal}){
  let address=url
  for(let hop=0;hop<=5;hop++){
    if(!allowedUrl(address,hop>0))throw new UpdateRejected('The update address is not allowed.')
    const response=await fetchImpl(address,{redirect:'manual',signal})
    if(response.ok&&response.body)return response
    await response.body?.cancel()
    if([404,410].includes(response.status))throw new UpdateRejected('The release file is missing.')
    const location=response.headers.get('location')
    if(![301,302,303,307,308].includes(response.status)||!location)throw Error('GitHub HTTP '+response.status)
    address=new URL(location,address).href
  }
  throw new UpdateRejected('The update address redirects too often.')
}

async function* limited(response,limit){
  let size=0
  for await(const chunk of response.body){
    size+=chunk.length
    if(size>limit)throw new UpdateRejected('The release file is too large.')
    yield chunk
  }
}

export function checksum(sums,file){
  const found=new Set()
  for(const line of sums.split(/\r?\n/)){
    const match=/^([0-9a-f]{64}) [ *](.+)$/i.exec(line)
    if(match?.[2]===file)found.add(match[1].toLowerCase())
  }
  return found.size===1?[...found][0]:null
}

// Saves the release ZIP to `path` only after its SHA-256 matches the release's list.
export async function download(update,path,{fetchImpl=fetch,signal,onProgress=()=>{},limit=maxZip}={}){
  const timeout=ms=>AbortSignal.any([AbortSignal.timeout(ms),...(signal?[signal]:[])])
  const list=await request(update.sums,{fetchImpl,signal:timeout(30_000)})
  const chunks=[]
  for await(const chunk of limited(list,maxSums))chunks.push(chunk)
  const expected=checksum(Buffer.concat(chunks).toString('utf8'),update.file)
  if(!expected)throw new UpdateRejected('The release has no checksum for this file.')

  const response=await request(update.url,{fetchImpl,signal:timeout(30*60_000)})
  const total=Number(response.headers.get('content-length'))||0
  if(total>limit){
    await response.body.cancel()
    throw new UpdateRejected('The release file is too large.')
  }
  const partial=path+'.partial'
  const hash=createHash('sha256')
  let received=0
  try{
    const file=await open(partial,'w',0o600)
    try{
      for await(const chunk of limited(response,limit)){
        hash.update(chunk)
        await file.writeFile(chunk)
        received+=chunk.length
        if(total)onProgress(Math.min(100,Math.floor(received/total*100)))
      }
    }finally{await file.close()}
    if(hash.digest('hex')!==expected)throw new UpdateRejected('The checksum does not match.')
    renameSync(partial,path)
  }catch(error){
    rmSync(partial,{force:true})
    throw error
  }
}
