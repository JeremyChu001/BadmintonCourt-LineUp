import { test } from "node:test";
import assert from "node:assert/strict";
import { awards, awardsText } from "../awards.js";

const G = (players, win, t0, t1, extra) => Object.assign({ status: "done", players, win, calledAt: t0 * 60000, endedAt: t1 * 60000, court: 3 }, extra || {});

test("awards: most wins, best pair, win rate, streak, games, partners, longest game", () => {
  const games = [
    G(["A", "B", "C", "D"], 0, 0, 12),
    G(["A", "B", "E", "F"], 0, 12, 24),
    G(["A", "C", "B", "E"], 0, 24, 45),
    G(["A", "D", "B", "F"], 1, 45, 57),
    G(["C", "D", "E", "F"], 1, 57, 69, { bad: "C" }), // disputed: ignored for results
    G(["C", "D", "E", "F"], null, 69, 80),            // no result: counts as a game played only
  ];
  const a = Object.fromEntries(awards(games).map((x) => [x.k, x]));
  assert.deepEqual(a.wins.names, ["A", "B"]); assert.equal(a.wins.d, "3 wins, 1 loss");
  assert.deepEqual(a.pair.pairs, [["A", "B"]]); assert.equal(a.pair.d, "Won all 2 games together");
  assert.deepEqual(a.rate.names, ["A", "B"]); assert.equal(a.rate.d, "75% of games won (3+ games)");
  assert.deepEqual(a.streak.names, ["A"]); assert.equal(a.streak.d, "3 wins in a row");
  assert.equal(a.played, undefined); // all six played 4 games: a six-way tie is not an award
  assert.deepEqual(a.social.names, ["A", "B"]); assert.equal(a.social.d, "3 different partners");
  assert.equal(a.long.d, "21 minutes on Court 3");
  assert.match(awardsText(awards(games)), /🏆 Most wins: A, B \(3 wins, 1 loss\)/);
});

test("awards: nothing to award with no results", () => {
  assert.deepEqual(awards([]), []);
  assert.deepEqual(awards([G(["A", "B", "C", "D"], null, 0, 10)]).map((x) => x.k), []);
});
