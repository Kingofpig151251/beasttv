import { GameStateMachine, State } from "./state.ts";

export interface GameTeam {
  name: string;
  id: string;
  color: string;
  score: number;
  ok: number;
  skip: number;
  foul: number;
  i?: number;
  rank?: number;
}

export interface Question {
  t: string;
  deck?: string;
  ban?: string[];
}

export interface RoundStats {
  ok: number;
  skip: number;
  foul: number;
  score: number;
}

export interface UndoSnapshot extends RoundStats {
  ti: number;
  skipLeft: number;
  judged: number;
  item: Question | null;
  token: number;
}

export interface Settlement extends RoundStats {
  id: string;
  name: string;
  color: string;
}

export interface Game {
  sec: number;
  teams: GameTeam[];
  allowSkip: boolean;
  skipPenalty: boolean;
  foulPenalty: boolean;
  order: number[];
  rounds: number;
  turn: number;
  skipCap: number;
  skipLeft: number;
  pool: Question[];
  used: Question[];
  cur: Question | null;
  judged: number;
  remaining: number;
  timerId: number | null;
  timerToken: number;
  sm: GameStateMachine;
  phase: string;
  paused: boolean;
  canJudge(): boolean;
  canUndo(): boolean;
  canResume(): boolean;
  canPause(): boolean;
  base?: RoundStats;
  endsAt?: number;
  tickAt?: number;
  locked?: boolean;
  lastUndo?: UndoSnapshot | null;
  qToken?: number;
  settle?: Settlement;
}

export interface GameSettings {
  sec: number;
  allowSkip: boolean;
  skipPenalty: boolean;
  foulPenalty: boolean;
  roundsPer: number;
  skipCap: number;
}

export interface TeamProfile {
  name: string;
  id: string;
  color: string;
}

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

export function createGame(
  settings: GameSettings,
  profiles: TeamProfile[],
  words: string[],
  onLegacyWrite: (field: string, value: unknown) => void,
): Game {
  const order: number[] = [];
  for (let round = 0; round < settings.roundsPer; round++) {
    for (let team = 0; team < profiles.length; team++) order.push(team);
  }
  const sm = new GameStateMachine();
  sm.force(State.READY);

  return {
    sec: settings.sec,
    teams: profiles.map(({ name, id, color }) => ({ name, id, color, score: 0, ok: 0, skip: 0, foul: 0 })),
    allowSkip: settings.allowSkip,
    skipPenalty: settings.skipPenalty,
    foulPenalty: settings.foulPenalty,
    order,
    rounds: order.length,
    turn: 0,
    skipCap: settings.skipCap,
    skipLeft: settings.skipCap,
    pool: shuffle(words.map((t) => ({ t }))),
    used: [],
    cur: null,
    judged: 0,
    remaining: 0,
    timerId: null,
    timerToken: 0,
    sm,
    get phase() {
      return this.sm.phase;
    },
    set phase(value) {
      onLegacyWrite("phase", value);
    },
    get paused() {
      return this.sm.paused;
    },
    set paused(value) {
      onLegacyWrite("paused", value);
    },
    canJudge() {
      return this.sm.canJudge();
    },
    canUndo() {
      return this.sm.canUndo();
    },
    canResume() {
      return this.sm.canResume();
    },
    canPause() {
      return this.sm.canPause();
    },
  };
}

export function currentTeam(game: Game): GameTeam {
  return game.teams[game.order[game.turn]!]!;
}

export function drawQuestion(game: Game, words: string[], onReshuffle: () => void): Question {
  if (!game.pool.length) {
    game.pool = shuffle(game.used.filter((item) => item !== game.cur));
    game.used = game.cur ? [game.cur] : [];
    onReshuffle();
  }
  let item = game.pool.pop();
  while (item && !String(item?.t || "").trim() && game.pool.length) item = game.pool.pop();
  if (!item || !String(item.t || "").trim()) {
    item = { t: words.find((word) => word && word.trim()) || "（題庫為空）" };
  }
  game.used.push(item);
  return item;
}
