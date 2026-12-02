# Grammar.lol

Proofread anywhere, instantly — powered by **your** ChatGPT or SuperGrok subscription.

Select text in any app, double-tap **Right Shift**, and Grammar.lol corrects grammar, spelling, and punctuation in place. History stays on your machine. There is no Grammar.lol backend and no license key.

## How it works

1. **Onboarding** — grant Accessibility, then sign in with ChatGPT or SuperGrok.
2. **Shortcut** — double-tap Right Shift to capture the current selection (or select-all if nothing is selected).
3. **Correction** — text is sent only to OpenAI (ChatGPT) or xAI (SuperGrok) using your subscription OAuth token.
4. **Replace** — the corrected text is pasted back into the original app.

## Live suggestions (experimental)

Enable **Settings → Behaviour → Live suggestions** to check supported desktop
text fields after a 900 ms typing pause. Grammar.lol underlines suggested changes
and shows an Accept / Dismiss panel. Each acceptance verifies that the active
editor and its text still match the checked version. The existing Right Shift
shortcut remains available and pauses live checking while it runs.

Live checking is **off by default**. Enabling it automatically sends the active
supported field (up to 8,000 UTF-16 code units) to your selected provider, without
selecting text or pressing the shortcut. Password fields, read-only controls,
Grammar.lol's own fields, and unsupported editors are excluded. Live checks are
not added to the local proof history. An already dispatched request can finish
after live checking is switched off; its suggestions are discarded.

The accessibility integration targets macOS, Windows, and Linux/X11. Support
depends on the editor exposing editable text and ranges. Wayland overlays,
canvas editors, and rich document editors are not supported in this first
version. Some fields can show a suggestion panel without inline geometry.
Windows and Linux acceptance selects the exact range and types the accepted
replacement through the editor's input path. macOS writes the selected range
through Accessibility. Automatic checks never simulate keys or copy text.
See [live checking architecture and verification](docs/live-suggestions.md).

## Chrome extension (experimental)

The unpacked Chrome extension adds automatic underlines, hover suggestion cards,
Accept / Dismiss actions, and a Google Docs adapter. Pair it with the desktop app
under **Settings → Browser extension**, then opt in on each website. The bridge
listens only on localhost; proofreading uses your selected provider, which may
be remote. No macOS Accessibility permission is needed for the browser adapter.
See [extension setup, tested behavior, and limitations](extension/README.md).

## Providers

| Provider | Auth | Usage |
|----------|------|--------|
| **ChatGPT** | Browser OAuth (Codex / ChatGPT account) | Free, Go, Plus, and Pro plans |
| **SuperGrok** | Device-code OAuth at accounts.x.ai | SuperGrok or eligible X Premium+ |

Pick one provider during onboarding. Switch later in **Settings → Account**. Choose a model there as well.

## Privacy

- Proof history is stored locally in SQLite on your machine.
- Writing is sent only to the provider you signed in with, for that correction.
- If you enable live suggestions, eligible active fields are sent automatically after a typing pause.
- OAuth tokens are saved under the app config directory with restricted permissions (`0600` on Unix) — never committed to this repo.

## Develop

```bash
bun install
bun run tauri dev
```

Requirements: Rust toolchain, platform build tools (Xcode CLT on macOS), [Bun](https://bun.sh).

## Build

```bash
bun run tauri build
```

macOS app output:

```text
src-tauri/target/release/bundle/macos/Grammar.lol.app
```

## Stack

- [Tauri 2](https://tauri.app) + React + TypeScript + Vite
- SQLite (local ledger)
- ChatGPT Codex OAuth / xAI SuperGrok device-code OAuth

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Please read the [Code of Conduct](CODE_OF_CONDUCT.md) and report security issues via [SECURITY.md](SECURITY.md).

## License

[GNU General Public License v3.0](LICENSE) (GPL-3.0-only).
