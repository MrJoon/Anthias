import {reserveAllows} from '../../public/routing.js'

const retryMs=Number(process.env.ANTHIAS_LIMIT_RETRY_MS)
export const RETRY_MS=Number.isSafeInteger(retryMs)&&retryMs>0?retryMs:5*60000

// [name in the API, key of the remaining share, key of the reset time]
const WINDOWS=[['five','five','fiveResetAt'],['week','week','weekResetAt'],['plan','planRemaining','planResetAt']]
const LABELS={five:'5시간',week:'주간',plan:'요금제'}

const timeOf=at=>Number.isFinite(at)&&at>0?Math.ceil(at):null
const windowsWhere=(quota,test)=>WINDOWS.filter(([,key,reset])=>Number.isFinite(quota?.[key])&&test(key,reset))
  .map(([window,,reset])=>({window,resetAt:timeOf(quota[reset])}))

export const exhaustedWindows=quota=>windowsWhere(quota,key=>quota[key]<=0)
export const openWindows=quota=>windowsWhere(quota,key=>quota[key]>0)

// The windows whose own reserve is reached. As in the reserve rules, the plan counts only without a weekly window.
export const reservedWindows=(quota,reserve,now=Date.now())=>windowsWhere(quota,(key,reset)=>
  !(key==='planRemaining'&&Number.isFinite(quota.week))&&!reserveAllows({[key]:quota[key],[reset]:quota[reset]},reserve,now))

// An AI is usable again only once every one of these windows has reset.
export function latestReset(windows){
  const known=windows.map(w=>w.resetAt).filter(Number.isFinite)
  return known.length?Math.max(...known):null
}

const HOUR=3600000
// The longest a used-up window may pause an AI. A plan has no fixed length, so it shares the weekly 7-day cap.
const PAUSE_CAP={five:5*HOUR,week:7*24*HOUR,plan:7*24*HOUR}
// When a pause for these used-up windows ends, or null when none of them has a reset still to come.
export const pauseEnd=(windows,now=Date.now())=>latestReset((windows||[])
  .filter(w=>Number.isFinite(w?.resetAt)&&w.resetAt>now&&Object.hasOwn(PAUSE_CAP,w.window))
  .map(({window,resetAt})=>({resetAt:Math.min(Math.ceil(resetAt),now+PAUSE_CAP[window])})))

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

function shortClock(ms){
  const date=new Date(ms)
  return `${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`
}

function clockTime(at,now){
  const date=new Date(at),time=date.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  // A weekly reset can be days away, so the time alone would read as today.
  return date.toDateString()===new Date(now).toDateString()?time:`${date.getMonth()+1}월 ${date.getDate()}일 ${time}`
}

export function limitLabel({agent,reason,windows=[]}={}){
  const names=[...new Set((Array.isArray(windows)?windows:[]).map(w=>LABELS[w?.window]).filter(Boolean))].join('·')
  return [agent,names,reason==='reserved'?'보존 한도':names?'한도':'사용 한도'].filter(Boolean).join(' ')
}

// Which window pauses an AI and until when, or '' when the window is unknown or this is a sign-in pause.
// `pause` is an entry of AgentHealth.snapshot().
export function pauseLabel(pause,now=Date.now()){
  if(!pause||pause.reason==='인증 필요'||!Array.isArray(pause.windows))return ''
  const names=[...new Set(pause.windows.map(w=>LABELS[w?.window]).filter(Boolean))].join('·')
  if(!names)return ''
  const until=timeOf(pause.until)
  const tail=pause.recheck?'재확인 필요':until?clockTime(until,now)+'까지':''
  return tail?`${names} 한도 · ${tail}`:`${names} 한도`
}

// Full pause notice for an AgentHealth.snapshot() entry. Uses the window format when the cause window
// is known, and keeps the existing wording when the window is unknown or for sign-in pauses.
export function pauseMessage(pause,hasRemaining=false,now=Date.now()){
  if(!pause)return ''
  const reason=typeof pause.reason==='string'?pause.reason.trim():''
  if(reason==='한도 도달'){
    const detail=pauseLabel(pause,now)
    if(detail)return detail
  }
  const until=Number.isFinite(pause.until)?shortClock(pause.until):''
  if(reason==='한도 도달'){
    const prefix=hasRemaining?'잔량은 남아 있지만 ':''
    return until?`${prefix}한도 응답을 받아 ${until}까지 배정하지 않습니다.`:`${prefix}한도 응답을 받아 일시 배정하지 않습니다.`
  }
  if(reason==='인증 필요'){
    return until?`인증이 필요해 ${until}까지 배정하지 않습니다.`:'인증이 필요해 일시 배정하지 않습니다.'
  }
  if(reason){
    return until?`${reason} · ${until}까지 배정하지 않습니다.`:`${reason} · 일시적으로 배정하지 않습니다.`
  }
  return until?`${until}까지 배정하지 않습니다.`:'일시적으로 배정하지 않습니다.'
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
