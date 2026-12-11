import assert from "node:assert/strict"
import { test } from "node:test"
import { fold, keywords, messageEntries, sessionEntries, type Kind } from "../src/extract.ts"
import { search, snippet, terms, type Doc } from "../src/search.ts"

const ALL = new Set<Kind>(["user", "assistant", "tool", "shell", "reasoning", "system"])

function doc(id: string, title: string, messages: Record<string, unknown>[], updated = 1): Doc {
  return {
    key: `sidecar\n${id}`,
    server: "sidecar",
    id,
    title,
    foldedTitle: fold(title),
    project: "Demo",
    directory: "/demo",
    updated,
    entries: sessionEntries(messages),
  }
}

const created = { type: "user", text: "Создай задачу в Jira про экспорт", time: { created: 1 } }
const reply = {
  type: "assistant",
  time: { created: 2 },
  content: [
    { type: "reasoning", text: "Нужно вызвать jira_create_issue" },
    {
      type: "tool",
      name: "jira_create_issue",
      time: { created: 3 },
      state: {
        status: "completed",
        input: { summary: "Экспорт в CSV", project: "PD" },
        content: [
          { type: "text", text: '{"key":"PD-4821","url":"https://jira/browse/PD-4821"}' },
          { type: "file", uri: "data:image/png;base64,AAAA", mime: "image/png" },
        ],
      },
    },
    { type: "text", text: "Готово, задача **PD-4821** создана." },
  ],
}

test("folds case and ё without changing the length", () => {
  assert.equal(fold("Ёлка PD-1"), "елка pd-1")
  assert.equal(fold("İstanbul").length, "İstanbul".length)
})

test("takes user text, assistant text, reasoning and tool input and output, but no files", () => {
  const entries = messageEntries(reply)
  assert.deepEqual(entries.map((entry) => entry.kind), ["reasoning", "tool", "assistant"])
  const tool = entries[1]!
  assert.equal(tool.label, "jira_create_issue")
  assert.match(tool.text, /summary: Экспорт в CSV/)
  assert.match(tool.text, /PD-4821/)
  assert.doesNotMatch(tool.text, /base64/)
  assert.deepEqual(messageEntries({ type: "idle", time: { created: 1 } }), [])
  assert.equal(messageEntries({ type: "shell", command: "ls", output: { output: "a.txt" }, time: { created: 1 } })[0]?.text, "ls\na.txt")
})

test("finds a session by a task number that only its tool output and reply mention", () => {
  const docs = [doc("a", "Экспорт", [created, reply]), doc("b", "Другое", [{ type: "user", text: "привет", time: { created: 1 } }])]
  const results = search(docs, "pd-4821", { kinds: ALL })
  assert.deepEqual(results.map((result) => result.doc.id), ["a"])
  assert.deepEqual(results[0]!.hits.map((hit) => hit.entry.kind), ["assistant", "tool"])
  const marked = results[0]!.hits[0]!.pieces.filter((piece) => piece.mark).map((piece) => piece.text)
  assert.deepEqual(marked, ["PD-4821"])
})

test("needs every word somewhere in the session, keeps quoted phrases whole and honours the kinds", () => {
  const docs = [doc("a", "Экспорт", [created, reply])]
  assert.equal(search(docs, "jira csv", { kinds: ALL }).length, 1)
  assert.equal(search(docs, "jira kotlin", { kinds: ALL }).length, 0)
  assert.equal(search(docs, '"задачу в jira"', { kinds: ALL }).length, 1)
  assert.equal(search(docs, '"jira задачу"', { kinds: ALL }).length, 0)
  assert.equal(search(docs, "вызвать", { kinds: new Set<Kind>(["user", "assistant"]) }).length, 0)
  assert.equal(search(docs, "вызвать", { kinds: new Set<Kind>(["reasoning"]) }).length, 1)
  assert.equal(search(docs, "экспорт", { kinds: ALL, directory: "/other" }).length, 0)
  assert.deepEqual(terms('  PD-1  "две  фразы" pd-1 '), ["pd-1", "две  фразы"])
  assert.deepEqual(terms("нет. (PD-7), .env «слово»"), ["нет", "pd-7", ".env", "слово"])
})

test("ranks title matches first, then sessions with more hits", () => {
  const many = Array.from({ length: 3 }, (_, at) => ({ type: "user", text: "deploy staging", time: { created: at } }))
  const docs = [
    doc("hits", "Работа", many, 5),
    doc("one", "Другое", [{ type: "user", text: "deploy", time: { created: 1 } }], 9),
    doc("title", "Deploy на прод", [], 1),
  ]
  assert.deepEqual(search(docs, "deploy", { kinds: ALL }).map((result) => result.doc.id), ["title", "hits", "one"])
})

test("cuts a snippet around the match with ellipses", () => {
  const text = `${"начало ".repeat(60)}ключ PD-77 ${"конец ".repeat(60)}`
  const [entry] = sessionEntries([{ type: "user", text, time: { created: 1 } }])
  const pieces = snippet(entry!, ["pd-77"], 40)
  assert.equal(pieces[0]?.text, "…")
  assert.equal(pieces.at(-1)?.text, "…")
  assert.ok(pieces.some((piece) => piece.mark && piece.text === "PD-77"))
  assert.ok(pieces.map((piece) => piece.text).join("").length < 120)
})

test("keywords put conversation before tools and stop at the limit", () => {
  const entries = sessionEntries([created, reply])
  const words = keywords("Экспорт", entries)
  assert.ok(words.indexOf("Создай задачу") < words.indexOf("jira_create_issue"))
  assert.ok(!words.includes("Нужно вызвать"), "reasoning stays out of the palette")
  assert.equal(keywords("T", entries, 40), "T\nСоздай задачу в Jira про экспорт")
})

test("gives each entry the app's timeline ids: part ids per message, and the turn it belongs to", () => {
  const entries = sessionEntries([
    { id: "u1", type: "user", text: "first", time: { created: 1 } },
    {
      id: "a1",
      type: "assistant",
      time: { created: 2 },
      content: [
        { type: "reasoning", text: "think" },
        { type: "text", text: "" },
        { type: "tool", id: "call_9", name: "read", time: { created: 3 }, state: { status: "completed", input: { path: "x" }, content: [{ type: "text", text: "out" }] } },
        { type: "text", text: "second text" },
      ],
    },
    { id: "s1", type: "shell", command: "ls", output: { output: "a" }, time: { created: 4 } },
    { id: "a2", type: "assistant", time: { created: 5 }, content: [{ type: "text", text: "after shell" }] },
  ])
  assert.deepEqual(
    entries.map((entry) => [entry.kind, entry.at.part, entry.at.turn]),
    [
      ["user", "u1:text:0", "u1"],
      ["reasoning", "a1:reasoning:0", "u1"],
      ["tool", "call_9", "u1"],
      // The empty text part still counts, as the app numbers it.
      ["assistant", "a1:text:1", "u1"],
      ["shell", "s1", "s1"],
      ["assistant", "a2:text:0", "s1"],
    ],
  )
})

test("picks what to type into the app's find bar and which of its matches is ours", async () => {
  const { needle, findIndex } = await import("../src/reveal.ts")
  const entries = sessionEntries([
    { id: "u1", type: "user", text: "Ёлка и PD-9 и pd-9", time: { created: 1 } },
    { id: "a1", type: "assistant", time: { created: 2 }, content: [{ type: "tool", id: "t", name: "x", time: { created: 2 }, state: { status: "completed", input: { a: "PD-9" }, content: [{ type: "text", text: "PD-9" }] } }, { type: "text", text: "Ответ про PD-9 и ёлку" }] },
  ])
  const reply = entries.find((entry) => entry.kind === "assistant")!
  // The whole query where the entry holds it, in the entry's own letters.
  assert.equal(needle(reply, terms("ёлку pd-9"), "ёлку pd-9"), "ёлку")
  assert.equal(needle(reply, terms("про pd-9"), "про pd-9"), "про PD-9")
  assert.equal(needle(entries[0]!, terms("елка"), "елка"), "Ёлка")
  // Two matches in the user message come first; tool text is not in the find bar.
  assert.equal(findIndex(entries, reply, "PD-9"), 2)
  assert.equal(findIndex(entries, entries[0]!, "PD-9"), 0)
})

test("within a session, puts the exact phrase first and the conversation before tools", () => {
  const docs = [
    doc("a", "Plugin", [
      { id: "u0", type: "user", text: "start", time: { created: 0 } },
      // Older, and has every word, but apart and in a tool.
      { id: "a0", type: "assistant", time: { created: 1 }, content: [{ type: "tool", id: "t0", name: "shell", time: { created: 1 }, state: { status: "completed", input: { command: "В API плагинов нет прокрутки ленты" }, content: [{ type: "text", text: "ok" }] } }] },
      { id: "a1", type: "assistant", time: { created: 2 }, content: [{ type: "text", text: "Итак, нет прокрутки в API плагинов." }] },
      { id: "a2", type: "assistant", time: { created: 3 }, content: [{ type: "text", text: "Ограничения:\n- В API плагинов\nпрокрутки нет. Переход…" }] },
    ]),
  ]
  const hits = search(docs, "В API плагинов прокрутки нет.", { kinds: ALL })[0]!.hits
  assert.deepEqual(hits.map((hit) => hit.entry.at.part), ["a2:text:0", "a1:text:0", "t0"])
})
