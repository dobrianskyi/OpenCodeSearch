import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { Kind } from "./extract"
import type { SessionIndex } from "./indexer"
import { search, type Doc, type Piece, type Result } from "./search"
import { KIND_COLOR, P } from "./style"

/** Labels of the kinds, in the order the filters list them. */
export const KIND_LABEL: Record<Kind, string> = {
  user: "Мои сообщения",
  assistant: "Ответы",
  tool: "Инструменты",
  shell: "Терминал",
  reasoning: "Рассуждения",
  system: "Служебные",
}

const KIND_SHORT: Record<Kind, string> = {
  user: "Вы",
  assistant: "Ассистент",
  tool: "Инструмент",
  shell: "Терминал",
  reasoning: "Рассуждение",
  system: "Служебное",
}

const ORDER: Kind[] = ["user", "assistant", "tool", "shell", "reasoning", "system"]
const ALL = "*"

export interface ViewProps {
  readonly ctx: Context
  readonly index: SessionIndex
  readonly query: string
  readonly onQuery: (query: string) => void
  readonly kinds: readonly Kind[]
  readonly onKinds: (kinds: Kind[]) => void
  readonly open: (doc: Doc) => void
}

function Marked(props: { pieces: readonly Piece[] }) {
  return <For each={props.pieces}>{(piece) => (piece.mark ? <mark>{piece.text}</mark> : piece.text)}</For>
}

function plural(count: number, one: string, few: string, many: string) {
  const ten = count % 10
  const hundred = count % 100
  if (ten === 1 && hundred !== 11) return one
  if (ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14)) return few
  return many
}

export function SearchView(props: ViewProps) {
  const { ctx, index } = props
  const [query, setQuery] = createSignal(props.query)
  const [debounced, setDebounced] = createSignal(props.query)
  const [project, setProject] = createSignal(ALL)
  const [selected, setSelected] = createSignal(0)
  let list: HTMLDivElement | undefined
  let detail: HTMLDivElement | undefined

  let timer: ReturnType<typeof setTimeout> | undefined
  const type = (value: string) => {
    setQuery(value)
    props.onQuery(value)
    clearTimeout(timer)
    timer = setTimeout(() => setDebounced(value), 120)
  }
  onCleanup(() => clearTimeout(timer))

  const kinds = createMemo(() => new Set(props.kinds))
  const toggle = (kind: Kind) => {
    const next = new Set(props.kinds)
    if (next.has(kind)) next.delete(kind)
    else next.add(kind)
    if (next.size > 0) props.onKinds(ORDER.filter((item) => next.has(item)))
  }

  const projects = createMemo(() => {
    const seen = new Map<string, string>()
    for (const doc of index.docs().values()) if (doc.directory) seen.set(doc.directory, doc.project)
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]))
  })

  const results = createMemo<Result[]>(() =>
    search(index.docs().values(), debounced(), {
      kinds: kinds(),
      directory: project() === ALL ? undefined : project(),
    }),
  )
  const current = () => results()[Math.min(selected(), results().length - 1)]

  createEffect(on(results, () => setSelected(0), { defer: true }))
  createEffect(
    on(selected, (at) => {
      list?.querySelector(`[data-index="${at}"]`)?.scrollIntoView({ block: "nearest" })
      detail?.scrollTo({ top: 0 })
    }),
  )

  const date = (time: number) =>
    new Intl.DateTimeFormat(ctx.locale.locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(time)

  const keydown = (event: KeyboardEvent) => {
    const count = results().length
    if (event.isComposing || count === 0) return
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      setSelected((at) => (at + (event.key === "ArrowDown" ? 1 : count - 1)) % count)
    } else if (event.key === "Enter") {
      event.preventDefault()
      const result = current()
      if (result) props.open(result.doc)
    }
  }

  const status = () => {
    const progress = index.progress()
    if (progress && progress.total > 0) return `Индексация ${progress.done} из ${progress.total}…`
    const count = index.docs().size
    return `${count} ${plural(count, "сессия", "сессии", "сессий")} в индексе`
  }

  return (
    <div class={P} onKeyDown={keydown}>
      <div class={P + "-bar"}>
        <ctx.ui.TextInput
          type="search"
          size="large"
          autofocus
          label="Поиск по тексту сессий"
          placeholder="Номер задачи, имя файла, фраза из переписки…"
          value={query()}
          onInput={type}
        />
        <Show when={projects().length > 1}>
          <ctx.ui.Select
            label="Проект"
            options={[{ value: ALL, label: "Все проекты" }, ...projects().map(([value, label]) => ({ value, label }))]}
            value={project()}
            onChange={setProject}
          />
        </Show>
      </div>

      <div class={P + "-filters"} role="group" aria-label="Где искать">
        <For each={ORDER}>
          {(kind) => (
            <button
              type="button"
              class={P + "-chip"}
              aria-pressed={kinds().has(kind)}
              onClick={() => toggle(kind)}
              title={kinds().has(kind) ? "Не искать здесь" : "Искать и здесь"}
            >
              <span class={P + "-dot"} style={{ background: KIND_COLOR[kind] }} />
              {KIND_LABEL[kind]}
            </button>
          )}
        </For>
        <span class={P + "-spacer"} />
        <Show
          when={index.error()}
          fallback={
            <span class={P + "-status"}>
              <Show when={index.progress()}>
                <ctx.ui.Loader size="small" />
              </Show>
              {status()}
            </span>
          }
        >
          {(error) => (
            <span class={P + "-status"} data-error title={error()}>
              Не все сессии прочитаны · {status()}
            </span>
          )}
        </Show>
      </div>

      <div class={P + "-body"}>
        <Show
          when={results().length > 0}
          fallback={
            <div class={P + "-empty"}>
              <Show
                when={debounced().trim()}
                fallback={
                  <>
                    <strong>Поиск по всему тексту сессий</strong>
                    <p>
                      Ищем в сессиях из списка слева: в ваших сообщениях, ответах, вызовах инструментов и выводе терминала.
                      Сессии субагентов и архив не входят. Слова через пробел ищутся вместе, «фраза в кавычках» — целиком.
                    </p>
                  </>
                }
              >
                <strong>Ничего не найдено</strong>
                <p>
                  Попробуйте другое слово или включите больше источников выше.
                  <Show when={index.progress()}> Индекс ещё строится.</Show>
                </p>
              </Show>
            </div>
          }
        >
          <div class={P + "-list"} ref={list} role="listbox" aria-label="Найденные сессии">
            <For each={results()}>
              {(result, at) => (
                <div
                  class={P + "-row"}
                  role="option"
                  data-index={at()}
                  aria-selected={at() === selected()}
                  onClick={() => setSelected(at())}
                  onDblClick={() => props.open(result.doc)}
                >
                  <div class={P + "-row-title"}>
                    <Marked pieces={result.title} />
                  </div>
                  <div class={P + "-row-meta"}>
                    <span>{[result.doc.project, date(result.doc.updated)].filter(Boolean).join(" · ")}</span>
                    <Show when={result.count > 0}>
                      <span class={P + "-count"} title="Совпадений в тексте">
                        {result.count}
                      </span>
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </div>
          <div class={P + "-detail"} ref={detail}>
            <Show when={current()}>
              {(result) => (
                <>
                  <div class={P + "-head"}>
                    <div class={P + "-head-text"}>
                      <div class={P + "-head-title"}>
                        <Marked pieces={result().title} />
                      </div>
                      <div class={P + "-head-meta"}>
                        {[result().doc.project, `обновлена ${date(result().doc.updated)}`].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <ctx.ui.Button variant="contrast" size="small" icon="arrow-right" onClick={() => props.open(result().doc)}>
                      Открыть
                    </ctx.ui.Button>
                  </div>
                  <Show when={result().hits.length === 0}>
                    <div class={P + "-more"}>Совпадение в заголовке.</div>
                  </Show>
                  <For each={result().hits}>
                    {(hit) => (
                      <div class={P + "-hit"} onClick={() => props.open(result().doc)} title="Открыть сессию">
                        <div class={P + "-hit-meta"}>
                          <span class={P + "-kind"}>
                            <span class={P + "-dot"} style={{ background: KIND_COLOR[hit.entry.kind] }} />
                            {KIND_SHORT[hit.entry.kind]}
                          </span>
                          <Show when={hit.entry.label}>
                            <span class={P + "-label"}>{hit.entry.label}</span>
                          </Show>
                          <span class={P + "-spacer"} />
                          <span>{date(hit.entry.time)}</span>
                        </div>
                        <div class={P + "-snippet"} data-code={hit.entry.kind === "tool" || hit.entry.kind === "shell" ? "" : undefined}>
                          <Marked pieces={hit.pieces} />
                        </div>
                      </div>
                    )}
                  </For>
                  <Show when={result().rest > 0}>
                    <div class={P + "-more"}>
                      {result().partial
                        ? `Ещё ${result().rest} — только с частью слов запроса.`
                        : `Ещё ${result().rest} не показано.`}
                    </div>
                  </Show>
                </>
              )}
            </Show>
          </div>
        </Show>
      </div>

      <div class={P + "-foot"}>
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> выбрать
        </span>
        <span>
          <kbd>Enter</kbd> открыть сессию
        </span>
        <span>
          <kbd>Esc</kbd> закрыть
        </span>
      </div>
    </div>
  )
}
