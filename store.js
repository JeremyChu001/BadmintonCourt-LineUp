// Where the rota lives. Live mode: one Firestore document everyone reads and organisers write.
// Demo mode (no Firebase settings yet): this device's local storage only.
import config from "./firebase-config.js";

const FB = "https://www.gstatic.com/firebasejs/10.12.2/";
const DOC = ["sessions", "current"];
const LOCAL_KEY = "rota.demo.session";

export function isConfigured() {
  return !!(config && config.apiKey && !String(config.apiKey).startsWith("PASTE"));
}

export async function createStore() {
  return isConfigured() ? firebaseStore() : localStore();
}

function localStore() {
  return {
    mode: "demo",
    subscribe(onData) {
      const read = () => {
        let s = null;
        try { s = JSON.parse(localStorage.getItem(LOCAL_KEY) || "null"); } catch (e) { s = null; }
        onData(s);
      };
      read();
      const onStorage = (e) => { if (e.key === LOCAL_KEY) read(); };
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    },
    async save(state) {
      try { localStorage.setItem(LOCAL_KEY, JSON.stringify(state)); }
      catch (e) { throw { code: "storage", message: "This browser would not store the rota." }; }
    },
    onAuth(cb) { cb({ email: "demo", demo: true }); return () => {}; },
    async signIn() {},
    async signOut() {}
  };
}

async function firebaseStore() {
  const [appMod, fsMod, authMod] = await Promise.all([
    import(FB + "firebase-app.js"),
    import(FB + "firebase-firestore.js"),
    import(FB + "firebase-auth.js")
  ]);
  const app = appMod.initializeApp(config);
  let db;
  try {
    db = fsMod.initializeFirestore(app, { localCache: fsMod.persistentLocalCache() });
  } catch (e) {
    db = fsMod.getFirestore(app);
  }
  const auth = authMod.getAuth(app);
  const ref = fsMod.doc(db, ...DOC);

  return {
    mode: "live",
    subscribe(onData, onError) {
      return fsMod.onSnapshot(ref, { includeMetadataChanges: false }, (snap) => {
        if (!snap.exists()) { onData(null, snap.metadata); return; }
        let s = null;
        try { s = JSON.parse(snap.data().json); } catch (e) { s = null; }
        onData(s, snap.metadata);
      }, (err) => onError && onError(err));
    },
    async save(state) {
      // Firestore cannot store arrays inside arrays (courts are lists of players), so the rota is saved as one JSON string.
      await fsMod.setDoc(ref, { json: JSON.stringify(state), updatedAt: fsMod.serverTimestamp() });
    },
    onAuth(cb) {
      return authMod.onAuthStateChanged(auth, (u) => cb(u ? { email: u.email } : null));
    },
    async signIn(email, password) {
      await authMod.setPersistence(auth, authMod.browserLocalPersistence);
      await authMod.signInWithEmailAndPassword(auth, email, password);
    },
    async signOut() { await authMod.signOut(auth); }
  };
}
