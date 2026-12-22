import { regenerate, slotList, statsOf, cleanNames, cmpName, allPlayers } from "./scheduler.js";
import { piece, ensureLooks, NLOOKS } from "./pieces.js";
import { createStore } from "./store.js";

// ---------- small helpers ----------
const $app = document.getElementById("app");
const clone = (o) => JSON.parse(JSON.stringify(o));
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const rand32 = () => (Math.random() * 4294967295) >>> 0;
function isoDate(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }

// ---------- state ----------
let store = null, state = null, draft = null, loaded = false, slow = false, loadErr = "";
let user = null, canEdit = false, demo = false;
let saveTimer = null, saveStatus = "", deferredRender = false;
let msg = "", copyText = null, confirmClear = false, swapSel = null, setupOpen = false;
let signInOpen = false, signInErr = "", signingIn = false;
let me = lsGet("rota.me") || "", onlyMine = lsGet("rota.mine") === "1", hideDone = lsGet("rota.hide") !== "0";
let installEvt = null, hideInstall = lsGet("rota.noinstall") === "1";
const standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const pc = (n, s) => piece(n, s, draft && draft.looks);

function blankSession() {
  return { v: 1, title: "Badminton night", date: isoDate(new Date()), start: "19:00", gameMin: 10, seed: rand32(),
    blocks: [{ minutes: 120, courts: 2, players: [] }], rounds: [], doneThrough: -1, away: [], looks: {} };
}
function ensure(st) {
  st.away = st.away || []; st.looks = st.looks || {};
  if (st.rounds.length !== slotList(st).length) regenerate(st, st.doneThrough + 1);
  return ensureLooks(st);
}

// ---------- formatting ----------
function fmt(start, mins) { const p = String(start || "19:00").split(":"); let m = (+p[0]) * 60 + (+p[1] || 0) + mins; m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); }
function dateStr(d) { const p = String(d || "").split("-"); if (p.length !== 3) return ""; const dt = new Date(+p[0], +p[1] - 1, +p[2]); if (isNaN(dt)) return ""; return dt.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }); }
const totalMin = (st) => st.blocks.reduce((a, b) => a + b.minutes, 0);
function hrs(m) { const h = m / 60; return (Math.round(h * 100) / 100) + (h === 1 ? " hour" : " hours"); }
function inCourts(r, n) { for (let i = 0; i < r.courts.length; i++) if (r.courts[i].indexOf(n) >= 0) return i; return -1; }
function minLab(m) { return m < 60 ? m + " min" : (m % 60 ? Math.floor(m / 60) + " h " + (m % 60) + " min" : (m / 60) + (m === 60 ? " hour" : " hours")); }
function blockMeta(st, bi) {
  let t = 0; for (let i = 0; i < bi; i++) t += st.blocks[i].minutes; const b = st.blocks[bi];
  const used = Math.min(b.courts, Math.floor(b.players.length / 4));
  return fmt(st.start, t) + "–" + fmt(st.start, t + b.minutes) + " · " + used + " court" + (used === 1 ? "" : "s") + (used < b.courts ? " of " + b.courts + " booked" : "") + " · " + b.players.length + " players";
}

// ---------- pieces of the page ----------
function who(n) { return '<span class="who">' + pc(n, 22) + '<span class="nm">' + esc(n) + "</span></span>"; }
function chip(n, ri, swap) {
  const cls = "chip" + (n === me ? " you" : "") + (swapSel && swapSel.r === ri && swapSel.n === n ? " sel" : "");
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

function installHtml() {
  if (standalone || hideInstall) return "";
  if (installEvt) return '<div class="install"><span>Add Badminton Line-Up to your home screen.</span><div class="row"><button class="btn primary" data-act="install">Install app</button><button class="btn ghost" data-act="noinstall">Not now</button></div></div>';
  if (isIOS) return '<div class="install"><span>To add this app to your home screen, tap the <b>Share</b> button in Safari, then <b>Add to Home Screen</b>.</span><div class="row"><button class="btn ghost" data-act="noinstall">Got it</button></div></div>';
  return "";
}

function accountHtml() {
  if (demo) return "";
  if (user) return '<p class="acct">Signed in as ' + esc(user.email) + (canEdit ? "" : " (not an organiser)") + ' · <button class="link" data-act="signout">Sign out</button></p>';
  if (!signInOpen) return '<p class="acct"><button class="link" data-act="signin-open">Organiser sign in</button></p>';
  return '<form class="card signin" id="signin"><h3>Organiser sign in</h3>'
    + '<div class="fields"><label class="field"><span>Email</span><input id="si-email" type="email" autocomplete="username" required></label>'
    + '<label class="field"><span>Password</span><input id="si-pass" type="password" autocomplete="current-password" required></label></div>'
    + (signInErr ? '<p class="w">' + esc(signInErr) + "</p>" : "")
    + '<div class="row"><button class="btn primary" type="submit"' + (signingIn ? " disabled" : "") + ">" + (signingIn ? "Signing in…" : "Sign in") + '</button><button class="btn ghost" type="button" data-act="signin-close">Cancel</button></div></form>';
}

function headerHtml(st) {
  const tm = totalMin(st);
  let h = '<header class="top"><div><h1>' + esc(st.title || "Badminton session") + (canEdit ? '<span class="badge">Organiser</span>' : "") + "</h1>"
    + '<p class="meta">' + esc(dateStr(st.date)) + (dateStr(st.date) ? " · " : "") + fmt(st.start, 0) + "–" + fmt(st.start, tm) + " · " + hrs(tm) + " · " + st.gameMin + "-minute games</p></div>"
    + '<div class="row"><button class="btn" data-act="share">Share link</button><button class="btn" data-act="copy">Copy as text</button></div></header>';
  if (canEdit) h += '<p class="status" id="savestatus" role="status">' + esc(saveStatus) + "</p>";
  return h + noticesHtml();
}
function noticesHtml() {
  let h = "";
  if (demo) h += '<div class="note">Demo mode: Firebase is not connected yet, so changes stay on this device. See the README to connect it.</div>';
  if (msg) h += '<div class="msg" role="status">' + esc(msg) + "</div>";
  if (copyText != null) h += '<div class="card"><p class="hint">Copying is blocked here. Select the text below and copy it yourself.</p><textarea id="copybox" class="copybox" readonly>' + esc(copyText) + '</textarea><div class="row"><button class="btn" data-act="closecopy">Close</button></div></div>';
  return h;
}

function nextFor(st, n) {
  for (let i = st.doneThrough + 1; i < st.rounds.length; i++) { const ci = inCourts(st.rounds[i], n); if (ci >= 0) return { i, ci }; }
  return null;
}
function meHtml(st, slots) {
  const all = allPlayers(st);
  if (!all.length) return "";
  let h = '<section class="me"><div class="me-row"><label for="me-sel">I am</label><select id="me-sel"><option value="">Choose your name…</option>';
  all.forEach((n) => { h += '<option value="' + esc(n) + '"' + (n === me ? " selected" : "") + ">" + esc(n) + "</option>"; });
  h += "</select></div>";
  if (me && all.indexOf(me) >= 0) {
    const nx = nextFor(st, me), S = statsOf(st.rounds), D = statsOf(st.rounds, st.doneThrough);
    const total = S.games[me] || 0, done = D.games[me] || 0;
    h += '<div class="me-card">' + pc(me, 56) + '<div class="next">';
    if (nx) {
      const r = st.rounds[nx.i], c = r.courts[nx.ci], pos = c.indexOf(me), partner = c[pos ^ 1], opp = pos < 2 ? [c[2], c[3]] : [c[0], c[1]];
      const soon = nx.i === st.doneThrough + 1;
      h += '<span class="big">' + (soon ? "You are on next: " : "Next game: ") + "Round " + (nx.i + 1) + " · Court " + (nx.ci + 1) + "</span>"
        + '<span class="line">About ' + fmt(st.start, slots[nx.i].startMin) + ". With " + who(partner) + " against " + who(opp[0]) + " and " + who(opp[1]) + "</span>";
      const upNext = st.rounds[st.doneThrough + 1];
      if (!soon && upNext && upNext.sit.indexOf(me) >= 0) h += '<span class="sub">You sit out round ' + (st.doneThrough + 2) + ".</span>";
    } else h += '<span class="big">No more games scheduled for you.</span>';
    h += '<span class="sub num">' + total + " game" + (total === 1 ? "" : "s") + " tonight · " + done + " played so far</span></div></div>";
  }
  return h + "</section>";
}

function scheduleHtml(st, slots) {
  let h = '<div class="filters">';
  if (me) h += '<label><input type="checkbox" id="flt-mine"' + (onlyMine ? " checked" : "") + "> Only my games</label>";
  if (st.doneThrough >= 0) h += '<label><input type="checkbox" id="flt-done"' + (hideDone ? " checked" : "") + "> Hide finished rounds</label>";
  h += "</div>";
  if (canEdit) h += '<p class="hint">Organiser: tap two names in an upcoming round to swap them. Later rounds rebalance automatically.</p>';
  let cur = -1, open = false, shown = 0;
  slots.forEach((sl, i) => {
    const r = st.rounds[i]; if (!r) return;
    const done = i <= st.doneThrough;
    if (done && hideDone) return;
    if (onlyMine && me && inCourts(r, me) < 0) return;
    if (sl.block !== cur) {
      if (open) h += "</div>";
      cur = sl.block; open = true;
      h += '<div class="block-h"><h2>Block ' + (cur + 1) + '</h2><span class="meta">' + blockMeta(st, cur) + '</span></div><div class="rounds">';
    }
    shown++;
    const isNext = i === st.doneThrough + 1, swap = canEdit && !done;
    const pill = done ? '<span class="pill">Finished</span>' : isNext ? '<span class="pill on">Up next</span>' : "";
    const fin = canEdit && isNext ? '<button class="btn primary sm" data-act="finish">Mark finished</button>' : "";
    h += '<article class="round' + (done ? " done" : "") + (isNext ? " next" : "") + '"><div class="round-h"><span class="rn">Round ' + (i + 1) + '</span><span class="time">' + fmt(st.start, sl.startMin) + "–" + fmt(st.start, sl.startMin + st.gameMin) + "</span>" + pill + fin + "</div>";
    if (r.courts.length) h += '<div class="courts">' + r.courts.map((c, ci) => courtHtml(c, ci, i, swap)).join("") + "</div>";
    else h += '<p class="hint">Fewer than 4 players available, so no game this round.</p>';
    if (r.sit.length) h += '<div class="sit"><span class="lbl">Sitting out</span>' + r.sit.map((n) => chip(n, i, swap)).join("") + "</div>";
    h += "</article>";
  });
  if (open) h += "</div>";
  if (!shown) h += '<p class="hint">' + (slots.length ? "Nothing to show with these filters." : "No games yet.") + "</p>";
  return h;
}

function playersHtml(st) {
  const S = statsOf(st.rounds), D = statsOf(st.rounds, st.doneThrough), all = allPlayers(st), n = st.rounds.length;
  if (!all.length) return '<p class="hint">No players yet.</p>';
  const full = all.filter((p) => (S.present[p] || 0) === n).map((p) => S.games[p] || 0);
  let h = '<p class="hint">Players who are here for the same rounds get the same number of games, give or take one. Late arrivals and early leavers get a fair share of the rounds they are present for.';
  if (full.length > 1) h += ' Players here all session: <b class="num">' + Math.min(...full) + "–" + Math.max(...full) + "</b> games each.";
  h += '</p><div class="tablewrap"><table><thead><tr><th>Player</th><th class="n">Rounds here</th><th class="n">Games</th><th class="n">Sitting out</th><th class="n">Played so far</th></tr></thead><tbody>';
  all.forEach((p) => { h += "<tr" + (p === me ? ' class="you"' : "") + "><td>" + who(p) + '</td><td class="n">' + (S.present[p] || 0) + '</td><td class="n">' + (S.games[p] || 0) + '</td><td class="n">' + (S.sits[p] || 0) + '</td><td class="n">' + (D.games[p] || 0) + "</td></tr>"; });
  return h + "</tbody></table></div>";
}

function field(label, ctrl) { return '<label class="field"><span>' + label + "</span>" + ctrl + "</label>"; }
function sel(id, attrs, opts, val, lab) { return '<select id="' + id + '" ' + attrs + ">" + opts.map((o) => '<option value="' + o + '"' + (o == val ? " selected" : "") + ">" + (lab ? lab(o) : o) + "</option>").join("") + "</select>"; }

function liveHtml(st, slots) {
  if (!st.rounds.length) return "";
  const nx = st.doneThrough + 1;
  let h = '<section class="card"><h2>During the session</h2>';
  h += nx < st.rounds.length ? "<p>Round " + (nx + 1) + " (" + fmt(st.start, slots[nx].startMin) + ") is up next. Mark each round finished as it ends so everyone sees who is on next.</p>" : "<p>All rounds are finished.</p>";
  h += '<div class="row">' + (nx < st.rounds.length ? '<button class="btn primary" data-act="finish">Mark round ' + (nx + 1) + " finished</button>" : "")
    + (st.doneThrough >= 0 ? '<button class="btn" data-act="unfinish">Undo: round ' + (st.doneThrough + 1) + " not finished</button>" : "")
    + '<button class="btn" data-act="reshuffle">Reshuffle remaining rounds</button></div>';
  h += '<h3>Who is away</h3><p class="hint">Tap a name if someone leaves early or takes a break. The remaining rounds are rebuilt without them; tap again when they are back.</p><div class="away">';
  allPlayers(st).forEach((p) => { h += '<button data-act="away" data-n="' + esc(p) + '" aria-pressed="' + (st.away.indexOf(p) >= 0) + '">' + pc(p, 20) + esc(p) + "</button>"; });
  return h + "</div></section>";
}

function setupHtml(st) {
  let h = '<details class="setup" id="setup"' + (setupOpen ? " open" : "") + '><summary><h2>Session setup</h2><span class="hint">Time, courts and players for each block</span></summary><div class="org">';
  h += '<div class="card"><h3>Session</h3><div class="fields">'
    + field("Name", '<input id="f-title" data-f="title" value="' + esc(st.title) + '">')
    + field("Date", '<input id="f-date" type="date" data-f="date" value="' + esc(st.date) + '">')
    + field("Start time", '<input id="f-start" type="time" data-f="start" value="' + esc(st.start) + '">')
    + field("Minutes per game", sel("f-game", 'data-f="gameMin"', [6, 8, 10, 12, 15, 20], st.gameMin))
    + "</div></div>";
  h += '<div class="card"><h3>Blocks</h3><p class="hint">Start a new block whenever the number of courts or the group of players changes, for example 2 courts for the first hour and 3 for the second. Spell each name the same way in every block so their games are counted together.</p></div>';
  let t = 0;
  const opts = [30, 45, 60, 90, 120, 150, 180];
  st.blocks.forEach((b, i) => {
    const n = Math.floor(b.minutes / st.gameMin), pl = b.players.length, used = Math.min(b.courts, Math.floor(pl / 4)), sitN = pl - used * 4;
    const o = opts.indexOf(b.minutes) < 0 ? opts.concat([b.minutes]).sort((x, y) => x - y) : opts;
    const calc = n + " games of " + st.gameMin + " min. " + pl + " players on " + used + " court" + (used === 1 ? "" : "s") + ": " + (used * 4) + " play and " + sitN + " sit out each game.";
    const warn = [];
    if (pl < 4) warn.push("At least 4 players are needed for a game.");
    else if (used < b.courts) warn.push("Only enough players for " + used + " of the " + b.courts + " courts. " + (b.courts - used) + " court" + (b.courts - used === 1 ? " stays" : "s stay") + " empty.");
    if (b.minutes % st.gameMin) warn.push("The last " + (b.minutes % st.gameMin) + " min of this block have no game.");
    h += '<div class="card"><div class="blk-h"><h3>Block ' + (i + 1) + '</h3><span class="meta">' + fmt(st.start, t) + "–" + fmt(st.start, t + b.minutes) + '</span></div><div class="fields">'
      + field("Length", sel("b" + i + "-min", 'data-b="' + i + '" data-k="minutes"', o, b.minutes, minLab))
      + field("Courts", '<input id="b' + i + '-courts" type="number" inputmode="numeric" min="1" max="20" data-b="' + i + '" data-k="courts" value="' + b.courts + '">')
      + '</div><label class="lab" for="b' + i + '-players">Players, one per line (' + pl + ')</label><textarea id="b' + i + '-players" rows="7" data-b="' + i + '" data-k="players">' + esc(b.players.join("\n")) + "</textarea>"
      + '<p class="calc">' + calc + (warn.length ? ' <span class="w">' + warn.join(" ") + "</span>" : "") + '</p><div class="row">'
      + (i > 0 ? '<button class="btn" data-act="copyprev" data-i="' + i + '">Copy players from block ' + i + "</button>" : "")
      + (st.blocks.length > 1 ? '<button class="btn ghost" data-act="rmblock" data-i="' + i + '">Remove block</button>' : "")
      + "</div></div>";
    t += b.minutes;
  });
  h += '<div class="row"><button class="btn" data-act="addblock">Add block</button></div>';
  const all = allPlayers(st);
  if (all.length) {
    h += '<div class="card"><h3>Player pieces</h3><p class="hint">Everyone gets their own piece. Tap one to give that player a different colour, hat or glasses.</p><div class="away">';
    all.forEach((p) => { h += '<button data-act="look" data-n="' + esc(p) + '">' + pc(p, 30) + esc(p) + "</button>"; });
    h += "</div></div>";
  }
  h += '<div class="card"><h3>New session</h3><p class="hint">Clears finished rounds and away marks and builds a fresh schedule from the blocks above.</p><div class="row">'
    + (confirmClear ? '<button class="btn danger" data-act="clear2">Yes, start over</button><button class="btn" data-act="clear0">Cancel</button>' : '<button class="btn danger" data-act="clear1">Start a new session</button>')
    + "</div></div>";
  return h + "</div></details>";
}

function asText(st) {
  const slots = slotList(st); let out = (st.title || "Badminton") + " — " + dateStr(st.date) + ", " + fmt(st.start, 0) + "\n", cb = -1;
  slots.forEach((sl, i) => {
    const r = st.rounds[i]; if (!r) return;
    if (sl.block !== cb) { cb = sl.block; out += "\nBlock " + (cb + 1) + " (" + blockMeta(st, cb) + ")\n"; }
    out += "R" + (i + 1) + " " + fmt(st.start, sl.startMin) + "  " + r.courts.map((c, ci) => "C" + (ci + 1) + ": " + c[0] + " & " + c[1] + " v " + c[2] + " & " + c[3]).join(" | ") + (r.sit.length ? " | Out: " + r.sit.join(", ") : "") + "\n";
  });
  return out + "\n" + location.href.split("#")[0] + "\n";
}

// ---------- render ----------
function render() {
  deferredRender = false;
  let h = "";
  if (!loaded) {
    h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header>'
      + '<p class="hint">' + (loadErr ? esc(loadErr) : slow ? "Still trying to reach the schedule. Check your signal; it will appear as soon as it loads." : "Loading the schedule…") + "</p>";
  } else if (!draft) {
    h = '<header class="top"><div><h1>Badminton Line-Up</h1></div></header>' + noticesHtml() + installHtml();
    h += canEdit ? '<section class="card"><h2>No session yet</h2><p>Set up tonight’s courts and players. Everyone with the link sees it as soon as you add players.</p><div class="row"><button class="btn primary" data-act="create">Set up a session</button></div></section>'
      : '<section class="card"><h2>No session yet</h2><p>The organiser has not set up a session. Check back later.</p></section>';
    h += accountHtml();
  } else {
    const st = draft, slots = slotList(st);
    h = headerHtml(st) + installHtml() + meHtml(st, slots);
    if (canEdit) h += liveHtml(st, slots) + setupHtml(st);
    h += '<section class="sec"><h2 class="sec-h">Schedule</h2>' + scheduleHtml(st, slots) + "</section>";
    h += '<section class="sec"><h2 class="sec-h">Games per player</h2>' + playersHtml(st) + "</section>";
    h += accountHtml();
  }
  $app.innerHTML = h;
}
// Re-render without throwing away something the organiser is typing.
function safeRender() {
  const a = document.activeElement;
  if (a && $app.contains(a) && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && a.type !== "checkbox"))) { deferredRender = true; return; }
  render();
}
function setStatus(s) { saveStatus = s; const el = document.getElementById("savestatus"); if (el) el.textContent = s; }

// ---------- saving ----------
function changed(rebuildFrom) {
  if (rebuildFrom != null) regenerate(draft, rebuildFrom);
  ensureLooks(draft);
  msg = "";
  render();
  clearTimeout(saveTimer);
  setStatus("Saving…");
  saveTimer = setTimeout(doSave, 600);
}
async function doSave() {
  const snap = clone(draft);
  try {
    await store.save(snap);
    saveTimer = null;
    state = snap;
    setStatus(demo ? "Saved on this device" : "Saved. Everyone sees this now.");
  } catch (e) {
    saveTimer = null;
    const code = e && e.code;
    if (code === "permission-denied") {
      canEdit = false; draft = state ? clone(state) : null;
      msg = "This account is not on the organiser list, so the change was not saved. Ask the owner to add your email to the Firestore rules.";
      render();
    } else setStatus("Not saved (" + (code || "error") + "). It will retry with your next change.");
  }
}

// ---------- events ----------
$app.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-act]"); if (!t) return;
  const a = t.dataset.act, i = +t.dataset.i;
  if (a === "copy") {
    const txt = asText(draft);
    try { navigator.clipboard.writeText(txt).then(() => { msg = "Schedule copied. Paste it into your group chat."; copyText = null; render(); }, () => { copyText = txt; render(); }); }
    catch (err) { copyText = txt; render(); }
    return;
  }
  if (a === "share") {
    const url = location.href.split("#")[0];
    if (navigator.share) { try { await navigator.share({ title: draft ? draft.title : "Badminton Line-Up", url }); } catch (err) {} return; }
    try { await navigator.clipboard.writeText(url); msg = "Link copied: " + url; } catch (err) { msg = "Share this link: " + url; }
    render(); return;
  }
  if (a === "closecopy") { copyText = null; render(); return; }
  if (a === "install") { if (installEvt) { installEvt.prompt(); try { await installEvt.userChoice; } catch (err) {} installEvt = null; render(); } return; }
  if (a === "noinstall") { hideInstall = true; lsSet("rota.noinstall", "1"); render(); return; }
  if (a === "signin-open") { signInOpen = true; signInErr = ""; render(); const f = document.getElementById("si-email"); if (f) f.focus(); return; }
  if (a === "signin-close") { signInOpen = false; render(); return; }
  if (a === "signout") { try { await store.signOut(); } catch (err) {} return; }
  if (!canEdit) return;
  if (a === "create") { draft = ensure(blankSession()); setupOpen = true; changed(); return; }
  if (a === "swap") {
    const ri = +t.dataset.r, n = t.dataset.n;
    if (!swapSel || swapSel.r !== ri) { swapSel = { r: ri, n }; render(); return; }
    if (swapSel.n === n) { swapSel = null; render(); return; }
    const x = swapSel.n, y = n, rep = (v) => (v === x ? y : v === y ? x : v), r = draft.rounds[ri];
    r.courts = r.courts.map((c) => c.map(rep)); r.sit = r.sit.map(rep).sort(cmpName);
    swapSel = null; changed(ri + 1); return;
  }
  if (a === "copyprev") { draft.blocks[i].players = draft.blocks[i - 1].players.slice(); changed(draft.doneThrough + 1); return; }
  if (a === "rmblock") { draft.blocks.splice(i, 1); changed(draft.doneThrough + 1); return; }
  if (a === "addblock") { const last = draft.blocks[draft.blocks.length - 1]; draft.blocks.push({ minutes: 60, courts: last ? last.courts : 2, players: last ? last.players.slice() : [] }); changed(draft.doneThrough + 1); return; }
  if (a === "finish") { draft.doneThrough = Math.min(draft.doneThrough + 1, draft.rounds.length - 1); changed(); return; }
  if (a === "unfinish") { draft.doneThrough = Math.max(-1, draft.doneThrough - 1); changed(); return; }
  if (a === "away") { const nm = t.dataset.n, aw = draft.away, k = aw.indexOf(nm); if (k >= 0) aw.splice(k, 1); else aw.push(nm); changed(draft.doneThrough + 1); return; }
  if (a === "look") {
    const L = draft.looks, cur = L[t.dataset.n], used = {}; Object.keys(L).forEach((q) => { used[L[q]] = 1; });
    let nxt = cur; do { nxt = (nxt + 1) % NLOOKS; } while (used[nxt] && nxt !== cur);
    L[t.dataset.n] = nxt; changed(); return;
  }
  if (a === "reshuffle") { draft.seed = rand32(); changed(draft.doneThrough + 1); return; }
  if (a === "clear1") { confirmClear = true; render(); return; }
  if (a === "clear0") { confirmClear = false; render(); return; }
  if (a === "clear2") { confirmClear = false; draft.doneThrough = -1; draft.away = []; draft.rounds = []; draft.seed = rand32(); changed(0); return; }
});
$app.addEventListener("toggle", (e) => { if (e.target.id === "setup") setupOpen = e.target.open; }, true);
$app.addEventListener("focusout", () => { if (deferredRender) setTimeout(() => { if (deferredRender) safeRender(); }, 0); });
$app.addEventListener("submit", async (e) => {
  if (e.target.id !== "signin") return;
  e.preventDefault();
  const email = document.getElementById("si-email").value.trim(), pass = document.getElementById("si-pass").value;
  signingIn = true; signInErr = ""; render();
  try { await store.signIn(email, pass); signInOpen = false; }
  catch (err) {
    const c = err && err.code || "";
    signInErr = /invalid-credential|wrong-password|user-not-found|invalid-email/.test(c) ? "That email and password do not match an organiser account." : /too-many-requests/.test(c) ? "Too many attempts. Wait a few minutes and try again." : /network/.test(c) ? "No connection. Check your signal and try again." : "Could not sign in (" + (c || "error") + ").";
  }
  signingIn = false; render();
  if (signInOpen) { const f = document.getElementById("si-email"); if (f) f.value = email; }
});
$app.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "me-sel") { me = t.value; lsSet("rota.me", me); render(); return; }
  if (t.id === "flt-mine") { onlyMine = t.checked; lsSet("rota.mine", onlyMine ? "1" : "0"); render(); return; }
  if (t.id === "flt-done") { hideDone = t.checked; lsSet("rota.hide", hideDone ? "1" : "0"); render(); return; }
  if (!canEdit || !draft) return;
  if (t.dataset.f) {
    const f = t.dataset.f;
    if (f === "gameMin") { draft.gameMin = +t.value; changed(draft.doneThrough + 1); }
    else { draft[f] = t.value; changed(); }
    return;
  }
  if (t.dataset.b != null) {
    const b = draft.blocks[+t.dataset.b], k = t.dataset.k;
    if (k === "minutes") b.minutes = +t.value;
    else if (k === "courts") b.courts = Math.max(1, Math.min(20, Math.round(+t.value) || 1));
    else if (k === "players") b.players = cleanNames(t.value.split(/[\n,]/));
    changed(draft.doneThrough + 1);
  }
});
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; if (loaded) safeRender(); });

// ---------- start ----------
render();
const slowTimer = setTimeout(() => { slow = true; if (!loaded) render(); }, 10000);
(async () => {
  try { store = await createStore(); }
  catch (e) { loadErr = "Could not load the app’s data service. Check your connection and reopen the app."; render(); return; }
  demo = store.mode === "demo";
  store.onAuth((u) => { user = u; canEdit = !!u; if (loaded) safeRender(); });
  store.subscribe((remote) => {
    clearTimeout(slowTimer);
    loaded = true;
    if (saveTimer) return; // the organiser has a change waiting to save; keep it
    const next = remote ? ensure(remote) : null;
    if (draft && next && JSON.stringify(next) === JSON.stringify(draft)) { state = next; return; }
    state = next; draft = next ? clone(next) : null;
    safeRender();
  }, (err) => {
    clearTimeout(slowTimer);
    const why = "(" + (err && err.code || "error") + "). Close and reopen the app to try again.";
    if (draft) msg = "Live updates stopped " + why;
    else { loaded = false; loadErr = "Could not load the schedule " + why; }
    render();
  });
})();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("./sw.js").catch(() => {}); });
}
