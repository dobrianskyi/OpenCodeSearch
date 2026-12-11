import { fold, type Place } from "./extract"

/**
 * Scrolls the open session's timeline to a piece of text and highlights the query in it.
 *
 * The plugin API has no way to scroll the timeline, so this leans on what the app renders, and does nothing where
 * that is missing:
 * - every timeline part carries `data-timeline-part-id`, and every row `data-message-id` with its turn's id;
 * - the app follows `#message-<turn>` in the URL: it loads older history until that turn shows and scrolls to it.
 * Highlights use the CSS Custom Highlight API, as the app's own find bar does, so the DOM stays untouched.
 */

/** The `::highlight()` name of the matches; the style draws it. */
export const HIGHLIGHT = "ocs-hit"
/** The attribute set on the part while it flashes. */
export const FLASH = "data-ocs-flash"

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function until<T>(read: () => T | undefined | null | false, timeout: number, signal: AbortSignal): Promise<T | undefined> {
  const end = Date.now() + timeout
  for (;;) {
    if (signal.aborted) return undefined
    const value = read()
    if (value) return value
    if (Date.now() > end) return undefined
    await sleep(80)
  }
}

/** The visible element of a timeline id; hidden cached timelines can hold one too. */
function visible(selector: string): HTMLElement | undefined {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) if (element.getClientRects().length > 0) return element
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

function inView(element: Element): boolean {
  const rect = element.getBoundingClientRect()
  return rect.bottom > 0 && rect.top < window.innerHeight && rect.height + rect.width > 0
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
  readonly at: Place
  /** Folded query terms to highlight. */
  readonly words: readonly string[]
}

/**
 * Reveals the target in the session that is opening. Returns whether it found the place; on false the session is
 * simply open where the app put it.
 *
 * @param current - The routed session's id, as `ctx.sessions.current()?.id`.
 */
export async function reveal(target: Target, current: () => string | undefined, signal: AbortSignal): Promise<boolean> {
  unmark()
  const here = () => current() === target.session
  if (!(await until(here, 8000, signal))) return false
  // Let the timeline render its rows before deciding whether the turn is loaded.
  await until(() => part(target.at) ?? turn(target.at) ?? visible("[data-message-id]"), 4000, signal)
  if (!here()) return false

  if (!part(target.at) && !turn(target.at)) {
    // An older turn: ask the app to load and show it, as a `#message-…` link does.
    const hash = `#message-${target.at.turn}`
    if (location.hash === hash) history.replaceState(history.state, "", location.pathname + location.search)
    location.hash = hash
    await until(() => part(target.at) ?? turn(target.at), 10_000, signal)
  }
  // The app restores its own scroll position as the session opens; scroll after it.
  await sleep(250)
  if (!here() || signal.aborted) return false

  const place = (): { element: HTMLElement; marks: Range[] } | undefined => {
    const element = part(target.at) ?? turn(target.at)
    return element ? { element, marks: ranges(element, target.words) } : undefined
  }
  const found = place()
  if (!found) return false

  const scroll = ({ element, marks }: { element: HTMLElement; marks: Range[] }) => {
    const anchor = marks[0]?.startContainer.parentElement ?? element
    anchor.scrollIntoView({ block: "center", behavior: "smooth" })
    return anchor
  }
  const highlights = typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : undefined
  if (found.marks.length > 0) highlights?.set(HIGHLIGHT, new Highlight(...found.marks))
  found.element.setAttribute(FLASH, "")
  let anchor = scroll(found)

  const flash = setTimeout(() => found.element.removeAttribute(FLASH), 1800)
  const fade = setTimeout(unmark, 20_000)
  clear = () => {
    clearTimeout(flash)
    clearTimeout(fade)
    found.element.removeAttribute(FLASH)
    highlights?.delete(HIGHLIGHT)
  }

  // A late layout pass (images, code blocks, the app's own restore) can move it away once more.
  await sleep(900)
  if (here() && !signal.aborted && anchor.isConnected && !inView(anchor)) anchor = scroll(place() ?? found)
  return true
}
