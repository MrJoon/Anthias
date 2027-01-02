import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {SlackAccess} from '../server/notify/slack-access.js'

const hangul=/[ㄱ-ㆎ가-힣]/
const url=['https:','','hooks.slack.com','services','TEAM','TEST','SECRETHOOK'].join('/')
const NOW=1700000000000
const ROOT='/Users/alice/private/my-shop'
const secrets=['PROMPT_SECRET','TURN_SECRET','NOTE_SECRET','TRACE_SECRET','STEP_SECRET','PART_SECRET','TOKEN_SECRET','/Users/alice','private/','SECRETHOOK']
const job=(extra={})=>({
  id:'a1b2c3d4-e5f6-7890-abcd-ef1234567890',projectId:'project-uuid',session:'Checkout fixes',mode:'Auto',status:'승인 대기',remote:true,
  date:NOW,started:NOW,finished:NOW+65000,
  prompt:'PROMPT_SECRET',turns:['TURN_SECRET'],note:'NOTE_SECRET',dir:ROOT,token:'TOKEN_SECRET',url,
  validation:{ok:false,summary:'TRACE_SECRET'},steps:[{name:'Claude',status:'완료',text:'STEP_SECRET'}],parts:[{prompt:'PART_SECRET',dir:ROOT}],
  ...extra
})

function access(t,{language='ko',folder=()=>ROOT,name='slack.json',dir}={}){
  if(!dir){
    dir=mkdtempSync(join(tmpdir(),'anthias-names-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
  }
  const file=join(dir,name)
  const sent=[]
  const load=()=>new SlackAccess(file,async(_,message)=>{sent.push(message);return true},()=>NOW,undefined,undefined,
    {systemLanguage:language,projectFolder:folder})
  return {dir,file,sent,load,saved:()=>JSON.parse(readFileSync(file,'utf8'))}
}
// Notifications are on, but the name options are left at whatever the caller passes.
async function ready(t,options={},names={}){
  const item=access(t,options)
  const s=item.load()
  assert.equal(await s.configure({action:'save',url,alerts:false,mode:'request',language:options.language??'ko'}),200)
  assert.equal(await s.configure({action:'notifications',enabled:true,...names}),200)
  item.sent.length=0
  return {...item,s}
}
// A new instance has no memory of earlier alerts, so the same job can be sent again.
async function message(item,value=job()){
  assert.equal(await item.load().notify(value),true)
  return item.sent.at(-1)
}

test('기본값과 이 설정이 없던 기존 파일은 꺼짐이며 알림에 프로젝트·세션 이름이 없다',async t=>{
  const item=await ready(t)
  assert.equal(item.s.showProjectSession,false)
  assert.equal(item.s.projectAlias,'')
  for(const status of ['승인 대기','완료','검증 실패','중단'])for(const name of ['my-shop','Checkout fixes']){
    assert(!JSON.stringify(await message(item,job({status}))).includes(name),status+' '+name)
  }

  writeFileSync(item.file,JSON.stringify({url,alerts:false,mode:'request',notifications:true,language:'ko'}))
  assert.equal(item.load().showProjectSession,false)
  const msg=await message(item)
  assert.deepEqual(msg,{
    icon:'🙋',
    title:'휴대폰에서 보낸 작업이 승인을 기다려요',
    body:'작업 상세 화면에서 승인하거나 거절하세요.',
    meta:'Anthias · #a1b2c3d4'
  })
  assert.doesNotMatch(JSON.stringify(msg),/my-shop|Checkout/)
})

test('별칭만 저장하고 표시를 켜지 않으면 별칭도 보내지 않는다',async t=>{
  const item=await ready(t,{},{projectAlias:'Store'})
  assert.equal(item.saved().projectAlias,'Store')
  assert.doesNotMatch(JSON.stringify(await message(item)),/Store|my-shop|Checkout/)
})

test('켜짐은 true일 때만 인정하고 손상된 저장값은 꺼짐으로 읽는다',async t=>{
  const item=await ready(t)
  for(const value of ['true',1,null,{},[]]){
    writeFileSync(item.file,JSON.stringify({...item.saved(),showProjectSession:value}))
    assert.equal(item.load().showProjectSession,false,JSON.stringify(value))
    assert.doesNotMatch(JSON.stringify(await message(item)),/my-shop|Checkout/)
  }
})

for(const [language,title,done,hint,elapsed] of [
  ['ko','휴대폰에서 보낸 작업이 승인을 기다려요','작업이 끝났어요','작업 상세 화면에서 승인하거나 거절하세요.','1분 5초'],
  ['en','A task from your phone is waiting for approval','Your task is done','Approve or reject this job on the job details screen.','1m 5s']
]){
  test('켜면 폴더명 · 세션명을, 별칭이 있으면 별칭 · 세션명을 붙인다: '+language,async t=>{
    const item=await ready(t,{language},{showProjectSession:true})
    assert.deepEqual(await message(item),{icon:'🙋',title,body:hint,meta:'Anthias · my-shop · Checkout fixes · #a1b2c3d4'})
    assert.deepEqual(await message(item,job({status:'완료'})),{icon:'✅',title:done,body:'',meta:`Anthias · my-shop · Checkout fixes · ${elapsed} · #a1b2c3d4`})

    assert.equal(await item.s.configure({action:'notifications',enabled:true,projectAlias:'  Store  '}),200)
    assert.deepEqual(await message(item),{icon:'🙋',title,body:hint,meta:'Anthias · Store · Checkout fixes · #a1b2c3d4'})
    assert(!JSON.stringify(item.sent.at(-1)).includes('my-shop'))

    assert.equal(await item.s.configure({action:'notifications',enabled:true,projectAlias:'   '}),200)
    assert.deepEqual(await message(item),{icon:'🙋',title,body:hint,meta:'Anthias · my-shop · Checkout fixes · #a1b2c3d4'},'빈 별칭은 폴더명으로 돌아간다')
  })

  test('켜도 이름 두 칸 외에는 꺼짐과 같고 요청 본문·경로·링크를 더하지 않는다: '+language,async t=>{
    const item=await ready(t,{language})
    for(const status of ['승인 대기','완료','검증 실패','중단']){
      assert.equal(await item.s.configure({action:'notifications',enabled:true,showProjectSession:false}),200)
      const off=await message(item,job({status}))
      assert.equal(await item.s.configure({action:'notifications',enabled:true,showProjectSession:true}),200)
      const on=await message(item,job({status}))
      assert.notDeepEqual(on,off)
      assert.deepEqual({...on,meta:on.meta.replace(' · my-shop · Checkout fixes','')},off,status)
      for(const msg of [on,off]){
        const text=JSON.stringify(msg)
        assert.doesNotMatch(text,/https?:|www\./,'원격 승인 링크는 원래 없으므로 추가하지 않는다')
        for(const secret of secrets)assert(!text.includes(secret),secret+' in '+text)
      }
    }
  })

  test('기본 세션 이름과 알림 문구는 알림 언어를 따르고 직접 정한 이름은 번역하지 않는다: '+language,async t=>{
    const item=await ready(t,{language},{showProjectSession:true})
    for(const session of ['기본','',undefined]){
      const msg=await message(item,job({session}))
      assert.deepEqual(msg,{icon:'🙋',title,body:hint,meta:`Anthias · my-shop · ${language==='ko'?'기본':'Default'} · #a1b2c3d4`})
      if(language==='en')assert.doesNotMatch(JSON.stringify(msg),hangul)
      else assert.match(msg.body,/작업 상세 화면에서 승인하거나 거절하세요/)
    }
    assert.deepEqual(await message(item,job({session:'결제 개선'})),{icon:'🙋',title,body:hint,meta:'Anthias · my-shop · 결제 개선 · #a1b2c3d4'})
    assert.equal(await item.s.configure({action:'notifications',enabled:true,projectAlias:'쇼핑몰'}),200)
    assert.deepEqual(await message(item),{icon:'🙋',title,body:hint,meta:'Anthias · 쇼핑몰 · Checkout fixes · #a1b2c3d4'})
  })
}

test('알림 언어를 바꾸면 이름은 그대로 두고 문구만 바뀐다',async t=>{
  const item=await ready(t,{},{showProjectSession:true,projectAlias:'Store'})
  assert.deepEqual(await message(item),{icon:'🙋',title:'휴대폰에서 보낸 작업이 승인을 기다려요',body:'작업 상세 화면에서 승인하거나 거절하세요.',meta:'Anthias · Store · Checkout fixes · #a1b2c3d4'})
  assert.equal(await item.s.configure({action:'language',language:'en'}),200)
  assert.deepEqual(await message(item),{icon:'🙋',title:'A task from your phone is waiting for approval',body:'Approve or reject this job on the job details screen.',meta:'Anthias · Store · Checkout fixes · #a1b2c3d4'})
  assert.equal(item.saved().showProjectSession,true)
  assert.equal(item.saved().projectAlias,'Store')
})

test('폴더는 마지막 이름만 보내고 알 수 없으면 세션 이름만 보낸다',async t=>{
  for(const [folder,expected] of [[ROOT+'/','my-shop'],['C:\\Users\\alice\\my-shop','my-shop'],['my-shop','my-shop']]){
    const msg=await message(await ready(t,{folder:()=>folder},{showProjectSession:true}))
    assert.equal(msg.meta,`Anthias · ${expected} · Checkout fixes · #a1b2c3d4`)
    assert(!JSON.stringify(msg).includes('alice'))
  }
  for(const folder of [()=>'',()=>undefined,()=>{throw Error('lookup failed')}]){
    assert.deepEqual(await message(await ready(t,{folder},{showProjectSession:true})),{
      icon:'🙋',
      title:'휴대폰에서 보낸 작업이 승인을 기다려요',
      body:'작업 상세 화면에서 승인하거나 거절하세요.',
      meta:'Anthias · Checkout fixes · #a1b2c3d4'
    })
  }
})

test('이름의 줄바꿈은 한 칸으로 합치고 60자를 넘으면 줄인다',async t=>{
  const item=await ready(t,{},{showProjectSession:true})
  const msg=await message(item,job({session:'first\nsecond\tthird'}))
  assert.match(msg.meta,/ · first second third · /)
  assert.doesNotMatch(msg.meta,/[\n\t]/)
  assert((await message(item,job({session:'가'.repeat(80)}))).meta.includes(' · '+'가'.repeat(59)+'… · '))
})

test('설정은 재시작과 웹훅 재저장 뒤에도 남고 다른 저장 요청이 바꾸지 않으며 삭제하면 초기화된다',async t=>{
  const item=await ready(t,{},{showProjectSession:true,projectAlias:'Store'})
  const kept=()=>{const {showProjectSession,projectAlias}=item.load();return {showProjectSession,projectAlias}}
  const want={showProjectSession:true,projectAlias:'Store'}
  assert.deepEqual(kept(),want)
  assert.equal(await item.s.configure({action:'notifications',enabled:false}),200)
  assert.deepEqual(kept(),want)
  assert.equal(await item.s.configure({action:'save',url,alerts:true,mode:'view'}),200)
  assert.deepEqual(kept(),want)
  assert.equal(await item.s.configure({action:'remove'}),200)
  assert.equal(item.s.showProjectSession,false)
  assert.equal(item.s.projectAlias,'')
  assert.deepEqual(kept(),{showProjectSession:false,projectAlias:''})
})

test('잘못된 설정값은 400으로 거부하고 저장된 값을 바꾸지 않는다',async t=>{
  const item=await ready(t,{},{showProjectSession:true,projectAlias:'Store'})
  const before=readFileSync(item.file,'utf8')
  for(const wrong of [{showProjectSession:'yes'},{showProjectSession:1},{showProjectSession:null},
    {projectAlias:null},{projectAlias:42},{projectAlias:'a'.repeat(61)},{projectAlias:'two\nlines'},{projectAlias:'see https://example.org'}]){
    assert.equal(await item.s.configure({action:'notifications',enabled:true,...wrong}),400,JSON.stringify(wrong))
  }
  assert.equal(readFileSync(item.file,'utf8'),before)
  assert.equal(item.s.projectAlias,'Store')
  assert.equal(await item.s.configure({action:'notifications',enabled:true,projectAlias:'a'.repeat(60)}),200)
})

test('프로젝트마다 표시 여부와 별칭을 따로 쓴다',async t=>{
  const a=await ready(t,{name:'slack-a.json'},{showProjectSession:true,projectAlias:'Store'})
  const b=await ready(t,{name:'slack-b.json',dir:a.dir,folder:()=>'/work/blog'},{showProjectSession:true})
  const c=await ready(t,{name:'slack-c.json',dir:a.dir,folder:()=>'/work/secret-client'})
  assert.match((await message(a)).meta,/ · Store · Checkout fixes · /)
  assert.match((await message(b)).meta,/ · blog · Checkout fixes · /)
  assert.doesNotMatch(JSON.stringify(await message(c)),/Store|secret-client|Checkout/)
})

test('한도·서버·로그인 알림에는 이름을 붙이지 않는다',async t=>{
  const events={complete:true,failed:true,approval:true,quota:true,server:true}
  const item=await ready(t,{},{showProjectSession:true,projectAlias:'Store',events})
  assert.equal(await item.s.notifyServer('start'),true)
  assert.equal(await item.s.notifyQuota('Codex'),true)
  assert.equal((await item.s.issue())[0],200)
  assert.equal(item.sent.length,3)
  for(const text of item.sent)assert.doesNotMatch(text,/Store|my-shop/)
})
