import {reserveAllows} from './public/routing.js'

const retryMs=Number(process.env.ANTHIAS_LIMIT_RETRY_MS)
export const RETRY_MS=Number.isSafeInteger(retryMs)&&retryMs>0?retryMs:5*60000

// [name in the API, key of the remaining share, key of the reset time]
const WINDOWS=[['five','five','fiveResetAt'],['week','week','weekResetAt'],['plan','planRemaining','planResetAt']]
const LABELS={five:'5시간',week:'주간',plan:'요금제'}

const timeOf=at=>Number.isFinite(at)&&at>0?Math.ceil(at):null
const windowsWhere=(quota,test)=>WINDOWS.filter(([,key,reset])=>Number.isFinite(quota?.[key])&&test(key,reset))
  .map(([window,,reset])=>({window,resetAt:timeOf(quota[reset])}))

export const exhaustedWindows=quota=>windowsWhere(quota,key=>quota[key]<=0)

// The windows whose own reserve is reached. As in the reserve rules, the plan counts only without a weekly window.
export const reservedWindows=(quota,reserve,now=Date.now())=>windowsWhere(quota,(key,reset)=>
  !(key==='planRemaining'&&Number.isFinite(quota.week))&&!reserveAllows({[key]:quota[key],[reset]:quota[reset]},reserve,now))

// An AI is usable again only once every one of these windows has reset.
export function latestReset(windows){
  const known=windows.map(w=>w.resetAt).filter(Number.isFinite)
  return known.length?Math.max(...known):null
}

/* Why one AI has no quota to spend, or null when quota is not the reason.
   `quota` is the measured reading. `effective` also subtracts what running tasks are expected to use,
   and only the reserve is checked against it. `pause` is an entry of AgentHealth.snapshot(). */
export function limitOf(provider,{quota,effective=quota,reserve=0,pause,now=Date.now()}={}){
  const {name:agent,installed,enabled,status}=provider
  if(!installed||enabled===false||status&&!['사용 가능','한도 소진'].includes(status))return null
  const row=(reason,windows,resetAt=latestReset(windows))=>({agent,reason,windows,resetAt})
  const spent=exhaustedWindows(quota)
  if(spent.length||status==='한도 소진')return row('exhausted',spent)
  // A refused call can prove the limit before any reading shows it. The pause then holds the only known time.
  if(pause?.reason==='한도 도달')return row('exhausted',[],timeOf(pause.until))
  if(pause)return null
  return reserveAllows(effective,reserve,now)?null:row('reserved',reservedWindows(effective,reserve,now))
}

// `allowed` names the AIs that settings and routing policy let this request use.
export function limitedAgents({providers,quota={},effective=quota,reserves={},paused={},allowed,now=Date.now()}){
  return providers.filter(p=>!allowed||allowed.includes(p.name))
    .map(p=>limitOf(p,{quota:quota[p.name],effective:effective[p.name],reserve:reserves[p.name],pause:paused[p.name],now}))
    .filter(Boolean)
}

// The limit a request waits for: that of the named AI, or without a name the one that resets first.
export function limitFor(limits,agent){
  if(agent)return limits.find(l=>l.agent===agent)??null
  return limits.reduce((best,l)=>!best||(l.resetAt??Infinity)<(best.resetAt??Infinity)?l:best,null)
}

// `usable` names the AIs that could take the request if quota allowed it.
export const alternativesFor=({usable,limits,paused={},agent})=>
  usable.filter(name=>name!==agent&&!paused[name]&&!limits.some(l=>l.agent===name))

export const firstCheckAt=(resetAt,now=Date.now())=>timeOf(resetAt)>now?timeOf(resetAt):now+RETRY_MS

function clockTime(at,now){
  const date=new Date(at),time=date.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  // A weekly reset can be days away, so the time alone would read as today.
  return date.toDateString()===new Date(now).toDateString()?time:`${date.getMonth()+1}월 ${date.getDate()}일 ${time}`
}

export function limitLabel({agent,reason,windows}){
  const names=windows.map(w=>LABELS[w.window]).join('·')
  return [agent,names,reason==='reserved'?'보존 한도':names?'한도':'사용 한도'].filter(Boolean).join(' ')
}

export function waitText(wait,now=Date.now()){
  const {nextCheckAt}=wait
  // The first check can be later than the reset, when the user chose the start time.
  const resetAt=wait.attempts===0&&Number.isFinite(wait.resetAt)?Math.max(wait.resetAt,nextCheckAt>wait.resetAt?nextCheckAt:0):wait.resetAt
  const when=!Number.isFinite(resetAt)?'리셋 시각 미확인 · 5분마다 확인':
    // A reading taken while waiting can report a later reset, but the checks keep their five-minute pace.
    nextCheckAt<resetAt?clockTime(resetAt,now)+' 리셋 예정 · 5분마다 확인':
    clockTime(resetAt,now)+' 이후 5분마다 확인'
  return ['사용량 리셋 대기',limitLabel(wait),when].join(' · ')
}

// The body of the 409 answer, or null when quota is not why the request cannot run.
export function rejection({limits,agent,alternatives=[],reservable=false,now=Date.now()}){
  const first=limitFor(limits,agent)
  if(!first)return null
  const exhausted=agent?[first]:limits
  const reasons=exhausted.map(l=>limitLabel(l)+' ('+(l.resetAt==null?'리셋 시각 미확인':clockTime(l.resetAt,now)+' 리셋')+')')
  const message=(exhausted.every(l=>l.reason==='reserved')?'보존 한도 때문에':'사용량이 소진되어')+' 요청을 시작할 수 없습니다. '+reasons.join(', ')+'.'+
    (alternatives.length?' 지금 쓸 수 있는 다른 AI: '+alternatives.join(', ')+'.':'')
  return {error:'exhausted',message,exhausted,resetAt:first.resetAt,alternatives,reservable:!!reservable}
}
