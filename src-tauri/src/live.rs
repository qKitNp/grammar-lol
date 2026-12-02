//! Opt-in live checking. Never reads the clipboard or records typing history.
use crate::live_engine::{splice, suggestions_for, Schedule, Suggestion};
use parking_lot::Mutex;
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};
use xa11y::{App, AppExt, Element, Rect, Role, TextRange};

const MAX_TEXT: u32 = 8_000;

#[derive(Default)]
pub struct LiveState(Mutex<Session>);

#[derive(Default)]
struct Session {
    enabled: bool,
    revision: u32,
    target: Option<Target>,
    suggestions: Vec<Suggestion>,
    schedule: Schedule,
    error: Option<String>,
}

struct Target {
    element: Element,
    text: String,
}

#[derive(Clone, Serialize)]
struct Presentation {
    revision: u32,
    suggestions: Vec<Suggestion>,
    rectangles: Vec<Rect>,
    origin: Rect,
    scale: f64,
}

fn desktop_reader_error(error: xa11y::Error) -> String {
    match error {
        xa11y::Error::PermissionDenied { instructions } =>
            format!("The desktop accessibility reader cannot start: {instructions}"),
        _ => "The desktop reader could not access the active app. It may be unavailable or unsupported; this does not necessarily mean permission is missing.".into(),
    }
}

fn focused_target() -> Result<Option<Target>, String> {
    let app = match App::foreground(Duration::ZERO) {
        Ok(app) => app,
        Err(xa11y::Error::SelectorNotMatched { .. }) => return Ok(None),
        Err(error) => return Err(desktop_reader_error(error)),
    };
    if app.as_element().pid() == Some(std::process::id()) {
        return Ok(None);
    }
    // Never walk unrelated applications, or use a field's name/value as its identity.
    let element = match app
        .locator("*[focused=true][editable=true][password=false]")
        .with_timeout(Duration::from_millis(150))
        .element()
    {
        Ok(element) => element,
        Err(_) => return Ok(None), // Unsupported or ambiguous editors fail closed.
    };
    if !matches!(element.role, Role::TextField | Role::TextArea)
        || !element.states.enabled
        || !element.states.visible
        || element.states.password
    {
        return Ok(None);
    }
    let text_api = element.text();
    let length = match text_api.length() {
        Ok(length) if length > 0 && length <= MAX_TEXT => length,
        _ => return Ok(None),
    };
    let text = text_api
        .read(TextRange {
            start: 0,
            end: length,
        })
        .map_err(|_| "This editor does not expose readable text.".to_string())?;
    if text.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(Target { element, text }))
}

fn hide(app: &tauri::AppHandle) {
    for label in ["live-highlights", "live-suggestions"] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.hide();
        }
    }
    let _ = app.emit_to(
        "live-suggestions",
        "live-presentation",
        Option::<Presentation>::None,
    );
    let _ = app.emit_to(
        "live-highlights",
        "live-presentation",
        Option::<Presentation>::None,
    );
}

fn invalidate(session: &mut Session, app: &tauri::AppHandle) {
    session.revision = session.revision.wrapping_add(1);
    session.schedule.changed(Instant::now());
    session.target = None;
    session.suggestions.clear();
    hide(app);
}

#[tauri::command]
pub async fn live_set_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<LiveState>();
        let mut session = state.0.lock();
        report(&mut session, &app, None);
        invalidate(&mut session, &app);
        session.enabled = false;
        if enabled {
            #[cfg(target_os = "linux")]
            if std::env::var_os("WAYLAND_DISPLAY").is_some() {
                return Err("Live highlights currently require an X11 session on Linux. Wayland does not provide reliable global overlay positioning.".into());
            }
            #[cfg(target_os = "macos")]
            if !crate::macos_permissions::accessibility_trusted() {
                return Err("macOS is denying Accessibility access to this running copy of Grammar.lol. If its switch is already on, the saved permission may belong to a different or rebuilt copy. Live suggestions cannot start until macOS trusts this copy; Input Monitoring is not required.".into());
            }
            // Surface backend-specific requirements before showing live checking as enabled.
            xa11y::provider().map_err(desktop_reader_error)?;
            session.enabled = true;
        }
        Ok(())
    }).await.map_err(|_| "Live checking could not start.".to_string())?
}

fn refresh(session: &mut Session, app: &tauri::AppHandle) -> Result<(), String> {
    let current = match focused_target() {
        Ok(Some(target)) => target,
        result => {
            if session.target.is_some() {
                invalidate(session, app);
            }
            return result.map(|_| ());
        }
    };
    let unchanged = session.target.as_ref().is_some_and(|old| {
        old.text == current.text && old.element.same_as(&current.element).unwrap_or(false)
    });
    if !unchanged {
        invalidate(session, app);
    }
    session.target = Some(current);
    // Follow scrolling/window movement without re-running inference.
    if !session.suggestions.is_empty() {
        present(session, app)?;
    }
    Ok(())
}

fn report(session: &mut Session, app: &tauri::AppHandle, error: Option<String>) {
    if session.error != error {
        session.error = error.clone();
        let _ = app.emit_to("main", "live-status", error);
    }
}

/// Native timers keep working while the main webview is hidden or suspended.
/// The worker never reads other applications unless the user has opted in.
pub fn start(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(350));
        let request = {
            let state = app.state::<LiveState>();
            let mut session = state.0.lock();
            if !session.enabled {
                continue;
            }
            if let Err(error) = refresh(&mut session, &app) {
                hide(&app);
                report(&mut session, &app, Some(error));
                continue;
            }
            if session.target.is_none() || !session.schedule.begin(Instant::now()) {
                continue;
            }
            // Re-read immediately before dispatch, after the debounce interval.
            match validate_target(&session, session.revision) {
                Ok(current) => Some((session.revision, current.text)),
                Err(_) => {
                    session.schedule.finish();
                    None
                }
            }
        };
        if let Some((revision, text)) = request {
            let request_app = app.clone();
            std::thread::spawn(move || {
                let result = tauri::async_runtime::block_on(crate::inference::proofread_text(
                    request_app.clone(),
                    text.clone(),
                ));
                let state = request_app.state::<LiveState>();
                let mut session = state.0.lock();
                session.schedule.finish();
                // No result is shown after disable, focus loss, or further typing.
                let Ok(current) = validate_target(&session, revision) else {
                    return;
                };
                match result {
                    Ok(corrected) if !corrected.trim().is_empty() && corrected.encode_utf16().count() <= (MAX_TEXT * 2) as usize => {
                        session.suggestions = suggestions_for(&text, &corrected);
                        session.target = Some(current);
                        report(&mut session, &request_app, None);
                        if session.suggestions.is_empty() { hide(&request_app); }
                        else if let Err(error) = present(&session, &request_app) {
                            hide(&request_app);
                            report(&mut session, &request_app, Some(error));
                        }
                    }
                    _ => report(&mut session, &request_app, Some(
                        "Live check failed. Check your provider in Settings → Account. Checks resume when you edit.".into())),
                }
            });
        }
    });
}

fn validate_target(session: &Session, revision: u32) -> Result<Target, String> {
    if !session.enabled || revision != session.revision {
        return Err("This suggestion is out of date.".into());
    }
    let saved = session
        .target
        .as_ref()
        .ok_or("The editor is no longer active.")?;
    let current =
        focused_target()?.ok_or("Return to the original editor to use this suggestion.")?;
    if current.text != saved.text || !saved.element.same_as(&current.element).unwrap_or(false) {
        return Err("The text or active editor changed. Wait for a fresh check.".into());
    }
    Ok(current)
}

fn position(window: &tauri::WebviewWindow, rect: Rect) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        window
            .set_position(tauri::PhysicalPosition::new(rect.x, rect.y))
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::PhysicalSize::new(
                rect.width.max(1),
                rect.height.max(1),
            ))
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        window
            .set_position(tauri::LogicalPosition::new(rect.x, rect.y))
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::LogicalSize::new(
                rect.width.max(1),
                rect.height.max(1),
            ))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn present(session: &Session, app: &tauri::AppHandle) -> Result<(), String> {
    let target = session.target.as_ref().ok_or("No active editor")?;
    let origin = target
        .element
        .bounds
        .ok_or("This editor does not expose its position.")?;
    let mut rectangles = Vec::new();
    for suggestion in &session.suggestions {
        // Missing range geometry is allowed: the review panel still shows the suggestion.
        if let Ok(rects) = target.element.text().bounds(TextRange {
            start: suggestion.start,
            end: suggestion.end,
        }) {
            rectangles.extend(rects);
        }
    }
    let highlights = app
        .get_webview_window("live-highlights")
        .ok_or("Missing highlight window")?;
    let panel = app
        .get_webview_window("live-suggestions")
        .ok_or("Missing suggestion window")?;
    position(&highlights, origin)?;
    highlights
        .set_ignore_cursor_events(true)
        .map_err(|e| e.to_string())?;
    // Keep the review panel inside the editor's monitor, away from its caret.
    if let Some(monitor) = highlights.current_monitor().map_err(|e| e.to_string())? {
        let scale = monitor.scale_factor();
        let size = monitor.size();
        let pos = monitor.position();
        panel
            .set_position(tauri::PhysicalPosition::new(
                pos.x + size.width as i32 - (340.0 * scale) as i32,
                pos.y + size.height as i32 - (300.0 * scale) as i32,
            ))
            .map_err(|e| e.to_string())?;
    }
    let scale = if cfg!(target_os = "windows") {
        highlights.scale_factor().unwrap_or(1.0)
    } else {
        1.0
    };
    let payload = Presentation {
        revision: session.revision,
        suggestions: session.suggestions.clone(),
        rectangles,
        origin,
        scale,
    };
    app.emit_to("live-highlights", "live-presentation", &payload)
        .map_err(|e| e.to_string())?;
    app.emit_to("live-suggestions", "live-presentation", &payload)
        .map_err(|e| e.to_string())?;
    highlights.show().map_err(|e| e.to_string())?;
    panel.show().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn live_accept(
    app: tauri::AppHandle,
    revision: u32,
    start: u32,
    end: u32,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<LiveState>();
        let mut session = state.0.lock();
        let result = (|| {
            let current = validate_target(&session, revision)?;
            let suggestion = session
                .suggestions
                .iter()
                .find(|s| s.start == start && s.end == end)
                .ok_or("Suggestion no longer available")?;
            let replacement = splice(&current.text, suggestion)?;
            current
                .element
                .select_text(suggestion.start, suggestion.end)
                .map_err(|_| "This editor does not support selecting a suggestion.")?;
            let verified = validate_target(&session, revision)?;
            let text_api = verified.element.text();
            let selected = if suggestion.start == suggestion.end {
                text_api.caret().ok().flatten() == Some(suggestion.start)
            } else {
                text_api.selections().is_ok_and(|ranges| {
                    ranges.len() == 1
                        && ranges[0].start == suggestion.start
                        && ranges[0].end == suggestion.end
                })
            };
            if !selected {
                return Err("The editor could not select the exact suggestion.".into());
            }
            #[cfg(target_os = "macos")]
            {
                // AXSelectedText replaces only this range and preserves surrounding formatting.
                current
                    .element
                    .type_text(&suggestion.replacement)
                    .map_err(|_| "This editor does not support replacing a suggestion.")?;
            }
            #[cfg(not(target_os = "macos"))]
            {
                use enigo::{Enigo, Keyboard, Settings};
                // UIA TypeText / AT-SPI InsertText do not replace a selection.
                // Send one explicit accepted edit through the editor's normal input
                // path, preserving surrounding formatting and native undo behavior.
                let mut keyboard = Enigo::new(&Settings::default())
                    .map_err(|_| "Keyboard access is unavailable.")?;
                if suggestion.replacement.is_empty() {
                    keyboard
                        .key(enigo::Key::Backspace, enigo::Direction::Click)
                        .map_err(|_| "Could not remove the selected text.")?;
                } else {
                    keyboard
                        .text(&suggestion.replacement)
                        .map_err(|_| "Could not insert the correction.")?;
                }
                // Input delivery is asynchronous in some editors.
                std::thread::sleep(Duration::from_millis(100));
            }
            if current.element.text().read_all().map_err(|_| {
                "Could not verify the replacement. Check your editor before retrying."
            })? != replacement
            {
                return Err(
                    "The editor changed the replacement. Check your text before retrying.".into(),
                );
            }
            Ok(())
        })();
        if result.is_ok() {
            invalidate(&mut session, &app);
        }
        result
    })
    .await
    .map_err(|_| "Could not apply the suggestion.".to_string())?
}

#[tauri::command]
pub async fn live_dismiss(
    app: tauri::AppHandle,
    revision: u32,
    start: u32,
    end: u32,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<LiveState>();
        let mut session = state.0.lock();
        if revision != session.revision {
            return Ok(());
        }
        let Some(index) = session
            .suggestions
            .iter()
            .position(|s| s.start == start && s.end == end)
        else {
            return Ok(());
        };
        session.suggestions.remove(index);
        if session.suggestions.is_empty() {
            hide(&app);
            Ok(())
        } else {
            present(&session, &app)
        }
    })
    .await
    .map_err(|_| "Could not dismiss the suggestion.".to_string())?
}

#[cfg(test)]
mod reader_error_tests {
    use super::*;
    #[test]
    fn preserves_the_actual_backend_permission_requirement() {
        let message = desktop_reader_error(xa11y::Error::PermissionDenied {
            instructions: "Screen Recording is required by this backend.".into(),
        });
        assert!(message.contains("Screen Recording"));
        assert!(!message.contains("Check accessibility access"));
    }
}
