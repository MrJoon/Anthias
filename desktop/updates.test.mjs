import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {allowedUrl,availableUpdate,checksum,download,releasePage,UpdateRejected} from './updates.mjs'

const version='0.1.9'
const win={version,platform:'win32',arch:'x64'}
const asset=(name,state='uploaded')=>({name,state})
const winZip=asset('Anthias-0.1.10-win-x64.zip')
const release={tag_name:'v0.1.10',draft:false,prerelease:false,assets:[winZip,asset('Anthias-0.1.10-mac-arm64.dmg'),asset('Anthias-0.1.10-mac-arm64.zip')]}
const reply=(data,status=200)=>async()=>Response.json(data,{status})

test('GitHub update checks select a newer package for the platform and CPU',async()=>{
  const fetchImpl=async(url,options)=>{
    assert.equal(url,'https://api.github.com/repos/MrJoon/Anthias/releases/latest')
    assert.equal(options.redirect,'error')
    return Response.json({...release,assets:[{...winZip,browser_download_url:'https://untrusted.example/zip'}]})
  }
  assert.deepEqual(await availableUpdate({...win,fetchImpl}),{
    version:'0.1.10',file:'Anthias-0.1.10-win-x64.zip',
    url:'https://github.com/MrJoon/Anthias/releases/download/v0.1.10/Anthias-0.1.10-win-x64.zip',
    sums:'https://github.com/MrJoon/Anthias/releases/download/v0.1.10/SHA256SUMS'
  })
  const mac={version,platform:'darwin',arch:'arm64'}
  assert.match((await availableUpdate({...mac,fetchImpl:reply(release)})).url,/-mac-arm64\.zip$/)
  assert.equal(await availableUpdate({...mac,arch:'x64',fetchImpl:reply(release)}),null)
})

test('update checks ignore drafts, prereleases, missing files, and older versions',async()=>{
  for(const change of [{draft:true},{prerelease:true},{tag_name:'v0.1.10-beta'},{tag_name:'v0.1.8'},
    {tag_name:'v0.1.9'},{tag_name:'v0.01.10'},{assets:[asset(winZip.name,'new')]},{assets:[]}]){
    assert.equal(await availableUpdate({...win,fetchImpl:reply({...release,...change})}),null)
  }
  assert.equal(await availableUpdate({...win,fetchImpl:reply({},404)}),null)
  assert.equal(await availableUpdate({...win,arch:'arm64',fetchImpl:assert.fail}),null)
})

const base='https://github.com/MrJoon/Anthias/releases/download/v0.1.10/'
const cdn='https://release-assets.githubusercontent.com/github-production-release-asset/1?sig=x'
const zip=Buffer.from('zip contents')
const hash=createHash('sha256').update(zip).digest('hex')
const update={version:'0.1.10',file:winZip.name,url:base+winZip.name,sums:base+'SHA256SUMS'}

test('downloads are allowed only from the release and, after a redirect, from GitHub storage',()=>{
  assert.equal(releasePage('0.1.10'),'https://github.com/MrJoon/Anthias/releases/tag/v0.1.10')
  assert.equal(allowedUrl(update.url),true)
  assert.equal(allowedUrl(cdn),false)
  assert.equal(allowedUrl(cdn,true),true)
  assert.equal(allowedUrl('https://objects.githubusercontent.com/x',true),true)
  for(const url of ['http://github.com/MrJoon/Anthias/releases/download/x','https://github.com/Other/Anthias/releases/download/x',
    base+'../../../../../Other/x','https://github.com.evil.example/MrJoon/Anthias/releases/download/x',
    'https://user@github.com/MrJoon/Anthias/releases/download/x','https://github.com:8443/MrJoon/Anthias/releases/download/x',
    'https://raw.githubusercontent.com/x','http://objects.githubusercontent.com/x','file:///x','x',undefined]){
    assert.equal(allowedUrl(url,true),false,url)
  }
})

test('the checksum list must hold one hash for exactly this file',()=>{
  const other='a'.repeat(64)
  assert.equal(checksum(`${other}  Anthias.zip\r\n${hash.toUpperCase()}  ${update.file}\r\n`,update.file),hash)
  assert.equal(checksum(`${hash} *${update.file}`,update.file),hash)
  for(const text of ['',`${hash}  other-${update.file}`,`${hash.slice(1)}  ${update.file}`,
    `${hash}  ${update.file}\n${other}  ${update.file}`])assert.equal(checksum(text,update.file),null)
})

test('a download is kept only when its hash matches',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'anthias-update-'))
  t.after(()=>rmSync(folder,{recursive:true,force:true}))
  const path=join(folder,update.file)
  const good=`${hash}  ${update.file}\n`
  const server=({sums=good,location=cdn,body=zip,status=200}={})=>async(url,{redirect,signal})=>{
    assert.equal(redirect,'manual')
    assert.ok(signal)
    if(url===update.sums)return new Response(sums)
    if(url===update.url)return new Response(null,{status:302,headers:{location}})
    assert.equal(url,cdn)
    return new Response(body,{status,headers:{'content-length':String(body.length)}})
  }
  const progress=[]
  await download(update,path,{fetchImpl:server(),onProgress:value=>progress.push(value)})
  assert.deepEqual(readFileSync(path),zip)
  assert.equal(progress.at(-1),100)
  rmSync(path)

  const bad=[
    [{sums:`${'a'.repeat(64)}  ${update.file}`}],[{sums:`${hash}  Anthias.zip`}],[{sums:'x'.repeat(70000)}],
    [{location:'https://evil.example/zip'}],[{location:update.url}],[{status:404}],[{},{limit:4}]
  ]
  for(const [options,more] of bad){
    await assert.rejects(download(update,path,{fetchImpl:server(options),...more}),UpdateRejected)
  }
  // The size cap also holds when the server does not announce a length.
  const silent=async(...args)=>{
    const response=await server()(...args)
    response.headers.delete('content-length')
    return response
  }
  await assert.rejects(download(update,path,{fetchImpl:silent,limit:4}),UpdateRejected)
  // A server error is temporary, so it is not a rejection.
  await assert.rejects(download(update,path,{fetchImpl:server({status:503})}),error=>!(error instanceof UpdateRejected))
  assert.equal(existsSync(path),false)
  assert.deepEqual(readdirSync(folder),[])
})
