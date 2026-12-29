// ============================================================
//  Umo Browser — Electron
//  v2.2 — обои через executeJavaScript (postMessage не проходит
//  между file://), все внутренние обновления через __umoApply*.
// ============================================================

const API = window.umoAPI;

// Пустые состояния (загрузки / расширения / история) — общий лёгкий markup
const SVG_EMPTY_DOWNLOADS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';
const SVG_EMPTY_EXTENSIONS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h4.5V5.5a1.6 1.6 0 0 1 3.2 0V8H16v3.2h2.4a1.6 1.6 0 0 1 0 3.2H16V20H4z"/></svg>';
const SVG_EMPTY_HISTORY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>';
function emptyStateHtml(icon, title, text) {
  return '<div class="empty-state">' +
    '<div class="empty-state-icon">' + icon + '</div>' +
    '<div class="empty-state-title">' + escapeHtml(title) + '</div>' +
    '<div class="empty-state-text">' + escapeHtml(text) + '</div>' +
    '</div>';
}

let tabs = [];
function checkPageLanguage() {
  const lang = (document.documentElement.lang || '').toLowerCase();
  const tlBanner = document.getElementById('translate-banner');
  if (!tlBanner) return;
  const isEnglish = lang === 'en' || !lang;
  tlBanner.classList.toggle('visible', isEnglish);
  tlBanner.querySelector('.tl-text').textContent = isEnglish
    ? 'Страница на английском — Перевести'
    : '';
}

let activeTabId = null;
let nextTabId = 1;
let BOOKMARKS = [];
let HISTORY = [];
let DOWNLOAD_HISTORY = [];
let SETTINGS = {};
let PROFILE_ID = 'default';
let PROFILE_SWITCHING = false;
let AUTOFILL = [];
let NOTES = [];
let TASKS = [];
let SAVED_SESSIONS = [];
let READ_LATER = [];
let TAB_NOTES = {};
let CLOSED_TABS = [];
let FORM_HISTORY = {};
let NEWTAB_URL = '';
let DISCARD_URL = '';
// Сайты, которые всегда открываются в системном браузере (external-sites.json).
// Держим копию в памяти: решение нужно синхронно, до начала навигации.
let EXTERNAL_SITES = [];
let TAB_CONTEXT_TARGET = null;
let TAB_TIMERS = {};

const tabbar = document.getElementById('tabbar');

// Раскладка вкладок как в Chrome/Yandex: ширина одинаковая для всех,
// сжимается по мере роста количества, затем полоса прокручивается.
const TAB_W_MIN = 48, TAB_W_MAX = 220;
let _tabLayoutRaf = 0;
function layoutTabStrip() {
  _tabLayoutRaf = 0;
  if (!tabbar) return;
  if (document.body.classList.contains('tabs-vertical')) {
    tabbar.style.removeProperty('--umo-tab-w');
    return;
  }
  const titlebar = document.querySelector('.titlebar');
  const wrap = tabbar.parentElement;
  const winBtns = document.querySelector('.titlebar-buttons');
  if (!titlebar || !wrap) return;
  const wrapCS = getComputedStyle(wrap);
  const barCS = getComputedStyle(tabbar);
  const gap = parseFloat(barCS.columnGap || barCS.gap) || 0;
  let btnW = 0;
  wrap.querySelectorAll('.newtab-btn').forEach((b) => {
    const cs = getComputedStyle(b);
    btnW += b.offsetWidth + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
  });
  // Вся ширина заголовка минус кнопки окна, отступы, кнопки «+»/поиск и зазор.
  const avail = titlebar.clientWidth
    - (winBtns ? winBtns.offsetWidth : 0)
    - (parseFloat(wrapCS.paddingLeft) || 0)
    - (parseFloat(wrapCS.paddingRight) || 0)
    - btnW - 8;
  const visible = Array.from(tabbar.querySelectorAll('.tab:not(.tg-hidden)'));
  if (!visible.length) return;
  let pinnedW = 0, flexCount = 0;
  for (const t of visible) {
    if (t.classList.contains('pinned')) pinnedW += t.getBoundingClientRect().width;
    else flexCount++;
  }
  const gaps = Math.max(0, visible.length - 1) * gap;
  const free = Math.max(0, avail - pinnedW - gaps);
  const w = Math.min(TAB_W_MAX, Math.max(TAB_W_MIN, Math.floor(free / Math.max(1, flexCount))));
  tabbar.style.setProperty('--umo-tab-w', w + 'px');
}
function scheduleTabLayout() {
  if (_tabLayoutRaf) return;
  _tabLayoutRaf = requestAnimationFrame(layoutTabStrip);
}
if (tabbar) {
  try {
    new MutationObserver(scheduleTabLayout).observe(tabbar, { childList: true });
    window.addEventListener('resize', scheduleTabLayout);
    scheduleTabLayout();
  } catch { }
}

const container = document.getElementById('container');
const urlBar = document.getElementById('url-bar');
const urlFavicon = document.getElementById('url-favicon');
const urlZoom = document.getElementById('url-zoom');
const urlProgress = document.getElementById('url-progress');
const urlSuggest = document.getElementById('url-suggest');
// Дропдаун должен жить в body: absolute внутри тулбара перекрывается слоем webview
try { document.body.appendChild(urlSuggest); } catch { }
const securityIcon = document.getElementById('security');
const menuPopup = document.getElementById('menu-popup');
const modalOverlay = document.getElementById('modal-overlay');
const modalTitle = document.getElementById('modal-title');
const modalBody = document.getElementById('modal-body');
const modalClose = document.getElementById('modal-close');
const bookmarksBar = document.getElementById('bookmarks-bar');
const findbar = document.getElementById('findbar');
const findInput = document.getElementById('find-input');
const findCounter = document.getElementById('find-counter');
const tabContext = document.getElementById('tab-context');
// Группы вкладок (как в Chrome)
let TAB_GROUPS = []; // { id, name, color, collapsed }
const GROUP_COLOR_ORDER = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan'];
const btnReload = document.getElementById('btn-reload');
const btnExtensions = document.getElementById('btn-extensions');
const toolbarExtIcons = document.getElementById('toolbar-ext-icons');
const historyPopup = document.getElementById('history-popup');
const permOverlay = document.getElementById('perm-overlay');
const permTitle = document.getElementById('perm-title');
const permBody = document.getElementById('perm-body');
const permIcon = document.getElementById('perm-icon');
const permClose = document.getElementById('perm-close');
const permAllow = document.getElementById('perm-allow');
const permDeny = document.getElementById('perm-deny');
let activePermRequestId = null;
let activePermClose = null;
const paletteOverlay = document.getElementById('palette-overlay');
const paletteInput = document.getElementById('palette-input');
const paletteList = document.getElementById('palette-list');
const qrOverlay = document.getElementById('qr-overlay');
const qrCanvas = document.getElementById('qr-canvas');
const miniTranslate = document.getElementById('mini-translate');
const mtSrc = document.getElementById('mt-src');
const mtOut = document.getElementById('mt-out');
const mtClose = document.getElementById('mt-close');
const toastCenter = document.getElementById('toast-center');
const cookiesOverlay = document.getElementById('cookies-overlay');
const cookiesBody = document.getElementById('cookies-body');
const PW_EYE_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>';
const PW_EYE_OFF_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l16 16"/><path d="M9.9 5.9a9.7 9.7 0 0 1 2.1-.4c6 0 9.5 6.5 9.5 6.5a16.5 16.5 0 0 1-3 3.6"/><path d="M6 7.3A16.4 16.4 0 0 0 2.5 12S6 18.5 12 18.5c1.2 0 2.3-.2 3.3-.6"/><path d="M9.5 10.5a3.5 3.5 0 0 0 5 5"/></svg>';

// Медиа в неактивных вкладках: один раз на документ ставим паузу/возобновление.
// Запоминаем только реально игравшие элементы и возвращаем ровно их.
const MEDIA_IDLE_JS = `(function () {
  if (window.__umoMediaIdleActive) return;
  window.__umoMediaIdleActive = true;
  var wasPlaying = [];
  window.__umoPauseMedia = function () {
    var list = document.querySelectorAll('video');
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (m.paused || m.ended || document.pictureInPictureElement === m ||
          (!m.muted && m.volume > 0) || m.srcObject) continue;
      if (wasPlaying.indexOf(m) === -1) wasPlaying.push(m);
      try { m.pause(); } catch (e) {}
    }
  };
  window.__umoResumeMedia = function () {
    var list = wasPlaying;
    wasPlaying = [];
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (m.ended) continue;
      try {
        var p = m.play();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      } catch (e) {}
    }
  };
})();`;

const escapeHtml = (s) => String(s || '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ============================================================
//  УТИЛИТЫ
// ============================================================
const PASSWORDS_URL = 'umo://personal/passwords';
const isPasswordsRoute = (url) => /^(?:umo|browser):\/\/personal\/passwords\/?(?:[?#].*)?$/i.test(url || '');
const DOWNLOADS_URL = 'browser://downloads/';
const isDownloadsRoute = (url) => /^browser:\/\/downloads\/?(?:[?#].*)?$/i.test(url || '');
function isInternalUrl(url) {
  return !url || url === NEWTAB_URL || url.startsWith('umo://');
}
function setUrlBarValue(url) {
  if (isDownloadsRoute(url)) {
    urlBar.value = DOWNLOADS_URL;
    urlBar.placeholder = 'Введите запрос или адрес';
    urlBar.classList.remove('has-favicon');
    if (urlFavicon) urlFavicon.style.display = 'none';
  } else if (isPasswordsRoute(url)) {
    urlBar.value = url;
    urlBar.classList.remove('has-favicon');
    if (urlFavicon) urlFavicon.style.display = 'none';
  } else if (isInternalUrl(url)) {
    urlBar.value = '';
    urlBar.placeholder = 'Введите запрос или адрес';
    urlBar.classList.remove('has-favicon');
    if (urlFavicon) urlFavicon.style.display = 'none';
  } else {
    urlBar.value = url;
  }
  updateTranslateBtn(url);
}
function normalizeTheme(t) {
  if (t === 'classic') return 'dark';
  if (['dark', 'glass', 'light', 'carbon', 'tma', 'neon'].includes(t)) return t;
  return 'dark';
}
function getHost(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}
function getOrigin(url) {
  try { return new URL(url).origin; } catch { return ''; }
}
// Авто-язык орфографии: читаем язык загруженной страницы из её документа.
const AUTO_SPELL_JS = `(function () {
  try {
    return String((document.documentElement && document.documentElement.lang) || navigator.language || navigator.userLanguage || '');
  } catch (e) { return ''; }
})();`;
async function applyAutoSpellToWebview(webview) {
  if (!webview || SETTINGS.spell_lang !== 'auto') return;
  if (!API || typeof API.spellApply !== 'function') return;
  try {
    const raw = await webview.executeJavaScript(AUTO_SPELL_JS);
    const lang = String(raw || '').toLowerCase();
    const langs = lang.indexOf('ru') === 0 ? ['ru'] : (lang.indexOf('en') === 0 ? ['en-US'] : []);
    await API.spellApply(langs);
  } catch { }
}
function tryCalc(expr) {
  if (!/^[\d\s+\-*/().,%]+$/.test(expr)) return null;
  try {
    const val = Function('"use strict";return (' + expr.replace(/,/g, '.') + ')')();
    if (typeof val === 'number' && isFinite(val)) return Math.round(val * 1e10) / 1e10;
  } catch { }
  return null;
}
function showZoomIndicator(factor) {
  if (!urlZoom) return;
  const pct = Math.round((factor || 1) * 100);
  if (pct === 100) { urlZoom.classList.remove('show'); return; }
  urlZoom.textContent = pct + '%';
  urlZoom.classList.add('show');
  clearTimeout(urlZoom._t);
  urlZoom._t = setTimeout(() => urlZoom.classList.remove('show'), 1500);
}

// ============================================================
//  ТОСТЫ
// ============================================================
// Окно, открытое отрывом вкладки: одна вкладка с переданным URL, без общей сессии
const IS_DETACHED = new URLSearchParams(location.search).get('detach') === '1';
const DETACH_URL = IS_DETACHED ? (new URLSearchParams(location.search).get('url') || '') : '';
// Приватное окно (инкогнито): ?private=1 — история не пишется, сессия не сохраняется
const IS_PRIVATE = new URLSearchParams(location.search).get('private') === '1';

function showToast({ kind = 'info', title, body, timeout = 4000, action }) {
  if (!toastCenter) return;
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.style.setProperty('--tms', Math.max(1600, timeout) + 'ms');
  el.innerHTML = `
    ${title ? `<div class="t-title">${escapeHtml(title)}</div>` : ''}
    ${body ? `<div class="t-body">${escapeHtml(body)}</div>` : ''}
    <i class="t-life"></i>
  `;
  toastCenter.appendChild(el);
  const close = () => {
    el.classList.add('closing');
    setTimeout(() => el.remove(), 260);
  };
  el.onclick = () => { close(); if (typeof action === 'function') { try { action(); } catch { } } };
  setTimeout(close, timeout);
}
API.onToast((payload) => showToast(payload));
let startupRecoveryChecked = false;
let deferredWhatsNew = null;
if (API.onWhatsNew) API.onWhatsNew((data) => {
  if (!startupRecoveryChecked) deferredWhatsNew = data;
  else if (!pendingCrashSession) showWhatsNew(data);
});
if (API.onBugDropFile) API.onBugDropFile((data) => { if (data) addBugShot(data); });

// Attachments for the bug report.
let BUG_SHOTS = [];
function shotKind() { return document.getElementById('bug-shot') ? 'bug' : ''; }
function shotsOf() { return BUG_SHOTS; }

function shrinkShot(src, cb) {
  try {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1280 / (img.width || 1280), 900 / (img.height || 900));
      const c = document.createElement('canvas');
      c.width = Math.round((img.width || 1) * scale);
      c.height = Math.round((img.height || 1) * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      cb(c.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => cb('');
    img.src = src;
  } catch { cb(''); }
}

function renderShots(kind) {
  const k = kind || shotKind();
  if (!k) return;
  const arr = shotsOf(k);
  const box = document.getElementById('bug-shot');
  if (!box) return;
  if (!arr.length) {
    box.innerHTML = 'Скриншот не приложен — Ctrl+V, перетащи файл сюда или нажми «Скриншот окна»';
    return;
  }
  box.innerHTML = '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">' +
    arr.map((s, i) => '<div style="position:relative;">' +
      '<img src="' + s + '" style="width:92px;height:66px;object-fit:cover;border-radius:7px;border:1px solid #3a3b4a;display:block;">' +
      '<button class="shot-del" data-i="' + i + '" data-kind="' + k + '" title="Убрать" style="position:absolute;top:-7px;right:-7px;width:19px;height:19px;border-radius:50%;border:none;background:#e11d48;color:#fff;font-size:12px;line-height:1;cursor:pointer;">×</button>' +
      '</div>').join('') + '</div>';
  box.querySelectorAll('.shot-del').forEach((b) => {
    b.onclick = () => {
      shotsOf(b.dataset.kind).splice(Number(b.dataset.i), 1);
      renderShots(b.dataset.kind);
    };
  });
}
function renderBugShots() { renderShots('bug'); }

function addShot(kind, src) {
  if (!src || String(src).indexOf('data:image/') !== 0) return;
  const arr = shotsOf(kind);
  shrinkShot(String(src), (small) => {
    if (!small) return;
    if (arr.indexOf(small) !== -1) return; // уже приложен — не дублируем
    if (arr.length >= 4) {
      showToast({ kind: 'info', title: 'Максимум 4 скриншота' });
      return;
    }
    arr.push(small);
    renderShots(kind);
    showToast({ kind: 'success', title: 'Скриншот добавлен', body: 'Приложено: ' + arr.length });
  });
}
function addBugShot(src) { addShot('bug', src); }

// Пока открыт любой диалог со скриншотами, main-процесс ловит дроп и Ctrl+V
function watchShotDialog() {
  if (API.setBugReportOpen) API.setBugReportOpen(true);
  const timer = setInterval(() => {
    if (!document.getElementById('bug-text')) {
      clearInterval(timer);
      if (API.setBugReportOpen) API.setBugReportOpen(false);
    }
  }, 1000);
}

function fileToShot(kind, file) {
  if (!file) return;
  const type = String(file.type || '');
  const name = String(file.name || '');
  const looksImage = type.indexOf('image/') === 0 || /\.(png|jpe?g|webp|gif|bmp)$/i.test(name);
  if (!looksImage) return;
  const reader = new FileReader();
  reader.onload = () => addShot(kind, String(reader.result || ''));
  reader.onerror = () => showToast({ kind: 'error', title: 'Не удалось прочитать файл', body: name });
  reader.readAsDataURL(file);
}

// Paste a screenshot while the bug report is open.
// Electron иногда не отдаёт картинку в clipboardData — тогда читаем её через main-процесс.
document.addEventListener('paste', (e) => {
  const kind = shotKind();
  if (!kind) return;
  const items = (e.clipboardData && e.clipboardData.items) || [];
  for (const it of items) {
    if (it.type && it.type.indexOf('image/') === 0) {
      const file = it.getAsFile && it.getAsFile();
      if (file) { e.preventDefault(); fileToShot(kind, file); return; }
    }
  }
  // Запасной путь: спрашиваем картинку у системного буфера всегда,
  // потому что Electron часто не кладёт image в clipboardData.items
  if (API.bugClipboardImage) {
    API.bugClipboardImage().then((data) => { if (data) addShot(kind, data); }).catch(() => {});
  }
});

// Перетаскивание файлов — ловим на всём окне, а не только на маленьком прямоугольнике
function highlightBugDrop(on) {
  const box = document.getElementById('bug-shot');
  if (box) box.style.borderColor = on ? '#4f7cff' : '#3a3b4a';
}
document.addEventListener('dragover', (e) => {
  if (!shotKind()) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  highlightBugDrop(true);
}, true);
document.addEventListener('dragleave', (e) => {
  if (!shotKind()) return;
  if (!e.relatedTarget) highlightBugDrop(false);
}, true);
document.addEventListener('drop', (e) => {
  const kind = shotKind();
  if (!kind) return;
  e.preventDefault();
  e.stopPropagation();
  highlightBugDrop(false);
  const dt = e.dataTransfer;
  const files = (dt && dt.files) ? Array.from(dt.files) : [];
  for (const f of files) fileToShot(kind, f);
  if (!files.length && API.bugClipboardImage) {
    API.bugClipboardImage().then((data) => { if (data) addShot(kind, data); }).catch(() => {});
  }
}, true);

function showBugReport() {
  BUG_SHOTS = [];
  watchShotDialog();
  showModal('Сообщить об ошибке', `
    <div style="padding:6px 4px;">
      <div style="font-size:12px;color:#83839a;margin-bottom:12px;line-height:1.5;text-align:center;">
        Опиши, что пошло не так. Скриншоты можно вставить через <b>Ctrl+V</b>, перетащить сюда или выбрать из проводника.
      </div>
      <textarea id="bug-text" rows="4" maxlength="1000" placeholder="Что случилось? Что делал перед этим?" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:13px;resize:vertical;"></textarea>
      <div id="bug-shot" style="margin:10px 0;padding:12px;border:1px dashed #3a3b4a;border-radius:10px;text-align:center;color:#83839a;font-size:11.5px;min-height:52px;"></div>
      <input type="file" id="bug-file" accept="image/*" multiple style="display:none;">
      <div id="bug-err" style="color:#ff8a8a;font-size:11.5px;min-height:15px;text-align:center;margin-bottom:6px;"></div>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
        <button id="bug-attach" style="padding:9px 14px;border-radius:11px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;font-size:12px;cursor:pointer;">📎 Скриншот окна</button>
        <button id="bug-file-btn" style="padding:9px 14px;border-radius:11px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;font-size:12px;cursor:pointer;">Из файла</button>
        <button id="bug-paste" style="padding:9px 14px;border-radius:11px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;font-size:12px;cursor:pointer;">📋 Из буфера</button>
        <button id="bug-send" style="padding:9px 20px;border-radius:11px;border:none;background:#4f7cff;color:#fff;font-size:12px;font-weight:700;cursor:pointer;">Отправить разработчику</button>
      </div>
    </div>
  `);
  renderBugShots();
  document.getElementById('bug-paste').onclick = async () => {
    if (!API.bugClipboardImage) return;
    const data = await API.bugClipboardImage();
    if (data) addBugShot(data);
    else showToast({ kind: 'info', title: 'В буфере нет картинки' });
  };
  document.getElementById('bug-file').onchange = (e) => {
    for (const f of (e.target.files || [])) fileToShot('bug', f);
    e.target.value = '';
  };
  document.getElementById('bug-file-btn').onclick = () => document.getElementById('bug-file').click();
  document.getElementById('bug-attach').onclick = async () => {
    if (!API.bugScreenshot) return;
    addBugShot(await API.bugScreenshot() || '');
  };
  document.getElementById('bug-send').onclick = async () => {
    const text = (document.getElementById('bug-text').value || '').trim();
    const err = document.getElementById('bug-err');
    if (!text && !BUG_SHOTS.length) { err.textContent = 'Добавь описание или скриншот'; return; }
    err.textContent = '';
    const r = await API.accountRequest('/api/support', {
      method: 'POST',
      body: { kind: 'dev', text: '🐛 ' + (text || 'Без описания'), images: BUG_SHOTS.slice() },
    });
    if (r && r.ok) {
      hideModal();
      BUG_SHOTS = [];
      showToast({ kind: 'success', title: 'Баг-репорт отправлен', body: 'Обращение #' + r.id });
    } else err.textContent = (r && r.error) || 'Не удалось отправить';
  };
}

// --- окно «Что нового» ---
function showWhatsNew(data) {
  const versions = (data && data.versions) || [];
  if (!versions.length) return;
  const html = versions.map((v) => `
    <div style="padding:10px 12px;border-radius:11px;background:#171821;margin-bottom:9px;text-align:left;">
      <div style="font-size:13.5px;font-weight:700;color:#fff;">Umo Browser ${escapeHtml(v.version)}
        <span style="font-size:10.5px;color:#83839a;font-weight:400;">${escapeHtml(v.date || '')}</span></div>
      <ul style="margin:8px 0 0;padding-left:18px;color:#c9cad6;font-size:11.5px;line-height:1.65;">
        ${(v.items || []).map((i) => '<li>' + escapeHtml(i) + '</li>').join('')}
      </ul>
    </div>`).join('');
  showModal(data.firstRun ? 'Добро пожаловать в Umo Browser' : 'Что нового', `
    <div style="padding:4px 2px;">
      <div style="font-size:12px;color:#83839a;margin-bottom:12px;text-align:center;">${data.firstRun ? 'Вот что умеет твой браузер' : 'Изменения в новой версии'}</div>
      <div style="max-height:45vh;overflow:auto;">${html}</div>
      <div style="text-align:center;margin-top:12px;"><button id="wn-close" style="padding:9px 30px;border-radius:11px;border:none;background:#4f7cff;color:#fff;font-weight:700;cursor:pointer;">Отлично</button></div>
    </div>
  `);
  const close = document.getElementById('wn-close');
  if (close) close.onclick = hideModal;
}

async function showChangelog() {
  let r = null;
  try { r = await API.accountRequest('/api/changelog?all=1', { public: true }); } catch {}
  if (r && r.ok) showWhatsNew({ versions: r.versions });
  else showToast({ kind: 'error', title: 'Не удалось загрузить список изменений' });
}

// --- аккаунт: вход / регистрация / выход ---
function showAccountDialog() {
  const logged = (typeof SETTINGS !== 'undefined' && SETTINGS.account && SETTINGS.account.nick);
  if (!logged) return showAccountLogin();
  showModal('Аккаунт', '<div style="padding:32px;text-align:center;color:#83839a">Загрузка профиля…</div>');
  try {
    API.accountRequest('/api/account/profile').then((p) => {
      if (!p || !p.ok) {
        showToast({ kind: 'error', title: 'Ошибка', body: (p && p.error) || 'Не удалось загрузить профиль' });
        return;
      }
      showAccountProfile(p);
    }).catch(() => showToast({ kind: 'error', title: 'Нет связи с сервером' }));
  } catch {}
}

function showAccountLogin() {
  showModal('Вход в аккаунт', `
    <div style="padding: 6px 4px 2px;">
      <div style="font-size:12px;color:#83839a;margin-bottom:14px;text-align:center;line-height:1.5;">
        Плюшки и заметки будут следовать за тобой на любом устройстве.<br>
        Регистрация добровольная — без аккаунта браузер работает как раньше.
      </div>
      <input id="acc-nick" placeholder="Ник" maxlength="24" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:14px;margin-bottom:10px;">
      <input id="acc-pass" type="password" placeholder="Пароль (от 6 символов)" maxlength="100" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:14px;margin-bottom:14px;">
      <div id="acc-err" style="color:#ff8a8a;font-size:12px;margin-bottom:10px;min-height:15px;text-align:center;"></div>
      <div style="display:flex;gap:10px;justify-content:center;">
        <button id="acc-login" style="padding:10px 24px;border-radius:12px;border:none;background:#4f7cff;color:#fff;font-size:14px;font-weight:700;cursor:pointer;">Войти</button>
        <button id="acc-reg" style="padding:10px 24px;border-radius:12px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;font-size:14px;font-weight:700;cursor:pointer;">Создать аккаунт</button>
      </div>
      <div style="text-align:center;margin-top:14px;"><button id="acc-forgot" style="background:none;border:none;color:#8f9bff;font-size:12px;cursor:pointer;text-decoration:underline;">Забыл пароль?</button></div>
    </div>
  `);
  const nickEl = document.getElementById('acc-nick');
  const passEl = document.getElementById('acc-pass');
  const errEl = document.getElementById('acc-err');
  const doAuth = async (mode) => {
    const nick = (nickEl.value || '').trim();
    const pass = passEl.value || '';
    if (!nick || !pass) { errEl.textContent = 'Заполни ник и пароль'; return; }
    errEl.textContent = '';
    const r = mode === 'login' ? await API.authLogin(nick, pass) : await API.authRegister(nick, pass);
    if (r && r.ok) {
      try { if (typeof SETTINGS !== 'undefined') SETTINGS.account = { nick: r.nick, token: '__ok__' }; } catch {}
      hideModal();
      showToast({ kind: 'success', title: mode === 'login' ? 'Вход выполнен' : 'Аккаунт создан', body: r.nick });
      setTimeout(() => { try { if (API.syncNow) API.syncNow(); } catch {} }, 300);
      if (r.recoveryCodes && r.recoveryCodes.length) setTimeout(() => showRecoveryCodes(r.recoveryCodes), 350);
    } else {
      errEl.textContent = (r && r.error) || 'Ошибка';
    }
  };
  document.getElementById('acc-login').onclick = () => doAuth('login');
  document.getElementById('acc-reg').onclick = () => doAuth('register');
  document.getElementById('acc-forgot').onclick = showAccountRecover;
  passEl.onkeydown = (e) => { if (e.key === 'Enter') doAuth('login'); };
  setTimeout(() => { try { nickEl.focus(); } catch {} }, 100);
}

function showAccountRecover() {
  showModal('Восстановление аккаунта', `
    <div style="padding:6px 4px;">
      <div style="font-size:12px;color:#83839a;margin-bottom:14px;text-align:center;line-height:1.5;">
        Введи ник, один из кодов восстановления и новый пароль.<br>Все старые сессии будут отозваны.
      </div>
      <input id="rc-nick" placeholder="Ник" maxlength="24" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:14px;margin-bottom:10px;">
      <input id="rc-code" placeholder="Код: XXXX-XXXX-XXXX" maxlength="20" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:14px;margin-bottom:10px;">
      <input id="rc-pass" type="password" placeholder="Новый пароль" maxlength="100" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:14px;margin-bottom:12px;">
      <div id="rc-err" style="color:#ff8a8a;font-size:12px;min-height:16px;text-align:center;margin-bottom:8px;"></div>
      <div style="text-align:center;"><button id="rc-do" style="padding:10px 28px;border-radius:12px;border:none;background:#4f7cff;color:#fff;font-weight:700;cursor:pointer;">Сбросить пароль</button>
      <button id="rc-back" style="padding:10px 18px;border-radius:12px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;cursor:pointer;">Назад</button></div>
    </div>
  `);
  document.getElementById('rc-back').onclick = showAccountLogin;
  document.getElementById('rc-do').onclick = async () => {
    const err = document.getElementById('rc-err');
    const body = {
      nick: (document.getElementById('rc-nick').value || '').trim(),
      code: (document.getElementById('rc-code').value || '').trim(),
      newPassword: document.getElementById('rc-pass').value || '',
    };
    err.textContent = '';
    const r = await API.accountRequest('/api/account/recover', { method: 'POST', body, public: true });
    if (r && r.ok) {
      hideModal();
      showToast({ kind: 'success', title: 'Пароль сброшен', body: 'Войди с новым паролем' });
      showAccountLogin();
    } else err.textContent = (r && r.error) || 'Не удалось сбросить пароль';
  };
}

function showRecoveryCodes(codes) {
  showModal('Коды восстановления', `
    <div style="padding:6px 4px;text-align:center;">
      <div style="font-size:12px;color:#83839a;margin-bottom:14px;line-height:1.5;">
        Сохрани эти коды где-нибудь в безопасном месте.<br>Один код позволяет сбросить пароль без почты.
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:16px;">
        ${codes.map((c) => '<div style="padding:9px 10px;border-radius:9px;background:#171821;border:1px solid #2a2b36;font-family:Consolas,monospace;font-size:13px;color:#c9a6ff;">' + escapeHtml(c) + '</div>').join('')}
      </div>
      <button id="rc-copy" style="padding:9px 22px;border-radius:10px;border:none;background:#4f7cff;color:#fff;font-weight:700;cursor:pointer;">Скопировать все</button>
      <button id="rc-ok" style="padding:9px 22px;border-radius:10px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;cursor:pointer;">Готово</button>
    </div>
  `);
  document.getElementById('rc-copy').onclick = () => {
    try { navigator.clipboard.writeText(codes.join('\n')); showToast({ kind: 'success', title: 'Коды скопированы' }); } catch {}
  };
  document.getElementById('rc-ok').onclick = hideModal;
}

function showAccountProfile(p) {
  const nick = p.nick || '?';
  const avatar = p.avatar
    ? '<img src="' + escapeHtml(p.avatar) + '" style="width:68px;height:68px;border-radius:50%;object-fit:cover;margin:0 auto 10px;display:block;">'
    : '<div style="width:68px;height:68px;border-radius:50%;background:#4f7cff;color:#fff;display:flex;align-items:center;justify-content:center;font-size:27px;font-weight:700;margin:0 auto 10px;">' + escapeHtml(nick.slice(0, 1).toUpperCase()) + '</div>';
  const accB = p.badge || '';
  const perks = (typeof SETTINGS !== 'undefined' && SETTINGS.perks) || {};
  const devB = perks.deviceBadge || '';
  const note = p.note || perks.accountNote || '';
  let badgeHtml = '';
  if (accB) {
    const cls = { gold: ['#3d2f05', '#ffd75e'], silver: ['#20242c', '#c8d0dc'], beta: ['#12291c', '#6fe3a0'] }[accB] || ['#251a33', '#c9a6ff'];
    badgeHtml += '<span style="display:inline-block;padding:4px 14px;border-radius:12px;font-size:12px;font-weight:700;background:' + cls[0] + ';color:' + cls[1] + ';">✦ ' + escapeHtml(accB) + '</span> ';
  }
  if (devB && devB !== accB) badgeHtml += '<span style="font-size:11px;color:#83839a;">+ ' + escapeHtml(devB) + ' на этом устройстве</span>';
  if (!badgeHtml) badgeHtml = '<span style="font-size:11px;color:#6a6a72">Плюшек пока нет</span>';

  const fmtT = (ts) => ts ? new Date(ts).toLocaleString('ru-RU') : '—';
  const sessionsHtml = (p.sessions || []).map((s) => `
    <div style="display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:10px;background:#171821;margin-bottom:7px;">
      <div style="flex:1;min-width:0;">
        <div style="font-size:13px;color:#e8e8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(s.device || 'Устройство')}${s.current ? ' <span style="font-size:10px;color:#6fe3a0">· это устройство</span>' : ''}</div>
        <div style="font-size:11px;color:#83839a;">${fmtT(s.lastSeen)}</div>
      </div>
      ${s.current ? '' : '<button class="acc-revoke" data-id="' + escapeHtml(s.id) + '" style="padding:6px 12px;border-radius:8px;border:1px solid #ff5e5e;background:transparent;color:#ff8a8a;font-size:11px;cursor:pointer;">Отозвать</button>'}
    </div>`).join('') || '<div style="font-size:12px;color:#83839a">Сессий нет</div>';

  showModal('Аккаунт', `
    <div style="text-align:center;padding:4px 0 12px;">
      ${avatar}
      <div style="font-size:17px;font-weight:700;color:#fff;">${escapeHtml(nick)}</div>
      <div style="margin:7px 0;">${badgeHtml}</div>
      ${note ? '<div style="margin:8px 14px;padding:10px 14px;border-left:3px solid #6fe3a0;background:#14151d;border-radius:10px;font-size:12px;color:#d0d0da;text-align:left;">✉ ' + escapeHtml(note) + '</div>' : ''}
      <div style="font-size:11px;color:#6a6a72;">С аккаунта ${fmtT(p.createdAt)} · устройств: ${(p.sessions || []).length}</div>
    </div>
    <div style="display:flex;gap:6px;justify-content:center;margin-bottom:14px;">
      <button class="acctab active" data-tab="profile" style="padding:7px 14px;border-radius:9px;border:1px solid #2a2b36;background:#4f7cff;color:#fff;font-size:12px;cursor:pointer;">Профиль</button>
      <button class="acctab" data-tab="security" style="padding:7px 14px;border-radius:9px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;font-size:12px;cursor:pointer;">Безопасность</button>
      <button class="acctab" data-tab="devices" style="padding:7px 14px;border-radius:9px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;font-size:12px;cursor:pointer;">Устройства</button>
    </div>
    <div id="acctab-profile">
      <div style="font-size:12px;color:#83839a;margin-bottom:8px;">Аватар и ник</div>
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:12px;">
        <input type="file" id="acc-avatar" accept="image/*" style="flex:1;font-size:11px;color:#9a9bab;">
        <input id="acc-newnick" placeholder="Новый ник" maxlength="24" value="${escapeHtml(nick)}" style="width:130px;padding:8px 10px;border-radius:9px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:12px;">
        <button id="acc-nick-save" style="padding:8px 12px;border-radius:9px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;font-size:11px;cursor:pointer;">ОК</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <button id="acc-recovery" style="padding:8px 14px;border-radius:9px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;font-size:11px;cursor:pointer;">${p.recoveryReady ? 'Показать коды восстановления' : 'Создать коды восстановления'}</button>
        <button id="acc-logout" style="padding:8px 14px;border-radius:9px;border:1px solid #ff5e5e;background:transparent;color:#ff8a8a;font-size:11px;cursor:pointer;">Выйти</button>
      </div>
      <div style="border-top:1px solid #2a2b36;padding-top:10px;margin-top:6px;">
        <div style="font-size:11px;color:#ff8a8a;margin-bottom:6px;">Удаление аккаунта</div>
        <div style="display:flex;gap:8px;">
          <input id="acc-del-pass" type="password" placeholder="Пароль для подтверждения" style="flex:1;padding:8px 10px;border-radius:9px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:12px;">
          <button id="acc-delete" style="padding:8px 12px;border-radius:9px;border:1px solid #ff5e5e;background:transparent;color:#ff8a8a;font-size:11px;cursor:pointer;">Удалить</button>
        </div>
      </div>
    </div>
    <div id="acctab-security" style="display:none;">
      <div style="font-size:12px;color:#83839a;margin-bottom:8px;">Смена пароля отзовёт все другие сессии</div>
      <input id="acc-old" type="password" placeholder="Старый пароль" style="width:100%;box-sizing:border-box;padding:9px 11px;border-radius:9px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:13px;margin-bottom:8px;">
      <input id="acc-new" type="password" placeholder="Новый пароль (от 6)" style="width:100%;box-sizing:border-box;padding:9px 11px;border-radius:9px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:13px;margin-bottom:10px;">
      <div style="text-align:right;"><button id="acc-pass-save" style="padding:8px 18px;border-radius:9px;border:none;background:#4f7cff;color:#fff;font-size:12px;font-weight:700;cursor:pointer;">Сменить пароль</button></div>
    </div>
    <div id="acctab-devices" style="display:none;">
      <div style="font-size:12px;color:#83839a;margin-bottom:10px;">Активные входы в аккаунт</div>
      <div id="acc-sessions">${sessionsHtml}</div>
    </div>
  `);

  document.querySelectorAll('.acctab').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.acctab').forEach((b) => {
        b.classList.remove('active');
        b.style.background = 'transparent';
        b.style.color = '#e8e8f0';
      });
      btn.classList.add('active');
      btn.style.background = '#4f7cff';
      btn.style.color = '#fff';
      ['profile', 'security', 'devices'].forEach((name) => {
        const el = document.getElementById('acctab-' + name);
        if (el) el.style.display = name === btn.dataset.tab ? '' : 'none';
      });
    };
  });

  document.getElementById('acc-logout').onclick = async () => {
    const r = await API.authLogout();
    if (r && r.ok) {
      try { if (typeof SETTINGS !== 'undefined') delete SETTINGS.account; } catch {}
      hideModal();
      showToast({ kind: 'success', title: 'Вышли из аккаунта' });
    } else showToast({ kind: 'error', title: 'Ошибка', body: (r && r.error) || 'Не удалось выйти' });
  };

  document.getElementById('acc-avatar').onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const r = await API.accountRequest('/api/account/avatar', { method: 'POST', body: { image: String(reader.result || '') } });
      if (r && r.ok) { showToast({ kind: 'success', title: 'Аватар обновлён' }); showAccountDialog(); }
      else showToast({ kind: 'error', title: 'Ошибка', body: (r && r.error) || 'Не удалось сохранить' });
    };
    reader.readAsDataURL(file);
  };

  document.getElementById('acc-nick-save').onclick = async () => {
    const value = (document.getElementById('acc-newnick').value || '').trim();
    const r = await API.accountRequest('/api/account/nick', { method: 'POST', body: { nick: value } });
    if (r && r.ok) {
      try { SETTINGS.account.nick = r.nick; } catch {}
      showToast({ kind: 'success', title: 'Ник изменён', body: r.nick });
      showAccountDialog();
    } else showToast({ kind: 'error', title: 'Ошибка', body: (r && r.error) || 'Не удалось сменить ник' });
  };

  document.getElementById('acc-recovery').onclick = async () => {
    const r = await API.accountRequest('/api/account/recovery', { method: 'POST', body: {} });
    if (r && r.ok && r.recoveryCodes) showRecoveryCodes(r.recoveryCodes);
    else showToast({ kind: 'error', title: 'Ошибка', body: (r && r.error) || 'Не удалось создать коды' });
  };

  document.getElementById('acc-pass-save').onclick = async () => {
    const oldPassword = document.getElementById('acc-old').value || '';
    const newPassword = document.getElementById('acc-new').value || '';
    const r = await API.accountRequest('/api/account/password', { method: 'POST', body: { oldPassword, newPassword } });
    if (r && r.ok) {
      document.getElementById('acc-old').value = '';
      document.getElementById('acc-new').value = '';
      showToast({ kind: 'success', title: 'Пароль изменён', body: 'Другие сессии отозваны' });
    } else showToast({ kind: 'error', title: 'Ошибка', body: (r && r.error) || 'Не удалось сменить пароль' });
  };

  document.getElementById('acc-delete').onclick = async () => {
    const pass = document.getElementById('acc-del-pass').value || '';
    if (!confirm('Удалить аккаунт? Плюшки и заметки будут потеряны.')) return;
    const r = await API.accountRequest('/api/account/delete', { method: 'POST', body: { password: pass } });
    if (r && r.ok) {
      try { delete SETTINGS.account; } catch {}
      try { API.authLogout(); } catch {}
      hideModal();
      showToast({ kind: 'success', title: 'Аккаунт удалён' });
    } else showToast({ kind: 'error', title: 'Ошибка', body: (r && r.error) || 'Не удалось удалить аккаунт' });
  };

  const bindRevoke = () => {
    document.querySelectorAll('.acc-revoke').forEach((btn) => {
      btn.onclick = async () => {
        const r = await API.accountRequest('/api/account/sessions/revoke', { method: 'POST', body: { id: btn.dataset.id } });
        if (r && r.ok) {
          showToast({ kind: 'success', title: 'Устройство отозвано' });
          const s = await API.accountRequest('/api/account/sessions');
          if (s && s.ok && document.getElementById('acc-sessions')) {
            document.getElementById('acc-sessions').innerHTML = (s.sessions || []).map((x) => `
              <div style="display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:10px;background:#171821;margin-bottom:7px;">
                <div style="flex:1;min-width:0;">
                  <div style="font-size:13px;color:#e8e8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(x.device || 'Устройство')}${x.current ? ' <span style="font-size:10px;color:#6fe3a0">· это устройство</span>' : ''}</div>
                  <div style="font-size:11px;color:#83839a;">${fmtT(x.lastSeen)}</div>
                </div>
                ${x.current ? '' : '<button class="acc-revoke" data-id="' + escapeHtml(x.id) + '" style="padding:6px 12px;border-radius:8px;border:1px solid #ff5e5e;background:transparent;color:#ff8a8a;font-size:11px;cursor:pointer;">Отозвать</button>'}
              </div>`).join('') || '<div style="font-size:12px;color:#83839a">Сессий нет</div>';
            bindRevoke();
          }
        } else showToast({ kind: 'error', title: 'Ошибка', body: (r && r.error) || 'Не удалось отозвать' });
      };
    });
  };
  bindRevoke();
}

function checkAnnouncement() {
  try {
    const p = (typeof SETTINGS !== 'undefined' && SETTINGS.perks) || null;
    if (!p || !p.announcement || (!p.announcement.text && !p.announcement.url)) return;
    const ts = p.announcement.ts || 0;
    const seen = Number(localStorage.getItem('umoAnnSeen') || 0);
    if (ts <= seen) return;
    localStorage.setItem('umoAnnSeen', String(ts));
    const ann = p.announcement;
    showModal('Umo — объявление', `
      <div style="text-align:center; padding: 10px 4px 4px;">
        <div style="font-size:34px; line-height:1; margin-bottom:14px;">📢</div>
        <div style="font-size:16px; font-weight:700; color:#fff; margin-bottom:10px;">Объявление</div>
        ${ann.text ? `<div style="font-size:14.5px; color:#d0d0da; line-height:1.6; margin-bottom:22px;">${escapeHtml(ann.text)}</div>` : ''}
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          ${ann.url ? `<button id="ann-link" style="display:inline-block;padding:10px 28px;border-radius:12px;border:1px solid #4f7cff;background:transparent;color:#8fb0ff;font-size:14px;font-weight:700;cursor:pointer;">${escapeHtml(ann.urlLabel || 'Открыть')} ↗</button>` : ''}
          <button id="ann-ok" style="display:inline-block;padding:10px 34px;border-radius:12px;border:none;background:#4f7cff;color:#fff;font-size:14px;font-weight:700;cursor:pointer;">Понятно</button>
        </div>
      </div>
    `);
    const ok = document.getElementById('ann-ok');
    if (ok) ok.onclick = () => { try { hideModal(); } catch {} };
    const link = document.getElementById('ann-link');
    if (link) link.onclick = () => { try { hideModal(); createTab(ann.url); } catch {} };
  } catch {}
}
setTimeout(checkAnnouncement, 3000);

// --- реакция на новые плюшки: тост «вам выдали плюшку», модалка заметки с ответом ---
let PREV_PERKS = null;
try {
  PREV_PERKS = (typeof SETTINGS !== 'undefined' && SETTINGS.perks) ? {
    badge: SETTINGS.perks.badge || '',
    accountBadge: SETTINGS.perks.accountBadge || '',
    deviceBadge: SETTINGS.perks.deviceBadge || '',
    note: SETTINGS.perks.note || '',
  } : { badge: '', accountBadge: '', deviceBadge: '', note: '' };
} catch { PREV_PERKS = { badge: '', accountBadge: '', deviceBadge: '', note: '' }; }

function showNoteModal(note) {
  showModal('Сообщение от админа', `
    <div style="padding: 8px 4px 2px;">
      <div style="font-size:30px;line-height:1;text-align:center;margin-bottom:12px;">✉️</div>
      <div style="padding:12px 16px;border-left:3px solid #6fe3a0;background:#14151d;border-radius:10px;font-size:14px;color:#d0d0da;line-height:1.6;margin-bottom:16px;">${escapeHtml(note)}</div>
      <textarea id="note-reply" rows="2" maxlength="300" placeholder="Ответить админу (необязательно)…" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #2a2b36;background:#171821;color:#e8e8f0;font-size:13.5px;resize:vertical;"></textarea>
      <div style="display:flex;gap:10px;justify-content:center;margin-top:12px;">
        <button id="note-send" style="padding:10px 26px;border-radius:12px;border:none;background:#4f7cff;color:#fff;font-size:14px;font-weight:700;cursor:pointer;">Отправить ответ</button>
        <button id="note-close" style="padding:10px 26px;border-radius:12px;border:1px solid #2a2b36;background:transparent;color:#e8e8f0;font-size:14px;font-weight:700;cursor:pointer;">Закрыть</button>
      </div>
      <div id="note-status" style="text-align:center;font-size:12px;color:#83839a;margin-top:8px;min-height:15px;"></div>
    </div>
  `);
  const send = document.getElementById('note-send');
  const close = document.getElementById('note-close');
  const ta = document.getElementById('note-reply');
  const st = document.getElementById('note-status');
  if (send) send.onclick = async () => {
    const text = (ta.value || '').trim();
    if (!text) { st.textContent = 'Напиши что-нибудь — или просто закрой окно'; return; }
    send.disabled = true;
    const r = await API.authReply(text);
    if (r && r.ok) {
      hideModal();
      showToast({ kind: 'success', title: 'Ответ отправлен', body: 'Админ его увидит в панели' });
    } else {
      send.disabled = false;
      st.textContent = (r && r.error) || 'Не получилось отправить';
    }
  };
  if (ta) ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (send) send.onclick(); } };
  if (close) close.onclick = () => { try { hideModal(); } catch {} };
}

if (API.onPerksUpdated) {
  API.onPerksUpdated((perks) => {
    try {
      if (typeof SETTINGS !== 'undefined' && perks) SETTINGS.perks = perks;
      const prev = PREV_PERKS || { badge: '', accountBadge: '', deviceBadge: '', note: '' };
      const badge = (perks && perks.badge) || '';
      const accountBadge = (perks && perks.accountBadge) || '';
      const deviceBadge = (perks && perks.deviceBadge) || '';
      const note = (perks && perks.note) || '';
      if (badge && badge !== prev.badge) {
        showToast({
          kind: 'success',
          title: 'Вам выдали плюшку! ✦ ' + badge,
          body: 'Посмотреть: меню → О браузере',
          timeout: 6000,
        });
      }
      if (!badge && prev.badge) {
        showToast({ kind: 'info', title: 'Плюшку забрали', body: '✦ ' + prev.badge, timeout: 5000 });
      }
      if (deviceBadge && deviceBadge !== badge && deviceBadge !== prev.deviceBadge) {
        showToast({
          kind: 'success',
          title: 'Плюшка на этом устройстве: ✦ ' + deviceBadge,
          body: 'Видна в меню → О браузере',
          timeout: 6000,
        });
      }
      if (note && note !== prev.note) {
        showNoteModal(note);
      }
      PREV_PERKS = { badge, accountBadge, deviceBadge, note };
    } catch {}
    checkAnnouncement();
  });
}

// Cloudflare отдал страницу проверки. Сам ответ 403 ещё не означает, что
// встроенный браузер заблокирован: на этой странице пользователь может
// пройти интерактивную проверку прямо во вкладке.
if (API.onCfChallenge) {
  API.onCfChallenge(({ host }) => {
    showToast({
      kind: 'info',
      title: 'Проверка Cloudflare',
      body: (host || 'Сайт') + ': нажми «Подтвердите, что вы человек» на странице и дождись проверки.',
      timeout: 10000,
    });
  });
}
// Список «всегда снаружи» меняется из контекстного меню (main.js) — обновляем копию
if (API.onExternalSitesChanged) {
  API.onExternalSitesChanged((list) => { EXTERNAL_SITES = Array.isArray(list) ? list : []; });
}

// ============================================================
//  МОДАЛКИ
// ============================================================
let modalCloseTimer = null;
let modalEpoch = 0;
let dismissCrashRestore = null;
function showModal(title, html) {
  modalEpoch++;
  if (modalCloseTimer) { clearTimeout(modalCloseTimer); modalCloseTimer = null; }
  modalOverlay.classList.remove('closing');
  const box = modalOverlay.querySelector('.modal');
  if (box) box.classList.remove('ap-open');
  modalTitle.textContent = title;
  modalBody.innerHTML = html;
  modalOverlay.classList.add('open');
}
function hideModal() {
  if (!modalOverlay.classList.contains('open') && !modalOverlay.classList.contains('closing')) return;
  if (dismissCrashRestore) return dismissCrashRestore();
  const epoch = ++modalEpoch;
  modalOverlay.classList.remove('open');
  modalOverlay.classList.add('closing');
  if (modalCloseTimer) clearTimeout(modalCloseTimer);
  modalCloseTimer = setTimeout(() => {
    if (epoch !== modalEpoch) return; // успели открыть новое окно — не чистим его
    modalOverlay.classList.remove('closing');
    const closedBox = modalOverlay.querySelector('.modal');
    if (closedBox) closedBox.classList.remove('ap-open');
    modalBody.innerHTML = '';
    AP_TARGET = null;
    modalCloseTimer = null;
  }, 180);
}

/// Единое окно «Оформление»: вкладки рисуют своё содержимое сюда,
/// не заменяя само модальное окно.
let AP_TARGET = null;
// Предложение включить VPN при старте (если в прошлый раз был выключен)
function showVpnOffer() {
  const I = MIC;
  showModal('VPN', `
    <div style="font-size:14px;margin:2px 0 14px 0;">VPN выключен. Включить?</div>
    <div style="display:flex;gap:8px;">
      <button class="modal-btn" id="vpn-offer-yes" style="flex:1;">${I.shield}Включить</button>
      <button class="modal-btn" id="vpn-offer-no" style="flex:1;">Нет</button>
      <button class="modal-btn" id="vpn-offer-never" style="flex:1;">Не показывать снова</button>
    </div>
  `);
  document.getElementById('vpn-offer-yes').onclick = async () => {
    hideModal();
    try {
      const r = await API.bypassVpnToggle({ on: true });
      if (r && r.ok) showToast({ kind: 'success', title: 'VPN включён', body: r.name || '' });
      else showToast({ kind: 'error', title: 'VPN не запустился', body: (r && r.error) || 'Ошибка' });
    } catch { }
  };
  document.getElementById('vpn-offer-no').onclick = hideModal;
  document.getElementById('vpn-offer-never').onclick = async () => {
    SETTINGS.vpn_dont_ask = true;
    try { await API.saveSettings(SETTINGS); } catch { }
    hideModal();
  };
}
modalClose.onclick = hideModal;
modalOverlay.onclick = (e) => { if (e.target === modalOverlay) hideModal(); };

// ============================================================
//  ЗАКРЫТИЕ МЕНЮ / КОНТЕКСТОВ
// ============================================================
function closeMenuIfOutside(target) {
  const anyOpen =
    menuPopup.classList.contains('open') ||
    tabContext.classList.contains('open') ||
    historyPopup.classList.contains('open') ||
    paletteOverlay.classList.contains('open') ||
    qrOverlay.classList.contains('open') ||
    miniTranslate.classList.contains('open');
  if (!anyOpen) return;
  if (target && menuPopup.contains(target)) return;
  if (target && tabContext.contains(target)) return;
  if (target && historyPopup.contains(target)) return;
  if (target && paletteOverlay.contains(target)) return;
  if (target && qrOverlay.contains(target)) return;
  if (target && miniTranslate.contains(target)) return;
  if (target && target.closest && target.closest('#btn-menu')) return;
  if (target && target.closest && target.closest('.tab')) return;
  menuPopup.classList.remove('open');
  tabContext.classList.remove('open');
  historyPopup.classList.remove('open');
  paletteOverlay.classList.remove('open');
  qrOverlay.classList.remove('open');
  miniTranslate.classList.remove('open');
}
window.addEventListener('mousedown', (e) => { closeMenuIfOutside(e.target); }, true);
document.addEventListener('click', (e) => { closeMenuIfOutside(e.target); });
window.addEventListener('blur', () => {
  // Windows may briefly take focus for the credential prompt.
  currentTab()?.concealPassword?.({ clearDrafts: false });
  menuPopup.classList.remove('open');
  tabContext.classList.remove('open');
  historyPopup.classList.remove('open');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) currentTab()?.concealPassword?.();
});
window.addEventListener('pagehide', () => currentTab()?.concealPassword?.());

// ============================================================
//  ОБНОВЛЕНИЕ ВНУТРЕННИХ СТРАНИЦ (newtab) ЧЕРЕЗ executeJavaScript
//  postMessage между file:// не проходит — поэтому напрямую
//  вызываем функции, определённые в newtab.js.
// ============================================================
function updateAllNewTabs(jsCode) {
  tabs.forEach((t) => {
    if (!t.deferred && (!t.url || t.url === NEWTAB_URL)) {
      try { t.webview.executeJavaScript(jsCode).catch(() => {}); } catch {}
    }
  });
}

// ============================================================
//  ТЕМА / GLASS
// ============================================================
function applyTheme(theme) {
  theme = normalizeTheme(theme);
  document.body.classList.remove('theme-dark', 'theme-glass', 'theme-light', 'theme-carbon', 'theme-tma', 'theme-neon');
  if (theme === 'carbon' || theme === 'tma' || theme === 'neon') {
    // Новые темы построены на тёмной базе + модификатор поверх (в конце style.css)
    document.body.classList.add('theme-dark', 'theme-' + theme);
  } else {
    document.body.classList.add('theme-' + theme);
  }

  const js = `
    (() => {
      try {
        if (typeof window.__umoApplyTheme === 'function') {
          window.__umoApplyTheme(${JSON.stringify(theme)});
        } else if (typeof applyTheme === 'function') {
          applyTheme(${JSON.stringify(theme)});
        }
      } catch (e) {}
    })();
  `;
  updateAllNewTabs(js);
}

async function setTheme(theme) {
  theme = normalizeTheme(theme);
  SETTINGS.theme = theme;
  await API.saveSettings(SETTINGS);
  applyTheme(theme);
}

function applyLiquidGlass(enabled) {
  document.body.classList.toggle('liquid-glass-enabled', !!enabled);
  document.body.classList.toggle('liquid-glass-disabled', !enabled);
}
async function setLiquidGlass(enabled) {
  SETTINGS.liquid_glass = !!enabled;
  await API.saveSettings(SETTINGS);
  applyLiquidGlass(SETTINGS.liquid_glass);
}

async function setDarkSites(enabled) {
  SETTINGS.dark_sites = !!enabled;
  await API.saveSettings(SETTINGS);
  try { API.setDarkSites(SETTINGS.dark_sites); } catch { }
}

// Живые обои: видео-файлы (mp4/webm/mkv/mov) проигрываются <video>; gif анимируется сам
function isVideoWallpaperUrl(u) { return !!u && /\.(mp4|webm|mkv|mov)(\?|$)/i.test(u); }

// ============================================================
//  ЗАДНИЙ ФОН ДЛЯ САЙТОВ (по мотивам Marsel Glass)
// ============================================================
// Картинка-wallpaper рисуется на canvas (z-index:-1) внутри каждой страницы,
// контейнеры сайта делаются прозрачными, шапки/панели получают «стекло».
// Скрипт идемпотентный: сам чистит прошлые слои, повторный вызов безопасен.
let SITE_BG_RAW = '';        // dataURL как есть от main (первоисточник с диска)
let SITE_BG_IMG = '';        // dataURL после сжатия до 2560px (уезжает в страницы)
let SITE_BG_ANIM = false;    // true для GIF — сжатие в JPEG убило бы анимацию
let SITE_BG_TINT = '';       // средний цвет обоев для «стекла»
let SITE_BG_CFG = {
  on: false, dim: 35, blur: 0, material: 'outline',
  shade: 42, gblur: 12, radius: 26, contrast: 85,
  fx: 'none',
  match: true, bg: '', overrides: {},
};

// Цветовые пресеты (как у Marsel: Сирень/Лагуна/Закат/Графит)
const SITE_BG_PRESETS = {
  'Сирень': '#100c24',
  'Лагуна': '#062020',
  'Закат': '#281218',
  'Графит': '#151719',
};

// Сжатие до 2560px (JPEG q0.86) + средний цвет картинки для tint стекла.
// Как у Marsel: взвешенное среднее 12x12, вес растёт от насыщенности пикселя.
// GIF НЕ сжимаем: toDataURL('image/jpeg') превратил бы его в статичный кадр.
function siteBgImageInfo(dataUrl) {
  const raw = String(dataUrl || '');
  const isGif = /^data:image\/gif/i.test(raw);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        // Средний цвет считаем по первому кадру — у GIF он такой же.
        const tiny = document.createElement('canvas');
        tiny.width = 12; tiny.height = 12;
        const tctx = tiny.getContext('2d', { alpha: false });
        tctx.drawImage(img, 0, 0, 12, 12);
        const px = tctx.getImageData(0, 0, 12, 12).data;
        const totals = [0, 0, 0];
        let weight = 0;
        for (let i = 0; i < px.length; i += 4) {
          const rgb = [px[i], px[i + 1], px[i + 2]];
          const w = 20 + Math.max(...rgb) - Math.min(...rgb);
          rgb.forEach((ch, j) => { totals[j] += ch * w; });
          weight += w;
        }
        const tint = 'rgb(' + totals.map((s) => Math.round(s / weight * 0.48 + 9)).join(', ') + ')';
        if (isGif) {
          resolve({ compressed: raw, tint, animated: true });
          return;
        }
        const scale = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(img.naturalWidth * scale));
        cv.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = cv.getContext('2d', { alpha: false });
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        resolve({ compressed: cv.toDataURL('image/jpeg', 0.86), tint, animated: false });
      } catch (e) {
        resolve({ compressed: raw, tint: '#101019', animated: isGif });
      }
    };
    img.onerror = () => resolve({ compressed: raw, tint: '#101019', animated: isGif });
    img.src = raw;
  });
}
// Принять новую картинку (с диска или из буфера): сжать, посчитать tint.
// Для GIF оставляем оригинал — иначе анимация потеряется.
async function siteBgAdopt(dataUrl) {
  SITE_BG_RAW = dataUrl || '';
  if (!SITE_BG_RAW) {
    SITE_BG_IMG = '';
    SITE_BG_ANIM = false;
    SITE_BG_TINT = '';
    return;
  }
  const raw = SITE_BG_RAW;
  const r = await siteBgImageInfo(raw);
  if (SITE_BG_RAW !== raw) return;
  SITE_BG_IMG = r.compressed || SITE_BG_RAW;
  SITE_BG_ANIM = !!r.animated;
  SITE_BG_TINT = r.tint || '#101019';
  const gifRow = document.getElementById('sb-gif-row');
  if (gifRow) gifRow.style.display = SITE_BG_ANIM ? 'flex' : 'none';
}

// Цвет «тёплого» стекла: если обоев нет или match выключен — нейтральный тёмный
function siteBgTint() {
  if (SITE_BG_CFG.bg) return SITE_BG_CFG.bg;
  return (SITE_IMG_OK() && SITE_BG_CFG.match !== false && SITE_BG_TINT) ? SITE_BG_TINT : '#0f0f18';
}
// Есть ли картинка для фона (пресет-цвет не считается)
function SITE_IMG_OK() { return !!SITE_BG_IMG; }

function siteBgCss(cfg) {
  const tint = siteBgTint();
  const shade = Math.max(0, Math.min(95, Number(cfg.shade) || 0));
  const blur = cfg.material === 'glass' ? Math.min(16, Math.max(0, Number(cfg.gblur) || 0)) : 0;
  const glassFilter = blur ? `blur(${blur}px)` : 'none';
  const radius = Math.max(0, Math.min(44, Number(cfg.radius) || 0));
  const contrast = Math.max(40, Math.min(100, Number(cfg.contrast) || 85));
  const mat = cfg.material || 'outline';
  const bgCss = `html[data-umo-bg]{background:${cfg.bg || '#0b0c12'} !important;--umo-txt2:color-mix(in srgb,#f8f7ff ${contrast}%,${tint})}
html[data-umo-bg] body{background:transparent !important;isolation:isolate}
html[data-umo-bg] #umo-site-bg{position:fixed !important;inset:calc(-2 * var(--umo-wblur,0px)) !important;width:calc(100vw + 4 * var(--umo-wblur,0px)) !important;height:calc(100vh + 4 * var(--umo-wblur,0px)) !important;object-fit:cover !important;pointer-events:none !important;z-index:-1 !important;filter:${cfg.blur ? 'blur(var(--umo-wblur))' : 'none'} !important}`;
  if (mat === 'none') return bgCss;
  // Общее стекло: только «хром» страницы — шапки, навигация, сайдбары.
  // role=dialog/alert убраны: на ChatGPT и других SPA это контентные окна,
  // стекло на них рисовало тёмные плиты поверх ввода и модалок.
  // ВАЖНО: без backdrop-filter! Он делает элемент содержащим блоком для
  // position:fixed/sticky внутри — на Pinterest/ChatGPT из-за этого шапки
  // «отклеивались» и уезжали при скролле. Блюр оставлен только в
  // mode-специфичных правилах ниже, на самих фиксированных панелях.
  const sel = `html[data-umo-bg] :is(header,nav,aside,[role="banner"],[role="navigation"]),
html[data-umo-bg] :is(div[class*="header"],div[class*="Header"],div[class*="navbar"],div[class*="Nav"],div[class*="topbar"],div[class*="Topbar"],div[class*="toolbar"]),
html[data-umo-bg] body>header,
html[data-umo-bg="youtube"] :is(#masthead-container,ytd-comment-thread-renderer,#description,ytd-rich-grid-media),
html[data-umo-bg="github"] :is(.AppHeader,.Box,.flash,[class*="PageHeader"]),
html[data-umo-bg="soundcloud"] :is(.header,.header__inner)`;
  const looks = {
    glass: `background:color-mix(in srgb,${tint} ${shade}%,transparent) !important;border-radius:${radius}px !important;color:#f8f7ff !important`,
    solid: `background:color-mix(in srgb,${tint} ${Math.max(shade, 55)}%,#0b0b12) !important;border-radius:${radius}px !important;color:#f8f7ff !important`,
  }[mat] || '';
  // Контур: рамка и скругление — только у ВЕРХНИХ панелей (шапка, фиксированные
  // бары). Если вешать на общий список селекторов, рамки появляются у каждого
  // вложенного элемента (на SoundCloud это давало коробочки вокруг каждой
  // кнопки). Вложенность получает лишь лёгкий тинт без рамок.
  const chromeCss = mat === 'outline'
    ? `${sel}{background:color-mix(in srgb,${tint} 10%,transparent) !important;color:#f8f7ff !important}
html[data-umo-bg] :is(header,[role="banner"],aside),
html[data-umo-bg] body>:is(header,nav,aside),
html[data-umo-bg="youtube"] #masthead-container,
html[data-umo-bg="github"] .AppHeader,
html[data-umo-bg="soundcloud"] .header{
  background:color-mix(in srgb,${tint} 15%,transparent) !important;
  border:1px solid color-mix(in srgb,#f8f7ff 16%,transparent) !important;
  border-radius:${radius}px !important;color:#f8f7ff !important
}`
    : `${sel}{${looks}}`;
  // Прозрачными делаем только главные контейнеры страницы: main/role=main и
  // известные root-обёртки приложений. «Все дети body» не трогаем — на
  // Pinterest эта прозрачность добегала до карточек, а у них своего фона нет
  // (фон держала сама страница) и обои просвечивали сквозь весь контент.
  const glassCss = `
${chromeCss}
html[data-umo-bg] :is(main,[role="main"]),
html[data-umo-bg] body>div:is(#root,#app,#__next,#q-app),
html[data-umo-bg="youtube"] :is(ytd-app,#content,ytd-page-manager,ytd-browse,ytd-watch-flexy,#background,ytd-guide-renderer,ytd-mini-guide-renderer),
html[data-umo-bg="github"] :is(.application-main,.Layout-main,main,.AppHeader-localBar,.AppHeader-globalBar){
  background:transparent !important;
}
/* Pinterest: обои должны быть видны в промежутках между карточками, поэтому
   контент — только лёгкая вуаль (без плотной плиты и блюра), а шапка/чипы —
   стекло. Тень страхует текст поверх обоев */
html[data-umo-bg="pinterest"] :is([role="main"],#__PWS_ROOT__>div){
  background:color-mix(in srgb,${tint} 25%,transparent) !important;
  text-shadow:0 1px 2px rgba(8,6,14,0.45);
}
html[data-umo-bg="pinterest"] :is(header,[data-test-id="unauth-header"],[data-test-id="app-header"]){
  background:color-mix(in srgb,${tint} ${Math.max(shade, 55)}%,transparent) !important;
  backdrop-filter:${glassFilter} !important;
}
/* Шапка и лента фильтров-чипов: Pinterest красит их через семантические
   переменные (и вешает transition на background-color) — перекрашиваем
   направленно, белых полос поверх обоев быть не должно */
html[data-umo-bg="pinterest"] :is([data-test-id="header-background"],[data-test-id="scrollable-one-bar-root"],[data-test-id="nags-container"]){
  background:color-mix(in srgb,${tint} ${Math.max(shade, 62)}%,transparent) !important;
  backdrop-filter:${glassFilter} !important;
}
/* ChatGPT: прозрачные page-контейнеры; стекло — только шапка.
   Тёмные плиты, которые рисовал generic-стеклом по role=dialog,
   больше не появляются */
html[data-umo-bg="chatgpt"] :is(main,[role="main"]),
html[data-umo-bg="chatgpt"] body>div{background:transparent !important}
html[data-umo-bg="chatgpt"] :is(header,[role="banner"]){
  background:color-mix(in srgb,${tint} ${Math.max(shade, 55)}%,transparent) !important;
  backdrop-filter:${glassFilter} !important;
}
html[data-umo-bg="chatgpt"] :is([class*="ComposerLayoutRoot"],#composer-background,form[class*="composer" i]){
  background:color-mix(in srgb,${tint} ${Math.max(shade, 65)}%,transparent) !important;
}
/* Тёмные «токен»-панели ChatGPT (сайдбар, поверхности) — в тон стеклу,
   без backdrop-filter (иначе возможны тёмные артефакты композера) */
html[data-umo-bg="chatgpt"] [class*="bg-token-sidebar-surface"],
html[data-umo-bg="chatgpt"] [class*="bg-token-main-surface"]{
  background:color-mix(in srgb,${tint} ${Math.max(shade, 55)}%,transparent) !important;
}
html[data-umo-bg="youtube"] ytd-app{--yt-spec-text-primary:#f8f7ff !important;--yt-spec-text-secondary:var(--umo-txt2) !important}
html[data-umo-bg="github"] body{--fgColor-default:#f8f7ff !important;--color-fg-default:#f8f7ff !important;--fgColor-muted:var(--umo-txt2) !important;--color-fg-muted:var(--umo-txt2) !important;color:#f8f7ff !important}
/* Блюр стекла — только на самих фиксированных панелях (они не содержат
   fixed/sticky внутри, поэтому их позиционирование не ломается) */
html[data-umo-bg="youtube"] #masthead-container{backdrop-filter:${glassFilter} !important}
html[data-umo-bg="github"] .AppHeader{backdrop-filter:${glassFilter} !important}
html[data-umo-bg="soundcloud"] .header{backdrop-filter:${glassFilter} !important}
html[data-umo-bg][data-umo-playing] :is(#masthead-container,.header,.AppHeader,header,[role="banner"]){backdrop-filter:none !important}
/* Плейлисты/треки: SoundCloud рисует позади «героя» градиентную плиту
   (.backgroundGradient__buffer) — убираем, обои видны сквозь контент */
html[data-umo-bg="soundcloud"] .backgroundGradient__buffer{background:transparent !important}`;
  return bgCss + glassCss;
}

function siteBgConfig(enabled) {
  if (!enabled || !(SITE_BG_IMG || SITE_BG_CFG.bg)) return null;
  return {
    image: SITE_BG_CFG.bg ? '' : SITE_BG_IMG,
    anim: !SITE_BG_CFG.bg && SITE_BG_ANIM,
    speed: SITE_BG_CFG.gif_speed,
    paused: SITE_BG_CFG.gif_paused,
    dim: SITE_BG_CFG.dim,
    blur: SITE_BG_CFG.blur,
    fx: SITE_BG_CFG.fx,
    css: siteBgCss(SITE_BG_CFG),
  };
}

// Хост вкладки (без www) — для per-site правила
function siteBgHostOf(tab) {
  try {
    const url = String((tab && tab.url) || (tab && tab.webview && tab.webview.getURL && tab.webview.getURL()) || '');
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch { return ''; }
}
// Резолв per-site: явное правило > глобальный тумблер
function siteBgResolved(host) {
  const o = (SITE_BG_CFG.overrides || {})[host];
  return o === undefined ? !!SITE_BG_CFG.on : !!o;
}

// Внутренние страницы НВП делают свои обои — их не трогаем
function injectSiteBg(tab) {
  const view = tab?.webview;
  if (!view || tab.deferred || typeof API.applySiteBackground !== 'function') return;
  if (tab.id !== activeTabId) { tab.backgroundPending = true; return; }
  tab.backgroundPending = false;
  try {
    const url = new URL(view.getURL());
    if (!/^https?:$/.test(url.protocol)) return;
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    const config = siteBgConfig(siteBgResolved(host));
    if (!config && !tab.hasSiteBackground) return;
    tab.hasSiteBackground = !!config;
    API.applySiteBackground(view.getWebContentsId(), url.origin, config).catch(() => {});
  } catch { /* still attaching or already navigated */ }
}
function applySiteBgToAll() {
  for (const t of tabs) injectSiteBg(t);
}
async function setSiteBg(patch, apply) {
  Object.assign(SITE_BG_CFG, patch);
  SETTINGS.site_bg = JSON.parse(JSON.stringify(SITE_BG_CFG));
  await API.saveSettings(SETTINGS);
  if (apply !== false) applySiteBgToAll();
}
// Правило для одного сайта: on=true/false, on=null → убрать правило
async function setSiteBgOverride(host, on) {
  const ov = { ...(SITE_BG_CFG.overrides || {}) };
  if (!host) return;
  if (on === null) delete ov[host]; else ov[host] = !!on;
  await setSiteBg({ overrides: ov });
}

async function setWallpaperBlur(enabled) {
  SETTINGS.blur_wallpaper = !!enabled;
  await API.saveSettings(SETTINGS);
  const js = `
    (() => {
      try {
        if (typeof window.__umoApplyBlur === 'function') {
          window.__umoApplyBlur(${!!enabled});
        } else if (typeof applyBlur === 'function') {
          applyBlur(${!!enabled});
        }
      } catch (e) {}
    })();
  `;
  updateAllNewTabs(js);
}

async function toggleVerticalTabs() {
  const current = SETTINGS.tab_position || 'top';
  const next = current === 'top' ? 'left' : 'top';
  SETTINGS.tab_position = next;
  await API.saveSettings(SETTINGS);
  applyTabPosition(next);
}
function applyTabPosition(pos) {
  if (pos === 'left') document.body.classList.add('tabs-vertical');
  else document.body.classList.remove('tabs-vertical');
  scheduleTabLayout();
}
function checkThemeSchedule() {
  if (SETTINGS.theme_schedule !== 'auto') return;
  const h = new Date().getHours();
  const isDark = h >= 19 || h < 7;
  const target = isDark ? 'dark' : 'light';
  if (normalizeTheme(SETTINGS.theme) !== target) applyTheme(target);
}
setInterval(checkThemeSchedule, 60000);

// ============================================================
//  РАЗРЕШЕНИЯ
// ============================================================
const PERM_ICONS = {
  mic: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/></svg>',
  cam: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="13" height="12" rx="2.5"/><path d="m15 10 5-3v10l-5-3"/></svg>',
  location: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.6"/></svg>',
  bell: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/></svg>',
  clipboard: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2" width="8" height="4" rx="1.5"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>',
  screen: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  speaker: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h3l5-4v14l-5-4H4z"/><path d="M16 8.5a5 5 0 0 1 0 7"/><path d="M18.7 5.8a8.5 8.5 0 0 1 0 12.4"/></svg>',
  database: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5.5" rx="7" ry="2.8"/><path d="M5 5.5v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6"/><path d="M5 11.5v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6"/></svg>',
  generic: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5.8c0 4.6-3 7.6-7 9.2-4-1.6-7-4.6-7-9.2V6l7-3z"/><path d="M12 9v4"/><circle cx="12" cy="16.5" r=".6" fill="currentColor"/></svg>',
};

const PERM_UI = {
  media: { icon: 'cam', title: 'Доступ к камере и микрофону', action: 'использовать камеру и микрофон вашего устройства' },
  'media-audio': { icon: 'mic', title: 'Доступ к микрофону', action: 'использовать микрофон вашего устройства' },
  'media-video': { icon: 'cam', title: 'Доступ к камере', action: 'использовать камеру вашего устройства' },
  geolocation: { icon: 'location', title: 'Доступ к геолокации', action: 'определить ваше местоположение' },
  notifications: { icon: 'bell', title: 'Уведомления', action: 'показывать уведомления' },
  clipboard: { icon: 'clipboard', title: 'Доступ к буферу обмена', action: 'использовать буфер обмена' },
  'clipboard-read': { icon: 'clipboard', title: 'Доступ к буферу обмена', action: 'читать данные из буфера обмена' },
  'clipboard-sanitized-write': { icon: 'clipboard', title: 'Доступ к буферу обмена', action: 'записывать данные в буфер обмена' },
  midi: { icon: 'generic', title: 'Доступ к MIDI-устройствам', action: 'использовать MIDI-устройства' },
  midiSysex: { icon: 'generic', title: 'Доступ к MIDI-устройствам', action: 'использовать MIDI-устройства' },
  pointerLock: { icon: 'generic', title: 'Захват курсора', action: 'захватить курсор мыши' },
  fullscreen: { icon: 'generic', title: 'Полноэкранный режим', action: 'перейти в полноэкранный режим' },
  openExternal: { icon: 'generic', title: 'Открытие приложения', action: 'открыть внешнее приложение' },
  'idle-detection': { icon: 'generic', title: 'Отслеживание активности', action: 'отслеживать активность устройства' },
  'display-capture': { icon: 'screen', title: 'Доступ к экрану', action: 'демонстрировать ваш экран' },
  'speaker-selection': { icon: 'speaker', title: 'Доступ к аудиовыходу', action: 'выбирать устройства вывода звука' },
  speakers: { icon: 'speaker', title: 'Доступ к аудиовыходу', action: 'выбирать устройства вывода звука' },
  'storage-access': { icon: 'database', title: 'Доступ к данным сайта', action: 'использовать данные другого сайта' },
  'top-level-storage-access': { icon: 'database', title: 'Доступ к данным сайта', action: 'использовать данные другого сайта' },
  'persistent-storage': { icon: 'database', title: 'Постоянное хранилище', action: 'хранить данные на этом устройстве' },
  'background-sync': { icon: 'generic', title: 'Фоновая синхронизация', action: 'синхронизировать данные в фоне' },
  sensors: { icon: 'generic', title: 'Доступ к датчикам', action: 'использовать датчики устройства' },
  'screen-wake-lock': { icon: 'screen', title: 'Не выключать экран', action: 'не давать экрану выключаться' },
  'window-management': { icon: 'screen', title: 'Управление окнами', action: 'управлять окнами на экране' },
  'payment-handler': { icon: 'generic', title: 'Платёжные данные', action: 'использовать платёжные данные' },
};

function positionPermCard() {
  const card = permOverlay.querySelector('.perm-modal');
  const toolbar = document.querySelector('.toolbar');
  if (!card) return;
  const top = toolbar ? Math.round(toolbar.getBoundingClientRect().bottom + 8) : 92;
  card.style.top = top + 'px';
}

// Esc нажат внутри страницы (фокус в webview) — main присылает это событие
API.onPermissionDismiss((payload) => {
  if (!payload || !activePermClose || payload.requestId !== activePermRequestId) return;
  activePermClose(false, true);
});

API.onPermissionAsk((payload) => {
  const { requestId, origin, host, permission, display, label } = payload;
  const key = display || permission || '';
  const ui = PERM_UI[key] || {
    icon: 'generic',
    title: 'Запрос разрешения',
    action: `использовать ${label || 'это устройство'}`,
  };
  permIcon.innerHTML = PERM_ICONS[ui.icon] || PERM_ICONS.generic;
  permTitle.textContent = ui.title;
  permBody.innerHTML = `Сайт <span class="perm-origin">${escapeHtml(origin || host || '')}</span> запрашивает разрешение ${escapeHtml(ui.action)}`;
  positionPermCard();
  permOverlay.classList.add('open');

  // dismiss=true — пользователь просто закрыл карточку: выбор не запоминаем
  const close = (allowed, dismiss) => {
    permOverlay.classList.remove('open');
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', positionPermCard);
    API.answerPermission(requestId, allowed, dismiss);
    permAllow.onclick = null;
    permDeny.onclick = null;
    permClose.onclick = null;
    permOverlay.onclick = null;
    activePermClose = null;
    activePermRequestId = null;
  };
  activePermRequestId = requestId;
  activePermClose = close;

  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(false, true); }
  };

  permAllow.onclick = () => close(true);
  permDeny.onclick = () => close(false);
  permClose.onclick = () => close(false, true);
  permOverlay.onclick = (e) => { if (e.target === permOverlay) close(false, true); };
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', positionPermCard);
  try { permOverlay.querySelector('.perm-modal').focus({ preventScroll: true }); } catch {}
});

// ============================================================
//  МИНИ-ПЕРЕВОДЧИК
// ============================================================
API.onMiniTranslate(async ({ text, x, y }) => {
  if (!text) return;
  mtSrc.textContent = text.slice(0, 120);
  mtOut.textContent = 'Перевод...';
  miniTranslate.classList.add('open');
  const mw = 340, mh = 160;
  miniTranslate.style.left = Math.min(x, window.innerWidth - mw - 16) + 'px';
  miniTranslate.style.top = Math.min(y + 12, window.innerHeight - mh - 16) + 'px';
  try {
    const res = await API.translateText(text, SETTINGS.translate_lang || 'ru');
    if (res && res.ok) mtOut.textContent = res.text || '(пусто)';
    else mtOut.textContent = 'Не удалось перевести';
  } catch {
    mtOut.textContent = 'Ошибка перевода';
  }
});
mtClose.onclick = () => miniTranslate.classList.remove('open');

// ============================================================
//  ПОЛОСА ЗАКЛАДОК
// ============================================================
async function renderBookmarksBar() {
  if (!bookmarksBar) return;
  bookmarksBar.innerHTML = '';
  if (!BOOKMARKS.length) { bookmarksBar.classList.add('empty'); return; }
  bookmarksBar.classList.remove('empty');
  for (const bm of BOOKMARKS) {
    const el = document.createElement('div');
    el.className = 'bm-item';
    el.title = bm.url;
    const host = getHost(bm.url);
    const letter = (host[0] || '?').toUpperCase();
    let faviconUrl = null;
    try { faviconUrl = await API.faviconGet(bm.url); } catch { }
    if (faviconUrl) {
      el.innerHTML = `<img src="${escapeHtml(faviconUrl)}" alt=""><span>${escapeHtml(bm.title || host)}</span>`;
    } else {
      el.innerHTML = `<div class="bm-favicon-default">${escapeHtml(letter)}</div><span>${escapeHtml(bm.title || host)}</span>`;
    }
    el.onclick = (e) => {
      const t = currentTab();
      if (e.ctrlKey || e.metaKey) { if (bm.url) createTab(bm.url, { background: true }); return; }
      if (t) loadInTab(t, bm.url);
    };
    el.oncontextmenu = (e) => { e.preventDefault(); showBookmarkContext(bm, e.clientX, e.clientY); };
    bookmarksBar.appendChild(el);
  }
}

function showBookmarkContext(bm, x, y) {
  tabContext.innerHTML = '';
  const items = [
    { text: 'Открыть', action: () => { const t = currentTab(); if (t) loadInTab(t, bm.url); } },
    { text: 'Открыть в новой вкладке', action: () => createTab(bm.url) },
    { text: 'Открыть в фоновой вкладке', action: () => createTab(bm.url, { background: true }) },
    { text: 'Открыть в приватном окне', action: () => API.openPrivateWindow() },
    { text: 'Открыть как приложение (PWA)', action: () => openAsPwa(bm.url, bm.title) },
    { text: 'Создать ярлык на рабочем столе', action: () => createPwaShortcut(bm.url, bm.title) },
    { text: 'Копировать ссылку', action: () => navigator.clipboard.writeText(bm.url) },
    {
      text: 'Добавить в «Прочитать позже»', action: async () => {
        READ_LATER.push({ title: bm.title, url: bm.url, ts: Date.now() });
        await API.saveReadLater(READ_LATER);
        showToast({ kind: 'success', title: 'Добавлено в «Прочитать позже»', body: bm.title });
      }
    },
    { sep: true },
    {
      text: 'Удалить из закладок', action: async () => {
        BOOKMARKS = BOOKMARKS.filter((b) => b.url !== bm.url);
        await API.saveBookmarks(BOOKMARKS);
        renderBookmarksBar();
      }
    },
  ];
  items.forEach((it) => {
    if (it.sep) { const s = document.createElement('div'); s.className = 'tab-context-sep'; tabContext.appendChild(s); }
    else {
      const el = document.createElement('div');
      el.className = 'tab-context-item';
      if (it.svg) el.innerHTML = '<span style="width:16px;flex-shrink:0;display:inline-flex;">' + it.svg + '</span><span>' + escapeHtml(String(it.text)) + '</span>';
      else el.textContent = it.text;
      el.onclick = () => { tabContext.classList.remove('open'); it.action(); };
      tabContext.appendChild(el);
    }
  });
  tabContext.style.left = Math.min(x, window.innerWidth - 280) + 'px';
  tabContext.style.top = Math.min(y, window.innerHeight - 380) + 'px';
  tabContext.classList.add('open');
}

// ============================================================
//  URL-BAR
// ============================================================
let urlSuggestItems = [];
let urlSuggestIndex = -1;
let suggestRequestToken = 0;

function parseUrlPrefix(query) {
  const q = query.trim();
  if (!q) return { prefix: null, text: '' };
  const lower = q.toLowerCase();
  if (lower.startsWith('h:') || lower.startsWith('history:')) return { prefix: 'h', text: q.replace(/^[^:]+:\s*/, '') };
  if (lower.startsWith('b:') || lower.startsWith('bookmarks:')) return { prefix: 'b', text: q.replace(/^[^:]+:\s*/, '') };
  if (lower.startsWith('*:') || lower.startsWith('tabs:')) return { prefix: '*', text: q.replace(/^[^:]+:\s*/, '') };
  if (q.startsWith('>')) return { prefix: '>', text: q.slice(1) };
  return { prefix: null, text: q };
}

function runQuickCommand(cmd) {
  const c = cmd.trim().toLowerCase();
  const map = {
    'настройки': showSettings, 'settings': showSettings,
    'история': showHistory, 'history': showHistory,
    'закладки': showBookmarks, 'bookmarks': showBookmarks,
    'загрузки': showDownloads, 'downloads': showDownloads,
    'страница загрузок': showDownloadsPage, 'downloads page': showDownloadsPage,
    'разрешения сайтов': showSitePermissionsCenter,
    'расширения': showExtensions, 'extensions': showExtensions,
    'заметки': showNotes, 'notes': showNotes,
    'задачи': showTasks, 'tasks': showTasks,
    'палитра': openPalette, 'palette': openPalette,
    'cookies': showCookiesManager, 'куки': showCookiesManager,
    'тема тёмная': () => setTheme('dark'),
    'тема светлая': () => setTheme('light'),
    'тема glass': () => setTheme('glass'),
    'тема карбон': () => setTheme('carbon'),
    'тема тьма': () => setTheme('tma'),
    'тема неон': () => setTheme('neon'),
    'приват': openPrivateWindow, 'private': openPrivateWindow,
    'перевести': translateCurrentPage, 'перевести страницу': translateCurrentPage,
  };
  if (map[c]) { map[c](); return true; }
  return false;
}

function getSearchEngines() {
  const base = {
    Google: { url: 'https://www.google.com/search?q=' },
    Bing: { url: 'https://www.bing.com/search?q=' },
    DuckDuckGo: { url: 'https://duckduckgo.com/?q=' },
    Yandex: { url: 'https://yandex.ru/search/?text=' },
  };
  (SETTINGS.custom_engines || []).forEach((e) => {
    if (e.name && e.url) base[e.name] = { url: e.url };
  });
  return base;
}

function buildSuggestionsLocal(query) {
  const { prefix, text } = parseUrlPrefix(query);
  const I = MIC; const IPAL = I.palette;
  const q = (text || '').toLowerCase();
  const out = [];
  const seen = new Set();

  if (prefix === '>') {
    const commands = [
      { svg: I.gear, title: 'Настройки', sub: '>настройки', act: showSettings },
      { svg: I.clock, title: 'История', sub: '>история', act: showHistory },
      { svg: I.star, title: 'Закладки', sub: '>закладки', act: showBookmarks },
      { svg: I.download, title: 'Загрузки', sub: '>загрузки', act: showDownloads },
      { svg: I.download, title: 'Страница загрузок', sub: '>страница загрузок', act: showDownloadsPage },
      { svg: I.puzzle, title: 'Расширения', sub: '>расширения', act: showExtensions },
      { svg: I.cookie, title: 'Cookies и данные', sub: '>куки', act: showCookiesManager },
      { svg: I.note, title: 'Заметки', sub: '>заметки', act: showNotes },
      { svg: I.check, title: 'Задачи', sub: '>задачи', act: showTasks },
      { svg: IPAL, title: 'Тема тёмная', sub: '>тема тёмная', act: () => setTheme('dark') },
      { svg: IPAL, title: 'Тема светлая', sub: '>тема светлая', act: () => setTheme('light') },
      { svg: IPAL, title: 'Тема Carbon', sub: '>тема карбон', act: () => setTheme('carbon') },
      { svg: IPAL, title: 'Тема Тьма', sub: '>тема тьма', act: () => setTheme('tma') },
      { svg: IPAL, title: 'Тема Неон', sub: '>тема неон', act: () => setTheme('neon') },
      { svg: I.incognito, title: 'Приватное окно', sub: '>приват', act: openPrivateWindow },
      { svg: I.key, title: 'Войти в Google', sub: '>войти google', act: () => createTab('https://accounts.google.com/') },
      { svg: I.key, title: 'Войти в Яндекс', sub: '>войти яндекс', act: () => createTab('https://passport.yandex.ru/') },
      { svg: I.maximize, title: 'Картинка-в-картинке', sub: '>pip', act: () => togglePip() },
    ];
    commands.forEach((c) => {
      if (!q || c.title.toLowerCase().includes(q)) out.push({ svg: c.svg, title: c.title, url: c.sub, action: c.act });
    });
    return out;
  }

  if (prefix === '*') {
    tabs.forEach((t) => {
      const hay = (t.title + ' ' + t.url).toLowerCase();
      if (!q || hay.includes(q)) if (!seen.has(t.url)) { seen.add(t.url); out.push({ svg: I.file, title: t.title, url: t.url, tabId: t.id }); }
    });
    return out.slice(0, 10);
  }
  if (prefix === 'b') {
    for (const b of BOOKMARKS) {
      const hay = (b.title + ' ' + b.url).toLowerCase();
      if (!q || hay.includes(q)) if (!seen.has(b.url)) { seen.add(b.url); out.push({ svg: I.star, title: b.title, url: b.url }); }
    }
    return out.slice(0, 10);
  }
  if (prefix === 'h') {
    for (let i = HISTORY.length - 1; i >= 0 && out.length < 10; i--) {
      const h = HISTORY[i];
      const hay = (h.title + ' ' + h.url).toLowerCase();
      if (!q || hay.includes(q)) if (!seen.has(h.url)) { seen.add(h.url); out.push({ svg: I.clock, title: h.title, url: h.url }); }
    }
    return out.slice(0, 10);
  }

  if (q && /^[\d\s+\-*/().,%]+$/.test(q)) {
    const val = tryCalc(q);
    if (val !== null) out.push({ svg: I.calc, title: String(val), url: 'calc:' + val, isCalc: true });
  }
  if (q) {
    for (const t of tabs) {
      const hay = (t.title + ' ' + t.url).toLowerCase();
      if (hay.includes(q) && !seen.has(t.url)) { seen.add(t.url); out.push({ svg: I.file, title: t.title, url: t.url, tabId: t.id }); if (out.length >= 2) break; }
    }
  }
  if (q) {
    for (const b of BOOKMARKS) {
      const hay = (b.title + ' ' + b.url).toLowerCase();
      if (hay.includes(q) && !seen.has(b.url)) { seen.add(b.url); out.push({ svg: I.star, title: b.title, url: b.url }); }
      if (out.length >= 4) break;
    }
  }
  for (let i = HISTORY.length - 1; i >= 0 && out.length < 6; i--) {
    const h = HISTORY[i];
    const hay = (h.title + ' ' + h.url).toLowerCase();
    if ((!q || hay.includes(q)) && !seen.has(h.url)) { seen.add(h.url); out.push({ svg: I.clock, title: h.title, url: h.url }); }
  }
  return out;
}

async function renderSuggest(query) {
  const local = buildSuggestionsLocal(query);
  const { prefix, text } = parseUrlPrefix(query);
  const engines = getSearchEngines();
  const eng = SETTINGS.search_engine || 'Google';

  urlSuggestItems = local.slice();
  if (!prefix && text) {
    urlSuggestItems.push({
      svg: MIC.search, kind: 'search',
      title: `Искать «${text}»`,
      url: (engines[eng] ? engines[eng].url : engines.Google.url) + encodeURIComponent(text),
    });
  }
  urlSuggestIndex = -1;
  urlSuggest.innerHTML = '';
  if (!urlSuggestItems.length && !text) { urlSuggest.classList.remove('open'); return; }

  const render = () => {
    urlSuggest.innerHTML = '';
    urlSuggestItems.forEach((s, i) => {
      const el = document.createElement('div');
      el.className = 'url-suggest-item' + (i === urlSuggestIndex ? ' active' : '');
      el.dataset.index = i;
      if (s.isCalc) {
        el.innerHTML = `<span class="sug-icon">${s.svg || escapeHtml(s.icon)}</span>
          <span class="sug-calc">${escapeHtml(s.title)}</span>
          <span class="sug-url">${escapeHtml(query)}</span>`;
      } else {
        el.innerHTML = `
          <span class="sug-icon">${s.svg || escapeHtml(s.icon)}</span>
          <span class="sug-title">${escapeHtml(s.title || s.url)}</span>
          <span class="sug-url">${escapeHtml(s.url)}</span>
        `;
      }
      el.onmousedown = (e) => { e.preventDefault(); applySuggestion(i); };
      urlSuggest.appendChild(el);
    });
  };
  render();
  // позиция fixed-дропдауна под адресной строкой
  try {
    const wrapEl = urlBar.closest('.url-wrap');
    if (wrapEl) {
      const wr = wrapEl.getBoundingClientRect();
      urlSuggest.style.left = wr.left + 'px';
      urlSuggest.style.top = (wr.bottom + 6) + 'px';
      urlSuggest.style.width = wr.width + 'px';
    }
  } catch { }
  urlSuggest.classList.add('open');

  if (SETTINGS.show_suggest !== false && text && !prefix) {
    const token = ++suggestRequestToken;
    try {
      const list = await API.suggest(eng, text);
      if (token !== suggestRequestToken) return;
      if (Array.isArray(list) && list.length) {
        const searchItem = urlSuggestItems.find((x) => x.kind === 'search');
        const insertAt = searchItem ? urlSuggestItems.indexOf(searchItem) : urlSuggestItems.length;
        const newOnes = list.slice(0, 6).map((s) => ({
          svg: MIC.search, kind: 'search', title: s, url: (engines[eng] ? engines[eng].url : engines.Google.url) + encodeURIComponent(s),
        }));
        urlSuggestItems.splice(insertAt, 0, ...newOnes);
        render();
      }
    } catch { }
  }
}

function applySuggestion(i) {
  const s = urlSuggestItems[i];
  if (!s) return;
  if (s.action) { urlSuggest.classList.remove('open'); try { s.action(); } catch { } return; }
  if (s.isCalc) { urlBar.value = s.title; urlSuggest.classList.remove('open'); return; }
  if (s.tabId) activateTab(s.tabId);
  else { const t = currentTab(); if (t) loadInTab(t, s.url); }
  urlSuggest.classList.remove('open');
  urlBar.blur();
}
function moveSuggest(delta) {
  if (!urlSuggestItems.length) return;
  urlSuggestIndex = (urlSuggestIndex + delta + urlSuggestItems.length) % urlSuggestItems.length;
  urlSuggest.querySelectorAll('.url-suggest-item').forEach((el, i) => el.classList.toggle('active', i === urlSuggestIndex));
}

// ============================================================
//  FIND BAR
// ============================================================
let findRequestId = 0;
function openFindBar() { findbar.classList.add('open'); findInput.focus(); findInput.select(); }
function closeFindBar() {
  findbar.classList.remove('open');
  const t = currentTab();
  if (t && t.webview.stopFindInPage) t.webview.stopFindInPage('clearSelection');
}
function runFind(forward = true) {
  const t = currentTab();
  if (!t) return;
  const q = findInput.value;
  if (!q) { findCounter.textContent = '0/0'; return; }
  findRequestId++;
  try { t.webview.findInPage(q, { forward, findNext: findRequestId > 1 }); }
  catch { try { t.webview.findInPage(q, { forward }); } catch { } }
}
findInput.addEventListener('input', () => { findRequestId = 0; runFind(true); });
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); runFind(!e.shiftKey); }
  if (e.key === 'Escape') { e.preventDefault(); closeFindBar(); }
});
document.getElementById('find-next').onclick = () => runFind(true);
document.getElementById('find-prev').onclick = () => runFind(false);
document.getElementById('find-close').onclick = () => closeFindBar();

// ============================================================
//  INIT
// ============================================================
// Один сбой IPC не должен прервать остальную инициализацию (иначе окно «живое», но не работает)
async function safeLoad(fn, fallback) {
  try {
    const v = await fn();
    return (v === undefined || v === null) ? fallback : v;
  } catch (e) {
    console.warn('[umo] init load failed:', e && e.message);
    return fallback;
  }
}
function asArray(v) { return Array.isArray(v) ? v : []; }

// Сохраняем снимок прошлой сессии, пока пользователь выбирает восстановление.
let pendingCrashSession = null;
function maybeShowCrashRestore() {
  const count = pendingCrashSession?.tabs.filter((tab) => tab && typeof tab === 'object').length;
  if (!count) return;
  const showWhenReady = () => {
    const wizard = document.getElementById('wz-overlay');
    if ((wizard && wizard.offsetParent !== null) || modalOverlay.classList.contains('open')) {
      setTimeout(showWhenReady, 700);
      return;
    }
    showModal('Восстановление после сбоя', `
      <p>Прошлый запуск завершился неожиданно. Сохранено вкладок: ${count}.</p>
      <button class="modal-btn resume-primary" id="crash-restore-yes">Восстановить прошлую сессию</button>
      <button class="modal-btn" id="crash-restore-new">Продолжить с новой вкладки</button>
    `);
    const finish = async (restore) => {
      const session = pendingCrashSession;
      if (!session) return;
      dismissCrashRestore = null;
      hideModal();
      const existing = tabs.map((tab) => tab.id);
      if (restore) {
        await restoreSession(session, true);
        if (tabs.length > existing.length) existing.forEach(closeTab);
      }
      pendingCrashSession = null;
      await API.crashRestoreDismiss().catch(() => {});
      await saveSession();
    };
    document.getElementById('crash-restore-yes').onclick = () => finish(true);
    document.getElementById('crash-restore-new').onclick = () => finish(false);
    dismissCrashRestore = () => finish(false);
  };
  setTimeout(showWhenReady, 700);
}

async function init() {
  BOOKMARKS = asArray(await safeLoad(() => API.loadBookmarks(), []));
  HISTORY = IS_PRIVATE ? [] : asArray(await safeLoad(() => API.loadHistory(), []));
  DOWNLOAD_HISTORY = asArray(await safeLoad(() => API.loadDownloads(), []));
  SETTINGS = await safeLoad(() => API.loadSettings(), {});
  NEWTAB_URL = await safeLoad(() => API.getNewTabUrl(), '');
  DISCARD_URL = String(NEWTAB_URL || '').replace(/newtab\.html(?:[?#].*)?$/, 'discarded.html');
  EXTERNAL_SITES = asArray(await safeLoad(() => API.externalSitesList(), []));
  AUTOFILL = asArray(await safeLoad(() => API.loadAutofill(), []));
  NOTES = asArray(await safeLoad(() => API.loadNotes(), []));
  TASKS = asArray(await safeLoad(() => API.loadTasks(), []));
  SAVED_SESSIONS = asArray(await safeLoad(() => API.loadSavedSessions(), []));
  READ_LATER = asArray(await safeLoad(() => API.loadReadLater(), []));
  TAB_NOTES = await safeLoad(() => API.loadTabNotes(), {});
  CLOSED_TABS = IS_PRIVATE ? [] : asArray(await safeLoad(() => API.loadClosedTabs(), []));
  FORM_HISTORY = IS_PRIVATE ? {} : await safeLoad(() => API.loadFormHistory(), {});

  SETTINGS.theme = normalizeTheme(SETTINGS.theme);
  if (typeof SETTINGS.blur_wallpaper !== 'boolean') SETTINGS.blur_wallpaper = true;
  if (!SETTINGS.tab_position) SETTINGS.tab_position = 'top';
  if (typeof SETTINGS.liquid_glass !== 'boolean') SETTINGS.liquid_glass = true;
  if (!SETTINGS.startup_mode) SETTINGS.startup_mode = 'session';
  // Однократная миграция: раньше по умолчанию была новая вкладка — теперь
  // вкладки прошлой сессии восстанавливаются автоматически, без диалога
  if (SETTINGS.session_restore_migrated !== true) {
    SETTINGS.startup_mode = 'session';
    SETTINGS.session_restore_migrated = true;
    try { API.saveSettings(SETTINGS); } catch { }
  }
  // Шрифт по умолчанию — стандарт (Segoe UI); встроенные шрифты только опциональны
  if (typeof SETTINGS.font_file !== 'string' || !SETTINGS.font_file) SETTINGS.font_file = '';
  if (!SETTINGS.theme_schedule) SETTINGS.theme_schedule = 'off';
  if (!Array.isArray(SETTINGS.custom_engines)) SETTINGS.custom_engines = [];
  if (!SETTINGS.keybindings || typeof SETTINGS.keybindings !== 'object') SETTINGS.keybindings = {};
  if (typeof SETTINGS.history_cleanup_days !== 'number') SETTINGS.history_cleanup_days = 0;
  // Задний фон для сайтов: конфиг_SETTINGS, картинка приедет из main одним IPC
  if (!SETTINGS.site_bg || typeof SETTINGS.site_bg !== 'object') SETTINGS.site_bg = {};
  {
    const sb = SETTINGS.site_bg;
    const def = { on: false, dim: 35, blur: 0, material: 'outline', shade: 42, gblur: 12, radius: 26, contrast: 85, match: true, bg: '', overrides: {}, fx: 'none', gif_speed: 1, gif_paused: false };
    for (const k of Object.keys(def)) if (sb[k] === undefined) sb[k] = def[k];
    // Миграция: раньше был тумблер glass — теперь материал
    if (typeof sb.glass === 'boolean') sb.material = sb.glass ? sb.material : 'none';
    delete sb.glass;
    if (typeof sb.overrides !== 'object' || sb.overrides === null || Array.isArray(sb.overrides)) sb.overrides = {};
    SITE_BG_CFG = {
      on: !!sb.on,
      dim: Math.max(0, Math.min(90, Number(sb.dim) || 0)),
      blur: Math.max(0, Math.min(30, Number(sb.blur) || 0)),
      material: ['glass', 'solid', 'outline', 'none'].includes(sb.material) ? sb.material : 'outline',
      fx: ['none', 'snow', 'autumn', 'stars'].includes(sb.fx) ? sb.fx : 'none',
      shade: Math.max(0, Math.min(95, Number(sb.shade) || 0)),
      gblur: Math.max(0, Math.min(16, Number(sb.gblur) || 0)),
      radius: Math.max(0, Math.min(44, Number(sb.radius) || 0)),
      contrast: Math.max(40, Math.min(100, Number(sb.contrast) || 85)),
      match: sb.match !== false,
      gif_speed: Math.min(8, Math.max(0.1, Number(sb.gif_speed) || 1)),
      gif_paused: sb.gif_paused === true,
      bg: /^#[a-f0-9]{6}$/i.test(sb.bg) ? sb.bg : '',
      overrides: sb.overrides,
    };
    SETTINGS.site_bg = JSON.parse(JSON.stringify(SITE_BG_CFG));
  }
  try {
    API.siteBgGet().then((r) => {
      // Синхронизируем имя файла: main мог самолечить ссылку на диске
      if (r && r.file && SETTINGS.site_bg_file !== r.file) {
        SETTINGS.site_bg_file = r.file;
        try { API.saveSettings(SETTINGS); } catch { }
      }
      // Сжатие + tint считаются один раз, дальше все страницы берут готовое
      siteBgAdopt((r && r.image) || '').then(() => applySiteBgToAll()).catch(() => { });
    }).catch(() => { });
  } catch { }
  normalizeProfiles();
  PROFILE_ID = SETTINGS.profile || 'default';
  if (typeof SETTINGS.spell_lang !== 'string') SETTINGS.spell_lang = 'ru';
  if (typeof SETTINGS.update_url !== 'string') SETTINGS.update_url = '';
  if (typeof SETTINGS.memory_saver !== 'boolean') SETTINGS.memory_saver = true;
  if (typeof SETTINGS.memory_saver_minutes !== 'number' || SETTINGS.memory_saver_minutes < 1) SETTINGS.memory_saver_minutes = 5;

  if (!window.umoUpdateTimer) {
    const pollUpdates = async () => {
      try {
        const res = await API.updateCheck();
        if (!res.ok || compareVersionsSimple(res.remoteVersion, res.current) <= 0 ||
            res.remoteVersion === window.umoNotifiedUpdate) return;
        window.umoNotifiedUpdate = res.remoteVersion;
        showToast({
          kind: 'info',
          title: 'Доступно обновление',
          body: 'Umo Browser ' + res.remoteVersion,
          timeout: 12000,
          action: () => showUpdateOffer(res),
        });
      } catch {}
    };
    void pollUpdates();
    window.umoUpdateTimer = setInterval(pollUpdates, 30 * 60 * 1000);
  }

  applyTheme(SETTINGS.theme);
  applyTabPosition(SETTINGS.tab_position);
  applyLiquidGlass(SETTINGS.liquid_glass);
  document.body.classList.toggle('bookmarks-hidden', SETTINGS.show_bookmarks_bar === false);
  applyAccent();
  applyUiFont();
  renderBookmarksBar();

  // PAC-прокси больше не используется: он перекрывал системный VPN и
  // ломал страницы (в том числе YouTube). Чистим остаток старой настройки.
  try {
    if (SETTINGS.bypass_proxy_url) { delete SETTINGS.bypass_proxy_url; await API.saveSettings(SETTINGS); }
  } catch { }

  if (SETTINGS.history_cleanup_days > 0) {
    const res = await API.historyCleanup(SETTINGS.history_cleanup_days);
    if (res && res.removed) {
      HISTORY = await API.loadHistory();
      showToast({ kind: 'info', title: 'История очищена', body: `Удалено ${res.removed} записей` });
    }
  }

  // Встроенный VPN — если включён в прошлый раз, поднимаем молча
  if (SETTINGS.vpn_enabled) {
    showToast({ kind: 'info', title: 'Запускаем встроенный VPN…', body: 'Весь трафик браузера пойдёт через VPN-сервер' });
    try {
      const r = await API.bypassVpnToggle({ on: true });
      if (r && r.ok) showToast({ kind: 'success', title: 'VPN включён', body: r.name || '' });
      else showToast({ kind: 'error', title: 'VPN не поднялся', body: (r && r.error) || 'Ошибка' });
    } catch { }
  } else if (SETTINGS.vpn_dont_ask !== true) {
    // VPN был выключен — предлагаем включить (один раз, пока не откажешься навсегда)
    let vpnOfferShown = false;
    const askIfServers = async () => {
      if (vpnOfferShown) return;
      try {
        const st = await API.bypassVpnStatus();
        if (st.servers && st.servers.length) { vpnOfferShown = true; showVpnOffer(); }
      } catch { }
    };
    askIfServers();
    setTimeout(askIfServers, 5000); // дефолтная подписка могла догрузиться
  }

  document.getElementById('btn-min').onclick = () => {
    document.body.classList.add('win-min-anim');
    setTimeout(() => API.minimize(), 140);
  };
  document.getElementById('btn-max').onclick = () => API.maximize();
  // Двойной клик по пустому месту полосы вкладок — развернуть/свернуть (как в Chrome)
  const dragZone = document.querySelector('.titlebar-drag');
  if (dragZone) dragZone.addEventListener('dblclick', () => API.maximize());
  tabbar.addEventListener('dblclick', (e) => {
    if (!e.target.closest('.tab, .newtab-btn, .tab-group-chip')) { e.preventDefault(); API.maximize(); }
  });
  document.getElementById('btn-close').onclick = () => {
    document.body.classList.add('win-close-anim');
    setTimeout(() => API.close(), 140);
  };
  let _winMaxPrev = null;
  API.onMaximized((isMax) => {
    document.getElementById('btn-max').innerHTML = isMax ? MIC.restore : MIC.maximizeWin;
    if (_winMaxPrev !== null && _winMaxPrev !== isMax) {
      const cls = isMax ? 'win-zoom-in' : 'win-zoom-rest';
      document.body.classList.remove('win-zoom-in', 'win-zoom-rest');
      void document.body.offsetWidth; // reflow — перезапуск анимации
      document.body.classList.add(cls);
      setTimeout(() => document.body.classList.remove(cls), 280);
    }
    _winMaxPrev = isMax;
  });

  API.onWindowOpening(() => {
    // Восстановление из свёрнутого: снять «затухание» сворачивания/закрытия
    document.body.classList.remove('win-min-anim', 'win-close-anim');
    document.body.classList.add('window-opening');
    setTimeout(() => document.body.classList.remove('window-opening'), 400);
  });

  API.onWindowAnimating((active) => {
    document.body.classList.toggle('window-animating', !!active);
    const js = `
      try {
        document.body.classList.toggle('window-animating', ${!!active});
      } catch (e) {}
    `;
    updateAllNewTabs(js);
  });

  document.getElementById('btn-menu').onclick = (e) => {
    e.stopPropagation();
    if (menuPopup.classList.contains('open')) menuPopup.classList.remove('open');
    else openMenu(e.currentTarget);
  };

  const btnBack = document.getElementById('btn-back');
  btnBack.onclick = () => { const t = currentTab(); if (t && t.webview.canGoBack()) t.webview.goBack(); };
  btnBack.oncontextmenu = (e) => { e.preventDefault(); showHistoryPopup('back', btnBack); };
  let longPressTimer = null;
  btnBack.addEventListener('mousedown', () => { longPressTimer = setTimeout(() => showHistoryPopup('back', btnBack), 400); });
  btnBack.addEventListener('mouseup', () => clearTimeout(longPressTimer));
  btnBack.addEventListener('mouseleave', () => clearTimeout(longPressTimer));

  const btnForward = document.getElementById('btn-forward');
  btnForward.onclick = () => { const t = currentTab(); if (t && t.webview.canGoForward()) t.webview.goForward(); };
  btnForward.oncontextmenu = (e) => { e.preventDefault(); showHistoryPopup('forward', btnForward); };
  btnForward.addEventListener('mousedown', () => { longPressTimer = setTimeout(() => showHistoryPopup('forward', btnForward), 400); });
  btnForward.addEventListener('mouseup', () => clearTimeout(longPressTimer));
  btnForward.addEventListener('mouseleave', () => clearTimeout(longPressTimer));

  btnReload.onclick = () => {
    const t = currentTab();
    if (!t) return;
    if (t.passwordPage) { t.passwordReady = renderPasswordPage(t); return; }
    if (t.downloadsPage) { t.downloadsReady = t.refreshDownloads?.(); return; }
    if (t.loading) t.webview.stop();
    else t.webview.reload();
  };
  let reloadTimer = null;
  btnReload.addEventListener('mousedown', () => { reloadTimer = setTimeout(() => { const t = currentTab(); if (t?.downloadsPage) t.refreshDownloads?.(); else if (t && !t.passwordPage) t.webview.reloadIgnoringCache(); }, 500); });
  btnReload.addEventListener('mouseup', () => clearTimeout(reloadTimer));
  btnReload.addEventListener('mouseleave', () => clearTimeout(reloadTimer));

  document.getElementById('btn-home').onclick = () => {
    const t = currentTab();
    if (!t) return;
    if (SETTINGS.homepage && /^https?:\/\//i.test(SETTINGS.homepage)) loadInTab(t, SETTINGS.homepage);
    else openNewTabPage(t);
  };
  document.getElementById('btn-tab-new').onclick = () => createTab(null);
  document.getElementById('btn-downloads').onclick = () => showDownloads();
  const profBtn = document.getElementById('btn-profile');
  if (profBtn) profBtn.onclick = () => openProfileBubble();
  if (btnExtensions) btnExtensions.onclick = (e) => { e.stopPropagation(); toggleExtensionsMenu(); };
  refreshExtBadge();
  if (API.onExtensionsChanged) {
    API.onExtensionsChanged(() => {
      refreshExtBadge();
      refreshToolbarExtIcons();
      if (extMenu) renderExtMenu();
    });
  }
  // Мастер первого запуска: показать один раз, если ещё не проходили (не в инкогнито)
  if (!IS_PRIVATE && SETTINGS.wizard_done !== true) {
    setTimeout(() => {
      try {
        if (SETTINGS.wizard_done !== true && !document.getElementById('wz-overlay')) showFirstRunWizard();
      } catch (err) { try { showFirstRunWizard(); } catch (e2) { } }
    }, 600);
  }
  setupUrlStar();
  const btnTabNew = document.getElementById('btn-tab-new');
  if (btnTabNew) btnTabNew.onclick = () => { UMO_SOUNDS.tabOpen(); createTab(null); };
  document.getElementById('btn-passwords').onclick = () => showPasswordManager();
  document.getElementById('btn-readlater').onclick = () => showReadLater();
  const extBtn = document.getElementById('btn-external');
  if (extBtn) extBtn.onclick = () => openExternal();

  // Плашка автоперевода страниц (справа сверху)
  const tlBanner = document.createElement('div');
  tlBanner.id = 'translate-banner';
  tlBanner.innerHTML = '<span class="tl-text">Страница на английском — <b>Перевести</b></span><button id="tl-yes">Перевести</button><button id="tl-no">Показать оригинал</button>';
  document.body.appendChild(tlBanner);
  const translateBtn = document.getElementById('btn-translate');
  if (translateBtn) translateBtn.onclick = () => translateCurrentPage();
  // Приватное окно: бейдж «Инкогнито» в тайтлбаре
  if (IS_PRIVATE) {
    document.body.classList.add('private-mode');
    try {
      const dz = document.querySelector('.titlebar-drag');
      if (dz) {
        const badge = document.createElement('div');
        badge.className = 'private-badge';
        badge.innerHTML = MIC.incognito + '<span>Инкогнито</span>';
        badge.title = 'История сайтов и поисковые запросы не сохраняются. Нажмите, чтобы узнать подробнее.';
        badge.setAttribute('role', 'button');
        badge.setAttribute('tabindex', '0');
        badge.setAttribute('aria-label', 'Инкогнито. История не сохраняется. Подробнее');
        badge.addEventListener('click', showPrivateInfo);
        badge.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showPrivateInfo(); }
        });
        dz.appendChild(badge);
      }
    } catch { }
  }
  if (IS_PRIVATE) {
    const toolbar = document.querySelector('.toolbar');
    if (toolbar && !document.querySelector('.private-info-banner')) {
      const banner = document.createElement('div');
      banner.className = 'private-info-banner';
      banner.innerHTML = '<span class="private-info-icon">' + MIC.incognito + '</span><strong>Инкогнито</strong><span class="private-info-copy">История сайтов и поисковые запросы не сохраняются</span><button type="button">Подробнее</button>';
      banner.querySelector('button').addEventListener('click', showPrivateInfo);
      toolbar.insertAdjacentElement('afterend', banner);
    }
  }

  securityIcon.onclick = () => {
    if (document.getElementById('site-security-popup')) closeSiteSecurityPopup();
    else showSiteSecurityPopup();
  };

  urlBar.addEventListener('focus', () => urlBar.select());
  urlBar.addEventListener('input', () => renderSuggest(urlBar.value));
  urlBar.addEventListener('keydown', (e) => {
    if (urlSuggest.classList.contains('open')) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveSuggest(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); moveSuggest(-1); return; }
      if (e.key === 'Escape') { e.preventDefault(); urlSuggest.classList.remove('open'); return; }
      if (e.key === 'Enter' && urlSuggestIndex >= 0) { e.preventDefault(); applySuggestion(urlSuggestIndex); return; }
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const t = currentTab();
      if (!t) return;
      urlSuggest.classList.remove('open');
      handleUrlInput(t, urlBar.value);
    }
  });
  urlBar.addEventListener('blur', () => { setTimeout(() => urlSuggest.classList.remove('open'), 120); });
  urlBar.addEventListener('dragover', (e) => e.preventDefault());
  urlBar.addEventListener('drop', (e) => {
    e.preventDefault();
    const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (text) { const t = currentTab(); if (t) loadInTab(t, text.trim()); }
  });

  // Перетаскивание файла из проводника в страницу: только реальные файлы,
  // перетаскивание вкладок использует text/umo-tab-id и сюда не попадает.
  // Перетаскивание файла из проводника: слушаем document в phase capture,
  // потому что <webview> может swallow-ить drop внутри гостевой страницы.
  const isFileDrag = (e) => {
    const dt = e && e.dataTransfer;
    if (!dt) return false;
    if (dt.files && dt.files.length) return true;
    const types = dt.types ? Array.from(dt.types) : [];
    return types.includes('Files');
  };
  document.addEventListener('dragover', (e) => {
    if (!isFileDrag(e) || shotKind()) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    if (container) container.classList.add('file-drop-active');
  }, true);
  document.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget && container) container.classList.remove('file-drop-active');
  }, true);
  document.addEventListener('drop', async (e) => {
    if (!isFileDrag(e) || shotKind()) return;
    e.preventDefault();
    e.stopPropagation();
    if (container) container.classList.remove('file-drop-active');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file || !API || typeof API.openLocalFile !== 'function') return;
    let filePath = '';
    try {
      if (typeof API.getPathForFile === 'function') filePath = API.getPathForFile(file) || '';
    } catch { }
    filePath = filePath || file.path || '';
    if (!filePath) {
      showToast({ kind: 'error', title: 'Не удалось открыть файл', body: 'Путь файла недоступен' });
      return;
    }
    try {
      const ok = await API.openLocalFile(filePath);
      showToast({ kind: ok ? 'success' : 'error', title: ok ? 'Файл открыт в новой вкладке' : 'Не удалось открыть файл', body: ok ? '' : (file.name || '') });
    } catch { }
  }, true);

  API.onDownloadStarted((d) => {
    try {
      if (d && d.filename && d.path && !DOWNLOAD_HISTORY.some((x) => x.id === d.id)) {
        DOWNLOAD_HISTORY.push({ ...d, state: 'progressing', started: Date.now() });
      }
    } catch { }
    updateDownloadPanel(d);
  });
  API.onDownloadProgress((d) => updateDownloadPanel(d));
  API.onDownloadDone(async (d) => {
    updateDownloadPanel(d, true);
    if (d && d.state === 'completed') UMO_SOUNDS.done();
    try { DOWNLOAD_HISTORY = await API.loadDownloads(); } catch { }
    if (dlBubble) renderDlList();
  });
  API.onOpenInNewTab((payload) => {
    const { url, background } = typeof payload === 'string' ? { url: payload, background: false } : (payload || {});
    if (url && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('view-source:') || url.startsWith('file://'))) {
      createTab(url, { background: !!background });
    }
  });

  API.onExtensionTabCommand?.((command) => {
    if (!command || !['create', 'activate', 'close'].includes(command.type)) return;
    if (command.type === 'create') {
      const tab = createTab(String(command.url || 'about:blank'), {
        forceNew: true, background: command.background === true,
      });
      if (!tab) {
        API.extensionTabCreated?.(command.token, null);
        return;
      }
      let attempts = 0;
      const reportGuest = () => {
        try {
          API.extensionTabCreated?.(command.token, tab.webview.getWebContentsId());
        } catch {
          if (attempts++ < 80) setTimeout(reportGuest, 50);
          else API.extensionTabCreated?.(command.token, null);
        }
      };
      reportGuest();
      return;
    }
    const tab = tabs.find((entry) => {
      try { return entry.webview.getWebContentsId() === command.id; } catch { return false; }
    });
    if (!tab) return;
    if (command.type === 'activate') activateTab(tab.id);
    if (command.type === 'close') closeTab(tab.id);
  });

  paletteInput.addEventListener('input', renderPalette);
  paletteInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); movePalette(1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); movePalette(-1); }
    if (e.key === 'Enter') { e.preventDefault(); applyPalette(); }
    if (e.key === 'Escape') { e.preventDefault(); paletteOverlay.classList.remove('open'); }
  });
  paletteOverlay.addEventListener('click', (e) => { if (e.target === paletteOverlay) paletteOverlay.classList.remove('open'); });

  document.getElementById('qr-close').onclick = () => qrOverlay.classList.remove('open');
  qrOverlay.addEventListener('click', (e) => { if (e.target === qrOverlay) qrOverlay.classList.remove('open'); });
  document.getElementById('qr-save').onclick = async () => {
    try {
      const dataUrl = qrCanvas.toDataURL('image/png');
      const t = currentTab();
      const name = t && t.title ? t.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) : 'qr';
      const file = await API.qrSave(dataUrl, name);
      if (file) updateDownloadPanel({ filename: file.split(/[\\/]/).pop(), path: file, received: 1, total: 1 }, true);
    } catch { }
  };

  document.getElementById('cookies-close').onclick = () => cookiesOverlay.classList.remove('open');
  document.getElementById('cookies-refresh').onclick = () => {
    if (cookiesActiveTab === 'data') loadSiteData(); else loadCookies();
  };
  document.getElementById('cookies-clear').onclick = async () => {
    if (cookiesActiveTab === 'data') {
      let ok = false;
      try { ok = await API.siteDataClearAll(); } catch { }
      loadSiteData();
      showToast({ kind: ok ? 'success' : 'error', title: ok ? 'Данные сайтов очищены' : 'Не удалось очистить данные' });
    } else {
      await API.cookiesClearAll();
      loadCookies();
      showToast({ kind: 'success', title: 'Cookies очищены' });
    }
  };
  const cookiesTabCookies = document.getElementById('cookies-tab-cookies');
  const cookiesTabData = document.getElementById('cookies-tab-data');
  if (cookiesTabCookies) cookiesTabCookies.onclick = () => setCookiesTab('cookies');
  if (cookiesTabData) cookiesTabData.onclick = () => setCookiesTab('data');
  const permsBtn = document.getElementById('cookies-perms');
  if (permsBtn) permsBtn.onclick = () => showSitePermissionsCenter();
  cookiesOverlay.addEventListener('click', (e) => { if (e.target === cookiesOverlay) cookiesOverlay.classList.remove('open'); });

  setupShortcuts();
  refreshPasswordsButton();

  // Сессия: вкладки сохраняются при закрытии и автоматически открываются при запуске
  let savedSession = null;
  try { savedSession = await API.loadSession(); } catch { }
  // Окно-отрыв: одна вкладка с перетащенным адресом, без восстановления сессии
  if (IS_PRIVATE) {
    // Инкогнито: всегда одна чистая вкладка, без восстановления сессии
    createTab(null);
  } else if (IS_DETACHED) {
    if (DETACH_URL) createTab(DETACH_URL);
  } else {
    const crash = await API.crashRestoreState().catch(() => null);
    if (crash?.pending && savedSession?.tabs?.some?.((tab) => tab && typeof tab === 'object')) {
      pendingCrashSession = savedSession;
    } else {
      await restoreSession(savedSession);
    }
  }

  if (!pendingCrashSession && !IS_PRIVATE && !IS_DETACHED && SETTINGS.startup_mode === 'homepage' && SETTINGS.homepage && !tabs.length) createTab(SETTINGS.homepage);
  if (!tabs.length) createTab(null);
  startupRecoveryChecked = true;
  if (!IS_PRIVATE) API.linksReady?.();
  if (!IS_PRIVATE && !IS_DETACHED) {
    if (pendingCrashSession) maybeShowCrashRestore();
    else if (deferredWhatsNew) showWhatsNew(deferredWhatsNew);
  }
  deferredWhatsNew = null;

  // Тёмная тема для сайтов
  if (SETTINGS.dark_sites) { try { API.setDarkSites(true); } catch { } }

  // Синхронизация fullscreen с main (запуск сразу в fullscreen — класс на body)
  if (API.onFullscreen) API.onFullscreen((v) => {
    document.body.classList.toggle('is-fullscreen', !!v);
  });
}

// prompt() в Electron не поддерживается — свой модальный ввод
function askPrompt(title, placeholder = '', value = '') {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay open';
    ov.innerHTML = `
      <div class="modal" style="max-width:380px;">
        <div class="prompt-title">${escapeHtml(title)}</div>
        <input type="text" class="prompt-input" placeholder="${escapeHtml(placeholder)}" spellcheck="false">
        <div class="resume-actions">
          <button class="modal-btn" data-a="cancel">Отмена</button>
          <button class="modal-btn resume-primary" data-a="ok">ОК</button>
        </div>
      </div>`;
    const input = ov.querySelector('.prompt-input');
    if (value) input.value = value;
    const done = (val) => { try { ov.remove(); } catch { } resolve(val); };
    ov.querySelector('[data-a="cancel"]').onclick = () => done(null);
    ov.querySelector('[data-a="ok"]').onclick = () => done(input.value.trim());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); done(input.value.trim()); }
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
    });
    document.body.appendChild(ov);
    input.focus();
    if (value) input.select();
  });
}

// ============================================================
//  СЕССИЯ
// ============================================================
async function restoreSession(preloaded, force = false) {
  if (!force && SETTINGS.startup_mode !== 'session') return;
  try {
    const s = preloaded || await API.loadSession();
    if (!s || !Array.isArray(s.tabs) || !s.tabs.length) return;
    TAB_GROUPS = Array.isArray(s.groups) ? s.groups.filter((g) => g && g.id) : [];
    const restored = [];
    for (const [index, item] of s.tabs.entries()) {
      if (!item || typeof item !== 'object') continue;
      const url = typeof item.url === 'string' ? item.url : null;
      const tab = createTab(url, { pinned: !!item.pinned, skipActivate: true, forceNew: true, deferLoad: true });
      if (!tab) continue;
      restored.push({ index, tab });
      tab.title = item.title || 'Новая вкладка';
      setTabTitle(tab, tab.title);
      if (item.groupId && TAB_GROUPS.some((g) => g.id === item.groupId)) tab.groupId = item.groupId;
      else delete tab.groupId;
    }
    layoutGroups();
    if (restored.length) {
      const requested = Number(s.activeIndex);
      const index = Number.isInteger(requested)
        ? Math.max(0, Math.min(requested, s.tabs.length - 1))
        : 0;
      const active = restored.find((entry) => entry.index >= index) || restored.at(-1);
      activateTab(active.tab.id);
    }
  } catch { }
}
async function saveSession() {
  // Окно-отрыв не перезаписывает общую сессию
  if (IS_DETACHED) return;
  // Инкогнито: вкладки приватного окна в сессию не попадают
  if (IS_PRIVATE || pendingCrashSession) return;
  const kept = tabs.filter((tab) => !tab._closing);
  const data = {
    tabs: kept.map((t) => ({ url: t.url, title: t.title, pinned: t.pinned, groupId: t.groupId })),
    activeIndex: kept.findIndex((t) => t.id === activeTabId),
    groups: TAB_GROUPS,
  };
  try { await API.saveSession(data); } catch { }
}
window.addEventListener('beforeunload', () => {
  saveSession();
  try { if (API && typeof API.gracefulClose === 'function') API.gracefulClose(); } catch { }
});

// ============================================================
//  ВКЛАДКИ
// ============================================================
function openNewTabPage(tab) {
  if (tab.passwordPage) { createTab(null); closeTab(tab.id); return; }
  tab.url = '';
  tab.webview.loadURL(NEWTAB_URL);
}

async function sendNewTabInit(webview) {
  if (!webview || webview.getURL() !== NEWTAB_URL) return;
  const wallpaper = SETTINGS.wallpaper;
  const tiles = SETTINGS.speed_dial || [];
  const engine = SETTINGS.search_engine || 'Google';
  const engines = getSearchEngines();
  const searchBase = engines[engine] ? engines[engine].url : engines.Google.url;

  let wallpaperData = '';
  if (/\.gif(\?|$)/i.test(SETTINGS.wallpaper || '') && typeof API.wallpaperData === 'function') {
    try { wallpaperData = await API.wallpaperData(SETTINGS.wallpaper) || ''; } catch { }
  }

  if (wallpaper !== SETTINGS.wallpaper) return;
  const payload = {
    tiles,
    searchBase,
    engineName: engine,
    fontFile: SETTINGS.font_file || null,
    abstract: typeof SETTINGS.ntp_abstract === 'number' ? SETTINGS.ntp_abstract : 0,
    darkWall: SETTINGS.ntp_dark_wall === true,
    wallpaper: SETTINGS.wallpaper || null,
    wallpaperData,
    theme: normalizeTheme(SETTINGS.theme),
    blurWallpaper: SETTINGS.blur_wallpaper !== false,
    liquidGlass: SETTINGS.liquid_glass !== false,
    view: SETTINGS.ntp_view || {},
  };

  const js = `
    (() => {
      try {
        if (location.href !== ${JSON.stringify(NEWTAB_URL)}) return;
        const p = ${JSON.stringify(payload)};
        if (typeof window.__umoApplyInit === 'function') {
          window.__umoApplyInit(p);
        }
      } catch (e) { console.error('umo-init error', e); }
    })();
  `;

  const trySend = (attempt = 0) => {
    if (!webview.isConnected || webview.getURL() !== NEWTAB_URL || wallpaper !== SETTINGS.wallpaper) return;
    webview.executeJavaScript(js).catch(() => {
      if (attempt < 5) setTimeout(() => trySend(attempt + 1), 200);
    });
  };
  trySend();
}


function reloadNewTabs() {
  tabs.forEach((t) => {
    if (!t.deferred && (!t.url || t.url === NEWTAB_URL)) sendNewTabInit(t.webview).catch(() => {});
  });
}

function handleNewTabMessage(d, tab) {
  if (d.type === 'umo-newtab-view') {
    let newTabUrl;
    try {
      newTabUrl = new URL(NEWTAB_URL).href;
      if (tab.webview.getURL() !== newTabUrl) return;
    } catch { return; }
    if (IS_PRIVATE) return;
    const value = d.value;
    const key = d.key;
    let updated = { ...SETTINGS.ntp_view };
    if (key === 'reset') updated = {};
    else if (['clock', 'search', 'tiles'].includes(key) && typeof value === 'boolean') updated[key] = value;
    else if (key === 'tileSize' && ['small', 'medium', 'large'].includes(value)) updated[key] = value;
    else if (key === 'tileWidth' && ['narrow', 'normal', 'wide'].includes(value)) updated[key] = value;
    else if (['clockPosition', 'searchPosition', 'tilePosition'].includes(key) && ['top', 'center', 'bottom'].includes(value)) updated[key] = value;
    else return;
    SETTINGS.ntp_view = updated;
    void API.saveSettings(SETTINGS).catch(() => {});
    for (const other of tabs) {
      try {
        if (other.webview.getURL() === newTabUrl) {
          void other.webview.executeJavaScript('window.__umoApplyNewTabView(' + JSON.stringify(updated) + ')').catch(() => {});
        }
      } catch {}
    }
    return;
  }
  if (d.type === 'umo-navigate') loadInTab(tab, d.url);
  if (d.type === 'umo-add-tile') addSpeedDial();
  if (d.type === 'umo-remove-tile') removeSpeedDial(d.index);
  if (d.type === 'umo-set-tile-icon') setSpeedDialIcon(d.index);
  if (d.type === 'umo-reset-tile-icon') resetSpeedDialIcon(d.index);
  if (d.type === 'umo-cmd-history') showHistory();
  if (d.type === 'umo-cmd-bookmarks') showBookmarks();
  if (d.type === 'umo-cmd-downloads') showDownloads();
  if (d.type === 'umo-open-wallpaper') openWallpaperMenu();
  if (d.type === 'umo-open-live-wallpaper') openLiveWallpaperMenu();
  if (d.type === 'umo-open-settings') showSettings();
  if (d.type === 'umo-suggest' && d.q) {
    // Подсказки из истории: {title,url}
    const ql = String(d.q).toLowerCase();
    const seen = new Set();
    const out = [];
    for (const h of HISTORY) {
      if (out.length >= 7) break;
      const isStr = typeof h === 'string';
      const url = isStr ? h : (h.url || '');
      const title = isStr ? '' : (h.title || '');
      if (!url || !url.startsWith('http')) continue;
      if (url.toLowerCase().includes(ql) || (title && title.toLowerCase().includes(ql))) {
        if (seen.has(url)) continue;
        seen.add(url);
        out.push({ title: title || url, url });
      }
    }
    (async () => {
      try { await tab.webview.executeJavaScript('window.__umoApplySuggestions(' + JSON.stringify(out) + ')'); } catch { }
    })();
  }
  if (d.type === 'umo-cycle-engine') {
    (async () => {
      try {
        const names = Object.keys(getSearchEngines());
        if (!names.length) return;
        const cur = names.indexOf(SETTINGS.search_engine || names[0]);
        SETTINGS.search_engine = names[(cur + 1) % names.length];
        await API.saveSettings(SETTINGS);
        reloadNewTabs();
        showToast({ kind: 'info', title: 'Поиск: ' + SETTINGS.search_engine });
      } catch (err) { }
    })();
  }
  if (d.type === 'umo-cycle-abstract') {
    (async () => {
      try {
        const cur = typeof SETTINGS.ntp_abstract === 'number' ? SETTINGS.ntp_abstract : 0;
        SETTINGS.ntp_abstract = (cur + 1) % 6;
        SETTINGS.wallpaper = null;
        SETTINGS.ntp_dark_wall = false;
        await API.saveSettings(SETTINGS);
        reloadNewTabs();
      } catch (err) { }
    })();
  }
  if (d.type === 'umo-dark-wall') {
    (async () => {
      try {
        SETTINGS.ntp_dark_wall = !(SETTINGS.ntp_dark_wall === true);
        await API.saveSettings(SETTINGS);
        reloadNewTabs();
        showToast({ kind: 'info', title: SETTINGS.ntp_dark_wall ? 'Тёмный фон включён' : 'Тёмный фон выключен' });
      } catch (err) { }
    })();
  }
  if (d.type === 'umo-upload-wallpaper') {
    (async () => {
      try {
        const wallpaper = await API.pickWallpaper();
        if (!wallpaper) return;
        SETTINGS.wallpaper = wallpaper;
        SETTINGS.ntp_dark_wall = false;
        await API.saveSettings(SETTINGS);
        reloadNewTabs();
        showToast({ kind: 'success', title: 'Обои обновлены' });
      } catch (err) {
        showToast({ kind: 'error', title: 'Не удалось загрузить обои' });
      }
    })();
  }
  if (d.type === 'umo-reset-wallpaper') {
    (async () => {
      try {
        await API.resetWallpaper();
        SETTINGS.wallpaper = null;
        SETTINGS.ntp_dark_wall = false;
        await API.saveSettings(SETTINGS);
        reloadNewTabs();
        showToast({ kind: 'info', title: 'Обои сброшены' });
      } catch (err) {
        showToast({ kind: 'error', title: 'Не удалось сбросить обои' });
      }
    })();
  }
}

// Первая буква заголовка — заглушка иконки в узких вкладках (когда favicon нет).
function tabInitial(text) {
  const m = String(text || '').match(/[0-9A-Za-zА-Яа-яЁё]/);
  return m ? m[0].toUpperCase() : '•';
}
function setTabTitle(tab, text) {
  if (!tab || !tab.titleEl) return;
  tab.titleEl.textContent = text;
  if (tab.letterEl) tab.letterEl.textContent = tabInitial(text);
  if (tab.element) {
    const label = String(text || 'Вкладка');
    tab.element.setAttribute('aria-label', label);
    const close = tab.element.querySelector('.tab-close');
    if (close) close.setAttribute('aria-label', 'Закрыть вкладку: ' + label);
  }
}

function createTab(url, opts = {}) {
  const personal = isPasswordsRoute(url);
  const downloads = isDownloadsRoute(url);
  if (downloads) {
    const existing = tabs.find((tab) => tab.downloadsPage && !tab._closing);
    if (existing) {
      if (!opts.background && !opts.skipActivate) activateTab(existing.id);
      return existing;
    }
    url = DOWNLOADS_URL;
  }
  if (personal) {
    if (IS_PRIVATE) {
      showToast({ kind: 'info', title: 'Откройте менеджер паролей в обычном окне' });
      return null;
    }
    const existing = tabs.find((tab) => tab.passwordPage && !tab._closing);
    if (existing) {
      if (!opts.background && !opts.skipActivate) activateTab(existing.id);
      return existing;
    }
    url = PASSWORDS_URL;
  }
  // каждый запрос новой вкладки — повод свериться с сервером (объявления/плюшки)
  try { if (!opts.deferLoad && API.syncNow) API.syncNow(); } catch {}
  if (url && url.startsWith('http') && !opts.forceNew) {
    const existing = tabs.find((t) => t.url === url);
    if (existing && !existing._closing) {
      if (!opts.background) activateTab(existing.id);
      return existing;
    }
  }

  const id = nextTabId++;
  const tabEl = document.createElement('div');
  tabEl.className = 'tab';
  tabEl.id = 'umo-tab-' + id;
  tabEl.setAttribute('role', 'tab');
  tabEl.setAttribute('aria-selected', 'false');
  tabEl.setAttribute('aria-controls', 'umo-tab-panel-' + id);
  tabEl.setAttribute('aria-keyshortcuts', 'Delete Backspace');
  tabEl.tabIndex = -1;
  if (opts.pinned) tabEl.classList.add('pinned');
  tabEl.draggable = true;

  const favicon = document.createElement('img');
  favicon.className = 'tab-favicon';
  favicon.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14"><rect width="14" height="14" rx="3" fill="%2333344a"/></svg>';
  // Заглушка скрыта, пока страница не отдала настоящий favicon
  // (у «Новой вкладки» иконки нет — как в Chrome; у закреплённых оставляем)
  if (!opts.pinned) favicon.style.display = 'none';

  const spinner = document.createElement('div');
  spinner.className = 'tab-spinner';

  const unreadDot = document.createElement('div');
  unreadDot.className = 'tab-unread';

  const audioIcon = document.createElement('span');
  audioIcon.className = 'tab-audio';
  audioIcon.style.display = 'none';
  audioIcon.innerHTML = MIC.sound;
  audioIcon.onclick = (e) => { e.stopPropagation(); toggleMute(id); };

  const title = document.createElement('span');
  title.className = 'tab-title';
  title.textContent = url ? 'Загрузка...' : 'Новая вкладка';

  const letter = document.createElement('span');
  letter.className = 'tab-letter';
  letter.textContent = tabInitial(/^https?:/i.test(url || '') ? (hostOfUrl(url) || url) : title.textContent);

  const close = document.createElement('button');
  close.className = 'tab-close';
  close.type = 'button';
  close.setAttribute('aria-label', 'Закрыть вкладку: ' + (url ? 'Загрузка' : 'Новая вкладка'));
  close.innerHTML = MIC.close;
  close.onclick = (e) => { e.stopPropagation(); UMO_SOUNDS.tabClose(); closeTab(id); };

  favicon.onerror = () => { favicon.style.display = 'none'; tabEl.classList.remove('has-favicon'); };
  tabEl.append(spinner, favicon, letter, unreadDot, title, audioIcon, close);

  // Узкая вкладка (как в Chrome/Яндекс): прячем заголовок и крестик, оставляем favicon.
  try {
    const ro = new ResizeObserver(() => {
      const w = tabEl.getBoundingClientRect().width;
      tabEl.classList.toggle('tab-narrow', w > 0 && w < 96);
    });
    ro.observe(tabEl);
    tabEl._narrowRO = ro;
  } catch { }

  tabEl.onclick = () => { activateTab(id); tabEl.focus({ preventScroll: true }); };
  tabEl.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const currentIndex = tabs.findIndex((item) => item.id === id);
    if (currentIndex < 0) return;
    let targetIndex = currentIndex;
    if (event.key === 'ArrowRight') targetIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') targetIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') targetIndex = 0;
    else if (event.key === 'End') targetIndex = tabs.length - 1;
    else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      closeTab(id);
      setTimeout(() => tabbar.querySelector('.tab.active')?.focus({ preventScroll: true }), 260);
      return;
    } else return;
    event.preventDefault();
    const next = tabs[targetIndex];
    if (next) { activateTab(next.id); next.element.focus({ preventScroll: true }); }
  });
  tabEl.onauxclick = (e) => { if (e.button === 1) closeTab(id); };
  tabEl.oncontextmenu = (e) => { e.preventDefault(); openTabContext(id, e.clientX, e.clientY); };
  // Средняя кнопка мыши — закрыть вкладку (как в Chrome)
  tabEl.addEventListener('auxclick', (e) => {
    if (e.button === 1) { e.preventDefault(); e.stopPropagation(); closeTab(id); }
  });

  tabEl.addEventListener('dragstart', (e) => {
    tabEl.classList.add('dragging');
    e.dataTransfer.setData('text/umo-tab-id', String(id));
    e.dataTransfer.effectAllowed = 'move';
  });
  tabEl.addEventListener('dragend', (e) => {
    tabEl.classList.remove('dragging');
    tabbar.querySelectorAll('.tab').forEach((el) => el.classList.remove('drag-over'));
    // Отрыв вкладки: бросили за пределами окна → новое окно в точке падения (как в Chrome)
    try {
      const dcx = e.clientX, dcy = e.clientY;
      const inside = dcx >= 0 && dcy >= 0 && dcx <= window.innerWidth && dcy <= window.innerHeight;
      if (!inside && tab.url && /^https?:/i.test(tab.url)) {
        const part = (tab.webview && tab.webview.getAttribute('partition')) || undefined;
        if (API && typeof API.tabDetach === 'function') {
          try {
            API.tabDetach({ url: tab.url, x: e.screenX, y: e.screenY, partition: part });
          } catch {
            try { API.tabDetach({ url: tab.url, x: e.screenX, y: e.screenY }); } catch { }
          }
        } else if (API && typeof API.openNewWindow === 'function') {
          try { API.openNewWindow({ url: tab.url, x: e.screenX, y: e.screenY, partition: part }); } catch { }
        }
        closeTab(id);
      }
    } catch { }
  });
  tabEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    tabEl.classList.add('drag-over');
  });
  tabEl.addEventListener('dragleave', () => {
    tabEl.classList.remove('drag-over');
  });
  tabEl.addEventListener('drop', (e) => {
    e.preventDefault();
    tabEl.classList.remove('drag-over');
    const draggedId = parseInt(e.dataTransfer.getData('text/umo-tab-id'), 10);
    if (!draggedId || draggedId === id) return;
    const fromIdx = tabs.findIndex((t) => t.id === draggedId);
    const toIdx = tabs.findIndex((t) => t.id === id);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = tabs.splice(fromIdx, 1);
    tabs.splice(toIdx, 0, moved);
    const fromEl = moved.element;
    const toEl = tabEl;
    if (fromIdx < toIdx) {
      toEl.parentNode.insertBefore(fromEl, toEl.nextSibling);
    } else {
      toEl.parentNode.insertBefore(fromEl, toEl);
    }
    layoutGroups();
    saveSession();
  });

  tabbar.appendChild(tabEl);

  const webview = document.createElement('webview');
  webview.id = 'umo-tab-panel-' + id;
  webview.setAttribute('role', 'tabpanel');
  webview.setAttribute('aria-labelledby', tabEl.id);
  webview.setAttribute('aria-hidden', 'true');
  webview.tabIndex = -1;
  // Для LIS-SKINS не задаём Chrome-UA: пусть Electron использует свой родной
  // User-Agent и Client Hints. Для остальных сайтов оставляем UA из движка.
  const initialHost = hostOfUrlSafe(url || '');
  const isLisSkins = initialHost === 'lis-skins.com' || !!(initialHost && initialHost.endsWith('.lis-skins.com'));
  if (!isLisSkins && typeof API !== 'undefined' && API.defaultUA) {
    webview.setAttribute('useragent', API.defaultUA);
  }
  webview.setAttribute('allowpopups', 'true');
  // Приватное окно: общая сессия только в памяти (без 'persist:') — cookies не на диск
  if (IS_PRIVATE) webview.setAttribute('partition', 'umo-incognito');
  else {
    const part = profilePartition(PROFILE_ID);
    if (part) webview.setAttribute('partition', part);
  }
  container.appendChild(webview);

  webview.addEventListener('focus', () => {
    menuPopup.classList.remove('open');
    tabContext.classList.remove('open');
    historyPopup.classList.remove('open');
    const t = tabs.find((x) => x.id === id);
    if (t) { t.unread = false; tabEl.classList.remove('unread'); }
  });

  const tab = {
    id, title: 'Новая вкладка', url: url || '', webview,
    element: tabEl, titleEl: title, letterEl: letter, faviconEl: favicon,
    audioEl: audioIcon, pinned: !!opts.pinned,
    loading: false, muted: false, hasAudio: false,
    unread: false,
    lastActiveAt: Date.now(), discarded: false, savedUrl: '', savedTitle: '', savedScroll: 0,
  };
  tabs.push(tab);
  if (personal) {
    const page = document.createElement('main');
    page.className = 'password-page';
    page.hidden = true;
    tab.passwordPage = page;
    tab.passwordReturnTab = activeTabId;
    container.appendChild(page);
    setTabTitle(tab, 'Пароли');
    tab.passwordReady = renderPasswordPage(tab);
    if (!opts.skipActivate && !opts.background) activateTab(tab.id);
    return tab;
  }
  if (downloads) {
    const page = document.createElement('main');
    page.className = 'downloads-page';
    page.hidden = true;
    tab.downloadsPage = page;
    container.appendChild(page);
    tab.title = 'Загрузки';
    setTabTitle(tab, 'Загрузки');
    tab.downloadsReady = renderDownloadsPage(tab);
    if (!opts.skipActivate && !opts.background) activateTab(tab.id);
    saveSession();
    return tab;
  }

  // Превью вкладки при наведении мыши
  tabEl.addEventListener('mouseenter', () => { if (opts.pinned) return; queueTabPreview(tab); });
  tabEl.addEventListener('mouseleave', cancelTabPreview);
  tabEl.addEventListener('click', cancelTabPreview);

  webview.addEventListener('page-title-updated', (e) => {
    if (tab.discarded || tab._discardingNav) return;
    tab.title = e.title;
    setTabTitle(tab, e.title);
    // История записалась при did-navigate ещё со старым заголовком — обновляем
    for (let hi = HISTORY.length - 1; hi >= 0; hi--) {
      const h = HISTORY[hi];
      if (h && h.url === tab.url && h.title !== e.title) { h.title = e.title; API.saveHistory(HISTORY); break; }
      if (h && h.url === tab.url) break;
    }
    if (activeTabId !== id) {
      tab.unread = true;
      tabEl.classList.add('unread');
    }
  });
  webview.addEventListener('page-favicon-updated', (e) => {
    if (tab.discarded || tab._discardingNav) return;
    // Внутренние страницы (НВП, настроичт) без favicon — не рисуем ничего
    if (isInternalUrl(tab.url || '')) {
      tabEl.classList.remove('has-favicon');
      favicon.style.display = opts.pinned ? '' : 'none';
      return;
    }
    if (e.favicons && e.favicons.length) {
      favicon.src = e.favicons[0];
      favicon.style.display = '';
      tabEl.classList.add('has-favicon');
    }
  });
  webview.addEventListener('did-start-loading', () => {
    tab.loading = true;
    tabEl.classList.add('loading');
    cancelTabPreview();
    if (activeTabId === id) {
      setReloadBtn(true);
      if (!isInternalUrl(tab.url || NEWTAB_URL)) startPageProgress();
      startUrlProgress(id);
    }
  });
  webview.addEventListener('did-get-loading-state', (e) => {
    if (activeTabId !== id) return;
    if (e && e.isLoading) startUrlProgress(id);
  });
  webview.addEventListener('load-progress', (e) => {
    if (activeTabId !== id || !e) return;
    const p = typeof e.progress === 'number' ? e.progress
      : (typeof e.value === 'number' ? e.value : null);
    if (p == null || !isFinite(p)) return;
    if (!urlProgress || !urlProgress.classList.contains('on')) startUrlProgress(id);
    updateUrlProgress(p, id);
  });
  webview.addEventListener('did-stop-loading', () => {
    tab.loading = false;
    tabEl.classList.remove('loading');
    if (activeTabId === id) {
      setReloadBtn(false);
      finishPageProgress();
      finishUrlProgress(id);
    }
    updateNavButtons();
    if (isInternalUrl(tab.url)) sendNewTabInit(webview);
    saveSession();
    updateTabAudioIndicator(tab);
  });
  webview.addEventListener('did-finish-load', () => {
    if (tab.restoreScroll != null) {
      const y = Number(tab.restoreScroll) || 0;
      tab.restoreScroll = null;
      try { webview.executeJavaScript('window.scrollTo(0,' + y + ')').catch(() => {}); } catch { }
    }
    if (activeTabId === id) {
      finishUrlProgress(id);
      if (SETTINGS.spell_lang === 'auto') applyAutoSpellToWebview(webview);
    }
  });
  webview.addEventListener('did-navigate', (e) => {
    if (tab._discardingNav) {
      tab._discardingNav = false;
      tab.url = tab.savedUrl || e.url;
      tabEl.classList.add('discarded');
      setTabTitle(tab, 'Выгружено: ' + String(tab.savedTitle || tab.url || '').slice(0, 22));
      return;
    }
    if (tab.discarded && tab.savedUrl && e.url === tab.savedUrl) {
      tab.discarded = false;
      tabEl.classList.remove('discarded');
      setTabTitle(tab, tab.savedTitle || tab.title || '');
      tab.restoreScroll = tab.savedScroll || 0;
    }
    tab.url = e.url;
    PAGE_TRANSLATE.delete(id);
    // внутренние страницы (НВП) — favicon не рисуем
    if (isInternalUrl(e.url)) { tabEl.classList.remove('has-favicon'); favicon.style.display = opts.pinned ? '' : 'none'; }
    applySiteZoom(tab);
    if (activeTabId === id) {
      setUrlBarValue(e.url);
      updateSecurity(e.url);
      updateUrlFavicon(tab);
    }
    if (e.url.startsWith('http')) {
      addHistory(e.url, tab.title);
    }
    saveSession();
  });
  // Задний фон для сайтов: на каждом dom-ready перекладываем слой заново
  webview.addEventListener('dom-ready', () => {
    if (activeTabId === id) API.extensionActiveTab?.(webview.getWebContentsId());
    injectSiteBg(tab);
    webview.executeJavaScript(`(() => {
      if (window.__umoTrackingEdits) return;
      window.__umoTrackingEdits = true;
      document.addEventListener('input', (event) => {
        if (event.isTrusted && event.target?.isContentEditable) window.__umoHasEditableChanges = true;
      }, true);
    })()`).catch(() => {});
    // Медиа: обработчики ставятся один раз на документ; вкладка в фоне — паузим сразу
    try {
      webview.executeJavaScript(MEDIA_IDLE_JS).then(() => {
        if (activeTabId === id) return;
        try { webview.executeJavaScript('window.__umoPauseMedia && window.__umoPauseMedia()').catch(() => { }); } catch { }
      }).catch(() => { });
    } catch { }
  });
  webview.addEventListener('did-navigate-in-page', (e) => {
    if (e.isMainFrame) { tab.url = e.url; if (activeTabId === id) { setUrlBarValue(e.url); updateSecurity(e.url); } }
  });
  // Переход по ссылке на сайт из списка «всегда снаружи» — не пускаем в
  // встроенный движок, открываем в системном браузере.
  webview.addEventListener('will-navigate', (e) => {
    if (!e.url || !/^https?:/i.test(e.url)) return;
    if (!externalRuleMatch(e.url)) return;
    e.preventDefault();
    openExternal(e.url);
  });
  webview.addEventListener('did-fail-load', (e) => {
    if (e.errorCode === -3) return;
    // Автоматический ретрай главной загрузки (чёрный/белый экран при сбое), кроме отменённых
    if (e.isMainFrame && !tab._failRetried) {
      tab._failRetried = true;
      setTimeout(() => { try { webview.reload(); } catch { } }, 350);
      return;
    }
    if (e.isMainFrame) tab._failRetried = false;
  });
  // Рендер вебвью упал (чёрный/белый экран) — мягко перезагружаем вкладку
  webview.addEventListener('render-process-gone', () => {
    if (tab._crashRetried) return;
    tab._crashRetried = true;
    showToast({ kind: 'warn', title: 'Вкладка восстановлена', body: 'Процесс страницы упал — перезагружаю' });
    setTimeout(() => {
      try { webview.reload(); setTimeout(() => { tab._crashRetried = false; }, 4000); } catch { }
    }, 400);
  });
  webview.addEventListener('crashed', () => { try { webview.reload(); } catch { } });
  webview.addEventListener('found-in-page', (e) => {
    const r = e.result || {};
    if (r.matches !== undefined) findCounter.textContent = (r.activeMatchOrdinal || 0) + '/' + r.matches;
  });
  webview.addEventListener('console-message', (e) => {
    const msg = e.message || '';
    if (msg.startsWith('__UMO_MSG__') && webview.getURL() === NEWTAB_URL) {
      try { const d = JSON.parse(msg.slice('__UMO_MSG__'.length)); handleNewTabMessage(d, tab); } catch { }
    }
    if (msg.startsWith('__UMO_FORM__')) {
      try {
        const d = JSON.parse(msg.slice('__UMO_FORM__'.length));
        if (d && d.name && d.value) {
          API.addFormHistory({ name: d.name, value: d.value });
        }
      } catch { }
    }

  });
  webview.addEventListener('audio-state-changed', (e) => {
    if (e && typeof e.audible === 'boolean') {
      tab.hasAudio = e.audible;
      updateTabAudioIndicator(tab);
    }
  });

  webview.addEventListener('did-stop-loading', () => {
    try {
      webview.executeJavaScript(`
        (() => {
          try {
            if (window.__umoFormHistoryAttached) return;
            window.__umoFormHistoryAttached = true;
            document.addEventListener('change', (e) => {
              if (!e.isTrusted) return;
              const el = e.target;
              if (!el) return;
              const tag = el.tagName;
              if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return;
              const name = el.name || el.id || el.placeholder;
              const value = el.value;
              if (!name || !value) return;
              const autocomplete = el.getAttribute('autocomplete') || '';
              if (el.type === 'password' || el.form?.querySelector('input[type="password"]') ||
                  /username|one-time-code/i.test(autocomplete) || /^(identifier|identifierId|login|username)$/i.test(name) ||
                  /password|passcode|otp|token|secret|cvv|cvc/i.test(name) ||
                  /password|one-time-code|^cc-|off/i.test(autocomplete)) return;
              try { console.log('__UMO_FORM__' + JSON.stringify({ name, value })); } catch {}
            }, true);
          } catch (e) {}
        })();
      `).catch(() => { });
    } catch { }

  });

  const loadInitial = () => {
    tab.loadInitial = null;
    tab.deferred = false;
    if (!url) { webview.setAttribute('src', NEWTAB_URL); return; }
    // UA-переопределение применяем ещё до первой навигации
    if (/^https?:/i.test(url)) {
      try {
        API.uaGetHost(hostOfUrlSafe(url)).then((ua) => {
          if (ua) webview.setAttribute('useragent', ua);
        }).catch(() => { });
      } catch { }
    }
    webview.setAttribute('src', url);
  };
  if (opts.deferLoad && (!url || url === NEWTAB_URL || /^https?:/i.test(url))) {
    tab.deferred = true;
    tab.loadInitial = loadInitial;
  } else loadInitial();

  if (!opts.skipActivate && !opts.background) activateTab(id);
  return tab;
}

function updateTabAudioIndicator(tab) {
  if (!tab.audioEl) return;
  if (tab.hasAudio) {
    tab.audioEl.style.display = 'flex';
    tab.audioEl.innerHTML = tab.muted ? MIC.mute : MIC.sound;
    tab.audioEl.classList.toggle('muted', tab.muted);
  } else {
    tab.audioEl.style.display = 'none';
  }
}

function toggleMute(id) {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  tab.muted = !tab.muted;
  try { tab.webview.setAudioMuted(tab.muted); } catch { }
  updateTabAudioIndicator(tab);
}

function updateUrlFavicon(tab) {
  if (!urlFavicon || !tab || activeTabId !== tab.id) return;
  try {
    const src = tab.faviconEl && tab.faviconEl.src;
    if (src && src.startsWith('data:image') && !src.includes('3344a')) {
      urlFavicon.src = src;
      urlFavicon.style.display = 'block';
      urlBar.classList.add('has-favicon');
    } else {
      urlFavicon.style.display = 'none';
      urlBar.classList.remove('has-favicon');
    }
  } catch { }
}

const SVG_NAV_RELOAD = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.4 13a8.5 8.5 0 1 1-1.6-5.6"/><path d="M20 3.6v4.8h-4.8"/></svg>';
const SVG_NAV_STOP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function setReloadBtn(loading) {
  if (!btnReload) return;
  btnReload.innerHTML = loading ? SVG_NAV_STOP : SVG_NAV_RELOAD;
  btnReload.title = loading ? 'Остановить' : 'Обновить';
}


function restoreDiscardedTab(tab) {
  if (!tab || !tab.discarded || !tab.savedUrl) return;
  tab.discarded = false;
  tabElClassRemove(tab);
  tab.title = tab.savedTitle || tab.title || '';
  setTabTitle(tab, tab.title);
  tab.restoreScroll = tab.savedScroll || 0;
  try { tab.webview.loadURL(tab.savedUrl); } catch { }
}
function tabElClassRemove(tab) {
  try { tab.element.classList.remove('discarded'); } catch { }
}
function canDiscardTab(tab) {
  return tab && tabs.includes(tab) && tab.id !== activeTabId && !tab.discarded
    && !tab.deferred && !tab._discardCheck && !tab.pinned && !tab.loading && !tab.hasAudio && DISCARD_URL;
}
async function discardTab(tab) {
  if (!canDiscardTab(tab)) return false;
  const u = tab.url || '';
  if (!u || u.startsWith('file:') || isInternalUrl(u) || u.startsWith('chrome-extension://')) return false;
  tab._discardCheck = true;
  let page;
  try {
    page = await Promise.race([
      tab.webview.executeJavaScript(`(() => {
        const focused = document.activeElement;
        const editing = focused?.matches('input,textarea,select,[contenteditable]')
          || focused?.isContentEditable || focused?.tagName === 'IFRAME';
        const changed = [...document.querySelectorAll('input,textarea,select')].some((field) => {
          if (field.tagName === 'SELECT') return [...field.options].some(option => option.selected !== option.defaultSelected)
            && (field.multiple || [...field.options].some(option => option.defaultSelected) || field.selectedIndex !== 0);
          if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked;
          return field.value !== field.defaultValue;
        });
        const mediaPlaying = [...document.querySelectorAll('audio,video')].some(media => !media.paused && !media.ended);
        return { busy: editing || changed || mediaPlaying || window.__umoHasEditableChanges, scroll: window.scrollY };
      })()`),
      new Promise((resolve) => setTimeout(() => resolve(null), 700)),
    ]);
  } catch { }
  finally { tab._discardCheck = false; }
  if (!page || page.busy || tab.url !== u || !canDiscardTab(tab)) return false;
  tab.savedUrl = u;
  tab.savedTitle = tab.title || u;
  tab.savedScroll = Number(page.scroll) || 0;
  tab.discarded = true;
  tab._discardingNav = true;
  setTimeout(() => { tab._discardingNav = false; }, 6000);
  const target = DISCARD_URL + '?url=' + encodeURIComponent(u) + '&title=' + encodeURIComponent(tab.savedTitle);
  try { await tab.webview.loadURL(target); }
  catch {
    if (tab.discarded) {
      tab.discarded = false;
      tabElClassRemove(tab);
    }
    tab._discardingNav = false;
    return false;
  }
  return true;
}
function runMemorySaver() {
  if (SETTINGS.memory_saver === false) return;
  const timeout = Math.max(1, Number(SETTINGS.memory_saver_minutes) || 5) * 60 * 1000;
  const now = Date.now();
  for (const t of tabs) {
    if (t.id === activeTabId || t.discarded || !t.lastActiveAt) continue;
    if (now - t.lastActiveAt < timeout) continue;
    discardTab(t).catch(() => {});
  }
}
setInterval(runMemorySaver, 30000);

function activateTab(id) {
  UmoPasswords.dismiss();
  // Как в Chrome: при переключении вкладки карточка запроса закрывается
  if (activePermClose) activePermClose(false, true);
  const previousId = activeTabId;
  activeTabId = id;
  const active = tabs.find((t) => t.id === id);
  if (active) {
    active.lastActiveAt = Date.now();
    if (active.deferred) {
      active.loadInitial();
    } else if (active.discarded) restoreDiscardedTab(active);
  }
  tabs.forEach((t) => {
    const isActive = t.id === id;
    t.element.classList.toggle('active', isActive);
    t.element.setAttribute('aria-selected', String(isActive));
    t.element.tabIndex = isActive ? 0 : -1;
    t.webview.setAttribute('aria-hidden', String(!isActive));
    t.webview.tabIndex = isActive ? 0 : -1;
    t.webview.classList.toggle('active', isActive && !t.passwordPage && !t.downloadsPage);
    if (t.passwordPage || t.downloadsPage) {
      if (t.passwordPage) t.passwordPage.hidden = !isActive;
      if (t.downloadsPage) t.downloadsPage.hidden = !isActive;
      if (!isActive) t.concealPassword?.();
      return;
    }
    if (t.deferred || (!isActive && t.id !== previousId)) return;
    if (isActive && t.backgroundPending) injectSiteBg(t);
    try {
      t.webview.executeJavaScript(isActive
        ? 'window.__umoResumeMedia && window.__umoResumeMedia()'
        : 'window.__umoPauseMedia && window.__umoPauseMedia()').catch(() => { });
    } catch { }
    if (isActive) {
      t.element.classList.remove('unread');
      t.unread = false;
    }
  });
  const activeGuest = tabs.find((t) => t.id === id);
  try {
    API.extensionActiveTab?.(activeGuest && !activeGuest.passwordPage && !activeGuest.downloadsPage
      ? activeGuest.webview.getWebContentsId() : null);
  } catch { API.extensionActiveTab?.(null); }
  const tab = tabs.find((t) => t.id === id);
  if (tab) {
    setUrlBarValue(tab.url);
    updateSecurity(tab.url);
    updateNavButtons();
    updateUrlFavicon(tab);
    if (btnReload) setReloadBtn(!!tab.loading);
    syncUrlProgressForActiveTab();
    try { tab.element.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' }); } catch { }
  }
}
function closeTab(id) {
  if (activeTabId === id) UmoPasswords.dismiss();
  const idx = tabs.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const tab = tabs[idx];
  // Защита от двойного закрытия: повторный вызов не должен планировать второе удаление
  if (tab._closing) return;
  tab._closing = true;
  tab.concealPassword?.();

  const closedURL = tab.discarded ? tab.savedUrl : tab.url;
  if (/^(https?:|file:|view-source:https?:)/i.test(closedURL || '') && !PROFILE_SWITCHING) {
    const entry = { url: closedURL, title: tab.title, ts: Date.now() };
    CLOSED_TABS.push(entry);
    if (CLOSED_TABS.length > 50) CLOSED_TABS.shift();
    if (!IS_PRIVATE) API.saveClosedTabs(CLOSED_TABS);
  }

  try { tab.element.classList.add('closing'); } catch { }
  if (TAB_TIMERS[id]) { clearTimeout(TAB_TIMERS[id]); delete TAB_TIMERS[id]; }

  setTimeout(() => {
    // idx пересчитываем заново: за 240ms вкладки могли сдвинуться
    const i = tabs.findIndex((t) => t.id === id);
    if (i === -1) { saveSession(); return; }
    try { tab.webview.executeJavaScript('window.__umoPauseMedia && window.__umoPauseMedia()').catch(() => { }); } catch { }
    try { tab.webview.remove(); } catch { }
    tab.passwordManager?.dispose();
    tab.passwordPage?.remove();
    tab.downloadsPage?.remove();
    try { tab.element.remove(); } catch { }
    tabs.splice(i, 1);
    layoutGroups();
    if (tabs.length === 0) createTab(null);
    else if (activeTabId === id) activateTab(tabs[Math.max(0, i - 1)].id);
    saveSession();
  }, 240);
}
function pinTab(id) {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  tab.pinned = !tab.pinned;
  tab.element.classList.toggle('pinned', tab.pinned);
  saveSession();
}
function currentTab() { return tabs.find((t) => t.id === activeTabId) || null; }
function updateNavButtons() {
  const t = currentTab();
  if (!t) return;
  if (t.passwordPage) {
    document.getElementById('btn-back').disabled = true;
    document.getElementById('btn-forward').disabled = true;
    return;
  }
  if (t.downloadsPage) {
    document.getElementById('btn-back').disabled = true;
    document.getElementById('btn-forward').disabled = true;
    return;
  }
  try {
    document.getElementById('btn-back').disabled = !t.webview.canGoBack();
    document.getElementById('btn-forward').disabled = !t.webview.canGoForward();
  } catch (e) { }
}
const SVG_LOCK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/></svg>';
const SVG_UNLOCK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 7.6-1.7"/></svg>';
const SVG_WARN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5"/><path d="M12 17.2v.1"/></svg>';
const SITE_SECURITY_PERMISSION_OPTIONS = [
  ['notifications', 'Уведомления'],
  ['geolocation', 'Геолокация'],
  ['media-video', 'Камера'],
  ['media-audio', 'Микрофон'],
  ['clipboard-read', 'Чтение буфера обмена'],
];
function closeSiteSecurityPopup() {
  const popup = document.getElementById('site-security-popup');
  if (popup) popup.remove();
  if (securityIcon) securityIcon.setAttribute('aria-expanded', 'false');
}
function positionSiteSecurityPopup(popup) {
  const rect = securityIcon.getBoundingClientRect();
  const width = Math.min(360, window.innerWidth - 24);
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
  popup.style.width = width + 'px';
  popup.style.left = left + 'px';
  popup.style.top = Math.min(rect.bottom + 8, Math.max(12, window.innerHeight - popup.offsetHeight - 12)) + 'px';
}
async function showSiteSecurityPopup() {
  const tab = currentTab();
  const rawUrl = tab && tab.url || '';
  let pageUrl;
  try { pageUrl = new URL(rawUrl); } catch { pageUrl = null; }
  if (!pageUrl || !['http:', 'https:'].includes(pageUrl.protocol)) {
    showToast({ kind: 'info', title: 'Нет сведений о сайте', body: 'Откройте веб-сайт, чтобы посмотреть соединение и разрешения.' });
    return;
  }
  closeSiteSecurityPopup();
  const popup = document.createElement('section');
  popup.id = 'site-security-popup';
  popup.className = 'site-security-popup';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', 'Безопасность сайта');
  popup.innerHTML = '<div class="ssp-loading">Загружаем сведения о сайте…</div>';
  document.body.appendChild(popup);
  securityIcon.setAttribute('aria-expanded', 'true');
  positionSiteSecurityPopup(popup);
  const thisTabId = tab.id;
  const origin = pageUrl.origin;
  let status = { ok: false };
  let list = [];
  try { [status, list] = await Promise.all([API.siteSecurityStatus(rawUrl), API.sitePermissionsList()]); } catch { }
  if (!popup.isConnected || !currentTab() || currentTab().id !== thisTabId || currentTab().url !== rawUrl) {
    closeSiteSecurityPopup();
    return;
  }
  const site = asArray(list).find((item) => item && item.origin === origin);
  const saved = site && site.permissions && typeof site.permissions === 'object' ? site.permissions : {};
  const isHttps = pageUrl.protocol === 'https:';
  const certException = !!(status && status.certificateException);
  let connectionTitle = isHttps ? 'Соединение использует HTTPS' : 'Подключение не защищено';
  let connectionDetail = isHttps
    ? 'Данные между браузером и сайтом передаются по зашифрованному соединению.'
    : 'Сайт использует HTTP. Данные могут передаваться без шифрования.';
  let connectionClass = isHttps ? 'secure' : 'insecure';
  if (certException) {
    connectionTitle = 'Сертификат сайта ранее пропущен';
    connectionDetail = 'Браузер запомнил исключение для сертификата. Соединение может быть небезопасным.';
    connectionClass = 'warning';
  }
  const permissionRows = SITE_SECURITY_PERMISSION_OPTIONS.map(([key, label]) => {
    let value = saved[key];
    if (typeof value !== 'boolean' && (key === 'media-audio' || key === 'media-video') && typeof saved.media === 'boolean') value = saved.media;
    const selection = value === true ? 'allow' : value === false ? 'block' : 'ask';
    return '<label class="ssp-permission"><span>' + escapeHtml(label) + '</span><select data-permission="' + escapeHtml(key) + '" aria-label="Разрешение: ' + escapeHtml(label) + '">' +
      '<option value="ask"' + (selection === 'ask' ? ' selected' : '') + '>Спрашивать</option>' +
      '<option value="allow"' + (selection === 'allow' ? ' selected' : '') + '>Разрешить</option>' +
      '<option value="block"' + (selection === 'block' ? ' selected' : '') + '>Запретить</option></select></label>';
  }).join('');
  popup.innerHTML = '<div class="ssp-head"><span class="ssp-site-icon">' + (isHttps && !certException ? SVG_LOCK : SVG_WARN) + '</span><div class="ssp-site"><strong>' + escapeHtml(pageUrl.hostname) + '</strong><small>' + escapeHtml(origin) + '</small></div><button class="ssp-close" type="button" aria-label="Закрыть">×</button></div>' +
    '<div class="ssp-connection ' + connectionClass + '"><strong>' + escapeHtml(connectionTitle) + '</strong><p>' + escapeHtml(connectionDetail) + '</p></div>' +
    (certException ? '<button class="ssp-clear-cert" type="button">Удалить исключение сертификата</button>' : '') +
    '<div class="ssp-section-title">Разрешения для этого сайта</div><div class="ssp-permissions">' + permissionRows + '</div>' +
    '<div class="ssp-foot">HTTPS шифрует соединение, но сам по себе не подтверждает надёжность сайта.</div>';
  popup.querySelector('.ssp-close').addEventListener('click', closeSiteSecurityPopup);
  popup.querySelectorAll('[data-permission]').forEach((select) => {
    select.addEventListener('change', async () => {
      const value = select.value === 'ask' ? null : select.value === 'allow';
      select.disabled = true;
      let ok = false;
      try { ok = await API.sitePermissionsSet(origin, select.dataset.permission, value); } catch { }
      if (!popup.isConnected) return;
      select.disabled = false;
      if (!ok) {
        showToast({ kind: 'error', title: 'Не удалось сохранить разрешение' });
        return;
      }
      showToast({ kind: 'success', title: value === null ? 'Будет запрошено разрешение' : (value ? 'Доступ разрешён' : 'Доступ запрещён'), body: select.previousElementSibling.textContent });
    });
  });
  const clearException = popup.querySelector('.ssp-clear-cert');
  if (clearException) clearException.addEventListener('click', async () => {
    clearException.disabled = true;
    let ok = false;
    try { ok = await API.siteSecurityClearCertificateException(rawUrl); } catch { }
    if (!ok) { clearException.disabled = false; showToast({ kind: 'error', title: 'Не удалось удалить исключение' }); return; }
    closeSiteSecurityPopup();
    showToast({ kind: 'success', title: 'Исключение удалено', body: 'Перезагрузите сайт, чтобы проверить сертификат заново.' });
  });
  positionSiteSecurityPopup(popup);
}
document.addEventListener('pointerdown', (event) => {
  const popup = document.getElementById('site-security-popup');
  if (popup && !popup.contains(event.target) && !securityIcon.contains(event.target)) closeSiteSecurityPopup();
}, true);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.getElementById('site-security-popup')) closeSiteSecurityPopup();
});
window.addEventListener('resize', () => {
  const popup = document.getElementById('site-security-popup');
  if (popup) positionSiteSecurityPopup(popup);
});
function updateSecurity(url) {
  closeSiteSecurityPopup();
  if (isDownloadsRoute(url)) { securityIcon.innerHTML = SVG_LOCK; securityIcon.title = 'Внутренняя страница загрузок'; }
  else if (isInternalUrl(url)) { securityIcon.innerHTML = SVG_LOCK; securityIcon.title = 'Новая вкладка'; }
  else if (url.startsWith('https://')) { securityIcon.innerHTML = SVG_LOCK; securityIcon.title = 'HTTPS · безопасность и разрешения сайта'; }
  else if (url.startsWith('http://')) { securityIcon.innerHTML = SVG_WARN; securityIcon.title = 'HTTP · сайт без шифрования · безопасность и разрешения'; }
  else { securityIcon.innerHTML = SVG_UNLOCK; securityIcon.title = 'Нет сведений о безопасности'; }
  securityIcon.setAttribute('aria-label', securityIcon.title);
  updateUrlStar(url);
}

// Звёздочка-закладка в адресной строке
let urlStarEl = null;

function updateUrlStar(url) {
  if (!urlStarEl) urlStarEl = document.getElementById('url-star');
  if (!urlStarEl) return;
  const on = !!(url && typeof url === 'string' && url.startsWith('http') && BOOKMARKS.some((b) => b.url === url));
  urlStarEl.classList.toggle('active', on);
  urlStarEl.title = on ? 'В закладках — клик убрать' : 'Добавить в закладки';
}

function popUrlStar() {
  if (!urlStarEl) urlStarEl = document.getElementById('url-star');
  if (!urlStarEl) return;
  urlStarEl.classList.remove('pop');
  void urlStarEl.offsetWidth;
  urlStarEl.classList.add('pop');
  sparkBurst();
  setTimeout(() => urlStarEl.classList.remove('pop'), 400);
}

// Искры при клике по звёздочке
function sparkBurst() {
  const el = urlStarEl || document.getElementById('url-star');
  if (!el) return;
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  for (let i = 0; i < 8; i++) {
    const s = document.createElement('span');
    s.className = 'umo-spark';
    const a = Math.random() * Math.PI * 2;
    const d = 24 + Math.random() * 24;
    s.style.left = cx + 'px';
    s.style.top = cy + 'px';
    s.style.setProperty('--dx', (Math.cos(a) * d) + 'px');
    s.style.setProperty('--dy', (Math.sin(a) * d) + 'px');
    s.style.animation = 'spark ' + (0.5 + Math.random() * 0.25).toFixed(2) + 's cubic-bezier(0.2,0.7,0.3,1) forwards';
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 850);
  }
}
function loadInTab(tab, url) {
  const target = String(url || '');
  if (isPasswordsRoute(target)) { showPasswordManager(); return; }
  if (isDownloadsRoute(target)) { showDownloadsPage(); return; }
  if (tab.passwordPage || tab.downloadsPage) {
    createTab(target);
    closeTab(tab.id);
    return;
  }
  // Сайт помечен «всегда открывать снаружи» — не грузим его встроенным движком
  // (иначе Cloudflare зациклит проверку), сразу отдаём системному браузеру.
  if (/^https?:/i.test(target) && externalRuleMatch(target)) {
    openExternal(target);
    openNewTabPage(tab);
    return;
  }
  tab.url = target;
  tab.webview.loadURL(target);
}

// ====== Перевод страницы (прокси translate.goog — как встроенный перевод Chrome) ======
function buildTranslateUrl(u, tl) {
  try {
    const url = new URL(u);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const suffix = '.translate.goog';
    if (url.hostname.endsWith(suffix)) {
      // Уже переводили — возвращаем оригинал
      const back = new URL(url);
      back.hostname = url.hostname.slice(0, -suffix.length).replace(/-/g, '.');
      Array.from(back.searchParams.keys()).forEach((k) => { if (k.indexOf('_x_tr_') === 0) back.searchParams.delete(k); });
      return back.toString();
    }
    const t = new URL('https://' + url.hostname.replace(/\./g, '-') + suffix + url.pathname + url.search);
    t.searchParams.set('_x_tr_sl', 'auto');
    t.searchParams.set('_x_tr_tl', tl);
    t.searchParams.set('_x_tr_hl', tl);
    return t.toString();
  } catch { return null; }
}
// Перевод страницы на месте (13). Текстовые узлы помечаются __umoSource,
// original-значение остаётся в документе — возврат работает без перезагрузки.
const PAGE_TRANSLATE = new Map();
const TRANSLATE_COLLECT_JS = `(function () {
  var skip = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, OPTION: 1, SVG: 1, CANVAS: 1 };
  var out = [];
  try {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var v = n.nodeValue;
        if (!v || !v.trim() || v.length > 3000) return NodeFilter.FILTER_REJECT;
        if (n.__umoSource !== undefined) return NodeFilter.FILTER_REJECT;
        var p = n.parentElement;
        if (!p || skip[p.tagName]) return NodeFilter.FILTER_REJECT;
        try {
          var st = window.getComputedStyle(p);
          if (st && (st.display === 'none' || st.visibility === 'hidden')) return NodeFilter.FILTER_REJECT;
        } catch (e) {}
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var n;
    while (out.length < 200 && (n = walker.nextNode())) {
      n.__umoSource = n.nodeValue;
      out.push(n.nodeValue);
    }
  } catch (e) {}
  return out;
})();`;
const TRANSLATE_RESTORE_JS = `(function () {
  var n, count = 0;
  try {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    while ((n = walker.nextNode())) {
      if (n.__umoSource === undefined) continue;
      n.nodeValue = n.__umoSource;
      delete n.__umoSource;
      count++;
    }
  } catch (e) {}
  return count;
})();`;
const TRANSLATE_APPLY_HEAD = `(function () {
  var tr = `;
const TRANSLATE_APPLY_TAIL = `;
  var i = 0, n;
  try {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    while ((n = walker.nextNode())) {
      if (n.__umoSource === undefined) continue;
      var v = tr[i++];
      if (typeof v === 'string' && v) n.nodeValue = v;
    }
  } catch (e) {}
  return i;
})();`;
async function restorePageTranslation(webview) {
  try { await webview.executeJavaScript(TRANSLATE_RESTORE_JS); } catch { }
  const b = document.getElementById('btn-translate');
  if (b) b.title = 'Перевести страницу';
}
// Старый путь через translate.goog — запасной, если встроенный перевод недоступен.
async function translateViaGoogle(tab) {
  const to = SETTINGS.translate_lang || 'ru';
  const target = buildTranslateUrl(tab.url, to);
  if (!target) {
    showToast({ kind: 'info', title: 'Страницу нельзя перевести', body: 'Перевод работает для сайтов http/https' });
    return;
  }
  const restoring = target.indexOf('.translate.goog') === -1;
  try { tab.webview.loadURL(target); } catch { }
  showToast({
    kind: 'success', timeout: 4000,
    title: restoring ? 'Возвращаем оригинал' : 'Переводим страницу…',
    body: restoring ? '' : 'Язык перевода: ' + to.toUpperCase(),
  });
}
async function translateCurrentPage() {
  const t = currentTab();
  if (!t) return;
  const state = PAGE_TRANSLATE.get(t.id);
  if (state && state.translated) {
    await restorePageTranslation(t.webview);
    PAGE_TRANSLATE.delete(t.id);
    showToast({ kind: 'info', title: 'Показан оригинал страницы' });
    return;
  }
  if (!/^https?:\/\//i.test(t.url || '')) {
    showToast({ kind: 'info', title: 'Страницу нельзя перевести', body: 'Встроенный перевод работает для сайтов http/https' });
    return;
  }
  if (!API || typeof API.translateBatch !== 'function') { await translateViaGoogle(t); return; }
  showToast({ kind: 'info', title: 'Переводим страницу…', body: 'До 200 фрагментов текста', timeout: 3000 });
  try {
    const texts = await t.webview.executeJavaScript(TRANSLATE_COLLECT_JS);
    if (!Array.isArray(texts) || !texts.length) {
      await translateViaGoogle(t);
      return;
    }
    const results = await API.translateBatch(texts, SETTINGS.translate_lang || 'ru');
    const translated = asArray(results).map((r) => (r && r.ok && r.text) ? String(r.text) : '');
    const okCount = translated.filter(Boolean).length;
    if (!okCount) {
      await restorePageTranslation(t.webview); // снимаем метки с собранных узлов
      await translateViaGoogle(t);
      return;
    }
    await t.webview.executeJavaScript(TRANSLATE_APPLY_HEAD + JSON.stringify(translated) + TRANSLATE_APPLY_TAIL);
    PAGE_TRANSLATE.set(t.id, { translated: true, url: t.url });
    const b = document.getElementById('btn-translate');
    if (b) b.title = 'Показать оригинал';
    showToast({ kind: 'success', timeout: 5000, title: 'Страница переведена', body: 'Переведено фрагментов: ' + okCount + ' / ' + texts.length });
  } catch (e) {
    await restorePageTranslation(t.webview);
    await translateViaGoogle(t);
  }
}
function updateTranslateBtn(url) {
  const b = document.getElementById('btn-translate');
  if (!b) return;
  const ok = typeof url === 'string' && (url.indexOf('http://') === 0 || url.indexOf('https://') === 0);
  b.style.display = ok ? '' : 'none';
  b.title = ok && url.indexOf('.translate.goog') !== -1 ? 'Показать оригинал' : 'Перевести страницу';
}

function handleUrlInput(tab, input) {
  if (!input) return;
  input = String(input).trim();
  if (!input) return;
  const lowered = input.toLowerCase();
  if (isPasswordsRoute(input)) { showPasswordManager(); return; }
  if (isDownloadsRoute(input)) { showDownloadsPage(); return; }

  if (lowered.startsWith('>')) {
    if (runQuickCommand(input.slice(1))) return;
  }

  if (lowered === 'history:' || lowered === 'history') { showHistory(); return; }
  if (lowered === 'bookmarks:' || lowered === 'bookmarks') { showBookmarks(); return; }
  if (lowered === 'downloads:' || lowered === 'downloads') { showDownloads(); return; }
  if (lowered === 'downloads-page' || lowered === 'umo://downloads' || lowered === 'browser://downloads') { showDownloadsPage(); return; }
  if (lowered === 'notes:' || lowered === 'notes' || lowered === 'umo://notes') { showNotes(); return; }
  if (lowered === 'tasks:' || lowered === 'tasks' || lowered === 'umo://tasks') { showTasks(); return; }
  if (lowered === 'read-later' || lowered === 'umo://read-later') { showReadLater(); return; }
  if (lowered === 'cookies' || lowered === 'umo://cookies') { showCookiesManager(); return; }

  if (/^https?:\/\//i.test(input) || input.startsWith('file://') || input.startsWith('view-source:')) {
    loadInTab(tab, input); return;
  }
  if (input.includes('.') && !input.includes(' ')) { loadInTab(tab, 'https://' + input); return; }

  const engine = SETTINGS.search_engine || 'Google';
  const engines = getSearchEngines();
  loadInTab(tab, (engines[engine] ? engines[engine].url : engines.Google.url) + encodeURIComponent(input));
}

// ============================================================
//  HISTORY POPUP
// ============================================================
function showHistoryPopup(direction, anchor) {
  const t = currentTab();
  if (!t) return;
  const items = (t.webview.getHistory && t.webview.getHistory()) || [];
  const currentIndex = t.webview.getActiveIndex ? t.webview.getActiveIndex() : -1;
  if (!items.length) return;
  const filtered = [];
  if (direction === 'back') {
    for (let i = currentIndex - 1; i >= 0 && filtered.length < 15; i--) {
      const it = items[i]; if (it && it.url) filtered.push({ title: it.title || it.url, url: it.url });
    }
  } else {
    for (let i = currentIndex + 1; i < items.length && filtered.length < 15; i++) {
      const it = items[i]; if (it && it.url) filtered.push({ title: it.title || it.url, url: it.url });
    }
  }
  if (!filtered.length) return;
  historyPopup.innerHTML = '';
  filtered.forEach((it) => {
    const el = document.createElement('div');
    el.className = 'history-item';
    el.innerHTML = `<div>${escapeHtml(it.title)}</div><div class="h-url">${escapeHtml(it.url)}</div>`;
    el.onclick = () => { loadInTab(t, it.url); historyPopup.classList.remove('open'); };
    historyPopup.appendChild(el);
  });
  const rect = anchor.getBoundingClientRect();
  historyPopup.style.left = rect.left + 'px';
  historyPopup.style.top = (rect.bottom + 4) + 'px';
  historyPopup.classList.add('open');
}

// ============================================================
//  TAB CONTEXT
// ============================================================
function openTabContext(id, x, y) {
  TAB_CONTEXT_TARGET = id;
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  tabContext.innerHTML = '';
  const hasNoteSvg = MIC.note;
  const hasNoteText = TAB_NOTES[tab.url] ? 'Изменить заметку' : 'Добавить заметку';
  const items = [
    { text: 'Обновить', action: () => tab.deferred ? tab.loadInitial() : tab.webview.reload() },
    { text: 'Жёсткое обновление', action: () => tab.deferred ? tab.loadInitial() : tab.webview.reloadIgnoringCache() },
    { text: tab.pinned ? 'Открепить вкладку' : 'Закрепить вкладку', action: () => pinTab(id) },
    { text: tab.muted ? 'Включить звук' : 'Выключить звук', action: () => toggleMute(id) },
    { text: 'Открыть в новом окне', action: () => {
      const part = (tab.webview && tab.webview.getAttribute('partition')) || undefined;
      try {
        if (API && typeof API.openNewWindow === 'function') API.openNewWindow({ url: tab.url, partition: part });
        else API.pwaOpen({ url: tab.url, name: tab.title });
      } catch { try { API.pwaOpen({ url: tab.url, name: tab.title }); } catch { } }
    } },
    { text: 'Открыть как приложение (PWA)', action: () => openAsPwa(tab.url, tab.title) },
    { text: 'Создать ярлык на рабочем столе', action: () => createPwaShortcut(tab.url, tab.title) },
    { sep: true },
    { text: 'Закрыть вкладку', action: () => closeTab(id) },
    { text: 'Закрыть другие вкладки', action: () => { tabs.slice().forEach((t) => { if (t.id !== id) closeTab(t.id); }); } },
    { text: 'Закрыть вкладки справа', action: () => { const i = tabs.findIndex((t) => t.id === id); tabs.slice(i + 1).forEach((t) => closeTab(t.id)); } },
    { sep: true },
    { text: 'Дублировать вкладку', action: () => createTab(tab.url, { forceNew: true }) },
    { text: 'Копировать ссылку', action: () => navigator.clipboard.writeText(tab.url || '') },
    { sep: true },
    {
      text: tab.groupId ? 'Убрать из группы' : 'Создать группу из вкладки',
      action: () => { tab.groupId ? ungroupTab(id) : createGroupFromTab(id); }
    },
    ...TAB_GROUPS.filter((g) => g.id !== tab.groupId).map((g) => (
      { text: 'В группу: ' + (g.name || 'Группа'), action: () => assignTabToGroup(id, g.id) }
    )),
    {
      text: 'Добавить в «Прочитать позже»', action: async () => {
        READ_LATER.push({ title: tab.title, url: tab.url, ts: Date.now() });
        await API.saveReadLater(READ_LATER);
        showToast({ kind: 'success', title: 'Добавлено в «Прочитать позже»', body: tab.title });
      }
    },
    { text: hasNoteText, svg: hasNoteSvg, action: () => openTabNote(tab) },
    { sep: true },
    { text: 'Закрыть через 5 минут', action: () => scheduleTabClose(id, 5) },
    { text: 'Закрыть через 15 минут', action: () => scheduleTabClose(id, 15) },
    { text: 'Закрыть через 30 минут', action: () => scheduleTabClose(id, 30) },
    { text: 'Отменить таймер закрытия', action: () => cancelTabClose(id) },
    { sep: true },
    { text: 'Сохранить все вкладки как сессию', action: saveCurrentSession },
  ];
  items.forEach((it) => {
    if (it.sep) { const s = document.createElement('div'); s.className = 'tab-context-sep'; tabContext.appendChild(s); }
    else {
      const el = document.createElement('div');
      el.className = 'tab-context-item';
      if (it.svg) el.innerHTML = '<span style="width:16px;flex-shrink:0;display:inline-flex;">' + it.svg + '</span><span>' + escapeHtml(String(it.text)) + '</span>';
      else el.textContent = it.text;
      el.onclick = () => { tabContext.classList.remove('open'); it.action(); };
      tabContext.appendChild(el);
    }
  });
  tabContext.style.left = Math.min(x, window.innerWidth - 280) + 'px';
  tabContext.style.top = Math.min(y, window.innerHeight - 620) + 'px';
  tabContext.classList.add('open');
}

// ============================================================
//  ГРУППЫ ВКЛАДОК (как в Chrome)
// ============================================================
const GROUP_COLOR_HEX = {
  grey: '#5f6368', blue: '#1a73e8', red: '#ea4335', yellow: '#f9ab00',
  green: '#34a853', pink: '#d96570', purple: '#a142f4', cyan: '#12b5cb',
};

function newGroupId() {
  return 'g' + Date.now().toString(36) + Math.floor(Math.random() * 1e5).toString(36);
}

function createGroupFromTab(id) {
  const g = {
    id: newGroupId(),
    name: '',
    color: GROUP_COLOR_ORDER[TAB_GROUPS.length % GROUP_COLOR_ORDER.length],
    collapsed: false,
  };
  TAB_GROUPS.push(g);
  const tab = tabs.find((t) => t.id === id);
  if (tab) tab.groupId = g.id;
  layoutGroups();
  saveSession();
  return g;
}

function assignTabToGroup(id, gid) {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  tab.groupId = gid;
  layoutGroups();
  saveSession();
}

function ungroupTab(id) {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  delete tab.groupId;
  layoutGroups();
  saveSession();
}

function dissolveGroup(gid) {
  tabs.forEach((t) => { if (t.groupId === gid) delete t.groupId; });
  TAB_GROUPS = TAB_GROUPS.filter((g) => g.id !== gid);
  layoutGroups();
  saveSession();
}

function closeGroupTabs(gid) {
  tabs.slice().forEach((t) => { if (t.groupId === gid) closeTab(t.id); });
}

function toggleGroupCollapse(gid) {
  const g = TAB_GROUPS.find((x) => x.id === gid);
  if (!g) return;
  g.collapsed = !g.collapsed;
  layoutGroups();
  saveSession();
}

function cycleGroupColor(gid) {
  const g = TAB_GROUPS.find((x) => x.id === gid);
  if (!g) return;
  const i = GROUP_COLOR_ORDER.indexOf(g.color);
  g.color = GROUP_COLOR_ORDER[(i + 1) % GROUP_COLOR_ORDER.length];
  layoutGroups();
  saveSession();
}

async function renameGroupInternal(gid) {
  const g = TAB_GROUPS.find((x) => x.id === gid);
  if (!g) return;
  const name = await askPrompt('Название группы:', 'Группа', g.name || '');
  if (name === null) return;
  g.name = name.slice(0, 24);
  layoutGroups();
  saveSession();
}

// Раскладывает группы в полосе вкладок: чипс перед первой вкладкой группы,
// свёрнутые группы прячут свои вкладки.
function layoutGroups() {
  TAB_GROUPS = TAB_GROUPS.filter((g) => g && g.id && tabs.some((t) => t.groupId === g.id));
  tabbar.querySelectorAll('.tab-group-chip').forEach((el) => el.remove());
  for (const g of TAB_GROUPS) {
    const members = tabs.filter((t) => t.groupId === g.id);
    const hex = GROUP_COLOR_HEX[g.color] || GROUP_COLOR_HEX.grey;
    members.forEach((t) => {
      t.element.classList.toggle('tg-hidden', !!g.collapsed);
      t.element.classList.add('grouped');
      t.element.style.setProperty('--tg-color', hex);
    });
    const chip = document.createElement('div');
    chip.className = 'tab-group-chip' + (g.collapsed ? ' collapsed' : '');
    chip.style.setProperty('--tg-color', hex);
    chip.title = g.name ? `Группа «${g.name}» · ${members.length}` : `Группа · ${members.length}`;
    chip.innerHTML =
      `<span class="tg-dot"></span>` +
      (!g.collapsed ? `<span class="tg-name">${escapeHtml(g.name || 'Группа')}</span>` : '') +
      `<span class="tg-count">${members.length}</span>`;
    chip.onclick = () => toggleGroupCollapse(g.id);
    chip.oncontextmenu = (e) => { e.preventDefault(); openGroupContext(g.id, e.clientX, e.clientY); };
    members[0].element.parentNode.insertBefore(chip, members[0].element);
  }
  tabs.forEach((t) => {
    if (!t.groupId) {
      t.element.classList.remove('grouped', 'tg-hidden');
      t.element.style.removeProperty('--tg-color');
    }
  });
}

function openGroupContext(gid, x, y) {
  const g = TAB_GROUPS.find((x2) => x2.id === gid);
  if (!g) return;
  tabContext.innerHTML = '';
  const items = [
    { text: 'Свернуть / развернуть группу', action: () => toggleGroupCollapse(gid) },
    { text: 'Переименовать группу…', action: () => renameGroupInternal(gid) },
    { text: 'Сменить цвет группы', action: () => cycleGroupColor(gid) },
    { sep: true },
    { text: 'Закрыть вкладки группы', action: () => closeGroupTabs(gid) },
    { text: 'Расформировать группу', action: () => dissolveGroup(gid) },
  ];
  items.forEach((it) => {
    if (it.sep) { const s = document.createElement('div'); s.className = 'tab-context-sep'; tabContext.appendChild(s); }
    else {
      const el = document.createElement('div');
      el.className = 'tab-context-item';
      if (it.svg) el.innerHTML = '<span style="width:16px;flex-shrink:0;display:inline-flex;">' + it.svg + '</span><span>' + escapeHtml(String(it.text)) + '</span>';
      else el.textContent = it.text;
      el.onclick = () => { tabContext.classList.remove('open'); it.action(); };
      tabContext.appendChild(el);
    }
  });
  tabContext.style.left = Math.min(x, window.innerWidth - 280) + 'px';
  tabContext.style.top = Math.min(y, window.innerHeight - 240) + 'px';
  tabContext.classList.add('open');
}

function scheduleTabClose(id, minutes) {
  if (TAB_TIMERS[id]) clearTimeout(TAB_TIMERS[id]);
  TAB_TIMERS[id] = setTimeout(() => {
    const tab = tabs.find((t) => t.id === id);
    if (tab) closeTab(id);
    delete TAB_TIMERS[id];
  }, minutes * 60 * 1000);
  API.showNotification({ title: 'Таймер вкладки', body: `Вкладка закроется через ${minutes} мин.` });
}
function cancelTabClose(id) {
  if (TAB_TIMERS[id]) { clearTimeout(TAB_TIMERS[id]); delete TAB_TIMERS[id]; }
}

function openTabNote(tab) {
  const existing = TAB_NOTES[tab.url] || '';
  showModal('Заметка на вкладку', `
    <input type="text" id="tn-input" placeholder="Короткая заметка" value="${escapeHtml(existing)}" style="margin-bottom:12px;">
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="modal-btn" id="tn-clear">Удалить</button>
      <button class="modal-btn" id="tn-save">Сохранить</button>
    </div>
  `);
  document.getElementById('tn-save').onclick = async () => {
    const v = document.getElementById('tn-input').value.trim();
    if (v) TAB_NOTES[tab.url] = v;
    else delete TAB_NOTES[tab.url];
    await API.saveTabNotes(TAB_NOTES);
    hideModal();
  };
  document.getElementById('tn-clear').onclick = async () => {
    delete TAB_NOTES[tab.url];
    await API.saveTabNotes(TAB_NOTES);
    hideModal();
  };
}

// ============================================================
//  PWA
// ============================================================
function openAsPwa(url, name) {
  if (!url || !url.startsWith('http')) return;
  API.pwaOpen({ url, name: name || url });
}
async function createPwaShortcut(url, name) {
  if (!url || !url.startsWith('http')) return;
  const res = await API.pwaCreateShortcut({ url, name: name || url });
  if (res && res.ok) showToast({ kind: 'success', title: 'Ярлык создан', body: res.path });
  else showToast({ kind: 'error', title: 'Не удалось создать ярлык' });
}

// ============================================================
//  ИСТОРИЯ / ЗАКЛАДКИ
// ============================================================
async function addHistory(url, title) {
  if (IS_PRIVATE) return; // инкогнито: историю не пишем
  if (!url || !url.startsWith('http')) return;
  if (HISTORY.length && HISTORY[HISTORY.length - 1].url === url) return;
  HISTORY.push({ title: title || url, url, ts: Date.now() });
  if (HISTORY.length > 2000) HISTORY.shift();
  await API.saveHistory(HISTORY);
}
function groupHistoryByDate(items) {
  const groups = {};
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today.getTime() - 86400000);
  const week = new Date(today.getTime() - 7 * 86400000);
  items.forEach((item) => {
    const t = item.ts ? new Date(item.ts) : null;
    let key = 'Старше';
    if (t) {
      const d = new Date(t); d.setHours(0, 0, 0, 0);
      if (d.getTime() === today.getTime()) key = 'Сегодня';
      else if (d.getTime() === yesterday.getTime()) key = 'Вчера';
      else if (d.getTime() >= week.getTime()) key = 'За 7 дней';
    }
    if (!groups[key]) groups[key] = [];
    groups[key].push(item);
  });
  return groups;
}
function showHistory() {
  if (IS_PRIVATE) { showPrivateInfo(); return; }
  const grouped = groupHistoryByDate(HISTORY.slice().reverse());
  const order = ['Сегодня', 'Вчера', 'За 7 дней', 'Старше'];
  let html = '<input type="text" id="hist-search" placeholder="Поиск по истории..." style="margin-bottom:12px;">';
  let inner = '<div class="modal-list" id="hist-list">';
  if (!HISTORY.length) inner += emptyStateHtml(SVG_EMPTY_HISTORY, 'Нет истории', 'Посещённые страницы появятся здесь.');
  order.forEach((key) => {
    if (!grouped[key] || !grouped[key].length) return;
    inner += `<div style="font-weight:700;color:#a855f7;padding:10px 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:0.5px;">${key}</div>`;
    grouped[key].forEach((item) => {
      const idx = HISTORY.findIndex((h) => h.url === item.url && h.ts === item.ts);
      inner += `<div class="modal-list-item hist-row" data-url="${escapeHtml(item.url)}" data-title="${escapeHtml(item.title)}" data-idx="${idx}">
        <div style="flex:1;min-width:0;">
          <div class="title">${escapeHtml(item.title)}</div>
          <div class="url">${escapeHtml(item.url)}</div>
        </div>
        <button class="modal-btn hist-del" data-idx="${idx}" style="padding:4px 10px;font-size:11px;">${MIC.close}</button>
      </div>`;
    });
  });
  inner += '</div>';
  html += inner;
  html += `<div style="margin-top:12px;display:flex;gap:8px;justify-content:space-between;">
    <div>
      <button class="modal-btn" id="hist-import-browser">Импорт из Chrome/Edge</button>
      <button class="modal-btn" id="hist-import-csv">Импорт CSV</button>
      <button class="modal-btn" id="hist-export-csv">Экспорт CSV</button>
    </div>
    <button class="modal-btn" id="hist-clear">Очистить всё</button>
  </div>`;
  showModal('История', html);

  modalBody.querySelectorAll('.hist-row').forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('button')) return;
      const t = currentTab(); if (t) loadInTab(t, el.dataset.url); hideModal();
    };
  });
  modalBody.querySelectorAll('.hist-del').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const i = parseInt(btn.dataset.idx, 10);
      if (!isNaN(i) && i >= 0) {
        HISTORY.splice(i, 1);
        await API.saveHistory(HISTORY);
        showHistory();
      }
    };
  });

  const searchInput = document.getElementById('hist-search');
  if (searchInput) searchInput.addEventListener('input', () => {
    const q = searchInput.value.toLowerCase();
    modalBody.querySelectorAll('.hist-row').forEach((el) => {
      const match = el.dataset.url.toLowerCase().includes(q) || el.dataset.title.toLowerCase().includes(q);
      el.style.display = match ? '' : 'none';
    });
  });

  document.getElementById('hist-clear').onclick = async () => {
    HISTORY = []; await API.saveHistory(HISTORY); hideModal();
  };
  document.getElementById('hist-export-csv').onclick = async () => { await API.historyExportCsv(HISTORY); };
  document.getElementById('hist-import-csv').onclick = async () => {
    const list = await API.historyImportCsv();
    if (Array.isArray(list) && list.length) {
      list.forEach((h) => HISTORY.push(h));
      await API.saveHistory(HISTORY);
      showHistory();
    }
  };
  document.getElementById('hist-import-browser').onclick = async () => {
    const res = await API.importBrowserHistory();
    if (res && res.ok && Array.isArray(res.urls)) {
      res.urls.forEach((h) => {
        if (typeof h === 'string') HISTORY.push({ url: h, title: h, ts: Date.now() });
        else HISTORY.push(h);
      });
      await API.saveHistory(HISTORY);
      showHistory();
    } else {
      showToast({ kind: 'error', title: 'Импорт не удался', body: 'Причина: ' + (res ? res.reason : 'неизвестно') });
    }
  };
}

async function addBookmark() {
  const t = currentTab();
  if (!t || !t.url || !t.url.startsWith('http')) return;
  if (BOOKMARKS.some((b) => b.url === t.url)) return;
  BOOKMARKS.push({ title: t.title, url: t.url, folder: '' });
  await API.saveBookmarks(BOOKMARKS);
  renderBookmarksBar();
  updateUrlStar(t.url);
  popUrlStar();
  UMO_SOUNDS.bookmark();
  showToast({ kind: 'success', title: 'Добавлено в закладки', body: t.title });
}

function setupUrlStar() {
  if (!urlStarEl) urlStarEl = document.getElementById('url-star');
  if (!urlStarEl) return;
  urlStarEl.onclick = () => {
    const t = currentTab();
    if (!t || !t.url || !t.url.startsWith('http')) return;
    if (BOOKMARKS.some((b) => b.url === t.url)) {
      BOOKMARKS = BOOKMARKS.filter((b) => b.url !== t.url);
      API.saveBookmarks(BOOKMARKS);
      renderBookmarksBar();
      updateUrlStar(t.url);
      popUrlStar();
      UMO_SOUNDS.tabClose();
      showToast({ kind: 'info', title: 'Удалено из закладок', body: t.title });
    } else {
      addBookmark();
    }
  };
}

function showBookmarks() {
  const folders = new Set(['']);
  BOOKMARKS.forEach((b) => { if (b.folder) folders.add(b.folder); });
  const folderList = Array.from(folders);
  let currentFolder = '';

  const renderTree = () => {
    let html = '<div style="display:flex;gap:16px;min-height:400px;">';
    html += '<div style="width:180px;flex-shrink:0;border-right:1px solid rgba(255,255,255,0.08);padding-right:10px;">';
    folderList.forEach((f) => {
      const label = f || 'Все закладки';
      const active = f === currentFolder ? 'background:linear-gradient(90deg,#7c3aed,#ec4899);color:#fff;' : '';
      html += `<div class="bm-folder-item" data-folder="${escapeHtml(f)}"
        style="padding:8px 12px;border-radius:8px;cursor:pointer;margin-bottom:4px;font-size:13px;${active}">
        ${MIC.folder} <span style="opacity:.75">${escapeHtml(label)}</span>
      </div>`;
    });
    html += `<div class="bm-folder-new" style="padding:8px 12px;border-radius:8px;cursor:pointer;margin-top:8px;font-size:12px;color:#a855f7;border:1px dashed rgba(168,85,247,0.4);text-align:center;">+ Новая папка</div>`;
    html += '</div>';
    html += '<div style="flex:1;min-width:0;">';
    html += '<input type="text" id="bm-search" placeholder="Поиск по закладкам..." style="margin-bottom:10px;">';
    const items = BOOKMARKS.filter((b) => !currentFolder || b.folder === currentFolder);
    if (!items.length) html += '<div style="color:#83839a;padding:12px;">Закладок нет</div>';
    else items.forEach((item) => {
      const realIndex = BOOKMARKS.indexOf(item);
      html += `<div class="modal-list-item bm-row" data-url="${escapeHtml(item.url)}" data-index="${realIndex}">
        <div style="flex:1;min-width:0;">
          <div class="title">${escapeHtml(item.title || item.url)}</div>
          <div class="url">${escapeHtml(item.url)} ${item.folder ? '· ' + MIC.folder + ' ' + escapeHtml(item.folder) : ''}</div>
        </div>
        <div style="display:flex;gap:4px;flex-shrink:0;">
          <button class="modal-btn bm-move" data-index="${realIndex}" style="padding:4px 10px;font-size:11px;">${MIC.folder}</button>
          <button class="modal-btn bm-del" data-index="${realIndex}" style="padding:4px 10px;font-size:11px;">${MIC.close}</button>
        </div>
      </div>`;
    });
    html += '</div></div>';
    html += `<div style="margin-top:14px;display:flex;gap:8px;justify-content:space-between;">
      <div><button class="modal-btn" id="bm-import">Импорт</button><button class="modal-btn" id="bm-export">Экспорт</button></div>
      <button class="modal-btn" id="bm-add">${MIC.plus} Добавить</button>
    </div>`;
    modalBody.innerHTML = html;
    bindTree();
  };

  const bindTree = () => {
    modalBody.querySelectorAll('.bm-folder-item').forEach((el) => {
      el.onclick = () => { currentFolder = el.dataset.folder; renderTree(); };
    });
    const newFolder = modalBody.querySelector('.bm-folder-new');
    if (newFolder) newFolder.onclick = async () => {
      const name = await askPrompt('Название папки:', 'Новая папка');
      if (!name) return;
      folderList.push(name); currentFolder = name; renderTree();
    };
    modalBody.querySelectorAll('.bm-row').forEach((el) => {
      el.onclick = (e) => { if (e.target.closest('button')) return; const t = currentTab(); if (t) loadInTab(t, el.dataset.url); hideModal(); };
    });
    modalBody.querySelectorAll('.bm-del').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        BOOKMARKS.splice(parseInt(btn.dataset.index, 10), 1);
        await API.saveBookmarks(BOOKMARKS);
        renderBookmarksBar(); renderTree();
      };
    });
    modalBody.querySelectorAll('.bm-move').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const i = parseInt(btn.dataset.index, 10);
        const name = await askPrompt('В какую папку переместить?', 'Имя папки (пусто = без папки)', BOOKMARKS[i].folder || '');
        if (name === null) return;
        BOOKMARKS[i].folder = name;
        await API.saveBookmarks(BOOKMARKS);
        renderBookmarksBar();
        if (!folderList.includes(name)) folderList.push(name);
        renderTree();
      };
    });
    const searchInput = document.getElementById('bm-search');
    if (searchInput) searchInput.addEventListener('input', () => {
      const q = searchInput.value.toLowerCase();
      modalBody.querySelectorAll('.bm-row').forEach((el) => {
        const t = el.querySelector('.title').textContent.toLowerCase();
        const u = el.dataset.url.toLowerCase();
        el.style.display = (t.includes(q) || u.includes(q)) ? '' : 'none';
      });
    });
    const addBtn = document.getElementById('bm-add');
    if (addBtn) addBtn.onclick = async () => {
      const title = await askPrompt('Название закладки:', 'Например: GitHub');
      if (!title) return;
      const url = await askPrompt('Адрес (https://...):', 'https://');
      if (!url) return;
      const finalUrl = url.startsWith('http') ? url : 'https://' + url;
      BOOKMARKS.push({ title, url: finalUrl, folder: currentFolder || '' });
      await API.saveBookmarks(BOOKMARKS);
      renderBookmarksBar(); renderTree();
    };
    const importBtn = document.getElementById('bm-import');
    if (importBtn) importBtn.onclick = async () => {
      const list = await API.bookmarksImport();
      if (Array.isArray(list) && list.length) {
        list.forEach((b) => { if (!BOOKMARKS.some((x) => x.url === b.url)) BOOKMARKS.push({ title: b.title, url: b.url, folder: currentFolder || '' }); });
        await API.saveBookmarks(BOOKMARKS);
        renderBookmarksBar(); renderTree();
      }
    };
    const exportBtn = document.getElementById('bm-export');
    if (exportBtn) exportBtn.onclick = async () => { await API.bookmarksExport(BOOKMARKS); };
  };
  showModal('Закладки', '<div id="bm-container"></div>');
  renderTree();
}

// Линия прогресса загрузки страницы (fake-trickle, как в Chrome)
let pageProgressTimer = null;
let pageProgressPct = 0;
let pageProgressEl = null;

function getPageProgressEl() {
  if (!pageProgressEl) pageProgressEl = document.getElementById('page-progress');
  return pageProgressEl;
}

function startPageProgress() {
  const el = getPageProgressEl();
  if (!el) return;
  clearInterval(pageProgressTimer);
  el.classList.remove('fin');
  el.classList.add('on');
  pageProgressPct = 8;
  const bar = el.firstElementChild;
  if (bar) bar.style.width = '8%';
  pageProgressTimer = setInterval(() => {
    pageProgressPct += (88 - pageProgressPct) * 0.09;
    if (bar) bar.style.width = pageProgressPct + '%';
  }, 200);
}

function finishPageProgress() {
  const el = getPageProgressEl();
  if (!el) return;
  clearInterval(pageProgressTimer);
  pageProgressTimer = null;
  el.classList.add('fin');
  setTimeout(() => {
    el.classList.remove('on', 'fin');
    const bar = el.firstElementChild;
    if (bar) bar.style.width = '0%';
  }, 380);
}

// Тонкая линия загрузки под адресной строкой: живёт только у активной вкладки
let urlProgressTimer = null;
let urlProgressPct = 0;
const urlProgressByTab = Object.create(null);

function setUrlProgressWidth(pct) {
  if (!urlProgress) return;
  urlProgressPct = Math.max(0, Math.min(100, pct));
  const bar = urlProgress.firstElementChild;
  if (bar) bar.style.width = urlProgressPct + '%';
}
function startUrlProgress(id) {
  if (!urlProgress) return;
  clearInterval(urlProgressTimer);
  const known = (id != null && typeof urlProgressByTab[id] === 'number') ? urlProgressByTab[id] : 8;
  if (id != null) urlProgressByTab[id] = known;
  urlProgress.classList.remove('fin');
  urlProgress.classList.add('on');
  setUrlProgressWidth(known);
  urlProgressTimer = setInterval(() => {
    const next = Math.min(92, urlProgressPct + (92 - urlProgressPct) * 0.08);
    setUrlProgressWidth(next);
    if (id != null) urlProgressByTab[id] = next;
  }, 220);
}
function updateUrlProgress(p, id) {
  const pct = p <= 1 ? p * 100 : p;
  setUrlProgressWidth(pct);
  if (id != null) urlProgressByTab[id] = urlProgressPct;
}
function finishUrlProgress(id) {
  if (!urlProgress) return;
  clearInterval(urlProgressTimer);
  urlProgressTimer = null;
  if (id != null) urlProgressByTab[id] = 100;
  setUrlProgressWidth(100);
  urlProgress.classList.add('fin');
  const el = urlProgress;
  setTimeout(() => {
    if (!el.classList.contains('fin')) return;
    el.classList.remove('on', 'fin');
    setUrlProgressWidth(0);
    if (id != null) delete urlProgressByTab[id];
  }, 360);
}
function hideUrlProgress() {
  if (!urlProgress) return;
  clearInterval(urlProgressTimer);
  urlProgressTimer = null;
  urlProgress.classList.remove('on', 'fin');
  setUrlProgressWidth(0);
}
function syncUrlProgressForActiveTab() {
  const tab = currentTab();
  if (!tab || !tab.loading) { hideUrlProgress(); return; }
  startUrlProgress(tab.id);
}

// Бейдж активных загрузок на иконке
function updateDlBadge() {
  const el = document.getElementById('dl-badge');
  if (!el) return;
  const actives = Array.from(ACTIVE_DL.values()).filter((x) => x.state === 'downloading');
  if (!actives.length) {
    el.classList.remove('on');
    return;
  }
  const last = actives[actives.length - 1];
  const pct = last.total ? Math.min(99, Math.round((last.received / last.total) * 100)) : '…';
  el.textContent = actives.length > 1 ? String(actives.length) : pct;
  el.classList.add('on');
}

// Превью вкладки при наведении
let tabPreviewEl = null;
let tabPreviewTimer = null;
let tabPreviewFor = null;

function getTabPreviewEl() {
  if (!tabPreviewEl) {
    tabPreviewEl = document.createElement('div');
    tabPreviewEl.className = 'tab-preview';
    tabPreviewEl.innerHTML = '<img class="tp-shot" alt="" src=""><div class="tp-head"><img class="tp-fav" alt="" style="display:none;"><div class="tp-title"></div></div><div class="tp-url"></div>';
    document.body.appendChild(tabPreviewEl);
  }
  return tabPreviewEl;
}

function cancelTabPreview() {
  clearTimeout(tabPreviewTimer);
  tabPreviewTimer = null;
  tabPreviewFor = null;
  if (tabPreviewEl) tabPreviewEl.classList.remove('show');
}

function queueTabPreview(tab) {
  cancelTabPreview();
  tabPreviewFor = tab.id;
  tabPreviewTimer = setTimeout(async () => {
    if (!tab || tabPreviewFor !== tab.id) return;
    const el = getTabPreviewEl();
    const isWeb = /^(https?|file):/.test(tab.url || '');
    const titleEl = el.querySelector('.tp-title');
    const urlEl = el.querySelector('.tp-url');
    const favEl = el.querySelector('.tp-fav');
    const shotEl = el.querySelector('.tp-shot');
    titleEl.textContent = tab.title || 'Новая вкладка';
    const host = hostOfUrl(tab.url || '');
    urlEl.textContent = host || (tab.url || '');
    if (tab.faviconEl && tab.faviconEl.src && tab.faviconEl.style.display !== 'none' && typeof tab.faviconEl.src === 'string' && tab.faviconEl.src.startsWith('data:image')) {
      favEl.src = tab.faviconEl.src;
      favEl.style.display = '';
    } else {
      favEl.style.display = 'none';
    }
    // Скриншот страницы — если открыта реальная страница
    shotEl.removeAttribute('src');
    if (isWeb && !tab.deferred && !tab.loading && tab.webview && typeof tab.webview.capturePage === 'function') {
      try {
        const img = await tab.webview.capturePage();
        const url = img ? img.toDataURL() : '';
        if (url && tabPreviewFor === tab.id) shotEl.src = url;
      } catch { }
    } else {
      shotEl.src = '';
    }
    if (tabPreviewFor !== tab.id || tab._closing) return;
    const rect = tab.element.getBoundingClientRect();
    const top = Math.min(window.innerHeight - 260, rect.bottom + 10);
    const left = Math.min(window.innerWidth - 268, Math.max(6, rect.left));
    el.style.top = Math.max(6, top) + 'px';
    el.style.left = left + 'px';
    el.classList.add('show');
  }, 420);
}

function toggleFocusMode() {
  const on = document.body.classList.toggle('focus-mode');
  showToast({ kind: 'info', title: on ? 'Фокус-режим' : 'Обычный режим', body: on ? 'Вкладки и закладки скрыты · Ctrl+Shift+F — вернуться' : '' });
}

// Тихие интерфейсные звуки (WebAudio, без файлов)
const UMO_SOUNDS = (() => {
  let ctx = null;
  function ensure() {
    if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { } }
    return ctx;
  }
  function tone(freq, dur, type, gainV, delay) {
    if (SETTINGS.ui_sounds !== true) return;
    const c = ensure();
    if (!c) return;
    if (c.state === 'suspended') c.resume().catch(() => { });
    try {
      const o = c.createOscillator();
      const g = c.createGain();
      const t0 = c.currentTime + (delay || 0);
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(gainV || 0.05, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(c.destination);
      o.start(t0);
      o.stop(t0 + dur + 0.05);
    } catch { }
  }
  return {
    tabOpen: () => tone(523, 0.09, 'sine', 0.035),
    tabClose: () => tone(330, 0.08, 'sine', 0.03),
    done: () => { tone(659, 0.09, 'sine', 0.045); tone(880, 0.16, 'sine', 0.04, 0.09); },
    bookmark: () => { tone(784, 0.08, 'triangle', 0.035); tone(1047, 0.13, 'triangle', 0.03, 0.08); },
  };
})();

// Акцентный цвет интерфейса
const ACCENTS = {
  violet: { name: 'Фиолетовый (по умолчанию)', a: '#7c3aed', b: '#ec4899' },
  blue: { name: 'Синий', a: '#2563eb', b: '#38bdf8' },
  green: { name: 'Зелёный', a: '#16a34a', b: '#4ade80' },
  red: { name: 'Красный', a: '#dc2626', b: '#f87171' },
  orange: { name: 'Оранжевый', a: '#ea580c', b: '#fbbf24' },
  teal: { name: 'Бирюзовый', a: '#0d9488', b: '#2dd4bf' },
  pink: { name: 'Розовый', a: '#db2777', b: '#f472b6' },
};

function applyAccent() {
  const acc = ACCENTS[SETTINGS.accent] || ACCENTS.violet;
  document.documentElement.style.setProperty('--umo-accent', acc.a);
  document.documentElement.style.setProperty('--umo-accent2', acc.b);
}

// ============================================================
//  ЗАГРУЗКИ (пузырь в стиле Chrome)
// ============================================================
let dlBubble = null;
let dlOverlay = null;
const ACTIVE_DL = new Map(); // filename -> {path, received, total, speed, state, lastB, lastT}
let dlPageRefreshTimer = null;

function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let v = n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return (i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + units[i];
}

function hostOfUrl(u) {
  try { return new URL(u).hostname.replace(/^www\./, '') || u; } catch { return ''; }
}

const dlNativeIconCache = new Map();
const dlFileExistsCache = new Map();
function dlExtIconHtml(name, filePath = '') {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  const ext = m ? m[1] : '';
  const COLORS = {
    exe: '#c04541', msi: '#c04541', bat: '#c04541', cmd: '#c04541', scr: '#c04541',
    zip: '#d08a2e', rar: '#d08a2e', '7z': '#d08a2e', gz: '#d08a2e', tar: '#d08a2e',
    pdf: '#e2574c', doc: '#3b7bbf', docx: '#3b7bbf', rtf: '#3b7bbf', odt: '#3b7bbf',
    xls: '#2e8b57', xlsx: '#2e8b57', csv: '#2e8b57', ppt: '#d35450', pptx: '#d35450',
    txt: '#7ba05b', md: '#7ba05b', log: '#7ba05b',
    mp3: '#9b59b6', wav: '#9b59b6', flac: '#9b59b6', ogg: '#9b59b6',
    mp4: '#8e44ad', mkv: '#8e44ad', avi: '#8e44ad', mov: '#8e44ad', webm: '#2980b9',
    jpg: '#16a085', jpeg: '#16a085', png: '#16a085', gif: '#16a085', webp: '#16a085', bmp: '#16a085',
    iso: '#8395a7', img: '#8395a7'
  };
  let bg = COLORS[ext.toLowerCase()];
  if (!bg) {
    let h = 0;
    for (let i = 0; i < ext.length; i++) h = (h * 31 + ext.charCodeAt(i)) % 360;
    bg = 'hsl(' + h + ',42%,42%)';
  }
  return `<div class="dl-icon" data-file-icon-path="${escapeHtml(filePath)}" style="background:${bg}">${escapeHtml((ext || 'file').slice(0, 4))}</div>`;
}

function hydrateDownloadIcons(root) {
  if (!root || !API.downloadFileIcon) return;
  root.querySelectorAll('.dl-icon[data-file-icon-path]:not([data-icon-requested])').forEach((el) => {
    const filePath = el.dataset.fileIconPath;
    if (!filePath) return;
    el.dataset.iconRequested = 'true';
    const apply = (src) => {
      if (!src || !src.startsWith('data:image/')) return;
      const img = document.createElement('img');
      img.alt = '';
      img.src = src;
      el.replaceChildren(img);
      el.classList.add('has-native-icon');
    };
    if (dlNativeIconCache.has(filePath)) { apply(dlNativeIconCache.get(filePath)); return; }
    API.downloadFileIcon(filePath).then((src) => {
      dlNativeIconCache.set(filePath, src || '');
      if (el.isConnected) apply(src);
    }).catch(() => {});
  });
}

const SVG_DL_OPEN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6H6v-6"/><path d="M12 17V3"/><path d="M7 8l5-5 5 5"/></svg>';
const SVG_DL_PAUSE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5v14M16 5v14"/></svg>';
const SVG_DL_RESUME = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5.5l11 6.5-11 6.5z"/></svg>';
const SVG_DL_CANCEL = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const SVG_DL_FOLDER = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';

function dlRowHtml(item) {
  const live = ACTIVE_DL.get(item.id);
  const inFlight = live?.state === 'downloading';
  const failed = item.state === 'interrupted' || item.state === 'cancelled';
  const pathSafe = escapeHtml(item.path || '');
  const nameSafe = escapeHtml(item.filename);
  let subHtml, barHtml = '';
  if (inFlight) {
    const pct = live.total ? Math.min(100, Math.round((live.received / live.total) * 100)) : 0;
    const parts = [];
    if (live.interrupted) parts.push('Связь прервана');
    else if (live.paused) parts.push('Пауза');
    if (live.total) parts.push(`${fmtBytes(live.received)} из ${fmtBytes(live.total)}`);
    else if (live.received) parts.push(fmtBytes(live.received));
    if (live.speed) parts.push(fmtBytes(live.speed) + '/с');
    subHtml = `<div class="dl-sub">${pct ? `${pct}% · ` : ''}${escapeHtml(parts.join(' · '))}</div>
      <div class="dl-bar-track"><div class="dl-bar${live.total ? '' : ' indet'}" style="width:${pct}%"></div></div>`;
  } else if (failed) {
    subHtml = `<div class="dl-sub dl-err">${item.state === 'cancelled' ? 'Отменено' : 'Загрузка прервана'}</div>`;
  } else {
    const host = hostOfUrl(item.url || '');
    const size = item.size ? fmtBytes(item.size) : '';
    subHtml = `<div class="dl-sub">${escapeHtml([host, size].filter(Boolean).join(' · ') || 'Файл')}</div>`;
  }
  return `<div class="dl-row${inFlight ? ' in-flight' : ''}${inFlight && live.paused ? ' paused' : ''}" data-path="${pathSafe}"${item.id ? ` data-dlid="${escapeHtml(item.id)}"` : ''} title="${pathSafe}">
    ${dlExtIconHtml(item.filename, item.path)}
    <div class="dl-meta">
      <div class="dl-name">${nameSafe}</div>
      ${subHtml}
    </div>
    ${inFlight
      ? `<div class="dl-actions">
      <button class="dl-act dl-toggle" ${live.interrupted && !live.canResume ? 'disabled' : ''} title="${live.paused || live.interrupted ? 'Продолжить' : 'Пауза'}">${live.paused || live.interrupted ? SVG_DL_RESUME : SVG_DL_PAUSE}</button>
      <button class="dl-act dl-stop" title="Отменить">${SVG_DL_CANCEL}</button>
      </div>`
      : `<div class="dl-actions">
      ${failed ? (/^https?:\/\//i.test(item.url || '') ? `<button class="dl-act dl-retry" title="Скачать заново">${SVG_DL_RESUME}</button>` : '') : `<button class="dl-act dl-open" title="Открыть">${SVG_DL_OPEN}</button>`}
      <button class="dl-act dl-folder" title="Показать в папке">${SVG_DL_FOLDER}</button>
    </div>`}
  </div>`;
}

function renderDlList() {
  if (!dlBubble) return;
  const list = dlBubble.querySelector('.dl-list');
  if (!list) return;
  if (!DOWNLOAD_HISTORY.length) {
    list.innerHTML = emptyStateHtml(SVG_EMPTY_DOWNLOADS, 'Нет загрузок', 'Скачанные файлы появятся здесь.');
  } else {
    list.innerHTML = DOWNLOAD_HISTORY.slice().reverse().map(dlRowHtml).join('');
    hydrateDownloadIcons(list);
    list.querySelectorAll('.dl-row').forEach((row) => {
      const openBtn = row.querySelector('.dl-open');
      const folderBtn = row.querySelector('.dl-folder');
      const p = row.dataset.path;
      const openIt = async () => {
        const exists = await API.fileExists(p);
        if (!exists) { await API.showItemInFolder(p); return; }
        const res = await API.openPath(p);
        if (res && !res.ok) showToast({ kind: 'error', title: 'Не удалось открыть файл' });
      };
      const toggleBtn = row.querySelector('.dl-toggle');
      const stopBtn = row.querySelector('.dl-stop');
      if (toggleBtn) toggleBtn.onclick = async (e) => {
        e.stopPropagation();
        try { const live = ACTIVE_DL.get(row.dataset.dlid); if (live && (live.paused || live.interrupted)) await API.dlResume(live.id); else await API.dlPause(row.dataset.dlid); } catch { }
      };
      if (stopBtn) stopBtn.onclick = async (e) => {
        e.stopPropagation();
        try { await API.dlCancel(row.dataset.dlid); } catch { }
      };
      if (openBtn) openBtn.onclick = (e) => { e.stopPropagation(); openIt(); };
      if (folderBtn) folderBtn.onclick = async (e) => {
        e.stopPropagation();
        const res = p ? await API.showItemInFolder(p) : null;
        if (res && !res.ok) showToast({ kind: 'error', title: 'Файл не найден' });
      };
      if (openBtn) row.onclick = openIt;
      const retryBtn = row.querySelector('.dl-retry');
      if (retryBtn) retryBtn.onclick = async () => {
        retryBtn.disabled = true;
        if (!await API.dlRetry(row.dataset.dlid).catch(() => false)) {
          showToast({ kind: 'error', title: 'Не удалось повторить загрузку' });
          retryBtn.disabled = false;
        }
      };
    });
  }
  const countEl = dlBubble.querySelector('.dl-count');
  if (countEl) countEl.textContent = DOWNLOAD_HISTORY.length ? String(DOWNLOAD_HISTORY.length) : '';
}

function closeDlBubble() {
  if (!dlBubble) { if (dlOverlay) dlOverlay.remove(); return; }
  const b = dlBubble;
  const o = dlOverlay;
  b.classList.add('closing');
  if (o) o.classList.add('closing');
  dlBubble = null;
  dlOverlay = null;
  document.removeEventListener('keydown', dlEscHandler);
  setTimeout(() => { b.remove(); if (o) o.remove(); }, 170);
}

function dlEscHandler(e) { if (e.key === 'Escape') closeDlBubble(); }

// ====== Попап профиля: переключение профилей + вход в аккаунты ======
let profBubble = null;
let profOverlay = null;
function profEscHandler(e) { if (e.key === 'Escape') closeProfileBubble(); }
function closeProfileBubble() {
  if (!profBubble) return;
  const b = profBubble; const o = profOverlay;
  b.classList.add('closing');
  if (o) o.classList.add('closing');
  profBubble = null;
  profOverlay = null;
  document.removeEventListener('keydown', profEscHandler);
  setTimeout(() => { b.remove(); if (o) o.remove(); }, 170);
}
function openProfileBubble() {
  if (profBubble) { closeProfileBubble(); return; }
  const anchor = document.getElementById('btn-profile');
  const rect = anchor ? anchor.getBoundingClientRect() : { top: 48, right: window.innerWidth - 16 };
  profOverlay = document.createElement('div');
  profOverlay.className = 'dl-overlay';
  profOverlay.addEventListener('click', closeProfileBubble);
  profBubble = document.createElement('div');
  profBubble.className = 'dl-bubble prof-bubble';
  const top = Math.min(rect.bottom + 8, window.innerHeight - 80);
  profBubble.style.top = Math.max(8, top) + 'px';
  profBubble.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';
  profBubble.innerHTML = `
    <div class="dl-bubble-head"><span>Профиль</span></div>
    <div class="prof-list" style="display:flex;flex-direction:column;gap:2px;padding:6px 8px 4px 8px;"></div>
    <div class="dl-bubble-foot"><button class="dl-clear" id="prof-new">Новый профиль…</button></div>`;
  document.body.appendChild(profOverlay);
  document.body.appendChild(profBubble);
  const list = profBubble.querySelector('.prof-list');
  const addRow = (text, action, active) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:9px;font-size:13.5px;cursor:pointer;white-space:nowrap;background:' + (active ? 'rgba(140,120,255,0.16)' : 'transparent');
    row.textContent = text;
    row.onmouseenter = () => { if (!active) row.style.background = 'rgba(255,255,255,0.07)'; };
    row.onmouseleave = () => { if (!active) row.style.background = 'transparent'; };
    row.onclick = action;
    list.appendChild(row);
  };
  const cur = SETTINGS.profile || 'default';
  (SETTINGS.profiles || []).forEach((p) => {
    addRow((p.id === cur ? '●  ' : '○  ') + p.name, async () => {
      closeProfileBubble();
      if (p.id !== cur) await switchProfile(p.id);
    }, p.id === cur);
  });
  addRow('Войти в Google-аккаунт', () => { closeProfileBubble(); createTab('https://accounts.google.com/'); });
  addRow('Войти в Яндекс', () => { closeProfileBubble(); createTab('https://passport.yandex.ru/'); });
  addRow('Импорт из браузера…', () => { closeProfileBubble(); showImportBrowser(); });
  profBubble.querySelector('#prof-new').onclick = () => { closeProfileBubble(); createProfile(); };
  document.addEventListener('keydown', profEscHandler);
}

// ====== Щит: счётчик заблокированной рекламы на иконке + попап ======
function openDlBubble() {
  closeDlBubble();
  const anchor = document.getElementById('btn-downloads');
  const rect = anchor ? anchor.getBoundingClientRect() : { top: 48, right: window.innerWidth - 16 };
  dlOverlay = document.createElement('div');
  dlOverlay.className = 'dl-overlay';
  dlOverlay.addEventListener('click', closeDlBubble);
  dlBubble = document.createElement('div');
  dlBubble.className = 'dl-bubble';
  const top = Math.min(rect.bottom + 8, window.innerHeight - 80);
  dlBubble.style.top = Math.max(8, top) + 'px';
  dlBubble.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';
  dlBubble.innerHTML = `
    <div class="dl-bubble-head"><span>Загрузки</span><span class="dl-count" style="color:#7c8397;font-size:12px;font-weight:500;"></span></div>
    <div class="dl-list"></div>
    <div class="dl-bubble-foot"><button class="dl-open-page">Открыть страницу загрузок</button><button class="dl-clear">Очистить список</button></div>`;
  document.body.appendChild(dlOverlay);
  document.body.appendChild(dlBubble);
  renderDlList();
  dlBubble.querySelector('.dl-open-page').onclick = () => { closeDlBubble(); showDownloadsPage(); };
  dlBubble.querySelector('.dl-clear').onclick = async () => {
    ACTIVE_DL.clear();
    DOWNLOAD_HISTORY = [];
    await API.saveDownloads(DOWNLOAD_HISTORY);
    renderDlList();
    updateDlBadge();
    showToast({ kind: 'info', title: 'Список загрузок очищен' });
  };
  document.addEventListener('keydown', dlEscHandler);
}

function updateDownloadPanel(d, done = false) {
  if (!d || !d.filename) return;
  const now = Date.now();
  const Key = d.id || d.filename;
  let e = ACTIVE_DL.get(Key) || {};
  if (!done && d.received > (e.lastB || 0) && e.lastT && !e.paused) {
    e.speed = ((d.received - e.lastB) / Math.max(1, now - e.lastT)) * 1000;
  }
  e.id = d.id || e.id || null;
  e.received = d.received || e.received || 0;
  e.total = d.total || e.total || 0;
  if (d.path) e.path = d.path;
  e.interrupted = d.state === 'interrupted';
  e.canResume = !!d.canResume;
  if (done) {
    e.state = d.state === 'interrupted' ? 'failed' : (d.state === 'cancelled' ? 'cancelled' : 'done');
    ACTIVE_DL.delete(Key);
  } else {
    e.state = 'downloading';
    e.paused = !!d.paused;
    e.lastB = d.received || 0;
    e.lastT = now;
    ACTIVE_DL.set(Key, e);
  }
  if (dlBubble) renderDlList();
  if (dlPageRefreshTimer) clearTimeout(dlPageRefreshTimer);
  dlPageRefreshTimer = setTimeout(() => {
    dlPageRefreshTimer = null;
    for (const tab of tabs) if (tab.downloadsPage && tab.refreshDownloads) tab.refreshDownloads();
  }, 250);
  updateDlBadge();
}

function showDownloads() { openDlBubble(); }

// Открывает внутреннюю страницу в отдельной вкладке, как browser://downloads/.
function showDownloadsPage() {
  closeDlBubble();
  const tab = createTab(DOWNLOADS_URL);
  return tab?.downloadsReady;
}

async function renderDownloadsPage(tab) {
  const page = tab.downloadsPage;
  page.innerHTML = `
    <div class="downloads-layout">
      <aside class="downloads-sidebar">
        <label class="downloads-side-search"><span aria-hidden="true">⌕</span><input class="downloads-search" type="search" placeholder="Поиск" autocomplete="off"></label>
        <nav class="downloads-months" aria-label="Месяцы загрузок"></nav>
        <div class="downloads-sidebar-footer">
          <button class="downloads-folder" type="button">Открыть папку</button>
          <button class="downloads-hide-completed" type="button">Скрыть загруженные</button>
        </div>
      </aside>
      <main class="downloads-content">
        <header class="downloads-content-header">
          <h1 class="downloads-heading">Загрузки</h1>
          <div class="downloads-content-actions">
            <span class="downloads-page-count"></span>
            <button class="downloads-refresh" type="button" title="Обновить список">Обновить</button>
            <button class="downloads-clear" type="button">Очистить список</button>
          </div>
        </header>
        <section class="downloads-page-list" aria-label="Список загрузок"></section>
      </main>
    </div>`;
  const holder = page.querySelector('.downloads-page-list');
  const search = page.querySelector('.downloads-search');
  const count = page.querySelector('.downloads-page-count');
  const monthsNav = page.querySelector('.downloads-months');
  const heading = page.querySelector('.downloads-heading');
  const hideButton = page.querySelector('.downloads-hide-completed');
  let list = [];
  let selectedMonth = '';
  let hideCompleted = false;
  try { list = asArray(await API.loadDownloads()); } catch { }
  if (!page.isConnected) return;

  const dateOf = (item) => {
    const date = item.started ? new Date(item.started) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
  };
  const monthKey = (date) => date ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}` : 'unknown';
  const monthName = (date) => {
    if (!date) return 'Без даты';
    const value = new Intl.DateTimeFormat('ru-RU', { month: 'long' }).format(date);
    return value.charAt(0).toLocaleUpperCase('ru-RU') + value.slice(1);
  };
  const dayName = (date) => date ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(date) : 'Без даты';
  const filesLabel = (n) => {
    const n10 = n % 10, n100 = n % 100;
    return n10 === 1 && n100 !== 11 ? 'файл' : n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14) ? 'файла' : 'файлов';
  };
  const isComplete = (item) => !item.active && !['interrupted', 'cancelled', 'progressing'].includes(item.state);
  const rebuildMonths = () => {
    const months = new Map();
    for (const item of list) {
      const date = dateOf(item);
      const key = monthKey(date);
      if (!months.has(key)) months.set(key, { key, date, label: monthName(date) });
    }
    const entries = Array.from(months.values()).sort((a, b) => {
      if (!a.date) return 1;
      if (!b.date) return -1;
      return b.date - a.date;
    });
    const monthCounts = new Map();
    entries.forEach((entry) => {
      if (entry.date) monthCounts.set(entry.date.getMonth(), (monthCounts.get(entry.date.getMonth()) || 0) + 1);
    });
    entries.forEach((entry) => {
      if (entry.date && monthCounts.get(entry.date.getMonth()) > 1) entry.label += ` ${entry.date.getFullYear()}`;
    });
    if (!selectedMonth || !entries.some((m) => m.key === selectedMonth)) selectedMonth = entries[0]?.key || '';
    monthsNav.innerHTML = entries.map((m) => `<button class="downloads-month${m.key === selectedMonth ? ' active' : ''}" data-month="${escapeHtml(m.key)}" type="button">${escapeHtml(m.label)}</button>`).join('');
    monthsNav.querySelectorAll('.downloads-month').forEach((button) => {
      button.onclick = () => { selectedMonth = button.dataset.month; render(); };
    });
  };
  const openItem = async (item) => {
    const p = item && item.path;
    if (!p) return;
    try {
      const exists = await API.fileExists(p);
      if (!exists) { await API.showItemInFolder(p); return; }
      const res = await API.openPath(p);
      if (res && !res.ok) showToast({ kind: 'error', title: 'Не удалось открыть файл' });
    } catch { }
  };
  const render = () => {
    rebuildMonths();
    const q = (search.value || '').trim().toLowerCase();
    let rows = list.filter((d) => !hideCompleted || !isComplete(d));
    if (q) {
      rows = rows.filter((d) => [d.filename, d.path, d.url, hostOfUrl(d.url || '')].some((v) => String(v || '').toLowerCase().includes(q)));
      heading.textContent = 'Результаты поиска';
    } else {
      rows = rows.filter((d) => monthKey(dateOf(d)) === selectedMonth);
      const selectedDate = rows.map(dateOf).find(Boolean);
      heading.textContent = selectedDate ? monthName(selectedDate) : (selectedMonth === 'unknown' ? 'Без даты' : 'Загрузки');
    }
    count.textContent = `${rows.length} ${filesLabel(rows.length)}`;
    hideButton.textContent = hideCompleted ? 'Показать загруженные' : 'Скрыть загруженные';
    holder.innerHTML = '';
    if (!rows.length) {
      holder.innerHTML = `<div class="downloads-empty">${SVG_EMPTY_DOWNLOADS}<strong>${q ? 'Ничего не найдено' : 'Нет загрузок за этот месяц'}</strong><span>${q ? 'Попробуйте изменить запрос.' : 'Скачанные файлы появятся здесь.'}</span></div>`;
      return;
    }
    const groups = new Map();
    rows.slice().sort((a, b) => (Number(b.started) || 0) - (Number(a.started) || 0)).forEach((item) => {
      const date = dateOf(item);
      const key = date ? `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}` : 'unknown';
      if (!groups.has(key)) groups.set(key, { label: dayName(date), items: [] });
      groups.get(key).items.push(item);
    });
    for (const group of groups.values()) {
      const section = document.createElement('section');
      section.className = 'downloads-day-group';
      section.innerHTML = `<h2 class="downloads-day-heading">${escapeHtml(group.label)}</h2>`;
      for (const item of group.items) {
        const el = document.createElement('article');
        el.className = `downloads-entry${item.state === 'progressing' ? ' is-progressing' : ''}`;
        const status = { interrupted: 'Загрузка прервана', cancelled: 'Отменено', progressing: 'Загрузка продолжается' }[item.state];
        const resume = item.active && item.state === 'interrupted' && item.canResume;
        const retry = !item.active && ['interrupted', 'cancelled'].includes(item.state) && /^https?:\/\//i.test(item.url || '');
        const live = item.id && ACTIVE_DL.get(item.id);
        const progress = live?.total ? Math.min(100, Math.round((live.received / live.total) * 100)) : 0;
        const name = String(item.filename || (item.path || '').split(/[\\/]/).pop() || 'Файл');
        let existsPromise = Promise.resolve(true);
        if (item.path && !item.active && !['interrupted', 'cancelled', 'progressing'].includes(item.state)) {
          if (dlFileExistsCache.has(item.path)) existsPromise = Promise.resolve(dlFileExistsCache.get(item.path));
          else existsPromise = API.fileExists(item.path).then((exists) => {
            dlFileExistsCache.set(item.path, !!exists);
            return !!exists;
          }).catch(() => true);
        }
        const sub = [item.url || hostOfUrl(item.url || ''), item.size ? fmtBytes(item.size) : '', status].filter(Boolean).join(' · ');
        el.innerHTML = `${dlExtIconHtml(name, item.path)}<div class="downloads-entry-main">
            <div class="downloads-entry-name" title="${escapeHtml(name)}"><span>${escapeHtml(name)}</span>${item.size ? `<span class="downloads-entry-size">${escapeHtml(fmtBytes(item.size))}</span>` : ''}<span class="downloads-entry-missing" hidden>Файл удалён</span></div>
            <div class="downloads-entry-sub" title="${escapeHtml(item.url || item.path || '')}">${escapeHtml(sub || item.path || 'Файл')}</div>
            ${item.state === 'progressing' ? `<div class="dl-bar-track"><div class="dl-bar${live?.total ? '' : ' indet'}" style="width:${progress}%"></div></div>` : ''}
          </div>
          <div class="downloads-entry-actions">
            ${resume || retry ? `<button class="dl-page-retry" title="${resume ? 'Продолжить' : 'Скачать заново'}">${SVG_DL_RESUME}</button>` : ''}
            <button class="dl-page-open" ${status ? 'disabled' : ''} title="Открыть файл">${SVG_DL_OPEN}</button>
            <button class="dl-page-folder" title="Показать в папке">${SVG_DL_FOLDER}</button>
          </div>`;
        el.querySelector('.dl-page-open').onclick = () => openItem(item);
        const retryButton = el.querySelector('.dl-page-retry');
        if (retryButton) retryButton.onclick = async () => {
          retryButton.disabled = true;
          const recover = resume ? API.dlResume : API.dlRetry;
          if (!await recover(item.id).catch(() => false)) {
            showToast({ kind: 'error', title: 'Не удалось повторить загрузку' });
            retryButton.disabled = false;
          }
        };
        el.querySelector('.dl-page-folder').onclick = async () => {
          try {
            const res = item.path ? await API.showItemInFolder(item.path) : null;
            if (res && !res.ok) showToast({ kind: 'error', title: 'Файл не найден' });
          } catch { }
        };
        section.appendChild(el);
        existsPromise.then((exists) => {
          if (!exists && el.isConnected) {
            const missing = el.querySelector('.downloads-entry-missing');
            if (missing) missing.hidden = false;
            el.classList.add('is-missing');
            const open = el.querySelector('.dl-page-open');
            if (open) open.disabled = true;
          }
        });
      }
      holder.appendChild(section);
    }
    hydrateDownloadIcons(holder);
  };
  tab.refreshDownloads = async () => {
    try { list = asArray(await API.loadDownloads()); } catch { }
    if (page.isConnected) render();
  };
  search.addEventListener('input', render);
  page.querySelector('.downloads-refresh').onclick = () => { dlFileExistsCache.clear(); tab.refreshDownloads(); };
  page.querySelector('.downloads-folder').onclick = async () => {
    try { const folder = await API.downloadsDir(); if (folder) await API.openPath(folder); }
    catch { showToast({ kind: 'error', title: 'Не удалось открыть папку загрузок' }); }
  };
  hideButton.onclick = () => { hideCompleted = !hideCompleted; render(); };
  page.querySelector('.downloads-clear').onclick = async () => {
    list = [];
    DOWNLOAD_HISTORY = [];
    try { await API.saveDownloads([]); } catch { }
    if (dlBubble) renderDlList();
    updateDlBadge();
    render();
    showToast({ kind: 'info', title: 'История загрузок очищена' });
  };
  render();
}

//  SPEED DIAL / WALLPAPER
// ============================================================
async function addSpeedDial() {
  const name = await askPrompt('Название сайта:', 'Например: YouTube'); if (!name) return;
  const url = await askPrompt('Адрес (https://...):', 'https://'); if (!url) return;
  const finalUrl = url.startsWith('http') ? url : 'https://' + url;
  SETTINGS.speed_dial = SETTINGS.speed_dial || [];
  SETTINGS.speed_dial.push({ emoji: '', name, url: finalUrl });
  await API.saveSettings(SETTINGS);
  reloadNewTabs();
}
async function removeSpeedDial(index) {
  if (!SETTINGS.speed_dial) return;
  SETTINGS.speed_dial.splice(index, 1);
  await API.saveSettings(SETTINGS);
  reloadNewTabs();
}

// Свои иконки ярлыков: выбор картинки через tileicon-pick, путь в speed_dial
async function setSpeedDialIcon(index) {
  const tiles = SETTINGS.speed_dial || [];
  if (!tiles[index]) return;
  const url = await API.tileIconPick();
  if (!url) return;
  tiles[index].icon = url;
  await API.saveSettings(SETTINGS);
  reloadNewTabs();
}

async function resetSpeedDialIcon(index) {
  const tiles = SETTINGS.speed_dial || [];
  if (!tiles[index] || !tiles[index].icon) return;
  delete tiles[index].icon;
  await API.saveSettings(SETTINGS);
  reloadNewTabs();
}

// ============================================================
//  READ LATER
// ============================================================
function showReadLater() {
  const render = () => {
    let html = '<div class="modal-list">';
    if (!READ_LATER.length) html += '<div style="color:#83839a;padding:12px;">Пусто. Добавляй через контекстное меню вкладки или закладки.</div>';
    READ_LATER.slice().reverse().forEach((r, i) => {
      const idx = READ_LATER.length - 1 - i;
      html += `<div class="modal-list-item">
        <div style="flex:1;min-width:0;">
          <div class="title">${escapeHtml(r.title || r.url)}</div>
          <div class="url">${escapeHtml(r.url)} · ${new Date(r.ts).toLocaleString()}</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="modal-btn rl-open" data-url="${escapeHtml(r.url)}" style="padding:4px 10px;font-size:11px;">Открыть</button>
          <button class="modal-btn rl-del" data-idx="${idx}" style="padding:4px 10px;font-size:11px;">${MIC.close}</button>
        </div>
      </div>`;
    });
    html += '</div>';
    modalBody.innerHTML = html;
    modalBody.querySelectorAll('.rl-open').forEach((btn) => {
      btn.onclick = () => { const t = currentTab(); if (t) loadInTab(t, btn.dataset.url); hideModal(); };
    });
    modalBody.querySelectorAll('.rl-del').forEach((btn) => {
      btn.onclick = async () => {
        READ_LATER.splice(parseInt(btn.dataset.idx, 10), 1);
        await API.saveReadLater(READ_LATER);
        render();
      };
    });
  };
  showModal('Прочитать позже', '<div></div>');
  render();
}

// ============================================================
//  ЗАКРЫТЫЕ ВКЛАДКИ
// ============================================================
function showClosedTabs() {
  const render = () => {
    let html = '<div class="modal-list">';
    if (!CLOSED_TABS.length) html += '<div style="color:#83839a;padding:12px;">Недавно закрытых вкладок нет</div>';
    CLOSED_TABS.slice().reverse().forEach((item, i) => {
      const idx = CLOSED_TABS.length - 1 - i;
      html += `<div class="modal-list-item">
        <div style="flex:1;min-width:0;">
          <div class="title">${escapeHtml(item.title || item.url)}</div>
          <div class="url">${escapeHtml(item.url)} · ${new Date(item.ts).toLocaleString()}</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="modal-btn ct-open" data-idx="${idx}" style="padding:4px 10px;font-size:11px;">Открыть</button>
          <button class="modal-btn ct-del" data-idx="${idx}" style="padding:4px 10px;font-size:11px;">${MIC.close}</button>
        </div>
      </div>`;
    });
    html += '</div>';
    html += `<div style="margin-top:12px;display:flex;gap:8px;justify-content:flex-end;">
      <button class="modal-btn" id="ct-open-all">Открыть все</button>
      <button class="modal-btn" id="ct-clear">Очистить список</button>
    </div>`;
    modalBody.innerHTML = html;
    modalBody.querySelectorAll('.ct-open').forEach((btn) => {
      btn.onclick = async () => {
        const i = parseInt(btn.dataset.idx, 10);
        const item = CLOSED_TABS[i];
        if (!item) return;
        CLOSED_TABS.splice(i, 1);
        if (!IS_PRIVATE) await API.saveClosedTabs(CLOSED_TABS);
        createTab(item.url);
        render();
      };
    });
    modalBody.querySelectorAll('.ct-del').forEach((btn) => {
      btn.onclick = async () => {
        CLOSED_TABS.splice(parseInt(btn.dataset.idx, 10), 1);
        if (!IS_PRIVATE) await API.saveClosedTabs(CLOSED_TABS);
        render();
      };
    });
    const openAll = document.getElementById('ct-open-all');
    if (openAll) openAll.onclick = async () => {
      const list = CLOSED_TABS.slice().reverse();
      hideModal();
      for (const it of list) createTab(it.url, { background: true });
      CLOSED_TABS = [];
      if (!IS_PRIVATE) await API.saveClosedTabs(CLOSED_TABS);
    };
    const clear = document.getElementById('ct-clear');
    if (clear) clear.onclick = async () => {
      CLOSED_TABS = [];
      if (!IS_PRIVATE) await API.saveClosedTabs(CLOSED_TABS);
      render();
    };
  };
  showModal('Недавно закрытые', '<div></div>');
  render();
}

// ============================================================
//  AUTOFILL / NOTES / TASKS / SESSIONS
// ============================================================
function showAutofill() {
  const render = () => {
    let html = '<div class="modal-list">';
    if (!AUTOFILL.length) html += '<div style="color:#83839a;padding:12px;">Записей нет</div>';
    AUTOFILL.forEach((e, i) => {
      html += `<div class="modal-list-item">
        <div><div class="title">${escapeHtml(e.name || '')}</div>
        <div class="url">${escapeHtml(e.email || '')} · ${escapeHtml(e.phone || '')} · ${escapeHtml(e.address || '')}</div></div>
        <div style="display:flex;gap:6px;">
          <button class="modal-btn af-fill" data-index="${i}" style="padding:4px 10px;font-size:11px;">Заполнить</button>
          <button class="modal-btn af-del" data-index="${i}" style="padding:4px 10px;font-size:11px;">Удалить</button>
        </div>
      </div>`;
    });
    html += '</div>';
    html += `<div style="margin-top:14px;">
      <input type="text" id="af-name" placeholder="Имя">
      <input type="text" id="af-email" placeholder="Email">
      <input type="text" id="af-phone" placeholder="Телефон">
      <input type="text" id="af-addr" placeholder="Адрес">
      <button class="modal-btn" id="af-add" style="width:100%;">${MIC.plus} Добавить</button>
    </div>`;
    modalBody.innerHTML = html;
    modalBody.querySelectorAll('.af-del').forEach((btn) => {
      btn.onclick = async () => {
        AUTOFILL.splice(parseInt(btn.dataset.index, 10), 1);
        await API.saveAutofill(AUTOFILL); render();
      };
    });
    modalBody.querySelectorAll('.af-fill').forEach((btn) => {
      btn.onclick = () => {
        const entry = AUTOFILL[parseInt(btn.dataset.index, 10)];
        if (entry) autofillForm(entry);
        hideModal();
      };
    });
    const add = document.getElementById('af-add');
    if (add) add.onclick = async () => {
      const name = document.getElementById('af-name').value.trim();
      const email = document.getElementById('af-email').value.trim();
      const phone = document.getElementById('af-phone').value.trim();
      const address = document.getElementById('af-addr').value.trim();
      if (!name && !email && !phone && !address) return;
      AUTOFILL.push({ name, email, phone, address });
      await API.saveAutofill(AUTOFILL); render();
    };
  };
  showModal('Автозаполнение', '<div></div>');
  render();
}

async function autofillForm(entry) {
  const t = currentTab();
  if (!t) return;
  const js = `
    (() => {
      try {
        const setVal = (el, v) => {
          if (!el || !v) return;
          el.value = v;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const inputs = Array.from(document.querySelectorAll('input, textarea'));
        inputs.forEach((el) => {
          const n = (el.name || '').toLowerCase() + ' ' + (el.id || '').toLowerCase() + ' ' + (el.placeholder || '').toLowerCase() + ' ' + (el.type || '');
          if (/name|фио|имя|fullname/.test(n) && !/user/.test(n)) setVal(el, ${JSON.stringify(entry.name || '')});
          if (/email|mail|почта/.test(n) || el.type === 'email') setVal(el, ${JSON.stringify(entry.email || '')});
          if (/phone|tel|телефон|mobile/.test(n) || el.type === 'tel') setVal(el, ${JSON.stringify(entry.phone || '')});
          if (/address|адрес|street/.test(n)) setVal(el, ${JSON.stringify(entry.address || '')});
        });
      } catch (e) {}
    })();
  `;
  t.webview.executeJavaScript(js).catch(() => { });
}

async function fillPasswordIntoCurrent({ site, username }, manager, isCurrent) {
  const target = tabs.find((item) => item.id === manager.passwordReturnTab && !item._closing);
  if (!target || target.discarded || !target.webview.isConnected) {
    showToast({ kind: 'info', title: 'Откройте сайт и снова зайдите в «Пароли»' });
    return;
  }
  const guestId = target.webview.getWebContentsId();
  const result = await API.fillSavedPassword({ site, username, guestId });
  if (!isCurrent()) return;
  if (result?.ok && !target._closing && target.webview.isConnected &&
      target.webview.getWebContentsId() === guestId) {
    activateTab(target.id);
    hideModal();
    return;
  }
  if (result?.reason === 'auth') return;
  const title = result?.reason === 'site' ? 'Откройте HTTPS-сайт, для которого сохранён пароль'
    : result?.reason === 'form' ? 'Подходящая форма входа не найдена'
    : 'Вкладка изменилась. Откройте сайт и повторите попытку';
  showToast({ kind: 'error', title });
}

function showNotes() {
  const render = () => {
    let html = '<div style="display:flex;flex-direction:column;gap:10px;">';
    html += '<textarea id="note-input" placeholder="Текст заметки..." style="width:100%;height:80px;border-radius:8px;padding:10px;resize:vertical;background:#1a1b23;border:1px solid #262733;color:#f2f2f7;font-family:inherit;"></textarea>';
    html += '<button class="modal-btn" id="note-add" style="align-self:flex-end;">${MIC.plus} Добавить</button>';
    html += '</div><div class="modal-list" style="margin-top:14px;">';
    if (!NOTES.length) html += '<div style="color:#83839a;padding:12px;">Заметок нет</div>';
    NOTES.slice().reverse().forEach((n) => {
      html += `<div class="modal-list-item">
        <div><div class="title">${escapeHtml(n.text).slice(0, 120)}</div>
        <div class="url">${new Date(n.ts).toLocaleString()}</div></div>
        <button class="modal-btn note-del" data-id="${n.id}" style="padding:4px 10px;font-size:11px;">Удалить</button>
      </div>`;
    });
    html += '</div>';
    modalBody.innerHTML = html;
    modalBody.querySelectorAll('.note-del').forEach((btn) => {
      btn.onclick = async () => {
        NOTES = NOTES.filter((x) => String(x.id) !== btn.dataset.id);
        await API.saveNotes(NOTES); render();
      };
    });
    const add = document.getElementById('note-add');
    if (add) add.onclick = async () => {
      const text = document.getElementById('note-input').value.trim(); if (!text) return;
      NOTES.push({ id: Date.now(), text, ts: Date.now() });
      await API.saveNotes(NOTES); render();
    };
  };
  showModal('Заметки', '<div></div>');
  render();
}

function showTasks() {
  const render = () => {
    let html = '<div style="display:flex;gap:8px;">';
    html += '<input type="text" id="task-input" placeholder="Новая задача..." style="flex:1;">';
    html += '<button class="modal-btn" id="task-add">${MIC.plus}</button>';
    html += '</div><div class="modal-list" style="margin-top:14px;">';
    if (!TASKS.length) html += '<div style="color:#83839a;padding:12px;">Задач нет</div>';
    TASKS.forEach((t) => {
      html += `<div class="modal-list-item">
        <div style="display:flex;align-items:center;gap:10px;">
          <input type="checkbox" data-id="${t.id}" class="task-check" ${t.done ? 'checked' : ''}>
          <div class="title" style="${t.done ? 'text-decoration:line-through;opacity:0.6;' : ''}">${escapeHtml(t.text)}</div>
        </div>
        <button class="modal-btn task-del" data-id="${t.id}" style="padding:4px 10px;font-size:11px;">Удалить</button>
      </div>`;
    });
    html += '</div>';
    modalBody.innerHTML = html;
    modalBody.querySelectorAll('.task-check').forEach((cb) => {
      cb.onchange = async () => {
        const t = TASKS.find((x) => String(x.id) === cb.dataset.id);
        if (t) { t.done = cb.checked; await API.saveTasks(TASKS); }
      };
    });
    modalBody.querySelectorAll('.task-del').forEach((btn) => {
      btn.onclick = async () => {
        TASKS = TASKS.filter((x) => String(x.id) !== btn.dataset.id);
        await API.saveTasks(TASKS); render();
      };
    });
    const add = document.getElementById('task-add');
    if (add) add.onclick = async () => {
      const text = document.getElementById('task-input').value.trim(); if (!text) return;
      TASKS.push({ id: Date.now(), text, done: false });
      await API.saveTasks(TASKS); render();
    };
  };
  showModal('Задачи', '<div></div>');
  render();
}

async function saveCurrentSession() {
  const name = await askPrompt('Название сессии:', 'Например: Работа');
  if (!name) return;
  const s = { id: Date.now(), name, ts: Date.now(), tabs: tabs.map((t) => ({ url: t.url, title: t.title })) };
  SAVED_SESSIONS.push(s);
  await API.saveSavedSessions(SAVED_SESSIONS);
}

function showSavedSessions() {
  const render = () => {
    let html = '<div class="modal-list">';
    if (!SAVED_SESSIONS.length) html += '<div style="color:#83839a;padding:12px;">Сохранённых сессий нет</div>';
    SAVED_SESSIONS.forEach((s) => {
      html += `<div class="modal-list-item">
        <div><div class="title">${escapeHtml(s.name)}</div>
        <div class="url">${s.tabs.length} вкладок · ${new Date(s.ts).toLocaleString()}</div></div>
        <div style="display:flex;gap:6px;">
          <button class="modal-btn ss-open" data-id="${s.id}" style="padding:4px 10px;font-size:11px;">Открыть</button>
          <button class="modal-btn ss-del" data-id="${s.id}" style="padding:4px 10px;font-size:11px;">${MIC.close}</button>
        </div>
      </div>`;
    });
    html += '</div>';
    modalBody.innerHTML = html;
    modalBody.querySelectorAll('.ss-open').forEach((btn) => {
      btn.onclick = async () => {
        const s = SAVED_SESSIONS.find((x) => String(x.id) === btn.dataset.id);
        if (!s) return;
        hideModal();
        for (const t of s.tabs) createTab(t.url, { background: true });
      };
    });
    modalBody.querySelectorAll('.ss-del').forEach((btn) => {
      btn.onclick = async () => {
        SAVED_SESSIONS = SAVED_SESSIONS.filter((x) => String(x.id) !== btn.dataset.id);
        await API.saveSavedSessions(SAVED_SESSIONS); render();
      };
    });
  };
  showModal('Сессии', '<div></div>');
  render();
}

// ============================================================
//  COOKIES MANAGER
// ============================================================
async function loadCookies() {
  const list = await API.cookiesList();
  cookiesBody.innerHTML = '';
  if (!list || !list.length) {
    cookiesBody.innerHTML = '<div style="color:#83839a;padding:12px;">Cookies нет</div>';
    return;
  }
  list.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'cookie-row';
    row.innerHTML = `<div>
      <span class="cookie-domain">${escapeHtml(item.domain)}</span>
      <span class="cookie-count">${item.count} cookies</span>
    </div>
    <button class="modal-btn cookie-del" style="padding:4px 10px;font-size:11px;">Удалить</button>`;
    row.querySelector('.cookie-del').onclick = async () => {
      await API.cookiesRemoveDomain(item.domain);
      loadCookies();
    };
    cookiesBody.appendChild(row);
  });
}
function showCookiesManager() {
  cookiesOverlay.classList.add('open');
  setCookiesTab(cookiesActiveTab);
}

// === Данные сайтов: вторая вкладка окна cookies (21) ===
let cookiesActiveTab = 'cookies';
function setCookiesTab(which) {
  cookiesActiveTab = which === 'data' ? 'data' : 'cookies';
  const dataBody = document.getElementById('site-data-body');
  const tabCookies = document.getElementById('cookies-tab-cookies');
  const tabData = document.getElementById('cookies-tab-data');
  cookiesBody.style.display = cookiesActiveTab === 'cookies' ? '' : 'none';
  if (dataBody) dataBody.style.display = cookiesActiveTab === 'data' ? '' : 'none';
  if (tabCookies) tabCookies.classList.toggle('active', cookiesActiveTab === 'cookies');
  if (tabData) tabData.classList.toggle('active', cookiesActiveTab === 'data');
  if (cookiesActiveTab === 'data') loadSiteData(); else loadCookies();
}
async function loadSiteData() {
  const body = document.getElementById('site-data-body');
  if (!body) return;
  body.innerHTML = '<div class="umo-hint">Загрузка данных…</div>';
  let list = [];
  try { list = asArray(await API.siteDataList()); } catch { }
  body.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'site-data-head';
  head.innerHTML = '<span>Данные сайтов в этом профиле</span>' +
    '<button class="modal-btn" id="site-data-clear-all" style="padding:4px 10px;font-size:11px;">Очистить всё</button>';
  body.appendChild(head);
  head.querySelector('#site-data-clear-all').onclick = async () => {
    try {
      const ok = await API.siteDataClearAll();
      showToast({ kind: ok ? 'success' : 'error', title: ok ? 'Данные сайтов очищены' : 'Не удалось очистить данные' });
      loadSiteData();
    } catch { }
  };
  if (!list.length) {
    body.insertAdjacentHTML('beforeend', '<div class="umo-hint">Данных сайтов нет</div>');
    return;
  }
  list.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'umo-row site-data-row';
    const counts = [
      (item.cookies || 0) + ' cookies',
      (item.serviceWorkers || 0) + ' service worker',
    ].join(' · ');
    row.innerHTML = `<div class="umo-row-main"><div class="title">${escapeHtml(item.origin || '')}</div><div class="url">${escapeHtml(counts)}</div></div>` +
      '<button class="modal-btn site-data-del" style="padding:4px 10px;font-size:11px;">Удалить</button>';
    row.querySelector('.site-data-del').onclick = async () => {
      try {
        const ok = await API.siteDataRemove(item.origin);
        showToast({ kind: ok ? 'success' : 'error', title: ok ? 'Данные удалены' : 'Не удалось удалить данные', body: item.origin || '' });
        loadSiteData();
      } catch { }
    };
    body.appendChild(row);
  });
  body.insertAdjacentHTML('beforeend', '<div class="umo-hint">API отдаёт cookies и service workers; localStorage и IndexedDB в списке пока не учитываются.</div>');
}

// === Центр разрешений сайтов (11) ===
const SITE_PERMISSION_LABELS = {
  media: 'Камера и микрофон', 'media-audio': 'Микрофон', 'media-video': 'Камера',
  geolocation: 'Геолокация', notifications: 'Уведомления',
  clipboard: 'Буфер обмена', 'clipboard-read': 'Буфер обмена (чтение)',
  'clipboard-sanitized-write': 'Буфер обмена (запись)',
  midi: 'MIDI-устройства', pointerLock: 'Захват курсора', fullscreen: 'Полноэкранный режим',
  openExternal: 'Внешние приложения', 'idle-detection': 'Отслеживание простоя',
  'display-capture': 'Экран', 'speaker-selection': 'Аудиовыход', speakers: 'Аудиовыход',
  'storage-access': 'Данные сайта', 'top-level-storage-access': 'Данные сайта',
  'persistent-storage': 'Постоянное хранилище', 'background-sync': 'Фоновая синхронизация',
  sensors: 'Датчики', 'screen-wake-lock': 'Блокировка выключения экрана',
  'window-management': 'Управление окнами', 'payment-handler': 'Платёжные данные',
};
async function showSitePermissionsCenter() {
  let list = [];
  try { list = asArray(await API.sitePermissionsList()); } catch { }
  showModal('Разрешения сайтов',
    '<div class="umo-hint">Решения, сохранённые для сайтов. Изменения применяются сразу.</div>' +
    '<div class="perm-center-list" id="perm-center-list"></div>');
  const holder = document.getElementById('perm-center-list');
  if (!holder) return;
  const render = () => {
    holder.innerHTML = '';
    const rows = [];
    list.forEach((item) => {
      Object.keys((item && item.permissions) || {}).forEach((perm) => {
        rows.push({ origin: item.origin || '', permission: perm, value: !!item.permissions[perm] });
      });
    });
    if (!rows.length) {
      holder.innerHTML = '<div class="umo-hint">Сохранённых разрешений нет</div>';
      return;
    }
    rows.forEach((row) => {
      const el = document.createElement('div');
      el.className = 'umo-row perm-center-row';
      el.innerHTML = `<div class="umo-row-main">
          <div class="title">${escapeHtml(row.origin)}</div>
          <div class="url">${escapeHtml(SITE_PERMISSION_LABELS[row.permission] || row.permission)} · ${row.value ? 'разрешено' : 'запрещено'}</div>
        </div>
        <div class="umo-row-actions">
          <button class="modal-btn perm-set" data-value="1" style="padding:4px 9px;font-size:11px;">Разрешить</button>
          <button class="modal-btn perm-set" data-value="0" style="padding:4px 9px;font-size:11px;">Запретить</button>
          <button class="modal-btn perm-set" data-value="del" style="padding:4px 9px;font-size:11px;">Удалить</button>
        </div>`;
      el.querySelectorAll('.perm-set').forEach((btn) => {
        btn.onclick = async () => {
          const mode = btn.dataset.value;
          const value = mode === 'del' ? null : mode === '1';
          try {
            const ok = await API.sitePermissionsSet(row.origin, row.permission, value);
            if (!ok) { showToast({ kind: 'error', title: 'Не удалось изменить разрешение' }); return; }
            if (mode === 'del') {
              const item = list.find((x) => x.origin === row.origin);
              if (item && item.permissions) delete item.permissions[row.permission];
            } else if (itemFor(row)) itemFor(row).permissions[row.permission] = value;
            render();
            showToast({ kind: 'success', title: mode === 'del' ? 'Разрешение удалено' : (value ? 'Разрешено' : 'Запрещено'), body: row.origin });
          } catch { }
        };
      });
      holder.appendChild(el);
    });
    function itemFor(r) { return list.find((x) => x.origin === r.origin); }
  };
  render();
}

// ============================================================
//  РАСШИРЕНИЯ
// ============================================================
// Честный список ограничений Electron: не выдаём Chrome-специфичные API
// за работающие, пока они не реализованы в main-процессе.
const EXT_LIMITATIONS = [
  'chrome.downloads — не поддерживается в Electron',
  'chrome.action — не поддерживается в Electron',
  'chrome.declarativeNetRequest (DNR) — не поддерживается в Electron',
  'chrome.webstorePrivate — не поддерживается в Electron',
  'service workers (MV3) — не поддерживаются: фоновые сценарии не запускаются',
];
// Честная оценка совместимости Chrome API в Umo (Electron):
// «частично» — доступна лишь часть API через слой совместимости,
// «не поддерживается» — вызовы завершатся ошибкой или будут проигнорированы.
const CHROME_API_COMPAT = {
  partial: [
    { name: 'chrome.storage', note: 'базовые методы через слой совместимости' },
    { name: 'chrome.runtime', note: 'часть методов и событий' },
    { name: 'chrome.tabs', note: 'базовые операции с вкладками' },
    { name: 'chrome.notifications', note: 'уведомления через bridge' },
    { name: 'chrome.i18n', note: 'основные методы локализации' },
  ],
  unsupported: [
    { name: 'chrome.downloads', note: 'нет в Electron' },
    { name: 'chrome.action', note: 'нет в Electron' },
    { name: 'chrome.declarativeNetRequest (DNR)', note: 'нет в Electron' },
    { name: 'chrome.webstorePrivate', note: 'нет в Electron' },
    { name: 'service workers (MV3)', note: 'фоновые сценарии не запускаются' },
  ],
};
function chromeApiCompatHtml() {
  const row = (item, cls, label) =>
    '<div class="api-compat-row ' + cls + '">' +
      '<span class="api-compat-name">' + escapeHtml(item.name) + '</span>' +
      '<span class="api-compat-badge ' + cls + '">' + escapeHtml(label) + '</span>' +
      '<span class="api-compat-note">' + escapeHtml(item.note) + '</span>' +
    '</div>';
  return '<div class="api-compat">' +
    '<div class="api-compat-group">' +
      '<div class="api-compat-head"><b>Частично поддерживаются</b><span class="api-compat-badge partial">partial</span></div>' +
      CHROME_API_COMPAT.partial.map((x) => row(x, 'partial', 'частично')).join('') +
    '</div>' +
    '<div class="api-compat-group">' +
      '<div class="api-compat-head"><b>Не поддерживаются</b><span class="api-compat-badge unsupported">not supported</span></div>' +
      CHROME_API_COMPAT.unsupported.map((x) => row(x, 'unsupported', 'нет')).join('') +
    '</div>' +
    '<div class="api-compat-disclaimer">«Частично» — работает только часть API: набор методов, событий и поведение зависят от расширения и могут отличаться от Chrome. «Не поддерживается» — такие вызовы завершатся ошибкой или будут проигнорированы.</div>' +
  '</div>';
}
const EXT_UNSUPPORTED_REASONS = {
  'no-popup': 'У расширения нет popup-окна',
  'no-options': 'У расширения нет страницы настроек',
  'no-api': 'Метод ещё не подключён к браузеру',
  'not-found': 'Расширение не найдено',
  'unsupported': 'Возможность не поддерживается Electron',
};
function extReasonText(reason, fallback) {
  return EXT_UNSUPPORTED_REASONS[reason] || (fallback || 'Ошибка расширения');
}
function extIconHtml(e, small) {
  const iconUrl = e && e.icon && e.path
    ? 'file:///' + String(e.path).replace(/\\/g, '/') + '/' + String(e.icon)
    : '';
  const size = small ? 18 : 24;
  const cls = small ? 'toolbar-ext-icon' : 'ext-icon';
  return iconUrl
    ? '<img src="' + escapeHtml(iconUrl) + '" class="' + cls + '" width="' + size + '" height="' + size + '" alt="" style="border-radius:3px;">'
    : '<div class="ext-icon-empty" style="width:' + size + 'px;height:' + size + 'px;background:#333;border-radius:3px;display:flex;align-items:center;justify-content:center;font-size:10px;color:#888;">?</div>';
}
async function extFind(id) {
  try {
    const list = await API.extensionsLoad();
    return (asArray(list).find((e) => e && e.id === id)) || null;
  } catch { return null; }
}
function extListText(arr) {
  const a = asArray(arr);
  if (!a.length) return '—';
  const text = (p) => typeof p === 'string' ? p : String((p && p.name) || JSON.stringify(p) || '');
  return a.slice(0, 6).map(text).join(', ') + (a.length > 6 ? '…' : '');
}
function extListHtml(arr, emptyText) {
  const a = asArray(arr);
  if (!a.length) return '<div style="color:#83839a;font-size:12px;">' + escapeHtml(emptyText || 'Нет') + '</div>';
  return '<ul style="margin:4px 0 0;padding-left:18px;color:#c9cad6;font-size:12px;line-height:1.7;word-break:break-word;">' +
    a.map((p) => '<li>' + escapeHtml(typeof p === 'string' ? p : String((p && p.name) || JSON.stringify(p) || '')) + '</li>').join('') + '</ul>';
}

// Состояние расширения для бейджей: ошибка (если известна) > включено > выключено
function extStateInfo(e) {
  const errs = e && e.errors;
  const err = e && (e.error || e.loadError || e.disabledReason ||
    (Array.isArray(errs) ? errs[0] : errs));
  if (err) return { cls: 'error', label: 'ошибка' };
  if (e && e.enabled) return { cls: 'on', label: 'включено' };
  return { cls: 'off', label: 'выключено' };
}
// Закреплённые расширения — маленькие иконки рядом с кнопкой пазла (как в Яндексе)
function extToolbarPinned(e) {
  return !!(e && (e.toolbarPinned === true || e.pinned === true));
}
function toolbarExtRect(el) {
  const r = el.getBoundingClientRect();
  return {
    x: r.left + window.screenX,
    y: r.bottom + window.screenY + (window.outerHeight - window.innerHeight),
    width: r.width,
    height: r.height,
  };
}
async function refreshToolbarExtIcons(list) {
  if (!toolbarExtIcons) return;
  if (!list) {
    try { list = asArray(await API.extensionsLoad()); } catch { list = []; }
  }
  const pinned = asArray(list).filter((e) => e && e.enabled && extToolbarPinned(e));
  toolbarExtIcons.innerHTML = pinned.map((e) => {
    const id = escapeHtml(e.id);
    const name = escapeHtml(e.name || e.id);
    const state = extStateInfo(e);
    return '<button class="toolbar-ext-button ' + state.cls + '" type="button" data-id="' + id +
      '" title="' + name + ' — ' + escapeHtml(state.label) + '" aria-label="' + name + ', ' + escapeHtml(state.label) + '">' +
      extIconHtml(e, true) + '</button>';
  }).join('');
  toolbarExtIcons.querySelectorAll('.toolbar-ext-button').forEach((btn) => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      extOpenPopup(btn.dataset.id, toolbarExtRect(btn));
    };
  });
}
async function setExtToolbarPinned(id, pinned) {
  if (typeof API.extensionsSetToolbarPinned !== 'function') {
    showToast({ kind: 'info', title: 'Закрепление недоступно', body: 'extensionsSetToolbarPinned ещё не подключён' });
    return;
  }
  try {
    const res = await API.extensionsSetToolbarPinned(id, !!pinned);
    if (res && res.ok === false) {
      showToast({ kind: 'error', title: 'Не удалось изменить закрепление', body: extReasonText(res.reason) });
    }
  } catch { showToast({ kind: 'error', title: 'Не удалось изменить закрепление' }); }
  refreshToolbarExtIcons();
}

async function refreshExtBadge() {
  const el = document.getElementById('ext-badge');
  if (!el) return;
  try {
    const list = await API.extensionsLoad();
    const n = asArray(list).filter((e) => e && e.enabled).length;
    if (n > 0) { el.textContent = String(n); el.classList.add('on'); }
    else { el.textContent = ''; el.classList.remove('on'); }
    refreshToolbarExtIcons(list);
  } catch { el.textContent = ''; el.classList.remove('on'); refreshToolbarExtIcons([]); }
}

// --- панель расширений у адресной строки (как пазл в Chrome) ---
let extMenu = null;
let extOverlay = null;
function extMenuEscHandler(e) { if (e.key === 'Escape') closeExtMenu(); }
function closeExtMenu() {
  if (!extMenu) return;
  const b = extMenu; const o = extOverlay;
  b.classList.add('closing');
  if (o) o.classList.add('closing');
  extMenu = null;
  extOverlay = null;
  document.removeEventListener('keydown', extMenuEscHandler);
  setTimeout(() => { b.remove(); if (o) o.remove(); }, 170);
}
function toggleExtensionsMenu() { if (extMenu) closeExtMenu(); else openExtensionsMenu(); }
function openExtensionsMenu() {
  closeExtMenu();
  const rect = btnExtensions ? btnExtensions.getBoundingClientRect() : { bottom: 48, right: window.innerWidth - 16 };
  extOverlay = document.createElement('div');
  extOverlay.className = 'dl-overlay';
  extOverlay.addEventListener('click', closeExtMenu);
  extMenu = document.createElement('div');
  extMenu.className = 'dl-bubble ext-menu';
  extMenu.style.top = Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - 80)) + 'px';
  extMenu.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';
  extMenu.innerHTML =
    '<div class="dl-bubble-head"><span>Расширения</span><span id="ext-menu-count" style="margin-left:auto;font-size:11px;font-weight:400;color:#83839a;"></span></div>' +
    '<div class="dl-list" id="ext-menu-list"><div class="dl-empty">Загрузка…</div></div>' +
    '<div class="dl-bubble-foot" style="display:flex;gap:6px;">' +
      '<button class="dl-clear" id="ext-menu-manage" style="border:1px solid rgba(255,255,255,0.12);">Управление…</button>' +
      '<button class="dl-clear" id="ext-menu-diag" style="border:1px solid rgba(255,255,255,0.12);">Диагностика</button>' +
    '</div>';
  document.body.appendChild(extOverlay);
  document.body.appendChild(extMenu);
  document.addEventListener('keydown', extMenuEscHandler);
  extMenu.querySelector('#ext-menu-manage').onclick = () => { closeExtMenu(); showExtensions(); };
  extMenu.querySelector('#ext-menu-diag').onclick = () => { closeExtMenu(); showExtDiagnostics(); };
  renderExtMenu();
}
async function renderExtMenu() {
  const box = extMenu && extMenu.querySelector('#ext-menu-list');
  if (!box) return;
  let list = [];
  try { list = asArray(await API.extensionsLoad()); } catch { }
  if (!extMenu) return;
  const count = extMenu.querySelector('#ext-menu-count');
  if (count) count.textContent = list.length ? String(list.length) : '';
  if (!list.length) {
    box.innerHTML = emptyStateHtml(SVG_EMPTY_EXTENSIONS, 'Нет расширений', 'Установите их в меню управления.');
    return;
  }
  box.innerHTML = list.map((e) => {
    const id = escapeHtml(e.id);
    const state = extStateInfo(e);
    return '<div class="ext-menu-row' + (state.cls === 'error' ? ' has-error' : '') + '">' +
      '<div class="ext-menu-top">' + extIconHtml(e) +
        '<div class="ext-menu-meta"><div class="ext-menu-name">' + escapeHtml(e.name || e.id) + '</div>' +
        '<div class="ext-menu-sub"><span class="ext-state-badge ' + state.cls + '">' + escapeHtml(state.label) + '</span>' +
          '<span class="ext-menu-ver">v' + escapeHtml(e.version || '?') + '</span>' +
          (extToolbarPinned(e) ? '<span class="ext-menu-pin">на панели</span>' : '') +
        '</div></div>' +
        '<input type="checkbox" class="ext-menu-toggle" data-id="' + id + '" title="Включить / выключить"' + (e.enabled ? ' checked' : '') + '>' +
      '</div><div class="ext-menu-actions">' +
        '<button class="ext-menu-act" data-id="' + id + '" data-act="popup" title="Открыть popup">Открыть</button>' +
        '<button class="ext-menu-act" data-id="' + id + '" data-act="pin" title="' + (extToolbarPinned(e) ? 'Открепить от панели' : 'Закрепить на панели') + '">' + (extToolbarPinned(e) ? 'Открепить' : 'Закрепить на панели') + '</button>' +
        '<button class="ext-menu-act" data-id="' + id + '" data-act="options" title="Настройки расширения">Опции</button>' +
        '<button class="ext-menu-act" data-id="' + id + '" data-act="permissions" title="Разрешения">Разрешения</button>' +
        '<button class="ext-menu-act" data-id="' + id + '" data-act="update" title="Обновить расширение">Обновить</button>' +
        '<button class="ext-menu-act danger" data-id="' + id + '" data-act="remove" title="Удалить расширение">Удалить</button>' +
      '</div></div>';
  }).join('');
  box.querySelectorAll('.ext-menu-toggle').forEach((cb) => {
    cb.onchange = async () => {
      try {
        const res = await API.extensionsToggle(cb.dataset.id, cb.checked);
        if (res && res.ok === false) {
          cb.checked = !cb.checked;
          showToast({ kind: 'error', title: 'Не удалось переключить расширение', body: extReasonText(res.reason) });
        }
      } catch { cb.checked = !cb.checked; }
      refreshExtBadge();
      renderExtMenu();
    };
  });
  box.querySelectorAll('.ext-menu-act').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      if (act === 'popup') {
        closeExtMenu();
        const anchor = document.getElementById('btn-extensions');
        await extOpenPopup(id, anchor ? toolbarExtRect(anchor) : undefined);
      }
      else if (act === 'pin') {
        const ext = await extFind(id);
        await setExtToolbarPinned(id, !extToolbarPinned(ext));
        renderExtMenu();
      }
      else if (act === 'options') { closeExtMenu(); await extOpenOptions(id); }
      else if (act === 'permissions') { closeExtMenu(); showExtPermissions(id); }
      else if (act === 'update') await extUpdate(id, renderExtMenu);
      else if (act === 'remove') {
        if (!confirm('Удалить расширение?')) return;
        await API.extensionsRemove(id);
        showToast({ kind: 'info', title: 'Расширение удалено' });
        refreshExtBadge();
        renderExtMenu();
      }
    };
  });
}
async function extOpenPopup(id, rect) {
  try {
    const guestId = currentTab()?.webview?.getWebContentsId?.();
    const res = await API.extensionsOpenPopup(id, rect, guestId);
    if (res && res.ok === false) {
      showToast({ kind: 'error', title: 'Не удалось открыть расширение', body: extReasonText(res.reason) });
    }
  } catch { showToast({ kind: 'error', title: 'Не удалось открыть расширение' }); }
}
async function extOpenOptions(id) {
  if (typeof API.extensionsOpenOptions !== 'function') {
    showToast({ kind: 'info', title: 'Опции недоступны', body: 'extensionsOpenOptions ещё не подключён' });
    return;
  }
  try {
    const guestId = currentTab()?.webview?.getWebContentsId?.();
    const res = await API.extensionsOpenOptions(id, guestId);
    if (res && res.ok === false) {
      showToast({ kind: 'error', title: 'Не удалось открыть опции', body: extReasonText(res.reason, 'У расширения нет страницы настроек') });
    }
  } catch { showToast({ kind: 'error', title: 'Не удалось открыть опции' }); }
}
async function extUpdate(id, after) {
  if (typeof API.extensionsUpdate !== 'function') {
    showToast({ kind: 'info', title: 'Обновление недоступно', body: 'extensionsUpdate ещё не подключён' });
    return;
  }
  try {
    const res = await API.extensionsUpdate(id);
    if (res && res.ok) {
      showToast({ kind: 'success', title: 'Расширение обновлено', body: (res.ext && res.ext.name) || '' });
      refreshExtBadge();
      if (typeof after === 'function') after();
    } else {
      showToast({ kind: 'error', title: 'Не удалось обновить расширение', body: extReasonText(res && res.reason, 'Попробуйте переустановить расширение') });
    }
  } catch { showToast({ kind: 'error', title: 'Не удалось обновить расширение' }); }
}

// Экран разрешений конкретного расширения
async function showExtPermissions(id) {
  const back = () => { try { showExtensions(); } catch { } };
  showModal('Разрешения расширения', '<div style="padding:24px;text-align:center;color:#83839a;">Загрузка…</div>');
  let info = null;
  if (typeof API.extensionsPermissions === 'function') {
    try { info = await API.extensionsPermissions(id); } catch { }
  }
  if (!info || info.ok === false) {
    showModal('Разрешения расширения',
      '<div style="padding:14px 4px;text-align:center;color:#ff9b9b;font-size:12.5px;">' +
      escapeHtml(extReasonText(info && info.reason, 'Не удалось получить разрешения')) + '</div>' +
      '<div style="text-align:center;"><button class="modal-btn" id="ext-perm-back">Назад</button></div>');
    const b = document.getElementById('ext-perm-back');
    if (b) b.onclick = back;
    return;
  }
  const ext = await extFind(id);
  const name = (ext && ext.name) || id;
  const mv = info.manifestVersion === undefined || info.manifestVersion === null ? '—' : String(info.manifestVersion);
  showModal('Разрешения · ' + name, `
    <div style="padding:4px 2px;text-align:left;">
      <div style="font-size:12px;color:#83839a;margin-bottom:10px;">${escapeHtml(name)} · Manifest V${escapeHtml(mv)}</div>
      <div style="font-size:12.5px;font-weight:700;color:#fff;margin:10px 0 2px;">Доступ к API браузера</div>
      ${extListHtml(info.permissions, 'Разрешений нет')}
      <div style="font-size:12.5px;font-weight:700;color:#fff;margin:14px 0 2px;">Доступ к сайтам (host permissions)</div>
      ${extListHtml(info.hostPermissions, 'Нет доступа к сайтам')}
      <div style="margin-top:14px;padding:10px 12px;border-radius:9px;background:rgba(255,170,90,0.08);border:1px solid rgba(255,170,90,0.22);color:#d8bfa2;font-size:11px;line-height:1.6;">
        Ограничения Electron: chrome.downloads, chrome.action, chrome.declarativeNetRequest (DNR), chrome.webstorePrivate и service workers (MV3) не поддерживаются.
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">
        <button class="modal-btn" id="ext-perm-options">Опции</button>
        <button class="modal-btn" id="ext-perm-back">Назад</button>
      </div>
    </div>
  `);
  const b = document.getElementById('ext-perm-back');
  if (b) b.onclick = back;
  const o = document.getElementById('ext-perm-options');
  if (o) o.onclick = () => extOpenOptions(id);
}

// Экран «Совместимость Chrome API» — честный список поддерживаемых и неподдерживаемых API
function showChromeApiCompat() {
  showModal('Совместимость Chrome API', `
    <div style="padding:4px 2px;text-align:left;">
      <div style="font-size:12px;color:#83839a;margin-bottom:12px;line-height:1.6;">
        Umo работает на Electron, поэтому доступны не все Chrome API. Ниже — честная оценка поддержки.
      </div>
      ${chromeApiCompatHtml()}
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">
        <button class="modal-btn" id="api-compat-back">Назад</button>
      </div>
    </div>
  `);
  const b = document.getElementById('api-compat-back');
  if (b) b.onclick = () => { try { showExtensions(); } catch { } };
}

// Диагностика: что реально загружено и чего Electron не умеет
async function showExtDiagnostics() {
  showModal('Расширения — диагностика', '<div style="padding:24px;text-align:center;color:#83839a;">Загрузка…</div>');
  let d = null;
  if (typeof API.extensionsDiagnostics === 'function') {
    try { d = await API.extensionsDiagnostics(); } catch { }
  }
  const loaded = d && d.loaded;
  const nLoaded = Array.isArray(loaded) ? loaded.length : loaded;
  const capsHtml = extListHtml(d && d.capabilities, 'Сведений нет');
  const limApi = extListHtml(d && d.limitations, 'Дополнительных сведений нет');
  const loadedHtml = Array.isArray(loaded) && loaded.length
    ? '<ul style="margin:4px 0 0;padding-left:18px;color:#c9cad6;font-size:12px;line-height:1.7;">' +
      loaded.map((e) => '<li>' + escapeHtml(typeof e === 'string' ? e : String((e && e.name) || JSON.stringify(e) || '')) + '</li>').join('') + '</ul>'
    : '';
  showModal('Расширения — диагностика', `
    <div style="padding:4px 2px;text-align:left;">
      <div style="font-size:12.5px;color:#dfe0e8;margin-bottom:10px;">Загружено расширений: <b>${escapeHtml(nLoaded === undefined || nLoaded === null ? '—' : String(nLoaded))}</b></div>
      ${loadedHtml}
      <div style="font-size:12.5px;font-weight:700;color:#fff;margin:14px 0 2px;">Поддерживается</div>
      ${capsHtml}
      <div style="font-size:12.5px;font-weight:700;color:#fff;margin:14px 0 2px;">Ограничения Electron (честно)</div>
      ${extListHtml(EXT_LIMITATIONS, 'Нет')}
      ${limApi}
      <div style="font-size:12.5px;font-weight:700;color:#fff;margin:16px 0 6px;">Совместимость Chrome API</div>
      ${chromeApiCompatHtml()}
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap;">
        <button class="modal-btn" id="ext-diag-compat">Совместимость Chrome API</button>
        <button class="modal-btn" id="ext-diag-back">К списку расширений</button>
      </div>
    </div>
  `);
  const b = document.getElementById('ext-diag-back');
  if (b) b.onclick = () => { try { showExtensions(); } catch { } };
  const compat = document.getElementById('ext-diag-compat');
  if (compat) compat.onclick = () => showChromeApiCompat();
}

async function showExtensions() {
  const [list, diagnostics] = await Promise.all([
    API.extensionsLoad(),
    API.extensionsDiagnostics().catch(() => null),
  ]);
  const loadedIds = new Set(diagnostics?.loaded?.map((extension) => extension.id) || []);
  const permsById = {};
  if (typeof API.extensionsPermissions === 'function') {
    for (const e of asArray(list)) {
      try {
        const p = await API.extensionsPermissions(e.id);
        if (p && p.ok !== false) permsById[e.id] = extListText((asArray(p.permissions)).concat(asArray(p.hostPermissions)));
      } catch { }
    }
  }
  const render = () => {
    let html = `
      <div style="display:flex;gap:8px;margin-bottom:8px;">
        <input type="text" id="ext-store-url" style="flex:1;" spellcheck="false"
          placeholder="Ссылка из Chrome Web Store или ID расширения (32 буквы a-p)">
        <button class="modal-btn resume-primary" id="ext-store-install">Установить</button>
      </div>
      <div class="modal-list">`;
    if (!list || !list.length) {
      html += emptyStateHtml(SVG_EMPTY_EXTENSIONS, 'Нет расширений', 'Установите из Chrome Web Store по ссылке выше или загрузите распакованное из папки.');
    } else {
      list.forEach((e) => {
        const id = escapeHtml(e.id);
        const perms = permsById[e.id] || 'нет';
        const state = !e.enabled ? 'Выключено'
          : !diagnostics ? 'Статус недоступен'
          : loadedIds.has(e.id) ? 'Загружено' : 'Не загрузилось';
        const limits = diagnostics?.extensionLimits?.[e.id] || [];
        html += `<div class="modal-list-item ext-modal-item">
          <div style="display:flex;align-items:center;gap:8px;">
            ${extIconHtml(e)}
            <div style="flex:1;min-width:0;">
              <div class="title">${escapeHtml(e.name)} <span style="font-weight:400;color:#83839a;font-size:11px;">v${escapeHtml(e.version)}</span></div>
              <div class="url">${escapeHtml(e.description || e.path)}</div>
              <div class="url">${escapeHtml(state)} · Разрешения: ${escapeHtml(perms)}</div>
              ${limits.length ? `<div class="url">Недоступно: ${escapeHtml(limits.join(', '))}</div>` : ''}
            </div>
          </div>
          <div class="ext-modal-actions" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#83839a;">
              <input type="checkbox" data-id="${id}" class="ext-toggle" ${e.enabled ? 'checked' : ''}>
              включено
            </label>
            <button class="modal-btn ext-open" data-id="${id}" style="padding:4px 10px;font-size:11px;">Открыть</button>
            <button class="modal-btn ext-options" data-id="${id}" style="padding:4px 10px;font-size:11px;">Опции</button>
            <button class="modal-btn ext-perms" data-id="${id}" style="padding:4px 10px;font-size:11px;">Разрешения</button>
            <button class="modal-btn ext-update" data-id="${id}" style="padding:4px 10px;font-size:11px;">Обновить</button>
            <button class="modal-btn ext-del" data-id="${id}" style="padding:4px 10px;font-size:11px;">Удалить</button>
          </div>
        </div>`;
      });
    }
    html += '</div>';
    html += `<div style="margin-top:14px;display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">
      <button class="modal-btn" id="ext-diag">Дополнительно</button>
      <button class="modal-btn" id="ext-add">${MIC.plus} Загрузить из папки</button>
    </div>`;
    modalBody.innerHTML = html;
    modalBody.querySelectorAll('.ext-toggle').forEach((cb) => {
      cb.onchange = async () => {
        const res = await API.extensionsToggle(cb.dataset.id, cb.checked);
        if (res && !res.ok) {
          cb.checked = !cb.checked; // откатить визуально
          showToast({ kind: 'error', title: 'Не удалось переключить расширение', body: extReasonText(res.reason, 'Расширение не загрузилось в сессию (возможно, несовместимо с Umo)') });
        }
        refreshExtBadge();
        showExtensions();
      };
    });
    modalBody.querySelectorAll('.ext-del').forEach((btn) => {
      btn.onclick = async () => { await API.extensionsRemove(btn.dataset.id); refreshExtBadge(); showExtensions(); };
    });
    modalBody.querySelectorAll('.ext-open').forEach((btn) => {
      btn.onclick = () => {
        const anchor = document.querySelector(`.toolbar-ext-button[data-id="${CSS.escape(btn.dataset.id)}"]`) || document.getElementById('btn-extensions');
        return extOpenPopup(btn.dataset.id, anchor ? toolbarExtRect(anchor) : undefined);
      };
    });
    modalBody.querySelectorAll('.ext-options').forEach((btn) => {
      btn.onclick = () => extOpenOptions(btn.dataset.id);
    });
    modalBody.querySelectorAll('.ext-update').forEach((btn) => {
      btn.onclick = () => extUpdate(btn.dataset.id, showExtensions);
    });
    modalBody.querySelectorAll('.ext-perms').forEach((btn) => {
      btn.onclick = () => showExtPermissions(btn.dataset.id);
    });
    const diag = document.getElementById('ext-diag');
    if (diag) diag.onclick = () => showExtDiagnostics();
    const add = document.getElementById('ext-add');
    if (add) add.onclick = async () => {
      const res = await API.extensionsAdd();
      if (res && res.ok) showExtensions();
      else if (res && res.reason === 'no-manifest') showToast({ kind: 'error', title: 'Расширение не добавлено', body: 'В выбранной папке нет manifest.json' });
    };
    const installBtn = document.getElementById('ext-store-install');
    const urlInput = document.getElementById('ext-store-url');
    const doInstall = async () => {
      const val = ((urlInput && urlInput.value) || '').trim();
      if (!val || installBtn.disabled) return;
      installBtn.disabled = true;
      installBtn.textContent = 'Скачиваю...';
      const res = await API.extensionsInstallStore(val);
      if (res && res.ok) {
        showToast({ kind: 'success', title: 'Расширение установлено', body: (res.ext && res.ext.name) || '' });
        showExtensions();
      } else {
        const msgs = {
          'bad-id': 'Не удалось определить ID. Вставьте ссылку вида chromewebstore.google.com/detail/.../<ID> или сам ID',
          'download': 'Не удалось скачать: ' + ((res && res.message) || 'проверьте сеть'),
          'unavailable': 'Расширение недоступно в магазине (удалено Google или несовместимо). Например, старые MV2-блокировщики убраны — попробуйте их MV3-версии',
          'not-crx': 'Магазин вернул не CRX-файл',
          'unpack': 'Ошибка распаковки: ' + ((res && res.message) || ''),
          'no-manifest': 'В архиве расширения нет manifest.json',
        };
        showToast({ kind: 'error', title: 'Расширение не установлено', body: msgs[(res && res.reason)] || 'Неизвестная ошибка' });
        installBtn.disabled = false;
        installBtn.textContent = 'Установить';
      }
    };
    if (installBtn) installBtn.onclick = doInstall;
    if (urlInput) urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doInstall(); } });
  };
  showModal('Расширения', '<div></div>');
  render();
}

// ============================================================
//  ПОИСК ПО ВКЛАДКАМ
// ============================================================
function showTabSearch() {
  const html = `
    <input type="text" id="tab-search-input" placeholder="Введите часть заголовка или адреса..." autofocus>
    <div class="modal-list" id="tab-search-list" style="margin-top:8px;"></div>
  `;
  showModal('Поиск по вкладкам', html);
  const input = document.getElementById('tab-search-input');
  const list = document.getElementById('tab-search-list');
  const render = (filter = '') => {
    const f = filter.trim().toLowerCase();
    list.innerHTML = '';
    tabs.forEach((t) => {
      const title = t.title || '';
      const url = t.url || '';
      if (f && !title.toLowerCase().includes(f) && !url.toLowerCase().includes(f)) return;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'modal-list-item tab-search-result';
      el.innerHTML = `<span><span class="title">${escapeHtml(title || 'Без названия')}</span><span class="url">${escapeHtml(url || '(новая вкладка)')}</span></span>`;
      el.onclick = () => { hideModal(); activateTab(t.id); };
      list.appendChild(el);
    });
    if (!list.children.length) list.innerHTML = '<div style="color:#83839a;padding:12px;">Ничего не найдено</div>';
  };
  render();
  input.addEventListener('input', () => render(input.value));
  const move = (event) => {
    const rows = [...list.querySelectorAll('button')];
    if (!rows.length) return;
    if (event.key === 'Enter' && event.target === input) {
      event.preventDefault();
      rows[0].click();
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const index = rows.indexOf(event.target);
      const next = index + (event.key === 'ArrowDown' ? 1 : -1);
      (rows[next] || (next < 0 && index < 0 ? rows.at(-1) : input)).focus();
    }
  };
  input.addEventListener('keydown', move);
  list.addEventListener('keydown', move);
  input.focus();
}

// ============================================================
//  COMMAND PALETTE
// ============================================================
let paletteItems = [];
let paletteIndex = -1;

function openPalette() {
  paletteOverlay.classList.add('open');
  paletteInput.value = '';
  paletteInput.focus();
  renderPalette();
}
function closePalette() { paletteOverlay.classList.remove('open'); }

function renderPalette() {
  const q = paletteInput.value.toLowerCase().trim();
  const out = [];
  const I = MIC;
  const IPAL = I.palette;
  const commands = [
    { svg: I.plus, title: 'Новая вкладка', action: () => createTab(null) },
    { svg: I.clock, title: 'История', action: showHistory },
    { svg: I.star, title: 'Закладки', action: showBookmarks },
    { svg: I.download, title: 'Загрузки', action: showDownloads },
    { svg: I.download, title: 'Загрузки (страница)', action: showDownloadsPage },
    { svg: I.key, title: 'Менеджер паролей', action: showPasswordManager },
    { svg: I.note, title: 'Автозаполнение', action: showAutofill },
    { svg: I.note, title: 'Заметки', action: showNotes },
    { svg: I.check, title: 'Задачи', action: showTasks },
    { svg: I.bookmark, title: 'Прочитать позже', action: showReadLater },
    { svg: I.folder, title: 'Недавно закрытые', action: showClosedTabs },
    { svg: I.save, title: 'Сохранённые сессии', action: showSavedSessions },
    { svg: I.puzzle, title: 'Расширения', action: showExtensions },
    { svg: I.cookie, title: 'Cookies и данные', action: showCookiesManager },
    { svg: I.gear, title: 'Настройки', action: showSettings },
    { svg: I.keyboard, title: 'Горячие клавиши', action: showKeybindings },
    { svg: IPAL, title: 'Темы', action: openThemesMenu },
    { svg: I.image, title: 'Обои', action: openWallpaperMenu },
    { svg: I.trash, title: 'Очистить данные', action: clearDataDialog },
    { svg: I.backupOut, title: 'Резервная копия (экспорт)', action: () => API.backupExport() },
    { svg: I.backupIn, title: 'Импорт резервной копии', action: async () => { if (await API.backupImport()) location.reload(); } },
    { svg: I.incognito, title: 'Приватное окно', action: openPrivateWindow },
    { svg: I.camera, title: 'Скриншот', action: () => takeScreenshot(false) },
    { svg: I.camera, title: 'Скриншот (вся страница)', action: () => takeScreenshot(true) },
    { svg: I.print, title: 'Печать', action: printPage },
    { svg: I.print, title: 'Предпросмотр печати', action: printPreview },
    { svg: I.file, title: 'Сохранить как PDF', action: savePdf },
    { svg: I.book, title: 'Режим чтения', action: readingMode },
    { svg: I.qr, title: 'QR-код страницы', action: showQRForCurrentPage },
    { svg: I.send, title: 'Поделиться в Telegram', action: () => sharePage('telegram') },
    { svg: I.mail, title: 'Поделиться по Email', action: () => sharePage('email') },
    { svg: I.pwa, title: 'Открыть как приложение (PWA)', action: () => { const t = currentTab(); if (t) openAsPwa(t.url, t.title); } },
    { svg: I.shortcut, title: 'Создать ярлык на рабочем столе', action: () => { const t = currentTab(); if (t) createPwaShortcut(t.url, t.title); } },
  ];
  commands.forEach((c) => { if (!q || c.title.toLowerCase().includes(q)) out.push({ ...c, type: 'cmd' }); });
  tabs.forEach((t) => {
    const hay = (t.title + ' ' + t.url).toLowerCase();
    if (!q || hay.includes(q)) out.push({ svg: MIC.file, title: t.title, sub: t.url, type: 'tab', action: () => activateTab(t.id) });
  });
  HISTORY.slice(-50).reverse().forEach((h) => {
    const hay = (h.title + ' ' + h.url).toLowerCase();
    if (q && hay.includes(q)) out.push({ svg: MIC.clock, title: h.title, sub: h.url, type: 'hist', action: () => { const t = currentTab(); if (t) loadInTab(t, h.url); } });
  });
  paletteItems = out.slice(0, 40);
  paletteIndex = paletteItems.length ? 0 : -1;
  paletteList.innerHTML = '';
  paletteItems.forEach((it, i) => {
    const el = document.createElement('div');
    el.className = 'palette-item' + (i === paletteIndex ? ' active' : '');
    el.innerHTML = `<span class="pi-icon">${it.svg || escapeHtml(it.icon || '')}</span>
      <span class="pi-title">${escapeHtml(it.title)}</span>
      ${it.sub ? `<span class="pi-sub">${escapeHtml(it.sub).slice(0, 60)}</span>` : ''}`;
    el.onmousedown = (e) => { e.preventDefault(); paletteIndex = i; applyPalette(); };
    paletteList.appendChild(el);
  });
  if (!paletteItems.length) paletteList.innerHTML = '<div style="padding:12px;color:#83839a;">Ничего не найдено</div>';
}
function movePalette(delta) {
  if (!paletteItems.length) return;
  paletteIndex = (paletteIndex + delta + paletteItems.length) % paletteItems.length;
  paletteList.querySelectorAll('.palette-item').forEach((el, i) => el.classList.toggle('active', i === paletteIndex));
}
function applyPalette() {
  const it = paletteItems[paletteIndex];
  if (!it) return;
  closePalette();
  try { it.action(); } catch { }
}

// ============================================================
//  МЕНЮ
// ============================================================
// Иконки меню (16px, monochrome line)
const MIC = (() => {
  const s = (inner) => '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + inner + '</svg>';
  return {
    plus: s('<path d="M12 5v14M5 12h14"/>'),
    incognito: s('<path d="M3.5 10.5h17"/><path d="M6 10.5L7 6a2 2 0 0 1 2-1.5h6A2 2 0 0 1 17 6l1 4.5"/><circle cx="8" cy="15" r="2.8"/><circle cx="16" cy="15" r="2.8"/><path d="M10.8 15h2.4"/>'),
    translate: s('<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>'),
    clock: s('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    star: s('<path d="M12 4l2.4 5 5.4.7-4 3.7 1 5.3L12 16l-4.8 2.7 1-5.3-4-3.7L9.6 9z"/>'),
    download: s('<path d="M12 4v10m0 0l-4-4m4 4l4-4M5 19h14"/>'),
    key: s('<circle cx="7.5" cy="14.5" r="3"/><path d="M10 12.5L20 3.5M16 7.5L18 9.5M13.5 10l1.5 1.5"/>'),
    note: s('<path d="M4 20l4-1L19.5 7.5a2 2 0 0 0-3-3L5 16z"/><path d="M14 7l3 3"/>'),
    check: s('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 12l2.2 2.2L15.5 9.5"/>'),
    bookmark: s('<path d="M7 4h10v17l-5-4-5 4z"/>'),
    undo: s('<path d="M4 5v5h5"/><path d="M4.6 10a8 8 0 1 1 7.4 9.5"/>'),
    save: s('<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4"/><rect x="8" y="13" width="8" height="6"/>'),
    puzzle: s('<path d="M4 8h4.5V5.5a1.6 1.6 0 0 1 3.2 0V8H16v3.2h2.4a1.6 1.6 0 0 1 0 3.2H16V20H4z"/>'),
    search: s('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>'),
    sparkles: s('<path d="M12 4l1.5 4.5L18 10l-4.5 1.5L12 16l-1.5-4.5L6 10l4.5-1.5z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
    wrench: s('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4L15 12l-3-3z"/>'),
    shield: s('<path d="M12 3l7 3v6c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6z"/>'),
    image: s('<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M5 17l5-5 4 4 3-3 2 2"/>'),
    external: s('<path d="M9 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3"/><path d="M13 4h7v7"/><path d="M21 4l-9 9"/>'),
    gear: s('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>'),
    keyboard: s('<rect x="3" y="7" width="18" height="11" rx="2"/><path d="M7 11h.01M11 11h.01M15 11h.01M7 14.5h10"/>'),
    maximize: s('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
    send: s('<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-8-8-4z"/>'),
    info: s('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><path d="M12 8h.01"/>'),
    user: s('<circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6"/>'),
    camera: s('<rect x="3.5" y="7" width="17" height="13" rx="2.5"/><circle cx="12" cy="13.5" r="3.5"/><path d="M8 7l1.5-3h5L16 7"/>'),
    print: s('<path d="M7 8V3.5h10V8"/><rect x="4" y="8" width="16" height="9" rx="2"/><path d="M7 13h10v7H7z"/>'),
    file: s('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
    book: s('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/>'),
    qr: s('<rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><path d="M14 14h3v3h-3zM20 17v3h-3"/>'),
    globe: s('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.3 4 5 4 8.5s-1.5 6.2-4 8.5c-2.5-2.3-4-5-4-8.5s1.5-6.2 4-8.5z"/>'),
    pwa: s('<rect x="3.5" y="5" width="17" height="11.5" rx="2"/><path d="M9 20h6M12 16.5V20"/>'),
    shortcut: s('<rect x="4" y="14" width="16" height="6" rx="2"/><path d="M12 3v9m0 0l-3.5-3.5M12 12l3.5-3.5"/>'),
    cookie: s('<circle cx="12" cy="12" r="8.5"/><path d="M9 8.5h.01M14.5 10.5h.01M10 15.5h.01"/>'),
    back: s('<path d="M14.5 5.5L8 12l6.5 6.5"/>'),
    chev: s('<path d="M9.5 5.5L16 12l-6.5 6.5"/>'),
    checkmark: s('<path d="M5 12.5l4.5 4.5L19 8"/>'),
    minus: s('<path d="M5 12h14"/>'),
    trash: s('<path d="M4.5 7h15"/><path d="M9 7V4.5h6V7"/><path d="M6 7l1 12.5h10L18 7"/><path d="M10 11v5M14 11v5"/>'),
    backupIn: s('<path d="M12 4v11m0 0l-4-4m4 4l4-4"/><rect x="4" y="15" width="16" height="5" rx="1.5"/>'),
    backupOut: s('<path d="M12 15V4m0 0L8 8m4-4l4 4"/><rect x="4" y="15" width="16" height="5" rx="1.5"/>'),
    folder: s('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    palette: s('<path d="M11.8 3a9 9 0 1 0 0 18h1.2a2.2 2.2 0 0 0 0-4.4h-1a4.8 4.8 0 0 1 0-9.6h1.2A2.2 2.2 0 0 0 14.4 3z"/><circle cx="8.5" cy="10.3" r="0.9"/><circle cx="12" cy="7.4" r="0.9"/><circle cx="15.4" cy="9.8" r="0.9"/><circle cx="9.6" cy="14.8" r="0.9"/>'),
    calc: s('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6"/><path d="M9 11.5h0.01M12 11.5h0.01M15 11.5h0.01M9 14.5h0.01M12 14.5h0.01M15 14.5h0.01M9 17.5h0.01M12 17.5h3"/>'),
    sound: s('<path d="M11 5L6.5 9H3.5v6h3L11 19z"/><path d="M15.5 8.6a4.8 4.8 0 0 1 0 6.8"/><path d="M18.2 6.2a8.4 8.4 0 0 1 0 11.6"/>'),
    mute: s('<path d="M11 5L6.5 9H3.5v6h3L11 19z"/><path d="M21.5 9.5l-5.5 5M16 9.5l5.5 5"/>'),
    close: s('<path d="M6 6l12 12M18 6L6 18"/>'),
    play: s('<path d="M8 5.5l11 6.5-11 6.5z"/>'),
    pause: s('<path d="M8 5v14M16 5v14"/>'),
    restore: s('<rect x="4" y="4" width="12" height="12" rx="1.5"/><path d="M8 20h12V8"/>'),
    maximizeWin: s('<rect x="4" y="4" width="16" height="16" rx="1.5"/>'),
    mail: s('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
    mail: s('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
  };
})();

// ====== Картинка-в-картинке: видео плавает поверх окон ======
function togglePip() {
  const t = currentTab();
  if (!t || !t.webview) return;
  const js = '(function(){try{if(!document.pictureInPictureEnabled)return"disabled";' +
    'var v=document.querySelector("video");if(!v)return"no-video";' +
    'if(document.pictureInPictureElement){document.exitPictureInPicture();return"exit";}' +
    'var p=v.requestPictureInPicture();return p.then(function(){return"pip";}).catch(function(e){return"err:"+((e&&e.message)||e);});' +
    '}catch(e){return"err:"+((e&&e.message)||e);}})()';
  Promise.resolve(t.webview.executeJavaScript(js, true)).then((r) => {
    const s = String(r || '');
    if (s === 'no-video') showToast({ kind: 'info', title: 'Картинка-в-картинке', body: 'На странице нет видео — сначала запусти ролик' });
    else if (s === 'disabled') showToast({ kind: 'error', title: 'Картинка-в-картинке', body: 'Функция недоступна на этой странице' });
    else if (s.startsWith('err:')) showToast({ kind: 'error', title: 'Картинка-в-картинке', body: s.slice(4) });
  }).catch(() => { });
}

// ====== Мастер первого запуска (3 шага, с анимацией) ======
let wzStylesDone = false;
function ensureWizardStyles() {
  if (wzStylesDone) return;
  wzStylesDone = true;
  const st = document.createElement('style');
  st.id = 'wz-style';
  st.textContent =
    '#wz-overlay { position:fixed; inset:0; z-index:5000; display:flex; align-items:center; justify-content:center; background:rgba(8,9,14,0.55); backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); opacity:0; animation:wzFade .35s ease forwards; }' +
    '#wz-overlay.closing { animation:wzFadeOut .3s ease forwards; }' +
    '@keyframes wzFade { to { opacity:1 } } @keyframes wzFadeOut { from { opacity:1 } to { opacity:0 } }' +
    '.wz-card { width:min(560px, 92vw); max-height:86vh; overflow-y:auto; border-radius:22px; background:rgba(24,25,34,0.88); border:1px solid rgba(255,255,255,0.14); box-shadow:0 24px 80px rgba(0,0,0,0.5); padding:30px 34px 24px; box-sizing:border-box; transform:translateY(26px) scale(.96); opacity:0; animation:wzCard .5s cubic-bezier(.16,1,.3,1) .05s forwards; }' +
    '.wz-card.closing { animation:wzCardOut .28s ease forwards; }' +
    '@keyframes wzCard { to { transform:none; opacity:1 } } @keyframes wzCardOut { to { transform:translateY(16px) scale(.97); opacity:0 } }' +
    '.wz-step { animation:wzStep .32s cubic-bezier(.16,1,.3,1); } @keyframes wzStep { from { opacity:0; transform:translateX(26px) } to { opacity:1; transform:none } }' +
    '.wz-orb { width:92px; height:92px; border-radius:28px; margin:0 auto 16px; background:linear-gradient(135deg,#a855f7,#6366f1 55%,#22d3ee); display:flex; align-items:center; justify-content:center; font-size:44px; font-weight:800; color:#fff; box-shadow:0 14px 40px rgba(124,58,237,.45), inset 0 1px 0 rgba(255,255,255,.35); animation:wzFloat 3.2s ease-in-out infinite; position:relative; overflow:hidden; }' +
    '.wz-orb::after { content:""; position:absolute; top:-60%; left:-40%; width:55%; height:220%; background:linear-gradient(100deg, transparent, rgba(255,255,255,.35), transparent); transform:rotate(16deg); animation:wzSheen 2.8s ease-in-out infinite; }' +
    '@keyframes wzFloat { 0%,100% { transform:translateY(0) } 50% { transform:translateY(-7px) } }' +
    '@keyframes wzSheen { 0% { left:-45% } 55% { left:115% } 100% { left:115% } }' +
    '.wz-title { font-size:21px; font-weight:800; text-align:center; margin:2px 0 8px 0; color:#f5f6fa; }' +
    '.wz-sub { font-size:13.5px; line-height:1.55; text-align:center; color:#9aa1b5; margin:0 0 16px 0; }' +
    '.wz-mini { font-size:12.5px; text-align:center; color:#7c8397; margin:-10px 0 0 0; }' +
    '.wz-btns { display:flex; gap:10px; margin-top:16px; }' +
    '.wz-primary { flex:1.4; background:var(--umo-accent) !important; color:#fff !important; border-color:transparent !important; }' +
    '.wz-skip { display:block; margin:12px auto 0; background:none; border:none; color:#7c8397; font-size:12.5px; cursor:pointer; padding:6px 10px; border-radius:8px; }' +
    '.wz-skip:hover { color:#dfe0e8; }' +
    '.wz-dots { display:flex; gap:6px; justify-content:center; margin-top:18px; }' +
    '.wz-dot { width:7px; height:7px; border-radius:4px; background:rgba(255,255,255,.22); transition:all .3s cubic-bezier(.16,1,.3,1); animation:wzDotBreathe 2.2s ease-in-out infinite; }' +
    '.wz-dot:nth-child(2) { animation-delay:.25s; }' +
    '.wz-dot:nth-child(3) { animation-delay:.5s; }' +
    '.wz-dot.active { width:22px; background:var(--umo-accent); animation:wzDotPop .45s cubic-bezier(.2,.9,.3,1.4), wzDotPulse 1.8s ease-out .5s infinite; }' +
    '@keyframes wzDotBreathe { 0%,100% { opacity:.45; transform:scale(.82); } 50% { opacity:.95; transform:scale(1); } }' +
    '@keyframes wzDotPop { 0% { transform:scale(.55); } 60% { transform:scale(1.18); } 100% { transform:scale(1); } }' +
    '@keyframes wzDotPulse { 0% { box-shadow:0 0 0 0 rgba(168,85,247,.45); } 70% { box-shadow:0 0 0 7px rgba(168,85,247,0); } 100% { box-shadow:0 0 0 0 rgba(168,85,247,0); } }' +
    '.wz-theme-row { display:flex; gap:12px; margin:4px 0 6px 0; }' +
    '.wz-theme-card { flex:1; border-radius:14px; padding:10px; cursor:pointer; border:2px solid rgba(255,255,255,.10); background:rgba(255,255,255,.05); transition:all .2s ease; text-align:center; font-size:13.5px; font-weight:600; }' +
    '.wz-theme-card:hover { border-color:rgba(255,255,255,.25); }' +
    '.wz-theme-card.active { border-color:var(--umo-accent); background:rgba(168,85,247,.10); }' +
    '.wz-theme-prev { height:78px; border-radius:9px; margin-bottom:9px; position:relative; overflow:hidden; }' +
    '.wz-prev-light { background:linear-gradient(160deg,#8ec5ff,#dcebff 55%,#f8fbff); }' +
    '.wz-prev-dark { background:linear-gradient(160deg,#14151d,#23242e); }' +
    '.wz-prev-bar { position:absolute; top:8px; left:8px; right:8px; height:12px; border-radius:6px; }' +
    '.wz-prev-light .wz-prev-bar { background:rgba(255,255,255,.85); box-shadow:0 1px 4px rgba(30,60,120,.18); }' +
    '.wz-prev-dark .wz-prev-bar { background:rgba(255,255,255,.12); }' +
    '.wz-prev-tiles { position:absolute; top:28px; left:8px; right:8px; display:flex; gap:6px; }' +
    '.wz-prev-tiles i { flex:1; height:34px; border-radius:7px; display:block; }' +
    '.wz-prev-light .wz-prev-tiles i { background:rgba(255,255,255,.75); box-shadow:0 1px 3px rgba(30,60,120,.15); }' +
    '.wz-prev-dark .wz-prev-tiles i { background:rgba(255,255,255,.09); }' +
    '.wz-imp-note { font-size:12.5px; color:#9aa1b5; margin-top:8px; }';
  document.head.appendChild(st);
}

// Иконки мастера — из общего набора MIC (как в меню приложения)
function wzIco(name, size, color) {
  const map = { wave: 'sparkles', check: 'check', party: 'sparkles', sparkles: 'sparkles' };
  const s = size || 18;
  const icon = (MIC[map[name] || name] || '').replace('width="16" height="16"', 'width="' + s + '" height="' + s + '"');
  return '<span style="display:inline-block;vertical-align:-3px;margin-left:3px;color:' + (color || 'var(--umo-accent)') + ';">' + icon + '</span>';
}

function showFirstRunWizard() {
  if (document.getElementById('wz-overlay')) return;
  ensureWizardStyles();
  const overlay = document.createElement('div');
  overlay.id = 'wz-overlay';
  const card = document.createElement('div');
  card.className = 'wz-card';
  card.innerHTML = '<div class="wz-step" id="wz-step-area"></div>';
  // Точки живут вне пересоздаваемого шага — тогда активная точка «перепрыгивает» плавно
  const dotsEl = document.createElement('div');
  dotsEl.className = 'wz-dots';
  dotsEl.innerHTML = '<div class="wz-dot"></div><div class="wz-dot"></div><div class="wz-dot"></div>';
  card.appendChild(dotsEl);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  let step = 1;
  let wizTheme = SETTINGS.theme === 'dark' ? 'dark' : 'light';
  let wizGlass = SETTINGS.liquid_glass !== false;
  const imp = { loading: true, browsers: [], done: false, msg: '' };

  const finish = async () => {
    try { SETTINGS.wizard_done = true; await API.saveSettings(SETTINGS); } catch { }
    overlay.classList.add('closing');
    card.classList.add('closing');
    setTimeout(() => { try { overlay.remove(); } catch { } }, 320);
  };

  const skipHtml = '<button class="wz-skip" id="wz-skip">Пропустить</button>';

  function impAreaHtml() {
    if (imp.loading) return '<div class="wz-imp-note" style="text-align:center;">Ищу установленные браузеры…</div>';
    if (!imp.browsers.length) return '<div class="wz-imp-note" style="text-align:center;">Другие браузеры не нашлись — начнём с чистого листа ' + wzIco('sparkles', 15) + '</div>';
    let rows = '';
    imp.browsers.forEach((b, bi) => {
      (b.profiles || []).forEach((p, pi) => {
        const note = [p.hasBm ? 'закладки' : '', p.hasHist ? 'история' : '', p.hasPass ? 'пароли' : ''].filter(Boolean).join(' · ');
        rows += '<label style="display:flex;align-items:center;gap:9px;padding:6px 4px;font-size:14px;cursor:pointer;">' +
          '<input type="radio" name="wz-src" value="' + escapeHtml(b.id) + '|' + escapeHtml(p.sub) + '"' + (bi === 0 && pi === 0 ? ' checked' : '') + ' style="width:16px;height:16px;margin:0;padding:0;flex:none;appearance:auto;-webkit-appearance:auto;accent-color:var(--umo-accent);cursor:pointer;">' +
          '<span>' + escapeHtml(b.name) + (b.profiles.length > 1 ? ' — ' + escapeHtml(p.sub) : '') + '</span>' +
          '<span style="margin-left:auto;color:#7c8397;font-size:12px;white-space:nowrap;">' + escapeHtml(note) + '</span></label>';
      });
    });
    return '<div style="margin:0 0 6px 0;">' + rows + '</div>' +
      '<label style="display:flex;align-items:center;gap:9px;padding:3px;font-size:13.5px;cursor:pointer;"><input type="checkbox" id="wz-kbm" checked style="margin:0;flex:none;"> Закладки</label>' +
      '<label style="display:flex;align-items:center;gap:9px;padding:3px;font-size:13.5px;cursor:pointer;"><input type="checkbox" id="wz-khist" checked style="margin:0;flex:none;"> История</label>' +
      '<label style="display:flex;align-items:center;gap:9px;padding:3px;font-size:13.5px;cursor:pointer;"><input type="checkbox" id="wz-kpass" checked style="margin:0;flex:none;"> Пароли</label>' +
      '<button class="modal-btn" id="wz-imp-go" style="width:100%;margin-top:10px;box-sizing:border-box;">Импортировать</button>' +
      (imp.done ? '<div class="wz-imp-note" style="text-align:center;">' + wzIco('check', 15, '#22c55e') + ' ' + escapeHtml(imp.msg) + '</div>' : '');
  }

  function stepHtml() {
    if (step === 1) {
      return '<div class="wz-orb">U</div>' +
        '<div class="wz-title">Привет! Это Umo ' + wzIco('wave', 22) + '</div>' +
        '<div class="wz-sub">Твой новый быстрый браузер с менеджером паролей и стильным интерфейсом.</div>' +
        '<div class="wz-mini">Это займет не больше 30 секунд.</div>' +
        '<div class="wz-btns"><button class="modal-btn wz-primary" id="wz-next">Начать</button></div>' + skipHtml;
    }
    if (step === 2) {
      return '<div class="wz-title">Забери всё из старого браузера</div>' +
        '<div class="wz-sub">Закладки, история и пароли переносятся в пару кликов — вручную ничего переписывать не надо.</div>' +
        '<div id="wz-imp-area">' + impAreaHtml() + '</div>' +
        '<div class="wz-btns"><button class="modal-btn" id="wz-back" style="flex:1;">Назад</button><button class="modal-btn wz-primary" id="wz-next">Далее</button></div>' + skipHtml;
    }
    return '<div class="wz-title">Выбери оформление</div>' +
      '<div class="wz-sub">Можно поменять в любой момент — Меню → Оформление.</div>' +
      '<div class="wz-theme-row">' +
      '<div class="wz-theme-card' + (wizTheme === 'light' ? ' active' : '') + '" id="wz-th-light"><div class="wz-theme-prev wz-prev-light"><div class="wz-prev-bar"></div><div class="wz-prev-tiles"><i></i><i></i><i></i></div></div><div>Светлая</div><div style="font-size:10.5px;color:#7c8397;margin-top:2px;">Liquid Glass</div></div>' +
      '<div class="wz-theme-card' + (wizTheme === 'dark' ? ' active' : '') + '" id="wz-th-dark"><div class="wz-theme-prev wz-prev-dark"><div class="wz-prev-bar"></div><div class="wz-prev-tiles"><i></i><i></i><i></i></div></div><div>Тёмная</div><div style="font-size:10.5px;color:#7c8397;margin-top:2px;">Стандартная</div></div>' +
      '</div>' +
      '<label style="display:flex;align-items:center;gap:9px;padding:6px 2px;font-size:13.5px;cursor:pointer;"><input type="checkbox" id="wz-glass" style="margin:0;flex:none;"' + (wizGlass ? ' checked' : '') + '> Жидкое стекло — полупрозрачные панели и размытие</label>' +
      '<div class="wz-btns"><button class="modal-btn" id="wz-back" style="flex:1;">Назад</button><button class="modal-btn wz-primary" id="wz-done">Начать пользоваться ' + wzIco('party', 16, '#fff') + '</button></div>';
  }

  function bindImpArea() {
    const area = card.querySelector('#wz-imp-area');
    const go = area && area.querySelector('#wz-imp-go');
    if (!go) return;
    go.onclick = async () => {
      const srcEl = card.querySelector('input[name="wz-src"]:checked');
      if (!srcEl) return;
      const kinds = {
        bookmarks: !!(area.querySelector('#wz-kbm') || {}).checked,
        history: !!(area.querySelector('#wz-khist') || {}).checked,
        passwords: !!(area.querySelector('#wz-kpass') || {}).checked,
      };
      if (!kinds.bookmarks && !kinds.history && !kinds.passwords) return;
      const [bid, sub] = srcEl.value.split('|');
      go.disabled = true; go.textContent = 'Импортирую…';
      const r = await runBrowserImport(bid, sub, kinds);
      if (r.error) { imp.msg = ''; go.textContent = 'Импортировать'; showToast({ kind: 'error', title: 'Импорт не удался', body: 'Причина: ' + r.error }); return; }
      imp.done = true;
      const parts = [];
      if (r.nb) parts.push('закладок: ' + r.nb);
      if (r.nh) parts.push('истории: ' + r.nh);
      if (r.np) parts.push('паролей: ' + r.np);
      imp.msg = parts.length ? 'Импортировано — ' + parts.join(', ') + (r.pwNote || '') : 'Всё уже было в Umo — переносить нечего';
      const a = card.querySelector('#wz-imp-area');
      if (a) a.innerHTML = '<div class="wz-imp-note" style="text-align:center;font-size:14px;color:#dfe0e8;">' + wzIco('check', 16, '#22c55e') + ' ' + escapeHtml(imp.msg) + '</div>';
      showToast({ kind: 'success', title: 'Импорт завершён' });
    };
  }

  function render() {
    card.querySelector('#wz-step-area').innerHTML = stepHtml();
    Array.prototype.forEach.call(card.querySelectorAll('.wz-dot'), (d, i) => d.classList.toggle('active', i + 1 === step));
    const skip = card.querySelector('#wz-skip');
    if (skip) skip.onclick = finish;
    const back = card.querySelector('#wz-back');
    if (back) back.onclick = () => { step = step === 3 ? 2 : 1; render(); };
    const next = card.querySelector('#wz-next');
    if (next) next.onclick = () => { step = step === 1 ? 2 : 3; render(); };
    if (step === 2) {
      // детект браузеров асинхронно — обновляем только область импорта
      API.importBrowserDetect().then((data) => {
        imp.loading = false;
        imp.browsers = (data && data.browsers) || [];
        const a = card.querySelector('#wz-imp-area');
        if (a) { a.innerHTML = impAreaHtml(); bindImpArea(); }
      }).catch(() => { imp.loading = false; });
    }
    if (step === 3) {
      const l = card.querySelector('#wz-th-light');
      const d = card.querySelector('#wz-th-dark');
      if (l) l.onclick = () => { wizTheme = 'light'; setTheme('light'); render(); };
      if (d) d.onclick = () => { wizTheme = 'dark'; setTheme('dark'); render(); };
      const gl = card.querySelector('#wz-glass');
      if (gl) gl.onchange = () => { wizGlass = gl.checked; setLiquidGlass(wizGlass); };
      const done = card.querySelector('#wz-done');
      if (done) done.onclick = finish;
    }
  }

  render();
}

// ====== Общий запуск импорта из стороннего браузера (модалка + мастер) ======
async function runBrowserImport(browserId, sub, kinds) {
  const res = await API.importBrowserRun({ browserId, sub, kinds });
  if (!res || !res.ok) return { error: res ? res.reason : 'неизвестно' };
  let nb = 0, nh = 0, np = 0, pwNote = '';
  if (kinds.bookmarks && Array.isArray(res.bookmarks)) {
    res.bookmarks.forEach((b) => {
      if (b && b.url && !BOOKMARKS.some((x) => x.url === b.url)) {
        BOOKMARKS.push({ title: b.title || b.url, url: b.url, folder: b.folder || '' });
        nb++;
      }
    });
    if (nb) await API.saveBookmarks(BOOKMARKS);
  }
  if (kinds.history && Array.isArray(res.history)) {
    res.history.forEach((h) => {
      if (h && h.url && !HISTORY.some((x) => x.url === h.url)) {
        HISTORY.push({ title: h.title || h.url, url: h.url, ts: h.ts || Date.now() });
        nh++;
      }
    });
    if (nh) await API.saveHistory(HISTORY);
  }
  if (kinds.passwords && res.passwords) {
    np = Number(res.passwords.added) || 0;
    if (np) refreshPasswordManager();
    if (res.passwords.appBound) pwNote = ' (' + res.passwords.appBound + ' защищены новой системой Chrome — пропущены)';
    else if (res.passwords.failed) pwNote = ' (' + res.passwords.failed + ' не расшифровалось)';
  }
  try { renderBookmarksBar(); } catch { }
  return { nb, nh, np, pwNote };
}

// ====== Импорт закладок и истории из Chrome / Яндекс / Edge / Brave ======
async function showImportBrowser() {
  let data = null;
  showToast({ kind: 'info', title: 'Ищу установленные браузеры…' });
  try { data = await API.importBrowserDetect(); } catch { }
  const browsers = (data && data.browsers) || [];
  if (!browsers.length) {
    showModal('Импорт из браузера', '<div style="font-size:14px;line-height:1.6;">Не нашёл установленные браузеры (Chrome, Яндекс, Edge, Brave). Установи один из них — и импорт появится здесь.</div>');
    return;
  }
  let rows = '';
  browsers.forEach((b, bi) => {
    (b.profiles || []).forEach((p, pi) => {
      const note = [p.hasBm ? 'закладок: ' + p.bmCount : '', p.hasHist ? 'история' : '', p.hasPass ? 'пароли' : ''].filter(Boolean).join(' · ');
      rows += '<label style="display:flex;align-items:center;gap:9px;padding:7px 4px;font-size:14px;cursor:pointer;">' +
        '<input type="radio" name="imp-src" value="' + escapeHtml(b.id) + '|' + escapeHtml(p.sub) + '"' + (bi === 0 && pi === 0 ? ' checked' : '') + ' style="width:16px;height:16px;margin:0;padding:0;flex:none;appearance:auto;-webkit-appearance:auto;accent-color:var(--umo-accent);cursor:pointer;">' +
        '<span>' + escapeHtml(b.name) + (b.profiles.length > 1 ? ' — ' + escapeHtml(p.sub) : '') + '</span>' +
        '<span style="margin-left:auto;color:#7c8397;font-size:12px;white-space:nowrap;">' + escapeHtml(note) + '</span></label>';
    });
  });
  const I = MIC;
  const hasPassById = {};
  browsers.forEach((b) => (b.profiles || []).forEach((p) => { hasPassById[b.id + '|' + p.sub] = !!p.hasPass; }));
  showModal('Импорт из браузера', `
    <div style="font-size:13px;color:#7c8397;margin:0 0 6px 0;">Выбери браузер — и что забрать:</div>
    <div style="margin:0 0 8px 0;">${rows}</div>
    <label style="display:flex;align-items:center;gap:9px;padding:4px;font-size:14px;cursor:pointer;"><input type="checkbox" id="imp-bm" checked style="margin:0;flex:none;"> Закладки</label>
    <label style="display:flex;align-items:center;gap:9px;padding:4px;font-size:14px;cursor:pointer;"><input type="checkbox" id="imp-hist" checked style="margin:0;flex:none;"> История</label>
    <label id="imp-pass-label" style="display:flex;align-items:center;gap:9px;padding:4px;font-size:14px;cursor:pointer;"><input type="checkbox" id="imp-pass" style="margin:0;flex:none;"> Пароли <span id="imp-pass-note" style="color:#7c8397;font-size:12px;"></span></label>
    <div style="font-size:12px;color:#7c8397;margin-top:10px;line-height:1.5;">Пароли расшифровываются на этом компьютере (как это делает сам Chrome). Совсем новые версии Chrome могут защищать их по-новому — такие записи пропускаться.</div>
    <div style="display:flex;gap:8px;margin-top:14px;">
      <button class="modal-btn" id="imp-go" style="flex:1;">${I.download}Импортировать</button>
      <button class="modal-btn" id="imp-cancel" style="flex:1;">Отмена</button>
    </div>`);
  const passBox = document.getElementById('imp-pass');
  const passNote = document.getElementById('imp-pass-note');
  const passLabel = document.getElementById('imp-pass-label');
  const syncPassBox = () => {
    const srcEl = document.querySelector('input[name="imp-src"]:checked');
    const ok = srcEl && hasPassById[srcEl.value];
    const isYx = srcEl && srcEl.value.indexOf('yandex|') === 0;
    passBox.disabled = !ok;
    passBox.checked = !!ok;
    passLabel.style.cursor = ok ? 'pointer' : 'default';
    passNote.textContent = ok ? '' : (isYx ? '— у Яндекса пароли в собственном закрытом формате, перенести их нельзя' : '— в этом браузере нет сохранённых паролей');
  };
  syncPassBox();
  document.querySelectorAll('input[name="imp-src"]').forEach((r) => r.addEventListener('change', syncPassBox));
  passLabel.addEventListener('click', (e) => {
    if (passBox.disabled) {
      e.preventDefault();
      showToast({ kind: 'info', title: 'Пароли недоступны', body: passNote.textContent.replace('— ', '') });
    }
  });
  document.getElementById('imp-cancel').onclick = hideModal;
  document.getElementById('imp-go').onclick = async () => {
    const srcEl = document.querySelector('input[name="imp-src"]:checked');
    const kinds = {
      bookmarks: !!document.getElementById('imp-bm').checked,
      history: !!document.getElementById('imp-hist').checked,
      passwords: !!document.getElementById('imp-pass').checked,
    };
    if (!srcEl || (!kinds.bookmarks && !kinds.history && !kinds.passwords)) { hideModal(); return; }
    const [bid, sub] = srcEl.value.split('|');
    const btn = document.getElementById('imp-go');
    btn.disabled = true; btn.textContent = 'Импортирую…';
    const r = await runBrowserImport(bid, sub, kinds);
    hideModal();
    if (r.error) { showToast({ kind: 'error', title: 'Импорт не удался', body: 'Причина: ' + r.error }); return; }
    const total = (r.nb || 0) + (r.nh || 0) + (r.np || 0);
    showToast({ kind: total ? 'success' : 'info', title: total ? 'Импортировано: закладок ' + r.nb + ', истории ' + r.nh + ', паролей ' + r.np : 'Новых данных не нашлось — всё уже есть в Umo' + (r.pwNote || '') });
  };
}

function openMenu(target) {
  const I = MIC;

  const toolsSub = [
    { text: 'Скриншот области', hint: 'Ctrl+Shift+S', ico: I.camera, action: () => regionScreenshot() },
    { text: 'Скриншот страницы', ico: I.camera, action: () => takeScreenshot(false) },
    { text: 'Инструменты разработчика', hint: 'F12', ico: I.wrench, action: () => toggleDevTools() },
    { text: 'Печать страницы', hint: 'Ctrl+P', ico: I.print, action: printPage },
    { text: 'Предпросмотр печати', ico: I.print, action: printPreview },
    { text: 'Сохранить как PDF', ico: I.file, action: savePdf },
    { text: 'Режим чтения', ico: I.book, action: readingMode },
    { text: 'Картинка-в-картинке', ico: I.maximize, action: () => togglePip() },
    { text: 'QR-код страницы', ico: I.qr, action: showQRForCurrentPage },
    { text: 'Перевести страницу', ico: I.globe, action: translatePage },
    { sep: true },
    { text: 'Открыть как приложение', ico: I.pwa, action: () => { const t = currentTab(); if (t) openAsPwa(t.url, t.title); } },
    { text: 'Ярлык на рабочем столе', ico: I.shortcut, action: () => { const t = currentTab(); if (t) createPwaShortcut(t.url, t.title); } },
    { text: 'Масштаб 100%', ico: I.undo, action: zoomReset },
  ];

  // Профили пользователей и подмена User-Agent
  normalizeProfiles();
  const profileSub = SETTINGS.profiles.map((p) => ({
    text: (p.id === (SETTINGS.profile || 'default') ? '●  ' : '') + p.name,
    ico: I.key,
    action: () => switchProfile(p.id),
  })).concat([
    { sep: true },
    { text: 'Войти в Google-аккаунт', ico: I.key, action: () => createTab('https://accounts.google.com/') },
    { text: 'Войти в Яндекс', ico: I.key, action: () => createTab('https://passport.yandex.ru/') },
    { sep: true },
    { text: 'Новый профиль…', ico: I.plus, action: () => createProfile() },
  ]);
  const uaSub = [
    { text: 'Как Chrome (по умолчанию)', ico: I.globe, action: () => changeHostUA(null) },
    { text: 'Firefox', ico: I.globe, action: () => changeHostUA(UA_FIREFOX_JS) },
    { text: 'Android (мобильный)', ico: I.globe, action: () => changeHostUA(UA_ANDROID_JS) },
    { sep: true },
    { text: 'Список переопределений', ico: I.shield, action: () => showSettings() },
  ];

  const dataSub = [
    { text: 'Импорт из браузера…', ico: I.download, action: showImportBrowser },
    { text: 'Cookies и данные', ico: I.cookie, action: showCookiesManager },
    { text: 'Автозаполнение', hint: 'Ctrl+Shift+L', ico: I.note, action: () => quickAutofill() },
    { sep: true },
    { text: 'Резервная копия (экспорт)', ico: I.backupOut, action: () => API.backupExport() },
    { text: 'Импорт резервной копии', ico: I.backupIn, action: async () => { if (await API.backupImport()) location.reload(); } },
    { sep: true },
    { text: 'Очистить данные…', ico: I.trash, action: clearDataDialog },
  ];

  const rootItems = [
    { text: 'Новая вкладка', hint: 'Ctrl+T', ico: I.plus, action: () => createTab(null) },
    { text: 'Приватное окно', hint: 'Ctrl+Shift+N', ico: I.incognito, action: openPrivateWindow },
    { sep: true },
    { text: 'Перевести страницу', ico: I.translate, action: () => translateCurrentPage() },
    { text: 'История', hint: 'Ctrl+H', ico: I.clock, action: showHistory },
    { text: 'Закладки', hint: 'Ctrl+Shift+O', ico: I.star, action: showBookmarks },
    { text: 'Загрузки', hint: 'Ctrl+J', ico: I.download, action: showDownloads },
    { text: 'Заметки', ico: I.note, action: showNotes },
    { text: 'Задачи', ico: I.check, action: showTasks },
    { text: 'Прочитать позже', ico: I.bookmark, action: showReadLater },
    { text: 'Недавно закрытые', ico: I.undo, action: showClosedTabs },
    { text: 'Сохранённые сессии', ico: I.save, action: showSavedSessions },
    { text: 'Расширения', ico: I.puzzle, action: showExtensions },
    { sep: true },
    { text: 'Профиль', ico: I.key, sub: profileSub },
    { text: 'User-Agent сайта', ico: I.globe, sub: uaSub },
    { sep: true },
    { text: 'Поиск по вкладкам', hint: 'Ctrl+Shift+A', ico: I.search, action: showTabSearch },
    { text: 'Найти на странице', hint: 'Ctrl+F', ico: I.search, action: () => openFindBar() },
    { text: 'Командная палитра', hint: 'Ctrl+Shift+P', ico: I.sparkles, action: openPalette },
    { text: 'Ещё инструменты', ico: I.wrench, sub: toolsSub },
    { sep: true },
    { text: 'Менеджер паролей', ico: I.key, action: showPasswordManager },
    { text: 'Данные и приватность', ico: I.shield, sub: dataSub },
    { text: 'Оформление', ico: I.image, action: () => openAppearanceModal('themes') },
    { text: 'Открыть во внешнем браузере', hint: 'Ctrl+Shift+E', ico: I.external, action: openExternal },
    { sep: true },
    { text: 'Настройки', ico: I.gear, action: showSettings },
    { text: 'Горячие клавиши', ico: I.keyboard, action: showKeybindings },
    { text: 'Проверить обновления', ico: I.info, action: checkUpdates },
    { text: 'Полный экран', hint: 'F11', ico: I.maximize, action: toggleFullscreen },
    { sep: true },
    { text: 'Telegram-канал', ico: I.send, noAnim: true, action: () => createTab('https://t.me/umobrowser') },
    { text: (typeof SETTINGS !== 'undefined' && SETTINGS.account && SETTINGS.account.nick) ? ('Аккаунт: ' + SETTINGS.account.nick) : 'Войти в аккаунт', ico: I.user, action: showAccountDialog },
    { text: 'О браузере', ico: I.info, action: showAbout },
  ];

  function menuItemRow(item) {
    const el = document.createElement('div');
    el.className = 'menu-item';
    if (item.sub) el.classList.add('has-sub');
    let html = '<span class="menu-ico">' + (item.ico || '') + '</span>' +
      '<span class="menu-label">' + escapeHtml(item.text) + '</span>';
    if (item.sub) html += '<span class="menu-arrow">' + I.chev + '</span>';
    else if (item.check !== undefined) html += '<span class="menu-check' + (item.check ? ' on' : '') + '">' + I.checkmark + '</span>';
    else if (item.hint) html += '<span class="menu-hint">' + escapeHtml(item.hint) + '</span>';
    el.innerHTML = html;
    el.onclick = (e) => {
      e.stopPropagation();
      if (item.sub) { renderList(item.sub, item.text); return; }
      menuPopup.classList.remove('open');
      item.action();
    };
    return el;
  }

  function appendZoomFooter() {
    const sep = document.createElement('div');
    sep.className = 'menu-sep';
    menuPopup.appendChild(sep);
    const row = document.createElement('div');
    row.className = 'menu-zoom';
    let f = 1;
    try { const t = currentTab(); if (t) f = t.webview.getZoomFactor() || 1; } catch { }
    row.innerHTML =
      '<button type="button" data-z="out" title="Уменьшить (Ctrl−)">' + I.minus + '</button>' +
      '<span class="menu-zoom-val">' + Math.round(f * 100) + '%</span>' +
      '<button type="button" data-z="in" title="Увеличить (Ctrl+)">' + I.plus + '</button>' +
      '<button type="button" data-z="full" title="Во весь экран (F11)">' + I.maximize + '</button>';
    row.querySelectorAll('button').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const z = b.dataset.z;
        if (z === 'in') zoomIn();
        else if (z === 'out') zoomOut();
        else if (z === 'full') { menuPopup.classList.remove('open'); setTimeout(toggleFullscreen, 60); return; }
        let nf = 1;
        try { const t2 = currentTab(); if (t2) nf = t2.webview.getZoomFactor() || 1; } catch { }
        row.querySelector('.menu-zoom-val').textContent = Math.round(nf * 100) + '%';
      };
    });
    menuPopup.appendChild(row);
  }

  let menuAnimIdx = 0;
  function animRow(el, dir) {
    // Каскадное появление пунктов при переходе между разделами
    el.classList.add('anim-item', 'mi-' + dir);
    el.style.animationDelay = (Math.min(menuAnimIdx++, 14) * 12) + 'ms';
  }
  function renderList(list, backTitle, dirOverride) {
    menuAnimIdx = 0;
    // open — первичное открытие меню, fwd — вход в раздел, back — возврат
    const dir = dirOverride || (backTitle ? 'fwd' : 'back');
    menuPopup.innerHTML = '';
    if (backTitle) {
      const back = document.createElement('div');
      back.className = 'menu-item menu-back';
      back.innerHTML = '<span class="menu-ico">' + I.back + '</span><span class="menu-label">Назад</span>';
      back.onclick = (e) => { e.stopPropagation(); renderList(rootItems, null); };
      animRow(back, dir);
      menuPopup.appendChild(back);
      const s = document.createElement('div');
      s.className = 'menu-sep';
      animRow(s, dir);
      menuPopup.appendChild(s);
    }
    list.forEach((item) => {
      if (item.sep) {
        const s = document.createElement('div');
        s.className = 'menu-sep';
        animRow(s, dir);
        menuPopup.appendChild(s);
        return;
      }
      const row = menuItemRow(item);
      if (!item.noAnim) animRow(row, dir); // noAnim: пункт без анимации (Telegram)
      menuPopup.appendChild(row);
    });
    if (!backTitle) {
      appendZoomFooter();
      const z = menuPopup.querySelector('.menu-zoom');
      if (z) animRow(z, dir);
    }
  }

  renderList(rootItems, null);

  const rect = target.getBoundingClientRect();
  menuPopup.style.top = (rect.bottom + 4) + 'px';
  menuPopup.style.right = (window.innerWidth - rect.right) + 'px';
  menuPopup.classList.add('open');
  // Перерисовка уже открытым: пункты анимируются на глазах (иначе отыгрываются скрыто)
  requestAnimationFrame(() => renderList(rootItems, null, 'open'));
}

// ============================================================
//  СВОИ ШРИФТЫ ИНТЕРФЕЙСА
// ============================================================
function fileCssUrl(p) {
  const norm = String(p).replace(/\\/g, '/').replace(/^\/+/, '');
  return encodeURI('file:///' + norm);
}

function applyUiFont() {
  const old = document.getElementById('umo-custom-font');
  if (old) old.remove();
  const f = SETTINGS.font_file || '';
  if (!f) {
    document.body.style.removeProperty('font-family');
    return;
  }
  const style = document.createElement('style');
  style.id = 'umo-custom-font';
  if (f.startsWith('builtin:')) {
    // Встроенный шрифт — @font-face уже объявлен в style.css
    style.textContent =
      "html, body { font-family: 'Umo" + f.slice(8) + "', 'Segoe UI', Arial, sans-serif !important; }" +
      "input, select, textarea, button { font-family: inherit; }";
  } else {
    style.textContent =
      "@font-face { font-family: 'UmoCustom'; src: url('" + fileCssUrl(f) + "'); font-display: swap; }" +
      "html, body { font-family: 'UmoCustom', 'Segoe UI', Arial, sans-serif !important; }" +
      "input, select, textarea, button { font-family: inherit; }";
  }
  document.head.appendChild(style);
}

function applyFontToAllNewTabs() {
  const file = SETTINGS.font_file || null;
  const js =
    '(() => { try { window.__umoApplyFont ? window.__umoApplyFont(' + JSON.stringify(file) + ') : 0; } catch (e) {} })();';
  updateAllNewTabs(js);
}

function showSettingsFontBlock() {
  const fonts = [];
  SETTINGS.__font_files = fonts;
  async function render() {
    const list = document.getElementById('font-list');
    if (!list) return;
    list.innerHTML = '';
    let files = [];
    try { const res = await API.fontsList(); files = (res && res.files) || []; } catch { }
    const std = document.createElement('div');
    std.className = 'modal-list-item font-row' + (!SETTINGS.font_file ? ' active' : '');
    std.innerHTML = `<div class="title" style="font-family:'Segoe UI',Arial;">Стандарт (Segoe UI)</div>`;
    std.onclick = async () => {
      SETTINGS.font_file = '';
      await API.saveSettings(SETTINGS);
      applyUiFont();
      applyFontToAllNewTabs();
      render();
      showToast({ kind: 'info', title: 'Стандартный шрифт' });
    };
    list.appendChild(std);
    // Встроенные шрифты — доступны всегда, ничего скачивать не нужно
    const BUILTINS = [
      { value: 'builtin:chococooky', name: 'Chococooky', css: "font-family:'UmoChococooky','Segoe UI',Arial;" },
      { value: 'builtin:minecraft', name: 'Minecraft', css: "font-family:'UmoMinecraft','Segoe UI',Arial;" },
      { value: 'builtin:copperplate', name: 'Copperplate', css: "font-family:'UmoCopperplate','Segoe UI',Arial;" },
    ];
    BUILTINS.forEach((b) => {
      const el = document.createElement('div');
      const active = SETTINGS.font_file === b.value;
      el.className = 'modal-list-item font-row' + (active ? ' active' : '');
      el.innerHTML = `<div class="title" ${b.css ? `style=\"${b.css}\"` : ''}>${escapeHtml(b.name)}<span class="font-builtin-badge">встроенный</span></div>`;
      el.onclick = async () => {
        SETTINGS.font_file = b.value;
        await API.saveSettings(SETTINGS);
        applyUiFont();
        applyFontToAllNewTabs();
        render();
        showToast({ kind: 'success', title: 'Шрифт применён' });
      };
      list.appendChild(el);
    });
    files.forEach((f) => {
      const el = document.createElement('div');
      const active = SETTINGS.font_file === f.path;
      el.className = 'modal-list-item font-row' + (active ? ' active' : '');
      el.innerHTML = `<div style="flex:1;min-width:0;">
          <div class="title">${escapeHtml(f.name)}</div>
        </div>
        <button class="modal-btn font-del" style="padding:4px 10px;font-size:11px;">${MIC.close}</button>`;
      el.querySelector('.font-del').onclick = async (e) => {
        e.stopPropagation();
        try { await API.fontRemove(f.path); } catch { }
        if (SETTINGS.font_file === f.path) {
          SETTINGS.font_file = '';
          await API.saveSettings(SETTINGS);
          applyUiFont();
          applyFontToAllNewTabs();
        }
        render();
      };
      el.onclick = async () => {
        SETTINGS.font_file = f.path;
        await API.saveSettings(SETTINGS);
        applyUiFont();
        applyFontToAllNewTabs();
        render();
        showToast({ kind: 'success', title: 'Шрифт применён' });
      };
      list.appendChild(el);
    });
  }
  return { render };
}


function showSettings() {
  normalizeProfiles();
  const html = `
    <div style="margin-bottom:12px;">Поисковая система:</div>
    <select id="set-engine">
      ${Object.keys(getSearchEngines()).map((n) => `<option value="${escapeHtml(n)}" ${SETTINGS.search_engine === n ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
    </select>

    <div style="margin:16px 0 8px 0;">Домашняя страница (для ⌂):</div>
    <input type="text" id="set-homepage" placeholder="https://example.com" value="${escapeHtml(SETTINGS.homepage || '')}">

    <div style="margin:16px 0 8px 0;">При запуске открывать:</div>
    <select id="set-startup">
      <option value="newtab"   ${(SETTINGS.startup_mode || 'newtab') === 'newtab' ? 'selected' : ''}>Новую вкладку</option>
      <option value="session"  ${SETTINGS.startup_mode === 'session' ? 'selected' : ''}>Прошлую сессию</option>
      <option value="homepage" ${SETTINGS.startup_mode === 'homepage' ? 'selected' : ''}>Домашнюю страницу</option>
    </select>

    <div style="margin:16px 0 8px 0;">Акцентный цвет:</div>
    <select id="set-accent">
      ${Object.keys(ACCENTS).map((k) => `<option value="${escapeHtml(k)}" ${SETTINGS.accent === k ? 'selected' : ''}>${escapeHtml(ACCENTS[k].name)}</option>`).join('')}
    </select>

    <div style="margin:16px 0 8px 0;">Тёмная тема по расписанию:</div>
    <select id="set-schedule">
      <option value="off"   ${SETTINGS.theme_schedule !== 'auto' ? 'selected' : ''}>Выключено</option>
      <option value="auto"  ${SETTINGS.theme_schedule === 'auto' ? 'selected' : ''}>Авто (с 19:00 до 7:00)</option>
    </select>

    <div style="margin:16px 0 8px 0;">Автоочистка истории (дней, 0 = выкл):</div>
    <input type="number" id="set-cleanup" min="0" max="3650" value="${SETTINGS.history_cleanup_days || 0}">

    <div style="margin:0 0 12px 0;">
      <label><input type="checkbox" id="set-lg" style="margin-right:8px;">Liquid Glass</label>
    </div>
    <div class="dl-settings-block strict">
      <div class="dl-settings-title">Загруженные файлы</div>
      <div class="dl-settings-row">
        <label class="dl-settings-radio">
          <input type="radio" name="dl-save-mode" id="set-dl-ask">
          <span>Всегда спрашивать, куда сохранять файлы</span>
        </label>
      </div>
      <div class="dl-settings-row">
        <label class="dl-settings-radio">
          <input type="radio" name="dl-save-mode" id="set-dl-fixed">
          <span>Сохранить в:</span>
        </label>
        <span class="dl-settings-path" id="set-dl-dir" title=""></span>
        <button type="button" class="dl-settings-change" id="set-dl-change">Изменить</button>
      </div>
      <div class="dl-settings-row">
        <label class="dl-settings-check"><input type="checkbox" id="set-dl-notify"><span>Показывать уведомления об окончании загрузок</span></label>
      </div>
      <div class="dl-settings-row">
        <label class="dl-settings-check"><input type="checkbox" id="set-dl-warn"><span>Предупреждать, если файл уже скачан</span></label>
      </div>
    </div>
    <div style="margin:0 0 12px 0;">
      <label><input type="checkbox" id="set-suggest" style="margin-right:8px;">Подсказки поисковика в URL-баре</label>
    </div>
    <div style="margin:0 0 12px 0;">
      <label><input type="checkbox" id="set-sounds" style="margin-right:8px;">Тихие звуки интерфейса</label>
    </div>
    <div style="margin:0 0 12px 0;">
      <label><input type="checkbox" id="set-memsaver" style="margin-right:8px;">Экономия памяти: выгружать неактивные вкладки</label>
    </div>
    <div style="margin:-4px 0 14px 26px;">
      <select id="set-memsaver-time">
        <option value="2">через 2 минуты</option>
        <option value="5">через 5 минут</option>
        <option value="10">через 10 минут</option>
        <option value="30">через 30 минут</option>
      </select>
    </div>

    <details class="settings-advanced">
      <summary>Дополнительно</summary>
    <div style="margin:20px 0 8px 0;">Разрешения сайтов:</div>
    <button class="modal-btn" id="set-site-perms" type="button">Открыть центр разрешений</button>

    <div style="margin:20px 0 8px 0;">Проверка орфографии:</div>
    <select id="set-spell">
      <option value="off" ${SETTINGS.spell_lang === 'off' ? 'selected' : ''}>Выключена</option>
      <option value="auto" ${SETTINGS.spell_lang === 'auto' ? 'selected' : ''}>Авто (по языку страницы)</option>
      <option value="ru" ${(SETTINGS.spell_lang || 'ru') === 'ru' ? 'selected' : ''}>Русский</option>
      <option value="en" ${SETTINGS.spell_lang === 'en' ? 'selected' : ''}>English</option>
      <option value="ru+en" ${SETTINGS.spell_lang === 'ru+en' ? 'selected' : ''}>Русский + English</option>
    </select>

    <div style="margin:20px 0 4px 0;">Профиль (новые вкладки будут в нём):</div>
    <select id="set-profile">
      ${SETTINGS.profiles.map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === (SETTINGS.profile || 'default') ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
    </select>

    <!-- Поле «Ссылка для авто-проверки обновлений (update.json)» скрыто: уже настроено.
         Сохранённый адрес (SETTINGS.update_url) продолжает работать. Обработчик ниже сохранён. -->

    <div style="margin:20px 0 4px 0;font-weight:600;">User-Agent переопределения:</div>
    <div id="ua-list" style="max-height:150px;overflow-y:auto;margin-bottom:4px;"></div>

    <div style="margin:20px 0 8px 0;font-weight:600;display:flex;align-items:center;gap:7px;">${MIC.shield}Встроенный VPN</div>
    <div style="font-size:12px;opacity:0.8;margin:0 0 8px 0;">Работает как системный VPN: весь трафик браузера идёт через сервер. Выключай, когда не нужен — тогда Umo снова использует системные настройки.</div>
    <select id="bypass-vpn-server" style="width:100%;"><option value="-1">— серверы не импортированы —</option></select>
    <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
      <button class="modal-btn" id="bypass-vpn-import">${MIC.backupIn}Вставить ссылку VPN</button>
      <button class="modal-btn" id="bypass-vpn-on">${MIC.shield}Включить VPN</button>
    </div>
    <div id="bypass-vpn-status" style="font-size:11px;opacity:0.65;margin-top:4px;"></div>

    <div style="margin:20px 0 8px 0;font-weight:600;">Свои поисковые движки:</div>
    <div id="custom-engines-list"></div>
    <div style="display:flex;gap:6px;margin-top:8px;">
      <input type="text" id="ce-name" placeholder="Название" style="flex:1;">
      <input type="text" id="ce-url" placeholder="https://site.com/search?q=" style="flex:2;">
      <button class="modal-btn" id="ce-add">＋</button>
    </div>

    <div style="margin:20px 0 8px 0;font-weight:600;">Шрифт интерфейса:</div>
    <div id="font-list" style="max-height:150px;overflow-y:auto;margin-bottom:4px;"></div>
    <div style="display:flex;gap:6px;margin-top:6px;">
      <button class="modal-btn" id="font-add" style="flex:1;">Загрузить шрифт… (ttf/otf/woff)</button>
    </div>

    </details>
    <button class="modal-btn" id="set-save" style="width:100%; margin-top:20px;">Сохранить</button>
  `;
  showModal('Настройки', html);
  if (API.openDefaultApps) {
    const button = document.createElement('button');
    button.className = 'modal-btn';
    button.style.marginTop = '14px';
    button.textContent = 'Браузер по умолчанию в Windows ↗';
    button.onclick = () => API.openDefaultApps().catch(() =>
      showToast({ kind: 'error', title: 'Не удалось открыть параметры Windows' }));
    document.getElementById('set-engine').after(button);
  }

  const renderEngines = () => {
    const list = document.getElementById('custom-engines-list');
    if (!list) return;
    list.innerHTML = '';
    (SETTINGS.custom_engines || []).forEach((e, i) => {
      const el = document.createElement('div');
      el.className = 'modal-list-item';
      el.innerHTML = `<div style="flex:1;"><div class="title">${escapeHtml(e.name)}</div><div class="url">${escapeHtml(e.url)}</div></div>
        <button class="modal-btn ce-del" data-idx="${i}" style="padding:4px 10px;font-size:11px;">${MIC.close}</button>`;
      el.querySelector('.ce-del').onclick = () => {
        SETTINGS.custom_engines.splice(i, 1);
        renderEngines();
      };
      list.appendChild(el);
    });
  };
  renderEngines();

  document.getElementById('ce-add').onclick = () => {
    const name = document.getElementById('ce-name').value.trim();
    const url = document.getElementById('ce-url').value.trim();
    if (!name || !url) return;
    SETTINGS.custom_engines = SETTINGS.custom_engines || [];
    SETTINGS.custom_engines.push({ name, url });
    document.getElementById('ce-name').value = '';
    document.getElementById('ce-url').value = '';
    renderEngines();
  };

  const fontBlock = showSettingsFontBlock();
  fontBlock.render();
  document.getElementById('font-add').onclick = async () => {
    const res = await API.fontPick();
    if (!res || !res.ok) {
      if (res && res.reason && res.reason !== 'cancel') showToast({ kind: 'error', title: 'Шрифт не добавлен', body: String(res.reason) });
      return;
    }
    SETTINGS.font_file = res.file;
    await API.saveSettings(SETTINGS);
    applyUiFont();
    fontBlock.render();
    applyFontToAllNewTabs();
    showToast({ kind: 'success', title: 'Шрифт применён', body: res.name });
  };

  document.getElementById('set-lg').checked = SETTINGS.liquid_glass !== false;
  document.getElementById('set-suggest').checked = SETTINGS.show_suggest !== false;
  document.getElementById('set-sounds').checked = SETTINGS.ui_sounds === true;
  document.getElementById('set-memsaver').checked = SETTINGS.memory_saver !== false;
  document.getElementById('set-memsaver-time').value = String(SETTINGS.memory_saver_minutes || 5);
  document.getElementById('set-accent').value = ACCENTS[SETTINGS.accent] ? SETTINGS.accent : 'violet';

  // ====== Загруженные файлы: папка назначения и уведомления ======
  const dlAskRadio = document.getElementById('set-dl-ask');
  const dlFixedRadio = document.getElementById('set-dl-fixed');
  const dlDirEl = document.getElementById('set-dl-dir');
  const syncDownloadModeUi = () => {
    const ask = SETTINGS.ask_download_location === true;
    if (dlAskRadio) dlAskRadio.checked = ask;
    if (dlFixedRadio) dlFixedRadio.checked = !ask;
  };
  syncDownloadModeUi();
  document.getElementById('set-dl-notify').checked = SETTINGS.notify_download_complete !== false;
  document.getElementById('set-dl-warn').checked = SETTINGS.warn_existing_download !== false;

  // Мгновенное сохранение галочек: выбор не теряется, даже если закрыть без «Сохранить»
  const instantSave = async () => {
    try { await API.saveSettings(SETTINGS); } catch { }
  };
  [
    ['set-lg', 'liquid_glass'],
    ['set-suggest', 'show_suggest'],
    ['set-sounds', 'ui_sounds'],
    ['set-memsaver', 'memory_saver'],
    ['set-dl-notify', 'notify_download_complete'],
    ['set-dl-warn', 'warn_existing_download'],
    ['set-window-transparency', 'window_transparency'],
  ].forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', async () => {
      SETTINGS[key] = el.checked;
      await instantSave();
      if (key === 'liquid_glass') applyLiquidGlass(SETTINGS.liquid_glass);
      if (key === 'ui_sounds') showToast({ kind: 'info', title: el.checked ? 'Звуки включены' : 'Звуки выключены' });
    });
  });
  const memSaverTime = document.getElementById('set-memsaver-time');
  if (memSaverTime) memSaverTime.addEventListener('change', async () => {
    SETTINGS.memory_saver_minutes = Math.max(1, Number(memSaverTime.value) || 5);
    await instantSave();
  });

  const setDownloadMode = async (ask) => {
    SETTINGS.ask_download_location = !!ask;
    syncDownloadModeUi();
    await instantSave();
  };
  if (dlAskRadio) dlAskRadio.addEventListener('change', () => { if (dlAskRadio.checked) setDownloadMode(true); });
  if (dlFixedRadio) dlFixedRadio.addEventListener('change', () => { if (dlFixedRadio.checked) setDownloadMode(false); });

  const refreshDlDir = async () => {
    if (!dlDirEl) return;
    let dir = '';
    try { dir = await API.downloadsDir() || ''; } catch { }
    dlDirEl.textContent = dir || '—';
    dlDirEl.title = dir;
  };
  refreshDlDir();

  const dlChangeBtn = document.getElementById('set-dl-change');
  if (dlChangeBtn) dlChangeBtn.onclick = async () => {
    if (typeof API.downloadDirPick !== 'function') {
      showToast({ kind: 'error', title: 'Выбор папки недоступен' });
      return;
    }
    dlChangeBtn.disabled = true;
    try {
      const res = await API.downloadDirPick();
      if (!res || !res.ok) {
        if (res && res.reason && res.reason !== 'cancel') {
          showToast({ kind: 'error', title: 'Папка не выбрана', body: String(res.reason) });
        }
        return;
      }
      SETTINGS.download_directory = res.dir;
      try { await API.saveSettings(SETTINGS); } catch { }
      await refreshDlDir();
      showToast({ kind: 'success', title: 'Папка загрузок изменена', body: dlDirEl ? dlDirEl.textContent : '' });
    } catch { } finally { dlChangeBtn.disabled = false; }
  };

  // ====== Встроенный VPN (happ://-ключ → xray локально) ======
  const vpnSel = document.getElementById('bypass-vpn-server');
  const vpnBtn = document.getElementById('bypass-vpn-on');
  const vpnImportBtn = document.getElementById('bypass-vpn-import');
  const vpnStatus = document.getElementById('bypass-vpn-status');
  const refreshVpnUi = async () => {
    try {
      const st = await API.bypassVpnStatus();
      if (!vpnSel || !vpnBtn || !vpnStatus) return;
      if (st.servers && st.servers.length) {
        vpnSel.innerHTML = st.servers.map((n, i) => `<option value="${i}">${escapeHtml(n)}</option>`).join('');
        vpnSel.value = String(st.active || 0);
      } else {
        vpnSel.innerHTML = '<option value="-1">— серверы не импортированы —</option>';
      }
      vpnBtn.innerHTML = st.running ? (MIC.shield + 'Выключить VPN') : (MIC.shield + 'Включить VPN');
      vpnStatus.textContent = st.running
        ? `Работает: ${st.server} · весь трафик браузера через 127.0.0.1:${st.port}`
        : (st.servers.length ? 'выключен' : (st.installed ? 'выключен · ссылка не импортирована' : 'выключен · при первом включении скачается ядро (~20 МБ)'));
    } catch { }
  };
  if (vpnImportBtn) vpnImportBtn.onclick = async () => {
    let clip = '';
    try { clip = await API.readClipboard(); } catch { }
    clip = String(clip || '').trim();
    if (!/^(happ:|https:|vless:)/i.test(clip)) {
      showToast({ kind: 'info', title: 'Скопируй ссылку', body: 'Скопируй happ://-ссылку (или подписку/vless) и нажми кнопку ещё раз' });
      return;
    }
    vpnImportBtn.disabled = true;
    vpnImportBtn.textContent = 'Импортируем…';
    try {
      const res = await API.bypassVpnImport({ link: clip });
      showToast({ kind: 'success', title: 'VPN импортирован', body: `Серверов: ${res.count}` });
      await refreshVpnUi();
    } catch (e) {
      showToast({ kind: 'error', title: 'Ссылка не принята', body: (e && e.message) || 'Ошибка' });
    }
    vpnImportBtn.disabled = false;
    vpnImportBtn.innerHTML = MIC.backupIn + 'Вставить ссылку VPN';
  };
  if (vpnBtn) vpnBtn.onclick = async () => {
    const turnOn = vpnBtn.textContent.indexOf('Выключить') === -1;
    vpnBtn.disabled = true;
    vpnBtn.textContent = turnOn ? 'Поднимаем…' : 'Гасим…';
    try {
      const res = await API.bypassVpnToggle({ on: turnOn });
      if (res && res.ok) {
        showToast({
          kind: turnOn ? 'success' : 'info',
          title: turnOn ? 'VPN включён' : 'VPN выключен',
          body: turnOn ? (res.name || '') : '',
        });
      } else {
        showToast({ kind: 'error', title: 'VPN не запустился', body: (res && res.error) || 'Ошибка' });
      }
    } catch { }
    vpnBtn.disabled = false;
    await refreshVpnUi();
  };
  if (vpnSel) vpnSel.addEventListener('change', async () => {
    const i = parseInt(vpnSel.value, 10);
    if (i >= 0) { try { await API.bypassVpnSelect({ index: i }); await refreshVpnUi(); } catch { } }
  });
  refreshVpnUi();

  // ====== 2.3: орфография / профиль / update.json / UA-переопределения ======
  const spellSel = document.getElementById('set-spell');
  if (spellSel) spellSel.addEventListener('change', async () => {
    const v = spellSel.value;
    SETTINGS.spell_lang = v;
    await instantSave();
    if (v === 'auto') {
      const tab = currentTab();
      if (tab) await applyAutoSpellToWebview(tab.webview);
      showToast({ kind: 'success', title: 'Орфография: авто по языку страницы' });
      return;
    }
    const langs = [];
    if (v !== 'off') {
      if (v.includes('ru')) langs.push('ru');
      if (v.includes('en')) langs.push('en-US');
    }
    try {
      await API.spellApply(langs);
      showToast({ kind: 'success', title: 'Орфография: ' + (v === 'off' ? 'выключена' : langs.join(', ')) });
    } catch { }
  });

  const profSel = document.getElementById('set-profile');
  if (profSel) profSel.addEventListener('change', async () => {
    const id = profSel.value;
    SETTINGS.profile = id;
    PROFILE_ID = id;
    await instantSave();
    const p = SETTINGS.profiles.find((x) => x.id === id);
    showToast({ kind: 'success', title: 'Профиль: ' + (p ? p.name : id) });
  });

  const updUrlEl = document.getElementById('set-update-url');
  if (updUrlEl) updUrlEl.addEventListener('change', async () => {
    SETTINGS.update_url = updUrlEl.value.trim();
    await instantSave();
    showToast({ kind: 'info', title: 'Адрес обновлений сохранён' });
  });

  const renderUaList = async () => {
    const list = document.getElementById('ua-list');
    if (!list) return;
    let overrides = {};
    try { overrides = (await API.uaListHosts()) || {}; } catch { }
    list.innerHTML = '';
    const hosts = Object.keys(overrides);
    if (!hosts.length) {
      list.innerHTML = '<div style="font-size:12px;opacity:0.65;">Нет переопределений. Переключить UA текущего сайта: меню → User-Agent сайта (или правый клик на странице).</div>';
      return;
    }
    hosts.forEach((h) => {
      const el = document.createElement('div');
      el.className = 'modal-list-item';
      el.innerHTML = `<div style="flex:1;min-width:0;"><div class="title">${escapeHtml(h)}</div>
        <div class="url" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(overrides[h])}</div></div>
        <button class="modal-btn ua-del" style="padding:4px 10px;font-size:11px;">${MIC.close}</button>`;
      el.querySelector('.ua-del').onclick = async () => {
        try { await API.uaSetHost(h, null); } catch { }
        renderUaList();
      };
      list.appendChild(el);
    });
  };
  renderUaList();

  const permsSetBtn = document.getElementById('set-site-perms');
  if (permsSetBtn) permsSetBtn.onclick = () => showSitePermissionsCenter();

  const accEl = document.getElementById('set-accent');

  if (accEl) accEl.addEventListener('change', async () => {
    SETTINGS.accent = accEl.value;
    await instantSave();
    applyAccent();
  });

  document.getElementById('set-save').onclick = async () => {
    SETTINGS.search_engine = document.getElementById('set-engine').value;
    SETTINGS.homepage = document.getElementById('set-homepage').value.trim();
    SETTINGS.startup_mode = document.getElementById('set-startup').value;
    SETTINGS.accent = document.getElementById('set-accent').value;
    SETTINGS.theme_schedule = document.getElementById('set-schedule').value;
    SETTINGS.history_cleanup_days = parseInt(document.getElementById('set-cleanup').value, 10) || 0;
    SETTINGS.liquid_glass = document.getElementById('set-lg').checked;
    SETTINGS.ask_download_location = dlAskRadio ? dlAskRadio.checked : false;
    SETTINGS.notify_download_complete = document.getElementById('set-dl-notify').checked;
    SETTINGS.warn_existing_download = document.getElementById('set-dl-warn').checked;
    SETTINGS.show_suggest = document.getElementById('set-suggest').checked;
    SETTINGS.ui_sounds = document.getElementById('set-sounds').checked;
    SETTINGS.memory_saver = document.getElementById('set-memsaver').checked;
    SETTINGS.memory_saver_minutes = Math.max(1, Number(document.getElementById('set-memsaver-time').value) || 5);
    await API.saveSettings(SETTINGS);
    applyAccent();
    applyLiquidGlass(SETTINGS.liquid_glass);
    hideModal();
  };
}

// ============================================================
//  ГОРЯЧИЕ КЛАВИШИ
// ============================================================
function showKeybindings() {
  const list = [
    ['Ctrl+T', 'Новая вкладка'],
    ['Ctrl+W', 'Закрыть вкладку'],
    ['Ctrl+L', 'Фокус в адресную строку'],
    ['Ctrl+E', 'Фокус в адресную строку'],
    ['Ctrl+Shift+B', 'Показать/скрыть панель закладок'],
    ['Ctrl+Shift+Delete', 'Очистить данные'],
    ['Shift+Esc', 'Диспетчер задач'],
    ['Alt+Home', 'Домашняя страница'],
    ['F5 / Ctrl+R', 'Обновить страницу'],
    ['Ctrl+F5 / Ctrl+Shift+R', 'Обновить без кэша'],
    ['Ctrl+D', 'Добавить в закладки'],
    ['Ctrl+H', 'История'],
    ['Ctrl+J', 'Загрузки'],
    ['Ctrl+F', 'Поиск на странице'],
    ['Ctrl+P', 'Печать'],
    ['Ctrl+U', 'Исходный код страницы'],
    ['Ctrl+Shift+A', 'Поиск по вкладкам'],
    ['Ctrl+Shift+N', 'Приватное окно'],
    ['Ctrl+Shift+T', 'Восстановить последнюю закрытую вкладку'],
    ['Ctrl+Shift+S', 'Скриншот области'],
    ['Ctrl+Shift+I', 'DevTools страницы'],
    ['Ctrl+Shift+O', 'Менеджер закладок'],
    ['Ctrl+Shift+E', 'Открыть страницу в браузере'],
    ['Ctrl+Shift+P', 'Командная палитра'],
    ['Ctrl+Shift+L', 'Автозаполнить форму'],
    ['Ctrl++', 'Увеличить масштаб'],
    ['Ctrl+-', 'Уменьшить масштаб'],
    ['Ctrl+0', 'Масштаб 100%'],
    ['Ctrl+1…8 / Ctrl+9', 'Вкладка по номеру / последняя'],
    ['Ctrl+Tab / Ctrl+Shift+Tab', 'Следующая / предыдущая вкладка'],
    ['Alt+←/→', 'Назад / Вперёд'],
    ['Alt', 'Меню Файл/Правка/Вид/История/Справка'],
    ['F11', 'Полноэкранный режим'],
    ['F12', 'Инструменты разработчика'],
    ['Esc', 'Закрыть меню / палитру / поиск'],
    ['>', 'Быстрые команды в URL-баре'],
  ];
  let html = '<div class="modal-list">';
  list.forEach(([k, d]) => {
    html += `<div class="modal-list-item" style="cursor:default;">
      <div class="title" style="font-family:monospace;font-size:12px;">${escapeHtml(k)}</div>
      <div class="url" style="margin-left:auto;padding-left:12px;">${escapeHtml(d)}</div>
    </div>`;
  });
  html += '</div>';
  showModal('Горячие клавиши', html);
}

// ============================================================
//  ТЕМЫ
// ============================================================
function openThemesMenu(noShell) {
  const target = AP_TARGET || modalBody;
  const currentTheme = normalizeTheme(SETTINGS.theme);
  const glassOn = SETTINGS.liquid_glass !== false;

  const html = `
    <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 16px; padding: 8px 0;">
      <div class="theme-card" data-theme="tma" style="cursor:pointer;border-radius:14px;padding:16px;text-align:center;${currentTheme === 'tma' ? 'box-shadow:0 0 0 2px #a855f7;' : ''}">
        <div style="height:90px;border-radius:10px;background:linear-gradient(180deg, #121212 0%, #000000 100%);border:1px solid #1f1f1f;margin-bottom:12px;position:relative;overflow:hidden;">
          <div style="position:absolute;top:14px;left:16px;width:22px;height:22px;border-radius:50%;background:#ffffff;"></div>
          <div style="position:absolute;top:48px;left:16px;right:16px;height:16px;border-radius:8px;background:#141414;border:1px solid #1f1f1f;"></div>
        </div>
        <div style="font-weight:600;font-size:14px;">Тьма</div>
      </div>
      <div class="theme-card" data-theme="neon" style="cursor:pointer;border-radius:14px;padding:16px;text-align:center;${currentTheme === 'neon' ? 'box-shadow:0 0 0 2px #a855f7;' : ''}">
        <div style="height:90px;border-radius:10px;background:linear-gradient(180deg, #18102a 0%, #08060f 100%);border:1px solid #241838;margin-bottom:12px;position:relative;overflow:hidden;">
          <div style="position:absolute;top:14px;left:16px;width:22px;height:22px;border-radius:50%;background:#bf5af2;"></div>
          <div style="position:absolute;top:48px;left:16px;right:16px;height:16px;border-radius:8px;background:#1d1330;border:1px solid #2a1c42;"></div>
        </div>
        <div style="font-weight:600;font-size:14px;">Неон</div>
      </div>
      <div class="theme-card" data-theme="carbon" style="cursor:pointer;border-radius:14px;padding:16px;text-align:center;${currentTheme === 'carbon' ? 'box-shadow:0 0 0 2px #a855f7;' : ''}">
        <div style="height:90px;border-radius:10px;background:linear-gradient(180deg, #121212 0%, #0c0c0c 100%);border:1px solid #1f1f1f;margin-bottom:12px;position:relative;overflow:hidden;">
          <div style="position:absolute;top:14px;left:16px;width:22px;height:22px;border-radius:50%;background:#f2f2f2;"></div>
          <div style="position:absolute;top:48px;left:16px;right:16px;height:16px;border-radius:8px;background:#151515;border:1px solid #1f1f1f;"></div>
        </div>
        <div style="font-weight:600;font-size:14px;">Carbon</div>
      </div>
      <div class="theme-card" data-theme="dark" style="cursor:pointer;border-radius:14px;padding:16px;text-align:center;${currentTheme === 'dark' ? 'box-shadow:0 0 0 2px #a855f7;' : ''}">
        <div style="height:90px;border-radius:10px;background:linear-gradient(180deg, #14151c 0%, #0b0c11 100%);border:1px solid #262733;margin-bottom:12px;"></div>
        <div style="font-weight:600;font-size:14px;">Тёмная</div>
      </div>
      <div class="theme-card" data-theme="glass" style="cursor:pointer;border-radius:14px;padding:16px;text-align:center;${currentTheme === 'glass' ? 'box-shadow:0 0 0 2px #a855f7;' : ''}">
        <div style="height:90px;border-radius:10px;background:radial-gradient(circle at 30% 20%, rgba(124,58,237,0.6) 0%, rgba(124,58,237,0) 60%),radial-gradient(circle at 70% 80%, rgba(236,72,153,0.5) 0%, rgba(236,72,153,0) 60%),linear-gradient(160deg, #0b0c11 0%, #121319 100%);border:1px solid rgba(255,255,255,0.15);margin-bottom:12px;"></div>
        <div style="font-weight:600;font-size:14px;">Liquid Glass</div>
      </div>
      <div class="theme-card" data-theme="light" style="cursor:pointer;border-radius:14px;padding:16px;text-align:center;${currentTheme === 'light' ? 'box-shadow:0 0 0 2px #a855f7;' : ''}">
        <div style="height:90px;border-radius:10px;background:linear-gradient(180deg, #ffffff 0%, #ebebf0 100%);border:1px solid rgba(0,0,0,0.08);margin-bottom:12px;"></div>
        <div style="font-weight:600;font-size:14px;">Белая</div>
      </div>
    </div>
    <div style="margin-top:20px;padding-top:16px;border-top:1px solid rgba(255,255,255,0.08);">
      <label style="display:flex;align-items:center;gap:12px;cursor:pointer;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,0.04);">
        <input type="checkbox" id="lg-toggle" ${glassOn ? 'checked' : ''}>
        <span style="font-size:14px;font-weight:600;">${MIC.sparkles} Жидкое стекло (Liquid Glass)</span>
      </label>
    </div>
  `;
  if (noShell) target.innerHTML = html; else showModal('Выбор темы', html);
  target.querySelectorAll('.theme-card').forEach((card) => {
    card.onclick = () => { setTheme(card.dataset.theme); openThemesMenu(!!AP_TARGET); };
  });
  const lgToggle = target.querySelector('#lg-toggle');
  if (lgToggle) lgToggle.onchange = async () => { await setLiquidGlass(lgToggle.checked); openThemesMenu(!!AP_TARGET); };
}

// ============================================================
//  ОБОИ
// ============================================================
async function openSiteBgDialog(noShell) {
  const target = AP_TARGET || modalBody;
  if (!noShell && modalOverlay.classList.contains('open')) {
    modalOverlay.classList.remove('open');
    modalBody.innerHTML = '';
  }

  // Картинку подгружаем (если ещё нет) — сжатие + tint считаются один раз
  if (!SITE_BG_RAW) {
    try { const r = await API.siteBgGet(); await siteBgAdopt((r && r.image) || ''); } catch { }
  }

  const sb = SITE_BG_CFG;
  const hasImage = !!SITE_BG_IMG && !sb.bg;
  const host = siteBgHostOf(currentTab());
  const curOverride = (sb.overrides || {})[host];

  const previewStyle = hasImage
    ? `background-image:url('${SITE_BG_IMG}');background-size:cover;background-position:center;`
    : `background:${sb.bg || 'linear-gradient(160deg,#0b0c11 0%,#121319 100%)'};`;

  const matLabel = { glass: 'Стекло', solid: 'Матовый', outline: 'Контур', none: 'Нет (просто фон)' };
  const fxLabel = { none: 'Без эффекта', snow: '❄ Снег', autumn: '🍂 Осень', stars: '✦ Звёзды' };

  // Слайдеры: [ключ, название, min, max, step, условие показа]
  const sliders = [
    ['dim', 'Затемнение картинки', 0, 90, 5, hasImage],
    ['blur', 'Размытие обоев', 0, 30, 1, hasImage],
    ['shade', 'Затемнение стекла', 0, 90, 5, sb.material !== 'none' && sb.material !== 'outline'],
    ['gblur', 'Размытие стекла', 0, 16, 1, sb.material === 'glass'],
    ['radius', 'Скругление стекла', 0, 44, 1, sb.material !== 'none'],
    ['contrast', 'Контраст текста', 40, 100, 5, sb.material !== 'none'],
  ];

  const ovEntries = Object.entries(sb.overrides || {});

  const html = `
    <div style="padding: 8px 0;">
      <div id="sb-preview" style="position:relative;width:100%;height:150px;border-radius:14px;overflow:hidden;border:1px solid rgba(255,255,255,0.08);margin-bottom:14px;">
        <div id="sb-pv-content" style="position:absolute;inset:0;${previewStyle}"></div>
        <div id="sb-pv-dim" style="position:absolute;inset:0;background:rgba(0,0,0,${hasImage ? (Number(sb.dim) / 100) : 0});"></div>
      </div>

      <div style="display:flex;align-items:center;gap:10px;margin:4px 2px;">
        <input type="checkbox" id="sb-on" ${sb.on ? 'checked' : ''} style="width:17px;height:17px;">
        <label for="sb-on" style="font-size:13.5px;cursor:pointer;">Включить на всех сайтах</label>
      </div>

      <div style="display:flex;gap:10px;margin-top:12px;">
        <div style="flex:1;">
          <div style="font-size:12px;opacity:0.8;margin-bottom:5px;">Материал</div>
          <select id="sb-material" style="width:100%;">
            ${Object.entries(matLabel).map(([v, l]) => `<option value="${v}" ${sb.material === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
        <div style="flex:1;">
          <div style="font-size:12px;opacity:0.8;margin-bottom:5px;">Эффект</div>
          <select id="sb-fx" style="width:100%;">
            ${Object.entries(fxLabel).map(([v, l]) => `<option value="${v}" ${sb.fx === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
        ${hasImage ? `
        <div style="flex:0 0 auto;display:flex;align-items:flex-end;padding-bottom:2px;">
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
            <input type="checkbox" id="sb-match" ${sb.match !== false ? 'checked' : ''} style="width:17px;height:17px;">
            Цвет стекла из обоев
          </label>
        </div>` : ''}
      </div>

      ${sliders.map(([key, title, min, max, step, show]) => `
        <div class="sb-slider-row" data-key="${key}" style="margin-top:12px;${show ? '' : 'display:none;'}">
          <div style="display:flex;justify-content:space-between;font-size:12px;opacity:0.8;margin-bottom:4px;">
            <span>${title}</span><span id="sb-${key}-val">${sb[key]}${key === 'blur' || key === 'gblur' || key === 'radius' ? 'px' : '%'}</span>
          </div>
          <input type="range" id="sb-${key}" min="${min}" max="${max}" step="${step}" value="${sb[key]}" style="width:100%;">
        </div>`).join('')}

      <div id="sb-gif-row" style="margin-top:12px;display:${SITE_BG_ANIM && SITE_BG_IMG ? 'flex' : 'none'};gap:8px;align-items:center;">
        <button class="modal-btn" id="sb-gif-toggle" style="flex:1;">${SITE_BG_CFG.gif_paused ? '▶ Воспроизвести' : '⏸ Пауза'}</button>
        <select id="sb-gif-speed" style="width:120px;" title="Скорость гифки">
          ${[0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].map((v) => `<option value="${v}" ${Number(SITE_BG_CFG.gif_speed) === v ? 'selected' : ''}>${v}×</option>`).join('')}
        </select>
      </div>

      <div style="margin-top:14px;">
        <div style="font-size:12px;opacity:0.8;margin-bottom:6px;">Цвет фона без картинки</div>
        <div style="display:flex;gap:8px;" id="sb-presets">
          ${Object.entries(SITE_BG_PRESETS).map(([name, color]) => `
            <div class="sb-preset" data-color="${color}" data-name="${name}" title="${name}"
              style="width:64px;height:40px;border-radius:10px;cursor:pointer;background:${color};border:${sb.bg === color ? '2px solid #a78bfa' : '1px solid rgba(255,255,255,0.18)'};"></div>`).join('')}
          <div id="sb-preset-none" title="Без цвета фона" style="width:64px;height:40px;border-radius:10px;cursor:pointer;display:flex;align-items:center;justify-content:center;background:#1a1b24;border:${!sb.bg ? '2px solid #a78bfa' : '1px solid rgba(255,255,255,0.18)'};font-size:11px;opacity:0.8;">нет</div>
        </div>
      </div>

      ${host ? `
      <div style="margin-top:14px;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,0.05);">
        <div style="font-size:12px;opacity:0.8;margin-bottom:6px;">На сайте <b>${escapeHtml(host)}</b></div>
        <select id="sb-site-mode" style="width:100%;">
          <option value="" ${curOverride === undefined ? 'selected' : ''}>Как на всех сайтах</option>
          <option value="on" ${curOverride === true ? 'selected' : ''}>Включить фон</option>
          <option value="off" ${curOverride === false ? 'selected' : ''}>Выключить фон</option>
        </select>
      </div>` : ''}

      ${ovEntries.length ? `
      <div style="margin-top:10px;">
        <div style="font-size:12px;opacity:0.8;margin-bottom:5px;">Сайты со своим правилом</div>
        ${ovEntries.map(([h, on]) => `
          <div style="display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:8px;background:rgba(255,255,255,0.04);margin-bottom:4px;">
            <span style="flex:1;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(h)}</span>
            <span style="font-size:11px;color:${on ? '#86efac' : '#fca5a5'};">${on ? 'вкл' : 'выкл'}</span>
            <button class="sb-ov-del" data-host="${escapeHtml(h)}" style="border:none;background:none;color:#f87171;cursor:pointer;font-size:14px;">×</button>
          </div>`).join('')}
      </div>` : ''}

      <div style="display:flex;gap:8px;margin-top:14px;">
        <button class="modal-btn" id="sb-pick" style="flex:1;">${MIC.image}Файл…</button>
        <button class="modal-btn" id="sb-paste" style="flex:1;">${MIC.image}Вставить (Ctrl+V)</button>
        <button class="modal-btn" id="sb-reset" style="flex:1;">${MIC.undo}Сбросить</button>
      </div>
      <div style="margin-top:12px;font-size:11px;color:#83839a;text-align:center;" id="sb-status">
        ${hasImage ? 'Фон установлен' : (sb.bg ? 'Цветовой фон без картинки' : 'Выбери картинку или цвет')}
      </div>
    </div>
  `;
  if (noShell) target.innerHTML = html; else showModal('Задний фон', html);

  const statusEl = document.getElementById('sb-status');
  const previewDim = (d) => { const el = document.getElementById('sb-pv-dim'); if (el) el.style.background = 'rgba(0,0,0,' + (d / 100) + ')'; };
  const refreshPreview = () => {
    const c = document.getElementById('sb-pv-content');
    // Пауза/скорость показываются только когда фон — анимированная GIF.
    const gifRow = document.getElementById('sb-gif-row');
    window.__umoPvGif?.destroy();
    window.__umoPvGif = null;
    if (gifRow) gifRow.style.display = (SITE_BG_ANIM && !sb.bg) ? 'flex' : 'none';
    if (!c) return;
    if (sb.bg) {
      c.replaceChildren();
      c.style.background = sb.bg;
      previewDim(0);
      return;
    }
    if (SITE_BG_ANIM && SITE_BG_IMG && typeof window.UmoGifPlayer === 'function') {
      c.style.background = 'none';
      c.innerHTML = '<canvas id="sb-pv-gif" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"></canvas>';
      try {
        window.__umoPvGif = window.UmoGifPlayer({
          image: SITE_BG_IMG, target: 'sb-pv-gif',
          speed: SITE_BG_CFG.gif_speed, paused: SITE_BG_CFG.gif_paused,
        });
      } catch (e) { }
      return;
    }
    c.innerHTML = '';
    c.style.cssText = 'position:absolute;inset:0;' + (SITE_BG_IMG ? `background-image:url('${SITE_BG_IMG}');background-size:cover;background-position:center;` : (SITE_BG_CFG.bg ? `background:${SITE_BG_CFG.bg};` : 'background:linear-gradient(160deg,#0b0c11 0%,#121319 100%);'));
  };
  refreshPreview();
  const gifToggle = document.getElementById('sb-gif-toggle');
  if (gifToggle) gifToggle.onclick = async () => {
    SITE_BG_CFG.gif_paused = !SITE_BG_CFG.gif_paused;
    gifToggle.textContent = SITE_BG_CFG.gif_paused ? '▶ Воспроизвести' : '⏸ Пауза';
    if (window.__umoPvGif) {
      if (SITE_BG_CFG.gif_paused) window.__umoPvGif.pause(); else window.__umoPvGif.play();
    }
    await setSiteBg({ gif_paused: SITE_BG_CFG.gif_paused });
  };
  const gifSpeed = document.getElementById('sb-gif-speed');
  if (gifSpeed) gifSpeed.onchange = async () => {
    SITE_BG_CFG.gif_speed = Number(gifSpeed.value) || 1;
    if (window.__umoPvGif) window.__umoPvGif.setSpeed(SITE_BG_CFG.gif_speed);
    await setSiteBg({ gif_speed: SITE_BG_CFG.gif_speed });
  };

  // Слайдеры чипов пресетов: перерисовать рамки активного
  const markPreset = (sel, falling) => {
    document.querySelectorAll('#sb-presets [data-color], #sb-preset-none').forEach((x) => { x.style.borderColor = 'rgba(255,255,255,0.18)'; x.style.borderWidth = '1px'; });
    const el = falling ? document.getElementById('sb-preset-none') : document.querySelector('#sb-presets [data-color="' + sel + '"]');
    if (el) { el.style.borderColor = '#a78bfa'; el.style.borderWidth = '2px'; }
  };

  // Пресеты — цвет фона (без картинки)
  document.querySelectorAll('#sb-presets .sb-preset').forEach((el) => {
    el.onclick = async () => {
      const color = el.getAttribute('data-color');
      await setSiteBg({ on: true, bg: color });
      sbOn.checked = true;
      refreshPreview();
      reopen();
      markPreset(color, false);
      if (statusEl) statusEl.textContent = 'Цветовой фон: ' + el.getAttribute('data-name');
    };
  });
  const noneChip = document.getElementById('sb-preset-none');
  if (noneChip) noneChip.onclick = async () => {
    await setSiteBg({ bg: '' });
    sbOn.checked = true;
    markPreset('', true);
    refreshPreview();
    reopen();
    if (statusEl) statusEl.textContent = 'Без цвета фона';
  };

  // Тумблеры и селекты
  const sbOn = document.getElementById('sb-on');
  sbOn.onchange = async () => {
    await setSiteBg({ on: !!sbOn.checked });
    if (statusEl) statusEl.textContent = sbOn.checked ? 'Фон применён к открытым сайтам' : 'Фон выключен';
    if (sbOn.checked && !SITE_BG_IMG && !sb.bg) showToast({ kind: 'info', title: 'Сначала выбери картинку или цвет' });
  };
  const sbMaterial = document.getElementById('sb-material');
  sbMaterial.onchange = () => setSiteBg({ material: sbMaterial.value });
  const sbFx = document.getElementById('sb-fx');
  if (sbFx) sbFx.onchange = () => setSiteBg({ fx: sbFx.value });
  const sbMatch = document.getElementById('sb-match');
  if (sbMatch) sbMatch.onchange = () => setSiteBg({ match: !!sbMatch.checked });

  // Слайдеры: input — подпись, change — сохранить и применить
  sliders.forEach(([key, , , , , show]) => {
    if (!show) return;
    const inp = document.getElementById('sb-' + key);
    const val = document.getElementById('sb-' + key + '-val');
    if (!inp || !val) return;
    const unit = (key === 'blur' || key === 'gblur' || key === 'radius') ? 'px' : '%';
    inp.oninput = () => { val.textContent = inp.value + unit; if (key === 'dim') previewDim(Number(inp.value)); };
    inp.onchange = () => setSiteBg({ [key]: Number(inp.value) });
  });

  // Пересобрать диалог после изменения списка правил сайта
  const reopen = () => setTimeout(() => { if (modalOverlay.classList.contains('open')) openSiteBgDialog(!!AP_TARGET); }, 60);

  // Per-site правило текущего сайта
  const sbSiteMode = document.getElementById('sb-site-mode');
  if (sbSiteMode) {
    sbSiteMode.onchange = async () => {
      const v = sbSiteMode.value;
      await setSiteBgOverride(host, v === '' ? null : v === 'on');
      if (statusEl) statusEl.textContent = host + ': ' + (v === '' ? 'как на всех' : (v === 'on' ? 'фон включён' : 'фон выключен'));
      reopen();
    };
  }
  // Удалить правило сайта
  document.querySelectorAll('.sb-ov-del').forEach((b) => {
    b.onclick = async () => { await setSiteBgOverride(b.getAttribute('data-host'), null); reopen(); };
  });

  // Приём картинки: файл или Ctrl+V (file — имя файла от main; важно для
  // персиста: renderer сохраняет весь SETTINGS, и без этого он бы затёр бы
  // свежий site_bg_file старым значением со старта)
  const adoptImage = async (dataUrl, needSave, file) => {
    await siteBgAdopt(dataUrl);
    if (needSave && SITE_BG_IMG) {
      try {
        const r = await API.siteBgSave(SITE_BG_IMG);
        if (r && r.file) SETTINGS.site_bg_file = r.file;
      } catch { }
    }
    if (file) SETTINGS.site_bg_file = file;
    await setSiteBg({ on: true, bg: '' });
    refreshPreview();
    reopen();
    if (statusEl) statusEl.textContent = 'Фон установлен';
    if (sbOn) sbOn.checked = true;
    showToast({ kind: 'success', title: 'Задний фон установлен' });
  };
  document.getElementById('sb-pick').onclick = async () => {
    try {
      if (statusEl) statusEl.textContent = 'Загрузка...';
      const r = await API.siteBgPick();
      if (!r || !r.ok) { if (statusEl) statusEl.textContent = 'Отменено'; return; }
      // r.image — dataURL файла-первоисточника; сжатие + tint здесь
      await adoptImage(r.image, false, r.file || null);
    } catch (err) {
      if (statusEl) statusEl.textContent = 'Ошибка';
      showToast({ kind: 'error', title: 'Не удалось установить фон' });
    }
  };
  // Ctrl+V прямо в диалоге
  const pasteHandler = (e) => {
    if (!modalOverlay.classList.contains('open')) return;
    if (!document.getElementById('sb-preview')) { document.removeEventListener('paste', pasteHandler); return; }
    const file = Array.from((e.clipboardData && e.clipboardData.files) || []).find((f) => f.type && f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    const rd = new FileReader();
    rd.onload = () => { adoptImage(String(rd.result), true).catch(() => { }); };
    rd.onerror = () => { if (statusEl) statusEl.textContent = 'Не прочитать картинку из буфера'; };
    rd.readAsDataURL(file);
  };
  if (window.umoSiteBgPaste) document.removeEventListener('paste', window.umoSiteBgPaste);
  window.umoSiteBgPaste = pasteHandler;
  document.addEventListener('paste', pasteHandler);
  document.getElementById('sb-paste').onclick = () => {
    try {
      navigator.clipboard.read().then(async (items) => {
        for (const it of items) {
          const type = it.types.find((t) => t.startsWith('image/'));
          if (type) {
            const blob = await it.getType(type);
            const rd = new FileReader();
            rd.onload = () => adoptImage(String(rd.result), true).catch(() => { });
            rd.readAsDataURL(blob);
            return;
          }
        }
        if (statusEl) statusEl.textContent = 'В буфере нет картинки';
      }).catch(() => { if (statusEl) statusEl.textContent = 'В буфере нет картинки'; });
    } catch { if (statusEl) statusEl.textContent = 'В буфере нет картинки'; }
  };

  document.getElementById('sb-reset').onclick = async () => {
    try {
      await API.siteBgReset();
      SETTINGS.site_bg_file = null;
      await siteBgAdopt('');
      await setSiteBg({ on: false, bg: '', gif_speed: 1, gif_paused: false });
      refreshPreview();
      reopen();
      if (sbOn) sbOn.checked = false;
      if (statusEl) statusEl.textContent = 'Выбери картинку или цвет';
      showToast({ kind: 'info', title: 'Фон сброшен' });
    } catch (err) {
      showToast({ kind: 'error', title: 'Не удалось сбросить фон' });
    }
  };
}

async function openWallpaperMenu(noShell) {
  const target = AP_TARGET || modalBody;
  if (!noShell && modalOverlay.classList.contains('open')) {
    modalOverlay.classList.remove('open');
    modalBody.innerHTML = '';
  }

  // Дефолтные обои из поставки браузера
  let defaults = [];
  try { defaults = (await API.wallpaperDefaults()) || []; } catch { }

  const cur = SETTINGS.wallpaper || null;
  const curIsVideo = isVideoWallpaperUrl(cur);
  const hasWallpaper = !!cur;

  const previewInner = cur && curIsVideo
    ? `<video src="${escapeHtml(cur)}" autoplay muted loop playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"></video>`
    : '';
  const previewImg = cur && !curIsVideo
    ? `background-image: url('${cur}');background-size:cover;background-position:center;`
    : '';

  const html = `
    <div style="padding: 8px 0;">
      <div id="wp-preview" style="position:relative;width:100%;height:160px;border-radius:14px;overflow:hidden;background:linear-gradient(160deg,#0b0c11 0%,#121319 100%);border:1px solid rgba(255,255,255,0.08);margin-bottom:12px;${previewImg}">${previewInner}</div>

      <div style="display:flex;flex-wrap:wrap;gap:14px;margin:2px 0 14px;">
        <label style="display:flex;align-items:center;gap:7px;font-size:12px;cursor:pointer;">
          <input type="checkbox" id="wp-blur" ${SETTINGS.blur_wallpaper !== false ? 'checked' : ''}> Размытие обоев
        </label>
        <label style="display:flex;align-items:center;gap:7px;font-size:12px;cursor:pointer;">
          <input type="checkbox" id="wp-glass" ${SETTINGS.liquid_glass !== false ? 'checked' : ''}> ✦ Жидкое стекло
        </label>
        <label style="display:flex;align-items:center;gap:7px;font-size:12px;cursor:pointer;">
          <input type="checkbox" id="wp-dark" ${!!SETTINGS.dark_sites ? 'checked' : ''}> ◈ Тёмная тема для сайтов
        </label>
      </div>

      <div style="font-size:12px;font-weight:600;opacity:0.85;margin:2px 0 8px 0;">Дефолтные обои</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;" id="wp-grid">
        ${defaults.map((d) => `
          <div class="wp-thumb" data-url="${escapeHtml(d.url)}" title="${escapeHtml(d.name)}"
               style="position:relative;height:64px;border-radius:10px;border:1px solid rgba(255,255,255,0.1);cursor:pointer;overflow:hidden;background-image:url('${d.url}');background-size:cover;background-position:center;">
            <div style="position:absolute;left:0;right:0;bottom:0;padding:3px 6px;font-size:10px;background:rgba(0,0,0,0.5);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(d.name)}</div>
          </div>`).join('')}
      </div>

      <div style="display:flex;gap:8px;margin-top:14px;">
        <button class="modal-btn" id="wp-pick" style="flex:1;">${MIC.image}Выбрать файл…</button>
        <button class="modal-btn" id="wp-reset" style="flex:1;">${MIC.undo}Сбросить</button>
      </div>
      <div style="margin-top:12px;font-size:11px;color:#83839a;text-align:center;" id="wp-status">
        ${hasWallpaper ? (curIsVideo ? 'Живые обои (видео) установлены' : 'Обои установлены') : 'Стандартный фон'}
      </div>
    </div>
  `;
  if (noShell) target.innerHTML = html; else showModal('Обои', html);

  const statusEl = document.getElementById('wp-status');

  const bindToggle = (id, fn) => {
    const el = target.querySelector(id);
    if (!el) return;
    el.onchange = async () => {
      await fn(el.checked);
      if (AP_TARGET && typeof showAppearanceTab === 'function') showAppearanceTab('wallpapers');
    };
  };
  bindToggle('#wp-blur', setWallpaperBlur);
  bindToggle('#wp-glass', setLiquidGlass);
  bindToggle('#wp-dark', setDarkSites);

  const setPreview = (url) => {
    const prev = document.getElementById('wp-preview');
    if (!prev) return;
    const vid = isVideoWallpaperUrl(url);
    prev.innerHTML = vid ? `<video src="${escapeHtml(url)}" autoplay muted loop playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"></video>` : '';
    prev.style.backgroundImage = url && !vid ? `url('${url}')` : 'none';
    if (url && !vid) { prev.style.backgroundSize = 'cover'; prev.style.backgroundPosition = 'center'; }
  };

  const applyWallpaper = async (url, statusText) => {
    SETTINGS.wallpaper = url || null;
    SETTINGS.ntp_dark_wall = false;
    try { await API.saveSettings(SETTINGS); } catch { }
    setPreview(url);
    if (statusEl) statusEl.textContent = statusText || (url ? 'Обои установлены' : 'Стандартный фон');
    reloadNewTabs();
  };

  document.querySelectorAll('#wp-grid .wp-thumb').forEach((el) => {
    el.onclick = async () => {
      const url = el.getAttribute('data-url');
      const prev = SETTINGS.wallpaper || null;
      if (url === prev) { setPreview(url); return; } // те же — тихо, без тоста
      await applyWallpaper(url, 'Обои установлены');
      showToast({ kind: 'success', title: 'Обои обновлены' });
    };
  });

  document.getElementById('wp-pick').onclick = async () => {
    try {
      statusEl.textContent = 'Загрузка...';
      const wallpaper = await API.pickWallpaper();
      if (!wallpaper) { statusEl.textContent = 'Отменено'; return; }
      await applyWallpaper(wallpaper, isVideoWallpaperUrl(wallpaper) ? 'Живые обои (видео) установлены' : 'Обои установлены');
      showToast({ kind: 'success', title: 'Обои обновлены', body: isVideoWallpaperUrl(wallpaper) ? 'Видео пойдёт на новой вкладке' : '' });
    } catch (err) {
      statusEl.textContent = 'Ошибка';
      showToast({ kind: 'error', title: 'Не удалось установить обои' });
    }
  };

  document.getElementById('wp-reset').onclick = async () => {
    try {
      await API.resetWallpaper();
      await applyWallpaper(null, 'Стандартный фон');
      showToast({ kind: 'info', title: 'Обои сброшены' });
    } catch (err) {
      showToast({ kind: 'error', title: 'Не удалось сбросить обои' });
    }
  };
}

async function openLiveWallpaperMenu(noShell) {
  const target = AP_TARGET || modalBody;
  if (!noShell && modalOverlay.classList.contains('open')) {
    modalOverlay.classList.remove('open');
    modalBody.innerHTML = '';
  }

  const liveList = await API.liveWallpapers();
  const lives = Array.isArray(liveList) ? liveList : [];
  const isAnimWall = (u) => isVideoWallpaperUrl(u) || /\.gif(\?|$)/i.test(u || '');
  let liveSel = (SETTINGS.wallpaper && isAnimWall(SETTINGS.wallpaper)) ? SETTINGS.wallpaper : null;

  const previewInner = liveSel
    ? (isVideoWallpaperUrl(liveSel)
      ? `<video src="${escapeHtml(liveSel)}" autoplay muted loop playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"></video>`
      : `<img src="${escapeHtml(liveSel)}" alt="" draggable="false" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;">`)
    : '';

  const html = `
    <div style="padding: 8px 0;">
      <div id="wp-preview" style="position:relative;width:100%;height:160px;border-radius:14px;overflow:hidden;background:linear-gradient(160deg,#0b0c11 0%,#121319 100%);border:1px solid rgba(255,255,255,0.08);margin-bottom:16px;">${previewInner}</div>

      <div style="font-size:12px;font-weight:600;opacity:0.85;margin:2px 0 8px 0;">Живые обои</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;" id="wp-grid">
        ${lives.map((d) => `
          <div class="wp-thumb" data-url="${escapeHtml(d.url)}" title="${escapeHtml(d.name)}"
               style="position:relative;height:64px;border-radius:10px;border:1px solid rgba(255,255,255,0.1);cursor:pointer;overflow:hidden;background:rgba(255,255,255,0.04);display:flex;align-items:center;justify-content:center;">
            ${d.preview
              ? `<img src="${escapeHtml(d.preview)}" alt="" draggable="false" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;">`
              : MIC.play}
            <div style="position:absolute;left:0;right:0;bottom:0;padding:3px 6px;font-size:10px;background:rgba(0,0,0,0.5);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(d.name)}</div>
          </div>`).join('')}
      </div>
      ${lives.length === 0 ? '<div style="font-size:12px;opacity:0.7;margin-top:8px;">Пока нет живых обоев — добавь своё видео через кнопку ниже.</div>' : ''}

      <div style="display:flex;gap:8px;margin-top:14px;">
        <button class="modal-btn" id="wp-pick" style="flex:1;">${MIC.image}Выбрать видео…</button>
        <button class="modal-btn" id="wp-reset" style="flex:1;">${MIC.undo}Сбросить</button>
      </div>
      <div style="margin-top:12px;font-size:11px;color:#83839a;text-align:center;" id="wp-status">
        ${liveSel ? 'Живые обои (видео) установлены' : 'Нет выбранных живых обоев'}
      </div>
    </div>
  `;
  if (noShell) target.innerHTML = html; else showModal('Живые обои', html);

  const statusEl = document.getElementById('wp-status');

  const setPreview = (url) => {
    const prev = document.getElementById('wp-preview');
    if (!prev) return;
    prev.innerHTML = url && isVideoWallpaperUrl(url)
      ? `<video src="${escapeHtml(url)}" autoplay muted loop playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"></video>`
      : url && /\.gif(\?|$)/i.test(url)
        ? `<img src="${escapeHtml(url)}" alt="" draggable="false" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;">`
        : '';
  };

  const applyLive = async (url, statusText) => {
    SETTINGS.wallpaper = url || null;
    SETTINGS.ntp_dark_wall = false;
    try { await API.saveSettings(SETTINGS); } catch { }
    setPreview(url);
    if (statusEl) statusEl.textContent = statusText || (url ? 'Живые обои установлены' : 'Стандартный фон');
    reloadNewTabs();
  };

  document.querySelectorAll('#wp-grid .wp-thumb').forEach((el) => {
    el.onclick = async () => {
      const url = el.getAttribute('data-url');
      const prev = SETTINGS.wallpaper || null;
      if (url === prev) { setPreview(url); return; }
      await applyLive(url, 'Живые обои установлены');
      showToast({ kind: 'success', title: 'Живые обои обновлены' });
    };
  });

  document.getElementById('wp-pick').onclick = async () => {
    try {
      statusEl.textContent = 'Загрузка...';
      const url = await API.liveWallpapersPick();
      if (!url) { statusEl.textContent = 'Отменено'; return; }
      await applyLive(url, 'Живые обои установлены');
      showToast({ kind: 'success', title: 'Живые обои обновлены' });
    } catch (err) {
      statusEl.textContent = 'Ошибка';
      showToast({ kind: 'error', title: 'Не удалось установить живые обои' });
    }
  };

  document.getElementById('wp-reset').onclick = async () => {
    try {
      await API.liveWallpapersReset();
      await applyLive(null, 'Стандартный фон');
      showToast({ kind: 'info', title: 'Живые обои сброшены' });
    } catch (err) {
      showToast({ kind: 'error', title: 'Не удалось сбросить живые обои' });
    }
  };
}

// ============================================================
//  ЕДИНОЕ ОКНО «ОФОРМЛЕНИЕ» (вкладки, как на скриншоте)
// ============================================================
const APPEARANCE_TABS = [
  ['themes', 'Темы'],
  ['wallpapers', 'Обои'],
  ['live', 'Живые обои'],
  ['bg', 'Задний фон'],
];

let AP_CURRENT = '';
const AP_SCROLL = {};
function openAppearanceModal(tab) {
  AP_CURRENT = '';
  for (const k of Object.keys(AP_SCROLL)) delete AP_SCROLL[k];
  showModal('Оформление', `
    <div style="display:flex;gap:6px;border-bottom:1px solid rgba(255,255,255,0.1);margin:-6px 0 14px;padding-bottom:8px;">
      ${APPEARANCE_TABS.map(([id, name]) => `
        <button class="ap-tab" data-tab="${id}" style="flex:1;padding:8px 6px;border:none;border-radius:9px;background:transparent;color:#b9bad0;font-size:12px;font-weight:600;cursor:pointer;">${name}</button>
      `).join('')}
    </div>
    <div id="ap-content"></div>
  `);
  AP_TARGET = document.getElementById('ap-content');
  const box = modalOverlay.querySelector('.modal');
  if (box) box.classList.add('ap-open');
  modalBody.querySelectorAll('.ap-tab').forEach((b) => {
    b.onclick = () => showAppearanceTab(b.dataset.tab);
  });
  showAppearanceTab(tab || 'themes');
}

function showAppearanceTab(name) {
  if (AP_CURRENT) AP_SCROLL[AP_CURRENT] = modalBody.scrollTop;
  AP_CURRENT = name;
  AP_TARGET = document.getElementById('ap-content');
  if (!AP_TARGET) return;
  modalBody.querySelectorAll('.ap-tab').forEach((b) => {
    const on = b.dataset.tab === name;
    b.style.background = on ? 'rgba(120,130,255,0.18)' : 'transparent';
    b.style.color = on ? '#cdd2ff' : '#b9bad0';
    b.style.boxShadow = on ? 'inset 0 -2px 0 #8b93ff' : 'none';
  });
  const replay = () => {
    const c = document.getElementById('ap-content');
    if (!c) return;
    c.classList.remove('ap-anim');
    void c.offsetWidth; // перезапуск CSS-анимации
    c.classList.add('ap-anim');
    modalBody.scrollTop = AP_SCROLL[name] || 0;
  };
  replay();
  // Асинхронные вкладки (обои / живые обои / задний фон) рисуются позже.
  setTimeout(replay, 140);

  if (name === 'themes') openThemesMenu(true);
  else if (name === 'wallpapers') openWallpaperMenu(true);
  else if (name === 'live') openLiveWallpaperMenu(true);
  else if (name === 'bg') openSiteBgDialog(true);
}

// ============================================================
//  ПАРОЛИ
// ============================================================
// Аудит паролей: слабые и повторные проверяются локально; проверка утечек
// запускается пользователем и передаёт только 5 символов SHA-1-префикса.
async function showPasswordManager() {
  const previous = currentTab();
  const tab = createTab(PASSWORDS_URL);
  if (tab && previous && !previous.passwordPage) {
    tab.passwordReturnTab = previous.id;
    tab.passwordManager?.section('pw-list-section');
  }
  return tab?.passwordReady;
}
function mountVaultControls(panel, { enabled, locked }) {
  const action = locked ? 'unlock' : enabled ? 'disable' : 'enable';
  const label = locked ? 'Разблокировать' : enabled ? 'Отключить мастер-пароль' : 'Задать мастер-пароль';
  const title = locked ? 'Пароли заблокированы' : enabled ? 'Мастер-пароль включён' : 'Мастер-пароль';
  const hint = locked ? 'Введите мастер-пароль, чтобы открыть хранилище на 5 минут.'
    : enabled ? 'Хранилище закроется через 5 минут после разблокировки, при блокировке Windows или переходе в спящий режим.'
    : 'Дополнительная защита сохранённых паролей поверх шифрования Windows.';
  panel.classList.add('pw-vault', 'password-page-panel');
  panel.classList.toggle('is-locked', locked);
  panel.innerHTML = `
    <div class="pw-vault-header">
      <div class="pw-vault-title"><strong>${title}</strong><p>${hint}</p></div>
      ${enabled && !locked ? '<button class="modal-btn" type="button" data-lock>Заблокировать</button>' : ''}
      ${!locked ? '<button class="modal-btn" type="button" data-setup aria-expanded="false">' + (enabled ? 'Отключить…' : 'Настроить') + '</button>' : ''}
    </div>
    <form autocomplete="off" ${locked ? '' : 'hidden'}>
      ${locked ? '' : '<p>' + (enabled ? 'После отключения останется шифрование Windows.' :
        'Минимум 12 символов. Если забудете мастер-пароль, вернуть доступ к этим записям можно будет только из отдельной резервной копии.') + '</p>'}
      <input type="password" placeholder="${enabled ? 'Мастер-пароль' : 'Придумайте мастер-пароль'}" required minlength="12" maxlength="256" autocomplete="off" aria-label="Мастер-пароль">
      ${enabled ? '' : '<input type="password" placeholder="Повторите мастер-пароль" required minlength="12" maxlength="256" autocomplete="off" aria-label="Повторите мастер-пароль">'}
      <button class="modal-btn" type="submit">${label}</button>
      <span role="alert"></span>
    </form>`;
  const form = panel.querySelector('form');
  const [field, repeat] = form.querySelectorAll('input');
  const message = form.querySelector('[role=alert]');
  const submit = form.querySelector('button');
  const setup = panel.querySelector('[data-setup]');
  if (setup) setup.onclick = () => {
    form.reset();
    form.hidden = !form.hidden;
    setup.setAttribute('aria-expanded', String(!form.hidden));
    setup.textContent = form.hidden ? (enabled ? 'Отключить…' : 'Настроить') : 'Отмена';
    message.textContent = '';
    if (!form.hidden) field.focus();
  };
  panel.querySelector('[data-lock]')?.addEventListener('click', () => API.passwordVaultAction('lock'));
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (repeat && (field.value !== repeat.value || !field.value.trim())) {
      message.textContent = 'Проверьте мастер-пароль и его повтор.';
      return;
    }
    submit.disabled = true;
    if (setup) setup.disabled = true;
    message.textContent = '';
    try {
      const request = API.passwordVaultAction(action, field.value);
      form.reset();
      const result = await request;
      if (!result?.ok) {
        message.textContent = result?.wrong ? 'Мастер-пароль не подошёл.' :
          result?.canceled ? 'Подтверждение Windows не получено.' : 'Не удалось изменить состояние хранилища.';
        field.focus();
      }
    } catch { message.textContent = 'Хранилище недоступно.'; }
    finally { submit.disabled = false; if (setup) setup.disabled = false; }
  };
  if (locked && !panel.closest('[hidden]')) field.focus();
}

async function renderPasswordPage(tab) {
  tab.concealPassword?.();
  tab.concealPassword = null;
  tab.passwordManager?.dispose();
  tab.passwordManager = null;
  const generation = tab.passwordGeneration = (tab.passwordGeneration || 0) + 1;
  const page = tab.passwordPage;
  const isLive = () => !tab._closing && page.isConnected && tab.passwordGeneration === generation;
  const isVisible = () => isLive() && currentTab() === tab && !page.hidden && !document.hidden;
  const byId = (id) => page.querySelector('#' + id);
  page.textContent = 'Загрузка паролей…';
  let entries;
  let vault;
  try {
    vault = await API.passwordVaultStatus?.();
    if (!isLive()) return;
    if (vault?.unavailable) throw new Error('Vault unavailable');
    if (vault?.locked) {
      const panel = document.createElement('section');
      page.replaceChildren(panel);
      mountVaultControls(panel, vault);
      tab.concealPassword = () => panel.querySelector('form').reset();
      return;
    }
    entries = await API.loadPasswords();
  } catch {
    if (isLive()) page.textContent = 'Защищённое хранилище паролей недоступно';
    return;
  }
  if (!isLive()) return;

  const hostOfEntry = (site) => String(site || '').replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
  const bundledIconHosts = [
    'apple.com', 'avito.ru', 'discord.com', 'ely.by', 'faceit.com', 'google.com',
    'kaspersky.com', 'lenovo.com', 'openai.com', 'pythonanywhere.com', 'rambler.ru',
    'spotify.com', 'twitch.tv',
  ];
  const passwordIconCache = new Map();
  function passwordIcon(site) {
    let url;
    try { url = new URL(site.includes('://') ? site : 'https://' + site); } catch { return null; }
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    const host = url.hostname;
    const bundled = bundledIconHosts.find((domain) => host === domain || host.endsWith('.' + domain));
    if (bundled) return new URL('password-icons/' + bundled + '.png', location.href).href;
    if (!passwordIconCache.has(url.origin)) {
      const local = tabs.find((item) => {
        try { return new URL(item.url).hostname === host && /^data:image\/(?:png|webp|jpeg|gif);base64,/i.test(item.faviconEl?.src || ''); }
        catch { return false; }
      });
      passwordIconCache.set(url.origin, local?.faviconEl.src || API.faviconGet(url.origin).catch(() => null));
    }
    return passwordIconCache.get(url.origin);
  }

  const html = UmoPasswords.layout() + `
    <div class="pw-tools">
      <div class="pw-tools-title">Генератор пароля</div>
      <div class="pw-gen-row">
        <label>Длина <input type="number" id="pw-gen-len" min="4" max="128" value="16" style="width:72px;margin:0 4px 0 0;"></label>
        <label><input type="checkbox" id="pw-gen-numbers" checked> цифры</label>
        <label><input type="checkbox" id="pw-gen-symbols" checked> символы</label>
        <button class="modal-btn" id="pw-gen-run" style="padding:5px 12px;font-size:11px;">Сгенерировать</button>
      </div>
      <div class="pw-gen-row">
        <input type="text" id="pw-gen-out" readonly autocomplete="off" spellcheck="false" placeholder="Сгенерированный пароль" style="flex:1;font-family:Consolas,monospace;margin-bottom:0;">
        <button class="modal-btn" id="pw-gen-use" style="padding:5px 12px;font-size:11px;">В форму</button>
      </div>
    </div>
    </section>
    <section class="pw-tools pw-pay" id="pw-pay" aria-labelledby="pw-pay-title" hidden>
      <div class="pw-pay-header">
        <h3 class="pw-tools-title" id="pw-pay-title" tabindex="-1">Способы оплаты</h3>
        <button class="modal-btn" id="pm-toggle" type="button" aria-expanded="false" aria-controls="pm-form">Добавить карту</button>
      </div>
      <p class="umo-hint">Карты хранятся на этом устройстве в зашифрованном виде.</p>
      <form class="pw-pay-form" id="pm-form" hidden autocomplete="off">
        <label>Название <input type="text" id="pm-label" placeholder="Например, Visa" maxlength="100" required></label>
        <label>Номер карты <input type="text" id="pm-number" inputmode="numeric" maxlength="23" placeholder="0000 0000 0000 0000" required></label>
        <label>Срок действия <input type="text" id="pm-expiry" inputmode="numeric" maxlength="5" placeholder="ММ/ГГ"></label>
        <button class="modal-btn" id="pm-add" type="submit">Сохранить</button>
      </form>
      <div class="pw-pay-list" id="pw-pay-list" aria-live="polite">Загрузка карт…</div>
    </section>
    <div class="pw-tools" id="pw-audit-section" hidden>
      <div class="pw-tools-title">Проверка паролей</div>
      <div class="umo-hint">Проверяем слабые и повторяющиеся пароли, а по нажатию — встречались ли сами пароли в базе утечек. Пароли, логины и полные SHA-1-хэши не отправляются: по HTTPS сервис получает только первые 5 символов хэша и IP-адрес запроса, остаток сверяется локально. Проверяется пароль, не конкретная связка сайта и логина; отсутствие совпадения не гарантирует, что пароль нигде не раскрывался. <a href="https://haveibeenpwned.com/Passwords" target="_blank" rel="noopener noreferrer">Источник данных: Have I Been Pwned</a>.</div>
      <button class="modal-btn" id="pw-audit-run" style="margin-top:8px;">Проверить пароли</button>
      <div id="pw-audit-out" aria-live="polite"></div>
    </div>
    <section id="pw-transfer" class="password-page-panel" hidden>
      <h2>Импорт и экспорт</h2>
    <div class="pw-tools password-transfer">
      <button class="modal-btn" id="pw-export">${MIC.backupOut}Экспорт (CSV)</button>
      <button class="modal-btn" id="pw-import">${MIC.backupIn}Импорт (CSV)</button>
      <button class="modal-btn" id="pw-export-json">Экспорт passwords.json</button>
      <button class="modal-btn" id="pw-import-json">Импорт passwords.json</button>
      <button class="modal-btn" id="pw-backup-export">Зашифрованная копия</button>
      <button class="modal-btn" id="pw-backup-import">Восстановить пароли</button>
    </div>
    <form id="pw-secure-backup" hidden style="margin-top:10px;">
      <input type="password" id="pw-backup-passphrase" placeholder="Пароль копии, минимум 12 символов" autocomplete="new-password" required minlength="12">
      <input type="password" id="pw-backup-repeat" placeholder="Повторите пароль копии" autocomplete="new-password" minlength="12">
      <button class="modal-btn" type="submit">Продолжить</button>
    </form>
    </section>
      </div>
    </div>
  `;
  page.innerHTML = html;
  const manager = tab.passwordManager = UmoPasswords.manager({
    page, api: API, getEntries: () => entries, isLive, isVisible, hostOfEntry, passwordIcon,
    reloadEntries, eye: PW_EYE_SVG, eyeOff: PW_EYE_OFF_SVG,
    profile: SETTINGS.account?.nick || SETTINGS.profiles?.find(p => p.id === PROFILE_ID)?.name || 'Umo',
    notify: title => showToast({ kind: 'error', title }),
    fill: (entry, current) => fillPasswordIntoCurrent(entry, tab, current),
    actions: {
      profile: showAccountDialog, bookmarks: showBookmarks, downloads: showDownloadsPage,
      history: showHistory, extensions: showExtensions, settings: showSettings,
      personal: showAutofill, open: url => createTab(url),
    },
  });
  const refreshList = manager.refresh;

  if (vault) mountVaultControls(byId('pw-vault'), vault);
  const suggestions = byId('pw-suggestions');
  suggestions.checked = SETTINGS.pw_suggestions !== false;
  suggestions.onchange = () => {
    SETTINGS.pw_suggestions = suggestions.checked;
    API.saveSettings(SETTINGS);
  };
  const askEl = byId('pw-ask');
  askEl.checked = SETTINGS.pw_ask_save !== false;
  askEl.addEventListener('change', async () => {
    SETTINGS.pw_ask_save = askEl.checked;
    await API.saveSettings(SETTINGS);
  });

  async function reloadEntries() {
    const updated = await API.loadPasswords();
    if (!isLive()) return;
    entries = updated;
    refreshList();
    refreshPasswordsButton();
  }
  byId('pw-export').onclick = async () => { await API.exportPasswords('csv'); };
  for (const format of ['csv', 'json']) {
    byId(format === 'csv' ? 'pw-import' : 'pw-import-json').onclick = async () => {
      try {
        const result = await API.importPasswords(format);
        if (!result || !isLive()) return;
        const added = Number(result.added) || 0;
        if (added) await reloadEntries();
        showToast({ kind: added ? 'success' : 'info', title: added ? 'Импортировано паролей: ' + added : 'Нет новых паролей' });
      } catch {
        showToast({ kind: 'error', title: 'Не удалось импортировать пароли' });
      }
    };
  }

  // Генератор пароля через API (криптографически стойкий источник в main).
  const genOut = byId('pw-gen-out');
  byId('pw-gen-run').onclick = async () => {
    if (!API || typeof API.passwordGenerate !== 'function') {
      showToast({ kind: 'error', title: 'Генератор недоступен' });
      return;
    }
    const len = Math.max(4, Math.min(128, parseInt(byId('pw-gen-len').value, 10) || 16));
    try {
      const pass = await API.passwordGenerate({
        length: len,
        numbers: byId('pw-gen-numbers').checked,
        symbols: byId('pw-gen-symbols').checked,
      });
      if (!isVisible() || !document.hasFocus()) return;
      if (pass) genOut.value = pass;
      else showToast({ kind: 'error', title: 'Не удалось сгенерировать пароль' });
    } catch { }
  };
  byId('pw-gen-use').onclick = () => {
    if (!genOut.value) { showToast({ kind: 'info', title: 'Сначала сгенерируйте пароль' }); return; }
    manager.openCard(null, genOut.value);
    genOut.value = '';
  };

  // Пароли и полные хэши остаются в main; для проверки утечек наружу уходит
  // только короткий SHA-1-префикс через k-анонимность Have I Been Pwned.
  byId('pw-audit-run').onclick = async () => {
    const out = byId('pw-audit-out');
    const button = byId('pw-audit-run');
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = 'Проверяю…';
    out.textContent = 'Проверяю сохранённые записи…';
    try {
      const results = await API.auditPasswords();
      if (!Array.isArray(results) || !results.length) {
        out.innerHTML = '<div class="umo-hint">Нет сохранённых паролей для проверки.</div>';
        return;
      }
      const exposed = results.filter((x) => x.exposure?.status === 'found');
      const unavailable = results.filter((x) => x.exposure?.status === 'unavailable');
      const checked = results.filter((x) => ['clear', 'found'].includes(x.exposure?.status));
      const localIssues = results.filter((x) => Array.isArray(x.issues) && x.issues.length);
      const rows = results.filter((x) => (Array.isArray(x.issues) && x.issues.length) ||
        ['found', 'unavailable'].includes(x.exposure?.status));
      const summary = [];
      summary.push('Проверено записей: ' + results.length + '.');
      if (exposed.length) summary.push('Совпадения в утечках: ' + exposed.length + '.');
      else if (checked.length) summary.push('Совпадений в проверенной базе утечек нет.');
      if (unavailable.length) summary.push('Не удалось проверить по базе утечек: ' + unavailable.length + '.');
      if (localIssues.length) summary.push('Локальные замечания: ' + localIssues.length + '.');
      if (!rows.length) {
        out.innerHTML = '<div class="umo-hint">' + escapeHtml(summary.join(' ')) + '</div>';
        return;
      }
      out.innerHTML = '<div class="umo-hint">' + escapeHtml(summary.join(' ')) + '</div>' +
        rows.map((item) => {
          const notes = Array.isArray(item.issues) ? item.issues.slice() : [];
          if (item.exposure?.status === 'found') {
            notes.push('пароль встречался в базе утечек (' + Number(item.exposure.count || 0).toLocaleString('ru-RU') + ' раз)');
          } else if (item.exposure?.status === 'unavailable') {
            notes.push('не удалось проверить по базе утечек');
          }
          return `<div class="umo-row"><div class="umo-row-main"><div class="title">${escapeHtml(item.entry?.site || '')}</div>` +
            `<div class="url">${escapeHtml(notes.join(', '))}</div></div></div>`;
        }).join('');
    } catch {
      out.innerHTML = '<div class="umo-hint">Не удалось выполнить проверку. Попробуй позже; локальные замечания не изменены.</div>';
    } finally {
      button.disabled = false;
      button.textContent = 'Проверить пароли';
    }
  };

  const payForm = byId('pm-form');
  const payToggle = byId('pm-toggle');
  const paySubmit = byId('pm-add');
  const expiryField = byId('pm-expiry');
  const setPayFormOpen = (open) => {
    payForm.hidden = !open;
    payToggle.setAttribute('aria-expanded', String(open));
    payToggle.textContent = open ? 'Отмена' : 'Добавить карту';
    if (open) byId('pm-label').focus();
    else payForm.reset();
  };
  payToggle.onclick = () => setPayFormOpen(payForm.hidden);
  expiryField.oninput = () => {
    const digits = expiryField.value.replace(/\D/g, '').slice(0, 4);
    expiryField.value = digits.length > 2 ? digits.slice(0, 2) + '/' + digits.slice(2) : digits;
  };
  const payHolder = byId('pw-pay-list');
  const renderPay = async () => {
    try {
      const methods = await API.listPaymentMethods();
      payHolder.innerHTML = '';
      if (!methods.length) {
        payHolder.innerHTML = '<div class="umo-hint">Способы оплаты не добавлены</div>';
        return;
      }
      for (const method of methods) {
        const row = document.createElement('div');
        row.className = 'umo-row';
        row.innerHTML = `<div class="umo-row-main"><div class="title">${escapeHtml(method.label || 'Карта')}</div>
          <div class="url">•••• ${escapeHtml(method.last4)} ${escapeHtml(method.expiry || '')}</div></div>
          <button class="modal-btn" type="button">Удалить</button>`;
        row.querySelector('button').onclick = async () => {
          const button = row.querySelector('button');
          button.disabled = true;
          try { await API.removePaymentMethod(method.id); await renderPay(); }
          catch { showToast({ kind: 'error', title: 'Не удалось удалить карту' }); }
          finally { button.disabled = false; }
        };
        payHolder.appendChild(row);
      }
    } catch {
      payHolder.textContent = 'Защищённое хранилище карт недоступно';
    }
  };
  payForm.onsubmit = async (event) => {
    event.preventDefault();
    if (paySubmit.disabled) return;
    const label = byId('pm-label').value.trim();
    const number = byId('pm-number').value.trim();
    const expiry = expiryField.value.trim();
    if (expiry && !/^(0[1-9]|1[0-2])\/\d{2}$/.test(expiry)) {
      showToast({ kind: 'error', title: 'Укажите срок действия в формате ММ/ГГ' });
      expiryField.focus();
      return;
    }
    paySubmit.disabled = true;
    try {
      if (!(await API.addPaymentMethod({ label, number, expiry }))) {
        showToast({ kind: 'error', title: 'Проверьте название и номер карты' });
        return;
      }
      setPayFormOpen(false);
      payToggle.focus();
      await renderPay();
    } catch { showToast({ kind: 'error', title: 'Не удалось сохранить карту' }); }
    finally { paySubmit.disabled = false; }
  };
  page.querySelector('[data-pw-section="pw-pay"]').addEventListener('click', () => { void renderPay(); });

  byId('pw-export-json').onclick = () => API.exportPasswords('json').catch(() => {
    showToast({ kind: 'error', title: 'Не удалось экспортировать пароли' });
  });
  const backup = byId('pw-secure-backup');
  const phrase = byId('pw-backup-passphrase');
  const repeat = byId('pw-backup-repeat');
  let restore = false;
  for (const id of ['pw-backup-export', 'pw-backup-import']) {
    byId(id).onclick = () => {
      restore = id === 'pw-backup-import';
      backup.reset();
      backup.hidden = false;
      repeat.hidden = restore;
      repeat.required = !restore;
      phrase.focus();
    };
  }
  backup.onsubmit = async (event) => {
    event.preventDefault();
    if (!restore && phrase.value !== repeat.value) {
      showToast({ kind: 'error', title: 'Пароли копии не совпадают' });
      return;
    }
    const request = { restore, passphrase: phrase.value };
    backup.reset();
    try {
      const pending = API.passwordBackup(request);
      request.passphrase = '';
      const result = await pending;
      if (!result.ok) {
        if (!result.canceled) showToast({ kind: 'error', title: 'Не удалось обработать копию. Проверьте файл и пароль' });
        return;
      }
      backup.hidden = true;
      if (restore) {
        entries = await API.loadPasswords();
        if (byId('pw-list')) refreshList();
        refreshPasswordsButton();
      }
      showToast({ kind: 'success', title: restore ? 'Пароли из копии добавлены' : 'Зашифрованная копия сохранена' });
    } catch { showToast({ kind: 'error', title: 'Не удалось обработать копию' }); }
  };

  tab.concealPassword = ({ clearDrafts = true } = {}) => {
    manager.conceal(clearDrafts);
    genOut.value = '';
    if (!clearDrafts) return;
    for (const field of page.querySelectorAll('input[type="password"], #pm-number, #pm-expiry')) field.value = '';
  };
  refreshList();
}

function refreshPasswordManager() {
  const tab = tabs.find(item => item.passwordPage && !item._closing);
  if (tab) tab.passwordReady = renderPasswordPage(tab);
  refreshPasswordsButton();
}

async function refreshPasswordsButton() {
  const btn = document.getElementById('btn-passwords');
  if (btn) btn.style.display = IS_PRIVATE ? 'none' : '';
}

API.onPasswordVaultChanged?.(refreshPasswordManager);

async function quickAutofill() {
  if (!AUTOFILL.length) { showAutofill(); return; }
  autofillForm(AUTOFILL[0]);
}

// ============================================================
//  СКРИНШОТ / ПЕЧАТЬ / PDF / ЧТЕНИЕ / ПЕРЕВОД
// ============================================================
async function takeScreenshot(fullPage) {
  const file = await API.capturePage({ fullPage: !!fullPage });
  if (file) updateDownloadPanel({ filename: file.split(/[\\/]/).pop(), path: file, received: 1, total: 1 }, true);
}
async function printPage() { await API.printPage(); }
async function printPreview() {
  const file = await API.printPreview();
  if (file) showToast({ kind: 'info', title: 'Предпросмотр печати открыт' });
}
async function savePdf() {
  const t = currentTab();
  const name = (t && t.title) ? t.title.replace(/[\\/:*?"<>|]/g, '_') : 'page';
  const file = await API.savePdf(name);
  if (file) updateDownloadPanel({ filename: file.split(/[\\/]/).pop(), path: file, received: 1, total: 1 }, true);
}
function readingMode() {
  const t = currentTab();
  if (!t) return;
  t.webview.executeJavaScript(`
    (async () => {
      try {
        const article = document.querySelector('article') || document.querySelector('main') || document.body;
        const clone = article.cloneNode(true);
        clone.querySelectorAll('script, style, nav, header, footer, aside, iframe, .ads, .ad').forEach(el => el.remove());
        const title = document.title || '';
        const css = document.createElement('style');
        css.textContent = 'html, body { background: #0b0c11 !important; color: #e7e7ee !important; } .rd-wrap { max-width: 720px; margin: 0 auto; padding: 60px 24px; font-family: Georgia, serif; line-height: 1.7; font-size: 18px; } .rd-title { font-size: 32px; font-weight: 700; margin-bottom: 24px; font-family: -apple-system, sans-serif; } .rd-wrap img { max-width: 100%; border-radius: 8px; } .rd-wrap a { color: #a855f7; }';
        document.documentElement.innerHTML = '';
        document.head.innerHTML = '';
        document.head.appendChild(css);
        document.body.innerHTML = '<div class="rd-wrap"><div class="rd-title">' + title + '</div>' + clone.innerHTML + '</div>';
      } catch (e) {}
    })();
  `).catch(() => { });
}
function translatePage() {
  const t = currentTab();
  if (!t || !t.url) return;
  const lang = SETTINGS.translate_lang || 'ru';
  loadInTab(t, 'https://translate.google.com/translate?sl=auto&tl=' + lang + '&u=' + encodeURIComponent(t.url));
}

// ============================================================
//  QR / ПОДЕЛИТЬСЯ
// ============================================================
function showQRForCurrentPage() {
  const t = currentTab();
  if (!t || !t.url) return;
  drawQR(t.url);
  qrOverlay.classList.add('open');
}

function drawQR(text) {
  const ctx = qrCanvas.getContext('2d');
  const size = qrCanvas.width;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  const encoded = encodeURIComponent(text);
  img.onload = () => { ctx.drawImage(img, 0, 0, size, size); };
  img.onerror = () => {
    ctx.fillStyle = '#0b0c11';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#fff';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('QR недоступен', size / 2, size / 2);
  };
  img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=' + encoded;
}

function sharePage(where) {
  const t = currentTab();
  if (!t || !t.url) return;
  const url = t.url;
  const title = t.title || url;
  if (where === 'telegram') {
    API.openExternal('https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(title));
  } else if (where === 'email') {
    API.openExternal('mailto:?subject=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(url));
  } else if (where === 'whatsapp') {
    API.openExternal('https://wa.me/?text=' + encodeURIComponent(title + ' ' + url));
  }
}

// ============================================================
//  ОЧИСТКА ДАННЫХ
// ============================================================
async function clearDataDialog() {
  const html = `
    <div style="display:flex;flex-direction:column;gap:10px;font-size:13px;">
      <label><input type="checkbox" id="cl-cookies" checked style="margin-right:8px;">Куки и данные сайтов</label>
      <label><input type="checkbox" id="cl-cache" checked style="margin-right:8px;">Кэш</label>
      <label><input type="checkbox" id="cl-localstorage" checked style="margin-right:8px;">localStorage / IndexedDB</label>
      <label><input type="checkbox" id="cl-history" style="margin-right:8px;">История просмотров</label>
      <label><input type="checkbox" id="cl-passwords" style="margin-right:8px;">Сохранённые пароли</label>
      <label><input type="checkbox" id="cl-form" style="margin-right:8px;">История форм</label>
    </div>
    <button class="modal-btn" id="cl-apply" style="width:100%;margin-top:16px;">Очистить выбранное</button>
  `;
  showModal('Очистить данные', html);
  document.getElementById('cl-apply').onclick = async () => {
    const opts = {
      cookies: document.getElementById('cl-cookies').checked,
      cache: document.getElementById('cl-cache').checked,
      localStorage: document.getElementById('cl-localstorage').checked,
      history: document.getElementById('cl-history').checked,
      passwords: document.getElementById('cl-passwords').checked,
      formHistory: document.getElementById('cl-form').checked,
    };
    if (await API.clearCacheCookies(opts).catch(() => false) === false) {
      showToast({ kind: 'info', title: 'Очистка отменена или не завершена' });
      return;
    }
    if (opts.history) HISTORY = [];
    if (opts.passwords) {
      const manager = tabs.find((t) => t.passwordPage && !t._closing);
      if (manager) manager.passwordReady = renderPasswordPage(manager);
    }
    if (opts.formHistory) { FORM_HISTORY = {}; await API.saveFormHistory(FORM_HISTORY); }
    refreshPasswordsButton();
    hideModal();
  };
}

// ============================================================
//  ПРОЧЕЕ
// ============================================================
function showPrivateInfo() {
  showModal('Инкогнито', `
    <div class="private-modal-content">
      <p><strong>Что не сохраняется</strong></p>
      <ul>
        <li>Посещённые сайты и поисковые запросы не попадают в историю браузера.</li>
        <li>Открытые вкладки не восстанавливаются после закрытия окна.</li>
        <li>Cookies и временные данные сайтов очищаются после закрытия последнего окна инкогнито.</li>
      </ul>
      <p><strong>Что остаётся</strong></p>
      <ul>
        <li>Скачанные файлы и записи о них в разделе «Загрузки».</li>
        <li>Закладки, которые вы сохраните вручную.</li>
      </ul>
      <p class="private-modal-note">Инкогнито не скрывает активность от сайтов и сети, через которую вы подключены.</p>
    </div>`);
}
async function openPrivateWindow() { await API.openPrivateWindow(); }
function toggleFullscreen() {
  const toFs = !(document.fullscreenElement || document.body.classList.contains('is-fullscreen'));
  // Оптимистичный флаг; main подтвердит реальным событием window-fullscreen
  document.body.classList.toggle('is-fullscreen', toFs);
  const cls = toFs ? 'entering-fullscreen' : 'leaving-fullscreen';
  document.body.classList.remove('entering-fullscreen', 'leaving-fullscreen');
  void document.body.offsetWidth;
  document.body.classList.add(cls);
  setTimeout(() => document.body.classList.remove(cls), 320);
  API.toggleFullscreen();
}
/// Ctrl+Shift+T: открыть ПОСЛЕДНЮЮ закрытую вкладку (как в Chrome),
/// а не список недавно закрытых.
async function restoreClosed() {
  const item = CLOSED_TABS.pop();
  if (!item) return showToast({ kind: 'info', title: 'Нет закрытых вкладок' });
  const url = typeof item === 'string' ? item : item.url;
  if (!url) return;
  createTab(url, { forceNew: true });
  if (!IS_PRIVATE) await API.saveClosedTabs(CLOSED_TABS).catch(() => {});
}
// ============================================================
//  ОТКРЫТЬ ВО ВНЕШНЕМ (СИСТЕМНОМ) БРАУЗЕРЕ
// ============================================================
// Сайты с антибот-защитой (Cloudflare Turnstile и т.п.) не пускают встроенные
// движки и зацикливают проверку. Обычный браузер на этой же машине проходит её
// без проблем — поэтому «сложные» страницы отдаём ему.
function externalHostOf(url) {
  try { return String(new URL(String(url)).hostname || '').toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}
function externalRuleMatch(url) {
  const h = externalHostOf(url);
  if (!h || !EXTERNAL_SITES.length) return false;
  return EXTERNAL_SITES.some((r) => h === r || h.endsWith('.' + r));
}
async function openExternal(url) {
  const t = currentTab();
  let target = String(url || '');
  if (!target && t) {
    try { target = (t.webview && t.webview.getURL()) || t.url || ''; } catch { target = t.url || ''; }
  }
  if (!/^(https?|mailto|tel):/i.test(target)) {
    showToast({ kind: 'info', title: 'Нечего открывать', body: 'Сначала откройте сайт во вкладке' });
    return false;
  }
  try {
    const res = await API.openExternal(target);
    if (res && res.ok) {
      showToast({ kind: 'success', title: 'Открыто в браузере', body: externalHostOf(target) || target });
      return true;
    }
    showToast({ kind: 'error', title: 'Не удалось открыть', body: (res && res.reason) || 'браузер по умолчанию не найден' });
  } catch (e) {
    showToast({ kind: 'error', title: 'Не удалось открыть', body: String((e && e.message) || e) });
  }
  return false;
}

// ============================================================
//  2.3: DEVTOOLS (F12 / Ctrl+Shift+I)
// ============================================================
async function toggleDevTools() {
  const t = currentTab();
  if (!t || !t.webview) { showToast({ kind: 'error', title: 'Нет активной вкладки' }); return; }
  try {
    const wcId = t.webview.getWebContentsId();
    const opened = await API.devtoolsToggle(wcId);
    showToast({ kind: opened ? 'success' : 'info', title: opened ? 'DevTools открыты' : 'DevTools закрыты' });
  } catch (e) {
    showToast({ kind: 'error', title: 'DevTools недоступны' });
  }
}

// ============================================================
//  2.3: СКРИНШОТ ОБЛАСТИ (Ctrl+Shift+S)
// ============================================================
async function regionScreenshot() {
  const t = currentTab();
  if (!t || !t.webview) return;
  let begin = null;
  try {
    begin = await API.screenshotRegionBegin(t.webview.getWebContentsId());
  } catch (e) { }
  if (!begin || !begin.dataUrl) {
    showToast({ kind: 'error', title: 'Не удалось снять экран вкладки' });
    return;
  }
  const vr = t.webview.getBoundingClientRect();
  if (vr.width < 10 || vr.height < 10) return;

  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;' +
    `left:${vr.left}px;top:${vr.top}px;width:${vr.width}px;height:${vr.height}px;` +
    'z-index:99999;cursor:crosshair;overflow:hidden;background:transparent;';
  const img = document.createElement('img');
  img.src = begin.dataUrl;
  img.draggable = false;
  img.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;user-select:none;pointer-events:none;';
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;display:none;pointer-events:none;' +
    'border:2px solid #a855f7;background:rgba(168,85,247,0.12);box-sizing:border-box;';
  const hint = document.createElement('div');
  hint.textContent = 'Выделите область мышью · Esc — отмена';
  hint.style.cssText = 'position:absolute;top:10px;left:50%;transform:translateX(-50%);' +
    'padding:6px 14px;border-radius:20px;background:rgba(12,12,20,0.85);color:#fff;' +
    'font-size:12px;pointer-events:none;z-index:2;';
  ov.append(img, box, hint);
  document.body.appendChild(ov);

  let dragging = false, sx = 0, sy = 0;
  const onMove = (e) => {
    if (!dragging) return;
    const x = e.clientX - vr.left, y = e.clientY - vr.top;
    box.style.display = 'block';
    box.style.left = Math.min(sx, x) + 'px';
    box.style.top = Math.min(sy, y) + 'px';
    box.style.width = Math.abs(x - sx) + 'px';
    box.style.height = Math.abs(y - sy) + 'px';
  };
  const finish = async (e) => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', finish);
    window.removeEventListener('keydown', onEsc, true);
    if (!dragging) return;
    dragging = false;
    const x = e.clientX - vr.left, y = e.clientY - vr.top;
    const rect = {
      x: Math.max(0, Math.min(sx, x)),
      y: Math.max(0, Math.min(sy, y)),
      width: Math.abs(x - sx),
      height: Math.abs(y - sy),
    };
    ov.remove();
    if (rect.width < 8 || rect.height < 8) return;
    const file = await API.screenshotRegionSave({
      pageW: vr.width, pageH: vr.height, rect,
    });
    if (file) {
      updateDownloadPanel({ filename: file.split(/[\\/]/).pop(), path: file, received: 1, total: 1 }, true);
    }
  };
  const onEsc = (e) => {
    if (e.key === 'Escape') {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', finish);
      window.removeEventListener('keydown', onEsc, true);
      dragging = false;
      ov.remove();
    }
  };
  ov.addEventListener('mousedown', (e) => {
    dragging = true;
    sx = e.clientX - vr.left;
    sy = e.clientY - vr.top;
    hint.remove();
    e.preventDefault();
  });
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', finish);
  window.addEventListener('keydown', onEsc, true);
}

// ============================================================
//  2.3: DEVTOOLS/UA/ПРОФИЛИ/ОРФОГРАФИЯ/ОБНОВЛЕНИЯ — функции
// ============================================================
function hostOfUrlSafe(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; }
}

const UA_FIREFOX_JS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0';
// Версия Chrome в мобильном UA — из реального движка, чтобы Sec-CH-UA совпадал
const UA_ANDROID_JS = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' +
  ((typeof API !== 'undefined' && API.chromeVersion) || '126.0.0.0') + ' Mobile Safari/537.36';

async function createProfile() {
  const I = MIC;
  showModal('Новый профиль', `
    <div style="font-size:14px;margin:2px 0 10px 0;">Название профиля:</div>
    <input type="text" id="umo-prof-name" style="width:100%;box-sizing:border-box;" placeholder="Например, Работа" value="">
    <div style="display:flex;gap:8px;margin-top:14px;">
      <button class="modal-btn" id="umo-prof-ok" style="flex:1;">${I.plus}Создать</button>
      <button class="modal-btn" id="umo-prof-cancel" style="flex:1;">Отмена</button>
    </div>
  `);
  const nameInput = document.getElementById('umo-prof-name');
  nameInput.focus();
  const cancel = () => hideModal();
  const ok = async () => {
    const name = (nameInput.value || '').trim();
    if (!name) { nameInput.style.border = '1px solid #e04040'; return; }
    hideModal();
    const id = 'p' + Date.now().toString(36);
    normalizeProfiles();
    SETTINGS.profiles.push({ id, name });
    await API.saveSettings(SETTINGS);
    showToast({ kind: 'success', title: 'Профиль создан: ' + name });
    switchProfile(id);
  };
  document.getElementById('umo-prof-ok').onclick = ok;
  document.getElementById('umo-prof-cancel').onclick = cancel;
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
}

// Оффер обновления: «что нового» + Скачать / Позже (и в автопроверке, и в меню)
function showUpdateOffer(res) {
  const notes = String(res.notes || '').trim();
  showModal(`Доступно обновление ${escapeHtml(res.remoteVersion)}`, `
    ${notes ? `<div style="font-size:13px;white-space:pre-wrap;line-height:1.5;">${escapeHtml(notes)}</div>` : ''}
    <div style="font-size:13px;color:#999;margin-top:6px;">Сейчас установлена: ${escapeHtml(res.current)}</div>
    <div style="display:flex;gap:8px;margin-top:14px;">
      ${res.downloadUrl ? `<button class="modal-btn" id="upd-dl" style="flex:1;">Скачать</button>` : ''}
      <button class="modal-btn" id="upd-later" style="flex:1;">Позже</button>
    </div>
  `);
  const dl = document.getElementById('upd-dl');
  if (dl) dl.onclick = async () => {
    hideModal();
    // Автоустановка: main скачивает установщик, сверяет SHA-256,
    // запускает тихую установку (/S) и перезапускает браузер.
    showToast({ kind: 'info', title: 'Скачиваю обновление…', body: 'После загрузки браузер обновится и перезапустится', timeout: 10000 });
    let r = null;
    try {
      await saveSession();
      r = await API.updateInstall({ version: res.remoteVersion });
    } catch (e) { r = { ok: false, reason: 'network' }; }
    if (r && r.ok) return;
    const why = (r && r.reason === 'hash') ? 'Файл повреждён при скачивании (не совпала контрольная сумма)'
      : (r && r.reason === 'spawn') ? 'Не удалось запустить установщик'
      : (r && r.reason === 'unsupported') ? 'Автоустановка доступна в установленной версии Umo Browser для Windows'
      : (r && r.reason === 'invalid-update') ? 'Не удалось подтвердить версию или контрольную сумму'
      : (r && r.reason === 'too-large') ? 'Установщик превышает допустимый размер 1 ГБ'
      : 'Ошибка сети при скачивании';
    showToast({ kind: 'info', title: 'Автоустановка не удалась', body: why });
  };
  const later = document.getElementById('upd-later');
  if (later) later.onclick = hideModal;
}

async function checkUpdates() {
  showToast({ kind: 'info', title: 'Проверка обновлений…' });
  let res = null;
  try { res = await API.updateCheck(); } catch (e) { res = { ok: false, reason: 'network' }; }
  if (!res.ok) {
    if (res.reason === 'invalid-url') {
      showModal('Обновления: неверная ссылка', `
        <div style="font-size:14px;line-height:1.5;">В настройках указана некорректная ссылка. Удалите её, чтобы использовать встроенный сервер обновлений, или укажите действующий HTTPS-адрес.</div>
        <div style="display:flex;gap:8px;margin-top:14px;">
          <button class="modal-btn" id="upd-go-set" style="flex:1;">Открыть настройки</button>
          <button class="modal-btn" id="upd-close" style="flex:1;">Закрыть</button>
        </div>
      `);
      document.getElementById('upd-go-set').onclick = () => { hideModal(); showSettings(); };
      document.getElementById('upd-close').onclick = hideModal;
    } else if (res.reason === 'invalid-manifest') {
      showModal('Обновления: ошибка манифеста', `
        <div style="font-size:14px;line-height:1.5;">Сервер обновлений прислал неполные или некорректные данные. Установка не запускалась.</div>
        <div style="display:flex;gap:8px;margin-top:14px;"><button class="modal-btn" id="upd-close" style="flex:1;">Закрыть</button></div>
      `);
      document.getElementById('upd-close').onclick = hideModal;
    } else {
      showModal('Обновления: сервер недоступен', `
        <div style="font-size:14px;">Не удалось связаться с сервером обновлений. Проверьте ссылку или соединение.</div>
        <div style="display:flex;gap:8px;margin-top:14px;">
          <button class="modal-btn" id="upd-close" style="flex:1;">Закрыть</button>
        </div>
      `);
      document.getElementById('upd-close').onclick = hideModal;
    }
    return;
  }
  const hasNew = res.remoteVersion && res.remoteVersion !== res.current
    && compareVersionsSimple(res.remoteVersion, res.current) > 0;
  if (!hasNew) {
    showModal('У вас последняя версия', `
      <div style="font-size:14px;">Текущая версия <b>${escapeHtml(res.current)}</b>.</div>
      <div style="display:flex;gap:8px;margin-top:14px;">
        <button class="modal-btn" id="upd-close" style="flex:1;">Закрыть</button>
      </div>
    `);
    document.getElementById('upd-close').onclick = hideModal;
    return;
  }
  showUpdateOffer(res);
}
function compareVersionsSimple(a, b) {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 4; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

async function changeHostUA(ua) {
  const t = currentTab();
  const host = t && t.url ? hostOfUrlSafe(t.url) : null;
  if (!host || !/^https?:/i.test(t.url)) {
    showToast({ kind: 'error', title: 'Это не веб-страница — UA не применить' });
    return;
  }
  await API.uaSetHost(host, ua);
  try { t.webview.reload(); } catch { }
  showToast({ kind: 'success', title: host + ': User-Agent обновлён' });
}

function normalizeProfiles() {
  if (!Array.isArray(SETTINGS.profiles)) {
    SETTINGS.profiles = [{ id: 'default', name: 'Основной' }];
  }
  if (!SETTINGS.profiles.length) {
    SETTINGS.profiles = [{ id: 'default', name: 'Основной' }];
  }
  if (!SETTINGS.profile || !SETTINGS.profiles.some((p) => p.id === SETTINGS.profile)) {
    SETTINGS.profile = 'default';
  }
}
function profilePartition(id) {
  const pid = id || SETTINGS.profile || 'default';
  return pid === 'default' ? null : 'persist:umo-' + pid;
}

async function switchProfile(id) {
  normalizeProfiles();
  if ((SETTINGS.profile || 'default') === id) return;
  const target = SETTINGS.profiles.find((p) => p.id === id);
  if (!target) return;
  SETTINGS.profile = id;
  await API.saveSettings(SETTINGS);

  PROFILE_SWITCHING = true;
  const urls = tabs
    .filter((t) => t.url && /^https?:/i.test(t.url))
    .map((t) => t.url);
  const activeIdx = Math.max(0, Math.min(tabs.findIndex((t) => t.id === activeTabId), urls.length - 1));
  const oldIds = tabs.map((t) => t.id);

  PROFILE_ID = id;
  const newIds = [];
  for (let i = 0; i < Math.max(1, urls.length); i++) {
    const tab = createTab(i === 0 ? (urls[i] || null) : urls[i],
      { skipActivate: i !== 0, forceNew: true });
    if (tab) newIds.push(tab.id);
  }
  oldIds.forEach((tid) => closeTab(tid));
  const targetIdx = Math.max(0, Math.min(activeIdx, newIds.length - 1));
  if (newIds[targetIdx]) activateTab(newIds[targetIdx]);
  setTimeout(() => { PROFILE_SWITCHING = false; }, 700 + 260 * oldIds.length);
  showToast({ kind: 'success', title: 'Профиль: ' + target.name });
  menuPopup.classList.remove('open');
}
function zoomIn() { const t = currentTab(); if (t) { const f = Math.min(3, (t.webview.getZoomFactor() || 1) + 0.1); t.webview.setZoomFactor(f); showZoomIndicator(f); rememberSiteZoom(t); } }
function zoomOut() { const t = currentTab(); if (t) { const f = Math.max(0.25, (t.webview.getZoomFactor() || 1) - 0.1); t.webview.setZoomFactor(f); showZoomIndicator(f); rememberSiteZoom(t); } }
function zoomReset() { const t = currentTab(); if (t) { t.webview.setZoomFactor(1); showZoomIndicator(1); rememberSiteZoom(t); } }

// Zoom по сайтам: Chrome запоминает уровень зума каждого домена
function getSiteZooms() {
  if (!SETTINGS.site_zooms || typeof SETTINGS.site_zooms !== 'object') SETTINGS.site_zooms = {};
  return SETTINGS.site_zooms;
}
function hostOfUrl(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; }
}
function rememberSiteZoom(tab) {
  try {
    const host = hostOfUrl(tab.url);
    if (!host) return;
    const f = tab.webview.getZoomFactor() || 1;
    const z = getSiteZooms();
    if (Math.abs(f - 1) < 0.001) delete z[host];
    else z[host] = f;
    API.saveSettings(SETTINGS);
  } catch { }
}
function applySiteZoom(tab) {
  try {
    if (!tab || !tab.url) return;
    const host = hostOfUrl(tab.url);
    const f = host ? getSiteZooms()[host] : null;
    tab.webview.setZoomFactor(typeof f === 'number' ? f : 1);
  } catch { }
}

function showAbout() {
  // ============================================================
  //  Ссылки и подсказки
  // ============================================================
  const LINK_TELEGRAM = 'https://t.me/umobrowser';
  const LINK_DISCORD = 'https://discord.com/users/1024630137381199882';
  const HINT_TELEGRAM = 'Если ссылка не открывается — включите VPN.';
  const HINT_DISCORD = 'Если ссылка не открывается — включите VPN или Zapret.';

  const logo = `<img src="icon.png" alt="Umo Browser" style="width:96px;height:96px;margin:0 auto 16px;display:block;border-radius:22px;box-shadow:0 12px 32px rgba(0,0,0,0.5);object-fit:cover;">`;

  const html = `
    <div style="text-align:center; padding: 8px 0;">
      ${logo}
      <div style="font-size: 22px; font-weight: 700; color: #fff; margin-bottom: 4px;">Umo Browser</div>
      <div id="umo-about-version" style="font-size: 13px; color: #83839a; margin-bottom: 18px;"></div>
      ${(() => {
        const acc = (typeof SETTINGS !== 'undefined' && SETTINGS.account && SETTINGS.account.nick) || '';
        return acc ? '<div style="font-size:12.5px;color:#c9a6ff;margin:-10px 0 14px;">Вошёл как <b>' + escapeHtml(acc) + '</b></div>' : '';
      })()}
      ${(() => {
        const p = (typeof SETTINGS !== 'undefined' && SETTINGS.perks) || {};
        const b = p.badge || '';
        const devB = p.deviceBadge || '';
        if (!b && !devB) return '';
        const map = {
          gold:   ['\u2726 Gold',   '#ffd75e', '#3d2f05'],
          silver: ['\u2726 Silver', '#c8d0dc', '#20242c'],
          beta:   ['\u2726 Beta',   '#6fe3a0', '#12291c'],
        };
        let out = '';
        if (b) {
          const x = map[b] || [b, '#e8e8f0', '#20242c'];
          out += '<div style="display:inline-block;margin:-10px 0 16px;padding:5px 16px;border-radius:12px;font-weight:700;font-size:12px;background:' + x[2] + ';color:' + x[1] + ';">' + x[0] + '</div>';
        }
        if (devB && devB !== b) {
          const x = map[devB] || [devB, '#e8e8f0', '#20242c'];
          out += '<div style="display:inline-block;margin:-6px 0 14px;padding:4px 14px;border-radius:12px;font-weight:700;font-size:11.5px;background:' + x[2] + ';color:' + x[1] + ';">✦ ' + escapeHtml(devB) + ' <span style="font-weight:400;font-size:10.5px;opacity:.75">на этом устройстве</span></div>';
        }
        return out + '<br>';
      })()}
      ${(() => {
        const p = (typeof SETTINGS !== 'undefined' && SETTINGS.perks) || {};
        let out = '';
        if (p.announcement && p.announcement.text) {
          out += '<div style="margin:-8px 12px 16px;padding:10px 14px;border-left:3px solid #4f7cff;background:#14151d;border-radius:10px;text-align:left;font-size:12.5px;color:#d0d0da;line-height:1.5;">📢 ' + escapeHtml(p.announcement.text) + '</div>';
        }
        if (p.note) {
          out += '<div style="margin:-8px 12px 16px;padding:10px 14px;border-left:3px solid #6fe3a0;background:#14151d;border-radius:10px;text-align:left;font-size:12.5px;color:#d0d0da;line-height:1.5;">✉ <b style="color:#6fe3a0">Сообщение тебе:</b> ' + escapeHtml(p.note) + '</div>';
        }
        return out;
      })()}

      <div style="font-size: 13px; color: #d0d0da; line-height: 1.5; margin-bottom: 22px; padding: 0 12px;">
        Браузер, который не следит за тобой.
      </div>

      <!-- ============================================================
           ИКОНКИ СОЦСЕТЕЙ — SVG + круглая кнопка + подсказка
           ============================================================ -->
      <div class="social-row">
        <div class="social-col">
          <button class="social-btn social-tg" id="about-telegram" title="Telegram-канал" data-hint="${escapeHtml(HINT_TELEGRAM)}">
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z"/>
            </svg>
          </button>
        </div>

        <div class="social-col">
          <button class="social-btn social-ds" id="about-discord" title="Discord" data-hint="${escapeHtml(HINT_DISCORD)}">
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M20.317 4.369A19.79 19.79 0 0 0 15.885 3c-.21.377-.44.883-.6 1.29a18.27 18.27 0 0 0-5.57 0c-.16-.407-.4-.913-.61-1.29a19.74 19.74 0 0 0-4.432 1.37C1.635 8.787.716 13.11 1.175 17.374a19.9 19.9 0 0 0 6.02 3.03c.49-.66.927-1.36 1.302-2.09-.71-.27-1.39-.6-2.03-.99.17-.125.336-.256.496-.39 3.913 1.79 8.14 1.79 12.008 0 .162.138.328.27.496.39-.64.39-1.32.72-2.03.99.375.73.812 1.43 1.302 2.09a19.87 19.87 0 0 0 6.024-3.03c.54-4.9-.924-9.19-3.87-13.005zM8.34 14.9c-1.183 0-2.156-1.09-2.156-2.427 0-1.338.955-2.428 2.156-2.428 1.21 0 2.176 1.09 2.156 2.428 0 1.337-.955 2.427-2.156 2.427zm7.32 0c-1.183 0-2.156-1.09-2.156-2.427 0-1.338.955-2.428 2.156-2.428 1.21 0 2.176 1.09 2.156 2.428 0 1.337-.946 2.427-2.156 2.427z"/>
            </svg>
          </button>
        </div>
      </div>

      <div style="border-top: 1px solid rgba(255,255,255,0.08); padding-top: 16px; margin-top: 22px; font-size: 11px; color: #6a6a72; line-height: 1.8;">
        © 2026 Umo Browser
      </div>
    </div>
  `;
  showModal('О браузере', html);
  const aboutVersion = document.getElementById('umo-about-version');
  API.buildInfo?.().then(info => {
    if (info?.version && aboutVersion?.isConnected) aboutVersion.textContent = 'Версия ' + info.version;
  }).catch(() => {});

  // Telegram — открываем канал
  const tgBtn = document.getElementById('about-telegram');
  if (tgBtn) {
    tgBtn.onclick = () => {
      createTab(LINK_TELEGRAM);
      hideModal();
    };
  }

  // Discord — открываем профиль
  const dsBtn = document.getElementById('about-discord');
  if (dsBtn) {
    dsBtn.onclick = () => {
      createTab(LINK_DISCORD);
      hideModal();
    };
  }
}

// ============================================================
//  ГОРЯЧИЕ КЛАВИШИ
// ============================================================
function reloadCurrentPage(hard = false) {
  const tab = currentTab();
  if (!tab || tab._closing) return;
  if (tab.passwordPage) { tab.passwordReady = renderPasswordPage(tab); return; }
  if (tab.downloadsPage) { tab.downloadsReady = tab.refreshDownloads?.(); return; }
  if (hard) tab.webview.reloadIgnoringCache();
  else tab.webview.reload();
}

function runHostShortcut(combo) {
  const active = currentTab();
  const open = tabs.filter(t => !t._closing);
  switch (combo) {
    case 'ctrl_t': UMO_SOUNDS.tabOpen(); createTab(null); urlBar.focus(); urlBar.select(); break;
    case 'ctrl_w': if (active) { UMO_SOUNDS.tabClose(); closeTab(active.id); } break;
    case 'ctrl_n': API.openNewWindow({}); break;
    case 'ctrl_shift_w': API.close(); break;
    case 'ctrl_tab':
    case 'ctrl_shift_tab': {
      if (!open.length) break;
      const delta = combo === 'ctrl_tab' ? 1 : -1;
      activateTab(open[(open.indexOf(active) + delta + open.length) % open.length].id);
      break;
    }
    case 'ctrl_l': urlBar.focus(); urlBar.select(); break;
    case 'ctrl_d': addBookmark(); break;
    case 'ctrl_f':
      if (active?.passwordPage || active?.downloadsPage) {
        if (active.passwordPage && !active.passwordPage.querySelector('dialog[open]')) {
          active.passwordManager?.section('pw-list-section');
        }
        const input = (active.passwordPage || active.downloadsPage).querySelector('#pw-search, input[type="search"]');
        input?.focus(); input?.select();
      } else openFindBar();
      break;
    case 'ctrl_r': reloadCurrentPage(); break;
    case 'ctrl_shift_r': reloadCurrentPage(true); break;
    case 'ctrl_j': showDownloadsPage(); break;
    case 'ctrl_h': showHistory(); break;
    case 'ctrl_p': printPage(); break;
    case 'ctrl_u': if (/^https?:/.test(active?.url)) createTab('view-source:' + active.url); break;
    case 'ctrl_zoom_in': zoomIn(); break;
    case 'ctrl_zoom_out': zoomOut(); break;
    case 'ctrl_zoom_reset': zoomReset(); break;
    case 'ctrl_shift_t': restoreClosed(); break;
    case 'ctrl_shift_n': openPrivateWindow(); break;
    case 'ctrl_shift_a': showTabSearch(); break;
    case 'ctrl_shift_f': toggleFocusMode(); break;
    case 'ctrl_shift_b': toggleBookmarksBar(); break;
    case 'ctrl_shift_s': regionScreenshot(); break;
    case 'ctrl_shift_o': showBookmarks(); break;
    case 'ctrl_shift_e': openExternal(); break;
    case 'ctrl_shift_p': paletteOverlay.classList.contains('open') ? closePalette() : openPalette(); break;
    case 'ctrl_shift_l': quickAutofill(); break;
    case 'clear_data': clearDataDialog(); break;
    case 'task_manager': showTaskManager(); break;
    case 'password_manager': showPasswordManager(); break;
    case 'f11': toggleFullscreen(); break;
    case 'f12':
    case 'ctrl_shift_i': toggleDevTools(); break;
    case 'alt_left': document.getElementById('btn-back').click(); break;
    case 'alt_right': document.getElementById('btn-forward').click(); break;
    case 'alt_home': document.getElementById('btn-home').click(); break;
    default: {
      if (!combo.startsWith('ctrl_num_')) break;
      const n = Number(combo.slice(-1));
      const target = open[n === 9 ? open.length - 1 : n - 1];
      if (target) activateTab(target.id);
    }
  }
}

function toggleBookmarksBar() {
  SETTINGS.show_bookmarks_bar = SETTINGS.show_bookmarks_bar === false;
  document.body.classList.toggle('bookmarks-hidden', !SETTINGS.show_bookmarks_bar);
  try { API.saveSettings(SETTINGS); } catch { }
  showToast({ kind: 'info', title: SETTINGS.show_bookmarks_bar ? 'Панель закладок показана' : 'Панель закладок скрыта' });
}

async function showTaskManager() {
  let rows = [];
  if (API && typeof API.taskManagerList === 'function') {
    try { rows = asArray(await API.taskManagerList()); } catch { }
  }
  showModal('Диспетчер задач', `
    <div class="umo-hint">Процессы браузера. Список доступен только для просмотра: завершать процессы из renderer-окна нельзя.</div>
    <div class="task-list" id="task-list"></div>
    <button class="modal-btn" id="task-refresh" style="margin-top:10px;">Обновить список</button>
  `);
  const holder = document.getElementById('task-list');
  if (!holder) return;
  const render = () => {
    holder.innerHTML = '';
    if (!rows.length) {
      holder.innerHTML = '<div class="umo-hint">Процессы не найдены</div>';
      return;
    }
    rows.forEach((r) => {
      const el = document.createElement('div');
      el.className = 'umo-row task-row';
      el.innerHTML = `<div class="umo-row-main"><div class="title">${escapeHtml(r.title || r.type || 'Процесс')}</div>` +
        `<div class="url">PID ${escapeHtml(String(r.pid || ''))} · ${escapeHtml(r.type || '')} · ${escapeHtml(r.url || '')}</div></div>`;
      holder.appendChild(el);
    });
  };
  document.getElementById('task-refresh').onclick = async () => {
    if (!API || typeof API.taskManagerList !== 'function') return;
    try { rows = asArray(await API.taskManagerList()); } catch { }
    render();
  };
  render();
}

function setupShortcuts() {
  API.onShortcut?.(runHostShortcut);
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    const combo = resolveAppCombo(event);
    if (combo) {
      event.preventDefault();
      if (!event.repeat || /zoom|tab$/.test(combo)) runHostShortcut(combo);
      return;
    }
    if (event.key === 'Escape') {
      menuPopup.classList.remove('open');
      tabContext.classList.remove('open');
      historyPopup.classList.remove('open');
      paletteOverlay.classList.remove('open');
      qrOverlay.classList.remove('open');
      miniTranslate.classList.remove('open');
      if (findbar.classList.contains('open')) closeFindBar();
      else hideModal();
    }
  });
}

UmoPasswords.installPicker(API, currentTab);
init().catch((e) => console.error('[umo] init failed:', e));

// Автоперевод: плашка при загрузке страницы
// checkPageLanguage();

// Плашка автоперевода: кнопки (плашка создаётся в init() асинхронно,
// поэтому вешаем обработчики делегированием — без null-краша,
// который обрывал весь код ниже этой строки)
document.addEventListener('click', (e) => {
  const yes = e.target && e.target.closest ? e.target.closest('#tl-yes') : null;
  const no = e.target && e.target.closest ? e.target.closest('#tl-no') : null;
  if (!yes && !no) return;
  const t = currentTab();
  if (!t) return;
  if (yes) {
    const to = SETTINGS.translate_lang || 'ru';
    const target = buildTranslateUrl(t.url, to);
    if (target) t.webview.loadURL(target);
  } else {
    // Возвращаем оригинал: убираем translate.goog из URL
    try { t.webview.loadURL(t.url.replace(/\/translate\.goog\?.*$/, '/')); } catch { }
    const tb = document.getElementById('translate-banner');
    if (tb) tb.classList.remove('visible');
  }
});

// VK Audio Fix Start
  let lastAudioContext = null;
function resetAudioContext() {
  try { if (lastAudioContext) lastAudioContext.resume(); } catch { }
  // Сбрасываем состояние воспроизведения
  document.querySelectorAll('audio, video, .vk_audio_wrap').forEach(el => {
    try { el.pause(); el.currentTime = 0; } catch { }
  });
}
// VK Audio Fix End
// UA Switching Start
// Переключение UA перенесено в main.js (app.on('web-contents-created') →
// did-start-navigation): Chrome по умолчанию, YaBrowser только для входа
// в Google. UA выставляется ДО ухода запроса, без перезагрузки вкладки —
// перезагрузки при смене UA ломали страницы и зацикливали проверку
// Cloudflare («подтвердите, что вы человек»).
// Функции-заглушки оставлены для совместимости мест вызова.
function setUAMode() {}
function applyCurrentUA() {}
function switchUAMode() {}
function checkAndSwitchUAForGoogle() {}
function onTabChanged() {}
// UA Switching End
