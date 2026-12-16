const LABELS = {
  copy: '복사',
  copied: '복사됨',
  failed: '복사 실패',
  code: '코드',
  copyAria: '코드 복사',
};

const MAX_QUOTE_DEPTH = 6;

// Review and discussion tags at the start of a line become labels and always start a new paragraph.
const TAG = /^(?:\*\*)?\[(충족|미충족|미확인|결정|쟁점|해결)\](?:\*\*)?\s*/;

// Local file links from CLIs point at a temporary workspace; only the name is useful.
const FILE_LINK = /\[([^\]`\n]+)\]\(file:\/\/[^)\s]*\)/g;

function appendTagged(el, source, doc) {
  const text = source.replace(FILE_LINK, '`$1`');
  const tag = text.match(TAG);
  if (tag) {
    const mark = doc.createElement('span');
    mark.className = `verdict is-${tag[1]}`;
    appendText(mark, tag[1], doc);
    el.append(mark, ' ');
  }
  appendInline(el, tag ? text.slice(tag[0].length) : text, doc);
}

function appendText(el, str, doc) {
  if (str) el.appendChild(doc.createTextNode(str));
}

function appendInline(el, text, doc) {
  let i = 0;
  while (i < text.length) {
    const codeAt = text.indexOf('`', i);
    const boldAt = text.indexOf('**', i);
    const useCode = codeAt !== -1 && (boldAt === -1 || codeAt < boldAt);
    const next = useCode ? codeAt : boldAt;
    if (next === -1) {
      appendText(el, text.slice(i), doc);
      break;
    }
    appendText(el, text.slice(i, next), doc);
    if (useCode) {
      const end = text.indexOf('`', next + 1);
      if (end === -1) {
        appendText(el, text.slice(next), doc);
        break;
      }
      const code = doc.createElement('code');
      appendText(code, text.slice(next + 1, end), doc);
      el.appendChild(code);
      i = end + 1;
    } else {
      const end = text.indexOf('**', next + 2);
      if (end === -1 || end === next + 2) {
        appendText(el, '**', doc);
        i = next + 2;
        continue;
      }
      const strong = doc.createElement('strong');
      appendInline(strong, text.slice(next + 2, end), doc);
      el.appendChild(strong);
      i = end + 2;
    }
  }
}

function parseHeading(line) {
  let level = 0;
  while (level < 6 && line[level] === '#') level++;
  return level > 0 && line[level] === ' ' ? { level, text: line.slice(level + 1).trim() } : null;
}

function parseUnordered(line) {
  const t = line.trimStart();
  return t.startsWith('- ') || t.startsWith('* ') ? t.slice(2) : null;
}

function parseOrdered(line) {
  const t = line.trimStart();
  let j = 0;
  while (j < t.length && t[j] >= '0' && t[j] <= '9') j++;
  return j > 0 && t[j] === '.' && t[j + 1] === ' ' ? t.slice(j + 2) : null;
}

function parseQuote(line) {
  const t = line.trimStart();
  if (!t.startsWith('>')) return null;
  return t[1] === ' ' ? t.slice(2) : t.slice(1);
}

function createCodeBlock(doc, codeText, lang) {
  const wrap = doc.createElement('div');
  const bar = doc.createElement('div');
  const label = doc.createElement('span');
  appendText(label, lang || LABELS.code, doc);
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.setAttribute('aria-label', LABELS.copyAria);
  appendText(btn, LABELS.copy, doc);
  btn.addEventListener('click', async () => {
    const clip = doc.defaultView?.navigator?.clipboard ?? globalThis.navigator?.clipboard;
    try {
      if (!clip?.writeText) throw new Error('clipboard unavailable');
      await clip.writeText(codeText);
      btn.replaceChildren(doc.createTextNode(LABELS.copied));
    } catch {
      btn.replaceChildren(doc.createTextNode(LABELS.failed));
    }
  });
  bar.append(label, btn);
  const pre = doc.createElement('pre');
  const code = doc.createElement('code');
  appendText(code, codeText, doc);
  pre.appendChild(code);
  wrap.append(bar, pre);
  return wrap;
}

function renderBlocks(parent, lines, doc, depth = 0) {
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) { i++; continue; }
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const buf = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith('```'); i++) buf.push(lines[i]);
      if (i < lines.length) i++;
      parent.appendChild(createCodeBlock(doc, buf.join('\n'), lang));
      continue;
    }
    if (depth < MAX_QUOTE_DEPTH && parseQuote(lines[i]) !== null) {
      const buf = [];
      for (; i < lines.length && parseQuote(lines[i]) !== null; i++) buf.push(parseQuote(lines[i]));
      const quote = doc.createElement('blockquote');
      renderBlocks(quote, buf, doc, depth + 1);
      parent.appendChild(quote);
      continue;
    }
    const heading = parseHeading(trimmed);
    if (heading) {
      const h = doc.createElement(`h${heading.level}`);
      appendInline(h, heading.text, doc);
      parent.appendChild(h);
      i++;
      continue;
    }
    const isUl = parseUnordered(lines[i]) !== null;
    if (isUl || parseOrdered(lines[i]) !== null) {
      const list = doc.createElement(isUl ? 'ul' : 'ol');
      const parse = isUl ? parseUnordered : parseOrdered;
      for (; i < lines.length && parse(lines[i]) !== null; i++) {
        const li = doc.createElement('li');
        appendTagged(li, parse(lines[i]), doc);
        list.appendChild(li);
      }
      parent.appendChild(list);
      continue;
    }
    const para = [];
    while (
      i < lines.length && lines[i].trim() && !(para.length && TAG.test(lines[i].trim())) && !lines[i].trim().startsWith('```') &&
      !(depth < MAX_QUOTE_DEPTH && parseQuote(lines[i]) !== null) &&
      !parseHeading(lines[i].trim()) && parseUnordered(lines[i]) === null && parseOrdered(lines[i]) === null
    ) para.push(lines[i++].trim());
    const p = doc.createElement('p');
    appendTagged(p, para.join(' '), doc);
    parent.appendChild(p);
  }
}

export function renderReply(parent, text) {
  const doc = parent.ownerDocument;
  const lines = String(text ?? '').replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
  renderBlocks(parent, lines, doc, 0);
}
