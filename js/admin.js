/* Website admin page: edits the details the public site reads from the Google
   Sheet (name, logo, the email quote requests go to, phone, motto, services,
   areas, background and gallery pictures) and uploads pictures to Google Drive.
   Everything goes through the Apps Script, which checks the passcode on every
   request. When the script can't be reached (for example in a preview copy of
   the site), the page can run in preview mode, keeping changes in this browser. */
(() => {
  'use strict';

  const CFG = window.SITE_CONFIG || {};
  const PASS_KEY = 'mncs-admin-passcode';
  // The Quote requests tab (manager.html) keeps its passcode here; signing in on
  // either tab lets the other one try it first, so staff only sign in once.
  const OTHER_KEY = 'mncs-manager-passcode';
  const SITE_CACHE_KEY = 'mncs-data-v1'; // the copy of the details the public pages read first
  const MAX_ITEMS = 60;

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));

  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    upload: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>'),
    left: svg('<path d="m15 18-6-6 6-6"/>'),
    right: svg('<path d="m9 18 6-6-6-6"/>'),
    up: svg('<path d="m18 15-6-6-6 6"/>'),
    down: svg('<path d="m6 9 6 6 6-6"/>'),
    x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>')
  };

  // Starting point for preview mode when this browser has no saved copy of the details.
  const SAMPLE = {
    name: 'Mindful Natural Cleaning Service',
    logo: 'img/logo.png',
    email: 'name@example.com',
    phone: '(225)907-4510',
    motto: 'Where clean comes naturally. Professional, detail-oriented interior cleaning services using non-toxic cleaning solutions.',
    services: ['Non-Toxic Cleaning', 'Residential Cleaning', 'Commercial Cleaning', 'Deep Cleaning', 'Recurring Services'],
    areas: ['Baton Rouge and surrounding Areas', 'Lafayette', 'Covington', 'Clinton', 'Zachary', 'Denham', 'Walker', 'Hammond'],
    backgrounds: [],
    gallery: []
  };
  const LISTS = ['services', 'areas', 'backgrounds', 'gallery'];

  const store = {
    get(key = PASS_KEY) {
      try { return sessionStorage.getItem(key) || localStorage.getItem(key) || ''; } catch (e) { return ''; }
    },
    // Lock signs out of both staff tabs.
    clearAll() {
      try { [PASS_KEY, OTHER_KEY].forEach((k) => { sessionStorage.removeItem(k); localStorage.removeItem(k); }); } catch (e) { /* nothing stored */ }
    },
    set(value, remember) {
      try {
        sessionStorage.setItem(PASS_KEY, value);
        if (remember) localStorage.setItem(PASS_KEY, value); else localStorage.removeItem(PASS_KEY);
      } catch (e) { /* storage unavailable: signed in for this page view only */ }
    },
    clear() {
      try { sessionStorage.removeItem(PASS_KEY); localStorage.removeItem(PASS_KEY); } catch (e) { /* nothing stored */ }
    }
  };

  let passcode = '';
  let borrowed = false; // passcode came from the other tab's sign-in
  let preview = false;
  let saved = null;   // details as last saved
  let draft = null;   // details being edited
  let uploading = 0;
  let saving = false;
  let message = null; // { text, isError } shown in the save bar

  /* ---------- talking to the script ---------- */

  const offline = (text) => Object.assign(new Error(text), { offline: true });

  async function api(action, extra = {}) {
    if (!CFG.scriptUrl) throw offline('The website is not connected to the Google script (scriptUrl in js/config.js is blank).');
    let res;
    try {
      res = await fetch(CFG.scriptUrl, { method: 'POST', body: new URLSearchParams({ form: 'admin', action, passcode, ...extra }) });
    } catch (e) {
      throw offline('This page can’t reach the Google script. Check your internet connection and try again.');
    }
    let result;
    try {
      result = await res.json();
    } catch (e) {
      throw new Error('The Google script sent back something unexpected. Try again in a minute.');
    }
    if (result.wrongPasscode || result.locked) {
      // A passcode borrowed from the other tab may just be a different one: ask quietly.
      signOut(borrowed && !result.locked ? '' : result.error);
      throw new Error(result.error);
    }
    // An older script without the admin part treats this as a quote with no name.
    if (!result.ok && /Name and phone are required/.test(result.error || '')) {
      throw new Error('The Google script needs updating before this page works. Paste in the new tools/google-script.gs and deploy a new version (see README.md).');
    }
    if (!result.ok) throw new Error(result.error || 'Something went wrong.');
    return result;
  }

  /* ---------- sign in ---------- */

  function showLogin(text, offerPreview) {
    $('#app').hidden = true;
    $('#bar-actions').hidden = true;
    $('#staff-tabs').hidden = true;
    $('#login').hidden = false;
    $('#preview-offer').hidden = !offerPreview;
    const status = $('#login .form__status');
    status.textContent = text || '';
    status.className = 'form__status' + (text ? ' is-error' : '');
    $('#login-passcode').focus();
  }

  function showApp() {
    $('#login').hidden = true;
    $('#app').hidden = false;
    $('#bar-actions').hidden = false;
    $('#staff-tabs').hidden = false;
    $('#preview-note').hidden = !preview;
  }

  function signOut(text, everywhere) {
    passcode = '';
    borrowed = false;
    preview = false;
    saved = null;
    draft = null;
    if (everywhere) store.clearAll(); else store.clear();
    $('#editor').innerHTML = '';
    $('#notify').innerHTML = '';
    notifyTopic = null;
    showLogin(text);
  }

  $('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const button = $('button[type="submit"]', form);
    const status = $('.form__status', form);
    passcode = $('#login-passcode').value;
    borrowed = false;
    button.disabled = true;
    status.className = 'form__status';
    status.textContent = 'Checking…';
    $('#preview-offer').hidden = true;
    try {
      await api('login');
      store.set(passcode, $('#login-remember').checked);
      $('#login-passcode').value = '';
      status.textContent = '';
      await start();
    } catch (err) {
      status.className = 'form__status is-error';
      status.textContent = err.message;
      $('#preview-offer').hidden = !err.offline;
    }
    button.disabled = false;
  });

  $('#preview-start').addEventListener('click', () => {
    preview = true;
    let base = SAMPLE;
    try {
      const cached = JSON.parse(localStorage.getItem(SITE_CACHE_KEY));
      if (cached && cached.name) base = { ...SAMPLE, ...cached };
    } catch (e) { /* no saved copy */ }
    showApp();
    setSaved(normalize(base));
    renderNotify();
  });

  $('#lock').addEventListener('click', () => signOut('', true));

  async function start() {
    preview = false;
    showApp();
    note('Loading the website details…');
    try {
      const { settings } = await api('get');
      setSaved(normalize(settings));
      note('');
      loadNotify();
    } catch (err) {
      if (!passcode) return; // signed out by the script
      if (err.offline) showLogin(err.message, true);
      else note(err.message, true);
    }
  }

  /* ---------- details ---------- */

  function normalize(s) {
    const out = {};
    Object.keys(SAMPLE).forEach((key) => {
      out[key] = LISTS.includes(key)
        ? (Array.isArray(s[key]) ? s[key].map((v) => String(v ?? '')) : [])
        : String(s[key] ?? '');
    });
    return out;
  }

  // Trimmed, with empty list rows dropped: what gets saved.
  function tidy(d) {
    const out = {};
    Object.keys(SAMPLE).forEach((key) => {
      out[key] = LISTS.includes(key) ? d[key].map((v) => v.trim()).filter(Boolean) : d[key].trim();
    });
    return out;
  }

  function problem(d) {
    if (!d.name) return ['Enter the business name.', '#f-name'];
    if (!d.phone) return ['Enter the phone number.', '#f-phone'];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return ['Enter the email address quote requests should go to.', '#f-email'];
    if (!d.services.length) return ['Add at least one service.', '[data-add="services"]'];
    if (!d.areas.length) return ['Add at least one service area.', '[data-add="areas"]'];
    return null;
  }

  const isDirty = () => !!saved && JSON.stringify(tidy(draft)) !== JSON.stringify(tidy(saved));

  function setSaved(s) {
    saved = s;
    draft = clone(s);
    render();
    updateBar();
  }

  /* ---------- pictures ---------- */

  // Accepts direct image links plus Imgur page links and Google Drive share links,
  // the same way the public site does. Preview pictures are data: links.
  function imageUrl(raw) {
    const url = String(raw || '').trim();
    if (/^data:image\//.test(url) || /^img\//.test(url)) return url;
    if (!/^https?:\/\//i.test(url)) return '';
    const drive = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]+)/);
    if (drive) return `https://drive.google.com/thumbnail?id=${drive[1]}&sz=w800`;
    const imgur = url.match(/^https?:\/\/(?:www\.)?imgur\.com\/(\w+)$/);
    if (imgur) return `https://i.imgur.com/${imgur[1]}.jpg`;
    return url;
  }

  const brokenNote = () => '<span class="adm-broken">This picture can’t be shown. Remove it and upload the picture instead.</span>';

  function picture(url, alt) {
    const src = imageUrl(url);
    return src ? `<img src="${esc(src)}" alt="${esc(alt)}" referrerpolicy="no-referrer" loading="lazy">` : brokenNote();
  }

  // Resizes a picture in the browser before it is sent, so uploads stay small.
  // Logos keep PNG transparency; everything else becomes a JPEG.
  function shrink(file, max, keepPng) {
    return new Promise((resolve, reject) => {
      const src = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        const png = keepPng && file.type === 'image/png';
        if (!png) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(src);
        resolve(canvas.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85));
      };
      img.onerror = () => {
        URL.revokeObjectURL(src);
        reject(new Error(`“${file.name}” couldn’t be opened as a picture. Try a JPEG or PNG.`));
      };
      img.src = src;
    });
  }

  function addPicture(key, url) {
    if (key === 'logo') draft.logo = url;
    else draft[key].push(url);
    changed();
  }

  async function uploadFiles(key, files) {
    const isLogo = key === 'logo';
    const room = isLogo ? 1 : MAX_ITEMS - draft[key].length;
    const list = files.filter((f) => /^image\//.test(f.type) || !f.type).slice(0, room);
    if (!list.length) {
      note(room ? 'Choose a picture file (JPEG or PNG).' : `There’s a limit of ${MAX_ITEMS} pictures here. Remove some first.`, true);
      return;
    }
    uploading++;
    updateBar();
    let added = 0;
    let failure = '';
    for (let i = 0; i < list.length; i++) {
      note(list.length > 1 ? `Uploading picture ${i + 1} of ${list.length}…` : 'Uploading the picture…');
      try {
        const dataUrl = await shrink(list[i], preview || isLogo ? 1200 : 2000, isLogo);
        let url = dataUrl;
        if (!preview) {
          const comma = dataUrl.indexOf(',');
          const type = dataUrl.slice(5, dataUrl.indexOf(';'));
          url = (await api('upload', { data: dataUrl.slice(comma + 1), type, name: list[i].name })).url;
        }
        if (!draft) break; // signed out meanwhile
        addPicture(key, url);
        added++;
      } catch (err) {
        failure = err.message;
        if (!draft) break;
      }
    }
    uploading--;
    if (!draft) return;
    if (failure) note(added ? `${added} added. ${failure}` : failure, true);
    else note(`${added === 1 ? 'Picture' : `${added} pictures`} added. Save changes to put ${added === 1 ? 'it' : 'them'} on the website.`);
    updateBar();
  }

  /* ---------- rendering ---------- */

  const uploadButton = (key, label, multiple) => `
    <label class="btn btn--primary adm-upload">${ICON.upload}<span>${label}</span>
      <input type="file" accept="image/*" data-upload="${key}"${multiple ? ' multiple' : ''}>
    </label>`;

  const linkAdder = (key, label) => `
    <details class="adm-link">
      <summary>${label}</summary>
      <div class="adm-link__row">
        <input type="url" id="link-${key}" placeholder="https://" aria-label="Picture link">
        <button type="button" class="btn btn--ghost" data-add-link="${key}">Add</button>
      </div>
      <small class="adm-hint">Direct picture links, Imgur links and Google Drive links shared with “Anyone with the link” all work.</small>
    </details>`;

  const count = (n) => `<span class="adm-count">${n}</span>`;

  const detailsSection = () => `
    <section class="adm-card leaf" id="details">
      <h2>Business details</h2>
      <div class="form__grid">
        <label for="f-name">Business name
          <input type="text" id="f-name" data-field="name" maxlength="100" value="${esc(draft.name)}" autocomplete="off">
        </label>
        <label for="f-phone">Phone number
          <input type="tel" id="f-phone" data-field="phone" maxlength="30" value="${esc(draft.phone)}" autocomplete="off">
        </label>
        <label class="form__full" for="f-email">Email for quote requests
          <input type="email" id="f-email" data-field="email" maxlength="120" value="${esc(draft.email)}" autocomplete="off">
          <small class="adm-hint">New quote requests are emailed here. It isn’t displayed on the website.</small>
        </label>
        <label class="form__full" for="f-motto">Motto
          <textarea id="f-motto" data-field="motto" maxlength="400" rows="3">${esc(draft.motto)}</textarea>
          <small class="adm-hint">The first sentence becomes the big headline on the home page. The rest goes underneath it.</small>
        </label>
      </div>
    </section>`;

  const logoSection = () => `
    <section class="adm-card leaf" id="logo">
      <h2>Logo</h2>
      <p class="adm-hint">Shown at the top left of every page and in the footer. A PNG with a see-through background looks best.</p>
      <div class="adm-logo">
        <div class="adm-logo__frame">${draft.logo ? picture(draft.logo, 'Current logo') : '<span>No logo. The business name is shown instead.</span>'}</div>
        <div class="adm-logo__actions">
          ${uploadButton('logo', 'Upload a new logo', false)}
          ${linkAdder('logo', 'Or use a link to the logo')}
          ${draft.logo ? '<button type="button" class="adm-mini adm-mini--danger adm-mini--wide" data-clear-logo>Remove logo</button>' : ''}
        </div>
      </div>
    </section>`;

  function picturesSection(key, title, hint, tagFor, empty) {
    const list = draft[key];
    const items = list.map((url, i) => `
      <li class="adm-pic">
        <div class="adm-pic__img">${picture(url, `${title}, picture ${i + 1}`)}${tagFor(i, list.length) ? `<span class="adm-pic__tag">${tagFor(i, list.length)}</span>` : ''}</div>
        <div class="adm-pic__tools">
          <button type="button" class="adm-mini" data-move="${key}" data-index="${i}" data-by="-1"${i === 0 ? ' disabled' : ''} aria-label="Move picture ${i + 1} earlier">${ICON.left}</button>
          <button type="button" class="adm-mini" data-move="${key}" data-index="${i}" data-by="1"${i === list.length - 1 ? ' disabled' : ''} aria-label="Move picture ${i + 1} later">${ICON.right}</button>
          <button type="button" class="adm-mini adm-mini--danger" data-remove="${key}" data-index="${i}" aria-label="Remove picture ${i + 1}">Remove</button>
        </div>
      </li>`).join('');
    return `
      <section class="adm-card leaf" id="${key}">
        <h2>${title} ${count(list.length)}</h2>
        <p class="adm-hint">${hint}</p>
        ${list.length ? `<ul class="adm-pics">${items}</ul>` : `<p class="adm-empty">${empty}</p>`}
        <div class="adm-add">${uploadButton(key, 'Upload pictures', true)}${linkAdder(key, 'Or add a picture by link')}</div>
      </section>`;
  }

  function listSection(key, title, hint, itemLabel, addLabel) {
    const list = draft[key];
    const noun = itemLabel.toLowerCase();
    return `
      <section class="adm-card leaf" id="${key}">
        <h2>${title} ${count(list.length)}</h2>
        <p class="adm-hint">${hint}</p>
        <ol class="adm-list">${list.map((value, i) => `
          <li>
            <input type="text" id="${key}-${i}" data-list="${key}" data-index="${i}" maxlength="80" value="${esc(value)}" aria-label="${itemLabel} ${i + 1}" autocomplete="off">
            <button type="button" class="adm-mini" data-move="${key}" data-index="${i}" data-by="-1"${i === 0 ? ' disabled' : ''} aria-label="Move ${noun} ${i + 1} up">${ICON.up}</button>
            <button type="button" class="adm-mini" data-move="${key}" data-index="${i}" data-by="1"${i === list.length - 1 ? ' disabled' : ''} aria-label="Move ${noun} ${i + 1} down">${ICON.down}</button>
            <button type="button" class="adm-mini adm-mini--danger" data-remove="${key}" data-index="${i}" aria-label="Remove ${noun} ${i + 1}">${ICON.x}</button>
          </li>`).join('')}
        </ol>
        <button type="button" class="btn btn--ghost adm-addrow" data-add="${key}"${list.length >= MAX_ITEMS ? ' disabled' : ''}>${ICON.plus}${addLabel}</button>
      </section>`;
  }

  const backgroundTag = (i, total) => (i === 0 ? (total === 1 ? 'Every page' : 'Home page') : i === 1 ? 'Other pages' : '');

  function render(focusSel) {
    $('#editor').innerHTML = [
      detailsSection(),
      logoSection(),
      picturesSection('gallery', 'Gallery',
        'Photos of your work. They appear on the Gallery page and in a section on the home page (the first six). The Gallery tab appears in the menu once there is at least one.',
        () => '', 'No gallery pictures yet. Upload a few photos of spaces you’ve cleaned.'),
      picturesSection('backgrounds', 'Background pictures',
        'The first picture is behind the headline on the home page. The second is used at the top of the other pages and beside the home page text.',
        backgroundTag, 'No background pictures, so stock kitchen photos are used. Upload your own to replace them.'),
      listSection('services', 'Services',
        'Each service gets a card on the home page and a section on the Services page. Non-toxic, residential, commercial, deep and recurring cleaning have descriptions written already; any other service gets a short general description.',
        'Service', 'Add a service'),
      listSection('areas', 'Service areas',
        'Listed on the home page, the Service Areas page and the quote form. The first one is shown in the bar at the top of every page (“Serving …”).',
        'Area', 'Add an area')
    ].join('');
    $('[data-business]').textContent = saved.name || 'Website';
    if (focusSel) {
      const target = $(focusSel);
      if (target && !target.disabled) target.focus();
    }
  }

  function note(text, isError) {
    message = text ? { text, isError: !!isError } : null;
    updateBar();
  }

  function updateBar() {
    if (!draft) return;
    const dirty = isDirty();
    const busy = uploading > 0 || saving;
    $('#savebar').classList.toggle('is-dirty', dirty);
    $('#save').disabled = !dirty || busy;
    $('#discard').disabled = !dirty || busy;
    const msg = $('#note');
    msg.textContent = message ? message.text : dirty ? 'You have unsaved changes.' : 'Everything is saved.';
    msg.classList.toggle('is-error', !!(message && message.isError));
  }

  function changed(focusSel) {
    render(focusSel);
    updateBar();
  }

  /* ---------- editing ---------- */

  const editor = $('#editor');

  editor.addEventListener('input', (event) => {
    const el = event.target;
    if (el.dataset.field) draft[el.dataset.field] = el.value;
    else if (el.dataset.list) draft[el.dataset.list][Number(el.dataset.index)] = el.value;
    else return;
    message = null;
    updateBar();
  });

  editor.addEventListener('click', (event) => {
    const el = event.target.closest('button');
    if (!el || el.disabled) return;
    const d = el.dataset;

    if (d.move) {
      const list = draft[d.move];
      const i = Number(d.index);
      const j = i + Number(d.by);
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      message = null;
      changed(`[data-move="${d.move}"][data-index="${j}"][data-by="${d.by}"]`);
    } else if (d.remove) {
      draft[d.remove].splice(Number(d.index), 1);
      note('Removed. Save changes to update the website, or Undo changes to bring it back.');
      render();
    } else if (d.add) {
      draft[d.add].push('');
      message = null;
      changed(`#${d.add}-${draft[d.add].length - 1}`);
    } else if (d.addLink) {
      const input = $(`#link-${d.addLink}`);
      const url = input.value.trim();
      if (!/^https:\/\/\S+$/i.test(url)) {
        note('Paste a link that starts with https://', true);
        input.focus();
        return;
      }
      addPicture(d.addLink, url);
      note('Picture added. Save changes to put it on the website.');
    } else if ('clearLogo' in d) {
      draft.logo = '';
      note('Logo removed. Save changes to update the website, or Undo changes to bring it back.');
      render();
    }
  });

  editor.addEventListener('change', (event) => {
    const el = event.target;
    if (!el.dataset.upload) return;
    const files = Array.from(el.files || []);
    el.value = '';
    if (files.length) uploadFiles(el.dataset.upload, files);
  });

  // A picture link that doesn't load gets a note instead of a broken image.
  editor.addEventListener('error', (event) => {
    if (event.target.tagName === 'IMG') event.target.outerHTML = brokenNote();
  }, true);

  /* ---------- phone notifications ---------- */

  // The ntfy code phones subscribe to: '' when off, null while unknown.
  let notifyTopic = null;
  let notifyMsg = null; // { text, isError }
  let notifyBusy = false;
  let armed = '';       // a Turn off / New code button waiting for its second tap
  let armTimer = 0;

  const NOTIFY_HELP = 'Get a notification on your phone the moment someone requests a quote. It only goes to phones set up here, using the free ntfy app.';

  async function loadNotify() {
    notifyMsg = { text: 'Checking…' };
    renderNotify();
    try {
      notifyTopic = (await api('notify-get')).topic || '';
      notifyMsg = null;
    } catch (err) {
      notifyTopic = null;
      notifyMsg = { text: /Unknown action/.test(err.message)
        ? 'The Google script needs updating for this. Paste in the new tools/google-script.gs and deploy a new version.'
        : err.message, isError: true };
    }
    renderNotify();
  }

  function renderNotify() {
    const el = $('#notify');
    const head = '<h2 id="notify-title">Phone notifications</h2>';
    const msg = notifyMsg ? `<p class="adm-notify__msg${notifyMsg.isError ? ' is-error' : ''}" role="status">${esc(notifyMsg.text)}</p>` : '<p class="adm-notify__msg" role="status"></p>';
    const dis = notifyBusy ? ' disabled' : '';

    if (preview) {
      el.innerHTML = `${head}<p class="adm-hint">${NOTIFY_HELP}</p><p class="adm-empty">Phone notifications can be set up on the live admin page, not in preview mode.</p>`;
      return;
    }
    if (notifyTopic === null) {
      el.innerHTML = `${head}<p class="adm-hint">${NOTIFY_HELP}</p>${msg}<button type="button" class="btn btn--ghost" data-notify="retry"${dis}>Try again</button>`;
      return;
    }
    if (!notifyTopic) {
      el.innerHTML = `${head}<p class="adm-hint">${NOTIFY_HELP}</p>
        <button type="button" class="btn btn--primary" data-notify="on"${dis}>Set up phone notifications</button>${msg}`;
      return;
    }
    const armedLabel = (which, label) => (armed === which ? 'Tap again to confirm' : label);
    el.innerHTML = `${head}
      <p class="adm-hint">Notifications are on. Do this on each phone that should get them:</p>
      <ol class="adm-steps">
        <li>Install the free <strong>ntfy</strong> app:
          <a href="https://apps.apple.com/us/app/ntfy/id1625396347" target="_blank" rel="noopener">iPhone</a> ·
          <a href="https://play.google.com/store/apps/details?id=io.heckel.ntfy" target="_blank" rel="noopener">Android</a>.
          Allow notifications when it asks.</li>
        <li>In the app, tap <strong>+</strong>, enter this code as the topic, and tap <strong>Subscribe</strong>.
          <div class="adm-code">
            <code id="notify-topic">${esc(notifyTopic)}</code>
            <button type="button" class="adm-mini adm-mini--wide" data-notify="copy">Copy</button>
          </div></li>
        <li>Tap <strong>Send a test</strong> below and check that it arrives.</li>
      </ol>
      <div class="adm-notify__btns">
        <button type="button" class="btn btn--primary" data-notify="test"${dis}>Send a test</button>
        <button type="button" class="btn btn--ghost" data-notify="reset"${dis}>${armedLabel('reset', 'New code')}</button>
        <button type="button" class="btn btn--danger" data-notify="off"${dis}>${armedLabel('off', 'Turn off')}</button>
      </div>
      ${msg}
      <p class="adm-hint">Keep the code private: any phone subscribed to it gets the notifications. <strong>New code</strong> stops every phone set up so far, so a lost phone or a former staff member no longer gets them; then set up again the phones that should. Notifications show the customer’s name, service and area (not their phone number or email), and tapping one opens the quote requests page.</p>`;
  }

  async function notifyAction(action, done) {
    notifyBusy = true;
    notifyMsg = { text: 'Working…' };
    renderNotify();
    try {
      const result = await api(action);
      if ('topic' in result) notifyTopic = result.topic || '';
      notifyMsg = { text: done };
    } catch (err) {
      notifyMsg = { text: err.message, isError: true };
    }
    notifyBusy = false;
    if (passcode) renderNotify();
  }

  // Turning off or changing the code affects every phone, so it takes a second tap.
  function confirmTap(which) {
    if (armed === which) {
      armed = '';
      clearTimeout(armTimer);
      return true;
    }
    armed = which;
    clearTimeout(armTimer);
    armTimer = setTimeout(() => { armed = ''; renderNotify(); }, 5000);
    renderNotify();
    return false;
  }

  $('#notify').addEventListener('click', async (event) => {
    const el = event.target.closest('[data-notify]');
    if (!el || el.disabled) return;
    switch (el.dataset.notify) {
      case 'retry': return loadNotify();
      case 'on': return notifyAction('notify-on', 'Notifications are on. Set up your phone with the steps above.');
      case 'test': return notifyAction('notify-test', 'Test sent. It should arrive on every phone set up with this code within a few seconds.');
      case 'reset':
        if (confirmTap('reset')) notifyAction('notify-on', 'New code made. Phones on the old code no longer get notifications; set up your phones again with this one.');
        return;
      case 'off':
        if (confirmTap('off')) notifyAction('notify-off', 'Phone notifications are off.');
        return;
      case 'copy': {
        const code = $('#notify-topic');
        try {
          await navigator.clipboard.writeText(notifyTopic);
          el.textContent = 'Copied';
        } catch (e) {
          const range = document.createRange();
          range.selectNodeContents(code);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          el.textContent = 'Selected';
        }
        setTimeout(() => { el.textContent = 'Copy'; }, 2000);
      }
    }
  });

  /* ---------- saving ---------- */

  $('#save').addEventListener('click', async () => {
    const next = tidy(draft);
    const issue = problem(next);
    if (issue) {
      note(issue[0], true);
      const target = $(issue[1]);
      if (target) { target.scrollIntoView({ block: 'center' }); target.focus(); }
      return;
    }
    saving = true;
    note('Saving…');
    try {
      if (preview) {
        try {
          localStorage.setItem(SITE_CACHE_KEY, JSON.stringify(next));
        } catch (e) {
          throw new Error('This browser has no room to keep that many preview pictures. Remove a few and save again.');
        }
        saving = false;
        setSaved(next);
        note('Saved in this browser (preview). Open the site’s pages here to see the changes.');
      } else {
        const result = await api('save', { settings: JSON.stringify(next) });
        saving = false;
        setSaved(normalize(result.settings));
        note('Saved. The website shows the changes within about 5 minutes.');
      }
    } catch (err) {
      saving = false;
      note(err.message, true);
    }
  });

  $('#discard').addEventListener('click', () => {
    draft = clone(saved);
    message = null;
    render();
    updateBar();
  });

  window.addEventListener('beforeunload', (event) => {
    if (draft && (isDirty() || uploading)) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  /* ---------- start ---------- */

  passcode = store.get();
  if (!passcode) {
    passcode = store.get(OTHER_KEY);
    borrowed = !!passcode;
  }
  if (passcode) start();
  else showLogin();
})();
