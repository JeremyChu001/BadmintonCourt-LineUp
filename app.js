import { cmpName } from "./scheduler.js";
import { piece, freeLook } from "./pieces.js";
import { createStore } from "./store.js";
import { fill, history, waiting, forecast as lookAhead, typicalMinutes, isActive } from "./queue.js";

// ---------- helpers ----------
const $app = document.getElementById("app");
const clone = (o) => JSON.parse(JSON.stringify(o));
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const rand32 = () => (Math.random() * 4294967295) >>> 0;
const pad = (n) => String(n).padStart(2, "0");
const isoDate = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const clock = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
const mins = (ms) => Math.max(0, Math.floor(ms / 60000));
const ago = (ms) => { const m = mins(Date.now() - ms); return m < 1 ? "just now" : m + " min"; };
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const cleanCode = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
function newCode() { let s = ""; for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]; return s; }
const cleanName = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 30);
function dateStr(d) { const p = String(d || "").split("-"); if (p.length !== 3) return ""; const dt = new Date(+p[0], +p[1] - 1, +p[2]); if (isNaN(dt)) return ""; return dt.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }); }

// ---------- state ----------
let code = cleanCode(new URLSearchParams(location.search).get("s"));
let store = null, storeErr = "", slow = false;
let sess = null, st = null, sessLoaded = false, players = [];
let msg = "", copyText = null, confirmEnd = false, formErr = {}, busy = false, pending = 0, deferredRender = false, fillTimer = null;
let installEvt = null, hideInstall = lsGet("lineup.noinstall") === "1";
let LOOKS = {};
const standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const demo = () => store && store.mode === "demo";
const isHost = () => !!(sess && store && sess.hostUid === store.uid);
const myDoc = () => (store ? players.find((p) => p.id === store.uid) : null);
const myName = () => { const d = myDoc(); return d ? d.name : ""; };
const pc = (n, s) => piece(n, s, LOOKS);
const shareUrl = () => location.origin + location.pathname + "?s=" + code;
const live = () => !!(st && st.started && !st.ended);

function recent() { try { return JSON.parse(lsGet("lineup.recent") || "[]"); } catch (e) { return []; } }
function remember(s) {
  const list = recent().filter((r) => r.code !== code);
  list.unshift({ code, title: s.title, date: s.date });
  lsSet("lineup.recent", JSON.stringify(list.slice(0, 8)));
}

function newState(f) {
  return { v: 3, title: f.title || "Badminton", date: f.date, start: f.start || "19:00", estMin: +f.estMin || 12,
    courts: Math.max(1, Math.min(20, Math.round(+f.courts) || 2)), seed: rand32(), mix: true,
    started: false, ended: false, startedAt: null, games: [] };
}

// ---------- writing changes ----------
// Every game change is a transaction on the session: read the latest, apply the change, call the next game onto
// any free court, write. Any phone in the session can do this, so the host's phone isn't needed for play to go on.
async function change(fn, okMsg) {
  pending++;
  try {
    await store.updateSession(code, (s) => { const r = fn(s); const f = fill(s, players, Date.now()); return r !== false || f; });
    if (okMsg) msg = okMsg;
  } catch (e) { msg = "That didn’t go through (" + ((e && e.code) || "error") + "). Check your signal and try again."; }
  pending--;
  render();
}
async function setMe(id, data) {
  try { await store.setPlayer(code, id, data); }
  catch (e) { msg = "That didn’t go through (" + ((e && e.code) || "error") + "). Check your signal and try again."; render(); }
}
// Live log: things that aren't visible in the games themselves (check-ins, rests, court changes) are kept as a
// short list in the session, newest last, at most LOG_MAX entries. Game calls, starts and finishes are read
// from the games, and "joined" from each player's registration time.
const LOG_MAX = 150;
function pushLog(s, t, n) { (s.log = s.log || []).push({ t, n: n || "", at: now() }); if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX); }
async function note(t, n) {
  try { await store.updateSession(code, (s) => { pushLog(s, t, n); fill(s, players, Date.now()); return true; }); } catch (e) { /* the log is a nice-to-have */ }
}
async function playerDo(p, data, t) { await setMe(p.id, data); if (t) note(t, p.name); }
// When someone checks in, rests or leaves, the first phone that notices calls a game onto any free court.
function autoFill() {
  clearTimeout(fillTimer);
  if (!live() || !store) return;
  if (!fill(clone(st), players, Date.now())) return;
  fillTimer = setTimeout(() => {
    if (live() && fill(clone(st), players, Date.now())) change(() => false);
  }, 300 + Math.random() * 900);
}

const now = () => Date.now();
const gameById = (s, id) => s.games.find((g) => g.id === id);
function startGame(id) { change((s) => { const g = gameById(s, id); if (!g || g.status !== "called") return false; g.status = "playing"; g.startedAt = now(); }); }
function endGame(id) {
  change((s) => {
    const g = gameById(s, id); if (!g || !isActive(g)) return false;
    if (g.startedAt == null) g.startedAt = g.calledAt;
    g.status = "done"; g.endedAt = now();
  });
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
    g.status = "playing"; delete g.endedAt; pushLog(s, "undo", "Court " + g.court);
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

// ---------- home ----------
function homeHtml() {
  let h = '<header class="top"><div><h1>Badminton Line-Up</h1><p class="meta">Fair doubles for social badminton: who plays on which court, and when.</p></div></header>';
  h += noticesHtml() + installHtml();
  h += '<form class="card" id="f-join"><h2>Join a session</h2><p class="hint">Enter the code the host gave you, or open the link they shared.</p>'
    + '<div class="joinrow"><input id="j-code" class="codein" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" placeholder="CODE" aria-label="Session code"><button class="btn primary" type="submit">Join</button></div>' + errHtml("join") + "</form>";
  h += '<form class="card" id="f-host"><h2>Host a session</h2><p class="hint">You get a code and a link to share. Players register their names, check in when they arrive, and mark their own games started and finished.</p><div class="fields">'
    + field("Name", '<input id="h-title" value="Badminton" maxlength="40">')
    + field("Date", '<input id="h-date" type="date" value="' + isoDate(new Date()) + '">')
    + field("Planned start", '<input id="h-start" type="time" value="19:00">')
    + field("Courts", '<input id="h-courts" type="number" inputmode="numeric" min="1" max="20" value="2">')
    + field("Rough minutes per game", sel("h-est", "", minOpts, 12))
    + "</div>" + errHtml("host") + '<div class="row"><button class="btn primary" type="submit"' + (busy ? " disabled" : "") + ">" + (busy ? "Creating…" : "Create session") + "</button></div></form>";
  const r = recent();
  if (r.length) {
    h += '<section class="card"><h2>Recent sessions</h2><ul class="plist">';
    r.forEach((s) => { h += '<li class="prow"><a class="rlink" href="?s=' + esc(s.code) + '"><b>' + esc(s.title || "Badminton") + '</b> <span class="hint">' + esc(dateStr(s.date)) + " · " + esc(s.code) + "</span></a></li>"; });
    h += "</ul></section>";
  }
  return h;
}

// ---------- session ----------
function headerHtml() {
  const H = history(st.games), played = st.games.filter((g) => g.status === "done").length;
  let meta = esc(dateStr(st.date));
  if (!st.started) meta += (meta ? " · " : "") + "Planned start " + esc(st.start) + " · " + st.courts + " court" + (st.courts === 1 ? "" : "s");
  else meta += (meta ? " · " : "") + "Started " + clock(st.startedAt) + " · " + st.courts + " court" + (st.courts === 1 ? "" : "s") + " · " + played + " game" + (played === 1 ? "" : "s") + " played" + (played ? " · about " + typicalMinutes(st) + " min each" : "");
  if (st.ended) meta += " · Finished";
  return '<header class="top"><div><p class="crumb"><a href="./">Badminton Line-Up</a></p><h1>' + esc(st.title || "Badminton") + (isHost() ? '<span class="badge">Host</span>' : "") + "</h1>"
    + '<p class="meta">' + meta + "</p></div>"
    + '<div class="codebox"><span class="lbl">Code</span><span class="code">' + esc(code) + '</span><div class="row"><button class="btn" data-act="share">Share link</button>' + (st.started ? '<button class="btn" data-act="copy">Copy as text</button>' : "") + "</div></div></header>";
}

function forecast() {
  if (!live()) return [];
  return lookAhead(st, players, now(), Math.max(2, st.courts * 2));
}

function youHtml(fc) {
  const d = myDoc();
  if (!d) {
    if (st.ended) return "";
    return '<form class="card me" id="f-name"><h2>Join this session</h2><p class="hint">Use the name people know you by. It appears on the courts.</p>'
      + '<div class="joinrow"><input id="n-name" maxlength="30" autocomplete="nickname" placeholder="Your name" aria-label="Your name"><button class="btn primary" type="submit">Join</button></div>' + errHtml("name") + "</form>";
  }
  const H = history(st.games), g = H.busy[d.name];
  const status = !d.here ? "Not checked in" : d.rest ? "Resting" : g ? (g.status === "playing" ? "Playing" : "Called") : "Checked in";
  let h = '<section class="me' + (g && live() ? " hot" : "") + '"><div class="me-card"><button class="pbtn" data-act="mylook" title="Change your piece">' + pc(d.name, 56) + '</button><div class="next">'
    + '<span class="big">' + esc(d.name) + ' <span class="pill' + (d.here && !d.rest ? " on" : "") + '">' + status + "</span></span>";
  const buttons = [];
  if (st.ended) h += '<span class="sub">This session has finished. You played ' + (H.done[d.name] || 0) + " games.</span>";
  else if (!d.here) {
    h += "<span>" + (st.started ? "Check in when you’re at the court and you’ll go into the queue." : "When you get to the court, check in. Games start when the host presses Start play.") + "</span>";
    buttons.push('<button class="btn primary" data-act="me-in">Check in: I’m at the court</button>');
  } else if (!st.started) {
    h += "<span>You’re checked in. Games start when the host presses Start play.</span>";
    buttons.push('<button class="btn" data-act="me-out">Check out</button>');
  } else if (g) {
    const pos = g.players.indexOf(d.name), partner = g.players[pos ^ 1], opp = pos < 2 ? [g.players[2], g.players[3]] : [g.players[0], g.players[1]];
    h += g.status === "called" ? '<span class="big2">Go to Court ' + g.court + "</span>" : '<span class="big2">On Court ' + g.court + " · " + ago(g.startedAt) + "</span>";
    h += '<span class="line">With ' + who(partner) + " against " + who(opp[0]) + " and " + who(opp[1]) + "</span>";
    if (g.status === "called") buttons.push('<button class="btn primary" data-act="g-start" data-id="' + g.id + '">We’ve started</button>');
    buttons.push('<button class="btn ' + (g.status === "playing" ? "primary" : "") + '" data-act="g-end" data-id="' + g.id + '">Game finished</button>');
    if (d.rest) h += '<span class="sub">You’ll rest after this game.</span>';
    buttons.push(d.rest ? '<button class="btn" data-act="me-ready">Keep playing after this</button>' : '<button class="btn ghost" data-act="me-rest">Rest after this game</button>');
  } else if (d.rest) {
    h += "<span>You’re resting and won’t be called. Tap Ready when you want to play again; you’ll join the back of the queue.</span>";
    buttons.push('<button class="btn primary" data-act="me-ready">Ready to play</button>', '<button class="btn ghost" data-act="me-out">Check out</button>');
  } else {
    const q = waiting(st, players), qi = q.findIndex((x) => x.name === d.name), f = fc.find((x) => x.players.indexOf(d.name) >= 0);
    if (f) {
      const pos = f.players.indexOf(d.name), partner = f.players[pos ^ 1], opp = pos < 2 ? [f.players[2], f.players[3]] : [f.players[0], f.players[1]];
      h += '<span class="big2">Likely next: Court ' + f.court + '</span><span class="sub">About ' + clock(f.at) + ". " + (qi >= 0 ? "You’re " + ordinal(qi + 1) + " in the queue." : "") + "</span>";
      h += '<span class="line">Probably with ' + who(partner) + " against " + who(opp[0]) + " and " + who(opp[1]) + "</span>";
    } else h += "<span>You’re " + ordinal(qi + 1) + " in the queue. You’ll be called when a court comes free and there are four of you waiting.</span>";
    buttons.push('<button class="btn" data-act="me-rest">Rest: skip my turn</button>', '<button class="btn ghost" data-act="me-out">Check out</button>');
  }
  if (st.started) h += '<span class="sub num">' + (H.done[d.name] || 0) + " games played</span>";
  h += "</div></div>";
  if (buttons.length) h += '<div class="row">' + buttons.join("") + "</div>";
  if (!st.started && !st.ended) h += '<div class="row"><button class="btn ghost" data-act="leave">Leave session</button></div>';
  return h + '<p class="hint">Tap your piece to change its colour, hat or glasses.</p></section>';
}
function ordinal(n) { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

function hostHtml() {
  const here = players.filter((p) => p.here && !p.rest).length;
  let h = '<section class="card host"><h2>You’re hosting</h2>';
  if (!st.started) {
    h += '<div class="fields">'
      + field("Name", '<input id="s-title" data-f="title" maxlength="40" value="' + esc(st.title) + '">')
      + field("Date", '<input id="s-date" type="date" data-f="date" value="' + esc(st.date) + '">')
      + field("Planned start", '<input id="s-start" type="time" data-f="start" value="' + esc(st.start) + '">')
      + field("Courts", '<input id="s-courts" type="number" inputmode="numeric" min="1" max="20" data-f="courts" value="' + st.courts + '">')
      + field("Rough minutes per game", sel("s-est", 'data-f="estMin"', minOpts, st.estMin))
      + "</div>";
    const used = Math.min(st.courts, Math.floor(here / 4));
    h += "<p>" + here + " ready to play, " + players.length + " registered. " + (here >= 4 ? used * 4 + " go on " + used + " court" + (used === 1 ? "" : "s") + " straight away" + (here - used * 4 ? "; " + (here - used * 4) + " start in the queue." : ".") : "At least 4 people need to be checked in to start.") + "</p>";
    h += '<div class="row"><button class="btn primary big-btn" data-act="start"' + (here < 4 ? " disabled" : "") + ">Start play</button></div>"
      + '<p class="hint">After that the app runs itself: players tap “Game finished”, and the four who have waited longest are called to that court.</p>';
  } else if (!st.ended) {
    h += '<div class="stepper"><span>Courts</span><button class="btn" data-act="court-dec" aria-label="One fewer court"' + (st.courts <= 1 ? " disabled" : "") + '>−</button><b class="num">' + st.courts + '</b><button class="btn" data-act="court-inc" aria-label="One more court">+</button></div>'
      + '<p class="hint">Removing a court lets the game on it finish; nobody new is called there.</p>'
      + '<label class="check"><input type="checkbox" id="mix"' + (st.mix !== false ? " checked" : "") + "> Mix up groups</label>"
      + '<p class="hint">Stops the same four from being called together again and again, which happens when everyone finishes at the same pace. It sometimes means someone plays two games in a row.</p>'
      + '<p class="hint">You can mark any game started or finished, check people in or out, and put them on a rest.</p>'
      + '<div class="row">' + (confirmEnd ? '<button class="btn danger" data-act="end2">Yes, end the session</button><button class="btn" data-act="end0">Cancel</button>' : '<button class="btn danger" data-act="end1">End session</button>') + "</div>";
  } else h += '<p>The session has ended. Players can still see the results.</p><div class="row"><button class="btn" data-act="reopen">Reopen session</button></div>';
  return h + "</section>";
}

function courtsHtml() {
  const me = myName(), host = isHost();
  let h = '<section class="sec"><h2 class="sec-h">Courts</h2><div class="courts-live">';
  const maxCourt = Math.max(st.courts, ...st.games.filter(isActive).map((g) => g.court));
  for (let c = 1; c <= maxCourt; c++) {
    const g = st.games.find((x) => isActive(x) && x.court === c);
    const lastDone = st.games.filter((x) => x.court === c && x.status === "done").pop();
    const mine = g && me && g.players.indexOf(me) >= 0, can = g && (host || mine);
    h += '<article class="round' + (mine ? " next" : "") + '"><div class="round-h"><span class="rn">Court ' + c + "</span>";
    if (!g) h += '<span class="pill">' + (c > st.courts ? "Closed" : "Free") + "</span></div>"
      + '<p class="hint">' + (c > st.courts ? "Not in use any more." : "Waiting for four players to be free.") + "</p>";
    else {
      h += g.status === "playing" ? '<span class="pill on">Playing · ' + ago(g.startedAt) + "</span>" : '<span class="pill soon">Called ' + (ago(g.calledAt) === "just now" ? "just now" : ago(g.calledAt) + " ago") + "</span>";
      h += "</div>" + '<div class="court">' + courtBody(g.players) + "</div>";
      if (can) h += '<div class="row">' + (g.status === "called" ? '<button class="btn" data-act="g-start" data-id="' + g.id + '">Started</button>' : "")
        + '<button class="btn primary" data-act="g-end" data-id="' + g.id + '">Game finished</button></div>';
    }
    if (lastDone && canUndo(st, lastDone) && (host || (me && lastDone.players.indexOf(me) >= 0))) {
      h += '<p class="hint">Last game here finished ' + ago(lastDone.endedAt) + ' ago. <button class="link" data-act="g-undo" data-id="' + lastDone.id + '">Not finished? Put it back</button></p>';
    }
    h += "</article>";
  }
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
  const host = isHost(), H = history(st.games);
  const rank = (p) => (!p.here ? 3 : p.rest ? 2 : 0);
  const list = players.slice().sort((a, b) => (rank(a) - rank(b)) || cmpName(a.name, b.name));
  const ready = list.filter((p) => p.here && !p.rest).length;
  let h = '<section class="sec"><h2 class="sec-h">Players <span class="count num">' + ready + " ready · " + list.length + " registered</span></h2>";
  if (!list.length) h += '<p class="hint">Nobody has registered yet. Share the link or the code ' + esc(code) + ".</p>";
  else {
    h += '<ul class="plist">';
    list.forEach((p) => {
      const mine = store && p.id === store.uid, g = H.busy[p.name];
      const pill = !p.here ? '<span class="pill">Not here</span>' : p.rest ? '<span class="pill soon">Resting</span>' : g ? '<span class="pill on">Court ' + g.court + "</span>" : '<span class="pill on">Here</span>';
      h += '<li class="prow' + (p.here ? "" : " out") + '">' + pc(p.name, 30) + '<span class="pname">' + esc(p.name) + (mine ? ' <span class="hint">(you)</span>' : "") + "</span>"
        + (st.started ? '<span class="hint num">' + (H.done[p.name] || 0) + " played</span>" : "") + pill;
      if (host && !st.ended) {
        h += '<span class="pact">';
        if (!p.here) h += '<button class="btn sm" data-act="p-in" data-id="' + esc(p.id) + '">Check in</button>';
        else {
          if (st.started) h += '<button class="btn sm" data-act="' + (p.rest ? "p-ready" : "p-rest") + '" data-id="' + esc(p.id) + '">' + (p.rest ? "Ready" : "Rest") + "</button>";
          h += '<button class="btn sm ghost" data-act="p-out" data-id="' + esc(p.id) + '">Out</button>';
        }
        if (!H.games[p.name] && !mine) h += '<button class="btn sm ghost" data-act="p-remove" data-id="' + esc(p.id) + '" aria-label="Remove ' + esc(p.name) + '">✕</button>';
        h += "</span>";
      }
      h += "</li>";
    });
    h += "</ul>";
  }
  if (host && !st.ended) h += '<form class="joinrow" id="f-add"><input id="a-name" maxlength="30" placeholder="Add someone without a phone" aria-label="Player name"><button class="btn" type="submit">Add and check in</button></form>' + errHtml("add");
  return h + "</section>";
}

function feed() {
  const E = [], pair = (g) => g.players[0] + " & " + g.players[1] + " v " + g.players[2] + " & " + g.players[3];
  players.forEach((p) => { if (p.joinedAt) E.push({ at: p.joinedAt, i: "👋", n: p.name, x: p.byHost ? " was added by the host" : " joined" }); });
  st.games.forEach((g) => {
    if (g.status === "cancelled") return;
    E.push({ at: g.calledAt, i: "📣", x: "Court " + g.court + " called: " + pair(g), names: g.players });
    if (g.startedAt != null && g.startedAt !== g.calledAt) E.push({ at: g.startedAt, i: "🏸", x: "Court " + g.court + " has started", names: g.players });
    if (g.status === "done" && g.endedAt) E.push({ at: g.endedAt, i: "🏁", x: "Court " + g.court + " has ended · " + mins(g.endedAt - (g.startedAt != null ? g.startedAt : g.calledAt)) + " min", names: g.players });
  });
  const L = { in: ["✅", " checked in"], out: ["🚪", " checked out"], rest: ["😴", " is resting"], ready: ["💪", " is ready to play"], left: ["👋", " left the session"], removed: ["✖️", " was removed"],
    play: ["🎉", "Play started!"], end: ["🛑", "The session has ended"], reopen: ["🔄", "The session was reopened"] };
  (st.log || []).forEach((e) => {
    if (e.t === "courts") E.push({ at: e.at, i: "🔢", x: "Now playing on " + e.n + " court" + (e.n === "1" ? "" : "s") });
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
  if (E.length > 12) h += '<details class="more"><summary>Show earlier (' + (E.length - 12) + ")</summary><ul class=\"log\">" + E.slice(12, 200).map(row).join("") + "</ul></details>";
  return h + "</section>";
}

function finishedHtml() {
  const done = st.games.filter((g) => g.status === "done").slice().reverse();
  if (!done.length) return "";
  let h = '<details class="sec"><summary class="sec-h">Finished games <span class="count num">' + done.length + "</span></summary><ul class=\"plist\">";
  done.forEach((g) => {
    h += '<li class="prow"><span class="hint num">' + clock(g.startedAt) + "–" + clock(g.endedAt) + " · C" + g.court + '</span><span class="pname">' + esc(g.players[0]) + " & " + esc(g.players[1]) + " v " + esc(g.players[2]) + " & " + esc(g.players[3]) + "</span></li>";
  });
  return h + "</ul></details>";
}

function sessionHtml() {
  const fc = forecast();
  let h = headerHtml() + noticesHtml() + installHtml() + youHtml(fc);
  if (isHost()) h += hostHtml();
  if (st.started) h += courtsHtml();
  if (live()) h += upNextHtml(fc);
  h += playersHtml();
  if (st.started) h += finishedHtml();
  h += logHtml();
  return h;
}

function asText() {
  let out = (st.title || "Badminton") + " — " + dateStr(st.date) + "\n\n";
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
  if (!code) h = homeHtml();
  else if (storeErr) h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header><p class="w">' + esc(storeErr) + '</p><p><a href="./">Back to the start</a></p>';
  else if (!sessLoaded) h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header><p class="hint">' + (slow ? "Still trying to reach the session. Check your signal; it appears as soon as it loads." : "Loading session " + esc(code) + "…") + "</p>";
  else if (!sess) h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header><section class="card"><h2>No session with code ' + esc(code) + '</h2><p>Check the code with the host. Codes are 5 letters and numbers.</p><div class="row"><a class="btn" href="./">Back to the start</a></div></section>';
  else h = sessionHtml();
  $app.innerHTML = h;
  if (open) $app.querySelectorAll("details").forEach((d) => { d.open = true; });
}
function safeRender() {
  const a = document.activeElement;
  if (a && $app.contains(a) && (a.tagName === "TEXTAREA" || a.tagName === "SELECT" || (a.tagName === "INPUT" && a.type !== "checkbox"))) { deferredRender = true; return; }
  render();
}

function usedLooks(exceptId) { const u = {}; players.forEach((p) => { if (p.id !== exceptId && typeof p.look === "number") u[p.look] = 1; }); return u; }
function nameTaken(name, exceptId) { const k = name.toLowerCase(); return players.some((p) => p.id !== exceptId && p.name.toLowerCase() === k); }

// ---------- events ----------
$app.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-act]"); if (!t || t.disabled) return;
  const a = t.dataset.act;
  msg = "";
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
  if (a === "closecopy") { copyText = null; render(); return; }
  if (a === "install") { if (installEvt) { installEvt.prompt(); try { await installEvt.userChoice; } catch (err) {} installEvt = null; render(); } return; }
  if (a === "noinstall") { hideInstall = true; lsSet("lineup.noinstall", "1"); render(); return; }
  if (!st) return;

  const d = myDoc();
  if (d) {
    if (a === "me-in") return playerDo(d, { here: true, rest: false, readyAt: now() }, "in");
    if (a === "me-out") return playerDo(d, { here: false, rest: false }, "out");
    if (a === "me-rest") return playerDo(d, { rest: true }, "rest");
    if (a === "me-ready") return playerDo(d, history(st.games).busy[d.name] ? { rest: false } : { rest: false, readyAt: now() }, "ready");
    if (a === "mylook") return setMe(d.id, { look: freeLook(usedLooks(d.id), d.look) });
    if (a === "leave" && d) return act(async () => { await note("left", d.name); await store.removePlayer(code, d.id); });
  }
  if (a === "g-start") return startGame(t.dataset.id);
  if (a === "g-end") { confetti(t); return endGame(t.dataset.id); }
  if (a === "g-undo") return undoGame(t.dataset.id);

  if (!isHost()) return;
  const p = players.find((x) => x.id === t.dataset.id);
  if (a === "p-in" && p) return playerDo(p, { here: true, rest: false, readyAt: now() }, "in");
  if (a === "p-out" && p) return playerDo(p, { here: false, rest: false }, "out");
  if (a === "p-rest" && p) return playerDo(p, { rest: true }, "rest");
  if (a === "p-ready" && p) return playerDo(p, history(st.games).busy[p.name] ? { rest: false } : { rest: false, readyAt: now() }, "ready");
  if (a === "p-remove" && p) return act(async () => { await note("removed", p.name); await store.removePlayer(code, p.id); });
  if (a === "start") {
    if (players.filter((x) => x.here && !x.rest).length < 4) { msg = "At least 4 people need to be checked in to start."; render(); return; }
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
async function act(fn) { try { await fn(); } catch (e) { msg = "That didn’t go through (" + ((e && e.code) || "error") + "). Check your signal and try again."; render(); } }

$app.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = e.target.id;
  if (id === "f-join") {
    const c = cleanCode(document.getElementById("j-code").value);
    if (c.length < 4) { formErr.join = "Codes are 5 letters and numbers, for example K7QPA."; render(); return; }
    location.search = "?s=" + c; return;
  }
  if (id === "f-host") {
    if (!store) { formErr.host = storeErr || "Still connecting. Try again in a moment."; render(); return; }
    const f = { title: document.getElementById("h-title").value.trim(), date: document.getElementById("h-date").value, start: document.getElementById("h-start").value,
      courts: document.getElementById("h-courts").value, estMin: document.getElementById("h-est").value };
    busy = true; formErr.host = ""; render();
    for (let tries = 0; tries < 5; tries++) {
      const c = newCode();
      try { await store.createSession(c, newState(f)); location.search = "?s=" + c; return; }
      catch (err) { if (!err || err.code !== "already-exists") { busy = false; formErr.host = "Could not create the session (" + ((err && err.code) || "error") + "). Check your signal and try again."; render(); return; } }
    }
    busy = false; formErr.host = "Could not find a free code. Try again."; render(); return;
  }
  if (id === "f-name") {
    const name = cleanName(document.getElementById("n-name").value);
    if (!name) { formErr.name = "Type your name first."; render(); return; }
    if (nameTaken(name, store.uid)) { formErr.name = "Someone called " + name + " has already joined. Add an initial, for example " + name + " K."; render(); document.getElementById("n-name").value = name; return; }
    formErr.name = "";
    return act(() => store.setPlayer(code, store.uid, { name, here: false, rest: false, look: freeLook(usedLooks(store.uid)), joinedAt: now() }));
  }
  if (id === "f-add" && isHost()) {
    const name = cleanName(document.getElementById("a-name").value);
    if (!name) return;
    if (nameTaken(name, null)) { formErr.add = name + " is already on the list."; render(); return; }
    formErr.add = "";
    return act(() => store.setPlayer(code, store.newPlayerId(), { name, here: true, rest: false, readyAt: now(), look: freeLook(usedLooks(null)), joinedAt: now(), byHost: true }));
  }
});

$app.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "mix" && isHost()) { const v = t.checked; change((s) => { s.mix = v; }); return; }
  if (!isHost() || !st || !t.dataset.f) return;
  const f = t.dataset.f, v = t.value;
  change((s) => {
    if (s.started) return false;
    if (f === "courts") s.courts = Math.max(1, Math.min(20, Math.round(+v) || 1));
    else if (f === "estMin") s.estMin = +v;
    else s[f] = f === "title" ? v.slice(0, 40) : v;
  });
});
$app.addEventListener("focusout", () => { if (deferredRender) setTimeout(() => { if (deferredRender) safeRender(); }, 0); });
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; safeRender(); });
// Keep "playing 7 min" and the estimates current.
setInterval(() => { if (live()) safeRender(); }, 30000);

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
    st = s.state; remember(st);
    safeRender(); autoFill();
  }, (err) => { msg = "Live updates stopped (" + ((err && err.code) || "error") + "). Close and reopen the app."; render(); });
  store.watchPlayers(code, (list) => {
    players = list.filter((p) => p && typeof p.name === "string");
    safeRender(); autoFill();
  }, () => {});
})();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("./sw.js").catch(() => {}); });
}
