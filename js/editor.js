/* A small rich-text editor that reads and writes Markdown. Each line is one block. */
function createEditor(root, onChange) {
  const LEAF = 'p,h1,h2,h3,li,blockquote,pre,hr';
  const ZW = '\u200B';
  const SAFE_URL = /^(https?:\/\/|mailto:)/i;
  let past = [], future = [], lastPush = 0;

  /* ---------- Markdown to HTML ---------- */
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function inline(text) {
    const re = /\\([\\`*~\[\]#>\-.])|`([^`]+)`|\*\*((?:\\.|[^\\])+?)\*\*(?!\*)|~~((?:\\.|[^\\])+?)~~|\*((?:\\.|[^\\*])+?)\*|\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)/g;
    let out = '', last = 0, m;
    const found = [];
    while ((m = re.exec(text))) found.push(m);   // collect first: inline() recurses
    for (m of found) {
      out += esc(text.slice(last, m.index));
      last = m.index + m[0].length;
      if (m[1]) out += esc(m[1]);
      else if (m[2]) out += `<code>${esc(m[2])}</code>`;
      else if (m[3]) out += `<strong>${inline(m[3])}</strong>`;
      else if (m[4]) out += `<s>${inline(m[4])}</s>`;
      else if (m[5]) out += `<em>${inline(m[5])}</em>`;
      else if (SAFE_URL.test(m[7])) out += `<a href="${esc(m[7])}" target="_blank" rel="noopener">${inline(m[6])}</a>`;
      else out += esc(m[0]);
    }
    return out + esc(text.slice(last));
  }

  const LISTS = ['ul', 'ol', 'check'];
  const depth = spaces => Math.min(4, Math.floor(spaces.length / 2));

  function parse(md) {
    const lines = md.split('\n'), blocks = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let m;
      if (line.startsWith('```')) {
        const code = [];
        while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
        blocks.push({ type: 'pre', html: esc(code.join('\n')) });
      } else if ((m = line.match(/^(#{1,3}) (.*)/))) blocks.push({ type: 'h' + m[1].length, html: inline(m[2]) });
      else if (line === '---') blocks.push({ type: 'hr', html: '' });
      else if ((m = line.match(/^( *)[-*] \[([ xX])\] ?(.*)/))) blocks.push({ type: 'check', indent: depth(m[1]), checked: m[2] !== ' ', html: inline(m[3]) });
      else if ((m = line.match(/^( *)[-*] (.*)/))) blocks.push({ type: 'ul', indent: depth(m[1]), html: inline(m[2]) });
      else if ((m = line.match(/^( *)\d+\. (.*)/))) blocks.push({ type: 'ol', indent: depth(m[1]), html: inline(m[2]) });
      else if ((m = line.match(/^> ?(.*)/))) blocks.push({ type: 'quote', html: inline(m[1]) });
      else blocks.push({ type: 'p', html: inline(line) });
    }
    return blocks;
  }

  /* ---------- blocks to DOM and back ---------- */
  function render(blocks) {
    root.textContent = '';
    let list = null, kind = '', counts = [];
    for (const b of blocks.length ? blocks : [{ type: 'p', html: '' }]) {
      let el;
      if (LISTS.includes(b.type)) {
        if (kind !== b.type) {
          list = document.createElement(b.type === 'ol' ? 'ol' : 'ul');
          if (b.type === 'check') list.className = 'check';
          root.append(list);
          kind = b.type;
        }
        el = list.appendChild(document.createElement('li'));
        if (b.type === 'check') el.dataset.checked = !!b.checked;
        const level = b.indent || 0;
        if (level) el.dataset.indent = level;
        counts.length = level + 1;
        counts[level] = b.type === 'ol' ? (counts[level] || 0) + 1 : 0;
        if (b.type === 'ol') el.value = counts[level];
      } else {
        kind = '';
        counts = [];
        el = root.appendChild(document.createElement(b.type === 'quote' ? 'blockquote' : b.type));
      }
      if (b.type === 'hr') { el.contentEditable = 'false'; continue; }
      el.innerHTML = b.html;
      if (!el.textContent || (b.type === 'pre' && el.textContent.endsWith('\n'))) {
        if (!el.querySelector('br')) el.append(document.createElement('br'));
      }
    }
    markBlank();
  }

  const leaves = () => [...root.querySelectorAll(LEAF)];

  function typeOf(el) {
    if (el.tagName === 'LI') {
      const list = el.parentElement;
      return list.classList.contains('check') ? 'check' : list.tagName === 'OL' ? 'ol' : 'ul';
    }
    return el.tagName === 'BLOCKQUOTE' ? 'quote' : el.tagName.toLowerCase();
  }

  const snapshot = () => leaves().map(el => ({ type: typeOf(el), html: el.innerHTML, checked: el.dataset.checked === 'true', indent: Number(el.dataset.indent) || 0 }));

  /* Wrap anything the browser left outside a proper block. */
  function normalize() {
    if (root.querySelector('span, font, [style]')) {
      const at = saveCaret();
      root.querySelectorAll('[style]').forEach(el => el.removeAttribute('style'));
      root.querySelectorAll('span, font').forEach(el => el.replaceWith(...el.childNodes));
      restoreCaret(at);
    }
    let loose = null;
    const stray = [...root.childNodes].some(n => !(n.nodeType === 1 && n.matches('p,h1,h2,h3,ul,ol,blockquote,pre,hr')));
    if (!stray && root.firstChild) return;
    const caret = saveCaret();
    for (const node of [...root.childNodes]) {
      if (node.nodeType === 1 && node.matches('p,h1,h2,h3,ul,ol,blockquote,pre,hr')) { loose = null; continue; }
      if (node.nodeName === 'DIV') {
        const p = document.createElement('p');
        p.append(...node.childNodes);
        node.replaceWith(p);
        loose = null;
        continue;
      }
      if (!loose) { loose = document.createElement('p'); node.before(loose); }
      loose.append(node);
    }
    if (!root.firstChild) root.innerHTML = '<p><br></p>';
    restoreCaret(caret);
  }

  function textOf(node) {
    if (node.nodeType === 3) {
      return node.data.replaceAll(ZW, '').replace(/\u00a0/g, ' ').replace(/[\\`*~\[\]]/g, '\\$&');
    }
    if (node.nodeName === 'BR') return '\n';
    const inner = [...node.childNodes].map(textOf).join('');
    const wrap = mark => inner.trim()
      ? inner.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, a, b, c) => a + mark + b + mark + c)
      : inner;
    switch (node.nodeName) {
      case 'STRONG': case 'B': return wrap('**');
      case 'EM': case 'I': return wrap('*');
      case 'S': case 'STRIKE': case 'DEL': return wrap('~~');
      case 'CODE': return inner ? '`' + node.textContent.replaceAll(ZW, '') + '`' : '';
      case 'A': return SAFE_URL.test(node.getAttribute('href')) ? `[${inner}](${node.getAttribute('href')})` : inner;
      default: return inner;
    }
  }

  function toMarkdown() {
    let counts = [];
    return leaves().map(el => {
      const type = typeOf(el);
      const level = Number(el.dataset.indent) || 0;
      if (LISTS.includes(type)) {
        counts.length = level + 1;
        counts[level] = type === 'ol' ? (counts[level] || 0) + 1 : 0;
      } else counts = [];
      const pad = '  '.repeat(level);
      const n = counts[level];
      if (type === 'hr') return '---';
      if (type === 'pre') return '```\n' + el.textContent.replaceAll(ZW, '').replace(/\n$/, '') + '\n```';
      let text = [...el.childNodes].map(textOf).join('').replace(/\n+$/, '');
      const prefix = { h1: '# ', h2: '## ', h3: '### ', ul: '- ', ol: n + '. ', quote: '> ', p: '' };
      if (type === 'check') return `${pad}- [${el.dataset.checked === 'true' ? 'x' : ' '}] ${text.replace(/\n/g, ' ')}`;
      if (type === 'p') {
        return text.split('\n').map(l => l.replace(/^( *)(#{1,3} |- |>|---$)/, '$1\\$2').replace(/^( *\d+)\. /, '$1\\. ')).join('\n');
      }
      return text.split('\n').map(l => pad + prefix[type] + l).join('\n');
    }).join('\n');
  }

  /* ---------- caret ---------- */
  function range() {
    const s = getSelection();
    if (!s.rangeCount) return null;
    const r = s.getRangeAt(0);
    return root.contains(r.commonAncestorContainer) ? r : null;
  }

  function blockAt(node) {
    const el = (node.nodeType === 1 ? node : node.parentElement)?.closest(LEAF);
    return el && root.contains(el) ? el : null;
  }

  function offsetIn(block, node, offset) {
    const r = document.createRange();
    r.selectNodeContents(block);
    r.setEnd(node, offset);
    return r.toString().replaceAll(ZW, '').length;
  }

  function saveCaret() {
    const r = range();
    const block = r && blockAt(r.startContainer);
    if (!block) return null;
    return { index: leaves().indexOf(block), offset: offsetIn(block, r.startContainer, r.startOffset) };
  }

  function select(node, offset) {
    getSelection().collapse(node, offset);
  }

  function restoreCaret(pos) {
    if (!pos) return;
    const all = leaves();
    let block = all[Math.min(pos.index, all.length - 1)];
    if (!block) return;
    if (block.tagName === 'HR') block = all[pos.index + 1] || all[pos.index - 1] || block;
    let left = pos.offset;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let node, last = null;
    while ((node = walker.nextNode())) {
      let real = 0, i = 0;
      while (i < node.length && real < left) { if (node.data[i] !== ZW) real++; i++; }
      if (real === left) return select(node, i);
      left -= real;
      last = node;
    }
    last ? select(last, last.length) : select(block, 0);
  }

  /* ---------- history ---------- */
  const state = () => ({ blocks: snapshot(), caret: saveCaret() });

  function remember(force) {
    if (!force && Date.now() - lastPush < 600) return;
    past.push(state());
    if (past.length > 100) past.shift();
    future = [];
    lastPush = Date.now();
  }

  function step(from, to) {
    if (!from.length) return;
    to.push(state());
    const s = from.pop();
    render(s.blocks);
    restoreCaret(s.caret);
    lastPush = 0;
    changed();
  }

  function markBlank() {
    root.classList.toggle('blank', !root.textContent.replaceAll(ZW, '') && !root.querySelector('li,hr,pre,h1,h2,h3,blockquote'));
  }

  function changed() {
    markBlank();
    onChange(toMarkdown());
  }

  function rebuild(blocks, caret) {
    render(blocks);
    root.focus();
    restoreCaret(caret);
    changed();
  }

  /* ---------- commands ---------- */
  function setBlock(type) {
    let r = range();
    if (!r) { root.focus(); restoreCaret({ index: leaves().length - 1, offset: 1e9 }); r = range(); }
    const all = leaves();
    const start = all.indexOf(blockAt(r.startContainer));
    const end = all.indexOf(blockAt(r.endContainer));
    const from = start < 0 ? 0 : start, to = end < 0 ? from : end;
    remember(true);
    const caret = saveCaret();
    const blocks = snapshot();
    const picked = blocks.slice(from, to + 1).filter(b => b.type !== 'hr');
    const next = picked.every(b => b.type === type) ? 'p' : type;
    for (const b of picked) {
      const holder = document.createElement('div');
      holder.innerHTML = b.html;
      if (next === 'pre') b.html = esc(holder.textContent);
      else if (b.type === 'pre') b.html = b.html.replace(/\n/g, '<br>');
      b.type = next;
      b.checked = false;
    }
    rebuild(blocks, caret);
  }

  function insertDivider() {
    if (!range()) { root.focus(); restoreCaret({ index: leaves().length - 1, offset: 1e9 }); }
    const caret = saveCaret();
    remember(true);
    const blocks = snapshot();
    const empty = !leaves()[caret.index].textContent.replaceAll(ZW, '');
    blocks.splice(empty ? caret.index : caret.index + 1, empty ? 1 : 0, { type: 'hr', html: '' }, { type: 'p', html: '' });
    rebuild(blocks, { index: caret.index + (empty ? 1 : 2), offset: 0 });
  }

  function format(command) {
    if (!range()) return;
    remember(true);
    if (command === 'code') {
      const r = range();
      if (r.collapsed) return;
      const code = document.createElement('code');
      code.textContent = r.toString();
      r.deleteContents();
      r.insertNode(code);
    } else {
      document.execCommand(command);
    }
    changed();
  }

  function link(url, saved) {
    if (!saved) return;
    if (!/^[a-z]+:/i.test(url)) url = 'https://' + url;
    if (!SAFE_URL.test(url)) return;
    root.focus();
    getSelection().removeAllRanges();
    getSelection().addRange(saved);
    remember(true);
    const a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = saved.toString() || url;
    saved.deleteContents();
    saved.insertNode(a);
    const after = document.createTextNode(ZW);
    a.after(after);
    select(after, 1);
    changed();
  }

  function removeAcross() {
    const r = range();
    if (!r || r.collapsed) return false;
    const all = leaves();
    const hit = all.filter(el => r.intersectsNode(el));
    const first = blockAt(r.startContainer) || hit[0];
    const last = blockAt(r.endContainer) || hit[hit.length - 1];
    if (!first || first === last) return false;
    const from = all.indexOf(first), to = all.indexOf(last);
    const offset = blockAt(r.startContainer) ? offsetIn(first, r.startContainer, r.startOffset) : 0;
    const part = (block, set) => {
      const piece = document.createRange();
      piece.selectNodeContents(block);
      set(piece);
      const holder = document.createElement('div');
      holder.append(piece.cloneContents());
      return holder.textContent ? holder.innerHTML.replace(/<br>$/, '') : '';
    };
    const head = blockAt(r.startContainer) ? part(first, p => p.setEnd(r.startContainer, r.startOffset)) : '';
    const tail = blockAt(r.endContainer) ? part(last, p => p.setStart(r.endContainer, r.endOffset)) : '';
    remember(true);
    const blocks = snapshot();
    const merged = { ...blocks[from], html: head + tail };
    if (merged.type === 'hr') merged.type = 'p';
    blocks.splice(from, to - from + 1, merged);
    rebuild(blocks, { index: from, offset });
    return true;
  }

  function indent(by) {
    const r = range();
    if (!r) return false;
    const all = leaves();
    const a = all.indexOf(blockAt(r.startContainer)), z = all.indexOf(blockAt(r.endContainer));
    if (a < 0) return false;
    const blocks = snapshot();
    let moved = false;
    const caret = saveCaret();
    for (let i = a; i <= Math.max(a, z); i++) {
      const b = blocks[i];
      if (!LISTS.includes(b.type)) continue;
      const above = blocks[i - 1];
      const max = above && LISTS.includes(above.type) ? Math.min(4, above.indent + 1) : 0;
      const next = Math.max(0, by > 0 ? Math.min(max, b.indent + by) : b.indent + by);
      if (next !== b.indent) { b.indent = next; moved = true; }
    }
    if (moved) { remember(true); rebuild(blocks, caret); }
    return moved;
  }

  /* "/" menu support: the text after a slash, and a way to apply a choice. */
  function slashQuery() {
    const r = range();
    const block = r && r.collapsed && blockAt(r.startContainer);
    if (!block || typeOf(block) === 'pre') return null;
    const before = block.textContent.replaceAll(ZW, '').slice(0, offsetIn(block, r.startContainer, r.startOffset));
    const m = before.match(/(?:^|\s)\/([a-z0-9 ]{0,12})$/i);
    if (!m) return null;
    const box = r.getClientRects()[0] || block.getBoundingClientRect();
    return { query: m[1].toLowerCase(), left: box.left, top: box.top, bottom: box.bottom };
  }

  function applySlash(type) {
    const found = slashQuery();
    if (!found) return;
    const caret = saveCaret();
    remember(true);
    const block = leaves()[caret.index];
    const start = caret.offset - found.query.length - 1;
    const cut = document.createRange();
    const end = range();
    restoreCaret({ index: caret.index, offset: start });
    const from = range();
    cut.setStart(from.startContainer, from.startOffset);
    cut.setEnd(end.startContainer, end.startOffset);
    cut.deleteContents();
    const blocks = snapshot();
    const b = blocks[caret.index];
    b.html = block.textContent.replaceAll(ZW, '') ? block.innerHTML : '';
    if (type === 'hr') {
      const empty = !b.html;
      blocks.splice(empty ? caret.index : caret.index + 1, empty ? 1 : 0, { type: 'hr', html: '' }, { type: 'p', html: '' });
      return rebuild(blocks, { index: caret.index + (empty ? 1 : 2), offset: 0 });
    }
    if (type === 'pre') b.html = esc(block.textContent.replaceAll(ZW, ''));
    b.type = type;
    b.checked = false;
    rebuild(blocks, { index: caret.index, offset: start });
  }

  function unlink(a) {
    remember(true);
    a.replaceWith(...a.childNodes);
    changed();
  }

  function enter() {
    let r = range();
    if (!r) return;
    remember(true);
    if (!r.collapsed) { if (!removeAcross()) { r.deleteContents(); normalize(); } r = range(); }
    const block = blockAt(r.startContainer);
    if (!block) return;
    const index = leaves().indexOf(block);
    const type = typeOf(block);
    const text = block.textContent.replaceAll(ZW, '');
    const blocks = snapshot();

    if (type === 'pre') {
      const at = offsetIn(block, r.startContainer, r.startOffset);
      if (at >= text.length && text.endsWith('\n')) {
        blocks[index].html = esc(text.replace(/\n+$/, ''));
        blocks.splice(index + 1, 0, { type: 'p', html: '' });
        return rebuild(blocks, { index: index + 1, offset: 0 });
      }
      blocks[index].html = esc(text.slice(0, at) + '\n' + text.slice(at));
      return rebuild(blocks, { index, offset: at + 1 });
    }
    if (type === 'p' && text === '---') {
      blocks.splice(index, 1, { type: 'hr', html: '' }, { type: 'p', html: '' });
      return rebuild(blocks, { index: index + 1, offset: 0 });
    }
    if (type === 'p' && text === '```') {
      blocks[index] = { type: 'pre', html: '' };
      return rebuild(blocks, { index, offset: 0 });
    }
    if (!text && blocks[index].indent) return indent(-1);
    if (!text && type !== 'p') {
      blocks[index] = { type: 'p', html: '' };
      return rebuild(blocks, { index, offset: 0 });
    }
    const rest = document.createRange();
    rest.selectNodeContents(block);
    rest.setStart(r.startContainer, r.startOffset);
    const holder = document.createElement('div');
    holder.append(rest.extractContents());
    blocks[index].html = block.innerHTML;
    const nextType = /^h[123]$/.test(type) ? 'p' : type;
    blocks.splice(index + 1, 0, { type: nextType, indent: blocks[index].indent, html: holder.textContent ? holder.innerHTML : '' });
    rebuild(blocks, { index: index + 1, offset: 0 });
  }

  /* Backspace at the start of a line, or Delete at its end. */
  function join(forward) {
    const r = range();
    if (!r || !r.collapsed) return false;
    const block = blockAt(r.startContainer);
    if (!block) return false;
    const at = offsetIn(block, r.startContainer, r.startOffset);
    const length = block.textContent.replaceAll(ZW, '').length;
    if (forward ? at < length : at > 0) return false;

    let index = leaves().indexOf(block);
    const blocks = snapshot();
    if (!forward && blocks[index].indent) return indent(-1) || true;
    if (!forward && blocks[index].type !== 'p') {
      remember(true);
      blocks[index] = { type: 'p', html: blocks[index].type === 'pre' ? blocks[index].html.replace(/\n/g, '<br>') : blocks[index].html };
      rebuild(blocks, { index, offset: 0 });
      return true;
    }
    if (forward) index++;
    if (index <= 0 || index >= blocks.length) return true;
    remember(true);
    if (blocks[index - 1].type === 'hr') {
      blocks.splice(index - 1, 1);
      rebuild(blocks, { index: index - 1, offset: 0 });
    } else if (blocks[index].type === 'hr') {
      blocks.splice(index, 1);
      rebuild(blocks, { index: index - 1, offset: 1e9 });
    } else {
      const prev = leaves()[index - 1];
      const offset = prev.textContent.replaceAll(ZW, '').length;
      const trim = h => h.replace(/<br>$/, '');
      blocks[index - 1].html = trim(blocks[index - 1].html) + trim(blocks[index].html);
      blocks.splice(index, 1);
      rebuild(blocks, { index: index - 1, offset });
    }
    return true;
  }

  /* ---------- Markdown shortcuts as you type ---------- */
  function shortcuts(typed) {
    const r = range();
    const block = r && blockAt(r.startContainer);
    if (!block || typeOf(block) === 'pre') return;

    if (typed === ' ' && ['p', 'ul'].includes(typeOf(block))) {
      const at = offsetIn(block, r.startContainer, r.startOffset);
      const before = block.textContent.replaceAll(ZW, '').slice(0, at).replace(/\u00a0/g, ' ');
      const map = { '# ': 'h1', '## ': 'h2', '### ': 'h3', '- ': 'ul', '* ': 'ul', '1. ': 'ol', '> ': 'quote', '[] ': 'check', '[ ] ': 'check', '[x] ': 'check' };
      const type = map[before];
      if (!type) return;
      remember(true);
      const index = leaves().indexOf(block);
      const cut = document.createRange();
      cut.selectNodeContents(block);
      cut.setEnd(r.startContainer, r.startOffset);
      cut.deleteContents();
      const blocks = snapshot();
      blocks[index] = { type, indent: blocks[index].indent, html: block.textContent ? block.innerHTML : '', checked: before === '[x] ' };
      rebuild(blocks, { index, offset: 0 });
      return;
    }

    const node = r.startContainer;
    if (node.nodeType !== 3 || node.parentElement.closest('code') || !'*`~'.includes(typed)) return;
    const head = node.data.slice(0, r.startOffset);
    const rules = [
      [/\*\*([^*]+)\*\*$/, 'strong'], [/~~([^~]+)~~$/, 's'],
      [/(?<!\*)\*([^*\s](?:[^*]*[^*\s])?)\*$/, 'em'], [/`([^`]+)`$/, 'code']
    ];
    for (const [re, tag] of rules) {
      const m = head.match(re);
      if (!m) continue;
      remember(true);
      const found = document.createRange();
      found.setStart(node, m.index);
      found.setEnd(node, r.startOffset);
      found.deleteContents();
      const el = document.createElement(tag);
      el.textContent = m[1];
      found.insertNode(el);
      const after = document.createTextNode(ZW);   // lets the caret leave the formatting
      el.after(after);
      select(after, 1);
      return;
    }
  }

  /* ---------- events ---------- */
  root.addEventListener('beforeinput', e => {
    const t = e.inputType;
    const replacing = t.startsWith('delete') || t === 'insertText' || t === 'insertReplacementText';
    if (replacing && removeAcross()) {
      e.preventDefault();
      if (t === 'insertText' && e.data) document.execCommand('insertText', false, e.data);
    }
    else if (t === 'insertParagraph') { e.preventDefault(); enter(); }
    else if (t === 'historyUndo') { e.preventDefault(); step(past, future); }
    else if (t === 'historyRedo') { e.preventDefault(); step(future, past); }
    else if (t === 'deleteContentBackward' && join(false)) e.preventDefault();
    else if (t === 'deleteContentForward' && join(true)) e.preventDefault();
    else remember();
  });

  root.addEventListener('input', e => {
    normalize();
    if (e.inputType === 'insertText' && e.data) shortcuts(e.data.slice(-1));
    changed();
  });

  root.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (e.defaultPrevented) return;
    if (e.key === 'Tab' && !mod) {
      const block = range() && blockAt(range().startContainer);
      if (!block) return;
      if (typeOf(block) === 'pre') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
      else if (LISTS.includes(typeOf(block)) && (!e.shiftKey || block.dataset.indent)) { e.preventDefault(); indent(e.shiftKey ? -1 : 1); }
      return;
    }
    if (mod && key === 'z') { e.preventDefault(); e.shiftKey ? step(future, past) : step(past, future); }
    else if (mod && key === 'y') { e.preventDefault(); step(future, past); }
    else if (mod && e.key === 'Enter') {
      const block = range() && blockAt(range().startContainer);
      if (block && typeOf(block) === 'check') {
        e.preventDefault();
        remember(true);
        block.dataset.checked = block.dataset.checked !== 'true';
        changed();
      }
    }
  });

  root.addEventListener('mousedown', e => {
    const li = e.target.closest('ul.check > li');
    if (li && e.clientX - li.getBoundingClientRect().left < 24) {
      e.preventDefault();
      remember(true);
      li.dataset.checked = li.dataset.checked !== 'true';
      changed();
    }
  });

  root.addEventListener('click', e => {
    const a = e.target.closest('a');
    if (a && (e.ctrlKey || e.metaKey)) window.open(a.href, '_blank', 'noopener');
  });

  root.addEventListener('paste', e => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (!text || !range()) return;
    remember(true);
    const inCode = typeOf(blockAt(range().startContainer) || root) === 'pre';
    if (inCode || !text.includes('\n')) {
      document.execCommand('insertText', false, text);
      return;
    }
    if (!removeAcross()) { range().deleteContents(); normalize(); }
    const caret = saveCaret();
    const blocks = snapshot();
    const added = parse(text);
    const empty = !leaves()[caret.index].textContent.replaceAll(ZW, '');
    const at = empty ? caret.index : caret.index + 1;
    blocks.splice(at, empty ? 1 : 0, ...added);
    rebuild(blocks, { index: at + added.length - 1, offset: 1e9 });
  });

  root.addEventListener('drop', e => e.preventDefault());

  return {
    load(md, keepCaret) {
      const caret = keepCaret ? saveCaret() : null;
      past = []; future = []; lastPush = 0;
      render(parse(md));
      restoreCaret(caret);
    },
    indent, slashQuery, applySlash, unlink,
    linkAtCaret: () => { const r = range(); return r ? (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).closest('a') : null; },
    setBlock, insertDivider, format, link,
    selection: () => range()?.cloneRange() ?? null,
    currentType: () => { const r = range(); const b = r && blockAt(r.startContainer); return b ? typeOf(b) : ''; }
  };
}
