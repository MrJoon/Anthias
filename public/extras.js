const THEME_STORAGE_KEY = 'anthias:theme';
const DRAFT_STORAGE_KEY = 'anthias:tab-drafts:v1';
const DEFAULT_MAX_CHARS = 4000;
const MAX_FILE_BYTES = 512 * 1024;
const SVG_NS = 'http://www.w3.org/2000/svg';

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonl', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'css', 'scss', 'less', 'html', 'htm', 'xml', 'svg', 'yaml', 'yml', 'toml', 'ini',
  'cfg', 'conf', 'env', 'sh', 'bash', 'zsh', 'fish', 'py', 'rb', 'go', 'rs', 'java',
  'kt', 'kts', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'sql', 'csv', 'tsv', 'log',
  'diff', 'patch', 'dockerfile', 'makefile', 'gitignore', 'editorconfig', 'graphql'
]);

const TEXT_MIME_EXACT = new Set([
  'application/json',
  'application/ld+json',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
  'application/ecmascript',
  'application/typescript',
  'application/x-sh',
  'application/x-yaml',
  'application/yaml',
  'application/toml',
  'application/sql',
  'application/graphql',
  'image/svg+xml'
]);

const TASK_TEMPLATES = [
  {
    id: 'bugfix',
    label: '버그 수정',
    body: [
      '[목표] 버그 원인 파악 및 수정',
      '- 증상: ',
      '- 재현 방법: ',
      '- 기대 동작: ',
      '- 관련 파일/영역: ',
      '- 검증 방법: 수정 후 기존 및 신규 테스트 통과 확인'
    ].join('\n')
  },
  {
    id: 'feature',
    label: '기능 구현',
    body: [
      '[목표] 새 기능 구현',
      '- 요구사항: ',
      '- 사용자 흐름: ',
      '- 제약 조건: ',
      '- 완료 기준: 핵심 동작과 예외 케이스 검증 포함'
    ].join('\n')
  },
  {
    id: 'review',
    label: '코드 리뷰 · 리팩터링',
    body: [
      '[목표] 코드 품질 개선 및 리팩터링',
      '- 대상 범위: ',
      '- 중점 사항: 가독성, 중복 제거, 예외 처리, 성능',
      '- 유지할 동작: 외부 인터페이스 및 기존 기능 변경 없음'
    ].join('\n')
  },
  {
    id: 'tests',
    label: '테스트 작성 · 보강',
    body: [
      '[목표] 자동화 테스트 추가',
      '- 대상 모듈/기능: ',
      '- 주요 케이스: 정상 흐름, 경계값, 오류 처리',
      '- 확인 사항: 테스트 실행 결과와 누락된 시나리오 정리'
    ].join('\n')
  },
  {
    id: 'perf',
    label: '성능 · 장애 분석',
    body: [
      '[목표] 원인 분석 및 개선안 도출',
      '- 현재 현상/지표: ',
      '- 발생 조건: ',
      '- 요청 사항: 병목 또는 오류 지점 진단 후 최소 변경으로 개선'
    ].join('\n')
  },
  {
    id: 'docs',
    label: '문서 · README 정리',
    body: [
      '[목표] 문서 최신화',
      '- 대상 문서: ',
      '- 반영할 내용: ',
      '- 기준: 현재 코드와 일치하도록 간결하고 정확하게 정리'
    ].join('\n')
  }
];

function getStorage(area) {
  try {
    return typeof window !== 'undefined' ? window[area] : null;
  } catch {
    return null;
  }
}

function safeGetStorage(area, key) {
  try {
    const storage = getStorage(area);
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetStorage(area, key, value) {
  try {
    const storage = getStorage(area);
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemoveStorage(area, key) {
  try {
    const storage = getStorage(area);
    if (storage) storage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

function ensureStylesheet() {
  if (!document.head) return;
  const existing = document.head.querySelector('link[rel="stylesheet"][href*="extras.css"]');
  if (existing) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./extras.css', import.meta.url).href;
  document.head.append(link);
}

function createThemeIcon(isDark) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  if (isDark) {
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '4');
    svg.append(circle);

    const rays = [
      ['12', '2', '12', '4'],
      ['12', '20', '12', '22'],
      ['4.93', '4.93', '6.34', '6.34'],
      ['17.66', '17.66', '19.07', '19.07'],
      ['2', '12', '4', '12'],
      ['20', '12', '22', '12'],
      ['6.34', '17.66', '4.93', '19.07'],
      ['19.07', '4.93', '17.66', '6.34']
    ];
    for (const [x1, y1, x2, y2] of rays) {
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', x1);
      line.setAttribute('y1', y1);
      line.setAttribute('x2', x2);
      line.setAttribute('y2', y2);
      svg.append(line);
    }
  } else {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z');
    svg.append(path);
  }
  return svg;
}

function mountThemeToggle() {
  const header = document.querySelector('header');
  if (!header) return;
  const host = document.getElementById('appearance') || header;
  if (host.querySelector('.x-theme-toggle')) return;

  const media = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

  const root = document.documentElement;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'x-theme-toggle';

  const iconSlot = document.createElement('span');
  iconSlot.className = 'x-theme-icon';
  iconSlot.setAttribute('aria-hidden', 'true');

  const labelSpan = document.createElement('span');
  labelSpan.className = 'x-theme-label';

  button.append(iconSlot, labelSpan);
  host.append(button);

  function getStoredMode() {
    const value = safeGetStorage('localStorage', THEME_STORAGE_KEY);
    return value === 'dark' || value === 'light' ? value : 'system';
  }

  let currentMode = getStoredMode();

  function resolveTheme(mode) {
    if (mode === 'dark' || mode === 'light') return mode;
    return media && media.matches ? 'dark' : 'light';
  }

  function applyTheme(mode) {
    const effective = resolveTheme(mode);
    const isDark = effective === 'dark';

    if (mode === 'system') {
      root.dataset.theme = effective;
      root.dataset.themeSource = 'system';
    } else {
      root.dataset.theme = mode;
      root.dataset.themeSource = 'user';
    }

    button.setAttribute('aria-pressed', String(isDark));
    button.setAttribute(
      'aria-label',
      isDark ? '라이트 모드로 전환' : '다크 모드로 전환'
    );
    button.title = mode === 'system'
      ? `시스템 테마(${isDark ? '다크' : '라이트'}) · 클릭해 전환`
      : `${isDark ? '다크' : '라이트'} 모드 · 클릭해 전환`;

    iconSlot.replaceChildren(createThemeIcon(isDark));
    labelSpan.textContent = isDark ? '라이트' : '다크';
  }

  applyTheme(currentMode);

  button.addEventListener('click', () => {
    const currentEffective = resolveTheme(currentMode);
    const next = currentEffective === 'dark' ? 'light' : 'dark';
    currentMode = next;
    safeSetStorage('localStorage', THEME_STORAGE_KEY, next);
    applyTheme(next);
  });

  if (media) {
    const onSystemChange = () => {
      if (currentMode === 'system') {
        applyTheme('system');
      }
    };
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onSystemChange);
    } else if (typeof media.addListener === 'function') {
      media.addListener(onSystemChange);
    }
  }
}

function isLikelyTextFile(file) {
  if (!file) return false;
  const type = (file.type || '').toLowerCase();
  if (type.startsWith('text/') || TEXT_MIME_EXACT.has(type)) {
    return true;
  }
  const name = file.name || '';
  const dot = name.lastIndexOf('.');
  if (dot > 0 && dot < name.length - 1) {
    const ext = name.slice(dot + 1).toLowerCase();
    if (TEXT_EXTENSIONS.has(ext)) return true;
  }
  const base = name.toLowerCase();
  if (base === 'dockerfile' || base === 'makefile' || base === 'readme' || base === 'license') {
    return true;
  }
  return type === '';
}

function readDraftStore(fallbackStore) {
  const raw = safeGetStorage('sessionStorage', DRAFT_STORAGE_KEY);
  if (!raw) return fallbackStore ? { ...fallbackStore, drafts: { ...fallbackStore.drafts } } : { drafts: {} };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.drafts && typeof parsed.drafts === 'object') {
      return parsed;
    }
  } catch {
    // ignore malformed draft state
  }
  return fallbackStore ? { ...fallbackStore, drafts: { ...fallbackStore.drafts } } : { drafts: {} };
}

function writeDraftStore(store, fallbackStore) {
  if (fallbackStore) {
    fallbackStore.drafts = { ...(store.drafts || {}) };
    fallbackStore.lastSession = store.lastSession;
  }
  const keys = Object.keys(store.drafts || {});
  if (keys.length === 0) {
    safeRemoveStorage('sessionStorage', DRAFT_STORAGE_KEY);
    return;
  }
  safeSetStorage('sessionStorage', DRAFT_STORAGE_KEY, JSON.stringify(store));
}

function formatNumber(n) {
  return n.toLocaleString('ko-KR');
}

function mountComposeTools() {
  const compose = document.getElementById('compose');
  if (!compose) return;
  const textarea = compose.querySelector('textarea');
  if (!textarea) return;
  if (compose.previousElementSibling?.classList.contains('x-compose-tools')) return;

  const sessionInput = compose.querySelector('#session');
  const maxChars = Number(textarea.getAttribute('maxlength')) || DEFAULT_MAX_CHARS;

  const tools = document.createElement('section');
  tools.className = 'x-compose-tools';
  tools.setAttribute('aria-label', '작업 작성 보조 도구');
  tools.hidden = compose.hidden;

  const topRow = document.createElement('div');
  topRow.className = 'x-tools-row';

  const templateWrap = document.createElement('label');
  templateWrap.className = 'x-template-wrap';
  const templateLabel = document.createElement('span');
  templateLabel.className = 'x-sr-only';
  templateLabel.textContent = '작업 템플릿 선택';

  const templateSelect = document.createElement('select');
  templateSelect.className = 'x-template-select';
  templateSelect.setAttribute('aria-label', '작업 템플릿');

  const defaultOpt = document.createElement('option');
  defaultOpt.value = '';
  defaultOpt.textContent = '템플릿 삽입…';
  templateSelect.append(defaultOpt);

  for (const tpl of TASK_TEMPLATES) {
    const opt = document.createElement('option');
    opt.value = tpl.id;
    opt.textContent = tpl.label;
    templateSelect.append(opt);
  }
  templateWrap.append(templateLabel, templateSelect);

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'x-tools-actions';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.className = 'x-sr-only';
  fileInput.setAttribute('aria-label', '텍스트 파일 첨부');
  fileInput.accept = Array.from(TEXT_EXTENSIONS, (ext) => `.${ext}`).concat(['text/*']).join(',');

  const attachBtn = document.createElement('button');
  attachBtn.type = 'button';
  attachBtn.className = 'x-tool-btn';
  attachBtn.textContent = '파일 첨부';
  attachBtn.title = '텍스트 파일을 읽어 요청란에 추가합니다 (자동 전송 안 함)';

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'x-tool-btn x-tool-btn-ghost';
  clearBtn.textContent = '초안 비우기';
  clearBtn.hidden = true;

  actionsWrap.append(fileInput, attachBtn, clearBtn);
  topRow.append(templateWrap, actionsWrap);

  const metaRow = document.createElement('div');
  metaRow.className = 'x-meta-row';

  const draftBadge = document.createElement('span');
  draftBadge.className = 'x-draft-badge';
  draftBadge.textContent = '탭 초안 자동 저장 · 파일 드래그 앤 드롭 지원';

  const counterWrap = document.createElement('div');
  counterWrap.className = 'x-counter-wrap';

  const counterText = document.createElement('span');
  counterText.className = 'x-char-count';
  counterText.setAttribute('aria-live', 'off');

  const meter = document.createElement('progress');
  meter.className = 'x-meter';
  meter.max = maxChars;
  meter.value = 0;
  meter.setAttribute('aria-label', '입력 글자 수 비율');

  counterWrap.append(counterText, meter);
  metaRow.append(draftBadge, counterWrap);

  const chipList = document.createElement('ul');
  chipList.className = 'x-chip-list';
  chipList.setAttribute('aria-label', '삽입된 텍스트 파일');
  chipList.hidden = true;

  const statusLine = document.createElement('p');
  statusLine.className = 'x-status';
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('aria-live', 'polite');
  statusLine.hidden = true;

  tools.append(topRow, metaRow, chipList, statusLine);
  compose.before(tools);

  const attachedBlocks = [];
  const memoryDraftStore = { drafts: {} };
  let draftTimer = null;
  let currentSessionKey = getSessionKey();

  function getSessionKey() {
    const raw = sessionInput ? sessionInput.value.trim() : '';
    return raw || '기본';
  }

  function showStatus(message, tone = 'info') {
    statusLine.textContent = message;
    statusLine.dataset.tone = tone;
    statusLine.hidden = !message;
  }

  function dispatchInput() {
    const EventCtor = (typeof window !== 'undefined' && window.Event) || Event;
    textarea.dispatchEvent(new EventCtor('input', { bubbles: true }));
  }

  function updateCounter() {
    const len = textarea.value.length;
    const remaining = Math.max(0, maxChars - len);
    const ratio = len / maxChars;

    counterText.textContent = `${formatNumber(len)} / ${formatNumber(maxChars)}자`;
    counterText.title = `남은 글자 수: ${formatNumber(remaining)}자`;
    meter.value = Math.min(len, maxChars);

    let state = 'ok';
    if (len >= maxChars) {
      state = 'limit';
    } else if (ratio >= 0.85) {
      state = 'warn';
    }
    counterWrap.dataset.state = state;
    clearBtn.hidden = len === 0;
  }

  function renderChips() {
    const currentText = textarea.value;
    for (let i = attachedBlocks.length - 1; i >= 0; i -= 1) {
      if (!currentText.includes(attachedBlocks[i].block)) {
        attachedBlocks.splice(i, 1);
      }
    }

    if (attachedBlocks.length === 0) {
      chipList.replaceChildren();
      chipList.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of attachedBlocks) {
      const li = document.createElement('li');
      li.className = 'x-chip';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'x-chip-name';
      nameSpan.textContent = `${item.name} (${formatNumber(item.chars)}자)`;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'x-chip-remove';
      removeBtn.setAttribute('aria-label', `${item.name} 첨부 제거`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        const value = textarea.value;
        const idx = value.indexOf(item.block);
        if (idx !== -1) {
          const before = value.slice(0, idx).replace(/\n+$/, '');
          const after = value.slice(idx + item.block.length).replace(/^\n+/, '');
          textarea.value = before && after ? `${before}\n\n${after}` : (before || after);
          dispatchInput();
          showStatus(`"${item.name}" 내용을 제거했습니다.`, 'info');
        }
        renderChips();
      });

      li.append(nameSpan, removeBtn);
      fragment.append(li);
    }

    chipList.replaceChildren(fragment);
    chipList.hidden = false;
  }

  function saveDraftNow(sessionKey = currentSessionKey) {
    const store = readDraftStore(memoryDraftStore);
    const text = textarea.value;
    if (text.length > 0) {
      store.drafts[sessionKey] = text;
      store.lastSession = sessionKey;
      draftBadge.textContent = `탭 초안 저장됨 (${sessionKey})`;
    } else {
      delete store.drafts[sessionKey];
      draftBadge.textContent = '탭 초안 자동 저장 · 파일 드래그 앤 드롭 지원';
    }
    writeDraftStore(store, memoryDraftStore);
  }

  function scheduleDraftSave() {
    if (draftTimer !== null) {
      window.clearTimeout(draftTimer);
    }
    draftTimer = window.setTimeout(() => {
      draftTimer = null;
      saveDraftNow();
    }, 150);
  }

  function restoreDraftFor(sessionKey, announce) {
    const store = readDraftStore(memoryDraftStore);
    const saved = store.drafts[sessionKey];
    if (typeof saved === 'string' && saved.length > 0) {
      textarea.value = saved.slice(0, maxChars);
      dispatchInput();
      draftBadge.textContent = `탭 초안 복원됨 (${sessionKey})`;
      if (announce) {
        showStatus(`"${sessionKey}" 세션의 저장된 초안을 불러왔습니다.`, 'info');
      }
      return true;
    }
    return false;
  }

  function appendTextWithinLimit(textToAppend) {
    const current = textarea.value;
    const prefix = current.length > 0 ? (current.endsWith('\n') ? '\n' : '\n\n') : '';
    const candidate = `${prefix}${textToAppend}`;
    const available = maxChars - current.length;
    if (candidate.length > available) {
      return { ok: false, needed: candidate.length, available };
    }
    textarea.value = `${current}${candidate}`;
    return { ok: true, block: textToAppend };
  }

  async function attachFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const addedNames = [];
    const errors = [];

    for (const file of files) {
      if (!isLikelyTextFile(file)) {
        errors.push(`"${file.name}"은(는) 텍스트 파일이 아닙니다.`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        errors.push(`"${file.name}" 파일이 너무 큽니다.`);
        continue;
      }

      let rawText;
      try {
        if (typeof file.text === 'function') {
          rawText = await file.text();
        } else if (typeof window.FileReader === 'function') {
          rawText = await new Promise((resolve, reject) => {
            const reader = new window.FileReader();
            reader.onload = () => resolve(String(reader.result ?? ''));
            reader.onerror = () => reject(reader.error || new Error('read failed'));
            reader.readAsText(file);
          });
        } else {
          throw new Error('unsupported');
        }
      } catch {
        errors.push(`"${file.name}" 파일을 읽지 못했습니다.`);
        continue;
      }

      if (rawText.includes('\u0000')) {
        errors.push(`"${file.name}"은(는) 바이너리 파일로 보여 제외했습니다.`);
        continue;
      }

      const normalized = rawText.replace(/\r\n?/g, '\n').trimEnd();
      const block = `--- 파일: ${file.name} ---\n${normalized}\n--- 파일 끝 ---`;
      const result = appendTextWithinLimit(block);
      if (!result.ok) {
        errors.push(
          `"${file.name}" 추가 시 ${formatNumber(maxChars)}자 한도를 초과합니다 (필요 ${formatNumber(result.needed)}자 / 남음 ${formatNumber(result.available)}자).`
        );
        continue;
      }

      attachedBlocks.push({
        name: file.name,
        chars: block.length,
        block
      });
      addedNames.push(file.name);
    }

    if (addedNames.length > 0) {
      dispatchInput();
      textarea.focus();
    }
    renderChips();

    if (addedNames.length > 0 && errors.length === 0) {
      showStatus(
        `${addedNames.length}개 파일(${addedNames.join(', ')})을 입력란에 추가했습니다. 내용을 확인한 뒤 직접 전송하세요.`,
        'success'
      );
    } else if (addedNames.length > 0 && errors.length > 0) {
      showStatus(
        `${addedNames.join(', ')} 추가됨 · 제외: ${errors[0]}`,
        'warn'
      );
    } else if (errors.length > 0) {
      showStatus(errors[0], 'error');
    }
  }

  attachBtn.addEventListener('click', () => {
    fileInput.click();
  });

  fileInput.addEventListener('change', () => {
    const selected = fileInput.files;
    if (selected && selected.length > 0) {
      void attachFiles(selected);
    }
    fileInput.value = '';
  });

  templateSelect.addEventListener('change', () => {
    const selectedId = templateSelect.value;
    if (!selectedId) return;
    const tpl = TASK_TEMPLATES.find((item) => item.id === selectedId);
    templateSelect.value = '';
    if (!tpl) return;

    const result = appendTextWithinLimit(tpl.body);
    if (!result.ok) {
      showStatus(
        `"${tpl.label}" 템플릿을 넣을 공간이 부족합니다 (남음 ${formatNumber(result.available)}자).`,
        'error'
      );
      return;
    }

    dispatchInput();
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    showStatus(`"${tpl.label}" 템플릿을 입력란에 추가했습니다.`, 'info');
  });

  clearBtn.addEventListener('click', () => {
    textarea.value = '';
    attachedBlocks.length = 0;
    dispatchInput();
    saveDraftNow();
    renderChips();
    textarea.focus();
    showStatus('입력란과 현재 세션 초안을 비웠습니다.', 'info');
  });

  textarea.addEventListener('input', () => {
    updateCounter();
    renderChips();
    scheduleDraftSave();
  });

  if (sessionInput) {
    sessionInput.addEventListener('change', () => {
      saveDraftNow(currentSessionKey);
      currentSessionKey = getSessionKey();
      textarea.value = '';
      restoreDraftFor(currentSessionKey, true);
      updateCounter();
      renderChips();
    });
  }

  compose.addEventListener('anthias:submitted', () => {
    if (draftTimer !== null) {
      window.clearTimeout(draftTimer);
      draftTimer = null;
    }
    const store = readDraftStore(memoryDraftStore);
    delete store.drafts[currentSessionKey];
    writeDraftStore(store, memoryDraftStore);
    attachedBlocks.length = 0;
    window.setTimeout(() => {
      updateCounter();
      renderChips();
      if (textarea.value.length === 0) {
        draftBadge.textContent = '탭 초안 자동 저장 · 파일 드래그 앤 드롭 지원';
        showStatus('', 'info');
      }
    }, 0);
  });

  compose.addEventListener('reset', () => {
    attachedBlocks.length = 0;
    const store = readDraftStore(memoryDraftStore);
    delete store.drafts[currentSessionKey];
    writeDraftStore(store, memoryDraftStore);
    window.setTimeout(() => {
      updateCounter();
      renderChips();
      draftBadge.textContent = '탭 초안 자동 저장 · 파일 드래그 앤 드롭 지원';
    }, 0);
  });

  window.addEventListener('pagehide', () => {
    saveDraftNow();
  });

  function wireDropTarget(target) {
    let dragDepth = 0;

    function hasFiles(event) {
      const types = event.dataTransfer?.types;
      return Boolean(types && Array.from(types).includes('Files'));
    }

    target.addEventListener('dragenter', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth += 1;
      tools.classList.add('x-drop-active');
      textarea.classList.add('x-drop-active');
    });

    target.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
      }
    });

    target.addEventListener('dragleave', (event) => {
      if (!hasFiles(event)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        tools.classList.remove('x-drop-active');
        textarea.classList.remove('x-drop-active');
      }
    });

    target.addEventListener('drop', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth = 0;
      tools.classList.remove('x-drop-active');
      textarea.classList.remove('x-drop-active');
      const dropped = event.dataTransfer?.files;
      if (dropped && dropped.length > 0) {
        void attachFiles(dropped);
      }
    });
  }

  wireDropTarget(tools);
  wireDropTarget(textarea);

  const Observer = (typeof window !== 'undefined' && window.MutationObserver) || globalThis.MutationObserver;
  if (Observer) {
    const observer = new Observer(() => {
      tools.hidden = compose.hidden;
      if (!compose.hidden) {
        updateCounter();
      }
    });
    observer.observe(compose, { attributes: true, attributeFilter: ['hidden'] });
  }

  if (textarea.value.length === 0) {
    restoreDraftFor(currentSessionKey, false);
  }
  updateCounter();
  renderChips();
}

export function mountExtras() {
  if (typeof document === 'undefined' || !document.documentElement) return;
  if (document.documentElement.dataset.anthiasExtras === 'mounted') return;
  document.documentElement.dataset.anthiasExtras = 'mounted';

  ensureStylesheet();
  mountThemeToggle();
  mountComposeTools();
}
