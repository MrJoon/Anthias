const repository='MrJoon/Anthias'
const endpoint='https://api.github.com/repos/'+repository+'/releases/latest'
const stable=/^(?:0|[1-9]\d{0,15})\.(?:0|[1-9]\d{0,15})\.(?:0|[1-9]\d{0,15})$/

function newer(next,current){
  const left=next.split('.').map(BigInt)
  const right=current.split('.').map(BigInt)
  const difference=left.findIndex((part,i)=>part!==right[i])
  return difference>=0&&left[difference]>right[difference]
}

export async function availableUpdate({version,platform,arch,fetchImpl=fetch}){
  const windows=platform==='win32'&&arch==='x64'
  const mac=platform==='darwin'&&['arm64','x64'].includes(arch)
  if(typeof version!=='string'||!stable.test(version)||(!windows&&!mac))return null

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
  if(release.draft||release.prerelease||!stable.test(next)||!newer(next,version))return null

  const file=windows?`Anthias-${next}-win-x64.zip`:`Anthias-${next}-mac-${arch}.dmg`
  if(!Array.isArray(release.assets)||!release.assets.some(asset=>asset?.name===file&&asset.state==='uploaded'))return null
  return {version:next,url:`https://github.com/${repository}/releases/download/${tag}/${file}`}
}
