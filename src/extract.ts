/**
 * Turns a session's messages, as `message.list` returns them, into searchable entries. Plain data in, plain data
 * out: no client and no Solid here, so the tests run it on fixtures.
 */

/** Where a piece of text comes from. */
export type Kind = "user" | "assistant" | "tool" | "shell" | "reasoning" | "system"

export const KINDS: readonly Kind[] = ["user", "assistant", "tool", "shell", "reasoning", "system"]

export interface Entry {
  readonly kind: Kind
  /** The tool's name for `tool`, the command for `shell`. */
  readonly label?: string
  readonly text: string
  /** `text` folded for matching; the same length, so offsets carry over. */
  readonly folded: string
  readonly time: number
  /** Where the text sits in the timeline, by the app's own ids. */
  readonly at: Place
}

/**
 * The app's timeline ids for a piece of text. `part` is the `data-timeline-part-id` the app renders it under:
 * `<message>:text:<n>` and `<message>:reasoning:<n>` for text, the call id for a tool, the message id otherwise.
 * `turn` is the user (or shell) message that starts its turn, which `#message-<turn>` scrolls to.
 */
export interface Place {
  readonly message: string
  readonly part: string
  readonly turn: string
}

/** The longest text one entry keeps: a huge tool output keeps its head and tail. */
export const ENTRY_LIMIT = 64_000

/**
 * Lower-cases and maps ё to е, one UTF-16 unit at a time, so the result has the same length as the input and an
 * offset found in it is an offset in the original text.
 */
export function fold(text: string): string {
  const lower = text.toLowerCase()
  const folded = lower.length === text.length ? lower : foldEach(text)
  return folded.includes("ё") ? folded.replaceAll("ё", "е") : folded
}

function foldEach(text: string): string {
  let out = ""
  for (const unit of text) {
    const lower = unit.toLowerCase()
    out += lower.length === unit.length ? lower : unit
  }
  return out
}

function clip(text: string): string {
  if (text.length <= ENTRY_LIMIT) return text
  const half = ENTRY_LIMIT / 2
  return `${text.slice(0, half)}\n…\n${text.slice(-half)}`
}

function entry(kind: Kind, text: string | undefined, time: number, at: Place, label?: string): Entry[] {
  const trimmed = text?.trim()
  if (!trimmed) return []
  const clipped = clip(trimmed)
  return [{ kind, label, text: clipped, folded: fold(clipped), time, at }]
}

/** Tool input as readable text: string values as they are, the rest as JSON. */
function toolInput(input: unknown): string {
  if (input === undefined || input === null) return ""
  if (typeof input === "string") return input
  if (typeof input !== "object") return String(input)
  return Object.entries(input as Record<string, unknown>)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n")
}

/** The text parts of tool content; files (often base64 images) are left out. */
function toolOutput(content: unknown): string {
  if (!Array.isArray(content)) return ""
  return content
    .flatMap((part) => (part && typeof part === "object" && part.type === "text" && typeof part.text === "string" ? [part.text] : []))
    .join("\n")
}

type Loose = Record<string, any>

/** The searchable entries of one message, in `turn`. Unknown message types give none. */
export function messageEntries(message: Loose, turn = ""): Entry[] {
  const time: number = message?.time?.created ?? 0
  const id: string = message?.id ?? ""
  const own: Place = { message: id, part: id, turn: turn || id }
  switch (message?.type) {
    case "user":
      return entry("user", message.text, time, { ...own, part: `${id}:text:0` })
    case "synthetic":
    case "system":
    case "skill":
      return entry("system", message.text, time, own, message.type === "skill" ? message.name : undefined)
    case "compaction":
      return entry("system", message.summary, time, own, "compaction")
    case "shell":
      return entry("shell", [message.command, message.output?.output].filter(Boolean).join("\n"), time, own, message.command)
    case "assistant": {
      // The app numbers text and reasoning parts per message, empty ones included; tools go by their call id.
      const count = { text: 0, reasoning: 0 }
      return (message.content ?? []).flatMap((part: Loose): Entry[] => {
        if (part?.type === "text" || part?.type === "reasoning") {
          const at = { ...own, part: `${id}:${part.type}:${count[part.type as "text" | "reasoning"]++}` }
          return entry(part.type === "text" ? "assistant" : "reasoning", part.text, time, at)
        }
        if (part?.type === "tool") {
          const state = part.state ?? {}
          const text = [toolInput(state.input), toolOutput(state.content), state.error?.message].filter(Boolean).join("\n")
          return entry("tool", text, part.time?.created ?? time, { ...own, part: String(part.id ?? id) }, part.name)
        }
        return []
      })
    }
    default:
      return []
  }
}

/** All entries of a session: messages oldest first, the parts of a message in their order. */
export function sessionEntries(messages: readonly Loose[]): Entry[] {
  let turn = ""
  return [...messages]
    .sort((a, b) => (a?.time?.created ?? 0) - (b?.time?.created ?? 0))
    .flatMap((message) => {
      // As in the app's timeline, a turn starts at each user message or shell command.
      if (message?.type === "user" || message?.type === "shell") turn = message.id ?? turn
      return messageEntries(message, turn)
    })
}

/**
 * The palette's keywords for a session: its text for a plain substring match, the way the command palette compares
 * commands. Capped, since the palette lower-cases it on every keystroke: user and assistant text first, then tools.
 */
export function keywords(title: string, entries: readonly Entry[], limit = 1_000_000): string {
  const order: Kind[][] = [["user", "assistant", "system"], ["shell", "tool"]]
  const parts: string[] = [title]
  let size = title.length
  for (const kinds of order) {
    for (const item of entries) {
      if (!kinds.includes(item.kind)) continue
      const text = item.label ? `${item.label} ${item.text}` : item.text
      if (size + text.length > limit) return parts.join("\n")
      parts.push(text)
      size += text.length + 1
    }
  }
  return parts.join("\n")
}
