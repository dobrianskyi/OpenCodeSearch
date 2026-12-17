const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { KINDS, fold, messageEntries } = require("./extract.ts");
const { terms, phrase, rank, ranges, pieces, snippet, spaced } = require("./search.ts");

const PAGE = 50;
// Rune stops a plugin that runs 250 ms without awaiting: long work yields to the frame every SLICE ms.
const SLICE = 30;
const SNIPPETS = 40;
const labels = { user: "You", assistant: "Assistant", tool: "Tools", shell: "Terminal", reasoning: "Reasoning", system: "System" };
const icons = { user: "kind-user", assistant: "kind-assistant", tool: "kind-tool", shell: "kind-shell", reasoning: "kind-reasoning", system: "kind-system" };
const tones = { user: "text-interactive", assistant: "accent", tool: "status-warning", shell: "status-success", reasoning: "status-info", system: "icon-weak" };
const log = (...args) => console.log("[opencode-search]", ...args);

module.exports = plugin.defineWindow((ctx) => {
    const server = ctx.GetService("Server");
    const servers = ctx.GetService("Servers");
    const tabs = ctx.GetService("Tabs");
    const timeline = ctx.GetService("Timeline");
    const dialog = ctx.GetService("Dialog");
    const toast = ctx.GetService("Toast");
    const commands = ctx.GetService("Commands");
    const composer = ctx.GetService("Composer");
    const keepFind = ctx.GetService("Store").Value("keepFind", true);
    const system = ctx.GetService("System");
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const sources = ctx.GetService("Store").Value("sources", KINDS.filter((kind) => kind !== "reasoning"));
    const editor = ctx.CreateEditor("");
    const changed = ctx.CreateSignal();
    let documents = new Map();
    let dirty = new Set();
    let results = [];
    let selected = 0;
    let directory;
    let status = "";
    let running = false;
    let queued = false;
    let reloadTimer;
    let queryTimer;

    async function get(key, path) {
        const response = await server.RequestAsync("GET", path, undefined, { server: key });
        if (!response.ok) throw new Error(response.error || `HTTP ${response.status}`);
        return response.json;
    }

    async function pages(key, path) {
        const rows = [];
        const seen = new Set();
        let next;
        do {
            const page = await get(key, `${path}${next ? `&cursor=${server.EncodeUri(next)}` : ""}`);
            if (!Array.isArray(page?.data)) throw new Error("Unexpected OpenCode response");
            rows.push(...page.data);
            next = page.cursor?.next;
            if (page.data.length < PAGE || !next || seen.has(next)) break;
            seen.add(next);
        } while (true);
        return rows;
    }

    // As extract.ts's sessionEntries, yielding to the frame while a long session is folded.
    async function sessionEntries(messages) {
        const sorted = [...messages].sort((a, b) => (a?.time?.created ?? 0) - (b?.time?.created ?? 0));
        const out = [];
        let turn = "";
        for (const message of sorted) {
            if (message?.type === "user" || message?.type === "shell") turn = message.id ?? turn;
            for (const entry of messageEntries(message, turn)) out.push(entry);
            await pause();
        }
        return out;
    }

    let generation = 0;
    let searching = false;
    let resultsQuery = "";
    let detail = { key: "", result: undefined, loading: false };
    const CANCELLED = new Error("cancelled");
    let sliceStart = Date.now();

    /** Yields to the frame once the current slice is used up; throws CANCELLED when a newer search started. */
    async function pause(mine) {
        if (Date.now() - sliceStart <= SLICE) return;
        await task.wait();
        sliceStart = Date.now();
        if (mine !== undefined && mine !== generation) throw CANCELLED;
    }

    const CONVERSATION = new Set(["user", "assistant"]);

    /**
     * search.ts's search for one session, in slices: Rune's script engine is far slower than V8, and one long
     * session's text alone can take longer than the 250 ms a plugin may run without awaiting.
     */
    async function searchDoc(doc, words, wanted, options, mine) {
        if (options.directory !== undefined && doc.directory !== options.directory) return undefined;
        const seen = new Set(words.filter((word) => doc.foldedTitle.includes(word)));
        const matching = [];
        let whole = 0;
        const entries = doc.entries;
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (options.kinds.has(entry.kind)) {
                let any = false;
                let all = true;
                for (const word of words) {
                    if (entry.folded.includes(word)) { any = true; seen.add(word); } else all = false;
                }
                if (any) matching.push(entry);
                if (all) whole++;
            }
            if ((i & 15) === 15) await pause(mine);
        }
        if (seen.size < words.length) return undefined;
        const titleMatch = words.every((word) => doc.foldedTitle.includes(word));
        const score = (titleMatch ? 1_000_000 : 0) + whole * 1000 + matching.length;
        const base = { doc, titleMatch, score, count: matching.length, title: pieces(doc.title, ranges(doc.foldedTitle, words)) };
        if (!options.snippets) return { ...base, hits: [], rest: matching.length, partial: false };
        const ranked = [];
        for (let i = 0; i < matching.length; i++) {
            const entry = matching[i];
            const tier = !words.every((word) => entry.folded.includes(word)) ? 2
                : words.length === 1 || spaced(entry).includes(wanted) ? 0 : 1;
            ranked.push({ entry, order: i, tier, side: CONVERSATION.has(entry.kind) ? 0 : 1 });
            if ((i & 15) === 15) await pause(mine);
        }
        ranked.sort((x, y) => x.tier - y.tier || x.side - y.side || x.order - y.order);
        const best = ranked.filter((item) => item.tier < 2).map((item) => item.entry);
        const shown = (best.length > 0 ? best : ranked.map((item) => item.entry)).slice(0, options.snippets);
        const hits = [];
        for (const entry of shown) {
            hits.push({ entry, pieces: snippet(entry, words, 120, wanted) });
            await pause(mine);
        }
        return { ...base, hits, rest: matching.length - shown.length, partial: best.length > 0 };
    }

    // Ranks sessions without snippets; the selected session's snippets load after (loadDetail).
    async function rankResults() {
        const mine = ++generation;
        const query = editor.Text();
        const words = terms(query);
        const wanted = phrase(query);
        const options = { kinds: new Set(sources.Get()), directory, snippets: 0 };
        const found = [];
        searching = true;
        changed.Fire();
        if (words.length) {
            for (const doc of [...documents.values()]) {
                const result = await searchDoc(doc, words, wanted, options, mine);
                if (result) found.push(result);
                await pause(mine);
            }
        }
        found.sort(rank);
        const previous = results[selected]?.doc.key;
        results = found;
        resultsQuery = query;
        selected = Math.max(0, results.findIndex(({ doc }) => doc.key === previous));
        searching = false;
        changed.Fire();
        loadDetail();
    }

    function updateResults() {
        task.spawn(() => rankResults().catch((error) => {
            if (error === CANCELLED) return;
            searching = false;
            log("search failed", String(error));
            changed.Fire();
        }));
    }

    const detailKey = (result) => `${generation}\n${result.doc.key}`;

    /** Builds the selected session's snippets in slices and redraws once they are ready. */
    function loadDetail() {
        const result = results[selected];
        if (!result) return;
        const key = detailKey(result);
        if (detail.key === key) return;
        const mine = generation;
        detail = { key, result: undefined, loading: true };
        task.spawn(async () => {
            try {
                const words = terms(resultsQuery);
                const full = await searchDoc(result.doc, words, phrase(resultsQuery),
                    { kinds: new Set(sources.Get()), snippets: SNIPPETS }, mine);
                if (detail.key !== key) return;
                detail = { key, result: full || result, loading: false };
            } catch (error) {
                if (error !== CANCELLED) log("snippets failed", String(error));
                if (detail.key === key) detail = { key: "", result: undefined, loading: false };
            }
            changed.Fire();
        });
    }

    /** The selected session, with its snippets once they are built. */
    function selectedResult() {
        const result = results[selected];
        if (!result) return undefined;
        return detail.key === detailKey(result) && detail.result ? detail.result : result;
    }

    function select(index) {
        selected = index;
        changed.Fire();
        loadDetail();
    }
    async function refresh() {
        if (running) {
            queued = true;
            return;
        }
        running = true;
        const pending = dirty;
        dirty = new Set();
        const next = new Map();
        const toRead = [];
        const failures = [];
        status = "Reading sessions…";
        changed.Fire();
        try {
            const listed = servers.List();
            for (const { key, name } of listed.length ? listed : [{ key: servers.Current() || "local", name: "OpenCode" }]) {
                try {
                    const [projects, sessions] = await Promise.all([
                        get(key, "/api/project?archived=false"),
                        pages(key, `/api/session?parentID=null&archived=false&limit=${PAGE}`),
                    ]);
                    const byId = new Map(projects.map((project) => [project.id, project]));
                    for (const session of sessions) {
                        if (session.parentID) continue;
                        const project = byId.get(session.projectID);
                        if (!project && byId.size) continue;
                        const id = `${key}\n${session.id}`;
                        const cached = documents.get(id);
                        const title = session.title?.trim() || "Untitled";
                        const folder = project?.canonical || project?.worktree || session.location?.directory || "";
                        const doc = {
                            key: id, server: key, id: session.id, title, foldedTitle: fold(title), directory: folder,
                            project: project?.name || folder.replace(/\/+$/, "").split("/").at(-1) || "",
                            updated: session.time?.updated ?? 0, entries: cached?.entries ?? [],
                        };
                        next.set(id, doc);
                        if (!cached || cached.updated !== doc.updated || pending.has(id)) toRead.push(doc);
                    }
                } catch (error) {
                    failures.push(`${name}: ${error.message}`);
                    for (const [id, doc] of documents) if (doc.server === key) next.set(id, doc);
                }
            }
            documents = next;
            updateResults();
            let offset = 0;
            let done = 0;
            async function worker() {
                while (offset < toRead.length) {
                    const doc = toRead[offset++];
                    try {
                        const messages = await pages(doc.server, `/api/session/${server.EncodeUri(doc.id)}/message?limit=${PAGE}`);
                        doc.entries = await sessionEntries(messages);
                    } catch (error) {
                        dirty.add(doc.key);
                        failures.push(`${doc.title}: ${error.message}`);
                    }
                    done++;
                    status = `Indexing ${done}/${toRead.length}…`;
                    if (done % 8 === 0) updateResults();
                }
            }
            await Promise.all(Array.from({ length: Math.min(4, toRead.length) }, worker));
        } finally {
            running = false;
            status = failures.length ? `${failures.length} read error(s): ${failures[0]}` : "";
            updateResults();
            if (queued && dialog.IsOpen("search")) {
                queued = false;
                task.spawn(refresh);
            } else queued = false;
        }
    }

    function show(query) {
        if (typeof query === "string" && query.trim()) editor.SetText(query.trim());
        dialog.Open("search");
        updateResults();
        task.spawn(refresh);
    }

    /**
     * The timeline anchor for a message. The timeline scrolls to turns (a prompt, a reply); a reply of several steps
     * is anchored at its first message, so a later step's message goes to the turn that holds it. Ids grow with time.
     */
    function anchorFor(turns, at) {
        const ids = turns.map((turn) => turn.messageId).filter(Boolean);
        if (ids.includes(at.message)) return at.message;
        let best;
        for (const id of ids) if (id <= at.message && (!best || id > best)) best = id;
        return best || (ids.includes(at.turn) ? at.turn : at.message);
    }

    async function reveal(doc, hit) {
        const at = hit.entry.at;
        let turns = [];
        // A session that was not open has no timeline yet: wait for it to load its turns.
        for (let i = 0; i < 50; i++) {
            turns = timeline.Turns(doc.id) || [];
            if (turns.length) break;
            await task.wait(0.1);
        }
        const anchor = turns.length ? anchorFor(turns, at) : at.message;
        log("reveal", { session: doc.id, message: at.message, turn: at.turn, anchor, turns: turns.length });
        if (!timeline.ScrollToMessage(doc.id, anchor, { highlight: true }) && at.turn && at.turn !== anchor) {
            timeline.ScrollToMessage(doc.id, at.turn, { highlight: true });
        }
    }

    async function open(result, hit) {
        if (!result) return;
        if (!hit && !result.hits.length) {
            const words = terms(resultsQuery);
            if (words.length) result = (await searchDoc(result.doc, words, phrase(resultsQuery), { kinds: new Set(sources.Get()), snippets: 1 })) || result;
        }
        if (!hit) hit = result.hits[0];
        const { doc } = result;
        if (!tabs.Open({ server: doc.server, sessionId: doc.id })) {
            toast.Error("Could not open session", doc.title);
            return;
        }
        dialog.Close();
        if (hit?.entry.at.message) task.spawn(() => reveal(doc, hit).catch((error) => log("reveal failed", String(error))));
    }

    const MARK = Object.freeze({ weight: "semibold", color: "text-interactive", underline: "accent" });
    function rich(pieces, props) {
        return ui.rich(pieces.map(({ text, mark }) => mark ? { text, ...MARK } : { text }), props);
    }

    function when(ms) {
        if (!ms) return "";
        const days = (Date.now() - ms) / 86_400_000;
        const local = new Date(ms + system.UtcOffset(ms) * 1000);
        if (days < 1) return String(local.getUTCHours()).padStart(2, "0") + ":" + String(local.getUTCMinutes()).padStart(2, "0");
        const date = months[local.getUTCMonth()] + " " + local.getUTCDate();
        return days < 300 ? date : date + ", " + local.getUTCFullYear();
    }

    function chip({ key, text, icon, pressed, onPress, help }) {
        return ui.row({
            key, h: 28, px: 10, gap: 6, align: "center", radius: 14, cursor: "pointer", help,
            fill: pressed ? "accent-subtle" : "surface-1", hover: pressed ? undefined : "surface-hover",
            border: pressed ? "accent" : "border-weak", onPress,
        }, [
            icon ? ui.icon(icon, { size: 14, color: pressed ? "text-interactive" : "icon-weak" }) : null,
            ui.text(text, { size: 12, weight: "medium", color: pressed ? "text-strong" : "text-weak", noWrap: true }),
        ]);
    }

    function resultRow(i) {
        const { doc, count, title } = results[i];
        const active = i === selected;
        return ui.col({
            key: doc.key, w: "full", px: 10, py: 8, gap: 3, radius: 8, cursor: "pointer",
            fill: active ? "surface-selected" : undefined, hover: active ? undefined : "surface-hover",
            border: active ? "border-base" : undefined,
            onPress: () => select(i),
        }, [
            rich(title, { size: 13, weight: "medium", color: "text-strong", truncate: true, noWrap: true }),
            ui.row({ gap: 6, align: "center" }, [
                ui.icon("folder", { size: 12, color: "icon-weaker" }),
                ui.text(doc.project || "—", { size: 11, color: "text-weaker", truncate: true, noWrap: true, shrink: true }),
                ui.spacer(),
                ui.text(String(count), { size: 11, weight: "semibold", color: active ? "text-interactive" : "text-weak", tabular: true }),
            ]),
        ]);
    }

    function hitCard(result, hit, index) {
        const { kind, label } = hit.entry;
        return ui.col({
            key: `hit-${index}`, gap: 6, px: 12, py: 10, radius: 10, cursor: "pointer", hoverGroup: true,
            fill: "surface-1", hover: "surface-hover", border: "border-weak",
            help: "Open the session at this place", onPress: () => open(result, hit),
        }, [
            ui.row({ gap: 6, align: "center" }, [
                ui.icon(icons[kind], { size: 14, color: tones[kind] }),
                ui.text(labels[kind], { size: 11, weight: "semibold", color: "text-weak", noWrap: true }),
                label ? ui.text(label, { size: 11, color: "text-weaker", mono: true, truncate: true, noWrap: true, shrink: true }) : null,
                ui.spacer(),
                hit.entry.time ? ui.text(when(hit.entry.time), { size: 11, color: "text-weaker", noWrap: true }) : null,
                ui.icon("jump", { size: 14, color: "icon-weak", revealOnHover: true }),
            ]),
            rich(hit.pieces, { size: 13, color: "text-base", lineHeight: 19, maxLines: 5, selectable: false }),
        ]);
    }

    function details(result) {
        if (!result) return ui.col({ grow: 1, center: true, gap: 10 }, [
            ui.icon("search", { size: 40, color: "icon-weaker" }),
            ui.text(terms(editor.Text()).length ? "Nothing found" : "Search everything you and the agent wrote",
                { size: 15, weight: "medium", color: "text-weak" }),
            ui.text('Words match anywhere in a session · "quotes" match a phrase · ↑ ↓ pick · Enter opens',
                { size: 12, color: "text-weaker", textAlign: "center" }),
        ]);
        const { doc } = result;
        return ui.col({ grow: 1, minW: 0, h: "full", gap: 10 }, [
            ui.row({ gap: 10, align: "center", w: "full" }, [
                ui.col({ grow: 1, minW: 0, gap: 2 }, [
                    rich(result.title, { size: 15, weight: "semibold", color: "text-strong", truncate: true, noWrap: true }),
                    ui.row({ gap: 6, align: "center" }, [
                        ui.icon("folder", { size: 12, color: "icon-weaker" }),
                        ui.text([doc.project, when(doc.updated)].filter(Boolean).join(" · "), { size: 12, color: "text-weaker", truncate: true, noWrap: true }),
                    ]),
                ]),
                ui.button({ text: "Open session", variant: "ghost", size: "small", onPress: () => open(result) }),
            ]),
            ui.divider(),
            ui.col({ grow: 1, minH: 0, w: "full", scrollY: true, gap: 8, pr: 4 }, [
                ...result.hits.map((hit, index) => hitCard(result, hit, index)),
                !result.hits.length ? ui.row({ gap: 8, align: "center", pad: 8 }, [
                    ui.loader({ size: 12 }),
                    ui.text(`Loading ${result.count} match${result.count === 1 ? "" : "es"}…`, { size: 12, color: "text-weaker" }),
                ]) : null,
                result.hits.length && result.rest ? ui.text(`+ ${result.rest} more ${result.partial ? "partial " : ""}matches`, { size: 12, color: "text-weaker", textAlign: "center" }) : null,
            ]),
        ]);
    }

    // Keeps Rune's Find in session (the kernel command "find", Ctrl+F) open: on start, on switching to another
    // session and on coming back to the window. Opening it moves the keyboard to its field, so the composer
    // takes the keyboard back. Only a change of the active tab counts: titles change while an agent works.
    let lastTab;
    let findTimer;
    function scheduleFind(delay = 0.25) {
        if (!keepFind.Get()) return;
        findTimer?.cancel();
        findTimer = task.delay(delay, () => {
            findTimer = undefined;
            const tab = tabs.List().find((item) => item.active);
            if (!tab || tab.kind !== "session" || dialog.IsOpen("search")) return;
            if (!commands.Run("find")) return;
            task.defer(() => { if (composer.Active()) composer.Focus(); });
        });
    }
    tabs.Changed.Connect(() => {
        const active = tabs.List().find((item) => item.active)?.id;
        if (active === lastTab) return;
        lastTab = active;
        scheduleFind();
    });
    ctx.FocusChanged.Connect((focused) => { if (focused) scheduleFind(); });
    keepFind.Changed.Connect((on) => { if (on) scheduleFind(0); });
    lastTab = tabs.List().find((item) => item.active)?.id;
    scheduleFind(1.5);

    ctx.AddSetting({ id: "keep-find-open", title: "Keep Find in session open",
        description: "Open the session's Ctrl+F bar on start and whenever another session opens.",
        keywords: "find ctrl+f search session open always",
        render: (view) => view.Memo("keep-find", keepFind.Version(), () =>
            ui.switch({ checked: keepFind.Get(), label: "Keep Find in session open", onChange: (event) => keepFind.Set(!!event.checked) })) });

    ctx.AddCommand({ id: "search", title: "Search session text", bind: "mod+shift+k", editable: true,
        slash: { name: "search", arguments: true }, run: show });
    ctx.AddSlot({ id: "sidebar", at: "sidebar.header", render: () => ui.iconButton({
        key: "search-trigger", icon: "search", label: "Search session text", size: "small", variant: "ghost",
        help: "Search session text (Ctrl+Shift+K)", onPress: () => show(),
    }) });
    ctx.AddDialog({
        id: "search", title: "Search session text", size: "x-large",
        render: (view) => view.Memo("search", `${changed.Version()}:${editor.Version()}:${sources.Version()}`, () => {
            const result = selectedResult();
            const projects = new Map();
            for (const doc of documents.values()) if (doc.directory) projects.set(doc.directory, doc.project);
            const kinds = new Set(sources.Get());
            const hasQuery = terms(editor.Text()).length > 0;
            return ui.col({ h: "full", w: "full", gap: 12, pad: 16 }, [
                ui.field({ editor, placeholder: 'Search messages, tools, terminal output or "a phrase"', w: "full",
                    icon: "search", size: "large", clearable: true,
                    keys: ["ArrowUp", "ArrowDown"], onSubmit: () => open(selectedResult()) }),
                ui.row({ gap: 6, wrap: true, align: "center", w: "full" }, [
                    ...KINDS.map((kind) => chip({ key: `kind-${kind}`, text: labels[kind], icon: icons[kind], pressed: kinds.has(kind),
                        onPress: () => {
                            const set = new Set(sources.Get());
                            if (set.has(kind)) set.delete(kind); else set.add(kind);
                            sources.Set([...set]);
                        } })),
                    ui.spacer(),
                    chip({ key: "project", icon: "folder", pressed: !!directory, help: "Filter by project",
                        text: directory ? projects.get(directory) || directory : "All projects",
                        onPress: async () => {
                            const value = await dialog.SelectAsync({ title: "Project", placeholder: "Filter projects",
                                value: directory ?? "*", options: [{ value: "*", label: "All projects" },
                                    ...[...projects].map(([value, label]) => ({ value, label, description: value }))] });
                            if (value != null) { directory = value === "*" ? undefined : value; updateResults(); }
                        } }),
                ]),
                ui.row({ gap: 8, align: "center" }, [
                    running || searching ? ui.loader({ size: 12 }) : null,
                    ui.text(status || (hasQuery ? `${results.length} matching session${results.length === 1 ? "" : "s"}` : `${documents.size} sessions indexed`),
                        { size: 12, color: status.includes("error") ? "status-danger" : "text-weaker" }),
                ]),
                ui.row({ grow: 1, minH: 0, gap: 14, w: "full" }, [
                    results.length ? ui.col({ w: "34%", h: "full", minW: 220 }, [
                        ui.virtualList({ w: "full", h: "full", count: results.length, estimatedRowHeight: 52, gap: 2,
                            version: `${changed.Version()}:${selected}`, rowKey: (i) => results[i].doc.key,
                            scrollToIndex: selected, renderRow: resultRow }),
                    ]) : null,
                    results.length ? ui.divider({ vertical: true }) : null,
                    details(result),
                ]),
            ]);
        }),
    });

    editor.Changed.Connect(() => {
        queryTimer?.cancel();
        queryTimer = task.delay(0.2, updateResults);
    });
    editor.KeyPressed.Connect((key) => {
        if (!results.length) return;
        select(Math.max(0, Math.min(results.length - 1, selected + (key === "ArrowDown" ? 1 : -1))));
    });
    sources.Changed.Connect(updateResults);
    server.OnEvent("session.", { server: "*" }).Connect((event) => {
        if (!/^session\.(created|renamed|archived|unarchived|deleted|moved|idle|synthetic|execution\.(succeeded|failed|interrupted)|shell\.ended|revert\.committed)$/.test(event.type)) return;
        const id = event.data?.sessionID || event.data?.info?.id;
        if (id) dirty.add(`${event.serverId}\n${id}`);
        if (!dialog.IsOpen("search") || reloadTimer) return;
        // An agent at work sends events all the time: read the changes at most every few seconds.
        reloadTimer = task.delay(5, () => { reloadTimer = undefined; refresh(); });
    });
});