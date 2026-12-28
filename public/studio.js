import {statusLabel} from './allocation.js'
import {english,label as tr} from './language.js'
import {modeLabel} from './detail.js'
const VIEW_STORAGE_KEY = 'anthias:studio:view';
const SVG_NS = 'http://www.w3.org/2000/svg';
const contexts = new WeakMap();

function safeStorageGet(key) {
  try {
    return typeof window !== 'undefined' ? window.localStorage?.getItem(key) ?? null : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {}
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function btn(text, className, attrs) {
  const node = el('button', className, text);
  node.type = 'button';
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
  }
  return node;
}

function formatTime(ms) {
  if (!Number.isFinite(ms)) return '--:--:--';
  try {
    return new Date(ms).toLocaleTimeString(english() ? 'en' : 'ko', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

function formatDateTime(ms) {
  if (!Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleString(english() ? 'en' : 'ko');
  } catch {
    return '';
  }
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = String(totalSec % 60).padStart(2, '0');
  return english() ? `${min}m ${sec}s` : `${min}분 ${sec}초`;
}

function formatCount(n) {
  return Number.isFinite(n) ? n.toLocaleString('ko') : '0';
}

function formatUsd(n) {
  return Number.isFinite(n) ? `≈ $${n.toFixed(4)}` : '비용 미제공';
}

function statusClass(status) {
  if (status === '완료') return 'is-ok';
  if (status === '실행 중') return 'is-running';
  if (status === '승인 대기' || status === '대기열' || status === '예정' || status === '대기' || status === '보완 필요' || status === '미검증' || status === '검토 필요') return 'is-warn';
  if (status === '실패' || status === '중단' || status === '인증 필요' || status === '한도 도달' || status === '예산 도달' || status === '통합 보류') {
    return 'is-danger';
  }
  return '';
}

function jobKey(job, fallbackIndex) {
  if (job?.id != null) return String(job.id);
  if (job?.date != null) return `date:${job.date}`;
  return `idx:${fallbackIndex}`;
}

function summarizeUsage(steps) {
  if (!Array.isArray(steps) || !steps.length) return null;
  const known = steps.filter((s) => s?.usage && Number.isFinite(s.usage.input) && Number.isFinite(s.usage.output));
  if (!known.length) return null;
  const tokens = known.reduce((acc, s) => acc + s.usage.input + s.usage.output, 0);
  const priced = known.filter((s) => Number.isFinite(s.usage.usd));
  const usd = priced.length ? priced.reduce((acc, s) => acc + s.usage.usd, 0) : null;
  return { tokens, usd };
}

function qualityInfo(quality) {
  if (!quality || typeof quality !== 'object') return null;
  const hasScore = Number.isFinite(quality.score);
  const summary = typeof quality.summary === 'string' ? quality.summary.trim() : '';
  if (!hasScore && !summary) return null;
  const rawScore = hasScore ? quality.score : null;
  const pct = rawScore == null ? 0 : rawScore <= 5 && rawScore >= 0 ? Math.round((rawScore / 5) * 100) : Math.max(0, Math.min(100, Math.round(rawScore)));
  const tier = rawScore == null ? '' : pct >= 90 ? '우수' : pct >= 75 ? '양호' : pct >= 60 ? '보통' : pct >= 40 ? '미흡' : '실패';
  const cls = rawScore == null ? '' : pct >= 75 ? 'is-high' : pct >= 60 ? 'is-mid' : 'is-low';
  const scoreLabel = rawScore == null ? '품질 평가' : rawScore <= 5 && !Number.isInteger(rawScore) ? `품질 ${rawScore}/5` : `품질 ${rawScore}점`;
  return { rawScore, pct, tier, cls, scoreLabel, summary };
}

function renderQualityCard(quality) {
  const info = qualityInfo(quality);
  if (!info) return null;
  const box = el('div', `st-quality ${info.cls}`.trim());
  const head = el('div', 'st-quality-head');
  head.append(el('span', 'st-quality-score', info.scoreLabel));
  if (info.tier) {
    const pillCls = info.cls === 'is-high' ? 'is-ok' : info.cls === 'is-mid' ? 'is-warn' : 'is-danger';
    head.append(el('span', `st-pill ${pillCls}`, info.tier));
  }
  box.append(head);
  if (info.rawScore != null) {
    const bar = el('div', 'st-quality-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-valuenow', String(info.pct));
    const fill = el('div', 'st-quality-fill');
    fill.style.width = `${info.pct}%`;
    bar.append(fill);
    box.append(bar);
  }
  if (info.summary) {
    box.append(el('p', 'st-quality-summary', info.summary.replace(/^품질 점수 \d+\/100 \([^)]+\) · /,'')));
  }
  return box;
}

function buildStageModel(job) {
  const steps = Array.isArray(job?.steps) ? job.steps : [];
  const planTasks = Array.isArray(job?.plan) ? job.plan : [];
  const parts = Array.isArray(job?.parts) ? job.parts : [];
  const hasDag = planTasks.length > 0 || parts.length > 0 || steps.some((s) => Number.isInteger(s?.task) || Number.isInteger(s?.lane) || Array.isArray(s?.dependsOn));

  if (hasDag) {
    const taskCount = Math.max(
      planTasks.length,
      parts.length,
      ...steps.map((s) => (Number.isInteger(s?.task) ? s.task : Number.isInteger(s?.lane) ? s.lane : 0))
    );
    const nodes = [];
    const planSteps = steps.filter((s) => s?.role === '계획' && !Number.isInteger(s?.task) && !Number.isInteger(s?.lane));
    if (planSteps.length) {
      const ps = planSteps.at(-1);
      nodes.push({
        id: 'plan',
        index: -1,
        wave: 0,
        title: '실행 계획 수립',
        agent: ps.name || '자동',
        meta: [ps.model, ps.effort].filter(Boolean).join(' · '),
        status: ps.status || '완료',
        dependsOn: [],
        steps: planSteps,
      });
    }

    const rawTasks = [];
    for (let i = 0; i < taskCount; i++) {
      const planItem = planTasks.find((p) => p?.index === i) || planTasks[i];
      const partItem = parts.find((p) => p?.index === i) || parts[i];
      const taskSteps = steps.filter((s) => s?.task === i + 1 || s?.lane === i + 1);
      const latest = taskSteps.at(-1);
      const deps = Array.isArray(planItem?.dependsOn)
        ? planItem.dependsOn
        : Array.isArray(partItem?.dependsOn)
          ? partItem.dependsOn
          : Array.isArray(latest?.dependsOn)
            ? latest.dependsOn
            : [];
      const explicitWave = Number.isInteger(partItem?.wave)
        ? partItem.wave
        : Number.isInteger(latest?.wave)
          ? latest.wave
          : null;
      rawTasks.push({
        index: i,
        id: `task-${i + 1}`,
        title: planItem?.title || partItem?.title || latest?.taskTitle || `작업 ${i + 1}`,
        agent: latest?.name || '대기 중',
        meta: [latest?.role, latest?.model, latest?.effort].filter(Boolean).join(' · '),
        status: latest?.status || (job?.status === '완료' ? '완료' : '대기'),
        dependsOn: deps.filter((d) => Number.isInteger(d) && d >= 0 && d < taskCount && d !== i),
        explicitWave,
        steps: taskSteps,
      });
    }

    const computedWave = new Map();
    const resolveWave = (idx, visiting = new Set()) => {
      if (computedWave.has(idx)) return computedWave.get(idx);
      const t = rawTasks[idx];
      if (!t) return 1;
      if (t.explicitWave != null) {
        computedWave.set(idx, t.explicitWave);
        return t.explicitWave;
      }
      if (!t.dependsOn.length || visiting.has(idx)) {
        computedWave.set(idx, 1);
        return 1;
      }
      visiting.add(idx);
      const maxDep = Math.max(...t.dependsOn.map((d) => resolveWave(d, visiting)));
      visiting.delete(idx);
      computedWave.set(idx, maxDep + 1);
      return maxDep + 1;
    };

    for (const t of rawTasks) {
      nodes.push({
        ...t,
        wave: resolveWave(t.index),
      });
    }

    const edges = [];
    const hasPlanNode = nodes.some((n) => n.id === 'plan');
    for (const n of nodes) {
      if (n.index >= 0) {
        if (n.dependsOn.length) {
          for (const d of n.dependsOn) {
            edges.push({ from: `task-${d + 1}`, to: n.id });
          }
        } else if (hasPlanNode) {
          edges.push({ from: 'plan', to: n.id });
        }
      }
    }

    const waveNums = [...new Set(nodes.map((n) => n.wave))].sort((a, b) => a - b);
    const waves = waveNums.map((w) => ({
      wave: w,
      label: w === 0 ? '계획 단계' : `${w}단계${nodes.filter((n) => n.wave === w).length > 1 ? ' · 병렬 실행' : ''}`,
      nodes: nodes.filter((n) => n.wave === w),
    }));

    return { isDag: true, nodes, edges, waves };
  }

  const nodes = steps.map((s, i) => ({
    id: `step-${i}`,
    index: i,
    wave: i + 1,
    title: s.role === 'user' ? '사용자' : `${s.role || '단계'} · ${s.name || '에이전트'}`,
    agent: s.name || (s.role === 'user' ? '사용자' : '에이전트'),
    meta: [s.model, s.effort].filter(Boolean).join(' · '),
    status: s.status || '대기',
    dependsOn: i > 0 ? [i - 1] : [],
    steps: [s],
  }));

  if (!nodes.length) {
    nodes.push({
      id: 'pending',
      index: 0,
      wave: 1,
      title: job?.status === '승인 대기' ? '승인 대기 중' : job?.status === '대기열' ? '대기열 등록됨' : '작업 준비 중',
      agent: job?.mode || 'Auto',
      meta: [job?.model, job?.effort].filter(Boolean).join(' · '),
      status: job?.status || '대기',
      dependsOn: [],
      steps: [],
    });
  }

  const edges = [];
  for (let i = 1; i < nodes.length; i++) {
    edges.push({ from: nodes[i - 1].id, to: nodes[i].id });
  }
  const waves = nodes.map((n, i) => ({
    wave: i + 1,
    label: `${i + 1}단계`,
    nodes: [n],
  }));

  return { isDag: false, nodes, edges, waves };
}

function renderDagSvg(model) {
  const { waves, edges } = model;
  const colWidth = 170;
  const rowHeight = 56;
  const padX = 24;
  const padY = 20;
  const maxRows = Math.max(1, ...waves.map((w) => w.nodes.length));
  const width = Math.max(320, padX * 2 + Math.max(1, waves.length) * colWidth);
  const height = Math.max(88, padY * 2 + maxRows * rowHeight);

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'st-dag-svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '에이전트 작업 의존성 그래프');

  const coords = new Map();
  waves.forEach((wave, wi) => {
    const x = padX + wi * colWidth + 68;
    const totalH = wave.nodes.length * rowHeight;
    const startY = (height - totalH) / 2 + rowHeight / 2;
    wave.nodes.forEach((node, ni) => {
      coords.set(node.id, { x, y: startY + ni * rowHeight, node });
    });
  });

  for (const edge of edges) {
    const a = coords.get(edge.from);
    const b = coords.get(edge.to);
    if (!a || !b) continue;
    const x1 = a.x + 56;
    const y1 = a.y;
    const x2 = b.x - 56;
    const y2 = b.y;
    const cx = (x1 + x2) / 2;
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`);
    const edgeCls =
      b.node.status === '실행 중'
        ? 'st-dag-edge is-running'
        : a.node.status === '완료' && b.node.status === '완료'
          ? 'st-dag-edge is-done'
          : 'st-dag-edge';
    path.setAttribute('class', edgeCls);
    svg.append(path);
  }

  for (const { x, y, node } of coords.values()) {
    const g = document.createElementNS(SVG_NS, 'g');
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(x - 56));
    rect.setAttribute('y', String(y - 18));
    rect.setAttribute('width', '112');
    rect.setAttribute('height', '36');
    rect.setAttribute('rx', '9');
    const fill =
      node.status === '완료'
        ? 'var(--st-ok-soft)'
        : node.status === '실행 중'
          ? 'var(--st-accent-soft)'
          : node.status === '실패' || node.status === '중단'
            ? 'var(--st-danger-soft)'
            : 'var(--st-surface-2)';
    const stroke =
      node.status === '완료'
        ? '#0c7a59'
        : node.status === '실행 중'
          ? '#0f8a6c'
          : node.status === '실패' || node.status === '중단'
            ? '#b91c1c'
            : '#8ba7a0';
    rect.setAttribute('fill', fill);
    rect.setAttribute('stroke', stroke);
    rect.setAttribute('stroke-width', '1.5');
    g.append(rect);

    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', String(x));
    text.setAttribute('y', String(y + 4));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('font-size', '11');
    text.setAttribute('font-weight', '700');
    text.setAttribute('fill', 'var(--st-text)');
    const shortTitle = node.title.length > 13 ? `${node.title.slice(0, 12)}…` : node.title;
    text.textContent = shortTitle;
    g.append(text);
    svg.append(g);
  }

  return svg;
}

function getContext() {
  let ctx = contexts.get(document);
  if (ctx) return ctx;
  const savedView = safeStorageGet(VIEW_STORAGE_KEY);
  ctx = {
    view: savedView === 'list' ? 'list' : 'chat',
    selectedJobKey: null,
    selectedStageId: 'all',
    lastState: null,
    deferredPrompt: null,
    pwaInstalled: false,
    pwaStatus: '',
    iosGuideOpen: false,
    pwaBound: false,
    dom: {},
  };
  contexts.set(document, ctx);
  return ctx;
}

function isStandalone() {
  try {
    if (typeof window === 'undefined') return false;
    if (window.navigator?.standalone === true) return true;
    return Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches);
  } catch {
    return false;
  }
}

function isIosBrowser() {
  try {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    return /iPhone|iPad|iPod/i.test(ua);
  } catch {
    return false;
  }
}

function ensurePwaUi(ctx) {
  const headerInner = document.getElementById('appearance');
  if (!headerInner) return;

  if (!ctx.dom.pwaWrap || !headerInner.contains(ctx.dom.pwaWrap)) {
    const wrap = el('div', 'st-pwa-controls');
    wrap.id = 'studio-pwa';
    const installBtn = btn('앱 설치', 'st-install-btn', { 'aria-label': 'PWA 앱 설치' });
    installBtn.hidden = true;
    const iosBtn = btn('홈 화면 추가', 'st-ios-guide-btn', { 'aria-expanded': 'false' });
    iosBtn.hidden = true;
    const status = el('span', 'st-pwa-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    installBtn.addEventListener('click', async () => {
      if (!ctx.deferredPrompt) return;
      installBtn.disabled = true;
      try {
        await ctx.deferredPrompt.prompt();
        const choice = await ctx.deferredPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          ctx.pwaInstalled = true;
          ctx.pwaStatus = '앱 설치를 시작합니다.';
          ctx.deferredPrompt = null;
        } else {
          ctx.pwaStatus = '설치가 취소되었습니다. 나중에 다시 설치할 수 있습니다.';
        }
      } catch {
        ctx.pwaStatus = '설치 창을 열지 못했습니다.';
      } finally {
        installBtn.disabled = false;
        updatePwaUi(ctx);
      }
    });

    iosBtn.addEventListener('click', () => {
      ctx.iosGuideOpen = !ctx.iosGuideOpen;
      updatePwaUi(ctx);
    });

    wrap.append(installBtn, iosBtn);
    const sw = window.navigator.serviceWorker;
    if (sw) {
      const check = btn('앱 업데이트 확인', 'light');
      const updated = () => {
        ctx.pwaStatus = '새 버전을 적용하려면 작성 중인 내용을 저장한 뒤 새로고침하세요.';
        updatePwaUi(ctx);
      };
      if (sw.controller) sw.addEventListener('controllerchange', updated);
      check.onclick = async () => {
        check.disabled = true;
        const previous = sw.controller;
        try {
          const registration = await sw.getRegistration();
          if (!registration) throw new Error();
          await registration.update();
          if (previous !== sw.controller || registration.waiting) updated();
          else ctx.pwaStatus = registration.installing ? '업데이트 중' : '앱 캐시 업데이트가 없습니다.';
        } catch {
          ctx.pwaStatus = '업데이트를 확인하지 못했습니다. 서버 연결을 확인하세요.';
        } finally {
          check.disabled = false;
          updatePwaUi(ctx);
        }
      };
      wrap.append(check);
    }
    wrap.append(status);
    headerInner.append(wrap);
    ctx.dom.pwaWrap = wrap;
    ctx.dom.installBtn = installBtn;
    ctx.dom.iosBtn = iosBtn;
    ctx.dom.pwaStatus = status;
  }

  if (!ctx.dom.iosGuide || !document.body.contains(ctx.dom.iosGuide)) {
    const guide = el('div', 'st-ios-guide');
    guide.id = 'studio-ios-guide';
    guide.hidden = true;
    const text = el('span', '', "브라우저의 공유 메뉴에서 '홈 화면에 추가'를 선택하면 앱처럼 사용할 수 있습니다.");
    const closeBtn = btn('닫기', '');
    closeBtn.addEventListener('click', () => {
      ctx.iosGuideOpen = false;
      updatePwaUi(ctx);
    });
    guide.append(text, closeBtn);
    headerInner.append(guide);
    ctx.dom.iosGuide = guide;
  }

  if (!ctx.pwaBound && typeof window !== 'undefined') {
    ctx.pwaBound = true;
    if (isStandalone()) {
      ctx.pwaInstalled = true;
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      ctx.deferredPrompt = e;
      ctx.pwaInstalled = false;
      ctx.pwaStatus = '';
      updatePwaUi(ctx);
    });
    window.addEventListener('appinstalled', () => {
      ctx.deferredPrompt = null;
      ctx.pwaInstalled = true;
      ctx.pwaStatus = '앱이 설치되었습니다.';
      updatePwaUi(ctx);
    });
  }

  updatePwaUi(ctx);
}

function updatePwaUi(ctx) {
  const standalone = ctx.pwaInstalled || isStandalone();
  const canPrompt = Boolean(ctx.deferredPrompt) && !standalone;
  const showIos = !standalone && !canPrompt && isIosBrowser();

  if (ctx.dom.pwaWrap) {
    ctx.dom.pwaWrap.dataset.pwaInstalled = standalone ? 'true' : 'false';
  }
  if (ctx.dom.installBtn) {
    ctx.dom.installBtn.hidden = !canPrompt;
  }
  if (ctx.dom.iosBtn) {
    ctx.dom.iosBtn.hidden = !showIos;
    ctx.dom.iosBtn.setAttribute('aria-expanded', String(showIos && ctx.iosGuideOpen));
  }
  if (ctx.dom.iosGuide) {
    ctx.dom.iosGuide.hidden = !(showIos && ctx.iosGuideOpen);
  }
  if (ctx.dom.pwaStatus) {
    ctx.dom.pwaStatus.textContent = ctx.pwaStatus || (standalone ? '앱 모드' : '');
  }
}

function ensureContainers(ctx) {
  const room = document.getElementById('room');
  if (!room) return false;

  if (!ctx.dom.collab || !room.contains(ctx.dom.collab)) {
    const collab = document.getElementById('studio-collab') || el('section', 'st-collab');
    collab.id = 'studio-collab';
    collab.setAttribute('aria-label', '에이전트 협업 및 실시간 로그');
    const monitor = document.getElementById('monitor');
    if (monitor?.parentNode === room) {
      room.insertBefore(collab, monitor.nextSibling);
    } else {
      room.prepend(collab);
    }
    ctx.dom.collab = collab;
  }

  const jobsEl = document.getElementById('jobs');
  const jobsSection = jobsEl?.parentNode;
  if (jobsSection) {
    if (!ctx.dom.toolbar || !jobsSection.contains(ctx.dom.toolbar)) {
      const toolbar = el('div', 'st-toolbar');
      toolbar.id = 'studio-toolbar';
      jobsSection.insertBefore(toolbar, jobsEl);
      ctx.dom.toolbar = toolbar;
    }
    if (!ctx.dom.chat || !jobsSection.contains(ctx.dom.chat)) {
      const chat = el('section', 'st-chat');
      chat.id = 'studio-chat';
      chat.setAttribute('aria-label', '대화 타임라인');
      jobsSection.insertBefore(chat, jobsEl);
      ctx.dom.chat = chat;
    }
  }

  if (!ctx.dom.mobileNav || !room.contains(ctx.dom.mobileNav)) {
    const nav = el('nav', 'st-mobile-nav');
    nav.id = 'studio-mobile-nav';
    nav.setAttribute('aria-label', '모바일 빠른 이동');
    const items = [
      { id: 'chat', label: '대화', target: () => ctx.dom.chat || document.getElementById('jobs') },
      { id: 'collab', label: '협업·로그', target: () => ctx.dom.collab },
      {
        id: 'compose',
        label: '새 작업',
        target: () => document.getElementById('compose'),
        onClick: () => {
          const ta = document.querySelector('#compose textarea');
          ta?.focus?.();
        },
      },
      { id: 'monitor', label: '현황', target: () => document.getElementById('monitor') },
    ];
    for (const item of items) {
      const b = btn(item.label, '');
      b.dataset.nav = item.id;
      if (item.id === 'chat') b.setAttribute('aria-current', 'true');
      b.addEventListener('click', () => {
        for (const sibling of nav.querySelectorAll('button')) {
          sibling.setAttribute('aria-current', sibling === b ? 'true' : 'false');
        }
        if (item.id === 'chat') setView(ctx, 'chat');
        const target = item.target();
        target?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        item.onClick?.();
      });
      nav.append(b);
    }
    room.append(nav);
    ctx.dom.mobileNav = nav;
  }

  return true;
}

function setView(ctx, nextView) {
  ctx.view = nextView === 'list' ? 'list' : 'chat';
  safeStorageSet(VIEW_STORAGE_KEY, ctx.view);
  applyView(ctx);
  if (ctx.lastState) renderToolbar(ctx, ctx.lastState);
}

function applyView(ctx) {
  const room = document.getElementById('room');
  if (room) room.dataset.studioView = ctx.view;
  if (ctx.dom.chat) ctx.dom.chat.hidden = ctx.view !== 'chat';
}

function delegateJobAction(visibleIndex, labelText) {
  const articles = document.querySelectorAll('#jobs > article');
  const card = articles[visibleIndex];
  if (!card) return false;
  const target = Array.from(card.querySelectorAll('button')).find(
    // A result ready to check offers the same action under a plainer name.
    (b) => b.textContent.trim() === labelText || (labelText === '이어서 작업' && b.dataset.result === 'redo')
  );
  if (!target || target.disabled) return false;
  target.click();
  return true;
}

function renderCollabPanel(ctx, state, allJobs) {
  const container = ctx.dom.collab;
  if (!container) return;
  container.replaceChildren();

  const head = el('div', 'st-collab-head');
  const titleWrap = el('div', 'st-collab-title');
  titleWrap.append(el('h2', '', '에이전트 협업 · 실시간 로그'));

  if (!allJobs.length) {
    head.append(titleWrap);
    container.append(head);
    container.append(el('p', 'st-collab-prompt', '실행 중이거나 완료된 작업이 생기면 의존성 그래프와 단계별 실행 로그가 표시됩니다.'));
    return;
  }

  const keyed = allJobs.map((job, idx) => ({ job, key: jobKey(job, idx) }));
  const activeEntry = keyed.find((item) => item.job.status === '실행 중');
  let selectedEntry = keyed.find((item) => item.key === ctx.selectedJobKey);
  if (!selectedEntry) {
    selectedEntry = activeEntry || keyed[0];
    ctx.selectedJobKey = selectedEntry.key;
    ctx.selectedStageId = 'all';
  }

  const job = selectedEntry.job;
  const isRunning = job.status === '실행 중';
  if (isRunning) {
    const liveBadge = el('span', 'st-pill is-running');
    liveBadge.append(el('span', 'st-live-dot'), document.createTextNode(' 실시간 수신 중'));
    titleWrap.append(liveBadge);
  } else {
    const shown = statusLabel(job);
    titleWrap.append(el('span', `st-pill ${statusClass(shown)}`, shown || '상태 미확인'));
  }

  head.append(titleWrap);

  if (keyed.length > 1) {
    const select = el('select', 'st-collab-job-select');
    select.setAttribute('aria-label', '협업 그래프 대상 작업 선택');
    for (const item of keyed) {
      const promptText = String(item.job.prompt || '작업').replace(/\s+/g, ' ').trim();
      const short = promptText.length > 26 ? `${promptText.slice(0, 25)}…` : promptText;
      const opt = document.createElement('option');
      opt.value = item.key;
      opt.textContent = `[${tr(statusLabel(item.job) || '작업')}] ${short}`;
      if (item.key === selectedEntry.key) opt.selected = true;
      select.append(opt);
    }
    select.addEventListener('change', () => {
      ctx.selectedJobKey = select.value;
      ctx.selectedStageId = 'all';
      renderCollabPanel(ctx, state, allJobs);
    });
    head.append(select);
  }

  container.append(head);

  const summary = el('div', 'st-collab-summary');
  summary.append(
    el('span', '', `세션: ${job.session || '기본'}`),
    el('span', '', `방식: ${modeLabel({...job, mode: job.mode || 'Auto'})}`)
  );
  if (job.started) {
    const elapsed = formatDuration((job.finished || Date.now()) - job.started);
    if (elapsed) summary.append(el('span', '', `${tr('소요')}: ${elapsed}`));
  }
  container.append(summary);
  container.append(el('p', 'st-collab-prompt', job.prompt || ''));

  const qCard = renderQualityCard(job.quality);
  if (qCard) container.append(qCard);

  const model = buildStageModel(job);
  const validStageIds = new Set(['all', ...model.nodes.map((n) => n.id)]);
  if (!validStageIds.has(ctx.selectedStageId)) {
    ctx.selectedStageId = 'all';
  }

  const dagWrap = el('div', 'st-dag-wrap');
  dagWrap.id = 'studio-dag';
  if (model.isDag) dagWrap.append(renderDagSvg(model));
  else dagWrap.classList.add('st-sequence');

  const wavesEl = el('div', 'st-dag-waves');
  for (const wave of model.waves) {
    const col = el('div', 'st-dag-wave');
    col.append(el('div', 'st-dag-wave-label', wave.label));
    for (const node of wave.nodes) {
      const nodeCls = [
        'st-dag-node',
        node.status === '실행 중' ? 'is-running' : node.status === '완료' ? 'is-done' : statusClass(node.status) === 'is-danger' ? 'is-failed' : '',
        ctx.selectedStageId === node.id ? 'is-selected' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const nodeBtn = btn('', nodeCls, {
        'data-stage-id': node.id,
        'aria-pressed': String(ctx.selectedStageId === node.id),
      });
      const top = el('div', 'st-dag-node-top');
      top.append(
        el('span', 'st-dag-node-title', node.index >= 0 && model.isDag ? `#${node.index + 1} ${node.title}` : node.title),
        el('span', `st-pill ${statusClass(node.status)}`, node.status)
      );
      nodeBtn.append(top);
      nodeBtn.append(el('span', 'st-dag-node-meta', [model.isDag && node.agent, node.meta].filter(Boolean).join(' · ')));

      const failure = node.steps.findLast(s => s.status === '실패' && s.text);
      if (failure && node.status === '실패') {
        nodeBtn.append(el('span', 'st-failure', failure.text.split('\n')[0].slice(0, 120)));
      }
      if (model.isDag && node.index >= 0) {
        const deps = el('div', 'st-dag-deps');
        if (node.dependsOn.length) {
          for (const d of node.dependsOn) {
            deps.append(el('span', 'st-dep-chip', `← #${d + 1}`));
          }
        } else {
          deps.append(el('span', 'st-dep-chip', '독립 실행'));
        }
        nodeBtn.append(deps);
      }

      nodeBtn.addEventListener('click', () => {
        ctx.selectedStageId = ctx.selectedStageId === node.id ? 'all' : node.id;
        renderCollabPanel(ctx, state, allJobs);
      });
      col.append(nodeBtn);
    }
    wavesEl.append(col);
  }
  dagWrap.append(wavesEl);
  container.append(dagWrap);

  const logsBox = el('div', 'st-logs');
  logsBox.id = 'studio-logs';
  const tabs = el('div', 'st-log-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', '단계별 실행 로그');

  const allEventsCount = model.nodes.reduce(
    (sum, n) => sum + n.steps.reduce((acc, s) => acc + (Array.isArray(s?.events) ? s.events.length : 0), 0),
    0
  );

  const tabSpecs = [
    { id: 'all', label: `전체 로그 (${allEventsCount})`, live: isRunning },
    ...model.nodes.map((n) => {
      const count = n.steps.reduce((acc, s) => acc + (Array.isArray(s?.events) ? s.events.length : 0), 0);
      return {
        id: n.id,
        label: `${n.title} (${count})`,
        live: n.status === '실행 중',
      };
    }),
  ];

  for (const spec of model.isDag ? tabSpecs : tabSpecs.slice(0, 1)) {
    const tabBtn = btn('', 'st-log-tab', {
      role: 'tab',
      'aria-selected': String(ctx.selectedStageId === spec.id),
      'data-stage-tab': spec.id,
    });
    if (spec.live) tabBtn.append(el('span', 'st-live-dot'));
    tabBtn.append(document.createTextNode(spec.label));
    tabBtn.addEventListener('click', () => {
      ctx.selectedStageId = spec.id;
      renderCollabPanel(ctx, state, allJobs);
    });
    tabs.append(tabBtn);
  }
  if (!model.isDag) {
    tabs.removeAttribute('role');
    const reset = tabs.firstChild;
    reset.removeAttribute('role');
    reset.removeAttribute('aria-selected');
    reset.disabled = ctx.selectedStageId === 'all';
    const active = model.nodes.find(n => n.id === ctx.selectedStageId);
    tabs.append(el('span', 'st-filter-note', active ? active.title + '만 표시 중' : '단계를 선택하면 해당 로그만 표시됩니다'));
  }
  logsBox.append(tabs);

  const targetNodes = ctx.selectedStageId === 'all' ? model.nodes : model.nodes.filter((n) => n.id === ctx.selectedStageId);
  const rows = [];
  for (const node of targetNodes) {
    for (const step of node.steps) {
      if (Array.isArray(step?.events) && step.events.length) {
        for (const ev of step.events) {
          rows.push({
            at: ev.at,
            stage: node.title,
            message: ev.message,
          });
        }
      } else if (step) {
        rows.push({
          at: step.finished || step.started,
          stage: node.title,
          message: `${step.name || '에이전트'} ${step.role || ''} · ${step.status || '대기'}`.trim(),
        });
      }
    }
  }
  rows.sort((a, b) => (a.at || 0) - (b.at || 0));

  const consoleEl = el('div', 'st-log-console');
  consoleEl.setAttribute('role', 'log');
  consoleEl.setAttribute('aria-live', 'polite');
  if (!rows.length) {
    consoleEl.append(el('p', 'st-log-empty', tr('아직 기록된 실행 로그가 없습니다.')));
  } else {
    for (const row of rows) {
      const line = el('div', 'st-log-row');
      line.append(
        el('span', 'st-log-time', formatTime(row.at)),
        el('span', 'st-log-stage', `[${tr(row.stage)}]`),
        el('span', 'st-log-msg', tr(row.message))
      );
      consoleEl.append(line);
    }
  }
  logsBox.append(consoleEl);

  const outputs = targetNodes.flatMap((n) => n.steps.filter((s) => s?.text).map((s) => ({ stage: n.title, step: s })));
  if (outputs.length) {
    const latestOut = outputs.at(-1);
    const details = el('details', 'st-log-output');
    details.append(el('summary', '', `${tr('최근 단계 출력')} · ${latestOut.stage}`));
    details.append(el('pre', '', latestOut.step.text));
    logsBox.append(details);
  }

  container.append(logsBox);
}

function renderToolbar(ctx, state) {
  const toolbar = ctx.dom.toolbar;
  if (!toolbar) return;
  toolbar.replaceChildren();

  const switcher = el('div', 'st-view-switch');
  switcher.setAttribute('role', 'tablist');
  switcher.setAttribute('aria-label', '작업 기록 보기 방식');

  for (const [id, label] of [
    ['chat', '대화 타임라인'],
    ['list', '상세 목록'],
  ]) {
    const tab = btn(label, 'st-view-tab', {
      role: 'tab',
      'aria-selected': String(ctx.view === id),
      'data-view': id,
    });
    tab.addEventListener('click', () => setView(ctx, id));
    switcher.append(tab);
  }
  toolbar.append(switcher);

  const filterEl = document.getElementById('filter');
  const currentFilter = filterEl?.value || '';
  const jobs = Array.isArray(state?.jobs) ? state.jobs : [];
  const sessions = [...new Set(['기본', ...jobs.map((j) => j.session || '기본')])];

  const pills = el('div', 'st-session-pills');
  pills.setAttribute('aria-label', '세션 빠른 전환');

  const allPill = btn('전체', 'st-session-pill', {
    'aria-pressed': String(currentFilter === ''),
    'data-session': '',
  });
  allPill.addEventListener('click', () => {
    if (filterEl) {
      filterEl.value = '';
      filterEl.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
    if (ctx.lastState) mountStudio(ctx.lastState);
  });
  pills.append(allPill);

  for (const session of sessions) {
    const pill = btn(session, 'st-session-pill', {
      'aria-pressed': String(currentFilter === session),
      'data-session': session,
    });
    pill.addEventListener('click', () => {
      if (filterEl) {
        if (!Array.from(filterEl.options).some((o) => o.value === session)) {
          filterEl.add(new window.Option(session, session));
        }
        filterEl.value = session;
        filterEl.dispatchEvent(new window.Event('change', { bubbles: true }));
      }
      const sessionInput = document.getElementById('session');
      if (sessionInput) sessionInput.value = session;
      if (ctx.lastState) mountStudio(ctx.lastState);
    });
    pills.append(pill);
  }

  toolbar.append(pills);
}

function enhanceDetailJobQuality(visibleJobs) {
  const articles = document.querySelectorAll('#jobs > article');
  visibleJobs.forEach((job, idx) => {
    const card = articles[idx];
    if (!card) return;
    const existing = card.querySelector('.st-quality-inline');
    if (existing) existing.remove();
    const qCard = renderQualityCard(job?.quality);
    if (!qCard) return;
    qCard.classList.add('st-quality-inline');
    const promptNode = card.querySelector('strong');
    if (promptNode?.parentNode === card) {
      card.insertBefore(qCard, promptNode.nextSibling);
    } else {
      card.append(qCard);
    }
  });
}

function renderChatTimeline(ctx, state, visibleJobs) {
  const chat = ctx.dom.chat;
  if (!chat) return;
  chat.replaceChildren();

  if (!visibleJobs.length) {
    chat.append(el('div', 'st-chat-empty', '아직 대화 기록이 없습니다. 아래 또는 왼쪽 입력창에서 새 작업을 요청해 보세요.'));
    return;
  }

  const running = (Array.isArray(state?.jobs) ? state.jobs : []).some((j) => j.status === '실행 중');
  const chronological = visibleJobs
    .map((job, visibleIndex) => ({ job, visibleIndex }))
    .reverse();

  for (const { job, visibleIndex } of chronological) {
    const thread = el('article', 'st-thread');
    thread.dataset.jobKey = jobKey(job, visibleIndex);

    if (Array.isArray(job.turns) && job.turns.length) {
      for (const prevPrompt of job.turns) {
        thread.append(el('div', 'st-bubble-prev', `이전 요청 · ${prevPrompt}`));
      }
    }

    const userMsg = el('div', 'st-msg st-msg-user');
    const userBubble = el('div', 'st-bubble');
    const userMeta = el('div', 'st-bubble-meta');
    userMeta.append(
      el('span', '', [job.remote ? '원격' : '로컬', job.session || '기본', job.mode || 'Auto'].join(' · ')),
      el('span', '', formatDateTime(job.date))
    );
    userBubble.append(userMeta, el('p', 'st-bubble-text', job.prompt || ''));
    userMsg.append(userBubble);
    thread.append(userMsg);

    const agentMsg = el('div', 'st-msg st-msg-agent');
    const agentBubble = el('div', 'st-bubble');
    const steps = Array.isArray(job.steps) ? job.steps : [];
    const agents = [...new Set(steps.map((s) => s.name).filter(Boolean))];
    const agentMeta = el('div', 'st-bubble-meta');
    const shown = statusLabel(job);
    agentMeta.append(
      el('span', '', agents.length ? agents.join(' · ') : 'Anthias 에이전트'),
      el('span', `st-pill ${statusClass(shown)}`, shown || '상태 미확인')
    );
    agentBubble.append(agentMeta);

    const usage = summarizeUsage(steps);
    if (usage || (job.started && job.finished)) {
      const metricsLine = [];
      if (job.started && job.finished) metricsLine.push(`소요 ${formatDuration(job.finished - job.started)}`);
      if (usage) {
        metricsLine.push(`${formatCount(usage.tokens)} 토큰`);
        if (usage.usd != null) metricsLine.push(formatUsd(usage.usd));
      }
      agentBubble.append(el('div', 'st-bubble-meta', metricsLine.join(' · ')));
    }

    const qCard = renderQualityCard(job.quality);
    if (qCard) agentBubble.append(qCard);

    if (job.validation) {
      const v = job.validation;
      const vText = [v.ok ? '✓ 검증 통과' : '✕ 검증 실패', v.summary].filter(Boolean).join(' · ');
      agentBubble.append(el('span', `st-pill ${v.ok ? 'is-ok' : 'is-danger'}`, vText));
    }

    const stageModel = buildStageModel(job);
    if (stageModel.nodes.length) {
      const chips = el('div', 'st-stage-chips');
      for (const node of stageModel.nodes) {
        const chip = btn(`${node.title} · ${node.status}`, 'st-stage-chip');
        chip.addEventListener('click', () => {
          ctx.selectedJobKey = jobKey(job, visibleIndex);
          ctx.selectedStageId = node.id;
          renderCollabPanel(ctx, state, Array.isArray(state?.jobs) ? state.jobs : []);
          ctx.dom.collab?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        });
        chips.append(chip);
      }
      agentBubble.append(chips);
    }

    const latestWithText = [...steps].reverse().find((s) => s?.text && s.role !== 'user');
    if (latestWithText?.text) {
      agentBubble.append(el('pre', 'st-bubble-response', latestWithText.text));
    } else if (job.status === '실행 중') {
      const liveStep = [...steps].reverse().find((s) => s.status === '실행 중');
      const lastEv = liveStep?.events?.at(-1)?.message;
      agentBubble.append(el('p', 'st-bubble-note', lastEv ? `실행 중 · ${lastEv}` : '에이전트가 작업을 진행하고 있습니다.'));
    }

    if (job.note) {
      agentBubble.append(el('p', 'st-bubble-note', job.note));
    }
    if (job.applied) {
      agentBubble.append(el('p', 'st-bubble-note', '✓ 원본에 반영됨'));
    }

    const actions = el('div', 'st-bubble-actions');
    const addDelegated = (label, secondary = false, disabled = false) => {
      const b = btn(label, secondary ? 'st-btn-secondary' : '');
      b.disabled = disabled;
      b.addEventListener('click', () => {
        delegateJobAction(visibleIndex, label);
      });
      actions.append(b);
    };

    if (job.status === '승인 대기' && !state?.remote) {
      addDelegated('승인 및 실행', false, running);
      addDelegated('거절', true);
    }
    if (job.status === '대기열' && !state?.remote) {
      addDelegated('대기 취소', true);
    }
    if (!state?.remote && job.baseCommit && !job.applied) {
      if (job.status === '실행 중') {
        addDelegated('중지', false);
      } else if (!running && !(job.parts && !job.merged)) {
        addDelegated('변경 비교', false);
        addDelegated('이어서 작업', true);
      }
    }

    const inspectBtn = btn('협업·로그 보기', 'st-btn-secondary');
    inspectBtn.addEventListener('click', () => {
      ctx.selectedJobKey = jobKey(job, visibleIndex);
      ctx.selectedStageId = 'all';
      renderCollabPanel(ctx, state, Array.isArray(state?.jobs) ? state.jobs : []);
      ctx.dom.collab?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
    actions.append(inspectBtn);

    const compose = document.getElementById('compose');
    if (compose && !compose.hidden) {
      const replyBtn = btn('이 세션에 요청', 'st-btn-secondary');
      replyBtn.addEventListener('click', () => {
        const sessionInput = document.getElementById('session');
        if (sessionInput) sessionInput.value = job.session || '기본';
        const textarea = compose.querySelector('textarea');
        textarea?.focus?.();
      });
      actions.append(replyBtn);
    }

    agentBubble.append(actions);
    agentMsg.append(agentBubble);
    thread.append(agentMsg);
    chat.append(thread);
  }
}

export function mountStudio(state = {}) {
  const ctx = getContext();
  ctx.lastState = state;
  ensurePwaUi(ctx);

  if (!ensureContainers(ctx)) return;
  applyView(ctx);

  const allJobs = Array.isArray(state?.jobs) ? state.jobs : [];
  const filterValue = document.getElementById('filter')?.value || '';
  const visibleJobs = allJobs.filter((j) => !filterValue || filterValue === (j.session || '기본'));

  renderCollabPanel(ctx, state, allJobs);
  renderToolbar(ctx, state);
  renderChatTimeline(ctx, state, visibleJobs);
  enhanceDetailJobQuality(visibleJobs);
}

export function mountGraph(state, selected){
  const ctx=getContext()
  ensurePwaUi(ctx)
  ctx.dom.collab=document.getElementById('studio-collab')
  const rows=selected?[selected]:state.jobs
  if(selected && ctx.selectedJobKey!==jobKey(selected,0)){
    ctx.selectedJobKey=jobKey(selected,0)
    ctx.selectedStageId='all'
  }
  renderCollabPanel(ctx,state,rows)
}
