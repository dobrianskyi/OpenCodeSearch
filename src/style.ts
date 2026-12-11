/** Class prefix of every element the plugin renders. */
export const P = "ocs"

/** The titlebar item's accessible name; the style below finds the item by it. */
export const TITLEBAR_TITLE = "Search session text"

const v = (name: string, fallback: string) => `var(--v2-${name}, ${fallback})`

const text = v("text-text-base", "#ededed")
const muted = v("text-text-muted", "#a0a0a0")
const faint = v("text-text-faint", "#707070")
const border = v("border-border-muted", "#2a2a2a")
const hover = v("overlay-simple-overlay-hover", "rgba(255,255,255,.05)")
const pressed = v("overlay-simple-overlay-pressed", "rgba(255,255,255,.09)")
const accent = v("text-text-accent", "#7aa2ff")
const mono = v("font-family-code", "ui-monospace, monospace")

export const STYLE = `
/* The host draws titlebar items as its accent-blue update pill; draw ours like the neighbouring titlebar buttons. */
[data-slot="titlebar-update"]:has(> button[aria-label="${TITLEBAR_TITLE}"]) { background: transparent; }
[data-slot="titlebar-update"] > button[aria-label="${TITLEBAR_TITLE}"] { color: ${faint}; }
[data-slot="titlebar-update"] > button[aria-label="${TITLEBAR_TITLE}"]:hover,
[data-slot="titlebar-update"] > button[aria-label="${TITLEBAR_TITLE}"]:focus-visible { color: ${text}; background: ${hover}; }
[data-slot="titlebar-update"] > button[aria-label="${TITLEBAR_TITLE}"] [data-slot="titlebar-update-label"] { color: inherit; }
.${P} { display: flex; flex-direction: column; gap: 10px; height: min(520px, 68vh); min-height: 0; color: ${text}; font-size: 13px; }
.${P}-bar { display: flex; align-items: center; gap: 8px; }
.${P}-bar > :first-child { flex: 1; min-width: 0; }
.${P}-filters { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.${P}-chip { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px; border-radius: 999px;
  border: 1px solid ${border}; color: ${muted}; font-size: 12px; cursor: pointer; user-select: none; transition: background .12s, color .12s, border-color .12s; }
.${P}-chip:hover { background: ${hover}; color: ${text}; }
.${P}-chip[aria-pressed="true"] { color: ${text}; border-color: ${v("border-border-strong", "#555")}; background: ${pressed}; }
.${P}-chip:focus-visible { outline: 2px solid ${v("border-border-focus", "#7aa2ff")}; outline-offset: 1px; }
.${P}-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.${P}-spacer { flex: 1; }
.${P}-status { display: inline-flex; align-items: center; gap: 6px; color: ${faint}; font-size: 12px; white-space: nowrap; }
.${P}-status[data-error] { color: ${v("state-fg-danger", "#e5484d")}; cursor: help; }
.${P}-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(240px, 34%) 1fr; border: 1px solid ${border};
  border-radius: 10px; overflow: hidden; background: ${v("background-bg-layer-01", "rgba(255,255,255,.02)")}; }
.${P}-list, .${P}-detail { overflow-y: auto; min-height: 0; overscroll-behavior: contain; }
.${P}-list { border-inline-end: 1px solid ${border}; padding: 4px; }
.${P}-row { display: flex; flex-direction: column; gap: 3px; width: 100%; padding: 8px 10px; border-radius: 7px; text-align: start; cursor: pointer; }
.${P}-row:hover { background: ${hover}; }
.${P}-row[aria-selected="true"] { background: ${pressed}; box-shadow: inset 2px 0 0 ${accent}; }
.${P}-row-title { font-weight: 500; line-height: 1.35; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.${P}-row-meta { display: flex; gap: 6px; align-items: center; color: ${faint}; font-size: 11.5px; overflow: hidden; white-space: nowrap; }
.${P}-row-meta > span:first-child { overflow: hidden; text-overflow: ellipsis; }
.${P}-count { margin-inline-start: auto; flex: none; padding: 0 6px; border-radius: 999px; background: ${hover}; color: ${muted}; font-variant-numeric: tabular-nums; }
.${P}-detail { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.${P}-head { display: flex; align-items: flex-start; gap: 10px; padding-bottom: 8px; border-bottom: 1px solid ${border}; }
.${P}-head-text { flex: 1; min-width: 0; }
.${P}-head-title { font-size: 14px; font-weight: 600; line-height: 1.35; }
.${P}-head-meta { color: ${faint}; font-size: 12px; margin-top: 2px; }
.${P}-hit { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border-radius: 8px; border: 1px solid ${border}; cursor: pointer; }
.${P}-hit:hover { background: ${hover}; }
.${P}-hit-meta { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: ${faint}; }
.${P}-kind { display: inline-flex; align-items: center; gap: 5px; color: ${muted}; font-weight: 500; }
.${P}-label { font-family: ${mono}; color: ${muted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 50%; }
.${P}-snippet { line-height: 1.5; word-break: break-word; color: ${muted}; }
.${P}-snippet[data-code] { font-family: ${mono}; font-size: 12px; }
.${P} mark { background: ${v("state-bg-warning", "rgba(255,197,61,.22)")}; color: ${text}; border-radius: 3px; padding: 0 1px;
  box-shadow: 0 0 0 1px ${v("state-border-warning", "rgba(255,197,61,.45)")}; }
.${P}-more { color: ${faint}; font-size: 12px; padding: 2px 4px; }
.${P}-empty { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  padding: 24px; text-align: center; color: ${muted}; grid-column: 1 / -1; }
.${P}-empty strong { color: ${text}; font-size: 14px; font-weight: 500; }
.${P}-empty p { max-width: 440px; line-height: 1.5; margin: 0; }
.${P}-foot { display: flex; align-items: center; gap: 14px; color: ${faint}; font-size: 12px; }
::highlight(ocs-hit) { background-color: ${v("state-bg-warning", "rgba(255,197,61,.28)")}; color: ${text}; }
[data-ocs-flash] { animation: ${P}-flash 1.8s ease-out; border-radius: 8px; }
@keyframes ${P}-flash {
  0%, 35% { box-shadow: 0 0 0 2px ${v("state-border-warning", "rgba(255,197,61,.6)")}; background-color: ${v("state-bg-warning", "rgba(255,197,61,.12)")}; }
  100% { box-shadow: 0 0 0 2px transparent; background-color: transparent; }
}
.${P}-foot kbd { font-family: inherit; padding: 1px 5px; border-radius: 4px; border: 1px solid ${border}; color: ${muted}; font-size: 11px; }
`

/** The dot color of each kind of text. */
export const KIND_COLOR: Record<string, string> = {
  user: v("state-fg-info", "#3b9eff"),
  assistant: v("state-fg-success", "#46a758"),
  tool: v("state-fg-warning", "#ffb224"),
  shell: v("text-text-code-accent", "#c792ea"),
  reasoning: v("text-text-faint", "#777"),
  system: v("text-text-muted", "#999"),
}
