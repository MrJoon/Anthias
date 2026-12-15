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
  const available=state?.available||[]
  const providers=state?.providerStatus||state?.providers||[]
  const names=[...new Set([...available,...providers.map(p=>p.name)].filter(Boolean))]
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
    const unavailable=!available.includes(name)
    const status=active||(paused?'일시중지':unavailable?providers.find(p=>p.name===name)?.status||'비활성':'대기')
    const cls = ['tide-meter', active && 'active', !active && paused && 'paused', five === null && 'unknown']
      .filter(Boolean).join(' ');
    const meter = meterElement(doc, 'article', cls);
    meter.dataset.provider = name;
    if(unavailable){
      meter.classList.add('inactive')
      meter.setAttribute('aria-disabled','true')
    }
    const info = meterElement(doc, 'div');
    info.append(meterElement(doc, 'strong', null, name), meterElement(doc, 'small', null, unavailable&&week===null?status:`주간 ${week !== null ? `${week}%` : '미확인'} · ${status}`));
    for(const [value,label] of [[five,'5시간'],[week,'주간']]){
      if(value===null)continue
      const meterBar=meterElement(doc,'progress','quota-level')
      meterBar.max=100
      meterBar.value=value
      meterBar.dataset.low=String(value<=20)
      meterBar.setAttribute('aria-label',name+' '+label+' '+value+'%')
      info.append(meterElement(doc,'small','quota-caption',(doc.documentElement.lang==='en'?(label==='주간'?'Week':'5h'):label)+' · '+value+'%'),meterBar)
    }
    for(const [key,label] of [['five','5시간'],['week','주간']]){
      const at=q?.[key+'ResetAt']
      if(!Number.isFinite(at))continue
      const date=new Date(at)
      const time=(date.getMonth()+1)+'/'+date.getDate()+' '+date.toLocaleTimeString('ko',{hour12:false,hour:'2-digit',minute:'2-digit'})
      info.append(meterElement(doc,'small',null,label+' 재설정 '+(at>Date.now()?time:'갱신 대기')))
    }
    const held=state.effectiveQuota?.[name]?.held
    if(held)info.append(meterElement(doc,'small',null,'동시 작업 예상 사용 '+held.toFixed(1)+'%p'))
    const weekHeld=state.effectiveQuota?.[name]?.weekHeld
    if(weekHeld)info.append(meterElement(doc,'small',null,'주간 예상 사용 '+weekHeld.toFixed(1)+'%p'))
    const pause=state.paused?.[name]
    if(pause?.until)info.append(meterElement(doc,'small',null,pause.reason+' · '+new Date(pause.until).toLocaleTimeString('ko',{hour:'2-digit',minute:'2-digit'})+' 이후 재시도'))
    if(state.reserve?.[name])info.append(meterElement(doc,'small',null,'보존 '+state.reserve[name]+'%'))
    meter.append(makeRing(doc, name, five), info);
    grid.append(meter);
  }
  parent.replaceChildren(title, grid);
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
  const bar=el('div','usage-bar')
  const scope=el('select')
  scope.setAttribute('aria-label','사용량 범위')
  scope.append(new Option(state.project||'현재 프로젝트','project'))
  if(state.allMetrics)scope.append(new Option('전체 프로젝트','all'))
  for(const item of projects)if(item.id!==state.projectId)scope.append(new Option(item.name,item.id))
  scope.value=data===state.metrics?'project':scopeId
  scope.onchange=()=>{scopeId=scope.value;usageView(root,state)}
  bar.append(scope)
  const tabs=el('div','range-tabs')
  data.periods.forEach(({label},i)=>{
    const button=el('button','light',label)
    button.setAttribute('aria-pressed',String(i===period))
    button.onclick=()=>{period=i;usageView(root,state)}
    tabs.append(button)
  })
  bar.append(tabs)
  const totals=el('div','usage-stats')
  const value=n=>p.measured?fmtInt(n):p.count?'미측정':'0'
  for(const [label,v] of [['사용 토큰',value(p.tokens)],['입력',value(p.input)],['출력',value(p.output)],['API 환산액',p.priced?fmtUsd(p.usd):'—'],['요청',fmtInt(p.count)+'건']]){
    totals.append(el('div','',el('small','',label),el('strong','',v)))
  }
  const breakdown=el('div','usage-lines')
  for(const [name,a] of Object.entries(p.byAgent||{}).sort((a,b)=>b[1].tokens-a[1].tokens)){
    breakdown.append(el('div','usage-line',el('b','',name),makeBar(a.tokens,p.tokens||1,name+' 토큰 비율'),el('span','',a.measured?fmtInt(a.tokens)+' 토큰':'미측정'),el('small','',a.calls+'회 시도')))
  }
  const note='Anthias 기록 기준 · 입력 중 캐시 '+fmtInt(p.cached)+' 토큰 · 실제 청구액과 다를 수 있습니다.'
    +(p.missing?' 토큰 또는 비용 미확인 '+p.missing+'단계 제외 또는 부분 집계.':'')
  root.append(bar,totals,breakdown,el('p','usage-note',note))
  if(p.count&&Number.isFinite(p.completed)){
    const stats=el('div','usage-stats')
    for(const [label,v] of [
      ['실행 완료',p.completed+'건'],['첫 시도 완료',p.firstPass+'건'],['대체 성공',p.handoffs+'건'],
      ['검토 대기',p.review+'건'],['완료당 토큰',p.fullyMeasured?fmtInt(p.completedTokens/p.fullyMeasured):'미측정'],
      ['인계·재시도 토큰',fmtInt(p.retryTokens)+(p.retryMissing?' + 미측정':'')]]){
      stats.append(el('div','',el('small','',label),el('strong','',v)))
    }
    root.append(el('h3','','작업 효율'),stats,el('p','usage-note',
      '완료당 토큰은 모든 호출이 측정된 '+p.fullyMeasured+'건 기준입니다. 첫 시도 완료는 재시도·재검사 없이 실행을 마친 건수입니다.'))
    if(p.compared)root.append(el('p','usage-note','기본 점수와 최초 추천이 다른 작업 '+p.changedPick+' / '+p.compared+'건 · 추가 AI 호출 없이 비교'))
  }
  if(p.specialties?.length){
    const panel=el('details','panel',el('summary','','작업 유형별 AI 성과'))
    panel.append(el('p','usage-note','호출별 실행 성공과 측정된 평균 토큰입니다. 개발 검증 실패와 변경 누락은 성공에서 제외합니다.'))
    for(const row of [...p.specialties].sort((a,b)=>a.category.localeCompare(b.category,'ko')||b.calls-a.calls)){
      const avg=row.measured?fmtInt(row.tokens/row.measured)+' 토큰 ('+row.measured+'건 측정)':'토큰 미측정'
      panel.append(el('div','project-stat',el('b','',row.category+' · '+row.agent),
        el('span','',row.success+' / '+row.calls+'회 성공'+(row.denied?' · 권한 거부 '+row.denied+'회':'')),
        el('small','',row.model+' · '+avg+(row.calls<5?' · 표본 부족':''))))
    }
    panel.open=root.dataset.specialties==='yes'
    panel.ontoggle=()=>{if(panel.isConnected)root.dataset.specialties=panel.open?'yes':'no'}
    root.append(panel)
  }
  if(state.projectSummary?.length){
    const details=el('details','panel',el('summary','','프로젝트별 사용량과 진행 상황'))
    for(const item of state.projectSummary){
      const x=item.periods[period]
      details.append(el('p','project-stat',el('b','',item.name),el('span','',x.count+'건 · '+(x.measured?fmtInt(x.tokens)+' 토큰':'측정 없음')+' · '+(x.priced?fmtUsd(x.usd):'—')),el('small','', '현재 진행·대기 '+item.running+'건 · 누적 반영 '+item.applied+'건')))
    }
    const changes=projects.filter(item=>scopeId==='all'||item.id===(scopeId==='project'?state.projectId:scopeId))
      .flatMap(item=>(item.changes||[]).map(j=>({...j,project:item.name}))).sort((a,b)=>b.date-a.date).slice(0,10)
    if(changes.length)details.append(el('h3','','최근 반영 내역'))
    for(const j of changes)details.append(el('p','',j.project+' · '+new Date(j.date).toLocaleDateString('ko')+' · '+(j.commit?.slice(0,8)||'반영')+' · '+j.prompt))
    if(root.dataset.open==='yes')details.open=true
    details.ontoggle=()=>{if(details.isConnected)root.dataset.open=details.open?'yes':'no'}
    root.append(details)
  }
}
