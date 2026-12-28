import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountDevUI } from '../public/devui.js';

function setupDom() {
  const dom = new JSDOM(`<!doctype html><html lang="ko"><head></head><body><main>
    <section id="room"><div class="columns"><aside>
      <form id="compose"><textarea id="composeText">keep me</textarea></form>
    </aside></div></section></main></body></html>`, { url: 'http://127.0.0.1:3000/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  return dom;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('mountDevUI', () => {
  let calls;
  beforeEach(() => {
    setupDom();
    calls = [];
    globalThis.confirm = () => true;
    globalThis.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ url, method: opts.method, body });
      return { ok: true, status: 200, json: async () => ({ ok: true, action: body.action }) };
    };
  });

  it('skips remote mode and removes mounted panel when switching to remote', () => {
    assert.equal(mountDevUI({ remote: true, projectId: 'p1' }), null);
    assert.equal(document.getElementById('devTools'), null);
    assert.ok(mountDevUI({ remote: false, projectId: 'p1' }));
    assert.equal(mountDevUI({ remote: true, projectId: 'p1' }), null);
    assert.equal(document.getElementById('devTools'), null);
  });

  it('mounts idempotently after compose, preserves compose textarea, and uses no inline styles', () => {
    const p1 = mountDevUI({ remote: false, projectId: 'p1' });
    const p2 = mountDevUI({ remote: false, projectId: 'p2' });
    assert.equal(p1, p2);
    assert.equal(document.querySelectorAll('#devTools').length, 1);
    const compose = document.getElementById('compose');
    assert.ok(compose.compareDocumentPosition(p1) & globalThis.window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(document.querySelector('textarea').id, 'composeText');
    assert.equal(document.getElementById('composeText').value, 'keep me');
    assert.equal(p1.querySelectorAll('[style]').length, 0);
    assert.match(p1.textContent, /신뢰할 수 있는/);
  });

  it('reads and edits with exact schema and confirmation guard', async () => {
    const hash = 'a'.repeat(64);
    globalThis.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push(body);
      if (body.action === 'read') return { ok: true, status: 200, json: async () => ({ ok: true, action: 'read', path: 'src/a.js', text: 'old', hash, bytes: 3 }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, action: 'edit', path: 'src/a.js', hash: 'b'.repeat(64), bytes: 3, changed: true }) };
    };
    mountDevUI({ remote: false, projectId: 'proj1' });
    document.getElementById('devPath').value = 'src/a.js';
    document.getElementById('devRead').click();
    await flush();
    assert.deepEqual(calls[0], { projectId: 'proj1', action: 'read', path: 'src/a.js' });
    document.getElementById('devText').value = 'new';
    globalThis.confirm = () => false;
    document.getElementById('devSave').click();
    await flush();
    assert.equal(calls.length, 1);
    globalThis.confirm = () => true;
    document.getElementById('devSave').click();
    await flush();
    assert.deepEqual(calls[1], { projectId: 'proj1', action: 'edit', path: 'src/a.js', text: 'new', expectedHash: hash });
  });

  it('handles branches, commit, push, PR, preview, XSS safety, and errors', async () => {
    globalThis.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push(body);
      if (body.action === 'branch.create') return { ok: true, status: 200, json: async () => ({ ok: true, name: 'feat', branch: 'feat', branches: ['main', 'feat'] }) };
      if (body.action === 'git.pr') return { ok: true, status: 200, json: async () => ({ ok: true, url: 'javascript:alert(1)' }) };
      if (body.action === 'preview.start') return { ok: true, status: 200, json: async () => ({ ok: true, running: true, url: 'http://127.0.0.1:4173/', logs: '<img src=x onerror=1>' }) };
      if (body.action === 'preview.stop') return { ok: false, status: 400, json: async () => ({ error: '<script>bad()</script>' }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, branch: 'feat', commit: 'abc1234', remote: 'origin', running: false, logs: '' }) };
    };
    mountDevUI({ remote: false, projectId: 'p9' });
    document.getElementById('devBranchName').value = 'feat';
    document.getElementById('devBranchCreate').click();
    await flush();
    document.getElementById('devBranchSwitch').click();
    await flush();
    document.getElementById('devCommitFiles').value = 'a.js, b.js';
    document.getElementById('devCommitMsg').value = 'fix';
    document.getElementById('devCommit').click();
    await flush();
    document.getElementById('devUpstream').checked = true;
    document.getElementById('devPush').click();
    await flush();
    document.getElementById('devPrTitle').value = 'Add feature';
    document.getElementById('devPrBody').value = 'details';
    document.getElementById('devPrDraft').checked = true;
    document.getElementById('devPr').click();
    await flush();
    document.getElementById('devPort').value = '4173';
    document.getElementById('devPreviewStart').click();
    await flush();
    document.getElementById('devPreviewStatus').click();
    await flush();
    document.getElementById('devPreviewStop').click();
    await flush();

    assert.deepEqual(calls[0], { projectId: 'p9', action: 'branch.create', name: 'feat', checkout: true });
    assert.deepEqual(calls[1], { projectId: 'p9', action: 'branch.switch', name: 'feat' });
    assert.deepEqual(calls[2], { projectId: 'p9', action: 'git.commit', files: ['a.js', 'b.js'], message: 'fix' });
    assert.deepEqual(calls[3], { projectId: 'p9', action: 'git.push', remote: 'origin', setUpstream: true });
    assert.deepEqual(calls[4], { projectId: 'p9', action: 'git.pr', title: 'Add feature', body: 'details', draft: true });
    assert.deepEqual(calls[5], { projectId: 'p9', action: 'preview.start', port: 4173 });
    assert.deepEqual(calls[6], { projectId: 'p9', action: 'preview.status' });
    assert.deepEqual(calls[7], { projectId: 'p9', action: 'preview.stop' });
    assert.equal(document.querySelector('#devPrLink a'), null);
    assert.equal(document.querySelectorAll('#devPreviewLogs img').length, 0);
    assert.equal(document.querySelector('.dev-error').textContent, '<script>bad()</script>');
    assert.equal(document.querySelectorAll('.dev-error script').length, 0);
  });
});
