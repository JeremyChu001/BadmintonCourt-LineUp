import { test } from "node:test";
import assert from "node:assert/strict";
import { fill, history, predict, waiting, typicalMinutes, isActive } from "../queue.js";

const MIN = 60000;
function people(names, t0 = 0) { return names.split("").map((n, i) => ({ name: n, here: true, rest: false, readyAt: t0 + i })); }
function session(courts) { return { started: true, ended: false, courts, seed: 1, estMin: 12, games: [] }; }
function finish(st, g, at) { g.status = "done"; g.startedAt = g.calledAt; g.endedAt = at; }

// Simulate a session where courts finish at different, random-ish times.
function simulate(names, courts, minutes) {
  const st = session(courts), ps = people(names);
  let now = 0; fill(st, ps, now);
  let r = 7;
  const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  const endsAt = {};
  st.games.forEach((g) => { endsAt[g.id] = g.calledAt + (8 + rnd() * 10) * MIN; });
  while (now < minutes * MIN) {
    const active = st.games.filter(isActive);
    const next = active.reduce((a, g) => (endsAt[g.id] < endsAt[a.id] ? g : a), active[0]);
    now = endsAt[next.id];
    finish(st, next, now);
    fill(st, ps, now);
    st.games.filter((g) => isActive(g) && !endsAt[g.id]).forEach((g) => { endsAt[g.id] = now + (8 + rnd() * 10) * MIN; });
  }
  return { st, ps };
}

test("games stay within one or two of each other when game lengths vary", () => {
  const { st } = simulate("ABCDEFGHIJK", 2, 120);
  const H = history(st.games), counts = "ABCDEFGHIJK".split("").map((n) => H.done[n] || 0);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 2, "counts " + counts.join(","));
});

test("a free court gets the four who have waited longest, not the ones who just finished", () => {
  const st = session(1), ps = people("ABCDEFGH");
  fill(st, ps, 0);
  const first = st.games[0].players.slice().sort().join("");
  finish(st, st.games[0], 10 * MIN);
  fill(st, ps, 10 * MIN);
  const second = st.games[1].players;
  assert.equal(first, "ABCD");
  assert.ok(second.every((n) => first.indexOf(n) < 0));
});

test("players who are resting, checked out or on court are not called", () => {
  const st = session(2), ps = people("ABCDEFGHIJ");
  ps[0].rest = true; ps[1].here = false;
  fill(st, ps, 0);
  const called = st.games.flatMap((g) => g.players);
  assert.ok(!called.includes("A") && !called.includes("B"));
  assert.equal(new Set(called).size, 8);
});

test("a called game is repaired when one of its players checks out before starting", () => {
  const st = session(1), ps = people("ABCDEF");
  fill(st, ps, 0);
  const leaver = st.games[0].players[0];
  ps.find((p) => p.name === leaver).here = false;
  fill(st, ps, MIN);
  assert.ok(!st.games[0].players.includes(leaver));
  assert.equal(new Set(st.games[0].players).size, 4);
});

test("no game is called with fewer than four players, and the court fills when a fourth arrives", () => {
  const st = session(2), ps = people("ABC");
  fill(st, ps, 0);
  assert.equal(st.games.length, 0);
  ps.push({ name: "D", here: true, rest: false, readyAt: 5 });
  fill(st, ps, MIN);
  assert.equal(st.games.length, 1);
});

test("partners are mixed up over the evening", () => {
  const { st } = simulate("ABCDEFGHIJKL", 2, 150);
  const H = history(st.games);
  const repeats = Object.values(H.partner).filter((v) => v > 2).length;
  assert.ok(repeats <= 2, "pairs partnered 3+ times: " + repeats);
});

test("predicted next games use only waiting players, and typical length follows real games", () => {
  const st = session(1), ps = people("ABCDEFGHIJKL");
  fill(st, ps, 0);
  const next = predict(st, ps, 3);
  assert.equal(next.length, 2);
  assert.ok(next.flat().every((n) => !st.games[0].players.includes(n)));
  assert.equal(typicalMinutes(st), 12);
  finish(st, st.games[0], 16 * MIN);
  assert.equal(typicalMinutes(st), 16);
  assert.equal(waiting(st, ps).length, 12);
});

test("the forecast brings in players coming off court when fewer than four are waiting", async () => {
  const { forecast } = await import("../queue.js");
  const st = session(2), ps = people("ABCDEFGHIJ");
  fill(st, ps, 0);
  const fc = forecast(st, ps, 0, 3);
  assert.equal(fc.length, 3);
  assert.ok(fc[0].players.includes("I") && fc[0].players.includes("J"));
  assert.ok(fc[0].at > 0);
  assert.ok(fc.every((f) => new Set(f.players).size === 4));
});

test("booked court numbers change hour by hour, and no new games are called after the booking ends", async () => {
  const { courtList, planState } = await import("../queue.js");
  const at = (h, m) => new Date(2027, 0, 7, h, m).getTime();
  const st = { started: true, ended: false, seed: 1, estMin: 12, start: "19:00", plan: [{ courts: [7, 3] }, { courts: [3, 4, 12] }], games: [] };
  assert.deepEqual(courtList(st, at(18, 40)), [3, 7]);
  assert.deepEqual(courtList(st, at(19, 59)), [3, 7]);
  assert.deepEqual(courtList(st, at(20, 0)), [3, 4, 12]);
  assert.deepEqual(courtList(st, at(21, 5)), []);
  assert.equal(planState(st, at(21, 5)).over, true);
  const ps = people("ABCDEFGHIJKL");
  fill(st, ps, at(19, 0));
  assert.deepEqual(st.games.map((g) => g.court).sort((a, b) => a - b), [3, 7]);
  fill(st, ps, at(20, 1));
  assert.deepEqual(st.games.map((g) => g.court).sort((a, b) => a - b), [3, 4, 7]); // 12 needs 4 more free players
  const before = st.games.length;
  st.games.forEach((g) => { g.status = "done"; g.endedAt = at(21, 1); });
  fill(st, ps, at(21, 2));
  assert.equal(st.games.length, before);
});

test("in the morning, an evening booking hasn't started yet; a booking past midnight carries on", async () => {
  const { courtList, planState } = await import("../queue.js");
  const at = (h, m) => new Date(2027, 0, 7, h, m).getTime();
  const eve = { start: "19:00", plan: [{ courts: [3] }, { courts: [4] }] };
  assert.deepEqual(courtList(eve, at(5, 30)), [3]);
  assert.equal(planState(eve, at(5, 30)).over, false);
  const late = { start: "23:00", plan: [{ courts: [5] }, { courts: [6] }] };
  assert.deepEqual(courtList(late, at(0, 15)), [6]);
  assert.deepEqual(courtList(late, at(1, 5)), []);
});

test("skipping a game puts you four places lower, and lasts until you're next called", async () => {
  const { waiting, applySkips, skipsLeft } = await import("../queue.js");
  const st = { seed: 1, games: [], started: true };
  const names = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const ps = names.map((n, i) => ({ name: n, here: true, readyAt: 1000 + i }));
  ps[0].skip = 1; ps[0].skipAt = 5000;
  assert.deepEqual(waiting(st, ps).map((p) => p.name), ["B", "C", "D", "E", "A", "F", "G", "H"]);
  ps[0].skip = 2;
  assert.deepEqual(waiting(st, ps).map((p) => p.name), ["B", "C", "D", "E", "F", "G", "H", "A"]);
  // Fewer than four behind: back of the queue.
  assert.deepEqual(applySkips([{ name: "X", since: 1, skip: 1 }, { name: "Y", since: 2 }]).map((p) => p.name), ["Y", "X"]);
  // Called again after asking: the skip is used up.
  ps[0].skip = 1;
  st.games = [{ id: "g1", court: 1, players: ["A", "B", "C", "D"], status: "done", calledAt: 6000, endedAt: 7000 }];
  assert.equal(skipsLeft(st, ps[0]), 0);
});
