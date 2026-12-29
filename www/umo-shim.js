// ============================================================
//  Umo Browser — iOS shim
//  Совместимость renderer с Capacitor и нативными WKWebView-вкладками.
//  Контент страниц живёт в НАТИВНЫХ WebView под UI-хостом
//  (см. UmoRoot/UmoTabManager); этот файл — только мост.
//  Подключается в index.html ПЕРЕД app.js.
// ============================================================
(function () {
  'use strict';

  // В Electron API уже приходит из preload.js. Шиму тут делать нечего:
  // window.umoAPI — read-only (contextBridge), и запись в него роняла скрипт.
  if (window.umoAPI) return;

  // ----------------------------------------------------------
  //  0. Нативный мост
  // ----------------------------------------------------------
  function NATIVE() {
    try {
      return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.UmoBrowserPlugin;
    } catch (e) { return null; }
  }
  function callNative(method, args) {
    const p = NATIVE();
    if (!p || typeof p[method] !== 'function') return Promise.resolve(null);
    try { return Promise.resolve(p[method](args || {})); }
    catch (e) { return Promise.resolve(null); }
  }

  // ----------------------------------------------------------
  //  1. Локальное хранилище (замена json-файлов Electron)
  // ----------------------------------------------------------
  const LS = (() => {
    try { return window.localStorage; } catch (e) { return null; }
  })();
  const KEY = (k) => 'umo:' + k;
  function lsGet(k, def) {
    try {
      const v = LS && LS.getItem(KEY(k));
      return v == null ? def : JSON.parse(v);
    } catch (e) { return def; }
  }
  function lsSet(k, v) {
    try { LS && LS.setItem(KEY(k), JSON.stringify(v == null ? null : v)); } catch (e) { }
  }

  // ----------------------------------------------------------
  //  2. Данные профилей / настроек
  // ----------------------------------------------------------
  const DEFAULT_SETTINGS = {
    theme: 'glass', liquid_glass: true, blur_wallpaper: true,
    search_engine: 'Google', tab_position: 'top', startup_mode: 'session',
    spell_lang: 'ru',
    speed_dial: [
      { emoji: '', name: 'Google', url: 'https://www.google.com' },
      { emoji: '', name: 'YouTube', url: 'https://www.youtube.com' },
      { emoji: '', name: 'Twitch', url: 'https://www.twitch.tv' },
      { emoji: '', name: 'GitHub', url: 'https://github.com' },
    ],
  };

  function loader(key, def) {
    return () => Promise.resolve(lsGet(key, def));
  }
  function saver(key) {
    return (d) => { lsSet(key, d); return Promise.resolve(); };
  }

  const chromeVersion = '156.0.8078.75';
  // Keep WKWebView's native iPhone user agent. Overriding it with a desktop
  // Chromium string breaks responsive layouts and several iOS media sites.
  const defaultUA = '';

  const IS_PRIVATE = new URLSearchParams(location.search).get('private') === '1';

  // ----------------------------------------------------------
  //  3. События загрузок (нативные → onDownload*)
  // ----------------------------------------------------------
  const dlStartedCbs = [], dlProgressCbs = [], dlDoneCbs = [];
  const loginPickerCbs = [];
  const passwordVaultCbs = [];
  window.__umoDownloadEvent = function (kind, d) {
    try {
      const list = kind === 'download-started' ? dlStartedCbs
        : kind === 'download-progress' ? dlProgressCbs : dlDoneCbs;
      for (const cb of list) { try { cb(d); } catch (e) { } }
    } catch (e) { }
  };

  // Касание ушло в контент вкладки: хост-UI снимает фокус, закрывает меню
  window.__umoContentTouch = function () {
    for (const el of REGISTRY.values()) {
      try { el.dispatchEvent(new Event('focus')); } catch (e) { }
    }
  };

  // ----------------------------------------------------------
  //  4. umoAPI — полная замена preload.js
  // ----------------------------------------------------------
  const umoAPI = {
    // Инфраструктура
    defaultUA,
    chromeVersion,
    isAndroid: false,
    isIOS: true,

    // Данные
    loadBookmarks: loader('bookmarks', []),
    saveBookmarks: saver('bookmarks'),
    loadHistory: loader('history', []),
    saveHistory: saver('history'),
    loadDownloads: loader('downloads', []),
    saveDownloads: saver('downloads'),
    loadSettings: () => {
      const s = lsGet('settings', {});
      for (const k in DEFAULT_SETTINGS) if (s[k] === undefined) s[k] = DEFAULT_SETTINGS[k];
      return Promise.resolve(s);
    },
    saveSettings: (d) => { lsSet('settings', d); return Promise.resolve({ ok: true }); },
    loadSession: loader('session', null),
    saveSession: saver('session'),
    loadAutofill: loader('autofill', []),
    saveAutofill: saver('autofill'),
    loadNotes: loader('notes', []),
    saveNotes: saver('notes'),
    loadTasks: loader('tasks', []),
    saveTasks: saver('tasks'),
    loadSavedSessions: loader('saved-sessions', []),
    saveSavedSessions: saver('saved-sessions'),
    loadReadLater: loader('read-later', []),
    saveReadLater: saver('read-later'),
    loadTabNotes: loader('tab-notes', {}),
    saveTabNotes: saver('tab-notes'),
    loadClosedTabs: loader('closed-tabs', []),
    saveClosedTabs: saver('closed-tabs'),
    loadFormHistory: loader('form-history', {}),
    saveFormHistory: saver('form-history'),
    addFormHistory: (p) => {
      const all = lsGet('form-history', {});
      if (p && p.name) {
        all[p.name] = all[p.name] || [];
        if (!all[p.name].includes(p.value)) all[p.name].push(p.value);
        lsSet('form-history', all);
      }
      return Promise.resolve({ ok: true });
    },
    loadPasswords: () => callNative('securePasswordsGet', {}).then(async (r) => {
      if (r && Array.isArray(r.passwords) && r.passwords.length) return r.passwords;
      const legacy = lsGet('passwords', []);
      if (legacy.length) {
        const saved = await callNative('securePasswordsSet', { passwords: legacy });
        if (saved && saved.ok) { try { LS && LS.removeItem(KEY('passwords')); } catch (e) { } }
        return legacy;
      }
        return r && Array.isArray(r.passwords) ? r.passwords : [];
    }),
    savePasswords: (passwords) => callNative('securePasswordsSet', { passwords }).then((r) => {
      if (!r || !r.ok) return { ok: false, error: 'Не удалось сохранить пароли в Keychain' };
      try { LS && LS.removeItem(KEY('passwords')); } catch (e) { }
      return { ok: true };
    }),
    passwordSecret: (details) => callNative('passwordSecret', details || {}).then((r) => r && r.ok ? r.password : null),
    changePassword: (details) => callNative('changePassword', details || {}).then((r) => !!(r && r.ok)),
    removePasswordSelection: (items) => callNative('removePasswordSelection', { items: items || [] }).then((r) => !!(r && r.ok)),
    fillSavedPassword: (details) => callNative('fillSavedPassword', details || {}).then((r) => r || { ok: false }),
    onLoginPicker: (cb) => { if (typeof cb === 'function') loginPickerCbs.push(cb); },
    selectLogin: (id, index) => {
      if (index === -2) {
        try { if (typeof showPasswordManager === 'function') showPasswordManager(); } catch (e) { }
        return Promise.resolve({ ok: true });
      }
      return callNative('passwordPickerSelect', { id, index });
    },
    passwordVaultStatus: () => Promise.resolve({ ok: true, available: true, locked: false }),
    passwordVaultAction: () => Promise.resolve({ ok: false }),
    onPasswordVaultChanged: (cb) => { if (typeof cb === 'function') passwordVaultCbs.push(cb); },
    exportPasswords: () => Promise.resolve({ ok: false, error: 'На Android используйте Импорт' }),
    importPasswords: () => callNative('pickImportPasswords').then((r) => r || { ok: false }),
    maybeSavePassword: (p) => Promise.resolve({ ok: true, saved: false }),

    // Окно
    minimize: () => { callNative('minimizeApp'); },
    maximize: () => { },
    close: () => { callNative('closeApp'); },
    gracefulClose: () => {},
    toggleFullscreen: () => { callNative('toggleImmersive'); },
    openPrivateWindow: () => Promise.resolve({ ok: false }),
    openNewWindow: () => Promise.resolve(false),
    tabDetach: () => Promise.resolve(false),

    // Подписки на события окна
    onMaximized: () => { },
    onFullscreen: () => { },
    onWindowOpening: () => { },
    onWindowAnimating: () => { },
    onToast: () => { },
    onShortcut: () => { },
    onDownloadStarted: (cb) => { dlStartedCbs.push(cb); },
    onDownloadProgress: (cb) => { dlProgressCbs.push(cb); },
    onDownloadDone: (cb) => { dlDoneCbs.push(cb); },
    onOpenInNewTab: (cb) => { window.__umoOnOpenInNewTab = cb; },
    onMiniTranslate: (cb) => { window.__umoOnMiniTranslate = cb; },
    onPermissionAsk: (cb) => { window.__umoOnPermissionAsk = cb; },

    // Горячие клавиши / DevTools / печать — настольные функции
    devtoolsToggle: () => Promise.resolve({ ok: false }),
    printPage: () => callNative('printTab').then((r) => r || { ok: false }),
    printPreview: () => Promise.resolve({ ok: false }),
    savePdf: () => Promise.resolve({ ok: false }),
    spellApply: () => Promise.resolve({ ok: true }),
    updateCheck: () => Promise.resolve({ ok: false, current: '2.3.0', remoteVersion: '' }),
    screenshotRegionBegin: () => Promise.resolve({ ok: false }),
    screenshotRegionSave: () => Promise.resolve({ ok: false }),

    // Поиск / перевод (нативные HTTP-клиенты)
    suggest: (engine, query) => callNative('suggest', { engine, query }).then((r) => {
      const l = r && r.list;
      if (Array.isArray(l)) return l;
      if (l && typeof l.length === 'number') { const out = []; for (let i = 0; i < l.length; i++) out.push(l[i]); return out; }
      return [];
    }),
    translateText: (text, toLang) => callNative('translateText', { text, toLang }).then((r) => (r && r.text) || ''),
    openInBackgroundTab: (url) => {
      try {
        if (window.__umoOnOpenInNewTab) window.__umoOnOpenInNewTab({ url, background: true });
      } catch (e) { }
    },

    // НВП и обои
    // Внутренние страницы отдаются нативным перехватом https://umo.local/
    // (схема umo:// в WebView не грузится как документ).
    getNewTabUrl: () => Promise.resolve('https://umo.local/newtab.html'),
    downloadsDir: () => Promise.resolve('/sdcard/Download'),
    downloadDirPick: () => Promise.resolve({ ok:false, reason:'unsupported' }),
    fontPick: () => Promise.resolve(null),
    fontsList: () => Promise.resolve([]),
    fontRemove: () => Promise.resolve({ ok: true }),
    pickWallpaper: () => Promise.resolve(null),
    resetWallpaper: () => Promise.resolve({ ok: true }),
    wallpaperDefaults: () => Promise.resolve([
      { id: 'mesh', name: 'Фиолетовая дымка', file: 'wall-mesh.svg', url: 'https://umo.local/wallpapers/wall-mesh.svg' },
      { id: 'aurora', name: 'Северное сияние', file: 'wall-aurora.svg', url: 'https://umo.local/wallpapers/wall-aurora.svg' },
      { id: 'mountains', name: 'Горы на закате', file: 'wall-mountains.svg', url: 'https://umo.local/wallpapers/wall-mountains.svg' },
      { id: 'ocean', name: 'Океан', file: 'wall-ocean.svg', url: 'https://umo.local/wallpapers/wall-ocean.svg' },
      { id: 'space', name: 'Космос', file: 'wall-space.svg', url: 'https://umo.local/wallpapers/wall-space.svg' },
      { id: 'sunset', name: 'Закат', file: 'wall-sunset.svg', url: 'https://umo.local/wallpapers/wall-sunset.svg' },
      { id: 'forest', name: 'Ночной лес', file: 'wall-forest.svg', url: 'https://umo.local/wallpapers/wall-forest.svg' },
      { id: 'city', name: 'Город ночью', file: 'wall-city.svg', url: 'https://umo.local/wallpapers/wall-city.svg' },
    ]),

    // VPN — VpnService в следующей итерации
    bypassVpnImport: () => Promise.resolve({ ok: false }),
    bypassVpnToggle: () => Promise.resolve({ ok: false, error: 'Скоро на Android' }),
    bypassVpnSelect: () => Promise.resolve({ ok: false }),
    bypassVpnStatus: () => Promise.resolve({ servers: [], active: null, connected: false }),

    // Буфер / файлы
    readClipboard: async () => {
      try { return await navigator.clipboard.readText(); } catch (e) { return ''; }
    },
    fileExists: (p) => callNative('fileExists', { path: p }).then((r) => r && r.exists),
    dirExists: (p) => callNative('dirExists', { path: p }).then((r) => r && r.exists),
    showItemInFolder: () => Promise.resolve({ ok: false }),
    openPath: () => Promise.resolve({ ok: false }),
    openExternal: (url) => { callNative('openExternal', { url }); },
    capturePage: (opts) => callNative('tabCapture', { id: opts && opts.id }).then((r) => (r && r.dataUrl) || ''),

    // Экспорт/импорт (позже — через SAF)
    bookmarksExport: () => Promise.resolve({ ok: false }),
    bookmarksImport: () => Promise.resolve({ ok: false }),
    historyExportCsv: () => Promise.resolve({ ok: false }),
    historyImportCsv: () => Promise.resolve({ ok: false }),
    importBrowserHistory: () => Promise.resolve({ ok: false }),
    importBrowserDetect: () => Promise.resolve({ browsers: [] }),
    importBrowserRun: () => Promise.resolve({ ok: false }),
    historyCleanup: () => Promise.resolve({ removed: 0 }),
    backupExport: () => Promise.resolve({ ok: false }),
    backupImport: () => Promise.resolve({ ok: false }),
    extensionsLoad: () => Promise.resolve([]),
    extensionsSave: () => Promise.resolve({ ok: true }),
    extensionsAdd: () => Promise.resolve({ ok: false }),
    extensionsRemove: () => Promise.resolve({ ok: true }),
    extensionsToggle: () => Promise.resolve({ ok: true }),
    extensionsInstallStore: () => Promise.resolve({ ok: false }),
    extensionsOpenPopup: (id, anchorRect) => Promise.resolve({ ok: false }),
    extensionsSetToolbarPinned: () => Promise.resolve({ ok: false }),
    // Electron-only: разрешения, обновление, диагностика, настройки и events
    // расширений доступны только в desktop-сборке. На Android/web возвращаем
    // безопасные false/пустые значения, чтобы UI не падал.
    extensionsPermissions: () => Promise.resolve({ ok: false, permissions: [] }),
    extensionsUpdate: () => Promise.resolve({ ok: false }),
    extensionsDiagnostics: () => Promise.resolve({ ok: false, diagnostics: [] }),
    extensionsOpenOptions: () => Promise.resolve({ ok: false }),
    onExtensionsChanged: () => { },
    qrSave: () => Promise.resolve({ ok: false }),

    // Разрешения и данные сайтов, пароли, перевод, задачи, восстановление:
    // desktop-only API — безопасные пустые/false-заглушки, чтобы UI не падал.
    sitePermissionsList: () => Promise.resolve([]),
    sitePermissionsSet: (origin, permission, value) => Promise.resolve({ ok: false }),
    siteDataList: () => Promise.resolve([]),
    siteDataRemove: (origin) => Promise.resolve({ ok: false }),
    siteDataClearAll: () => Promise.resolve({ ok: false }),
    passwordGenerate: (opts) => Promise.resolve(''),
    translateBatch: (texts, toLang) => Promise.resolve([]),
    openLocalFile: (filePath) => Promise.resolve({ ok: false }),
    getPathForFile: (file) => '',
    taskManagerList: () => Promise.resolve([]),
    crashRestoreState: () => Promise.resolve(null),
    crashRestoreDismiss: () => Promise.resolve({ ok: false }),

    // Cookies / кэш (нативно: CookieManager + clearCache)
    cookiesList: () => Promise.resolve([]),
    cookiesRemoveDomain: () => Promise.resolve({ ok: true }),
    cookiesClearAll: () => callNative('clearCacheCookies', {}).then(() => ({ ok: true })),
    clearCacheCookies: (opts) => callNative('clearCacheCookies', opts || {}).then(() => ({ ok: true })),

    // PWA / уведомления / загрузки
    pwaOpen: () => Promise.resolve({ ok: false }),
    pwaCreateShortcut: () => Promise.resolve({ ok: false }),
    showNotification: (opts) => { callNative('notify', opts || {}); },
    dlPause: (id) => callNative('dlPause', { id }).then((r) => ({ ok: !!(r && r.ok) })),
    dlResume: (id) => callNative('dlResume', { id }).then((r) => ({ ok: !!(r && r.ok) })),
    dlCancel: (id) => callNative('dlCancel', { id }).then((r) => ({ ok: !!(r && r.ok) })),

    // Разрешения
    answerPermission: (requestId, allowed) => { callNative('answerPermission', { requestId, allowed }); },
    uaSetHost: () => Promise.resolve({ ok: true }),
    uaListHosts: () => Promise.resolve({}),
    uaGetHost: () => Promise.resolve(null),

    faviconSave: (url, dataUrl) => { const m = lsGet('favicons', {}); m[url] = dataUrl; lsSet('favicons', m); return Promise.resolve({ ok: true }); },
    faviconGet: (url) => Promise.resolve(lsGet('favicons', {})[url] || null),
  };

  // Proxy-страховка: любое отсутствующее API-свойство не роняет app.js
  window.umoAPI = new Proxy(umoAPI, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'string' && /^(on[A-Z]|_)/.test(prop)) return () => { };
      return (...args) => Promise.resolve(null);
    },
  });
  console.log('[umo-shim] umoAPI ready');

  // ----------------------------------------------------------
  //  5. <webview> — фейковый элемент, реальная вкладка нативная
  // ----------------------------------------------------------
  const REGISTRY = new Map();
  let NEXT_ID = 1;

  window.__umoLoginPicker = function (message) {
    umoAPI.loadSettings().then((settings) => {
      if (settings && settings.pw_suggestions === false) {
        if (message && message.action === 'show') callNative('passwordPickerSelect', { id: message.id, index: -1 });
        return;
      }
      for (const cb of loginPickerCbs) { try { cb(message); } catch (e) { } }
    }).catch(() => { });
  };
  window.__umoPasswordVaultChanged = function () {
    for (const cb of passwordVaultCbs) { try { cb(); } catch (e) { } }
  };
  window.__umoPasswordSaveCandidate = async function (candidate) {
    try {
      const settings = await umoAPI.loadSettings();
      if (settings && settings.pw_ask_save === false) return;
      document.querySelectorAll('.umo-password-save-popup').forEach((el) => el.remove());
      const card = document.createElement('section');
      card.className = 'umo-password-save-popup';
      card.setAttribute('role', 'dialog');
      const heading = document.createElement('strong');
      heading.textContent = 'Сохранить пароль?';
      const detail = document.createElement('span');
      detail.textContent = (candidate.site || '') + (candidate.username ? ' · ' + candidate.username : '');
      const later = document.createElement('button');
      later.type = 'button'; later.textContent = 'Не сейчас';
      const save = document.createElement('button');
      save.type = 'button'; save.className = 'primary'; save.textContent = 'Сохранить';
      later.onclick = () => card.remove();
      save.onclick = async () => {
        save.disabled = true;
        const result = await callNative('passwordsSaveCandidate', candidate);
        card.remove();
        try {
          if (result && result.ok && typeof showToast === 'function') showToast({ kind: 'success', title: 'Пароль сохранён в Keychain' });
          else if (typeof showToast === 'function') showToast({ kind: 'error', title: 'Не удалось сохранить пароль' });
        } catch (e) { }
      };
      const actions = document.createElement('div');
      actions.append(later, save);
      card.append(heading, detail, actions);
      document.body.appendChild(card);
    } catch (e) { }
  };

  window.__umoTabEvent = function (id, name, payload) {
    const el = REGISTRY.get(id);
    if (!el) return;
    // Скролл активной вкладки: прячем/показываем панели (Яндекс-стиль)
    if (name === 'umo-scroll') {
      if (el.classList.contains('active') && window.__umoTabScroll && payload) {
        try { window.__umoTabScroll(payload.dy || 0); } catch (e) { }
      }
      return;
    }
    if (name === 'umo-resize') return;
    const ev = new Event(name);
    if (payload && typeof payload === 'object') {
      for (const k in payload) { try { ev[k] = payload[k]; } catch (e) { } }
    }
    try { el.dispatchEvent(ev); } catch (e) { }
  };
  window.__umoTabState = function (id, st) {
    const el = REGISTRY.get(id);
    if (!el) return;
    if (typeof st.canGoBack === 'boolean') el._canBack = st.canGoBack;
    if (typeof st.canGoForward === 'boolean') el._canFwd = st.canGoForward;
    if (typeof st.url === 'string') el._url = st.url;
  };

  class UmoWebview extends HTMLElement {
    static get observedAttributes() { return ['src', 'useragent']; }
    constructor() {
      super();
      this._id = 0;
      this._attached = false;
      this._url = '';
      this._canBack = false;
      this._canFwd = false;
      this._zoom = 1;
      this._loading = false;
      this._rectTimer = null;
      this._lastRect = '';
    }

    // app.js переключает вкладку через classList.toggle('active', ...) —
    // нативный слой должен знать, какую WebView показать поверх остальных.
    _syncActive() {
      if (this.classList.contains('active')) {
        if (window.__umoActiveWebview === this) return;
        window.__umoActiveWebview = this;
        callNative('tabActivate', { id: this._id });
      } else if (window.__umoActiveWebview === this) {
        window.__umoActiveWebview = null;
      }
    }
    connectedCallback() {
      if (this._attached) return;
      this._attached = true;
      this._id = NEXT_ID++;
      REGISTRY.set(this._id, this);
      callNative('tabCreate', { id: this._id });
      this._watchRect();
      // Следим за class="active" — app.js управляет видимостью вкладок классом
      try {
        this._classObs = new MutationObserver(() => this._syncActive());
        this._classObs.observe(this, { attributes: true, attributeFilter: ['class'] });
      } catch (e) { }
      this._syncActive();
    }
    disconnectedCallback() {
      if (this._id) {
        REGISTRY.delete(this._id);
        callNative('tabDestroy', { id: this._id });
        if (this._rectTimer) clearInterval(this._rectTimer);
        try { this._classObs && this._classObs.disconnect(); } catch (e) { }
      }
    }
    attributeChangedCallback(name, oldV, newV) {
      if (oldV === newV) return;
      if (name === 'src' && this._attached && newV) this.loadURL(newV);
      if (name === 'useragent' && this._attached && newV) {
        callNative('tabSetUA', { id: this._id, ua: newV });
      }
    }
    _watchRect() {
      const send = () => {
        try {
          const r = this.getBoundingClientRect();
          if (r.width < 1 || r.height < 1) {
            if (this._lastRect !== 'hidden') { this._lastRect = 'hidden'; callNative('tabBounds', { id: this._id, hidden: true }); }
            return;
          }
          const dpr = window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform() === 'ios'
            ? 1 : (window.devicePixelRatio || 1);
          const hostRects = [];
          if (window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform() === 'ios') {
            try {
              const selector = '[class*="overlay"], [class$="-popup"], .findbar, .menu-popup, .tab-context, .history-popup, .umo-login-picker, .umo-login-key';
              document.querySelectorAll(selector).forEach((el) => {
                const cs = getComputedStyle(el);
                const b = el.getBoundingClientRect();
                if (cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || 1) > 0 && b.width > 0 && b.height > 0) {
                  hostRects.push({ x: b.left, y: b.top, w: b.width, h: b.height });
                }
              });
            } catch (e) { }
          }
          const key = [r.x, r.y, r.width, r.height, dpr, hostRects.length, hostRects.map((x) => [x.x,x.y,x.w,x.h].join(',')).join(';')].join('|');
          if (key !== this._lastRect) {
            this._lastRect = key;
            callNative('tabBounds', {
              id: this._id, hidden: false,
              x: Math.round(r.x * dpr), y: Math.round(r.y * dpr),
              w: Math.round(r.width * dpr), h: Math.round(r.height * dpr),
              hostRects,
            });
          }
        } catch (e) { }
      };
      this._rectTimer = setInterval(send, 120);
      setTimeout(send, 60);
      if (window.ResizeObserver) {
        try { new ResizeObserver(send).observe(this); } catch (e) { }
      }
      window.addEventListener('resize', send, true);
      window.addEventListener('scroll', send, true);
    }

    // --- Навигация ---
    loadURL(url) {
      this._url = String(url || '');
      callNative('tabNavigate', { id: this._id, url: this._url });
    }
    getURL() { return this._url; }
    goBack() { callNative('tabGoBack', { id: this._id }); }
    goForward() { callNative('tabGoForward', { id: this._id }); }
    reload() { callNative('tabReload', { id: this._id }); }
    reloadIgnoringCache() { callNative('tabReload', { id: this._id, ignoreCache: 1 }); }
    stop() { callNative('tabStop', { id: this._id }); }
    canGoBack() { return this._canBack; }
    canGoForward() { return this._canFwd; }

    // --- Выполнение JS в странице (нативно, без CORS-ограничений) ---
    executeJavaScript(js) {
      return callNative('tabExecuteJS', { id: this._id, js: String(js == null ? '' : js) })
        .then((r) => {
          if (!r) return null;
          let v = r.result;
          if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { } }
          return v;
        }).catch(() => null);
    }

    // --- Поиск по странице ---
    findInPage(q, opts) { callNative('tabFind', { id: this._id, q: String(q || ''), forward: !!(opts && opts.forward) }); }
    stopFindInPage(action) { callNative('tabStopFind', { id: this._id, action: (action && action.action) || 'clearSelection' }); }

    // --- Зум / звук / прочее ---
    setZoomFactor(f) { this._zoom = f; callNative('tabTextZoom', { id: this._id, factor: f }); }
    getZoomFactor() { return this._zoom; }
    setAudioMuted(m) { callNative('tabMute', { id: this._id, muted: !!m }); }
    getWebContentsId() { return this._id; }
    getHistory() { return []; }
    getActiveIndex() { return 0; }
    capturePage() { return callNative('tabCapture', { id: this._id }).then((r) => (r && r.dataUrl) || '').catch(() => ''); }
    isDevToolsOpened() { return false; }
    openDevTools() { }
    closeDevTools() { }
    sendInputEvent() { }
    setWindowOpenHandler() { }
    insertCSS() { return Promise.resolve(); }
    getUserAgent() { return defaultUA; }
    setUserAgent() { }
    getZoomLimits() { return []; }
    clearHistory() { callNative('tabClearHistory', { id: this._id }); }
    isLoading() { return !!this._loading; }
  }
  // Имя кастомного элемента обязано содержать дефис, поэтому регистрируем
  // umo-webview, а app.js продолжает вызывать createElement('webview') —
  // подменяем только этот вызов и подменяем tagName на «webview».
  if (!window.customElements.get('umo-webview')) {
    window.customElements.define('umo-webview', UmoWebview);
  }
  const _createElement = Document.prototype.createElement;
  Document.prototype.createElement = function (tag, opts) {
    if (String(tag).toLowerCase() === 'webview') {
      return _createElement.call(this, 'umo-webview', opts);
    }
    return _createElement.call(this, tag, opts);
  };

  // ----------------------------------------------------------
  //  6. Mobile CSS: касания проходят сквозь пустые зоны оболочки
  //  в нативные вкладки. html/body pointer-events:none — весь
  //  интерактив включается точечно, контейнер контента — none.
  // ----------------------------------------------------------
  function injectMobileHostCss() {
    const st = document.createElement('style');
    st.id = 'umo-mobile-host-css';
    st.textContent = [
      // ВАЖНО: фон хоста обязан быть прозрачным — иначе он закрывает
      // нативные вкладки (WebView поверх WebView не просвечивает).
      // style.css задаёт body.liquid-glass-enabled с !important — перебиваем.
      'html, body, body.liquid-glass-enabled, body.theme-dark, body.theme-light, body.theme-glass, body.liquid-glass-enabled.theme-tma, body.liquid-glass-enabled.theme-neon, body.liquid-glass-enabled.theme-carbon { background: transparent !important; background-image: none !important; }',
      'html, body { pointer-events: none !important; overscroll-behavior: none; }',
      'body * { pointer-events: auto; }',
      '.liquid-glass-bg { pointer-events: none !important; display: none !important; }',
      '#container, #container webview, #container umo-webview, .webview-container { pointer-events: none !important; background: transparent !important; }',
      'umo-webview { position: absolute; inset: 0; width: 100%; height: 100%; display: none; border: none; }',
      'umo-webview.active { display: block; }',
      '.toast-center { pointer-events: none !important; }',
      '.toast-center .toast-item { pointer-events: auto; }',
      '#btn-min, #btn-max, #btn-close, .titlebar-drag { display: none !important; }',
      '* { -webkit-tap-highlight-color: transparent; }',
      '.titlebar, .toolbar, .tabbar, .bookmarks-bar { user-select: none; -webkit-user-select: none; }',
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
    document.body.classList.add('umo-mobile');
  }

  function boot() {
    injectMobileHostCss();
    patchInternalUrl();
  }

  // Патчим isInternalUrl сразу и повторно на DOMContentLoaded: app.js
  // объявляет её в глобальной области, порядок загрузки может меняться.
  try { patchInternalUrl(); } catch (e) { }
  setTimeout(() => { try { patchInternalUrl(); } catch (e) { } }, 0);
  document.addEventListener('DOMContentLoaded', () => { try { patchInternalUrl(); } catch (e) { } });

  // НВП живёт на https://umo.local/ (нативный перехват). app.js считает
  // внутренними только file:// и umo:// — расширяем проверку, иначе он
  // не инициализирует обои/плитки и рисует «земной» favicon.
  function patchInternalUrl() {
    try {
      const orig = window.isInternalUrl;
      if (typeof orig !== 'function' || orig.__umoPatched) return;
      const patched = function (url) {
        if (typeof url === 'string' && /^https?:\/\/umo\.local(\/|$)/i.test(url)) return true;
        return orig(url);
      };
      patched.__umoPatched = true;
      window.isInternalUrl = patched;
    } catch (e) { }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
