/* Small, quick animations. All of them stand down when the device asks for less motion. */
const Motion = (() => {
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const EASE = 'cubic-bezier(.2,.8,.2,1)';
  const SPRING = 'cubic-bezier(.3,1.5,.5,1)';

  /* Remember where items are; after a redraw, glide them from there. New ones drop in. */
  function track(box, skip) {
    const before = new Map([...box.querySelectorAll('[data-id]')].map(el => [el.dataset.id, el.getBoundingClientRect()]));
    return () => {
      if (calm() || !before.size) return;
      for (const el of box.querySelectorAll('[data-id]')) {
        if (el === skip) continue;
        const now = el.getBoundingClientRect();
        if (!now.height) continue;
        const was = before.get(el.dataset.id);
        if (!was) el.animate([{ opacity: 0, transform: 'translateY(-12px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: SPRING });
        else if (was.height && Math.abs(was.top - now.top) > 1) el.animate([{ transform: `translateY(${was.top - now.top}px)` }, { transform: 'none' }], { duration: 340, easing: EASE });
      }
    };
  }

  /* Shrink items away, then resolve. */
  function fold(elements) {
    if (calm() || !elements.length) return Promise.resolve();
    return Promise.all(elements.map(el => {
      el.style.overflow = 'hidden';
      return el.animate([
        { height: el.offsetHeight + 'px', opacity: 1 },
        { height: '0px', opacity: 0, paddingTop: 0, paddingBottom: 0, marginBottom: 0, transform: 'scale(.96)' }
      ], { duration: 230, easing: EASE, fill: 'forwards' }).finished.catch(() => {});
    }));
  }

  /* Roll a number from what it shows to a new value. */
  function count(el, to, suffix = '') {
    const from = Number(el.dataset.value || 0);
    el.dataset.value = to;
    cancelAnimationFrame(el.frame);
    if (calm() || from === to) { el.textContent = to + suffix; return; }
    const start = performance.now();
    const step = now => {
      const t = Math.min(1, (now - start) / 600);
      el.textContent = Math.round(from + (to - from) * (1 - (1 - t) ** 3)) + suffix;
      if (t < 1) el.frame = requestAnimationFrame(step);
    };
    el.frame = requestAnimationFrame(step);
  }

  function bounce(el) {
    if (!calm()) el?.animate([{ transform: 'scale(.3)' }, { transform: 'scale(1.5)' }, { transform: 'scale(1)' }], { duration: 420, easing: EASE });
  }

  return { track, fold, count, bounce };
})();
