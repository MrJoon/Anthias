import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { setImmediate as turn } from 'node:timers/promises';

const HTML = readFileSync('public/index.html', 'utf8');
let seq = 0;

function setupDom(t, { blocked = false, standalone = false, userAgent = 'Mozilla/5.0' } = {}) {
  const dom = new JSDOM(HTML, {
    url: 'https://example.org',
    pretendToBeVisual: true,
    userAgent,
  });
  const { window } = dom;
  Object.defineProperty(window.navigator,"userAgent",{value:userAgent,configurable:true});

  window.matchMedia = (query) => ({
    matches: standalone && query === '(display-mode: standalone)',
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });

  if (blocked) {
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, name, {
        configurable: true,
        get() {
          throw new Error('blocked');
        },
      });
    }
  }

  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    Option: window.Option,
  };
  const prev = {};
  for (const [k, v] of Object.entries(globals)) {
    prev[k] = globalThis[k];
    Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true});
  }
  t.after(() => {
    Object.assign(globalThis, prev);
    window.close();
  });

  const el = (sel) => window.document.querySelector(sel);
  const all = (sel) => Array.from(window.document.querySelectorAll(sel));
  return { window, document: window.document, el, all };
}

function sampleState() {
  const now = Date.now();
  return {
    project: 'anthias',
    projectId: 'default',
    remote: false,
    available: ['Codex', 'Claude', 'Gemini'],
    jobs: [
      {
        id: 'job-dag',
        date: now - 1000,
        started: now - 5000,
        session: 'UI개선',
        mode: 'Parallel',
        status: '실행 중',
        prompt: '모바일 채팅 타임라인과 의존성 그래프를 동시에 구현해 주세요.',
        baseCommit: 'a'.repeat(40),
        plan: [
          { index: 0, title: '스타일 토큰 정리', dependsOn: [] },
          { index: 1, title: '그래프 컴포넌트', dependsOn: [0] },
          { index: 2, title: '실시간 로그 패널', dependsOn: [0] },
        ],
        parts: [
          { index: 0, title: '스타일 토큰 정리', prompt: 'CSS 작성', dependsOn: [], wave: 1 },
          { index: 1, title: '그래프 컴포넌트', prompt: 'SVG 작성', dependsOn: [0], wave: 2 },
          { index: 2, title: '실시간 로그 패널', prompt: '로그 작성', dependsOn: [0], wave: 2 },
        ],
        steps: [
          {
            name: 'Codex',
            role: '계획',
            model: 'gpt-5',
            effort: 'low',
            status: '완료',
            started: now - 4900,
            finished: now - 4200,
            events: [{ at: now - 4800, message: '작업 DAG 3건 분해 완료' }],
          },
          {
            name: 'Claude',
            role: '개발',
            task: 1,
            taskTitle: '스타일 토큰 정리',
            wave: 1,
            dependsOn: [],
            status: '완료',
            started: now - 4000,
            finished: now - 2500,
            events: [{ at: now - 3500, message: 'studio.css 작성 완료' }],
            text: '다크 모드 변수와 모바일 레이아웃을 구성했습니다.',
            usage: { input: 1200, output: 400, usd: 0.0123 },
          },
          {
            name: 'Gemini',
            role: '개발',
            task: 2,
            taskTitle: '그래프 컴포넌트',
            wave: 2,
            dependsOn: [0],
            status: '실행 중',
            started: now - 2000,
            events: [
              { at: now - 1900, message: 'SVG 경로 계산 시작' },
              { at: now - 1200, message: '노드 상태 연결 중' },
            ],
          },
          {
            name: 'Codex',
            role: '개발',
            task: 3,
            taskTitle: '실시간 로그 패널',
            wave: 2,
            dependsOn: [0],
            status: '실행 중',
            started: now - 1950,
            events: [{ at: now - 1500, message: '단계별 로그 탭 구성 중' }],
          },
        ],
        quality: { score: 92, summary: '요구사항 충족 및 테스트 통과' },
      },
      {
        id: 'job-old',
        date: now - 60000,
        started: now - 65000,
        finished: now - 61000,
        session: '기본',
        mode: 'Auto',
        status: '완료',
        prompt: '초기 설정 점검',
        turns: ['이전 요청 요약'],
        baseCommit: 'b'.repeat(40),
        steps: [
          {
            name: 'Codex',
            role: '개발',
            status: '완료',
            started: now - 64000,
            finished: now - 61500,
            events: [{ at: now - 63000, message: '점검 완료' }],
            text: '설정 이상 없음',
          },
        ],
        quality: { score: 0, summary: '점수 0 경계값 표시 확인' },
        validation: { ok: true, summary: '문법 검사 통과' },
      },
    ],
  };
}

test('mountStudio renders chat timeline without duplicating #jobs and preserves compose input across refreshes', async (t) => {
  const { window, el, all } = setupDom(t);
  el('#room').hidden = false;
  el('#compose').hidden = false;
  el('#compose textarea').value = '작성 중인 프롬프트';
  el('#session').value = '기본';

  const { mountStudio } = await import(`../public/studio.js?case=${++seq}`);
  const state = sampleState();
  mountStudio(state);

  assert.equal(el('#room').dataset.studioView, 'chat');
  assert.equal(el('#studio-chat').hidden, false);

  const threads = all('#studio-chat .st-thread');
  assert.equal(threads.length, 2);
  assert.equal(threads[0].dataset.jobKey, 'job-old');
  assert.equal(threads[1].dataset.jobKey, 'job-dag');
  assert.match(threads[0].textContent, /이전 요청 · 이전 요청 요약/);

  assert.match(threads[1].textContent, /품질 92점/);
  assert.match(threads[1].textContent, /요구사항 충족 및 테스트 통과/);
  assert.match(threads[0].textContent, /품질 0점/);
  assert.match(threads[0].textContent, /점수 0 경계값 표시 확인/);

  mountStudio(state);
  mountStudio(state);
  assert.equal(all('#studio-collab').length, 1);
  assert.equal(all('#studio-chat').length, 1);
  assert.equal(all('#studio-toolbar').length, 1);
  assert.equal(el('#compose textarea').value, '작성 중인 프롬프트');

  const listTab = el('.st-view-tab[data-view="list"]');
  listTab.click();
  assert.equal(el('#room').dataset.studioView, 'list');
  assert.equal(el('#studio-chat').hidden, true);
});

test('mountStudio renders DAG dependency graph, filters per-stage live logs, and preserves selection across refreshes', async (t) => {
  const { el, all } = setupDom(t);
  el('#room').hidden = false;

  const { mountStudio } = await import(`../public/studio.js?case=${++seq}`);
  const state = sampleState();
  mountStudio(state);

  const svg = el('#studio-dag svg.st-dag-svg');
  assert.ok(svg, 'SVG dependency graph should render');
  assert.ok(all('#studio-dag .st-dag-edge').length >= 3, 'should render dependency edges');
  assert.equal(all('#studio-dag .st-dag-wave').length, 3, 'should render plan + wave 1 + wave 2');

  const node2 = el('#studio-dag .st-dag-node[data-stage-id="task-2"]');
  assert.ok(node2);
  assert.match(node2.textContent, /← #1/);

  assert.equal(all('#studio-logs .st-log-row').length, 5);
  node2.click();
  assert.equal(el('#studio-logs .st-log-tab[data-stage-tab="task-2"]').getAttribute('aria-selected'), 'true');
  const filteredRows = all('#studio-logs .st-log-row');
  assert.equal(filteredRows.length, 2);
  assert.match(filteredRows[0].textContent, /SVG 경로 계산 시작/);

  mountStudio(state);
  assert.equal(el('#studio-logs .st-log-tab[data-stage-tab="task-2"]').getAttribute('aria-selected'), 'true');
  assert.equal(all('#studio-logs .st-log-row').length, 2);
});

test('mountStudio delegates chat actions to existing #jobs controls and injects quality into detail cards', async (t) => {
  const { window, el, all } = setupDom(t);
  el('#room').hidden = false;
  el('#compose').hidden = false;

  const state = sampleState();
  state.jobs[0].status = '완료';
  state.jobs[0].merged = true;
  state.jobs[0].steps.forEach((s) => {
    s.status = '완료';
  });

  let resumeClicked = 0;
  for (const j of state.jobs) {
    const card = window.document.createElement('article');
    const strong = window.document.createElement('strong');
    strong.textContent = j.prompt;
    const resumeBtn = window.document.createElement('button');
    resumeBtn.textContent = '이어서 작업';
    resumeBtn.addEventListener('click', () => {
      resumeClicked += 1;
    });
    card.append(strong, resumeBtn);
    el('#jobs').append(card);
  }

  const { mountStudio } = await import(`../public/studio.js?case=${++seq}`);
  mountStudio(state);

  assert.equal(all('#jobs .st-quality-inline').length, 2);
  const firstThread = all('#studio-chat .st-thread')[0];
  const chatResumeBtn = Array.from(firstThread.querySelectorAll('button')).find(
    (b) => b.textContent === '이어서 작업'
  );
  assert.ok(chatResumeBtn);
  chatResumeBtn.click();
  assert.equal(resumeClicked, 1);

  const replyBtn = Array.from(firstThread.querySelectorAll('button')).find(
    (b) => b.textContent === '이 세션에 요청'
  );
  replyBtn.click();
  assert.equal(el('#session').value, '기본');
});

test('PWA install UI handles beforeinstallprompt, userChoice, appinstalled, and iOS guide', async (t) => {
  const { window, el } = setupDom(t);
  const { mountStudio } = await import(`../public/studio.js?case=${++seq}`);
  mountStudio({ jobs: [] });

  const installBtn = el('.st-install-btn');
  assert.ok(installBtn);
  assert.equal(installBtn.hidden, true);

  let prompted = 0;
  const bipEvent = new window.Event('beforeinstallprompt', { cancelable: true });
  bipEvent.prompt = async () => {
    prompted += 1;
  };
  bipEvent.userChoice = Promise.resolve({ outcome: 'dismissed' });
  window.dispatchEvent(bipEvent);

  assert.equal(bipEvent.defaultPrevented, true);
  assert.equal(installBtn.hidden, false);

  installBtn.click();
  await turn();
  assert.equal(prompted, 1);
  assert.match(el('.st-pwa-status').textContent, /취소/);

  window.dispatchEvent(new window.Event('appinstalled'));
  assert.equal(installBtn.hidden, true);
  assert.equal(el('#studio-pwa').dataset.pwaInstalled, 'true');
  assert.match(el('.st-pwa-status').textContent, /설치되었습니다/);
});

test('iOS Safari shows install guide and blocked storage does not break mountStudio', async (t) => {
  const { el } = setupDom(t, {
    blocked: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  el('#room').hidden = false;

  const { mountStudio } = await import(`../public/studio.js?case=${++seq}`);
  assert.doesNotThrow(() => mountStudio(sampleState()));

  const iosBtn = el('.st-ios-guide-btn');
  const iosGuide = el('#studio-ios-guide');
  assert.equal(iosBtn.hidden, false);
  assert.equal(iosGuide.hidden, true);

  iosBtn.click();
  assert.equal(iosGuide.hidden, false);

  el('.st-view-tab[data-view="list"]').click();
  assert.equal(el('#room').dataset.studioView, 'list');
});

test('실행 히스토리는 사용자가 토의에 보탠 말을 AI의 답변으로 보여주지 않는다',async t=>{
  const {el}=setupDom(t)
  el('#room').hidden=false
  const {mountStudio}=await import(`../public/studio.js?case=${++seq}`)
  mountStudio({...sampleState(),jobs:[{id:'talk',date:1,session:'토의',mode:'Talk',status:'중단',prompt:'이름 규칙',steps:[
    {name:'Codex',role:'토의 의견',status:'완료',text:'AI가 한 말'},
    {role:'user',speaker:'사용자',status:'완료',text:'사용자가 보탠 말'}
  ]}]})
  assert.equal(el('#studio-chat .st-bubble-response').textContent,'AI가 한 말')
})

test('순차 실행은 단계 카드에서 실패 사유와 로그 필터를 제공한다',async t=>{
  const {el,all}=setupDom(t)
  el('#room').hidden=false
  const {mountStudio}=await import(`../public/studio.js?case=${++seq}`)
  const state=sampleState()
  state.jobs.shift()
  const job=state.jobs[0]
  job.steps.unshift({role:'개발',name:'Gemini',status:'실패',text:'읽기 거부',events:[{at:1,message:'실패'}]})
  job.quality={score:65,summary:'품질 점수 65/100 (보통) · 실행 완료'}
  mountStudio(state)
  assert(!el('#studio-dag svg'))
  assert.equal(el('.st-failure').textContent,'읽기 거부')
  assert.match(el('#studio-collab .st-quality').textContent,/보통/)
  el('#studio-dag .st-dag-node').click()
  assert.equal(all('#studio-logs .st-log-row').length,1)
  el('#studio-logs .st-log-tab').click()
  assert.equal(all('#studio-logs .st-log-row').length,2)
})
