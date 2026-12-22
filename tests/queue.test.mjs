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
