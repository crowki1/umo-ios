'use strict';

(() => {
  const bar = document.getElementById('tabbar');
  if (!bar) return;

  const drop = document.createElement('span');
  drop.className = 'liquid-glass-drop';
  drop.setAttribute('aria-hidden', 'true');
  bar.appendChild(drop);

  let frame = 0;
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const active = bar.querySelector('.tab.active:not(.closing)');
      const enabled = document.body.matches('.liquid-glass-enabled, .theme-glass');
      if (!active || !enabled || document.body.classList.contains('tabs-vertical')) {
        drop.hidden = true;
        return;
      }

      const bounds = bar.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      drop.hidden = false;
      drop.style.setProperty('--drop-x', `${tab.left - bounds.left + bar.scrollLeft}px`);
      drop.style.setProperty('--drop-y', `${tab.top - bounds.top}px`);
      drop.style.setProperty('--drop-w', `${tab.width}px`);
      drop.style.setProperty('--drop-h', `${tab.height}px`);
    });
  };

  new MutationObserver(update).observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  new MutationObserver(update).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  bar.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update, { passive: true });
  update();
})();
