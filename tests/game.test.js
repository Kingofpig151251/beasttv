import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { createGame, currentTeam, drawQuestion } from "../src/shared/game.ts";

const settings = {
  sec: 60,
  allowSkip: true,
  skipPenalty: false,
  foulPenalty: true,
  roundsPer: 2,
  skipCap: 3,
};
const profiles = [
  { name: "Team A", id: "fox", color: "red" },
  { name: "Team B", id: "bear", color: "blue" },
];

describe("game domain", () => {
  test("creates a ready game with initialized scores and configured team turns", () => {
    const game = createGame(settings, profiles, ["one", "two"], () => {});

    assert.equal(game.phase, "ready");
    assert.deepEqual(game.order, [0, 1, 0, 1]);
    assert.equal(game.rounds, 4);
    assert.equal(game.teams.every((team) => team.score === 0 && team.ok === 0 && team.skip === 0 && team.foul === 0), true);
    assert.equal(currentTeam(game), game.teams[0]);
  });

  test("reshuffles used questions without repeating the current question", () => {
    const game = createGame(settings, profiles, ["one", "two"], () => {});
    const first = drawQuestion(game, ["one", "two"], () => {});
    game.cur = first;
    const second = drawQuestion(game, ["one", "two"], () => {});
    game.cur = second;
    let reshuffles = 0;
    const next = drawQuestion(game, ["one", "two"], () => { reshuffles += 1; });

    assert.notEqual(first.t, second.t);
    assert.equal(next.t, first.t);
    assert.equal(reshuffles, 1);
    assert.equal(game.cur, second);
  });

  test("falls back to the existing empty-deck label for blank pools", () => {
    const game = createGame(settings, profiles, [], () => {});

    assert.deepEqual(drawQuestion(game, [], () => {}), { t: "（題庫為空）" });
  });
});
