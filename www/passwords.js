'use strict';

const UmoPasswords = (() => {
  const paths = {
    key: '<circle cx="8" cy="8" r="5"/><path d="M8 13v8h4v-3h2v-3l-3-3M7 7h2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21c0-7.5 15-7.5 15 0"/>',
    copy: '<rect x="9" y="3" width="12" height="12" rx="3"/><path d="M15 17v1a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3h1"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    card: '<rect x="2" y="5" width="20" height="15" rx="3"/><path d="M3 10h18M6 15h4"/>',
    tag: '<path d="M3 4h10l8 8-9 9-9-9z"/><circle cx="8" cy="9" r="1"/>',
    settings: '<path d="M3 6h6m4 0h8M3 12h11m4 0h3M3 18h3m4 0h11"/><circle cx="11" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
    more: '<path stroke-width="3" d="M12 5h.01M12 12h.01M12 19h.01"/>',
    remove: '<path d="M4 6h16M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7"/>',
  };
  const icon = name => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
  let active;
  function dismiss(index = -1) {
    if (!active) return;
    const { api, id, key, menu, view } = active;
    active = null;
    key.remove();
    menu.remove();
    // A native click can move keyboard focus out of the webview even when
    // mousedown is cancelled. Restore it before asking the guest to fill.
    if (index >= 0 && view.isConnected && view.classList.contains('active')) view.focus();
    api.selectLogin(id, index);
  }

  function installPicker(api, current) {
    if (!api.onLoginPicker) return;
    window.addEventListener('resize', () => dismiss());
    window.addEventListener('blur', () => dismiss());
    document.addEventListener('pointerdown', event => {
      if (active && !active.menu.contains(event.target) && !active.key.contains(event.target)) dismiss();
    }, true);
    api.onLoginPicker(message => {
      const { id, action } = message;
      if (action !== 'show') {
        if (active?.id !== id) return;
        if (action === 'close') {
          active.key.remove();
          active.menu.remove();
          active = null;
        } else if (action === 'filter') active.filter(message.query);
        else if (action === 'key') active.navigate(message.key);
        return;
      }
      dismiss();
      const view = current()?.webview;
      try {
        if (!view?.classList.contains('active') || view.getWebContentsId() !== message.guestId ||
            new URL(view.getURL()).origin !== message.origin) return api.selectLogin(id, -1);
      } catch { return api.selectLogin(id, -1); }
      const bounds = view.getBoundingClientRect();
      const [x1, y1, x2, y2] = message.rect;
      const left = bounds.left + x1 * bounds.width, right = bounds.left + x2 * bounds.width;
      const top = bounds.top + y1 * bounds.height, bottom = bounds.top + y2 * bounds.height;
      const above = top - bounds.top - 8, below = bounds.bottom - bottom - 8;
      if (Math.max(above, below) < 70 || right - left < 45) return api.selectLogin(id, -1);
      const key = document.createElement('button');
      key.className = 'umo-login-key';
      key.type = 'button';
      key.title = 'Сохранённые пароли Umo';
      key.innerHTML = icon('key') + icon('down');
      key.style.left = (right - 43) + 'px';
      key.style.top = ((top + bottom) / 2) + 'px';
      const menu = document.createElement('div');
      menu.className = 'umo-login-picker';
      menu.setAttribute('aria-label', 'Сохранённые логины для ' + message.origin);
      menu.setAttribute('role', 'listbox');
      const width = Math.min(290, bounds.width - 16);
      menu.style.width = width + 'px';
      menu.style.left = Math.max(bounds.left + 8, Math.min((left + right - width) / 2, bounds.right - width - 8)) + 'px';
      const upward = below < Math.min(440, 60 + message.names.length * 36) && above > below;
      menu.style.maxHeight = Math.min(442, upward ? above : below) + 'px';
      if (upward) menu.style.bottom = (innerHeight - top + 2) + 'px';
      else menu.style.top = (bottom + 2) + 'px';
      menu.innerHTML = `<div class="umo-logins"></div><button type="button" class="umo-my-logins">${icon('key')}${message.locked ? 'Разблокировать пароли' : 'Мои пароли'}</button>`;
      const list = menu.firstElementChild, manager = menu.lastElementChild;
      if (!message.names.length && !message.locked) {
        const empty = document.createElement('div');
        empty.className = 'umo-logins-empty';
        empty.textContent = 'Для ' + new URL(message.origin).host + ' нет сохранённых логинов';
        list.append(empty);
      }
      manager.onclick = () => dismiss(-2);
      let selected = -1;
      const rows = message.names.map((name, index) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.setAttribute('role', 'option');
        row.innerHTML = icon('user') + '<bdi></bdi>';
        row.lastElementChild.textContent = name || '(Пароль без логина)';
        row.title = name;
        row.onclick = () => dismiss(index);
        list.append(row);
        return row;
      });
      const expand = show => {
        menu.hidden = !show;
        key.setAttribute('aria-expanded', String(show));
      };
      const filter = query => {
        selected = -1;
        const needle = query.trim().toLowerCase();
        rows.forEach((row, i) => {
          row.hidden = !message.names[i].toLowerCase().includes(needle);
          row.removeAttribute('aria-selected');
        });
        manager.removeAttribute('aria-selected');
        expand(!needle || rows.some(row => !row.hidden));
      };
      const navigate = code => {
        const options = [...rows.filter(row => !row.hidden), manager];
        if (code === 'Enter') { options[selected]?.click(); return; }
        expand(true);
        options[selected]?.removeAttribute('aria-selected');
        selected = code === 'ArrowDown' ? (selected + 1) % options.length :
          (selected <= 0 ? options.length - 1 : selected - 1);
        options[selected].setAttribute('aria-selected', 'true');
        options[selected].scrollIntoView({ block: 'nearest' });
      };
      // Keep native focus in the guest while the browser overlay is clicked.
      for (const element of [key, menu]) element.onmousedown = e => e.preventDefault();
      key.onclick = () => menu.hidden ? filter('') : expand(false);
      active = { api, id, key, menu, view, filter, navigate };
      document.body.append(key, menu);
      expand(!!rows.length || message.locked);
    });
  }

  function layout() {
    return `
      <nav class="pw-tabs" aria-label="Разделы браузера">
        <button data-go="profile" class="selected">Мой профиль</button>
        <button data-go="bookmarks">Закладки</button><button data-go="downloads">Загрузки</button>
        <button data-go="history">История</button><button data-go="extensions">Расширения</button>
        <button data-pw-section="pw-audit-section">Безопасность</button><button data-go="settings">Настройки</button>
      </nav>
      <div class="password-page-layout">
        <aside class="password-page-nav" aria-label="Личные данные">
          <button class="pw-profile" data-go="profile"><span class="pw-avatar"></span>
            <span><b id="pw-profile-name"></b><small>Профиль Umo</small></span></button>
          <button data-pw-section="pw-pay">${icon('card')}Кошелёк и карты</button>
          <button data-pw-section="pw-list-section" class="is-current">${icon('key')}Пароли ${icon('down')}</button>
          <div id="pw-tags"></div>
          <button data-go="personal">${icon('user')}Личные данные</button>
          <button data-pw-section="pw-settings">${icon('settings')}Настройки автозаполнения</button>
        </aside>
        <div class="password-page-content">
          <section id="pw-list-section" class="password-page-panel">
            <div class="pw-head">
              <h1>Пароли</h1>
              <button data-pw-section="pw-audit-section">Проверка паролей</button>
              <input type="search" id="pw-search" aria-label="Поиск паролей" placeholder="Поиск паролей" autocomplete="off">
              <button id="pw-add">Добавить</button>
              <details id="pw-more">
                <summary aria-label="Другие действия" title="Другие действия">${icon('more')}</summary>
                <div>
                  <button data-pw-section="pw-settings">Генератор и защита</button>
                  <button data-pw-section="pw-transfer">Импорт, экспорт и копии</button>
                </div>
              </details>
            </div>
            <div class="pw-selected" hidden><span></span><button>Удалить выбранные</button></div>
            <div class="pw-grid pw-cols">
              <input type="checkbox" id="pw-all" aria-label="Выбрать все видимые записи">
              <button data-sort="site">Сайт ${icon('down')}</button>
              <button data-sort="username">Логин ${icon('down')}</button>
              <button data-sort="note">Примечание ${icon('down')}</button>
            </div>
            <div id="pw-list"></div>
          </section>
          <section id="pw-settings" class="password-page-panel" hidden>
            <h2>Настройки автозаполнения</h2>
            <label><input type="checkbox" id="pw-ask">Предлагать сохранение паролей</label>
            <label><input type="checkbox" id="pw-suggestions">Показывать сохранённые логины в полях входа</label>
            <section id="pw-vault" aria-label="Защита паролей"></section>`;
  }

  function manager({ page, api, profile, actions, hostOfEntry, passwordIcon, isLive, isVisible,
                     getEntries, reloadEntries, fill, notify, eye, eyeOff }) {
    const find = selector => page.querySelector(selector);
    const all = selector => page.querySelectorAll(selector);
    const search = find('#pw-search');
    const list = find('#pw-list');
    const more = find('#pw-more');
    const master = find('#pw-all');
    const selection = find('.pw-selected');
    const chosen = new Set();
    const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
    let tag = null, sort = 'site', order = 1, visible = [], card;
    find('#pw-profile-name').textContent = profile;
    find('.pw-avatar').textContent = Array.from(profile)[0]?.toUpperCase() || 'U';
    for (const button of all('[data-go]')) button.onclick = actions[button.dataset.go];

    function section(id, group = null) {
      more.open = false;
      card?.close();
      for (const el of all('.password-page-content > [id]')) el.hidden = el.id !== id;
      for (const button of all('.password-page-nav [data-pw-section]')) {
        button.classList.toggle('is-current', button.dataset.pwSection === id && group === null);
      }
      tag = group;
      chosen.clear();
      page.querySelectorAll('#pw-settings input[type="password"], #pw-gen-out, #pm-number, #pm-expiry, #pw-secure-backup input')
        .forEach(input => { input.value = ''; });
      if (id === 'pw-list-section') { search.value = ''; refresh(); }
      else for (const button of all('#pw-tags button')) button.classList.remove('is-current');
      page.scrollTop = 0;
    }
    for (const button of all('[data-pw-section]')) button.onclick = () => section(button.dataset.pwSection);
    const hideMore = event => { if (!more.contains(event.target)) more.open = false; };
    page.addEventListener('pointerdown', hideMore);
    more.onkeydown = event => { if (event.key === 'Escape') more.open = false; };
    const tokens = entry => Array.isArray(entry.tags) ? entry.tags : [];
    function renderTags() {
      const holder = find('#pw-tags');
      const tags = [...new Set(getEntries().flatMap(tokens))].sort(collator.compare);
      if (tag && !tags.includes(tag)) tag = null;
      holder.replaceChildren();
      for (const label of ['', ...tags]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.innerHTML = icon('tag') + '<span></span>';
        button.lastChild.textContent = label || 'Без тегов';
        button.classList.toggle('is-current', tag === label);
        button.onclick = () => section('pw-list-section', label);
        holder.append(button);
      }
    }

    function updateSelection() {
      master.checked = !!visible.length && chosen.size === visible.length;
      master.indeterminate = chosen.size > 0 && !master.checked;
      master.disabled = !visible.length;
      selection.hidden = !chosen.size;
      selection.firstElementChild.textContent = 'Выбрано ' + chosen.size;
    }
    function refresh() {
      if (!isLive()) return;
      renderTags();
      const query = search.value.toLowerCase().trim();
      const value = item => sort === 'site' ? hostOfEntry(item.site) : item[sort] || '';
      visible = getEntries().filter(entry =>
        (tag === null || (tag ? tokens(entry).includes(tag) : !tokens(entry).length)) &&
        (!query || [entry.site, entry.username, entry.note, ...tokens(entry)].some(v => v?.toLowerCase().includes(query))))
        .sort((a,b) => order * collator.compare(value(a), value(b)));
      for (const button of all('[data-sort]')) {
        const state = button.dataset.sort !== sort ? 'none' : order > 0 ? 'ascending' : 'descending';
        button.setAttribute('aria-sort', state);
      }
      const keep = new Set(visible);
      for (const entry of chosen) if (!keep.has(entry)) chosen.delete(entry);
      updateSelection();
      const fragment = document.createDocumentFragment();
      if (!visible.length) {
        const empty = document.createElement('p');
        empty.className = 'pw-empty';
        empty.textContent = getEntries().length ? 'Ничего не найдено' : 'Сохранённых паролей пока нет';
        fragment.append(empty);
      }
      for (const [index, entry] of visible.entries()) {
        const row = document.createElement('div');
        row.className = 'pw-grid pw-entry';
        row.dataset.index = String(index);
        row.innerHTML = `<input type="checkbox"><button type="button" class="pw-record">
          <span class="password-site"><span class="password-site-icon">${icon('globe')}</span><bdi></bdi></span>
          <bdi class="password-account"></bdi><span class="pw-note"></span></button>`;
        const box = row.firstElementChild;
        box.checked = chosen.has(entry);
        const host = hostOfEntry(entry.site);
        box.setAttribute('aria-label', 'Выбрать ' + host + ' ' + entry.username);
        row.querySelector('.password-site bdi').textContent = host;
        row.querySelector('.password-account').textContent = entry.username || '(Без логина)';
        row.querySelector('.pw-note').textContent = entry.note || '';
        fragment.append(row);
      }
      list.replaceChildren(fragment);
      loadIcons();
    }
    // Only request favicons for entries near the viewport. No external icon service.
    let observer;
    function loadIcons() {
      observer?.disconnect();
      observer = new IntersectionObserver(items => {
        for (const item of items) {
          if (!item.isIntersecting || !item.target.isConnected) continue;
          observer.unobserve(item.target);
          const entry = visible[Number(item.target.dataset.index)];
          const slot = item.target.querySelector('.password-site-icon');
          if (!entry || !slot) continue;
          Promise.resolve(passwordIcon(entry.site)).then(src => {
            if (!src || !slot.isConnected) return;
            const image = new Image(16, 16);
            image.alt = '';
            image.onload = () => { if (slot.isConnected) slot.replaceChildren(image); };
            image.src = src;
          }).catch(() => {});
        }
      }, { root: page, rootMargin: '150px' });
      for (const row of list.querySelectorAll('.pw-entry')) observer.observe(row);
    }
    list.onclick = event => {
      const row = event.target.closest('.pw-entry');
      if (!row) return;
      const entry = visible[Number(row.dataset.index)];
      if (event.target.type === 'checkbox') {
        if (event.target.checked) chosen.add(entry);
        else chosen.delete(entry);
        updateSelection();
      } else if (entry) openCard(entry);
    };
    master.onchange = () => {
      chosen.clear();
      if (master.checked) for (const item of visible) chosen.add(item);
      for (const box of list.querySelectorAll('input')) box.checked = master.checked;
      updateSelection();
    };
    selection.lastElementChild.onclick = async () => {
      if (!chosen.size || !window.confirm('Удалить выбранные записи (' + chosen.size + ')?')) return;
      const keys = [...chosen].map(({ site, username }) => ({ site, username }));
      try {
        if (await api.removePasswordSelection(keys)) await reloadEntries();
      } catch { notify('Не удалось удалить записи'); }
    };
    for (const button of all('[data-sort]')) button.onclick = () => {
      order = sort === button.dataset.sort ? -order : 1;
      sort = button.dataset.sort;
      refresh();
    };
    search.oninput = () => { chosen.clear(); refresh(); };
    find('#pw-add').onclick = () => openCard();

    function openCard(entry, generated = '') {
      card?.close();
      const dialog = document.createElement('dialog');
      dialog.className = 'pw-card';
      dialog.setAttribute('aria-labelledby', 'pw-card-title');
      dialog.innerHTML = `<form autocomplete="off">
        <header><button type="button" class="pw-close" title="Закрыть" aria-label="Закрыть">${icon('close')}</button>
          <h2 id="pw-card-title"></h2><bdi></bdi></header>
        <div class="pw-card-body">
          <label for="pw-site">URL сайта</label>
          <div class="pw-field"><input id="pw-site" required maxlength="2048" placeholder="https://example.com" spellcheck="false">
            <button type="button" title="Открыть сайт" data-open>${icon('external')}</button></div>
          <label for="pw-user">Логин</label>
          <div class="pw-field"><input id="pw-user" maxlength="1024" placeholder="Без логина" spellcheck="false">
            <button type="button" title="Копировать логин" data-login>${icon('copy')}</button></div>
          <label for="pw-pass">Пароль</label>
          <div class="pw-field"><input id="pw-pass" type="password" maxlength="4096" autocomplete="new-password"
            placeholder="${entry ? '••••••••••••••••' : 'Введите пароль'}" ${entry ? '' : 'required'}>
            <button type="button" title="Показать пароль" data-eye>${eye}</button>
            <button type="button" title="Копировать сохранённый пароль" data-copy ${entry ? '' : 'hidden'}>${icon('copy')}</button></div>
          <label for="pw-note">Примечание</label>
          <textarea id="pw-note" rows="5" maxlength="4096" spellcheck="false"></textarea>
          <div class="pw-chips"><button type="button" data-tag>Добавить тег</button>
            <input id="pw-tag" maxlength="40" placeholder="Название тега" aria-label="Название тега" hidden></div>
          <div role="alert"></div>
          <footer>
            ${entry ? `<button type="button" data-delete title="Удалить запись" aria-label="Удалить запись">${icon('remove')}</button>
              <button type="button" data-fill title="Вставить на открытом сайте">Вставить</button>` : ''}
            <button type="submit" class="pw-primary">Сохранить</button>
            <button type="button" data-cancel>Отмена</button>
          </footer>
        </div></form>`;
      page.append(dialog);
      const el = selector => dialog.querySelector(selector);
      const site = el('#pw-site'), user = el('#pw-user'), pass = el('#pw-pass');
      const note = el('#pw-note'), message = el('[role=alert]'), eyeButton = el('[data-eye]');
      const tagInput = el('#pw-tag'), addTag = el('[data-tag]');
      const labels = new Set(entry ? tokens(entry) : tag ? [tag] : []);
      let timer, revealed = false, request = 0, saving = false;
      const live = () => isVisible() && dialog.open;
      site.value = entry?.url || entry?.site || '';
      user.value = entry?.username || '';
      note.value = entry?.note || '';
      pass.value = generated;
      const link = value => {
        try {
          const raw = value.trim();
          if (!raw || /[\\\u0000-\u0020]/.test(raw)) return null;
          const url = new URL(raw.includes('://') ? raw : 'https://' + raw);
          return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
        } catch { return null; }
      };
      function updateHeader() {
        const url = link(site.value);
        const host = url?.hostname.replace(/^www\./,'') || '';
        const name = host.split('.')[0];
        el('h2').textContent = name ? name[0].toUpperCase() + name.slice(1) : entry ? 'Пароль' : 'Новый пароль';
        el('header bdi').textContent = url?.host || 'Umo Browser';
        el('[data-open]').disabled = !url;
        let hash = 0;
        for (const ch of host) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
        el('header').style.background = /(^|\.)ely\.by$/.test(host) ? '#007e60' :
          ['#006e75','#414ca0','#734399','#8d3c5a','#275b97','#007e60'][hash % 6];
      }
      function paintTags() {
        for (const old of dialog.querySelectorAll('.pw-chip')) old.remove();
        for (const label of labels) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'pw-chip';
          button.textContent = label + '  ×';
          button.title = 'Убрать тег';
          button.onclick = () => { labels.delete(label); paintTags(); };
          addTag.before(button);
        }
        addTag.hidden = labels.size >= 12;
      }
      function commitTag() {
        const label = tagInput.value.trim();
        if (label && labels.size < 12) labels.add(label);
        tagInput.value = '';
        tagInput.hidden = true;
        paintTags();
      }
      addTag.onclick = () => { tagInput.hidden = false; tagInput.focus(); };
      tagInput.onblur = commitTag;
      tagInput.onkeydown = event => {
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (event.key === 'Escape') tagInput.value = '';
          commitTag();
        }
      };
      paintTags();
      updateHeader();
      function conceal() {
        clearTimeout(timer);
        if (revealed) pass.value = '';
        revealed = false;
        pass.readOnly = false;
        pass.type = 'password';
        eyeButton.innerHTML = eye;
        eyeButton.title = 'Показать пароль';
      }
      function close() {
        request++;
        conceal();
        pass.value = note.value = '';
        if (dialog.open) dialog.close();
        dialog.remove();
        if (card?.dialog === dialog) card = null;
      }
      card = { dialog, close, conceal };
      site.oninput = () => { request++; conceal(); updateHeader(); };
      el('[data-open]').onclick = () => {
        const url = link(site.value);
        if (url) { close(); actions.open(url.href); }
      };
      el('[data-login]').onclick = async () => {
        if (!user.value) return;
        try { await navigator.clipboard.writeText(user.value); message.textContent = 'Логин скопирован'; }
        catch { message.textContent = 'Не удалось скопировать логин'; }
      };
      async function secret(copy) {
        const current = ++request;
        const hiding = pass.type === 'text';
        conceal();
        message.textContent = '';
        if (!copy && hiding) return;
        if (!copy && pass.value) {
          pass.type = 'text';
        } else {
          if (!entry || link(site.value)?.origin !== link(entry.site)?.origin) {
            message.textContent = 'Укажите исходный адрес сайта или введите новый пароль';
            return;
          }
          try {
            const result = await api.passwordSecret({ site: entry.site, username: entry.username, copy });
            if (!live() || request !== current || !result) return;
            if (copy) return;
            if (!document.hasFocus() || typeof result !== 'string') return;
            revealed = true;
            pass.readOnly = true;
            pass.type = 'text';
            pass.value = result;
          } catch { message.textContent = 'Не удалось получить доступ к паролю'; return; }
        }
        eyeButton.title = 'Скрыть пароль';
        eyeButton.innerHTML = eyeOff;
        timer = setTimeout(conceal, 15000);
      }
      eyeButton.onclick = () => secret(false);
      el('[data-copy]').onclick = () => secret(true);
      pass.oninput = () => { request++; el('[data-copy]').hidden = !entry || !!pass.value; };
      el('.pw-close').onclick = el('[data-cancel]').onclick = close;
      dialog.oncancel = event => { event.preventDefault(); close(); };
      dialog.onclick = event => { if (event.target === dialog) close(); };
      dialog.onkeydown = event => { if (event.key === 'Escape') event.stopPropagation(); };
      async function save(change) {
        if (saving || !live()) return;
        saving = true;
        request++;
        conceal();
        message.textContent = '';
        try {
          const pending = api.changePassword(change);
          delete change.password;
          if (!await pending) {
            message.textContent = 'Запись не сохранена. Проверьте подтверждение Windows и совпадающие логины.';
            return;
          }
          close();
          await reloadEntries();
        } catch { if (live()) message.textContent = 'Не удалось изменить запись'; }
        finally { saving = false; }
      }
      if (entry) {
        el('[data-fill]').onclick = async () => {
          conceal();
          try { await fill(entry, live); } catch { message.textContent = 'Не удалось заполнить форму входа'; }
        };
        el('[data-delete]').onclick = () => {
          if (window.confirm('Удалить пароль для ' + hostOfEntry(entry.site) + '?')) {
            save({ action: 'delete', site: entry.site, username: entry.username });
          }
        };
      }
      el('form').onsubmit = event => {
        event.preventDefault();
        const url = link(site.value);
        if (!url) { message.textContent = 'Проверьте адрес сайта'; site.focus(); return; }
        conceal();
        if (entry && url.origin !== link(entry.site)?.origin && !pass.value) {
          message.textContent = 'Для другого сайта введите пароль заново';
          pass.focus();
          return;
        }
        commitTag();
        const change = {
          action: entry ? 'edit' : 'add', site: entry?.site || url.origin, url: url.href,
          username: entry?.username ?? user.value.trim(), newUsername: user.value.trim(),
          note: note.value, tags: [...labels],
        };
        if (pass.value) change.password = pass.value;
        save(change);
      };
      dialog.showModal();
      site.focus();
    }

    return {
      refresh, openCard, section,
      conceal(clear) { if (clear) card?.close(); else card?.conceal(); },
      dispose() {
        page.removeEventListener('pointerdown', hideMore);
        observer?.disconnect();
        card?.close();
      },
    };
  }
  return { installPicker, dismiss, layout, manager };
})();
