// ============================================================
//  Umo Browser — мобильный интерфейс (Android)
//  Раскладка кнопок как в Яндекс Браузере:
//    верх — омнибокс + меню;
//    низ  — Назад, Вперёд, Вкладки, Закладки, Меню.
//  app.js не меняется: доступ к его функциям через eval-скоуп.
// ============================================================
(function () {
  'use strict';

  const NATIVE = () => {
    try { return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.UmoBrowserPlugin; }
    catch (e) { return null; }
  };
  const isMobile = () => window.matchMedia('(max-width: 900px)').matches;

  function getTabs() {
    try { return typeof tabs !== 'undefined' ? tabs : []; } catch (e) { return []; }
  }
  function getActiveId() {
    try { return typeof activeTabId !== 'undefined' ? activeTabId : null; } catch (e) { return null; }
  }
  function getActiveTab() {
    try {
      const t = getTabs();
      const id = getActiveId();
      return t.find((x) => x.id === id) || null;
    } catch (e) { return null; }
  }
  function callGlobal(name, ...args) {
    try {
      const fn = eval(name);
      if (typeof fn === 'function') return fn(...args);
    } catch (e) { }
    return null;
  }
  window.__umoMobile = { getTabs, getActiveId, getActiveTab, callGlobal };

  // =======================  ИКОНКИ  =======================
  const ICONS = {
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    forward: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>',
    tabs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="13" height="13" rx="2.5"/><path d="M8 3.5h10.5A2.5 2.5 0 0 1 21 6v10"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.7 5.8 6.3.8-4.7 4.4 1.2 6.2L12 17.2 6.5 20.2l1.2-6.2L3 9.6l6.3-.8z"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>',
  };

  // =======================  ИНСЕТЫ  =======================
  function applyInsets() {
    const p = NATIVE();
    if (!p || typeof p.getInsets !== 'function') return;
    p.getInsets({}).then((r) => {
      if (!r) return;
      const s = document.documentElement.style;
      s.setProperty('--umo-safe-top', (r.topCss || 0) + 'px');
      s.setProperty('--umo-safe-bottom', (r.bottomCss || 0) + 'px');
      s.setProperty('--umo-safe-left', (r.leftCss || 0) + 'px');
      s.setProperty('--umo-safe-right', (r.rightCss || 0) + 'px');
    }).catch(() => { });
  }

  // =======================  НИЖНЯЯ ПАНЕЛЬ  =======================
  let bottomBar = null;

  function buildBottomBar() {
    if (document.getElementById('umo-bottom-actions')) return;
    const bar = document.createElement('div');
    bar.className = 'umo-bottom-actions';
    bar.id = 'umo-bottom-actions';

    const mk = (id, icon, label) => {
      const b = document.createElement('button');
      b.className = 'umo-ba-btn';
      b.id = id;
      b.type = 'button';
      b.innerHTML = icon + '<span>' + label + '</span>';
      return b;
    };

    const backBtn = mk('umo-ba-back', ICONS.back, 'Назад');
    const fwdBtn = mk('umo-ba-forward', ICONS.forward, 'Вперёд');
    const tabsBtn = mk('umo-ba-tabs', ICONS.tabs, 'Вкладки');
    const bmBtn = mk('umo-ba-bookmarks', ICONS.bookmark, 'Закладки');
    const menuBtn = mk('umo-ba-menu', ICONS.menu, 'Меню');

    const count = document.createElement('span');
    count.className = 'umo-ba-count';
    count.id = 'umo-ba-tabcount';
    count.textContent = '1';
    tabsBtn.appendChild(count);

    backBtn.onclick = () => {
      const t = getActiveTab();
      if (t && t.webview) { try { t.webview.goBack(); } catch (e) { } }
    };
    fwdBtn.onclick = () => {
      const t = getActiveTab();
      if (t && t.webview) { try { t.webview.goForward(); } catch (e) { } }
    };
    tabsBtn.onclick = openTabsSheet;
    bmBtn.onclick = () => callGlobal('showBookmarks');
    menuBtn.onclick = openMenuMobile;

    bar.append(backBtn, fwdBtn, tabsBtn, bmBtn, menuBtn);
    document.body.appendChild(bar);
    document.body.classList.add('umo-has-bottom-bar');
    bottomBar = bar;
    updateNavButtons();
  }

  function updateNavButtons() {
    if (!bottomBar) return;
    const t = getActiveTab();
    const back = document.getElementById('umo-ba-back');
    const fwd = document.getElementById('umo-ba-forward');
    let canBack = false, canFwd = false;
    try {
      if (t && t.webview) {
        canBack = t.webview.canGoBack();
        canFwd = t.webview.canGoForward();
      }
    } catch (e) { }
    if (back) back.disabled = !canBack;
    if (fwd) fwd.disabled = !canFwd;
  }

  function refreshCount() {
    const el = document.getElementById('umo-ba-tabcount');
    if (!el) return;
    const n = getTabs().length;
    el.textContent = String(n || 1);
    el.style.display = n > 1 ? '' : 'none';
  }

  window.__umoMobile.updateNavButtons = updateNavButtons;
  window.__umoMobile.refreshCount = refreshCount;

  // =======================  СКРЫТИЕ ПАНЕЛЕЙ ПРИ СКРОЛЛЕ  =======================
  let lastScrollAt = 0;
  window.__umoTabScroll = function (dy) {
    const now = Date.now();
    if (now - lastScrollAt < 200) return;
    lastScrollAt = now;
    if (dy > 12) document.body.classList.add('umo-bars-hidden');
    else if (dy < -12) document.body.classList.remove('umo-bars-hidden');
  };

  // =======================  ЛИСТ ВКЛАДОК  =======================
  function openTabsSheet() {
    const old = document.getElementById('umo-tabs-sheet');
    if (old) old.remove();

    const overlay = document.createElement('div');
    overlay.id = 'umo-tabs-sheet';
    overlay.className = 'umo-sheet-overlay';
    const sheet = document.createElement('div');
    sheet.className = 'umo-sheet';
    overlay.appendChild(sheet);

    const head = document.createElement('div');
    head.className = 'umo-sheet-head';
    head.innerHTML = '<div class="umo-sheet-title">Вкладки</div>' +
      '<button class="umo-sheet-close" type="button" aria-label="Закрыть">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
    const list = document.createElement('div');
    list.className = 'umo-sheet-list';
    sheet.append(head, list);

    const close = () => overlay.remove();
    head.querySelector('.umo-sheet-close').onclick = close;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    const tabs = getTabs();
    const activeId = getActiveId();
    if (!tabs.length) list.innerHTML = '<div class="umo-sheet-empty">Нет открытых вкладок</div>';

    tabs.forEach((t) => {
      const row = document.createElement('div');
      row.className = 'umo-sheet-row' + (t.id === activeId ? ' active' : '');

      const fav = document.createElement('img');
      fav.className = 'umo-sheet-fav';
      const src = t.faviconEl && t.faviconEl.src;
      if (src && !src.includes('3344a')) fav.src = src; else fav.style.visibility = 'hidden';

      const txt = document.createElement('div');
      txt.className = 'umo-sheet-txt';
      const title = document.createElement('div');
      title.className = 'umo-sheet-row-title';
      title.textContent = t.title || 'Новая вкладка';
      const url = document.createElement('div');
      url.className = 'umo-sheet-row-url';
      url.textContent = t.url || 'Новая вкладка';
      txt.append(title, url);

      const x = document.createElement('button');
      x.className = 'umo-sheet-row-close';
      x.type = 'button';
      x.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      x.onclick = (e) => {
        e.stopPropagation();
        callGlobal('closeTab', t.id);
        row.remove();
        refreshCount();
        updateNavButtons();
      };

      row.append(fav, txt, x);
      row.onclick = () => { callGlobal('activateTab', t.id); close(); setTimeout(updateNavButtons, 60); };
      list.appendChild(row);
    });

    const add = document.createElement('button');
    add.className = 'umo-sheet-add';
    add.type = 'button';
    add.textContent = '+ Новая вкладка';
    add.onclick = () => {
      callGlobal('createTab', null);
      close();
      setTimeout(() => { refreshCount(); updateNavButtons(); }, 100);
    };
    sheet.appendChild(add);

    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('open'));
  }

  // =======================  МЕНЮ  =======================
  // app.js строит меню у кнопки #btn-menu, но на мобильных она скрыта —
  // её rect нулевой, и попап уезжает за экран. Показываем кнопку на месте
  // иконки нижней панели на один кадр и жмём её по-настоящему.
  function openMenuMobile() {
    const menuPopup = document.getElementById('menu-popup');
    const btn = document.getElementById('btn-menu');
    if (!menuPopup || !btn) { console.log('[umo] menu elements missing'); return; }
    if (menuPopup.classList.contains('open')) { menuPopup.classList.remove('open'); return; }

    const mobileBtn = document.getElementById('umo-ba-menu');
    const r = mobileBtn ? mobileBtn.getBoundingClientRect() : null;

    const saved = btn.getAttribute('style') || '';
    btn.style.cssText = 'display:block !important;position:fixed !important;visibility:hidden !important;' +
      'left:' + ((r ? r.left + r.width / 2 : 300) - 8) + 'px;' +
      'top:' + ((r ? r.top + r.height / 2 : 700) - 8) + 'px;' +
      'width:16px !important;height:16px !important;z-index:9999;';
    try { btn.click(); } catch (e) { console.log('[umo] menu click failed ' + e); }
    btn.setAttribute('style', saved);

    const opened = menuPopup.classList.contains('open');
    console.log('[umo] menu opened=' + opened + ' items=' + menuPopup.children.length);

    if (opened) {
      // Позиционируем попап снизу над панелью
      requestAnimationFrame(() => {
        menuPopup.style.top = 'auto';
        menuPopup.style.bottom = 'calc(var(--umo-bottom-h) + var(--umo-safe-bottom) + 10px)';
        menuPopup.style.right = '8px';
        menuPopup.style.left = 'auto';
        menuPopup.style.maxHeight = 'calc(100vh - var(--umo-safe-top) - 130px)';
        menuPopup.style.opacity = '1';
        menuPopup.style.pointerEvents = 'auto';
        menuPopup.style.transform = 'none';
        menuPopup.style.display = 'block';
        setTimeout(() => {
          try {
            const cs = getComputedStyle(menuPopup);
            const r2 = menuPopup.getBoundingClientRect();
            console.log('[umo] menu style opacity=' + cs.opacity + ' display=' + cs.display +
              ' vis=' + cs.visibility + ' z=' + cs.zIndex +
              ' rect=' + Math.round(r2.left) + ',' + Math.round(r2.top) + ' ' +
              Math.round(r2.width) + 'x' + Math.round(r2.height) +
              ' bg=' + cs.backgroundColor);
          } catch (e) { }
        }, 120);
      });
    }
  }

  // =======================  КЛАВИАТУРА  =======================
  window.__umoKeyboard = function (h) {
    const root = document.documentElement;
    root.style.setProperty('--umo-kb', (h || 0) + 'px');
    if (h > 0) {
      // Панель поднимается над клавиатурой, контент не перекрывается
      document.body.classList.add('umo-kb-open');
    } else {
      document.body.classList.remove('umo-kb-open');
      setTimeout(() => { document.body.classList.remove('umo-bars-hidden'); }, 150);
    }
  };

  // =======================  ЗАПУСК  =======================
  function boot() {
    if (!isMobile()) return;
    applyInsets();
    buildBottomBar();
    wireOmnibox();
    setInterval(() => { refreshCount(); updateNavButtons(); }, 900);
    window.addEventListener('resize', applyInsets);
    window.addEventListener('orientationchange', () => setTimeout(applyInsets, 350));
  }

  // Мобильная клавиатура: кнопка «Перейти» на клавиатуре = Enter.
  // app.js сам обрабатывает Enter (handleUrlInput), НЕ перехватываем —
  // иначе поиск не срабатывает. Только подсказываем клавиатуре действие.
  function wireOmnibox() {
    const input = document.getElementById('url-bar');
    if (!input || input.dataset.umoMobileWired) return;
    input.dataset.umoMobileWired = '1';
    input.setAttribute('enterkeyhint', 'go');
    input.setAttribute('inputmode', 'url');

    // После перехода возвращаем панели на место
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.keyCode === 13) {
        setTimeout(() => document.body.classList.remove('umo-bars-hidden'), 250);
      }
    }, false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
