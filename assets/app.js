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

/* ---------- 小工具 ---------- */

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
  return new Date(ts || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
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
  if (dayKey(d) === dayKey(today)) return '今天';
  if (dayKey(d) === dayKey(yest)) return '昨天';
  const s = d.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
  return d.getFullYear() === today.getFullYear() ? s : `${d.getFullYear()}年${s}`;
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

/* ---------- 启动 ---------- */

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
        showAuthError('进不去，检查一下数据库规则是不是已发布');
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
  document.title = '登录 · Fast Chat';
  els.emailInput.focus();
}

async function enterChat(user) {
  state.user = user;
  state.uid = user.uid;
  state.name = user.displayName || String(user.email || '我').split('@')[0];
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

/* ---------- 登录 / 注册 ---------- */

function showAuthError(msg) {
  els.authError.textContent = msg || '';
  els.authError.hidden = !msg;
}

function setAuthBusy(busy) {
  els.loginBtn.disabled = busy;
  els.registerBtn.disabled = busy;
  els.loginBtn.textContent = busy ? '处理中…' : '登录';
}

function authErrorMessage(err) {
  const code = (err && err.code) || '';
  const map = {
    'auth/invalid-email': '邮箱格式不对，要写成 name@example.com',
    'auth/missing-password': '请输入密码',
    'auth/weak-password': '密码太短了，至少 6 位',
    'auth/email-already-in-use': '这个邮箱已经注册过了，直接点「登录」',
    'auth/user-not-found': '这个邮箱还没注册，点「注册」新建',
    'auth/wrong-password': '密码不对，再试一次',
    'auth/invalid-credential': '邮箱或密码不对',
    'auth/invalid-login-credentials': '邮箱或密码不对',
    'auth/too-many-requests': '试太多次了，等几分钟再试',
    'auth/network-request-failed': '网络不通，检查一下网络',
    'auth/operation-not-allowed': '后台还没打开「邮箱/密码」登录，去 Firebase 控制台开一下',
  };
  return map[code] || ('登录失败：' + (err && err.message ? err.message : '未知错误'));
}

async function doAuth(isRegister) {
  const email = els.emailInput.value.trim();
  const password = els.passwordInput.value;

  showAuthError('');
  if (!isEmail(email)) {
    showAuthError('邮箱格式不对，要写成 name@gmail.com 这样');
    els.emailInput.focus();
    return;
  }
  if (password.length < 6) {
    showAuthError('密码至少 6 位');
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

/* ---------- 连接与在线状态 ---------- */

function setStatus(s) {
  els.statusDot.dataset.state = s;
  els.connText.textContent = s === 'online'
    ? '已连接 Firebase'
    : s === 'connecting'
      ? '连接中…'
      : '连接断开，正在重试…';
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

/* ---------- 房间 ---------- */

function watchRooms() {
  return new Promise((resolve) => {
    let first = true;
    const unsub = onValue(ref(state.db, 'roomList'), (snap) => {
      state.rooms = snap.val() || {};
      if (!state.rooms.lobby) createRoom('lobby', '大厅').catch(() => {});
      renderRooms();
      if (first) { first = false; resolve(); }
    }, () => { if (first) { first = false; resolve(); } });
    state.globalUnsubs.push(unsub);
  });
}

function roomLabel(id) {
  return id === 'lobby' ? '大厅' : id;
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
  els.roomMeta.textContent = '连接中…';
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
        const preview = m.img ? '[图片]' : (m.text || '');
        showToast(m.name || '匿名', preview);
        pushNotification(m.name || '匿名', preview);
      });
    }
    state.loadedOnce = true;
  }, (err) => {
    console.error(err);
    els.messages.replaceChildren();
    const tip = document.createElement('div');
    tip.className = 'empty';
    tip.textContent = '读不到消息，检查数据库规则有没有发布';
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

/* ---------- 渲染 ---------- */

function renderMe() {
  els.myName.textContent = state.name;
  els.myAvatar.textContent = initial(state.name);
  els.myAvatar.style.setProperty('--h', hueOf(state.name));
  renderTitle();
}

function renderTitle() {
  const name = state.rooms[state.roomId]?.name || (state.roomId ? roomLabel(state.roomId) : '');
  els.roomTitle.textContent = name || '聊天';
  document.title = name ? `${name} · Fast Chat` : 'Fast Chat · 实时聊天';
}

function renderRooms() {
  const list = Object.entries(state.rooms)
    .map(([id, r]) => ({ id, ...r }))
    .sort((a, b) => {
      if (a.id === 'lobby') return -1;
      if (b.id === 'lobby') return 1;
      return (b.lastAt || 0) - (a.lastAt || 0) || String(a.name || '').localeCompare(String(b.name || ''), 'zh');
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
      ? `${r.lastBy ? r.lastBy + '：' : ''}${r.last}`
      : '还没有人说话';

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
  img.alt = '图片';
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
    who.textContent = mine ? '我' : (m.name || '匿名');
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
    t.textContent = '这里还没有消息';
    const s = document.createElement('span');
    s.textContent = '发第一句，打个招呼吧。';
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
  els.roomMeta.textContent = n ? `${n} 人在线` : '当前只有你';
}

function renderTyping() {
  const now = Date.now();
  const names = Object.entries(state.typing)
    .filter(([uid, v]) => uid !== state.uid && v && now - (v.at || 0) < 6000)
    .map(([, v]) => v.name || '有人');

  if (!names.length) {
    els.typing.textContent = '';
    return;
  }
  const uniq = [...new Set(names)];
  els.typing.textContent = uniq.length === 1
    ? `${uniq[0]} 正在输入…`
    : `${uniq.slice(0, 2).join('、')} 正在输入…`;
}

/* ---------- 顶部弹窗 / 系统通知 ---------- */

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
    els.notifyBtn.title = '当前浏览器不支持系统通知';
    return;
  }
  const on = state.notify && Notification.permission === 'granted';
  els.notifyBtn.classList.toggle('on', on);
  els.notifyBtn.title = on ? '新消息提醒已开启' : '开启新消息提醒';
}

function pushNotification(name, text) {
  if (!state.notify || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  try {
    const n = new Notification(name, { body: text, tag: 'fastchat' });
    n.onclick = () => { window.focus(); n.close(); };
    setTimeout(() => n.close(), 8000);
  } catch (e) { /* 通知失败不影响聊天 */ }
}

/* ---------- 大图 ---------- */

function openLightbox(src) {
  if (!src) return;
  els.lightboxImg.src = src;
  els.lightbox.hidden = false;
}

function closeLightbox() {
  els.lightbox.hidden = true;
  els.lightboxImg.removeAttribute('src');
}

/* ---------- 图片 ---------- */

function compressImage(file, maxSize, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片解析失败'));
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
          (blob) => (blob ? resolve(blob) : reject(new Error('压缩失败'))),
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
    reader.onerror = () => reject(new Error('图片转换失败'));
    reader.readAsDataURL(blob);
  });
}

async function sendImage(file) {
  if (!file || !state.db || !state.roomId) return;
  els.imageBtn.disabled = true;
  els.sendBtn.disabled = true;
  toast('图片处理中…');

  try {
    let blob = await compressImage(file, 1080, 0.78);
    if (blob.size > MAX_IMAGE_BYTES) blob = await compressImage(file, 700, 0.6);
    if (blob.size > MAX_IMAGE_BYTES) throw new Error('图片太大，换一张小一点的');

    const dataUrl = await blobToDataUrl(blob);
    const msgRef = push(ref(state.db, `rooms/${state.roomId}/messages`));
    const id = msgRef.key;

    // 先写图片，再写消息，避免消息先到、图还没到
    await set(ref(state.db, `images/${id}`), dataUrl);
    await set(msgRef, {
      uid: state.uid,
      name: state.name,
      img: true,
      text: '',
      ts: serverTimestamp(),
    });
    update(ref(state.db, `roomList/${state.roomId}`), {
      last: '[图片]',
      lastBy: state.name,
      lastAt: serverTimestamp(),
    }).catch(() => {});
  } catch (err) {
    toast('图片发送失败：' + (err?.message || '请重试'));
  } finally {
    els.imageBtn.disabled = false;
    els.sendBtn.disabled = false;
    els.imageInput.value = '';
  }
}

/* ---------- 发送 ---------- */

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
    toast(`最多 ${MAX_LEN} 个字`);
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
    toast('发送失败：' + (err?.message || '检查数据库规则'));
  } finally {
    els.sendBtn.disabled = false;
    els.input.focus();
  }
}

/* ---------- 昵称 / 弹窗 ---------- */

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

/* ---------- 事件 ---------- */

function bindUI() {
  els.authForm.addEventListener('submit', (e) => {
    e.preventDefault();
    doAuth(false);
  });

  els.registerBtn.addEventListener('click', () => doAuth(true));

  els.resetBtn.addEventListener('click', async () => {
    const email = els.emailInput.value.trim();
    if (!isEmail(email)) {
      showAuthError('先填一个正确的邮箱，再点忘记密码');
      els.emailInput.focus();
      return;
    }
    try {
      await sendPasswordResetEmail(state.auth, email);
      showAuthError('重置邮件已发到 ' + email + '，去邮箱里点链接改密码');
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
    const a = ['路过的猫', '深夜写码人', '一颗土豆', '海边的卡夫卡', '摸鱼专员', '蓝色闪电', '橘子汽水', '不困星人'];
    els.nameInput.value = a[Math.floor(Math.random() * a.length)] + Math.floor(Math.random() * 90 + 10);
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
    if (!state.rooms[id]) createRoom(id, name).catch((err) => toast('创建失败：' + err.message));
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
      toast('邀请链接已复制');
    } catch (err) {
      toast(url);
    }
  });

  els.notifyBtn.addEventListener('click', async () => {
    if (!('Notification' in window)) {
      toast('当前浏览器不支持系统通知，顶部弹窗仍然可用');
      return;
    }
    if (state.notify && Notification.permission === 'granted') {
      state.notify = false;
      localStorage.setItem(NOTIFY_KEY, 'off');
      refreshNotifyBtn();
      toast('已关闭新消息提醒');
      return;
    }
    const perm = await Notification.requestPermission();
    state.notify = perm === 'granted';
    localStorage.setItem(NOTIFY_KEY, state.notify ? 'on' : 'off');
    refreshNotifyBtn();
    toast(state.notify ? '已开启：来新消息会弹通知' : '未获得授权，页面内弹窗仍然可用');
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