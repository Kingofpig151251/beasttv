"use strict";

/* ================= 模組引入 =================
 * 此檔是 Vite 的 TypeScript 瀏覽器入口；通用邏輯與外部服務放在 src/。
 * index.html 由 Vite 編譯此模組，部署輸出由 vite.config.js 管理。
 */
import { esc, fmtScore, statLine } from "./src/format.ts";
import { State } from "./src/state.ts";
import {
  createGame, drawQuestion, currentTeam,
  type Game, type GameTeam as Team, type Question, type RoundStats,
} from "./src/game.ts";
import { $ as queryElement, $$ as queryElements } from "./src/dom.ts";
import { getLang, setLang as setI18nLang, isEn, T, translateTree } from "./src/i18n.ts";
import { loadSfx, sfx, drumRoll, stopDrumRoll, bgm, stopBgm, SFX_CORE, SFX_REST, isBgmWanted } from "./src/sfx.ts";
import { KEY_DEF, KEY_WHAT, KEY_ORDER, loadKeys, saveKeys, keyLabel, codeOf, type KeyAction, type KeyBindings } from "./src/keys.ts";
import { readJson, writeJson, getToken, setToken, clearToken, getBrand, setBrand, addReport } from "./src/storage.ts";
import { wakeOn, wakeOff, installWakeVisibility } from "./src/audio-ui.ts";
import { diagPush, getDiag, getDiagLog } from "./src/diag.ts";
import { ApiError, authenticate, fetchBankText, fetchConfig, fetchCurrentUser, logout, saveBankText, submitReport, type AccountResponse, type BankRules } from "./src/api.ts";
import { icon } from "./src/icons.ts";

type AppElement = HTMLElement & {
  value: string;
  disabled: boolean;
  __tapAt?: number;
  dataset: Record<string, string>;
};
type Language = "zh" | "en";

interface AppConfig {
  teams: number;
  names: string[];
  animals: string[];
  custom: boolean[];
  sec: number;
  allowSkip: boolean;
  skipPenalty: boolean;
  foulPenalty: boolean;
  roundsPer: number;
  skipCap: number;
}

interface Animal {
  id: string;
  name: string;
  color: string;
}

interface RankedTeam extends Team {
  i: number;
  rank: number;
}

interface RevealState {
  rows: HTMLElement[];
  ranked: RankedTeam[];
  champs: HTMLElement[];
  timers: number[];
  done: boolean;
}

declare global {
  interface Window {
    __bigtv?: Record<string, unknown>;
  }
}

const $ = (selector: string, root?: ParentNode): AppElement =>
  queryElement<AppElement>(selector, root)!;
const $$ = (selector: string, root?: ParentNode): AppElement[] =>
  queryElements<AppElement>(selector, root);

/* 圖示＋短字按鈕：動態文字只更新 .btn-label，保留前面粒 SVG 圖示。 */
function setButtonLabel(el: Element | null, text: string): void {
  if(!el) return;
  const label = el.querySelector<HTMLElement>(".btn-label");
  if(label){ label.textContent = text; return; }
  el.textContent = text;
}
function paintLangButton(): void {
  setButtonLabel($("#btnLang"), isEn() ? "中" : "EN");
}

/* 語言狀態與字典由 ./src/i18n.ts 提供；此處只保留切語言時的畫面編排。 */
function setLang(next: Language): void {
  const cur = setI18nLang(next);              // 更新模組內的語言狀態並持久化
  document.documentElement.lang = cur === "en" ? "en" : "zh-Hant-HK";
  paintLangButton();
  applyBrand(BRAND_RAW.t, BRAND_RAW.s, false);   // 品牌名按語言重譯
  translateTree(document.body);
  if(G){ syncSkipBtn(); }                     // 跳過鍵嘅 aria/title 係即時組字，要跟語言重算
  applyKeys();                                // 鍵位提示同樣係即時組字
  if(G?.phase === "running") renderPlay();
  else if(document.body.dataset.view === "home") renderHome();
  else renderSetup();
  if($("#adminDrawer")?.classList.contains("on")){
    syncAdminMeta();
    syncAuthMode();
    renderAdminShare();
  }
}
const btnLang = document.getElementById("btnLang");
if(btnLang) btnLang.addEventListener("click", ()=>{
  const b = $("#btnLang");
  b.__tapAt = 0;                                  // 語言鍵唔受 260ms 防連按影響
  setLang(getLang() === "en" ? "zh" : "en");
});


/* ================= 狀態 ================= */
const K_CFG="beaststage.cfg.v3", K_CFG_OLD=["baishoutai.cfg.v3","bigtv.cfg.v3"];   // 題目不存本機，只存雲端
/* store 由 ./src/storage.ts 提供（readJson / writeJson），保留介面給現有呼叫點 */
const store = { get: readJson, set: writeJson };

let lines: string[] = [];                        // 題目：一行一題
/* 8 個動物 SVG（單色，跟 currentColor；唔靠 emoji 字型） */
/* 8 個動物圖示：Twemoji（CC-BY 4.0, github.com/jdecked/twemoji）— 內嵌 SVG，唔靠字型 */
const TEAM_IDS = ["frog","fox","penguin","octopus","chick","bunny","dolphin","bear"];
type SpritePose = "idle" | "correct" | "skip" | "foul";
const SPRITE_POSES: readonly SpritePose[] = ["idle", "correct", "skip", "foul"];
/* 圓形大頭照徽章（隊伍膠囊、選隊、排行榜） */
const ICONS: Record<string, string> = Object.fromEntries(TEAM_IDS.map(id =>
  [id, `<img class="mark-img" src="/art/team/${id}.webp" alt="" decoding="async">`]));
/* 動作精靈圖（idle / correct / skip / foul，供出場準備、題卡吉祥物與回合結算使用） */
const spriteSrc = (id: string, pose: SpritePose = "idle"): string => `/art/team/${id}-${pose}.webp`;
const spriteImg = (id: string, pose: SpritePose = "idle"): string =>
  `<img class="mark-img sprite-img" src="${spriteSrc(id, pose)}" alt="" decoding="async">`;
const PRELOADED_TEAMS = new Set<string>();
function preloadTeamSprites(id: string): void {
  if (typeof Image === "undefined" || PRELOADED_TEAMS.has(id)) return;
  PRELOADED_TEAMS.add(id);
  for (const pose of SPRITE_POSES) {
    const img = new Image();
    img.src = spriteSrc(id, pose);
  }
}

/* 隊伍動物：名稱、圖示、顏色三者綁定；改動物＝改色，但唔會覆蓋自己改過嘅隊名 */
const ANIMALS: Animal[] = [
  { id:"frog", name:"青蛙隊", color:"#34C759" },
  { id:"fox", name:"狐狸隊", color:"#FF6200" },
  { id:"penguin", name:"企鵝隊", color:"#2563EB" },
  { id:"octopus", name:"章魚隊", color:"#EF4444" },
  { id:"chick", name:"小雞隊", color:"#F5C400" },
  { id:"bunny", name:"兔兔隊", color:"#EC4899" },
  { id:"dolphin", name:"海豚隊", color:"#14B8A6" },
  { id:"bear", name:"棕熊隊", color:"#8B5E3C" }
];
const animalById = (id: string): Animal => ANIMALS.find(a=>a.id===id) || ANIMALS[0]!;
const animalLabel = (a: Animal): string => T(a.name);              // 顯示時才翻譯，切語言即刻跟
const animalAt = (i: number): Animal => animalById(cfg.animals?.[i] ?? ANIMALS[i % ANIMALS.length]!.id);
const teamName = (i: number): string => (cfg.custom && cfg.custom[i] && cfg.names[i])
  ? cfg.names[i] : animalLabel(animalAt(i));

const cfg: AppConfig = {
  teams:4,
  names:ANIMALS.slice(0,8).map(a=>a.name),
  animals:ANIMALS.map(a=>a.id),
  custom:[],
  sec:90,
  allowSkip:true,      // 可否跳過
  skipPenalty:false,   // 跳過扣 1 分
  foulPenalty:true,    // 犯規扣 1 分（預設開，符合賽例）
  roundsPer:2,         // 每隊出場回合數
  skipCap:3,           // 每回合最多跳幾條
  ...store.get<Partial<AppConfig> & { skipCap?: number | string }>(
    K_CFG,
    K_CFG_OLD.reduce((acc,k)=>acc ?? store.get(k, null), null) ?? {}
  )
};
cfg.allowSkip = cfg.allowSkip !== false;
cfg.skipPenalty = !!cfg.skipPenalty;
cfg.foulPenalty = !!cfg.foulPenalty;
cfg.roundsPer = Math.max(1, Math.min(5, Math.round(+cfg.roundsPer || 2)));
const savedSkipCap = cfg.skipCap as number | string;
cfg.skipCap = (savedSkipCap === 0 || savedSkipCap === "0") ? 0
  : Math.max(1, Math.min(10, Math.round(+savedSkipCap || 3)));   // 0 = 無限

cfg.teams = Math.max(2, Math.min(8, Math.round(+cfg.teams || 2)));
if(!Array.isArray(cfg.names)) cfg.names = ANIMALS.slice(0,8).map(a=>a.name);
if(!Array.isArray(cfg.animals)) cfg.animals = [];
if(!Array.isArray(cfg.custom)) cfg.custom = [];
ANIMALS.forEach((a,i)=>{ if(!cfg.animals[i]) cfg.animals[i] = a.id; });

/* 動物不可重複：只計現役隊伍；未上場嘅槽位自動補位 */
function ensureUniqueAnimals(): void {
  const used = new Set();
  for(let i=0;i<cfg.teams;i++){
    let id = cfg.animals[i];
    if(!id || used.has(id)) id = ANIMALS.find(a=>!used.has(a.id))!.id;
    cfg.animals[i] = id; used.add(id);
  }
  for(let i=cfg.teams;i<ANIMALS.length;i++){
    if(!cfg.animals[i] || used.has(cfg.animals[i])) cfg.animals[i] = ANIMALS.find(a=>!used.has(a.id))!.id;
    used.add(cfg.animals[i]);
  }
}
ensureUniqueAnimals();

let G: Game | null = null;
function currentGame(): Game {
  if (!G) throw new Error("Game state is not active");
  return G;
}
const REMOTE = { ok:false };

/* $ / $$ 由 ./src/dom.ts 提供（簽名與原本完全一致） */

/* esc 由 ./src/format.ts 提供（已與原版逐項比對） */

/* 題目一律以 {t:"..."} 存；舊格式（字串 / {t,ban}）都食得住 */
/* 題庫 slug：/b/<slug> 或 ?b=<slug>，默認 default */
/* 帳號：登入後每個人都係自己一份題庫；/b/<slug> 只係「玩某人嘅題庫」嘅公開連結 */
const TOKEN = (): string => getToken();   // 由 ./src/storage.ts 提供
const URL_BANK = (()=>{
  const m = /^\/b\/([a-z0-9][a-z0-9-]{1,31})\/?$/i.exec(location.pathname);
  const q = new URLSearchParams(location.search).get("b");
  const v = (m ? m[1] : q || "").toLowerCase();
  return /^[a-z0-9][a-z0-9-]{1,31}$/.test(v) ? v : "";
})();
let BANK = URL_BANK || "default";
let ME: AccountResponse | null = null;          // {username, bank:{slug,name}}

function parseText(raw: unknown): string[]{
  const seen = new Set();
  const text = typeof raw === "string" ? raw : "";
  return text.split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !l.startsWith("#"))
    .filter(l => {
      const k = l.replace(/\s+/g,"").toLowerCase();
      if(seen.has(k)) return false;
      seen.add(k); return true;
    })
    .map(l => l.slice(0,60));
}
function saveCfg(): void { store.set(K_CFG, cfg); }

function showView(id: string): void {
  $$(".view").forEach(v=>v.classList.toggle("active", v.id===id));
  document.body.dataset.view = id.replace(/^v-/, "");
  window.scrollTo(0,0);
}
let toastT: number | null = null;
function toast(msg: string, ms=1800): void {
  const el=$("#toast");
  el.textContent=msg;
  el.classList.toggle("multi", String(msg).includes("\n"));
  el.classList.add("on");
  clearTimeout(toastT ?? undefined); toastT=setTimeout(()=>el.classList.remove("on"), ms);
}
/* 吐司唔攔截觸控：以前 pointer-events:auto 會蓋住正中嘅「跳過」鍵 */
/* ================= 品牌（可由 /edit 自訂） ================= */
const BRAND_DEF = { title: "百獸台", sub: "" };                  // 預設品牌（按語言翻譯，預設唔顯示副標）
let BRAND_RAW = { t: "", s: "" };                                // 伺服器／自訂品牌，空＝用預設

/* 開頁即用上次的品牌（冇快取就暫時收埋標題，避免先閃「百獸台」再變） */
(function(){
  let c = null;
  c = getBrand();
  if(c?.t){ applyBrand(c.t, c.s, false); }
  else{ document.documentElement.classList.add("brand-pending"); }
  setTimeout(()=>document.documentElement.classList.remove("brand-pending"), 1400);
  applyBrand("", "", false);                       // 先用預設品牌寫好分頁標題，唔好等題庫
})();

function brandText(value: unknown, fallback: string): string {
  return (typeof value === "string" ? value : fallback).trim();
}

function applyBrand(title: unknown, sub: unknown, save: boolean): void {
  const h = $(".landing-title");
  const p = $(".landing-sub");
  if(!h || !p) return;
  const rawT = brandText(title, BRAND_RAW.t);
  const rawS = brandText(sub, BRAND_RAW.s);
  BRAND_RAW = { t: rawT, s: rawS };
  const t = rawT || T(BRAND_DEF.title);
  const s = rawS || (BRAND_DEF.sub ? T(BRAND_DEF.sub) : "");
  h.textContent = t;
  p.textContent = s;
  /* 拉丁字比中文窄：英文用較寬的長度門檻，避免「Beast TV」被降兩級字階 */
  const n = t.length;
  let lengthClass = "";
  if ((isEn() && n > 10) || (!isEn() && n > 5)) lengthClass = "mid";
  if ((isEn() && n > 16) || (!isEn() && n > 8)) lengthClass = "long";
  h.dataset.len = lengthClass;
  document.documentElement.dataset.customBrand = (rawT && rawT !== BRAND_DEF.title) ? "1" : "";
  document.title = s ? `${t} · ${s}` : t;
  document.documentElement.classList.remove("brand-pending");
  if(save){ setBrand(BRAND_RAW); }
}

/* ================= 後端 ================= */
function applyRules(raw: unknown): void {
  if(!raw || typeof raw !== "object") return;
  const o = raw as Record<string, unknown>;
  const secNum = Number(o.sec);
  if(Number.isFinite(secNum) && secNum > 0) cfg.sec = Math.max(5, Math.min(600, Math.round(secNum)));
  const rpNum = Number(o.roundsPer);
  if(Number.isFinite(rpNum) && rpNum > 0) cfg.roundsPer = Math.max(1, Math.min(5, Math.round(rpNum)));
  if(o.allowSkip !== undefined) cfg.allowSkip = o.allowSkip !== false;
  if(o.skipCap !== undefined){
    const rawCap = o.skipCap;
    const capNum = Number(rawCap);
    cfg.skipCap = (rawCap === 0 || rawCap === "0")
      ? 0
      : Math.max(1, Math.min(10, Math.round(capNum || 3)));
  }
  if(o.skipPenalty !== undefined) cfg.skipPenalty = cfg.allowSkip ? Boolean(o.skipPenalty) : false;
  else if(!cfg.allowSkip) cfg.skipPenalty = false;
  if(o.foulPenalty !== undefined) cfg.foulPenalty = Boolean(o.foulPenalty);
  saveCfg();
  syncRules();
  renderSetup();
}

function renderRulesSummary(): void {
  const totalTurns = cfg.teams * cfg.roundsPer;
  const estMin = Math.max(1, Math.round((totalTurns * cfg.sec) / 60));
  const txt = $("#rulesSummaryText");
  if(txt){
    const parts = isEn()
      ? [`${totalTurns} turns (~${estMin} min)`, `${cfg.sec}s`,
         cfg.allowSkip ? (cfg.skipCap === 0 ? "∞ skips" : `${cfg.skipCap} skips`) : "no skip",
         ...(cfg.allowSkip && cfg.skipPenalty ? ["skip −1"] : []),
         ...(cfg.foulPenalty ? ["foul −1"] : [])]
      : [`共 ${totalTurns} 回合（約 ${estMin} 分鐘）`, `${cfg.sec} 秒`,
         cfg.allowSkip ? (cfg.skipCap === 0 ? "無限跳過" : `可跳 ${cfg.skipCap} 次`) : "不可跳過",
         ...(cfg.allowSkip && cfg.skipPenalty ? ["跳過 −1"] : []),
         ...(cfg.foulPenalty ? ["犯規 −1"] : [])];
    txt.textContent = parts.join(" · ");
  }
  const est = $("#rulesEstTime");
  if(est) est.textContent = isEn() ? `~${estMin} min` : `約 ${estMin} 分鐘`;
}

async function pullText(): Promise<void> {
  try{
    const d = await fetchBankText(BANK);
    ADMIN_RAW_TEXT = typeof d.text === "string" ? d.text : "";
    lines = parseText(d.text);
    applyBrand(d.title, d.subtitle, true);
    if(d.rules) applyRules(d.rules);
    syncAdminFieldsFromState(false);
    REMOTE.ok = true;
    renderHome();
  }catch{
    // 連線／讀取題庫失敗：靜默降級用預設品牌，主頁照樣重畫，唔再拋出例外
    REMOTE.ok = false;
    document.documentElement.classList.remove("brand-pending");   // 離線都用預設，唔好一路收埋
    renderHome();
  }
}

/* ================= VFX ================= */
function forceReflow(el: HTMLElement): void {
  el.getBoundingClientRect();
}

let MASCOT_POSE_T = 0;
let MASCOT_TEAM = "";
function setMascotPose(teamId: string, pose: SpritePose, holdMs = 0): void {
  const mascot = $("#stageMascot");
  if (!mascot) return;
  clearTimeout(MASCOT_POSE_T);
  MASCOT_POSE_T = 0;
  MASCOT_TEAM = teamId;
  mascot.dataset.pose = pose;
  const img = mascot.querySelector<HTMLImageElement>("img");
  const nextSrc = spriteSrc(teamId, pose);
  if (img) {
    if (img.getAttribute("src") !== nextSrc) img.setAttribute("src", nextSrc);
  } else {
    mascot.innerHTML = spriteImg(teamId, pose);
  }
  if (holdMs > 0) {
    MASCOT_POSE_T = setTimeout(() => {
      MASCOT_POSE_T = 0;
      if (MASCOT_TEAM === teamId) setMascotPose(teamId, "idle", 0);
    }, holdMs);
  }
}

function fxOk(): void {
  const q = $(".question");
  q.classList.remove("fx-ok","fx-skip","fx-bad","fx-down","fx-left","fx-right"); forceReflow(q);
  q.classList.add("fx-right");                 // 放大淡出（CSS: wordOutZoom）
  if (G) setMascotPose(curTeam().id, "correct", 650);
}

/* +1 / −1 分數浮字 */
function fxScore(delta: number): void {
  const q = $(".question"); if(!q) return;
  const el = document.createElement("span");
  el.className = "fx-score " + (delta < 0 ? "minus" : "plus");
  el.textContent = (delta < 0 ? "−" : "+") + Math.abs(delta);
  q.appendChild(el);
  setTimeout(()=>el.remove(), 900);
}
function fxFoul(bad: boolean): void {
  const q = $(".question");
  q.classList.remove("fx-ok","fx-skip","fx-bad","fx-down","fx-left","fx-right"); forceReflow(q);
  q.classList.add("fx-left");                  // 震動（CSS: fxShake）
  if(bad) q.classList.add("fx-bad");
  if (G) setMascotPose(curTeam().id, "foul", 720);
}
function fxSkipDown(): void {
  const q = $(".question");
  q.classList.remove("fx-ok","fx-skip","fx-bad","fx-down","fx-left","fx-right"); forceReflow(q);
  q.classList.add("fx-down");
  if (G) setMascotPose(curTeam().id, "skip", 540);
}

/* ================= 主頁 / 設定流程 ================= */
const SETUP: { i: number; busy: boolean } = { i:0, busy:false };
const LAST_STEP = 0;

function renderHome(){
  // 入口頁：一行現況
  renderSetup();
  paintEnter();
}

/* 空白題庫（例如啱啱開嘅新題庫）：主鍵改帶去設定，唔好撳落去得一句錯誤 */
function paintEnter(){
  const b = $("#btnEnter"); if(!b) return;
  const empty = REMOTE.ok && lines.length === 0 && !!ME;   // 只有自己帳號嘅空白題庫才帶去設定
  b.textContent = empty ? T("先設定題目") : T("開始");
  b.dataset.mode = empty ? "setup-bank" : "";
  const set = $("#btnEditHome"); if(set) set.hidden = empty;   // 空白題庫時，主鍵已經帶去設定，唔好兩個鍵指同一件事
}
$("#btnEnter").addEventListener("click", (e)=>{
  if($("#btnEnter").dataset.mode === "setup-bank"){
    e.preventDefault(); e.stopPropagation();
    if($("#adminDrawer")) openAdminDrawer("bank");
    else location.href = "/edit?b=" + encodeURIComponent(BANK);
  }
}, true);

function renderSetup(){
  translateTree(document.body);
  const qc = $("#qCount");
  if(qc){
    const unit = isEn() ? "questions" : "題";
    qc.innerHTML = lines.length ? `${lines.length}<span class="unit">${unit}</span>` : "";
  }
  const qh = $("#qHint");
  if(qh) qh.textContent = lines.length ? T("一行一題，任何人皆可修改") : T("題目尚未連線，正在重試…");
  $("#teamInput").value = String(cfg.teams);
  $("#teamMinus").disabled = cfg.teams <= 2;
  $("#teamPlus").disabled  = cfg.teams >= 8;
  const rp = $("#rpInput");
  if(rp){
    rp.value = String(cfg.roundsPer);
    $("#rpMinus").disabled = cfg.roundsPer <= 1;
    $("#rpPlus").disabled  = cfg.roundsPer >= 5;
  }
  const sum = $("#roundSum");
  if(sum) sum.textContent = isEn() ? `${cfg.teams} teams × ${cfg.roundsPer} rounds = ${cfg.teams * cfg.roundsPer} turns` : `${cfg.teams} 隊 × ${cfg.roundsPer} 回合 = 共 ${cfg.teams * cfg.roundsPer} 回合`;

  const nl = $("#nameList");
  if(nl) nl.dataset.count = String(cfg.teams);
  $("#nameList").innerHTML = Array.from({length:cfg.teams},(_,i)=>{
    const a = animalAt(i);
    return `<div class="name-row" data-team="${a.id}" style="--tc:${a.color}">
      <button class="animal-btn" data-animal="${i}" aria-label="${esc(T("更改隊色"))} ${i+1}" title="${esc(T("更改隊色"))}">
        <span class="animal-mark">${ICONS[a.id]}</span>
        <svg class="animal-edit" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16v4z"/></svg>
      </button>
      <input data-name="${i}" value="${esc(teamName(i))}" maxlength="12" autocomplete="off">
    </div>`;
  }).join("");
  $$("#nameList input").forEach(inp=>inp.onchange=()=>{
    const i = +inp.dataset.name;
    const v = inp.value.trim();
    const zhName = animalAt(i).name;
    cfg.names[i] = v || zhName;
    cfg.custom[i] = !!v && v !== zhName && v !== T(zhName);   // 手動改過就鎖住，換動物時唔覆蓋
    inp.value = isEn() && !cfg.custom[i] ? T(zhName) : cfg.names[i];
    saveCfg(); syncNext();
  });
  $$("#nameList .animal-btn").forEach(btn=>btn.onclick=()=>openAnimals(+btn.dataset.animal));

  $("#secInput").value = String(cfg.sec);
  $$("#secChips button").forEach(b=>b.setAttribute("aria-pressed", String(+b.dataset.sec === +cfg.sec)));
  syncNext();
  renderRulesSummary();
}

function renderVsBoard(){
  const n = cfg.teams;
  let mark = 48;
  let label = 21;
  if(n <= 6){ mark = 58; label = 26; }
  if(n <= 5){ mark = 68; label = 30; }
  if(n <= 3){ mark = 96; label = 44; }
  const board = $("#vsBoard");
  if(!board) return;
  board.style.setProperty("--mark", mark + "px");
  board.style.setProperty("--label", label + "px");
  board.innerHTML = Array.from({length:n},(_,i)=>{
    const a = animalAt(i);
    return `<div class="vs-team" style="--tc:${a.color}">
      <span class="vs-mark">${ICONS[a.id]}</span>
      <span class="vs-label">${esc(teamName(i))}</span>
    </div>`;
  }).join("");
  board.dataset.count = String(n);
}

let animalTarget = 0;
function renderAnimalGrid(){
  const cur = animalAt(animalTarget).id;
  $("#animalGrid").innerHTML = ANIMALS.map(a=>{
    const owner = animalOwner(a.id, animalTarget);
    const taken = owner >= 0;
    return `<button class="animal-opt${a.id===cur?" on":""}${taken?" taken":""}" data-id="${a.id}"
      style="--tc:${a.color}" aria-pressed="${a.id===cur}" ${taken?"aria-disabled=\"true\" tabindex=\"-1\"":""}>
      <span class="opt-mark">${ICONS[a.id]}</span>
      <span class="opt-name">${esc(animalLabel(a))}</span>
    </button>`;
  }).join("");
  $$("#animalGrid .animal-opt").forEach(b=>{
    if(b.getAttribute("aria-disabled") === "true") return;
    b.onclick = ()=>selectAnimal(b.dataset.id);
  });
}
let TRAP: HTMLElement | null = null;            // F-05/F-08：當前焦點陷阱所屬 panel
function setTrap(el: HTMLElement): void { TRAP = el; }
function clearTrap(): void { TRAP = null; }
function trapFocusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter(el=>!("disabled" in el && (el as HTMLButtonElement).disabled) && el.offsetParent !== null);
}
document.addEventListener("keydown", e=>{        // F-05/F-08：覆蓋層內 Tab 限制
  if(!TRAP || e.key !== "Tab") return;
  const f = trapFocusables(TRAP);
  if(!f.length) return;
  const first = f[0], last = f.slice(-1)[0]; // NOSONAR：Array.prototype.at() 需 ES2022，本專案 target 為 ES2020
  if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
  else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
}, true);
function inertBackground(on: boolean): void {
  ["v-home","v-play","v-setup"].forEach(id=>{
    const el = document.getElementById(id);
    if(el) el.toggleAttribute("inert", on);
  });
}
function openAnimals(i: number): void {
  animalTarget = i;
  renderAnimalGrid();
  const sheet = $("#animalSheet");
  sheet.classList.add("on");
  inertBackground(true);                         // F-08：鎖住背後 v-play／v-setup
  setTrap(sheet);                                // F-05：焦點陷阱
  const first = $("#animalGrid .animal-opt:not([aria-disabled='true'])");
  if(first) setTimeout(()=>first.focus({preventScroll:true}), 40);   // F-05：初始焦點
}
function closeAnimals(): void { const sheet = $("#animalSheet"); sheet.classList.remove("on"); inertBackground(false); clearTrap(); }

/* ================= 單頁全屏管理抽屜（題庫 / 遊戲規則 / 品牌與帳號） ================= */
type AdminTab = "bank" | "rules" | "brand";
let ADMIN_TAB: AdminTab = "bank";
let ADMIN_RAW_TEXT = "";
let ADMIN_DIRTY = false;
let ADMIN_SAVE_T = 0;
let ADMIN_SAVING = false;
let ADMIN_QUEUED = false;
let AUTH_MODE: "login" | "signup" = "login";
let NEED_INVITE = false;
let CONFIG_LOADED = false;

function setAdminState(msg: string, kind: "" | "saving" | "ok" | "err" = ""): void {
  const el = $("#adminState");
  if(!el) return;
  el.textContent = msg;
  el.classList.toggle("on", Boolean(msg));
  el.classList.toggle("busy", kind === "saving");
  el.classList.toggle("ok", kind === "ok");
  el.classList.toggle("bad", kind === "err");
}

function syncAdminMeta(): void {
  const el = $("#adminMeta");
  if(!el) return;
  const raw = $("#adminText") ? $("#adminText").value : ADMIN_RAW_TEXT;
  const n = parseText(raw).length;
  el.textContent = n ? (isEn() ? `${n} questions` : `${n} 題`) : T("未有題目");
}

function syncAdminFieldsFromState(force = false): void {
  if(!force && ADMIN_DIRTY) return;
  const ta = $("#adminText");
  if(ta) ta.value = ADMIN_RAW_TEXT;
  const bt = $("#adminBrandTitle");
  if(bt) bt.value = BRAND_RAW.t;
  const bs = $("#adminBrandSub");
  if(bs) bs.value = BRAND_RAW.s;
  syncAdminMeta();
}

function renderAdminShare(): void {
  const row = $("#adminShareRow");
  const inp = $("#adminShareUrl");
  if(!row || !inp) return;
  const show = Boolean(ME && BANK && BANK !== "default");
  row.hidden = !show;
  if(show){
    const origin = typeof location !== "undefined" && location.origin ? location.origin : "";
    inp.value = `${origin}/b/${BANK}`;
  }
}

function syncAuthMode(): void {
  const signup = AUTH_MODE === "signup";
  const title = $("#authTitle");
  const sub = $("#authSub");
  const go = $("#authGo");
  const swap = $("#authSwap");
  const pass = $("#authPass");
  const code = $("#authCode");
  if(title) title.textContent = T(signup ? "註冊" : "登入");
  if(sub) sub.textContent = T(signup ? "建立新帳號，立即擁有專屬題庫。" : "登入你的帳號。題庫只屬於你，與他人分開。");
  if(go) go.textContent = T(signup ? "註冊" : "登入");
  if(swap) swap.textContent = T(signup ? "已有帳號？返回登入" : "未有帳號？註冊一個");
  if(pass) pass.setAttribute("autocomplete", signup ? "new-password" : "current-password");
  if(code) code.hidden = !signup || !NEED_INVITE;
}

async function ensureAuthConfig(): Promise<void> {
  if(CONFIG_LOADED) return;
  CONFIG_LOADED = true;
  try{
    const cfgRes = await fetchConfig();
    NEED_INVITE = Boolean(cfgRes.invite);
    syncAuthMode();
  }catch{
    CONFIG_LOADED = false;
  }
}

function switchAdminTab(tab: AdminTab): void {
  ADMIN_TAB = tab;
  $$(".admin-tab").forEach(b=>{
    const cur = b.dataset.adminTab === tab;
    b.classList.toggle("cur", cur);
    b.setAttribute("aria-selected", String(cur));
  });
  const map: Record<AdminTab, string> = { bank: "#adminTabBank", rules: "#adminTabRules", brand: "#adminTabBrand" };
  (Object.keys(map) as AdminTab[]).forEach(k=>{
    const pane = $(map[k]);
    if(!pane) return;
    const on = k === tab;
    pane.hidden = !on;
    pane.classList.toggle("on", on);
  });
  if(tab === "rules"){ renderSetup(); syncRules(); }
  else if(tab === "brand"){ renderIdentity(); renderAdminShare(); }
  else { syncAdminMeta(); }
}

function syncAdminAuthUI(): void {
  const gate = $("#adminGate");
  const body = $("#adminBody");
  if(!gate || !body) return;
  if(ME){
    gate.hidden = true;
    body.hidden = false;
    syncAdminFieldsFromState(false);
    renderAdminShare();
    switchAdminTab(ADMIN_TAB);
  }else{
    gate.hidden = false;
    body.hidden = true;
    setAdminState("");
    syncAuthMode();
    void ensureAuthConfig();
  }
}

function currentRulesPayload(): BankRules {
  return {
    sec: cfg.sec,
    roundsPer: cfg.roundsPer,
    allowSkip: cfg.allowSkip,
    skipCap: cfg.skipCap,
    skipPenalty: cfg.skipPenalty,
    foulPenalty: cfg.foulPenalty,
  };
}

function scheduleAdminSave(): void {
  if(!ME || !TOKEN() || !$("#adminDrawer")) return;
  ADMIN_DIRTY = true;
  setAdminState(T("儲存中…"), "saving");
  clearTimeout(ADMIN_SAVE_T);
  ADMIN_SAVE_T = setTimeout(()=>{ void saveAdmin(); }, 800);
}

async function saveAdmin(): Promise<void> {
  if(!ME || !TOKEN()) return;
  if(ADMIN_SAVING){ ADMIN_QUEUED = true; return; }
  ADMIN_SAVING = true;
  ADMIN_QUEUED = false;
  setAdminState(T("儲存中…"), "saving");
  const text = $("#adminText") ? $("#adminText").value : ADMIN_RAW_TEXT;
  const title = ($("#adminBrandTitle") ? $("#adminBrandTitle").value : BRAND_RAW.t).trim();
  const subtitle = ($("#adminBrandSub") ? $("#adminBrandSub").value : BRAND_RAW.s).trim();
  ADMIN_RAW_TEXT = text;
  lines = parseText(text);
  applyBrand(title, subtitle, true);
  renderHome();
  try{
    await saveBankText(BANK, TOKEN(), { text, title, subtitle, rules: currentRulesPayload() });
    ADMIN_DIRTY = false;
    setAdminState(T("已儲存"), "ok");
  }catch(err){
    if(err instanceof ApiError && err.status === 401){
      clearToken();
      ME = null;
      ADMIN_DIRTY = false;
      renderIdentity();
      syncAdminAuthUI();
      const errEl = $("#authErr");
      if(errEl) errEl.textContent = T("登入已失效，請重新登入");
    }else{
      setAdminState(T("儲存失敗，稍後重試"), "err");
    }
  }finally{
    ADMIN_SAVING = false;
    if(ADMIN_QUEUED){
      ADMIN_QUEUED = false;
      void saveAdmin();
    }
  }
}

function openAdminDrawer(tab: AdminTab = "bank"): void {
  const drawer = $("#adminDrawer");
  if(!drawer) return;
  ADMIN_TAB = tab;
  const errEl = $("#authErr");
  if(errEl) errEl.textContent = "";
  translateTree(drawer);
  syncAdminAuthUI();
  drawer.classList.add("on");
  inertBackground(true);
  setTrap(drawer);
  const target = ME ? $("#adminClose") : $("#authUser");
  if(target) setTimeout(()=>target.focus({preventScroll:true}), 40);
}

function closeAdminDrawer(): void {
  const drawer = $("#adminDrawer");
  if(!drawer || !drawer.classList.contains("on")) return;
  if(ADMIN_DIRTY && ME){
    clearTimeout(ADMIN_SAVE_T);
    void saveAdmin();
  }
  drawer.classList.remove("on");
  inertBackground(false);
  clearTrap();
}
function animalOwner(id: string, except: number): number {
  for(let i=0;i<cfg.teams;i++) if(i !== except && cfg.animals[i] === id) return i;
  return -1;
}
function selectAnimal(id: string): void {
  const i = animalTarget;
  if(animalOwner(id, i) >= 0) return;            // 已被其他隊用，唔准重複
  const next = animalById(id);
  if(!cfg.custom[i]) cfg.names[i] = next.name;   // 只有未手動改過先跟住改名
  cfg.animals[i] = id;
  ensureUniqueAnimals();
  saveCfg(); renderSetup(); closeAnimals();
}

function syncNext(){
  const ok = lines.length > 0;
  const next = $("#btnNext");
  next.disabled = false;                       // 題目未載入時唔可以靜靜封死（派對現場會卡住、又冇提示）
  if(ok){
    next.textContent = SETUP.i < LAST_STEP ? T("繼續") : T("開始遊戲");
  } else {
    next.textContent = T("重試載入");
  }
}

function goStep(i: number, dir: number): void {
  SETUP.i = Math.max(0, Math.min(LAST_STEP, i));
  $$(".sstep").forEach(el=>{
    const k = +el.dataset.step;
    const on = k === SETUP.i;
    el.classList.toggle("on", on);
    el.classList.toggle("back", k < SETUP.i || (dir < 0 && k > SETUP.i));
    el.toggleAttribute("inert", !on);          // F-03：非作用中步鎖住，唔入 Tab 順序
  });
  const sp = $("#stepProgress");               // F-25：進度告知（aria-live）
  if(sp) sp.textContent = isEn() ? `Step ${SETUP.i+1} of ${LAST_STEP+1}` : `第 ${SETUP.i+1} 步，共 ${LAST_STEP+1} 步`;
  $$("#stepDots i").forEach((d,n)=>{
    d.classList.toggle("on", n <= SETUP.i);
    d.classList.toggle("cur", n === SETUP.i);
  });
  $$("#stepPills .step-pill").forEach((p,n)=>{
    const cur = n === SETUP.i;
    p.classList.toggle("cur", cur);
    p.setAttribute("aria-selected", String(cur));
  });
  $("#btnNext").textContent = SETUP.i < LAST_STEP ? T("繼續") : T("開始遊戲");
  syncNext();

}

function startSetup(){
  renderSetup();
  if(SETUP.busy) return;
  SETUP.busy = true;
  document.body.classList.add("is-entering");   // 入口放大淡出
  setTimeout(()=>{
    document.body.classList.remove("is-entering");
    goStep(0, 1);
    showView("v-setup");
    SETUP.busy = false;
  }, 300);
}

const LAUNCH_TIMERS: number[] = [];
function clearLaunch(){
  LAUNCH_TIMERS.forEach(clearTimeout);
  LAUNCH_TIMERS.length = 0;
}
function skipLaunch(){
  clearLaunch();
  const veil = $("#launch");
  veil.classList.add("done");
  veil.classList.remove("closed","show","hide");
  requestAnimationFrame(()=>veil.classList.remove("done"));
  document.body.classList.remove("is-launch");
  if(!G) startGame();
  SETUP.busy = false;
}

function launchGame(){
  if(!lines.length){ toast(T("題目尚未載入")); return; }
  if(SETUP.busy) return;
  SETUP.busy = true;
  clearLaunch();
  const veil = $("#launch");
  renderVsBoard();

  document.body.classList.add("is-launch");                       // 1. 內容收走
  LAUNCH_TIMERS.push(
    setTimeout(()=>veil.classList.add("closed"), 160),   // 2. 上下兩幕夾合
    setTimeout(()=>veil.classList.add("show"), 620),     // 3. 幕上出 VS
    setTimeout(()=>veil.classList.add("hide"), 1900),    // 4. VS 淡出
    setTimeout(()=>{                                     // 5. 幕後換場景
      document.body.classList.remove("is-launch");
      startGame();
    }, 1980),
    setTimeout(()=>veil.classList.remove("closed"), 2120), // 6. 上下分開
    setTimeout(()=>{                                     // 7. 復位
      veil.classList.add("done");
      veil.classList.remove("show","hide");
      requestAnimationFrame(()=>veil.classList.remove("done"));
      SETUP.busy = false;
    }, 2660),
  );
}

/* ================= 題庫管理（離線用） ================= */
/* ================= 遊戲流程 ================= */
/* 螢幕常亮由 ./src/audio-ui.ts 提供（wakeOn / wakeOff / installWakeVisibility） */
installWakeVisibility(() => G ?? null);

function startGame(){
  void wakeOn();
  stopBgm();
  if(G){ clearInterval(G.timerId ?? undefined); G.timerToken++; }   // 清除上一局殘留的計時器
  const names = Array.from({length:cfg.teams},(_,i)=> teamName(i));
  if(!lines.length){ toast(T("題目尚未載入")); return; }
  const profiles = names.map((name, i)=>{
    const animal = animalAt(i);
    return { name, id: animal.id, color: animal.color };
  });
  G = createGame({
    sec: Math.max(5, Number(cfg.sec)||90),
    allowSkip: cfg.allowSkip,
    skipPenalty: cfg.skipPenalty,
    foulPenalty: cfg.foulPenalty,
    roundsPer: cfg.roundsPer,
    skipCap: cfg.skipCap,
  }, profiles, lines, warnLegacyState);
  const hud = $("#hud");
  if(hud){
    hud.classList.toggle("no-skip", !cfg.allowSkip);
    hud.classList.toggle("bad-pass", cfg.allowSkip && cfg.skipPenalty);
    hud.classList.toggle("bad-foul", cfg.foulPenalty);
  }
  showView("v-play");
  syncSkipBtn();
  enterReady();
}

const SKIP_CAP = 3;                                  // 每回合最多跳 3 條
const curTeam = (): Team => currentTeam(G!);

/* 舊程式若仍直接寫 G.phase / G.paused，這裡會攔下來並提示改用狀態機。
   保留這層是因為完全禁止寫入會令遺漏的呼叫點靜默失效；
   警告可在 console 看到，方便逐步清理。 */
const LEGACY_WARNED: Record<string, boolean> = Object.create(null);
function warnLegacyState(field: string, value: unknown): void {
  const k = field + ":" + value;
  if(LEGACY_WARNED[k]) return;
  LEGACY_WARNED[k] = true;
  try{ console.warn(`[state] 忽略對 G.${field} 的直接寫入（${value}）；請改用 G.sm.*`); }catch(_){}
}

function skipAriaLabel(en: boolean, inf: boolean, left: number): string {
  if(inf) return T("跳過，不限次數");
  return en ? `Skip · ${left} left` : `跳過，剩 ${left} 次`;
}

function skipTitle(en: boolean, inf: boolean, left: number, sk: string): string {
  if(inf) return en ? `Skip (${sk}) · unlimited` : `跳過（${sk}）不限次數`;
  return en ? `Skip (${sk}) · ${left} left` : `跳過（${sk}）剩 ${left} 次`;
}

/* 跳過掣顯示剩餘次數；用完即變灰 */
function syncSkipBtn(){
  const b = $('[data-judge="skip"]');
  if(!b) return;
  const cap = G?.skipCap ?? SKIP_CAP;
  const left = G ? Math.max(0, G.skipLeft) : cap;
  const inf = cap === 0;
  const en = isEn();
  let skipText = `跳過 ${left}/${cap}`;
  if(inf) skipText = T("跳過 ∞");
  else if(en) skipText = `Skip ${left}/${cap}`;
  setButtonLabel(b, skipText);
  b.disabled = !G || !G.allowSkip || (!inf && left <= 0);
  /* F-16：鍵位要跟自訂設定走，唔可以寫死 ↓（否則 applyKeys 嘅動態提示會被蓋返舊鍵） */
  const sk = KKEYS?.skip ? keyLabel(KKEYS.skip) : "↓";
  b.setAttribute("aria-label", skipAriaLabel(en, inf, left));
  b.setAttribute("title", skipTitle(en, inf, left, sk));
}

/* 準備／倒數時浮動退出鍵；跑緊時收起（頂欄已有同一粒） */
const gateOn = () => $("#gate").classList.contains("on");

function syncQuitFloat(){
  const b = $("#btnQuitFloat"); if(!b) return;
  const on = !!G && G.phase === "ready"
             && !gateOn() && !$("#exitSheet").classList.contains("on");
  b.hidden = !on;
  if(on){
    b.dataset.mode = "exit";
    b.setAttribute("aria-label", T("退出遊戲"));
    b.setAttribute("title", T("退出遊戲"));
  }
}

/* 每隊出場前先停頓：不計時、不出題，待隊伍準備完成 */
function syncExitLabel(){
  const b = $("#btnExit"); if(!b) return;
  const back = isPristine();
  b.dataset.mode = back ? "back" : "exit";
  b.setAttribute("aria-label", back ? T("上一步") : T("退出遊戲"));
  b.setAttribute("title", back ? T("上一步（Esc）") : T("退出遊戲"));
}

function enterReady(){
  const G = currentGame();
  clearInterval(G.timerId ?? undefined);
  G.timerToken++;
  /* enterReady 是「回到準備」的統一入口：
     從 SCORE 卡按繼續是 INTERSTITIAL → READY；
     首回合開局時已經是 READY，自轉視為成功。 */
  if(!G.sm.go(State.READY)) G.sm.force(State.READY);
  G.cur = null;
  G.remaining = G.sec;
  setPauseIcon(false);
  $("#rdRound").textContent = isEn() ? `Round ${G.turn+1} of ${G.rounds}` : `第 ${G.turn+1} 回合，共 ${G.rounds} 回合`;
  const cur = curTeam();
  preloadTeamSprites(cur.id);
  $("#rdMark").innerHTML = spriteImg(cur.id, "idle");
  $("#rdTeam").textContent = cur.name;
  $("#rdTeam").style.setProperty("--tc", cur.color);
  $("#readyOverlay").style.setProperty("--tc", cur.color);
  $("#rdScores").style.setProperty("--cols", String(Math.min(4, G.teams.length)));
  $("#rdScores").classList.toggle("many", G.teams.length > 4);
  $("#rdScores").innerHTML = G.teams.map((t,i)=>
    `<div class="score-tile${i===G.order[G.turn]?" cur":""}" style="--tc:${t.color}">
       <em class="pill-mark">${ICONS[t.id] || ""}</em>
       <span class="score-name">${esc(t.name)}</span>
       <b>${t.score}</b></div>`).join("");
  $("#btnReady").style.display = "";
  $("#readyOverlay").style.display = "flex";
  document.body.classList.add("is-ready");
  renderPlay();
  syncExitLabel();
  syncQuitFloat();
}

function hideReady(){
  $("#readyOverlay").style.display = "none";
  document.body.classList.remove("is-ready");
}

/* 音效由 ./src/sfx.ts 提供。
   visibilitychange 的 BGM resume 邏輯也已搬進模組，此處不再碰私有狀態。 */
function preloadSfx(keys: readonly string[]): void {
  loadSfx(keys).catch((error: unknown) => {
    console.warn("Unable to preload audio", error);
  });
}

preloadSfx(SFX_CORE);                                 // 判定四聲即刻備好（唔需要手勢都 decode 得）
document.addEventListener("pointerdown", ()=>preloadSfx(SFX_REST), {once:true});
document.addEventListener("keydown", ()=>preloadSfx(SFX_REST), {once:true});

/* 按「準備好」→ 獨立倒數過場（3、2、1、開始）→ 出題兼起錶 */
const REDUCE = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let CD_TIMER = 0;                       // 倒數 interval：退出／上一步要清走
const CD_CIRC = 339.3;                 // 2πr，r = 54

function startRound(){
  if(G?.phase !== "ready") return;
  clearInterval(CD_TIMER);
  if(!G.sm.goCountdown()) return;      // 只有 READY 才可進倒數
  $("#btnReady").style.display = "none";
  syncQuitFloat();
  const t = curTeam();
  preloadTeamSprites(t.id);
  const box = $("#countdown"), num = $("#cdNum"), prog = $("#cdProg"), team = $("#cdTeam");
  box.style.setProperty("--tc", t.color);
  team.dataset.team = t.id;
  team.innerHTML = `<span class="cd-mark">${ICONS[t.id] || ""}</span><span>${esc(t.name)}</span>`;
  box.classList.add("on");
  const BEAT = REDUCE ? 700 : 1000;
  const paint = (v: number | string): void => {
    num.textContent = String(v);
    num.classList.toggle("word", typeof v === "string");   // 文字（開始）用細字級，避免撐出圓圈
    num.classList.remove("beat"); forceReflow(num); num.classList.add("beat");
    prog.style.transition = "none";
    prog.style.strokeDashoffset = "0";
    prog.getBoundingClientRect();          // 強制 reflow，令下面嘅 transition 真正生效
    prog.style.transition = `stroke-dashoffset ${BEAT}ms linear`;
    prog.style.strokeDashoffset = String(CD_CIRC);
  };
  let n = 3;
  paint(n);
  sfx("countdown", 0.9);        // 真實錄音：0／1／2 秒三響，3 秒 GO，同畫面每拍 1 秒對齊
  CD_TIMER = setInterval(()=>{
    n--;
    if(n > 0){ paint(n); }
    else if(n === 0){ paint(T("開始")); }
    else {
      clearInterval(CD_TIMER); CD_TIMER = 0;
      box.classList.remove("on");
      hideReady();
      beginRunning();
    }
  }, BEAT);
}

function beginRunning(){
  if(!G) return;                       // 倒數期間被退出
  if(!G.sm.begin()) return;            // 只有 COUNTDOWN 才可進 PLAYING
  syncQuitFloat();                     // 倒數完 → 收起浮動鍵，交返頂欄
  const t0 = curTeam();
  G.skipLeft = G.skipCap; syncSkipBtn();
  G.base = { ok: t0.ok, skip: t0.skip, foul: t0.foul||0, score: t0.score };   // 回合起點，用嚟算本回合成績
  G.cur = drawItem();
  G.remaining = G.sec;
  G.endsAt = Date.now() + G.sec * 1000;
  G.tickAt = 0;
  startTimer();
  renderPlay();
}

function drawItem(): Question {
  return drawQuestion(currentGame(), lines, ()=>toast(T("題目已用完，正在重新洗牌")));
}

function startTimer(){
  const game = currentGame();
  clearInterval(game.timerId ?? undefined);
  if(!game.sec){ renderTimer(); return; }
  const token = ++game.timerToken;
  const id = setInterval(()=>{
    if(token !== G?.timerToken){ clearInterval(id); return; }   // 舊局的計時器不得影響新局
    if(G.paused) return;
    G.remaining = Math.max(0, ((G.endsAt ?? Date.now()) - Date.now()) / 1000);  // 用時鐘差值，唔累積漂移
    renderTimer();
    const secLeft = Math.ceil(G.remaining);
    if(secLeft !== G.tickAt && secLeft <= 10 && secLeft > 0){
      G.tickAt = secLeft;
      const v = 0.42 + (10 - secLeft) * 0.0533;                   // 10 秒 0.42 → 1 秒 0.90
      sfx("tick", v * 0.85);                                      // 第 0 秒：滴答（tick-tock 的「tick」）
      sfx("heart", v, 1, 500);                                    // 半秒後：心跳（用 AudioContext 排程，唔用 setTimeout）
    }
    if(G.remaining <= 0){ clearInterval(id); endTurn(); }
  },100);
  game.timerId = id;
}

const RING_LEN = 2 * Math.PI * 16;   // r=16（與邊框之間留出空隙）
function renderTimer(){
  const G = currentGame();
  const el=$("#pClock"), ring=$("#btnPause"), prog=$("#ringProg");
  if(!ring) return;
  if(G.paused) el.innerHTML = icon("play");
  else el.textContent = String(Math.ceil(G.remaining));
  const pct = Math.max(0, Math.min(1, G.remaining / G.sec));
  prog.style.strokeDashoffset = (RING_LEN * (1 - pct)).toFixed(1);
  ring.classList.toggle("warn", G.remaining <= 10 && G.remaining > 3);
  ring.classList.toggle("dead", G.remaining <= 3);
  ring.classList.toggle("paused", !!G.paused);
}

// 題目字自動撐滿字卡：優先單行（避免詞語被切開），字體過小時才容許斷行
function fitWord(): void {
  const el=$("#pText"), card=el.parentElement;
  if(!card) return;
  const cs=getComputedStyle(card);
  const padW=(Number.parseFloat(cs.paddingLeft)||0)+(Number.parseFloat(cs.paddingRight)||0);
  const padH=(Number.parseFloat(cs.paddingTop)||0)+(Number.parseFloat(cs.paddingBottom)||0);
  // 用真正可用寬度（扣 padding），否則手機直向會算出過大、文字被切
  // ⚠️ 唔可以用 el.clientWidth：#pText 係 flex 子項（shrink-to-fit），clientWidth 等於內容寬，
  // 自己比自己永遠通過 → 字級只受高度限制，長題目會超出卡片被裁走（睇落似「冇題目」）。
  const boxW = (card.clientWidth - padW) - 4;
  const boxH=card.clientHeight-padH-40;
  if(boxW<=40 || boxH<=40){ el.style.fontSize=""; return; }   // 版面未就緒：清走舊字級，唔留殘影
  el.style.maxWidth = boxW+"px";
  const fit = (oneLine: boolean): number=>{
    el.style.whiteSpace = oneLine ? "nowrap" : "normal";
    el.style.wordBreak  = oneLine ? "keep-all" : "break-word";
    let lo=24, hi=Math.min(360, boxH);
    for(let i=0;i<9;i++){
      const mid=(lo+hi)/2;
      el.style.fontSize=mid+"px";
      const okW = el.scrollWidth<=boxW+1;
      if(okW && el.scrollHeight<=boxH+1) lo=mid; else hi=mid;
    }
    el.style.fontSize=Math.floor(lo)+"px";
    return lo;
  };
  const one = fit(true);
  if(one < 64) fit(false);          // 一行太細 → 寧願斷行做大
}
addEventListener("resize", ()=>{ if(G?.phase === "running") fitWord(); });

/* 卡片本身尺寸變咗（HUD 出現、轉向、Safari 工具列收合）而視窗冇 resize 事件時，
   字級會停留在上一個版面算出的值而超出卡片 → 題目被裁走。用 ResizeObserver 補一次。 */
let FITTING = false;
if("ResizeObserver" in window){
  const card = $("#pText").parentElement;
  if(!card) throw new Error("Question card is missing");
  let lw = card.clientWidth, lh = card.clientHeight;
  new ResizeObserver(()=>{
    if(FITTING || G?.phase !== "running") return;
    const w = card.clientWidth, h = card.clientHeight;
    if(Math.abs(w-lw) < 3 && Math.abs(h-lh) < 3) return;    // 只理真正變形，避免字級變化自己觸發自己
    lw = w; lh = h;
    FITTING = true;
    fitWord();
    FITTING = false;
  }).observe(card);
}

function renderPlay(){
  const G = currentGame();
  syncExitLabel();
  translateTree(document.body);
  paintUndo();
  const chip = $("#turnChip");
  if(chip && G){
    const t = curTeam();
    chip.style.setProperty("--tc", t.color);
    chip.dataset.team = t.id;
    $("#turnMark").innerHTML = ICONS[t.id] || "";
    $("#turnName").textContent = t.name;
    if (!MASCOT_POSE_T || MASCOT_TEAM !== t.id) {
      setMascotPose(t.id, "idle", 0);
    }
    const stageEl = $("#stage");
    if(stageEl) stageEl.style.setProperty("--tc", t.color);
  }
  const it = G.cur || {t:"", deck:""};   // ready 階段未有題目
  const el = $("#pText");
  el.textContent = it.t;
  /* iOS Safari 偶爾唔會重播 CSS 動畫，字留住 opacity:0 → 睇落就係「空白題」。
     清一次 animation 再讓 CSS 重新套用（強制 reflow），保證每題都淡入得返。 */
  el.style.animation = "none";
  forceReflow(el);
  el.style.animation = "";
  fitWord();
  diagPush(it.t, el, {
    team: G ? (curTeam()?.name ?? "") : "",
    turn: G ? G.turn : -1,
    phase: G ? G.phase : ""
  });

  renderTimer();
}

/* fmtScore / statLine 由 ./src/format.ts 提供。
   原本 statLine 讀全域 LANG 與 G.skipPenalty，模組版改成可注入參數，
   所以呼叫點必須明確帶上 lang 與 skipPenalty，行為才與原版一致。 */

/* 動作層：所有輸入來源（鍵盤／觸控／將來陀螺儀）都經 act() 入 judge() */
const ACTIONS: Record<string, { key: string; dir: string }> = {
  foul: { key: "ArrowLeft",  dir: "left"  },   // 犯規
  skip: { key: "ArrowDown",  dir: "down"  },   // 跳過
  ok:   { key: "ArrowRight", dir: "right" }    // 正確
};
function act(name: string): boolean {
  if(!ACTIONS[name]) return false;
  /* 判定閘門只看 canJudge()（＝ state === PLAYING）。
     舊版寫 G.phase !== "running" || G.paused，兩個條件各自維護，
     漏掉任何一個就是一個 bug（F-01 正是如此）。 */
  if(!G || !G.canJudge() || !G.cur || G.locked) return false;
  G.locked = true;                        // 190ms 內只認一次，防連按食題
  setTimeout(()=>{ if(G) G.locked = false; }, 190);
  judge(name);
  return true;
}

/* 診斷環形緩衝由 ./src/diag.ts 提供（diagPush / getDiag / getDiagLog） */

function saveReportLocal(p: unknown): void { addReport(p); }   // 由 ./src/storage.ts 提供

async function reportProblem(kind: string): Promise<void> {
  const p = {
    kind: kind || "blank-question",
    ts: new Date().toISOString(),
    ua: navigator.userAgent,
    vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio || 1,
    standalone: !!((navigator as Navigator & { standalone?: boolean }).standalone || matchMedia("(display-mode:standalone)").matches),
    cfg: { teams: cfg.teams, sec: cfg.sec, roundsPer: cfg.roundsPer, skipCap: cfg.skipCap,
           allowSkip: cfg.allowSkip, skipPenalty: cfg.skipPenalty, foulPenalty: cfg.foulPenalty },
    state: G ? { phase: G.phase, turn: G.turn, cur: G.cur?.t ?? null, judged: G.judged,
                 left: G.sec, paused: G.paused } : null,
    log: getDiagLog(24)
  };
  saveReportLocal(p);
  try{
    await submitReport(p);
    toast(T("已回報，多謝"), 1900);
  }catch{
    // 回報送出失敗唔阻礙遊戲：已存本機，只係提示用家未送出
    toast(T("回報未送出，已存本機"), 1900);
  }
}

/* 撤回鍵：有嘢可撤先著燈；判定後亮藍一下，提示「仲救得返」 */
let UNDO_HL_T = 0;
function paintUndo(){
  const b = $("#btnUndo"); if(!b) return;
  const ok = !!(G && G.canUndo() && G.lastUndo);
  b.classList.toggle("off", !ok);
  b.setAttribute("aria-disabled", String(!ok));
  if(!ok){ b.classList.remove("fresh"); clearTimeout(UNDO_HL_T); }
}
function hintUndo(){
  const b = $("#btnUndo"); if(!b) return;
  b.classList.add("fresh");
  clearTimeout(UNDO_HL_T);
  UNDO_HL_T = setTimeout(()=> b.classList.remove("fresh"), 2600);
}

/* ↑ 撤回：只可撤回本回合最後一次判定（新判定或回合結束即失效） */
function undoJudge(){
  const snap = G?.lastUndo;
  if(!G || !G.canUndo() || !snap) return false;
  const t = G.teams[snap.ti];
  t.ok = snap.ok; t.skip = snap.skip; t.foul = snap.foul; t.score = snap.score;
  G.skipLeft = snap.skipLeft;
  G.judged = snap.judged;
  G.lastUndo = null;
  G.qToken = (G.qToken||0) + 1;            // 取消仲未畫出嚟嘅下一題
  G.cur = snap.item;
  const q = $(".question");
  if(q) q.classList.remove("fx-down","fx-left","fx-right","fx-ok","fx-bad");
  clearTimeout(MASCOT_POSE_T);
  MASCOT_POSE_T = 0;
  syncSkipBtn();
  renderPlay();
  paintUndo();
  toast(T("已撤回上一個判定"), 1200);
  sfx("tap", 0.7);
  return true;
}

function judge(kind: string): void {
  const game = currentGame();
  if(kind === "skip" && (!game.allowSkip || (game.skipCap !== 0 && game.skipLeft <= 0))) return;
  const t = curTeam();
  /* 快照：俾「↑ 撤回」原樣還原（隊分、次數、剩餘跳過、該題） */
  const token = (game.qToken || 0) + 1;
  game.qToken = token;
  const snap = { ti: game.order[game.turn], ok: t.ok, skip: t.skip, foul: (t.foul||0),
                 score: t.score, skipLeft: game.skipLeft, judged: game.judged || 0,
                 item: game.cur, token };
  let delta = 0;
  if(kind === "ok"){ t.ok++; delta = 1; fxOk(); sfx("ding"); }
  else if(kind === "skip"){
    t.skip++;
    if(game.skipCap !== 0) {
      game.skipLeft--;
    }
    syncSkipBtn();
    if(game.skipPenalty) {
      delta = -1;
    }
    fxSkipDown();
    sfx("whoosh", 0.75);
  } else {
    t.foul++;
    if(game.foulPenalty) {
      delta = -1;
    }
    fxFoul(game.foulPenalty);
    sfx("foul", 0.55);
  }
  if(delta) fxScore(delta);
  t.score += delta;
  game.judged = (game.judged || 0) + 1;
  game.lastUndo = snap;
  paintUndo();
  hintUndo();

  setTimeout(()=>{                          // 三個判定都等文字滑走，再換下一題
    /* 換題前檢查：還在同一題（qToken 未變）且仍在 PLAYING。
       注意這裡用 canJudge() 而非 phase==="running"，
       否則「暫停後又恢復」會因 phase 字串相同而誤換題。 */
    if(!G || !G.canJudge() || G.qToken !== snap.token) return;   // 已被 ↑ 撤回

    const q = document.querySelector(".question");
    if(q) q.classList.remove("fx-down","fx-left","fx-right","fx-ok","fx-bad");
    G.cur = drawItem();
    renderPlay();
  }, 190);
}

let TE_FINISH: (() => void) | null = null, TE_TIMER = 0, TE_IV = 0;
const GATE_TIMERS: number[] = [];               // 落閘過場的 timeout，退出時要取消

function resetTurnTimers(){
  clearTimeout(TE_TIMER); clearInterval(TE_IV);
  TE_FINISH = null;
}

/* 硬重置：退出遊戲／返回設定時用，連幕都收走 */
function clearTurnEnd(){
  resetTurnTimers();
  GATE_TIMERS.splice(0).forEach(clearTimeout);
  clearInterval(CD_TIMER); CD_TIMER = 0;
  const cd = $("#countdown"); if(cd) cd.classList.remove("on");
  const gate = $("#gate"); if(gate) gate.classList.remove("on","closed","text","settle","opening");
}

/* 落閘：重用開場幕布夾埋 → 「時間到！」 → 幕內結算 → 撳繼續才開幕 */
function slamGate(then: () => void): void {
  const gate = $("#gate");
  gate.classList.remove("closed","text","settle");
  gate.classList.add("on");
  forceReflow(gate);                        // 先讓 display 生效，過場才播得出
  gate.classList.add("closed");
  sfx("whistle", 0.85);                         // 球證哨：落閘即吹（單響，三吹版已否決）
  const HIT  = REDUCE ? 80  : 560;              // 幕合埋（0.46s）之後見字
  const CARD = REDUCE ? 300 : 1250;             // 停一停，轉結算卡
  TE_TIMER = setTimeout(()=>{ gate.classList.add("text"); }, HIT);
  GATE_TIMERS.push(TE_TIMER, setTimeout(()=>{
    if(!$("#gate").classList.contains("on")) return;   // 已被清走
    then(); gate.classList.add("settle");
  }, CARD));
}

function showTurnEnd(team: Team, stats: RoundStats, done: () => void): void {
  if(!G) return;                               // 遊戲已結束／已退出，唔好再畫
  clearTimeout(TE_TIMER); clearInterval(TE_IV);
  TE_FINISH = done;
  const mark = $("#teMark"), name = $("#teName"), sc = $("#teScore");
  const endPose: SpritePose = stats.score > 0 ? "correct" : (stats.foul > 0 ? "foul" : "idle");
  mark.innerHTML = spriteImg(team.id, endPose);
  name.textContent = team.name;
  sc.classList.toggle("zero", stats.score === 0);
  const target = stats.score;
  if(target > 0 && !REDUCE){
    let v = 0;
    sc.innerHTML = `+0<em>${isEn()?"pts":"分"}</em>`;
    const step = Math.max(1, Math.round(target / 5));
    TE_IV = setInterval(()=>{
      v = Math.min(target, v + step);
      sc.innerHTML = `+${v}<em>${isEn()?"pts":"分"}</em>`;
      if(v >= target){ clearInterval(TE_IV); TE_IV = 0; }
    }, 95);
  } else {
    sc.innerHTML = `${fmtScore(target)}<em>${isEn()?"pts":"分"}</em>`;
  }
  const box = $("#teStats");
  if(box){
    box.hidden = false;
    const sw = box.querySelector<HTMLElement>('[data-k="skip"]');
    if(sw) sw.hidden = !G.allowSkip;
    paintStats();
  }
  sfx("settle", 0.8);
}

/* 結算覆核：主持手誤可以在結算卡直接加減（改動即時寫返隊分） */
function paintStats(){
  if(!G?.settle) return;
  const S = G.settle;
  $("#stOk").textContent = String(S.ok);
  $("#stFoul").textContent = String(S.foul);
  $("#stSkip").textContent = String(S.skip);
  clearInterval(TE_IV); TE_IV = 0;         // 停分數滾動動畫，直接顯示新值
  const sc = $("#teScore");
  sc.classList.toggle("zero", S.score === 0);
  sc.innerHTML = `${fmtScore(S.score)}<em>${isEn()?"pts":"分"}</em>`;
}

function settleAdjust(kind: "ok" | "skip" | "foul", d: number): void {
  if(!G?.settle) return;
  const S = G.settle, base = G.base || {ok:0, skip:0, foul:0, score:0};
  const t = G.teams.find(x=> x.id === S.id);
  if(!t || (d < 0 && (S[kind] || 0) <= 0)) return;
  S[kind] = (S[kind] || 0) + d;
  S.score = S.ok - (G.skipPenalty ? S.skip : 0) - (G.foulPenalty ? S.foul : 0);
  t.ok = base.ok + S.ok;
  t.skip = base.skip + S.skip;
  t.foul = (base.foul || 0) + S.foul;
  t.score = base.score + S.score;
  if(G.skipCap !== 0) G.skipLeft = Math.max(0, G.skipCap - S.skip);   // 剩餘跳過跟本回合用量走
  paintStats();
  sfx("tap", 0.5);
}

$("#btnUndo").onclick = ()=>{ if(!undoJudge()) toast(T("沒有可撤回的判定"), 1200); };
$("#btnReport").onclick = ()=> reportProblem("blank-question");

$("#teStats").addEventListener("click", e=>{
  const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-d]");
  const kind = b?.parentElement?.dataset.k;
  if(b && (kind === "ok" || kind === "skip" || kind === "foul")) {
    settleAdjust(kind, Number(b.dataset.d));
  }
});

function closeTurnEnd(){
  if(!TE_FINISH) return;
  const done = TE_FINISH;
  TE_FINISH = null;
  clearTimeout(TE_TIMER); clearInterval(TE_IV);
  const gate = $("#gate");
  gate.classList.add("opening");            // 結算內容即時收走，唔會留住半空
  gate.classList.remove("settle","text");
  forceReflow(gate);
  done();                                   // 喺後面砌好下一隊／結果頁
  gate.classList.remove("closed");           // 同一 frame 開幕，卡同時滑走
  setTimeout(()=>{ gate.classList.remove("on","opening"); }, REDUCE ? 40 : 500);
}

$("#teNext").onclick = ()=> closeTurnEnd();

function endTurn(){
  if(!G) return;
  if(G.phase === "ready"){ enterReady(); return; }   // 尚未開始即按下，視為重新整理
  if(G.phase === "interstitial") return;
  clearInterval(G.timerId ?? undefined);
  G.timerToken++;
  const team = curTeam();
  const base = G.base || { ok:0, skip:0, foul:0, score:0 };
  const stats = { ok: team.ok - base.ok, skip: team.skip - base.skip,
                  foul: (team.foul||0) - (base.foul||0), score: team.score - base.score };
  G.lastUndo = null;                       // 跨回合唔可以撤回
  paintUndo();
  /* 結束回合：PLAYING（或 PAUSED_PLAYING）→ INTERSTITIAL。
     用 turnEnd() 走轉移表，倒數中誤按不會把局勢推進。 */
  if(!G.sm.turnEnd()) return;
  G.settle = { id: team.id, name: team.name, color: team.color,
               ok: stats.ok, skip: stats.skip, foul: stats.foul, score: stats.score };
  slamGate(()=>{
    showTurnEnd(team, stats, ()=>{
      if(!G) return;
      G.turn++;
      if(G.turn >= G.rounds){ endGame(); return; }
      enterReady();
    });
  });
}

function endGame(): void {
  if(!G) return;
  resetTurnTimers();
  clearInterval(G.timerId ?? undefined);
  G.timerToken++;
  G.sm.finish();                       // INTERSTITIAL → DONE
  wakeOff();
  hideReady();
  const sorted = G.teams.map((t,i)=>({...t,i})).sort((a,b)=> b.score-a.score || b.ok-a.ok);
  const total = G.teams.reduce((s,t)=>s+t.score,0);
  const okTotal = G.teams.reduce((s,t)=>s+t.ok,0);
  $("#rSub").textContent = isEn() ? `${okTotal} correct · ${total} points in total` : `全場答對 ${okTotal} 題 · 總分 ${total}`;

  let rank = 0, prev: number | null = null;
  const ranked = sorted.map((t,i)=>{
    if(t.score !== prev){ rank = i + 1; prev = t.score; }
    return { ...t, rank };
  });

  const champs = ranked.filter(t=>t.rank === 1).length;
  const rl = $("#rankList");
  rl.classList.toggle("compact", champs >= 4);
  rl.classList.toggle("podium", ranked.length >= 2 && champs === 1);
  rl.dataset.count = String(ranked.length);
  rl.innerHTML = ranked.map((t, idx)=>`
    <div class="rk" data-champ="${t.rank === 1 ? 1 : 0}" data-rank="${t.rank}" data-pos="${idx + 1}" data-team="${t.id}" style="--tc:${t.color}">
      <div class="flip">
        <div class="face front"><div class="front-card"></div></div>
        <div class="face back">
          <div class="no">${t.rank}</div>
          <div class="rk-tile"><span class="rk-mark">${ICONS[t.id] || ""}</span></div>
          <div class="rk-mascot" aria-hidden="true">${idx < 3 ? spriteImg(t.id, idx === 0 ? "correct" : "idle") : ""}</div>
          <div class="nm">${esc(t.name)}
            <div class="st">${statLine(t, { bold:false, lang:getLang(), skipPenalty: G?.skipPenalty })}</div>
          </div>
          <div class="pt" data-score="${t.score}">${t.score}</div>
        </div>
      </div>
    </div>`).join("");

  $("#confetti").innerHTML = "";
  $("#confetti").classList.remove("on");
  const acts = $("#v-result .result-actions");
  if(acts) acts.classList.remove("on");
  showView("v-result");
  startReveal(ranked);
}

/* ---------- 逐格揭榜 + 舞台聚光燈 ---------- */
let RES: RevealState | null = null;

function startReveal(ranked: RankedTeam[]): void {
  const rows = $$("#rankList .rk");
  if(!rows.length) return;
  const champs = rows.filter(r=>r.dataset.champ === "1");
  RES = { rows, ranked, champs, timers: [], done: false };
  if(REDUCE){ finishReveal(); return; }
  champs.forEach(r=>{ r.querySelector<AppElement>(".pt")!.textContent = "0"; });

  const rest = rows.filter(r=>r.dataset.champ !== "1");
  const STEP = 700;
  let t = 420;                                   // 等幕布拉開
  for(let i = rest.length - 1; i >= 0; i--){     // 由最後一名開始，由下而上
    const row = rest[i];
    RES.timers.push(setTimeout(()=>{ row.classList.add("in"); sfx("tick", 0.5); }, t));
    t += STEP;
  }
  RES.timers.push(setTimeout(chargeBuild, t + 260));   // 留一拍，然後燈光亂掃
}

/* 冠軍：白卡「?」震動蓄力（鼓聲 build-up）→ 反轉成冠軍卡 */
const BUILD_MS = 2200, FLIP_MS = 620;

function chargeBuild(){
  if(!RES || RES.done) return;
  const reveal = RES;
  reveal.champs.forEach(r=>r.classList.add("is-champ", "charging"));
  drumRoll(BUILD_MS / 1000);
  const cards = reveal.champs.map(r=>r.querySelector<AppElement>(".front-card")).filter((c): c is AppElement => !!c);
  const ramps: Array<[number, number, string]> = [[0, 1, ".12s"], [700, 1.7, ".09s"], [1400, 2.4, ".07s"]];
  ramps.forEach(([ms, amp, dur])=>{
    reveal.timers.push(setTimeout(()=>{
      cards.forEach(c=>{
        c.style.setProperty("--amp", String(amp));
        c.style.animationDuration = dur;
      });
    }, ms));
  });
  reveal.timers.push(setTimeout(()=>{
    stopDrumRoll();
    sfx("snare", 0.9);
    flipChamps();
  }, BUILD_MS));
}

/* 反轉揭曉 */
function flipChamps(){
  if(!RES || RES.done) return;
  const reveal = RES;
  reveal.champs.forEach((row,i)=>{
    reveal.timers.push(setTimeout(()=>{
      row.classList.add("flipped");
      sfx("whoosh", 0.45);
      reveal.timers.push(setTimeout(()=>{
        row.classList.remove("charging");
        row.classList.add("in");
        const p = row.querySelector<AppElement>(".pt");
        if(p) countUp(p, Number(p.dataset.score));
        sfx("tick", 0.62);
      }, FLIP_MS - 60));
    }, i * 130));
  });
  burstConfetti();
  bgm("champion", 0.42);
  reveal.timers.push(setTimeout(finishReveal, reveal.champs.length * 130 + FLIP_MS + 900));
}

function finishReveal(){
  if(!RES || RES.done) return;
  const reveal = RES;
  reveal.done = true;
  reveal.timers.forEach(clearTimeout); reveal.timers = [];
  stopDrumRoll();
  reveal.champs.forEach(row=>{
    row.classList.add("is-champ", "flipped", "in");
    row.classList.remove("charging");
    const p = row.querySelector<AppElement>(".pt");
    if(p) p.textContent = p.dataset.score || "";
  });
  reveal.rows.forEach(r=>r.classList.add("in"));
  burstConfetti();
  if(!isBgmWanted()) bgm("champion", 0.42);   // 已經喺 flip 時起咗就唔重播
  const acts = $("#v-result .result-actions");
  if(acts) acts.classList.add("on");
}

function clearReveal(){
  stopDrumRoll();
  if(!RES) return;
  RES.timers.forEach(clearTimeout);
  RES = null;
  const acts = $("#v-result .result-actions");
  if(acts) acts.classList.remove("on");
  const box = $("#confetti");
  if(box){ box.classList.remove("on"); box.innerHTML = ""; }
}

function countUp(el: HTMLElement, to: number, ms=800): void {
  if(REDUCE || !to){ el.textContent = String(to); return; }
  const t0 = performance.now();
  const step = (now: number): void=>{
    const k = Math.min((now - t0) / ms, 1);
    el.textContent = String(Math.round(to * (1 - Math.pow(1 - k, 3))));
    if(k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function burstConfetti(){
  if(REDUCE || !RES) return;
  const reveal = RES;
  const box = $("#confetti"); if(!box) return;
  const colors = [...new Set(reveal.ranked.map(t=>t.color))];
  box.innerHTML = Array.from({length:54}, (_,i)=>{
    const c = colors[i % colors.length];
    const left = Math.round(Math.random() * 94) + 2;
    const dx = Math.round((Math.random() - .5) * 120);
    const dur = (3 + Math.random() * 3).toFixed(2);
    const delay = (Math.random() * 3).toFixed(2);
    const rot = Math.round(360 + Math.random() * 720);
    const w = 6 + Math.round(Math.random() * 5);
    const hh = 10 + Math.round(Math.random() * 8);
    return `<i style="left:${left}%;width:${w}px;height:${hh}px;background:${c};--dx:${dx}px;--rot:${rot}deg;`
         + `animation-duration:${dur}s;animation-delay:-${delay}s"></i>`;
  }).join("");
  box.classList.add("on");
}

/* ================= 事件 ================= */
function setTeams(n: number): void {
  cfg.teams = Math.max(2, Math.min(8, Math.round(+n || 2)));
  ensureUniqueAnimals();
  saveCfg(); renderHome();
  const el = $("#teamInput");
  el.classList.remove("pop"); forceReflow(el); el.classList.add("pop");
}
$("#teamInput").onchange = e=> setTeams(Number((e.target as HTMLInputElement).value));
$("#teamMinus").onclick = ()=> setTeams(cfg.teams - 1);
$("#teamPlus").onclick  = ()=> setTeams(cfg.teams + 1);
function setRounds(n: number): void {
  cfg.roundsPer = Math.max(1, Math.min(5, Math.round(+n || 2)));
  saveCfg(); renderSetup(); scheduleAdminSave();
}
$("#rpInput").onchange = e=> setRounds(Number((e.target as HTMLInputElement).value));
$("#rpMinus").onclick  = ()=> setRounds(cfg.roundsPer - 1);
$("#rpPlus").onclick   = ()=> setRounds(cfg.roundsPer + 1);

function setSkipCap(n: number): void {
  cfg.skipCap = (Number(n) === 0) ? 0 : Math.max(1, Math.min(10, Math.round(+n || 3)));
  saveCfg(); syncRules(); renderRulesSummary(); scheduleAdminSave();
}
$("#scMinus").onclick = ()=> setSkipCap(cfg.skipCap === 0 ? 10 : cfg.skipCap - 1);
$("#scPlus").onclick  = ()=> setSkipCap(cfg.skipCap >= 10 ? 0 : cfg.skipCap + 1);   // 10 之後 = 無限

$("#secInput").onchange  = e=>{ cfg.sec=Math.max(5,Math.min(600,+((e.target as HTMLInputElement).value)||60)); saveCfg(); renderSetup(); scheduleAdminSave(); };
$$("#secChips button").forEach(b=>b.onclick = ()=>{
  cfg.sec = +b.dataset.sec; saveCfg(); renderSetup(); scheduleAdminSave();
  const el = $("#secInput"); el.classList.remove("pop"); forceReflow(el); el.classList.add("pop");
});

$("#animalCancel").onclick = closeAnimals;
$("#animalSheet").onclick = e=>{ if((e.target as HTMLElement).id === "animalSheet") closeAnimals(); };

if($("#btnEditHome")){
  $("#btnEditHome").addEventListener("click", e=>{
    if($("#adminDrawer")){
      e.preventDefault();
      openAdminDrawer("bank");
    }
  });
}
if($("#adminClose")) $("#adminClose").onclick = closeAdminDrawer;
if($("#adminDrawer")) $("#adminDrawer").onclick = e=>{
  if((e.target as HTMLElement).id === "adminDrawer") closeAdminDrawer();
};
$$(".admin-tab").forEach(b=>{
  b.onclick = ()=>{
    const tab = b.dataset.adminTab as AdminTab;
    if(tab === "bank" || tab === "rules" || tab === "brand") switchAdminTab(tab);
  };
});
if($("#adminText")){
  $("#adminText").addEventListener("input", ()=>{
    ADMIN_RAW_TEXT = $("#adminText").value;
    lines = parseText(ADMIN_RAW_TEXT);
    syncAdminMeta();
    renderHome();
    scheduleAdminSave();
  });
}
if($("#adminBrandTitle")){
  $("#adminBrandTitle").addEventListener("input", ()=>{
    applyBrand($("#adminBrandTitle").value, $("#adminBrandSub")?.value ?? "", true);
    scheduleAdminSave();
  });
}
if($("#adminBrandSub")){
  $("#adminBrandSub").addEventListener("input", ()=>{
    applyBrand($("#adminBrandTitle")?.value ?? "", $("#adminBrandSub").value, true);
    scheduleAdminSave();
  });
}
if($("#authSwap")){
  $("#authSwap").onclick = ()=>{
    AUTH_MODE = AUTH_MODE === "login" ? "signup" : "login";
    const errEl = $("#authErr");
    if(errEl) errEl.textContent = "";
    syncAuthMode();
    $("#authUser")?.focus({preventScroll:true});
  };
}
if($("#authForm")){
  $("#authForm").addEventListener("submit", async e=>{
    e.preventDefault();
    const errEl = $("#authErr");
    const u = ($("#authUser")?.value ?? "").trim();
    const p = $("#authPass")?.value ?? "";
    const code = ($("#authCode")?.value ?? "").trim();
    if(!u || !p){ if(errEl) errEl.textContent = T("兩樣都要填"); return; }
    if(AUTH_MODE === "signup" && NEED_INVITE && !code){ if(errEl) errEl.textContent = T("請填邀請碼"); return; }
    const go = $("#authGo");
    if(go) go.disabled = true;
    if(errEl) errEl.textContent = "";
    try{
      const res = await authenticate(AUTH_MODE, AUTH_MODE === "signup" ? { username: u, password: p, code } : { username: u, password: p });
      setToken(res.token);
      ME = { user: { username: res.user?.username || u }, bank: res.bank };
      if(res.bank?.slug) BANK = res.bank.slug;
      ADMIN_DIRTY = false;
      if($("#authPass")) $("#authPass").value = "";
      if($("#authCode")) $("#authCode").value = "";
      await pullText();
      renderIdentity();
      syncAdminAuthUI();
      switchAdminTab("bank");
    }catch(err){
      if(err instanceof ApiError){
        if(errEl) errEl.textContent = err.serverError || T("失敗，請再試");
      }else{
        if(errEl) errEl.textContent = T("網絡問題，請再試");
      }
    }finally{
      if(go) go.disabled = false;
    }
  });
}
if($("#adminCopyShare")){
  $("#adminCopyShare").onclick = async ()=>{
    const url = $("#adminShareUrl")?.value ?? "";
    if(!url) return;
    try{
      if(navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
    }catch{
      // 忽略剪貼簿權限失敗
    }
    paintCopyShare(true);
    setTimeout(()=> paintCopyShare(false), 1600);
  };
}
/* 複製連結：純圖示切換（link ⇄ check），無障礙名稱同步更新。 */
function paintCopyShare(copied: boolean): void {
  const btn = $("#adminCopyShare");
  if(!btn) return;
  btn.innerHTML = icon(copied ? "check" : "link");
  const label = T(copied ? "已複製" : "複製連結");
  btn.setAttribute("aria-label", label);
  btn.setAttribute("title", label);
}
document.addEventListener("keydown", e=>{
  if(e.repeat || e.key !== "Escape") return;
  if($("#adminDrawer")?.classList.contains("on")){
    e.preventDefault();
    closeAdminDrawer();
  }
});
$("#launch").onclick = ()=>{ if(SETUP.busy) skipLaunch(); };
$("#btnEnter").onclick = startSetup;
$("#btnStepBack").onclick = ()=>{
  if(SETUP.i === 0){ showView("v-home"); renderHome(); }
  else goStep(SETUP.i - 1, -1);
};
$("#btnNext").onclick = ()=>{
  if(!lines.length){ toast(T("題目尚未載入，重新連線中…")); void pullText(); return; }
  if(SETUP.i < LAST_STEP) goStep(SETUP.i + 1, 1); else launchGame();
};

$$("[data-judge]").forEach(b=>b.onclick=()=> act(b.dataset.judge));
$("#btnReady").onclick = startRound;

/* 規則開關 */
function syncRules(){
  $("#swSkip").setAttribute("aria-checked", String(cfg.allowSkip));
  $("#swSkipPen").setAttribute("aria-checked", String(cfg.skipPenalty));
  $("#swFoulPen").setAttribute("aria-checked", String(cfg.foulPenalty));
  const row = $("#ruleSkipPen");
  row.classList.toggle("off", !cfg.allowSkip);
  $("#swSkipPen").disabled = !cfg.allowSkip;
  const cap = $("#scVal");
  if(cap){
    cap.textContent = cfg.skipCap === 0 ? "∞" : String(cfg.skipCap);
    $("#scMinus").disabled = cfg.skipCap <= 1;
    $("#scPlus").disabled  = cfg.skipCap >= 10;
    $("#ruleSkipCap").classList.toggle("off", !cfg.allowSkip);
    $("#scMinus").disabled = !cfg.allowSkip;
    $("#scPlus").disabled  = !cfg.allowSkip || cfg.skipCap === 0;
  }
}
$("#swSkip").onclick = ()=>{
  cfg.allowSkip = !cfg.allowSkip;
  if(!cfg.allowSkip) cfg.skipPenalty = false;
  saveCfg(); syncRules(); renderRulesSummary(); scheduleAdminSave();
};
$("#swSkipPen").onclick = ()=>{
  if(!cfg.allowSkip){ return; }
  cfg.skipPenalty = !cfg.skipPenalty; saveCfg(); syncRules(); renderRulesSummary(); scheduleAdminSave();
};
$("#swFoulPen").onclick = ()=>{ cfg.foulPenalty = !cfg.foulPenalty; saveCfg(); syncRules(); renderRulesSummary(); scheduleAdminSave(); };

syncRules();
function isPristine(){
  return !!G && (G.phase === "ready" || G.phase === "countdown") && G.turn === 0 && !G.judged
    && G.teams.every(t=>t.score === 0 && !t.ok && !t.skip && !t.foul);
}
function backToSetup(){clearTurnEnd();
  clearInterval(G!.timerId ?? undefined);
  G!.timerToken++;
  G = null;
  $("#readyOverlay").style.display = "none";
  document.body.classList.remove("is-ready");
  syncQuitFloat();
  showView("v-setup");
  goStep(0, -1);
}

function doExit(){
  stopBgm();clearTurnEnd();wakeOff();
  clearInterval(G!.timerId ?? undefined);
  G!.timerToken++;
  G = null;
  $("#readyOverlay").style.display = "none";
  document.body.classList.remove("is-ready");
  syncQuitFloat();
  showView("v-home");
  renderHome();
}

/* 退出面板開啟時暫停遊戲。舊版用 EXIT_PAUSED 這個外部旗標「記住是我暫停的」，
   與 G.paused 兩份狀態各自維護，容易分叉。新版直接看狀態機：
   面板開啟時 pause()，關閉時 resume()，是否暫停由 sm 唯一決定。 */
function askExit(){
  const sheet = $("#exitSheet");
  sheet.classList.add("on");
  inertBackground(true);                         // F-08：鎖住背後 v-play／v-setup
  if(G && !G.paused){
    if(G.phase === "running"){                    // 跑緊 → 即時停錶
      G.sm.pause();                               // PLAYING → PAUSED_PLAYING
      setPauseIcon(true); renderTimer();
    } else if(G.phase === "countdown"){           // F-02：倒數中開面板 → 停住倒數，唔可以背景偷跑
      G.sm.pause();                               // COUNTDOWN → PAUSED_COUNTDOWN
      clearInterval(CD_TIMER); CD_TIMER = 0;
    }
  }
  setTimeout(()=>$("#exitCancel").focus({preventScroll:true}), 40);
}
function closeExit(){
  $("#exitSheet").classList.remove("on");
  inertBackground(false);                         // F-08
  clearTrap();                                   // F-05/F-08
  if(!G?.canResume()) return;                     // 面板沒暫停過就無事可做
  const wasCountdown = G.sm.state === State.PAUSED_COUNTDOWN;
  if(!G.sm.resume()) return;                      // → PLAYING 或 COUNTDOWN
  if(wasCountdown){
    startRound();                                 // F-02：重啟倒數
  } else {
    G.endsAt = Date.now() + G.remaining*1000;
    setPauseIcon(false);
    renderTimer();
  }
}

$("#exitCancel").onclick = closeExit;
$("#exitConfirm").onclick = ()=>{ closeExit(); doExit(); };
$("#exitSheet").addEventListener("click", e=>{ if((e.target as HTMLElement).id === "exitSheet") closeExit(); });

function exitTap(){
  if(gateOn()) return;                         // 落閘／結算過場期間唔接受退出，避免半途拆畫面
  if(!G){ stopBgm(); showView("v-home"); renderHome(); return; }
  if(isPristine()){ backToSetup(); return; }   // 未開始過 → 上一步回設定
  askExit();                                   // 遊戲中 → 自訂確認面板
}
$("#btnExit").onclick = exitTap;
$("#btnQuitFloat").onclick = ()=>{
  if(gateOn()){ return; }
  askExit();
};

function setPauseIcon(p: boolean): void {
  const b = $("#btnPause"); if(!b) return;
  b.setAttribute("aria-label", p ? T("繼續") : T("暫停"));
  b.setAttribute("title", p ? T("繼續（Esc）") : T("暫停（Esc）"));
  b.classList.toggle("paused", !!p);
  const el = $("#pClock");
  if(p){ el.innerHTML = icon("play"); }
  else if(G) renderTimer();
}
$("#btnPause").onclick = ()=>{
  if(G?.phase!=="running") return;
  if(G.paused){
    if(!G.sm.resume()) return;
    G.endsAt = Date.now() + G.remaining * 1000;
  } else if(!G.sm.pause()) return;
  setPauseIcon(G.paused);
  renderTimer();
};

$$("#stepPills .step-pill").forEach(p=>{
  p.onclick = ()=>{
    const target = Number(p.dataset.goStep);
    if(!Number.isNaN(target) && target !== SETUP.i) goStep(target, target > SETUP.i ? 1 : -1);
  };
});
const playAgainBtn = $("#btnPlayAgain");
if(playAgainBtn){
  playAgainBtn.onclick = ()=>{
    clearReveal();
    stopBgm();
    launchGame();
  };
}
const adjustTeamsBtn = $("#btnAdjustTeams");
if(adjustTeamsBtn){
  adjustTeamsBtn.onclick = ()=>{
    clearReveal();
    stopBgm();
    wakeOff();
    if(G){ clearInterval(G.timerId ?? undefined); G.timerToken++; G = null; }
    renderSetup();
    goStep(0, -1);
    showView("v-setup");
  };
}
$("#btnBackHome").onclick = ()=>{
  stopBgm(); clearReveal(); wakeOff();
  if(G){ clearInterval(G.timerId ?? undefined); G.timerToken++; G = null; }   // 清乾淨舊局，唔留 phase:'done' 殘留
  showView("v-home"); renderHome();
};

/* 結果頁：右方向鍵＝跳到冠軍／返回主頁；點畫面亦可快轉 */
document.addEventListener("keydown", e=>{
  if(e.repeat) return;
  if(!$("#v-result").classList.contains("active")) return;
  if(e.key !== "ArrowRight") return;
  e.preventDefault();
  if(RES && !RES.done) finishReveal();
  else $("#btnBackHome").click();
});
$("#v-result").addEventListener("click", e=>{
  if((e.target as HTMLElement).closest("button")) return;
  if(RES && !RES.done) finishReveal();
});

/* 鍵盤：設定流程 */
document.addEventListener("keydown", e=>{
  if(e.repeat) return;
  if($("#adminDrawer")?.classList.contains("on")) return;
  if(!$("#v-setup").classList.contains("active")) return;
  if((e.target as HTMLElement).tagName === "INPUT" && e.key !== "Enter") return;
  if(e.key === "Enter"){
    e.preventDefault();
    if(SETUP.i < LAST_STEP) goStep(SETUP.i + 1, 1);
    else launchGame();
  }else if(e.key === "Escape"){
    if($("#animalSheet").classList.contains("on")){ closeAnimals(); }   // F-05：Esc 只關面板，不跳步
    else { e.preventDefault(); $("#btnStepBack").click(); }
  }
});


/* ================= 鍵盤快捷鍵（每部機自己記，唔跟帳號） ================= */
/* 按鍵常數與純函式由 ./src/keys.ts 提供；此處只保留 KKEYS 狀態與 UI 編排。 */
const KKEYS: KeyBindings = loadKeys();
let ACT_BY_CODE: Partial<Record<string, KeyAction>> = {};
function applyKeys(){
  ACT_BY_CODE = {};
  for(const k of KEY_ORDER) ACT_BY_CODE[KKEYS[k]] = k;

  const t = (sel: string, txt: string): void => { const el = $(sel); if(el) el.setAttribute("title", txt); };
  t(".key-foul", `${T("犯規")} (${keyLabel(KKEYS.foul)})`);
  t(".key-pass", `${T("跳過")} (${keyLabel(KKEYS.skip)})`);
  t(".key-ok",   `${T("正確")} (${keyLabel(KKEYS.ok)})`);
  const u = $("#btnUndo");
  if(u) u.setAttribute("title", `${T("撤回上一個判定")} (${keyLabel(KKEYS.undo)})`);

  if(KEY_LISTEN === null) renderKeyRows();       // 第 6 步的鍵位列表同步（改鍵中唔重畫）
}

/* 第 6 步：鍵盤快捷鍵（直接列在步驟內，唔用面板） */
let KEY_LISTEN: KeyAction | null = null;
function renderKeyRows(){
  const box = $("#keyRows"); if(!box) return;
  box.innerHTML = KEY_ORDER.map(k => `
    <div class="key-row">
      <b>${esc(T(KEY_WHAT[k]))}</b>
      <button class="key-chip${KEY_LISTEN === k ? " listening" : ""}" type="button" data-k="${k}"
        aria-label="${esc(T(KEY_WHAT[k]))}：${KEY_LISTEN === k ? esc(T("按鍵…")) : esc(keyLabel(KKEYS[k]))}"
      >${KEY_LISTEN === k ? esc(T("按鍵…")) : esc(keyLabel(KKEYS[k]))}</button>
    </div>`).join("");
}
if($("#keysReset")) $("#keysReset").onclick = ()=>{
  for(const k of KEY_ORDER) KKEYS[k] = KEY_DEF[k];
  KEY_LISTEN = null; saveKeys(KKEYS); renderKeyRows(); applyKeys();
};
if($("#keyRows")) $("#keyRows").addEventListener("click", e=>{
  const b = (e.target as HTMLElement).closest<AppElement>(".key-chip"); if(!b) return;
  KEY_LISTEN = KEY_ORDER.find((key)=>key === b.dataset.k) ?? null;
  renderKeyRows();
});
/* 監聽新鍵：capture 階段，唔會被遊戲嘅判定 handler 搶走 */
document.addEventListener("keydown", e=>{
  if(!KEY_LISTEN) return;
  e.preventDefault(); e.stopPropagation();
  if(e.key === "Escape"){ KEY_LISTEN = null; renderKeyRows(); return; }
  if(["Shift","Control","Alt","Meta","CapsLock","Tab"].includes(e.key)) return;
  const code = codeOf(e);
  if(!code || code === "Unidentified") return;
  const me = KEY_LISTEN;
  for(const other of KEY_ORDER){
    if(other !== me && KKEYS[other] === code) KKEYS[other] = KKEYS[me];   // 撞鍵 → 兩者交換
  }
  KKEYS[me] = code;
  KEY_LISTEN = null; saveKeys(KKEYS); renderKeyRows(); applyKeys();
}, true);

function handleEscapeKey(game: Game): void {
  if($("#exitSheet").classList.contains("on")) {
    closeExit();
    return;
  }
  if(gateOn()) return;
  if(game.phase === "ready" || game.phase === "countdown") {
    askExit();
    return;
  }
  $("#btnPause").click();
}

function handleGameKeyAction(action: KeyAction, game: Game, event: KeyboardEvent): void {
  event.preventDefault();
  switch(action) {
    case "ok":
      if(game.phase === "ready") startRound();
      else if(game.canJudge()) act("ok");
      else if(game.phase === "interstitial") closeTurnEnd();
      break;
    case "foul":
    case "skip":
      if(game.canJudge()) act(action);
      break;
    case "undo":
      undoJudge();
      break;
  }
}

function handleGameKeydown(event: KeyboardEvent): void {
  const game = G;
  if(event.repeat || !$("#v-play").classList.contains("active")) return;
  if(["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName ?? "") || !game) return;
  const action = ACT_BY_CODE[codeOf(event)];
  if(action) {
    handleGameKeyAction(action, game, event);
    return;
  }
  if(event.key === "Escape") {
    event.preventDefault();
    handleEscapeKey(game);
  }
}

/* 鍵盤控場 */
document.addEventListener("keydown", handleGameKeydown);


/* ================= 輸入防抖 ================= */
/* 同一個掣 260ms 內只認一次：擋連按、擋 iPad 雙擊縮放；判定掣有自己嘅聲，唔加 click */
const TAP_GAP = 260;
document.addEventListener("click", e=>{
  const b = (e.target as HTMLElement).closest<AppElement>("button, a");
  if(!b) return;
  const now = performance.now();
  if(b.__tapAt && now - b.__tapAt < TAP_GAP){
    e.preventDefault(); e.stopPropagation();
    return;
  }
  b.__tapAt = now;
}, true);
document.addEventListener("pointerdown", e=>{
  const b = (e.target as HTMLElement).closest<AppElement>("button, a");
  if(!b || b.disabled || b.matches("[data-judge]")) return;
  sfx("tap", 0.5);
}, true);

/* ================= 啟動 ================= */
/* 無法連接時每 15 秒自動重試，無需手動操作 */
setInterval(()=>{ if(!REMOTE.ok && !G) void pullText(); }, 15000);

/* 返回 App 或切換回前景時自動重新載入題目，無需重新開啟 */
document.addEventListener("visibilitychange", ()=>{
  if(!document.hidden && !G && document.body.dataset.view === "home") void pullText();
});
window.addEventListener("focus", ()=>{
  if(!G && document.body.dataset.view === "home") void pullText();
});

applyKeys();          // 鍵位提示：開機就按已存設定寫入
renderKeyRows();      // 第 6 步的鍵位列表

/* 身份：登入後自動用自己題庫 */
function renderIdentity(){
  const link = $("#btnEditHome");
  if(link) link.setAttribute("href", "/edit");
  const el = $("#myBank");
  if(!el) return;
  el.hidden = false;
  el.innerHTML = "";
  const span = document.createElement("span");
  if(ME){
    span.append("已登入：");   // 原文交 translateTree 翻譯
    const b = document.createElement("b"); b.textContent = ME.user.username; span.append(b);
    el.append(span);
    const btn = document.createElement("button");
    btn.type = "button"; btn.textContent = T("登出");
    btn.onclick = async ()=>{
      try{ await logout(TOKEN()); }catch(_){}
      clearToken();
      location.href = "/";
    };
    el.append(btn);
  }else{
    el.hidden = true;                            // 未登入：唔重複，設定鍵本身就係入口
  }
  translateTree(el);
}

async function boot(){
  if(URL_BANK){                                  // 公開連結：直接玩嗰份，唔理登入
    renderIdentity(); await pullText(); return;
  }
  const tok = TOKEN();
  if(tok){
    try{
      const d = await fetchCurrentUser(tok);
      ME = d;
      if(d.bank?.slug) BANK = d.bank.slug;
    }catch(error){
      if(error instanceof ApiError){
        clearToken();   // 過期／失效
      }
    }
  }
  renderIdentity();
  await pullText();
  if(new URLSearchParams(location.search).get("admin") === "1" && $("#adminDrawer")){
    openAdminDrawer("bank");
    try{
      if(typeof history !== "undefined" && history.replaceState){
        const u = new URL(location.href);
        u.searchParams.delete("admin");
        history.replaceState(null, "", u.pathname + u.search + u.hash);
      }
    }catch{
      // 測試或受限環境忽略 URL 清理
    }
  }
}

document.body.dataset.view = "home";
document.documentElement.lang = isEn() ? "en" : "zh-Hant-HK";
paintLangButton();
renderHome();
async function initializeApp(): Promise<void> {
  try {
    await boot();
  } catch (error) {
    console.error("Unable to initialize app", error);
  }
}
void initializeApp(); // NOSONAR：app.ts 會喺 vm.Script 沙箱以 classic script 執行，唔支援 top-level await
window.__bigtv = { get G(){return G}, get lines(){return lines}, get cfg(){return cfg},
  startGame, startRound, enterReady, judge, undoJudge, settleAdjust, endTurn, endGame,
  reportProblem, get diag(){return getDiag()},
  renderHome, renderPlay, showView };
