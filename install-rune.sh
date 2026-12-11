#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
case "$(uname -s)" in
  Linux) data="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode" ;;
  Darwin) data="$HOME/Library/Application Support/rune-opencode" ;;
  *) printf 'This installer supports Rune on Linux and macOS.\n' >&2; exit 1 ;;
esac

plugin="$data/plugins/opencode-search"
mkdir -p -- "$plugin"
install -m 0644 "$root/rune/init.js" "$root/rune/plugin.toml" "$plugin/"
mkdir -p -- "$plugin/icons"
install -m 0644 "$root"/rune/icons/*.svg "$plugin/icons/"
printf 'Installed %s. Reopen Rune or reload it in Settings → Extensions → Plugins, then approve it.\n' "$plugin"
