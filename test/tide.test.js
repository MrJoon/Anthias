import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderMeters } from '../public/dashboard.js';

const mount = () => new JSDOM('<section id="tide"></section>').window.document.querySelector('#tide');

test('renders meters with accessible SVG rings, weekly quota, active and unknown states', () => {
  const root = mount();
  renderMeters(root, {
    available: ['Claude', 'Codex', 'Gemini'],
    quota: { Claude: { five: 76, week: 84 }, Codex: { five: 0, week: null } },
    paused: { Codex: { reason: '한도', until: Date.now() + 60000 } },
    jobs: [{ status: '실행 중', steps: [{ name: 'Claude', role: '개발', status: '실행 중' }] }],
  });

  assert.equal(root.querySelector('h2')?.textContent, '5시간 잔여 한도');
  const meters = [...root.querySelectorAll('.tide-grid > .tide-meter')];
  assert.equal(meters.length, 3);
  assert.equal(root.querySelectorAll('[style]').length, 0);

  const [claude, codex, gemini] = meters;
  assert.equal(claude.querySelector('div > strong')?.textContent, 'Claude');
  assert.equal(claude.querySelector('div > small')?.textContent, '주간 84% · 개발 중');
  assert.equal(claude.classList.contains('active'), true);
  const cSvg = claude.querySelector('svg');
  assert.equal(cSvg?.getAttribute('aria-valuenow'), '76');
  assert.match(cSvg?.getAttribute('aria-label') || '', /Claude.*76%/);
  const cArc = claude.querySelector('.tide-arc');
  assert.equal(cArc?.getAttribute('pathLength'), '100');
  assert.equal(cArc?.getAttribute('stroke'), 'currentColor');
  assert.equal(cArc?.getAttribute('stroke-dasharray'), '76 100');

  assert.equal(codex.querySelector('div > small')?.textContent, '주간 미확인 · 일시정지');
  assert.equal(codex.querySelector('svg')?.getAttribute('aria-valuenow'), '0');
  assert.equal(codex.querySelector('svg text')?.textContent, '0%');

  assert.equal(gemini.classList.contains('unknown'), true);
  assert.equal(gemini.querySelector('svg')?.getAttribute('aria-valuenow'), null);
  assert.equal(gemini.querySelector('svg')?.getAttribute('aria-valuetext'), '미확인');
  assert.equal(gemini.querySelector('svg text')?.textContent, '—');
  assert.equal(gemini.querySelector('div > small')?.textContent, '주간 미확인 · 대기');
});

test('repaints without duplicate content and handles empty or null input', () => {
  const root = mount();
  renderMeters(root, { available: ['Claude', 'Claude'], quota: { Claude: { five: 50, week: 60 } } });
  renderMeters(root, { available: ['Gemini'], quota: { Gemini: { five: 120, week: -5 } } });

  assert.equal(root.querySelectorAll('h2').length, 1);
  assert.equal(root.querySelectorAll('.tide-meter').length, 1);
  assert.equal(root.querySelector('.tide-meter strong')?.textContent, 'Gemini');
  assert.equal(root.querySelector('.tide-meter svg')?.getAttribute('aria-valuenow'), '100');
  assert.equal(root.querySelector('.tide-meter small')?.textContent, '주간 0% · 쉬는 중이에요');

  renderMeters(root, { available: [] });
  assert.equal(root.querySelectorAll('.tide-meter').length, 0);
  assert.match(root.textContent || '', /사용 가능한 에이전트가 없습니다/);
  assert.doesNotThrow(() => renderMeters(null, {}));
});

test('지원하는 네 CLI를 표시하고 비활성 사유와 미측정 값을 구분한다',()=>{
 const root=mount()
 renderMeters(root,{available:['Codex','Gemini'],providerStatus:[{name:'Claude',status:'사용 안 함'},{name:'Grok',status:'미설치'}]})
 assert.equal(root.querySelectorAll('.tide-meter').length,4)
 assert.equal(root.querySelectorAll('[aria-disabled=true]').length,2)
 assert.match(root.querySelector('[data-provider=Grok]').textContent,/미설치/)
 assert.doesNotMatch(root.querySelector('[data-provider=Claude]').textContent,/0%/)
})

test('Claude 카드에 전체 스캔 시각과 별도로 마지막 정상 측정 시각을 표시한다',()=>{
 const root=mount()
 root.ownerDocument.documentElement.lang='en'
 const now=Date.now(), checkedAt=now-40*60000
 renderMeters(root,{available:['Claude','Codex'],checkedAt:now,quota:{Claude:{five:60,checkedAt},Codex:{five:75}}})
 const stamp=root.querySelector('[data-provider=Claude] time')
 assert.equal(stamp.textContent,'Checked 40m ago')
 assert.equal(stamp.dateTime,new Date(checkedAt).toISOString())
 assert.equal(root.querySelector('[data-provider=Codex] time'),null)
})
