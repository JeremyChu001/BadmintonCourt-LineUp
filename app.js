import { cmpName } from "./scheduler.js";
import { piece, pieceOf, freeLook, COLS, HATS, EYES, decodeLook, encodeLook } from "./pieces.js";
import { createStore } from "./store.js";
import { awards, awardsText } from "./awards.js";
import { fill, history, waiting, skipsLeft, forecast as lookAhead, typicalMinutes, isActive, courtList, planState } from "./queue.js";

// ---------- helpers ----------
const $app = document.getElementById("app");
const clone = (o) => JSON.parse(JSON.stringify(o));
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function lsJson(k, d) { try { const v = JSON.parse(lsGet(k) || "null"); return v == null ? d : v; } catch (e) { return d; } }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const rand32 = () => (Math.random() * 4294967295) >>> 0;
const pad = (n) => String(n).padStart(2, "0");
const isoDate = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const clock = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
const mins = (ms) => Math.max(0, Math.floor(ms / 60000));
const ago = (ms) => { const m = mins(Date.now() - ms); return m < 1 ? "just now" : m + " min"; };
const addMin = (t, m) => { const p = String(t || "19:00").split(":"); let v = ((+p[0]) * 60 + (+p[1] || 0) + m) % 1440; return pad(Math.floor(v / 60)) + ":" + pad(v % 60); };
const listStr = (a) => a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " & " + a[a.length - 1];
const courtsStr = (a) => (a.length === 1 ? "Court " : "Courts ") + listStr(a);
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const cleanCode = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
function newCode() { let s = ""; for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]; return s; }
const cleanName = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 30);
function dateStr(d) { const p = String(d || "").split("-"); if (p.length !== 3) return ""; const dt = new Date(+p[0], +p[1] - 1, +p[2]); if (isNaN(dt)) return ""; return dt.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }); }
const COURT_MAX = 18, HOURS_MAX = 6;
const LEVELS = [{ e: "🪶", t: "Light smasher" }, { e: "🏸", t: "Medium smasher" }, { e: "💥", t: "Heavy smasher" }];
const levelOf = (v) => (v === 0 || v === 1 || v === 2 ? LEVELS[v] : null);
const levelTag = (v) => { const L = levelOf(v); return L ? '<span class="lvl-tag" title="' + L.t + '">' + L.e + " " + L.t + "</span>" : ""; };

// ---------- state ----------
let code = cleanCode(new URLSearchParams(location.search).get("s"));
let view = location.hash.slice(1);
let store = null, storeErr = "", slow = false;
let sess = null, st = null, sessLoaded = false, players = [];
let msg = "", copyText = null, confirmEnd = false, confirmLeave = false, formErr = {}, busy = false, deferredRender = false, fillTimer = null;
let tab = "me", lastCalled = null, picking = null;
let ed = null, editing = false, claimFor = null, hf = null, presetNaming = false;
let installEvt = null, hideInstall = lsGet("lineup.noinstall") === "1";
let LOOKS = {}, lastKey = null, enterTimer = null;
const standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const now = () => Date.now();
const demo = () => store && store.mode === "demo";
const isHost = () => !!(sess && store && sess.hostUid === store.uid);
const myDoc = () => (store ? players.find((p) => p.id === store.uid) : null);
const myName = () => { const d = myDoc(); return d ? d.name : ""; };
const pc = (n, s) => piece(n, s, LOOKS);
const shareUrl = () => location.origin + location.pathname + "?s=" + code;
const live = () => !!(st && st.started && !st.ended);

function recent() { return lsJson("lineup.recent", []); }
function remember(s) {
  const list = recent().filter((r) => r.code !== code);
  list.unshift({ code, title: s.title, date: s.date });
  lsSet("lineup.recent", JSON.stringify(list.slice(0, 8)));
}

// Your profile lives on this phone: name, character and level, ready for the next session you join.
function randomLook() { return { c: Math.floor(Math.random() * 10), hat: Math.floor(Math.random() * 7), gl: Math.floor(Math.random() * 3), hc: Math.floor(Math.random() * 10) }; }
function profile() { return lsJson("lineup.profile", null); }
function saveProfile(p) { lsSet("lineup.profile", JSON.stringify({ name: p.name, look: p.look, level: p.level })); }
function startEditor(from) {
  const p = from || profile() || {};
  ed = { name: p.name || "", look: p.look != null ? (typeof p.look === "number" ? decodeLook(p.look) : p.look) : randomLook(), level: p.level == null ? null : p.level };
  delete ed.look.own;
}

// ---------- session state ----------
function newState(f) {
  const plan = f.plan.map((b) => ({ courts: b.courts.slice().sort((a, b) => a - b) }));
  return { v: 3, title: f.title || "Badminton", date: f.date, start: f.start || "19:00", estMin: +f.estMin || 12, plan, courts: plan[0].courts.length,
    seed: rand32(), mix: true, started: false, ended: false, startedAt: null, games: [] };
}
const courtsNow = () => courtList(st, now());

// ---------- writing changes ----------
// Every game change is a transaction on the session: read the latest, apply the change, call the next game onto
// any free court, write. Any phone in the session can do this, so the host's phone isn't needed for play to go on.
async function change(fn, okMsg) {
  try {
    await store.updateSession(code, (s) => { const r = fn(s); const f = fill(s, players, Date.now()); return r !== false || f; });
    if (okMsg) msg = okMsg;
  } catch (e) { msg = "That didn’t go through (" + ((e && e.code) || "error") + "). Check your signal and try again."; }
  render();
}
async function setMe(id, data) {
  try { await store.setPlayer(code, id, data); }
  catch (e) { msg = "That didn’t go through (" + ((e && e.code) || "error") + "). Check your signal and try again."; render(); }
}
async function act(fn) { try { await fn(); } catch (e) { msg = "That didn’t go through (" + ((e && e.code) || "error") + "). Check your signal and try again."; render(); } }
// Live log: things that aren't visible in the games themselves (check-ins, rests, court changes) are kept as a
// short list in the session, newest last, at most LOG_MAX entries. Game calls, starts and finishes are read
// from the games, and "joined" from each player's registration time.
const LOG_MAX = 150;
function pushLog(s, t, n) { (s.log = s.log || []).push({ t, n: n || "", at: now() }); if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX); }
async function note(t, n) {
  try { await store.updateSession(code, (s) => { pushLog(s, t, n); fill(s, players, Date.now()); return true; }); } catch (e) { /* the log is a nice-to-have */ }
}
// One more game to sit out (up to 3); the first one starts counting now.
function skipOne(p) { const n = skipsLeft(st, p); return { skip: Math.min(3, n + 1), skipAt: n ? p.skipAt : now() }; }
async function playerDo(p, data, t) { await setMe(p.id, data); if (t) note(t, p.name); }
// When someone checks in, rests or leaves, or a new booked hour begins, the first phone that notices calls a game
// onto any free court.
function autoFill() {
  clearTimeout(fillTimer);
  if (!live() || !store) return;
  if (!fill(clone(st), players, Date.now())) return;
  fillTimer = setTimeout(() => {
    if (live() && fill(clone(st), players, Date.now())) change(() => false);
  }, 300 + Math.random() * 900);
}

const gameById = (s, id) => s.games.find((g) => g.id === id);
// Results. g.win is the winning team: 0 = players[0] & players[1], 1 = players[2] & players[3]. g.by is who reported it,
// g.ok the players who agreed, g.bad who said it was wrong. A result is confirmed once someone from the other team
// (not the reporter's partner) agrees, or the host sets it.
const teamOf = (g, n) => (g.players.indexOf(n) < 2 ? 0 : 1);
const teamStr = (g, t) => (t === 0 ? g.players[0] + " & " + g.players[1] : g.players[2] + " & " + g.players[3]);
function resultState(g) {
  if (g.win == null) return "none";
  if (g.bad) return "disputed";
  if (g.by === "Host" || (g.ok || []).some((n) => g.players.indexOf(n) >= 0 && g.players.indexOf(g.by) >= 0 && teamOf(g, n) !== teamOf(g, g.by))) return "confirmed";
  return "pending";
}
function setResult(s, g, w, by) {
  g.win = w; g.by = by; g.ok = []; delete g.bad;
  pushLog(s, "res", teamStr(g, w) + " beat " + teamStr(g, 1 - w) + " on Court " + g.court);
}
const reporter = () => myName() || (isHost() ? "Host" : "");
// w: winning team, or -1 for "just finished".
function endGame(id, w) {
  const by = isHost() && !myDoc() ? "Host" : reporter();
  change((s) => {
    const g = gameById(s, id); if (!g || !isActive(g)) return false;
    if (g.startedAt == null) g.startedAt = g.calledAt;
    g.status = "done"; g.endedAt = now();
    if (w === 0 || w === 1) setResult(s, g, w, by);
  });
}
function reportLater(id, w) {
  const by = reporter();
  change((s) => { const g = gameById(s, id); if (!g || g.status !== "done" || g.win != null) return false; setResult(s, g, w, by); });
}
function confirmResult(id, yes) {
  const me = myName();
  change((s) => {
    const g = gameById(s, id); if (!g || g.win == null) return false;
    if (yes) { g.ok = (g.ok || []).filter((n) => n !== me).concat(me); }
    else { g.bad = me; pushLog(s, "dispute", me + " says the result on Court " + g.court + " is wrong"); }
  });
}
function hostSetResult(id, w) {
  change((s) => { const g = gameById(s, id); if (!g || g.status !== "done") return false; setResult(s, g, w, "Host"); });
}
// Wins and losses per player (disputed results don't count).
function record() {
  const R = {};
  st.games.forEach((g) => {
    if (g.status !== "done" || g.win == null || g.bad) return;
    g.players.forEach((n, i) => { const r = R[n] || (R[n] = { w: 0, l: 0 }); if ((i < 2 ? 0 : 1) === g.win) r.w++; else r.l++; });
  });
  return R;
}
// Put a game that was marked finished by mistake back on court, as long as the next game there hasn't started.
function canUndo(s, g) {
  if (!g || g.status !== "done" || s.ended) return false;
  const later = s.games.filter((x) => x.court === g.court && x.status !== "cancelled" && +x.id.slice(1) > +g.id.slice(1));
  return later.every((x) => x.status === "called") && later.length <= 1 && now() - g.endedAt < 15 * 60000;
}
function undoGame(id) {
  change((s) => {
    const g = gameById(s, id); if (!canUndo(s, g)) return false;
    s.games.forEach((x) => { if (x.court === g.court && x.status === "called") { x.status = "cancelled"; x.endedAt = now(); } });
    g.status = "playing"; delete g.endedAt; delete g.win; delete g.by; delete g.ok; delete g.bad; pushLog(s, "undo", "Court " + g.court);
  });
}

// ---------- page pieces ----------
function who(n) { return '<span class="who">' + pc(n, 22) + '<span class="nm">' + esc(n) + "</span></span>"; }
function chip(n) { return '<span class="chip' + (n === myName() ? " you" : "") + '">' + pc(n, 30) + '<span class="nm">' + esc(n) + "</span></span>"; }
function courtBody(p) {
  return '<div class="court-body"><div class="team">' + chip(p[0]) + chip(p[1]) + '</div><div class="net"><span>v</span></div><div class="team">' + chip(p[2]) + chip(p[3]) + "</div></div>";
}
function field(label, ctrl) { return '<label class="field"><span>' + label + "</span>" + ctrl + "</label>"; }
function sel(id, attrs, opts, val, lab) { return '<select id="' + id + '" ' + attrs + ">" + opts.map((o) => '<option value="' + o + '"' + (o == val ? " selected" : "") + ">" + (lab ? lab(o) : o) + "</option>").join("") + "</select>"; }
const errHtml = (k) => (formErr[k] ? '<p class="w">' + esc(formErr[k]) + "</p>" : "");
const minOpts = [6, 8, 10, 12, 15, 18, 20, 25];
const back = (href) => '<p class="crumb"><a href="' + href + '">Back</a></p>';

function installHtml() {
  if (standalone || hideInstall) return "";
  if (installEvt) return '<div class="install"><span>Add Badminton Line-Up to your home screen.</span><div class="row"><button class="btn primary" data-act="install">Install app</button><button class="btn ghost" data-act="noinstall">Not now</button></div></div>';
  if (isIOS) return '<div class="install"><span>To add this app to your home screen, tap the <b>Share</b> button in Safari, then <b>Add to Home Screen</b>.</span><div class="row"><button class="btn ghost" data-act="noinstall">Got it</button></div></div>';
  return "";
}
function noticesHtml() {
  let h = "";
  if (demo()) h += '<div class="note">Demo mode: Firebase is not connected yet, so sessions only exist on this device. See the README to connect it.</div>';
  if (msg) h += '<div class="msg" role="status">' + esc(msg) + "</div>";
  if (copyText != null) h += '<div class="card"><p class="hint">Copying is blocked here. Select the text below and copy it yourself.</p><textarea id="copybox" class="copybox" readonly>' + esc(copyText) + '</textarea><div class="row"><button class="btn" data-act="closecopy">Close</button></div></div>';
  return h;
}

// ---------- character maker ----------
// ctx: "home" (your profile on this phone), "join" (registering in a session) or "edit" (changing it in a session).
function editorHtml(ctx) {
  const k = ed.look, L = encodeLook(k), withLook = (ch) => encodeLook(Object.assign({}, k, ch));
  const sw = (act, i, on) => '<button type="button" class="sw' + (on ? " on" : "") + '" data-act="' + act + '" data-v="' + i + '" style="background:' + COLS[i] + '" aria-pressed="' + on + '" aria-label="Colour ' + (i + 1) + '"></button>';
  const opt = (act, i, on, look, label) => '<button type="button" class="opt' + (on ? " on" : "") + '" data-act="' + act + '" data-v="' + i + '" aria-pressed="' + on + '">' + pieceOf(look, 38) + "<span>" + label + "</span></button>";
  let h = '<div class="ed"><div class="ed-prev"><div class="ed-stage">' + pieceOf(L, 92) + '</div><button type="button" class="btn sm" data-act="ed-rand">🎲 Surprise me</button></div>';
  if (ctx !== "edit") h += field("Your name", '<input id="ed-name" maxlength="30" autocomplete="nickname" placeholder="The name people know you by" value="' + esc(ed.name) + '">');
  h += '<div class="ed-row"><span class="ed-l">Colour</span><div class="sws">' + COLS.map((c, i) => sw("ed-c", i, k.c === i)).join("") + "</div></div>";
  h += '<div class="ed-row"><span class="ed-l">Hat</span><div class="opts">' + HATS.map((t, i) => opt("ed-hat", i, k.hat === i, withLook({ hat: i }), t)).join("") + "</div></div>";
  if (k.hat !== 0 && k.hat !== 6) h += '<div class="ed-row"><span class="ed-l">Hat colour</span><div class="sws">' + COLS.map((c, i) => sw("ed-hc", i, k.hc === i)).join("") + "</div></div>";
  h += '<div class="ed-row"><span class="ed-l">Eyes</span><div class="opts">' + EYES.map((t, i) => opt("ed-gl", i, k.gl === i, withLook({ gl: i }), t)).join("") + "</div></div>";
  h += '<div class="ed-row"><span class="ed-l">Smash level</span><div class="lvls">' + LEVELS.map((l, i) => '<button type="button" class="lvl' + (ed.level === i ? " on" : "") + '" data-act="ed-lv" data-v="' + i + '" aria-pressed="' + (ed.level === i) + '"><span class="lvl-e">' + l.e + "</span>" + l.t + "</button>").join("")
    + '<button type="button" class="lvl' + (ed.level == null ? " on" : "") + '" data-act="ed-lv" data-v="-1" aria-pressed="' + (ed.level == null) + '"><span class="lvl-e">🤐</span>Not saying</button></div></div>';
  if (ctx !== "home" && players.some((p) => p.look === L && (!store || p.id !== store.uid))) h += '<p class="hint">Someone in this session already looks like this. That’s allowed, but a different look is easier to spot.</p>';
  return h + "</div>";
}

// ---------- court plan (hour blocks with booked court numbers) ----------
// pre: "hp" for the host form, "sp" for a session. lockInfo, in a running session: {k, over} so past hours are locked.
function planHtml(pre, plan, start, lockInfo) {
  let h = '<div class="plan">';
  plan.forEach((b, k) => {
    const locked = lockInfo && (lockInfo.over || k < lockInfo.k), isNow = lockInfo && !lockInfo.over && k === lockInfo.k;
    h += '<div class="blk' + (isNow ? " now" : "") + (locked ? " past" : "") + '"><div class="blk-h"><b class="num">' + addMin(start, 60 * k) + "–" + addMin(start, 60 * (k + 1)) + "</b>"
      + (isNow ? '<span class="pill on">Now</span>' : "") + (locked ? '<span class="pill">Done</span>' : "")
      + (plan.length > 1 && !locked && !isNow ? '<button type="button" class="btn sm ghost" data-act="' + pre + '-delblk" data-b="' + k + '" aria-label="Remove this hour">✕</button>' : "") + "</div>";
    if (!locked) {
      h += '<div class="cgrid">';
      for (let n = 1; n <= COURT_MAX; n++) { const on = b.courts.indexOf(n) >= 0; h += '<button type="button" class="cn' + (on ? " on" : "") + '" data-act="' + pre + '-court" data-b="' + k + '" data-n="' + n + '" aria-pressed="' + on + '" aria-label="Court ' + n + '">' + n + "</button>"; }
      h += "</div>";
    }
    h += '<p class="hint">' + (b.courts.length ? courtsStr(b.courts.slice().sort((x, y) => x - y)) : '<span class="w">Tap the courts booked for this hour</span>') + "</p></div>";
  });
  if (plan.length < HOURS_MAX) h += '<button type="button" class="btn" data-act="' + pre + '-addblk">+ Add another hour</button>';
  return h + "</div>";
}
function toggleCourt(plan, k, n) { const c = plan[k].courts, i = c.indexOf(n); if (i >= 0) c.splice(i, 1); else c.push(n); c.sort((a, b) => a - b); }
function addHour(plan) { if (plan.length < HOURS_MAX) plan.push({ courts: plan.length ? plan[plan.length - 1].courts.slice() : [] }); }

// Presets live on the host's phone.
function presets() { return lsJson("lineup.presets", []); }
function savePreset(name, f) {
  const list = presets().filter((p) => p.name.toLowerCase() !== name.toLowerCase());
  list.unshift({ name, title: f.title, start: f.start, estMin: f.estMin, plan: clone(f.plan) });
  lsSet("lineup.presets", JSON.stringify(list.slice(0, 12)));
}
function presetSaveHtml(pre, defName) {
  if (presetNaming) return '<div class="joinrow"><input id="' + pre + '-pname" maxlength="30" placeholder="Preset name" value="' + esc(defName) + '"><button type="button" class="btn primary" data-act="' + pre + '-psave">Save preset</button><button type="button" class="btn ghost" data-act="pname0">Cancel</button></div>';
  return '<div class="row"><button type="button" class="btn" data-act="pname1">💾 Save as preset</button></div>';
}

// ---------- home ----------
// ---------- my record (kept on this phone) ----------
// lineup.record = { CODE: { t: title, d: date, n: name used, w, l, g: games played, at } }
function myRecords() { return lsJson("lineup.record", {}); }
function saveMyRecord() {
  const d = myDoc();
  if (!code || !st || !st.started || !d) return;
  const H = history(st.games), R = record()[d.name] || { w: 0, l: 0 }, g = H.done[d.name] || 0;
  if (!g && !R.w && !R.l) return;
  const all = myRecords(), old = all[code], row = { t: st.title || "Badminton", d: st.date, n: d.name, w: R.w, l: R.l, g, at: (old && old.at) || Date.now() };
  if (old && old.w === row.w && old.l === row.l && old.g === row.g && old.n === row.n) return;
  all[code] = row;
  try { localStorage.setItem("lineup.record", JSON.stringify(all)); } catch (e) {}
}
function recordTotals() {
  const rows = Object.keys(myRecords()).map((k) => Object.assign({ code: k }, myRecords()[k])).sort((a, b) => (b.d || "").localeCompare(a.d || "") || b.at - a.at);
  const t = rows.reduce((a, r) => ({ w: a.w + r.w, l: a.l + r.l, g: a.g + r.g }), { w: 0, l: 0, g: 0 });
  return { rows, w: t.w, l: t.l, g: t.g };
}
function recordHtml(full) {
  const T = recordTotals();
  if (!T.rows.length) return full ? '<section class="card"><h2>Your record</h2><p class="hint">Play a session and your wins and losses will be kept here, on this phone.</p></section>' : "";
  const pct = T.w + T.l ? Math.round((100 * T.w) / (T.w + T.l)) : null;
  let h = '<section class="card rec"><h2>Your record</h2><div class="rec-big"><span><b class="num">' + T.w + '</b>won</span><span><b class="num">' + T.l + '</b>lost</span>'
    + (pct != null ? '<span><b class="num">' + pct + '%</b>win rate</span>' : "") + '<span><b class="num">' + T.rows.length + "</b>session" + (T.rows.length === 1 ? "" : "s") + "</span></div>";
  if (full) {
    h += '<ul class="plist">';
    T.rows.slice(0, 30).forEach((r) => { h += '<li class="prow"><span class="pname"><b>' + esc(r.t) + '</b> <span class="hint">' + esc(dateStr(r.d)) + '</span></span><span class="num rec-wl">' + r.w + "W " + r.l + "L</span></li>"; });
    h += '</ul><p class="hint">Kept on this phone only, in this browser. Results the other team disputed don’t count.</p>';
  }
  return h + "</section>";
}

function landingHtml() {
  let h = '<header class="top hero"><div><h1>Badminton Line-Up</h1><p class="meta">Fair doubles for social badminton: who plays on which court, and when.</p></div></header>';
  h += noticesHtml() + installHtml();
  h += '<nav class="tiles"><a class="tile t-join" href="#join"><span class="tile-i" aria-hidden="true">🙋</span><b>Join a session</b><span>Got a code or a link from the host?</span></a>'
    + '<a class="tile t-host" href="#host"><span class="tile-i" aria-hidden="true">📋</span><b>Host a session</b><span>Pick your courts, share a code, start play</span></a></nav>';
  const p = profile();
  h += '<a class="card mecard" href="#me">' + (p ? pieceOf(encodeLook(p.look), 54) : pieceOf(encodeLook({ c: 2, hat: 1, gl: 1, hc: 0 }), 54))
    + '<span class="mecard-t"><b>' + (p ? esc(p.name || "Your character") : "Make your character") + "</b>" + (p ? levelTag(p.level) : '<span class="hint">Choose a colour, hat and eyes</span>') + '</span><span class="btn sm">' + (p ? "Edit" : "Start") + "</span></a>";
  h += recordHtml(false).replace('<section class="card rec">', '<a class="card rec" href="#me">').replace(/<\/section>$/, "</a>");
  const r = recent();
  if (r.length) {
    h += '<section class="card"><h2>Recent sessions</h2><ul class="plist">';
    r.forEach((s) => { h += '<li class="prow"><a class="rlink" href="?s=' + esc(s.code) + '"><b>' + esc(s.title || "Badminton") + '</b> <span class="hint">' + esc(dateStr(s.date)) + " · " + esc(s.code) + "</span></a></li>"; });
    h += "</ul></section>";
  }
  return h;
}
function joinViewHtml() {
  return back("#") + '<header class="top"><div><h1>Join a session</h1></div></header>' + noticesHtml()
    + '<form class="card" id="f-join"><p class="hint">Enter the code the host gave you, or just open the link they shared.</p>'
    + '<div class="joinrow"><input id="j-code" class="codein" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" placeholder="CODE" aria-label="Session code"><button class="btn primary" type="submit">Join</button></div>' + errHtml("join") + "</form>";
}
function profileViewHtml() {
  if (!ed) startEditor();
  return back("#") + '<header class="top"><div><h1>Your character</h1><p class="meta">Saved on this phone, ready for every session you join.</p></div></header>' + noticesHtml()
    + '<form class="card" id="f-prof">' + editorHtml("home") + errHtml("prof") + '<div class="row"><button class="btn primary" type="submit">Save</button></div></form>' + recordHtml(true);
}
function initHostForm() {
  const last = lsJson("lineup.lasthost", null);
  hf = last ? Object.assign({}, last, { date: isoDate(new Date()) }) : { title: "Badminton", date: isoDate(new Date()), start: "19:00", estMin: 12, plan: [{ courts: [] }] };
}
function hostViewHtml() {
  if (!hf) initHostForm();
  let h = back("#") + '<header class="top"><div><h1>Host a session</h1><p class="meta">You get a code and a link to share. Players register, check in at the court, and tap Game finished (with who won) when a game ends.</p></div></header>' + noticesHtml();
  const ps = presets();
  if (ps.length) {
    h += '<section class="card"><h2>Presets</h2><div class="presets">' + ps.map((p, i) => '<span class="preset"><button type="button" class="btn" data-act="hp-load" data-i="' + i + '">' + esc(p.name) + '</button><button type="button" class="btn sm ghost" data-act="hp-pdel" data-i="' + i + '" aria-label="Delete preset ' + esc(p.name) + '">✕</button></span>').join("") + "</div>"
      + '<p class="hint">Tap one to fill in the form below. Presets are saved on this phone.</p></section>';
  }
  h += '<form class="card" id="f-host"><div class="fields">'
    + field("Session name", '<input id="h-title" data-hf="title" value="' + esc(hf.title) + '" maxlength="40">')
    + field("Date", '<input id="h-date" type="date" data-hf="date" value="' + esc(hf.date) + '">')
    + field("First hour starts", '<input id="h-start" type="time" data-hf="start" value="' + esc(hf.start) + '">')
    + field("Rough minutes per game", sel("h-est", 'data-hf="estMin"', minOpts, hf.estMin))
    + "</div><h3>Booked courts</h3><p class=\"hint\">Tap the court numbers you’ve booked for each hour. The app switches courts on the hour.</p>"
    + planHtml("hp", hf.plan, hf.start, null) + presetSaveHtml("hp", hf.title)
    + (profile() ? '<label class="check"><input type="checkbox" id="h-play"' + (hf.play !== false ? " checked" : "") + "> I’m playing too, as <b>" + esc(profile().name) + "</b></label>" : '<p class="hint">Playing too? Join from the Play tab once the session is made.</p>')
    + errHtml("host") + '<div class="row"><button class="btn primary big-btn" type="submit"' + (busy ? " disabled" : "") + ">" + (busy ? "Creating…" : "Create session") + "</button></div></form>";
  return h;
}

// ---------- session ----------
function headerHtml() {
  const played = st.games.filter((g) => g.status === "done").length, P = planState(st, now()), cn = courtsNow();
  let meta = esc(dateStr(st.date));
  const add = (x) => { meta += (meta ? " · " : "") + x; };
  if (P) add(esc(st.start) + "–" + addMin(st.start, 60 * st.plan.length));
  else if (!st.started) add("Planned start " + esc(st.start));
  if (cn.length) add(courtsStr(cn)); else if (P && P.over) add("Booking finished");
  if (st.started && tab !== "me") add(played + " game" + (played === 1 ? "" : "s") + " played" + (played ? " · about " + typicalMinutes(st) + " min each" : ""));
  if (st.ended) add("Finished");
  return '<header class="top slim"><div><p class="crumb"><a href="./">Badminton Line-Up</a></p><h1>' + esc(st.title || "Badminton") + (isHost() ? '<span class="badge">Host</span>' : "") + "</h1>"
    + '<p class="meta">' + meta + '</p></div><button class="codechip" data-act="share" aria-label="Share the session link"><span class="lbl">Code</span><b class="num">' + esc(code) + "</b><span>Share</span></button></header>";
}

function forecast() { return live() ? lookAhead(st, players, now(), Math.max(2, courtsNow().length * 2)) : []; }

// "Who won?" after Game finished. From a player's point of view it's "We won" / "They won"; for the host, team names.
function pickerHtml(g, me) {
  const mine = me && g.players.indexOf(me) >= 0, t = mine ? teamOf(g, me) : 0;
  const b = (w, label, cls) => '<button class="btn ' + cls + '" data-act="g-res" data-id="' + g.id + '" data-w="' + w + '">' + label + "</button>";
  return '<div class="picker"><b>Who won?</b><div class="row">' + (mine ? b(t, "🏆 We won", "primary") + b(1 - t, "They won", "") : b(0, "🏆 " + esc(teamStr(g, 0)), "") + b(1, "🏆 " + esc(teamStr(g, 1)), ""))
    + b(-1, "Just finished", "ghost") + '<button class="btn ghost" data-act="pick0">Back</button></div></div>';
}
// Results that need me: a confirmation of what someone else reported, or my last game with no result yet.
function myResultsHtml(me) {
  let h = "";
  const done = st.games.filter((g) => g.status === "done" && g.players.indexOf(me) >= 0);
  done.filter((g) => g.win != null && !g.bad && g.by !== me && g.by !== "Host" && (g.ok || []).indexOf(me) < 0).slice(-2).forEach((g) => {
    const weWon = teamOf(g, me) === g.win;
    h += '<section class="card resq"><span class="nc-l">Check this result · Court ' + g.court + " · " + clock(g.endedAt) + "</span><p><b>" + esc(g.by) + "</b> says <b>" + (weWon ? "you won 🏆" : "you lost") + "</b> (" + esc(teamStr(g, g.win)) + " won).</p>"
      + '<div class="row"><button class="btn primary" data-act="r-ok" data-id="' + g.id + '">✅ That’s right</button><button class="btn" data-act="r-bad" data-id="' + g.id + '">❌ That’s wrong</button></div></section>';
  });
  const last = done[done.length - 1];
  if (last && last.win == null && now() - last.endedAt < 3 * 3600000) {
    const t = teamOf(last, me);
    h += '<section class="card resq"><span class="nc-l">Your last game · Court ' + last.court + " · " + clock(last.endedAt) + "</span><p>Who won? With " + esc(last.players[last.players.indexOf(me) ^ 1]) + " against " + esc(teamStr(last, 1 - t)) + ".</p>"
      + '<div class="row"><button class="btn primary" data-act="r-late" data-id="' + last.id + '" data-w="' + t + '">🏆 We won</button><button class="btn" data-act="r-late" data-id="' + last.id + '" data-w="' + (1 - t) + '">They won</button></div></section>';
  }
  return h;
}

// The two teams for a game, from my point of view: [[me, partner], [opponent, opponent]].
function teams(g4, me) { const pos = g4.indexOf(me); return [[me, g4[pos ^ 1]], pos < 2 ? [g4[2], g4[3]] : [g4[0], g4[1]]]; }
function matchupHtml(g4, me, sure) {
  const [mine, opp] = teams(g4, me), L = (n) => levelOf((players.find((p) => p.name === n) || {}).level);
  const person = (n, big) => '<div class="mu-p' + (n === me ? " you" : "") + '">' + pc(n, big ? 58 : 48) + '<span class="mu-n">' + esc(n === me ? "You" : n) + (L(n) && n !== me ? ' <span class="lvl-e" title="' + L(n).t + '">' + L(n).e + "</span>" : "") + "</span></div>";
  return '<div class="mu"><div class="mu-side"><span class="mu-l">' + (sure ? "Your partner" : "Probably with") + "</span>" + person(mine[1], true) + person(mine[0]) + "</div>"
    + '<div class="mu-vs" aria-hidden="true">VS</div>'
    + '<div class="mu-side"><span class="mu-l">' + (sure ? "Against" : "Probably against") + "</span>" + person(opp[0]) + person(opp[1]) + "</div></div>";
}
function youHtml(fc) {
  const d = myDoc();
  if (!d) {
    if (st.ended) return '<section class="card"><p>This session has finished.</p></section>' + awardsHtml(true);
    if (claimFor) {
      return '<section class="card me"><h2>Is that you?</h2><div class="me-card">' + pc(claimFor.name, 56) + "<p><b>" + esc(claimFor.name) + "</b> is already in this session. If that’s you on a new phone or browser, carry on as them: same games, same character.</p></div>"
        + '<div class="row"><button class="btn primary" data-act="claim1">Yes, that’s me</button><button class="btn ghost" data-act="claim0">No, I’ll use another name</button></div></section>';
    }
    if (!ed) startEditor();
    return '<form class="card me" id="f-name"><h2>Join this session</h2><p class="hint">Your name and character appear on the courts. They’re remembered on this phone for next time.</p>' + editorHtml("join")
      + errHtml("name") + '<div class="row"><button class="btn primary big-btn" type="submit">Join session</button></div></form>';
  }
  if (editing) {
    return '<form class="card me" id="f-edit"><h2>Your character</h2>' + editorHtml("edit") + '<div class="row"><button class="btn primary" type="submit">Save</button><button type="button" class="btn ghost" data-act="ed-cancel">Cancel</button></div></form>';
  }
  const H = history(st.games), g = H.busy[d.name], buttons = [];
  let card = "";
  const big = (label, title, sub, cls) => '<section class="next-card ' + (cls || "") + '"><span class="nc-l">' + label + '</span><span class="nc-court">' + title + "</span>" + (sub ? '<span class="nc-sub">' + sub + "</span>" : "");
  if (st.ended) card = big("Session finished", "Thanks for playing!", "You played " + (H.done[d.name] || 0) + " game" + ((H.done[d.name] || 0) === 1 ? "" : "s") + (record()[d.name] ? ": " + record()[d.name].w + " won, " + record()[d.name].l + " lost" : "") + ".", "calm") + "</section>" + awardsHtml(true);
  else if (!d.here) {
    card = big("Not checked in", "Arrived at the court?", st.started ? "Check in and you’ll go into the queue." : "Check in when you get there. Games start when the host presses Start play.", "calm")
      + '<div class="row"><button class="btn primary big-btn" data-act="me-in">Check in</button></div></section>';
  } else if (!st.started) {
    card = big("You’re checked in", "Waiting for the host", "Games start when the host presses Start play. Your court and partner will show here.", "calm") + "</section>";
    buttons.push('<button class="btn ghost" data-act="me-out">Check out</button>');
  } else if (g) {
    const fresh = now() - g.calledAt < 3 * 60000;
    card = big(fresh ? "Go to now" : "On court", "Court " + g.court, fresh ? "" : "Called " + ago(g.calledAt) + " ago", "hot") + matchupHtml(g.players, d.name, true)
      + (picking === g.id ? pickerHtml(g, d.name) : '<div class="row"><button class="btn primary big-btn" data-act="g-end" data-id="' + g.id + '">Game finished</button></div>') + "</section>";
    const sk = skipsLeft(st, d);
    if (d.rest) buttons.push('<span class="hint">You’ll rest after this game.</span><button class="btn" data-act="me-ready">Keep playing after this</button>');
    else if (sk) buttons.push('<span class="hint">After this game you’ll sit out ' + (sk === 1 ? "one game" : sk + " games") + ": four places lower in the queue" + (sk === 1 ? "" : " per game") + '.</span><button class="btn" data-act="me-skip0">Don’t skip</button>');
    else buttons.push('<button class="btn ghost" data-act="me-skip">Sit out a game after this</button>');
  } else if (d.rest) {
    card = big("Resting", "Having a breather", "You won’t be called. Tap Ready when you want to play again; you’ll join the back of the queue.", "calm")
      + '<div class="row"><button class="btn primary big-btn" data-act="me-ready">Ready to play</button></div></section>';
    buttons.push('<button class="btn ghost" data-act="me-out">Check out</button>');
  } else {
    const q = waiting(st, players), qi = q.findIndex((x) => x.name === d.name), f = fc.find((x) => x.players.indexOf(d.name) >= 0), sk = skipsLeft(st, d);
    const pos = (qi >= 0 ? "You’re " + ordinal(qi + 1) + " in the queue." : "") + (sk ? " (Skipping " + (sk === 1 ? "a game" : sk + " games") + ".)" : "");
    if (f) card = big("Get ready for", "Court " + f.court, "About " + clock(f.at) + ". " + pos + " This is a guess until you’re called.", "soon") + matchupHtml(f.players, d.name, false) + "</section>";
    else card = big("In the queue", qi >= 0 ? ordinal(qi + 1) + " in line" : "Waiting", "You’ll be called when a court comes free and there are four of you.", "soon") + "</section>";
    if (sk) buttons.push('<button class="btn" data-act="me-skip0">Stop skipping</button>');
    if (sk < 3) buttons.push('<button class="btn" data-act="me-skip">' + (sk ? "Skip another game" : "Skip a game") + "</button>");
    buttons.push('<button class="btn ghost" data-act="me-out">Check out</button>');
  }
  if (st.started) card = myResultsHtml(d.name) + card;
  const R = record()[d.name];
  let h = card + '<section class="me-mini"><button class="pbtn" data-act="myedit" title="Change your character">' + pc(d.name, 44) + '</button><div class="next"><b>' + esc(d.name) + "</b>" + levelTag(d.level)
    + (st.started ? '<span class="sub num">' + (H.done[d.name] || 0) + " game" + ((H.done[d.name] || 0) === 1 ? "" : "s") + " played" + (R ? " · " + R.w + " won, " + R.l + " lost" : "") + "</span>" : "") + "</div></section>";
  if (buttons.length) h += '<div class="row">' + buttons.join("") + "</div>";
  if (!st.started && !st.ended) h += '<div class="row">' + (confirmLeave ? '<button class="btn danger" data-act="leave2">Yes, leave this session</button><button class="btn" data-act="leave0">Stay</button>' : '<button class="btn ghost" data-act="leave1">Leave session</button>') + "</div>";
  return h;
}
function ordinal(n) { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

// The host's Play tab: the Start button before play; every court (with Game finished) during play.
function startPanelHtml() {
  const here = players.filter((p) => p.here && !p.rest).length, n = courtsNow().length, used = Math.min(n, Math.floor(here / 4));
  return '<section class="card host"><h2>Ready to start?</h2><p><b>' + here + "</b> checked in, " + players.length + " registered. "
    + (here >= 4 ? used * 4 + " go on " + used + " court" + (used === 1 ? "" : "s") + " straight away" + (here - used * 4 ? "; " + (here - used * 4) + " start in the queue." : ".") : "At least 4 people need to be checked in.") + "</p>"
    + '<div class="row"><button class="btn primary big-btn" data-act="start"' + (here < 4 ? " disabled" : "") + '>Start play</button><button class="btn" data-act="tab" data-t="players">Check people in</button></div>'
    + '<p class="hint">After that the app runs itself: when a game ends, someone taps “Game finished”, and the four who have waited longest are called to that court.</p></section>';
}
function hostJoinHtml() {
  const p = profile();
  if (lsJson("lineup.onlyhost", {})[code]) return "";
  if (!p || !p.name || findName(cleanName(p.name), null)) return null; // fall back to the full join form
  return '<section class="card me slim-join">' + pieceOf(encodeLook(p.look), 48) + '<div class="next"><b>Playing too?</b><span class="sub">Join the queue as ' + esc(p.name) + ".</span></div>"
    + '<div class="row"><button class="btn primary" data-act="hostjoin">Join as ' + esc(p.name) + '</button><button class="btn ghost" data-act="onlyhost">I’m only hosting</button></div></section>';
}

function hostHtml() {
  const here = players.filter((p) => p.here && !p.rest).length, P = planState(st, now());
  let h = '<section class="card host"><h2>You’re hosting</h2>';
  if (!st.started) {
    h += '<div class="fields">'
      + field("Session name", '<input id="s-title" data-f="title" maxlength="40" value="' + esc(st.title) + '">')
      + field("Date", '<input id="s-date" type="date" data-f="date" value="' + esc(st.date) + '">')
      + field(st.plan ? "First hour starts" : "Planned start", '<input id="s-start" type="time" data-f="start" value="' + esc(st.start) + '">')
      + (st.plan ? "" : field("Courts", '<input id="s-courts" type="number" inputmode="numeric" min="1" max="20" data-f="courts" value="' + st.courts + '">'))
      + field("Rough minutes per game", sel("s-est", 'data-f="estMin"', minOpts, st.estMin))
      + "</div>";
    if (st.plan) h += "<h3>Booked courts</h3>" + planHtml("sp", st.plan, st.start, null) + presetSaveHtml("sp", st.title);
    h += '<p class="hint">Start play is on the Play tab.</p>';
  } else if (!st.ended) {
    if (st.plan) {
      if (P && P.over) h += '<div class="note">Your booked hours ended at ' + addMin(st.start, 60 * st.plan.length) + ". No new games are being called. Add an hour if you’re still playing.</div>";
      h += "<h3>Booked courts</h3>" + planHtml("sp", st.plan, st.start, P)
        + '<p class="hint">Changes apply straight away. When an hour ends, games on courts you no longer have can finish, but nobody new is called there.</p>';
    } else {
      h += '<div class="stepper"><span>Courts</span><button class="btn" data-act="court-dec" aria-label="One fewer court"' + (st.courts <= 1 ? " disabled" : "") + '>−</button><b class="num">' + st.courts + '</b><button class="btn" data-act="court-inc" aria-label="One more court">+</button></div>'
        + '<p class="hint">Removing a court lets the game on it finish; nobody new is called there.</p>';
    }
    h += '<label class="check"><input type="checkbox" id="mix"' + (st.mix !== false ? " checked" : "") + "> Mix up groups</label>"
      + '<p class="hint">Stops the same four from being called together again and again, which happens when everyone finishes at the same pace. It sometimes means someone plays two games in a row.</p>'
      + '<p class="hint">You can finish any game, set or correct results (Log tab, Finished games), check people in or out, and make them skip a game.</p>'
      + '<div class="row">' + (confirmEnd ? '<button class="btn danger" data-act="end2">Yes, end the session</button><button class="btn" data-act="end0">Cancel</button>' : '<button class="btn danger" data-act="end1">End session</button>') + "</div>";
  } else h += '<p>The session has ended. Players can still see the results.</p><div class="row"><button class="btn" data-act="reopen">Reopen session</button></div>';
  return h + "</section>";
}

function courtsHtml() {
  const me = myName(), host = isHost(), open = courtsNow(), P = planState(st, now());
  const all = open.concat(st.games.filter((g) => isActive(g) && open.indexOf(g.court) < 0).map((g) => g.court)).filter((c, i, a) => a.indexOf(c) === i).sort((a, b) => a - b);
  let h = '<section class="sec"><h2 class="sec-h">Courts</h2>';
  if (P && P.over) h += '<p class="hint">The booked time is over, so no new games are being called.</p>';
  h += '<div class="courts-live">';
  all.forEach((c) => {
    const g = st.games.find((x) => isActive(x) && x.court === c), closed = open.indexOf(c) < 0;
    const lastDone = st.games.filter((x) => x.court === c && x.status === "done").pop();
    const mine = g && me && g.players.indexOf(me) >= 0, can = g && (host || mine);
    h += '<article class="round' + (mine ? " next" : "") + '"><div class="round-h"><span class="rn">Court ' + c + "</span>";
    if (!g) h += '<span class="pill">Free</span></div><p class="hint">Waiting for four players to be free.</p>';
    else {
      h += '<span class="pill on">On court · ' + ago(g.calledAt) + "</span>";
      if (closed) h += '<span class="pill">Booking ended</span>';
      h += "</div>" + '<div class="court">' + courtBody(g.players) + "</div>";
      if (closed) h += '<p class="hint">This court’s booked time is over. Finish up; nobody new is called here.</p>';
      if (can) h += picking === g.id ? pickerHtml(g, me) : '<div class="row"><button class="btn primary" data-act="g-end" data-id="' + g.id + '">Game finished</button></div>';
    }
    if (lastDone && canUndo(st, lastDone) && (host || (me && lastDone.players.indexOf(me) >= 0))) {
      h += '<p class="hint">Last game here finished ' + ago(lastDone.endedAt) + ' ago. <button class="link" data-act="g-undo" data-id="' + lastDone.id + '">Not finished? Put it back</button></p>';
    }
    h += "</article>";
  });
  return h + "</div></section>";
}

function upNextHtml(fc) {
  const q = waiting(st, players);
  let h = '<section class="sec"><h2 class="sec-h">Up next <span class="count num">' + q.length + " waiting</span></h2>";
  if (fc.length) {
    h += '<p class="hint">A guess from who is waiting and when games usually end. It changes as games finish.</p><div class="upnext">';
    fc.forEach((f) => { h += '<div class="un"><div class="un-h"><span>Court ' + f.court + '</span><span class="num">about ' + clock(f.at) + "</span></div>" + '<div class="un-p">' + f.players.map((n) => chip(n)).join("") + "</div></div>"; });
    h += "</div>";
  }
  if (q.length) h += '<div class="sit"><span class="lbl">Waiting now</span>' + q.map((x) => chip(x.name)).join("") + "</div>";
  if (!q.length) h += '<p class="hint">Nobody is waiting.</p>';
  return h + "</section>";
}

function playersHtml() {
  const host = isHost(), H = history(st.games), RR = record();
  const rank = (p) => (!p.here ? 3 : p.rest ? 2 : 0);
  const list = players.slice().sort((a, b) => (rank(a) - rank(b)) || cmpName(a.name, b.name));
  const ready = list.filter((p) => p.here && !p.rest).length;
  let h = '<section class="sec"><h2 class="sec-h">Players <span class="count num">' + ready + " ready · " + list.length + " registered</span></h2>";
  if (!list.length) h += '<p class="hint">Nobody has registered yet. Share the link or the code ' + esc(code) + ".</p>";
  else {
    h += '<ul class="plist">';
    list.forEach((p) => {
      const mine = store && p.id === store.uid, g = H.busy[p.name], L = levelOf(p.level);
      const pill = !p.here ? '<span class="pill">Not here</span>' : p.rest ? '<span class="pill soon">Resting</span>' : g ? '<span class="pill on">Court ' + g.court + "</span>" + (skipsLeft(st, p) ? '<span class="pill soon">Skips next</span>' : "") : skipsLeft(st, p) ? '<span class="pill soon">Skipping</span>' : g ? '<span class="pill on">Court ' + g.court + "</span>" : '<span class="pill on">Here</span>';
      h += '<li class="prow' + (p.here ? "" : " out") + '">' + pc(p.name, 30) + '<span class="pname">' + esc(p.name) + (L ? ' <span class="lvl-e" title="' + L.t + '">' + L.e + "</span>" : "") + (mine ? ' <span class="hint">(you)</span>' : "") + "</span>"
        + (st.started ? '<span class="hint num">' + (H.done[p.name] || 0) + " played" + (RR[p.name] ? " · " + RR[p.name].w + "W " + RR[p.name].l + "L" : "") + "</span>" : "") + pill;
      if (host && !st.ended) {
        h += '<span class="pact">';
        if (!p.here) h += '<button class="btn sm" data-act="p-in" data-id="' + esc(p.id) + '">Check in</button>';
        else {
          if (st.started) h += p.rest ? '<button class="btn sm" data-act="p-ready" data-id="' + esc(p.id) + '">Ready</button>'
            : skipsLeft(st, p) ? '<button class="btn sm" data-act="p-skip0" data-id="' + esc(p.id) + '">Unskip</button>' : '<button class="btn sm" data-act="p-skip" data-id="' + esc(p.id) + '">Skip</button>';
          h += '<button class="btn sm ghost" data-act="p-out" data-id="' + esc(p.id) + '">Out</button>';
        }
        if (!H.games[p.name] && !mine) h += '<button class="btn sm ghost" data-act="p-remove" data-id="' + esc(p.id) + '" aria-label="Remove ' + esc(p.name) + '">✕</button>';
        h += "</span>";
      }
      h += "</li>";
    });
    h += "</ul>";
    if (list.some((p) => levelOf(p.level))) h += '<p class="hint">' + LEVELS.map((l) => l.e + " " + l.t).join(" · ") + "</p>";
  }
  if (host && !st.ended) h += '<form class="joinrow" id="f-add"><input id="a-name" maxlength="30" placeholder="Add someone without a phone" aria-label="Player name"><button class="btn" type="submit">Add and check in</button></form>' + errHtml("add");
  return h + "</section>";
}

function feed() {
  const E = [], pair = (g) => g.players[0] + " & " + g.players[1] + " v " + g.players[2] + " & " + g.players[3];
  players.forEach((p) => { if (p.joinedAt && !p.claims) E.push({ at: p.joinedAt, i: "👋", n: p.name, x: p.byHost ? " was added by the host" : " joined" }); });
  st.games.forEach((g) => {
    if (g.status === "cancelled") return;
    E.push({ at: g.calledAt, i: "📣", x: "Court " + g.court + " called: " + pair(g), names: g.players });
    if (g.startedAt != null && g.startedAt !== g.calledAt) E.push({ at: g.startedAt, i: "🏸", x: "Court " + g.court + " has started", names: g.players });
    if (g.status === "done" && g.endedAt) E.push({ at: g.endedAt, i: "🏁", x: "Court " + g.court + " has ended · " + mins(g.endedAt - (g.startedAt != null ? g.startedAt : g.calledAt)) + " min", names: g.players });
  });
  // New booked hours that have begun since play started.
  if (st.plan && st.startedAt) {
    const base = new Date(st.startedAt), p = String(st.start).split(":");
    base.setHours(+p[0], +p[1] || 0, 0, 0);
    if (base.getTime() > st.startedAt + 12 * 3600000) base.setDate(base.getDate() - 1);
    for (let k = 1; k <= st.plan.length; k++) {
      const at = base.getTime() + k * 3600000;
      if (at <= st.startedAt || at > now()) continue;
      E.push(k < st.plan.length ? { at, i: "🕐", x: addMin(st.start, 60 * k) + ": now on " + courtsStr(st.plan[k].courts) } : { at, i: "⏰", x: "Booked time is over" });
    }
  }
  const L = { in: ["✅", " checked in"], out: ["🚪", " checked out"], rest: ["😴", " is resting"], skip: ["⏭️", " is sitting out a game"], unskip: ["💪", " isn’t skipping after all"], ready: ["💪", " is ready to play"], left: ["👋", " left the session"], removed: ["✖️", " was removed"],
    back: ["🔁", " is back on a new phone"], play: ["🎉", "Play started!"], end: ["🛑", "The session has ended"], reopen: ["🔄", "The session was reopened"] };
  (st.log || []).forEach((e) => {
    if (e.t === "courts") E.push({ at: e.at, i: "🔢", x: /^\d+$/.test(e.n) ? "Now playing on " + e.n + " court" + (e.n === "1" ? "" : "s") : "Courts now: " + e.n });
    else if (e.t === "res") E.push({ at: e.at, i: "🏆", x: e.n });
    else if (e.t === "dispute") E.push({ at: e.at, i: "⚠️", x: e.n });
    else if (e.t === "undo") E.push({ at: e.at, i: "↩️", x: e.n + " wasn’t finished after all: game put back" });
    else if (L[e.t]) E.push(e.n ? { at: e.at, i: L[e.t][0], n: e.n, x: L[e.t][1] } : { at: e.at, i: L[e.t][0], x: L[e.t][1] });
  });
  // Same-moment events (a game ends and the next is called) show in the order they happened, newest on top.
  E.forEach((e, k) => { e.k = k; });
  return E.filter((e) => e.at).sort((a, b) => (b.at - a.at) || (b.k - a.k));
}
function logHtml() {
  const E = feed(), me = myName();
  if (!E.length) return "";
  const row = (e) => '<li class="lg' + ((e.n && e.n === me) || (e.names && e.names.indexOf(me) >= 0) ? " mine" : "") + '"><span class="lg-t num">' + clock(e.at) + '</span><span class="lg-i" aria-hidden="true">' + e.i + "</span>"
    + '<span class="lg-x">' + (e.n ? "<b>" + esc(e.n) + "</b>" : "") + esc(e.x) + "</span></li>";
  let h = '<section class="sec"><h2 class="sec-h">Live log <span class="live-dot" aria-hidden="true"></span></h2><ul class="log">' + E.slice(0, 12).map(row).join("") + "</ul>";
  if (E.length > 12) h += '<details class="more"><summary>Show earlier (' + (E.length - 12) + ')</summary><ul class="log">' + E.slice(12, 200).map(row).join("") + "</ul></details>";
  return h + "</section>";
}

function finishedHtml() {
  const done = st.games.filter((g) => g.status === "done").slice().reverse();
  if (!done.length) return "";
  let h = '<details class="sec"' + (isHost() && done.some((g) => resultState(g) === "disputed") ? " open" : "") + '><summary class="sec-h">Finished games <span class="count num">' + done.length + '</span></summary><ul class="plist">';
  done.forEach((g) => {
    const rs = resultState(g), team = (t) => (g.win === t && rs !== "disputed" ? "<b>🏆 " + esc(teamStr(g, t)) + "</b>" : esc(teamStr(g, t)));
    const tag = { none: '<span class="pill">No result</span>', pending: '<span class="pill soon">⏳ Unconfirmed</span>', confirmed: '<span class="pill on">✅ Confirmed</span>', disputed: '<span class="pill warn">⚠️ Disputed</span>' }[rs];
    h += '<li class="prow fin"><span class="hint num">' + clock(g.calledAt) + "–" + clock(g.endedAt) + " · Court " + g.court + "</span>" + tag + '<span class="pname">' + team(0) + " v " + team(1) + "</span>"
      + (isHost() && rs !== "confirmed" ? '<span class="pact">Winner: <button class="btn sm" data-act="h-res" data-id="' + g.id + '" data-w="0">' + esc(teamStr(g, 0)) + '</button><button class="btn sm" data-act="h-res" data-id="' + g.id + '" data-w="1">' + esc(teamStr(g, 1)) + "</button></span>" : "") + "</li>";
  });
  return h + "</ul></details>";
}

// Tabs: players land on "My game"; everything else is one tap away.
// Players: My game · Courts · Players · Log.  Host: Play (own game + every court) · Players · Log · Settings.
function tabsFor() {
  if (isHost()) return [["me", "🏸", "Play"], ["players", "👥", "Players"], ["log", "📜", "Log"], ["host", "⚙️", "Settings"]];
  const t = [["me", "🏸", "My game"]];
  if (st.started) t.push(["courts", "🟩", "Courts"]);
  t.push(["players", "👥", "Players"], ["log", "📜", "Log"]);
  return t;
}
function tabBarHtml() {
  const d = myDoc(), g = d && live() ? history(st.games).busy[d.name] : null;
  return '<nav class="tabbar" aria-label="Sections">' + tabsFor().map(([k, i, l]) => '<button class="tb' + (tab === k ? " on" : "") + '" data-act="tab" data-t="' + k + '"' + (tab === k ? ' aria-current="page"' : "")
    + '><span class="tb-i" aria-hidden="true">' + i + "</span><span>" + l + "</span>" + (k === "me" && g && g.status === "called" && tab !== "me" ? '<span class="tb-dot" aria-label="You’ve been called"></span>' : "") + "</button>").join("") + "</nav>";
}
function sessionHtml() {
  if (!tabsFor().some((x) => x[0] === tab)) tab = "me";
  const fc = forecast();
  let h = headerHtml() + noticesHtml();
  if (tab === "me" && isHost() && !st.ended) {
    const d = myDoc(), j = d ? "" : hostJoinHtml();
    h += installHtml() + (d || j === null ? youHtml(fc) : j);
    if (!st.started) h += startPanelHtml();
    else h += courtsHtml().replace('<h2 class="sec-h">Courts</h2>', '<h2 class="sec-h">All courts</h2>') + (live() ? upNextHtml(fc) : "");
  } else if (tab === "me") h += installHtml() + youHtml(fc);
  else if (tab === "courts") h += courtsHtml() + (live() ? upNextHtml(fc) : "") + '<div class="row"><button class="btn" data-act="copy">Copy as text for the group chat</button></div>';
  else if (tab === "players") h += playersHtml();
  else if (tab === "log") h += (st.started && !st.ended ? awardsHtml(false) : "") + (logHtml() || '<p class="hint">Nothing has happened yet.</p>') + (st.started ? finishedHtml() : "");
  else if (tab === "host") h += hostHtml();
  return h + tabBarHtml();
}

// Awards: a podium of cards. Shown big when the session ends, and as "so far" in the Log tab during play.
function awardsHtml(final) {
  const list = awards(st.games);
  if (!list.length) return final ? '<p class="hint">No awards this time: no results were recorded.</p>' : "";
  const who = (n) => '<span class="aw-p">' + pc(n, 34) + "<b>" + esc(n) + "</b></span>";
  let h = '<section class="awards' + (final ? " final" : "") + '"><h2 class="sec-h">' + (final ? "🎉 Awards" : "Awards so far") + "</h2>"
    + (final ? "" : '<p class="hint">Worked out from the results so far. Disputed results don’t count.</p>') + '<div class="aw-grid">';
  list.forEach((a) => {
    const body = a.names ? a.names.map(who).join("") + (a.more ? '<span class="aw-d">and ' + a.more + " more</span>" : "")
      : a.pairs.map((p) => '<span class="aw-duo">' + who(p[0]) + who(p[1]) + "</span>").join(a.vs ? '<span class="aw-vs">v</span>' : "");
    h += '<div class="aw aw-' + a.k + '"><span class="aw-e" aria-hidden="true">' + a.e + '</span><span class="aw-t">' + a.t + '</span><div class="aw-who">' + body + '</div><span class="aw-d">' + esc(a.d) + "</span></div>";
  });
  return h + "</div>" + (final ? '<div class="row"><button class="btn" data-act="copy">Copy results for the group chat</button></div>' : "") + "</section>";
}

function asText() {
  let out = (st.title || "Badminton") + " — " + dateStr(st.date) + "\n\n";
  if (st.ended) { const a = awardsText(awards(st.games)); return out + (a ? "Awards\n" + a + "\n" : "Thanks for playing!\n"); }
  st.games.filter(isActive).sort((a, b) => a.court - b.court).forEach((g) => { out += "Court " + g.court + ": " + g.players[0] + " & " + g.players[1] + " v " + g.players[2] + " & " + g.players[3] + "\n"; });
  const fc = forecast();
  if (fc.length) { out += "\nLikely next:\n"; fc.forEach((f) => { out += "~" + clock(f.at) + " Court " + f.court + ": " + f.players[0] + " & " + f.players[1] + " v " + f.players[2] + " & " + f.players[3] + "\n"; }); }
  return out + "\nJoin and check in: " + shareUrl() + "\n";
}

// ---------- render ----------
function render() {
  deferredRender = false;
  LOOKS = {}; players.forEach((p) => { LOOKS[p.name] = p.look; });
  const open = Array.from($app.querySelectorAll("details[open]")).length > 0;
  let h;
  if (code) saveMyRecord();
  if (!code) h = view === "join" ? joinViewHtml() : view === "host" ? hostViewHtml() : view === "me" ? profileViewHtml() : landingHtml();
  else if (storeErr) h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header><p class="w">' + esc(storeErr) + '</p><p><a href="./">Back to the start</a></p>';
  else if (!sessLoaded) h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header><p class="hint">' + (slow ? "Still trying to reach the session. Check your signal; it appears as soon as it loads." : "Loading session " + esc(code) + "…") + "</p>";
  else if (!sess) h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header><section class="card"><h2>No session with code ' + esc(code) + '</h2><p>Check the code with the host. Codes are 5 letters and numbers.</p><div class="row"><a class="btn" href="./">Back to the start</a></div></section>';
  else h = sessionHtml();
  // Play the pop-in animation only when a different screen opens.
  const key = (code || "") + "|" + view + "|" + (st ? (st.started ? 1 : 0) + "" + (editing ? 1 : 0) + (myDoc() ? 1 : 0) : "");
  if (key !== lastKey) { lastKey = key; $app.classList.add("enter"); clearTimeout(enterTimer); enterTimer = setTimeout(() => $app.classList.remove("enter"), 400); }
  $app.innerHTML = h;
  if (open) $app.querySelectorAll("details").forEach((d) => { d.open = true; });
}
function safeRender() {
  const a = document.activeElement;
  if (a && $app.contains(a) && (a.tagName === "TEXTAREA" || a.tagName === "SELECT" || (a.tagName === "INPUT" && a.type !== "checkbox"))) { deferredRender = true; return; }
  render();
}

function usedLooks(exceptId) { const u = {}; players.forEach((p) => { if (p.id !== exceptId && typeof p.look === "number") u[p.look] = 1; }); return u; }
function findName(name, exceptId) { const k = name.toLowerCase(); return players.find((p) => p.id !== exceptId && p.name.toLowerCase() === k); }

// ---------- events ----------
$app.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-act]"); if (!t || t.disabled) return;
  const a = t.dataset.act, v = t.dataset.v != null ? +t.dataset.v : null;
  if (a !== "share") msg = "";
  // Character maker
  if (a.startsWith("ed-") && ed) {
    if (a === "ed-c") ed.look.c = v; else if (a === "ed-hat") ed.look.hat = v; else if (a === "ed-hc") ed.look.hc = v; else if (a === "ed-gl") ed.look.gl = v;
    else if (a === "ed-lv") ed.level = v < 0 ? null : v;
    else if (a === "ed-rand") ed.look = randomLook();
    else if (a === "ed-cancel") { editing = false; ed = null; }
    render(); return;
  }
  // Host form
  if (a.startsWith("hp-") && hf) {
    const k = +t.dataset.b;
    if (a === "hp-court") toggleCourt(hf.plan, k, +t.dataset.n);
    else if (a === "hp-addblk") addHour(hf.plan);
    else if (a === "hp-delblk") hf.plan.splice(k, 1);
    else if (a === "hp-load") { const p = presets()[+t.dataset.i]; if (p) { hf = Object.assign({}, hf, { title: p.title, start: p.start, estMin: p.estMin, plan: clone(p.plan) }); msg = "Loaded “" + p.name + "”. Check the court numbers for this week."; } }
    else if (a === "hp-pdel") { const list = presets(); list.splice(+t.dataset.i, 1); lsSet("lineup.presets", JSON.stringify(list)); }
    else if (a === "hp-psave") { const n = cleanName((document.getElementById("hp-pname") || {}).value) || hf.title || "Preset"; savePreset(n, hf); presetNaming = false; msg = "Preset “" + n + "” saved on this phone."; }
    render(); return;
  }
  if (a === "pname1") { presetNaming = true; render(); const el = document.querySelector("[id$='-pname']"); if (el) el.focus(); return; }
  if (a === "pname0") { presetNaming = false; render(); return; }
  if (a === "copy") {
    const txt = asText();
    try { navigator.clipboard.writeText(txt).then(() => { msg = "Copied. Paste it into your group chat."; copyText = null; render(); }, () => { copyText = txt; render(); }); }
    catch (err) { copyText = txt; render(); }
    return;
  }
  if (a === "share") {
    const url = shareUrl(), text = "Join " + (st ? st.title : "the badminton session") + " (code " + code + ")";
    if (navigator.share) { try { await navigator.share({ title: st ? st.title : "Badminton Line-Up", text, url }); } catch (err) {} return; }
    try { await navigator.clipboard.writeText(url); msg = "Link copied: " + url; } catch (err) { msg = "Share this link: " + url; }
    render(); return;
  }
  if (a === "hostjoin") {
    const p = profile(); if (!p) return;
    return act(() => store.setPlayer(code, store.uid, { name: cleanName(p.name), here: true, rest: false, readyAt: now(), look: encodeLook(p.look), level: p.level == null ? null : p.level, joinedAt: now() }));
  }
  if (a === "onlyhost") { const o = lsJson("lineup.onlyhost", {}); o[code] = 1; lsSet("lineup.onlyhost", JSON.stringify(o)); render(); return; }
  if (a === "tab") { tab = t.dataset.t; editing = false; render(); window.scrollTo(0, 0); return; }
  if (a === "closecopy") { copyText = null; render(); return; }
  if (a === "install") { if (installEvt) { installEvt.prompt(); try { await installEvt.userChoice; } catch (err) {} installEvt = null; render(); } return; }
  if (a === "noinstall") { hideInstall = true; lsSet("lineup.noinstall", "1"); render(); return; }
  if (!st) return;

  if (a === "claim0") { claimFor = null; formErr.name = "Pick a different name, for example with an initial."; render(); return; }
  if (a === "claim1" && claimFor) {
    const o = claimFor, look = typeof o.look === "number" ? o.look : encodeLook(ed.look), level = o.level != null ? o.level : ed.level;
    const data = { name: o.name, here: !!o.here, rest: !!o.rest, look, level: level == null ? null : level, joinedAt: o.joinedAt || now(), claims: o.id };
    if (o.readyAt) data.readyAt = o.readyAt;
    claimFor = null;
    saveProfile({ name: o.name, look: decodeLook(look), level: data.level });
    return act(async () => { await store.setPlayer(code, store.uid, data); note("back", o.name); });
  }
  const d = myDoc();
  if (d) {
    if (a === "me-in") return playerDo(d, { here: true, rest: false, skip: 0, readyAt: now() }, "in");
    if (a === "me-out") return playerDo(d, { here: false, rest: false, skip: 0 }, "out");
    if (a === "me-skip") return playerDo(d, skipOne(d), "skip");
    if (a === "me-skip0") return playerDo(d, { skip: 0 }, "unskip");
    if (a === "me-ready") return playerDo(d, history(st.games).busy[d.name] ? { rest: false } : { rest: false, readyAt: now() }, "ready");
    if (a === "myedit") { startEditor({ name: d.name, look: typeof d.look === "number" ? d.look : null, level: d.level }); editing = true; render(); return; }
    if (a === "leave1") { confirmLeave = true; render(); return; }
    if (a === "leave0") { confirmLeave = false; render(); return; }
    if (a === "leave2") { confirmLeave = false; return act(async () => { await note("left", d.name); await store.removePlayer(code, d.id); }); }
  }
  if (a === "g-end") { picking = t.dataset.id; render(); return; }
  if (a === "pick0") { picking = null; render(); return; }
  if (a === "g-res") { const w = +t.dataset.w; picking = null; confetti(t); return endGame(t.dataset.id, w); }
  if (a === "r-ok" || a === "r-bad") return confirmResult(t.dataset.id, a === "r-ok");
  if (a === "r-late") return reportLater(t.dataset.id, +t.dataset.w);
  if (a === "h-res" && isHost()) return hostSetResult(t.dataset.id, +t.dataset.w);
  if (a === "g-undo") return undoGame(t.dataset.id);

  if (!isHost()) return;
  const p = players.find((x) => x.id === t.dataset.id);
  if (a === "p-in" && p) return playerDo(p, { here: true, rest: false, skip: 0, readyAt: now() }, "in");
  if (a === "p-out" && p) return playerDo(p, { here: false, rest: false, skip: 0 }, "out");
  if (a === "p-skip" && p) return playerDo(p, skipOne(p), "skip");
  if (a === "p-skip0" && p) return playerDo(p, { skip: 0 }, "unskip");
  if (a === "p-ready" && p) return playerDo(p, history(st.games).busy[p.name] ? { rest: false } : { rest: false, readyAt: now() }, "ready");
  if (a === "p-remove" && p) return act(async () => { await note("removed", p.name); await store.removePlayer(code, p.id); });
  // Session court plan
  if (a === "sp-court" || a === "sp-addblk" || a === "sp-delblk") {
    const k = +t.dataset.b, n = +t.dataset.n;
    return change((s) => {
      if (!s.plan) return false;
      const P = planState(s, now()), cur = P && !P.over ? P.k : -1;
      if (a === "sp-court") { if (s.started && P && (P.over || k < P.k)) return false; toggleCourt(s.plan, k, n); }
      else if (a === "sp-addblk") addHour(s.plan);
      else { if (s.started && P && k <= P.k) return false; s.plan.splice(k, 1); }
      s.courts = s.plan[0].courts.length;
      if (s.started && (a !== "sp-court" || k === cur)) { const c = courtList(s, now()); pushLog(s, "courts", c.length ? c.join(", ") : "none"); }
    });
  }
  if (a === "sp-psave") { const n = cleanName((document.getElementById("sp-pname") || {}).value) || st.title || "Preset"; savePreset(n, st); presetNaming = false; msg = "Preset “" + n + "” saved on this phone."; render(); return; }
  if (a === "start") {
    if (players.filter((x) => x.here && !x.rest).length < 4) { msg = "At least 4 people need to be checked in to start."; render(); return; }
    if (st.plan && !courtsNow().length) { msg = "The booked hours are over. Add an hour or change the start time first."; render(); return; }
    confetti(t);
    return change((s) => { s.started = true; s.ended = false; s.startedAt = now(); s.date = isoDate(new Date()); s.games = []; pushLog(s, "play"); });
  }
  if (a === "court-inc" || a === "court-dec") { const dlt = a === "court-inc" ? 1 : -1; return change((s) => { s.courts = Math.max(1, Math.min(20, s.courts + dlt)); pushLog(s, "courts", String(s.courts)); }); }
  if (a === "end1") { confirmEnd = true; render(); return; }
  if (a === "end0") { confirmEnd = false; render(); return; }
  if (a === "end2") { confirmEnd = false; return change((s) => { s.ended = true; pushLog(s, "end"); s.games.forEach((g) => { if (g.status === "called") { g.status = "cancelled"; g.endedAt = now(); } else if (g.status === "playing") { g.status = "done"; g.endedAt = now(); } }); }); }
  if (a === "reopen") return change((s) => { s.ended = false; pushLog(s, "reopen"); });
});
// A little burst of colour from a button (games finished, play started). Skipped if the phone asks for less motion.
function confetti(from) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const r = from.getBoundingClientRect(), box = document.createElement("div"), cols = ["#ffd23f", "#ff6b6b", "#4cc9f0", "#9b5de5", "#1f9d55", "#ffffff"];
  box.className = "confetti";
  for (let i = 0; i < 36; i++) {
    const p = document.createElement("i");
    p.style.left = (r.left + r.width / 2 + (Math.random() - 0.5) * r.width) + "px";
    p.style.top = (r.top + (Math.random() - 0.5) * 20) + "px";
    p.style.background = cols[i % cols.length];
    p.style.setProperty("--dx", ((Math.random() - 0.5) * 260) + "px");
    p.style.setProperty("--rot", (Math.random() * 720 - 360) + "deg");
    p.style.animationDelay = (Math.random() * 0.15) + "s";
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 1800);
}

$app.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = e.target.id;
  if (id === "f-join") {
    const c = cleanCode(document.getElementById("j-code").value);
    if (c.length < 4) { formErr.join = "Codes are 5 letters and numbers, for example K7QPA."; render(); return; }
    location.href = location.pathname + "?s=" + c; return;
  }
  if (id === "f-prof") {
    const name = cleanName(ed.name);
    if (!name) { formErr.prof = "Type your name first."; render(); return; }
    formErr.prof = ""; saveProfile({ name, look: ed.look, level: ed.level }); ed = null; msg = "Character saved."; location.hash = ""; return;
  }
  if (id === "f-host") {
    if (!store) { formErr.host = storeErr || "Still connecting. Try again in a moment."; render(); return; }
    const empty = hf.plan.findIndex((b) => !b.courts.length);
    if (empty >= 0) { formErr.host = "Pick at least one court for " + addMin(hf.start, 60 * empty) + "–" + addMin(hf.start, 60 * (empty + 1)) + ", or remove that hour."; render(); return; }
    busy = true; formErr.host = ""; render();
    lsSet("lineup.lasthost", JSON.stringify({ title: hf.title, start: hf.start, estMin: hf.estMin, plan: hf.plan }));
    for (let tries = 0; tries < 5; tries++) {
      const c = newCode();
      try {
        await store.createSession(c, newState(hf));
        const p = profile();
        if (p && p.name && hf.play !== false) {
          try { await store.setPlayer(c, store.uid, { name: cleanName(p.name), here: false, rest: false, look: encodeLook(p.look), level: p.level == null ? null : p.level, joinedAt: now() }); } catch (e) {}
        }
        location.href = location.pathname + "?s=" + c; return;
      }
      catch (err) { if (!err || err.code !== "already-exists") { busy = false; formErr.host = "Could not create the session (" + ((err && err.code) || "error") + "). Check your signal and try again."; render(); return; } }
    }
    busy = false; formErr.host = "Could not find a free code. Try again."; render(); return;
  }
  if (id === "f-name") {
    const name = cleanName(ed.name);
    if (!name) { formErr.name = "Type your name first."; render(); return; }
    const other = findName(name, store.uid);
    if (other) { formErr.name = ""; claimFor = other; render(); return; }
    formErr.name = "";
    saveProfile({ name, look: ed.look, level: ed.level });
    return act(() => store.setPlayer(code, store.uid, { name, here: false, rest: false, look: encodeLook(ed.look), level: ed.level, joinedAt: now() }));
  }
  if (id === "f-edit") {
    const d = myDoc(); if (!d) return;
    editing = false;
    saveProfile({ name: d.name, look: ed.look, level: ed.level });
    const look = encodeLook(ed.look), level = ed.level; ed = null;
    return setMe(d.id, { look, level });
  }
  if (id === "f-add" && isHost()) {
    const name = cleanName(document.getElementById("a-name").value);
    if (!name) return;
    if (findName(name, null)) { formErr.add = name + " is already on the list."; render(); return; }
    formErr.add = "";
    return act(() => store.setPlayer(code, store.newPlayerId(), { name, here: true, rest: false, readyAt: now(), look: freeLook(usedLooks(null)), joinedAt: now(), byHost: true }));
  }
});

$app.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "ed-name" && ed) ed.name = t.value;
  if (t.dataset.hf && hf) hf[t.dataset.hf] = t.dataset.hf === "estMin" ? +t.value : t.value;
});
$app.addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.hf && hf) { hf[t.dataset.hf] = t.dataset.hf === "estMin" ? +t.value : t.value; if (t.dataset.hf === "start") render(); return; }
  if (t.id === "h-play" && hf) { hf.play = t.checked; return; }
  if (t.id === "mix" && isHost()) { const val = t.checked; change((s) => { s.mix = val; }); return; }
  if (!isHost() || !st || !t.dataset.f) return;
  const f = t.dataset.f, val = t.value;
  change((s) => {
    if (s.started) return false;
    if (f === "courts") s.courts = Math.max(1, Math.min(20, Math.round(+val) || 1));
    else if (f === "estMin") s.estMin = +val;
    else s[f] = f === "title" ? val.slice(0, 40) : val;
  });
});
$app.addEventListener("focusout", () => { if (deferredRender) setTimeout(() => { if (deferredRender) safeRender(); }, 0); });
window.addEventListener("hashchange", () => { view = location.hash.slice(1); msg = ""; formErr = {}; presetNaming = false; if (view === "me") ed = null; if (!code) { render(); window.scrollTo(0, 0); } });
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; safeRender(); });
// Keep "playing 7 min" and the estimates current, and call games onto courts when a new booked hour begins.
setInterval(() => { if (live()) { safeRender(); autoFill(); } }, 30000);

// ---------- start ----------
render();
const slowTimer = setTimeout(() => { slow = true; if (code && !sessLoaded) render(); }, 10000);
(async () => {
  try { store = await createStore(); }
  catch (e) { storeErr = "Could not connect (" + ((e && e.code) || "error") + "). Check your signal and reopen the app."; clearTimeout(slowTimer); render(); return; }
  if (!code) { render(); return; }
  store.watchSession(code, (s) => {
    clearTimeout(slowTimer);
    sessLoaded = true; sess = s;
    if (!s) { st = null; render(); return; }
    if (s.state.v !== 3) { storeErr = "This session was made with an older version of the app. Start a new one."; render(); return; }
    if (st && !st.ended && s.state.ended) { tab = "me"; editing = false; } // show everyone the awards
    st = s.state; remember(st);
    // When you're called to a court, jump to "My game" and give the phone a buzz.
    const d = myDoc(), g = d ? history(st.games).busy[d.name] : null;
    if (g && g.status === "called" && g.id !== lastCalled) { if (lastCalled !== null || tab === "me") { tab = "me"; editing = false; setTimeout(() => window.scrollTo(0, 0), 0); try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) {} } }
    lastCalled = g ? g.id : "";
    safeRender(); autoFill();
  }, (err) => { msg = "Live updates stopped (" + ((err && err.code) || "error") + "). Close and reopen the app."; render(); });
  store.watchPlayers(code, (list) => {
    // Someone who came back on a new phone "claims" their old entry; the old one is then hidden.
    const valid = list.filter((p) => p && typeof p.name === "string"), claimed = {};
    valid.forEach((p) => { if (p.claims) claimed[p.claims] = 1; });
    players = valid.filter((p) => !claimed[p.id]);
    safeRender(); autoFill();
  }, () => {});
})();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("./sw.js").catch(() => {}); });
}
