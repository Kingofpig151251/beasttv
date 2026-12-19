/**
 * 輕量 Canvas 彩帶／金色紙花粒子系統
 *
 * 設計：
 * - 唔用第三方 library，亦唔用 DOM 元素砌紙屑；單一 fixed-size canvas，
 *   每幀 clearRect 後用 Canvas 2D 畫 ribbon / paper / streamer 三種粒子。
 * - `prefers-reduced-motion: reduce` → 完全唔建立 canvas、唔噴粒子。
 * - `tv-lite`（html/body 有 .tv-lite 或 data-tv-lite）→ 約 50 粒；預設約 150 粒。
 * - 預設 3 秒後自動停止，取消 RAF／timer、清空 canvas 並由 DOM 移除。
 * - scheduler / random / dpr 可注入，方便單元測試零真時間等待。
 */

export const CONFETTI_DEFAULT_COUNT = 150;
export const CONFETTI_LITE_COUNT = 50;
export const CONFETTI_DURATION_MS = 3_000;

/** 金色紙花 + 少量派對藍，對應 01-base 的 token 色盤 */
export const CONFETTI_COLORS: readonly string[] = Object.freeze([
  "#FFD24C",
  "#FFE57F",
  "#FFAA1D",
  "#FFF7DB",
  "#3898FF",
  "#38BDF8",
]);

export interface ConfettiScheduler {
  now?: () => number;
  requestAnimationFrame?: (callback: (time: number) => void) => number;
  cancelAnimationFrame?: (id: number) => void;
  setTimeout?: (callback: () => void, ms: number) => number;
  clearTimeout?: (id: number) => void;
}

export interface ConfettiOptions {
  /** 粒子數；預設 150，tv-lite 模式 50 */
  count?: number;
  /** 總播放時間，預設 3000ms */
  durationMs?: number;
  /** 自訂色盤（CSS 顏色字串） */
  colors?: readonly string[];
  /** true = 完全降級唔噴；預設跟隨系統 prefers-reduced-motion */
  reducedMotion?: boolean;
  /** true = 低粒子模式；預設自動偵測 tv-lite */
  lite?: boolean;
  /** 裝置像素比覆寫（預設 max 2） */
  dpr?: number;
  random?: () => number;
  scheduler?: ConfettiScheduler;
}

export interface ConfettiController {
  /** 實際建立嘅 canvas；降級／無 canvas 時為 null */
  readonly canvas: HTMLCanvasElement | null;
  /** 實際噴出嘅粒子數；降級時為 0 */
  readonly count: number;
  readonly running: boolean;
  /** 立即停止、清空並由 DOM 移除 canvas；可重複呼叫 */
  stop(): void;
}

type ParticleKind = "ribbon" | "paper" | "streamer";

interface Particle {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  color: string;
  angle: number;
  spin: number;
  phase: number;
  gravity: number;
  drag: number;
}

interface ResolvedScheduler {
  now: () => number;
  requestAnimationFrame: (callback: (time: number) => void) => number;
  cancelAnimationFrame: (id: number) => void;
  setTimeout: (callback: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
}

export function prefersReducedMotion(view?: Window | null): boolean {
  const target = view ?? (typeof window !== "undefined" ? window : null);
  if (!target || typeof target.matchMedia !== "function") {
    return false;
  }
  try {
    return Boolean(target.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch {
    return false;
  }
}

/** 檢查 html/body 有冇 `.tv-lite` 或 `data-tv-lite` 標記。 */
export function isTvLite(doc: Document | null = typeof document !== "undefined" ? document : null): boolean {
  if (!doc) {
    return false;
  }
  for (const element of [doc.documentElement, doc.body]) {
    if (!element) {
      continue;
    }
    if (element.classList?.contains("tv-lite")) {
      return true;
    }
    if (typeof element.getAttribute === "function") {
      const flag = element.getAttribute("data-tv-lite");
      if (flag === "" || flag === "true" || flag === "1") {
        return true;
      }
    }
  }
  return false;
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function resolveScheduler(options: ConfettiOptions): ResolvedScheduler {
  const injected = options.scheduler ?? {};
  const fallbackRaf = (callback: (time: number) => void): number => {
    if (typeof requestAnimationFrame === "function") {
      return requestAnimationFrame(callback);
    }
    return setTimeout(() => callback(nowMs()), 16);
  };
  const fallbackCancel = (id: number): void => {
    if (typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(id);
    } else {
      clearTimeout(id);
    }
  };
  return {
    now: injected.now ?? nowMs,
    requestAnimationFrame: injected.requestAnimationFrame ?? fallbackRaf,
    cancelAnimationFrame: injected.cancelAnimationFrame ?? fallbackCancel,
    setTimeout: injected.setTimeout ?? ((callback, ms) => setTimeout(callback, ms)),
    clearTimeout: injected.clearTimeout ?? ((id) => clearTimeout(id)),
  };
}

function noopController(): ConfettiController {
  return {
    canvas: null,
    count: 0,
    running: false,
    stop() {},
  };
}

function resolveCount(options: ConfettiOptions, lite: boolean): number {
  const requested = options.count;
  if (typeof requested === "number" && Number.isFinite(requested)) {
    return Math.max(0, Math.min(400, Math.round(requested)));
  }
  return lite ? CONFETTI_LITE_COUNT : CONFETTI_DEFAULT_COUNT;
}

function resolveDuration(options: ConfettiOptions): number {
  const requested = options.durationMs;
  if (typeof requested === "number" && Number.isFinite(requested) && requested > 0) {
    return requested;
  }
  return CONFETTI_DURATION_MS;
}

function createParticles(
  count: number,
  width: number,
  height: number,
  colors: readonly string[],
  random: () => number,
): Particle[] {
  const palette = colors.length ? colors : CONFETTI_COLORS;
  const scale = Math.max(0.72, Math.min(1.7, height / 520));
  const particles: Particle[] = [];
  for (let index = 0; index < count; index += 1) {
    const kindRoll = random();
    const kind: ParticleKind = kindRoll < 0.56 ? "ribbon" : kindRoll < 0.82 ? "paper" : "streamer";
    const color = palette[Math.floor(random() * palette.length) % palette.length] ?? CONFETTI_COLORS[0]!;
    const spread = (random() - 0.5) * 1.55;
    const angle = -Math.PI / 2 + spread;
    const speed = (0.82 + random() * 0.62) * height * 1.35;
    const baseWidth = kind === "ribbon"
      ? 5 + random() * 5
      : kind === "paper"
        ? 4 + random() * 5
        : 2 + random() * 1.6;
    const baseHeight = kind === "ribbon"
      ? 12 + random() * 10
      : kind === "paper"
        ? 4 + random() * 5
        : 16 + random() * 12;
    particles.push({
      kind,
      x: width * (0.5 + (random() - 0.5) * 0.16),
      y: height + 8 + random() * 18,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      width: baseWidth * scale,
      height: baseHeight * scale,
      color,
      angle: random() * Math.PI * 2,
      spin: (random() - 0.5) * 12,
      phase: random() * Math.PI * 2,
      gravity: height * (kind === "paper" ? 1.85 : 2.05),
      drag: 0.992,
    });
  }
  return particles;
}

function updateParticles(particles: Particle[], dt: number): void {
  const drag = Math.pow(0.992, dt * 60);
  for (const particle of particles) {
    particle.vy += particle.gravity * dt;
    particle.vx *= drag;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.angle += particle.spin * dt;
    particle.phase += dt * (particle.kind === "paper" ? 8 : 5.5);
  }
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  particles: readonly Particle[],
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  for (const particle of particles) {
    ctx.save();
    ctx.translate(particle.x, particle.y);
    ctx.rotate(particle.angle);
    if (particle.kind === "streamer") {
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = particle.width;
      ctx.lineCap = "round";
      const wave = Math.sin(particle.phase) * particle.height * 0.22;
      ctx.beginPath();
      ctx.moveTo(0, -particle.height / 2);
      ctx.quadraticCurveTo(wave, 0, 0, particle.height / 2);
      ctx.stroke();
    } else if (particle.kind === "ribbon") {
      const squeeze = 0.35 + Math.abs(Math.cos(particle.phase)) * 0.65;
      ctx.scale(squeeze, 1);
      ctx.fillStyle = particle.color;
      ctx.fillRect(-particle.width / 2, -particle.height / 2, particle.width, particle.height);
    } else {
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, particle.width / 2, particle.height / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  particles: readonly Particle[],
  width: number,
  height: number,
  progress: number,
): void {
  ctx.clearRect(0, 0, width, height);
  const fadeStart = 0.82;
  const alpha = progress > fadeStart ? Math.max(0, 1 - (progress - fadeStart) / (1 - fadeStart)) : 1;
  drawParticles(ctx, particles, alpha);
}

/**
 * 在 `container` 內噴一輪 Canvas 彩帶。預設 3 秒後自動停止並移除 canvas。
 * `container` 一般傳結果頁 `#v-result`（position:relative + overflow:hidden）。
 */
export function launchConfetti(
  container: HTMLElement | null,
  options: ConfettiOptions = {},
): ConfettiController {
  if (!container) {
    return noopController();
  }
  const doc = container.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!doc) {
    return noopController();
  }
  const view = doc.defaultView ?? (typeof window !== "undefined" ? window : null);
  if (options.reducedMotion ?? prefersReducedMotion(view)) {
    return noopController();
  }
  const lite = options.lite ?? isTvLite(doc);
  const count = resolveCount(options, lite);
  if (count <= 0 || typeof doc.createElement !== "function" || typeof container.appendChild !== "function") {
    return noopController();
  }

  const canvas = doc.createElement("canvas");
  canvas.className = "confetti-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const style = canvas.style;
  if (style) {
    style.position = "absolute";
    style.top = "0";
    style.left = "0";
    style.width = "100%";
    style.height = "100%";
    style.pointerEvents = "none";
    style.zIndex = "5";
  }

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  } catch {
    ctx = null;
  }
  if (!ctx) {
    return noopController();
  }

  const rect = typeof container.getBoundingClientRect === "function"
    ? container.getBoundingClientRect()
    : null;
  const width = Math.max(1, Math.round(rect?.width ?? container.clientWidth ?? 1));
  const height = Math.max(1, Math.round(rect?.height ?? container.clientHeight ?? 1));
  const rawDpr = options.dpr ?? view?.devicePixelRatio ?? 1;
  const dpr = Math.max(1, Math.min(2, Number.isFinite(rawDpr) ? rawDpr : 1));
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  if (typeof ctx.setTransform === "function") {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  try {
    container.appendChild(canvas);
  } catch {
    return noopController();
  }

  const scheduler = resolveScheduler(options);
  const durationMs = resolveDuration(options);
  const random = options.random ?? Math.random;
  const particles = createParticles(count, width, height, options.colors ?? CONFETTI_COLORS, random);
  let running = true;
  let rafId: number | null = null;
  let timerId: number | null = null;

  function stop(): void {
    if (!running) {
      return;
    }
    running = false;
    if (rafId !== null) {
      scheduler.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (timerId !== null) {
      scheduler.clearTimeout(timerId);
      timerId = null;
    }
    try {
      ctx?.clearRect(0, 0, width, height);
    } catch {
      // Canvas 可能已被瀏覽器回收；清理其餘資源即可。
    }
    const parent = canvas.parentNode;
    if (parent && typeof parent.removeChild === "function") {
      parent.removeChild(canvas);
    } else if (typeof canvas.remove === "function") {
      canvas.remove();
    }
  }

  const startTime = scheduler.now();
  let lastTime = startTime;

  function frame(time: number): void {
    if (!running) {
      return;
    }
    const stamp = typeof time === "number" && Number.isFinite(time) ? time : scheduler.now();
    const elapsed = Math.max(0, stamp - startTime);
    const dt = Math.min(0.05, Math.max(0, (stamp - lastTime) / 1000));
    lastTime = stamp;
    updateParticles(particles, dt);
    try {
      drawFrame(ctx!, particles, width, height, Math.min(1, elapsed / durationMs));
    } catch {
      stop();
      return;
    }
    if (elapsed >= durationMs) {
      stop();
      return;
    }
    rafId = scheduler.requestAnimationFrame(frame);
  }

  timerId = scheduler.setTimeout(stop, durationMs);
  rafId = scheduler.requestAnimationFrame(frame);

  const controller: ConfettiController = {
    canvas,
    count: particles.length,
    get running(): boolean {
      return running;
    },
    stop,
  };
  return controller;
}
