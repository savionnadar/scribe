document.addEventListener('pointerdown', event => {
  const target = event.target.closest('button, .btn-35');
  if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;

  const bounds = target.getBoundingClientRect();
  const diameter = Math.hypot(bounds.width, bounds.height) * 2;
  const ripple = document.createElement('span');
  ripple.className = 'click-ripple';
  ripple.style.width = ripple.style.height = `${diameter}px`;
  ripple.style.left = `${event.clientX - bounds.left - diameter / 2}px`;
  ripple.style.top = `${event.clientY - bounds.top - diameter / 2}px`;
  target.append(ripple);
  ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
}, { passive: true });
