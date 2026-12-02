//! Explicitly enabled, authenticated loopback service for the browser extension.
use parking_lot::Mutex;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::{io::Read, sync::{Arc, atomic::{AtomicBool, Ordering}}, time::Duration};
use tauri::Manager;
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

const ADDRESS: &str = "127.0.0.1:17846";
const MAX_BODY: usize = 64_000;

#[derive(Default)]
pub struct BrowserBridge(Mutex<Option<Connection>>);
struct Connection {
    stop: Arc<AtomicBool>,
    token: String,
    extension_id: String,
}
#[derive(Serialize)]
pub struct BridgeStatus {
    enabled: bool,
    endpoint: &'static str,
    token: Option<String>,
    extension_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CheckRequest { text: String }

fn valid_extension_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b))
}
fn header<'a>(request: &'a Request, name: &'static str) -> Option<&'a str> {
    request.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str())
}
fn authorized(host: &str, origin: Option<&str>, authorization: Option<&str>, id: &str, token: &str) -> bool {
    host == ADDRESS
        && origin.is_none_or(|origin| origin == format!("chrome-extension://{id}"))
        && authorization == Some(format!("Bearer {token}").as_str())
}
fn respond(request: Request, status: u16, value: serde_json::Value, origin: &str) {
    let mut response = Response::from_string(value.to_string()).with_status_code(StatusCode(status));
    for (name, value) in [
        ("Content-Type", "application/json"),
        ("Cache-Control", "no-store"),
        ("Access-Control-Allow-Origin", origin),
        ("Vary", "Origin"),
        ("Access-Control-Allow-Methods", "POST, GET, OPTIONS"),
        ("Access-Control-Allow-Headers", "Authorization, Content-Type"),
    ] {
        if let Ok(header) = Header::from_bytes(name, value) { response.add_header(header); }
    }
    let _ = request.respond(response);
}
fn serve(mut request: Request, app: &tauri::AppHandle, id: &str, token: &str, stop: &AtomicBool) {
    let origin = format!("chrome-extension://{id}");
    let valid_origin = header(&request, "Origin").is_none_or(|v| v == origin);
    if stop.load(Ordering::Relaxed) || header(&request, "Host") != Some(ADDRESS) || !valid_origin {
        respond(request, 403, serde_json::json!({"error":"Connection not authorized."}), &origin);
        return;
    }
    if request.method() == &Method::Options {
        respond(request, 204, serde_json::json!(null), &origin);
        return;
    }
    if !authorized(header(&request, "Host").unwrap_or(""), header(&request, "Origin"),
        header(&request, "Authorization"), id, token) {
        respond(request, 401, serde_json::json!({"error":"Pair this extension in Grammar.lol Settings."}), &origin);
        return;
    }
    if request.method() == &Method::Get && request.url() == "/v1/status" {
        respond(request, 200, serde_json::json!({"connected":true,"protocol":1}), &origin);
        return;
    }
    if request.method() != &Method::Post || request.url() != "/v1/check" {
        respond(request, 404, serde_json::json!({"error":"Unknown endpoint."}), &origin);
        return;
    }
    if !header(&request, "Content-Type").is_some_and(|v| v.split(';').next() == Some("application/json"))
        || request.body_length().is_none_or(|size| size > MAX_BODY) {
        respond(request, 413, serde_json::json!({"error":"Expected bounded JSON request."}), &origin);
        return;
    }
    let mut bytes = Vec::new();
    if request.as_reader().take((MAX_BODY + 1) as u64).read_to_end(&mut bytes).is_err() || bytes.len() > MAX_BODY {
        respond(request, 400, serde_json::json!({"error":"Could not read request."}), &origin);
        return;
    }
    let body: CheckRequest = match serde_json::from_slice(&bytes) {
        Ok(body) => body,
        Err(_) => { respond(request, 400, serde_json::json!({"error":"Invalid request."}), &origin); return; }
    };
    if body.text.trim().is_empty() || body.text.encode_utf16().count() > 8000 {
        respond(request, 400, serde_json::json!({"error":"Check between 1 and 8000 characters at a time."}), &origin);
        return;
    }
    // Serialized by the server thread; never dispatch concurrent model requests here.
    let result = tauri::async_runtime::block_on(crate::inference::proofread_text(app.clone(), body.text.clone()));
    if stop.load(Ordering::Relaxed) {
        respond(request, 403, serde_json::json!({"error":"Browser connection disabled."}), &origin);
        return;
    }
    match result {
        Ok(corrected) if !corrected.trim().is_empty() && corrected.encode_utf16().count() <= 16000 => {
            let suggestions = crate::live_engine::suggestions_for(&body.text, &corrected);
            respond(request, 200, serde_json::json!({"suggestions":suggestions}), &origin);
        }
        _ => respond(request, 502, serde_json::json!({"error":"Proofreading failed. Check the provider in Grammar.lol Settings."}), &origin),
    }
}
#[tauri::command]
pub fn browser_bridge_status(app: tauri::AppHandle) -> BridgeStatus {
    let state = app.state::<BrowserBridge>();
    let current = state.0.lock();
    BridgeStatus {
        enabled: current.is_some(),
        endpoint: "http://127.0.0.1:17846",
        token: current.as_ref().map(|c| c.token.clone()),
        extension_id: current.as_ref().map(|c| c.extension_id.clone()),
    }
}
#[tauri::command]
pub fn browser_bridge_enable(app: tauri::AppHandle, extension_id: String) -> Result<BridgeStatus, String> {
    if !valid_extension_id(&extension_id) { return Err("Enter the 32-letter ID shown by the Chrome extension.".into()); }
    {
        let state = app.state::<BrowserBridge>();
        let mut current = state.0.lock();
        if current.is_some() { return Err("Disconnect the current extension before pairing again.".into()); }
        let server = Server::http(ADDRESS).map_err(|_| "The local browser port is busy. Close another Grammar.lol instance and try again.")?;
        let mut secret = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut secret);
        let token = secret.iter().map(|b| format!("{b:02x}")).collect::<String>();
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = stop.clone();
        let thread_token = token.clone();
        let thread_id = extension_id.clone();
        let thread_app = app.clone();
        std::thread::Builder::new().name("browser-bridge".into()).spawn(move || {
            while !thread_stop.load(Ordering::Relaxed) {
                match server.recv_timeout(Duration::from_millis(200)) {
                    Ok(Some(request)) => serve(request, &thread_app, &thread_id, &thread_token, &thread_stop),
                    Ok(None) => {}
                    Err(_) => break,
                }
            }
        }).map_err(|_| "Could not start the browser connection.")?;
        *current = Some(Connection { stop, token, extension_id });
    }
    Ok(browser_bridge_status(app))
}
#[tauri::command]
pub fn browser_bridge_disable(app: tauri::AppHandle) {
    if let Some(connection) = app.state::<BrowserBridge>().0.lock().take() {
        connection.stop.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_web_origins_wrong_hosts_and_wrong_tokens() {
        let id = "abcdefghijklmnopabcdefghijklmnop";
        assert!(authorized(ADDRESS, Some(&format!("chrome-extension://{id}")), Some("Bearer secret"), id, "secret"));
        assert!(!authorized(ADDRESS, Some("https://evil.example"), Some("Bearer secret"), id, "secret"));
        assert!(!authorized("evil.example:17846", None, Some("Bearer secret"), id, "secret"));
        assert!(!authorized(ADDRESS, None, Some("Bearer wrong"), id, "secret"));
        assert!(!authorized(ADDRESS, None, None, id, "secret"));
    }
    #[test]
    fn validates_extension_ids() {
        assert!(valid_extension_id("abcdefghijklmnopabcdefghijklmnop"));
        assert!(!valid_extension_id("*"));
        assert!(!valid_extension_id("abcdefghijklmnopabcdefghijklmnox"));
    }
}
