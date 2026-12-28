import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderReply } from '../public/prose.js';

function makeRoot() {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  return dom.window.document.getElementById('root');
}

test('renders single, multi-line, and multi-paragraph blockquotes with inline formatting', () => {
  const root = makeRoot();
  renderReply(root, [
    '> 첫째 줄',
    '> 둘째 **굵게** `코드`',
    '>',
    '> 새 문단',
  ].join('\n'));
  const bq = root.querySelector('blockquote');
  assert.ok(bq);
  const ps = bq.querySelectorAll('p');
  assert.equal(ps.length, 2);
  assert.equal(ps[0].textContent, '첫째 줄 둘째 굵게 코드');
  assert.equal(ps[0].querySelector('strong')?.textContent, '굵게');
  assert.equal(ps[0].querySelector('code')?.textContent, '코드');
  assert.equal(ps[1].textContent, '새 문단');
});

test('separates blockquotes from adjacent paragraphs and supports inner lists', () => {
  const root = makeRoot();
  renderReply(root, [
    '앞 문장',
    '> - 항목 하나',
    '> - 항목 둘',
    '뒤 문장',
  ].join('\n'));
  assert.equal(root.children.length, 3);
  assert.equal(root.children[0].tagName, 'P');
  assert.equal(root.children[0].textContent, '앞 문장');
  assert.equal(root.children[1].tagName, 'BLOCKQUOTE');
  assert.equal(root.children[1].querySelectorAll('ul li').length, 2);
  assert.equal(root.children[2].tagName, 'P');
  assert.equal(root.children[2].textContent, '뒤 문장');
});

test('never parses HTML inside blockquotes and ignores > inside code fences', () => {
  const root = makeRoot();
  renderReply(root, [
    '> <script>alert(1)</script> <img src=x onerror=alert(1)>',
    '```',
    '> 코드 안의 인용 기호',
    '```',
  ].join('\n'));
  assert.equal(root.querySelector('script'), null);
  assert.equal(root.querySelector('img'), null);
  assert.equal(root.querySelectorAll('blockquote').length, 1);
  assert.match(root.querySelector('blockquote')?.textContent ?? '', /<script>alert\(1\)<\/script>/);
  assert.equal(root.querySelector('pre code')?.textContent, '> 코드 안의 인용 기호');
});

test('caps nested blockquote depth without recursion hazards', () => {
  const root = makeRoot();
  const t0 = Date.now();
  renderReply(root, '> '.repeat(2000) + '깊은 인용');
  assert.ok(Date.now() - t0 < 500);
  const quotes = root.querySelectorAll('blockquote');
  assert.ok(quotes.length > 0 && quotes.length <= 6);
  assert.match(root.textContent, /깊은 인용/);
});
