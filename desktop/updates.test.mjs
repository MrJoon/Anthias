import test from 'node:test'
import assert from 'node:assert/strict'
import {availableUpdate} from './updates.mjs'

const version='0.1.9'
const win={version,platform:'win32',arch:'x64'}
const asset=(name,state='uploaded')=>({name,state})
const winZip=asset('Anthias-0.1.10-win-x64.zip')
const release={tag_name:'v0.1.10',draft:false,prerelease:false,assets:[winZip,asset('Anthias-0.1.10-mac-arm64.dmg')]}
const reply=(data,status=200)=>async()=>Response.json(data,{status})

test('GitHub update checks select a newer package for the platform and CPU',async()=>{
  const fetchImpl=async(url,options)=>{
    assert.equal(url,'https://api.github.com/repos/MrJoon/Anthias/releases/latest')
    assert.equal(options.redirect,'error')
    return Response.json({...release,assets:[{...winZip,browser_download_url:'https://untrusted.example/zip'}]})
  }
  assert.deepEqual(await availableUpdate({...win,fetchImpl}),{
    version:'0.1.10',url:'https://github.com/MrJoon/Anthias/releases/download/v0.1.10/Anthias-0.1.10-win-x64.zip'
  })
  const mac={version,platform:'darwin',arch:'arm64'}
  assert.match((await availableUpdate({...mac,fetchImpl:reply(release)})).url,/-mac-arm64\.dmg$/)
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
