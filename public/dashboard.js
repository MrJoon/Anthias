import {english,label as tr,translate} from './language.js'
import {statusLabel} from './allocation.js'
import {pauseWindowText} from './conductor.js'
import {devTiers,effectiveReserve,learn,reserveAllows} from './routing.js'
const local=(ko,en)=>english()?en:ko
export const CLI_NAMES={Claude:'Claude Code',Codex:'Codex CLI',Gemini:'Antigravity CLI',Grok:'Grok CLI'}
const intFmt = new Intl.NumberFormat('ko-KR');
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const fmtInt = (v) => intFmt.format(Math.round(num(v)));
const fmtUsd = (v) => { const n = num(v); return `$${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`; };
const fmtSec = (v) => { const n = Math.max(0, num(v)), s = Math.round(n); if(english())return s>=60?Math.floor(s/60)+'m '+(s%60)+'s':n.toFixed(1)+'s'; return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${n.toFixed(1)}초`; };
const el = (tag, cls, ...kids) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  for (const kid of kids) if (kid != null && kid !== false) node.append(kid);
  return node;
};
const makeBar = (value, max, label) => {
  const bar = Object.assign(document.createElement('progress'), { max, value: Math.max(0, num(value)) });
  bar.setAttribute('aria-label', label);
  bar.textContent = `${Math.round((bar.value / max) * 100)}%`;
  return bar;
};

export function dashboard(root, metrics) {
  if (!root) return;
  const periods = Array.isArray(metrics?.periods) ? metrics.periods : [];
  const models = Array.isArray(metrics?.models) ? metrics.models : [];
  const barKey = periods.some((p) => num(p.tokens) > 0) ? 'tokens' : periods.some((p) => num(p.usd) > 0) ? 'usd' : 'count';
  const maxVal = Math.max(1, ...periods.map((p) => num(p[barKey])));
  const periodItems = periods.length
    ? periods.map((p) => {
      const label = tr(p.label || '-'), miss = num(p.missing);
      const summary = english()?`${fmtInt(p.tokens)} tokens · ${p.priced?fmtUsd(p.usd):'—'} · ${fmtInt(p.count)} requests`:`${fmtInt(p.tokens)} 토큰 · ${p.priced?fmtUsd(p.usd):'—'} · ${fmtInt(p.count)}건`;
      return el('article', 'period',
        el('div', 'period-head', el('strong', null, label), el('span', 'meta', summary)),
        makeBar(p[barKey], maxVal, label+local(' 사용량',' usage')),
        miss > 0 && el('small', 'missing', english()?`Missing tokens or cost for ${fmtInt(miss)} steps`:`토큰/비용 누락 ${fmtInt(miss)}건`));
    })
    : [el('p', 'empty', local('기간별 사용량 데이터가 없습니다.','No usage data for this period.'))];
  const sorted = [...models].sort((a, b) =>
    num(b.attempts) - num(a.attempts) || num(b.successes) - num(a.successes)
    || num(b.tokens) - num(a.tokens) || String(a.name || a.model || '').localeCompare(String(b.name || b.model || ''), 'ko'));
  const headers = ['모델', '성공률', '성공/시도', '토큰', '비용', '평균시간', '재시도', '누락'].map(tr);
  const rows = sorted.length
    ? sorted.map((m) => {
      const a = num(m.attempts), s = num(m.successes), miss = num(m.missing);
      const base = m.model || m.name || '-';
      const name = m.effort && !String(base).includes(m.effort) ? `${base} (${m.effort})` : base;
      const cells = [
        name, a > 0 ? `${Math.round((s / a) * 100)}%` : '-', `${fmtInt(s)}/${fmtInt(a)}`,
        `${fmtInt(m.tokens)}${miss > 0 ? '*' : ''}`, `${fmtUsd(m.usd)}${miss > 0 ? '*' : ''}`,
        fmtSec(a > 0 ? num(m.seconds) / a : num(m.seconds)), fmtInt(m.retries), miss > 0 ? fmtInt(miss)+local('건','') : '-',
      ];
      return el('tr', miss > 0 ? 'has-missing' : '', ...cells.map((t) => el('td', null, t)));
    })
    : [el('tr', null, Object.assign(el('td', 'empty', tr('모델별 실행 기록이 없습니다.')), { colSpan: headers.length }))];
  const hasMissing = periods.some((p) => num(p.missing) > 0) || sorted.some((m) => num(m.missing) > 0);
  const table = el('table', null, el('thead', null, el('tr', null, ...headers.map((h) => el('th', null, h)))), el('tbody', null, ...rows));
  root.replaceChildren(
    el('section', 'periods', el('h2', null, '기간별 사용량'), ...periodItems),
    el('section', 'performance', el('h2', null, '모델별 실행 현황'), el('div', 'scroll', table),
      hasMissing && el('p', 'note', local('* 일부 단계의 토큰 또는 비용 데이터가 누락되어 집계에 반영되지 않았습니다.','* Some token or cost readings were unavailable and excluded.'))),
  );
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const pctOf = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
};

const meterElement = (doc, tag, cls, text) => {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const svgEl = (doc, tag, attrs, text) => {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
};

const activeLabel = (state, name) => {
  const step = state?.jobs?.filter(j=>j.status==='실행 중').flatMap(j=>j.steps||[])
    .find(s=>s.name===name&&s.status==='실행 중');
  if (step?.status === '실행 중') return step.role ? `${step.role} 중` : '실행 중';
  return (Array.isArray(state?.active) ? state.active.includes(name) : state?.active === name) ? '실행 중' : '';
};

const makeRing = (doc, name, five) => {
  const known = five !== null;
  const en=doc.documentElement.lang==='en', unknown=en?'Unknown':'미확인';
  const svg = svgEl(doc, 'svg', {
    viewBox: '0 0 44 44', role: 'progressbar',
    'aria-label': `${name} ${en?'5-hour quota remaining':'5시간 잔여 한도'} ${known ? `${five}%` : unknown}`,
    'aria-valuemin': 0, 'aria-valuemax': 100,
    'aria-valuenow': known ? five : null, 'aria-valuetext': known ? `${five}%` : unknown,
  });
  const base = { cx: 22, cy: 22, r: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 4 };
  svg.append(
    svgEl(doc, 'circle', { ...base, class: 'tide-track', opacity: 0.2 }),
    svgEl(doc, 'circle', {
      ...base, class: 'tide-arc', 'stroke-linecap': 'round', pathLength: 100,
      'stroke-dasharray': `${known ? five : 0} 100`, transform: 'rotate(-90 22 22)',
    }),
    svgEl(doc, 'text', {
      x: 22, y: 22, 'text-anchor': 'middle', 'dominant-baseline': 'central',
      fill: 'currentColor', 'aria-hidden': 'true',
    }, known ? `${five}%` : '—'),
  );
  return svg;
};

const formatClock = (ms) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const measuredLabel = (checkedAt, now = Date.now()) => {
  if (!Number.isFinite(checkedAt) || checkedAt <= 0) return '';
  const diff = Math.max(0, now - checkedAt);
  if (diff < 60000) return '방금 측정';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}분 전 측정`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}시간 전 측정`;
  return `${Math.floor(diff / 86400000)}일 전 측정`;
};

export const pauseMessage = (pause, hasRemaining, now = Date.now()) => {
  if (!pause) return '';
  const reason = typeof pause.reason === 'string' ? pause.reason.trim() : '';
  if (reason === '한도 도달') {
    const serverMessage = pauseWindowText(pause, now);
    if (serverMessage) {
      return hasRemaining && !pause.windows?.length && serverMessage.startsWith('한도 응답을 받아 ')
        ? '잔량은 남아 있지만 ' + serverMessage
        : serverMessage;
    }
  }
  const until = Number.isFinite(pause.until) ? formatClock(pause.until) : '';
  if (reason === '한도 도달') {
    const prefix = hasRemaining ? '잔량은 남아 있지만 ' : '';
    return until ? `${prefix}한도 응답을 받아 ${until}까지 배정하지 않습니다.` : `${prefix}한도 응답을 받아 일시 배정하지 않습니다.`;
  }
  if (reason === '인증 필요') {
    return until ? `인증이 필요해 ${until}까지 배정하지 않습니다.` : '인증이 필요해 일시 배정하지 않습니다.';
  }
  if (reason) {
    return until ? `${reason} · ${until}까지 배정하지 않습니다.` : `${reason} · 일시적으로 배정하지 않습니다.`;
  }
  return until ? `${until}까지 배정하지 않습니다.` : '일시적으로 배정하지 않습니다.';
};

export const QUOTA_STALE_TEXT = '리셋 시각 경과 · 사용량 재확인 필요';

const providerEntry = (state, name) => {
  const fromStatus = Array.isArray(state?.providerStatus)
    ? state.providerStatus.find((p) => p?.name === name)
    : undefined;
  const fromProviders = Array.isArray(state?.providers)
    ? state.providers.find((p) => p?.name === name)
    : undefined;
  if (!fromStatus && !fromProviders) return null;
  return {
    ...(fromProviders || {}),
    ...(fromStatus || {}),
    quotaStale: Boolean(fromStatus?.quotaStale ?? fromProviders?.quotaStale),
  };
};

const displayQuotaFor = (q, stale) => {
  if (!q || !stale) return q;
  const out = { ...q };
  for (const key of ['five', 'week', 'planRemaining']) {
    const raw = out[key];
    if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(Number(raw)) && Number(raw) <= 0) {
      delete out[key];
    }
  }
  return out;
};

export const pauseNote = (state, name, now = Date.now()) => {
  const pause = state?.paused?.[name];
  if (!pause) return '';
  const q = displayQuotaFor(state?.quota?.[name], Boolean(providerEntry(state, name)?.quotaStale));
  const five = pctOf(q?.five), week = pctOf(q?.week), plan = pctOf(q?.planRemaining);
  const readings = plan !== null ? [plan] : [five, week].filter((v) => v !== null);
  return pauseMessage(pause, readings.length > 0 && readings.every((v) => v > 0), now);
};

const TIER_LABELS = { lead: '주력', light: '경량', support: '보조' };

export function learningRecordCount(stats, name) {
  if (!stats || typeof stats !== 'object' || !name) return 0;
  let total = 0;
  for (const group of Object.values(stats)) {
    if (!group || typeof group !== 'object') continue;
    const n = Number(group[name]?.n);
    if (Number.isFinite(n) && n > 0) total += Math.round(n);
  }
  return total;
}

export function learningSummary(state, name, resolvedStats, resolvedTiers) {
  const stats = resolvedStats !== undefined
    ? resolvedStats
    : state?.stats && typeof state.stats === 'object'
      ? state.stats
      : (!state?.remote && Array.isArray(state?.jobs) ? learn(state.jobs) : {});
  const tiers = resolvedTiers !== undefined
    ? resolvedTiers
    : state?.tiers && typeof state.tiers === 'object'
      ? state.tiers
      : devTiers(stats);
  const count = learningRecordCount(stats, name);
  const rawTier = tiers?.[name];
  const tier = Object.hasOwn(TIER_LABELS, rawTier) ? rawTier : 'lead';
  return { count, tier, tierLabel: TIER_LABELS[tier] };
}

const formatResetAt = (at, now, en) => {
  if (!Number.isFinite(at)) return '';
  if (at <= now) return en ? 'Refreshing' : '갱신 대기';
  const d = new Date(at), cur = new Date(now);
  const clock = formatClock(at);
  if (d.toDateString() === cur.toDateString()) {
    return en ? `Refills at ${clock}` : `${clock}에 다시 채워져요`;
  }
  const dayText = en
    ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return en ? `Refills ${dayText}, ${clock}` : `${dayText} ${clock}에 다시 채워져요`;
};

const compactTok = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n), sign = n < 0 ? '−' : '';
  if (abs < 1000) return sign + String(Math.round(abs));
  const unit = abs >= 999500 ? 1000000 : 1000;
  const scaled = abs / unit;
  return sign + String(Number(scaled.toFixed(scaled < 10 ? 1 : 0))) + (unit === 1000 ? 'k' : 'M');
};

export function renderMeters(parent, state, now = Date.now()) {
  if (!parent) return;
  const doc = parent.ownerDocument || document;
  const available=state?.available||[]
  const providers=state?.providerStatus?.length?state.providerStatus:state?.providers||[]
  const names=[...new Set([...available,...providers.map(p=>p.name)].filter(Boolean))]
  const en=doc.documentElement.lang==='en'
  const t=value=>en?translate(value):value
  const title = meterElement(doc, 'h2', 'tide-title', parent.id==='meters'?(en?'Quota remaining':'AI별 남은 한도'):t('5시간 잔여 한도'));
  const head = meterElement(doc, 'div', 'tide-head');
  head.append(title);
  const measured = measuredLabel(state?.checkedAt, now);
  if (measured) {
    const stamp = meterElement(doc, 'small', 'tide-checked', t(measured));
    stamp.title = new Date(state.checkedAt).toLocaleString(en ? 'en' : 'ko');
    head.append(stamp);
  }
  if (!names.length) {
    parent.replaceChildren(head, meterElement(doc, 'p', 'tide-empty', en?'No available agents.':'사용 가능한 에이전트가 없습니다.'));
    if (parent.id === 'meters') {
      renderWorkRow(doc, state, []);
      renderLocalUsage(doc.getElementById('localUsage'), state);
      renderWeekSummary(doc.getElementById('weekSummary'), state, now);
    }
    return;
  }
  // The cards are drawn again on every update, so an open one stays open and keeps the focus.
  const opened = new Set([...parent.querySelectorAll('.tide-more[open]')].map((d) => d.closest('[data-provider]').dataset.provider));
  const focused = doc.activeElement?.closest?.('.tide-more')?.closest('[data-provider]')?.dataset.provider;
  const grid = meterElement(doc, 'div', 'tide-grid');
  const showLearning = !state?.remote || state?.stats != null || state?.tiers != null;
  const resolvedStats = showLearning
    ? (state?.stats && typeof state.stats === 'object' ? state.stats : (Array.isArray(state?.jobs) ? learn(state.jobs) : {}))
    : null;
  const resolvedTiers = showLearning
    ? (state?.tiers && typeof state.tiers === 'object' ? state.tiers : devTiers(resolvedStats))
    : null;
  for (const name of names) {
    const entry = providerEntry(state, name);
    const quotaStale = Boolean(entry?.quotaStale);
    const q = displayQuotaFor(state?.quota?.[name], quotaStale);
    const reason=state?.quotaReasons?.[name];
    const five = pctOf(q?.five), week = pctOf(q?.week),plan=pctOf(q?.planRemaining);
    const active = activeLabel(state, name), paused = Boolean(state?.paused?.[name]);
    const unavailable=!available.includes(name)
    const rawStatus = entry?.status;
    const inactiveStatus = quotaStale && (!rawStatus || rawStatus === '한도 소진')
      ? '확인 필요'
      : rawStatus || '비활성';
    const reserve=Number(state?.reserve?.[name]);
    const usedUp = (!quotaStale && rawStatus === '한도 소진') || [five, week, plan].some((v) => v === 0);
    const heldByReserve = !unavailable && reserve > 0 && !reserveAllows(q, reserve, now);
    const resting = !active && !paused && (usedUp || heldByReserve);
    const unmeasured = five === null && week === null && plan === null;
    const status = active
      || (paused ? '일시정지'
        : resting ? '쉬는 중이에요'
        : unavailable ? inactiveStatus
        : unmeasured ? '대기'
        : '여유 있어요');
    const stateKind = active ? 'active' : paused ? 'paused' : resting ? 'resting' : unavailable ? 'offline' : unmeasured ? 'unknown' : 'ok';
    const cls = ['tide-meter', active && 'active', !active && paused && 'paused', resting && 'resting', stateKind === 'ok' && 'ready', quotaStale && 'stale', five === null && plan === null && 'unknown']
      .filter(Boolean).join(' ');
    const meter = meterElement(doc, 'article', cls);
    meter.dataset.provider = name;
    meter.dataset.state = stateKind;
    if(quotaStale)meter.dataset.quotaStale='true';
    if(unavailable){
      meter.classList.add('inactive')
      meter.setAttribute('aria-disabled','true')
    }
    const info = meterElement(doc, 'div');
    const weekLabel=week===null?(en?'Unknown':'미확인'):week+'%'
    const summary=unavailable&&week===null?t(status):t('주간')+' '+weekLabel+' · '+t(status)
    info.append(meterElement(doc,'strong',null,name),meterElement(doc,'small','tide-summary',summary))
    const statusChip = meterElement(doc,'span','tide-status',t(status));
    statusChip.dataset.state = stateKind;
    info.append(statusChip)
    if(quotaStale){
      info.append(meterElement(doc,'small','quota-stale',t(QUOTA_STALE_TEXT)))
    }
    if(reason==='unsupported'||reason==='failed'){
      info.append(meterElement(doc,'small','quota-missing',t(reason==='unsupported'?'한도 조회 미지원':'한도 조회 실패')))
    }
    const isPlanOnly = name === 'Grok' || plan !== null;
    if(unmeasured){
      meter.classList.add('unmeasured')
      if(!unavailable&&!reason&&!quotaStale)info.append(meterElement(doc,'small','quota-missing',t('한도 미측정')))
      if(name==='Grok'&&!unavailable)info.append(meterElement(doc,'small','quota-plan-note',en?'No 5-hour limit':'5시간 한도가 없어요'))
    }else{
      const rows = isPlanOnly ? [['plan', plan, '요금제 한도']] : [['five', five, '5시간'], ['week', week, '주간']];
      for(const [key,value,label] of rows){
        const at=q?.[key+'ResetAt']
        const caption=meterElement(doc,'div','quota-caption')
        const rowTitle=en?(key==='plan'?'Plan limit':key==='five'?'5-hour':'Weekly'):label
        const left=meterElement(doc,'span','quota-left')
        left.append(meterElement(doc,'b',null,value===null?'—':value+'%'))
        if(value!==null)left.append(en?' left':' 남음')
        caption.append(meterElement(doc,'small',null,rowTitle),left)
        if(value!==null){
          const bar=meterElement(doc,'progress','quota-level')
          bar.max=100
          bar.value=value
          bar.dataset.low=String(value<=20)
          bar.setAttribute('aria-label',name+' '+rowTitle+' '+value+'%')
          caption.append(bar)
        }
        if(Number.isFinite(at)){
          const stamp=meterElement(doc,'small','quota-reset',formatResetAt(at, now, en))
          stamp.title=new Date(at).toLocaleString(en?'en':'ko')
          caption.append(stamp)
        }
        info.append(caption)
      }
      if(isPlanOnly){
        info.append(meterElement(doc,'small','quota-plan-note',en?'No 5-hour limit':'5시간 한도가 없어요'))
      }
    }
    if(heldByReserve&&!active&&!paused&&!usedUp)info.append(meterElement(doc,'small','quota-rest',en?'Resting to keep your reserve':'남겨 두는 몫에 닿아 쉬어요'))
    const more=meterElement(doc,'details','tide-more');
    more.append(meterElement(doc,'summary',null,en?'More':'더 보기'));
    more.open=opened.has(name);
    const checked=measuredLabel(q?.checkedAt, now);
    if(checked){
      const stamp=meterElement(doc,'time','tide-checked',t(checked));
      const date=new Date(q.checkedAt);
      stamp.dateTime=date.toISOString();
      stamp.title=date.toLocaleString(en?'en':'ko');
      more.append(stamp);
    }
    const effective=state.effectiveQuota?.[name]
    for(const [amount,label] of [[effective?.held,en?'Reserved for current jobs':'동시 작업 예상 사용'],[effective?.weekHeld,en?'Weekly estimate':'주간 예상 사용']]){
      if(amount)more.append(meterElement(doc,'small',null,label+' '+amount.toFixed(1)+(en?' pp':'%p')))
    }
    const pause=state.paused?.[name]
    if(pause){
      const note=meterElement(doc,'small','quota-pause',t(pauseNote(state,name,now)))
      if(!pause.recheck&&Number.isFinite(pause.until))note.title=new Date(pause.until).toLocaleString(en?'en':'ko')
      info.append(note)
    }
    if(reserve>0){
      const current=Math.round(effectiveReserve(q,reserve,now))
      more.append(meterElement(doc,'small','quota-reserve',en?`Reserve ${reserve}% · now ${current}%`:`보존 ${reserve}% · 지금 ${current}%`))
    }
    if(showLearning){
      const {count,tier,tierLabel}=learningSummary(state,name,resolvedStats,resolvedTiers)
      const learning=meterElement(doc,'small','quota-learning',t(`학습 기록 ${count}건 · 개발 등급 ${tierLabel}`))
      learning.dataset.records=String(count)
      learning.dataset.tier=tier
      more.append(learning)
    }
    if(more.childElementCount>1)info.append(more)
    meter.append(makeRing(doc, name, five), info);
    grid.append(meter);
  }
  parent.replaceChildren(head, grid)
  if(focused)grid.querySelector(`[data-provider="${focused}"] .tide-more summary`)?.focus()
  const tasks=state.jobs?.filter(j=>['실행 중','승인 대기','검토 필요'].includes(j.outcome||j.status))||[]
  if(parent.id==='meters')renderWorkRow(doc,state,tasks)
  if(parent.id==='meters'&&tasks.length){
    const runningTasks=tasks.filter(j=>j.status==='실행 중')
    const otherTasks=tasks.filter(j=>j.status!=='실행 중').slice(0,3)
    const jobs=meterElement(doc,'section','quota-tasks')
    jobs.append(meterElement(doc,'h2',null,en?'Work and review':'작업 및 검토'))
    for(const task of [...runningTasks,...otherTasks]){
      const entry=meterElement(doc,'button','light')
      entry.type='button'
      entry.append(meterElement(doc,'b',null,t(statusLabel(task))),meterElement(doc,'span',null,task.prompt),meterElement(doc,'span',null,'↗'))
      entry.onclick=()=>window.dispatchEvent(new window.CustomEvent('anthias:detail',{detail:task.id}))
      jobs.append(entry)
    }
    ;(doc.getElementById('dashTasks')||parent).append(jobs)
  }
  const exp=state?.remote?state?.remoteExperiment:state?.hub?.experiment
  const expBadge=doc.getElementById('experimentBadge')
  if(expBadge)expBadge.hidden=!exp?.active
  const expBox=doc.getElementById('savingsDetails')
  if(expBox)expBox.hidden=!state?.savings
  if (parent.id === 'meters') {
    renderLocalUsage(doc.getElementById('localUsage'), state);
    renderWeekSummary(doc.getElementById('weekSummary'), state, now);
  }
}

// The closed row says how much is running or waiting, and leaves when there is nothing to show.
function renderWorkRow(doc, state, tasks) {
  doc.getElementById('dashTasks')?.replaceChildren();
  const row = doc.getElementById('dashWork'), hint = doc.getElementById('workHint');
  if (!row || !hint) return;
  const en = doc.documentElement.lang === 'en';
  const jobs = Array.isArray(state?.jobs) ? state.jobs : [];
  const running = jobs.filter((j) => j.status === '실행 중').length;
  const queued = jobs.filter((j) => j.status === '대기열').length;
  const waiting = tasks.filter((j) => j.status !== '실행 중').length;
  row.hidden = !(running || queued || waiting);
  hint.textContent = [
    running && (en ? `${running} running` : `실행 중 ${running}건`),
    queued && (en ? `${queued} queued` : `대기열 ${queued}건`),
    waiting && (en ? `${waiting} to check` : `확인할 작업 ${waiting}건`),
  ].filter(Boolean).join(' · ');
}

const SOURCE_AI_ORDER = ['Claude', 'Codex', 'Gemini', 'Grok'];

const sourceStatusText = (status, en) => ({
  ok: en ? 'OK' : '정상',
  reading: en ? 'Reading logs' : '로그 읽는 중',
  missing: en ? 'Log folder missing' : '로그 폴더 없음',
  unreadable: en ? 'Logs unreadable' : '로그 읽기 실패',
})[status] || (en ? 'Unknown' : '미확인');

const shortDateLabel = (iso) => {
  if (typeof iso !== 'string') return '';
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[1])}/${Number(m[2])}` : iso;
};

export function aggregateLocalModels(localUsage, key = 'daily') {
  const sources = localUsage?.sources && typeof localUsage.sources === 'object' ? localUsage.sources : {};
  const list = Array.isArray(localUsage?.models) ? localUsage.models : [];
  const rows = [];
  for (const item of list) {
    const cells = Array.isArray(item?.[key]) ? item[key] : [];
    const present = cells.filter(Boolean);
    if (!present.length) continue;
    const sourceStatus = sources[item.name]?.status || 'ok';
    const anthias = present.reduce((sum, c) => sum + num(c.anthias), 0);
    const unmeasured = present.reduce((sum, c) => sum + num(c.unmeasured), 0);
    const sourceOk = sourceStatus === 'ok' && present.every((c) => c.total !== null && c.total !== undefined);
    const total = sourceOk ? present.reduce((sum, c) => sum + num(c.total), 0) : null;
    const direct = sourceOk ? present.reduce((sum, c) => sum + num(c.direct), 0) : null;
    const cached = sourceOk ? present.reduce((sum, c) => sum + num(c.cached), 0) : null;
    const mismatch = present.some((c) => Boolean(c.mismatch) || (c.direct !== null && c.direct !== undefined && Number(c.direct) < 0))
      || (direct !== null && direct < 0);
    const share = total !== null && total > 0 && !mismatch ? Math.round((anthias / total) * 100) : null;
    rows.push({
      name: item.name || 'unknown',
      model: item.model || 'unknown',
      total,
      anthias,
      direct,
      cached,
      mismatch,
      unmeasured,
      share,
      sourceStatus,
    });
  }
  rows.sort((a, b) =>
    Math.max(b.total ?? 0, b.anthias) - Math.max(a.total ?? 0, a.anthias)
    || b.anthias - a.anthias
    || a.name.localeCompare(b.name, 'en')
    || a.model.localeCompare(b.model, 'en'));
  return rows;
}

export function aggregateLocalTrend(localUsage, key = 'daily') {
  const dates = Array.isArray(key === 'weekly' ? localUsage?.weeks : localUsage?.days)
    ? (key === 'weekly' ? localUsage.weeks : localUsage.days)
    : [];
  const sources = localUsage?.sources && typeof localUsage.sources === 'object' ? localUsage.sources : {};
  const list = Array.isArray(localUsage?.models) ? localUsage.models : [];
  const names = [...new Set([...SOURCE_AI_ORDER, ...Object.keys(sources), ...list.map((m) => m?.name).filter(Boolean)])];
  return names.map((name) => {
    const aiModels = list.filter((m) => m?.name === name);
    const source = sources[name] || { status: 'missing' };
    const sourceStatus = source.status || 'missing';
    const buckets = dates.map((date, index) => {
      const present = aiModels.map((m) => (Array.isArray(m[key]) ? m[key][index] : null)).filter(Boolean);
      if (!present.length) {
        return {
          date,
          empty: true,
          total: sourceStatus === 'ok' ? 0 : null,
          anthias: 0,
          direct: sourceStatus === 'ok' ? 0 : null,
          cached: sourceStatus === 'ok' ? 0 : null,
          mismatch: false,
          unmeasured: 0,
        };
      }
      const anthias = present.reduce((sum, c) => sum + num(c.anthias), 0);
      const unmeasured = present.reduce((sum, c) => sum + num(c.unmeasured), 0);
      const ok = sourceStatus === 'ok' && present.every((c) => c.total !== null && c.total !== undefined);
      const total = ok ? present.reduce((sum, c) => sum + num(c.total), 0) : null;
      const direct = ok ? present.reduce((sum, c) => sum + num(c.direct), 0) : null;
      const cached = ok ? present.reduce((sum, c) => sum + num(c.cached), 0) : null;
      const mismatch = present.some((c) => Boolean(c.mismatch) || (c.direct !== null && c.direct !== undefined && Number(c.direct) < 0))
        || (direct !== null && direct < 0);
      return { date, empty: false, total, anthias, direct, cached, mismatch, unmeasured };
    });
    const max = Math.max(1, ...buckets.map((b) => Math.max(b.total ?? 0, b.anthias ?? 0)));
    const hasData = buckets.some((b) => !b.empty);
    const hasMismatch = buckets.some((b) => b.mismatch);
    const unmeasured = buckets.reduce((sum, b) => sum + b.unmeasured, 0);
    return { name, sourceStatus, source, buckets, max, hasData, hasMismatch, unmeasured };
  });
}

const fmtSignedInt = (v) => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  const n = Math.round(Number(v));
  return n < 0 ? `-${intFmt.format(Math.abs(n))}` : intFmt.format(n);
};

export function renderLocalUsage(root, state) {
  if (!root) return;
  const doc = root.ownerDocument || document;
  const usage = state?.localUsage;
  if (!usage || state?.remote) {
    root.hidden = true;
    root.replaceChildren();
    delete root.dataset.stamp;
    return;
  }
  root.hidden = false;
  const en = doc.documentElement.lang === 'en';
  const view = root.dataset.view === 'trend' ? 'trend' : 'models';
  const periodKey = root.dataset.period === 'weekly' ? 'weekly' : 'daily';
  const tableMode = root.dataset.table === 'yes';
  const stamp = JSON.stringify([usage, view, periodKey, tableMode, en]);
  if (root.dataset.stamp === stamp) return;
  root.dataset.stamp = stamp;

  const mk = (tag, cls, text) => meterElement(doc, tag, cls, text);
  const tokText = (v) => (v === null || v === undefined ? '—' : `${fmtSignedInt(v)}${en ? ' tokens' : ' 토큰'}`);
  const mismatchLabel = en ? 'Count mismatch' : '집계 불일치';

  // The card is drawn again, so return the focus to the control that was used.
  const redraw = (key, value, selector) => {
    root.dataset[key] = value;
    renderLocalUsage(root, state);
    root.querySelector(selector)?.focus();
  };

  let scanned;
  const head = mk('div', 'lu-head');
  const titleWrap = mk('div', 'lu-title-wrap');
  const subtitle = view === 'models'
    ? (en ? 'Records on this PC · The whole bar is every token used on this PC. The colored part is Anthias' : '이 PC 기록 · 막대 전체가 이 PC에서 쓴 토큰, 그중 색칠한 부분이 Anthias')
    : periodKey === 'weekly'
      ? (en ? 'Records on this PC · Tokens used each week. The colored part is Anthias' : '이 PC 기록 · 주마다 쓴 토큰, 그중 색칠한 부분이 Anthias')
      : (en ? 'Records on this PC · Tokens used each day. The colored part is Anthias' : '이 PC 기록 · 날마다 쓴 토큰, 그중 색칠한 부분이 Anthias');
  titleWrap.append(mk('h2', null, en ? 'Usage' : '사용량'), mk('p', 'lu-subtitle', subtitle));
  if (Number.isFinite(usage.scannedAt)) {
    const scanStamp = mk('small', 'lu-scanned', (en ? 'Scanned ' : '집계 ') + formatClock(usage.scannedAt));
    scanStamp.title = new Date(usage.scannedAt).toLocaleString(en ? 'en' : 'ko');
    scanned = scanStamp;
  }
  head.append(titleWrap);

  const controls = mk('div', 'lu-controls');
  const viewSwitch = mk('div', 'range-tabs lu-switch');
  viewSwitch.setAttribute('role', 'group');
  viewSwitch.setAttribute('aria-label', en ? 'Chart view' : '보기 방식');
  for (const [id, labelKo, labelEn] of [['models', '모델별', 'By model'], ['trend', 'AI별 추이', 'By AI trend']]) {
    const btn = mk('button', 'light', en ? labelEn : labelKo);
    btn.type = 'button';
    btn.dataset.usageView = id;
    btn.setAttribute('aria-pressed', String(view === id));
    btn.onclick = () => redraw('view', id, `[data-usage-view=${id}]`);
    viewSwitch.append(btn);
  }
  const periodSwitch = mk('div', 'range-tabs lu-switch');
  periodSwitch.setAttribute('role', 'group');
  periodSwitch.setAttribute('aria-label', en ? 'Period' : '기간');
  for (const [id, labelKo, labelEn] of [['daily', '7일', '7 days'], ['weekly', '4주', '4 weeks']]) {
    const btn = mk('button', 'light', en ? labelEn : labelKo);
    btn.type = 'button';
    btn.dataset.usagePeriod = id;
    btn.setAttribute('aria-pressed', String(periodKey === id));
    btn.onclick = () => redraw('period', id, `[data-usage-period=${id}]`);
    periodSwitch.append(btn);
  }
  const tableToggle = mk('button', 'light lu-table-toggle', en ? 'Table view' : '표로 보기');
  tableToggle.type = 'button';
  tableToggle.dataset.usageTable = '';
  tableToggle.setAttribute('aria-pressed', String(tableMode));
  tableToggle.onclick = () => redraw('table', tableMode ? 'no' : 'yes', '[data-usage-table]');
  controls.append(viewSwitch, periodSwitch, tableToggle);
  head.append(controls);

  const legend = mk('div', 'lu-legend');
  legend.append(
    (() => { const s = mk('span', 'lu-legend-item'); s.append(mk('i', 'lu-swatch is-anthias'), 'Anthias'); return s; })(),
    (() => { const s = mk('span', 'lu-legend-item'); s.append(mk('i', 'lu-swatch is-direct'), en ? 'Direct use' : '직접 사용'); return s; })(),
    ...(scanned ? [scanned] : []),
  );

  const tooltip = mk('div', 'lu-tooltip');
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  const detail = (row) => {
    const parts = [
      `${en ? 'Records on this PC' : '이 PC 기록'}: ${tokText(row.total)}`,
      `Anthias: ${tokText(row.anthias)}${row.share != null ? ` (${row.share}%)` : ''}`,
      `${en ? 'Direct use' : '직접 사용'}: ${tokText(row.direct)}${row.mismatch ? ` (${mismatchLabel})` : ''}`,
      `${en ? 'Cache read (separate)' : '캐시 읽기 (별도)'}: ${tokText(row.cached)}`,
    ];
    if (row.sourceStatus && row.sourceStatus !== 'ok') parts.push(sourceStatusText(row.sourceStatus, en));
    if (row.unmeasured > 0) {
      parts.push(en ? `Unmeasured Anthias steps: ${fmtInt(row.unmeasured)}` : `미측정 Anthias 단계: ${fmtInt(row.unmeasured)}건`);
    }
    return parts.join(' · ');
  };
  // The tooltip floats over the card so that showing it never moves the bar under the pointer.
  const tipOn = (node, title, row) => {
    const text = detail(row);
    node.setAttribute('aria-label', `${title} · ${text}`);
    const show = () => {
      tooltip.replaceChildren(mk('strong', null, title), mk('span', null, text));
      tooltip.hidden = false;
      const card = root.getBoundingClientRect(), at = node.getBoundingClientRect();
      const above = at.top - card.top - tooltip.offsetHeight - 6;
      tooltip.style.left = Math.max(8, Math.min(at.left - card.left, card.width - tooltip.offsetWidth - 8)) + 'px';
      tooltip.style.top = (above >= 0 ? above : at.bottom - card.top + 6) + 'px';
    };
    const hide = () => { tooltip.hidden = true; };
    for (const type of ['mouseenter', 'focus', 'click']) node.addEventListener(type, show);
    for (const type of ['mouseleave', 'blur']) node.addEventListener(type, hide);
    node.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  };

  const modelRows = aggregateLocalModels(usage, periodKey);
  const trendSeries = aggregateLocalTrend(usage, periodKey);
  const body = mk('div', 'lu-body');

  if (tableMode) {
    const scroll = mk('div', 'scroll');
    const table = mk('table', 'lu-table');
    const thead = mk('thead');
    const tbody = mk('tbody');
    if (view === 'models') {
      const headers = en
        ? ['Model', 'AI', 'Records on this PC', 'Anthias', 'Direct use', 'Anthias share', 'Cache (separate)', 'Notes']
        : ['모델', 'AI', '이 PC 기록', 'Anthias', '직접 사용', 'Anthias 비중', '캐시 (별도)', '비고'];
      const hr = mk('tr');
      for (const h of headers) hr.append(mk('th', null, h));
      thead.append(hr);
      if (!modelRows.length) {
        const emptyTd = mk('td', 'empty', en ? 'No usage records in this period.' : '이 기간의 사용 기록이 없어요.');
        emptyTd.colSpan = headers.length;
        const trRow = mk('tr');
        trRow.append(emptyTd);
        tbody.append(trRow);
      } else {
        for (const r of modelRows) {
          const notes = [];
          if (r.mismatch) notes.push(mismatchLabel);
          if (r.sourceStatus !== 'ok') notes.push(sourceStatusText(r.sourceStatus, en));
          if (r.unmeasured > 0) notes.push(en ? `${fmtInt(r.unmeasured)} unmeasured` : `미측정 ${fmtInt(r.unmeasured)}건`);
          const cells = [
            r.model,
            r.name,
            fmtSignedInt(r.total),
            fmtSignedInt(r.anthias),
            fmtSignedInt(r.direct),
            r.share != null ? `${r.share}%` : '—',
            fmtSignedInt(r.cached),
            notes.join(' · ') || '—',
          ];
          const trRow = mk('tr', r.mismatch ? 'is-mismatch' : '');
          cells.forEach((val, idx) => {
            const td = mk('td', null, val);
            if (idx <= 1) td.setAttribute('translate', 'no');
            trRow.append(td);
          });
          tbody.append(trRow);
        }
      }
    } else {
      const headers = en
        ? ['AI', periodKey === 'weekly' ? 'Week start' : 'Date', 'Records on this PC', 'Anthias', 'Direct use', 'Cache (separate)', 'Notes']
        : ['AI', periodKey === 'weekly' ? '주 시작' : '날짜', '이 PC 기록', 'Anthias', '직접 사용', '캐시 (별도)', '비고'];
      const hr = mk('tr');
      for (const h of headers) hr.append(mk('th', null, h));
      thead.append(hr);
      let countRows = 0;
      for (const series of trendSeries) {
        for (const b of series.buckets) {
          if (b.empty) continue;
          countRows++;
          const notes = [];
          if (b.mismatch) notes.push(mismatchLabel);
          if (series.sourceStatus !== 'ok') notes.push(sourceStatusText(series.sourceStatus, en));
          if (b.unmeasured > 0) notes.push(en ? `${fmtInt(b.unmeasured)} unmeasured` : `미측정 ${fmtInt(b.unmeasured)}건`);
          const cells = [
            series.name,
            b.date,
            fmtSignedInt(b.total),
            fmtSignedInt(b.anthias),
            fmtSignedInt(b.direct),
            fmtSignedInt(b.cached),
            notes.join(' · ') || '—',
          ];
          const trRow = mk('tr', b.mismatch ? 'is-mismatch' : '');
          cells.forEach((val, idx) => {
            const td = mk('td', null, val);
            if (idx === 0) td.setAttribute('translate', 'no');
            trRow.append(td);
          });
          tbody.append(trRow);
        }
      }
      if (!countRows) {
        const emptyTd = mk('td', 'empty', en ? 'No usage records in this period.' : '이 기간의 사용 기록이 없어요.');
        emptyTd.colSpan = headers.length;
        const trRow = mk('tr');
        trRow.append(emptyTd);
        tbody.append(trRow);
      }
    }
    table.append(thead, tbody);
    scroll.append(table);
    body.append(scroll);
  } else if (view === 'models') {
    if (!modelRows.length) {
      body.append(mk('p', 'empty', en ? 'No usage records in this period.' : '이 기간의 사용 기록이 없어요.'));
    } else {
      const maxTotal = Math.max(1, ...modelRows.map((r) => Math.max(r.total ?? 0, r.anthias)));
      // One group per AI, in the order of its most used model.
      const groups = new Map();
      for (const r of modelRows) {
        let list = groups.get(r.name);
        if (!list) {
          const group = mk('section', 'lu-group');
          group.dataset.ai = r.name;
          const title = mk('div', 'lu-group-head');
          const heading = mk('h3', null, r.name);
          heading.setAttribute('translate', 'no');
          title.append(heading);
          if (CLI_NAMES[r.name]) title.append(mk('small', null, en ? `Anthias + ${CLI_NAMES[r.name]} on this PC` : `Anthias + 이 PC의 ${CLI_NAMES[r.name]}`));
          list = mk('ul', 'lu-model-list');
          group.append(title, list);
          groups.set(r.name, list);
          body.append(group);
        }
        const li = mk('li', 'lu-model-row' + (r.mismatch ? ' is-mismatch' : ''));
        li.tabIndex = 0;
        li.dataset.ai = r.name;
        li.dataset.model = r.model;
        const labelBox = mk('div', 'lu-model-label');
        const mName = mk('strong', 'lu-model-name', r.model);
        mName.setAttribute('translate', 'no');
        labelBox.append(mName);

        const barWrap = mk('div', 'lu-bar-wrap');
        const svg = svgEl(doc, 'svg', {
          class: 'lu-hbar-svg',
          viewBox: '0 0 240 16',
          'aria-hidden': 'true',
          preserveAspectRatio: 'none',
        });
        svg.append(svgEl(doc, 'rect', { x: 0, y: 2, width: 240, height: 12, rx: 6, class: 'lu-track' }));
        if (r.mismatch) {
          const w = Math.max(8, Math.round((Math.max(r.total ?? 0, r.anthias) / maxTotal) * 240));
          svg.append(svgEl(doc, 'rect', { x: 0, y: 2, width: w, height: 12, rx: 6, class: 'lu-bar-mismatch' }));
        } else if (r.total === null) {
          const w = r.anthias > 0 ? Math.max(4, Math.round((r.anthias / maxTotal) * 240)) : 0;
          if (w > 0) svg.append(svgEl(doc, 'rect', { x: 0, y: 2, width: w, height: 12, rx: 6, class: 'lu-bar-anthias' }));
        } else {
          const totalW = r.total > 0 ? Math.max(4, Math.round((r.total / maxTotal) * 240)) : 0;
          const anthW = r.anthias > 0 ? Math.min(totalW, Math.max(2, Math.round((r.anthias / maxTotal) * 240))) : 0;
          const dirW = Math.max(0, totalW - anthW);
          if (anthW > 0) svg.append(svgEl(doc, 'rect', { x: 0, y: 2, width: anthW, height: 12, rx: dirW > 0 ? 3 : 6, class: 'lu-bar-anthias' }));
          if (dirW > 0) svg.append(svgEl(doc, 'rect', { x: anthW, y: 2, width: dirW, height: 12, rx: 3, class: 'lu-bar-direct' }));
        }
        barWrap.append(svg);

        const valBox = mk('div', 'lu-model-val');
        if (r.mismatch) {
          valBox.append(
            mk('span', 'lu-mismatch-badge', mismatchLabel),
            mk('small', null, `Anthias ${compactTok(r.anthias)} / ${en ? 'PC' : '기록'} ${compactTok(r.total)}`),
          );
        } else if (r.total === null) {
          valBox.append(
            mk('b', null, `Anthias ${compactTok(r.anthias)}`),
            mk('small', null, sourceStatusText(r.sourceStatus, en)),
          );
        } else {
          valBox.append(
            mk('b', null, compactTok(r.total)),
            mk('small', null, `Anthias ${r.share ?? 0}%`),
          );
        }

        tipOn(li, `${r.model} · ${r.name}`, r);
        li.append(labelBox, barWrap, valBox);
        list.append(li);
      }
    }
  } else {
    const grid = mk('div', 'lu-multiples');
    for (const series of trendSeries) {
      const card = mk('article', 'lu-multiple');
      card.dataset.ai = series.name;
      card.dataset.axisMax = String(series.max);
      const cardHead = mk('div', 'lu-multiple-head');
      const nameEl = mk('strong', null, series.name);
      nameEl.setAttribute('translate', 'no');
      cardHead.append(nameEl);
      if (series.sourceStatus !== 'ok') {
        cardHead.append(mk('span', 'lu-source-badge', sourceStatusText(series.sourceStatus, en)));
      }
      if (series.hasMismatch) {
        cardHead.append(mk('span', 'lu-mismatch-badge', mismatchLabel));
      }
      card.append(cardHead);

      const n = Math.max(1, series.buckets.length);
      // Narrow enough for four charts in one row. On phones the style sheet widens the days for touch.
      const left = 34, right = 4, top = 12, bottom = 26;
      const stepW = Math.max(28, Math.floor(196 / n));
      const plotW = stepW * n, plotH = 110;
      const svgW = left + plotW + right, svgH = top + plotH + bottom;
      const svg = svgEl(doc, 'svg', {
        class: 'lu-vbar-svg',
        viewBox: `0 0 ${svgW} ${svgH}`,
        'data-cols': series.buckets.length,
        role: 'group',
        'aria-label': `${series.name} ${en ? (periodKey === 'weekly' ? '4-week' : '7-day') + ' usage trend' : (periodKey === 'weekly' ? '4주' : '7일') + ' 사용 추이'}`,
      });
      for (const frac of [0, 0.5, 1]) {
        const y = top + plotH * (1 - frac);
        svg.append(svgEl(doc, 'line', { x1: left, y1: y, x2: svgW - right, y2: y, class: 'lu-grid-line' }));
        svg.append(svgEl(doc, 'text', {
          x: left - 5, y: y + 3, 'text-anchor': 'end', class: 'lu-axis-text',
        }, frac === 0 ? '0' : compactTok(series.max * frac)));
      }
      const barW = Math.min(28, Math.max(14, Math.floor(stepW * 0.55)));
      series.buckets.forEach((b, i) => {
        const cx = left + stepW * i + stepW / 2;
        const bx = cx - barW / 2;
        const g = svgEl(doc, 'g', {
          class: 'lu-col' + (b.mismatch ? ' is-mismatch' : ''),
          tabindex: '0',
          role: 'img',
        });
        g.append(svgEl(doc, 'rect', { x: left + stepW * i, y: top, width: stepW, height: svgH - top, class: 'lu-hit' }));
        if (b.mismatch) {
          const h = Math.max(10, Math.round((Math.max(b.total ?? 0, b.anthias) / series.max) * plotH));
          g.append(
            svgEl(doc, 'rect', { x: bx, y: top + plotH - h, width: barW, height: h, rx: 3, class: 'lu-bar-mismatch' }),
            svgEl(doc, 'text', { x: cx, y: Math.max(top + 10, top + plotH - h - 3), 'text-anchor': 'middle', class: 'lu-mismatch-mark' }, '!'),
          );
        } else if (!b.empty && b.total !== null) {
          const totalH = b.total > 0 ? Math.max(2, Math.round((b.total / series.max) * plotH)) : 0;
          const anthH = b.anthias > 0 ? Math.min(totalH, Math.max(2, Math.round((b.anthias / series.max) * plotH))) : 0;
          const dirH = Math.max(0, totalH - anthH);
          if (anthH > 0) g.append(svgEl(doc, 'rect', { x: bx, y: top + plotH - anthH, width: barW, height: anthH, rx: 2, class: 'lu-bar-anthias' }));
          if (dirH > 0) g.append(svgEl(doc, 'rect', { x: bx, y: top + plotH - anthH - dirH, width: barW, height: dirH, rx: 2, class: 'lu-bar-direct' }));
        } else if (!b.empty && b.anthias > 0) {
          const anthH = Math.max(2, Math.round((b.anthias / series.max) * plotH));
          g.append(svgEl(doc, 'rect', { x: bx, y: top + plotH - anthH, width: barW, height: anthH, rx: 2, class: 'lu-bar-anthias' }));
        }
        g.append(svgEl(doc, 'text', { x: cx, y: svgH - 6, 'text-anchor': 'middle', class: 'lu-axis-text' }, shortDateLabel(b.date)));
        tipOn(g, `${series.name} · ${b.date}`, {
          ...b,
          sourceStatus: series.sourceStatus,
          share: b.total > 0 && !b.mismatch ? Math.round((b.anthias / b.total) * 100) : null,
        });
        svg.append(g);
      });
      const chartScroll = mk('div', 'lu-chart-scroll');
      chartScroll.append(svg);
      card.append(chartScroll);
      if (!series.hasData && series.sourceStatus === 'ok') {
        card.append(mk('small', 'lu-multiple-empty', en ? 'No records in this period.' : '이 기간 기록이 없어요.'));
      }
      grid.append(card);
    }
    body.append(grid);
  }

  const notices = mk('div', 'lu-notices');
  const sourceNotes = [];
  for (const [name, info] of Object.entries(usage.sources || {})) {
    const bits = [];
    if (info?.status && info.status !== 'ok') bits.push(sourceStatusText(info.status, en));
    if (info?.failed > 0) bits.push(en ? `${fmtInt(info.failed)} unreadable files` : `파일 ${fmtInt(info.failed)}개 읽기 실패`);
    if (info?.skipped > 0) bits.push(en ? `${fmtInt(info.skipped)} malformed lines skipped` : `형식 오류 ${fmtInt(info.skipped)}줄 건너뜀`);
    if (bits.length) sourceNotes.push(`${name}: ${bits.join(', ')}`);
  }
  if (sourceNotes.length) {
    notices.append(mk('p', 'lu-notice lu-source-notice', (en ? 'Log sources — ' : '로그 상태 · ') + sourceNotes.join(' · ')));
  }
  const totalUnmeasured = modelRows.reduce((sum, r) => sum + r.unmeasured, 0);
  if (totalUnmeasured > 0) {
    notices.append(mk('p', 'lu-notice lu-unmeasured-notice', en
      ? `${fmtInt(totalUnmeasured)} Anthias ${totalUnmeasured === 1 ? 'step' : 'steps'} without a token reading ${totalUnmeasured === 1 ? 'is' : 'are'} missing from the Anthias part. For Grok and Gemini, those tokens show as direct use.`
      : `토큰이 측정되지 않은 Anthias 단계 ${fmtInt(totalUnmeasured)}건은 Anthias 몫에서 빠져 있어요. Grok·Gemini라면 그만큼 직접 사용으로 보여요.`));
  }
  const anyMismatch = modelRows.some((r) => r.mismatch) || trendSeries.some((s) => s.hasMismatch);
  if (anyMismatch) {
    notices.append(mk('p', 'lu-notice lu-mismatch-notice', en
      ? 'Cells marked "Count mismatch" show raw values without clamping where Anthias exceeded this PC\'s CLI log.'
      : '\'집계 불일치\' 구간은 Anthias 기록이 이 PC 로그보다 큰 상태로, 0으로 고치지 않고 실제 수치를 그대로 보여 줍니다.'));
  }

  const footnote = mk('p', 'lu-footnote', en
    ? 'Counts CLI logs on this PC only (input + output tokens; cache shown separately). Web, phone apps and other PCs are excluded, and these counts are separate from subscription limits.'
    : '이 PC의 CLI 로그만 집계해요(입력+출력 토큰 기준, 캐시는 따로 표시). 웹·휴대폰 앱·다른 PC 사용량은 포함되지 않으며 구독 한도와는 별개예요.');

  root.replaceChildren(head, legend, tooltip, body, ...(notices.childElementCount ? [notices] : []), footnote);
}

export function renderWeekSummary(root, state, now = Date.now()) {
  if (!root) return;
  const doc = root.ownerDocument || document;
  const en = doc.documentElement.lang === 'en';
  const mk = (tag, cls, text) => meterElement(doc, tag, cls, text);
  const periods = state?.metrics?.periods || state?.allMetrics?.periods || [];
  const week = periods.find((p) => p?.label === '이번 주') || periods[1] || periods[0];
  const d = new Date(now);
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
  const weekJobs = (Array.isArray(state?.jobs) ? state.jobs : [])
    .filter((j) => Number(j?.date) >= monday && !j.chat);
  const appliedCount = weekJobs.filter((j) => j.applied || j.commit).length;
  const count = week ? num(week.count) : weekJobs.length;
  const completed = week && Number.isFinite(week.completed) ? num(week.completed) : weekJobs.filter((j) => j.status === '완료').length;

  const hint = doc.getElementById('weekHint');
  if (hint) hint.textContent = en ? `${fmtInt(count)} requested · ${fmtInt(appliedCount)} applied` : `요청 ${fmtInt(count)}건 · 반영 ${fmtInt(appliedCount)}건`;
  const stats = mk('div', 'week-stats');
  const items = en
    ? [['Requests', `${fmtInt(count)}`], ['Done', `${fmtInt(completed)}`], ['Applied', `${fmtInt(appliedCount)}`]]
    : [['요청', `${fmtInt(count)}건`], ['완료', `${fmtInt(completed)}건`], ['반영', `${fmtInt(appliedCount)}건`]];
  for (const [label, value] of items) {
    const box = mk('div', 'week-stat');
    box.append(mk('small', null, label), mk('strong', null, value));
    stats.append(box);
  }

  const recent = weekJobs.filter((j) => j.status === '완료' || j.applied).slice(0, 3);
  if (!recent.length) {
    root.replaceChildren(stats, mk('p', 'week-empty', en ? 'No finished tasks this week yet.' : '이번 주에 마친 작업이 아직 없어요.'));
    return;
  }
  const list = mk('div', 'week-recent');
  for (const job of recent) {
    const btn = mk('button', 'light week-item');
    btn.type = 'button';
    const badgeText = job.applied || job.commit ? (en ? 'Applied' : '반영함') : (en ? translate(statusLabel(job)) : statusLabel(job));
    const promptSpan = mk('span', 'week-prompt', job.prompt || '');
    promptSpan.setAttribute('translate', 'no');
    btn.append(mk('b', null, badgeText), promptSpan);
    btn.onclick = () => window.dispatchEvent(new window.CustomEvent('anthias:detail', { detail: job.id }));
    list.append(btn);
  }
  root.replaceChildren(stats, list);
}

let period=0, scopeId='project', lastProjectId
export function usageView(root,state){
  if(!root)return
  if(lastProjectId!==state.projectId){scopeId='project';lastProjectId=state.projectId}
  const projects=state.projectSummary||[]
  const data=(scopeId==='all'?state.allMetrics:projects.find(item=>item.id===scopeId))||state.metrics
  const p=data?.periods?.[period]
  root.replaceChildren()
  if(!p)return
  root.append(el('h2','',local('작업 사용량','Usage by task')))
  const bar=el('div','usage-bar')
  const scope=el('select')
  scope.setAttribute('aria-label',tr('사용량 범위'))
  scope.setAttribute('translate','no')
  scope.append(new Option(state.project||tr('현재 프로젝트'),'project'))
  if(state.allMetrics)scope.append(new Option(tr('전체 프로젝트'),'all'))
  for(const item of projects)if(item.id!==state.projectId)scope.append(new Option(item.name,item.id))
  scope.value=data===state.metrics?'project':scopeId
  scope.onchange=()=>{scopeId=scope.value;usageView(root,state)}
  bar.append(scope)
  const tabs=el('div','range-tabs')
  data.periods.forEach(({label},i)=>{
    const button=el('button','light',tr(label))
    button.setAttribute('aria-pressed',String(i===period))
    button.onclick=()=>{period=i;usageView(root,state)}
    tabs.append(button)
  })
  bar.append(tabs)
  const totals=el('div','usage-stats')
  const value=n=>p.measured?fmtInt(n):p.count?tr('미측정'):'0'
  for(const [label,v] of [['사용 토큰',value(p.tokens)],['입력',value(p.input)],['출력',value(p.output)],['API 환산액',p.priced?fmtUsd(p.usd):'—'],['요청',fmtInt(p.count)+local('건','')]]){
    totals.append(el('div','',el('small','',tr(label)),el('strong','',v)))
  }
  const breakdown=el('div','usage-lines')
  for(const [name,a] of Object.entries(p.byAgent||{}).sort((a,b)=>b[1].tokens-a[1].tokens)){
    breakdown.append(el('div','usage-line',el('b','',name),makeBar(a.tokens,p.tokens||1,name+local(' 토큰 비율',' token share')),el('span','',a.measured?fmtInt(a.tokens)+local(' 토큰',' tokens'):tr('미측정')),el('small','',a.calls+local('회 시도',' calls'))))
  }
  const note=english()?'Anthias records · '+fmtInt(p.cached)+' cached input tokens · API equivalents may differ from billing.'+(p.missing?' Missing or partial readings for '+p.missing+' steps.':''):'Anthias 기록 기준 · 입력 중 캐시 '+fmtInt(p.cached)+' 토큰 · 실제 청구액과 다를 수 있습니다.'
    +(p.missing?' 토큰 또는 비용 미확인 '+p.missing+'단계 제외 또는 부분 집계.':'')
  root.append(bar,totals,breakdown,el('p','usage-note',note))
  if(p.count&&Number.isFinite(p.completed)){
    const stats=el('div','usage-stats')
    for(const [label,v] of [
      ['실행 완료',p.completed+local('건','')],['첫 시도 완료',p.firstPass+local('건','')],['대체 성공',p.handoffs+local('건','')],
      ['검토 대기',p.review+local('건','')],['완료당 토큰',p.fullyMeasured?fmtInt(p.completedTokens/p.fullyMeasured) :tr('미측정')],
      ['인계·재시도 토큰',fmtInt(p.retryTokens)+(p.retryMissing?local(' + 미측정',' + unknown'):'')]]){
      stats.append(el('div','',el('small','',tr(label)),el('strong','',v)))
    }
    root.append(el('h3','','작업 효율'),stats,el('p','usage-note',
      english()?'Tokens per completion covers '+p.fullyMeasured+' fully measured tasks. First pass excludes retries and rechecks.':'완료당 토큰은 모든 호출이 측정된 '+p.fullyMeasured+'건 기준입니다. 첫 시도 완료는 재시도·재검사 없이 실행을 마친 건수입니다.'))
    if(p.compared)root.append(el('p','usage-note',english()?'Initial pick differed from the baseline on '+p.changedPick+' of '+p.compared+' tasks, without extra AI calls.':'기본 점수와 최초 추천이 다른 작업 '+p.changedPick+' / '+p.compared+'건 · 추가 AI 호출 없이 비교'))
  }
  if(p.specialties?.length){
    const panel=el('details','panel',el('summary','','작업 유형별 AI 성과'))
    panel.append(el('p','usage-note',local('호출별 실행 성공과 측정된 평균 토큰입니다. 개발 검증 실패와 변경 누락은 성공에서 제외합니다.','Successes and average tokens per call. Failed validation and missing changes are excluded from successes.')))
    for(const row of [...p.specialties].sort((a,b)=>a.category.localeCompare(b.category,'ko')||b.calls-a.calls)){
      const avg=english()?(row.measured?fmtInt(row.tokens/row.measured)+' tokens ('+row.measured+' readings)':'No token readings'):row.measured?fmtInt(row.tokens/row.measured)+' 토큰 ('+row.measured+'건 측정)':'토큰 미측정'
      panel.append(el('div','project-stat',el('b','',tr(row.category)+' · '+row.agent),
        el('span','',row.success+' / '+row.calls+local('회 성공',' successful')+(row.denied?local(' · 권한 거부 '+row.denied+'회',' · '+row.denied+' denied'):'')),
        el('small','',row.model+' · '+avg+(row.calls<5?local(' · 표본 부족',' · Small sample'):''))))
    }
    panel.open=root.dataset.specialties==='yes'
    panel.ontoggle=()=>{if(panel.isConnected)root.dataset.specialties=panel.open?'yes':'no'}
    root.append(panel)
  }
  if(state.projectSummary?.length){
    const details=el('details','panel',el('summary','','프로젝트별 사용량과 진행 상황'))
    for(const item of state.projectSummary){
      const x=item.periods[period]
      details.append(el('p','project-stat',el('b','',item.name),el('span','',x.count+local('건 · ',' requests · ')+(x.measured?fmtInt(x.tokens)+local(' 토큰',' tokens'):tr('측정 없음'))+' · '+(x.priced?fmtUsd(x.usd):'—')),el('small','', english()?item.running+' pending or running · '+item.applied+' applied':'현재 진행·대기 '+item.running+'건 · 누적 반영 '+item.applied+'건')))
    }
    const changes=projects.filter(item=>scopeId==='all'||item.id===(scopeId==='project'?state.projectId:scopeId))
      .flatMap(item=>(item.changes||[]).map(j=>({...j,project:item.name}))).sort((a,b)=>b.date-a.date).slice(0,10)
    if(changes.length)details.append(el('h3','','최근 반영 내역'))
    for(const j of changes)details.append(el('p','',j.project+' · '+new Date(j.date).toLocaleDateString(local('ko','en'))+' · '+(j.commit?.slice(0,8)||local('반영','Applied'))+' · '+j.prompt))
    if(root.dataset.open==='yes')details.open=true
    details.ontoggle=()=>{if(details.isConnected)root.dataset.open=details.open?'yes':'no'}
    root.append(details)
  }
}
