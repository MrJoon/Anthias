import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {SlackAccess} from './slack-access.js'

const hook=(...parts)=>['https:','','hooks.slack.com','services',...parts].join('/')
const otp=hook('TEAM','OTP','CHANNEL')
const notify=hook('TEAM','NOTIFY','CHANNEL')
const settings={action:'save',url:otp,mode:'request',alerts:false}
const events={complete:false,failed:true,approval:false,quota:true,server:true}

async function setup(t){
  const dir=mkdtempSync(tmpdir()+'/anthias-events-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let time=1700000000000
  const sent=[]
  const file=dir+'/config.json'
  const send=async(target,message,kind)=>{sent.push({target,message,kind});return true}
  const s=new SlackAccess(file,send,()=>time)
  assert.equal(await s.configure({...settings,notifyUrl:notify,separate:true}),200)
  sent.length=0
  return {s,sent,file,send,now:()=>time}
}

test('테스트 전송은 지정 채널로만 가고 세션과 파일을 유지한다',async t=>{
  const {s,sent,file}=await setup(t)
  const [status,{id}]=await s.issue()
  assert.equal(status,200)
  const code=sent.at(-1).message.match(/코드 (\d{8})/)[1]
  const [ok,{secret}]=s.verify({id,code})
  assert.equal(ok,200)
  const before=readFileSync(file)
  const probe=hook('TEAM','PROBE','CHANNEL')
  sent.length=0
  assert.equal(await s.configure({...settings,action:'test',url:probe,notifyUrl:notify,separate:true}),200)
  assert.deepEqual(readFileSync(file),before)
  assert.ok(s.session(secret))
  assert.equal(s.status().sessions,1)
  assert.equal(sent.length,2)
  assert.deepEqual(sent.map(m=>m.target).sort(),[notify,probe].sort())
  assert.ok(sent.every(m=>typeof m.message==='string'&&m.message.length>0&&!m.message.includes('hooks.slack.com')))
})

test('이벤트 선택을 저장하고 작업 알림을 그 선택으로 거른다',async t=>{
  const {s,sent,file,send,now}=await setup(t)
  assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
  const saved=JSON.parse(readFileSync(file,'utf8'))
  assert.equal(saved.notifications,true)
  assert.deepEqual(saved.events,events)
  const next=new SlackAccess(file,send,now)
  const job=(status,id)=>({id,status,remote:true,date:'day',started:now(),finished:now()+5000,mode:'codex'})
  sent.length=0
  assert.equal(await next.notify(job('완료','done-001')),false)
  assert.equal(await next.notify(job('승인 대기','need-001')),false)
  assert.equal(sent.length,0)
  assert.equal(await next.notify(job('검증 실패','fail-001')),true)
  assert.equal(sent.length,1)
  assert.equal(sent[0].target,notify)
})

test('할당량과 서버 알림은 별도 알림 채널로만 간다',async t=>{
  const {s,sent}=await setup(t)
  assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
  sent.length=0
  await s.notifyQuota('Codex')
  await s.notifyServer('start')
  assert.deepEqual(sent.map(m=>m.target),[notify,notify])
  assert.equal(sent.some(m=>m.message.includes('Codex')),true)
  assert.equal(sent.some(m=>m.target===otp||m.message.includes(otp)),false)
})

test('알림 본문에 원문 프롬프트를 넣지 않는다',async t=>{
  const {s,sent}=await setup(t)
  const prompt='raw-prompt-must-stay-local'
  assert.equal(await s.configure({action:'notifications',enabled:true,events}),200)
  sent.length=0
  assert.equal(await s.notify({id:'fail-002',status:'검증 실패',prompt,output:prompt,command:prompt,started:1,finished:4000}),true)
  assert.equal(sent.length,1)
  assert.equal(sent[0].message.includes(prompt),false)
  assert.match(sent[0].message,/검증 실패/)
})

test('잘못된 분리 채널·이벤트 설정은 거부하고 전송하지 않는다',async t=>{
  const {s,sent}=await setup(t)
  assert.equal(await s.configure({...settings,action:'test',notifyUrl:otp,separate:true}),400)
  for(const wrong of [null,{},[],{...events,quota:1},{...events,extra:true}]){
    assert.equal(await s.configure({action:'notifications',enabled:true,events:wrong}),400)
  }
  assert.equal(await s.notifyServer('start'),false)
  assert.equal(await s.notifyQuota('Claude'),false)
  assert.equal(sent.length,0)
})

test('잔여 한도 경보는 한도 회복 후 재전송하고 미측정은 무시한다',async t=>{
  const {s,sent}=await setup(t)
  await s.configure({action:'notifications',enabled:true,events})
  s.observeQuota({Codex:{five:55,week:10}})
  s.observeQuota({Codex:{}})
  s.observeQuota({Codex:{five:51,week:8}})
  assert.equal(sent.length,1)
  s.observeQuota({Codex:{five:51,week:100}})
  s.observeQuota({Codex:{five:1}})
  assert.equal(sent.length,2)
  assert.equal(await s.notifyServer('other'),false)
  assert.equal(await s.notifyServer('stop'),true)
  assert.equal(sent.length,3)
})

test('7개 서비스의 알림 본문을 구분하고 HTTPS 리디렉션을 거부한다',async()=>{
  const {deliver}=await import('./webhooks.js')
  const channels={
    slack:otp,
    discord:'https://discord.com/api/webhooks/1234/mockToken',
    teams:'https://contoso.webhook.office.com/webhookb2/mock',
    google:'https://chat.googleapis.com/v1/spaces/demo/messages?token=mock',
    mattermost:'https://example.org/hooks/demo',
    telegram:'https://api.telegram.org/bot123:example/sendMessage?chat_id=42',
    custom:'https://example.org/notify'
  }
  for(const [kind,url] of Object.entries(channels)){
    const fake=async(endpoint,init)=>{
      assert.equal(endpoint,url)
      assert.equal(init.method,'POST')
      assert.equal(init.redirect,'error')
      const body=JSON.parse(init.body)
      const text=kind==='discord'?body.content:kind==='teams'?body.attachments[0].content.body[0].text:body.text
      assert.equal(text,'Anthias · done')
      return new Response(kind==='telegram'?'{"ok":true}':'ok')
    }
    assert.equal(await deliver(url,'done',kind,fake),true,kind)
    assert.equal(await deliver(url.replace('https:', 'http:'),'done',kind,fake),false)
    assert.equal(await deliver(url,'done',kind,async()=>new Response(null,{status:302})),false)
  }
  assert.equal(await deliver(channels.telegram,'done','telegram',async()=>new Response('{"ok":false}')),false)
})
