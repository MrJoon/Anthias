import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {freePort} from './free-port.js'

test('로컬 요청의 client만 저장하고 원격·잘못된 값은 버린다',async t=>{
  const cwd=mkdtempSync(tmpdir()+'/anthias-client-')
  const git=(...args)=>execFileSync('git',args,{cwd})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','test')
  writeFileSync(cwd+'/codex','#!/bin/sh\nif [ "$1" = login ]; then echo "Logged in using ChatGPT"; exit 0; fi\nexit 1\n',{mode:0o700})
  writeFileSync(cwd+'/claude','#!/bin/sh\nexit 99\n',{mode:0o700})
  const port=await freePort()
  const proc=spawn(process.execPath,[fileURLToPath(new URL('../server.js',import.meta.url))],{
    cwd,env:{HOME:cwd,TMPDIR:cwd,PATH:cwd+':/bin:/usr/bin',ANTHIAS_LOCAL_AUTH:'off',ANTHIAS_CLI_CHECK:'off',PORT:String(port)}
  })
  t.after(()=>{
    proc.kill()
    rmSync(cwd,{recursive:true,force:true})
  })
  await once(proc.stdout,'data')
  const local='http://127.0.0.1:'+port
  const remote='http://127.0.0.1:'+(port+1)
  const request=async(path,key,body,expected=200)=>{
    const res=await fetch((key?remote:local)+path,{
      method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      headers:{origin:local,authorization:key?'Bearer '+key:'','content-type':'application/json'}
    })
    assert.equal(res.status,expected,path+' '+res.status)
    return res.json()
  }
  const later=Date.now()+3600000
  const task={mode:'Codex',prompt:'client check',queue:true,when:later}

  const stored=await request('/jobs',null,{...task,source:'orca',client:{app:'Cursor',agent:'Cursor Agent'}},202)
  const localJob=(await request('/state')).jobs.find(job=>job.id===stored.id)
  assert.equal(localJob.source,'orca')
  assert.deepEqual(localJob.client,{app:'Cursor',agent:'Cursor Agent'})

  const dropped=await request('/jobs',null,{...task,prompt:'bad client',source:'orca',client:{app:'Cursor!',agent:'x'.repeat(40),token:'secret'}},202)
  const bad=(await request('/state')).jobs.find(job=>job.id===dropped.id)
  assert.equal(bad.client,undefined)

  const partial=await request('/jobs',null,{...task,prompt:'partial client',client:{app:'Orca',agent:'Claude Code',path:'/tmp'}},202)
  assert.deepEqual((await request('/state')).jobs.find(job=>job.id===partial.id).client,{app:'Orca',agent:'Claude Code'})

  await request('/sessions/memory',null,{action:'sync',session:'기본',prompt:'동기화',reply:'기록',client:{app:'VS Code',agent:'Codex'}})
  const synced=(await request('/state')).jobs.find(job=>job.synced&&job.prompt==='동기화')
  assert.deepEqual(synced.client,{app:'VS Code',agent:'Codex'})
  const memory=await request('/sessions/memory?session='+encodeURIComponent('기본'))
  assert.deepEqual(memory.entry.turns.at(-1).client,{app:'VS Code',agent:'Codex'})

  await request('/grant',null,{action:'request'})
  const key=(await request('/state')).grant.secret
  const remoteJob=await request('/jobs',key,{...task,prompt:'remote client',source:'orca',client:{app:'Cursor',agent:'Cursor Agent'}},202)
  const remoteState=await request('/state',key)
  const ignored=remoteState.jobs.find(job=>job.id===remoteJob.id)
  assert.equal(ignored.source,undefined)
  assert.equal(ignored.client,undefined)
})
