import {learn,recommend,categories,classify} from '../../public/routing.js'
export const SKIP = new Set(['실행 중', '보류']);
const num = v => (Number.isFinite(v) ? v : null);
const ms = v => (Number.isFinite(v) ? v : typeof v === 'string' ? Date.parse(v) : NaN);
// What the user says during a Talk is kept as a step too, but no AI was called for it.
const done = s => Boolean(s && s.role !== 'user' && !SKIP.has(s.status));
// Bridge notes are work records, not AI calls. Older ones lack the flag but start and finish at the same instant.
export const isSynced=job=>job?.synced===true||job?.source==='orca'&&job.chat===true&&job.steps?.length===1&&
  Number.isFinite(job.steps[0]?.started)&&job.steps[0].started===job.steps[0].finished&&!job.steps[0].usage
export function metrics(jobs, now = Date.now()) {
  const d = new Date(Number.isFinite(now) ? now : Date.now());
  const y = d.getFullYear(), mo = d.getMonth(), day = d.getDate(), dow = (d.getDay() + 6) % 7;
  const at = (dy, dm = 0) => new Date(y, mo + dm, dy).getTime();
  const periods = [
    { label: '오늘', s: at(day), e: at(day + 1) },
    { label: '이번 주', s: at(day - dow), e: at(day - dow + 7) },
    { label: '이번 달', s: at(1), e: at(1, 1) },
  ].map(p => ({ ...p, input:0,output:0,cached:0,measured:0,priced:0,completed:0,firstPass:0,review:0,handoffs:0,fullyMeasured:0,completedTokens:0,retryTokens:0,retryMissing:0,compared:0,changedPick:0,specialties:[],laneReviews:{},byAgent:{}, tokens: 0, usd: 0, missing: 0, count: 0 }));
  const byModel = new Map();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if(isSynced(job))continue
    const dt = ms(job?.date);
    const active = Number.isFinite(dt) ? periods.filter(p => dt >= p.s && dt < p.e) : [];
    const calls=(job.steps||[]).filter(done)
    const measured=s=>Number.isFinite(s.usage?.input)&&Number.isFinite(s.usage?.output)
    for(const p of active){
      p.count++
      if(job.routing?.previous){
        p.compared++
        if(job.routing.previous!==job.routing.name)p.changedPick++
      }
      if(job.status==='검토 필요'||job.status==='검토 미완료')p.review++
      if(job.status==='완료'){
        p.completed++
        if(calls.some(s=>s.handoff&&s.status==='완료'))p.handoffs++
        const proven=!job.validation?.unverified&&!job.quality?.evidence?.verdicts?.some(v=>v.status==='미충족')&&!calls.some(s=>s.role==='수정')
        if(proven&&calls.length&&calls.every(s=>s.status==='완료')&&!job.validation?.retested&&
          !job.turns?.length&&!(job.round>1)&&!job.resuming)p.firstPass++
        if(calls.length&&calls.every(measured)){
          p.fullyMeasured++
          p.completedTokens+=calls.reduce((sum,s)=>sum+s.usage.input+s.usage.output,0)
        }
      }
    }
    // How the lanes of split tasks fared in their own reviews, for the developer and for the reviewer.
    for(const [i,part] of (Array.isArray(job?.parts)?job.parts:[]).entries()){
      const status=part?.review?.status,key={통과:'passed','수정 후 통과':'fixed',미충족:'unmet',미확인:'unconfirmed'}[status]
      if(!key)continue
      const steps=(job.steps||[]).filter(s=>s?.lane===(part.index??i)+1&&s.status==='완료')
      const developer=steps.find(s=>s.role==='개발')?.name,review=steps.findLast(s=>s.role==='검토')
      for(const p of active){
        const row=name=>p.laneReviews[name]??={developed:{passed:0,fixed:0,unmet:0,unconfirmed:0},reviewed:0,confirmed:0}
        if(developer)row(developer).developed[key]++
        if(review?.name){const r=row(review.name);r.reviewed++;r.confirmed+=review.confirmed||0}
      }
    }
    const roles = new Set();
    for (const st of Array.isArray(job?.steps) ? job.steps : []) {
      if (!done(st)) continue;
      const inp = num(st.usage?.input), out = num(st.usage?.output), cost = num(st.usage?.usd);
      const tok = Math.max(0, inp ?? 0) + Math.max(0, out ?? 0), usd = Math.max(0, cost ?? 0);
      const miss = inp === null || out === null || cost === null ? 1 : 0;
      for (const p of active) {
        if(st.handoff||st.retry){
          if(measured(st))p.retryTokens+=tok
          else p.retryMissing++
        }
        p.tokens += tok; p.usd += usd; p.missing += miss
        p.input+=Math.max(0,inp??0)
        p.output+=Math.max(0,out??0)
        p.cached+=Math.max(0,num(st.usage?.cached)??0)
        const agent=String(st.name||'기타')
        if(['검토','개발','계획'].includes(st.role)){
          const category=st.role==='개발'?categories[st.category||job.category||classify(job.prompt)]||'일반 개발':st.role
          const model=st.model||agent
          let row=p.specialties.find(r=>r.agent===agent&&r.model===model&&r.category===category)
          if(!row){
            row={agent,model,category,calls:0,success:0,measured:0,tokens:0,denied:0}
            p.specialties.push(row)
          }
          row.calls++
          if(st.denied)row.denied++
          if(st.status==='완료'&&!(st.role==='개발'&&(job.noPatch||job.validation?.ok===false)))row.success++
          if(measured(st)){row.tokens+=tok;row.measured++}
        }
        if(!Object.hasOwn(p.byAgent,agent))Object.defineProperty(p.byAgent,agent,{value:{calls:0,tokens:0,measured:0},enumerable:true})
        const a=p.byAgent[agent]
        a.calls++
        a.tokens+=tok
        if(inp!==null&&out!==null){p.measured++;a.measured++}
        if(cost!==null)p.priced++
      }
      const name = typeof st.name === 'string' ? st.name : '';
      const rawModel = typeof st.model === 'string' ? st.model.trim() : '', model = rawModel || name;
      const effort = typeof st.effort === 'string' ? st.effort : '';
      const key = `${rawModel || `${name}\0${model}`}\0${effort}`;
      let m = byModel.get(key);
      if (!m) byModel.set(key, m = { name, model, effort, attempts: 0, successes: 0, tokens: 0, usd: 0, missing: 0, seconds: 0, retries: 0 });
      else if (!m.name && name) m.name = name;
      m.attempts++; if (st.status === '완료') m.successes++;
      m.tokens += tok; m.usd += usd; m.missing += miss;
      const t0 = ms(st.started), t1 = ms(st.finished);
      if (Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0) m.seconds += (t1 - t0) / 1000;
      if (st.role) roles.has(st.role+st.lane) ? m.retries++ : roles.add(st.role+st.lane);
    }
  }
  return {
    periods: periods.map(({s,e,...period})=>period),
    models: [...byModel.values()].sort((a, b) => b.attempts - a.attempts || b.successes - a.successes),
  };
}

export function rank(pool,jobs,quota,prompt){
  return recommend(pool,learn(jobs),quota,{prompt:prompt||''}).map(r=>r.name)
}
