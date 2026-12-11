import { fold, type Entry, type Kind } from "./extract.ts"

/** One indexed session. */
export interface Doc {
  /** `${server}\n${session}`, as `SessionRef.key`. */
  readonly key: string
  readonly server: string
  readonly id: string
  readonly title: string
  readonly foldedTitle: string
  readonly project: string
  readonly directory: string
  readonly updated: number
  readonly entries: readonly Entry[]
}

/** A piece of a snippet; `mark` pieces matched the query. */
export interface Piece {
  readonly text: string
  readonly mark: boolean
}

export interface Hit {
  readonly entry: Entry
  readonly pieces: readonly Piece[]
}

export interface Result {
  readonly doc: Doc
  readonly title: readonly Piece[]
  /** The matching entries, oldest first. */
  readonly hits: readonly Hit[]
  readonly titleMatch: boolean
  /** All entries that matched some term, shown or not. */
  readonly count: number
  /** Matching entries not shown, and whether they hold only some of the terms. */
  readonly rest: number
  readonly partial: boolean
}

/**
 * The query's terms: words split on spaces, or a "quoted phrase" kept whole. Folded like the text, so the match
 * ignores case and ё/е.
 */
export function terms(query: string): string[] {
  const out: string[] = []
  for (const match of query.matchAll(/"([^"]*)"|(\S+)/g)) {
    const term = fold((match[1] ?? match[2] ?? "").trim())
    if (term && !out.includes(term)) out.push(term)
  }
  return out
}

/** Where the terms occur in folded text, as merged [start, end) ranges. */
export function ranges(folded: string, words: readonly string[], from = 0, to = folded.length): [number, number][] {
  const found: [number, number][] = []
  for (const word of words) {
    let at = folded.indexOf(word, from)
    while (at !== -1 && at < to) {
      found.push([at, Math.min(at + word.length, to)])
      at = folded.indexOf(word, at + word.length)
    }
  }
  found.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const range of found) {
    const last = merged.at(-1)
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([range[0], range[1]])
  }
  return merged
}

const space = (text: string) => text.replace(/\s+/g, " ")

/** Splits text into marked and plain pieces along the ranges, which are relative to `offset`. */
export function pieces(text: string, marks: readonly [number, number][], offset = 0): Piece[] {
  const out: Piece[] = []
  let at = 0
  for (const [start, end] of marks) {
    if (start - offset > at) out.push({ text: space(text.slice(at, start - offset)), mark: false })
    out.push({ text: space(text.slice(start - offset, end - offset)), mark: true })
    at = end - offset
  }
  if (at < text.length) out.push({ text: space(text.slice(at)), mark: false })
  return out
}

/** The part of an entry around the first match, `radius` characters each side, cut at spaces where it can. */
export function snippet(entry: Entry, words: readonly string[], radius = 120): Piece[] {
  const first = ranges(entry.folded, words)[0]
  if (!first) return pieces(entry.text.slice(0, radius * 2), [])
  let start = Math.max(0, first[0] - radius)
  let end = Math.min(entry.text.length, first[1] + radius)
  if (start > 0) {
    const cut = entry.text.indexOf(" ", start)
    if (cut !== -1 && cut < first[0]) start = cut + 1
  }
  if (end < entry.text.length) {
    const cut = entry.text.lastIndexOf(" ", end)
    if (cut > first[1]) end = cut
  }
  const out = pieces(entry.text.slice(start, end), ranges(entry.folded, words, start, end), start)
  if (start > 0) out.unshift({ text: "…", mark: false })
  if (end < entry.text.length) out.push({ text: "…", mark: false })
  return out
}

export interface SearchOptions {
  readonly kinds: ReadonlySet<Kind>
  /** Only sessions of this project directory; all when undefined. */
  readonly directory?: string
  /** Snippets per session; the rest is counted. Defaults to 200. */
  readonly snippets?: number
}

/**
 * The sessions where every term occurs, in the title or in entries of the chosen kinds. Sessions with the whole query
 * in one entry or in the title come first, then by hit count, then the newest.
 */
export function search(docs: Iterable<Doc>, query: string, options: SearchOptions): Result[] {
  const words = terms(query)
  if (words.length === 0) return []
  const scored: { result: Result; score: number }[] = []
  for (const doc of docs) {
    if (options.directory !== undefined && doc.directory !== options.directory) continue
    const seen = new Set(words.filter((word) => doc.foldedTitle.includes(word)))
    const matching: Entry[] = []
    let whole = 0
    for (const entry of doc.entries) {
      if (!options.kinds.has(entry.kind)) continue
      let any = false
      let all = true
      for (const word of words) {
        if (entry.folded.includes(word)) {
          any = true
          seen.add(word)
        } else all = false
      }
      if (any) matching.push(entry)
      if (all) whole++
    }
    if (seen.size < words.length) continue
    const titleMatch = words.every((word) => doc.foldedTitle.includes(word))
    // Entries with the whole query first, so the snippet budget goes to them.
    const best = matching.filter((entry) => words.every((word) => entry.folded.includes(word)))
    const shown = (best.length > 0 ? best : matching).slice(0, options.snippets ?? 200)
    scored.push({
      score: (titleMatch ? 1_000_000 : 0) + whole * 1000 + matching.length,
      result: {
        doc,
        titleMatch,
        count: matching.length,
        rest: matching.length - shown.length,
        partial: best.length > 0,
        title: pieces(doc.title, ranges(doc.foldedTitle, words)),
        hits: shown.map((entry) => ({ entry, pieces: snippet(entry, words) })),
      },
    })
  }
  return scored
    .sort((a, b) => b.score - a.score || b.result.doc.updated - a.result.doc.updated)
    .map((item) => item.result)
}
