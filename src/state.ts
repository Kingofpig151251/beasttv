/**
 * beasttv 遊戲狀態機
 *
 * 設計要點
 * ────────
 * 舊版把「階段」和「暫停」當成兩個獨立變數（G.phase + G.paused），
 * 兩者正交組合出 10 種狀態，而每個守門函式都要自己記得檢查兩者。
 * F-01（暫停時仍可判定）與 F-02（倒數中開面板背景偷跑）就是這樣漏掉的。
 *
 * 新版把「暫停」也變成狀態（PAUSED_PLAYING / PAUSED_COUNTDOWN），
 * 於是守門只需檢查「單一狀態是否存在於允許集合」，忘記檢查在結構上不可能發生。
 *
 * 狀態圖
 * ──────
 *
 *   IDLE ──start──> READY ──go──> COUNTDOWN ──begin──> PLAYING
 *                     │              │  ▲                │  ▲
 *                     │              │  │                │  │
 *                     │              │  └──resume────────┼──┤
 *                     │              │                  │  │
 *                     │           pause                pause
 *                     │              │                  │  │
 *                     │              ▼                  ▼  │
 *                     │      PAUSED_COUNTDOWN      PAUSED_PLAYING
 *                     │                                    │
 *                     │                                    │
 *                     ├──> INTERSTITIAL <──turnEnd─────────┘
 *                     │          │
 *                     │      nextTurn (有下一回合) ──> READY
 *                     │          │
 *                     │      lastTurn
 *                     ▼          ▼
 *                   DONE <───────┘
 */

/** 合法狀態 */
export const State = Object.freeze({
  IDLE: "idle",
  READY: "ready",
  COUNTDOWN: "countdown",
  PLAYING: "playing",
  PAUSED_PLAYING: "paused-playing",
  PAUSED_COUNTDOWN: "paused-countdown",
  INTERSTITIAL: "interstitial",
  DONE: "done",
} as const);

export type GameState = typeof State[keyof typeof State];
export type GamePhase = "idle" | "ready" | "countdown" | "running" | "interstitial" | "done";

/**
 * 對外顯示的舊版 phase 字串。
 *
 * 舊程式用 G.phase（"ready" / "countdown" / "running" / "interstitial" / "done"），
 * 但暫停在新版是獨立狀態。為了讓既有呼叫點（含 app.js 的唯讀鏡像）
 * 不必全面改寫，PAUSED_PLAYING 仍映射回 "running"、
 * PAUSED_COUNTDOWN 映射回 "countdown"。
 */
export const PHASE_OF: Readonly<Record<GameState, GamePhase>> = Object.freeze({
  [State.IDLE]: "idle",
  [State.READY]: "ready",
  [State.COUNTDOWN]: "countdown",
  [State.PLAYING]: "running",
  [State.PAUSED_PLAYING]: "running",
  [State.PAUSED_COUNTDOWN]: "countdown",
  [State.INTERSTITIAL]: "interstitial",
  [State.DONE]: "done",
});

const ALL_STATES = new Set<GameState>(Object.values(State));

/** 可判定的狀態集合：只有一個成員，就是「正在玩且未暫停」 */
const JUDGEABLE = new Set<GameState>([State.PLAYING]);

/** 可撤回的狀態集合 */
const UNDOABLE = new Set<GameState>([State.PLAYING]);

/** 可暫停的狀態集合 */
const PAUSABLE = new Set<GameState>([State.PLAYING, State.COUNTDOWN]);

/** 可繼續（解除暫停）的狀態集合 */
const RESUMABLE = new Set<GameState>([State.PAUSED_PLAYING, State.PAUSED_COUNTDOWN]);

/** 暫停後應回到的狀態 */
const RESUME_TARGET: Readonly<Partial<Record<GameState, GameState>>> = Object.freeze({
  [State.PAUSED_PLAYING]: State.PLAYING,
  [State.PAUSED_COUNTDOWN]: State.COUNTDOWN,
});

/** 合法轉移表：from → Set<to> */
const TRANSITIONS: Readonly<Record<GameState, ReadonlySet<GameState>>> = Object.freeze({
  [State.IDLE]: new Set([State.READY]),
  [State.READY]: new Set([State.COUNTDOWN, State.IDLE]),
  [State.COUNTDOWN]: new Set([State.PLAYING, State.PAUSED_COUNTDOWN, State.IDLE]),
  [State.PLAYING]: new Set([State.PAUSED_PLAYING, State.INTERSTITIAL, State.IDLE]),
  [State.PAUSED_PLAYING]: new Set([State.PLAYING, State.INTERSTITIAL, State.IDLE]),
  [State.PAUSED_COUNTDOWN]: new Set([State.COUNTDOWN, State.IDLE]),
  [State.INTERSTITIAL]: new Set([State.READY, State.DONE, State.IDLE]),
  // DONE 允許回 IDLE（重新開局）
  [State.DONE]: new Set([State.IDLE, State.READY]),
});

export class StateError extends Error {
  readonly from: string;
  readonly to: string;

  constructor(from: string, to: string) {
    super(`非法狀態轉移：${from} → ${to}`);
    this.name = "StateError";
    this.from = from;
    this.to = to;
  }
}

export class GameStateMachine {
  state: GameState;
  strict: boolean;
  history: GameState[];

  /**
   * @param {object} [opts]
   * @param {boolean} [opts.strict] true 時非法轉移會拋錯（測試用）；預設回傳 false
   */
  constructor(opts: { strict?: boolean } = {}) {
    this.state = State.IDLE;
    this.strict = !!opts.strict;
    /** 狀態變更歷史，方便除錯與斷言 */
    this.history = [State.IDLE];
  }

  // ── 查詢 ──────────────────────────────────────────────

  /** 舊版對外顯示的 phase 字串（PAUSED_* 映射回原階段） */
  get phase(): GamePhase {
    return PHASE_OF[this.state];
  }

  get paused(): boolean {
    return RESUMABLE.has(this.state);
  }

  /** 是否可判定（正確／跳過／犯規） */
  canJudge(): boolean {
    return JUDGEABLE.has(this.state);
  }

  /** 是否可撤回 */
  canUndo(): boolean {
    return UNDOABLE.has(this.state);
  }

  /** 是否可暫停 */
  canPause(): boolean {
    return PAUSABLE.has(this.state);
  }

  /** 是否可解除暫停 */
  canResume(): boolean {
    return RESUMABLE.has(this.state);
  }

  /** 是否可開始下一回合 */
  canNextTurn(): boolean {
    return this.state === State.INTERSTITIAL;
  }

  /** 是否正在計時（供 UI 決定要不要跑 timer） */
  isTimerActive(): boolean {
    return this.state === State.PLAYING;
  }

  // ── 轉移 ──────────────────────────────────────────────

  /**
   * 嘗試轉移到目標狀態。
   * @returns {boolean} 成功與否（strict 模式下非法轉移直接拋錯）
   */
  go(to: string): boolean {
    if (!ALL_STATES.has(to as GameState)) {
      throw new StateError(this.state, to);
    }
    const target = to as GameState;
    const allowed = TRANSITIONS[this.state];
    if (!allowed || !allowed.has(target)) {
      if (this.strict) throw new StateError(this.state, to);
      return false;
    }
    this.state = target;
    this.history.push(target);
    return true;
  }

  /**
   * 直接設定狀態，不檢查轉移表。
   *
   * 存在的理由：app.js 有兩個呼叫點需要「無論現在是什麼狀態，直接回到 READY」
   * —— 開局建立 G 時（`sm.force(State.READY)`）與 enterReady 的 fallback。
   * 這是刻意的逃逸閥，僅供初始化與測試使用；一般流程應走 go()。
   *
   * @param {string} to 目標狀態（必須是合法狀態）
   * @returns {boolean} 是否設定成功
   */
  force(to: string): boolean {
    if (!ALL_STATES.has(to as GameState)) return false;
    const target = to as GameState;
    this.state = target;
    this.history.push(target);
    return true;
  }

  /** 開始遊戲（IDLE/US DONE → READY） */
  start(): boolean {
    return this.go(State.READY);
  }

  /** READY → COUNTDOWN */
  goCountdown(): boolean {
    return this.go(State.COUNTDOWN);
  }

  /** COUNTDOWN → PLAYING */
  begin(): boolean {
    return this.go(State.PLAYING);
  }

  /** 暫停：PLAYING → PAUSED_PLAYING，COUNTDOWN → PAUSED_COUNTDOWN */
  pause(): boolean {
    if (!this.canPause()) return false;
    if (this.state === State.PLAYING) return this.go(State.PAUSED_PLAYING);
    if (this.state === State.COUNTDOWN) return this.go(State.PAUSED_COUNTDOWN);
    return false;
  }

  /** 解除暫停：回到暫停前的階段 */
  resume(): boolean {
    const target = RESUME_TARGET[this.state];
    if (!target) return false;
    return this.go(target);
  }

  /** 回合結束：PLAYING / PAUSED_PLAYING → INTERSTITIAL */
  turnEnd(): boolean {
    return this.go(State.INTERSTITIAL);
  }

  /** 下一回合：INTERSTITIAL → READY */
  nextTurn(): boolean {
    return this.go(State.READY);
  }

  /** 全部結束：INTERSTITIAL → DONE */
  finish(): boolean {
    return this.go(State.DONE);
  }

  /** 中止遊戲，回到 IDLE（退出／返回設定）。已在 IDLE 時視為成功（idempotent）。 */
  abort(): boolean {
    if (this.state === State.IDLE) return true;
    return this.go(State.IDLE);
  }

  /** 重設（測試用） */
  reset(): void {
    this.state = State.IDLE;
    this.history = [State.IDLE];
  }
}

export default GameStateMachine;
