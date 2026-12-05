import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getDatabase, ref, set, push, update, remove, get, onValue, onDisconnect,
  serverTimestamp, query, limitToLast,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut, updateProfile, sendPasswordResetEmail,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { firebaseConfig } from './firebase-config.js';
import { t, initLang, getLang, toggleLang, applyI18n } from './i18n.js?v=5';

const NAME_KEY = 'fastchat.name';
const ROOM_KEY = 'fastchat.room';
const NOTIFY_KEY = 'fastchat.notify';
const MAX_LEN = 1000;
const HISTORY = 120;
const MAX_IMAGE_BYTES = 620 * 1024;

const state = {
  db: null,
  auth: null,
  user: null,
  uid: '',
  name: '',
  roomId: '',
  started: false,
  status: 'connecting',
  rooms: {},
  messages: [],
  presence: {},
  typing: {},
  seen: {},
  knownIds: new Set(),
  imgCache: new Map(),
  loadedOnce: false,
  notify: localStorage.getItem(NOTIFY_KEY) === 'on',
  unsubs: [],
  globalUnsubs: [],
  typingTimer: null,
  lastMsgId: '',
};

const els = {};
const $ = (id) => document.getElementById(id);

/* ---------- helpers ---------- */

const rand = (n) => Math.random().toString(36).slice(2, 2 + n);

function locale() {
  return getLang() === 'zh' ? 'zh-CN' : 'en-US';
}

function hueOf(s) {
  let h = 0;
  for (const ch of String(s || '?')) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

function initial(s) {
  const v = String(s || '?').trim();
  return (v.charAt(0) || '?').toUpperCase();
}

function fmtTime(ts) {
  return new Date(ts || Date.now()).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

function dayKey(ts) {
  const d = new Date(ts || Date.now());
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function dayLabel(ts) {
  const d = new Date(ts || Date.now());
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (dayKey(d) === dayKey(today)) return t('day.today');
  if (dayKey(d) === dayKey(yest)) return t('day.yesterday');
  const s = d.toLocaleDateString(locale(), { month: 'long', day: 'numeric' });
  if (d.getFullYear() === today.getFullYear()) return s;
  return getLang() === 'zh' ? `${d.getFullYear()}年${s}` : `${s}, ${d.getFullYear()}`;
}

function slugify(v) {
  const s = String(v || '')
    .trim()
    .toLowerCase()
    .replace(/[.#$\[\]\/]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 24);
  return s || 'r' + rand(5);
}

function isEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}

function toast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { els.toast.hidden = true; }, 2400);
}

/* ---------- boot ---------- */

function cacheEls() {
  ['setup', 'authView', 'authForm', 'emailInput', 'passwordInput', 'authError',
    'loginBtn', 'registerBtn', 'resetBtn', 'authLang', 'langBtn', 'app', 'scrim',
    'sidebar', 'myAvatar', 'myName', 'editName', 'logoutBtn', 'statusDot', 'newRoom',
    'roomList', 'connText', 'openSidebar', 'roomTitle', 'roomMeta', 'typing', 'shareBtn',
    'notifyBtn', 'messages', 'composer', 'input', 'sendBtn', 'imageBtn', 'imageInput',
    'toasts', 'lightbox', 'lightboxImg', 'nameModal', 'nameForm', 'nameInput',
    'randomName', 'roomModal', 'roomForm', 'roomInput', 'toast']
    .forEach((id) => { els[id] = $(id); });
}

function isConfigured() {
  return Boolean(firebaseConfig && firebaseConfig.apiKey && firebaseConfig.databaseURL);
}

function boot() {
  cacheEls();
  initLang();
  applyI18n();
  updateLangBtn();
  bindUI();
  refreshNotifyBtn();

  if (!isConfigured()) {
    els.setup.hidden = false;
    els.authView.hidden = true;
    els.app.hidden = true;
    return;
  }
  els.setup.hidden = true;

  const app = initializeApp(firebaseConfig);
  state.db = getDatabase(app);
  state.auth = getAuth(app);

  onAuthStateChanged(state.auth, (user) => {
    if (user) {
      enterChat(user).catch((err) => {
        console.error(err);
        showAuth();
        showAuthError(t('err.get.in'));
      });
    } else {
      showAuth();
    }
  });
}

function updateLangBtn() {
  const zh = getLang() === 'zh';
  // the label always shows the language you would switch TO
  const label = zh ? 'EN' : '中文';
  const tip = zh ? 'Switch to English' : '切换到中文';
  [els.langBtn, els.authLang].forEach((btn) => {
    if (!btn) return;
    btn.textContent = label;
    btn.title = tip;
  });
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
}

function onToggleLang() {
  toggleLang();
  applyI18n();
  updateLangBtn();
  refreshNotifyBtn();
  setStatus(state.status || 'connecting');
  if (els.app.hidden) {
    document.title = t('title.login');
    return;
  }
  renderMe();
  renderRooms();
  renderMessages();
  renderTyping();
  renderPresence();
}

function showAuth() {
  stopChat();
  els.app.hidden = true;
  els.authView.hidden = false;
  els.setup.hidden = true;
  els.passwordInput.value = '';
  setAuthBusy(false);
  document.title = t('title.login');
  els.emailInput.focus();
}

async function enterChat(user) {
  state.user = user;
  state.uid = user.uid;
  state.name = user.displayName || String(user.email || 'me').split('@')[0];
  els.authView.hidden = true;
  els.app.hidden = false;
  renderMe();
  if (state.started) return;
  state.started = true;

  setStatus('connecting');
  watchConnection();

  const fromHash = decodeURIComponent(location.hash.slice(1));
  const room = fromHash || localStorage.getItem(ROOM_KEY) || 'lobby';
  await Promise.race([watchRooms(), new Promise((r) => setTimeout(r, 2500))]);
  joinRoom(room);

  setInterval(() => {
    if (Object.keys(state.typing).length) renderTyping();
  }, 2000);
}

function stopChat() {
  leaveRoom();
  state.globalUnsubs.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
  state.globalUnsubs = [];
  state.started = false;
  state.uid = '';
  state.user = null;
  state.rooms = {};
  state.knownIds = new Set();
}

/* ---------- auth ---------- */

function showAuthError(msg) {
  els.authError.textContent = msg || '';
  els.authError.hidden = !msg;
}

function setAuthBusy(busy) {
  els.loginBtn.disabled = busy;
  els.registerBtn.disabled = busy;
  els.loginBtn.textContent = busy ? t('btn.signin.busy') : t('btn.signin');
}

const AUTH_ERRORS = {
  'auth/invalid-email': 'err.invalid.email',
  'auth/missing-password': 'err.missing.password',
  'auth/weak-password': 'err.weak.password',
  'auth/email-already-in-use': 'err.email.in.use',
  'auth/user-not-found': 'err.user.notfound',
  'auth/wrong-password': 'err.wrong.password',
  'auth/invalid-credential': 'err.invalid.credential',
  'auth/invalid-login-credentials': 'err.invalid.credential',
  'auth/too-many-requests': 'err.too.many',
  'auth/network-request-failed': 'err.network',
  'auth/operation-not-allowed': 'err.not.allowed',
};

function authErrorMessage(err) {
  const code = (err && err.code) || '';
  if (AUTH_ERRORS[code]) return t(AUTH_ERRORS[code]);
  return t('err.signin.failed', { msg: err && err.message ? err.message : t('err.unknown') });
}

async function doAuth(isRegister) {
  const email = els.emailInput.value.trim();
  const password = els.passwordInput.value;

  showAuthError('');
  if (!isEmail(email)) {
    showAuthError(t('err.email.format'));
    els.emailInput.focus();
    return;
  }
  if (password.length < 6) {
    showAuthError(t('err.password.length'));
    els.passwordInput.focus();
    return;
  }

  setAuthBusy(true);
  try {
    if (isRegister) {
      const cred = await createUserWithEmailAndPassword(state.auth, email, password);
      await updateProfile(cred.user, { displayName: email.split('@')[0] }).catch(() => {});
    } else {
      await signInWithEmailAndPassword(state.auth, email, password);
    }
  } catch (err) {
    showAuthError(authErrorMessage(err));
  } finally {
    setAuthBusy(false);
  }
}

/* ---------- connection & presence ---------- */

function setStatus(s) {
  state.status = s;
  els.statusDot.dataset.state = s;
  els.connText.textContent = s === 'online'
    ? t('status.online')
    : s === 'connecting'
      ? t('status.connecting')
      : t('status.offline');
}

function watchConnection() {
  const unsub = onValue(ref(state.db, '.info/connected'), (snap) => {
    const online = snap.val() === true;
    setStatus(online ? 'online' : 'offline');
    if (online) attachPresence();
  });
  state.globalUnsubs.push(unsub);
}

async function attachPresence() {
  if (!state.db || !state.roomId) return;
  const room = state.roomId;
  const p = ref(state.db, `presence/${room}/${state.uid}`);
  const tp = ref(state.db, `typing/${room}/${state.uid}`);
  try {
    await onDisconnect(p).remove();
    await onDisconnect(tp).remove();
    await set(p, { name: state.name, at: Date.now() });
  } catch (err) {
    console.warn('[presence]', err);
  }
}

/* ---------- rooms ---------- */

function watchRooms() {
  return new Promise((resolve) => {
    let first = true;
    const unsub = onValue(ref(state.db, 'roomList'), (snap) => {
      state.rooms = snap.val() || {};
      if (!state.rooms.lobby) createRoom('lobby', 'Lobby').catch(() => {});
      renderRooms();
      if (first) { first = false; resolve(); }
    }, () => { if (first) { first = false; resolve(); } });
    state.globalUnsubs.push(unsub);
  });
}

function displayName(id, stored) {
  if (id === 'lobby') return t('room.lobby');
  return stored || id;
}

function roomLabel(id) {
  return displayName(id, '');
}

async function createRoom(id, name) {
  const payload = { name, createdBy: state.uid, createdAt: serverTimestamp() };
  await update(ref(state.db, `roomList/${id}`), payload);
  await update(ref(state.db, `rooms/${id}/info`), payload);
}

function joinRoom(id) {
  if (!id || !state.db) return;
  leaveRoom();

  state.roomId = id;
  state.lastMsgId = '';
  state.loadedOnce = false;
  state.knownIds = new Set();
  localStorage.setItem(ROOM_KEY, id);
  if (decodeURIComponent(location.hash.slice(1)) !== id) {
    history.replaceState(null, '', '#' + encodeURIComponent(id));
  }

  if (!state.rooms[id]) createRoom(id, id === 'lobby' ? 'Lobby' : id).catch(() => {});

  els.messages.replaceChildren();
  els.roomMeta.textContent = t('status.connecting');
  els.typing.textContent = '';
  renderTitle();

  const q = query(ref(state.db, `rooms/${id}/messages`), limitToLast(HISTORY));
  state.unsubs.push(onValue(q, (snap) => {
    const list = [];
    const fresh = [];
    snap.forEach((child) => {
      const m = { id: child.key, ...child.val() };
      list.push(m);
      if (!state.knownIds.has(m.id)) {
        state.knownIds.add(m.id);
        fresh.push(m);
      }
    });
    list.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    state.messages = list;
    state.seen[id] = Date.now();
    renderMessages();
    renderRooms();

    if (state.loadedOnce) {
      fresh.forEach((m) => {
        if (m.uid === state.uid) return;
        const who = m.name || t('msg.someone');
        const preview = m.img ? t('preview.image') : (m.text || '');
        showToast(who, preview);
        pushNotification(who, preview);
      });
    }
    state.loadedOnce = true;
  }, (err) => {
    console.error(err);
    els.messages.replaceChildren();
    const tip = document.createElement('div');
    tip.className = 'empty';
    tip.textContent = t('err.load.messages');
    els.messages.appendChild(tip);
  }));

  state.unsubs.push(onValue(ref(state.db, `presence/${id}`), (snap) => {
    state.presence = snap.val() || {};
    renderPresence();
  }));

  state.unsubs.push(onValue(ref(state.db, `typing/${id}`), (snap) => {
    state.typing = snap.val() || {};
    renderTyping();
  }));

  attachPresence();
  closeSidebar();
  renderRooms();
  els.input.focus();
}

function leaveRoom() {
  state.unsubs.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
  state.unsubs = [];

  if (state.db && state.roomId && state.uid) {
    const room = state.roomId;
    remove(ref(state.db, `presence/${room}/${state.uid}`)).catch(() => {});
    remove(ref(state.db, `typing/${room}/${state.uid}`)).catch(() => {});
  }
  clearTimeout(state.typingTimer);
  state.presence = {};
  state.typing = {};
  state.messages = [];
}

/* ---------- render ---------- */

function renderMe() {
  els.myName.textContent = state.name;
  els.myAvatar.textContent = initial(state.name);
  els.myAvatar.style.setProperty('--h', hueOf(state.name));
  renderTitle();
}

function renderTitle() {
  const name = state.roomId ? displayName(state.roomId, state.rooms[state.roomId]?.name) : '';
  els.roomTitle.textContent = name || t('title.chat');
  document.title = name ? `${name} · Fast Chat` : `Fast Chat · ${t('title.chat')}`;
}

function renderRooms() {
  const list = Object.entries(state.rooms)
    .map(([id, r]) => ({ id, ...r }))
    .sort((a, b) => {
      if (a.id === 'lobby') return -1;
      if (b.id === 'lobby') return 1;
      return (b.lastAt || 0) - (a.lastAt || 0) || String(a.name || '').localeCompare(String(b.name || ''), locale());
    });

  if (state.roomId && !list.some((r) => r.id === state.roomId)) {
    list.unshift({ id: state.roomId, name: '' });
  }

  const frag = document.createDocumentFragment();
  list.forEach((r) => {
    const a = document.createElement('a');
    a.className = 'room' + (r.id === state.roomId ? ' active' : '');
    a.href = '#' + encodeURIComponent(r.id);
    a.dataset.room = r.id;

    const name = document.createElement('strong');
    name.textContent = displayName(r.id, r.name);

    const time = document.createElement('span');
    time.className = 'room-time';
    time.textContent = r.lastAt ? fmtTime(r.lastAt) : '';

    const prev = document.createElement('span');
    prev.className = 'room-prev';
    prev.textContent = r.last
      ? `${r.lastBy ? r.lastBy + (getLang() === 'zh' ? '：' : ': ') : ''}${r.last}`
      : t('room.none');

    a.append(name, time, prev);
    if (r.id !== state.roomId && r.lastAt && r.lastAt > (state.seen[r.id] || 0)) {
      a.classList.add('unread');
    }
    frag.appendChild(a);
  });

  els.roomList.replaceChildren(frag);
  renderTitle();
}

function imageNode(m) {
  const img = document.createElement('img');
  img.className = 'msg-img';
  img.alt = t('alt.image');
  img.decoding = 'async';

  const cached = state.imgCache.get(m.id);
  if (cached) {
    img.src = cached;
  } else {
    img.classList.add('pending');
    get(ref(state.db, `images/${m.id}`)).then((snap) => {
      const url = snap.val();
      if (typeof url === 'string' && url) {
        state.imgCache.set(m.id, url);
        img.src = url;
        img.classList.remove('pending');
      }
    }).catch(() => {});
  }

  img.addEventListener('click', () => openLightbox(img.src));
  return img;
}

function messageEl(m, mine, grouped) {
  const row = document.createElement('div');
  row.className = 'msg' + (mine ? ' mine' : '') + (grouped ? ' grouped' : '');

  const av = document.createElement('span');
  av.className = 'avatar' + (grouped ? ' ghost' : '');
  av.style.setProperty('--h', hueOf(m.name || m.uid));
  av.textContent = initial(m.name || '?');

  const body = document.createElement('div');
  body.className = 'msg-body';

  if (!grouped) {
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = mine ? t('msg.you') : (m.name || t('msg.someone'));
    const time = document.createElement('time');
    time.textContent = fmtTime(m.ts);
    meta.append(who, time);
    body.appendChild(meta);
  }

  const bubble = document.createElement('div');
  bubble.className = 'bubble' + (m.img ? ' bubble-img' : '');
  if (m.img) bubble.appendChild(imageNode(m));
  else bubble.textContent = m.text || '';
  body.appendChild(bubble);

  row.append(av, body);
  return row;
}

function renderMessages() {
  const box = els.messages;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  const last = state.messages[state.messages.length - 1];
  const isNew = Boolean(last && last.id !== state.lastMsgId);

  const frag = document.createDocumentFragment();

  if (!state.messages.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    const tt = document.createElement('strong');
    tt.textContent = t('empty.title');
    const s = document.createElement('span');
    s.textContent = t('empty.sub');
    empty.append(tt, s);
    frag.appendChild(empty);
  }

  let lastDay = '';
  let lastUid = '';
  let lastTs = 0;

  state.messages.forEach((m) => {
    const ts = m.ts || Date.now();
    if (dayKey(ts) !== lastDay) {
      const day = document.createElement('div');
      day.className = 'day';
      day.textContent = dayLabel(ts);
      frag.appendChild(day);
      lastDay = dayKey(ts);
      lastUid = '';
    }
    const grouped = m.uid === lastUid && ts - lastTs < 5 * 60 * 1000;
    frag.appendChild(messageEl(m, m.uid === state.uid, grouped));
    lastUid = m.uid;
    lastTs = ts;
  });

  box.replaceChildren(frag);
  if (nearBottom || (isNew && last.uid === state.uid)) {
    box.scrollTop = box.scrollHeight;
  }
  state.lastMsgId = last ? last.id : '';
}

function renderPresence() {
  const n = Object.keys(state.presence || {}).length;
  els.roomMeta.textContent = n ? t('presence.online', { n }) : t('presence.alone');
}

function renderTyping() {
  const now = Date.now();
  const names = Object.entries(state.typing)
    .filter(([uid, v]) => uid !== state.uid && v && now - (v.at || 0) < 6000)
    .map(([, v]) => v.name || t('msg.someone'));

  if (!names.length) {
    els.typing.textContent = '';
    return;
  }
  const uniq = [...new Set(names)];
  els.typing.textContent = uniq.length === 1
    ? t('typing.one', { name: uniq[0] })
    : t('typing.many', { a: uniq[0], b: uniq[1] });
}

/* ---------- toasts & notifications ---------- */

function showToast(name, text) {
  const box = document.createElement('div');
  box.className = 'toast-msg';
  const strong = document.createElement('strong');
  strong.textContent = name;
  const span = document.createElement('span');
  span.textContent = text;
  box.append(strong, span);
  els.toasts.appendChild(box);
  setTimeout(() => box.classList.add('out'), 2600);
  setTimeout(() => box.remove(), 3200);
}

function refreshNotifyBtn() {
  if (!('Notification' in window)) {
    els.notifyBtn.disabled = true;
    els.notifyBtn.title = t('hint.notify.unsupported');
    return;
  }
  const on = state.notify && Notification.permission === 'granted';
  els.notifyBtn.classList.toggle('on', on);
  els.notifyBtn.title = on ? t('hint.notify.on') : t('hint.notify.off');
}

function pushNotification(name, text) {
  if (!state.notify || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  try {
    const n = new Notification(name, { body: text, tag: 'fastchat' });
    n.onclick = () => { window.focus(); n.close(); };
    setTimeout(() => n.close(), 8000);
  } catch (e) { /* notifications must never break chat */ }
}

/* ---------- lightbox ---------- */

function openLightbox(src) {
  if (!src) return;
  els.lightboxImg.src = src;
  els.lightbox.hidden = false;
}

function closeLightbox() {
  els.lightbox.hidden = true;
  els.lightboxImg.removeAttribute('src');
}

/* ---------- images ---------- */

function compressImage(file, maxSize, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('decode'));
      img.onload = () => {
        let { width, height } = img;
        const scale = Math.min(1, maxSize / Math.max(width, height));
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('compress'))),
          'image/jpeg',
          quality,
        );
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('convert'));
    reader.readAsDataURL(blob);
  });
}

async function sendImage(file) {
  if (!file || !state.db || !state.roomId) return;
  els.imageBtn.disabled = true;
  els.sendBtn.disabled = true;
  toast(t('toast.processing'));

  try {
    let blob = await compressImage(file, 1080, 0.78);
    if (blob.size > MAX_IMAGE_BYTES) blob = await compressImage(file, 700, 0.6);
    if (blob.size > MAX_IMAGE_BYTES) throw new Error(t('toast.too.large'));

    const dataUrl = await blobToDataUrl(blob);
    const msgRef = push(ref(state.db, `rooms/${state.roomId}/messages`));
    const id = msgRef.key;

    // image first, then the message, so a bubble never shows up empty
    await set(ref(state.db, `images/${id}`), dataUrl);
    await set(msgRef, {
      uid: state.uid,
      name: state.name,
      img: true,
      text: '',
      ts: serverTimestamp(),
    });
    update(ref(state.db, `roomList/${state.roomId}`), {
      last: t('preview.image'),
      lastBy: state.name,
      lastAt: serverTimestamp(),
    }).catch(() => {});
  } catch (err) {
    toast(t('toast.image.failed', { msg: err?.message || t('toast.try.again') }));
  } finally {
    els.imageBtn.disabled = false;
    els.sendBtn.disabled = false;
    els.imageInput.value = '';
  }
}

/* ---------- sending ---------- */

function autosize() {
  const ta = els.input;
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
}

function markTyping() {
  if (!state.db || !state.roomId) return;
  const tp = ref(state.db, `typing/${state.roomId}/${state.uid}`);
  set(tp, { name: state.name, at: Date.now() }).catch(() => {});
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(() => { remove(tp).catch(() => {}); }, 2600);
}

function clearTyping() {
  clearTimeout(state.typingTimer);
  if (!state.db || !state.roomId) return;
  remove(ref(state.db, `typing/${state.roomId}/${state.uid}`)).catch(() => {});
}

async function sendMessage() {
  const text = els.input.value.trim();
  if (!text || !state.db || !state.roomId) return;
  if (text.length > MAX_LEN) {
    toast(t('toast.max', { n: MAX_LEN }));
    return;
  }

  els.input.value = '';
  autosize();
  clearTyping();
  els.sendBtn.disabled = true;

  try {
    await set(push(ref(state.db, `rooms/${state.roomId}/messages`)), {
      uid: state.uid,
      name: state.name,
      text,
      ts: serverTimestamp(),
    });
    update(ref(state.db, `roomList/${state.roomId}`), {
      last: text.replace(/\s+/g, ' ').slice(0, 50),
      lastBy: state.name,
      lastAt: serverTimestamp(),
    }).catch(() => {});
  } catch (err) {
    els.input.value = text;
    autosize();
    toast(t('toast.send.failed', { msg: err?.message || t('toast.check.rules') }));
  } finally {
    els.sendBtn.disabled = false;
    els.input.focus();
  }
}

/* ---------- nickname & modals ---------- */

function applyName(name, persist = true) {
  state.name = name;
  if (persist) {
    localStorage.setItem(NAME_KEY, name);
    if (state.user) updateProfile(state.user, { displayName: name }).catch(() => {});
  }
  renderMe();
}

function openModal(id) {
  els[id].hidden = false;
}

function closeModal(id) {
  els[id].hidden = true;
}

function openSidebar() { els.app.classList.add('open'); }
function closeSidebar() { els.app.classList.remove('open'); }

/* ---------- events ---------- */

function bindUI() {
  els.authForm.addEventListener('submit', (e) => {
    e.preventDefault();
    doAuth(false);
  });

  els.registerBtn.addEventListener('click', () => doAuth(true));

  els.authLang.addEventListener('click', onToggleLang);
  els.langBtn.addEventListener('click', onToggleLang);

  els.resetBtn.addEventListener('click', async () => {
    const email = els.emailInput.value.trim();
    if (!isEmail(email)) {
      showAuthError(t('err.reset.first'));
      els.emailInput.focus();
      return;
    }
    try {
      await sendPasswordResetEmail(state.auth, email);
      showAuthError(t('reset.sent', { email }));
    } catch (err) {
      showAuthError(authErrorMessage(err));
    }
  });

  els.logoutBtn.addEventListener('click', () => {
    signOut(state.auth).catch(() => {});
  });

  els.nameForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = els.nameInput.value.trim().slice(0, 16);
    if (!v) { els.nameInput.focus(); return; }
    applyName(v);
    closeModal('nameModal');
    if (state.roomId) attachPresence();
  });

  els.randomName.addEventListener('click', () => {
    const a = getLang() === 'zh'
      ? ['路过的猫', '深夜写码人', '一颗土豆', '海边的风', '摸鱼专员', '蓝色闪电', '橘子汽水', '不困星人']
      : ['Night Owl', 'Pixel Cat', 'Little Potato', 'Sea Breeze', 'Coffee First', 'Blue Flash', 'Lemon Soda', 'Insomniac'];
    els.nameInput.value = a[Math.floor(Math.random() * a.length)] + ' ' + Math.floor(Math.random() * 90 + 10);
    els.nameInput.focus();
  });

  els.editName.addEventListener('click', () => {
    els.nameInput.value = state.name;
    openModal('nameModal');
    els.nameInput.focus();
    els.nameInput.select();
  });

  els.newRoom.addEventListener('click', () => {
    els.roomInput.value = '';
    openModal('roomModal');
    els.roomInput.focus();
  });

  els.roomForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = els.roomInput.value.trim().slice(0, 20);
    if (!name) { els.roomInput.focus(); return; }
    const id = slugify(name);
    closeModal('roomModal');
    if (!state.rooms[id]) createRoom(id, name).catch((err) => toast(t('toast.create.failed', { msg: err.message })));
    joinRoom(id);
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  els.roomList.addEventListener('click', (e) => {
    const a = e.target.closest('.room');
    if (!a) return;
    e.preventDefault();
    joinRoom(a.dataset.room);
  });

  els.openSidebar.addEventListener('click', openSidebar);
  els.scrim.addEventListener('click', closeSidebar);

  els.shareBtn.addEventListener('click', async () => {
    const url = location.href;
    try {
      await navigator.clipboard.writeText(url);
      toast(t('toast.copied'));
    } catch (err) {
      toast(url);
    }
  });

  els.notifyBtn.addEventListener('click', async () => {
    if (!('Notification' in window)) {
      toast(t('toast.notify.unsupported'));
      return;
    }
    if (state.notify && Notification.permission === 'granted') {
      state.notify = false;
      localStorage.setItem(NOTIFY_KEY, 'off');
      refreshNotifyBtn();
      toast(t('toast.notify.off'));
      return;
    }
    const perm = await Notification.requestPermission();
    state.notify = perm === 'granted';
    localStorage.setItem(NOTIFY_KEY, state.notify ? 'on' : 'off');
    refreshNotifyBtn();
    toast(state.notify ? t('toast.notify.on') : t('toast.notify.denied'));
  });

  els.imageBtn.addEventListener('click', () => els.imageInput.click());
  els.imageInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) sendImage(file);
  });

  els.lightbox.addEventListener('click', closeLightbox);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeLightbox();
  });

  els.input.addEventListener('input', () => {
    autosize();
    markTyping();
  });

  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  });

  els.composer.addEventListener('submit', (e) => {
    e.preventDefault();
    sendMessage();
  });

  window.addEventListener('hashchange', () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && id !== state.roomId && state.db) joinRoom(id);
  });

  window.addEventListener('beforeunload', () => {
    if (state.db && state.roomId && state.uid) {
      remove(ref(state.db, `presence/${state.roomId}/${state.uid}`)).catch(() => {});
    }
  });
}

boot();