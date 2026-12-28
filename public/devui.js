import {authorized} from './auth.js'
import {english,label as tr} from './language.js'
let currentState = null;
let lastProjectId = null;
let projectEpoch = 0;
let fileHash = '';
let filePath = '';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k in node && typeof v === 'boolean') node[k] = v;
    else node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child !== undefined && child !== null) {
      node.append(typeof child === 'string' ? document.createTextNode(child) : child);
    }
  }
  return node;
}

function safeUrl(raw, loopbackOnly = false) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const u = new URL(raw);
    if (u.username || u.password) return null;
    if (loopbackOnly) {
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (!LOOPBACK_HOSTS.has(u.hostname.toLowerCase())) return null;
      return u.toString();
    }
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function confirmAction(message) {
  return typeof globalThis.confirm === 'function' ? Boolean(globalThis.confirm(tr(message))) : false;
}

async function postDev(body) {
  if (!currentState || !currentState.projectId) {
    throw new Error('선택된 프로젝트가 없습니다.');
  }
  const res = await authorized('/dev', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: currentState.projectId, ...body }),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || (data && typeof data.error === 'string')) {
    throw new Error((data && data.error) || `${tr('요청에 실패했습니다.')} (${res.status})`);
  }
  return data || {};
}

function ensureStylesheet() {
  if (!document.head || document.head.querySelector('link[href="/devui.css"]')) return;
  document.head.append(el('link', { rel: 'stylesheet', href: '/devui.css' }));
}

function createPanel() {
  const statusEl = el('p', { className: 'dev-status', role: 'status', 'aria-live': 'polite' });
  const errorEl = el('p', { className: 'dev-error', role: 'alert', hidden: true });

  const pathInput = el('input', { id: 'devPath', type: 'text', placeholder: '추적 중인 파일 경로 (예: src/app.js)', 'aria-label': '파일 경로' });
  const readBtn = el('button', { id: 'devRead', type: 'button', className: 'light', text: '불러오기' });
  const textArea = el('textarea', { id: 'devText', rows: 6, placeholder: '파일을 불러오면 내용이 표시됩니다.', 'aria-label': '파일 내용' });
  const fileMeta = el('p', { id: 'devFileMeta', className: 'dev-meta', text: '불러온 파일 없음' });
  const saveBtn = el('button', { id: 'devSave', type: 'button', text: '저장', disabled: true });

  const branchNow = el('span', { id: 'devBranchNow', className: 'dev-badge', text: '브랜치 미확인' });
  const branchSelect = el('select', { id: 'devBranchList', 'aria-label': '로컬 브랜치 선택' });
  const switchBtn = el('button', { id: 'devBranchSwitch', type: 'button', className: 'light', text: '전환' });
  const branchName = el('input', { id: 'devBranchName', type: 'text', placeholder: '새 브랜치 이름', 'aria-label': '브랜치 이름' });
  const branchCheckout = el('input', { id: 'devBranchCheckout', type: 'checkbox', checked: true });
  const createBranchBtn = el('button', { id: 'devBranchCreate', type: 'button', text: '생성' });

  const commitFiles = el('input', { id: 'devCommitFiles', type: 'text', placeholder: '커밋 파일 (쉼표로 구분)', 'aria-label': '커밋할 파일 목록' });
  const commitMsg = el('input', { id: 'devCommitMsg', type: 'text', placeholder: '커밋 메시지', 'aria-label': '커밋 메시지' });
  const commitBtn = el('button', { id: 'devCommit', type: 'button', text: '커밋' });

  const remoteInput = el('input', { id: 'devRemote', type: 'text', value: 'origin', placeholder: '원격 이름', 'aria-label': '원격 저장소' });
  const upstreamCheck = el('input', { id: 'devUpstream', type: 'checkbox' });
  const pushBtn = el('button', { id: 'devPush', type: 'button', className: 'light', text: '푸시' });

  const prTitle = el('input', { id: 'devPrTitle', type: 'text', placeholder: 'PR 제목', 'aria-label': 'PR 제목' });
  const prBase = el('input', { id: 'devPrBase', type: 'text', placeholder: '대상 브랜치 (선택)', 'aria-label': 'PR 대상 브랜치' });
  const prBody = el('textarea', { id: 'devPrBody', rows: 2, placeholder: 'PR 설명 (선택)', 'aria-label': 'PR 본문' });
  const prDraft = el('input', { id: 'devPrDraft', type: 'checkbox' });
  const checkBtn = el('button', { id: 'devGitCheck', type: 'button', className: 'light', text: 'GitHub 연결 확인' });
  const prBtn = el('button', { id: 'devPr', type: 'button', text: 'PR 생성' });
  const prLink = el('p', { id: 'devPrLink', className: 'dev-meta' });

  const portInput = el('input', { id: 'devPort', type: 'number', min: 1024, max: 65535, placeholder: '포트 (선택)', 'aria-label': '미리보기 포트' });
  const startBtn = el('button', { id: 'devPreviewStart', type: 'button', text: '시작' });
  const stopBtn = el('button', { id: 'devPreviewStop', type: 'button', className: 'light', text: '중지' });
  const statusBtn = el('button', { id: 'devPreviewStatus', type: 'button', className: 'light', text: '상태' });
  const previewInfo = el('p', { id: 'devPreviewInfo', className: 'dev-meta', text: '미리보기 중지됨' });
  const previewLogs = el('pre', { id: 'devPreviewLogs', className: 'dev-logs', 'aria-label': '미리보기 로그' });

  function showStatus(msg) {
    errorEl.hidden = true;
    errorEl.textContent = '';
    statusEl.textContent = msg;
  }

  function showError(err) {
    statusEl.textContent = '';
    errorEl.textContent = err instanceof Error ? err.message : String(err || '오류가 발생했습니다.');
    errorEl.hidden = false;
  }

  function updateBranches(branch, branches) {
    branchNow.textContent = branch ? `현재: ${branch}` : '분리된 HEAD';
    if (Array.isArray(branches)) {
      branchSelect.replaceChildren(...branches.map((b) => el('option', { value: b, text: b })));
      if (branch && branches.includes(branch)) branchSelect.value = branch;
    }
  }

  function renderPreview(res) {
    previewInfo.replaceChildren();
    if (res.running) {
      previewInfo.append(document.createTextNode(tr('실행 중') + ' '));
      const url = safeUrl(res.url, true);
      if (url) {
        if(currentState?.device)previewInfo.append(tr('프로젝트의 화면 검토에서 PC와 모바일 화면을 확인하세요.'))
        else previewInfo.append(el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: url }));
      }
    } else {
      previewInfo.textContent = '미리보기 중지됨';
    }
    previewLogs.textContent = typeof res.logs === 'string' ? res.logs : '';
  }

  async function run(btn, fn) {
    const epoch = projectEpoch;
    btn.disabled = true;
    try {
      await fn(() => epoch !== projectEpoch);
    } catch (err) {
      if (epoch === projectEpoch) showError(err);
    } finally {
      btn.disabled = btn === saveBtn ? !fileHash : false;
    }
  }

  readBtn.addEventListener('click', () => run(readBtn, async (stale) => {
    const p = pathInput.value.trim();
    if (!p) throw new Error('파일 경로를 입력하세요.');
    const res = await postDev({ action: 'read', path: p });
    if (stale()) return;
    filePath = res.path || p;
    fileHash = res.hash || '';
    textArea.value = typeof res.text === 'string' ? res.text : '';
    saveBtn.disabled = !fileHash;
    fileMeta.textContent = `${filePath} · ${res.bytes ?? 0}B · ${fileHash.slice(0, 8)}`;
    showStatus('파일을 불러왔습니다.');
  }));

  saveBtn.addEventListener('click', () => run(saveBtn, async (stale) => {
    const p = pathInput.value.trim() || filePath;
    if (!p || !fileHash) throw new Error('먼저 파일을 불러온 뒤 저장하세요.');
    if (!confirmAction(english() ? `Save the changes to ${p}?` : `${p} 파일 변경 사항을 저장하시겠습니까?`)) return;
    if (stale()) return;
    const res = await postDev({ action: 'edit', path: p, text: textArea.value, expectedHash: fileHash });
    if (stale()) return;
    filePath = res.path || p;
    fileHash = res.hash || fileHash;
    fileMeta.textContent = `${filePath} · ${res.bytes ?? 0}B · ${fileHash.slice(0, 8)}`;
    showStatus(res.changed ? '파일을 저장했습니다.' : '변경된 내용이 없습니다.');
  }));

  createBranchBtn.addEventListener('click', () => run(createBranchBtn, async (stale) => {
    const name = branchName.value.trim();
    if (!name) throw new Error('생성할 브랜치 이름을 입력하세요.');
    if (!confirmAction(english() ? `Create the branch "${name}"?` : `브랜치 "${name}"을(를) 생성하시겠습니까?`)) return;
    if (stale()) return;
    const res = await postDev({ action: 'branch.create', name, checkout: branchCheckout.checked });
    if (stale()) return;
    updateBranches(res.branch, res.branches);
    branchName.value = '';
    showStatus(english() ? `Created the branch "${res.name || name}".` : `브랜치 "${res.name || name}"을(를) 생성했습니다.`);
  }));

  switchBtn.addEventListener('click', () => run(switchBtn, async (stale) => {
    const name = branchSelect.value || branchName.value.trim();
    if (!name) throw new Error('전환할 브랜치를 선택하거나 입력하세요.');
    if (!confirmAction(english() ? `Switch to the branch "${name}"?` : `브랜치 "${name}"(으)로 전환하시겠습니까?`)) return;
    if (stale()) return;
    const res = await postDev({ action: 'branch.switch', name });
    if (stale()) return;
    updateBranches(res.branch, res.branches);
    showStatus(english() ? `Switched to the branch "${res.branch || name}".` : `브랜치 "${res.branch || name}"(으)로 전환했습니다.`);
  }));

  commitBtn.addEventListener('click', () => run(commitBtn, async (stale) => {
    const files = commitFiles.value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    const message = commitMsg.value.trim();
    if (!files.length || !message) throw new Error('커밋할 파일 목록과 메시지를 입력하세요.');
    if (!confirmAction(english() ? `Commit ${files.length} ${files.length === 1 ? 'file' : 'files'}?` : `${files.length}개 파일로 커밋하시겠습니까?`)) return;
    if (stale()) return;
    const res = await postDev({ action: 'git.commit', files, message });
    if (stale()) return;
    commitMsg.value = '';
    showStatus(`${tr('커밋 완료')}: ${res.commit || ''} (${res.branch || ''})`);
  }));

  pushBtn.addEventListener('click', () => run(pushBtn, async (stale) => {
    const remote = remoteInput.value.trim() || 'origin';
    if (!confirmAction(english() ? `Push to the remote "${remote}"?` : `"${remote}" 원격 저장소로 푸시하시겠습니까?`)) return;
    if (stale()) return;
    const res = await postDev({ action: 'git.push', remote, setUpstream: upstreamCheck.checked });
    if (stale()) return;
    showStatus(`${tr('푸시 완료')}: ${res.remote || remote}/${res.branch || ''}`);
  }));

  checkBtn.addEventListener('click', () => run(checkBtn, async (stale) => {
    const r = await postDev({ action: 'git.check' });
    if (stale()) return;
    showStatus([r.repository, r.branch + ' → ' + (r.base || tr('기본 브랜치 없음')), 'GitHub @' + r.login, tr('커밋 작성자') + ' ' + r.author, r.permission].join(' · '));
  }));

  prBtn.addEventListener('click', () => run(prBtn, async (stale) => {
    const title = prTitle.value.trim();
    const base = prBase.value.trim();
    if (!title) throw new Error('PR 제목을 입력하세요.');
    if (!confirmAction(english() ? `Create the pull request "${title}"?` : `Pull Request "${title}"을(를) 생성하시겠습니까?`)) return;
    if (stale()) return;
    const payload = { action: 'git.pr', title, body: prBody.value, draft: prDraft.checked };
    if (base) payload.base = base;
    const res = await postDev(payload);
    if (stale()) return;
    prLink.replaceChildren();
    const url = safeUrl(res.url, false);
    if (url) {
      prLink.append(el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: url }));
    }
    showStatus('Pull Request를 생성했습니다.');
  }));

  startBtn.addEventListener('click', () => run(startBtn, async (stale) => {
    const payload = { action: 'preview.start' };
    const rawPort = portInput.value.trim();
    if (rawPort !== '') {
      const port = Number(rawPort);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error('포트 번호는 1024~65535 사이의 정수여야 합니다.');
      }
      payload.port = port;
    }
    if (!confirmAction('주의: 신뢰할 수 있는 프로젝트 코드(npm run dev)를 실행합니다. 미리보기를 시작하시겠습니까?')) return;
    if (stale()) return;
    const res = await postDev(payload);
    if (stale()) return;
    renderPreview(res);
    showStatus('미리보기 서버를 시작했습니다.');
  }));

  stopBtn.addEventListener('click', () => run(stopBtn, async (stale) => {
    const res = await postDev({ action: 'preview.stop' });
    if (stale()) return;
    renderPreview(res);
    showStatus('미리보기 서버를 중지했습니다.');
  }));

  statusBtn.addEventListener('click', () => run(statusBtn, async (stale) => {
    const res = await postDev({ action: 'preview.status' });
    if (stale()) return;
    renderPreview(res);
    showStatus(res.running ? '미리보기 서버가 실행 중입니다.' : '미리보기 서버가 중지되어 있습니다.');
  }));

  const grid = el('div', { className: 'dev-grid' },
    el('section', { className: 'dev-card', 'aria-label': '파일 편집' },
      el('h3', { text: '파일 읽기 · 편집' }),
      el('div', { className: 'dev-row' }, pathInput, readBtn),
      textArea,
      el('div', { className: 'dev-row' }, fileMeta, saveBtn)
    ),
    el('section', { className: 'dev-card', 'aria-label': '브랜치 관리' },
      el('h3', { text: '브랜치' }),
      el('div', { className: 'dev-row' }, branchNow, branchSelect, switchBtn),
      el('div', { className: 'dev-row' }, branchName, createBranchBtn),
      el('label', { className: 'dev-check' }, branchCheckout, '생성 후 바로 전환')
    ),
    el('section', { className: 'dev-card', 'aria-label': 'Git 및 PR' },
      el('h3', { text: '커밋 · 푸시 · PR' }),
      commitFiles,
      el('div', { className: 'dev-row' }, commitMsg, commitBtn),
      el('div', { className: 'dev-row' }, remoteInput, el('label', { className: 'dev-check' }, upstreamCheck, '-u'), pushBtn),
      el('div', { className: 'dev-row' }, prTitle, prBase),
      prBody,
      el('div', { className: 'dev-row' }, el('label', { className: 'dev-check' }, prDraft, '초안 PR'), checkBtn, prBtn),
      prLink
    ),
    el('section', { className: 'dev-card', 'aria-label': '로컬 미리보기' },
      el('h3', { text: '로컬 미리보기' }),
      el('p', { className: 'dev-warn-sub', text: '신뢰할 수 있는 프로젝트의 npm run dev 스크립트를 로컬에서 실행합니다.' }),
      el('div', { className: 'dev-row' }, portInput, startBtn, stopBtn, statusBtn),
      previewInfo,
      previewLogs
    )
  );

  return el('details', { id: 'devTools', className: 'panel dev-panel' },
    el('summary', { text: '로컬 개발 도구' }),
    el('p', { className: 'dev-warn', role: 'note', text: '주의: 로컬 전용 도구입니다. 신뢰할 수 있는 프로젝트 코드만 실행하고, 커밋·푸시·PR 전 변경 내용을 확인하세요.' }),
    statusEl,
    errorEl,
    grid
  );
}

export function mountDevUI(state) {
  const existing = document.getElementById('devTools');
  if (!state || state.remote) {
    currentState = state || null;
    if (existing) existing.remove();
    return null;
  }
  currentState = state;
  if (state.projectId !== lastProjectId) {
    lastProjectId = state.projectId;
    projectEpoch += 1;
    fileHash = '';
    filePath = '';
    if (existing) {
      const saveBtn = existing.querySelector('#devSave');
      const meta = existing.querySelector('#devFileMeta');
      if (saveBtn) saveBtn.disabled = true;
      if (meta) meta.textContent = '불러온 파일 없음';
      for (const id of ['#devPath', '#devText', '#devBranchName', '#devCommitFiles', '#devCommitMsg', '#devPrTitle', '#devPrBase', '#devPrBody', '#devPort']) {
        const node = existing.querySelector(id);
        if (node) node.value = '';
      }
      const statusEl = existing.querySelector('.dev-status');
      if (statusEl) statusEl.textContent = '';
      const errorEl = existing.querySelector('.dev-error');
      if (errorEl) { errorEl.textContent = ''; errorEl.hidden = true; }
      const branchNow = existing.querySelector('#devBranchNow');
      if (branchNow) branchNow.textContent = '브랜치 미확인';
      const branchList = existing.querySelector('#devBranchList');
      if (branchList) branchList.replaceChildren();
      const prLink = existing.querySelector('#devPrLink');
      if (prLink) prLink.replaceChildren();
      const previewInfo = existing.querySelector('#devPreviewInfo');
      if (previewInfo) previewInfo.textContent = '미리보기 중지됨';
      const previewLogs = existing.querySelector('#devPreviewLogs');
      if (previewLogs) previewLogs.textContent = '';
    }
  }
  ensureStylesheet();
  if (existing) return existing;
  const host = document.getElementById('room') || document.querySelector('main') || document.body;
  const panel = createPanel();
  host.append(panel);
  return panel;
}
