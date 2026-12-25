import {english,label as tr,translate} from './language.js'
import {statusLabel} from './allocation.js'
import {pauseWindowText} from './conductor.js'
import {devTiers,effectiveReserve,learn} from './routing.js'
const local=(ko,en)=>english()?en:ko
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

export function renderMeters(parent, state, now = Date.now()) {
  if (!parent) return;
  const doc = parent.ownerDocument || document;
  const available=state?.available||[]
  const providers=state?.providerStatus?.length?state.providerStatus:state?.providers||[]
  const names=[...new Set([...available,...providers.map(p=>p.name)].filter(Boolean))]
  const en=doc.documentElement.lang==='en'
  const t=value=>en?translate(value):value
  const title = meterElement(doc, 'h2', 'tide-title', parent.id==='meters'?(en?'Quota remaining':'구독 잔여 한도'):t('5시간 잔여 한도'));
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
    return;
  }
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
    const status=active||(paused?'일시중지':unavailable?inactiveStatus:'대기')
    const cls = ['tide-meter', active && 'active', !active && paused && 'paused', quotaStale && 'stale', five === null && 'unknown']
      .filter(Boolean).join(' ');
    const meter = meterElement(doc, 'article', cls);
    meter.dataset.provider = name;
    if(quotaStale)meter.dataset.quotaStale='true';
    if(unavailable){
      meter.classList.add('inactive')
      meter.setAttribute('aria-disabled','true')
    }
    const info = meterElement(doc, 'div');
    const weekLabel=week===null?t('미확인'):week+'%'
    const summary=unavailable&&week===null?t(status):t('주간')+' '+weekLabel+' · '+t(status)
    info.append(meterElement(doc,'strong',null,name),meterElement(doc,'small','tide-summary',summary))
    info.append(meterElement(doc,'span','tide-status',t(status)))
    if(quotaStale){
      info.append(meterElement(doc,'small','quota-stale',t(QUOTA_STALE_TEXT)))
    }
    if(reason==='unsupported'||reason==='failed'){
      info.append(meterElement(doc,'small','quota-missing',t(reason==='unsupported'?'한도 조회 미지원':'한도 조회 실패')))
    }
    if(five===null&&week===null&&plan===null){
      meter.classList.add('unmeasured')
      if(!unavailable&&!reason&&!quotaStale)info.append(meterElement(doc,'small','quota-missing',t('한도 미측정')))
    }else for(const [key,value,label] of plan!==null?[['plan',plan,'요금제']]:[['five',five,'5시간'],['week',week,'주간']]){
      const at=q?.[key+'ResetAt']
      const caption=meterElement(doc,'div','quota-caption')
      const title=en?(key==='plan'?'Plan left':key==='five'?'5h left':'Week left'):label+' 남음'
      caption.append(meterElement(doc,'small',null,title))
      if(Number.isFinite(at)){
        const minutes=Math.ceil((at-now)/60000)
        const hours=Math.floor(minutes/60),days=Math.floor(hours/24)
        const remaining=days?days+(en?'d ':'일 ')+hours%24+(en?'h':'시간'):hours+':'+String(minutes%60).padStart(2,'0')
        const reset=minutes<=0?(en?'Refreshing':'갱신 대기'):(en?'Reset in '+remaining:remaining+' 후 초기화')
        const stamp=meterElement(doc,'small','quota-reset',reset)
        stamp.title=new Date(at).toLocaleString(en?'en':'ko')
        caption.append(stamp)
      }
      caption.append(meterElement(doc,'b',null,value===null?'—':value+'%'))
      info.append(caption)
      if(value===null)continue
      const bar=meterElement(doc,'progress','quota-level')
      bar.max=100
      bar.value=value
      bar.dataset.low=String(value<=20)
      bar.setAttribute('aria-label',name+' '+title+' '+value+'%')
      info.append(bar)
    }
    const checked=measuredLabel(q?.checkedAt, now);
    if(checked){
      const stamp=meterElement(doc,'time','tide-checked',t(checked));
      const date=new Date(q.checkedAt);
      stamp.dateTime=date.toISOString();
      stamp.title=date.toLocaleString(en?'en':'ko');
      info.append(stamp);
    }
    const effective=state.effectiveQuota?.[name]
    for(const [amount,label] of [[effective?.held,en?'Reserved for current jobs':'동시 작업 예상 사용'],[effective?.weekHeld,en?'Weekly estimate':'주간 예상 사용']]){
      if(amount)info.append(meterElement(doc,'small',null,label+' '+amount.toFixed(1)+(en?' pp':'%p')))
    }
    const pause=state.paused?.[name]
    if(pause){
      const note=meterElement(doc,'small','quota-pause',t(pauseNote(state,name,now)))
      if(!pause.recheck&&Number.isFinite(pause.until))note.title=new Date(pause.until).toLocaleString(en?'en':'ko')
      info.append(note)
    }
    const reserve=Number(state?.reserve?.[name])
    if(reserve>0){
      const current=Math.round(effectiveReserve(q,reserve,now))
      info.append(meterElement(doc,'small','quota-reserve',en?`Reserve ${reserve}% · now ${current}%`:`보존 ${reserve}% · 지금 ${current}%`))
    }
    if(showLearning){
      const {count,tier,tierLabel}=learningSummary(state,name,resolvedStats,resolvedTiers)
      const learning=meterElement(doc,'small','quota-learning',t(`학습 기록 ${count}건 · 개발 등급 ${tierLabel}`))
      learning.dataset.records=String(count)
      learning.dataset.tier=tier
      info.append(learning)
    }
    meter.append(makeRing(doc, name, five), info);
    grid.append(meter);
  }
  parent.replaceChildren(head, grid)
  const tasks=state.jobs?.filter(j=>['실행 중','승인 대기','검토 필요'].includes(j.outcome||j.status))||[]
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
    parent.append(jobs)
  }
  const exp=state?.remote?state?.remoteExperiment:state?.hub?.experiment
  const expBadge=doc.getElementById('experimentBadge')
  if(expBadge)expBadge.hidden=!exp?.active
  const expBox=doc.getElementById('savingsDetails')
  if(expBox)expBox.hidden=!state?.savings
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
