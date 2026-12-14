import {learn,recommend} from './public/routing.js'
export const SKIP = new Set(['실행 중', '보류']);
const num = v => (Number.isFinite(v) ? v : null);
const ms = v => (Number.isFinite(v) ? v : typeof v === 'string' ? Date.parse(v) : NaN);
const done = s => Boolean(s && !SKIP.has(s.status));
export function metrics(jobs, now = Date.now()) {
  const d = new Date(Number.isFinite(now) ? now : Date.now());
  const y = d.getFullYear(), mo = d.getMonth(), day = d.getDate(), dow = (d.getDay() + 6) % 7;
  const at = (dy, dm = 0) => new Date(y, mo + dm, dy).getTime();
  const periods = [
    { label: '오늘', s: at(day), e: at(day + 1) },
    { label: '이번 주', s: at(day - dow), e: at(day - dow + 7) },
    { label: '이번 달', s: at(1), e: at(1, 1) },
  ].map(p => ({ ...p, tokens: 0, usd: 0, missing: 0, count: 0 }));
  const byModel = new Map();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const dt = ms(job?.date);
    const active = Number.isFinite(dt) ? periods.filter(p => dt >= p.s && dt < p.e) : [];
    for (const p of active) p.count++;
    const roles = new Set();
    for (const st of Array.isArray(job?.steps) ? job.steps : []) {
      if (!done(st)) continue;
      const inp = num(st.usage?.input), out = num(st.usage?.output), cost = num(st.usage?.usd);
      const tok = Math.max(0, inp ?? 0) + Math.max(0, out ?? 0), usd = Math.max(0, cost ?? 0);
      const miss = inp === null || out === null || cost === null ? 1 : 0;
      for (const p of active) { p.tokens += tok; p.usd += usd; p.missing += miss; }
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
    periods: periods.map(({ label, tokens, usd, missing, count }) => ({ label, tokens, usd, missing, count })),
    models: [...byModel.values()].sort((a, b) => b.attempts - a.attempts || b.successes - a.successes),
  };
}

export function rank(pool,jobs,quota,prompt){
  return recommend(pool,learn(jobs),quota,{prompt:prompt||''}).map(r=>r.name)
}
