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

function hueOf(s) {
  let h = 0;
  for (const ch of String(s || '?')) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

function initial(s) {
  const t = String(s || '?').trim();
  return (t.charAt(0) || '?').toUpperCase();
}

function fmtTime(ts) {
  return new Date(ts || Date.now()).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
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
  if (dayKey(d) === dayKey(today)) return 'Today';
  if (dayKey(d) === dayKey(yest)) return 'Yesterday';
  const s = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  return d.getFullYear() === today.getFullYear() ? s : `${s}, ${d.getFullYear()}`;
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
    'loginBtn', 'registerBtn', 'resetBtn', 'app', 'scrim', 'sidebar', 'myAvatar',
    'myName', 'editName', 'logoutBtn', 'statusDot', 'newRoom', 'roomList', 'connText',
    'openSidebar', 'roomTitle', 'roomMeta', 'typing', 'shareBtn', 'notifyBtn',
    'messages', 'composer', 'input', 'sendBtn', 'imageBtn', 'imageInput', 'toasts',
    'lightbox', 'lightboxImg', 'nameModal', 'nameForm', 'nameInput', 'randomName',
    'roomModal', 'roomForm', 'roomInput', 'toast']
    .forEach((id) => { els[id] = $(id); });
}

function isConfigured() {
  return Boolean(firebaseConfig && firebaseConfig.apiKey && firebaseConfig.databaseURL);
}

function boot() {
  cacheEls();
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
        showAuthError('Could not get in — check that the database rules are published.');
      });
    } else {
      showAuth();
    }
  });
}

function showAuth() {
  stopChat();
  els.app.hidden = true;
  els.authView.hidden = false;
  els.setup.hidden = true;
  els.passwordInput.value = '';
  setAuthBusy(false);
  document.title = 'Sign in · Fast Chat';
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
  els.loginBtn.textContent = busy ? 'Working…' : 'Sign in';
}

function authErrorMessage(err) {
  const code = (err && err.code) || '';
  const map = {
    'auth/invalid-email': 'That email address looks wrong. Use name@example.com',
    'auth/missing-password': 'Please enter your password',
    'auth/weak-password': 'Password is too short — at least 6 characters',
    'auth/email-already-in-use': 'This email is already registered — just hit “Sign in”',
    'auth/user-not-found': 'No account for this email yet — hit “Create account”',
    'auth/wrong-password': 'Wrong password, try again',
    'auth/invalid-credential': 'Email or password is incorrect',
    'auth/invalid-login-credentials': 'Email or password is incorrect',
    'auth/too-many-requests': 'Too many attempts — wait a few minutes',
    'auth/network-request-failed': 'Network problem — check your connection',
    'auth/operation-not-allowed': 'Email/Password sign-in is not enabled in the Firebase console yet',
  };
  return map[code] || ('Sign-in failed: ' + (err && err.message ? err.message : 'unknown error'));
}

async function doAuth(isRegister) {
  const email = els.emailInput.value.trim();
  const password = els.passwordInput.value;

  showAuthError('');
  if (!isEmail(email)) {
    showAuthError('Enter a valid email address, e.g. name@gmail.com');
    els.emailInput.focus();
    return;
  }
  if (password.length < 6) {
    showAuthError('Password must be at least 6 characters');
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
  els.statusDot.dataset.state = s;
  els.connText.textContent = s === 'online'
    ? 'Connected to Firebase'
    : s === 'connecting'
      ? 'Connecting…'
      : 'Disconnected — reconnecting…';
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
  const t = ref(state.db, `typing/${room}/${state.uid}`);
  try {
    await onDisconnect(p).remove();
    await onDisconnect(t).remove();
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

function roomLabel(id) {
  return id === 'lobby' ? 'Lobby' : id;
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

  if (!state.rooms[id]) createRoom(id, roomLabel(id)).catch(() => {});

  els.messages.replaceChildren();
  els.roomMeta.textContent = 'Connecting…';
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
        const preview = m.img ? '[Image]' : (m.text || '');
        showToast(m.name || 'Someone', preview);
        pushNotification(m.name || 'Someone', preview);
      });
    }
    state.loadedOnce = true;
  }, (err) => {
    console.error(err);
    els.messages.replaceChildren();
    const tip = document.createElement('div');
    tip.className = 'empty';
    tip.textContent = 'Could not load messages — check that the database rules are published.';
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
  const name = state.rooms[state.roomId]?.name || (state.roomId ? roomLabel(state.roomId) : '');
  els.roomTitle.textContent = name || 'Chat';
  document.title = name ? `${name} · Fast Chat` : 'Fast Chat · Live chat';
}

function renderRooms() {
  const list = Object.entries(state.rooms)
    .map(([id, r]) => ({ id, ...r }))
    .sort((a, b) => {
      if (a.id === 'lobby') return -1;
      if (b.id === 'lobby') return 1;
      return (b.lastAt || 0) - (a.lastAt || 0) || String(a.name || '').localeCompare(String(b.name || ''), 'en');
    });

  if (state.roomId && !list.some((r) => r.id === state.roomId)) {
    list.unshift({ id: state.roomId, name: roomLabel(state.roomId) });
  }

  const frag = document.createDocumentFragment();
  list.forEach((r) => {
    const a = document.createElement('a');
    a.className = 'room' + (r.id === state.roomId ? ' active' : '');
    a.href = '#' + encodeURIComponent(r.id);
    a.dataset.room = r.id;

    const name = document.createElement('strong');
    name.textContent = r.name || roomLabel(r.id);

    const time = document.createElement('span');
    time.className = 'room-time';
    time.textContent = r.lastAt ? fmtTime(r.lastAt) : '';

    const prev = document.createElement('span');
    prev.className = 'room-prev';
    prev.textContent = r.last
      ? `${r.lastBy ? r.lastBy + ': ' : ''}${r.last}`
      : 'No messages yet';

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
  img.alt = 'Image';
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
    who.textContent = mine ? 'You' : (m.name || 'Someone');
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
    const t = document.createElement('strong');
    t.textContent = 'No messages yet';
    const s = document.createElement('span');
    s.textContent = 'Be the first to say hi.';
    empty.append(t, s);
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
  els.roomMeta.textContent = n ? `${n} online` : 'Just you here';
}

function renderTyping() {
  const now = Date.now();
  const names = Object.entries(state.typing)
    .filter(([uid, v]) => uid !== state.uid && v && now - (v.at || 0) < 6000)
    .map(([, v]) => v.name || 'Someone');

  if (!names.length) {
    els.typing.textContent = '';
    return;
  }
  const uniq = [...new Set(names)];
  els.typing.textContent = uniq.length === 1
    ? `${uniq[0]} is typing…`
    : `${uniq.slice(0, 2).join(', ')} are typing…`;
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
    els.notifyBtn.title = 'This browser does not support notifications';
    return;
  }
  const on = state.notify && Notification.permission === 'granted';
  els.notifyBtn.classList.toggle('on', on);
  els.notifyBtn.title = on ? 'New-message alerts on' : 'Turn on new-message alerts';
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
    reader.onerror = () => reject(new Error('Could not read the image'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode the image'));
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
          (blob) => (blob ? resolve(blob) : reject(new Error('Compression failed'))),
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
    reader.onerror = () => reject(new Error('Could not convert the image'));
    reader.readAsDataURL(blob);
  });
}

async function sendImage(file) {
  if (!file || !state.db || !state.roomId) return;
  els.imageBtn.disabled = true;
  els.sendBtn.disabled = true;
  toast('Processing image…');

  try {
    let blob = await compressImage(file, 1080, 0.78);
    if (blob.size > MAX_IMAGE_BYTES) blob = await compressImage(file, 700, 0.6);
    if (blob.size > MAX_IMAGE_BYTES) throw new Error('Image is too large — try a smaller one');

    const dataUrl = await blobToDataUrl(blob);
    const msgRef = push(ref(state.db, `rooms/${state.roomId}/messages`));
    const id = msgRef.key;

    // write the image first, then the message, so the message never shows an empty bubble
    await set(ref(state.db, `images/${id}`), dataUrl);
    await set(msgRef, {
      uid: state.uid,
      name: state.name,
      img: true,
      text: '',
      ts: serverTimestamp(),
    });
    update(ref(state.db, `roomList/${state.roomId}`), {
      last: '[Image]',
      lastBy: state.name,
      lastAt: serverTimestamp(),
    }).catch(() => {});
  } catch (err) {
    toast('Image send failed: ' + (err?.message || 'please try again'));
  } finally {
    els.imageBtn.disabled = false;
    els.sendBtn.disabled = false;
    els.imageInput.value = '';
  }
}

/* ---------- sending ---------- */

function autosize() {
  const t = els.input;
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 140) + 'px';
}

function markTyping() {
  if (!state.db || !state.roomId) return;
  const t = ref(state.db, `typing/${state.roomId}/${state.uid}`);
  set(t, { name: state.name, at: Date.now() }).catch(() => {});
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(() => { remove(t).catch(() => {}); }, 2600);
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
    toast(`Up to ${MAX_LEN} characters`);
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
    toast('Send failed: ' + (err?.message || 'check the database rules'));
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

  els.resetBtn.addEventListener('click', async () => {
    const email = els.emailInput.value.trim();
    if (!isEmail(email)) {
      showAuthError('Type a valid email first, then tap “Forgot password?”');
      els.emailInput.focus();
      return;
    }
    try {
      await sendPasswordResetEmail(state.auth, email);
      showAuthError('Reset link sent to ' + email + ' — open it to set a new password.');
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
    const a = ['Night Owl', 'Pixel Cat', 'Little Potato', 'Sea Breeze', 'Coffee First', 'Blue Flash', 'Lemon Soda', 'Insomniac'];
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
    if (!state.rooms[id]) createRoom(id, name).catch((err) => toast('Could not create room: ' + err.message));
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
      toast('Invite link copied');
    } catch (err) {
      toast(url);
    }
  });

  els.notifyBtn.addEventListener('click', async () => {
    if (!('Notification' in window)) {
      toast('This browser does not support system notifications; in-page toasts still work');
      return;
    }
    if (state.notify && Notification.permission === 'granted') {
      state.notify = false;
      localStorage.setItem(NOTIFY_KEY, 'off');
      refreshNotifyBtn();
      toast('New-message alerts off');
      return;
    }
    const perm = await Notification.requestPermission();
    state.notify = perm === 'granted';
    localStorage.setItem(NOTIFY_KEY, state.notify ? 'on' : 'off');
    refreshNotifyBtn();
    toast(state.notify ? 'Alerts on — you will be notified of new messages' : 'Permission denied — in-page toasts still work');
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