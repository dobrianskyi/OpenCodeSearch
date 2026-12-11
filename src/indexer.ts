import { createSignal, onCleanup, type Accessor } from "solid-js"
import type { ServerRef } from "@opencode/plugin/gui"
import { fold, keywords, sessionEntries } from "./extract"
import type { Doc } from "./search"

/** The server pages hold at most this many items. */
const PAGE = 50
/** Sessions read at once. */
const PARALLEL = 4
/** Events that change what a session says or whether it is listed. Deltas are left out: their end event follows. */
const EVENTS = new Set([
  "session.created",
  "session.renamed",
  "session.archived",
  "session.unarchived",
  "session.deleted",
  "session.moved",
  "session.idle",
  "session.synthetic",
  "session.shell.ended",
  "session.compaction.ended",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.revert.committed",
])

export interface Progress {
  readonly done: number
  readonly total: number
}

export interface SessionIndex {
  /** The indexed sessions by `Doc.key`. Reactive. */
  readonly docs: Accessor<ReadonlyMap<string, Doc>>
  /** The palette keywords of each session, by `Doc.key`. */
  keywords(key: string): string
  /** Sessions read so far in the running pass; undefined when idle. Reactive. */
  readonly progress: Accessor<Progress | undefined>
  /** The last failure, cleared by a pass that succeeds. Reactive. */
  readonly error: Accessor<string | undefined>
  /** Reads the sessions that changed since the last pass. A call during a pass runs one more after it. */
  refresh(): Promise<void>
}

type Session = { id: string; projectID: string; title?: string; time: { updated: number }; parentID?: string }
type Project = { id: string; canonical?: string; worktree?: string; name?: string }

const base = (path: string) => path.replace(/\/+$/, "").split("/").at(-1) || path

async function pages<T>(read: (cursor: string | undefined) => Promise<{ data: T[]; cursor?: { next?: string | null } }>) {
  const items: T[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  for (;;) {
    const page = await read(cursor)
    items.push(...page.data)
    const next = page.cursor?.next ?? undefined
    // The server returns a next cursor on the last page too; a short page ends the list.
    if (page.data.length < PAGE || !next || seen.has(next)) return items
    seen.add(next)
    cursor = next
  }
}

async function parallel<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>) {
  let at = 0
  const worker = async () => {
    while (at < items.length) await run(items[at++]!)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

/**
 * Indexes the sessions the sidebar lists: no subagent sessions, nothing archived, only projects the server still
 * lists. Reads every message once, then only sessions whose `time.updated` moved or that an event named.
 * Call under an owner: the event listeners end with it.
 */
export function createIndex(servers: Accessor<readonly ServerRef[]>, signal: AbortSignal): SessionIndex {
  const [docs, setDocs] = createSignal<ReadonlyMap<string, Doc>>(new Map())
  const [progress, setProgress] = createSignal<Progress>()
  const [error, setError] = createSignal<string>()
  const words = new Map<string, string>()
  const dirty = new Set<string>()
  let running: Promise<void> | undefined
  let again = false

  const read = async (server: ServerRef, session: Session, project: Project | undefined): Promise<Doc> => {
    const messages = await pages((cursor) =>
      server.client.message.list({ sessionID: session.id, limit: PAGE, cursor }, { signal }) as Promise<{
        data: Record<string, unknown>[]
        cursor?: { next?: string | null }
      }>,
    )
    const title = session.title?.trim() || "Без названия"
    const directory = project?.canonical ?? project?.worktree ?? ""
    const entries = sessionEntries(messages)
    const key = `${server.id}\n${session.id}`
    words.set(key, keywords(title, entries))
    return {
      key,
      server: server.id,
      id: session.id,
      title,
      foldedTitle: fold(title),
      project: project?.name || (directory ? base(directory) : ""),
      directory,
      updated: session.time.updated,
      entries,
    }
  }

  const pass = async () => {
    const next = new Map<string, Doc>()
    const failures: string[] = []
    const todo: { server: ServerRef; session: Session; project: Project | undefined }[] = []
    for (const server of servers()) {
      try {
        const projects = (await server.client.project.list({ archived: false }, { signal })) as Project[]
        const known = new Map(projects.map((project) => [project.id, project]))
        const sessions = await pages((cursor) =>
          server.client.session.list({ parentID: null, archived: false, limit: PAGE, cursor }, { signal }) as Promise<{
            data: Session[]
            cursor?: { next?: string | null }
          }>,
        )
        for (const session of sessions) {
          if (session.parentID) continue
          const project = known.get(session.projectID)
          if (known.size > 0 && !project) continue
          const key = `${server.id}\n${session.id}`
          const cached = docs().get(key)
          if (cached && cached.updated === session.time.updated && !dirty.has(key)) next.set(key, cached)
          else todo.push({ server, session, project })
        }
      } catch (cause) {
        if (signal.aborted) return
        failures.push(`${server.name}: ${cause instanceof Error ? cause.message : String(cause)}`)
        // Keep what this server had, rather than dropping its sessions over a failed read.
        for (const [key, doc] of docs()) if (doc.server === server.id) next.set(key, doc)
      }
    }
    let done = 0
    setProgress({ done, total: todo.length })
    // Show what is cached at once; changed sessions join as they arrive.
    setDocs(new Map(next))
    await parallel(todo, PARALLEL, async ({ server, session, project }) => {
      const key = `${server.id}\n${session.id}`
      dirty.delete(key)
      try {
        const doc = await read(server, session, project)
        next.set(key, doc)
      } catch (cause) {
        if (signal.aborted) return
        failures.push(`${session.title ?? session.id}: ${cause instanceof Error ? cause.message : String(cause)}`)
        const cached = docs().get(key)
        if (cached) next.set(key, cached)
      }
      setProgress({ done: ++done, total: todo.length })
      setDocs(new Map(next))
    })
    for (const key of words.keys()) if (!next.has(key)) words.delete(key)
    setError(failures.length > 0 ? failures.join("\n") : undefined)
  }

  const refresh = (): Promise<void> => {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      try {
        do {
          again = false
          await pass()
        } while (again && !signal.aborted)
      } finally {
        running = undefined
        setProgress(undefined)
      }
    })()
    return running
  }

  // Events name the session that changed; refresh a moment after the last one, as a reply streams many.
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void refresh(), 1500)
  }
  // A restarted server gets a new `data` under the same id; listen to each one once.
  const listening = new Map<string, { data: ServerRef["data"]; stop: () => void }>()
  const listen = () => {
    for (const server of servers()) {
      const data = server.data
      const known = listening.get(server.id)
      if (known?.data === data) continue
      known?.stop()
      try {
        const stop = data.listen(({ name, details }) => {
          if (!EVENTS.has(name)) return
          const id = (details as { data?: { sessionID?: string } }).data?.sessionID
          if (id) {
            let root = id
            try {
              root = data.session.root(id) || id
            } catch {}
            dirty.add(`${server.id}\n${root}`)
          }
          schedule()
        })
        listening.set(server.id, { data, stop })
      } catch {}
    }
  }
  listen()
  onCleanup(() => {
    clearTimeout(timer)
    for (const { stop } of listening.values()) stop()
  })

  return {
    docs,
    keywords: (key) => words.get(key) ?? "",
    progress,
    error,
    refresh: async () => {
      listen()
      await refresh()
    },
  }
}
