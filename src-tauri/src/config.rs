//! Atomic JSON document store with automatic version history.
//!
//! Every document lives in `<data>/config/<name>.json`. Each write first snapshots the
//! previous content to `<data>/history/<name>/<unix_ms>.json` and keeps the newest
//! `HISTORY_LIMIT` snapshots, so any change can be rolled back.

use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const HISTORY_LIMIT: usize = 30;

pub fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

/// Document names are restricted so a name can never escape the config folder.
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}

#[derive(Serialize, Clone, Debug)]
pub struct HistoryEntry {
    pub id: String,
    pub timestamp: u128,
    pub size: u64,
}

pub struct Store {
    pub root: PathBuf,
}

impl Store {
    pub fn new(root: PathBuf) -> Self {
        let _ = fs::create_dir_all(root.join("config"));
        let _ = fs::create_dir_all(root.join("history"));
        Store { root }
    }

    fn doc_path(&self, name: &str) -> PathBuf {
        self.root.join("config").join(format!("{name}.json"))
    }

    fn history_dir(&self, name: &str) -> PathBuf {
        self.root.join("history").join(name)
    }

    pub fn read(&self, name: &str) -> Result<Option<String>, String> {
        if !valid_name(name) {
            return Err(format!("invalid document name '{name}'"));
        }
        match fs::read_to_string(self.doc_path(name)) {
            Ok(s) => Ok(Some(s)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("could not read {name}: {e}")),
        }
    }

    pub fn write(&self, name: &str, json: &str, snapshot: bool) -> Result<(), String> {
        if !valid_name(name) {
            return Err(format!("invalid document name '{name}'"));
        }
        serde_json::from_str::<serde_json::Value>(json)
            .map_err(|e| format!("refusing to save {name}: not valid JSON ({e})"))?;
        let path = self.doc_path(name);
        if snapshot {
            if let Ok(prev) = fs::read(&path) {
                if prev != json.as_bytes() {
                    let dir = self.history_dir(name);
                    let _ = fs::create_dir_all(&dir);
                    let _ = fs::write(dir.join(format!("{}.json", now_ms())), &prev);
                    self.prune(name);
                }
            }
        }
        atomic_write(&path, json.as_bytes()).map_err(|e| format!("could not save {name}: {e}"))
    }

    fn prune(&self, name: &str) {
        let mut list = self.history(name);
        if list.len() > HISTORY_LIMIT {
            list.sort_by_key(|h| h.timestamp);
            for h in &list[..list.len() - HISTORY_LIMIT] {
                let _ = fs::remove_file(self.history_dir(name).join(format!("{}.json", h.id)));
            }
        }
    }

    pub fn history(&self, name: &str) -> Vec<HistoryEntry> {
        let mut out = vec![];
        if !valid_name(name) {
            return out;
        }
        if let Ok(rd) = fs::read_dir(self.history_dir(name)) {
            for e in rd.flatten() {
                let p = e.path();
                let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else { continue };
                let Ok(ts) = stem.parse::<u128>() else { continue };
                out.push(HistoryEntry {
                    id: stem.to_string(),
                    timestamp: ts,
                    size: e.metadata().map(|m| m.len()).unwrap_or(0),
                });
            }
        }
        out.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
        out
    }

    pub fn restore(&self, name: &str, id: &str) -> Result<String, String> {
        if !valid_name(name) || !id.chars().all(|c| c.is_ascii_digit()) {
            return Err("invalid history reference".into());
        }
        let content = fs::read_to_string(self.history_dir(name).join(format!("{id}.json")))
            .map_err(|e| format!("history version not found: {e}"))?;
        self.write(name, &content, true)?;
        Ok(content)
    }

    pub fn list_docs(&self) -> Vec<String> {
        let mut v = vec![];
        if let Ok(rd) = fs::read_dir(self.root.join("config")) {
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) == Some("json") {
                    if let Some(s) = p.file_stem().and_then(|s| s.to_str()) {
                        v.push(s.to_string());
                    }
                }
            }
        }
        v.sort();
        v
    }

    /// Bundle all documents into one JSON object `{ "format": "vriod-config", "docs": {...} }`.
    pub fn export_bundle(&self) -> Result<String, String> {
        let mut docs = serde_json::Map::new();
        for name in self.list_docs() {
            if let Ok(Some(s)) = self.read(&name) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
                    docs.insert(name, v);
                }
            }
        }
        let bundle = serde_json::json!({
            "format": "vriod-config",
            "version": 1,
            "exportedAt": now_ms().to_string(),
            "docs": docs,
        });
        serde_json::to_string_pretty(&bundle).map_err(|e| e.to_string())
    }

    pub fn import_bundle(&self, text: &str) -> Result<Vec<String>, String> {
        let v: serde_json::Value =
            serde_json::from_str(text).map_err(|e| format!("not a valid configuration file: {e}"))?;
        if v.get("format").and_then(|f| f.as_str()) != Some("vriod-config") {
            return Err("this file is not a Vriod configuration export".into());
        }
        let docs = v.get("docs").and_then(|d| d.as_object()).ok_or("export contains no documents")?;
        let mut imported = vec![];
        for (name, doc) in docs {
            if !valid_name(name) {
                continue;
            }
            self.write(name, &serde_json::to_string_pretty(doc).unwrap_or_default(), true)?;
            imported.push(name.clone());
        }
        Ok(imported)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_store(tag: &str) -> Store {
        let dir = std::env::temp_dir().join(format!("vriod-test-{tag}-{}", now_ms()));
        Store::new(dir)
    }

    #[test]
    fn rejects_path_escape() {
        let s = tmp_store("esc");
        assert!(s.write("../evil", "{}", true).is_err());
        assert!(s.read("a/b").is_err());
    }

    #[test]
    fn write_read_history_restore() {
        let s = tmp_store("hist");
        s.write("settings", r#"{"a":1}"#, true).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(3));
        s.write("settings", r#"{"a":2}"#, true).unwrap();
        assert_eq!(s.read("settings").unwrap().unwrap(), r#"{"a":2}"#);
        let h = s.history("settings");
        assert_eq!(h.len(), 1);
        s.restore("settings", &h[0].id).unwrap();
        assert_eq!(s.read("settings").unwrap().unwrap(), r#"{"a":1}"#);
        assert!(s.write("settings", "not json", true).is_err());
    }

    #[test]
    fn bundle_roundtrip() {
        let a = tmp_store("ba");
        a.write("scenes", r#"{"list":[1,2]}"#, false).unwrap();
        let text = a.export_bundle().unwrap();
        let b = tmp_store("bb");
        let names = b.import_bundle(&text).unwrap();
        assert_eq!(names, vec!["scenes".to_string()]);
        assert!(b.read("scenes").unwrap().unwrap().contains("list"));
        assert!(b.import_bundle("{}").is_err());
    }
}
