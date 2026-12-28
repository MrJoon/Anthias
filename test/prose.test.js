import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderReply } from '../public/prose.js';

function makeRoot(clipboard) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  if (clipboard) {
    Object.defineProperty(dom.window.navigator, 'clipboard', {
      value: clipboard,
      configurable: true,
    });
  }
  return { dom, root: dom.window.document.getElementById('root') };
}

test('renders headings, paragraphs, lists, bold, and inline code', () => {
  const { root } = makeRoot();
  renderReply(root, [
    '# 제목',
    '일반 **굵게** 그리고 `코드` 문장',
    '- 항목 하나',
    '* 항목 둘',
    '1. 첫째',
    '2. 둘째',
  ].join('\n'));
  assert.equal(root.querySelector('h1')?.textContent, '제목');
  assert.equal(root.querySelector('p strong')?.textContent, '굵게');
  assert.equal(root.querySelector('p code')?.textContent, '코드');
  assert.equal(root.querySelectorAll('ul li').length, 2);
  assert.equal(root.querySelectorAll('ol li').length, 2);
});

test('never parses HTML and keeps links as plain text', () => {
  const { root } = makeRoot();
  renderReply(root, '<script>alert(1)</script> [링크](https://example.com) <img src=x onerror=alert(1)>');
  assert.equal(root.querySelector('script'), null);
  assert.equal(root.querySelector('img'), null);
  assert.equal(root.querySelector('a'), null);
  assert.match(root.textContent, /<script>alert\(1\)<\/script>/);
  assert.match(root.textContent, /\[링크\]\(https:\/\/example\.com\)/);
});

test('renders code fence with Korean copy button and handles clipboard success/failure', async () => {
  let copied = '';
  const { root } = makeRoot({
    async writeText(v) { copied = v; },
  });
  renderReply(root, '```js\nconst x = 1;\n```');
  const btn = root.querySelector('button');
  assert.equal(btn?.textContent, '복사');
  assert.equal(btn?.getAttribute('aria-label'), '코드 복사');
  assert.equal(root.querySelector('pre code')?.textContent, 'const x = 1;');
  btn.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(copied, 'const x = 1;');
  assert.equal(btn.textContent, '복사됨');

  const { root: failRoot } = makeRoot({
    async writeText() { throw new Error('denied'); },
  });
  renderReply(failRoot, '```\nplain\n```');
  const failBtn = failRoot.querySelector('button');
  assert.equal(failRoot.querySelector('span')?.textContent, '코드');
  failBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(failBtn.textContent, '복사 실패');
});

test('handles repeated unclosed markers in linear time', () => {
  const { root } = makeRoot();
  const t0 = Date.now();
  renderReply(root, '**'.repeat(5000) + '`'.repeat(5000));
  assert.ok(Date.now() - t0 < 500);
  assert.ok(root.textContent.length > 0);
});
