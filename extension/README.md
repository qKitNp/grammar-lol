# Grammar.lol Chrome extension prototype

Development work, not a Grammarly replacement release. Google Docs inline
underlines, suggestion cards, two replacements, and native Undo passed a live
Chrome test on December 1, 2026, using the paired desktop provider. It refuses
to paste unless Docs returns the exact selected text to its copy handler.

## Setup

1. Build and open the desktop app.
2. Open chrome://extensions, enable Developer mode, and Load unpacked this directory.
3. Copy the extension ID from its popup into Grammar.lol Settings → Browser extension.
4. Enable the connection; copy its pairing token into the popup and test it.
5. On a disposable page, choose Enable on this site. Text is automatically sent
   through the desktop app to your configured provider, which may be remote.
6. Re-pair after restarting the app. Disconnecting revokes the token.

The service listens only on 127.0.0.1:17846, validates Host and Origin, and
requires a pairing token. The token lives in trusted extension storage. The
extension does not store document text or provider credentials. Disabled sites
are checked again in the background worker, even for previously injected scripts.

## Prototype behavior

- Debounced checks, UTF-16 ranges, stale-result rejection, inline accept/dismiss.
- Hover a flagged word to open its card; moving onto a button keeps it open.
  Slight pointer movement while pressing a button does not cancel acceptance.
- Inputs, textareas, contenteditable, and a separate Docs SVG text adapter.
- Explicit per-origin opt-in, password exclusion, IME composition handling.
- Editor insertText for ordinary replacements; Docs copy/paste event handlers.
- No OS clipboard reads or writes.

## Release blockers

- Expand Docs tests to rich formatting, multiple pages, zoom, and collaboration.
- Docs uses an undocumented annotation opt-in with this extension’s own ID;
  some sessions may not expose text labels. No other extension ID is used.
- Docs currently checks visible text only and cannot replace cross-node or
  insertion-only suggestions.
- Test mirror geometry for zoom, transforms, bidi, clipping, and wrapping.
- Rich editor textContent does not yet model block line breaks reliably.
- Add shadow DOM and iframe adapters and verify keyboard navigation.
- Improve offline recovery, pairing persistence, multi-tab scheduling and limits.
- No parity claim for tone, rewrites, explanations, plagiarism, citations,
  personal dictionary, language preferences, or other Grammarly features.

## Live test evidence

On the supplied disposable document tab, the installed extension paired with
127.0.0.1:17846 and generated suggestions through the configured ChatGPT provider.
Accepted “ok” → “Ok,” and “yesterday.Another” → “yesterday. Another”; both were
undone successfully using Docs' native Undo. The second edit rewrapped a line,
revealing and fixing an overly strict comparison of rendered line breaks.
The verifier now waits up to two seconds for annotation updates and compares
normalized whitespace while retaining the paragraph count. It never retries
an edit. No guarantee is made for edits spanning annotated runs.

The desktop app remains paired for the current process lifetime; restarting it
requires a new pairing token. A fresh popup reads the clearer local-connection
status wording. Re-enable the site after changing dynamically registered script
files during development, so Chrome refreshes the registered content scripts.

Additional live checks verified Remove and uppercase replacements with slight
pointer movement while pressing the suggestion button, followed by native Undo.
Automated hover tests cover delayed opening/closing, crossing into the card,
Escape, dragging, invalidation, and pressed-pointer movement over a button.
