/**
 * Fast Chat — client logic
 * Firebase Realtime Database + Email/Password Auth.
 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getDatabase,
  ref,
  onValue,
  onChildAdded,
  push,
  set,
  update,
  remove,
  get,
  onDisconnect,
  serverTimestamp,
  query,
  limitToLast,
  orderByChild,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';

import { firebaseConfig } from './firebase-config.js';
import { t, initLang, getLang, setLang, applyI18n } from './i18n.js?v=6';

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

const configured = firebaseConfig && firebaseConfig.databaseURL && firebaseConfig.apiKey;

let app = null;
let db = null;
let auth = null;

if (configured) {
  app = initializeApp(firebaseConfig);
  db = getDatabase(app);
  auth = getAuth(app);
}

const els = {};
const state = {
  user: null,
  roomId: null,
  rooms: {},
  messages: {},
  typing: {},
  presence: {},
  status: 'connecting',
  unsubRooms: null,
  unsubMessages: null,
  unsubTyping: null,
  unsubPresence: null,
  unsubStatus: null,
  typingTimer: null,
  lastTypingSent: 0,
  seenCount: 0,
  sending: false,
};

const MAX_CHARS = 1000;
const MAX_IMAGE_CHARS = 900000;
const BUBBLE_LIMIT = 200;

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

function $(id) {
  return document.getElementById(id);
}

function cacheEls() {
  [
    'setup', 'authView', 'authForm', 'emailInput', 'passwordInput', 'authError',
    'loginBtn', 'registerBtn', 'resetBtn', 'authSettings', 'settingsBtn', 'app', 'scrim',
    'sidebar', 'myAvatar', 'myName', 'editName', 'logoutBtn', 'statusDot',
    'newRoom', 'roomList', 'connText', 'openSidebar', 'roomTitle', 'roomMeta', 'typing',
    'notifyBtn', 'shareBtn', 'messages', 'composer', 'input', 'sendBtn', 'imageBtn',
    'imageInput', 'toasts', 'lightbox', 'lightboxImg', 'nameModal', 'nameForm', 'nameInput',
    'randomName', 'roomModal', 'roomForm', 'roomInput', 'toast',
    'settingsModal', 'setLangEn', 'setLangZh',
  ].forEach((id) => { els[id] = $(id); });
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only http(s) URLs are rendered as images. */
function safeUrl(u) {
  return typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '';
}

/** Turn a base64 payload into a data URL, refusing anything that is not an image. */
function imageSrc(b64) {
  if (!b64 || typeof b64 !== 'string') return '';
  if (b64.startsWith('data:image/')) return safeDataUrl(b64);
  if (b64.startsWith('/9j/')) return 'data:image/jpeg;base64,' + b64;
  if (b64.startsWith('iVBOR')) return 'data:image/png;base64,' + b64;
  if (b64.startsWith('R0lGOD')) return 'data:image/gif;base64,' + b64;
  if (b64.startsWith('UklGR')) return 'data:image/webp;base64,' + b64;
  return '';
}

function safeDataUrl(u) {
  return /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : '';
}

function initial(name) {
  const s = String(name || '?').trim();
  return s ? s[0].toUpperCase() : '?';
}

function avatarColor(seed) {
  let h = 0;
  for (const ch of String(seed || 'x')) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 62% 46%)`;
}

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(getLang() === 'zh' ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit' });
}

function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function fmtDay(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const y = new Date(now.getTime() - 86400000);
  if (dayKey(ts) === dayKey(now.getTime())) return t('day.today');
  if (dayKey(ts) === dayKey(y.getTime())) return t('day.yesterday');
  return d.toLocaleDateString(getLang() === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric' });
}

function randomName() {
  const pool = ['Nova', 'Echo', 'Pippin', 'Juno', 'Milo', 'Sora', 'Atlas', 'Luna', 'Kai', 'Iris'];
  const suffix = Math.floor(10 + Math.random() * 90);
  return `${pool[Math.floor(Math.random() * pool.length)]}${suffix}`;
}

function toast(msg, ms = 2200) {
  clearTimeout(state.toastTimer);
  els.toast.textContent = msg;
  els.toast.hidden = false;
  requestAnimationFrame(() => els.toast.classList.add('show'));
  state.toastTimer = setTimeout(() => {
    els.toast.classList.remove('show');
    setTimeout(() => { els.toast.hidden = true; }, 220);
  }, ms);
}

function floatToast(text, who) {
  const box = document.createElement('div');
  box.className = 'toast-item';
  box.innerHTML = `<b>${escapeHtml(who || t('msg.someone'))}</b><span>${escapeHtml(text)}</span>`;
  box.addEventListener('click', () => {
    box.remove();
    if (els.app.hidden) return;
    scrollToBottom(true);
  });
  els.toasts.appendChild(box);
  requestAnimationFrame(() => box.classList.add('show'));
  setTimeout(() => {
    box.classList.remove('show');
    setTimeout(() => box.remove(), 240);
  }, 3600);
}

function openModal(id) {
  const m = document.getElementById(id);
  if (m) m.hidden = false;
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.hidden = true;
}

/* ------------------------------------------------------------------ */
/* connection status                                                   */
/* ------------------------------------------------------------------ */

function setStatus(mode) {
  state.status = mode;
  if (els.statusDot) els.statusDot.dataset.state = mode;
  if (els.connText) {
    els.connText.dataset.i18n =
      mode === 'online' ? 'status.online' : mode === 'offline' ? 'status.offline' : 'status.connecting';
    els.connText.textContent = t(els.connText.dataset.i18n);
  }
}

/* ------------------------------------------------------------------ */
/* language                                                            */
/* ------------------------------------------------------------------ */

function updateLangUI() {
  const zh = getLang() === 'zh';
  if (els.setLangZh) els.setLangZh.className = zh ? 'primary' : 'ghost';
  if (els.setLangEn) els.setLangEn.className = zh ? 'ghost' : 'primary';
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
}

function applyLangToUi() {
  applyI18n();
  updateLangUI();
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

function onSetLang(lang) {
  if (getLang() !== lang) {
    setLang(lang);
    applyLangToUi();
  }
  closeModal('settingsModal');
}

/* ------------------------------------------------------------------ */
/* auth                                                                */
/* ------------------------------------------------------------------ */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function isEmail(v) {
  return EMAIL_RE.test(String(v || '').trim());
}

function authError(msg) {
  if (!msg) {
    els.authError.hidden = true;
    els.authError.textContent = '';
    return;
  }
  els.authError.hidden = false;
  els.authError.textContent = msg;
}

function authMessage(code) {
  const map = {
    'auth/invalid-email': 'err.invalid.email',
    'auth/missing-password': 'err.missing.password',
    'auth/weak-password': 'err.weak.password',
    'auth/email-already-in-use': 'err.email.in.use',
    'auth/user-not-found': 'err.user.notfound',
    'auth/wrong-password': 'err.wrong.password',
    'auth/invalid-credential': 'err.invalid.credential',
    'auth/too-many-requests': 'err.too.many',
    'auth/network-request-failed': 'err.network',
    'auth/operation-not-allowed': 'err.not.allowed',
  };
  return map[code] ? t(map[code]) : t('err.signin.failed', { msg: t('err.unknown') });
}

function setAuthBusy(busy, which) {
  els.loginBtn.disabled = busy;
  els.registerBtn.disabled = busy;
  els.resetBtn.disabled = busy;
  if (busy) {
    els.authForm.dataset.busy = which;
    if (which === 'signin') els.loginBtn.textContent = t('btn.signin.busy');
    if (which === 'create') els.registerBtn.textContent = t('btn.signin.busy');
    if (which === 'reset') els.resetBtn.textContent = t('btn.signin.busy');
  } else {
    els.authForm.dataset.busy = '';
    els.loginBtn.textContent = t('btn.signin');
    els.registerBtn.textContent = t('btn.create');
    els.resetBtn.textContent = t('btn.forgot');
  }
}

async function doSignIn() {
  const email = els.emailInput.value.trim();
  const password = els.passwordInput.value;
  if (!isEmail(email)) { authError(t('err.email.format')); return; }
  if (!password) { authError(t('err.missing.password')); return; }
  authError('');
  setAuthBusy(true, 'signin');
  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    authError(authMessage(err.code));
  } finally {
    setAuthBusy(false);
  }
}

async function doRegister() {
  const email = els.emailInput.value.trim();
  const password = els.passwordInput.value;
  if (!isEmail(email)) { authError(t('err.email.format')); return; }
  if (password.length < 6) { authError(t('err.password.length')); return; }
  authError('');
  setAuthBusy(true, 'create');
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    const fallback = email.split('@')[0].slice(0, 16) || randomName();
    await updateProfile(cred.user, { displayName: fallback });
    try { localStorage.setItem('fastchat.name', fallback); } catch (e) { /* ignore */ }
  } catch (err) {
    authError(authMessage(err.code));
  } finally {
    setAuthBusy(false);
  }
}

async function doReset() {
  const email = els.emailInput.value.trim();
  if (!isEmail(email)) { authError(t('err.reset.first')); return; }
  authError('');
  setAuthBusy(true, 'reset');
  try {
    await sendPasswordResetEmail(auth, email);
    authError(t('reset.sent', { email }));
  } catch (err) {
    authError(authMessage(err.code));
  } finally {
    setAuthBusy(false);
  }
}

/* ------------------------------------------------------------------ */
/* user profile                                                        */
/* ------------------------------------------------------------------ */

function myName() {
  let saved = '';
  try { saved = localStorage.getItem('fastchat.name') || ''; } catch (e) { /* ignore */ }
  const fromAuth = state.user && state.user.displayName ? state.user.displayName : '';
  return (saved || fromAuth || randomName()).slice(0, 16);
}

function renderMe() {
  const name = myName();
  els.myName.textContent = name;
  els.myAvatar.textContent = initial(name);
  els.myAvatar.style.background = avatarColor(name);
}

async function saveName(name) {
  const clean = String(name || '').trim().slice(0, 16);
  if (!clean) return;
  try { localStorage.setItem('fastchat.name', clean); } catch (e) { /* ignore */ }
  if (state.user) {
    try { await updateProfile(state.user, { displayName: clean }); } catch (e) { /* ignore */ }
  }
  renderMe();
  if (state.roomId) {
    touchPresence(state.roomId);
    const p = ref(db, `presence/${state.roomId}/${state.user.uid}`);
    update(p, { name: clean, at: serverTimestamp() }).catch(() => {});
  }
}

/* ------------------------------------------------------------------ */
/* presence & rooms                                                    */
/* ------------------------------------------------------------------ */

function touchPresence(roomId) {
  if (!state.user || !roomId) return;
  const p = ref(db, `presence/${roomId}/${state.user.uid}`);
  set(p, { name: myName(), at: serverTimestamp() }).catch(() => {});
  onDisconnect(p).remove().catch(() => {});
}

function ensureRoom(roomId) {
  const name = roomId;
  const info = ref(db, `rooms/${roomId}/info`);
  get(info).then((snap) => {
    if (!snap.exists()) {
      set(info, {
        name,
        createdBy: myName(),
        createdAt: serverTimestamp(),
      }).catch(() => {});
      set(ref(db, `roomList/${roomId}`), {
        name,
        createdBy: myName(),
        lastAt: Date.now(),
      }).catch(() => {});
    }
  }).catch(() => {});
}

function renderRooms() {
  const ids = Object.keys(state.rooms).sort((a, b) => {
    const A = state.rooms[a] || {};
    const B = state.rooms[b] || {};
    const av = A.lastAt || 0;
    const bv = B.lastAt || 0;
    if (bv !== av) return bv - av;
    return String(A.name || a).localeCompare(String(B.name || b));
  });

  els.roomList.innerHTML = '';
  ids.forEach((id) => {
    const room = state.rooms[id] || {};
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'room-item' + (id === state.roomId ? ' active' : '');
    btn.dataset.room = id;
    const count = Object.keys(state.presence[id] || {}).length;
    btn.innerHTML = `
      <span class="room-name">${escapeHtml(room.name || id)}</span>
      <span class="room-dot" ${count ? '' : 'hidden'}></span>`;
    btn.addEventListener('click', () => joinRoom(id));
    els.roomList.appendChild(btn);
  });
}

function renderPresence() {
  if (!state.roomId) return;
  const row = state.presence[state.roomId] || {};
  const n = Object.keys(row).length;
  const online = n <= 1 ? t('presence.alone') : t('presence.online', { n });
  const room = state.rooms[state.roomId] || {};
  els.roomMeta.textContent = `${room.name || state.roomId} · ${online}`;
  const title = room.name || state.roomId;
  els.roomTitle.textContent = title;
  document.title = `${title} · Fast Chat`;
}

function renderTyping() {
  const row = state.typing[state.roomId] || {};
  const now = Date.now();
  const names = Object.values(row)
    .filter((v) => v && now - (v.at || 0) < 6000 && v.uid !== state.user.uid)
    .map((v) => v.name || t('msg.someone'));
  if (!names.length) {
    els.typing.textContent = '';
    return;
  }
  els.typing.textContent = names.length === 1
    ? t('typing.one', { name: names[0] })
    : t('typing.many', { a: names[0], b: names[1] });
}

/* ------------------------------------------------------------------ */
/* messages                                                            */
/* ------------------------------------------------------------------ */

function bubbleHtml(msg) {
  const mine = msg.uid === (state.user && state.user.uid);
  const name = msg.name || t('msg.someone');
  const img = imageSrc(msg.img) || safeUrl(msg.img);
  const text = escapeHtml(msg.text || '');
  return `
    <div class="bubble ${mine ? 'mine' : ''}" data-id="${msg.id}">
      ${mine ? '' : `<div class="bubble-name">${escapeHtml(name)}</div>`}
      ${img ? `<img class="bubble-img" src="${img}" alt="${t('alt.image')}" loading="lazy" data-full="${img}" />` : ''}
      ${text ? `<div class="bubble-text">${text}</div>` : ''}
      <div class="bubble-time">${fmtTime(msg.ts)}</div>
    </div>`;
}

function renderMessages() {
  const rows = Object.values(state.messages).sort((a, b) => (a.ts || 0) - (b.ts || 0));
  els.messages.innerHTML = '';

  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.innerHTML = `<strong>${t('empty.title')}</strong><span>${t('empty.sub')}</span>`;
    els.messages.appendChild(empty);
    return;
  }

  let lastDay = '';
  rows.forEach((m) => {
    const dk = dayKey(m.ts || Date.now());
    if (dk !== lastDay) {
      lastDay = dk;
      const div = document.createElement('div');
      div.className = 'day-sep';
      div.textContent = fmtDay(m.ts || Date.now());
      els.messages.appendChild(div);
    }
    const wrap = document.createElement('div');
    wrap.innerHTML = bubbleHtml(m);
    els.messages.appendChild(wrap.firstElementChild);
  });
  scrollToBottom(false);
}

function scrollToBottom(smooth) {
  els.messages.scrollTo({ top: els.messages.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}

function nearBottom() {
  const el = els.messages;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

function onNewMessage(msg) {
  const shouldStick = nearBottom() || msg.uid === (state.user && state.user.uid);
  const rows = Object.values(state.messages).sort((a, b) => (a.ts || 0) - (b.ts || 0));
  els.messages.innerHTML = '';
  if (!rows.length) return renderMessages();
  let lastDay = '';
  rows.forEach((m) => {
    const dk = dayKey(m.ts || Date.now());
    if (dk !== lastDay) {
      lastDay = dk;
      const div = document.createElement('div');
      div.className = 'day-sep';
      div.textContent = fmtDay(m.ts || Date.now());
      els.messages.appendChild(div);
    }
    const wrap = document.createElement('div');
    wrap.innerHTML = bubbleHtml(m);
    els.messages.appendChild(wrap.firstElementChild);
  });
  if (shouldStick) scrollToBottom(true);
}

/* ------------------------------------------------------------------ */
/* room switching                                                      */
/* ------------------------------------------------------------------ */

function stopMessages() {
  if (state.unsubMessages) { state.unsubMessages(); state.unsubMessages = null; }
  if (state.unsubTyping) { state.unsubTyping(); state.unsubTyping = null; }
  if (state.unsubPresence) { state.unsubPresence(); state.unsubPresence = null; }
}

function joinRoom(roomId) {
  if (!roomId) return;
  if (state.roomId && state.user) {
    const old = ref(db, `presence/${state.roomId}/${state.user.uid}`);
    remove(old).catch(() => {});
    remove(ref(db, `typing/${state.roomId}/${state.user.uid}`)).catch(() => {});
  }

  state.roomId = roomId;
  state.messages = {};
  state.typing = {};
  try { localStorage.setItem('fastchat.room', roomId); } catch (e) { /* ignore */ }
  if (location.hash.slice(1) !== roomId) history.replaceState(null, '', '#' + roomId);

  ensureRoom(roomId);
  renderRooms();
  renderPresence();
  stopMessages();

  const msgsQ = query(ref(db, `rooms/${roomId}/messages`), limitToLast(BUBBLE_LIMIT));
  state.unsubMessages = onChildAdded(msgsQ, (snap) => {
    const val = snap.val() || {};
    const msg = {
      id: snap.key,
      uid: val.uid,
      name: val.name,
      text: val.text || '',
      img: val.img || '',
      ts: val.ts || Date.now(),
    };
    const isNew = !state.messages[msg.id];
    state.messages[msg.id] = msg;
    if (isNew) {
      onNewMessage(msg);
      if (msg.uid !== (state.user && state.user.uid)) {
        if (!nearBottom()) floatToast(msg.img ? t('preview.image') : msg.text, msg.name);
        notifySystem(msg);
      }
    }
  }, (err) => {
    toast(t('err.load.messages'));
  });

  state.unsubTyping = onValue(ref(db, `typing/${roomId}`), (snap) => {
    state.typing[roomId] = snap.val() || {};
    renderTyping();
  });

  state.unsubPresence = onValue(ref(db, `presence/${roomId}`), (snap) => {
    state.presence[roomId] = snap.val() || {};
    renderRooms();
    renderPresence();
  });

  touchPresence(roomId);
  els.scrim.classList.remove('show');
  els.sidebar.classList.remove('open');
  setTimeout(() => els.input.focus(), 80);
}

/* ------------------------------------------------------------------ */
/* notifications                                                       */
/* ------------------------------------------------------------------ */

function notifyEnabled() {
  try { return localStorage.getItem('fastchat.notify') === 'on'; } catch (e) { return false; }
}

function refreshNotifyBtn() {
  if (!els.notifyBtn) return;
  const on = notifyEnabled() && typeof Notification !== 'undefined' && Notification.permission === 'granted';
  els.notifyBtn.classList.toggle('on', on);
  els.notifyBtn.title = on ? t('hint.notify.on') : t('hint.notify.off');
  els.notifyBtn.dataset.i18nTitle = on ? 'hint.notify.on' : 'hint.notify.off';
}

function notifySystem(msg) {
  if (!notifyEnabled()) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && !document.hidden) return;
  try {
    const n = new Notification(msg.name || t('msg.someone'), {
      body: msg.img ? t('preview.image') : (msg.text || ''),
      tag: 'fastchat-' + (state.roomId || ''),
    });
    n.onclick = () => { window.focus(); n.close(); };
  } catch (e) { /* ignore */ }
}

/* ------------------------------------------------------------------ */
/* images                                                              */
/* ------------------------------------------------------------------ */

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('decode failed'));
      img.onload = () => {
        const draw = (maxSide, quality) => {
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          return canvas.toDataURL('image/jpeg', quality);
        };

        let out = draw(1080, 0.78);
        if (out.length > 620000) out = draw(700, 0.6);
        if (out.length > MAX_IMAGE_CHARS) {
          reject(new Error('too large'));
          return;
        }
        resolve(out);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function sendImage(file) {
  if (!file || state.sending) return;
  if (!/^image\//.test(file.type)) return;
  state.sending = true;
  toast(t('toast.processing'), 6000);
  try {
    const dataUrl = await compressImage(file);
    await pushMessage({ text: '', img: dataUrl });
  } catch (err) {
    toast(err && err.message === 'too large' ? t('toast.too.large') : t('toast.image.failed', { msg: (err && err.message) || t('toast.try.again') }));
  } finally {
    state.sending = false;
    els.imageInput.value = '';
  }
}

/* ------------------------------------------------------------------ */
/* sending                                                             */
/* ------------------------------------------------------------------ */

async function pushMessage(payload) {
  if (!state.roomId || !state.user) return;
  const roomId = state.roomId;
  const msg = {
    uid: state.user.uid,
    name: myName(),
    text: (payload.text || '').slice(0, MAX_CHARS),
    img: payload.img || '',
    ts: Date.now(),
  };
  const listRef = ref(db, `rooms/${roomId}/messages`);
  const newRef = push(listRef);
  try {
    await set(newRef, msg);
    update(ref(db, `roomList/${roomId}`), {
      name: (state.rooms[roomId] && state.rooms[roomId].name) || roomId,
      last: msg.img ? t('preview.image') : msg.text.slice(0, 40),
      lastBy: msg.name,
      lastAt: Date.now(),
    }).catch(() => {});
  } catch (err) {
    toast(t('toast.send.failed', { msg: (err && err.message) || t('toast.check.rules') }));
  }
}

async function sendText() {
  const text = els.input.value.replace(/\s+$/, '');
  if (!text) return;
  if (text.length > MAX_CHARS) { toast(t('toast.max', { n: MAX_CHARS })); return; }
  els.input.value = '';
  autoGrow();
  await pushMessage({ text });
  clearTyping();
}

/* ------------------------------------------------------------------ */
/* typing indicator                                                    */
/* ------------------------------------------------------------------ */

function autoGrow() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(140, els.input.scrollHeight) + 'px';
}

function pingTyping() {
  if (!state.roomId || !state.user) return;
  const now = Date.now();
  if (now - state.lastTypingSent < 1800) return;
  state.lastTypingSent = now;
  const p = ref(db, `typing/${state.roomId}/${state.user.uid}`);
  set(p, { name: myName(), at: now, uid: state.user.uid }).catch(() => {});
  onDisconnect(p).remove().catch(() => {});
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(clearTyping, 5000);
}

function clearTyping() {
  state.lastTypingSent = 0;
  if (!state.roomId || !state.user) return;
  remove(ref(db, `typing/${state.roomId}/${state.user.uid}`)).catch(() => {});
}

/* ------------------------------------------------------------------ */
/* ui wiring                                                           */
/* ------------------------------------------------------------------ */

function bindUI() {
  els.authForm.addEventListener('submit', (e) => {
    e.preventDefault();
    doSignIn();
  });
  els.registerBtn.addEventListener('click', doRegister);
  els.resetBtn.addEventListener('click', doReset);

  els.settingsBtn.addEventListener('click', () => openModal('settingsModal'));
  els.authSettings.addEventListener('click', () => openModal('settingsModal'));
  els.setLangEn.addEventListener('click', () => onSetLang('en'));
  els.setLangZh.addEventListener('click', () => onSetLang('zh'));

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  document.querySelectorAll('.modal').forEach((m) => {
    m.addEventListener('click', (e) => { if (e.target === m) m.hidden = true; });
  });

  els.editName.addEventListener('click', () => {
    els.nameInput.value = myName();
    openModal('nameModal');
  });

  els.nameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveName(els.nameInput.value);
    closeModal('nameModal');
  });

  els.randomName.addEventListener('click', () => {
    els.nameInput.value = randomName();
  });

  els.logoutBtn.addEventListener('click', () => {
    if (state.roomId && state.user) {
      remove(ref(db, `presence/${state.roomId}/${state.user.uid}`)).catch(() => {});
    }
    signOut(auth).catch(() => {});
  });

  els.newRoom.addEventListener('click', () => {
    els.roomInput.value = '';
    openModal('roomModal');
    setTimeout(() => els.roomInput.focus(), 60);
  });

  els.roomForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = els.roomInput.value.trim().replace(/[#./$\[\]]/g, '').slice(0, 20);
    if (!raw) return;
    const id = raw.toLowerCase().replace(/\s+/g, '-');
    try {
      await set(ref(db, `roomList/${id}`), {
        name: raw,
        createdBy: myName(),
        lastAt: Date.now(),
      });
      closeModal('roomModal');
      joinRoom(id);
    } catch (err) {
      toast(t('toast.create.failed', { msg: (err && err.message) || '?' }));
    }
  });

  els.composer.addEventListener('submit', (e) => {
    e.preventDefault();
    sendText();
  });

  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendText();
    }
  });

  els.input.addEventListener('input', () => {
    autoGrow();
    pingTyping();
  });

  els.imageBtn.addEventListener('click', () => els.imageInput.click());
  els.imageInput.addEventListener('change', () => {
    const file = els.imageInput.files && els.imageInput.files[0];
    if (file) sendImage(file);
  });

  els.notifyBtn.addEventListener('click', async () => {
    if (typeof Notification === 'undefined') {
      toast(t('toast.notify.unsupported'));
      return;
    }
    if (notifyEnabled() && Notification.permission === 'granted') {
      try { localStorage.setItem('fastchat.notify', 'off'); } catch (e) { /* ignore */ }
      refreshNotifyBtn();
      toast(t('toast.notify.off'));
      return;
    }
    const perm = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    if (perm === 'granted') {
      try { localStorage.setItem('fastchat.notify', 'on'); } catch (e) { /* ignore */ }
      toast(t('toast.notify.on'));
    } else {
      toast(t('toast.notify.denied'));
    }
    refreshNotifyBtn();
  });

  els.shareBtn.addEventListener('click', async () => {
    const url = location.origin + location.pathname + '#' + (state.roomId || '');
    try {
      await navigator.clipboard.writeText(url);
      toast(t('toast.copied'));
    } catch (e) {
      toast(url, 4000);
    }
  });

  els.openSidebar.addEventListener('click', () => {
    els.sidebar.classList.add('open');
    els.scrim.classList.add('show');
  });

  els.scrim.addEventListener('click', () => {
    els.sidebar.classList.remove('open');
    els.scrim.classList.remove('show');
  });

  els.messages.addEventListener('click', (e) => {
    const img = e.target.closest('.bubble-img');
    if (!img) return;
    const full = img.dataset.full;
    if (!full) return;
    els.lightboxImg.src = full;
    els.lightbox.hidden = false;
  });

  els.lightbox.addEventListener('click', () => {
    els.lightbox.hidden = true;
    els.lightboxImg.src = '';
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      els.lightbox.hidden = true;
      els.lightboxImg.src = '';
      document.querySelectorAll('.modal').forEach((m) => { m.hidden = true; });
    }
  });

  window.addEventListener('hashchange', () => {
    const id = location.hash.slice(1);
    if (id && id !== state.roomId) joinRoom(id);
  });
}

/* ------------------------------------------------------------------ */
/* auth state                                                          */
/* ------------------------------------------------------------------ */

function showApp(user) {
  state.user = user;
  els.authView.hidden = true;
  els.app.hidden = false;
  renderMe();

  if (state.unsubRooms) state.unsubRooms();
  state.unsubRooms = onValue(ref(db, 'roomList'), (snap) => {
    state.rooms = snap.val() || {};
    renderRooms();
  }, () => {
    toast(t('err.get.in'));
  });

  const wanted = location.hash.slice(1)
    || (() => { try { return localStorage.getItem('fastchat.room'); } catch (e) { return ''; } })()
    || 'lobby';
  joinRoom(wanted);

  const connectedRef = ref(db, '.info/connected');
  if (state.unsubStatus) state.unsubStatus();
  state.unsubStatus = onValue(connectedRef, (snap) => {
    const ok = snap.val() === true;
    setStatus(ok ? 'online' : 'offline');
    if (ok && state.roomId) touchPresence(state.roomId);
  });
}

function showAuth() {
  state.user = null;
  stopMessages();
  if (state.unsubRooms) { state.unsubRooms(); state.unsubRooms = null; }
  if (state.unsubStatus) { state.unsubStatus(); state.unsubStatus = null; }
  state.roomId = null;
  state.messages = {};
  els.app.hidden = true;
  els.authView.hidden = false;
  document.title = t('title.login');
  authError('');
  els.passwordInput.value = '';
  setAuthBusy(false);
}

/* ------------------------------------------------------------------ */
/* start                                                               */
/* ------------------------------------------------------------------ */

function boot() {
  cacheEls();
  initLang();
  applyI18n();
  updateLangUI();
  bindUI();

  if (!configured) {
    els.setup.hidden = false;
    return;
  }

  els.authView.hidden = false;
  document.title = t('title.login');

  onAuthStateChanged(auth, (user) => {
    if (user) showApp(user);
    else showAuth();
  });
}

boot();
