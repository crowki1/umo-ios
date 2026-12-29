// ============================================================
//  Umo Browser — New Tab Page
// ============================================================

let tiles = [];
let searchBase = 'https://www.google.com/search?q=';

// ---------- ЧАСЫ ----------
function pad(n) { return n < 10 ? '0' + n : '' + n; }
const monthNames = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
const dayNames = ['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота'];
function tick() {
  const now = new Date();
  const clockEl = document.getElementById('clock');
  const dateEl = document.getElementById('date');
  if (clockEl) clockEl.textContent = pad(now.getHours()) + ':' + pad(now.getMinutes());
  if (dateEl) dateEl.textContent = dayNames[now.getDay()] + ', ' + now.getDate() + ' ' + monthNames[now.getMonth()];
}
let clockTimer;
function updateClock() {
  clearTimeout(clockTimer);
  if (document.hidden) return;
  tick();
  clockTimer = setTimeout(updateClock, 60000 - Date.now() % 60000);
}
document.addEventListener('visibilitychange', updateClock);
updateClock();

// ---------- ТЕМА ----------
const THEME_BASE_DARK = new Set(['carbon', 'tma', 'neon']);
function normalizeThemeNt(t) {
  if (['dark', 'glass', 'light', 'carbon', 'tma', 'neon'].includes(t)) return t;
  return 'dark';
}
function applyTheme(theme) {
  theme = normalizeThemeNt(theme);
  document.body.classList.remove('theme-dark', 'theme-glass', 'theme-light', 'theme-carbon', 'theme-tma', 'theme-neon');
  if (THEME_BASE_DARK.has(theme)) {
    document.body.classList.add('theme-dark', 'theme-' + theme);
  } else {
    document.body.classList.add('theme-' + theme);
  }
}
function applyBlur(enabled) {
  if (enabled) document.body.classList.remove('blur-off');
  else document.body.classList.add('blur-off');
}

// ---------- ОБОИ / АБСТРАКТНЫЕ ТЕМЫ / ТЁМНЫЙ ФОН ----------
const ABSTRACT_STYLES = [
  'linear-gradient(135deg,#0f2027 0%,#203a43 50%,#2c5364 100%)',
  'linear-gradient(135deg,#1e1e2e 0%,#2a2a45 55%,#3b1e3e 100%)',
  'linear-gradient(135deg,#0b0c11 0%,#101a2e 50%,#0e2431 100%)',
  'linear-gradient(135deg,#101418 0%,#1f2933 45%,#11181f 100%)',
  'linear-gradient(135deg,#16130f 0%,#2b2118 55%,#131018 100%)',
  'linear-gradient(135deg,#0c0f14 0%,#16202a 60%,#1d1230 100%)',
];
const DARK_WALL_STYLE = 'linear-gradient(160deg,#0b0c11 0%,#14151d 100%)';
const wallState = {
  wallpaper: null, wallpaperData: '', abstract: 0, dark: false,
  gifCtrl: null,
  gifSpeed: Number(localStorage.getItem('umo.gif.speed')) || 1,
  gifPaused: localStorage.getItem('umo.gif.paused') === '1',
};

// Живые обои: видео (mp4/webm/mkv/mov) — <video> на фоне; gif анимируется как background-image
function isVideoWall(u) { return /\.(mp4|webm|mkv|mov)(\?|$)/i.test(u || ''); }
let bgVideoVisibilityHandler = null;
let videoPausedByVisibility = false;

function stopBgVideo() {
  const v = document.getElementById('bg-video');
  if (v) {
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
    v.remove();
  }
  if (wallState.gifCtrl) {
    try { wallState.gifCtrl.destroy(); } catch (e) {}
    wallState.gifCtrl = null;
  }
  const gc = document.getElementById('bg-gif');
  if (gc) gc.remove();
  const controls = document.getElementById('gif-controls');
  if (controls) controls.remove();
  videoPausedByVisibility = false;
}

// Фоновое видео не должно крутиться, когда вкладка/окно не видно.
// Слушатель visibilitychange ставим один раз и снимаем при pagehide.
function ensureBgVideoVisibilityHandler() {
  if (bgVideoVisibilityHandler) return;
  bgVideoVisibilityHandler = function () {
    const v = document.getElementById('bg-video');
    if (!v || !isVideoWall(wallState.wallpaper)) return;
    if (document.hidden) {
      // Паузу ставим только сами — чужую/пользовательскую паузу не трогаем.
      if (!v.paused) {
        videoPausedByVisibility = true;
        try { v.pause(); } catch (e) {}
      }
    } else if (videoPausedByVisibility) {
      videoPausedByVisibility = false;
      try { v.play().catch(() => {}); } catch (e) {}
    }
  };
  document.addEventListener('visibilitychange', bgVideoVisibilityHandler);
}

function cleanupBgVideoVisibilityHandler() {
  if (!bgVideoVisibilityHandler) return;
  document.removeEventListener('visibilitychange', bgVideoVisibilityHandler);
  bgVideoVisibilityHandler = null;
  videoPausedByVisibility = false;
}
window.addEventListener('pagehide', cleanupBgVideoVisibilityHandler);

/// Мини-панель управления воспроизведением гифки на новой вкладке.
function ensureGifControls() {
  if (document.getElementById('gif-controls')) return;
  const box = document.createElement('div');
  box.id = 'gif-controls';
  box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:6;display:flex;align-items:center;gap:8px;' +
    'padding:7px 10px;border-radius:12px;background:rgba(16,17,24,0.82);border:1px solid rgba(255,255,255,0.12);' +
    'backdrop-filter:blur(10px);color:#e8e8f0;font-size:11px;';
  const btn = document.createElement('button');
  btn.id = 'gif-play-toggle';
  btn.textContent = wallState.gifPaused ? '▶' : '⏸';
  btn.title = 'Пауза / воспроизведение гифки';
  btn.style.cssText = 'border:none;background:transparent;color:inherit;font-size:15px;cursor:pointer;line-height:1;';
  btn.onclick = () => {
    if (!wallState.gifCtrl) return;
    const paused = wallState.gifCtrl.toggle();
    wallState.gifPaused = paused;
    btn.textContent = paused ? '▶' : '⏸';
    localStorage.setItem('umo.gif.paused', paused ? '1' : '0');
  };
  const sel = document.createElement('select');
  sel.title = 'Скорость гифки';
  sel.style.cssText = 'background:#1b1c26;color:#e8e8f0;border:1px solid rgba(255,255,255,0.12);border-radius:8px;padding:3px 5px;font-size:11px;';
  [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].forEach((v) => {
    const o = document.createElement('option');
    o.value = String(v);
    o.textContent = v + '×';
    if (v === wallState.gifSpeed) o.selected = true;
    sel.appendChild(o);
  });
  sel.onchange = () => {
    wallState.gifSpeed = Number(sel.value) || 1;
    localStorage.setItem('umo.gif.speed', String(wallState.gifSpeed));
    if (wallState.gifCtrl) wallState.gifCtrl.setSpeed(wallState.gifSpeed);
  };
  box.append(btn, sel);
  document.body.appendChild(box);
}

function repaintBackground() {
  const bg = document.getElementById('bg');
  const bgBlur = document.getElementById('bg-blur');
  const logo = document.getElementById('huge-logo');
  if (!bg || !bgBlur) return;

  // Принудительно обнуляем фон, чтобы браузер точно перерисовал
  bgBlur.style.backgroundImage = 'none';
  bg.style.backgroundImage = 'none';

  const url = wallState.wallpaper;

  // Видео-обои: зацикленное видео без звука на весь экран
  if (url && isVideoWall(url)) {
    if (wallState.gifCtrl || document.getElementById('bg-gif')) stopBgVideo();
    ensureBgVideoVisibilityHandler();
    if (document.hidden) videoPausedByVisibility = true; // запустим при возврате
    bg.style.backgroundImage = DARK_WALL_STYLE; // тёмная подложка, пока видео грузится
    let v = document.getElementById('bg-video');
    if (!v) {
      v = document.createElement('video');
      v.id = 'bg-video';
      v.autoplay = !document.hidden;
      v.loop = true;
      v.muted = true;
      v.defaultMuted = true;
      v.setAttribute('playsinline', '');
      bgBlur.after(v);
    }
    if (v.getAttribute('src') !== url) {
      v.classList.remove('ready');
      v.onloadeddata = () => {
        v.classList.add('ready');
        // Не запускаем воспроизведение, если вкладка уже скрыта.
        if (!document.hidden && isVideoWall(wallState.wallpaper)) v.play().catch(() => {});
        else { try { v.pause(); } catch (e) {} }
      };
      v.setAttribute('src', url);
      v.load();
      if (!document.hidden) v.play().catch(() => {});
    }
    if (logo) logo.classList.add('hidden');
    return;
  }

  // GIF: покадровый плеер — можно ставить на паузу и менять скорость
  if (url && /\.gif(\?|$)/i.test(url) && wallState.wallpaperData &&
      typeof window.UmoGifPlayer === 'function') {
    stopBgVideo();
    const c = document.createElement('canvas');
    c.id = 'bg-gif';
    c.className = 'bg-blur';
    c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;object-fit:cover;';
    bgBlur.after(c);
    try {
      wallState.gifCtrl = window.UmoGifPlayer({
        image: wallState.wallpaperData, target: 'bg-gif',
        speed: wallState.gifSpeed, paused: wallState.gifPaused,
      });
      ensureGifControls();
    } catch (e) {
      stopBgVideo();
      bgBlur.style.backgroundImage = 'url(' + JSON.stringify(url) + ')';
    }
    if (logo) logo.classList.add('hidden');
    return;
  }

  // Обычная картинка/градиент — видеослой больше не нужен
  stopBgVideo();

  if (url) {
    bgBlur.style.backgroundImage = 'url(' + JSON.stringify(url) + ')';
    bg.style.backgroundImage = DARK_WALL_STYLE;
    if (logo) logo.classList.add('hidden');
    return;
  }

  const i = ((wallState.abstract % ABSTRACT_STYLES.length) + ABSTRACT_STYLES.length) % ABSTRACT_STYLES.length;
  bg.style.backgroundImage = wallState.dark ? DARK_WALL_STYLE : ABSTRACT_STYLES[i];
  if (logo) logo.classList.toggle('hidden', wallState.dark);
}

function applyWallpaper(url, dataUrl) {
  wallState.wallpaper = url || null;
  wallState.wallpaperData = dataUrl || '';
  repaintBackground();
}

function applyAbstractBackground(idx, dark) {
  if (typeof idx === 'number') wallState.abstract = idx;
  wallState.dark = !!dark;
  wallState.wallpaper = null;
  wallState.wallpaperData = '';
  repaintBackground();
}

const UMO_LINK_SVG = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 13.5a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1.5 1.5"/><path d="M13.5 10.5a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1.5-1.5"/></svg>';
const UMO_CLOSE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

// ---------- ТАЙЛЫ ----------
function renderTiles() {
  const box = document.getElementById('tiles');
  if (!box) return;
  box.innerHTML = '';
  tiles.forEach((t, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'tile-wrap';
    wrap.style.setProperty('--i', i);
    const a = document.createElement('a');
    a.className = 'tile';
    a.href = '#';
    a.title = t.url || '';
    const icon = document.createElement('span');
    icon.className = 'tile-icon';
    const domain = t.url ? hostOfUrl(t.url) : null;
    if (t.icon) {
      // Своя иконка ярлыка: файл в userData (tileicon-pick копирует его туда).
      const img = document.createElement('img');
      img.className = 'tile-fav';
      img.src = t.icon;
      img.alt = '';
      img.onerror = () => { img.remove(); icon.classList.remove('has-fav'); (t.emoji) ? (icon.textContent = t.emoji) : (icon.innerHTML = UMO_LINK_SVG); };
      icon.classList.add('has-fav');
      icon.appendChild(img);
    } else if (domain) {
      const img = document.createElement('img');
      img.className = 'tile-fav';
      img.src = 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(domain) + '&sz=64';
      img.alt = '';
      img.onerror = () => { img.remove(); icon.classList.remove('has-fav'); (t.emoji) ? (icon.textContent = t.emoji) : (icon.innerHTML = UMO_LINK_SVG); };
      icon.classList.add('has-fav');
      icon.appendChild(img);
    } else {
      if (t.emoji) icon.textContent = t.emoji; else icon.innerHTML = UMO_LINK_SVG;
    }
    const name = document.createElement('span');
    name.className = 'tile-name';
    name.textContent = t.name || 'Сайт';
    a.append(icon, name);
    a.onclick = (e) => { e.preventDefault(); if (t.url) umoSend({ type: 'umo-navigate', url: t.url }); };
    a.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); showTileMenu(e, i, t); };
    const rm = document.createElement('a');
    rm.className = 'tile-remove';
    rm.innerHTML = UMO_CLOSE_SVG;
    rm.href = '#';
    rm.onclick = (e) => { e.preventDefault(); e.stopPropagation(); umoSend({ type: 'umo-remove-tile', index: i }); };
    wrap.append(a, rm);
    box.appendChild(wrap);
  });
  const add = document.createElement('a');
  add.className = 'tile tile-add';
  add.href = '#';
  add.title = 'Добавить ярлык';
  const addIcon = document.createElement('span');
  addIcon.className = 'tile-icon';
  addIcon.textContent = '+';
  add.append(addIcon, Object.assign(document.createElement('span'), { className: 'tile-name', textContent: 'Добавить' }));
  add.onclick = (e) => { e.preventDefault(); umoSend({ type: 'umo-add-tile' }); };
  box.appendChild(add);
}

function umoSend(obj) {
  try { window.webkit?.messageHandlers?.umoNewTab?.postMessage(obj); } catch (e) {}
  try { console.log('__UMO_MSG__' + JSON.stringify(obj)); } catch (e) {}
}

// ---------- ПОИСК ----------
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('search-form');
  const input = document.getElementById('search-input');
  if (!form || !input) return;
  form.addEventListener('submit', (e) => {
    e.preventDefault(); e.stopPropagation();
    const q = input.value.trim(); if (!q) return;
    navigateFromSearch(q);
  });
  input.focus();
});

function navigateFromSearch(q) {
  const lowered = q.toLowerCase();
  if (lowered === 'history:' || lowered === 'history') { umoSend({ type: 'umo-cmd-history' }); return; }
  if (lowered === 'bookmarks:' || lowered === 'bookmarks') { umoSend({ type: 'umo-cmd-bookmarks' }); return; }
  if (lowered === 'downloads:' || lowered === 'downloads') { umoSend({ type: 'umo-cmd-downloads' }); return; }
  let url = q;
  if (/^https?:\/\//i.test(q)) url = q;
  else if (q.includes('.') && !q.includes(' ')) url = 'https://' + q;
  else url = searchBase + encodeURIComponent(q);
  umoSend({ type: 'umo-navigate', url });
}

// ---------- УМНЫЙ ПОИСК: движок + подсказки из истории ----------
let engineName = 'Google';
let sugList = [];
let sugIdx = -1;

function engineBadge(name) {
  if (!name) return 'G';
  if (name === 'Google') return 'G';
  if (name === 'Yandex') return 'Я';
  if (name === 'Bing') return 'B';
  if (name === 'DuckDuckGo') return 'D';
  return name.charAt(0).toUpperCase();
}

function updateEngineButton() {
  const btn = document.getElementById('search-engine');
  if (btn) {
    btn.textContent = engineBadge(engineName);
    btn.title = 'Поиск: ' + engineName + ' (клик — сменить движок)';
  }
}

function renderSug() {
  const box = document.getElementById('search-sug');
  if (!box) return;
  if (!sugList.length) { box.classList.remove('open'); box.innerHTML = ''; return; }
  box.innerHTML = sugList.map((s, i) =>
    `<div class="sug-item${i === sugIdx ? ' active' : ''}" data-i="${i}">
       <img class="sug-fav" src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostOfUrl(s.url) || '')}&sz=32" onerror="this.style.display='none'" alt="">
       <span class="sug-title">${escapeHtmlNtp(s.title)}</span>
       <span class="sug-url">${escapeHtmlNtp(s.url.length > 60 ? s.url.slice(0, 60) + '…' : s.url)}</span>
     </div>`).join('');
  box.classList.add('open');
  box.querySelectorAll('.sug-item').forEach((el) => {
    el.onmousedown = (e) => { e.preventDefault(); chooseSug(parseInt(el.dataset.i, 10)); };
  });
}

function chooseSug(i) {
  const s = sugList[i];
  if (!s) return;
  const input = document.getElementById('search-input');
  if (input) input.value = s.url;
  clearSug();
  navigateFromSearch(s.url);
}

function clearSug() {
  sugList = []; sugIdx = -1;
  renderSug();
}

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('search-form');
  const input = document.getElementById('search-input');
  if (!form || !input) return;
  const engineBtn = document.getElementById('search-engine');
  updateEngineButton();
  if (engineBtn) engineBtn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); umoSend({ type: 'umo-cycle-engine' }); };

  let sugTimer = null;
  input.addEventListener('input', () => {
    clearTimeout(sugTimer);
    const q = input.value.trim();
    if (!q || q.length < 2) { clearSug(); return; }
    sugTimer = setTimeout(() => umoSend({ type: 'umo-suggest', q }), 140);
  });

  input.addEventListener('keydown', (e) => {
    if (!sugList.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); sugIdx = Math.min(sugIdx + 1, sugList.length - 1); renderSug(); }
    else if (e.key === 'ArrowUp')   { e.preventDefault(); sugIdx = Math.max(sugIdx - 1, -1); renderSug(); }
    else if (e.key === 'Escape')    { clearSug(); }
    else if (e.key === 'Enter' && sugIdx >= 0) { e.preventDefault(); e.stopPropagation(); chooseSug(sugIdx); }
  });
});

// ============================================================
//  API ДЛЯ РОДИТЕЛЬСКОГО ОКНА
//  Родитель вызывает эти функции через executeJavaScript напрямую.
// ============================================================
window.__umoApplyInit = function (payload) {
  try {
    const d = payload || {};
    tiles = d.tiles || [];
    window.__umoApplyNewTabView(d.view);
    searchBase = d.searchBase || searchBase;
    if (d.engineName) engineName = d.engineName;
    updateEngineButton();
    if (typeof d.abstract === 'number') wallState.abstract = d.abstract;
    wallState.dark = d.darkWall === true;
    applyWallpaper(wallState.dark ? null : d.wallpaper, wallState.dark ? '' : d.wallpaperData);
    applyTheme(d.theme || 'dark');
    applyBlur(d.blurWallpaper !== false);
    if (typeof d.fontFile === 'string' && d.fontFile) {
      applyCustomFont(d.fontFile);
    }
    renderTiles();
  } catch (e) { console.error('__umoApplyInit', e); }
};

window.__umoApplyAbstract = function (idx, dark) {
  try { applyAbstractBackground(idx, !!dark); } catch (e) {}
};

window.__umoApplyFont = function (file) {
  try {
    applyCustomFont(file);
  } catch (e) {}
};

function applyCustomFont(file) {
  const old = document.getElementById('umo-custom-font');
  if (old) old.remove();
  if (!file) return;
  let srcRule;
  let family = 'UmoCustom';
  if (file.startsWith('builtin:')) {
    family = 'Umo' + file.slice(8);
    const EXT = { minecraft: 'ttf', chococooky: 'ttf', copperplate: 'otf' };
    const ext = EXT[file.slice(8)] || 'ttf';
    srcRule = "@font-face { font-family: '" + family + "'; src: url('fonts/" + file.slice(8) + "." + ext + "'); font-display: swap; }\n";
  } else {
    const norm = String(file).replace(/\\/g, '/').replace(/^\/+/, '');
    srcRule = "@font-face { font-family: 'UmoCustom'; src: url('" + encodeURI('file:///' + norm) + "'); font-display: swap; }\n";
  }
  const style = document.createElement('style');
  style.id = 'umo-custom-font';
  style.textContent =
    srcRule +
    "html, body { font-family: '" + family + "', 'Segoe UI', Arial, sans-serif !important; }";
  document.head.appendChild(style);
}

function hostOfUrl(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; }
}

function escapeHtmlNtp(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

window.__umoApplyWallpaper = function (url, dataUrl) {
  try { applyWallpaper(url || null, dataUrl || ''); } catch (e) { console.error('__umoApplyWallpaper', e); }
};

window.__umoApplyTheme = function (theme) {
  try { applyTheme(theme || 'dark'); } catch (e) {}
};

window.__umoApplyBlur = function (enabled) {
  try { applyBlur(!!enabled); } catch (e) {}
};

window.__umoApplyTiles = function (newTiles) {
  try { tiles = newTiles || []; renderTiles(); } catch (e) {}
};

window.__umoApplySuggestions = function (list) {
  try {
    sugList = (list || []).slice(0, 7);
    sugIdx = -1;
    renderSug();
  } catch (e) {}
};

// Оставляем postMessage как fallback
window.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.type === 'umo-init') window.__umoApplyInit(d);
  if (d.type === 'umo-update-tiles') window.__umoApplyTiles(d.tiles);
  if (d.type === 'umo-update-wallpaper') window.__umoApplyWallpaper(d.wallpaper, d.wallpaperData);
  if (d.type === 'umo-update-theme') window.__umoApplyTheme(d.theme);
  if (d.type === 'umo-update-blur') window.__umoApplyBlur(d.blurWallpaper !== false);
  if (d.type === 'umo-window-animating') {
    document.body.classList.toggle('window-animating', !!d.active);
  }
});

// ============================================================
//  КОНТЕКСТНОЕ МЕНЮ (ПКМ по пустому месту)
// ============================================================
const ctx = document.getElementById('newtab-context');
const viewPanel = document.getElementById('ntp-view');
const viewFields = [...viewPanel.querySelectorAll('[data-view]')];
const viewDefaults = {
  clock: true, search: true, tiles: true,
  tileSize: 'medium', tileWidth: 'normal',
  clockPosition: 'center', searchPosition: 'center', tilePosition: 'center',
};
let newTabView = { ...viewDefaults };
const positionZones = Object.fromEntries([...document.querySelectorAll('[data-position-zone]')]
  .map((zone) => [zone.dataset.positionZone, zone]));
const positionItems = [
  ['clock-group', 'clockPosition'],
  ['search-form', 'searchPosition'],
  ['tiles', 'tilePosition'],
];

window.__umoApplyNewTabView = (preferences) => {
  const saved = preferences || {};
  newTabView = {
    clock: saved.clock !== false, search: saved.search !== false, tiles: saved.tiles !== false,
    tileSize: ['small', 'medium', 'large'].includes(saved.tileSize) ? saved.tileSize : 'medium',
    tileWidth: ['narrow', 'normal', 'wide'].includes(saved.tileWidth) ? saved.tileWidth : 'normal',
    clockPosition: ['top', 'center', 'bottom'].includes(saved.clockPosition) ? saved.clockPosition : 'center',
    searchPosition: ['top', 'center', 'bottom'].includes(saved.searchPosition) ? saved.searchPosition : 'center',
    tilePosition: ['top', 'center', 'bottom'].includes(saved.tilePosition) ? saved.tilePosition : 'center',
  };
  for (const name of ['clock', 'search', 'tiles']) document.body.classList.toggle(name + '-hidden', !newTabView[name]);
  for (const size of ['small', 'medium', 'large']) document.body.classList.toggle('tiles-size-' + size, newTabView.tileSize === size);
  for (const width of ['narrow', 'normal', 'wide']) document.body.classList.toggle('tiles-width-' + width, newTabView.tileWidth === width);
  for (const [id, setting] of positionItems) {
    const zone = positionZones[newTabView[setting]] || positionZones.center;
    const item = document.getElementById(id);
    if (zone && item && item.parentElement !== zone) zone.appendChild(item);
  }
  for (const field of viewFields) {
    if (field.type === 'checkbox') field.checked = newTabView[field.dataset.view];
    else field.value = newTabView[field.dataset.view];
  }
};

for (const field of viewFields) {
  field.addEventListener('change', () => {
    const key = field.dataset.view;
    const value = field.type === 'checkbox' ? field.checked : field.value;
    window.__umoApplyNewTabView({ ...newTabView, [key]: value });
    umoSend({ type: 'umo-newtab-view', key, value });
  });
}
document.getElementById('ntp-view-reset').onclick = () => {
  window.__umoApplyNewTabView(viewDefaults);
  umoSend({ type: 'umo-newtab-view', key: 'reset' });
};
document.getElementById('ntp-view-close').onclick = () => { viewPanel.hidden = true; };

function closeContextMenu() { ctx.classList.remove('open'); }

function openContextMenu(clientX, clientY) {
  ctx.classList.add('open');
  viewPanel.hidden = true;
  const { width: menuW, height: menuH } = ctx.getBoundingClientRect();
  const x = Math.max(8, Math.min(clientX, window.innerWidth - menuW - 8));
  const y = Math.max(8, Math.min(clientY, window.innerHeight - menuH - 8));
  ctx.style.left = x + 'px';
  ctx.style.top = y + 'px';
}

function openBackgroundMenu(event) {
  if (event.target.closest('a, input, button, .tile, form, .newtab-context, .ntp-view')) return;
  event.preventDefault();
  openContextMenu(event.clientX, event.clientY);
}
document.addEventListener('contextmenu', openBackgroundMenu);
document.addEventListener('mouseup', (event) => {
  if (event.button === 2) openBackgroundMenu(event);
});
window.__umoOpenNewTabMenu = openContextMenu;

document.addEventListener('mousedown', (e) => {
  if (!ctx.contains(e.target)) closeContextMenu();
  if (!viewPanel.contains(e.target)) viewPanel.hidden = true;
});

ctx.addEventListener('click', (e) => {
  const item = e.target.closest('.ctx-item');
  if (!item) return;

  const action = item.dataset.action;
  if (action === 'view') {
    closeContextMenu();
    viewPanel.hidden = false;
    const bounds = viewPanel.getBoundingClientRect();
    viewPanel.style.left = Math.max(8, Math.min(e.clientX, window.innerWidth - bounds.width - 8)) + 'px';
    viewPanel.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - bounds.height - 8)) + 'px';
    viewFields[0].focus({ preventScroll: true });
    return;
  }
  if (action === 'wallpaper') { umoSend({ type: 'umo-open-wallpaper' }); closeContextMenu(); return; }
  if (action === 'live-wallpaper') { umoSend({ type: 'umo-open-live-wallpaper' }); closeContextMenu(); return; }
  if (action === 'upload')    { umoSend({ type: 'umo-upload-wallpaper' }); closeContextMenu(); return; }
  if (action === 'abstract')  { umoSend({ type: 'umo-cycle-abstract' }); closeContextMenu(); return; }
  if (action === 'dark-wall') { umoSend({ type: 'umo-dark-wall' }); closeContextMenu(); return; }
  if (action === 'reset-wallpaper') { umoSend({ type: 'umo-reset-wallpaper' }); closeContextMenu(); return; }
  if (action === 'settings')  { umoSend({ type: 'umo-open-settings' }); closeContextMenu(); return; }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeContextMenu(); viewPanel.hidden = true; }
});
// ---------- МЕНЮ ЯРЛЫКА (ПКМ по тайлу) ----------
let tileMenuEl = null;
function closeTileMenu() {
  if (tileMenuEl) { tileMenuEl.remove(); tileMenuEl = null; }
}
function showTileMenu(e, index, t) {
  closeTileMenu(); closeContextMenu();
  const menu = document.createElement('div');
  menu.className = 'newtab-context open tile-ctx';
  const mk = (label, fn) => {
    const el = document.createElement('div');
    el.className = 'ctx-item';
    el.textContent = label;
    el.onclick = (ev) => { ev.stopPropagation(); closeTileMenu(); fn(); };
    menu.appendChild(el);
  };
  mk(t.icon ? 'Сменить иконку' : 'Задать иконку',
     () => umoSend({ type: 'umo-set-tile-icon', index }));
  if (t.icon) mk('Сбросить иконку',
     () => umoSend({ type: 'umo-reset-tile-icon', index }));
  mk('Удалить ярлык', () => umoSend({ type: 'umo-remove-tile', index }));
  document.body.appendChild(menu);
  const w = menu.offsetWidth || 200;
  const h = menu.offsetHeight || 100;
  menu.style.left = Math.max(8, Math.min(e.clientX, window.innerWidth - w - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - h - 8)) + 'px';
  tileMenuEl = menu;
}

document.addEventListener('mousedown', (e) => {
  if (tileMenuEl && !tileMenuEl.contains(e.target)) closeTileMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeTileMenu();
});
