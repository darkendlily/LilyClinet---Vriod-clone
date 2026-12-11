mod api;
mod config;
mod phone;
mod scanner;
mod server;
mod state;

use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tauri::{Manager, State};

use state::{Shared, SharedRef};

type Res<T> = Result<T, String>;

fn random_id() -> String {
    let mut out = String::new();
    for _ in 0..2 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u128(config::now_ms());
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

/// Portable mode: a `portable.flag` file next to the executable keeps all data beside it.
fn resolve_data_dir(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("portable.flag").exists() {
                return dir.join("data");
            }
        }
    }
    app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("vriod-data"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StartupInfo {
    version: String,
    data_dir: String,
    output_port: u16,
    unclean_shutdown: bool,
    safe_mode: bool,
    portable: bool,
    platform: String,
}

#[tauri::command]
fn startup_info(s: State<SharedRef>) -> StartupInfo {
    StartupInfo {
        version: s.app.package_info().version.to_string(),
        data_dir: s.data_dir.to_string_lossy().into_owned(),
        output_port: s.output_port.load(Ordering::Relaxed),
        unclean_shutdown: s.unclean_shutdown.load(Ordering::Relaxed),
        safe_mode: s.safe_mode,
        portable: s.data_dir.ends_with("data") && std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("portable.flag").exists())).unwrap_or(false),
        platform: std::env::consts::OS.into(),
    }
}

// ---------- configuration ----------
/// The user answered the "did not close properly" prompt; don't ask again until next launch.
#[tauri::command]
fn ack_unclean_shutdown(s: State<SharedRef>) {
    s.unclean_shutdown.store(false, Ordering::Relaxed);
}

#[tauri::command]
fn config_read(s: State<SharedRef>, name: String) -> Res<Option<String>> {
    s.store.read(&name)
}
#[tauri::command]
fn config_write(s: State<SharedRef>, name: String, json: String, snapshot: Option<bool>) -> Res<()> {
    s.store.write(&name, &json, snapshot.unwrap_or(true))
}
#[tauri::command]
fn config_history(s: State<SharedRef>, name: String) -> Vec<config::HistoryEntry> {
    s.store.history(&name)
}
#[tauri::command]
fn config_restore(s: State<SharedRef>, name: String, id: String) -> Res<String> {
    s.store.restore(&name, &id)
}
#[tauri::command]
fn config_export(s: State<SharedRef>, path: String) -> Res<()> {
    let text = s.store.export_bundle()?;
    config::atomic_write(Path::new(&path), text.as_bytes()).map_err(|e| e.to_string())
}
#[tauri::command]
fn config_import(s: State<SharedRef>, path: String) -> Res<Vec<String>> {
    let text = std::fs::read_to_string(&path).map_err(|e| format!("could not read {path}: {e}"))?;
    s.store.import_bundle(&text)
}
#[tauri::command]
fn config_backup(s: State<SharedRef>) -> Res<String> {
    let text = s.store.export_bundle()?;
    let dir = s.data_dir.join("backups");
    let path = dir.join(format!("config-{}.json", config::now_ms()));
    config::atomic_write(&path, text.as_bytes()).map_err(|e| e.to_string())?;
    // keep the newest 20 automatic backups
    if let Ok(rd) = std::fs::read_dir(&dir) {
        let mut files: Vec<_> = rd.flatten().map(|e| e.path()).filter(|p| p.file_name().map(|n| n.to_string_lossy().starts_with("config-")).unwrap_or(false)).collect();
        files.sort();
        while files.len() > 20 {
            let _ = std::fs::remove_file(files.remove(0));
        }
    }
    Ok(path.to_string_lossy().into_owned())
}
#[tauri::command]
fn write_text_file(path: String, text: String) -> Res<()> {
    config::atomic_write(Path::new(&path), text.as_bytes()).map_err(|e| e.to_string())
}
#[tauri::command]
fn read_text_file(path: String) -> Res<String> {
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 32 * 1024 * 1024 {
        return Err("file is larger than 32 MB".into());
    }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

// ---------- models & files ----------
#[tauri::command]
async fn inspect_model(path: String) -> scanner::ModelReport {
    tauri::async_runtime::spawn_blocking(move || scanner::inspect(Path::new(&path))).await.unwrap_or_default()
}
#[tauri::command]
async fn scan_library(path: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        scanner::scan_library(Path::new(&path), 5).into_iter().map(|p| p.to_string_lossy().into_owned()).collect()
    })
    .await
    .unwrap_or_default()
}
/// Allow the HTTP server to serve files below `path`. Returns the base URL.
#[tauri::command]
fn register_root(s: State<SharedRef>, path: String) -> Res<String> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err(format!("{path} is not a folder"));
    }
    let mut roots = s.roots.write().unwrap();
    let id = roots.iter().find(|(_, v)| **v == p).map(|(k, _)| k.clone()).unwrap_or_else(|| {
        let id = random_id();
        roots.insert(id.clone(), p);
        id
    });
    Ok(format!("http://127.0.0.1:{}/files/{id}/", s.output_port.load(Ordering::Relaxed)))
}
#[tauri::command]
async fn backup_model(s: State<'_, SharedRef>, root: String) -> Res<String> {
    let src = PathBuf::from(&root);
    let name = src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or("model".into());
    let dest = s.data_dir.join("backups").join("models").join(format!("{name}-{}", config::now_ms()));
    tauri::async_runtime::spawn_blocking(move || {
        fn copy(a: &Path, b: &Path, depth: u32) -> std::io::Result<u64> {
            std::fs::create_dir_all(b)?;
            let mut n = 0;
            for e in std::fs::read_dir(a)?.flatten() {
                let p = e.path();
                let t = b.join(e.file_name());
                if p.is_dir() {
                    if depth < 6 {
                        n += copy(&p, &t, depth + 1)?;
                    }
                } else {
                    n += std::fs::copy(&p, &t)?;
                }
            }
            Ok(n)
        }
        let bytes = copy(&src, &dest, 0).map_err(|e| format!("backup failed: {e}"))?;
        if bytes > 2 * 1024 * 1024 * 1024 {
            return Err("model folder is larger than 2 GB".into());
        }
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}
/// Copy an item asset (png/gif/webm…) into the app's item library; returns the stored file name.
#[tauri::command]
fn import_item_file(s: State<SharedRef>, path: String) -> Res<String> {
    let src = PathBuf::from(&path);
    let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    const OK: [&str; 8] = ["png", "apng", "gif", "webp", "jpg", "jpeg", "webm", "mp4"];
    if !OK.contains(&ext.as_str()) {
        return Err(format!(".{ext} files are not supported as items. Use PNG, APNG, GIF, WebP, JPG, WebM or MP4."));
    }
    let size = std::fs::metadata(&src).map_err(|e| e.to_string())?.len();
    if size > 200 * 1024 * 1024 {
        return Err("item files must be smaller than 200 MB".into());
    }
    let dir = s.data_dir.join("items");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stem: String = src.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or("item".into())
        .chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).take(48).collect();
    let name = format!("{stem}-{}.{ext}", &random_id()[..8]);
    std::fs::copy(&src, dir.join(&name)).map_err(|e| e.to_string())?;
    Ok(name)
}
#[tauri::command]
fn items_root(s: State<SharedRef>) -> Res<String> {
    let dir = s.data_dir.join("items");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}
#[tauri::command]
fn delete_item_file(s: State<SharedRef>, name: String) -> Res<()> {
    let p = server::safe_join(&s.data_dir.join("items"), &name).ok_or("item file not found")?;
    std::fs::remove_file(p).map_err(|e| e.to_string())
}
#[tauri::command]
fn save_thumb(s: State<SharedRef>, id: String, png_base64: String) -> Res<String> {
    if !config::valid_name(&id) {
        return Err("invalid id".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(png_base64.trim_start_matches("data:image/png;base64,")).map_err(|e| e.to_string())?;
    let path = s.data_dir.join("thumbs").join(format!("{id}.png"));
    config::atomic_write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(format!("http://127.0.0.1:{}/thumbs/{id}.png?t={}", s.output_port.load(Ordering::Relaxed), config::now_ms()))
}

// ---------- Live2D Cubism Core (user supplied) ----------
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CoreStatus {
    installed: bool,
    path: String,
    url: String,
}
#[tauri::command]
fn cubism_core_status(s: State<SharedRef>) -> CoreStatus {
    let p = s.data_dir.join("core").join("live2dcubismcore.min.js");
    CoreStatus {
        installed: p.is_file(),
        path: p.to_string_lossy().into_owned(),
        url: format!("http://127.0.0.1:{}/core/live2dcubismcore.min.js", s.output_port.load(Ordering::Relaxed)),
    }
}
#[tauri::command]
fn install_cubism_core(s: State<SharedRef>, path: String) -> Res<()> {
    let mut p = PathBuf::from(&path);
    if p.is_dir() {
        // Accept the SDK folder itself: look for Core/live2dcubismcore.min.js.
        let candidates = [p.join("Core").join("live2dcubismcore.min.js"), p.join("live2dcubismcore.min.js")];
        p = candidates.into_iter().find(|c| c.is_file()).ok_or("live2dcubismcore.min.js was not found in that folder (look in the SDK's Core folder)")?;
    }
    let text = std::fs::read_to_string(&p).map_err(|e| format!("could not read the file: {e}"))?;
    if !text.contains("Live2DCubismCore") {
        return Err("this file is not Live2D Cubism Core for Web (live2dcubismcore.min.js)".into());
    }
    config::atomic_write(&s.data_dir.join("core").join("live2dcubismcore.min.js"), text.as_bytes()).map_err(|e| e.to_string())
}

// ---------- output ----------
#[tauri::command]
fn output_publish(s: State<SharedRef>, msg: String, retain: bool) {
    let m: Arc<str> = Arc::from(msg);
    if retain {
        *s.output_scene.write().unwrap() = Some(m.clone());
    }
    if s.output_clients.load(Ordering::Relaxed) > 0 {
        let _ = s.output_tx.send(m);
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OutputInfo {
    port: u16,
    clients: usize,
    url: String,
}
#[tauri::command]
fn output_info(s: State<SharedRef>) -> OutputInfo {
    let port = s.output_port.load(Ordering::Relaxed);
    OutputInfo { port, clients: s.output_clients.load(Ordering::Relaxed), url: format!("http://127.0.0.1:{port}/output") }
}
#[tauri::command]
fn set_webhook_key(s: State<SharedRef>, key: String) {
    *s.webhook_key.write().unwrap() = key;
}

// ---------- plugin API ----------
#[tauri::command]
async fn api_start(s: State<'_, SharedRef>, port: u16, discovery: bool) -> Res<u16> {
    if s.safe_mode {
        return Err("the plugin API is disabled in safe mode".into());
    }
    api::start(s.inner().clone(), port, discovery).await
}
#[tauri::command]
fn api_stop(s: State<SharedRef>) {
    api::stop(s.inner());
}
#[tauri::command]
fn api_send(s: State<SharedRef>, client: u64, text: String) -> bool {
    api::send(s.inner(), client, text)
}
#[tauri::command]
fn api_disconnect(s: State<SharedRef>, client: u64) {
    api::disconnect(s.inner(), client);
}

// ---------- phone tracking ----------
#[tauri::command]
async fn phone_start(s: State<'_, SharedRef>, ip: String) -> Res<()> {
    phone::start(s.inner().clone(), ip).await
}
#[tauri::command]
fn phone_stop(s: State<SharedRef>) {
    phone::stop(s.inner());
}

// ---------- system ----------
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SysStats {
    cpu_percent: f32,
    memory_mb: f64,
    total_memory_mb: f64,
    cores: usize,
}
#[tauri::command]
fn sys_stats(s: State<SharedRef>) -> SysStats {
    let mut guard = s.sys.lock().unwrap();
    let Some(sys) = guard.as_mut() else {
        return SysStats { cpu_percent: 0.0, memory_mb: 0.0, total_memory_mb: 0.0, cores: num_cpus_fallback(1) };
    };
    let pid = sysinfo::Pid::from_u32(std::process::id());
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    sys.refresh_memory();
    let cores = sys.cpus().len().max(1);
    // The UI runs in WebView2 child processes; count them together with our own process.
    let mut cpu = 0f32;
    let mut mem = 0u64;
    // Our process plus its descendants (two levels covers WebView2's browser/renderer/GPU processes).
    let mut family = std::collections::HashSet::from([pid]);
    for _ in 0..2 {
        let found: Vec<_> = sys.processes().iter().filter(|(_, p)| p.parent().map(|pp| family.contains(&pp)).unwrap_or(false)).map(|(k, _)| *k).collect();
        family.extend(found);
    }
    for p in &family {
        if let Some(proc_) = sys.process(*p) {
            cpu += proc_.cpu_usage();
            mem += proc_.memory();
        }
    }
    let n_cpus = num_cpus_fallback(cores);
    SysStats {
        cpu_percent: cpu / n_cpus as f32,
        memory_mb: mem as f64 / 1_048_576.0,
        total_memory_mb: sys.total_memory() as f64 / 1_048_576.0,
        cores: n_cpus,
    }
}
fn num_cpus_fallback(n: usize) -> usize {
    if n > 1 { n } else { std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1) }
}
#[derive(Serialize)]
struct CursorInfo {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}
#[tauri::command]
fn cursor_info(app: tauri::AppHandle) -> Res<CursorInfo> {
    let pos = app.cursor_position().map_err(|e| e.to_string())?;
    let mon = app.primary_monitor().map_err(|e| e.to_string())?.ok_or("no monitor")?;
    let size = mon.size();
    let origin = mon.position();
    Ok(CursorInfo { x: pos.x - origin.x as f64, y: pos.y - origin.y as f64, w: size.width as f64, h: size.height as f64 })
}
#[tauri::command]
fn log_tail(app: tauri::AppHandle, lines: usize) -> Res<Vec<String>> {
    let dir = app.path().app_log_dir().map_err(|e| e.to_string())?;
    let path = dir.join("vriod.log");
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let all: Vec<&str> = text.lines().collect();
    let start = all.len().saturating_sub(lines.min(5000));
    Ok(all[start..].iter().map(|s| s.to_string()).collect())
}
#[tauri::command]
fn reveal_path(path: String) -> Res<()> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[tauri::command]
fn log_dir(app: tauri::AppHandle) -> Res<String> {
    app.path().app_log_dir().map(|p| p.to_string_lossy().into_owned()).map_err(|e| e.to_string())
}
#[tauri::command]
fn reset_all(s: State<SharedRef>) -> Res<String> {
    // Back up first, then remove all config documents (history is kept so it can be undone).
    let text = s.store.export_bundle()?;
    let path = s.data_dir.join("backups").join(format!("before-reset-{}.json", config::now_ms()));
    config::atomic_write(&path, text.as_bytes()).map_err(|e| e.to_string())?;
    for name in s.store.list_docs() {
        let _ = std::fs::remove_file(s.data_dir.join("config").join(format!("{name}.json")));
    }
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let safe_arg = std::env::args().any(|a| a == "--safe-mode");
    tauri::Builder::default()
        // Only one Vriod at a time: a second launch focuses the existing window instead of
        // fighting over ports, config files and the WebView2 profile.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir { file_name: Some("vriod".into()) }),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Webview),
                ])
                .max_file_size(2_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5))
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(move |app| {
            let data_dir = resolve_data_dir(app.handle());
            std::fs::create_dir_all(&data_dir)?;
            for d in ["thumbs", "backups", "core", "items"] {
                let _ = std::fs::create_dir_all(data_dir.join(d));
            }
            let lock = data_dir.join("running.lock");
            let unclean = lock.exists();
            let _ = std::fs::write(&lock, config::now_ms().to_string());
            let (output_tx, _) = tokio::sync::broadcast::channel(64);
            let shared: SharedRef = Arc::new(Shared {
                app: app.handle().clone(),
                store: config::Store::new(data_dir.clone()),
                data_dir,
                roots: RwLock::new(HashMap::new()),
                output_tx,
                output_scene: RwLock::new(None),
                output_clients: AtomicUsize::new(0),
                output_port: AtomicU16::new(0),
                webhook_key: RwLock::new(String::new()),
                api_clients: Mutex::new(HashMap::new()),
                next_client: AtomicU64::new(0),
                api_port: AtomicU16::new(0),
                api_stop: Mutex::new(None),
                phone_stop: Mutex::new(None),
                sys: Mutex::new(sysinfo::System::new().ok()),
                unclean_shutdown: std::sync::atomic::AtomicBool::new(unclean),
                safe_mode: safe_arg,
            });
            if unclean {
                log::warn!("previous session did not shut down cleanly");
            }
            let s2 = shared.clone();
            tauri::async_runtime::block_on(async move {
                if let Err(e) = server::start(s2, 17861).await {
                    log::error!("{e}");
                }
            });
            app.manage(shared);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            startup_info, ack_unclean_shutdown, config_read, config_write, config_history, config_restore, config_export, config_import,
            config_backup, write_text_file, read_text_file, inspect_model, scan_library, register_root, backup_model,
            import_item_file, items_root, delete_item_file, save_thumb, cubism_core_status, install_cubism_core,
            output_publish, output_info, set_webhook_key, api_start, api_stop, api_send, api_disconnect, phone_start,
            phone_stop, sys_stats, cursor_info, log_tail, reveal_path, log_dir, reset_all
        ])
        .build(tauri::generate_context!())
        .expect("error while building Vriod")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(s) = app.try_state::<SharedRef>() {
                    api::stop(&s);
                    phone::stop(&s);
                    let _ = std::fs::remove_file(s.data_dir.join("running.lock"));
                    log::info!("clean shutdown");
                }
            }
        });
}
