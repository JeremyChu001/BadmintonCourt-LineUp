import { test } from "node:test";
import assert from "node:assert/strict";
import { regenerate, statsOf } from "../scheduler.js";

const names = (s) => s.split("");
function session(blocks, extra = {}) {
  return regenerate({ gameMin: 10, seed: 42, doneThrough: -1, away: [], rounds: [], blocks, ...extra }, 0);
}
function spreadFor(st, players) {
  const S = statsOf(st.rounds);
  const g = players.map((p) => S.games[p] || 0);
  return Math.max(...g) - Math.min(...g);
}

test("10 players on 2 courts for 2 hours: games differ by at most one", () => {
  const st = session([{ minutes: 120, courts: 2, players: names("ABCDEFGHIJ") }]);
  assert.equal(st.rounds.length, 12);
  assert.ok(spreadFor(st, names("ABCDEFGHIJ")) <= 1);
});

test("nobody sits out two rounds in a row when it can be avoided", () => {
  const st = session([{ minutes: 120, courts: 2, players: names("ABCDEFGHIJK") }]);
  for (let i = 1; i < st.rounds.length; i++) {
    for (const p of st.rounds[i].sit) assert.ok(!st.rounds[i - 1].sit.includes(p), `${p} sat out rounds ${i} and ${i + 1}`);
  }
});

test("every round uses each player at most once and fills whole courts", () => {
  const st = session([{ minutes: 60, courts: 2, players: names("ABCDEFGHIJKL") }, { minutes: 60, courts: 3, players: names("ABCDEFGHIJKLM") }]);
  for (const r of st.rounds) {
    const all = r.courts.flat().concat(r.sit);
    assert.equal(new Set(all).size, all.length);
    for (const c of r.courts) assert.equal(c.length, 4);
  }
});

test("only as many courts as there are groups of four", () => {
  const st = session([{ minutes: 60, courts: 3, players: names("ABCDEFGH") }]);
  for (const r of st.rounds) { assert.equal(r.courts.length, 2); assert.equal(r.sit.length, 0); }
});

test("finished rounds are kept when the rest is rebuilt", () => {
  const st = session([{ minutes: 120, courts: 2, players: names("ABCDEFGHIJ") }]);
  const firstThree = JSON.stringify(st.rounds.slice(0, 3));
  st.doneThrough = 2;
  st.away = ["A"];
  regenerate(st, 3);
  assert.equal(JSON.stringify(st.rounds.slice(0, 3)), firstThree);
  for (const r of st.rounds.slice(3)) assert.ok(!r.courts.flat().includes("A") && !r.sit.includes("A"));
});

test("the same seed always gives the same schedule", () => {
  const a = session([{ minutes: 60, courts: 2, players: names("ABCDEFGHIJ") }]);
  const b = session([{ minutes: 60, courts: 2, players: names("ABCDEFGHIJ") }]);
  assert.deepEqual(a.rounds, b.rounds);
});

test("a player who asks to rest a round is left out of it and not counted as sitting out", () => {
  const st = { gameMin: 10, seed: 7, doneThrough: -1, away: [], rounds: [], blocks: [{ minutes: 60, courts: 2, players: [] }] };
  const all = names("ABCDEFGHIJ");
  regenerate(st, 0, { avail: () => all, courts: () => 2, rest: (i) => (i === 2 ? ["C"] : []) });
  const r = st.rounds[2];
  assert.deepEqual(r.rest, ["C"]);
  assert.ok(!r.courts.flat().includes("C") && !r.sit.includes("C"));
  const S = statsOf(st.rounds);
  assert.equal(S.present.C, 5);
});

test("live sessions use whoever is available and the courts for each round", () => {
  const st = { gameMin: 10, seed: 3, doneThrough: -1, away: [], rounds: [], blocks: [{ minutes: 60, courts: 2, players: [] }] };
  regenerate(st, 0, { avail: (i) => (i < 3 ? names("ABCDEFGH") : names("ABCDEFGHIJKL")), courts: (i) => (i < 3 ? 2 : 3) });
  assert.equal(st.rounds[0].courts.length, 2);
  assert.equal(st.rounds[4].courts.length, 3);
  assert.ok(spreadFor(st, names("IJKL")) <= 1);
});
