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
      // Signing in always starts on the Quote requests tab, which uses this passcode too.
      status.textContent = 'Signed in. Opening quote requests…';
      location.href = 'manager.html';
      return;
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

  // Lock signs out of both staff tabs and stops notifications on this phone.
  $('#lock').addEventListener('click', () => {
    forgetPhone();
    signOut('', true);
  });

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
  // Works like the Horses Tour alerts: "Turn on notifications for this phone"
  // makes the phone ask to allow notifications, then signs it up with Firebase
  // Cloud Messaging and hands its address (a token) to the Google script, which
  // sends each new quote request to every phone signed up. Only someone signed
  // in here can turn them on. iPhones need the page added to the Home Screen.

  const FIREBASE_VERSION = '10.12.2';
  const ALERT_TOKEN_KEY = 'mncs-alerts-token';
  const ALERT_CHECKED_KEY = 'mncs-alerts-checked';
  const WEEK = 7 * 24 * 60 * 60 * 1000;

  let alertSetup = null; // { config, vapidKey } from the script, or null when not set up
  let alertProblems = [];
  let alertPhones = 0;
  let alertLoaded = false;
  let alertBusy = false;
  let alertMsg = null;   // { text, isError }
  let alertPrefs = null; // this phone's notification settings from the script

  const readKey = (key) => { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } };
  const writeKey = (key, value) => {
    try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch (e) { /* storage blocked */ }
  };

  const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isInstalled = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

  // 'ok', 'install' (iPhone: add to Home Screen first) or 'unsupported'.
  function alertsSupport() {
    if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok';
    if (isIos() && !isInstalled()) return 'install';
    return 'unsupported';
  }

  const alertsOnHere = () => !!readKey(ALERT_TOKEN_KEY) && typeof Notification !== 'undefined' && Notification.permission === 'granted';

  function deviceName() {
    const ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua) || isIos()) return 'iPad';
    if (/Android/.test(ua)) return 'Android phone';
    if (/Macintosh/.test(ua)) return 'Mac';
    if (/Windows/.test(ua)) return 'Windows computer';
    return 'Browser';
  }

  async function messaging() {
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/`;
    const [appMod, fcm] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-messaging.js')]);
    const app = appMod.getApps()[0] || appMod.initializeApp(alertSetup.config);
    if (!(await fcm.isSupported())) throw new Error('This browser can’t get notifications.');
    const registration = await navigator.serviceWorker.register('alerts-sw.js', { scope: './' });
    await navigator.serviceWorker.ready;
    return { fcm, instance: fcm.getMessaging(app), registration };
  }

  async function phoneToken() {
    const { fcm, instance, registration } = await messaging();
    const token = await fcm.getToken(instance, { vapidKey: alertSetup.vapidKey, serviceWorkerRegistration: registration });
    if (!token) throw new Error('The phone didn’t give an address for notifications. Try again.');
    return token;
  }

  async function signUpPhone() {
    const old = readKey(ALERT_TOKEN_KEY);
    const token = await phoneToken();
    const result = await api('alerts-on', { token, oldToken: old, device: deviceName() });
    writeKey(ALERT_TOKEN_KEY, token);
    writeKey(ALERT_CHECKED_KEY, String(Date.now()));
    if (result.phones) alertPhones = result.phones;
    if (result.prefs) alertPrefs = result.prefs;
    return result.warning || '';
  }

  // Stops notifications on this phone. Used by "Turn off" and by Lock, so a
  // phone that signs out stops getting them.
  function forgetPhone() {
    const token = readKey(ALERT_TOKEN_KEY);
    writeKey(ALERT_TOKEN_KEY, '');
    if (!token || !CFG.scriptUrl) return Promise.resolve();
    return fetch(CFG.scriptUrl, { method: 'POST', body: new URLSearchParams({ form: 'alerts-off', token }), keepalive: true })
      .then(() => undefined, () => undefined);
  }

  async function loadNotify() {
    alertLoaded = false;
    alertMsg = null;
    renderNotify();
    try {
      const result = await api('alerts-config', { token: readKey(ALERT_TOKEN_KEY) });
      alertSetup = result.config ? { config: result.config, vapidKey: result.vapidKey } : null;
      alertProblems = result.problems || [];
      alertPhones = result.phones || 0;
      alertPrefs = result.prefs || null;
      // The script no longer has this phone (for example removed from the sheet): start again.
      if (alertSetup && alertsOnHere() && !alertPrefs) writeKey(ALERT_TOKEN_KEY, '');
    } catch (err) {
      alertSetup = null;
      alertProblems = [];
      alertMsg = {
        text: /Unknown action/.test(err.message)
          ? 'The Google script needs updating for this. Paste in the new tools/google-script.gs and deploy a new version.'
          : err.message,
        isError: true
      };
    }
    alertLoaded = true;
    if (!passcode) return;
    renderNotify();
    // Tokens change now and then: about once a week, make sure the script has this phone's current one.
    if (alertSetup && alertsOnHere() && Date.now() - Number(readKey(ALERT_CHECKED_KEY) || 0) > WEEK) {
      signUpPhone().catch(() => { /* try again next visit */ });
    }
  }

  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  function renderNotify() {
    const el = $('#notify');
    const dis = alertBusy ? ' disabled' : '';
    const head = '<h2 id="notify-title">Phone notifications</h2>';
    let intro = '<p class="adm-hint">Get a notification on this phone the moment someone requests a quote. Tapping it opens the quote requests. Only phones signed in here can turn them on.</p>';
    let body = '';

    if (preview) {
      body = '<p class="adm-empty">Phone notifications are turned on from the live staff page, not in preview mode.</p>';
    } else if (!alertLoaded) {
      body = '<p class="adm-hint">Checking…</p>';
    } else if (!alertSetup) {
      if (alertProblems.length) {
        body = '<p class="adm-empty">Notifications aren’t set up yet. The Google script needs its Firebase settings (see “Phone notifications” in README.md):</p>' +
          `<ul class="adm-problems">${alertProblems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`;
      }
      body += `<button type="button" class="btn btn--ghost" data-alerts="retry"${dis}>Check again</button>`;
    } else if (alertsSupport() === 'install') {
      intro = '<p class="adm-hint">On iPhone, notifications work once this page is on your Home Screen:</p>';
      body = '<ol class="adm-steps">' +
        '<li>Tap the <strong>Share</strong> button at the bottom of Safari, then <strong>Add to Home Screen</strong>.</li>' +
        '<li>Open <strong>Mindful Staff</strong> from your Home Screen and sign in.</li>' +
        '<li>Tap <strong>Website details</strong> and turn on notifications here.</li></ol>';
    } else if (alertsSupport() === 'unsupported') {
      body = '<p class="adm-empty">This browser can’t get notifications. Use Safari on iPhone (from the Home Screen) or Chrome on Android.</p>';
    } else if (Notification.permission === 'denied') {
      body = '<p class="adm-empty">Notifications are blocked for this site. Allow them in your phone’s settings (Settings › Notifications › Mindful Staff on iPhone, or the site settings in Chrome), then reload this page.</p>';
    } else if (alertsOnHere()) {
      body = `<p class="adm-on">${CHECK}Notifications are on for this phone.</p>` +
        prefsForm(alertPrefs || {}) +
        '<div class="adm-notify__btns">' +
        `<button type="button" class="btn btn--primary" data-alerts="save-prefs"${dis}>Save notification settings</button>` +
        `<button type="button" class="btn btn--ghost" data-alerts="test"${dis}>Send a test</button>` +
        `<button type="button" class="btn btn--ghost" data-alerts="off"${dis}>Turn off for this phone</button></div>`;
    } else {
      body = `<button type="button" class="btn btn--primary" data-alerts="on"${dis}>Turn on notifications for this phone</button>`;
    }

    const msg = `<p class="adm-notify__msg${alertMsg && alertMsg.isError ? ' is-error' : ''}" role="status">${alertMsg ? esc(alertMsg.text) : ''}</p>`;
    const count = !preview && alertLoaded && alertSetup
      ? `<p class="adm-hint adm-notify__count">${alertPhones ? `${alertPhones} ${alertPhones === 1 ? 'phone gets' : 'phones get'} notifications.` : 'No phones get notifications yet.'}</p>`
      : '';
    el.innerHTML = head + intro + body + msg + count;
  }

  // This phone's settings: which kinds of notification, and when to be reminded.
  const hourLabel = (h) => new Date(2000, 0, 1, h).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const hourOptions = (selected) => Array.from({ length: 19 }, (_, i) => i + 5)
    .map((h) => `<option value="${h}"${h === selected ? ' selected' : ''}>${hourLabel(h)}</option>`).join('');
  const LEADS = [[30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [180, '3 hours']];

  function prefsForm(p) {
    const on = (key, fallback) => ((key in p ? p[key] : fallback) ? ' checked' : '');
    const toggle = (key, fallback, label) =>
      `<label class="adm-toggle" for="pref-${key}"><input type="checkbox" id="pref-${key}"${on(key, fallback)}><span>${label}</span></label>`;
    return `<fieldset class="adm-prefs">
        <legend>Notify this phone about</legend>
        ${toggle('newRequests', true, 'New quote requests')}
        ${toggle('inspections', true, 'Inspection reminders')}
        ${toggle('jobs', true, 'Cleaning reminders')}
      </fieldset>
      <fieldset class="adm-prefs">
        <legend>When to remind me about inspections and cleanings</legend>
        <div class="adm-when">${toggle('dayBefore', true, 'The day before, at')}
          <select id="pref-dayBeforeHour" aria-label="Time for the day-before reminder">${hourOptions(p.dayBeforeHour ?? 18)}</select></div>
        <div class="adm-when">${toggle('morningOf', false, 'The morning of, at')}
          <select id="pref-morningHour" aria-label="Time for the morning-of reminder">${hourOptions(p.morningHour ?? 7)}</select></div>
        <div class="adm-when">${toggle('before', false, 'Shortly before each visit:')}
          <select id="pref-beforeMinutes" aria-label="How long before each visit">${LEADS.map(([m, label]) =>
            `<option value="${m}"${m === (p.beforeMinutes ?? 60) ? ' selected' : ''}>${label} before</option>`).join('')}</select></div>
        <small class="adm-hint">The day-before and morning reminders list all that day’s visits in one notification. Reminders are checked every 15 minutes, so they can arrive up to 15 minutes after the time picked.</small>
      </fieldset>`;
  }

  function readPrefs() {
    const checked = (key) => !!$(`#pref-${key}`)?.checked;
    const number = (key) => Number($(`#pref-${key}`)?.value);
    return {
      newRequests: checked('newRequests'), inspections: checked('inspections'), jobs: checked('jobs'),
      dayBefore: checked('dayBefore'), dayBeforeHour: number('dayBeforeHour'),
      morningOf: checked('morningOf'), morningHour: number('morningHour'),
      before: checked('before'), beforeMinutes: number('beforeMinutes')
    };
  }

  async function alertsWork(done, fn) {
    alertBusy = true;
    alertMsg = { text: 'Working…' };
    renderNotify();
    try {
      const warning = await fn();
      alertMsg = typeof warning === 'string' && warning ? { text: warning, isError: true } : { text: done };
    } catch (err) {
      alertMsg = { text: err.message || 'That didn’t work. Try again.', isError: true };
    }
    alertBusy = false;
    if (passcode) renderNotify();
  }

  $('#notify').addEventListener('click', async (event) => {
    const el = event.target.closest('[data-alerts]');
    if (!el || el.disabled || alertBusy) return;
    const action = el.dataset.alerts;

    if (action === 'retry') return loadNotify();

    if (action === 'on') {
      // Ask straight from the tap: iPhones only show the prompt then.
      let permission = 'default';
      try { permission = await Notification.requestPermission(); } catch (e) { /* treated as not allowed */ }
      if (permission !== 'granted') {
        alertMsg = {
          text: permission === 'denied'
            ? 'Notifications are blocked for this site. Allow them in your phone’s settings, then reload this page.'
            : 'Notifications weren’t allowed. Tap the button again and choose Allow.',
          isError: true
        };
        renderNotify();
        return;
      }
      return alertsWork('Notifications are on for this phone. Choose what you want below, then tap Send a test to check.', signUpPhone);
    }

    if (action === 'save-prefs') {
      const prefs = readPrefs();
      return alertsWork('Notification settings saved for this phone.', async () => {
        const result = await api('alerts-prefs', { token: readKey(ALERT_TOKEN_KEY), prefs: JSON.stringify(prefs) });
        alertPrefs = result.prefs || prefs;
        return result.warning || '';
      });
    }

    if (action === 'test') {
      return alertsWork('Test sent to every phone with notifications on. It should arrive within a few seconds.', () => api('alerts-test'));
    }

    if (action === 'off') {
      return alertsWork('Notifications are off for this phone.', async () => {
        try {
          const { fcm, instance } = await messaging();
          await fcm.deleteToken(instance);
        } catch (e) { /* the script forgets the token below either way */ }
        await forgetPhone();
        alertPhones = Math.max(0, alertPhones - 1);
      });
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
