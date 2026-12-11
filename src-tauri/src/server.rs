//! Local HTTP server (127.0.0.1 only):
//!  - `/output`        OBS Browser Source page (true alpha, no plugin needed)
//!  - `/ws/output`     frame/scene stream for output pages
//!  - `/files/{root}/…` model & item files, restricted to registered roots
//!  - `/thumbs/{id}.png`, `/core/live2dcubismcore.min.js`
//!  - `/hook/{name}?key=…` webhooks → automation rules

use axum::{
    Router,
    body::Body,
    extract::{
        Path as AxPath, Query, Request, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Redirect, Response},
    routing::{any, get},
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use tauri::Emitter;
use tower::ServiceExt;
use tower_http::services::ServeFile;

use crate::state::SharedRef;

pub async fn start(shared: SharedRef, preferred_port: u16) -> Result<u16, String> {
    let mut listener = None;
    for port in [preferred_port, preferred_port + 1, preferred_port + 2, 0] {
        if let Ok(l) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
            listener = Some(l);
            break;
        }
    }
    let listener = listener.ok_or("could not bind any local port for the output server")?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    shared.output_port.store(port, Ordering::Relaxed);
    let app = Router::new()
        .route("/output", get(output_page))
        .route("/ws/output", get(output_ws))
        .route("/files/{root}/{*path}", get(serve_root_file))
        .route("/thumbs/{file}", get(serve_thumb))
        .route("/core/live2dcubismcore.min.js", get(serve_core))
        .route("/hook/{name}", any(webhook))
        .route("/health", get(|| async { "ok" }))
        .fallback(embedded_asset)
        .with_state(shared);
    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            log::error!("output server stopped: {e}");
        }
    });
    log::info!("output server listening on 127.0.0.1:{port}");
    Ok(port)
}

fn cors(mut resp: Response) -> Response {
    resp.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    resp
}

async fn output_page(State(s): State<SharedRef>, req: Request) -> Response {
    // Release builds embed the page. Debug builds always use the live Vite dev server, so the
    // output page never runs a stale copy of an older production build.
    if !cfg!(debug_assertions) {
        if let Some(asset) = s.app.asset_resolver().get("output.html".into()) {
            return asset_response(asset);
        }
    }
    // Development build: the page is served by the Vite dev server.
    let port = s.output_port.load(Ordering::Relaxed);
    let q = req.uri().query().map(|q| format!("&{q}")).unwrap_or_default();
    Redirect::temporary(&format!("http://localhost:5173/output.html?port={port}{q}")).into_response()
}

fn asset_response(asset: tauri::Asset) -> Response {
    let mut r = Response::new(Body::from(asset.bytes));
    if let Ok(v) = HeaderValue::from_str(&asset.mime_type) {
        r.headers_mut().insert(header::CONTENT_TYPE, v);
    }
    r
}

async fn embedded_asset(State(s): State<SharedRef>, req: Request) -> Response {
    let path = req.uri().path().trim_start_matches('/').to_string();
    match s.app.asset_resolver().get(path) {
        Some(asset) => asset_response(asset),
        None => (StatusCode::NOT_FOUND, "not found").into_response(),
    }
}

async fn output_ws(State(s): State<SharedRef>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    // Only the output page itself (same origin) or non-browser clients (no Origin header, e.g. OBS) may connect.
    if let Some(origin) = headers.get(header::ORIGIN).and_then(|o| o.to_str().ok()) {
        let port = s.output_port.load(Ordering::Relaxed);
        let ok = origin == format!("http://127.0.0.1:{port}")
            || origin == format!("http://localhost:{port}")
            || (cfg!(debug_assertions) && origin == "http://localhost:5173");
        if !ok {
            return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
        }
    }
    ws.on_upgrade(move |socket| output_client(s, socket))
}

async fn output_client(s: SharedRef, socket: WebSocket) {
    let (mut tx, mut rx) = socket.split();
    let mut sub = s.output_tx.subscribe();
    let n = s.output_clients.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = s.app.emit("output-clients", n);
    let initial = s.output_scene.read().unwrap().clone();
    if let Some(scene) = initial {
        let _ = tx.send(Message::Text(scene.to_string().into())).await;
    }
    loop {
        tokio::select! {
            msg = sub.recv() => match msg {
                Ok(m) => { if tx.send(Message::Text(m.to_string().into())).await.is_err() { break; } }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            },
            incoming = rx.next() => match incoming {
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                Some(Ok(Message::Text(t))) => {
                    // Output pages report their render stats so the app can show them.
                    let _ = s.app.emit("output-report", t.to_string());
                }
                _ => {}
            }
        }
    }
    let n = s.output_clients.fetch_sub(1, Ordering::SeqCst) - 1;
    let _ = s.app.emit("output-clients", n);
}

/// Resolve `rel` inside `root`, refusing anything that escapes it.
pub fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel = rel.replace('\\', "/");
    if rel.split('/').any(|c| c == ".." ) || rel.contains(':') {
        return None;
    }
    let root = std::fs::canonicalize(root).ok()?;
    let full = std::fs::canonicalize(root.join(&rel)).ok()?;
    if full.starts_with(&root) && full.is_file() { Some(full) } else { None }
}

async fn serve_root_file(State(s): State<SharedRef>, AxPath((root, path)): AxPath<(String, String)>, req: Request) -> Response {
    let base = s.roots.read().unwrap().get(&root).cloned();
    let Some(base) = base else { return cors((StatusCode::NOT_FOUND, "unknown root").into_response()) };
    let decoded = percent_decode(&path);
    let Some(full) = safe_join(&base, &decoded) else {
        return cors((StatusCode::NOT_FOUND, format!("file not found: {decoded}")).into_response());
    };
    match ServeFile::new(full).oneshot(req).await {
        Ok(r) => cors(r.map(Body::new)),
        Err(e) => match e {},
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

async fn serve_thumb(State(s): State<SharedRef>, AxPath(file): AxPath<String>, req: Request) -> Response {
    let Some(full) = safe_join(&s.data_dir.join("thumbs"), &file) else {
        return cors((StatusCode::NOT_FOUND, "").into_response());
    };
    match ServeFile::new(full).oneshot(req).await {
        Ok(r) => cors(r.map(Body::new)),
        Err(_) => cors(StatusCode::NOT_FOUND.into_response()),
    }
}

async fn serve_core(State(s): State<SharedRef>) -> Response {
    match tokio::fs::read(s.data_dir.join("core").join("live2dcubismcore.min.js")).await {
        Ok(bytes) => {
            let mut r = Response::new(Body::from(bytes));
            r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("text/javascript"));
            cors(r)
        }
        Err(_) => cors((StatusCode::NOT_FOUND, "Cubism Core not installed").into_response()),
    }
}

#[derive(Deserialize)]
struct HookQuery {
    key: Option<String>,
}

async fn webhook(
    State(s): State<SharedRef>,
    AxPath(name): AxPath<String>,
    Query(q): Query<HookQuery>,
    headers: HeaderMap,
    body: String,
) -> Response {
    let expected = s.webhook_key.read().unwrap().clone();
    let given = q.key.or_else(|| headers.get("x-vriod-key").and_then(|v| v.to_str().ok()).map(String::from));
    if expected.is_empty() || given.as_deref() != Some(expected.as_str()) {
        return (StatusCode::UNAUTHORIZED, "missing or wrong key").into_response();
    }
    if name.len() > 64 || body.len() > 64 * 1024 {
        return (StatusCode::PAYLOAD_TOO_LARGE, "too large").into_response();
    }
    let payload: serde_json::Value = serde_json::from_str(&body).unwrap_or(serde_json::Value::String(body));
    let mut m = HashMap::new();
    m.insert("name", serde_json::Value::String(name.clone()));
    m.insert("body", payload);
    let _ = s.app.emit("webhook", m);
    (StatusCode::OK, [(header::CONTENT_TYPE, "application/json")], format!("{{\"ok\":true,\"hook\":{}}}", serde_json::Value::String(name))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_join_blocks_escape() {
        let d = std::env::temp_dir().join(format!("vriod-sj-{}", crate::config::now_ms()));
        std::fs::create_dir_all(d.join("sub")).unwrap();
        std::fs::write(d.join("sub/a.png"), b"x").unwrap();
        assert!(safe_join(&d, "sub/a.png").is_some());
        assert!(safe_join(&d, "../x").is_none());
        assert!(safe_join(&d, "sub/../../etc").is_none());
        assert!(safe_join(&d, "C:/Windows/win.ini").is_none());
        assert!(safe_join(&d, "sub").is_none());
    }

    #[test]
    fn decode() {
        assert_eq!(percent_decode("a%20b%2Fc"), "a b/c");
        assert_eq!(percent_decode("%E3%81%82.png"), "あ.png");
        assert_eq!(percent_decode("bad%2"), "bad%2");
    }
}
