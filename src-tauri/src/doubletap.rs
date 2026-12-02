//! Cross-platform double-tap-Right-Shift detector.
//!
//! On macOS uses a CGEventTap on a dedicated thread. That needs:
//! - **Accessibility** for event listening and the Cmd+C / Cmd+V replace flow.
//!
//! A separate Input Monitoring grant is not required when Accessibility is granted.
//!
//! On Windows and Linux (X11) uses `rdev::listen`. Emits "doubletap-rshift" to
//! the frontend when Right Shift is tapped twice within DOUBLE_TAP_WINDOW_MS
//! with no intervening keyboard or mouse activity.
//!
//! On macOS we retry installing the tap until permissions are granted — users
//! often enable them mid-onboarding after the first failed attempt.

use tauri::{AppHandle, Manager, Runtime};

// Slightly generous window — 300ms felt too tight for many users.
const DOUBLE_TAP_WINDOW_MS: u128 = 450;
const STATUS_EVENT: &str = "doubletap-status";

#[derive(Clone, serde::Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
enum ShortcutStatus {
    PermissionsMissing { accessibility: bool, input_monitoring: bool },
    ListenerUnavailable,
    Ready,
}
const TRIGGER_EVENT: &str = "doubletap-rshift";

pub fn start<R: Runtime>(app: AppHandle<R>) {
    std::thread::Builder::new()
        .name("doubletap-rshift".into())
        .spawn(move || imp::run(app))
        .expect("failed to spawn doubletap thread");
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use core_foundation::runloop::{kCFRunLoopCommonModes, CFRunLoop};
    use core_graphics::event::{
        CGEventTap, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventType,
        EventField, KeyCode,
    };
    use tauri::Emitter;

    struct State {
        last_rshift_down: Option<Instant>,
        clean: bool,
        rshift_held: bool,
    }

    pub fn run<R: Runtime>(app: AppHandle<R>) {
        // Accessibility permits both listening and posting events.
        // Re-emit the toast periodically so the frontend still hears it if it
        // registered listeners after the first failure at process start.
        let mut last_warn = Instant::now()
            .checked_sub(Duration::from_secs(60))
            .unwrap_or_else(Instant::now);
        let tap = loop {
            let ax = crate::macos_permissions::accessibility_trusted();
            let listen = crate::macos_permissions::input_monitoring_granted();
            if !ax {
                eprintln!(
                    "[doubletap] waiting for permissions (accessibility={ax}, input_monitoring={listen})"
                );
                if last_warn.elapsed() >= Duration::from_secs(8) {
                    last_warn = Instant::now();
                    let _ = app.emit(STATUS_EVENT, ShortcutStatus::PermissionsMissing { accessibility: ax, input_monitoring: listen });
                }
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }

            let state: Mutex<State> = Mutex::new(State {
                last_rshift_down: None,
                clean: true,
                rshift_held: false,
            });

            let app_for_cb = app.clone();
            let tap_result = CGEventTap::new(
                CGEventTapLocation::HID,
                CGEventTapPlacement::HeadInsertEventTap,
                CGEventTapOptions::ListenOnly,
                vec![
                    CGEventType::FlagsChanged,
                    CGEventType::KeyDown,
                    CGEventType::LeftMouseDown,
                    CGEventType::RightMouseDown,
                ],
                move |_proxy, etype, event| {
                    let Ok(mut s) = state.lock() else { return None };

                    match etype {
                        CGEventType::FlagsChanged => {
                            let keycode =
                                event.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE)
                                    as u64;
                            if keycode != KeyCode::RIGHT_SHIFT as u64 {
                                // Any other modifier change (including left shift)
                                // dirties the sequence.
                                s.clean = false;
                                s.last_rshift_down = None;
                                s.rshift_held = false;
                                return None;
                            }
                            if s.rshift_held {
                                // This is the release half of the transition.
                                s.rshift_held = false;
                                return None;
                            }
                            // Press edge of right shift.
                            s.rshift_held = true;
                            let now = Instant::now();
                            let fired = matches!(
                                s.last_rshift_down,
                                Some(prev)
                                    if s.clean
                                        && now.duration_since(prev).as_millis()
                                            <= DOUBLE_TAP_WINDOW_MS
                            );
                            if fired {
                                eprintln!("[doubletap] Right Shift double-tap detected");
                                app_for_cb.state::<crate::sound::SoundHandle>().play_click();
                                let _ = app_for_cb.emit(TRIGGER_EVENT, ());
                                s.last_rshift_down = None;
                            } else {
                                s.last_rshift_down = Some(now);
                            }
                            s.clean = true;
                        }
                        CGEventType::KeyDown
                        | CGEventType::LeftMouseDown
                        | CGEventType::RightMouseDown => {
                            s.clean = false;
                            s.last_rshift_down = None;
                        }
                        _ => {}
                    }
                    None
                },
            );

            match tap_result {
                Ok(t) => break t,
                Err(()) => {
                    eprintln!(
                        "[doubletap] CGEventTapCreate failed (permissions or secure input?); retrying…"
                    );
                    if last_warn.elapsed() >= Duration::from_secs(8) {
                        last_warn = Instant::now();
                        let _ = app.emit(STATUS_EVENT, ShortcutStatus::ListenerUnavailable);
                    }
                    std::thread::sleep(Duration::from_secs(2));
                }
            }
        };

        let loop_source = match tap.mach_port.create_runloop_source(0) {
            Ok(s) => s,
            Err(_) => {
                eprintln!("[doubletap] create_runloop_source failed");
                let _ = app.emit(STATUS_EVENT, ShortcutStatus::ListenerUnavailable);
                return;
            }
        };
        let current = CFRunLoop::get_current();
        unsafe {
            current.add_source(&loop_source, kCFRunLoopCommonModes);
        }
        tap.enable();
        let _ = app.emit(STATUS_EVENT, ShortcutStatus::Ready);
        eprintln!("[doubletap] event tap installed; waiting for double-tap Right Shift");

        CFRunLoop::run_current();
    }
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
mod imp {
    use super::*;
    use std::sync::Mutex;
    use std::time::Instant;

    use rdev::{listen, Button, Event, EventType, Key};
    use tauri::Emitter;

    struct State {
        last_rshift_down: Option<Instant>,
        clean: bool,
        rshift_held: bool,
    }

    pub fn run<R: Runtime>(app: AppHandle<R>) {
        let state: Mutex<State> = Mutex::new(State {
            last_rshift_down: None,
            clean: true,
            rshift_held: false,
        });

        let app_for_cb = app.clone();
        let callback = move |event: Event| {
            let Ok(mut s) = state.lock() else { return };

            match event.event_type {
                EventType::KeyPress(Key::ShiftRight) => {
                    if s.rshift_held {
                        return;
                    }
                    s.rshift_held = true;
                    let now = Instant::now();
                    let fired = matches!(
                        s.last_rshift_down,
                        Some(prev)
                            if s.clean
                                && now.duration_since(prev).as_millis() <= DOUBLE_TAP_WINDOW_MS
                    );
                    if fired {
                        app_for_cb.state::<crate::sound::SoundHandle>().play_click();
                        let _ = app_for_cb.emit(TRIGGER_EVENT, ());
                        s.last_rshift_down = None;
                    } else {
                        s.last_rshift_down = Some(now);
                    }
                    s.clean = true;
                }
                EventType::KeyRelease(Key::ShiftRight) => {
                    s.rshift_held = false;
                }
                EventType::KeyPress(_)
                | EventType::ButtonPress(Button::Left)
                | EventType::ButtonPress(Button::Middle)
                | EventType::ButtonPress(Button::Right) => {
                    s.clean = false;
                    s.last_rshift_down = None;
                }
                _ => {}
            }
        };

        if let Err(err) = listen(callback) {
            eprintln!("[doubletap] rdev::listen failed: {:?}", err);
            let _ = app.emit(STATUS_EVENT, ShortcutStatus::ListenerUnavailable);
            return;
        }
        eprintln!("[doubletap] listener installed; waiting for double-tap Right Shift");
    }
}
