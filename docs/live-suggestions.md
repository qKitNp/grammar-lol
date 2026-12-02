# Live suggestions

This is an experimental desktop integration for macOS, Windows and Linux/X11.
For the separate Chrome extension and Google Docs adapter, see
[the extension guide](../extension/README.md). The native integration uses `xa11y` 0.16.2, an MIT
licensed adapter for AX, UI Automation and AT-SPI respectively. The dependency
requires Rust 1.88 or later. Linux builds additionally need `libxkbcommon-dev`.

## Data flow

1. After onboarding, the main webview reads the persisted, default-off preference.
2. While enabled, a native Rust worker polls approximately every 350 ms. Calls
   are serialized; a slow provider cannot accumulate polling work. Polling and
   debounce do not depend on JavaScript timers, which hidden webviews can suspend.
3. The Rust backend resolves the foreground application's unique focused,
   editable, visible, enabled, non-password TextField or TextArea. Other roles
   are excluded. It reads at most 8,000 UTF-16 code units using the text API,
   never a clipboard capture or synthetic select-all operation.
4. Text or element identity changes invalidate the native revision and hide the
   old overlays. Unchanged snapshots refresh highlight geometry to follow
   scrolling and window movement.
5. After 900 ms without a new revision, the native scheduler asks the existing provider
   to proofread. Native code revalidates the revision, focused element identity,
   and exact source text before dispatch. Only one live inference is in flight.
6. Word-level diffs produce UTF-16 ranges, original substrings and replacements.
   Old responses are discarded. Empty responses fail; unchanged source is not
   retried continuously after a failure. Outer whitespace is restored because
   the existing inference function trims its response.
7. Native code maps the validated suggestions to on-screen line
   fragments. A transparent, non-focusable, click-through window draws the
   underlines. A separate non-focusable panel offers Accept and Dismiss without
   stealing the editor's keyboard focus. Missing range geometry leaves the
   suggestion in the panel.
8. Accept rechecks the focused element and complete source text, validates UTF-16
   boundaries and the original substring, then selects the exact range. macOS
   writes AXSelectedText. Windows and Linux verify the selection and send the
   accepted replacement through Enigo (Backspace for deletions). Neither path
   replaces the entire document or uses the clipboard. The resulting text is
   read back and compared with the expected edit; uncertain delivery is reported
   rather than retried automatically.

Suggestions are addressed by revision and range, not their position in the
panel; dismissing one cannot make an old click accept a different suggestion.
Dismissals last until the source text or focused element changes. Successful
acceptance invalidates the snapshot and triggers a fresh check. At most 20
suggestions are shown per check.

Live snapshots and suggestions stay in memory. They are not stored in SQLite or
written to application logs. Enabling live suggestions authorizes automatic
provider requests for eligible fields; this is explained beside the switch.
Disabling prevents new snapshots/requests and invalidates results. A request
already sent to the provider is not cancelled. The existing manual shortcut
pauses native live checking before it captures or replaces text.

## Compatibility boundaries

- Accessibility permission is required on macOS; editors must expose usable
  editable text APIs on every platform. Ambiguous or unsupported controls are
  skipped. This does not guarantee support for every application.
- Linux Wayland is explicitly rejected when enabling: globally positioned
  overlay windows are not reliable there. X11 is the supported Linux session.
- Canvas editors and controls represented as Document or other non-text-field
  roles are excluded. Rich document integration needs separate work.
- Some apps expose text but cannot select or replace ranges. They can receive
  suggestions, but acceptance reports the unsupported operation.
- Native editing APIs do not offer an atomic compare-and-replace transaction.
  The app checks immediately before editing and verifies afterward. Typing or
  switching apps during acceptance remains a platform race to exercise in
  manual testing, particularly for synthetic input on Windows/Linux.
- The panel currently supports mouse acceptance; because it does not take
  focus, dedicated keyboard navigation requires a follow-up interaction design.
- IME composition events are not exposed consistently across applications. A
  typing pause can check an intermediate composition; typing again invalidates
  the result. No changes are applied automatically.
- Password fields are excluded using platform metadata. Ordinary fields can
  still contain sensitive text: keep live checking off when you do not want
  automatic provider requests. Per-application exclusions are future work.

## Verification

Automated checks:

```sh
bun test
bun run build
cargo check --manifest-path src-tauri/Cargo.toml --all-targets
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

The frontend tests cover preference synchronization, manual shortcut pause/resume,
StrictMode cleanup/setup, and permission failure. Rust tests cover debounce,
one-in-flight scheduling across changes, retry prevention, Unicode offsets,
insertions/deletions, whitespace, stale ranges and split surrogate pairs. CI
runs Rust checks/tests on all three desktop OSes.

Before marking a PR ready for review, verify on each OS using a dedicated test
editor and a connected provider:

- With live checking off, typing makes no provider request.
- Enable; type `She go home.` and pause. Confirm an underline and `go → goes`.
- Accept one suggestion; check surrounding text, caret and native undo.
- Dismiss one of two suggestions; accept the other and confirm the right range.
- Keep typing while a response is pending; old results must not reappear.
- Switch between fields containing identical text; old suggestions must not
  apply to the new field. Repeat while accepting a suggestion.
- Scroll, resize, move between monitors (including mixed DPI), and cover the
  editor with another app; highlights must follow or disappear.
- Test emoji, combining characters, CJK, RTL text, wrapped lines, IME input,
  insertions, deletions and leading/trailing whitespace.
- Verify password, read-only, unsupported and oversized fields are skipped.
- Disable during a request, sign out, and simulate provider failure.
- Use the original Right Shift shortcut while a live check is pending.
- Confirm enabling on Wayland reports the X11 limitation and stays disabled.

Compile/test success is not evidence that these cross-application interactions
have passed. Record actual manual results in the PR rather than checking these
items on the strength of unit tests.

## API references

- [xa11y platform capabilities](https://xa11y.dev/reference/platform-details/)
- [Apple parameterized text bounds](https://developer.apple.com/documentation/applicationservices/kaxboundsforrangeparameterizedattribute)
- [Windows UI Automation TextPattern](https://learn.microsoft.com/en-us/dotnet/framework/ui-automation/ui-automation-textpattern-overview)
- [AT-SPI Text](https://gnome.pages.gitlab.gnome.org/at-spi2-core/libatspi/iface.Text.html)
