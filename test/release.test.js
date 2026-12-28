import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {SlackAccess} from '../server/notify/slack-access.js'
import {deliver,endpoint} from '../server/notify/webhooks.js'
import {run} from '../server/jobs/runner.js'
import {invocation,policy} from '../providers/index.js'
import {translate} from '../public/language.js'

test('provider controls keep manual choices, reject unknown names and prevent fallback',async()=>{
  assert(!policy({auto:false}).auto)
  assert.throws(()=>policy({excluded:['unknown']}))
  const calls=[]
  const result=await run({mode:'Auto',prompt:'review file',steps:[]},()=>{},['Codex','Gemini'],async name=>{
    calls.push(name)
    return {ok:false,limited:true,text:'usage limit'}
  },undefined,{fallback:false,retry:true})
  assert.equal(result,'중단')
  assert.deepEqual(calls,['Codex'])
  assert(invocation('Grok').includes('Edit(./**)'))
  assert(!invocation('Grok',{chat:true}).includes('--allow'))
})
test('webhook payload and hostname checks',async()=>{
  const url='https://discord.com/api/webhooks/123/abc'
  assert(!endpoint('discord',url.replace('.com','.com.example.com')))
  assert(!endpoint('slack','https://example.com/hooks/test'))
  assert(!endpoint('custom','http://example.com/notify'))
  assert(!endpoint('custom','https://user:password@example.com/notify'))
  const sent=[]
  const send=async(_,options)=>{sent.push(JSON.parse(options.body));return {ok:true}}
  assert(await deliver(url,'done','discord',send))
  assert.deepEqual(sent[0].allowed_mentions,{parse:[]})
  assert(await deliver('https://example.com/notify','done','custom',send))
  assert.equal(sent[1].text,'Anthias · done')
})
test('jobs and OTP remain separated after settings reload',async t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'notify-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'test.json'),sent=[]
  const load=()=>new SlackAccess(file,async(...args)=>{sent.push(args);return true},undefined,undefined,undefined,{systemLanguage:'ko'})
  const auth='https://discord.com/api/webhooks/123/abc'
  const jobs='https://example.com/jobs'
  const a=load()
  assert.equal(await a.configure({action:'save',url:auth,kind:'discord',mode:'view',alerts:false,separate:true,notifyKind:'custom',notifyUrl:jobs}),200)
  await a.configure({action:'notifications',enabled:true})
  const b=load()
  await b.issue()
  assert.equal(sent.at(-1)[0],auth)
  await b.notify({status:'완료',mode:'Auto'})
  assert.equal(sent.at(-1)[0],jobs)
  assert(!JSON.stringify(b.status()).includes('https'))
})
test('English labels fall back without translating arbitrary text',()=>{
  assert.equal(translate('디자인'),'Design')
  assert.equal(translate('custom user text'),'custom user text')
})
