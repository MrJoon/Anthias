import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readdirSync} from 'node:fs'
import {designTools,validDesign} from '../server/design/design.js'
import {ownerAction,needsPin} from '../server/remote/devices.js'
import {backup} from '../server/projects/management.js'

test('디자인 기본값은 기본 대화와 독립적이며 소유자만 원격 접근한다',()=>{
  assert(!validDesign('codex'))
  assert(validDesign(''))
  const settings={design:'stitch',mainChat:{name:'Codex'},enabled:{},reserve:{},recoveryFloor:{},preferred:{}}
  assert.equal(backup(settings).design,'stitch')
  assert.equal(backup(settings).mainChat.name,'Codex')
  assert.throws(()=>backup({...settings,design:'other'}))
  assert(ownerAction('/design','check'))
  assert(needsPin('/design',{name:'claude',action:'check'}))
  assert(needsPin('/design',{name:'stitch',action:'generate'}))
})
test('상태 조회는 생성하지 않고 명시한 도구만 빈 폴더에서 실행한다',async()=>{
  const calls=[]
  const d=designTools(async(name,args,dir)=>{
    assert.deepEqual(readdirSync(dir),[])
    calls.push({name,args,dir})
    if(args[0]==='--version')return name==='claude'?'2.1.347':'0.14.1'
    if(args[0]==='auth')return '{"loggedIn":true,"authMethod":"claude.ai","email":"private"}'
    if(args[0]==='status')return '{"authenticated":true,"canvas":{"present":true}}'
    if(args[0]==='find')return '{"projects":[{"name":"private"}]}'
    if(args[1]==='project')return '{"data":{"id":"123"}}'
    if(args[1]==='message')return '{"success":true}'
    if(args.includes('stream-json'))return '{"type":"system","subtype":"init","skills":["design"]}\n{"type":"result","subtype":"success"}'
    return JSON.stringify({result:'Here it is:\n```html\n<main class="p-4">Usage</main>\n```'})
  })
  await d.scan()
  assert.equal(calls.length,4)
  await assert.rejects(d.generate('stitch','sample','MOBILE'))
  await d.check('stitch',true)
  await d.check('claude',true)
  assert(d.status().every(r=>r.state==='verified'))
  assert(!JSON.stringify(d.status()).includes('private'))
  assert.equal((await d.generate('stitch','--prompt','MOBILE')).url,'https://stitch.withgoogle.com/projects/123')
  assert.equal(calls.at(-1).name,'stitch')
  assert(calls.at(-1).args.includes('--content=MOBILE UI: --prompt'))
  assert.equal((await d.generate('claude','test','DESKTOP')).html,'<main class="p-4">Usage</main>')
  assert.equal(calls.at(-1).args[calls.at(-1).args.indexOf('--tools')+1],'')
  assert(!calls.some(c=>existsSync(c.dir)))
})
test('인증 누락과 모델 응답 실패는 사용 가능으로 표시하지 않는다',async()=>{
  const d=designTools(async(n,a)=>{
    if(a[0]==='--version')return '2.1.347'
    if(a[0]==='auth')return '{"loggedIn":true,"authMethod":"claude.ai"}'
    if(a[0]==='status')return '{"authenticated":false,"canvas":{"present":false}}'
    return '{"type":"result","subtype":"error_max_turns"}'
  })
  for(const name of ['claude','stitch'])await d.check(name,true)
  assert.deepEqual(d.status().map(s=>s.state),['failed','login'])
})
test('Google 로그인 후 Canvas 조회로 연결을 확인하고 인증 출력은 노출하지 않는다',async()=>{
  const calls=[]
  const tools=designTools(async(name,args)=>{
    calls.push(args[0])
    if(args[0]==='login')return '{"token":"private"}'
    if(args[0]==='--version')return '0.14.1'
    if(args[0]==='status')return '{"authenticated":true,"canvas":{"present":true}}'
    return '{"projects":[]}'
  })
  assert(await tools.loginStitch())
  assert.deepEqual(calls,['login','--version','status','find'])
  assert(!JSON.stringify(tools.status()).includes('private'))
  assert.equal(tools.status()[1].state,'verified')
})
