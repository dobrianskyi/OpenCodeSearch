import { fold, type Entry, type Place } from "./extract.ts"
import { phrase } from "./search.ts"

/**
 * Scrolls the open session's timeline to a piece of text and highlights it.
 *
 * The plugin API cannot scroll the timeline, so this leans on what the app renders and does nothing where that is
 * missing; the session is open either way:
 * - Text of user messages and replies goes through the app's own find bar (`session.search`, Ctrl+F in a session):
 *   it stops the timeline following new output, loads history, scrolls to the part and highlights the match. The bar
 *   stays open, so Enter walks on to the next match.
 * - Tool calls, terminal output and reasoning are not in that bar's index. For them the timeline is scrolled here:
 *   older turns load through `#message-<turn>`, which the app follows as a message link, and the part is found by its
 *   `data-timeline-part-id`. Highlights use the CSS Custom Highlight API, so the DOM stays untouched.
 * Every step logs to the window console (`renderer.log` of the desktop app), prefixed `[opencode-search]`.
 */

/** The `::highlight()` name of this plugin's matches; the style draws it. */
export const HIGHLIGHT = "ocs-hit"
/** The attribute set on the part while it flashes. */
export const FLASH = "data-ocs-flash"
/** The app's find bar: its highlight of the active match, and its field. */
const ACTIVE = "timeline-search-hit-active"
const FIND_INPUT = '[data-component="timeline-search-bar"] input'
const VIEWPORT = '[data-slot="session-timeline-scroll"] > .scroll-view__viewport'

const log = (message: string, data?: unknown) =>
  console.info(`[opencode-search] ${message}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`)
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function until<T>(read: () => T | undefined | null | false, timeout: number, signal: AbortSignal): Promise<T | undefined> {
  const end = Date.now() + timeout
  for (;;) {
    if (signal.aborted) return undefined
    const value = read()
    if (value) return value
    if (Date.now() > end) return undefined
    await sleep(60)
  }
}

/** The visible element for a selector; hidden cached timelines can hold one too. */
function visible<E extends Element = HTMLElement>(selector: string): E | undefined {
  for (const element of document.querySelectorAll<E>(selector)) if (element.getClientRects().length > 0) return element
  return undefined
}

const part = (at: Place) => visible(`[data-timeline-part-id="${CSS.escape(at.part)}"]`)
const turn = (at: Place) =>
  visible(`[id="${CSS.escape(`message-${at.turn}`)}"]`) ?? visible(`[data-message-id="${CSS.escape(at.turn)}"]`)

/** Ranges of the words in the element's text, compared as the search does: case and ё folded. */
export function ranges(root: Node, words: readonly string[]): Range[] {
  const found: Range[] = []
  if (words.length === 0) return found
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = fold(node.nodeValue ?? "")
    for (const word of words) {
      for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) {
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + word.length)
        found.push(range)
      }
    }
  }
  return found.sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b))
}

const highlights = () => (typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : undefined)

/** The timeline part the app's find bar has active, by its `data-timeline-part-id`. */
function activePart(): string | undefined {
  for (const range of highlights()?.get(ACTIVE) ?? []) {
    if (!(range instanceof Range)) continue
    const node = range.startContainer
    const root = node.getRootNode()
    const element = root instanceof ShadowRoot ? root.host : node.parentElement
    const id = element?.closest("[data-timeline-part-id]")?.getAttribute("data-timeline-part-id")
    if (id) return id
  }
  return undefined
}

let clear: (() => void) | undefined

/** Removes the highlight and the flash of the last reveal. */
export function unmark() {
  clear?.()
  clear = undefined
}

export interface Target {
  /** The session's id; the reveal stops once another session shows. */
  readonly session: string
  readonly entry: Entry
  /** The session's entries, oldest first, to count the find bar's matches before this one. */
  readonly entries: readonly Entry[]
  /** Folded query terms. */
  readonly words: readonly string[]
}

export interface Host {
  /** The routed session's id, as `ctx.sessions.current()?.id`. */
  current(): string | undefined
  /** Runs an app command, as `ctx.commands.run`. */
  run(command: string): boolean
}

/** The text to put in the find bar: the query where the entry holds it whole, else its longest term there. */
export function needle(entry: Entry, words: readonly string[], query: string): string | undefined {
  const whole = phrase(query)
  const term = whole && entry.folded.includes(whole) ? whole : [...words].sort((a, b) => b.length - a.length).find((word) => entry.folded.includes(word))
  if (!term) return undefined
  const at = entry.folded.indexOf(term)
  // The original letters (ё stays ё): the find bar lower-cases but does not fold.
  return entry.text.slice(at, at + term.length)
}

/**
 * How many find-bar matches come before the entry's first one: the bar lists every occurrence in the text of user
 * messages and replies, oldest first, as `entries` holds them.
 */
export function findIndex(entries: readonly Entry[], entry: Entry, text: string): number {
  const lower = text.toLowerCase()
  let count = 0
  for (const item of entries) {
    if (item === entry) return count
    if (item.kind !== "user" && item.kind !== "assistant") continue
    const haystack = item.text.toLowerCase()
    for (let at = haystack.indexOf(lower); at !== -1; at = haystack.indexOf(lower, at + lower.length)) count++
  }
  return count
}

function press(input: HTMLInputElement, key: string) {
  input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
}

/** Reveals a user message or reply through the app's find bar. */
async function viaFind(target: Target, text: string, host: Host, signal: AbortSignal): Promise<boolean> {
  if (!host.run("session.search")) {
    log("find bar: command session.search is not available")
    return false
  }
  const input = await until(() => visible<HTMLInputElement>(FIND_INPUT), 2000, signal)
  if (!input) {
    log("find bar: field not found", FIND_INPUT)
    return false
  }
  // Set the value as typing does, so the app's input handler reads it.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text)
  input.dispatchEvent(new Event("input", { bubbles: true }))
  const first = await until(activePart, 4000, signal)
  log("find bar: first match", { text, part: first, want: target.entry.at.part })
  if (!first) return false
  if (first === target.entry.at.part) return true

  // Jump straight to the expected match, then walk a few steps either way in case the counts differ.
  const skip = findIndex(target.entries, target.entry, text)
  for (let step = 0; step < skip; step++) press(input, "Enter")
  if (skip > 0) await until(() => activePart() !== first && activePart(), 3000, signal)
  for (let step = 0; step < 12; step++) {
    const now = activePart()
    if (now === target.entry.at.part) {
      log("find bar: reached", { skip, extra: step })
      return true
    }
    press(input, "Enter")
    await until(() => activePart() !== now && activePart(), 1500, signal)
  }
  log("find bar: match not reached", { skip, active: activePart() })
  return false
}

/** Makes sure the turn is in the timeline: an older one loads through `#message-<turn>`, as a message link does. */
async function load(at: Place, signal: AbortSignal) {
  if (part(at) || turn(at)) return
  const hash = `#message-${at.turn}`
  if (location.hash === hash) history.replaceState(history.state, "", location.pathname + location.search)
  location.hash = hash
  const loaded = await until(() => part(at) ?? turn(at), 10_000, signal)
  log("loaded the turn through the URL hash", { hash, found: !!loaded })
}

/** Scrolls the timeline to a part itself: for tools, terminal output, reasoning, and when the find bar fails. */
async function viaScroll(target: Target, query: string, here: () => boolean, signal: AbortSignal): Promise<boolean> {
  const at = target.entry.at
  if (!here() || signal.aborted) return false
  const element = part(at) ?? turn(at)
  if (!element) {
    log("scroll: part not found", at)
    return false
  }
  const wanted = phrase(query)
  const marks = (wanted.includes(" ") && ranges(element, [wanted]).length > 0 ? ranges(element, [wanted]) : ranges(element, target.words))
  const anchor = marks[0]?.startContainer.parentElement ?? element
  const viewport = anchor.closest<HTMLElement>(VIEWPORT) ?? visible(VIEWPORT)

  // A wheel turn up stops the timeline following new output, as the user's own scroll does.
  viewport?.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true }))
  const place = () => {
    if (!viewport) return anchor.scrollIntoView({ block: "center" })
    const top = anchor.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop
    viewport.scrollTo({ top: Math.max(0, top - viewport.clientHeight / 3) })
  }
  place()
  if (marks.length > 0) highlights()?.set(HIGHLIGHT, new Highlight(...marks))
  element.setAttribute(FLASH, "")
  const flash = setTimeout(() => element.removeAttribute(FLASH), 1800)
  const fade = setTimeout(unmark, 20_000)
  clear = () => {
    clearTimeout(flash)
    clearTimeout(fade)
    element.removeAttribute(FLASH)
    highlights()?.delete(HIGHLIGHT)
  }
  // The app may still restore its own position or follow the end; hold the place for a moment.
  for (let step = 0; step < 8 && here() && !signal.aborted; step++) {
    await sleep(200)
    const rect = anchor.getBoundingClientRect()
    const box = viewport?.getBoundingClientRect()
    if (anchor.isConnected && box && (rect.bottom < box.top || rect.top > box.bottom)) place()
  }
  log("scroll: done", { part: at.part, marks: marks.length, viewport: !!viewport })
  return true
}

/**
 * Reveals the target in the session that is opening. Returns whether it found the place; on false the session is
 * simply open where the app put it.
 */
export async function reveal(target: Target, query: string, host: Host, signal: AbortSignal): Promise<boolean> {
  unmark()
  const here = () => host.current() === target.session
  log("reveal", { session: target.session, kind: target.entry.kind, at: target.entry.at })
  if (!(await until(here, 8000, signal))) {
    log("the session did not open")
    return false
  }
  // Let the timeline render its rows first.
  const rows = await until(() => part(target.entry.at) ?? turn(target.entry.at) ?? visible("[data-message-id]"), 5000, signal)
  log("timeline", { rows: !!rows, part: !!part(target.entry.at), turn: !!turn(target.entry.at) })
  await sleep(200)
  await load(target.entry.at, signal)
  if (!here() || signal.aborted) return false

  const kind = target.entry.kind
  if (kind === "user" || kind === "assistant") {
    const text = needle(target.entry, target.words, query)
    if (text && (await viaFind(target, text, host, signal))) return true
  }
  return viaScroll(target, query, here, signal)
}
