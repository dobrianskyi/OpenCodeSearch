import { Schema } from "effect"
import { createEffect, getOwner, onCleanup, runWithOwner } from "solid-js"
import { Command, createKeyed, Plugin, Store, Style, TitlebarItem, type DialogHandle, type ServerRef } from "@opencode/plugin/gui"
import { KINDS, type Entry, type Kind } from "./extract"
import { createIndex } from "./indexer"
import { terms, type Doc } from "./search"
import { reveal } from "./reveal"
import { STYLE, TITLEBAR_TITLE } from "./style"
import { SearchView } from "./view"

const DEFAULT_KINDS: Kind[] = ["user", "assistant", "tool", "shell", "system"]

const definition = Plugin.define({
  stores: {
    prefs: Store.global(Schema.Struct({ kinds: Schema.Array(Schema.String), titlebar: Schema.Boolean }), {
      kinds: DEFAULT_KINDS,
      titlebar: true,
    }),
  },
})

export default Plugin.define({
  ...definition,
  setup(ctx) {
    const owner = getOwner()
    const prefs = ctx.stores.prefs
    const kinds = (): Kind[] => {
      const known = prefs.value.kinds.filter((kind): kind is Kind => (KINDS as readonly string[]).includes(kind))
      return known.length > 0 ? known : DEFAULT_KINDS
    }

    const servers = () =>
      ctx.servers
        .list()
        .map((id) => ctx.servers.get(id))
        .filter((server): server is ServerRef => !!server && server.compatible)
    const index = createIndex(servers, ctx.signal)

    // Index as soon as the app lists its servers, and again when that list changes.
    createKeyed(
      () => servers().map((server) => server.id).join("\n") || undefined,
      () => void index.refresh(),
    )

    // One reveal at a time: opening another place stops the one before.
    let revealing: AbortController | undefined
    ctx.signal.addEventListener("abort", () => revealing?.abort())
    const open = (doc: Doc, entry?: Entry, query = "") => {
      revealing?.abort()
      ctx.tabs.open({ server: doc.server, id: doc.id }, { focus: true })
      if (!entry) return
      const controller = (revealing = new AbortController())
      const host = { current: () => ctx.sessions.current()?.id, run: (command: string) => ctx.commands.run(command) }
      void reveal({ session: doc.id, entry, entries: doc.entries, words: terms(query) }, query, host, controller.signal).catch(
        (cause) => console.warn("[opencode-search] reveal failed", cause),
      )
    }

    let query = ""
    let dialog: DialogHandle | undefined
    const show = (initial?: string) => {
      if (initial !== undefined) query = initial
      void index.refresh()
      if (dialog) return
      dialog = ctx.dialogs.open((handle) => {
        // Escape and a click outside close the dialog too; its content unmounts either way.
        onCleanup(() => {
          if (dialog === handle) dialog = undefined
        })
        const close = () => handle.close()
        return (
          <ctx.ui.Dialog title="Search session text" size="x-large">
            <SearchView
              ctx={ctx}
              index={index}
              query={query}
              onQuery={(value) => (query = value)}
              kinds={kinds()}
              onKinds={(next) => prefs.update((draft) => void (draft.kinds = next))}
              open={(doc, entry, query) => {
                close()
                open(doc, entry, query)
              }}
            />
          </ctx.ui.Dialog>
        )
      })
    }

    ctx.add(Style, STYLE)

    ctx.add(Command, () => ({
      id: "open",
      title: "Search session text",
      description: "Full-text search in the messages, replies and tool output of the sessions in the sidebar",
      keywords: "search find text full-text sessions grep поиск",
      group: "Search",
      bind: "mod+shift+k",
      slash: { name: "search", arguments: true as const },
      run: (input) => show(input?.trim() || undefined),
    }))

    ctx.add(Command, () => ({
      id: "titlebar",
      title: prefs.value.titlebar ? "Search session text: hide titlebar button" : "Search session text: show titlebar button",
      group: "Search",
      run: () => prefs.update((draft) => void (draft.titlebar = !draft.titlebar)),
    }))

    ctx.add(TitlebarItem, () =>
      prefs.value.titlebar
        ? { id: "open", label: "Search", title: TITLEBAR_TITLE, icon: "magnifying-glass" as const, run: () => show() }
        : undefined,
    )

    // Each listed session is also a palette entry whose keywords hold its text: the palette ("Search everything")
    // matches commands by substring, so typing a task number there finds the session that mentions it.
    const entries = new Map<string, () => void>()
    createEffect(() => {
      const docs = index.docs()
      for (const [key, remove] of entries) {
        if (docs.has(key)) continue
        remove()
        entries.delete(key)
      }
      for (const key of docs.keys()) {
        if (entries.has(key)) continue
        const remove = runWithOwner(owner, () =>
          ctx.add(Command, () => {
            const doc = index.docs().get(key)
            if (!doc) return undefined
            return {
              id: `session-${doc.server === "sidecar" ? "" : `${encodeURIComponent(doc.server)}-`}${doc.id}`,
              title: doc.title,
              description: [doc.project, "found in session text"].filter(Boolean).join(" · "),
              keywords: index.keywords(key),
              group: "Sessions: full text",
              run: () => open(doc),
            }
          }),
        )
        if (remove) entries.set(key, remove)
      }
    })
  },
})
