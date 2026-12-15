(() => {
  const $ = id => document.getElementById(id);
  const all = sel => document.querySelectorAll(sel);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const make = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };

  const FILTERS = [['all', 'All tasks'], ['today', 'Due today'], ['upcoming', 'Upcoming'], ['someday', 'Someday'], ['high', 'High priority'], ['done', 'Completed']];

  let data = Store.load() ?? welcome();
  for (const n of data.notes) if (n.title === 'Welcome to Margin') n.title = 'Welcome to Scribe';
  let view = Store.getPref('view', 'notes') === 'todos' ? 'todos' : 'notes';
  let currentId = Store.getPref('note', '');
  let todoFilter = Store.getPref('filter', 'all');
  if (!FILTERS.some(f => f[0] === todoFilter)) todoFilter = 'all';
  const chosenTasks = new Set(), heights = new Map();
  let bouncing = '', openDay = '', lastRun = null, wasComplete = null;
  let tag = '', query = '', saveTimer = null, undoFn = null, toastTimer = null;

  const alive = kind => data[kind].filter(x => !x.deleted && !x.gone);
  const note = () => alive('notes').find(n => n.id === currentId);
  const touch = (item, changes = {}) => Object.assign(item, changes, { changed: Date.now() });
  const isBlank = n => !n.title.trim() && !n.body.trim() && !n.pinned && !data.todos.some(t => t.note === n.id && !t.deleted && !t.gone);

  /* ---------- tags: a colour and an importance for each name ---------- */
  const COLOURS = ['Blue', 'Orange', 'Aqua', 'Yellow', 'Magenta', 'Green', 'Violet', 'Red'];
  const WEIGHTS = { 1: 'Low', 2: 'Normal', 3: 'High' };
  const cleanTag = v => v.trim().replace(/^#+/, '').replace(/,+$/, '').toLowerCase().slice(0, 30);

  const PRESETS = { personal: [4, 2], work: [0, 3] };   // colour, default priority

  function tagInfo(name) {
    let t = data.tags.find(x => x.id === name);
    if (t?.gone) touch(t, { gone: false });
    if (!t) {
      const used = COLOURS.map((_, i) => data.tags.filter(x => x.color === i).length);
      const [color, weight] = PRESETS[name] ?? [used.indexOf(Math.min(...used)), 2];
      t = { id: name, color, weight, updated: 0, changed: 0, deleted: 0, gone: false };
      data.tags.push(t);
    }
    return t;
  }
  const tagNames = () => [...new Set([...alive('notes'), ...alive('todos')].flatMap(x => x.tags))].sort();
  const dot = name => make('span', { className: 'dot c' + tagInfo(name).color });
  const allTags = () => [...new Set([...Object.keys(PRESETS), ...tagNames(), ...data.tags.filter(t => !t.gone).map(t => t.id)])];
  const chip = (name, extra = {}) => make('button', { type: 'button', ...extra, className: 'chip tag c' + tagInfo(name).color + (extra.className ? ' ' + extra.className : '') }, dot(name), name);
  const tagPriority = t => t.tags.length ? Math.max(...t.tags.map(n => tagInfo(n).weight)) : 2;
  const priorityOf = t => t.priority || tagPriority(t);
  const editor = createEditor($('editor'), md => edit({ body: md }));

  function welcome() {
    const now = Date.now();
    return {
      notes: [{
        id: uid(), title: 'Welcome to Scribe', tags: ['guide'], pinned: true, mode: 'rich', updated: now, changed: now,
        body: [
          'A quiet place to write. Everything saves as you type.',
          '## Shortcuts',
          'Type these at the start of a line, then a space:',
          '- `#`, `##`, `###` for headings',
          '- `-` for a list and `1.` for numbers',
          '- `[]` for a checklist and `>` for a quote',
          '- `/` for a menu of everything, `Tab` to indent a list',
          '## Try it',
          '- [x] Open this note',
          '- [ ] Tick this box',
          '- [ ] Write **bold**, *italic* or `code`',
          '> Delete this note whenever you like.'
        ].join('\n')
      }],
      tags: [],
      todos: [{ id: uid(), text: 'Example task: tick me off', tags: [], time: '', reminded: today() + ' 09:00', done: false, priority: 0, subs: [], due: today(), repeat: '', order: now, updated: now, changed: now }]
    };
  }

  /* ---------- undo and redo for tasks ---------- */
  // What a person can change. Bookkeeping such as "already reminded" is left out.
  const TRACKED = ['text', 'done', 'completed', 'due', 'time', 'early', 'repeat', 'tags', 'priority', 'subs', 'note', 'order', 'deleted', 'day', 'series'];
  const snap = t => JSON.stringify(Object.fromEntries(TRACKED.map(k => [k, t[k] ?? (k === 'note' ? '' : 0)])));
  const shadow = new Map(), past = [], future = [];
  // Call after changes that did not come from editing tasks: loading, syncing, importing, renaming tags.
  function resync() {
    shadow.clear();
    for (const t of data.todos) if (!t.gone) shadow.set(t.id, snap(t));
  }
  function record() {
    const changes = data.todos.filter(t => !t.gone && shadow.get(t.id) !== snap(t)).map(t => ({ id: t.id, before: shadow.get(t.id) ?? null }));
    if (!changes.length) return;
    past.push(changes);
    if (past.length > 50) past.shift();
    future.length = 0;
  }
  function drawHistory() {
    $('undoBtn').disabled = !past.length;
    $('redoBtn').disabled = !future.length;
  }
  function travel(from, to) {
    const changes = from.pop();
    if (!changes) return;
    const back = [];
    for (const { id, before } of changes) {
      const t = data.todos.find(x => x.id === id);
      if (!t || t.gone) continue;
      back.push({ id, before: snap(t) });
      // Undoing a new task sends it to Recently deleted.
      touch(t, before === null ? { deleted: Date.now() } : JSON.parse(before));
    }
    to.push(back);
    resync();
    save(); renderList(); renderTodos();
  }
  const undo = () => travel(past, future);
  const redo = () => travel(future, past);
  resync();

  /* ---------- saving ---------- */
  function save() {
    clearTimeout(saveTimer);
    saveTimer = null;
    record();
    const ok = Store.save(data);
    resync();
    drawHistory();
    $('status').textContent = ok ? 'Saved' : 'Not saved: browser storage is blocked or full. Use Backup.';
  }
  function saveSoon() {
    $('status').textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 300);
  }
  addEventListener('pagehide', () => { if (saveTimer) save(); });
  addEventListener('storage', e => {          // another tab changed the data
    if (e.key !== Store.KEY) return;
    const incoming = Store.load();
    if (!incoming) return;
    const before = note() && { ...note() };
    if (!Store.merge(data, incoming)) return;
    resync();
    const n = note();
    if (!n) return refresh();
    // Only redraw the open note if it really changed, and keep the cursor where it was.
    if (n.title !== before.title) $('title').value = n.title;
    if (n.body !== before.body) { $('plain').value = n.body; if (n.mode === 'rich') editor.load(n.body, true); }
    if (n.mode !== before.mode) openNote(n.id);
    renderNoteMeta(); renderList(); renderTodos();
  });

  function edit(changes) {
    const n = note();
    if (!n) return;
    touch(n, { ...changes, updated: Date.now() });
    saveSoon();
    renderList();
    renderCount();
  }

  /* ---------- sidebar ---------- */
  const plainWords = n => n.body.replace(/^(#{1,3} |[-*] \[[ xX]\] |[-*] |\d+\. |> ?|```.*)/gm, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\\(.)|[*`~]/g, '$1').replace(/\s+/g, ' ').trim();
  const preview = n => plainWords(n).slice(0, 80);

  function renderList() {
    const list = $('list');
    const play = Motion.track(list);
    drawList(list);
    play();
  }

  function drawList(list) {
    list.textContent = '';
    const binned = [...data.notes, ...data.todos].filter(x => x.deleted && !x.gone).length;
    $('trashCount').textContent = binned > 99 ? '99+' : binned;
    $('trashCount').hidden = !binned;
    $('trashBtn').title = $('trashBtn').ariaLabel = 'Recently deleted' + (binned ? ` (${binned})` : '');
    const tags = [...new Set(alive(view).flatMap(x => x.tags))].sort();   // only tags used in this view
    if (tag && !tags.includes(tag)) tag = '';
    $('tagFilter').replaceChildren(...tags.map(t => chip(t, {
      className: t === tag ? 'on' : '', ariaPressed: String(t === tag),
      onclick: () => { tag = tag === t ? '' : t; renderList(); renderTodos(); }
    })));
    $('editTags').hidden = false;

    if (view === 'todos') {
      for (const [key, label] of FILTERS) {
        list.append(make('button', {
          type: 'button', className: 'item nav' + (key === todoFilter ? ' on' : ''),
          onclick: () => { todoFilter = key; Store.setPref('filter', key); renderList(); renderTodos(); show(true); }
        }, make('span', { textContent: label }), make('span', { textContent: alive('todos').filter(t => matches(t, key)).length })));
      }
      return;
    }

    const found = alive('notes')
      .filter(n => (!tag || n.tags.includes(tag)) && `${n.title} ${n.body} ${n.tags.join(' ')}`.toLowerCase().includes(query))
      .sort((a, b) => b.updated - a.updated);
    const groups = [['Pinned', found.filter(n => n.pinned)], ['Notes', found.filter(n => !n.pinned)]];
    for (const [label, notes] of groups) {
      if (!notes.length) continue;
      list.append(make('h3', { textContent: label }));
      for (const n of notes) {
        const item = make('button', { type: 'button', className: 'item' + (n.id === currentId ? ' on' : ''), onclick: () => { openNote(n.id); show(true); } },
          make('strong', {}, ...n.tags.map(dot), n.title || 'Untitled'),
          make('span', { textContent: preview(n) || 'Empty note' }));
        item.dataset.id = n.id;
        list.append(item);
      }
    }
    if (!found.length) list.append(make('p', { className: 'none', textContent: query || tag ? 'Nothing matches that.' : 'No pages yet. Start one above.' }));
  }

  /* ---------- note ---------- */
  function openNote(id) {
    const n = alive('notes').find(x => x.id === id);
    if (n && n.id !== currentId) {
      const left = note();
      if (left && isBlank(left)) touch(left, { gone: true });   // don't keep empty pages
      $('tagInput').value = '';
      enterSheet();
    }
    currentId = n ? n.id : '';
    if (n) {
      Store.setPref('note', n.id);
      $('title').value = n.title;
      $('plain').value = n.body;
      if (n.mode === 'rich') editor.load(n.body);
      renderNoteMeta();
    }
    $('linkbar').hidden = $('linkchip').hidden = $('taskchip').hidden = $('slash').hidden = true;
    $('toolbar').classList.remove('open');
    renderList();
    showPanes();
  }

  function enterSheet() {
    const sheet = document.querySelector('#noteView .sheet');
    sheet.classList.remove('enter');
    void sheet.offsetWidth;   // restart the animation
    sheet.classList.add('enter');
  }

  function renderNoteMeta() {
    const n = note();
    const plain = n.mode === 'plain';
    $('editor').hidden = plain;
    $('toolbar').hidden = plain;
    $('plain').hidden = !plain;
    $('modeBtn').textContent = plain ? 'Rich text' : 'Plain text';
    const pinLabel = n.pinned ? 'Unpin note' : 'Pin note';
    $('pinBtn').title = pinLabel;
    $('pinBtn').ariaLabel = pinLabel;
    $('pinBtn').ariaPressed = String(n.pinned);
    $('pinBtn').classList.toggle('pinned', n.pinned);
    $('noteTags').replaceChildren(...n.tags.map(t => make('span', { className: 'pair' },
      chip(t, { title: 'Change tags', onclick: () => openTags(n) }),
      make('button', { type: 'button', className: 'ghost x', textContent: '×', ariaLabel: 'Remove tag ' + t,
        onclick: () => { edit({ tags: n.tags.filter(x => x !== t) }); renderNoteMeta(); } }))));
    renderLinked();
    renderCount();
  }

  function renderCount() {
    const n = note();
    if (!n) return;
    const text = plainWords(n);
    const words = text ? text.split(' ').length : 0;
    const when = new Date(n.updated).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    $('count').textContent = `${words} ${words === 1 ? 'word' : 'words'} · edited ${when}`;
  }

  function newNote() {
    let n = alive('notes').find(isBlank);
    if (!n) {
      const now = Date.now();
      n = { id: uid(), title: '', body: '', tags: [], pinned: false, mode: Store.getPref('mode', 'rich'), updated: now, changed: now, deleted: 0, gone: false };
      data.notes.push(n);
    }
    touch(n, { tags: tag ? [tag] : [], updated: Date.now() });
    query = $('search').value = '';
    save();
    openNote(n.id);
    show(true);
    $('title').focus();
  }

  /* ---------- to-dos ---------- */
  function matches(t, filter) {
    if (tag && !t.tags.includes(tag)) return false;
    if (query && !`${t.text} ${t.tags.join(' ')}`.toLowerCase().includes(query)) return false;
    if (filter === 'done') return t.done;
    if (filter === 'today') return !t.done && t.due && t.due <= today();
    if (filter === 'upcoming') return !t.done && t.due > today();
    if (filter === 'someday') return !t.done && !t.due;
    if (filter === 'high') return !t.done && priorityOf(t) === 3;
    return true;
  }

  function changeTodo(t, changes) {
    if ('done' in changes) changes.completed = changes.done ? Date.now() : 0;
    touch(t, changes);
    if (changes.done && t.repeat) scheduleNext(t);
    save(); renderList(); renderTodos();
  }

  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  /* The first date after both the old due date and today. */
  function nextDue(t) {
    const base = new Date((t.due || today()) + 'T12:00');
    const day = t.day || base.getDate();
    for (let i = 1; ; i++) {
      let d = new Date(base);
      if (t.repeat === 'monthly') {
        const last = new Date(base.getFullYear(), base.getMonth() + i + 1, 0).getDate();
        d = new Date(base.getFullYear(), base.getMonth() + i, Math.min(day, last), 12);
      } else d.setDate(d.getDate() + i * (t.repeat === 'weekly' ? 7 : 1));
      if (iso(d) > today()) return { due: iso(d), day };
    }
  }

  function scheduleNext(t) {
    const series = t.series || t.id;
    const { due, day } = nextDue(t);
    if (alive('todos').some(x => x.series === series && !x.done)) return;
    const now = Date.now();
    data.todos.push({ ...t, id: series + '@' + due + '-' + now.toString(36), series, due, day, done: false, completed: 0, subs: t.subs.map(s => ({ ...s, done: false })), updated: now, changed: now });
  }

  function saveOrder() {
    const ids = [...$('todos').querySelectorAll('li[data-id]')].map(li => li.dataset.id);
    const items = ids.map(id => data.todos.find(t => t.id === id));
    const slots = items.map(t => t.order).sort((a, b) => a - b);
    items.forEach((t, i) => { if (t.order !== slots[i]) touch(t, { order: slots[i] }); });
    save(); renderTodos();
  }

  const compare = (a, b) => a.done - b.done
    || (a.due || '9999').localeCompare(b.due || '9999')
    || (a.time || '99').localeCompare(b.time || '99')   // timed tasks first, in clock order
    || (a.time ? 0 : priorityOf(b) - priorityOf(a))
    || a.order - b.order;
  // Tasks that tie on everything above can be dragged into any order.
  const groupOf = t => (t.time ? t.id : `${t.done}|${t.due}|${priorityOf(t)}`);

  function makeGrip(t) {
    const grip = make('button', { type: 'button', className: 'grip', textContent: '⠿', title: 'Drag, or use the arrow keys', ariaLabel: 'Move task: ' + t.text });
    const peers = li => [...$('todos').querySelectorAll('li[data-id]')].filter(x => x !== li && x.dataset.group === li.dataset.group);
    grip.onkeydown = e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const li = grip.closest('li');
      const other = e.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling;
      if (!other || other.dataset.group !== li.dataset.group) return;
      e.key === 'ArrowUp' ? other.before(li) : other.after(li);
      saveOrder();
      $('todos').querySelector(`[data-id="${CSS.escape(t.id)}"] .grip`)?.focus();
    };
    grip.onpointerdown = e => {
      e.preventDefault();
      const li = grip.closest('li');
      const grabbed = e.clientY - li.getBoundingClientRect().top;
      li.classList.add('dragging');
      const move = ev => {
        li.style.transform = '';
        const others = peers(li);
        const after = others.find(x => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
        const next = after || others.at(-1)?.nextElementSibling || null;
        if (others.length && next !== li && li.nextElementSibling !== next) {
          const play = Motion.track($('todos'), li);
          $('todos').insertBefore(li, next);
          play();
        }
        li.style.transform = `translateY(${ev.clientY - grabbed - li.getBoundingClientRect().top}px) scale(1.02)`;
      };
      const up = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        removeEventListener('pointercancel', up);
        li.style.transform = '';
        saveOrder();
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
    };
    return grip;
  }

  const dayOf = time => iso(new Date(time));

  /* What one day asked of you: everything finished that day, plus what was due and still open. */
  function dayTasks(date, only = tag) {
    const isToday = date === today();
    return data.todos.filter(t => {
      if (t.gone || t.deleted || (only && !t.tags.includes(only))) return false;
      if (t.done && dayOf(t.completed) === date) return true;
      if (!t.due) return false;
      const finishedLater = t.done && dayOf(t.completed) > date;
      return isToday ? !t.done && t.due <= date : t.due === date && (!t.done || finishedLater);
    });
  }
  const points = list => list.reduce((n, t) => n + priorityOf(t), 0);
  const finishedOn = (list, date) => list.filter(t => t.done && dayOf(t.completed) === date);

  function renderWeek() {
    const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - 6 + i); return d; });
    const stats = days.map(d => { const list = dayTasks(iso(d)); return { d, all: points(list), done: points(finishedOn(list, iso(d))) }; });
    const max = Math.max(6, ...stats.map(s => s.all));
    $('week').replaceChildren(...stats.map((s, i) => {
      const name = i === 6 ? 'Today' : s.d.toLocaleDateString(undefined, { weekday: 'short' });
      const track = make('span', { className: 'col-track' });
      track.style.height = s.all / max * 100 + '%';
      const fill = make('i');
      grow(fill, 'height', 'day:' + iso(s.d), s.all ? s.done / s.all * 100 : 0);
      track.append(fill);
      const text = s.all ? `${s.done}/${s.all}` : '·';
      const date = iso(s.d);
      return make('li', { className: i === 6 ? 'now' : '' },
        make('button', { type: 'button', title: `${name}: ${s.done} of ${s.all} points. Click for details.`, ariaPressed: String(openDay === date),
          onclick: () => { openDay = openDay === date ? '' : date; renderWeek(); } },
          make('span', { className: 'val', textContent: text }), make('span', { className: 'col' }, track), make('span', { className: 'day', textContent: name })));
    }));
    drawDay();
  }

  /* Bars start where they last were and move to where they belong. */
  function grow(el, side, key, value) {
    el.style[side] = (heights.get(key) ?? 0) + '%';
    heights.set(key, value);
    requestAnimationFrame(() => requestAnimationFrame(() => { el.style[side] = value + '%'; }));
  }

  function drawDay() {
    $('dayDetail').hidden = !openDay;
    if (!openDay) return;
    const list = dayTasks(openDay).sort((a, b) => b.done - a.done);
    const name = new Date(openDay + 'T12:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
    $('dayDetail').replaceChildren(make('strong', { textContent: name }),
      make('ul', {}, ...list.map(t => {
        const finished = t.done && dayOf(t.completed) === openDay;
        return make('li', { className: finished ? 'was-done' : '' }, make('span', { textContent: finished ? '✓' : '○' }), t.text);
      })),
      ...(list.length ? [] : [make('p', { className: 'muted', textContent: 'Nothing on this day.' })]));
  }

  /* Days in a row with everything finished. Days with nothing due don't break it. */
  function streak() {
    let run = 0;
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    for (let i = 0; i < 365; i++, d.setDate(d.getDate() - 1)) {
      const date = iso(d);
      const list = dayTasks(date, '');
      if (!list.length) continue;
      if (finishedOn(list, date).length === list.length) run++;
      else if (i) break;   // today still has time
    }
    return run;
  }

  function renderProgress() {
    const run = streak();
    $('flame').toggleAttribute('hidden', !run);
    if (lastRun !== null && run > lastRun) Motion.bounce($('flame'));
    lastRun = run;
    $('streak').textContent = run ? `${run}-day streak of clearing your list` : 'Finish today’s list to start a streak.';
    const date = today();
    const tasks = dayTasks(date);
    const done = finishedOn(tasks, date);
    const percent = tasks.length ? Math.round(points(done) / points(tasks) * 100) : 0;
    Motion.count($('percent'), percent, '%');
    const complete = tasks.length > 0 && done.length === tasks.length;
    $('allDone').hidden = !complete;
    $('allDone').classList.toggle('write', complete && wasComplete === false);
    wasComplete = complete;
    $('progressText').textContent = tasks.length
      ? `${done.length} of ${tasks.length} tasks · ${points(done)} of ${points(tasks)} points` + (tag ? ` in ${tag}` : '')
      : 'Nothing on today’s page yet.';
    $('overall').firstElementChild.style.width = percent + '%';   // same element each time, so it glides
    $('overall').setAttribute('aria-valuenow', percent);
    renderWeek();

    const groups = allTags().map(name => [name, tasks.filter(t => t.tags.includes(name))]).filter(g => g[1].length);
    const untagged = tasks.filter(t => !t.tags.length);
    if (groups.length && untagged.length) groups.push(['', untagged]);
    groups.sort((a, b) => (b[0] ? tagInfo(b[0]).weight : 0) - (a[0] ? tagInfo(a[0]).weight : 0));
    $('tagProgress').hidden = !groups.length;
    $('tagProgress').replaceChildren(...groups.map(([name, list]) => {
      const finished = list.filter(t => t.done).length;
      const fill = make('i');
      grow(fill, 'width', 'tag:' + name, finished / list.length * 100);
      return make('li', { className: name ? 'c' + tagInfo(name).color : 'plain-tag', title: `${name || 'Untagged'}: ${finished} of ${list.length} done` },
        make('span', { className: 'label' }, make('span', { className: 'dot' }), name || 'untagged'),
        make('span', { className: 'weight', textContent: name ? WEIGHTS[tagInfo(name).weight] : '' }),
        make('span', { className: 'meter' }, fill),
        make('span', { className: 'num', textContent: `${finished}/${list.length}` }));
    }));
  }

  /* ---------- tag dialog, for all tags or for one task ---------- */
  let tagTarget = null;

  function openTags(task = null) {
    tagTarget = task;
    const isNote = task?.body !== undefined;
    $('tagsTitle').textContent = !task ? 'Tags' : isNote ? 'Note tags' : 'Task tags';
    $('tagsHint').textContent = task ? 'Tick the tags for “' + (task.text || task.title || 'Untitled') + '”. Colour and default priority apply everywhere.' : 'Ready-made and your own. Pick a colour and a default priority.';
    $('newTag').value = '';
    renderTagRows();
    $('tagsDialog').showModal();
  }

  /* Rename a tag, or delete it when there is no new name. Notes and tasks themselves stay. */
  function replaceTag(from, to) {
    if (to === from || (!to && from in PRESETS)) return;
    const old = tagInfo(from);
    if (to && !data.tags.some(x => x.id === to && !x.gone)) touch(tagInfo(to), { color: old.color, weight: old.weight });
    for (const x of [...data.notes, ...data.todos]) {
      if (x.tags.includes(from)) touch(x, { tags: [...new Set(x.tags.map(n => (n === from ? to : n)).filter(Boolean))] });
    }
    touch(old, { gone: true });
    if (picked.delete(from) && to) picked.add(to);
    if (tag === from) tag = to;
    resync();
  }

  function retag() {
    save(); renderList(); renderTodos();
    if (note()) renderNoteMeta();
    renderTagRows();
  }

  function renderTagRows() {
    const names = allTags();
    $('tagRows').replaceChildren(...names.map(name => {
      const info = tagInfo(name);
      const label = make('label', { className: 'tag-name' });
      if (tagTarget) label.append(make('input', { type: 'checkbox', checked: tagTarget.tags.includes(name), onchange: e => {
        touch(tagTarget, { tags: e.target.checked ? [...tagTarget.tags, name] : tagTarget.tags.filter(x => x !== name) });
        retag();
      } }));
      if (name in PRESETS) label.append(name);
      else label.append(make('input', { className: 'rename', value: name, ariaLabel: 'Rename ' + name,
        onchange: e => { replaceTag(name, cleanTag(e.target.value)); retag(); },
        onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } } }));
      const weight = make('select', { ariaLabel: 'Default priority for ' + name, onchange: e => { touch(info, { weight: Number(e.target.value) }); retag(); } },
        ...Object.entries(WEIGHTS).map(([value, text]) => make('option', { value, textContent: text, selected: info.weight === Number(value) })));
      const swatches = make('div', { className: 'swatches' }, ...COLOURS.map((colour, i) => make('button', {
        type: 'button', className: 'swatch c' + i, title: colour, ariaLabel: `${colour} for ${name}`, ariaPressed: String(info.color === i),
        onclick: () => { touch(info, { color: i }); retag(); }
      })));
      const drop = name in PRESETS ? '' : make('button', { type: 'button', className: 'ghost danger', textContent: 'Delete', onclick: e => {
        const button = e.currentTarget;
        if (!button.dataset.sure) { button.dataset.sure = '1'; button.textContent = 'Remove everywhere?'; return; }
        replaceTag(name, '');
        retag();
      } });
      const priority = make('label', { className: 'weight-field' }, make('span', { textContent: 'Priority' }), weight);
      return make('li', {}, label, priority, drop, swatches);
    }));
    if (!names.length) $('tagRows').append(make('li', { textContent: 'No tags yet. Add one below.' }));
  }

  const picked = new Set();
  function renderPicker() {
    $('pickRow').replaceChildren(...allTags().map(name => chip(name, {
      className: picked.has(name) ? 'on' : '', ariaPressed: String(picked.has(name)),
      onclick: () => { picked.has(name) ? picked.delete(name) : picked.add(name); renderPicker(); }
    })));
  }

  /* ---------- reminders ---------- */
  const dueAt = t => new Date(`${t.due}T${t.time || '09:00'}`);
  const stamp = t => `${t.due} ${t.time || '09:00'}`;
  let ringing = [];

  async function systemNotify(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const options = { body, icon: 'icon-192.png', tag: 'scribe-' + body };
    try {
      const worker = await navigator.serviceWorker?.getRegistration();
      if (worker?.active) await worker.showNotification(title, options);
      else new Notification(title, options);
    } catch {}
  }

  const EARLY = { 10: '10 min early', 60: '1 hour early', 1440: '1 day early' };
  const warnStamp = t => `${t.early} ${stamp(t)}`;
  function checkReminders() {
    const now = new Date();
    const open = alive('todos').filter(t => !t.done && t.due);
    const due = open.filter(t => t.reminded !== stamp(t) && dueAt(t) <= now);
    // An early warning only makes sense while the task is still ahead.
    const soon = open.filter(t => t.early && t.warned !== warnStamp(t) && dueAt(t) > now && dueAt(t) - t.early * 60000 <= now);
    if (!due.length && !soon.length) return;
    due.forEach(t => touch(t, { reminded: stamp(t) }));
    soon.forEach(t => touch(t, { warned: warnStamp(t) }));
    save();
    const all = [...due, ...soon];
    ringing = [...new Set([...ringing, ...all.map(t => t.id)])];
    drawReminders();
    systemNotify('Scribe reminder', all.length === 1 ? `${all[0].text} (${whenDue(all[0])})` : `${all.length} tasks: ${all.map(t => t.text).join(', ')}`);
  }
  const whenDue = t => (dueAt(t) <= new Date() ? 'due now' : 'due '
    + (t.due === today() ? 'today' : new Date(t.due + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))
    + ' at ' + (t.time || '09:00'));

  function makeEarly(t) {
    return make('select', { className: 'early', ariaLabel: 'Early reminder for ' + t.text,
      onchange: e => changeTodo(t, { early: Number(e.target.value), warned: '' }) },
      ...[[0, 'On time'], ...Object.entries(EARLY)].map(([value, textContent]) => make('option', { value, textContent, selected: Number(value) === (t.early || 0) })));
  }

  function drawReminders() {
    const tasks = alive('todos').filter(t => ringing.includes(t.id) && !t.done);
    $('reminders').hidden = !tasks.length;
    $('reminders').replaceChildren(make('strong', { textContent: 'Reminder' }),
      ...tasks.slice(0, 4).map(t => make('p', {}, t.text + ' ', make('span', { className: 'muted', textContent: whenDue(t) }))),
      make('p', { className: 'muted', textContent: tasks.length > 4 ? `and ${tasks.length - 4} more` : '' }),
      make('div', { className: 'row' },
        make('button', { type: 'button', className: 'primary', textContent: 'Show tasks', onclick: () => { ringing = []; drawReminders(); tag = ''; todoFilter = 'today'; setView('todos'); show(true); } }),
        make('button', { type: 'button', className: 'ghost', textContent: 'Dismiss', onclick: () => { ringing = []; drawReminders(); } })));
  }

  function notifyStatus() {
    const state = 'Notification' in window ? Notification.permission : 'unsupported';
    $('notifyBtn').hidden = state === 'granted' || state === 'unsupported';
    $('notifyState').textContent = state === 'granted' ? 'Notifications are on while Scribe is open. No time set means 9:00.'
      : state === 'denied' ? 'Notifications are blocked here. Reminders still show inside Scribe.'
      : 'Reminders appear while Scribe is open. No time set means 9:00.';
  }

  /* A calendar file rings even when Scribe is closed. */
  function toCalendar(t) {
    const when = t.due.replaceAll('-', '') + 'T' + (t.time || '09:00').replace(':', '') + '00';
    const text = t.text.replace(/[\\;,]/g, '\\$&');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Scribe//EN', 'BEGIN:VEVENT', `UID:${t.id}@scribe`,
      'DTSTAMP:' + new Date().toISOString().replace(/[-:]|\.\d+/g, ''), 'DTSTART:' + when, 'DURATION:PT15M', 'SUMMARY:' + text,
      ...(t.repeat ? ['RRULE:FREQ=' + t.repeat.toUpperCase()] : []),
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + text, 'TRIGGER:PT0M', 'END:VALARM',
      ...(t.early ? ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + text, `TRIGGER:-PT${t.early}M`, 'END:VALARM'] : []), 'END:VEVENT', 'END:VCALENDAR'];
    const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' }));
    const a = make('a', { href: url, download: 'scribe-reminder.ics' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function makeDue(t, late, due) {
    const button = make('button', { type: 'button', className: 'ghost due' + (late ? ' late' : ''), title: 'Change date',
      textContent: due ? (late ? 'Overdue · ' + due : due) + (t.time ? ' ' + t.time : '') : 'Someday' });
    button.onclick = () => {
      const input = make('input', { type: 'date', value: t.due, ariaLabel: 'Due date' });
      const apply = () => changeTodo(t, { due: input.value, day: 0, ...(input.value ? {} : { time: '', repeat: '' }) });
      input.onchange = apply;
      input.onblur = () => { if (input.isConnected) renderTodos(); };
      input.onkeydown = e => { if (e.key === 'Enter') apply(); if (e.key === 'Escape') renderTodos(); };
      button.replaceWith(input);
      input.focus();
    };
    return button;
  }

  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let stepFor = '';   // the task whose "add step" box is open
  const openRows = new Set();   // tasks showing all their details
  const folded = key => Store.getPref(key, '') === '1';
  function setFold(button, box, hide, key) {
    box.hidden = hide;
    button.ariaExpanded = String(!hide);
    button.classList.toggle('shut', hide);
    if (key) Store.setPref(key, hide ? '1' : '');
  }
  setFold($('weekFold'), $('weekBox'), folded('weekFold'));
  $('weekFold').onclick = () => setFold($('weekFold'), $('weekBox'), !$('weekBox').hidden, 'weekFold');
  const optionsShut = () => $('todoForm').classList.contains('shut');
  function setOptions(shut) {
    $('todoForm').classList.toggle('shut', shut);
    $('optBtn').ariaExpanded = String(!shut);
    $('optBtn').textContent = shut ? 'Options ▾' : 'Options ▴';
    Store.setPref('options', shut ? '1' : '');
  }
  setOptions(Store.getPref('options', '1') === '1');
  $('optBtn').onclick = () => setOptions(!optionsShut());

  function fit(area) { area.style.height = 'auto'; area.style.height = area.scrollHeight + 'px'; }

  function makePriority(t) {
    const level = priorityOf(t);
    const circle = make('span', { className: 'circle', ariaHidden: 'true' });
    const button = make('button', { type: 'button', className: 'prio p' + level,
      title: `Priority: ${WEIGHTS[level]}${t.priority ? '' : ' (from tags)'}. Click to change.`, ariaLabel: `Priority ${WEIGHTS[level]} for ${t.text}. Change` },
      circle, make('span', { textContent: WEIGHTS[level] }));
    button.onclick = () => {
      const next = { 3: 2, 2: 1, 1: 3 }[level];
      bouncing = t.id;
      changeTodo(t, { priority: next === tagPriority(t) ? 0 : next });   // matching the tags follows them again
    };
    return button;
  }

  function makeSteps(t) {
    if (!openRows.has(t.id) && stepFor !== t.id) return make('ul', { className: 'steps' });
    const set = subs => {
      const finished = !!subs.length && subs.every(s => s.done);
      const reopened = t.done && subs.some(s => !s.done);
      const done = finished ? true : reopened ? false : t.done;
      if (done === t.done) return changeTodo(t, { subs });
      // As with the task's own tick box, let it play before the list re-sorts.
      row(t.id)?.classList.toggle('done', done);
      const box = row(t.id)?.querySelector(':scope > input[type=checkbox]');
      if (box) box.checked = done;
      touch(t, { subs });
      setTimeout(() => changeTodo(t, { done }), reduced() ? 0 : 320);
    };
    const list = make('ul', { className: 'steps' }, ...t.subs.map(s => make('li', {},
      make('input', { type: 'checkbox', checked: s.done, ariaLabel: 'Step done: ' + s.text,
        onchange: e => set(t.subs.map(x => (x.id === s.id ? { ...x, done: e.target.checked } : x))) }),
      make('span', { className: s.done ? 'struck' : '', textContent: s.text }),
      make('button', { type: 'button', className: 'ghost', textContent: '×', ariaLabel: 'Remove step ' + s.text, onclick: () => set(t.subs.filter(x => x.id !== s.id)) }))));
    if (stepFor === t.id) {
      const input = make('input', { className: 'step-input', placeholder: 'Next step, then Enter', ariaLabel: 'New step' });
      input.onkeydown = e => {
        if (e.key === 'Escape') { stepFor = ''; renderTodos(); }
        if (e.key !== 'Enter' || !input.value.trim()) return;
        e.preventDefault();
        set([...t.subs, { id: uid(), text: input.value.trim(), done: false }]);
        $('todos').querySelector('.step-input')?.focus();
      };
      input.onblur = () => { if (input.isConnected && !input.value) { stepFor = ''; input.closest('li').remove(); } };
      list.append(make('li', {}, input));
    }
    return list;
  }

  function makeSnooze(t) {
    const later = days => { const d = new Date(); d.setDate(d.getDate() + days); return iso(d); };
    const select = make('select', { className: 'snooze', ariaLabel: 'Move overdue task: ' + t.text,
      onchange: e => changeTodo(t, { due: later(Number(e.target.value)), day: 0 }) },
      make('option', { value: '', textContent: 'Move to…', selected: true, disabled: true }),
      make('option', { value: '0', textContent: 'Today' }),
      make('option', { value: '1', textContent: 'Tomorrow' }),
      make('option', { value: '7', textContent: 'Next week' }));
    return select;
  }

  function renderTodos() {
    renderProgress();
    renderPicker();
    $('todoTitle').textContent = FILTERS.find(f => f[0] === todoFilter)[1];
    const tasks = alive('todos');
    const open = tasks.filter(t => !t.done).length;
    $('todoCount').textContent = `${open} to do · ${tasks.length - open} done`;
    const shown = tasks.filter(t => matches(t, todoFilter)).sort(compare);
    const sizes = {};
    shown.forEach(t => { sizes[groupOf(t)] = (sizes[groupOf(t)] || 0) + 1; });
    const scrolled = $('todos').scrollTop;
    const focused = document.activeElement?.matches?.('#todos li[data-id]') ? document.activeElement.dataset.id : '';
    const play = Motion.track($('todos'));
    $('todos').replaceChildren(...shown.map(t => {
      const box = make('input', { type: 'checkbox', checked: t.done, ariaLabel: 'Done: ' + t.text });
      box.onchange = () => {   // let the tick play before the list re-sorts
        const done = box.checked;
        box.closest('li').classList.toggle('done', done);
        setTimeout(() => changeTodo(t, { done }), reduced() ? 0 : 320);
      };
      const text = make('textarea', { className: 'text', rows: 1, value: t.text, ariaLabel: 'Edit task' });
      text.oninput = () => fit(text);
      text.onchange = () => changeTodo(t, { text: text.value.replace(/\s+/g, ' ').trim() || t.text });
      text.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); text.blur(); } };
      const due = t.due ? new Date(t.due + 'T00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
      const late = !t.done && t.due && t.due < today();
      const wide = openRows.has(t.id);
      const linkedNote = alive('notes').some(n => n.id === t.note);
      const toggle = make('button', { type: 'button', className: 'ghost more-btn', textContent: wide ? 'Less' : '⋯', ariaExpanded: String(wide),
        title: wide ? 'Hide details' : 'Show tags, steps, note link and reminders', ariaLabel: (wide ? 'Hide' : 'Show') + ' details for ' + t.text,
        onclick: () => { wide ? openRows.delete(t.id) : openRows.add(t.id); renderTodos(); row(t.id)?.querySelector('.more-btn')?.focus({ preventScroll: true }); } });
      const meta = make('div', { className: 'meta' },
        makeDue(t, late, due),
        ...(late ? [makeSnooze(t)] : []),
        ...t.tags.map(n => chip(n, { onclick: () => openTags(t) })),
        ...(t.subs.length ? [make('button', { type: 'button', className: 'ghost', textContent: `${t.subs.filter(s => s.done).length}/${t.subs.length} steps`,
          ariaExpanded: String(wide), onclick: () => { wide ? openRows.delete(t.id) : openRows.add(t.id); renderTodos(); } })] : []),
        ...(linkedNote ? [makeNoteLink(t)] : []),
        ...(t.repeat ? [make('span', { className: 'repeat', textContent: '↻ ' + t.repeat })] : []),
        ...(wide ? [
          make('button', { type: 'button', className: 'ghost', textContent: '+ tag', onclick: () => openTags(t) }),
          make('button', { type: 'button', className: 'ghost', textContent: '+ step', onclick: () => { stepFor = t.id; renderTodos(); $('todos').querySelector('.step-input')?.focus(); } }),
          ...(linkedNote ? [] : [makeNoteLink(t)]),
          ...(t.due && !t.done ? [makeEarly(t)] : []),
          ...(t.due && !t.done ? [make('button', { type: 'button', className: 'ghost', textContent: '+ Calendar', title: 'Save a calendar reminder', onclick: () => toCalendar(t) })] : [])] : []),
        toggle);
      const grip = makeGrip(t);
      if (sizes[groupOf(t)] < 2) grip.classList.add('idle');
      const li = make('li', { className: t.done ? 'done' : '' }, grip, box,
        make('div', { className: 'main-col' }, text, meta, makeSteps(t)),
        makePriority(t),
        make('button', { type: 'button', className: 'ghost danger del', textContent: '×', ariaLabel: 'Delete task', onclick: () => remove([t], 'Task deleted') }));
      li.dataset.id = t.id;
      li.dataset.group = groupOf(t);
      li.tabIndex = 0;
      li.classList.toggle('picked', chosenTasks.has(t.id));
      return li;
    }));
    if (!shown.length) $('todos').append(make('li', { className: 'none', textContent: query || tag ? 'Nothing matches that.' : 'All clear. Well done.' }));
    $('todos').querySelectorAll('textarea').forEach(fit);
    $('todos').scrollTop = scrolled;
    play();
    if (focused) row(focused)?.focus({ preventScroll: true });
    if (bouncing) { Motion.bounce(row(bouncing)?.querySelector('.circle')); bouncing = ''; }
    drawBulk();
    renderCalendar();
    renderLinked();
    if (!$('reminders').hidden) drawReminders();   // finished tasks drop off the card
  }

  /* ---------- calendar ---------- */
  let calendar = Store.getPref('calendar', '') === '1';
  let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let calPick = today();

  function setCalendar(on) {
    calendar = on;
    Store.setPref('calendar', on ? '1' : '');
    if (on) stopSelecting();
    renderTodos();
  }

  function renderCalendar() {
    $('calendar').hidden = !calendar;
    $('todos').hidden = $('selectBtn').hidden = calendar;
    $('calBtn').textContent = calendar ? 'List' : 'Calendar';
    if (!calendar) return;
    const tasks = alive('todos').filter(t => t.due && matches(t, todoFilter)).sort(compare);
    const byDay = {};
    tasks.forEach(t => (byDay[t.due] ??= []).push(t));
    const year = calMonth.getFullYear(), month = calMonth.getMonth();
    const lead = (calMonth.getDay() + 6) % 7;   // weeks start on Monday
    const cells = Math.ceil((lead + new Date(year, month + 1, 0).getDate()) / 7) * 7;
    $('calTitle').textContent = calMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const names = [...Array(7)].map((_, i) => make('span', { className: 'cal-name', textContent: new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'short' }) }));
    const days = [...Array(cells)].map((_, i) => {
      const date = new Date(year, month, 1 - lead + i, 12), day = iso(date);
      const list = byDay[day] ?? [];
      const cell = make('div', { className: 'cal-cell' + (date.getMonth() === month ? '' : ' other') + (day === today() ? ' now' : '') + (day === calPick ? ' picked' : ''), tabIndex: 0 },
        make('span', { className: 'cal-num', textContent: date.getDate() }),
        ...list.slice(0, 3).map(t => {
          const item = make('span', { className: 'cal-task p' + priorityOf(t) + (t.done ? ' done' : ''), draggable: true, title: t.text },
            make('span', { className: 'circle' }), make('span', { className: 'cal-text', textContent: t.text }));
          item.ondragstart = e => e.dataTransfer.setData('text/plain', t.id);
          return item;
        }),
        ...(list.length > 3 ? [make('span', { className: 'cal-more', textContent: `+${list.length - 3}` })] : []));
      cell.dataset.day = day;
      cell.setAttribute('role', 'button');
      cell.ariaLabel = `${date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}, ${list.length} ${list.length === 1 ? 'task' : 'tasks'}`;
      cell.ariaPressed = String(day === calPick);
      cell.onclick = () => pickDay(day);
      cell.onkeydown = e => {
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (step) { e.preventDefault(); const d = new Date(day + 'T12:00'); d.setDate(d.getDate() + step); pickDay(iso(d)); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickDay(day); }
      };
      cell.ondragover = e => e.preventDefault();
      cell.ondrop = e => {   // drag a task to another day to move it
        e.preventDefault();
        const t = alive('todos').find(x => x.id === e.dataTransfer.getData('text/plain'));
        if (t && t.due !== day) { calPick = day; changeTodo(t, { due: day, day: 0 }); }
      };
      return cell;
    });
    $('calGrid').replaceChildren(...names, ...days);

    const list = byDay[calPick] ?? [];
    $('calDay').replaceChildren(
      make('p', { className: 'eyebrow', textContent: new Date(calPick + 'T12:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) }),
      make('ul', {}, ...list.map(t => make('li', { className: (t.done ? 'done ' : '') + 'p' + priorityOf(t) },
        make('input', { type: 'checkbox', checked: t.done, ariaLabel: 'Done: ' + t.text, onchange: e => changeTodo(t, { done: e.target.checked }) }),
        make('span', { className: 'circle', title: WEIGHTS[priorityOf(t)] + ' priority' }),
        make('button', { type: 'button', className: 'cal-open', textContent: t.text, title: 'Show in the list', onclick: () => goToTask(t) }),
        make('span', { className: 'muted', textContent: t.time })))),
      ...(list.length ? [] : [make('p', { className: 'muted', textContent: 'Nothing due.' })]),
      make('button', { type: 'button', className: 'ghost', textContent: '+ Add a task on this day',
        onclick: () => { $('todoDue').value = calPick; previewDate(); $('todoText').focus(); } }));
  }

  function pickDay(day) {
    calPick = day;
    const [y, m] = day.split('-').map(Number);
    calMonth = new Date(y, m - 1, 1);
    renderCalendar();
    $('calGrid').querySelector(`[data-day="${day}"]`)?.focus({ preventScroll: true });
  }
  const turnMonth = step => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + step, 1); renderCalendar(); };
  $('calPrev').onclick = () => turnMonth(-1);
  $('calNext').onclick = () => turnMonth(1);
  $('calToday').onclick = () => pickDay(today());
  $('calBtn').onclick = () => setCalendar(!calendar);

  /* ---------- dates typed in words, read from the end of the task ---------- */
  function readWhen(input) {
    let text = input.trim(), due = '', time = '', match;
    const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const month = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
    const take = pattern => {
      match = text.match(new RegExp('(?:^|\\s+)(?:(?:due|on|by)\\s+)?(?:' + pattern + ')$', 'i'));
      if (match) text = text.slice(0, match.index);
      return match;
    };
    const dated = (d, m) => {
      const now = new Date(), when = new Date(now.getFullYear(), m, d, 12);
      if (when.getDate() !== d) return '';
      if (iso(when) < today()) when.setFullYear(when.getFullYear() + 1);
      return iso(when);
    };
    for (let pass = 0; pass < 2; pass++) {
      if (!time && take('(?:at\\s+)?(\\d{1,2})(?::([0-5]\\d))?\\s*(am|pm)')) {
        const h = Number(match[1]);
        if (h >= 1 && h <= 12) time = String(h % 12 + (match[3].toLowerCase() === 'pm' ? 12 : 0)).padStart(2, '0') + ':' + (match[2] || '00');
        else text = input.trim();
      } else if (!time && take('(?:at\\s+)?([01]?\\d|2[0-3]):([0-5]\\d)')) time = match[1].padStart(2, '0') + ':' + match[2];
      if (due) continue;
      if (take('today|tonight')) due = today();
      else if (take('tomorrow|tmrw')) due = day(1);
      else if (take('next week')) due = day(7);
      else if (take('in (\\d{1,3}) (day|week)s?')) due = day(Number(match[1]) * (match[2].toLowerCase() === 'week' ? 7 : 1));
      else if (take('(?:next |this )?(' + DAYS.join('|') + ')')) due = day((DAYS.indexOf(match[1].toLowerCase()) - new Date().getDay() + 7) % 7 || 7);
      else if (take('(\\d{1,2})(?:st|nd|rd|th)? ' + month)) due = dated(Number(match[1]), MONTHS.indexOf(match[2].toLowerCase()));
      else if (take(month + ' (\\d{1,2})(?:st|nd|rd|th)?')) due = dated(Number(match[2]), MONTHS.indexOf(match[1].toLowerCase()));
    }
    return text.trim() && (due || time) ? { text: text.trim(), due, time } : { text: input.trim(), due: '', time: '' };
  }

  const TAG_WORD = /(^|\s)#[\p{L}\p{N}_-]+/gu;
  let literal = false;   // "keep as plain text" was chosen

  function draft() {
    const raw = $('todoText').value;
    const stripped = raw.replace(TAG_WORD, '$1').replace(/\s+/g, ' ').trim();
    // A date or time picked by hand always wins over words.
    const words = literal || $('todoDue').value || $('todoTime').value ? { text: stripped, due: '', time: '' } : readWhen(stripped);
    return { ...words, tags: [...raw.matchAll(TAG_WORD)].map(m => cleanTag(m[0])) };
  }

  function previewDate() {
    const d = draft();
    $('parsed').hidden = !d.due && !d.time;
    if ($('parsed').hidden) return;
    const when = new Date((d.due || today()) + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    $('parsed').firstElementChild.textContent = `Due ${when}${d.time ? ' at ' + d.time : ''}: “${d.text}”`;
  }

  /* ---------- delete, undo and recently deleted ---------- */
  function restore(items) {
    items.forEach(x => touch(x, { deleted: 0 }));
    save(); refresh(); renderTrash();
  }

  function remove(items, message) {
    if (!items.length) return;
    const leaving = items.flatMap(x => [...document.querySelectorAll(`#todos li[data-id="${CSS.escape(x.id)}"], #list [data-id="${CSS.escape(x.id)}"]`)]);
    Motion.fold(leaving.filter(el => el.offsetHeight)).then(() => drop(items, message));
  }

  function drop(items, message) {
    items.forEach(x => touch(x, { deleted: Date.now() }));
    save(); refresh();
    undoFn = () => {
      const last = past.at(-1);
      if (last && last.length === items.length && items.every(x => last.some(c => c.id === x.id))) { undo(); return; }
      restore(items);
      if (items[0].body !== undefined) openNote(items[0].id);
    };
    $('toast').querySelector('span').textContent = message;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
  }
  $('undoBtn').onclick = undo;
  $('redoBtn').onclick = redo;
  $('toast').querySelector('button').onclick = () => { undoFn?.(); undoFn = null; $('toast').hidden = true; };

  /* Permanently removed items keep only their id, so other tabs forget them too. */
  function purge(x) {
    touch(x, { gone: true });
    for (const key of ['title', 'body', 'text']) if (x[key] !== undefined) x[key] = '';
  }

  function renderTrash() {
    const binned = [...data.notes, ...data.todos].filter(x => x.deleted && !x.gone).sort((a, b) => b.deleted - a.deleted);
    $('trashList').replaceChildren(...binned.map(x => make('li', {},
      make('span', { textContent: x.body !== undefined ? 'Note: ' + (x.title || preview(x) || 'Untitled') : 'Task: ' + x.text }),
      make('button', { type: 'button', textContent: 'Restore', onclick: () => restore([x]) }),
      make('button', { type: 'button', className: 'ghost', textContent: 'Delete forever', onclick: e => {
        const button = e.currentTarget;
        if (button.dataset.sure) { purge(x); save(); renderTrash(); renderList(); }
        else { button.dataset.sure = '1'; button.textContent = 'Click to confirm'; }
      } }))));
    if (!binned.length) $('trashList').append(make('li', { textContent: 'Nothing here.' }));
  }

  /* ---------- views ---------- */
  const focused = () => $('app').classList.contains('focus');
  function drawer(open) {   // in focus mode the sidebar slides over the page
    $('app').classList.toggle('drawer', open);
    $('scrim').hidden = !open;
    $('menuBtn').ariaExpanded = String(open);
  }

  function show(open) {   // phones show one side at a time
    // Focus mode keeps the page up; choosing something just puts the menu away.
    if (focused()) { if (open) drawer(false); return; }
    $('app').classList.toggle('open', open);
    // Give the phone's Back button somewhere to go: the list.
    if (open && matchMedia('(max-width: 720px)').matches && !history.state?.page) history.pushState({ page: true }, '');
    else if (!open && history.state?.page) history.back();
  }

  function showPanes() {
    $('noteView').hidden = view !== 'notes' || !note();
    $('emptyView').hidden = view !== 'notes' || !!note();
    $('todoView').hidden = view !== 'todos';
  }

  function refresh() {
    if (view === 'notes' && !note()) {
      const next = alive('notes').sort((a, b) => b.pinned - a.pinned || b.updated - a.updated)[0];
      return openNote(next?.id);
    }
    renderList(); renderTodos(); showPanes();
  }

  function setView(next) {
    view = next;
    Store.setPref('view', view);
    chosenTasks.clear();
    heights.clear();
    delete $('percent').dataset.value;
    $('selbar').hidden = $('ctx').hidden = $('bulk').hidden = true;
    $('app').dataset.view = view;
    all('[data-view]').forEach(b => { b.classList.toggle('on', b.dataset.view === view); b.ariaPressed = String(b.dataset.view === view); });
    $('newBtn').textContent = view === 'notes' ? 'New note' : 'New task';
    refresh();
  }

  /* ---------- theme: follow the device until the button says otherwise ---------- */
  const hostTheme = document.documentElement.getAttribute('data-theme');
  const deviceDark = matchMedia('(prefers-color-scheme: dark)');
  const deviceTheme = () => hostTheme || (deviceDark.matches ? 'dark' : 'light');
  let theme = Store.getPref('theme', 'auto');
  if (!['auto', 'light', 'dark'].includes(theme)) theme = 'auto';
  const shownTheme = () => (theme === 'auto' ? deviceTheme() : theme);

  function applyTheme() {
    const value = theme === 'auto' ? hostTheme : theme;
    value ? document.documentElement.setAttribute('data-theme', value) : document.documentElement.removeAttribute('data-theme');
    const dark = shownTheme() === 'dark';
    const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
    $('themeBtn').dataset.shown = shownTheme();
    $('themeBtn').title = label;
    $('themeBtn').ariaLabel = label;
    document.querySelector('meta[name="theme-color"]').content = dark ? '#1a1815' : '#f6f1e7';
  }
  $('themeBtn').onclick = () => {
    const next = shownTheme() === 'dark' ? 'light' : 'dark';
    theme = next === deviceTheme() ? 'auto' : next;   // back in step with the device: follow it again
    Store.setPref('theme', theme);
    applyTheme();
  };
  deviceDark.addEventListener('change', applyTheme);

  /* ---------- backup ---------- */
  const backupText = () => JSON.stringify({ app: 'scribe', version: 4, focus: Store.focusLog(), tags: data.tags, notes: data.notes.filter(x => !x.gone), todos: data.todos.filter(x => !x.gone) }, null, 2);
  function backedUp() { Store.setPref('backup', String(Date.now())); $('nudge').hidden = true; }
  const say = msg => { $('backupMsg').textContent = msg; };

  function importText(text) {
    let incoming;
    try {
      const parsed = JSON.parse(text);
      if (!['scribe', 'margin'].includes(parsed?.app)) throw new Error();
      incoming = Store.clean(parsed);
      Store.addFocus(parsed.focus);
    } catch { return say('That is not a Scribe backup. Choose a file made with this app.'); }
    const count = Store.merge(data, incoming);
    resync();
    save(); openNote(currentId); refresh();
    say(`Imported ${count} new or updated ${count === 1 ? 'item' : 'items'}.`);
  }

  $('backupBtn').onclick = () => { say(''); $('importText').value = ''; $('backup').showModal(); };
  $('closeBackup').onclick = () => $('backup').close();
  $('exportBtn').onclick = () => {
    const url = URL.createObjectURL(new Blob([backupText()], { type: 'application/json' }));
    const a = make('a', { href: url, download: `scribe-backup-${today()}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    backedUp();
    say('Download started. If no file appears, use Copy as text.');
  };
  $('copyBtn').onclick = () => {
    navigator.clipboard.writeText(backupText()).then(() => { backedUp(); say('Copied. Paste it somewhere safe.'); }, () => {
      $('importText').value = backupText(); $('importText').select();
      say('Copying is blocked here. Copy the selected text by hand.');
    });
  };
  $('importBtn').onclick = () => importText($('importText').value);
  $('importFile').onchange = async e => {
    const file = e.target.files[0];
    if (file) importText(await file.text());
    e.target.value = '';
  };

  /* ---------- wiring ---------- */
  all('[data-view]').forEach(b => { b.onclick = () => { setView(b.dataset.view); show(false); }; });
  all('.back').forEach(b => { b.onclick = () => history.state?.page ? history.back() : show(false); });
  addEventListener('popstate', () => { setFocus(false); $('app').classList.remove('open'); });
  $('search').oninput = e => { query = e.target.value.trim().toLowerCase(); renderList(); renderTodos(); };
  $('newBtn').onclick = () => { if (view === 'notes') newNote(); else { show(true); $('todoText').focus(); } };
  $('emptyNew').onclick = newNote;
  document.addEventListener('scribe:import-note', event => {
    const detail = event.detail || {};
    const now = Date.now();
    const labels = [...new Set((detail.tags || []).map(cleanTag).filter(Boolean))];
    const n = {
      id: uid(), title: String(detail.title || '').trim() || 'Imported notes',
      body: String(detail.body || ''), tags: labels, pinned: false, mode: 'rich',
      updated: now, changed: now, deleted: 0, gone: false
    };
    data.notes.push(n);
    query = $('search').value = '';
    tag = '';
    save();
    setView('notes');
    openNote(n.id);
    show(true);
    renderList();
  });

  $('editor').addEventListener('input', () => {
    const sel = getSelection();
    if (!sel.rangeCount || $('toolbar').hidden) return;
    const box = sel.getRangeAt(0).getClientRects()[0] || sel.anchorNode.parentElement.getBoundingClientRect();
    const hidden = box.bottom - ($('toolbar').getBoundingClientRect().top - 12);
    if (hidden > 0) document.querySelector('#noteView .scroll').scrollTop += hidden;
  });
  $('title').oninput = e => edit({ title: e.target.value });
  $('title').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $(note().mode === 'plain' ? 'plain' : 'editor').focus(); } };
  $('plain').oninput = e => edit({ body: e.target.value });
  function addTag() {
    const value = cleanTag($('tagInput').value);
    $('tagInput').value = '';
    const n = note();
    if (n && value && !n.tags.includes(value)) { edit({ tags: [...n.tags, value] }); renderNoteMeta(); }
  }
  $('tagInput').onkeydown = e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); } };
  $('tagInput').onblur = addTag;
  $('pinBtn').onclick = () => { touch(note(), { pinned: !note().pinned }); save(); renderList(); renderNoteMeta(); };
  const closeMore = () => { $('more').open = false; };
  $('modeBtn').onclick = () => {
    const mode = note().mode === 'plain' ? 'rich' : 'plain';
    touch(note(), { mode });
    Store.setPref('mode', mode);
    save();
    openNote(currentId);
    closeMore();
  };
  const markdown = () => (note().title ? '# ' + note().title + '\n\n' : '') + note().body + '\n';
  $('mdBtn').onclick = () => {
    const name = (note().title || 'untitled').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'note';
    const url = URL.createObjectURL(new Blob([markdown()], { type: 'text/markdown' }));
    const a = make('a', { href: url, download: name + '.md' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    closeMore();
  };
  $('copyMdBtn').onclick = () => {
    navigator.clipboard.writeText(markdown()).then(
      () => { $('status').textContent = 'Copied'; },
      () => { $('status').textContent = 'Copying is blocked here'; });
    closeMore();
  };
  $('deleteBtn').onclick = () => { const n = note(); closeMore(); show(false); remove([n], 'Note moved to Recently deleted'); };
  document.addEventListener('click', e => { if (!$('more').contains(e.target)) closeMore(); });

  /* ---------- focus mode ---------- */
  const timer = Timer.create({ notify: systemNotify, open: () => setFocus(true) });
  const root = document.documentElement;
  const fullscreen = () => document.fullscreenElement || document.webkitFullscreenElement;
  const dialogOpen = () => !!document.querySelector('dialog[open]');
  let wasFull = false;

  function setFocus(on) {
    drawer(false);
    $('app').classList.toggle('focus', on);
    $('focusTools').hidden = !on;
    timer.show(on);
    if (on && view === 'notes' && note()) $(note().mode === 'plain' ? 'plain' : 'editor').focus();
    // Some browsers (iPhone) have no full screen; focus mode still works without it.
    try {
      if (on && !fullscreen()) (root.requestFullscreen || root.webkitRequestFullscreen)?.call(root)?.catch(() => {});
      else if (!on && fullscreen()) (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch(() => {});
    } catch {}
  }
  // The browser takes Esc to leave full screen. If nothing was open to close, leave focus mode too.
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(type, () => {
      if (fullscreen()) wasFull = true;
      else if (wasFull) {
        wasFull = false;
        if ($('app').classList.contains('drawer')) drawer(false);
        else if (focused() && !dialogOpen()) setFocus(false);
      }
    });
  }
  $('focusBtn').onclick = $('todoFocus').onclick = $('sideFocus').onclick = () => setFocus(true);
  $('exitFocus').onclick = () => setFocus(false);
  $('menuBtn').onclick = () => drawer(!$('app').classList.contains('drawer'));
  $('scrim').onclick = () => drawer(false);

  /* ---------- links between notes and tasks ---------- */
  const noteName = n => n.title.trim() || preview(n).slice(0, 30) || 'Untitled';
  let linking = null;   // { task } picks a note for it; { note } picks tasks for it

  function goToNote(n) {
    if (view !== 'notes') setView('notes');
    openNote(n.id);
    show(true);
  }

  function goToTask(t) {
    tag = query = $('search').value = '';
    todoFilter = 'all';
    Store.setPref('filter', 'all');
    calendar = false;
    Store.setPref('calendar', '');
    setView('todos');
    show(true);
    row(t.id)?.scrollIntoView({ block: 'nearest' });
    row(t.id)?.focus();
  }

  function makeNoteLink(t) {
    const n = alive('notes').find(x => x.id === t.note);
    if (!n) return make('button', { type: 'button', className: 'ghost', textContent: '+ note', title: 'Link a note', onclick: () => openLinker({ task: t }) });
    return make('span', { className: 'note-link' },
      make('button', { type: 'button', textContent: '¶ ' + noteName(n), title: 'Open note: ' + noteName(n), onclick: () => goToNote(n) }),
      make('button', { type: 'button', className: 'ghost', textContent: '⇄', title: 'Change or remove the link', ariaLabel: 'Change linked note for ' + t.text, onclick: () => openLinker({ task: t }) }));
  }

  function renderLinked() {
    const n = note();
    const tasks = n ? alive('todos').filter(t => t.note === n.id).sort(compare) : [];
    $('linked').hidden = !tasks.length;
    $('linkedList').replaceChildren(...tasks.map(t => make('li', { className: t.done ? 'done' : '' },
      make('input', { type: 'checkbox', checked: t.done, ariaLabel: 'Done: ' + t.text, onchange: e => changeTodo(t, { done: e.target.checked }) }),
      make('button', { type: 'button', className: 'linked-text', textContent: t.text, title: 'Show in To-do', onclick: () => goToTask(t) }),
      ...(t.due && !t.done ? [make('span', { className: 'due', textContent: new Date(t.due + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) })] : []),
      make('button', { type: 'button', className: 'ghost', textContent: '×', ariaLabel: 'Unlink ' + t.text, onclick: () => { touch(t, { note: '' }); save(); renderTodos(); } }))));
  }

  function openLinker(target) {
    linking = target;
    const forTask = !!target.task;
    $('linkTitle').textContent = forTask ? 'Link a note' : 'Link a task';
    $('linkHint').textContent = forTask ? 'For “' + target.task.text + '”' : 'For “' + noteName(target.note) + '”';
    $('linkFind').value = '';
    $('linkFind').placeholder = forTask ? 'Search notes, or name a new one' : 'Search tasks, or type a new one';
    $('unlinkNote').hidden = !(forTask && alive('notes').some(n => n.id === target.task.note));
    drawChoices();
    $('linkDialog').showModal();
  }

  function linkTo(task, noteId) {
    touch(task, { note: noteId });
    save(); renderList(); renderTodos();
    $('linkDialog').close();
  }

  function createLinked() {
    const name = $('linkFind').value.trim();
    const now = Date.now();
    if (linking.task) {
      const t = linking.task;
      const n = { id: uid(), title: name || t.text, body: '', tags: [...t.tags], pinned: false, mode: Store.getPref('mode', 'rich'), updated: now, changed: now, deleted: 0, gone: false };
      data.notes.push(n);
      linkTo(t, n.id);
      goToNote(n);
    } else if (name) {
      const n = linking.note;
      data.todos.push({ id: uid(), text: name, tags: [...n.tags], time: '', due: '', repeat: '', priority: 0, subs: [], reminded: '', done: false, completed: 0, day: 0, series: '', note: n.id, order: now, updated: now, changed: now, deleted: 0, gone: false });
      save(); renderList(); renderTodos();
      $('linkDialog').close();
    } else $('linkFind').focus();
  }

  function drawChoices() {
    const forTask = !!linking.task;
    const find = $('linkFind').value.trim().toLowerCase();
    const found = forTask
      ? alive('notes').filter(n => `${n.title} ${n.body}`.toLowerCase().includes(find)).sort((a, b) => b.updated - a.updated)
      : alive('todos').filter(t => !t.done && t.note !== linking.note.id && t.text.toLowerCase().includes(find)).sort(compare);
    const fresh = forTask
      ? `+ New note “${$('linkFind').value.trim() || linking.task.text}”`
      : (find ? `+ New task “${$('linkFind').value.trim()}”` : '');
    $('linkResults').replaceChildren(
      ...(fresh ? [make('li', {}, make('button', { type: 'button', textContent: fresh, onclick: createLinked }))] : []),
      ...found.slice(0, 30).map(x => make('li', {}, make('button', { type: 'button',
        textContent: forTask ? noteName(x) : x.text, ariaPressed: String(forTask && linking.task.note === x.id),
        onclick: () => (forTask ? linkTo(linking.task, x.id) : linkTo(x, linking.note.id)) }))));
    if (!fresh && !found.length) $('linkResults').append(make('li', { className: 'muted', textContent: 'No open tasks to link. Type to add one.' }));
  }

  $('linkTask').onclick = () => openLinker({ note: note() });
  $('linkFind').oninput = drawChoices;
  $('linkFind').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('linkResults').querySelector('button')?.click(); } };
  $('unlinkNote').onclick = () => linkTo(linking.task, '');
  $('closeLink').onclick = () => $('linkDialog').close();

  /* ---------- weekly summary ---------- */
  let weekBack = 0;
  const span = ms => { const m = Math.round(ms / 60000); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`; };

  function weekOf(back) {
    const monday = new Date();
    monday.setHours(12, 0, 0, 0);
    monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7 - 7 * back);
    const log = { ...Store.focusLog(), ...timer.running() };
    const done = alive('todos').filter(t => t.done);
    return [...Array(7)].map((_, i) => {
      const date = new Date(monday);
      date.setDate(date.getDate() + i);
      const day = iso(date);
      return {
        date, day,
        tasks: done.filter(t => dayOf(t.completed) === day),
        focus: Object.entries(log).reduce((sum, [at, ms]) => sum + (dayOf(Number(at)) === day ? ms : 0), 0)
      };
    });
  }

  function renderSummary() {
    const days = weekOf(weekBack), before = weekOf(weekBack + 1);
    const total = (list, pick) => list.reduce((n, d) => n + pick(d), 0);
    const short = d => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    $('weekRange').textContent = (weekBack === 0 ? 'This week' : weekBack === 1 ? 'Last week' : 'Week') + ` · ${short(days[0].date)} – ${short(days[6].date)}`;
    $('weekNext').disabled = weekBack === 0;

    const tile = (label, pick, format) => {
      const now = total(days, pick), then = total(before, pick);
      const change = now === then ? 'Same as the week before'
        : `${format(Math.abs(now - then))} ${now > then ? 'more' : 'less'} than the week before`;
      return make('div', { className: 'tile' }, make('span', { className: 'eyebrow', textContent: label }),
        make('strong', { textContent: format(now) }), make('span', { className: 'muted', textContent: change }));
    };
    const chart = (title, pick, format) => {
      const max = Math.max(1, ...days.map(pick));
      return make('figure', {}, make('figcaption', { className: 'eyebrow', textContent: title }),
        make('ol', { className: 'bars' }, ...days.map(d => {
          const bar = make('i');
          bar.style.height = pick(d) / max * 100 + '%';
          const name = d.date.toLocaleDateString(undefined, { weekday: 'short' });
          return make('li', { title: `${name}: ${format(pick(d))}`, className: d.day === today() ? 'now' : '' },
            make('span', { className: 'val', textContent: pick(d) ? format(pick(d)) : '·' }),
            make('span', { className: 'col' }, bar), make('span', { textContent: name }));
        })));
    };
    const finished = days.flatMap(d => d.tasks.map(t => [d, t]));
    $('weekBody').replaceChildren(
      make('div', { className: 'tiles' }, tile('Tasks finished', d => d.tasks.length, String), tile('Focus time', d => d.focus, span)),
      chart('Tasks finished each day', d => d.tasks.length, String),
      chart('Focus time each day', d => d.focus, span),
      make('p', { className: 'eyebrow', textContent: 'What you finished' }),
      finished.length
        ? make('ul', { className: 'finished' }, ...finished.map(([d, t]) => make('li', {},
            make('span', { className: 'muted', textContent: d.date.toLocaleDateString(undefined, { weekday: 'short' }) }), make('span', { textContent: t.text }))))
        : make('p', { className: 'muted', textContent: 'Nothing finished in this week yet.' }),
      make('p', { className: 'muted footnote', textContent: 'Focus time is counted by the timer. Deleted tasks are not counted.' }));
  }

  function openWeek() { weekBack = 0; renderSummary(); $('weekDialog').showModal(); }
  $('weekBtn').onclick = () => { drawer(false); openWeek(); };
  $('weekPrev').onclick = () => { weekBack++; renderSummary(); };
  $('weekNext').onclick = () => { if (weekBack) { weekBack--; renderSummary(); } };
  $('closeWeek').onclick = () => $('weekDialog').close();

  /* ---------- shortcut guide ---------- */
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
  const CTRL = MAC ? '⌘' : 'Ctrl', ALT = MAC ? 'Option' : 'Alt';
  const SHORTCUTS = [
    ['Anywhere', [['?  or  ' + CTRL + ' /', 'This guide'], [ALT + ' F', 'Focus mode on or off'], [ALT + ' N', 'New note'], [ALT + ' W', 'Weekly summary'], [ALT + ' C', 'Calendar view'],
      ['/', 'Search'], [CTRL + ' \\', 'Show or hide the sidebar'], ['Esc', 'Close, or leave focus mode']]],
    ['Writing', [[CTRL + ' B', 'Bold'], [CTRL + ' I', 'Italic'], [CTRL + ' K', 'Add a link'], ['Tab / Shift Tab', 'Indent or outdent a list'],
      [CTRL + ' Enter', 'Tick a checklist line'], ['/', 'Insert menu, at the start of a line']]],
    ['Tasks', [['↑ ↓', 'Move between tasks'], ['Enter', 'Tick or untick'], ['E', 'Edit'], ['Space', 'Select'], ['Shift ↑ ↓', 'Select several'], ['Delete', 'Delete'], [CTRL + ' Z', 'Undo'], [CTRL + ' Shift Z', 'Redo']]]
  ];
  $('keysBody').replaceChildren(...SHORTCUTS.map(([title, rows]) => make('section', {},
    make('p', { className: 'eyebrow', textContent: title }),
    make('dl', {}, ...rows.flatMap(([keys, what]) => [make('dt', {}, make('kbd', { textContent: keys })), make('dd', { textContent: what })])))));
  function toggleKeys() {
    if ($('keysDialog').open) return $('keysDialog').close();
    if (dialogOpen()) return;
    drawer(false);
    $('keysDialog').showModal();
  }
  $('keysBtn').onclick = toggleKeys;
  $('closeKeys').onclick = () => $('keysDialog').close();

  /* ---------- slash menu ---------- */
  const COMMANDS = [['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['ul', 'Bulleted list'], ['ol', 'Numbered list'],
    ['check', 'Checklist'], ['quote', 'Quote'], ['pre', 'Code block'], ['hr', 'Divider']];
  let choices = [], chosen = 0;
  const closeSlash = () => { $('slash').hidden = true; };
  function pick(type) { closeSlash(); editor.applySlash(type); }

  function drawSlash() {
    $('slash').replaceChildren(...choices.map(([type, label], i) => make('button', {
      type: 'button', role: 'option', textContent: label, ariaSelected: String(i === chosen),
      onmousedown: e => e.preventDefault(), onclick: () => pick(type)
    })));
    $('slash').children[chosen]?.scrollIntoView({ block: 'nearest' });
  }

  function updateSlash() {
    const found = editor.slashQuery();
    choices = found ? COMMANDS.filter(([type, label]) => (type + ' ' + label).toLowerCase().includes(found.query)) : [];
    if (!choices.length) return closeSlash();
    chosen = 0;
    const menu = $('slash');
    menu.hidden = false;
    drawSlash();
    menu.style.left = Math.min(found.left, innerWidth - menu.offsetWidth - 12) + 'px';
    const below = found.bottom + 6;
    menu.style.top = (below + menu.offsetHeight < innerHeight ? below : Math.max(8, found.top - menu.offsetHeight - 6)) + 'px';
  }
  $('editor').addEventListener('input', e => { if (e.inputType === 'insertText' || !$('slash').hidden) updateSlash(); });
  $('editor').addEventListener('blur', closeSlash);
  document.addEventListener('keydown', e => {   // capture, so the menu sees keys before the editor
    if ($('slash').hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      chosen = (chosen + (e.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length;
      drawSlash();
    } else if (e.key === 'Enter' || e.key === 'Tab') pick(choices[chosen][0]);
    else if (e.key === 'Escape') closeSlash();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  /* ---------- links ---------- */
  let activeLink = null;
  $('linkRemove').onclick = () => { if (activeLink) editor.unlink(activeLink); $('linkchip').hidden = true; };
  $('linkRemove').onmousedown = e => e.preventDefault();

  $('editTags').onclick = () => openTags();
  $('pickTags').onclick = () => openTags(note());
  $('closeTags').onclick = () => $('tagsDialog').close();
  $('newTagForm').onsubmit = e => {
    e.preventDefault();
    const name = cleanTag($('newTag').value);
    if (!name) return;
    tagInfo(name);
    if (tagTarget && !tagTarget.tags.includes(name)) touch(tagTarget, { tags: [...tagTarget.tags, name] });
    $('newTag').value = '';
    retag();
  };
  $('notifyBtn').onclick = async () => {
    try { await Notification.requestPermission(); } catch {}
    notifyStatus();
    if (Notification.permission !== 'granted') $('notifyState').textContent = 'Notifications were not allowed here. Reminders still show inside Scribe.';
  };

  /* ---------- send a checklist line to To-do ---------- */
  function checkLine() {
    const sel = getSelection();
    const node = sel.rangeCount && sel.anchorNode;
    const li = node && (node.nodeType === 1 ? node : node.parentElement)?.closest('#editor ul.check > li');
    return li ? li.textContent.replaceAll('\u200B', '').trim() : '';
  }
  $('toTask').onmousedown = e => e.preventDefault();
  $('toTask').onclick = () => {
    const text = checkLine();
    const n = note();
    if (!text || !n) return;
    if (alive('todos').some(t => !t.done && t.text === text)) { $('status').textContent = 'Already in To-do'; return; }
    const now = Date.now();
    data.todos.push({ id: uid(), text, tags: [...n.tags], time: '', due: '', repeat: '', priority: 0, subs: [], reminded: '', done: false, completed: 0, day: 0, series: '', note: n.id, order: now, updated: now, changed: now, deleted: 0, gone: false });
    save(); renderList(); renderTodos();
    $('status').textContent = 'Added to To-do';
  };

  /* ---------- floating things ---------- */
  function place(el, x, y) {
    el.hidden = false;
    el.style.left = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px';
    el.style.top = Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) + 'px';
  }

  /* ---------- formatting bar beside highlighted text ---------- */
  let dragging = false;
  function drawSelbar() {
    const sel = getSelection();
    const range = sel.rangeCount && sel.getRangeAt(0);
    if (dragging || !range || range.collapsed || view !== 'notes' || $('editor').hidden || !$('editor').contains(range.commonAncestorContainer)) {
      $('selbar').hidden = true;
      return;
    }
    const box = range.getBoundingClientRect();
    $('selbar').hidden = false;
    // Touch screens show their own menu above the text, so sit below it there.
    const below = matchMedia('(pointer: coarse)').matches || box.top < 70;
    place($('selbar'), box.left + box.width / 2 - $('selbar').offsetWidth / 2, below ? box.bottom + 10 : box.top - $('selbar').offsetHeight - 8);
  }
  document.addEventListener('selectionchange', drawSelbar);
  $('editor').addEventListener('pointerdown', () => { dragging = true; });
  addEventListener('pointerup', () => { if (dragging) { dragging = false; drawSelbar(); } });
  document.querySelector('#noteView .scroll').addEventListener('scroll', drawSelbar);
  $('selbar').onmousedown = e => e.preventDefault();
  $('selbar').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.block) editor.setBlock(b.dataset.block);
    else if (b.dataset.inline === 'link') openLink();
    else editor.format(b.dataset.inline);
    $('selbar').hidden = true;
  };

  /* ---------- several tasks at once ---------- */
  let selecting = false, anchorTask = '';
  const row = id => $('todos').querySelector(`li[data-id="${CSS.escape(id)}"]`);
  const chosenList = () => alive('todos').filter(t => chosenTasks.has(t.id));

  function markChosen() {
    $('todos').querySelectorAll('li[data-id]').forEach(li => li.classList.toggle('picked', chosenTasks.has(li.dataset.id)));
    drawBulk();
  }

  function choose(id, range) {
    const ids = [...$('todos').querySelectorAll('li[data-id]')].map(li => li.dataset.id);
    if (range && anchorTask && ids.includes(anchorTask)) {
      const [a, b] = [ids.indexOf(anchorTask), ids.indexOf(id)].sort((x, y) => x - y);
      ids.slice(a, b + 1).forEach(x => chosenTasks.add(x));
    } else {
      chosenTasks.has(id) ? chosenTasks.delete(id) : chosenTasks.add(id);
      anchorTask = id;
    }
    markChosen();
  }

  function stopSelecting() {
    selecting = false;
    chosenTasks.clear();
    markChosen();
  }

  function drawBulk() {
    const count = view === 'todos' ? chosenList().length : 0;
    $('selectBtn').textContent = selecting ? 'Stop selecting' : 'Select';
    $('todoView').classList.toggle('selecting', selecting || count > 0);
    $('bulk').hidden = !count;
    if (!count) return;
    $('bulkCount').textContent = count + ' selected';
    const options = (el, title, list) => el.replaceChildren(make('option', { value: '', textContent: title, selected: true, disabled: true }),
      ...list.map(([value, textContent]) => make('option', { value, textContent })));
    options($('bulkMove'), 'Move', [['0', 'Today'], ['1', 'Tomorrow'], ['7', 'Next week'], ['none', 'Someday']]);
    options($('bulkPriority'), 'Priority', [['3', 'High'], ['2', 'Normal'], ['1', 'Low']]);
    options($('bulkTag'), 'Tag', allTags().map(n => [n, n]));
  }

  function changeMany(items, changes) {
    for (const t of items) {
      const next = typeof changes === 'function' ? changes(t) : { ...changes };
      if ('done' in next) next.completed = next.done ? Date.now() : 0;
      const newlyDone = next.done && !t.done;
      touch(t, next);
      if (newlyDone && t.repeat) scheduleNext(t);
    }
    save(); renderList(); renderTodos();
  }

  const dayFromNow = days => { const d = new Date(); d.setDate(d.getDate() + days); return iso(d); };
  const moveTo = value => (value === 'none' ? { due: '', time: '', repeat: '', day: 0 } : { due: dayFromNow(Number(value)), day: 0 });

  $('selectBtn').onclick = () => { if (selecting || chosenTasks.size) stopSelecting(); else { selecting = true; drawBulk(); } };
  $('bulkDone').onclick = () => { const items = chosenList(); stopSelecting(); changeMany(items, { done: true }); };
  $('bulkMove').onchange = e => changeMany(chosenList(), moveTo(e.target.value));
  $('bulkPriority').onchange = e => changeMany(chosenList(), { priority: Number(e.target.value) });
  $('bulkTag').onchange = e => { const name = e.target.value; tagInfo(name); changeMany(chosenList(), t => ({ tags: [...new Set([...t.tags, name])] })); };
  $('bulkDelete').onclick = () => { const items = chosenList(); selecting = false; chosenTasks.clear(); drawBulk(); remove(items, `${items.length} tasks deleted`); };
  $('bulkCancel').onclick = stopSelecting;

  // Ctrl/Cmd-click or Shift-click picks rows; in select mode a plain click does too.
  const picking = e => selecting || e.ctrlKey || e.metaKey || e.shiftKey;
  $('todos').addEventListener('mousedown', e => { if (e.target.closest('li[data-id]') && picking(e) && !e.target.closest('.grip')) e.preventDefault(); }, true);
  $('todos').addEventListener('click', e => {
    const li = e.target.closest('li[data-id]');
    if (!li || !picking(e) || e.target.closest('.grip')) return;
    e.preventDefault();
    e.stopPropagation();
    choose(li.dataset.id, e.shiftKey);
  }, true);

  /* ---------- keyboard: arrows to move, Enter to tick ---------- */
  $('todos').addEventListener('keydown', e => {
    const li = e.target;
    if (!li.matches('li[data-id]')) return;
    const t = data.todos.find(x => x.id === li.dataset.id);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next = e.key === 'ArrowDown' ? li.nextElementSibling : li.previousElementSibling;
      if (next) { next.focus(); if (e.shiftKey) { chosenTasks.add(li.dataset.id); chosenTasks.add(next.dataset.id); markChosen(); } }
    } else if (e.key === 'Enter') li.querySelector(':scope > input[type=checkbox]').click();
    else if (e.key === ' ') choose(t.id);
    else if (e.key === 'e') { const area = li.querySelector('textarea'); area.focus(); area.setSelectionRange(area.value.length, area.value.length); }
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      const next = (li.nextElementSibling || li.previousElementSibling)?.dataset.id;
      remove([t], 'Task deleted');
      setTimeout(() => next && row(next)?.focus(), 300);
    } else if (e.key === 'Escape') { stopSelecting(); li.blur(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  addEventListener('keydown', e => {
    if (view !== 'todos' || document.querySelector('dialog[open]') || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    if (document.activeElement !== document.body) return;
    const rows = $('todos').querySelectorAll('li[data-id]');
    if (rows.length) { e.preventDefault(); rows[e.key === 'ArrowDown' ? 0 : rows.length - 1].focus(); }
  });

  /* ---------- right-click and long-press menu ---------- */
  const closeMenu = () => { $('ctx').hidden = true; };

  function openMenu(x, y, entries) {
    $('ctx').replaceChildren(...entries.map(entry => (entry === '-' ? make('hr') : make('button', {
      type: 'button', role: 'menuitem', textContent: entry[0], className: entry[2] || '',
      onclick: () => { closeMenu(); entry[1](); }
    }))));
    $('ctx').hidden = true;
    place($('ctx'), x, y);
    $('ctx').querySelector('button').focus({ preventScroll: true });
  }

  function menuFor(target, x, y) {
    const li = target.closest('#todos li[data-id]');
    const item = target.closest('#list [data-id]');
    if (li) {
      const t = data.todos.find(v => v.id === li.dataset.id);
      openMenu(x, y, [
        [t.done ? 'Mark as not done' : 'Mark as done', () => changeMany([t], { done: !t.done })],
        ['Add a step', () => { stepFor = t.id; openRows.add(t.id); renderTodos(); $('todos').querySelector('.step-input')?.focus(); }],
        ['Tags…', () => openTags(t)],
        ['Link a note…', () => openLinker({ task: t })],
        [chosenTasks.has(t.id) ? 'Unselect' : 'Select', () => choose(t.id)],
        '-',
        ['Priority: High', () => changeMany([t], { priority: 3 })],
        ['Priority: Normal', () => changeMany([t], { priority: 2 })],
        ['Priority: Low', () => changeMany([t], { priority: 1 })],
        '-',
        ['Move to today', () => changeMany([t], moveTo('0'))],
        ['Move to tomorrow', () => changeMany([t], moveTo('1'))],
        ['Move to someday', () => changeMany([t], moveTo('none'))],
        '-',
        ['Delete', () => remove([t], 'Task deleted')]
      ]);
      return true;
    }
    if (item) {
      const n = data.notes.find(v => v.id === item.dataset.id);
      openMenu(x, y, [
        ['Open', () => { openNote(n.id); show(true); }],
        [n.pinned ? 'Unpin' : 'Pin', () => { touch(n, { pinned: !n.pinned }); save(); renderList(); if (note()) renderNoteMeta(); }],
        ['Tags…', () => openTags(n)],
        ['Duplicate', () => {
          const now = Date.now();
          data.notes.push({ ...n, id: uid(), title: (n.title || 'Untitled') + ' copy', tags: [...n.tags], pinned: false, updated: now, changed: now });
          save(); renderList();
        }],
        ['Copy as Markdown', () => navigator.clipboard.writeText((n.title ? '# ' + n.title + '\n\n' : '') + n.body).catch(() => {})],
        '-',
        ['Delete', () => remove([n], 'Note moved to Recently deleted')]
      ]);
      return true;
    }
    return false;
  }

  document.addEventListener('contextmenu', e => {
    if (e.target === document.activeElement && e.target.matches('textarea, input[type=text]')) return;   // keep copy and paste
    if (menuFor(e.target, e.clientX, e.clientY)) e.preventDefault();
  });
  // iPhones don't send "contextmenu" for a long press, so time it ourselves.
  let press = null, swallow = false;
  const cancelPress = () => { clearTimeout(press?.timer); press = null; };
  document.addEventListener('pointerdown', e => {
    swallow = false;
    if (!$('ctx').hidden && !$('ctx').contains(e.target)) closeMenu();
    if (e.pointerType !== 'touch' || e.target.closest('input, button.grip, select') || !e.target.closest('#todos li[data-id], #list [data-id]')) return;
    const { target, clientX: x, clientY: y } = e;
    press = { x, y, timer: setTimeout(() => { swallow = menuFor(target, x, y); press = null; }, 500) };
  });
  document.addEventListener('pointermove', e => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress(); });
  document.addEventListener('pointerup', cancelPress);
  document.addEventListener('pointercancel', cancelPress);
  document.addEventListener('click', e => { if (swallow && !$('ctx').contains(e.target)) { e.preventDefault(); e.stopPropagation(); swallow = false; } }, true);
  $('ctx').onkeydown = e => {
    const items = [...$('ctx').querySelectorAll('button')];
    const at = items.indexOf(document.activeElement);
    if (e.key === 'Escape') closeMenu();
    else if (e.key === 'ArrowDown') items[(at + 1) % items.length].focus();
    else if (e.key === 'ArrowUp') items[(at - 1 + items.length) % items.length].focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  addEventListener('resize', closeMenu);

  /* ---------- sidebar: drag to resize, or tuck away ---------- */
  function setSide(width, hidden) {
    const value = Math.min(440, Math.max(230, Number(width) || 300));
    $('app').style.setProperty('--side-w', value + 'px');
    $('app').classList.toggle('no-side', hidden);
    Store.setPref('side', String(value));
    Store.setPref('sideHidden', hidden ? '1' : '');
  }
  const sideWidth = () => Number(Store.getPref('side', '300'));
  const sideHidden = () => $('app').classList.contains('no-side');
  $('hideSide').onclick = () => setSide(sideWidth(), true);
  $('showSide').onclick = () => setSide(sideWidth(), false);
  $('resizer').onpointerdown = e => {
    e.preventDefault();
    $('app').classList.add('resizing');
    const move = ev => setSide(ev.clientX, ev.clientX < 160);
    const up = () => {
      $('app').classList.remove('resizing');
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };
  $('resizer').onkeydown = e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setSide(sideWidth() + (e.key === 'ArrowLeft' ? -20 : 20), false); }
  };
  addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.code === 'Backslash') { e.preventDefault(); setSide(sideWidth(), !sideHidden()); } });
  setSide(sideWidth(), Store.getPref('sideHidden', '') === '1');

  /* ---------- recently deleted and backup reminder ---------- */
  $('trashBtn').onclick = () => { renderTrash(); $('trash').showModal(); };
  $('closeTrash').onclick = () => $('trash').close();
  $('nudgeBackup').onclick = () => $('backupBtn').click();
  $('nudgeLater').onclick = backedUp;

  function greet() {
    const h = new Date().getHours();
    const text = h < 5 ? 'Burning the midnight oil.' : h < 12 ? 'Good morning.' : h < 17 ? 'Good afternoon.' : h < 22 ? 'Good evening.' : 'Winding down.';
    $('greeting').textContent = $('emptyHello').textContent = text;
  }

  let savedRange = null;
  $('toolbar').addEventListener('mousedown', e => e.preventDefault());   // keep the selection
  $('toolbar').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'toolsMore') { b.ariaExpanded = String($('toolbar').classList.toggle('open')); return; }
    if (b.dataset.block) editor.setBlock(b.dataset.block);
    else if (b.dataset.inline === 'hr') editor.insertDivider();
    else if (b.dataset.inline === 'link') openLink();
    else if (b.dataset.inline === 'indent') editor.indent(1);
    else if (b.dataset.inline === 'outdent') editor.indent(-1);
    else editor.format(b.dataset.inline);
  });
  function openLink() {
    savedRange = editor.selection();
    if (!savedRange) return;
    $('linkbar').hidden = false;
    $('linkInput').value = '';
    $('linkInput').focus();
  }
  $('linkbar').onsubmit = e => {
    e.preventDefault();
    const url = $('linkInput').value.trim();
    $('linkbar').hidden = true;
    if (url) editor.link(url, savedRange);
  };
  $('linkCancel').onclick = () => { $('linkbar').hidden = true; };
  document.addEventListener('selectionchange', () => {
    const type = editor.currentType();
    all('[data-block]').forEach(b => b.classList.toggle('on', b.dataset.block === type));
    activeLink = editor.linkAtCaret();
    $('linkchip').hidden = !activeLink;
    $('taskchip').hidden = !!activeLink || !checkLine();
    if (activeLink) {
      $('linkOpen').href = activeLink.href;
      $('linkOpen').textContent = 'Open ' + (activeLink.host || activeLink.href) + ' ↗';
    }
  });

  $('todoText').oninput = () => { if (!$('todoText').value) literal = false; previewDate(); };
  $('todoDue').oninput = $('todoTime').oninput = previewDate;
  $('parsed').querySelector('button').onclick = () => { literal = true; previewDate(); $('todoText').focus(); };
  $('todoForm').onsubmit = e => {
    e.preventDefault();
    const d = draft();
    if (!d.text) return;
    const tags = [...new Set([...picked, ...d.tags, ...(tag ? [tag] : [])])];
    picked.clear();
    tags.forEach(tagInfo);
    const chosenDue = $('todoDue').value || d.due;
    const someday = todoFilter === 'someday' && !chosenDue;
    const time = someday ? '' : $('todoTime').value || d.time;
    const repeat = someday ? '' : $('todoRepeat').value;
    const due = someday ? '' : chosenDue || (todoFilter === 'today' || time || repeat ? today() : '');
    const priority = Number($('todoPriority').value) || (todoFilter === 'high' ? 3 : 0);
    const now = Date.now();
    data.todos.push({ id: uid(), text: d.text, tags, time, due, repeat, priority, subs: [], reminded: '', early: due ? Number($('todoEarly').value) : 0, warned: '', done: false, completed: 0, day: 0, series: '', order: now, updated: now, changed: now, deleted: 0, gone: false });
    if (todoFilter === 'done' || (todoFilter === 'someday' && !someday) || (todoFilter === 'upcoming' && !(due > today()))) todoFilter = 'all';
    e.target.reset();
    literal = false;
    previewDate();
    save(); renderList(); renderTodos();
    $('todoText').focus();
    checkReminders();
  };
  $('clearDone').onclick = () => remove(alive('todos').filter(t => t.done), 'Completed tasks moved to Recently deleted');

  addEventListener('keydown', e => {
    const typing = e.target.closest('input, textarea, [contenteditable="true"]');
    if ((e.ctrlKey || e.metaKey) && e.code === 'Slash' || e.key === '?' && !typing) { e.preventDefault(); return toggleKeys(); }
    if (dialogOpen()) return;   // a dialog handles its own keys
    if (e.key === '/' && !typing) { e.preventDefault(); if (focused()) drawer(true); else show(false); $('search').focus(); }
    else if (e.altKey && e.code === 'KeyN') { e.preventDefault(); setView('notes'); newNote(); }
    else if (e.altKey && e.code === 'KeyF') { e.preventDefault(); setFocus(!focused()); }
    else if (e.altKey && e.code === 'KeyW') { e.preventDefault(); openWeek(); }
    else if (e.altKey && e.code === 'KeyC') { e.preventDefault(); if (view !== 'todos') { setView('todos'); show(true); setCalendar(true); } else setCalendar(!calendar); }
    else if (view === 'todos' && (e.ctrlKey || e.metaKey) && (e.code === 'KeyZ' || e.code === 'KeyY')) {
      // A text box with something typed in it keeps its own undo.
      const field = e.target.closest('textarea, input:not([type=checkbox]), [contenteditable="true"]');
      if (field && (field.value ?? field.textContent)) return;
      e.preventDefault();
      if (e.code === 'KeyY' || e.shiftKey) redo(); else undo();
    }
    else if (e.key === 'Escape' && $('app').classList.contains('drawer')) drawer(false);
    else if (e.key === 'Escape' && focused() && !e.defaultPrevented) setFocus(false);
    else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK' && view === 'notes') { e.preventDefault(); openLink(); }
  });

  document.execCommand('defaultParagraphSeparator', false, 'p');
  applyTheme();
  for (const name of ['study', 'health', 'home', 'errands']) {
    const t = data.tags.find(x => x.id === name && !x.gone);
    if (t && ![...data.notes, ...data.todos].some(x => x.tags.includes(name))) touch(t, { gone: true });
  }
  for (const x of [...data.notes, ...data.todos]) if (x.deleted && !x.gone && Date.now() - x.deleted > 30 * 864e5) purge(x);
  if (!Store.getPref('backup', '')) Store.setPref('backup', String(Date.now()));
  $('nudge').hidden = Date.now() - Number(Store.getPref('backup', '0')) < 7 * 864e5;
  greet();
  setInterval(greet, 6e5);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  save();
  if (note()) openNote(currentId);
  setView(view);
  new ResizeObserver(() => $('todos').querySelectorAll('textarea').forEach(fit)).observe($('todos'));
  notifyStatus();
  checkReminders();
  setInterval(checkReminders, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkReminders(); });
})();
