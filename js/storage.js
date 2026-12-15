/* Preferences live in cookies. Notes and tasks live in localStorage,
   because a cookie holds only about 4 KB. */
const Store = (() => {
  const KEY = 'scribe.data';
  const OLD_KEY = 'margin.data';   // the app's earlier name

  const local = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } }
  };

  function getPref(name, fallback) {
    let match = null;
    try { match = document.cookie.match(new RegExp('(?:^|; )scribe_' + name + '=([^;]*)'))
      || document.cookie.match(new RegExp('(?:^|; )margin_' + name + '=([^;]*)')); } catch {}
    if (match) return decodeURIComponent(match[1]);
    // Browsers ignore cookies on file:// pages, so keep a mirror.
    return local.get('scribe.pref.' + name) ?? local.get('margin.pref.' + name) ?? fallback;
  }

  function setPref(name, value) {
    try {
      document.cookie = `scribe_${name}=${encodeURIComponent(value)}; max-age=31536000; path=/; SameSite=Lax`;
    } catch {}
    local.set('scribe.pref.' + name, value);
  }

  const str = v => (typeof v === 'string' ? v : '');
  const num = v => (Number.isFinite(v) ? v : Date.now());
  /* "changed" decides which copy wins when two are merged. */
  const meta = x => ({
    id: x.id, updated: num(x.updated), changed: num(x.changed ?? x.updated),
    deleted: Number.isFinite(x.deleted) ? x.deleted : 0, gone: !!x.gone
  });

  /* Accept only well-formed records, whether loaded or imported. */
  function clean(data) {
    const arr = v => (Array.isArray(v) ? v.filter(x => x && typeof x.id === 'string') : []);
    const tagList = v => (Array.isArray(v) ? v.filter(t => typeof t === 'string') : []);
    return {
      tags: arr(data?.tags).map(t => ({
        ...meta(t),
        color: Number.isInteger(t.color) && t.color >= 0 && t.color < 8 ? t.color : 0,
        weight: [1, 2, 3].includes(t.weight) ? t.weight : 2
      })),
      notes: arr(data?.notes).map(n => ({
        ...meta(n), title: str(n.title), body: str(n.body),
        tags: tagList(n.tags),
        pinned: !!n.pinned, mode: n.mode === 'plain' ? 'plain' : 'rich'
      })),
      todos: arr(data?.todos).map(t => ({
        ...meta(t), text: str(t.text), done: !!t.done,
        due: /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : '',
        repeat: ['daily', 'weekly', 'monthly'].includes(t.repeat) ? t.repeat : '',
        tags: tagList(t.tags),
        time: /^([01]\d|2[0-3]):[0-5]\d$/.test(t.time) ? t.time : '', reminded: str(t.reminded),
        completed: t.done ? num(t.completed ?? t.changed ?? t.updated) : 0,
        priority: [1, 2, 3].includes(t.priority) ? t.priority : (t.important ? 3 : 0),   // 0 follows the tags
        subs: (Array.isArray(t.subs) ? t.subs : []).filter(x => x && typeof x.text === 'string').map(x => ({ id: str(x.id), text: x.text, done: !!x.done })),
        day: Number.isInteger(t.day) ? t.day : 0, series: str(t.series), note: str(t.note),
        early: [10, 60, 1440].includes(t.early) ? t.early : 0, warned: str(t.warned),
        order: Number.isFinite(t.order) ? t.order : num(t.updated)
      }))
    };
  }

  function load() {
    const raw = local.get(KEY) ?? local.get(OLD_KEY);
    if (raw === null) return null;
    try { return clean(JSON.parse(raw)); }
    catch { local.set(KEY + '.corrupt', raw); return null; }
  }

  /* Combine two copies item by item, so one tab never wipes another's work. */
  function merge(mine, theirs) {
    let count = 0;
    for (const kind of ['tags', 'notes', 'todos']) {
      const byId = new Map(mine[kind].map(x => [x.id, x]));
      for (const item of theirs[kind]) {
        const old = byId.get(item.id);
        if (!old) { byId.set(item.id, item); count++; }
        else if (item.changed > old.changed) { Object.assign(old, item); count++; }
      }
      mine[kind] = [...byId.values()];
    }
    return count;
  }

  function save(data) {
    const stored = load();
    if (stored) merge(data, stored);
    return local.set(KEY, JSON.stringify(data));
  }

  /* Focus time: how long each stretch of focus lasted, keyed by when it began. */
  const FOCUS_KEY = 'scribe.focus';
  function focusLog() {
    try {
      const raw = JSON.parse(local.get(FOCUS_KEY) ?? '{}');
      return Object.fromEntries(Object.entries(raw).filter(([at, ms]) => Number(at) > 0 && Number.isFinite(ms) && ms > 0));
    } catch { return {}; }
  }
  function addFocus(entries) {
    const log = focusLog();
    for (const [at, ms] of Object.entries(entries ?? {})) if (Number(at) > 0 && Number.isFinite(ms) && ms > (log[at] ?? 0)) log[at] = ms;
    local.set(FOCUS_KEY, JSON.stringify(log));
  }

  return { KEY, load, clean, merge, save, getPref, setPref, focusLog, addFocus };
})();
