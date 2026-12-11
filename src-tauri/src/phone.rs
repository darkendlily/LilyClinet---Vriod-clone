//! Phone face tracking over the LAN using the iFacialMocap UDP protocol
//! (spoken by iFacialMocap and several other iOS/Android trackers).
//!
//! The PC sends a handshake string to the phone's port 49983; the phone then streams
//! text packets like `mouthSmile_R-12|eyeBlink_L-80|...|=head#rx,ry,rz,tx,ty,tz|rightEye#x,y,z|leftEye#x,y,z|`
//! (newer app versions use `&` instead of `-` between name and value).

use serde::Serialize;
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};
use tauri::Emitter;
use tokio::sync::watch;

use crate::state::SharedRef;

pub const HANDSHAKE: &[u8] = b"iFacialMocap_sahuasouryya9218sauhuiayeta91555dy3719";
pub const PORT: u16 = 49983;

#[derive(Serialize, Debug, Default, Clone, PartialEq)]
pub struct PhoneFrame {
    /// ARKit blendshape name → 0..1
    pub blend: HashMap<String, f32>,
    /// head rotation (deg) x,y,z and position x,y,z
    pub head: Option<[f32; 6]>,
    pub left_eye: Option<[f32; 3]>,
    pub right_eye: Option<[f32; 3]>,
}

/// iFacialMocap uses `_L`/`_R` suffixes; normalise to ARKit names (eyeBlinkLeft…).
fn arkit_name(n: &str) -> String {
    if let Some(b) = n.strip_suffix("_L") {
        format!("{b}Left")
    } else if let Some(b) = n.strip_suffix("_R") {
        format!("{b}Right")
    } else {
        n.to_string()
    }
}

fn floats<const N: usize>(s: &str) -> Option<[f32; N]> {
    let mut out = [0f32; N];
    let mut it = s.split(',');
    for v in out.iter_mut() {
        *v = it.next()?.trim().parse().ok()?;
    }
    Some(out)
}

pub fn parse(packet: &str) -> Option<PhoneFrame> {
    let mut f = PhoneFrame::default();
    let (shapes, transforms) = match packet.split_once('=') {
        Some((a, b)) => (a, b),
        None => (packet, ""),
    };
    for item in shapes.split('|') {
        let item = item.trim();
        if item.is_empty() {
            continue;
        }
        let pos = item.rfind(['&', '-'])?;
        let (name, val) = (&item[..pos], &item[pos + 1..]);
        let v: f32 = val.trim().parse().ok()?;
        f.blend.insert(arkit_name(name), (v / 100.0).clamp(0.0, 1.0));
    }
    for item in transforms.split('|') {
        if let Some((k, v)) = item.split_once('#') {
            match k {
                "head" => f.head = floats::<6>(v),
                "rightEye" => f.right_eye = floats::<3>(v),
                "leftEye" => f.left_eye = floats::<3>(v),
                _ => {}
            }
        }
    }
    if f.blend.is_empty() && f.head.is_none() { None } else { Some(f) }
}

pub async fn start(s: SharedRef, phone_ip: String) -> Result<(), String> {
    stop(&s);
    let ip: IpAddr = phone_ip.trim().parse().map_err(|_| format!("'{phone_ip}' is not a valid IP address. Use the address shown in the phone app, e.g. 192.168.1.23."))?;
    let sock = tokio::net::UdpSocket::bind(("0.0.0.0", PORT))
        .await
        .map_err(|e| format!("cannot listen on UDP port {PORT}: {e}. Close other apps using iFacialMocap tracking and try again."))?;
    let (tx, mut rx) = watch::channel(false);
    *s.phone_stop.lock().unwrap() = Some(tx);
    tokio::spawn(async move {
        let mut buf = vec![0u8; 8192];
        let mut last_data = Instant::now() - Duration::from_secs(10);
        let mut last_hello = Instant::now() - Duration::from_secs(10);
        let mut connected = false;
        loop {
            if last_data.elapsed() > Duration::from_secs(2) && last_hello.elapsed() > Duration::from_secs(2) {
                let _ = sock.send_to(HANDSHAKE, (ip, PORT)).await;
                last_hello = Instant::now();
                if connected {
                    connected = false;
                    let _ = s.app.emit("phone-status", "waiting");
                }
            }
            tokio::select! {
                _ = rx.changed() => break,
                r = tokio::time::timeout(Duration::from_millis(500), sock.recv_from(&mut buf)) => {
                    if let Ok(Ok((n, from))) = r {
                        if from.ip() != ip { continue; }
                        if let Some(frame) = std::str::from_utf8(&buf[..n]).ok().and_then(parse) {
                            last_data = Instant::now();
                            if !connected { connected = true; let _ = s.app.emit("phone-status", "connected"); }
                            let _ = s.app.emit("phone-frame", frame);
                        }
                    }
                }
            }
        }
        let _ = s.app.emit("phone-status", "stopped");
    });
    Ok(())
}

pub fn stop(s: &SharedRef) {
    if let Some(tx) = s.phone_stop.lock().unwrap().take() {
        let _ = tx.send(true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_both_separators() {
        let f = parse("mouthSmile_R-50|eyeBlink_L&100|jawOpen-3|=head#-21.5,-6.7,-5.3,0.1,-0.02,-0.3|rightEye#6.6,2.6,1.1|leftEye#6.5,-2.2,0.9|").unwrap();
        assert_eq!(f.blend["mouthSmileRight"], 0.5);
        assert_eq!(f.blend["eyeBlinkLeft"], 1.0);
        assert!((f.blend["jawOpen"] - 0.03).abs() < 1e-6);
        assert_eq!(f.head.unwrap()[0], -21.5);
        assert_eq!(f.left_eye.unwrap()[1], -2.2);
    }

    #[test]
    fn rejects_garbage() {
        assert!(parse("hello world").is_none());
        assert!(parse("").is_none());
    }
}
