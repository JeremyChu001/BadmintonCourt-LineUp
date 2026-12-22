import { regenerate, slotList, statsOf, cleanNames, cmpName } from "./scheduler.js";
import { piece, freeLook } from "./pieces.js";
import { createStore } from "./store.js";

// ---------- helpers ----------
const $app = document.getElementById("app");
const clone = (o) => JSON.parse(JSON.stringify(o));
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const rand32 = () => (Math.random() * 4294967295) >>> 0;
const pad = (n) => String(n).padStart(2, "0");
const isoDate = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const nowHHMM = () => { const d = new Date(); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const cleanCode = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
function newCode() { let s = ""; for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]; return s; }
const cleanName = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 30);

function fmt(start, mins) { const p = String(start || "19:00").split(":"); let m = (+p[0]) * 60 + (+p[1] || 0) + mins; m = ((m % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ":" + pad(m % 60); }
function dateStr(d) { const p = String(d || "").split("-"); if (p.length !== 3) return ""; const dt = new Date(+p[0], +p[1] - 1, +p[2]); if (isNaN(dt)) return ""; return dt.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }); }
function hrs(m) { const h = m / 60; return (Math.round(h * 100) / 100) + (h === 1 ? " hour" : " hours"); }
function minLab(m) { return m < 60 ? m + " min" : (m % 60 ? Math.floor(m / 60) + " h " + (m % 60) + " min" : (m / 60) + (m === 60 ? " hour" : " hours")); }
function inCourts(r, n) { for (let i = 0; i < r.courts.length; i++) if (r.courts[i].indexOf(n) >= 0) return i; return -1; }

// ---------- state ----------
let code = cleanCode(new URLSearchParams(location.search).get("s"));
let store = null, storeErr = "", slow = false;
let sess = null, draft = null, sessLoaded = false, players = [], playersLoaded = false;
let saveTimer = null, saveStatus = "", rosterTimer = null, deferredRender = false;
let msg = "", copyText = null, swapSel = null, confirmEnd = false, formErr = {}, busy = false;
let onlyMine = lsGet("lineup.mine") === "1", hideDone = lsGet("lineup.hide") !== "0";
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

function recent() { try { return JSON.parse(lsGet("lineup.recent") || "[]"); } catch (e) { return []; } }
function remember(st) {
  const list = recent().filter((r) => r.code !== code);
  list.unshift({ code, title: st.title, date: st.date });
  lsSet("lineup.recent", JSON.stringify(list.slice(0, 8)));
}

// ---------- session logic ----------
function newState(f) {
  const courts = Math.max(1, Math.min(20, +f.courts || 2));
  return { v: 2, title: f.title || "Badminton", date: f.date, start: f.start || "19:00", gameMin: +f.gameMin || 10, seed: rand32(),
    blocks: [{ minutes: +f.minutes || 120, courts, players: [] }], courtPlan: [{ from: 0, courts }],
    started: false, ended: false, rounds: [], doneThrough: -1 };
}
function courtsAt(st, i) { let c = st.courtPlan[0].courts; st.courtPlan.forEach((e) => { if (e.from <= i) c = e.courts; }); return c; }
const presentNames = () => cleanNames(players.filter((p) => p.here).map((p) => p.name));
// Round doneThrough+1 is on court now, so changes only reach the rounds after it.
const lockFrom = () => draft.doneThrough + 2;
function rebuild(from) {
  const present = presentNames();
  const rest = (i) => players.filter((p) => p.here && p.rest === i).map((p) => p.name);
  regenerate(draft, from, { avail: () => present, courts: (i) => courtsAt(draft, i), rest });
}
// A player can ask to rest the next round that has not gone on court yet.
const restRound = (st) => st.doneThrough + 2;
const isResting = (p, st) => !!(p && st.started && p.here && p.rest === restRound(st));
function nextFor(st, n) {
  for (let i = st.doneThrough + 1; i < st.rounds.length; i++) { const ci = inCourts(st.rounds[i], n); if (ci >= 0) return { i, ci }; }
  return null;
}

// ---------- page pieces ----------
function who(n) { return '<span class="who">' + pc(n, 22) + '<span class="nm">' + esc(n) + "</span></span>"; }
function chip(n, ri, swap) {
  const cls = "chip" + (n === myName() ? " you" : "") + (swapSel && swapSel.r === ri && swapSel.n === n ? " sel" : "");
  const inner = pc(n, 30) + '<span class="nm">' + esc(n) + "</span>";
  if (swap) return '<button class="' + cls + '" data-act="swap" data-r="' + ri + '" data-n="' + esc(n) + '" title="Tap two names in this round to swap them">' + inner + "</button>";
  return '<span class="' + cls + '">' + inner + "</span>";
}
function courtHtml(c, ci, ri, swap) {
  return '<div class="court"><div class="court-n">Court ' + (ci + 1) + '</div><div class="court-body">'
    + '<div class="team">' + chip(c[0], ri, swap) + chip(c[1], ri, swap) + "</div>"
    + '<div class="net"><span>v</span></div>'
    + '<div class="team">' + chip(c[2], ri, swap) + chip(c[3], ri, swap) + "</div></div></div>";
}
function field(label, ctrl) { return '<label class="field"><span>' + label + "</span>" + ctrl + "</label>"; }
function sel(id, attrs, opts, val, lab) { return '<select id="' + id + '" ' + attrs + ">" + opts.map((o) => '<option value="' + o + '"' + (o == val ? " selected" : "") + ">" + (lab ? lab(o) : o) + "</option>").join("") + "</select>"; }
const errHtml = (k) => (formErr[k] ? '<p class="w">' + esc(formErr[k]) + "</p>" : "");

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
  const today = isoDate(new Date());
  let h = '<header class="top"><div><h1>Badminton Line-Up</h1><p class="meta">Fair doubles for social badminton: who plays on which court, and when.</p></div></header>';
  h += noticesHtml() + installHtml();
  h += '<form class="card" id="f-join"><h2>Join a session</h2><p class="hint">Enter the code the host gave you, or open the link they shared.</p>'
    + '<div class="joinrow"><input id="j-code" class="codein" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" placeholder="CODE" aria-label="Session code"><button class="btn primary" type="submit">Join</button></div>' + errHtml("join") + "</form>";
  h += '<form class="card" id="f-host"><h2>Host a session</h2><p class="hint">You get a code and a link to share. Players register their own names, then check in when they arrive.</p><div class="fields">'
    + field("Name", '<input id="h-title" value="Badminton" maxlength="40">')
    + field("Date", '<input id="h-date" type="date" value="' + today + '">')
    + field("Planned start", '<input id="h-start" type="time" value="19:00">')
    + field("Length", sel("h-min", "", [30, 45, 60, 90, 120, 150, 180, 240], 120, minLab))
    + field("Courts", '<input id="h-courts" type="number" inputmode="numeric" min="1" max="20" value="2">')
    + field("Minutes per game", sel("h-game", "", [6, 8, 10, 12, 15, 20], 10))
    + '</div>' + errHtml("host") + '<div class="row"><button class="btn primary" type="submit"' + (busy ? " disabled" : "") + ">" + (busy ? "Creating…" : "Create session") + "</button></div></form>";
  const r = recent();
  if (r.length) {
    h += '<section class="card"><h2>Recent sessions</h2><ul class="plist">';
    r.forEach((s) => { h += '<li class="prow"><a class="rlink" href="?s=' + esc(s.code) + '"><b>' + esc(s.title || "Badminton") + "</b> " + '<span class="hint">' + esc(dateStr(s.date)) + " · " + esc(s.code) + "</span></a></li>"; });
    h += "</ul></section>";
  }
  return h;
}

// ---------- session screen ----------
function headerHtml(st) {
  const tm = st.blocks[0].minutes;
  let h = '<header class="top"><div><p class="crumb"><a href="./">Badminton Line-Up</a></p><h1>' + esc(st.title || "Badminton") + (isHost() ? '<span class="badge">Host</span>' : "") + "</h1>"
    + '<p class="meta">' + esc(dateStr(st.date)) + (dateStr(st.date) ? " · " : "") + (st.started ? "Started " : "From ") + fmt(st.start, 0) + "–" + fmt(st.start, tm) + " · " + hrs(tm) + " · " + st.gameMin + "-minute games</p></div>"
    + '<div class="codebox"><span class="lbl">Code</span><span class="code">' + esc(code) + '</span><div class="row"><button class="btn" data-act="share">Share link</button>' + (st.started ? '<button class="btn" data-act="copy">Copy as text</button>' : "") + "</div></div></header>";
  if (isHost()) h += '<p class="status" id="savestatus" role="status">' + esc(saveStatus) + "</p>";
  return h;
}

function youHtml(st, slots) {
  const d = myDoc();
  if (!d) {
    if (st.ended) return "";
    return '<form class="card me" id="f-name"><h2>Join this session</h2><p class="hint">Use the name people know you by. It appears on the court list.</p>'
      + '<div class="joinrow"><input id="n-name" maxlength="30" autocomplete="nickname" placeholder="Your name" aria-label="Your name"><button class="btn primary" type="submit">Join</button></div>' + errHtml("name") + "</form>";
  }
  let h = '<section class="me"><div class="me-card"><button class="pbtn" data-act="mylook" title="Change your piece">' + pc(d.name, 56) + '</button><div class="next">'
    + '<span class="big">' + esc(d.name) + ' <span class="pill' + (d.here ? " on" : "") + '">' + (d.here ? "Checked in" : "Not checked in") + "</span></span>";
  if (st.ended) h += '<span class="sub">This session has finished.</span>';
  else if (!st.started) h += "<span>" + (d.here ? "You’re checked in. Games start when the host presses Start play." : "When you get to the court, check in so the host can put you in a game.") + "</span>";
  else if (!d.here) h += "<span>You’re not in any games. Check in when you’re ready to play.</span>";
  else {
    const nx = nextFor(st, d.name);
    if (nx) {
      const r = st.rounds[nx.i], c = r.courts[nx.ci], pos = c.indexOf(d.name), partner = c[pos ^ 1], opp = pos < 2 ? [c[2], c[3]] : [c[0], c[1]];
      h += nx.i === st.doneThrough + 1 ? '<span class="big2">You’re on court now: Court ' + (nx.ci + 1) + "</span>"
        : '<span class="big2">Next game: Round ' + (nx.i + 1) + " · Court " + (nx.ci + 1) + '</span><span class="sub">About ' + fmt(st.start, slots[nx.i].startMin) + (nx.i === st.doneThrough + 2 ? ", straight after this round" : "") + "</span>";
      h += '<span class="line">With ' + who(partner) + " against " + who(opp[0]) + " and " + who(opp[1]) + "</span>";
    } else if (isResting(d, st)) h += "<span>You’re resting in round " + (restRound(st) + 1) + ". You’ll be back in the games after that.</span>";
    else h += "<span>You’re checked in. You’ll be put into the games from the next round.</span>";
    if (isResting(d, st) && nx) h += '<span class="sub">Resting in round ' + (restRound(st) + 1) + ".</span>";
    const S = statsOf(st.rounds), D = statsOf(st.rounds, st.doneThrough);
    h += '<span class="sub num">' + (S.games[d.name] || 0) + " games planned · " + (D.games[d.name] || 0) + " played</span>";
  }
  h += "</div></div>";
  if (!st.ended) h += '<div class="row"><button class="btn ' + (d.here ? "" : "primary") + '" data-act="me-here">' + (d.here ? "Check out" : "Check in: I’m at the court") + "</button>"
    + (st.started && d.here && restRound(st) < st.rounds.length ? '<button class="btn" data-act="me-rest">' + (isResting(d, st) ? "Cancel rest" : "Rest round " + (restRound(st) + 1)) + "</button>" : "")
    + (!st.started ? '<button class="btn ghost" data-act="leave">Leave session</button>' : "") + "</div>";
  return h + '<p class="hint">Tap your piece to change its colour, hat or glasses.</p></section>';
}

function hostHtml(st, slots) {
  const here = presentNames().length;
  let h = '<section class="card host"><h2>You’re hosting</h2>';
  if (!st.started) {
    h += '<div class="fields">'
      + field("Name", '<input id="s-title" data-f="title" maxlength="40" value="' + esc(st.title) + '">')
      + field("Date", '<input id="s-date" type="date" data-f="date" value="' + esc(st.date) + '">')
      + field("Planned start", '<input id="s-start" type="time" data-f="start" value="' + esc(st.start) + '">')
      + field("Length", sel("s-min", 'data-f="minutes"', [30, 45, 60, 90, 120, 150, 180, 240], st.blocks[0].minutes, minLab))
      + field("Courts", '<input id="s-courts" type="number" inputmode="numeric" min="1" max="20" data-f="courts" value="' + courtsAt(st, 0) + '">')
      + field("Minutes per game", sel("s-game", 'data-f="gameMin"', [6, 8, 10, 12, 15, 20], st.gameMin))
      + "</div>";
    const used = Math.min(courtsAt(st, 0), Math.floor(here / 4));
    h += "<p>" + here + " checked in of " + players.length + " registered. " + (here >= 4 ? used * 4 + " will play on " + used + " court" + (used === 1 ? "" : "s") + " in the first round" + (here - used * 4 ? ", " + (here - used * 4) + " sitting out." : ".") : "At least 4 people need to be checked in to start.") + "</p>";
    h += '<div class="row"><button class="btn primary big-btn" data-act="start"' + (here < 4 ? " disabled" : "") + ">Start play</button></div>"
      + '<p class="hint">Round 1 goes on court as soon as you press Start play, and game times are counted from then. Keep this app open during the session: when people check in or out, your phone rebuilds the rounds for everyone.</p>';
  } else if (!st.ended) {
    const cur = st.doneThrough + 1, nextCourts = courtsAt(st, lockFrom());
    if (cur < st.rounds.length) h += "<p>Round " + (cur + 1) + " is on court. Tap <b>Round " + (cur + 1) + " finished</b> when it ends to send the next round on.</p>";
    else h += "<p>All rounds are finished.</p>";
    h += '<div class="row">' + (cur < st.rounds.length ? '<button class="btn primary" data-act="finish">Round ' + (cur + 1) + " finished</button>" : "")
      + (st.doneThrough >= 0 ? '<button class="btn" data-act="unfinish">Undo</button>' : "") + "</div>";
    h += '<div class="stepper"><span>Courts from round ' + (lockFrom() + 1) + '</span><button class="btn" data-act="court-dec" aria-label="One fewer court"' + (nextCourts <= 1 ? " disabled" : "") + '>−</button><b class="num">' + nextCourts + '</b><button class="btn" data-act="court-inc" aria-label="One more court">+</button></div>';
    h += '<div class="fields">' + field("Session length", sel("s-min2", 'data-f="minutes"', [30, 45, 60, 90, 120, 150, 180, 240].concat(st.blocks[0].minutes).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b), st.blocks[0].minutes, minLab)) + "</div>";
    h += '<p class="hint">' + here + " checked in. Players can ask to rest the next round from their own phone. Tap two names in an upcoming round to swap them; the rounds after it rebalance.</p>";
    h += '<div class="row"><button class="btn" data-act="reshuffle">Reshuffle upcoming rounds</button>'
      + (confirmEnd ? '<button class="btn danger" data-act="end2">Yes, end the session</button><button class="btn" data-act="end0">Cancel</button>' : '<button class="btn danger" data-act="end1">End session</button>') + "</div>";
  } else {
    h += '<p>The session has ended. Players can still see the results.</p><div class="row"><button class="btn" data-act="reopen">Reopen session</button></div>';
  }
  return h + "</section>";
}

function playersHtml(st) {
  const host = isHost(), S = st.started ? statsOf(st.rounds) : null;
  const list = players.slice().sort((a, b) => (b.here - a.here) || cmpName(a.name, b.name));
  const here = list.filter((p) => p.here).length;
  let h = '<section class="sec"><h2 class="sec-h">Players <span class="count num">' + here + " checked in · " + list.length + " registered</span></h2>";
  if (!list.length) h += '<p class="hint">Nobody has registered yet. Share the link or the code ' + esc(code) + ".</p>";
  else {
    h += '<ul class="plist">';
    list.forEach((p) => {
      const mine = store && p.id === store.uid, inRounds = st.rounds.some((r) => inCourts(r, p.name) >= 0 || r.sit.indexOf(p.name) >= 0);
      h += '<li class="prow' + (p.here ? "" : " out") + '">' + pc(p.name, 30) + '<span class="pname">' + esc(p.name) + (mine ? ' <span class="hint">(you)</span>' : "") + "</span>"
        + (S ? '<span class="hint num">' + (S.games[p.name] || 0) + " games</span>" : "")
        + (isResting(p, st) ? '<span class="pill soon">Resting round ' + (restRound(st) + 1) + "</span>" : "")
        + '<span class="pill' + (p.here ? " on" : "") + '">' + (p.here ? "Here" : "Not here") + "</span>";
      if (host && !st.ended) {
        h += '<span class="pact"><button class="btn sm" data-act="p-here" data-id="' + esc(p.id) + '">' + (p.here ? "Check out" : "Check in") + "</button>"
          + (!inRounds && !mine ? '<button class="btn sm ghost" data-act="p-remove" data-id="' + esc(p.id) + '" aria-label="Remove ' + esc(p.name) + '">Remove</button>' : "") + "</span>";
      }
      h += "</li>";
    });
    h += "</ul>";
  }
  if (host && !st.ended) {
    h += '<form class="joinrow" id="f-add"><input id="a-name" maxlength="30" placeholder="Add someone without a phone" aria-label="Player name"><button class="btn" type="submit">Add and check in</button></form>' + errHtml("add");
  }
  return h + "</section>";
}

function scheduleHtml(st, slots) {
  let h = '<section class="sec"><h2 class="sec-h">Games</h2><div class="filters">';
  if (myName()) h += '<label><input type="checkbox" id="flt-mine"' + (onlyMine ? " checked" : "") + "> Only my games</label>";
  if (st.doneThrough >= 0) h += '<label><input type="checkbox" id="flt-done"' + (hideDone ? " checked" : "") + "> Hide finished rounds</label>";
  h += '</div><div class="rounds">';
  let shown = 0;
  slots.forEach((sl, i) => {
    const r = st.rounds[i]; if (!r) return;
    const done = i <= st.doneThrough, now = i === st.doneThrough + 1 && !st.ended, nxt = i === st.doneThrough + 2 && !st.ended;
    if (done && hideDone) return;
    if (onlyMine && myName() && inCourts(r, myName()) < 0) return;
    shown++;
    const swap = isHost() && !done && !st.ended;
    const pill = done ? '<span class="pill">Finished</span>' : now ? '<span class="pill on">On court now</span>' : nxt ? '<span class="pill soon">Next</span>' : "";
    const fin = isHost() && now ? '<button class="btn primary sm" data-act="finish">Finished</button>' : "";
    h += '<article class="round' + (done ? " done" : "") + (now ? " next" : "") + '"><div class="round-h"><span class="rn">Round ' + (i + 1) + '</span><span class="time">' + fmt(st.start, sl.startMin) + "–" + fmt(st.start, sl.startMin + st.gameMin) + "</span>" + pill + fin + "</div>";
    if (r.courts.length) h += '<div class="courts">' + r.courts.map((c, ci) => courtHtml(c, ci, i, swap)).join("") + "</div>";
    else h += '<p class="hint">Fewer than 4 players checked in, so no game this round.</p>';
    if (r.sit.length) h += '<div class="sit"><span class="lbl">Sitting out</span>' + r.sit.map((n) => chip(n, i, swap)).join("") + "</div>";
    if (r.rest && r.rest.length) h += '<div class="sit"><span class="lbl">Resting</span>' + r.rest.map((n) => chip(n, i, false)).join("") + "</div>";
    h += "</article>";
  });
  if (!shown) h += '<p class="hint">Nothing to show with these filters.</p>';
  return h + "</div></section>";
}

function sessionHtml() {
  const st = draft, slots = slotList(st);
  let h = headerHtml(st) + noticesHtml() + installHtml() + youHtml(st, slots);
  if (isHost()) h += hostHtml(st, slots);
  if (st.started) h += scheduleHtml(st, slots);
  h += playersHtml(st);
  return h;
}

function asText(st) {
  const slots = slotList(st);
  let out = (st.title || "Badminton") + " — " + dateStr(st.date) + ", " + fmt(st.start, 0) + "\n\n";
  slots.forEach((sl, i) => {
    const r = st.rounds[i]; if (!r || i <= st.doneThrough) return;
    out += "R" + (i + 1) + " " + fmt(st.start, sl.startMin) + "  " + r.courts.map((c, ci) => "C" + (ci + 1) + ": " + c[0] + " & " + c[1] + " v " + c[2] + " & " + c[3]).join(" | ") + (r.sit.length ? " | Out: " + r.sit.join(", ") : "") + (r.rest && r.rest.length ? " | Resting: " + r.rest.join(", ") : "") + "\n";
  });
  return out + "\nJoin and check in: " + shareUrl() + "\n";
}

// ---------- render ----------
function render() {
  deferredRender = false;
  LOOKS = {}; players.forEach((p) => { LOOKS[p.name] = p.look; });
  let h;
  if (!code) h = homeHtml();
  else if (storeErr) h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header><p class="w">' + esc(storeErr) + '</p><p><a href="./">Back to the start</a></p>';
  else if (!sessLoaded) h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header><p class="hint">' + (slow ? "Still trying to reach the session. Check your signal; it appears as soon as it loads." : "Loading session " + esc(code) + "…") + "</p>";
  else if (!sess) h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header><section class="card"><h2>No session with code ' + esc(code) + '</h2><p>Check the code with the host. Codes are 5 letters and numbers.</p><div class="row"><a class="btn" href="./">Back to the start</a></div></section>';
  else h = sessionHtml();
  $app.innerHTML = h;
}
function safeRender() {
  const a = document.activeElement;
  if (a && $app.contains(a) && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && a.type !== "checkbox"))) { deferredRender = true; return; }
  render();
}
function setStatus(s) { saveStatus = s; const el = document.getElementById("savestatus"); if (el) el.textContent = s; }

// ---------- saving (host) ----------
function changed() { msg = ""; render(); queueSave(); }
function queueSave() {
  clearTimeout(saveTimer);
  setStatus("Saving…");
  saveTimer = setTimeout(doSave, 500);
}
async function doSave() {
  const snap = clone(draft);
  try {
    await store.saveSession(code, snap);
    saveTimer = null;
    setStatus(demo() ? "Saved on this device" : "Saved. Everyone sees this now.");
  } catch (e) {
    saveTimer = null;
    setStatus("Not saved (" + ((e && e.code) || "error") + "). It will try again with your next change.");
  }
}
// When people check in or out, the host's phone rebuilds the rounds that haven't started.
function rosterChanged() {
  if (!isHost() || !draft || !draft.started || draft.ended) return;
  clearTimeout(rosterTimer);
  rosterTimer = setTimeout(() => {
    const before = JSON.stringify(draft.rounds);
    rebuild(lockFrom());
    if (JSON.stringify(draft.rounds) !== before) { safeRender(); queueSave(); }
  }, 800);
}

async function act(fn) { try { await fn(); } catch (e) { msg = "That didn’t go through (" + ((e && e.code) || "error") + "). Check your signal and try again."; render(); } }
function usedLooks(exceptId) { const u = {}; players.forEach((p) => { if (p.id !== exceptId && typeof p.look === "number") u[p.look] = 1; }); return u; }
function nameTaken(name, exceptId) { const k = name.toLowerCase(); return players.some((p) => p.id !== exceptId && p.name.toLowerCase() === k); }

// ---------- events ----------
$app.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-act]"); if (!t || t.disabled) return;
  const a = t.dataset.act;
  if (a === "copy") {
    const txt = asText(draft);
    try { navigator.clipboard.writeText(txt).then(() => { msg = "Games copied. Paste them into your group chat."; copyText = null; render(); }, () => { copyText = txt; render(); }); }
    catch (err) { copyText = txt; render(); }
    return;
  }
  if (a === "share") {
    const url = shareUrl(), text = "Join " + (draft ? draft.title : "the badminton session") + " (code " + code + ")";
    if (navigator.share) { try { await navigator.share({ title: draft ? draft.title : "Badminton Line-Up", text, url }); } catch (err) {} return; }
    try { await navigator.clipboard.writeText(url); msg = "Link copied: " + url; } catch (err) { msg = "Share this link: " + url; }
    render(); return;
  }
  if (a === "closecopy") { copyText = null; render(); return; }
  if (a === "install") { if (installEvt) { installEvt.prompt(); try { await installEvt.userChoice; } catch (err) {} installEvt = null; render(); } return; }
  if (a === "noinstall") { hideInstall = true; lsSet("lineup.noinstall", "1"); render(); return; }

  const d = myDoc();
  if (a === "me-here" && d) return act(() => store.setPlayer(code, d.id, { here: !d.here }));
  if (a === "mylook" && d) return act(() => store.setPlayer(code, d.id, { look: freeLook(usedLooks(d.id), d.look) }));
  if (a === "leave" && d) return act(() => store.removePlayer(code, d.id));
  if (a === "me-rest" && d && draft) return act(() => store.setPlayer(code, d.id, { rest: isResting(d, draft) ? -1 : restRound(draft) }));

  if (!isHost() || !draft) return;
  if (a === "p-here") { const p = players.find((x) => x.id === t.dataset.id); if (p) act(() => store.setPlayer(code, p.id, { here: !p.here })); return; }
  if (a === "p-remove") { act(() => store.removePlayer(code, t.dataset.id)); return; }
  if (a === "start") {
    if (presentNames().length < 4) { msg = "At least 4 people need to be checked in to start."; render(); return; }
    draft.started = true; draft.ended = false; draft.start = nowHHMM(); draft.date = isoDate(new Date());
    draft.doneThrough = -1; draft.rounds = []; rebuild(0); changed(); return;
  }
  if (a === "finish") { if (draft.doneThrough + 1 < draft.rounds.length) { draft.doneThrough++; rebuild(lockFrom()); } changed(); return; }
  if (a === "unfinish") { draft.doneThrough = Math.max(-1, draft.doneThrough - 1); changed(); return; }
  if (a === "court-inc" || a === "court-dec") {
    const from = lockFrom(), n = Math.max(1, Math.min(20, courtsAt(draft, from) + (a === "court-inc" ? 1 : -1)));
    draft.courtPlan = draft.courtPlan.filter((x) => x.from < from || x.from === 0).map((x) => x);
    if (from === 0) draft.courtPlan = [{ from: 0, courts: n }]; else draft.courtPlan.push({ from, courts: n });
    rebuild(from); changed(); return;
  }
  if (a === "reshuffle") { draft.seed = rand32(); rebuild(lockFrom()); changed(); return; }
  if (a === "end1") { confirmEnd = true; render(); return; }
  if (a === "end0") { confirmEnd = false; render(); return; }
  if (a === "end2") { confirmEnd = false; draft.ended = true; changed(); return; }
  if (a === "reopen") { draft.ended = false; rebuild(lockFrom()); changed(); return; }
  if (a === "swap") {
    const ri = +t.dataset.r, n = t.dataset.n;
    if (!swapSel || swapSel.r !== ri) { swapSel = { r: ri, n }; render(); return; }
    if (swapSel.n === n) { swapSel = null; render(); return; }
    const x = swapSel.n, y = n, rep = (v) => (v === x ? y : v === y ? x : v), r = draft.rounds[ri];
    r.courts = r.courts.map((c) => c.map(rep)); r.sit = r.sit.map(rep).sort(cmpName);
    swapSel = null; rebuild(Math.max(ri + 1, lockFrom())); changed(); return;
  }
});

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
      minutes: document.getElementById("h-min").value, courts: document.getElementById("h-courts").value, gameMin: document.getElementById("h-game").value };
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
    if (nameTaken(name, store.uid)) { formErr.name = "Someone called " + name + " has already joined. Add an initial, for example " + name + " " + "K."; render(); document.getElementById("n-name").value = name; return; }
    formErr.name = "";
    return act(() => store.setPlayer(code, store.uid, { name, here: false, look: freeLook(usedLooks(store.uid)), joinedAt: Date.now() }));
  }
  if (id === "f-add" && isHost()) {
    const name = cleanName(document.getElementById("a-name").value);
    if (!name) return;
    if (nameTaken(name, null)) { formErr.add = name + " is already on the list."; render(); return; }
    formErr.add = "";
    return act(() => store.setPlayer(code, store.newPlayerId(), { name, here: true, look: freeLook(usedLooks(null)), joinedAt: Date.now(), byHost: true }));
  }
});

$app.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "flt-mine") { onlyMine = t.checked; lsSet("lineup.mine", onlyMine ? "1" : "0"); render(); return; }
  if (t.id === "flt-done") { hideDone = t.checked; lsSet("lineup.hide", hideDone ? "1" : "0"); render(); return; }
  if (!isHost() || !draft || !t.dataset.f) return;
  const f = t.dataset.f;
  if (f === "minutes") { draft.blocks[0].minutes = +t.value; if (draft.started) rebuild(lockFrom()); }
  else if (f === "courts") { const n = Math.max(1, Math.min(20, Math.round(+t.value) || 1)); draft.courtPlan = [{ from: 0, courts: n }]; draft.blocks[0].courts = n; }
  else if (f === "gameMin") draft.gameMin = +t.value;
  else draft[f] = f === "title" ? t.value.slice(0, 40) : t.value;
  changed();
});
$app.addEventListener("focusout", () => { if (deferredRender) setTimeout(() => { if (deferredRender) safeRender(); }, 0); });
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; safeRender(); });

// ---------- start ----------
render();
const slowTimer = setTimeout(() => { slow = true; if (code && !sessLoaded) render(); }, 10000);
(async () => {
  try { store = await createStore(); }
  catch (e) { storeErr = "Could not connect (" + ((e && e.code) || "error") + "). Check your signal and reopen the app."; clearTimeout(slowTimer); render(); return; }
  if (!code) { render(); return; }
  store.watchSession(code, (s) => {
    clearTimeout(slowTimer);
    sessLoaded = true;
    if (saveTimer && sess) return; // the host has a change waiting to save; keep it
    sess = s;
    if (!s) { draft = null; render(); return; }
    if (draft && JSON.stringify(s.state) === JSON.stringify(draft)) return;
    draft = clone(s.state);
    remember(draft);
    safeRender();
    rosterChanged();
  }, (err) => { msg = "Live updates stopped (" + ((err && err.code) || "error") + "). Close and reopen the app."; render(); });
  store.watchPlayers(code, (list) => {
    playersLoaded = true;
    players = list.filter((p) => p && typeof p.name === "string");
    safeRender();
    rosterChanged();
  }, () => {});
})();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("./sw.js").catch(() => {}); });
}
