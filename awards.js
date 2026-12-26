// End-of-session awards, worked out from the finished games.
// A game's result: g.win = 0 (players[0] & players[1] won) or 1 (players[2] & players[3] won).
// Disputed results (g.bad) don't count. Unconfirmed ones do, the same as the win/loss record.

const counted = (g) => g.status === "done" && (g.win === 0 || g.win === 1) && !g.bad;
const pairKey = (a, b) => [a, b].sort().join(" & ");

// Everyone tied for the top value, best first. Returns { names, value } or null.
function top(map, min, always) {
  let best = -Infinity, names = [];
  Object.keys(map).forEach((n) => {
    const v = map[n];
    if (v < (min || 0)) return;
    if (v > best) { best = v; names = [n]; } else if (v === best) names.push(n);
  });
  // An award shared by more than three people says nothing (the fair scheduler often gives everyone the same number of games).
  if (always && names.length > 3) return { names: names.sort((a, b) => a.localeCompare(b)).slice(0, 3), more: names.length - 3, value: best };
  return names.length && names.length <= 3 ? { names: names.sort((a, b) => a.localeCompare(b)), value: best } : null;
}

export function awards(games) {
  const done = games.filter((g) => g.status === "done").slice().sort((a, b) => (a.endedAt || 0) - (b.endedAt || 0));
  const res = done.filter(counted);
  const wins = {}, played = {}, results = {}, partners = {}, pairs = {}, streak = {}, bestStreak = {};
  done.forEach((g) => g.players.forEach((n, i) => {
    played[n] = (played[n] || 0) + 1;
    (partners[n] || (partners[n] = new Set())).add(g.players[i ^ 1]);
  }));
  res.forEach((g) => {
    [0, 1].forEach((t) => {
      const a = g.players[2 * t], b = g.players[2 * t + 1], won = g.win === t, k = pairKey(a, b);
      const p = pairs[k] || (pairs[k] = { names: [a, b].sort(), w: 0, n: 0 });
      p.n++; if (won) p.w++;
      [a, b].forEach((n) => {
        results[n] = (results[n] || 0) + 1;
        if (won) { wins[n] = (wins[n] || 0) + 1; streak[n] = (streak[n] || 0) + 1; bestStreak[n] = Math.max(bestStreak[n] || 0, streak[n]); }
        else streak[n] = 0;
      });
    });
  });
  const out = [];
  const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");

  // Most wins; a tie goes to whoever lost fewer (each loss costs a fraction of a win, so it never outweighs one).
  const net = {};
  Object.keys(wins).forEach((n) => { net[n] = wins[n] - (results[n] - wins[n]) / 1000; });
  const mw = top(net, 0.5, true);
  if (mw) mw.value = wins[mw.names[0]];
  if (mw) out.push({ k: "wins", e: "🏆", t: "Most wins", names: mw.names, more: mw.more, d: plural(mw.value, "win") + ", " + plural(results[mw.names[0]] - mw.value, "loss").replace("losss", "losses") });

  // Best pair: most wins together, then the better win rate together. The scheduler rotates partners, so pairs
  // rarely repeat; a further tie goes to the pair with the most wins between them overall.
  const both = (p) => (wins[p.names[0]] || 0) + (wins[p.names[1]] || 0);
  const pl = Object.values(pairs).filter((p) => p.w >= 1).sort((x, y) => y.w - x.w || y.w / y.n - x.w / x.n || both(y) - both(x));
  if (pl.length) {
    const b = pl[0], tied = pl.filter((p) => p.w === b.w && p.n === b.n && both(p) === both(b)).slice(0, 1);
    out.push({ k: "pair", e: "🤝", t: "Best pair", pairs: tied.map((p) => p.names), d: b.w === b.n ? (b.n === 1 ? "Won their game together" : "Won all " + b.n + " games together") : b.w + " of " + b.n + " won together" });
  }

  const rate = {};
  Object.keys(results).forEach((n) => { if (results[n] >= 3) rate[n] = Math.round((100 * (wins[n] || 0)) / results[n]); });
  // Sharpest shooter; a tie goes to whoever played more.
  Object.keys(rate).forEach((n) => { rate[n] += results[n] / 1000; });
  const br = top(rate, 1);
  if (br) br.value = Math.floor(br.value);
  if (br) out.push({ k: "rate", e: "🎯", t: "Sharpest shooter", names: br.names, d: br.value + "% of games won (3+ games)" });

  const ws = top(bestStreak, 3);
  if (ws) out.push({ k: "streak", e: "🔥", t: "On fire", names: ws.names, d: ws.value + " wins in a row" });

  const ip = top(played, 1);
  if (ip) out.push({ k: "played", e: "🫁", t: "Iron lungs", names: ip.names, d: plural(ip.value, "game") + " played" });

  const pc = {};
  Object.keys(partners).forEach((n) => { pc[n] = partners[n].size; });
  const sb = top(pc, 3);
  if (sb) out.push({ k: "social", e: "🦋", t: "Social butterfly", names: sb.names, d: plural(sb.value, "different partner") });

  // Marathon match: the longest game, from being called to finishing.
  const long = done.filter((g) => g.endedAt && g.calledAt).sort((a, b) => (b.endedAt - b.calledAt) - (a.endedAt - a.calledAt))[0];
  if (long && done.length >= 3) {
    const min = Math.round((long.endedAt - long.calledAt) / 60000);
    if (min >= 5) out.push({ k: "long", e: "🐢", t: "Marathon match", pairs: [[long.players[0], long.players[1]], [long.players[2], long.players[3]]], vs: true, d: min + " minutes on Court " + long.court });
  }
  return out;
}

// One line of plain text per award, for the group chat.
export function awardsText(list) {
  return list.map((a) => a.e + " " + a.t + ": " + (a.names ? a.names.join(", ") + (a.more ? " and " + a.more + " more" : "") : a.pairs.map((p) => p.join(" & ")).join(a.vs ? " v " : ", ")) + " (" + a.d + ")").join("\n");
}
