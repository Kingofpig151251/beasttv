/**
 * 設計系統圖示（內嵌 SVG，全部以 currentColor 著色，不使用 emoji）。
 *
 * - 所有圖示共用 24×24 viewBox、圓角線條與 `icon icon-<name>` class。
 * - `icon()` 回傳 `<svg aria-hidden="true">` 字串，可直接放入 HTML 或 innerHTML；
 *   按鈕的無障礙名稱一律由按鈕的 aria-label／可見文字提供，不重複朗讀圖示。
 * - index.html 的靜態按鈕使用同一份 `icon()` 產生的標記，測試會比對兩者一致。
 */
export const ICON_NAMES = [
  "pause",
  "play",
  "undo",
  "exit",
  "back",
  "close",
  "flag",
  "globe",
  "volume",
  "mute",
  "home",
  "settings",
  "replay",
  "link",
  "reset",
  "check",
  "skip",
  "foul",
  "crown",
] as const;

export type IconName = (typeof ICON_NAMES)[number];

/** 各圖示的 SVG 內容；只包含路徑，粗細／圓角／顏色統一由外層 `<svg>` 控制。 */
export const ICON_PATHS: Readonly<Record<IconName, string>> = Object.freeze({
  pause: '<path d="M9 5.5v13"/><path d="M15 5.5v13"/>',
  play: '<path d="M8.5 5.2 18.8 12 8.5 18.8z"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  exit: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  back: '<path d="M14.5 5 7.5 12l7 7"/>',
  close: '<path d="M6.4 6.4 17.6 17.6"/><path d="M17.6 6.4 6.4 17.6"/>',
  flag: '<path d="M5.5 21V4"/><path d="M5.5 5h12l-2.4 4.2L17.5 13h-12"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18 13.5 13.5 0 0 1 0-18z"/>',
  volume: '<path d="M4 9.2h3.6L12 5.4v13.2L7.6 14.8H4z"/><path d="M15.2 9.4a3.8 3.8 0 0 1 0 5.2"/><path d="M18 6.7a7.8 7.8 0 0 1 0 10.6"/>',
  mute: '<path d="M4 9.2h3.6L12 5.4v13.2L7.6 14.8H4z"/><path d="m15.8 9.5 4.7 5"/><path d="m20.5 9.5-4.7 5"/>',
  home: '<path d="M3.5 11.5 12 4l8.5 7.5"/><path d="M5.8 10.2V20h12.4v-9.8"/><path d="M9.8 20v-5.2h4.4V20"/>',
  settings: '<path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z"/><circle cx="12" cy="12" r="3"/>',
  replay: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.7 5.23"/><path d="M14 11a5 5 0 0 0-7.07 0L4.81 13.12a5 5 0 0 0 7.07 7.07l1.42-1.41"/>',
  reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  check: '<path d="M5 12.5 9.5 17 19 7"/>',
  skip: '<path d="M5.5 6 11 12l-5.5 6"/><path d="M12.5 6 18 12l-5.5 6"/>',
  foul: '<path d="M6 6l12 12"/><path d="M18 6 6 18"/>',
  crown: '<path d="M4 7.5 8.5 12 12 5l3.5 7L20 7.5 18.5 18h-13z"/><path d="M5.5 21h13"/>',
});

/** 是否為已定義的圖示名稱（供 runtime 邊界檢查）。 */
export function hasIcon(name: string): name is IconName {
  return Object.hasOwn(ICON_PATHS, name);
}

/**
 * 產生內嵌 SVG 圖示標記。
 * @param name 圖示名稱
 * @param className 額外 class（例如切換顯示用的 `i-close`／`i-back`）
 */
export function icon(name: IconName, className = ""): string {
  const paths = ICON_PATHS[name];
  if (!paths) return "";
  const classes = ["icon", `icon-${name}`, className].filter(Boolean).join(" ");
  return (
    `<svg class="${classes}" data-icon="${name}" viewBox="0 0 24 24" width="1em" height="1em"` +
    ' fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"' +
    ` aria-hidden="true" focusable="false">${paths}</svg>`
  );
}

export default { ICON_NAMES, ICON_PATHS, hasIcon, icon };
