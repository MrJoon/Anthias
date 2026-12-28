import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {processCommand} from '../server/platform/platform.js'
import {createTunnel,tunnelTarget} from '../server/remote/tunnel.js'

const unix={skip:process.platform==='win32',timeout:30000}
const alive=pid=>{try{process.kill(pid,0);return true}catch{return false}}
async function until(check,message){
  for(let i=0;i<200&&!check();i++)await delay(25)
  assert.ok(check(),message)
}

// Prints an address holding its own pid, notes its command line for the fake `ps`,
// and ends with its folder so that a failed test leaves nothing behind.
const FAKE=`#!/bin/sh
dir="\${0%/*}"
echo "$0 $*" > "$dir/ps-$$"
trap 'rm -f "$dir/ps-$$"; exit 0' TERM
[ -f "$dir/silent" ] || echo "INF |  https://fake-$$.trycloudflare.com  |" >&2
while [ -d "$dir" ] && [ ! -f "$dir/crash" ]; do sleep 0.05; done
exit 1
`

function setup(t){
  const dir=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'anthias-tunnel-')))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}))
  const binary=join(dir,'cloudflared'),record=join(dir,'tunnel.json'),asked=[]
  fs.writeFileSync(binary,FAKE,{mode:0o700})
  // Unlike a real ps, the file appears after the process does: seconds later when the full suite is busy.
  const commandImpl=async pid=>{
    const file=join(dir,'ps-'+pid)
    for(let i=0;i<1000&&alive(pid);i++){
      const command=fs.existsSync(file)?fs.readFileSync(file,'utf8').trim():''
      if(command)return command
      await delay(10)
    }
    return ''
  }
  // One call is one server: each has its own state and shares only the data folder.
  const server=(options={})=>createTunnel({
    remotePort:4318,binary,dataDir:dir,commandImpl,answerMs:300,pollMs:30,
    fetchImpl:async url=>{asked.push(url);return new Response('ok')},...options
  })
  const read=()=>JSON.parse(fs.readFileSync(record,'utf8'))
  const write=value=>fs.writeFileSync(record,JSON.stringify(value))
  const pidOf=status=>Number(/fake-(\d+)\./.exec(status.url)?.[1])
  return {dir,record,asked,server,read,write,pidOf}
}

test('서버를 재시작해도 같은 cloudflared와 주소를 이어받고 끄면 종료한다',unix,async t=>{
  const s=setup(t)
  const first=s.server()
  const before=await first.start()
  assert.equal(before.state,'running')
  const pid=s.pidOf(before)
  first.close()
  await delay(150)
  assert.ok(alive(pid),'서버 종료로 터널이 함께 꺼졌다')

  const second=s.server()
  const resuming=second.resume()
  assert.equal(second.status().state,'starting')
  assert.deepEqual(await second.start(),await resuming)
  assert.equal(second.status().state,'running')
  assert.equal(second.status().url,before.url)
  assert.equal(second.status().startedAt,before.startedAt)
  assert.deepEqual(s.asked,[before.url+'/'])
  second.close()

  // An adopted process is kept for the next restart too.
  const third=s.server()
  assert.equal((await third.resume()).url,before.url)
  assert.equal(third.stop().state,'stopped')
  await until(()=>!alive(pid),'외부 접속을 껐는데 터널이 남았다')
  await until(()=>!fs.existsSync(s.record),'기록이 남았다')
  assert.equal((await s.server().resume()).state,'stopped')
})

test('기록에는 주소와 프로세스 정보만 있고 소유자만 읽는다',unix,async t=>{
  const s=setup(t),tunnel=s.server()
  const status=await tunnel.start()
  assert.deepEqual(s.read(),{on:true,pid:s.pidOf(status),url:status.url,port:4318,startedAt:status.startedAt})
  for(const file of ['tunnel.json','tunnel.log'])assert.equal(fs.statSync(join(s.dir,file)).mode&0o777,0o600,file)
  tunnel.stop()
  await until(()=>!fs.existsSync(s.record))
})

test('죽은 pid와 다른 프로그램은 이어받지 않고 새 터널을 시작한다',unix,async t=>{
  const s=setup(t)
  const other=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'})
  t.after(()=>other.kill('SIGKILL'))
  const gone=spawn(process.execPath,['-e','']),exit=once(gone,'exit')
  await exit
  for(const pid of [gone.pid,other.pid]){
    const old={on:true,pid,url:'https://old.trycloudflare.com',port:4318,startedAt:1}
    s.write(old)
    if(pid===other.pid)fs.writeFileSync(join(s.dir,'ps-'+pid),'/usr/bin/node cloudflared-notes.js')
    const tunnel=s.server(),status=await tunnel.resume()
    assert.equal(status.state,'running')
    assert.notEqual(status.url,old.url)
    assert.equal(s.read().pid,s.pidOf(status))
    tunnel.stop()
    await until(()=>!alive(s.pidOf(status)))
  }
  assert.ok(alive(other.pid),'다른 프로그램을 종료했다')
  assert.deepEqual(s.asked,[])
})

test('포트가 바뀌었거나 주소가 응답하지 않으면 우리 터널을 끄고 새로 시작한다',unix,async t=>{
  for(const options of [{remotePort:5318},{fetchImpl:async()=>new Response('',{status:530})},{fetchImpl:async()=>{throw TypeError('offline')}}]){
    const s=setup(t),first=s.server()
    const before=await first.start()
    first.close()
    const second=s.server(options),after=await second.resume()
    assert.equal(after.state,'running')
    assert.notEqual(after.url,before.url)
    await until(()=>!alive(s.pidOf(before)),'이전 터널이 남았다')
    assert.equal(s.read().port,options.remotePort||4318)
    second.stop()
    await until(()=>!alive(s.pidOf(after)))
  }
})

test('기록한 포트와 다른 곳에 연결된 cloudflared는 건드리지 않는다',unix,async t=>{
  const s=setup(t),first=s.server({remotePort:5318})
  const before=await first.start(),pid=s.pidOf(before)
  first.close()
  s.write({...s.read(),port:4318})
  const second=s.server(),after=await second.resume()
  assert.notEqual(after.url,before.url)
  assert.ok(alive(pid))
  second.stop()
  process.kill(pid)
  await until(()=>!alive(s.pidOf(after)))
})

test('끄는 도중 서버가 죽었으면 다음 서버가 마저 끄고 다시 켜지 않는다',unix,async t=>{
  const s=setup(t),first=s.server()
  const pid=s.pidOf(await first.start())
  first.close()
  s.write({...s.read(),on:false})
  const status=await s.server().resume()
  assert.equal(status.state,'stopped')
  await until(()=>!alive(pid))
  assert.ok(!fs.existsSync(s.record))
})

test('이어받는 중에 끄면 남은 터널도 끄고, 다시 재시작하면 그대로 둔다',unix,async t=>{
  const s=setup(t),first=s.server()
  const pid=s.pidOf(await first.start())
  first.close()
  let asked
  const waiting=new Promise(resolve=>{asked=resolve})
  const hang=(_,{signal})=>new Promise((_,reject)=>{asked();signal.addEventListener('abort',()=>reject(signal.reason))})
  const restarted=s.server({fetchImpl:hang,answerMs:10000}),paused=restarted.resume()
  await waiting
  restarted.close()
  await paused
  assert.ok(alive(pid))
  assert.equal(s.read().on,true)

  const stopped=s.server({fetchImpl:hang,answerMs:10000}),stopping=stopped.resume()
  await delay(50)
  assert.equal(stopped.stop().state,'stopped')
  assert.equal((await stopping).state,'stopped')
  await until(()=>!alive(pid))
  assert.ok(!fs.existsSync(s.record))
})

test('cloudflared가 스스로 끝나면 기존 오류를 표시하고 다시 켜지 않는다',unix,async t=>{
  for(const adopted of [false,true]){
    const s=setup(t),changes=[]
    let tunnel=s.server({onChange:status=>changes.push(status.state)})
    await tunnel.start()
    if(adopted){
      tunnel.close()
      tunnel=s.server({onChange:status=>changes.push(status.state)})
      await tunnel.resume()
    }
    fs.writeFileSync(join(s.dir,'crash'),'')
    await until(()=>tunnel.status().state==='error')
    assert.match(tunnel.status().error,adopted?/^터널이 종료되었습니다\.$/:/^터널이 종료되었습니다\. \(코드 1\)$/)
    assert.equal(tunnel.status().url,'')
    assert.equal(changes.at(-1),'error')
    assert.ok(!fs.existsSync(s.record))
  }
})

test('주소를 받기 전에 재시작하면 다음 서버가 새로 켠다',unix,async t=>{
  const s=setup(t),first=s.server()
  fs.writeFileSync(join(s.dir,'silent'),'')
  void first.start()
  await until(()=>fs.existsSync(s.record))
  const {pid,url}=s.read()
  assert.equal(url,'')
  first.close()
  await until(()=>!alive(pid))
  fs.rmSync(join(s.dir,'silent'))
  const second=s.server(),status=await second.resume()
  assert.equal(status.state,'running')
  second.stop()
  await until(()=>!alive(s.pidOf(status)))
})

test('프로세스를 확인할 수 없는 환경에서는 서버와 함께 끈다',unix,async t=>{
  const s=setup(t),tunnel=s.server({commandImpl:async()=>''})
  const status=await tunnel.start()
  assert.equal(status.state,'running')
  assert.ok(!fs.existsSync(s.record))
  tunnel.close()
  await until(()=>!alive(s.pidOf(status)))
  assert.equal((await s.server().resume()).state,'stopped')
})

test('Anthias가 시작한 명령만 우리 터널로 본다',()=>{
  const args='tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:4318',target='http://127.0.0.1:4318'
  for(const command of ['/opt/homebrew/bin/cloudflared '+args,'/bin/sh /tmp/a b/cloudflared '+args,'"C:\\Users\\A B\\.anthias\\cloudflared.exe" '+args])
    assert.equal(tunnelTarget(command),target,command)
  for(const command of ['','/usr/bin/vim '+args,'/opt/not-cloudflared '+args,'cloudflared tunnel --url '+target,'cloudflared '+args+' --token x'])
    assert.equal(tunnelTarget(command),'',command)
})

test('프로세스 명령은 Windows에서 PowerShell로 읽고 실패하면 빈 값이다',async()=>{
  const calls=[]
  const exec=(cmd,args,_,done)=>{calls.push([cmd,args.at(-1)]);done(null,'cloudflared.exe tunnel\r\n')}
  assert.equal(await processCommand(42,{platform:'win32',exec}),'cloudflared.exe tunnel')
  assert.equal(await processCommand(42,{platform:'linux',exec}),'cloudflared.exe tunnel')
  assert.deepEqual(calls.map(([cmd])=>cmd),['powershell.exe','ps'])
  assert.match(calls[0][1],/ProcessId=42'/)
  assert.equal(await processCommand(42,{exec:(_,__,___,done)=>done(Error('no'))}),'')
  assert.equal(await processCommand(42,{exec(){throw Error('EPERM')}}),'')
  assert.equal(await processCommand('1; x',{exec:()=>assert.fail('must not run')}),'')
})

test('실제 ps로 읽은 명령으로도 이어받는다',unix,async t=>{
  if(!await processCommand(process.pid))return t.skip('이 환경에서는 ps를 실행할 수 없습니다')
  const s=setup(t),first=s.server({commandImpl:processCommand})
  const before=await first.start()
  first.close()
  const second=s.server({commandImpl:processCommand})
  assert.equal((await second.resume()).url,before.url)
  second.stop()
  await until(()=>!alive(s.pidOf(before)))
})
