// Court queue: each court runs on its own. When a court comes free, the players who have waited longest go on
// next, picked and paired so partners and opponents repeat as little as possible.
// All functions are pure: they take the session state, the registered players and the time, and return results.

const OPP = [[0, 2], [0, 3], [1, 2], [1, 3]];
const SPLITS = [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]];
const GRACE_MS = 3 * 60 * 1000; // someone who finished up to 3 minutes later may jump in, if it mixes the game up
const MAX_CANDIDATES = 8;

export const isActive = (g) => g.status === "called" || g.status === "playing";

// Court bookings. A session can have a plan of one-hour blocks starting at st.start ("19:00"), each with the court
// numbers booked for that hour: st.plan = [{courts: [3, 4]}, {courts: [3, 4, 7]}]. Older sessions just have a
// number of courts (st.courts), numbered 1 upwards.
const hm = (t) => { const p = String(t || "19:00").split(":"); return (+p[0]) * 60 + (+p[1] || 0); };
// Which hour of the plan we're in: {k, over, startMin}. Before the first hour counts as the first hour.
export function planState(st, now) {
  if (!st.plan || !st.plan.length) return null;
  const d = new Date(now), s = hm(st.start);
  let m = d.getHours() * 60 + d.getMinutes();
  // Only a booking that runs past midnight continues into the early morning; otherwise early morning is before it.
  if (s + 60 * st.plan.length > 24 * 60 && m < s - 12 * 60) m += 24 * 60;
  const k = m < s ? 0 : Math.floor((m - s) / 60);
  return { k: Math.min(k, st.plan.length - 1), over: k >= st.plan.length, startMin: s };
}
// The court numbers in use right now. Empty once the booked hours are over.
export function courtList(st, now) {
  const P = planState(st, now);
  if (P) return P.over ? [] : st.plan[P.k].courts.slice().sort((a, b) => a - b);
  return Array.from({ length: st.courts || 0 }, (_, i) => i + 1);
}
export function pk(a, b) { return a < b ? a + "\u0001" + b : b + "\u0001" + a; }
function inc(m, k) { m[k] = (m[k] || 0) + 1; }
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// Who has played how often, with whom, against whom, when they last finished, and who is on a court now.
export function history(games) {
  const H = { games: {}, done: {}, partner: {}, opp: {}, together: {}, lastEnd: {}, busy: {} };
  games.forEach((g) => {
    if (g.status === "cancelled") return;
    const p = g.players;
    p.forEach((n) => inc(H.games, n));
    inc(H.partner, pk(p[0], p[1])); inc(H.partner, pk(p[2], p[3]));
    OPP.forEach(([a, b]) => inc(H.opp, pk(p[a], p[b])));
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) inc(H.together, pk(p[i], p[j]));
    if (g.status === "done") p.forEach((n) => { inc(H.done, n); H.lastEnd[n] = Math.max(H.lastEnd[n] || 0, g.endedAt || 0); });
    else p.forEach((n) => { H.busy[n] = g; });
  });
  return H;
}

// Players who could be put in a game now, longest-waiting first.
// "Waiting since" is when they last finished a game, or when they checked in or came back from a rest, whichever is later.
// Skipping a game: p.skip (1-3) games to sit out, asked for at p.skipAt. It lasts until the player is next called.
export function skipsLeft(st, p) {
  if (!p.skip || !p.skipAt) return 0;
  return st.games.some((g) => g.calledAt > p.skipAt && g.players.indexOf(p.name) >= 0) ? 0 : Math.min(3, p.skip);
}
// Someone skipping goes 4 places lower per game skipped: behind the next four people to join the queue after them.
// Until four more have joined, they wait at the back (and are still called if a court would otherwise stay empty).
export function applySkips(pool) {
  const out = pool.map((p) => ({ ...p, base: p.base != null ? p.base : p.since }));
  out.forEach((p) => {
    p.since = p.base;
    if (!p.skip) return;
    const later = out.filter((o) => o !== p && o.base > p.base).map((o) => o.base).sort((a, b) => a - b), i = 4 * p.skip - 1;
    p.since = (i < later.length ? later[i] : later.length ? later[later.length - 1] : p.base) + 0.5;
  });
  return out.sort((a, b) => (a.since - b.since) || (a.games - b.games) || (a.tie - b.tie));
}
export function waiting(st, players, H) {
  H = H || history(st.games);
  const n = st.games.length;
  return applySkips(players
    .filter((p) => p.here && !p.rest && !H.busy[p.name])
    .map((p) => ({ name: p.name, since: Math.max(H.lastEnd[p.name] || 0, p.readyAt || 0), games: H.games[p.name] || 0, tie: hash(p.name + "|" + st.seed + "|" + n), skip: skipsLeft(st, p) })));
}

function splitCost(H, q) {
  let c = 0, n;
  n = H.partner[pk(q[0], q[1])] || 0; c += 3 * n * (n + 1);
  n = H.partner[pk(q[2], q[3])] || 0; c += 3 * n * (n + 1);
  OPP.forEach(([a, b]) => { const m = H.opp[pk(q[a], q[b])] || 0; c += m * (m + 1) / 2; });
  return c;
}
function bestSplit(H, four) {
  let best = null, bc = Infinity;
  SPLITS.forEach((sp) => { const q = sp.map((i) => four[i]); const c = splitCost(H, q); if (c < bc) { bc = c; best = q; } });
  return { players: best, cost: bc };
}

// How often people in this four have already been in a game together.
function groupCost(H, f) {
  let c = 0;
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) { const t = H.together[pk(f[i], f[j])] || 0; c += t * (t + 1) / 2; }
  return c;
}

// The next game from a waiting list: [a, b, c, d] means a & b against c & d. Null if fewer than 4 are waiting.
// "Due" players have waited longest (the first four, plus anyone who started waiting within 3 minutes of the fourth).
// With mix on, someone who is not due yet (usually just off court) can be picked to avoid repeating the same group;
// each one picked costs EARLY points, so it only happens when the alternative is a group that keeps meeting.
const EARLY = 8;
export function formGame(pool, H, mix) {
  if (pool.length < 4) return null;
  const cutoff = pool[3].since + GRACE_MS;
  const due = pool.filter((p, i) => i < 4 || p.since <= cutoff).slice(0, MAX_CANDIDATES);
  const early = mix ? pool.filter((p) => due.indexOf(p) < 0 && !p.skip).sort((a, b) => (a.games - b.games) || (a.since - b.since)).slice(0, 4) : [];
  const cand = due.concat(early);
  let best = null, bestScore = Infinity;
  const n = cand.length;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) {
    const four = [cand[a], cand[b], cand[c], cand[d]];
    const s = bestSplit(H, four.map((x) => x.name));
    let score = s.cost + 3 * groupCost(H, s.players);
    four.forEach((x) => { const i = due.indexOf(x); score += i >= 0 ? 2 * i : EARLY + 2 * x.games; });
    four.forEach((x) => { if (due.indexOf(x) < 0) score -= 2 * Math.min(...due.map((y) => y.games)); });
    if (score < bestScore) { bestScore = score; best = s.players; }
  }
  return best;
}

// The next few games from the players waiting now (players coming off court later are not counted).
export function predict(st, players, k) {
  const H = history(st.games);
  let pool = waiting(st, players, H);
  const out = [];
  while (out.length < k) {
    const g = formGame(pool, H, st.mix !== false);
    if (!g) break;
    out.push(g);
    pool = pool.filter((p) => g.indexOf(p.name) < 0);
  }
  return out;
}

// Typical game length in minutes: the average of the last 6 finished games, or the host's estimate before then.
export function typicalMinutes(st) {
  const done = st.games.filter((g) => g.status === "done" && g.endedAt && (g.startedAt != null || g.calledAt != null)).slice(-6);
  if (!done.length) return st.estMin || 12;
  const avg = done.reduce((s, g) => s + (g.endedAt - (g.startedAt != null ? g.startedAt : g.calledAt)), 0) / done.length / 60000;
  return Math.max(3, Math.round(avg));
}

// When each of the next games should get a court: [{court, at}] in the same order as the games given.
export function estimate(st, games, now) {
  const len = typicalMinutes(st) * 60000;
  const free = [];
  for (const c of courtList(st, now)) {
    const g = st.games.find((x) => isActive(x) && x.court === c);
    if (!g) free.push({ court: c, at: now });
    else { const start = g.startedAt || g.calledAt || now; free.push({ court: c, at: Math.max(now + 60000, start + len + (g.startedAt ? 0 : 60000)) }); }
  }
  return games.map(() => {
    free.sort((x, y) => x.at - y.at || x.court - y.court);
    const slot = free[0], res = { court: slot.court, at: slot.at };
    slot.at += len + 60000;
    return res;
  });
}

// Put games on any free courts, and repair called games whose players have left or gone to rest.
// Changes st in place and returns true if anything changed.
export function fill(st, players, now) {
  if (!st.started || st.ended) return false;
  let changed = false;
  const ok = (name) => players.some((p) => p.name === name && p.here && !p.rest);
  st.games.forEach((g) => {
    if (g.status !== "called") return;
    const gone = g.players.filter((n) => !ok(n));
    if (!gone.length) return;
    const pool = waiting(st, players);
    if (pool.length < gone.length) { g.status = "cancelled"; g.endedAt = now; changed = true; return; }
    gone.forEach((n, i) => { g.players[g.players.indexOf(n)] = pool[i].name; });
    changed = true;
  });
  for (const c of courtList(st, now)) {
    if (st.games.some((g) => isActive(g) && g.court === c)) continue;
    const H = history(st.games);
    const g = formGame(waiting(st, players, H), H, st.mix !== false);
    if (!g) break;
    st.games.push({ id: "g" + (st.games.length + 1), court: c, players: g, status: "called", calledAt: now });
    changed = true;
  }
  return changed;
}

// Likely next games, looking ahead: courts free up in the order their games are expected to end, and the players
// coming off join the queue then. Returns [{players, court, at}] for up to k games. Only a guess: real games
// finish in a different order, and people rest or arrive.
export function forecast(st, players, now, k) {
  if (!st.started || st.ended) return [];
  const len = typicalMinutes(st) * 60000, H = history(st.games);
  const able = {}, skip = {};
  players.forEach((p) => { if (p.here && !p.rest) able[p.name] = 1; skip[p.name] = skipsLeft(st, p); });
  let pool = waiting(st, players, H).map((p) => ({ ...p }));
  const courts = [], ends = [], open = courtList(st, now);
  for (const c of open) {
    const g = st.games.find((x) => isActive(x) && x.court === c);
    if (!g) { courts.push({ court: c, at: now, idle: 1 }); continue; }
    const start = g.startedAt != null ? g.startedAt : (g.calledAt || now) + 60000;
    const at = Math.max(now + 60000, start + len);
    courts.push({ court: c, at, idle: 0 });
    ends.push({ at, players: g.players, real: 1 });
  }
  // Games on courts that have been closed still finish and release their players.
  st.games.filter((g) => isActive(g) && open.indexOf(g.court) < 0).forEach((g) => {
    ends.push({ at: Math.max(now + 60000, (g.startedAt != null ? g.startedAt : g.calledAt || now) + len), players: g.players, real: 1 });
  });
  const out = [], sim = { games: {}, partner: H.partner, opp: H.opp, together: H.together };
  let guard = 0;
  while (out.length < k && courts.length && guard++ < 200) {
    courts.sort((a, b) => a.at - b.at || b.idle - a.idle || a.court - b.court); // an empty court is used first
    const slot = courts[0];
    ends.sort((a, b) => a.at - b.at);
    while (ends.length && ends[0].at <= slot.at) {
      const e = ends.shift();
      e.players.forEach((n, i) => { if (able[n]) pool.push({ name: n, since: e.at + i, games: (H.games[n] || 0) + (sim.games[n] || 0), tie: i, skip: e.real ? skip[n] : 0 }); });
    }
    pool = applySkips(pool);
    const g = formGame(pool, sim, st.mix !== false);
    if (!g) {
      if (!ends.length) break;
      slot.at = ends[0].at; continue;
    }
    out.push({ players: g, court: slot.court, at: slot.at });
    pool = pool.filter((p) => g.indexOf(p.name) < 0);
    g.forEach((n) => { sim.games[n] = (sim.games[n] || 0) + 1; });
    ends.push({ at: slot.at + len + 60000, players: g });
    slot.at += len + 60000; slot.idle = 0;
  }
  return out;
}
