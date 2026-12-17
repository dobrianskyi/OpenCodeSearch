# OpenCodeSearch

Search the full text of [OpenCode Desktop](https://opencode.ai) sessions, including messages, assistant replies, tool calls and terminal output. For example, search for an issue number to find the conversation where an agent created it.

## Search scope

The plugin searches top-level sessions visible in the sidebar. It excludes subagent sessions, archived sessions and archived projects. Deleted sessions and history from older versions that the server no longer returns are unavailable.

The plugin uses the server API (`session.list({ parentID: null, archived: false })`), just like the built-in palette. It never reads or changes the database directly.

Enter several words to require all of them anywhere in a session. Use `"double quotes"` for an exact phrase. Search ignores case and treats the Russian letters **ё** and **е** as equivalent.

## OpenCode Rune

Requires plugin API 1.15 (tested with `dev-590`).

```sh
git clone https://github.com/dobrianskyi/OpenCodeSearch.git
cd OpenCodeSearch
./install-rune.sh
```

Reload and approve the plugin in Settings → Extensions → Plugins. To update, run `git pull --ff-only` and `./install-rune.sh` again. The installer copies the bundle and icons from `rune/`.

Open search with the magnifying glass in the sidebar header, `Ctrl+Shift+K` (`Cmd+Shift+K` on Mac) or `/search query`. Rune uses a separate search dialog rather than adding sessions to the global palette.

- Filter by project or source: your messages, assistant replies, tools, terminal output, reasoning or system messages.
- The left pane lists sessions, projects and match counts. The right pane shows excerpts with source icons, timestamps and highlighted matches.
- Click an excerpt to open its session and briefly highlight the matching turn.
- **Keep Find in session open** opens Rune's `Ctrl+F` bar at startup, when switching sessions and when returning to the window. Focus returns to the composer. If you close the bar with `Esc`, it reopens on the next session switch. Disable this in Settings → Plugins. Rune does not let plugins set the Find query.

The plugin yields between batches because Rune stops plugins that run for more than 250 ms without yielding. Navigation diagnostics appear in the plugin console under `[opencode-search]`.

## OpenCode Desktop (Electron)

Requires OpenCode Desktop 2.4+ on Linux or macOS.

```sh
git clone https://github.com/dobrianskyi/OpenCodeSearch.git
```

Add the checkout directory to `plugins` in `~/.config/opencode/opencode.jsonc` and reopen Desktop:

```jsonc
{
  "plugins": ["/path/to/OpenCodeSearch"]
}
```

Check Settings → Extensions → Plugins. Keep the checkout in place because Desktop loads the plugin directly. The repository includes `dist/`, so installation does not require Node.js. To update, run `git pull --ff-only` and reopen Desktop.

### Search session text

Press `Ctrl+Shift+K` (`Cmd+Shift+K` on Mac), click the titlebar magnifying glass or type `/search query`.

- Select a session on the left with `↑` and `↓`. The right pane highlights matches in excerpts and identifies the author, tool or terminal.
- Click an excerpt to jump to that match. Press `Enter`, double-click a session or click **Open** to jump to the first match. Press `Esc` to close.
- Filter by project or text source. All sources except reasoning are enabled by default. The plugin remembers your source filters.
- Use **Search session text: hide titlebar button** to hide the button. Customize shortcuts in Settings → Shortcuts. The native **Search sessions** command uses `Ctrl+Shift+F`.

**Search everything** also lists visible sessions under **Sessions: full text**. The palette indexes up to one million characters per session, prioritizing conversation over tool output. Open the search dialog for excerpts and the full index.

### Indexing

At window startup the plugin reads messages in pages of 50, processing four sessions at a time. The index stays in window memory. Server events and opening the search dialog refresh changed sessions, including completed replies, new sessions, renames, archives and deletions. Tool output is text only; files and images are skipped. Long output is limited to the first and last 32,000 characters.

### Jumping to matches

The Electron plugin API does not expose timeline scrolling, so navigation uses the app's own UI:

1. If a turn is not loaded, `#message-<turn-id>` asks Desktop to load the history and scroll to that turn.
2. For messages and assistant replies the plugin fills the built-in `Ctrl+F` bar and advances to the right occurrence. Desktop stops following live output, scrolls and highlights the match. The bar stays open; press `Enter` for the next occurrence.
3. For tools, terminal output and reasoning, the plugin locates `data-timeline-part-id`, highlights text with the CSS Custom Highlight API and briefly outlines the part. For collapsed output only the tool call may be visible.

Navigation logs use the `[opencode-search]` prefix. On Linux see `~/.config/ai.opencode.desktop/logs/<launch-time>/renderer.log`. If Desktop changes its markup, a session may still open even when the jump fails.

## Development

- `src/rune.cjs`: Rune search dialog and navigation.
- `src/gui.tsx`: Electron commands, titlebar button, dialog and palette entries.
- `src/indexer.ts`: session and message reads through `ServerRef.client` and event-driven updates.
- `src/extract.ts`: message text and palette keywords.
- `src/search.ts`: matching, ranking and highlighted excerpts.
- `src/reveal.ts`: timeline navigation and highlighting.
- `src/view.tsx` and `src/style.ts`: search UI and OpenCode theme variables.

```sh
npm ci
npm run typecheck
npm test
npm run build:rune
npm run build
npm run dev  # Watch Electron sources
```

Commit rebuilt bundles with source changes.
