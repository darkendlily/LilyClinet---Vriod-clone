//! Plugin API WebSocket server.
//!
//! Speaks the publicly documented VTube Studio API envelope
//! (`{apiName, apiVersion, requestID, messageType, data}`) so existing tools *may* work,
//! plus Vriod-specific message types. Rust only does transport, rate limiting and size
//! limits; authentication, permissions and the actual handling live in the UI process
//! (`src/plugins/api.ts`), where the application state is.

use axum::{
    Router,
    extract::{
        State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    response::Response,
    routing::get,
};
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::Emitter;
use tokio::sync::{mpsc, watch};

use crate::state::SharedRef;

const MAX_MESSAGE: usize = 8 * 1024 * 1024;
const RATE_PER_SEC: f64 = 240.0;
const BURST: f64 = 480.0;

#[derive(Serialize, Clone)]
struct ApiRequest {
    client: u64,
    text: String,
}

pub async fn start(shared: SharedRef, port: u16, broadcast_discovery: bool) -> Result<u16, String> {
    // Already serving on this port (e.g. the UI was reloaded): keep the running server.
    if shared.api_port.load(Ordering::Relaxed) == port && shared.api_stop.lock().unwrap().is_some() {
        return Ok(port);
    }
    stop(&shared);
    // give a previous listener a moment to release the socket
    tokio::time::sleep(Duration::from_millis(50)).await;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|e| format!("port {port} is in use ({e}). Another VTubing app may be running; choose a different API port in Settings → Plugins."))?;
    let (stop_tx, mut stop_rx) = watch::channel(false);
    *shared.api_stop.lock().unwrap() = Some(stop_tx);
    shared.api_port.store(port, Ordering::Relaxed);
    let app = Router::new().route("/", get(upgrade)).with_state(shared.clone());
    let mut stop_rx2 = stop_rx.clone();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = stop_rx.changed().await;
            })
            .await;
    });
    if broadcast_discovery {
        let s = shared.clone();
        tokio::spawn(async move {
            let Ok(sock) = tokio::net::UdpSocket::bind(("0.0.0.0", 0)).await else { return };
            let _ = sock.set_broadcast(true);
            loop {
                let msg = serde_json::json!({
                    "apiName": "VTubeStudioPublicAPI", "apiVersion": "1.0",
                    "timestamp": crate::config::now_ms() as u64,
                    "messageType": "VTubeStudioAPIStateBroadcast", "requestID": "vriod-discovery",
                    "data": { "active": true, "port": port, "instanceID": "vriod", "windowTitle": "Vriod" }
                });
                let _ = sock.send_to(msg.to_string().as_bytes(), ("255.255.255.255", 47779)).await;
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                    _ = stop_rx2.changed() => break,
                }
            }
            drop(s);
        });
    }
    log::info!("plugin API listening on 127.0.0.1:{port}");
    Ok(port)
}

pub fn stop(shared: &SharedRef) {
    if let Some(tx) = shared.api_stop.lock().unwrap().take() {
        let _ = tx.send(true);
    }
    shared.api_clients.lock().unwrap().clear();
    shared.api_port.store(0, Ordering::Relaxed);
}

async fn upgrade(State(s): State<SharedRef>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(MAX_MESSAGE).on_upgrade(move |socket| client(s, socket))
}

async fn client(s: SharedRef, socket: WebSocket) {
    let id = s.next_client.fetch_add(1, Ordering::SeqCst) + 1;
    let (mut tx, mut rx) = socket.split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
    s.api_clients.lock().unwrap().insert(id, out_tx);
    let _ = s.app.emit("api-open", id);
    let mut tokens = BURST;
    let mut last = Instant::now();
    loop {
        tokio::select! {
            out = out_rx.recv() => match out {
                Some(text) => { if tx.send(Message::Text(text.into())).await.is_err() { break; } }
                None => break,
            },
            incoming = rx.next() => match incoming {
                Some(Ok(Message::Text(t))) => {
                    let now = Instant::now();
                    tokens = (tokens + now.duration_since(last).as_secs_f64() * RATE_PER_SEC).min(BURST);
                    last = now;
                    if tokens < 1.0 {
                        let err = serde_json::json!({"apiName":"VTubeStudioPublicAPI","apiVersion":"1.0","requestID":"","messageType":"APIError",
                            "data":{"errorID":2,"message":"Rate limit exceeded. Send fewer than 240 messages per second."}});
                        let _ = tx.send(Message::Text(err.to_string().into())).await;
                        continue;
                    }
                    tokens -= 1.0;
                    let _ = s.app.emit("api-request", ApiRequest { client: id, text: t.to_string() });
                }
                Some(Ok(Message::Ping(p))) => { let _ = tx.send(Message::Pong(p)).await; }
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                _ => {}
            }
        }
    }
    s.api_clients.lock().unwrap().remove(&id);
    let _ = s.app.emit("api-close", id);
}

pub fn send(s: &SharedRef, client: u64, text: String) -> bool {
    match s.api_clients.lock().unwrap().get(&client) {
        Some(tx) => tx.send(text).is_ok(),
        None => false,
    }
}

pub fn disconnect(s: &SharedRef, client: u64) {
    s.api_clients.lock().unwrap().remove(&client);
}
