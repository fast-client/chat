/**
 * Fast Chat — auto cleanup.
 * Deletes chat messages older than 20 days.
 * Runs once after sign-in, then at most once per hour (per browser).
 */

import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getDatabase,
  ref,
  query,
  orderByChild,
  endAt,
  get,
  remove,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { firebaseConfig } from './firebase-config.js';
import { ROOMS } from './rooms.js';

const KEEP_DAYS = 20;
const KEEP_MS = KEEP_DAYS * 24 * 60 * 60 * 1000;
const BATCH = 400;
const HOUR = 60 * 60 * 1000;
const STAMP_KEY = 'fastchat.pruned';

if (firebaseConfig && firebaseConfig.databaseURL) {
  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  const db = getDatabase(app);
  const auth = getAuth(app);

  function lastRun() {
    try { return Number(localStorage.getItem(STAMP_KEY) || 0) || 0; } catch (e) { return 0; }
  }

  function markRun(t) {
    try { localStorage.setItem(STAMP_KEY, String(t)); } catch (e) { /* ignore */ }
  }

  async function pruneRoom(roomId, cutoff) {
    const q = query(ref(db, `rooms/${roomId}/messages`), orderByChild('ts'), endAt(cutoff));
    const snap = await get(q);
    if (!snap.exists()) return 0;
    const jobs = [];
    snap.forEach((child) => {
      if (jobs.length >= BATCH) return;
      const ts = child.child('ts').val();
      if (!ts || ts < cutoff) jobs.push(remove(child.ref));
    });
    if (!jobs.length) return 0;
    await Promise.all(jobs);
    return jobs.length;
  }

  let running = false;

  async function roomIds() {
    const ids = new Set((Array.isArray(ROOMS) ? ROOMS : []).map((r) => r && r.id).filter(Boolean));
    try {
      const snap = await get(ref(db, 'roomList'));
      const list = snap.val() || {};
      Object.keys(list).forEach((id) => ids.add(id));
    } catch (e) { /* rules not published / offline */ }
    return Array.from(ids);
  }

  async function sweep() {
    if (running) return;
    if (Date.now() - lastRun() < HOUR) return;
    if (!auth.currentUser) return;
    running = true;
    markRun(Date.now());
    const cutoff = Date.now() - KEEP_MS;
    let removed = 0;
    try {
      const ids = await roomIds();
      for (const id of ids) {
        removed += await pruneRoom(id, cutoff);
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch (e) {
      // signed out / rules not published / offline — try again later
    } finally {
      running = false;
    }
    if (removed) console.info(`[fast-chat] removed ${removed} messages older than ${KEEP_DAYS} days`);
  }

  onAuthStateChanged(auth, (user) => {
    if (!user) return;
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => { sweep(); }, { timeout: 5000 });
    } else {
      setTimeout(sweep, 2000);
    }
  });

  setInterval(() => {
    if (document.visibilityState === 'visible') sweep();
  }, 30 * 60 * 1000);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') sweep();
  });
}
