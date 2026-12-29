import {authorized} from './auth.js'
import {english,label as tr} from './language.js'
const MAX_COMPOSE_LENGTH = 4000;
const NOTICE_DURATION_MS = 2500;

const state = {
  projectId: Symbol("uninitialized"),
  isRemote: false,
  expanded: false,
  activeTab: "files",
  query: "",
  files: [],
  branch: "",
  branches: [],
  changes: [],
  loaded: false,
  loading: false,
  error: "",
  notice: "",
  noticeTimer: null,
  listAbort: null,
  listSeq: 0,
  fileAbort: null,
  fileSeq: 0,
  modalOpen: false,
  modalLoading: false,
  modalPath: "",
  modalText: "",
  modalError: "",
};

const dom = {
  panel: null,
  toggleBtn: null,
  toggleIcon: null,
  branchBadge: null,
  refreshBtn: null,
  body: null,
  notice: null,
  tabFilesBtn: null,
  tabGitBtn: null,
  filesSection: null,
  searchInput: null,
  clearSearchBtn: null,
  filesMeta: null,
  filesList: null,
  gitSection: null,
  currentBranchValue: null,
  branchesList: null,
  changesMeta: null,
  changesList: null,
  modal: null,
  modalTitle: null,
  modalInsertBtn: null,
  modalCloseBtn: null,
  modalBody: null,
  keydownDoc: null,
};

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (text !== undefined) {
    el.textContent = text;
  }
  return el;
}

function createButton(text, className, attrs) {
  const btn = document.createElement("button");
  btn.type = "button";
  if (className) {
    btn.className = className;
  }
  if (text !== undefined) {
    btn.textContent = text;
  }
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      btn.setAttribute(key, value);
    }
  }
  return btn;
}

function abortRequest(key) {
  const controller = state[key];
  if (controller) {
    state[key] = null;
    controller.abort();
  }
}

function clearNoticeTimer() {
  if (state.noticeTimer !== null) {
    const clearFn = typeof window !== "undefined" && window.clearTimeout ? window.clearTimeout.bind(window) : clearTimeout;
    clearFn(state.noticeTimer);
    state.noticeTimer = null;
  }
}

function showNotice(message) {
  clearNoticeTimer();
  state.notice = message;
  renderNotice();
  if (message) {
    const setFn = typeof window !== "undefined" && window.setTimeout ? window.setTimeout.bind(window) : setTimeout;
    state.noticeTimer = setFn(() => {
      state.notice = "";
      state.noticeTimer = null;
      renderNotice();
    }, NOTICE_DURATION_MS);
  }
}

function getComposeTextarea() {
  const compose = document.getElementById("compose");
  if (!compose) {
    return null;
  }
  if (compose.tagName === "TEXTAREA") {
    return compose;
  }
  return compose.querySelector("textarea");
}

const PATH_LABELS = {
  "열기": "Open",
  "경로 삽입": "Insert the path of",
  "경로 입력창에 삽입": "Insert into the message box:",
  "내용": "Contents of",
};
const pathLabel = (path, action) =>
  english() ? `${PATH_LABELS[action]} ${path}` : `${path} ${action}`;

function insertPathReference(filePath) {
  if (!filePath) {
    return false;
  }
  const textarea = getComposeTextarea();
  if (!textarea) {
    showNotice("입력창(#compose)을 찾을 수 없습니다.");
    return false;
  }

  const current = typeof textarea.value === "string" ? textarea.value : "";
  const start =
    typeof textarea.selectionStart === "number"
      ? textarea.selectionStart
      : current.length;
  const end =
    typeof textarea.selectionEnd === "number"
      ? textarea.selectionEnd
      : current.length;

  const before = current.slice(0, start);
  const after = current.slice(end);
  const remaining = MAX_COMPOSE_LENGTH - (before.length + after.length);

  if (remaining <= 0) {
    showNotice("입력창 최대 길이(4000자)에 도달했습니다.");
    return false;
  }

  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length > 0 && !/^\s/.test(after);
  const rawReference = `${needsLeadingSpace ? " " : ""}@${filePath}${needsTrailingSpace ? " " : ""}`;
  const inserted =
    rawReference.length > remaining
      ? rawReference.slice(0, remaining)
      : rawReference;

  const nextValue = (before + inserted + after).slice(0, MAX_COMPOSE_LENGTH);
  textarea.value = nextValue;

  const cursorPos = Math.min(start + inserted.length, nextValue.length);
  if (typeof textarea.setSelectionRange === "function") {
    try {
      textarea.setSelectionRange(cursorPos, cursorPos);
    } catch {
      // Ignore selection errors on unfocused or hidden elements.
    }
  }
  if (typeof textarea.focus === "function") {
    textarea.focus();
  }

  const EventCtor = (typeof window !== "undefined" && window.Event) || Event;
  textarea.dispatchEvent(new EventCtor("input", { bubbles: true }));

  if (inserted.length < rawReference.length) {
    showNotice("4000자 제한으로 경로 일부만 삽입되었습니다.");
  } else {
    showNotice(`${tr("경로 삽입됨")}: ${filePath}`);
  }
  return true;
}

function parseGitStatusLine(line) {
  const raw = typeof line === "string" ? line : "";
  const match = /^([ MADRCU?!]{2})\s+(.*)$/.exec(raw);
  if (!match) {
    return {
      code: "",
      displayPath: raw.trim(),
      targetPath: "",
      deleted: false,
      raw,
    };
  }

  const code = match[1];
  const rest = match[2].trim();
  const arrowIndex = rest.lastIndexOf(" -> ");
  const candidate = arrowIndex >= 0 ? rest.slice(arrowIndex + 4).trim() : rest;
  const unquoted =
    candidate.length >= 2 && candidate.startsWith('"') && candidate.endsWith('"')
      ? candidate.slice(1, -1)
      : candidate;
  const deleted = code.includes("D");

  return {
    code: code.trim() || code,
    displayPath: rest,
    targetPath: unquoted,
    deleted,
    raw,
  };
}

function statusClassForCode(code) {
  if (code.includes("?")) {
    return "exp-status-untracked";
  }
  if (code.includes("D")) {
    return "exp-status-deleted";
  }
  if (code.includes("A")) {
    return "exp-status-added";
  }
  if (code.includes("R") || code.includes("C")) {
    return "exp-status-renamed";
  }
  if (code.includes("M")) {
    return "exp-status-modified";
  }
  return "exp-status-other";
}

function buildPanel() {
  const panel = createEl("section", "exp-panel");
  panel.id = "explorer";
  panel.setAttribute("aria-label", "파일 탐색기");

  const header = createEl("div", "exp-header");

  const toggleBtn = createButton(undefined, "exp-toggle", {
    "aria-expanded": "false",
    "aria-controls": "explorer-body",
  });
  const toggleIcon = createEl("span", "exp-toggle-icon", "▸");
  toggleIcon.setAttribute("aria-hidden", "true");
  const title = createEl("span", "exp-title", "파일 탐색기");
  const branchBadge = createEl("span", "exp-branch-badge");
  branchBadge.hidden = true;
  toggleBtn.append(toggleIcon, title, branchBadge);

  const refreshBtn = createButton("새로고침", "exp-refresh-btn", {
    "aria-label": "파일 목록 새로고침",
  });

  header.append(toggleBtn, refreshBtn);

  const body = createEl("div", "exp-body");
  body.id = "explorer-body";
  body.hidden = true;

  const notice = createEl("div", "exp-notice");
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  notice.hidden = true;

  const tabs = createEl("div", "exp-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "탐색기 보기 전환");

  const tabFilesBtn = createButton("파일", "exp-tab exp-tab-active", {
    role: "tab",
    "aria-selected": "true",
    "aria-controls": "explorer-files-panel",
  });
  const tabGitBtn = createButton("브랜치 / 상태", "exp-tab", {
    role: "tab",
    "aria-selected": "false",
    "aria-controls": "explorer-git-panel",
  });
  tabs.append(tabFilesBtn, tabGitBtn);

  const filesSection = createEl("div", "exp-section");
  filesSection.id = "explorer-files-panel";
  filesSection.setAttribute("role", "tabpanel");

  const searchRow = createEl("div", "exp-search-row");
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "exp-search-input";
  searchInput.placeholder = "파일 경로 검색...";
  searchInput.setAttribute("aria-label", "파일 경로 검색");
  searchInput.autocomplete = "off";
  searchInput.spellcheck = false;

  const clearSearchBtn = createButton("지우기", "exp-clear-btn", {
    "aria-label": "검색어 지우기",
  });
  clearSearchBtn.hidden = true;

  searchRow.append(searchInput, clearSearchBtn);

  const filesMeta = createEl("div", "exp-meta");
  const filesList = createEl("ul", "exp-file-list");

  filesSection.append(searchRow, filesMeta, filesList);

  const gitSection = createEl("div", "exp-section");
  gitSection.id = "explorer-git-panel";
  gitSection.setAttribute("role", "tabpanel");
  gitSection.hidden = true;

  const branchBlock = createEl("div", "exp-git-block");
  const branchHeading = createEl("div", "exp-git-heading", "현재 브랜치");
  const currentBranchValue = createEl("div", "exp-current-branch", "-");
  const branchesHeading = createEl("div", "exp-git-heading", "브랜치 목록");
  const branchesList = createEl("ul", "exp-branch-list");
  branchBlock.append(
    branchHeading,
    currentBranchValue,
    branchesHeading,
    branchesList
  );

  const changesBlock = createEl("div", "exp-git-block");
  const changesHeader = createEl("div", "exp-git-heading-row");
  const changesHeading = createEl("div", "exp-git-heading", "변경 사항");
  const changesMeta = createEl("span", "exp-meta-inline");
  changesHeader.append(changesHeading, changesMeta);
  const changesList = createEl("ul", "exp-change-list");
  changesBlock.append(changesHeader, changesList);

  gitSection.append(branchBlock, changesBlock);

  body.append(notice, tabs, filesSection, gitSection);
  panel.append(header, body);

  toggleBtn.addEventListener("click", () => {
    state.expanded = !state.expanded;
    renderPanelState();
    if (state.expanded && !state.loaded && !state.loading && !state.isRemote) {
      loadFiles();
    }
  });

  refreshBtn.addEventListener("click", () => {
    if (state.isRemote) {
      return;
    }
    if (!state.expanded) {
      state.expanded = true;
      renderPanelState();
    }
    loadFiles();
  });

  tabFilesBtn.addEventListener("click", () => {
    if (state.activeTab !== "files") {
      state.activeTab = "files";
      renderTabs();
    }
  });

  tabGitBtn.addEventListener("click", () => {
    if (state.activeTab !== "git") {
      state.activeTab = "git";
      renderTabs();
    }
  });

  searchInput.addEventListener("input", () => {
    state.query = searchInput.value;
    clearSearchBtn.hidden = state.query.length === 0;
    renderFileList();
  });

  clearSearchBtn.addEventListener("click", () => {
    state.query = "";
    searchInput.value = "";
    clearSearchBtn.hidden = true;
    renderFileList();
    searchInput.focus();
  });

  dom.panel = panel;
  dom.toggleBtn = toggleBtn;
  dom.toggleIcon = toggleIcon;
  dom.branchBadge = branchBadge;
  dom.refreshBtn = refreshBtn;
  dom.body = body;
  dom.notice = notice;
  dom.tabFilesBtn = tabFilesBtn;
  dom.tabGitBtn = tabGitBtn;
  dom.filesSection = filesSection;
  dom.searchInput = searchInput;
  dom.clearSearchBtn = clearSearchBtn;
  dom.filesMeta = filesMeta;
  dom.filesList = filesList;
  dom.gitSection = gitSection;
  dom.currentBranchValue = currentBranchValue;
  dom.branchesList = branchesList;
  dom.changesMeta = changesMeta;
  dom.changesList = changesList;

  return panel;
}

function buildModal() {
  const modal = createEl("div", "exp-modal");
  modal.id = "explorer-modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "explorer-modal-title");
  modal.hidden = true;

  const dialog = createEl("div", "exp-modal-dialog");

  const header = createEl("div", "exp-modal-header");
  const title = createEl("div", "exp-modal-title");
  title.id = "explorer-modal-title";

  const actions = createEl("div", "exp-modal-actions");
  const insertBtn = createButton("경로 삽입", "exp-modal-insert-btn", {
    "aria-label": "파일 경로를 입력창에 삽입",
  });
  const closeBtn = createButton("닫기", "exp-modal-close-btn", {
    "aria-label": "코드 보기 닫기",
  });
  actions.append(insertBtn, closeBtn);
  header.append(title, actions);

  const body = createEl("div", "exp-modal-body");

  dialog.append(header, body);
  modal.append(dialog);

  modal.addEventListener("click", (event) => {
    if (event.target === modal) {
      closeModal();
    }
  });

  insertBtn.addEventListener("click", () => {
    if (state.modalPath) {
      insertPathReference(state.modalPath);
    }
  });

  closeBtn.addEventListener("click", () => {
    closeModal();
  });

  if (dom.keydownDoc !== document) {
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && state.modalOpen) {
        closeModal();
      }
    });
    dom.keydownDoc = document;
  }

  dom.modal = modal;
  dom.modalTitle = title;
  dom.modalInsertBtn = insertBtn;
  dom.modalCloseBtn = closeBtn;
  dom.modalBody = body;

  return modal;
}

function ensureMounted() {
  const projects = document.getElementById("projects");
  if (!projects) {
    return false;
  }

  if (!dom.panel || dom.panel.ownerDocument !== document) {
    if (dom.panel && dom.panel.ownerDocument !== document) {
      resetProjectState(Symbol("uninitialized"));
      state.expanded = false;
    }
    const existing = document.getElementById("explorer");
    if (existing) {
      existing.remove();
    }
    buildPanel();
  }

  const tools = document.getElementById("projectFiles");
  if (tools) {
    if (dom.panel.parentNode !== tools) tools.append(dom.panel);
  } else if (!dom.panel.isConnected || projects.nextElementSibling !== dom.panel) {
    projects.after(dom.panel);
  }

  if (!dom.modal || dom.modal.ownerDocument !== document) {
    const existingModal = document.getElementById("explorer-modal");
    if (existingModal) {
      existingModal.remove();
    }
    buildModal();
  }

  if (!dom.modal.isConnected && document.body) {
    document.body.append(dom.modal);
  }

  return true;
}

function renderNotice() {
  if (!dom.notice) {
    return;
  }
  dom.notice.textContent = state.notice;
  dom.notice.hidden = state.notice.length === 0;
}

function renderPanelState() {
  if (!dom.panel) {
    return;
  }
  dom.panel.hidden = state.isRemote;
  dom.toggleBtn.setAttribute("aria-expanded", state.expanded ? "true" : "false");
  dom.toggleIcon.textContent = state.expanded ? "▾" : "▸";
  dom.body.hidden = !state.expanded;

  if (state.branch) {
    dom.branchBadge.textContent = state.branch;
    dom.branchBadge.hidden = false;
  } else {
    dom.branchBadge.textContent = "";
    dom.branchBadge.hidden = true;
  }

  dom.refreshBtn.disabled = state.loading;
  dom.refreshBtn.textContent = state.loading ? "불러오는 중..." : "새로고침";
}

function renderTabs() {
  if (!dom.tabFilesBtn || !dom.tabGitBtn) {
    return;
  }
  const filesActive = state.activeTab === "files";
  const fileCountLabel = state.loaded ? ` (${state.files.length})` : "";
  const changeCountLabel = state.loaded ? ` (${state.changes.length})` : "";

  dom.tabFilesBtn.textContent = `${tr("파일")}${fileCountLabel}`;
  dom.tabGitBtn.textContent = `${tr("브랜치 / 상태")}${changeCountLabel}`;

  dom.tabFilesBtn.setAttribute("aria-selected", filesActive ? "true" : "false");
  dom.tabGitBtn.setAttribute("aria-selected", filesActive ? "false" : "true");
  dom.tabFilesBtn.classList.toggle("exp-tab-active", filesActive);
  dom.tabGitBtn.classList.toggle("exp-tab-active", !filesActive);

  dom.filesSection.hidden = !filesActive;
  dom.gitSection.hidden = filesActive;
}

function renderFileList() {
  if (!dom.filesList || !dom.filesMeta) {
    return;
  }

  if (state.loading && !state.loaded) {
    dom.filesMeta.textContent = "파일 목록을 불러오는 중입니다...";
    dom.filesList.replaceChildren();
    return;
  }

  if (state.error) {
    dom.filesMeta.textContent = state.error;
    dom.filesList.replaceChildren();
    return;
  }

  if (!state.loaded) {
    dom.filesMeta.textContent = "새로고침을 눌러 파일 목록을 불러오세요.";
    dom.filesList.replaceChildren();
    return;
  }

  const normalizedQuery = state.query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? state.files.filter((filePath) =>
        filePath.toLowerCase().includes(normalizedQuery)
      )
    : state.files;

  if (normalizedQuery) {
    dom.filesMeta.textContent = `${filtered.length} / ${state.files.length}개 파일`;
  } else {
    dom.filesMeta.textContent = `총 ${state.files.length}개 파일`;
  }

  const fragment = document.createDocumentFragment();

  if (filtered.length === 0) {
    const emptyItem = createEl(
      "li",
      "exp-empty",
      normalizedQuery ? "검색 결과가 없습니다." : "표시할 파일이 없습니다."
    );
    fragment.append(emptyItem);
    dom.filesList.replaceChildren(fragment);
    return;
  }

  for (const filePath of filtered) {
    const item = createEl("li", "exp-file-item");

    const openBtn = createButton(filePath, "exp-file-open", {
      title: filePath,
      "aria-label": pathLabel(filePath, "열기"),
    });
    openBtn.addEventListener("click", () => {
      openFileModal(filePath);
    });

    const insertBtn = createButton("참조", "exp-insert-btn", {
      title: pathLabel(filePath, "경로 삽입"),
      "aria-label": pathLabel(filePath, "경로 입력창에 삽입"),
    });
    insertBtn.addEventListener("click", () => {
      insertPathReference(filePath);
    });

    item.append(openBtn, insertBtn);
    fragment.append(item);
  }

  dom.filesList.replaceChildren(fragment);
}

function renderGitView() {
  if (!dom.currentBranchValue || !dom.branchesList || !dom.changesList) {
    return;
  }

  if (state.loading && !state.loaded) {
    dom.currentBranchValue.textContent = "불러오는 중...";
    dom.branchesList.replaceChildren();
    dom.changesMeta.textContent = "";
    dom.changesList.replaceChildren();
    return;
  }

  if (state.error) {
    dom.currentBranchValue.textContent = "-";
    dom.branchesList.replaceChildren(createEl("li", "exp-empty", state.error));
    dom.changesMeta.textContent = "";
    dom.changesList.replaceChildren();
    return;
  }

  dom.currentBranchValue.textContent = state.branch || "브랜치 정보 없음";

  const branchesFragment = document.createDocumentFragment();
  if (state.branches.length === 0) {
    branchesFragment.append(
      createEl("li", "exp-empty", "브랜치 목록이 비어 있습니다.")
    );
  } else {
    for (const name of state.branches) {
      const isCurrent = name === state.branch;
      const item = createEl(
        "li",
        isCurrent ? "exp-branch-item exp-branch-current" : "exp-branch-item"
      );
      const label = createEl("span", "exp-branch-name", name);
      item.append(label);
      if (isCurrent) {
        item.append(createEl("span", "exp-current-tag", "현재"));
      }
      branchesFragment.append(item);
    }
  }
  dom.branchesList.replaceChildren(branchesFragment);

  dom.changesMeta.textContent = `${state.changes.length}건`;
  const changesFragment = document.createDocumentFragment();
  if (state.changes.length === 0) {
    changesFragment.append(
      createEl("li", "exp-empty", "변경된 파일이 없습니다.")
    );
  } else {
    for (const line of state.changes) {
      const parsed = parseGitStatusLine(line);
      const item = createEl("li", "exp-change-item");

      if (parsed.code) {
        const badge = createEl(
          "span",
          `exp-status-code ${statusClassForCode(parsed.code)}`,
          parsed.code
        );
        item.append(badge);
      }

      if (parsed.targetPath && !parsed.deleted) {
        const pathBtn = createButton(parsed.displayPath, "exp-change-path-btn", {
          title: parsed.targetPath,
          "aria-label": pathLabel(parsed.targetPath, "열기"),
        });
        pathBtn.addEventListener("click", () => {
          openFileModal(parsed.targetPath);
        });
        item.append(pathBtn);

        const insertBtn = createButton("참조", "exp-insert-btn", {
          title: pathLabel(parsed.targetPath, "경로 삽입"),
          "aria-label": pathLabel(parsed.targetPath, "경로 입력창에 삽입"),
        });
        insertBtn.addEventListener("click", () => {
          insertPathReference(parsed.targetPath);
        });
        item.append(insertBtn);
      } else {
        item.append(
          createEl("span", "exp-change-path-text", parsed.displayPath || parsed.raw)
        );
      }

      changesFragment.append(item);
    }
  }
  dom.changesList.replaceChildren(changesFragment);
}

function renderModal() {
  if (!dom.modal) {
    return;
  }

  dom.modal.hidden = !state.modalOpen;
  if (!state.modalOpen) {
    dom.modalBody.replaceChildren();
    return;
  }

  dom.modalTitle.textContent = state.modalPath || tr("파일 보기");
  dom.modalInsertBtn.disabled = !state.modalPath;

  if (state.modalLoading) {
    const loadingEl = createEl(
      "div",
      "exp-modal-state",
      tr("파일 내용을 불러오는 중입니다...")
    );
    dom.modalBody.replaceChildren(loadingEl);
    return;
  }

  if (state.modalError) {
    const errorEl = createEl("div", "exp-modal-error", tr(state.modalError));
    dom.modalBody.replaceChildren(errorEl);
    return;
  }

  if (state.modalText.length === 0) {
    const emptyEl = createEl("div", "exp-modal-state", tr("빈 파일입니다."));
    dom.modalBody.replaceChildren(emptyEl);
    return;
  }

  const lines = state.modalText.split(/\r?\n/);
  const codeContainer = createEl("div", "exp-code-view");
  codeContainer.setAttribute("role", "region");
  codeContainer.setAttribute("aria-label", pathLabel(state.modalPath, "내용"));

  const fragment = document.createDocumentFragment();
  for (let i = 0; i < lines.length; i += 1) {
    const row = createEl("div", "exp-code-line");
    const lineNo = createEl("span", "exp-line-no", String(i + 1));
    lineNo.setAttribute("aria-hidden", "true");
    const lineText = createEl("span", "exp-line-text", lines[i] || " ");
    row.append(lineNo, lineText);
    fragment.append(row);
  }

  codeContainer.append(fragment);
  dom.modalBody.replaceChildren(codeContainer);
}

function renderAll() {
  renderPanelState();
  renderNotice();
  renderTabs();
  renderFileList();
  renderGitView();
  renderModal();
}

function closeModal() {
  abortRequest("fileAbort");
  state.fileSeq += 1;
  state.modalOpen = false;
  state.modalLoading = false;
  state.modalPath = "";
  state.modalText = "";
  state.modalError = "";
  renderModal();
}

async function loadFiles() {
  if (state.isRemote) {
    return;
  }

  abortRequest("listAbort");
  const controller = new AbortController();
  state.listAbort = controller;
  const seq = ++state.listSeq;
  const reqProjectId = state.projectId;

  state.loading = true;
  state.error = "";
  renderPanelState();
  renderFileList();
  renderGitView();

  try {
    const response = await authorized("/files", {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (
      seq !== state.listSeq ||
      reqProjectId !== state.projectId ||
      state.isRemote
    ) {
      return;
    }

    state.files = Array.isArray(payload?.files)
      ? payload.files.filter((item) => typeof item === "string")
      : [];
    state.branch = typeof payload?.branch === "string" ? payload.branch : "";
    state.branches = Array.isArray(payload?.branches)
      ? payload.branches.filter((item) => typeof item === "string")
      : [];
    state.changes = Array.isArray(payload?.changes)
      ? payload.changes.filter((item) => typeof item === "string")
      : [];
    state.loaded = true;
    state.loading = false;
    state.error = "";
    renderAll();
  } catch (err) {
    if (err && err.name === "AbortError") {
      return;
    }
    if (
      seq !== state.listSeq ||
      reqProjectId !== state.projectId ||
      state.isRemote
    ) {
      return;
    }
    state.loading = false;
    state.error = "파일 목록을 불러오지 못했습니다.";
    renderPanelState();
    renderFileList();
    renderGitView();
  } finally {
    if (state.listAbort === controller) {
      state.listAbort = null;
    }
  }
}

async function openFileModal(filePath) {
  if (state.isRemote || !filePath) {
    return;
  }

  abortRequest("fileAbort");
  const controller = new AbortController();
  state.fileAbort = controller;
  const seq = ++state.fileSeq;
  const reqProjectId = state.projectId;

  state.modalOpen = true;
  state.modalLoading = true;
  state.modalPath = filePath;
  state.modalText = "";
  state.modalError = "";
  renderModal();

  try {
    const response = await authorized(
      "/files?path=" + encodeURIComponent(filePath),
      {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      }
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (
      seq !== state.fileSeq ||
      reqProjectId !== state.projectId ||
      state.isRemote ||
      !state.modalOpen
    ) {
      return;
    }

    state.modalPath =
      typeof payload?.path === "string" && payload.path
        ? payload.path
        : filePath;
    state.modalText = typeof payload?.text === "string" ? payload.text : "";
    state.modalLoading = false;
    state.modalError = "";
    renderModal();
  } catch (err) {
    if (err && err.name === "AbortError") {
      return;
    }
    if (
      seq !== state.fileSeq ||
      reqProjectId !== state.projectId ||
      state.isRemote ||
      !state.modalOpen
    ) {
      return;
    }
    state.modalLoading = false;
    state.modalError = "파일 내용을 불러오지 못했습니다.";
    renderModal();
  } finally {
    if (state.fileAbort === controller) {
      state.fileAbort = null;
    }
  }
}

function resetProjectState(nextProjectId) {
  abortRequest("listAbort");
  abortRequest("fileAbort");
  clearNoticeTimer();

  state.listSeq += 1;
  state.fileSeq += 1;
  state.projectId = nextProjectId;
  state.activeTab = "files";
  state.query = "";
  state.files = [];
  state.branch = "";
  state.branches = [];
  state.changes = [];
  state.loaded = false;
  state.loading = false;
  state.error = "";
  state.notice = "";
  state.modalOpen = false;
  state.modalLoading = false;
  state.modalPath = "";
  state.modalText = "";
  state.modalError = "";

  if (dom.searchInput) {
    dom.searchInput.value = "";
  }
  if (dom.clearSearchBtn) {
    dom.clearSearchBtn.hidden = true;
  }
}

export function showBrowser(data) {
  if (typeof document === "undefined") {
    return;
  }

  const info = data && typeof data === "object" ? data : {};
  const nextRemote = Boolean(info.remote);
  const nextProjectId =
    info.projectId !== undefined ? info.projectId : null;

  const mounted = ensureMounted();
  if (!mounted) {
    return;
  }

  const projectChanged = nextProjectId !== state.projectId;
  const remoteChanged = nextRemote !== state.isRemote;

  if (projectChanged) {
    resetProjectState(nextProjectId);
  }

  state.isRemote = nextRemote;

  if (state.isRemote) {
    abortRequest("listAbort");
    abortRequest("fileAbort");
    state.listSeq += 1;
    state.fileSeq += 1;
    state.loading = false;
    state.modalOpen = false;
    state.modalLoading = false;
    renderAll();
    return;
  }

  if (projectChanged || remoteChanged) {
    renderAll();
    if (state.expanded && !state.loaded && !state.loading) {
      loadFiles();
    }
  } else {
    renderPanelState();
  }
}
