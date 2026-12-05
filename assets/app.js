import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getDatabase, ref, set, push, update, remove, onValue, onDisconnect,
  serverTimestamp, query, limitToLast,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';
import { firebaseConfig } from './firebase-config.js';

const NAME_KEY = 'fastchat.name';
const UID_KEY = 'fastchat.uid';
const ROOM_KEY = 'fastchat.room';
const MAX_LEN = 1000;
const HISTORY = 120;

const state = {
  db: null,
  uid: '',
  name: '',
  roomId: '',
  started: false,
  rooms: {},
  messages: [],
  presence: {},
  typing: {},
  seen: {},
  unsubs: [],
  typingTimer: null,
  lastMsgId: '',
};

const els = {};
const $ = (id) => document.getElementById(id);

/* ---------- 小工具 ---------- */

const rand = (n) => Math.random().toString(36).slice(2, 2 + n);

function getUid() {
  let uid = localStorage.getItem(UID_KEY);
  if (!uid) {
    uid = 'u' + Date.now().toString(36) + rand(4);
    localStorage.setItem(UID_KEY, uid);
  }
  return uid;
}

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

function toast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { els.toast.hidden = true; }, 2400);
}

/* ---------- 启动 ---------- */

function cacheEls() {
  ['setup', 'app', 'scrim', 'sidebar', 'myAvatar', 'myName', 'editName', 'statusDot',
    'newRoom', 'roomList', 'connText', 'openSidebar', 'roomTitle', 'roomMeta', 'typing',
    'shareBtn', 'messages', 'composer', 'input', 'sendBtn', 'nameModal', 'nameForm',
    'nameInput', 'randomName', 'roomModal', 'roomForm', 'roomInput', 'toast']
    .forEach((id) => { els[id] = $(id); });
}

function isConfigured() {
  return Boolean(firebaseConfig && firebaseConfig.apiKey && firebaseConfig.databaseURL);
}

function boot() {
  cacheEls();
  bindUI();
  state.uid = getUid();

  if (!isConfigured()) {
    els.setup.hidden = false;
    els.app.hidden = true;
    return;
  }
  els.setup.hidden = true;

  const saved = localStorage.getItem(NAME_KEY) || '';
  if (saved) {
    applyName(saved, false);
    start();
  } else {
    openModal('nameModal');
    els.nameInput.focus();
  }
}

async function start() {
  els.app.hidden = false;
  const app = initializeApp(firebaseConfig);
  state.db = getDatabase(app);
  state.started = true;

  setStatus('connecting');
  watchConnection();

  const fromHash = decodeURIComponent(location.hash.slice(1));
  const room = fromHash || localStorage.getItem(ROOM_KEY) || 'lobby';

  // 先等房间列表到位，避免深链进房时把别人的房间名覆盖掉
  await Promise.race([watchRooms(), new Promise((r) => setTimeout(r, 2500))]);
  joinRoom(room);

  setInterval(() => {
    if (Object.keys(state.typing).length) renderTyping();
  }, 2000);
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
  onValue(ref(state.db, '.info/connected'), (snap) => {
    const online = snap.val() === true;
    setStatus(online ? 'online' : 'offline');
    if (online) attachPresence();
  });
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
    onValue(ref(state.db, 'roomList'), (snap) => {
      state.rooms = snap.val() || {};
      if (!state.rooms.lobby) createRoom('lobby', '大厅').catch(() => {});
      renderRooms();
      if (first) { first = false; resolve(); }
    });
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
    snap.forEach((child) => { list.push({ id: child.key, ...child.val() }); });
    list.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    state.messages = list;
    state.seen[id] = Date.now();
    renderMessages();
    renderRooms();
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

  if (state.db && state.roomId) {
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
  bubble.className = 'bubble';
  bubble.textContent = m.text || '';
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
  if (persist) localStorage.setItem(NAME_KEY, name);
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
  els.nameForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = els.nameInput.value.trim().slice(0, 16);
    if (!v) { els.nameInput.focus(); return; }
    applyName(v);
    closeModal('nameModal');
    if (!state.started) start();
    else attachPresence();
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
    if (state.db && state.roomId) {
      remove(ref(state.db, `presence/${state.roomId}/${state.uid}`)).catch(() => {});
    }
  });
}

boot();
