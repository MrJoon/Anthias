const intFmt = new Intl.NumberFormat('ko-KR');
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const fmtInt = (v) => intFmt.format(Math.round(num(v)));
const fmtUsd = (v) => { const n = num(v); return `$${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`; };
const fmtSec = (v) => { const n = Math.max(0, num(v)), s = Math.round(n); return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${n.toFixed(1)}초`; };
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
      const label = p.label || '-', miss = num(p.missing);
      const summary = `${fmtInt(p.tokens)} 토큰 · ${fmtUsd(p.usd)} · ${fmtInt(p.count)}건`;
      return el('article', 'period',
        el('div', 'period-head', el('strong', null, label), el('span', 'meta', summary)),
        makeBar(p[barKey], maxVal, `${label} 사용량`),
        miss > 0 && el('small', 'missing', `토큰/비용 누락 ${fmtInt(miss)}건`));
    })
    : [el('p', 'empty', '기간별 사용량 데이터가 없습니다.')];
  const sorted = [...models].sort((a, b) =>
    num(b.attempts) - num(a.attempts) || num(b.successes) - num(a.successes)
    || num(b.tokens) - num(a.tokens) || String(a.name || a.model || '').localeCompare(String(b.name || b.model || ''), 'ko'));
  const headers = ['모델', '성공률', '성공/시도', '토큰', '비용', '평균시간', '재시도', '누락'];
  const rows = sorted.length
    ? sorted.map((m) => {
      const a = num(m.attempts), s = num(m.successes), miss = num(m.missing);
      const base = m.model || m.name || '-';
      const name = m.effort && !String(base).includes(m.effort) ? `${base} (${m.effort})` : base;
      const cells = [
        name, a > 0 ? `${Math.round((s / a) * 100)}%` : '-', `${fmtInt(s)}/${fmtInt(a)}`,
        `${fmtInt(m.tokens)}${miss > 0 ? '*' : ''}`, `${fmtUsd(m.usd)}${miss > 0 ? '*' : ''}`,
        fmtSec(a > 0 ? num(m.seconds) / a : num(m.seconds)), fmtInt(m.retries), miss > 0 ? `${fmtInt(miss)}건` : '-',
      ];
      return el('tr', miss > 0 ? 'has-missing' : '', ...cells.map((t) => el('td', null, t)));
    })
    : [el('tr', null, Object.assign(el('td', 'empty', '모델별 실행 기록이 없습니다.'), { colSpan: headers.length }))];
  const hasMissing = periods.some((p) => num(p.missing) > 0) || sorted.some((m) => num(m.missing) > 0);
  const table = el('table', null, el('thead', null, el('tr', null, ...headers.map((h) => el('th', null, h)))), el('tbody', null, ...rows));
  root.replaceChildren(
    el('section', 'periods', el('h2', null, '기간별 사용량'), ...periodItems),
    el('section', 'performance', el('h2', null, '모델별 실행 현황'), el('div', 'scroll', table),
      hasMissing && el('p', 'note', '* 일부 단계의 토큰 또는 비용 데이터가 누락되어 집계에 반영되지 않았습니다.')),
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
  const svg = svgEl(doc, 'svg', {
    viewBox: '0 0 44 44', role: 'progressbar',
    'aria-label': `${name} 5시간 잔여 한도 ${known ? `${five}%` : '미확인'}`,
    'aria-valuemin': 0, 'aria-valuemax': 100,
    'aria-valuenow': known ? five : null, 'aria-valuetext': known ? `${five}%` : '미확인',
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

export function renderMeters(parent, state) {
  if (!parent) return;
  const doc = parent.ownerDocument || document;
  const names = [...new Set((Array.isArray(state?.available) ? state.available : []).filter(Boolean))];
  const title = meterElement(doc, 'h2', 'tide-title', '5시간 잔여 한도');
  if (!names.length) {
    parent.replaceChildren(title, meterElement(doc, 'p', 'tide-empty', '사용 가능한 에이전트가 없습니다.'));
    return;
  }
  const grid = meterElement(doc, 'div', 'tide-grid');
  for (const name of names) {
    const q = state?.quota?.[name];
    const five = pctOf(q?.five), week = pctOf(q?.week);
    const active = activeLabel(state, name), paused = Boolean(state?.paused?.[name]);
    const status = active || (paused ? '일시중지' : '대기');
    const cls = ['tide-meter', active && 'active', !active && paused && 'paused', five === null && 'unknown']
      .filter(Boolean).join(' ');
    const meter = meterElement(doc, 'article', cls);
    meter.dataset.provider = name;
    const info = meterElement(doc, 'div');
    info.append(meterElement(doc, 'strong', null, name), meterElement(doc, 'small', null, `주간 ${week !== null ? `${week}%` : '미확인'} · ${status}`));
    for(const [key,label] of [['five','5시간'],['week','주간']]){
      const at=q?.[key+'ResetAt']
      if(!Number.isFinite(at))continue
      const time=new Date(at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
      info.append(meterElement(doc,'small',null,label+' 초기화 · '+(at>Date.now()?time:'갱신 대기')))
    }
    const pause=state.paused?.[name]
    if(pause?.until)info.append(meterElement(doc,'small',null,pause.reason+' · '+new Date(pause.until).toLocaleTimeString('ko',{hour:'2-digit',minute:'2-digit'})+' 이후 재시도'))
    if(state.reserve?.[name])info.append(meterElement(doc,'small',null,'보존 '+state.reserve[name]+'%'))
    meter.append(makeRing(doc, name, five), info);
    grid.append(meter);
  }
  parent.replaceChildren(title, grid);
}
