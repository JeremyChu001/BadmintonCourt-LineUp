// Where sessions live.
// Live mode (Firebase): sessions/{code} holds the courts and games; sessions/{code}/players/{id} holds each
// registered player. Every phone signs in anonymously, so nobody needs a password; the phone that creates a
// session is its host. Game changes (started, finished, next game called) can come from any player's phone, so
// they go through updateSession, which reads, changes and writes in one transaction: two phones pressing at the
// same moment cannot overwrite each other.
// Demo mode (no Firebase settings yet): this device's local storage only, so everything happens on one phone.
import config from "./firebase-config.js";

const FB = "https://www.gstatic.com/firebasejs/10.12.2/";

export function isConfigured() {
  return !!(config && config.apiKey && !String(config.apiKey).startsWith("PASTE"));
}

export async function createStore() {
  return isConfigured() ? firebaseStore() : localStore();
}

function randId(n) {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = ""; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

function localStore() {
  const P = "lineup.demo.";
  const get = (k) => { try { return JSON.parse(localStorage.getItem(P + k) || "null"); } catch (e) { return null; } };
  const subs = {};
  const emit = (k) => (subs[k] || []).forEach((fn) => fn());
  const put = (k, v) => {
    try { if (v == null) localStorage.removeItem(P + k); else localStorage.setItem(P + k, JSON.stringify(v)); }
    catch (e) { throw { code: "storage", message: "This browser would not store the session." }; }
    emit(k);
  };
  const on = (k, fn) => {
    (subs[k] = subs[k] || []).push(fn);
    const onStorage = (e) => { if (e.key === P + k) fn(); };
    window.addEventListener("storage", onStorage);
    fn();
    return () => { subs[k] = subs[k].filter((f) => f !== fn); window.removeEventListener("storage", onStorage); };
  };
  let uid = null;
  try { uid = localStorage.getItem(P + "uid"); if (!uid) { uid = "u" + randId(12); localStorage.setItem(P + "uid", uid); } }
  catch (e) { uid = "u" + randId(12); }

  return {
    mode: "demo",
    uid,
    async createSession(code, state) {
      if (get("s." + code)) throw { code: "already-exists" };
      put("s." + code, { hostUid: uid, json: JSON.stringify(state) });
    },
    watchSession(code, cb) {
      return on("s." + code, () => { const d = get("s." + code); cb(d ? { hostUid: d.hostUid, state: JSON.parse(d.json) } : null); });
    },
    async saveSession(code, state) {
      const d = get("s." + code); if (!d) throw { code: "not-found" };
      put("s." + code, { hostUid: d.hostUid, json: JSON.stringify(state) });
    },
    // fn(state) changes the state in place and returns true, or returns false to leave it alone.
    async updateSession(code, fn) {
      const d = get("s." + code); if (!d) throw { code: "not-found" };
      const state = JSON.parse(d.json);
      if (!fn(state)) return false;
      put("s." + code, { hostUid: d.hostUid, json: JSON.stringify(state) });
      return true;
    },
    watchPlayers(code, cb) {
      return on("p." + code, () => { const m = get("p." + code) || {}; cb(Object.keys(m).map((id) => ({ id, ...m[id] }))); });
    },
    async setPlayer(code, id, data) {
      const m = get("p." + code) || {}; m[id] = { ...(m[id] || {}), ...data }; put("p." + code, m);
    },
    async removePlayer(code, id) {
      const m = get("p." + code) || {}; delete m[id]; put("p." + code, m);
    },
    newPlayerId() { return "h" + randId(10); }
  };
}

async function firebaseStore() {
  const [appMod, fs, au] = await Promise.all([
    import(FB + "firebase-app.js"),
    import(FB + "firebase-firestore.js"),
    import(FB + "firebase-auth.js")
  ]);
  const app = appMod.initializeApp(config);
  let db;
  try { db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache() }); }
  catch (e) { db = fs.getFirestore(app); }
  const auth = au.getAuth(app);
  const user = await new Promise((resolve, reject) => {
    const stop = au.onAuthStateChanged(auth, (u) => {
      if (u) { stop(); resolve(u); }
      else au.signInAnonymously(auth).catch((err) => { stop(); reject(err); });
    });
  });
  const sRef = (code) => fs.doc(db, "sessions", code);
  const pCol = (code) => fs.collection(db, "sessions", code, "players");

  return {
    mode: "live",
    uid: user.uid,
    async createSession(code, state) {
      const snap = await fs.getDoc(sRef(code));
      if (snap.exists()) throw { code: "already-exists" };
      // Firestore cannot store arrays inside arrays (courts are lists of players), so the schedule is one JSON string.
      await fs.setDoc(sRef(code), { hostUid: user.uid, json: JSON.stringify(state), updatedAt: fs.serverTimestamp() });
    },
    watchSession(code, cb, onError) {
      return fs.onSnapshot(sRef(code), (snap) => {
        if (!snap.exists()) { cb(null); return; }
        const d = snap.data(); let state = null;
        try { state = JSON.parse(d.json); } catch (e) { state = null; }
        cb(state ? { hostUid: d.hostUid, state } : null);
      }, (err) => onError && onError(err));
    },
    async saveSession(code, state) {
      await fs.updateDoc(sRef(code), { json: JSON.stringify(state), updatedAt: fs.serverTimestamp() });
    },
    async updateSession(code, fn) {
      return fs.runTransaction(db, async (tx) => {
        const snap = await tx.get(sRef(code));
        if (!snap.exists()) throw { code: "not-found" };
        const state = JSON.parse(snap.data().json);
        if (!fn(state)) return false;
        tx.update(sRef(code), { json: JSON.stringify(state), updatedAt: fs.serverTimestamp() });
        return true;
      });
    },
    watchPlayers(code, cb, onError) {
      return fs.onSnapshot(pCol(code), (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), (err) => onError && onError(err));
    },
    async setPlayer(code, id, data) {
      await fs.setDoc(fs.doc(db, "sessions", code, "players", id), data, { merge: true });
    },
    async removePlayer(code, id) {
      await fs.deleteDoc(fs.doc(db, "sessions", code, "players", id));
    },
    newPlayerId() { return "h" + randId(10); }
  };
}
