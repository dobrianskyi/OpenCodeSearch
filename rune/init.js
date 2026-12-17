"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/extract.ts
var extract_exports = {};
__export(extract_exports, {
  ENTRY_LIMIT: () => ENTRY_LIMIT,
  KINDS: () => KINDS,
  fold: () => fold,
  keywords: () => keywords,
  messageEntries: () => messageEntries,
  sessionEntries: () => sessionEntries
});
function fold(text) {
  const lower = text.toLowerCase();
  const folded = lower.length === text.length ? lower : foldEach(text);
  return folded.includes("\u0451") ? folded.replaceAll("\u0451", "\u0435") : folded;
}
function foldEach(text) {
  let out = "";
  for (const unit of text) {
    const lower = unit.toLowerCase();
    out += lower.length === unit.length ? lower : unit;
  }
  return out;
}
function clip(text) {
  if (text.length <= ENTRY_LIMIT) return text;
  const half = ENTRY_LIMIT / 2;
  return `${text.slice(0, half)}
\u2026
${text.slice(-half)}`;
}
function entry(kind, text, time, at, label) {
  const trimmed = text?.trim();
  if (!trimmed) return [];
  const clipped = clip(trimmed);
  return [{ kind, label, text: clipped, folded: fold(clipped), time, at }];
}
function toolInput(input) {
  if (input === void 0 || input === null) return "";
  if (typeof input === "string") return input;
  if (typeof input !== "object") return String(input);
  return Object.entries(input).map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`).join("\n");
}
function toolOutput(content) {
  if (!Array.isArray(content)) return "";
  return content.flatMap((part) => part && typeof part === "object" && part.type === "text" && typeof part.text === "string" ? [part.text] : []).join("\n");
}
function messageEntries(message, turn = "") {
  const time = message?.time?.created ?? 0;
  const id = message?.id ?? "";
  const own = { message: id, part: id, turn: turn || id };
  switch (message?.type) {
    case "user":
      return entry("user", message.text, time, { ...own, part: `${id}:text:0` });
    case "synthetic":
    case "system":
    case "skill":
      return entry("system", message.text, time, own, message.type === "skill" ? message.name : void 0);
    case "compaction":
      return entry("system", message.summary, time, own, "compaction");
    case "shell":
      return entry("shell", [message.command, message.output?.output].filter(Boolean).join("\n"), time, own, message.command);
    case "assistant": {
      const count = { text: 0, reasoning: 0 };
      return (message.content ?? []).flatMap((part) => {
        if (part?.type === "text" || part?.type === "reasoning") {
          const at = { ...own, part: `${id}:${part.type}:${count[part.type]++}` };
          return entry(part.type === "text" ? "assistant" : "reasoning", part.text, time, at);
        }
        if (part?.type === "tool") {
          const state = part.state ?? {};
          const text = [toolInput(state.input), toolOutput(state.content), state.error?.message].filter(Boolean).join("\n");
          return entry("tool", text, part.time?.created ?? time, { ...own, part: String(part.id ?? id) }, part.name);
        }
        return [];
      });
    }
    default:
      return [];
  }
}
function sessionEntries(messages) {
  let turn = "";
  return [...messages].sort((a, b) => (a?.time?.created ?? 0) - (b?.time?.created ?? 0)).flatMap((message) => {
    if (message?.type === "user" || message?.type === "shell") turn = message.id ?? turn;
    return messageEntries(message, turn);
  });
}
function keywords(title, entries, limit = 1e6) {
  const order = [["user", "assistant", "system"], ["shell", "tool"]];
  const parts = [title];
  let size = title.length;
  for (const kinds of order) {
    for (const item of entries) {
      if (!kinds.includes(item.kind)) continue;
      const text = item.label ? `${item.label} ${item.text}` : item.text;
      if (size + text.length > limit) return parts.join("\n");
      parts.push(text);
      size += text.length + 1;
    }
  }
  return parts.join("\n");
}
var KINDS, ENTRY_LIMIT;
var init_extract = __esm({
  "src/extract.ts"() {
    "use strict";
    KINDS = ["user", "assistant", "tool", "shell", "reasoning", "system"];
    ENTRY_LIMIT = 64e3;
  }
});

// src/search.ts
var search_exports = {};
__export(search_exports, {
  phrase: () => phrase,
  pieces: () => pieces,
  ranges: () => ranges,
  rank: () => rank,
  search: () => search,
  snippet: () => snippet,
  spaced: () => spaced,
  terms: () => terms
});
function rank(a, b) {
  return b.score - a.score || b.doc.updated - a.doc.updated;
}
function spaced(entry2) {
  let text = spacedCache.get(entry2);
  if (text === void 0) {
    text = entry2.folded.replace(/\s+/g, " ");
    spacedCache.set(entry2, text);
  }
  return text;
}
function terms(query) {
  const out = [];
  for (const match of query.matchAll(/"([^"]*)"|(\S+)/g)) {
    const raw = match[1] ?? match[2] ?? "";
    const term = fold((match[1] === void 0 ? raw.replace(EDGES, "") : raw).trim());
    if (term && !out.includes(term)) out.push(term);
  }
  return out;
}
function ranges(folded, words, from = 0, to = folded.length) {
  const found = [];
  for (const word of words) {
    let at = folded.indexOf(word, from);
    while (at !== -1 && at < to) {
      found.push([at, Math.min(at + word.length, to)]);
      at = folded.indexOf(word, at + word.length);
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const range of found) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}
function pieces(text, marks, offset = 0) {
  const out = [];
  let at = 0;
  for (const [start, end] of marks) {
    if (start - offset > at) out.push({ text: space(text.slice(at, start - offset)), mark: false });
    out.push({ text: space(text.slice(start - offset, end - offset)), mark: true });
    at = end - offset;
  }
  if (at < text.length) out.push({ text: space(text.slice(at)), mark: false });
  return out;
}
function snippet(entry2, words, radius = 120, wanted = "") {
  const focus = [wanted, ...[...words].sort((a, b) => b.length - a.length)].find((word) => word && entry2.folded.includes(word));
  const first = ranges(entry2.folded, focus ? [focus] : words)[0];
  if (!first) return pieces(entry2.text.slice(0, radius * 2), []);
  let start = Math.max(0, first[0] - radius);
  let end = Math.min(entry2.text.length, first[1] + radius);
  if (start > 0) {
    const cut = entry2.text.indexOf(" ", start);
    if (cut !== -1 && cut < first[0]) start = cut + 1;
  }
  if (end < entry2.text.length) {
    const cut = entry2.text.lastIndexOf(" ", end);
    if (cut > first[1]) end = cut;
  }
  const marks = focus && focus === wanted ? [wanted] : words;
  const out = pieces(entry2.text.slice(start, end), ranges(entry2.folded, marks, start, end), start);
  if (start > 0) out.unshift({ text: "\u2026", mark: false });
  if (end < entry2.text.length) out.push({ text: "\u2026", mark: false });
  return out;
}
function phrase(query) {
  return fold(query.replace(/"/g, " ")).replace(/\s+/g, " ").trim().replace(EDGES, "");
}
function search(docs, query, options) {
  const words = terms(query);
  if (words.length === 0) return [];
  const wanted = phrase(query);
  const scored = [];
  for (const doc of docs) {
    if (options.directory !== void 0 && doc.directory !== options.directory) continue;
    const seen = new Set(words.filter((word) => doc.foldedTitle.includes(word)));
    const matching = [];
    let whole = 0;
    for (const entry2 of doc.entries) {
      if (!options.kinds.has(entry2.kind)) continue;
      let any = false;
      let all = true;
      for (const word of words) {
        if (entry2.folded.includes(word)) {
          any = true;
          seen.add(word);
        } else all = false;
      }
      if (any) matching.push(entry2);
      if (all) whole++;
    }
    if (seen.size < words.length) continue;
    const titleMatch = words.every((word) => doc.foldedTitle.includes(word));
    const tier = (entry2) => !words.every((word) => entry2.folded.includes(word)) ? 2 : words.length === 1 || spaced(entry2).includes(wanted) ? 0 : 1;
    const ranked = matching.map((entry2, order) => ({ entry: entry2, order, tier: tier(entry2), side: CONVERSATION.has(entry2.kind) ? 0 : 1 })).sort((a, b) => a.tier - b.tier || a.side - b.side || a.order - b.order);
    const best = ranked.filter((item) => item.tier < 2).map((item) => item.entry);
    const shown = (best.length > 0 ? best : ranked.map((item) => item.entry)).slice(0, options.snippets ?? 200);
    const score = (titleMatch ? 1e6 : 0) + whole * 1e3 + matching.length;
    scored.push({
      score,
      result: {
        doc,
        score,
        titleMatch,
        count: matching.length,
        rest: matching.length - shown.length,
        partial: best.length > 0,
        title: pieces(doc.title, ranges(doc.foldedTitle, words)),
        hits: shown.map((entry2) => ({ entry: entry2, pieces: snippet(entry2, words, 120, wanted) }))
      }
    });
  }
  return scored.sort((a, b) => b.score - a.score || b.result.doc.updated - a.result.doc.updated).map((item) => item.result);
}
var spacedCache, EDGES, space, CONVERSATION;
var init_search = __esm({
  "src/search.ts"() {
    "use strict";
    init_extract();
    spacedCache = /* @__PURE__ */ new WeakMap();
    EDGES = /^[(«“"'\[]+|[.,;:!?…)»”"'\]]+$/g;
    space = (text) => text.replace(/\s+/g, " ");
    CONVERSATION = /* @__PURE__ */ new Set(["user", "assistant"]);
  }
});

// src/rune.cjs
var plugin = require("@opencode/plugin");
var ui = require("@opencode/ui");
var { KINDS: KINDS2, fold: fold2, messageEntries: messageEntries2 } = (init_extract(), __toCommonJS(extract_exports));
var { terms: terms2, phrase: phrase2, rank: rank2, ranges: ranges2, pieces: pieces2, snippet: snippet2, spaced: spaced2 } = (init_search(), __toCommonJS(search_exports));
var PAGE = 50;
var SLICE = 30;
var SNIPPETS = 40;
var labels = { user: "You", assistant: "Assistant", tool: "Tools", shell: "Terminal", reasoning: "Reasoning", system: "System" };
var icons = { user: "kind-user", assistant: "kind-assistant", tool: "kind-tool", shell: "kind-shell", reasoning: "kind-reasoning", system: "kind-system" };
var tones = { user: "text-interactive", assistant: "accent", tool: "status-warning", shell: "status-success", reasoning: "status-info", system: "icon-weak" };
var log = (...args) => console.log("[opencode-search]", ...args);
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
  const sources = ctx.GetService("Store").Value("sources", KINDS2.filter((kind) => kind !== "reasoning"));
  const editor = ctx.CreateEditor("");
  const changed = ctx.CreateSignal();
  let documents = /* @__PURE__ */ new Map();
  let dirty = /* @__PURE__ */ new Set();
  let results = [];
  let selected = 0;
  let directory;
  let status = "";
  let running = false;
  let queued = false;
  let reloadTimer;
  let queryTimer;
  async function get(key, path) {
    const response = await server.RequestAsync("GET", path, void 0, { server: key });
    if (!response.ok) throw new Error(response.error || `HTTP ${response.status}`);
    return response.json;
  }
  async function pages(key, path) {
    const rows = [];
    const seen = /* @__PURE__ */ new Set();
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
  async function sessionEntries2(messages) {
    const sorted = [...messages].sort((a, b) => (a?.time?.created ?? 0) - (b?.time?.created ?? 0));
    const out = [];
    let turn = "";
    for (const message of sorted) {
      if (message?.type === "user" || message?.type === "shell") turn = message.id ?? turn;
      for (const entry2 of messageEntries2(message, turn)) out.push(entry2);
      await pause();
    }
    return out;
  }
  let generation = 0;
  let searching = false;
  let resultsQuery = "";
  let detail = { key: "", result: void 0, loading: false };
  const CANCELLED = new Error("cancelled");
  let sliceStart = Date.now();
  async function pause(mine) {
    if (Date.now() - sliceStart <= SLICE) return;
    await task.wait();
    sliceStart = Date.now();
    if (mine !== void 0 && mine !== generation) throw CANCELLED;
  }
  const CONVERSATION2 = /* @__PURE__ */ new Set(["user", "assistant"]);
  async function searchDoc(doc, words, wanted, options, mine) {
    if (options.directory !== void 0 && doc.directory !== options.directory) return void 0;
    const seen = new Set(words.filter((word) => doc.foldedTitle.includes(word)));
    const matching = [];
    let whole = 0;
    const entries = doc.entries;
    for (let i = 0; i < entries.length; i++) {
      const entry2 = entries[i];
      if (options.kinds.has(entry2.kind)) {
        let any = false;
        let all = true;
        for (const word of words) {
          if (entry2.folded.includes(word)) {
            any = true;
            seen.add(word);
          } else all = false;
        }
        if (any) matching.push(entry2);
        if (all) whole++;
      }
      if ((i & 15) === 15) await pause(mine);
    }
    if (seen.size < words.length) return void 0;
    const titleMatch = words.every((word) => doc.foldedTitle.includes(word));
    const score = (titleMatch ? 1e6 : 0) + whole * 1e3 + matching.length;
    const base = { doc, titleMatch, score, count: matching.length, title: pieces2(doc.title, ranges2(doc.foldedTitle, words)) };
    if (!options.snippets) return { ...base, hits: [], rest: matching.length, partial: false };
    const ranked = [];
    for (let i = 0; i < matching.length; i++) {
      const entry2 = matching[i];
      const tier = !words.every((word) => entry2.folded.includes(word)) ? 2 : words.length === 1 || spaced2(entry2).includes(wanted) ? 0 : 1;
      ranked.push({ entry: entry2, order: i, tier, side: CONVERSATION2.has(entry2.kind) ? 0 : 1 });
      if ((i & 15) === 15) await pause(mine);
    }
    ranked.sort((x, y) => x.tier - y.tier || x.side - y.side || x.order - y.order);
    const best = ranked.filter((item) => item.tier < 2).map((item) => item.entry);
    const shown = (best.length > 0 ? best : ranked.map((item) => item.entry)).slice(0, options.snippets);
    const hits = [];
    for (const entry2 of shown) {
      hits.push({ entry: entry2, pieces: snippet2(entry2, words, 120, wanted) });
      await pause(mine);
    }
    return { ...base, hits, rest: matching.length - shown.length, partial: best.length > 0 };
  }
  async function rankResults() {
    const mine = ++generation;
    const query = editor.Text();
    const words = terms2(query);
    const wanted = phrase2(query);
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
    found.sort(rank2);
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
  const detailKey = (result) => `${generation}
${result.doc.key}`;
  function loadDetail() {
    const result = results[selected];
    if (!result) return;
    const key = detailKey(result);
    if (detail.key === key) return;
    const mine = generation;
    detail = { key, result: void 0, loading: true };
    task.spawn(async () => {
      try {
        const words = terms2(resultsQuery);
        const full = await searchDoc(
          result.doc,
          words,
          phrase2(resultsQuery),
          { kinds: new Set(sources.Get()), snippets: SNIPPETS },
          mine
        );
        if (detail.key !== key) return;
        detail = { key, result: full || result, loading: false };
      } catch (error) {
        if (error !== CANCELLED) log("snippets failed", String(error));
        if (detail.key === key) detail = { key: "", result: void 0, loading: false };
      }
      changed.Fire();
    });
  }
  function selectedResult() {
    const result = results[selected];
    if (!result) return void 0;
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
    dirty = /* @__PURE__ */ new Set();
    const next = /* @__PURE__ */ new Map();
    const toRead = [];
    const failures = [];
    status = "Reading sessions\u2026";
    changed.Fire();
    try {
      const listed = servers.List();
      for (const { key, name } of listed.length ? listed : [{ key: servers.Current() || "local", name: "OpenCode" }]) {
        try {
          const [projects, sessions] = await Promise.all([
            get(key, "/api/project?archived=false"),
            pages(key, `/api/session?parentID=null&archived=false&limit=${PAGE}`)
          ]);
          const byId = new Map(projects.map((project) => [project.id, project]));
          for (const session of sessions) {
            if (session.parentID) continue;
            const project = byId.get(session.projectID);
            if (!project && byId.size) continue;
            const id = `${key}
${session.id}`;
            const cached = documents.get(id);
            const title = session.title?.trim() || "Untitled";
            const folder = project?.canonical || project?.worktree || session.location?.directory || "";
            const doc = {
              key: id,
              server: key,
              id: session.id,
              title,
              foldedTitle: fold2(title),
              directory: folder,
              project: project?.name || folder.replace(/\/+$/, "").split("/").at(-1) || "",
              updated: session.time?.updated ?? 0,
              entries: cached?.entries ?? []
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
            doc.entries = await sessionEntries2(messages);
          } catch (error) {
            dirty.add(doc.key);
            failures.push(`${doc.title}: ${error.message}`);
          }
          done++;
          status = `Indexing ${done}/${toRead.length}\u2026`;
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
      const words = terms2(resultsQuery);
      if (words.length) result = await searchDoc(result.doc, words, phrase2(resultsQuery), { kinds: new Set(sources.Get()), snippets: 1 }) || result;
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
  function rich(pieces3, props) {
    return ui.rich(pieces3.map(({ text, mark }) => mark ? { text, ...MARK } : { text }), props);
  }
  function when(ms) {
    if (!ms) return "";
    const days = (Date.now() - ms) / 864e5;
    const local = new Date(ms + system.UtcOffset(ms) * 1e3);
    if (days < 1) return String(local.getUTCHours()).padStart(2, "0") + ":" + String(local.getUTCMinutes()).padStart(2, "0");
    const date = months[local.getUTCMonth()] + " " + local.getUTCDate();
    return days < 300 ? date : date + ", " + local.getUTCFullYear();
  }
  function chip({ key, text, icon, pressed, onPress, help }) {
    return ui.row({
      key,
      h: 28,
      px: 10,
      gap: 6,
      align: "center",
      radius: 14,
      cursor: "pointer",
      help,
      fill: pressed ? "accent-subtle" : "surface-1",
      hover: pressed ? void 0 : "surface-hover",
      border: pressed ? "accent" : "border-weak",
      onPress
    }, [
      icon ? ui.icon(icon, { size: 14, color: pressed ? "text-interactive" : "icon-weak" }) : null,
      ui.text(text, { size: 12, weight: "medium", color: pressed ? "text-strong" : "text-weak", noWrap: true })
    ]);
  }
  function resultRow(i) {
    const { doc, count, title } = results[i];
    const active = i === selected;
    return ui.col({
      key: doc.key,
      w: "full",
      px: 10,
      py: 8,
      gap: 3,
      radius: 8,
      cursor: "pointer",
      fill: active ? "surface-selected" : void 0,
      hover: active ? void 0 : "surface-hover",
      border: active ? "border-base" : void 0,
      onPress: () => select(i)
    }, [
      rich(title, { size: 13, weight: "medium", color: "text-strong", truncate: true, noWrap: true }),
      ui.row({ gap: 6, align: "center" }, [
        ui.icon("folder", { size: 12, color: "icon-weaker" }),
        ui.text(doc.project || "\u2014", { size: 11, color: "text-weaker", truncate: true, noWrap: true, shrink: true }),
        ui.spacer(),
        ui.text(String(count), { size: 11, weight: "semibold", color: active ? "text-interactive" : "text-weak", tabular: true })
      ])
    ]);
  }
  function hitCard(result, hit, index) {
    const { kind, label } = hit.entry;
    return ui.col({
      key: `hit-${index}`,
      gap: 6,
      px: 12,
      py: 10,
      radius: 10,
      cursor: "pointer",
      hoverGroup: true,
      fill: "surface-1",
      hover: "surface-hover",
      border: "border-weak",
      help: "Open the session at this place",
      onPress: () => open(result, hit)
    }, [
      ui.row({ gap: 6, align: "center" }, [
        ui.icon(icons[kind], { size: 14, color: tones[kind] }),
        ui.text(labels[kind], { size: 11, weight: "semibold", color: "text-weak", noWrap: true }),
        label ? ui.text(label, { size: 11, color: "text-weaker", mono: true, truncate: true, noWrap: true, shrink: true }) : null,
        ui.spacer(),
        hit.entry.time ? ui.text(when(hit.entry.time), { size: 11, color: "text-weaker", noWrap: true }) : null,
        ui.icon("jump", { size: 14, color: "icon-weak", revealOnHover: true })
      ]),
      rich(hit.pieces, { size: 13, color: "text-base", lineHeight: 19, maxLines: 5, selectable: false })
    ]);
  }
  function details(result) {
    if (!result) return ui.col({ grow: 1, center: true, gap: 10 }, [
      ui.icon("search", { size: 40, color: "icon-weaker" }),
      ui.text(
        terms2(editor.Text()).length ? "Nothing found" : "Search everything you and the agent wrote",
        { size: 15, weight: "medium", color: "text-weak" }
      ),
      ui.text(
        'Words match anywhere in a session \xB7 "quotes" match a phrase \xB7 \u2191 \u2193 pick \xB7 Enter opens',
        { size: 12, color: "text-weaker", textAlign: "center" }
      )
    ]);
    const { doc } = result;
    return ui.col({ grow: 1, minW: 0, h: "full", gap: 10 }, [
      ui.row({ gap: 10, align: "center", w: "full" }, [
        ui.col({ grow: 1, minW: 0, gap: 2 }, [
          rich(result.title, { size: 15, weight: "semibold", color: "text-strong", truncate: true, noWrap: true }),
          ui.row({ gap: 6, align: "center" }, [
            ui.icon("folder", { size: 12, color: "icon-weaker" }),
            ui.text([doc.project, when(doc.updated)].filter(Boolean).join(" \xB7 "), { size: 12, color: "text-weaker", truncate: true, noWrap: true })
          ])
        ]),
        ui.button({ text: "Open session", variant: "ghost", size: "small", onPress: () => open(result) })
      ]),
      ui.divider(),
      ui.col({ grow: 1, minH: 0, w: "full", scrollY: true, gap: 8, pr: 4 }, [
        ...result.hits.map((hit, index) => hitCard(result, hit, index)),
        !result.hits.length ? ui.row({ gap: 8, align: "center", pad: 8 }, [
          ui.loader({ size: 12 }),
          ui.text(`Loading ${result.count} match${result.count === 1 ? "" : "es"}\u2026`, { size: 12, color: "text-weaker" })
        ]) : null,
        result.hits.length && result.rest ? ui.text(`+ ${result.rest} more ${result.partial ? "partial " : ""}matches`, { size: 12, color: "text-weaker", textAlign: "center" }) : null
      ])
    ]);
  }
  let lastTab;
  let findTimer;
  function scheduleFind(delay = 0.25) {
    if (!keepFind.Get()) return;
    findTimer?.cancel();
    findTimer = task.delay(delay, () => {
      findTimer = void 0;
      const tab = tabs.List().find((item) => item.active);
      if (!tab || tab.kind !== "session" || dialog.IsOpen("search")) return;
      if (!commands.Run("find")) return;
      task.defer(() => {
        if (composer.Active()) composer.Focus();
      });
    });
  }
  tabs.Changed.Connect(() => {
    const active = tabs.List().find((item) => item.active)?.id;
    if (active === lastTab) return;
    lastTab = active;
    scheduleFind();
  });
  ctx.FocusChanged.Connect((focused) => {
    if (focused) scheduleFind();
  });
  keepFind.Changed.Connect((on) => {
    if (on) scheduleFind(0);
  });
  lastTab = tabs.List().find((item) => item.active)?.id;
  scheduleFind(1.5);
  ctx.AddSetting({
    id: "keep-find-open",
    title: "Keep Find in session open",
    description: "Open the session's Ctrl+F bar on start and whenever another session opens.",
    keywords: "find ctrl+f search session open always",
    render: (view) => view.Memo("keep-find", keepFind.Version(), () => ui.switch({ checked: keepFind.Get(), label: "Keep Find in session open", onChange: (event) => keepFind.Set(!!event.checked) }))
  });
  ctx.AddCommand({
    id: "search",
    title: "Search session text",
    bind: "mod+shift+k",
    editable: true,
    slash: { name: "search", arguments: true },
    run: show
  });
  ctx.AddSlot({ id: "sidebar", at: "sidebar.header", render: () => ui.iconButton({
    key: "search-trigger",
    icon: "search",
    label: "Search session text",
    size: "small",
    variant: "ghost",
    help: "Search session text (Ctrl+Shift+K)",
    onPress: () => show()
  }) });
  ctx.AddDialog({
    id: "search",
    title: "Search session text",
    size: "x-large",
    render: (view) => view.Memo("search", `${changed.Version()}:${editor.Version()}:${sources.Version()}`, () => {
      const result = selectedResult();
      const projects = /* @__PURE__ */ new Map();
      for (const doc of documents.values()) if (doc.directory) projects.set(doc.directory, doc.project);
      const kinds = new Set(sources.Get());
      const hasQuery = terms2(editor.Text()).length > 0;
      return ui.col({ h: "full", w: "full", gap: 12, pad: 16 }, [
        ui.field({
          editor,
          placeholder: 'Search messages, tools, terminal output or "a phrase"',
          w: "full",
          icon: "search",
          size: "large",
          clearable: true,
          keys: ["ArrowUp", "ArrowDown"],
          onSubmit: () => open(selectedResult())
        }),
        ui.row({ gap: 6, wrap: true, align: "center", w: "full" }, [
          ...KINDS2.map((kind) => chip({
            key: `kind-${kind}`,
            text: labels[kind],
            icon: icons[kind],
            pressed: kinds.has(kind),
            onPress: () => {
              const set = new Set(sources.Get());
              if (set.has(kind)) set.delete(kind);
              else set.add(kind);
              sources.Set([...set]);
            }
          })),
          ui.spacer(),
          chip({
            key: "project",
            icon: "folder",
            pressed: !!directory,
            help: "Filter by project",
            text: directory ? projects.get(directory) || directory : "All projects",
            onPress: async () => {
              const value = await dialog.SelectAsync({
                title: "Project",
                placeholder: "Filter projects",
                value: directory ?? "*",
                options: [
                  { value: "*", label: "All projects" },
                  ...[...projects].map(([value2, label]) => ({ value: value2, label, description: value2 }))
                ]
              });
              if (value != null) {
                directory = value === "*" ? void 0 : value;
                updateResults();
              }
            }
          })
        ]),
        ui.row({ gap: 8, align: "center" }, [
          running || searching ? ui.loader({ size: 12 }) : null,
          ui.text(
            status || (hasQuery ? `${results.length} matching session${results.length === 1 ? "" : "s"}` : `${documents.size} sessions indexed`),
            { size: 12, color: status.includes("error") ? "status-danger" : "text-weaker" }
          )
        ]),
        ui.row({ grow: 1, minH: 0, gap: 14, w: "full" }, [
          results.length ? ui.col({ w: "34%", h: "full", minW: 220 }, [
            ui.virtualList({
              w: "full",
              h: "full",
              count: results.length,
              estimatedRowHeight: 52,
              gap: 2,
              version: `${changed.Version()}:${selected}`,
              rowKey: (i) => results[i].doc.key,
              scrollToIndex: selected,
              renderRow: resultRow
            })
          ]) : null,
          results.length ? ui.divider({ vertical: true }) : null,
          details(result)
        ])
      ]);
    })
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
    if (id) dirty.add(`${event.serverId}
${id}`);
    if (!dialog.IsOpen("search") || reloadTimer) return;
    reloadTimer = task.delay(5, () => {
      reloadTimer = void 0;
      refresh();
    });
  });
});
