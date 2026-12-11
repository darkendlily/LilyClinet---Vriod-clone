use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU16, AtomicU64, AtomicUsize};
use std::sync::{Arc, Mutex, RwLock};
use tauri::AppHandle;
use tokio::sync::{broadcast, mpsc, watch};

use crate::config::Store;

pub struct Shared {
    pub app: AppHandle,
    pub data_dir: PathBuf,
    pub store: Store,
    /// root id (random, unguessable) → folder whose files may be served over HTTP.
    pub roots: RwLock<HashMap<String, PathBuf>>,
    pub output_tx: broadcast::Sender<Arc<str>>,
    /// Last retained scene message; sent to every newly connected output page.
    pub output_scene: RwLock<Option<Arc<str>>>,
    pub output_clients: AtomicUsize,
    pub output_port: AtomicU16,
    pub webhook_key: RwLock<String>,
    pub api_clients: Mutex<HashMap<u64, mpsc::UnboundedSender<String>>>,
    pub next_client: AtomicU64,
    pub api_port: AtomicU16,
    pub api_stop: Mutex<Option<watch::Sender<bool>>>,
    pub phone_stop: Mutex<Option<watch::Sender<bool>>>,
    pub sys: Mutex<Option<sysinfo::System>>,
    /// true until the UI acknowledges the crash prompt (survives UI reloads)
    pub unclean_shutdown: std::sync::atomic::AtomicBool,
    pub safe_mode: bool,
}

pub type SharedRef = Arc<Shared>;
