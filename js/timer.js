/* Focus timer: focus and break rounds, with a longer break after every fourth round. */
const Timer = (() => {
  const make = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
  const day = () => new Date().toDateString();
  const NAMES = { focus: 'Focus', rest: 'Break', long: 'Long break' };
  const LIMITS = { focus: [1, 180], rest: [1, 60] };

  function create({ notify, open }) {
    let s = { focus: 25, rest: 5, sound: true, phase: 'focus', left: 25 * 60000, end: 0, rounds: 0, day: day() };
    try { s = { ...s, ...JSON.parse(Store.getPref('timer', '{}')) }; } catch {}
    let tick = null, audio = null, inFocus = false, message = '';
    // small: shrunk to a pill so it doesn't cover the page

    const save = () => Store.setPref('timer', JSON.stringify(s));
    const length = phase => (phase === 'focus' ? s.focus : phase === 'long' ? s.rest * 3 : s.rest) * 60000;
    const left = () => (s.end ? Math.max(0, s.end - Date.now()) : s.left);
    const clock = ms => { const t = Math.ceil(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

    const button = (text, className, onclick) => make('button', { type: 'button', textContent: text, className, onclick });
    const phase = make('span', { className: 'timer-phase' });
    const time = button('', 'timer-time', () => { if (!inFocus) open(); });
    const fill = make('i');
    const start = button('Start', 'primary', () => (s.end ? pause() : run()));
    const reset = button('Reset', 'ghost', () => go(s.phase));
    const skip = button('Skip', 'ghost', () => go(next(false)));
    const gear = button('Settings', 'ghost', () => { settings.hidden = !settings.hidden; gear.ariaExpanded = String(!settings.hidden); });
    gear.ariaExpanded = 'false';
    const number = key => make('input', { type: 'number', min: LIMITS[key][0], max: LIMITS[key][1], value: s[key], onchange: e => {
      const [low, high] = LIMITS[key];
      setLength(key, Math.min(high, Math.max(low, Math.round(Number(e.target.value)) || s[key])));
    } });
    const focusInput = number('focus'), restInput = number('rest');
    const sound = make('input', { type: 'checkbox', checked: s.sound, onchange: e => { s.sound = e.target.checked; save(); } });
    const presets = [[15, 3], [25, 5], [50, 10]].map(([f, r]) => {
      const b = button(`${f} / ${r}`, 'preset', () => { setLength('focus', f); setLength('rest', r); });
      b.dataset.f = f; b.dataset.r = r;
      return b;
    });
    const settings = make('div', { className: 'timer-settings', hidden: true },
      make('div', { className: 'timer-presets' }, ...presets),
      make('label', {}, 'Focus minutes', focusInput),
      make('label', {}, 'Break minutes', restInput),
      make('label', {}, 'Chime when time is up', sound));
    const shrink = button('Hide', 'ghost timer-shrink', () => { s.small = true; save(); draw(); });
    shrink.title = 'Shrink the timer';
    const grow = button('⤢', 'timer-grow', () => { s.small = false; save(); draw(); });
    grow.title = grow.ariaLabel = 'Show the whole timer';
    const box = make('div', { className: 'timer float', hidden: true },
      settings,
      make('div', { className: 'timer-row' }, make('div', { className: 'timer-read' }, phase, time), start, reset, skip, gear, shrink, grow),
      make('span', { className: 'timer-track' }, fill));
    box.setAttribute('role', 'group');
    box.ariaLabel = 'Focus timer';
    document.body.append(box);

    function draw() {
      const ms = left();
      const running = !!s.end;
      phase.textContent = message || `${NAMES[s.phase]}${s.rounds ? ` · ${s.rounds} done today` : ''}`;
      time.textContent = clock(ms);
      time.title = inFocus ? '' : 'Back to focus mode';
      fill.style.width = `${100 * (1 - ms / length(s.phase))}%`;
      start.textContent = running ? 'Pause' : ms < length(s.phase) ? 'Resume' : 'Start';
      for (const b of presets) b.ariaPressed = String(Number(b.dataset.f) === s.focus && Number(b.dataset.r) === s.rest);
      box.classList.toggle('mini', !inFocus);
      box.classList.toggle('small', inFocus && !!s.small);
      document.body.classList.toggle('timer-open', inFocus && !s.small);
      box.classList.toggle('running', running);
      box.hidden = !inFocus && !running;
      if (!inFocus || s.small) { settings.hidden = true; gear.ariaExpanded = 'false'; }
    }

    function setLength(key, value) {
      const current = (key === 'focus') === (s.phase === 'focus');
      const untouched = !s.end && s.left === length(s.phase);
      s[key] = value;
      (key === 'focus' ? focusInput : restInput).value = value;
      // A round that has not begun picks up the new length; one in progress keeps its own.
      if (current && untouched) s.left = length(s.phase);
      save(); draw();
    }

    // Which phase follows this one. Only a finished focus round counts towards the long break.
    function next(finished) {
      if (s.phase !== 'focus') return 'focus';
      return finished && s.rounds % 4 === 0 ? 'long' : 'rest';
    }

    // Write down the focus time that has just ended.
    function bank() {
      if (s.from && s.phase === 'focus') Store.addFocus({ [s.from]: Math.min(Date.now(), s.end || Date.now()) - s.from });
      s.from = 0;
    }

    function go(to) {
      bank();
      clearInterval(tick);
      message = '';
      s.phase = to; s.end = 0; s.left = length(to);
      save(); draw();
    }

    function run() {
      message = '';
      if (day() !== s.day) { s.day = day(); s.rounds = 0; }
      // Sound has to be unlocked by a click.
      try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
      s.end = Date.now() + (s.left || length(s.phase));
      s.from = s.phase === 'focus' ? Date.now() : 0;
      s.small = true;
      save(); watch(); draw();
    }

    function pause() {
      s.left = left(); bank(); s.end = 0;
      clearInterval(tick);
      save(); draw();
    }

    function chime() {
      if (!s.sound || !audio) return;
      [660, 880, 1320].forEach((frequency, i) => {
        const osc = audio.createOscillator(), gain = audio.createGain(), at = audio.currentTime + i * 0.22;
        osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
        osc.connect(gain).connect(audio.destination);
        osc.start(at); osc.stop(at + 1);
      });
    }

    function finish() {
      if (day() !== s.day) { s.day = day(); s.rounds = 0; }
      const was = s.phase;
      if (was === 'focus') s.rounds++;
      go(next(true));
      s.small = false;
      save();
      message = was === 'focus' ? 'Round done. Time for a break.' : 'Break over. Ready when you are.';
      draw(); chime(); notify('Scribe', message);
    }

    function watch() {
      clearInterval(tick);
      tick = setInterval(() => (left() ? draw() : finish()), 250);
    }

    if (day() !== s.day) { s.day = day(); s.rounds = 0; }
    if (s.end) { if (left()) watch(); else finish(); }
    draw();

    const running = () => (s.end && s.from && s.phase === 'focus' ? { [s.from]: Math.min(Date.now(), s.end) - s.from } : {});
    return { show(on) { inFocus = on; draw(); }, running };
  }

  return { create };
})();
