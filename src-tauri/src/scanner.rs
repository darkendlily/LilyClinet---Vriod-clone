//! Model discovery and the model health checker.
//!
//! `inspect` never fails silently: every problem becomes an `Issue` with a severity,
//! an explanation and a suggested fix. The UI shows the report before and after loading.

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
    Info,
}

#[derive(Serialize, Clone, Debug)]
pub struct Issue {
    pub severity: Severity,
    pub title: String,
    pub detail: String,
    pub fix: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct TextureInfo {
    pub file: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelReport {
    /// "live2d" | "vrm" | "unknown"
    pub format: String,
    pub name: String,
    /// Folder that contains every file of the model (served to the renderer).
    pub root: String,
    /// Entry file relative to root (model3.json or .vrm).
    pub entry: String,
    pub ok: bool,
    pub issues: Vec<Issue>,
    pub textures: Vec<TextureInfo>,
    pub estimated_vram_mb: f64,
    pub total_size_mb: f64,
    pub expressions: Vec<String>,
    pub motions: Vec<String>,
    pub has_physics: bool,
    pub has_pose: bool,
    /// loose .exp3.json files (relative to root) not referenced by model3.json
    pub extra_expressions: Vec<String>,
    /// loose .motion3.json files (relative to root) not referenced by model3.json
    pub extra_motions: Vec<String>,
    /// VTube Studio settings file in the model folder, if any
    pub vtube_config: Option<String>,
    pub moc_version: Option<u8>,
    /// Free-form metadata (VRM license/author fields, etc.)
    pub meta: serde_json::Map<String, Value>,
}

impl ModelReport {
    fn push(&mut self, severity: Severity, title: &str, detail: impl Into<String>, fix: impl Into<String>) {
        self.issues.push(Issue { severity, title: title.into(), detail: detail.into(), fix: fix.into() });
    }
}

/// Reads width/height from a PNG IHDR chunk without decoding the image.
pub fn png_size(path: &Path) -> Option<(u32, u32)> {
    let mut f = fs::File::open(path).ok()?;
    let mut buf = [0u8; 24];
    f.read_exact(&mut buf).ok()?;
    if &buf[0..8] != b"\x89PNG\r\n\x1a\n" || &buf[12..16] != b"IHDR" {
        return None;
    }
    let w = u32::from_be_bytes([buf[16], buf[17], buf[18], buf[19]]);
    let h = u32::from_be_bytes([buf[20], buf[21], buf[22], buf[23]]);
    Some((w, h))
}

/// On Windows the file system ignores case, but the model may later be used on a
/// case-sensitive system or packaged; we report mismatches as warnings.
fn exact_case_name(path: &Path) -> Option<bool> {
    let parent = path.parent()?;
    let want = path.file_name()?.to_str()?;
    let rd = fs::read_dir(parent).ok()?;
    let mut found_ci = false;
    for e in rd.flatten() {
        let n = e.file_name();
        let n = n.to_string_lossy();
        if n == want {
            return Some(true);
        }
        if n.eq_ignore_ascii_case(want) {
            found_ci = true;
        }
    }
    if found_ci { Some(false) } else { None }
}

fn file_size(p: &Path) -> u64 {
    fs::metadata(p).map(|m| m.len()).unwrap_or(0)
}

fn dir_size(p: &Path, depth: u32) -> u64 {
    let mut total = 0;
    if let Ok(rd) = fs::read_dir(p) {
        for e in rd.flatten() {
            let path = e.path();
            if path.is_dir() {
                if depth < 6 {
                    total += dir_size(&path, depth + 1);
                }
            } else {
                total += file_size(&path);
            }
        }
    }
    total
}

/// Locate the model entry for a user-supplied path (folder, model3.json, or .vrm).
pub fn find_entry(path: &Path) -> Option<PathBuf> {
    if path.is_file() {
        let n = path.file_name()?.to_string_lossy().to_lowercase();
        if n.ends_with(".model3.json") || n.ends_with(".vrm") {
            return Some(path.to_path_buf());
        }
        return None;
    }
    // Breadth-first search a few levels deep, preferring the shallowest entry.
    let mut level = vec![path.to_path_buf()];
    for _ in 0..4 {
        let mut next = vec![];
        let mut found: Vec<PathBuf> = vec![];
        for dir in &level {
            if let Ok(rd) = fs::read_dir(dir) {
                for e in rd.flatten() {
                    let p = e.path();
                    if p.is_dir() {
                        next.push(p);
                    } else {
                        let n = p.file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
                        if n.ends_with(".model3.json") || n.ends_with(".vrm") {
                            found.push(p);
                        }
                    }
                }
            }
        }
        if !found.is_empty() {
            found.sort();
            return found.into_iter().next();
        }
        level = next;
    }
    None
}

/// Find every model below a library folder (used for "scan folder").
pub fn scan_library(root: &Path, max_depth: u32) -> Vec<PathBuf> {
    let mut out = vec![];
    fn walk(dir: &Path, depth: u32, max: u32, out: &mut Vec<PathBuf>) {
        let Ok(rd) = fs::read_dir(dir) else { return };
        let mut subdirs = vec![];
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                subdirs.push(p);
            } else {
                let n = p.file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
                if n.ends_with(".model3.json") || n.ends_with(".vrm") {
                    out.push(p);
                }
            }
        }
        if depth < max {
            for d in subdirs {
                walk(&d, depth + 1, max, out);
            }
        }
    }
    walk(root, 0, max_depth, &mut out);
    out.sort();
    out
}

pub fn inspect(path: &Path) -> ModelReport {
    let mut r = ModelReport::default();
    if !path.exists() {
        r.format = "unknown".into();
        r.push(Severity::Error, "Path not found", format!("{} does not exist.", path.display()),
            "The model may have been moved or deleted. Re-import it from its new location.");
        return r;
    }
    let Some(entry) = find_entry(path) else {
        r.format = "unknown".into();
        r.push(Severity::Error, "No model found",
            format!("No .model3.json (Live2D Cubism 3+) or .vrm file was found in {}.", path.display()),
            "Pick the folder that contains the model's .model3.json, or the .vrm file itself. Cubism 2 models (.model.json/.moc) are not supported; re-export them from Cubism Editor 3 or newer.");
        return r;
    };
    let root = entry.parent().unwrap_or(Path::new(".")).to_path_buf();
    r.root = root.to_string_lossy().into_owned();
    r.entry = entry.file_name().unwrap().to_string_lossy().into_owned();
    let lower = r.entry.to_lowercase();
    if lower.ends_with(".vrm") {
        inspect_vrm(&entry, &mut r);
    } else {
        inspect_live2d(&entry, &root, &mut r);
    }
    r.ok = !r.issues.iter().any(|i| i.severity == Severity::Error);
    r
}

fn rel_check(root: &Path, rel: &str, what: &str, r: &mut ModelReport, required: bool) -> Option<PathBuf> {
    if rel.contains("..") && Path::new(rel).components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        // Allowed by the format, but we only serve files inside the model folder.
        r.push(Severity::Error, "File outside model folder",
            format!("{what} '{rel}' points outside the model folder."),
            "Move the file into the model folder and update the reference, or import the parent folder.");
        return None;
    }
    let p = root.join(rel);
    match exact_case_name(&p) {
        Some(true) => Some(p),
        Some(false) => {
            r.push(Severity::Warning, "File name case mismatch",
                format!("{what} '{rel}' exists but with different upper/lower case."),
                "It works on Windows, but rename the file to match exactly so the model stays portable.");
            Some(p)
        }
        None => {
            r.push(if required { Severity::Error } else { Severity::Warning },
                &format!("Missing {what}"),
                format!("'{rel}' is referenced by the model but is not in {}.", root.display()),
                "Copy the missing file into the model folder (re-export from Cubism Editor if you don't have it).");
            None
        }
    }
}

fn inspect_live2d(entry: &Path, root: &Path, r: &mut ModelReport) {
    r.format = "live2d".into();
    r.name = entry.file_name().unwrap().to_string_lossy().trim_end_matches(".model3.json").to_string();
    r.total_size_mb = dir_size(root, 0) as f64 / 1_048_576.0;
    let text = match fs::read_to_string(entry) {
        Ok(t) => t,
        Err(e) => {
            r.push(Severity::Error, "Cannot read model3.json", e.to_string(), "Check file permissions.");
            return;
        }
    };
    let json: Value = match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
        Ok(v) => v,
        Err(e) => {
            r.push(Severity::Error, "model3.json is not valid JSON", e.to_string(),
                "The file is damaged or was edited by hand. Re-export the model from Cubism Editor.");
            return;
        }
    };
    let refs = &json["FileReferences"];
    // Moc
    match refs["Moc"].as_str() {
        Some(moc) => {
            if let Some(p) = rel_check(root, moc, "moc3 file", r, true) {
                let mut head = [0u8; 8];
                let ok = fs::File::open(&p).and_then(|mut f| f.read_exact(&mut head)).is_ok();
                if !ok || &head[0..4] != b"MOC3" {
                    r.push(Severity::Error, "Invalid moc3 file", format!("'{moc}' does not start with the MOC3 signature."),
                        "The file is damaged or not a Cubism 3+ model. Re-export it from Cubism Editor.");
                } else {
                    r.moc_version = Some(head[4]);
                    if head[4] >= 6 {
                        r.push(Severity::Info, "Recent moc3 version",
                            format!("This model uses moc3 format version {} (Cubism 5.x).", head[4]),
                            "Make sure your installed Cubism Core is 5.x or newer, or the model will be rejected.");
                    }
                }
            }
        }
        None => r.push(Severity::Error, "No moc3 file referenced", "FileReferences.Moc is missing.",
            "Re-export the model from Cubism Editor (File → Export For Runtime)."),
    }
    // Textures
    let mut vram = 0f64;
    let mut large: Vec<String> = vec![];
    match refs["Textures"].as_array() {
        Some(list) if !list.is_empty() => {
            for t in list {
                let Some(t) = t.as_str() else { continue };
                if let Some(p) = rel_check(root, t, "texture", r, true) {
                    match png_size(&p) {
                        Some((w, h)) => {
                            vram += (w as f64) * (h as f64) * 4.0 * 1.34 / 1_048_576.0;
                            if w > 8192 || h > 8192 {
                                r.push(Severity::Error, "Texture too large",
                                    format!("{t} is {w}×{h}. Most GPUs cannot load textures above 8192 px."),
                                    "Re-export the atlas at 8192 px or smaller in Cubism Editor.");
                            } else if w > 4096 || h > 4096 {
                                large.push(format!("{t} ({w}×{h})"));
                            }
                            r.textures.push(TextureInfo { file: t.into(), width: w, height: h, bytes: file_size(&p) });
                        }
                        None => r.push(Severity::Error, "Texture is not a PNG",
                            format!("{t} could not be read as a PNG image."),
                            "Cubism textures must be PNG files. Re-export the texture atlas."),
                    }
                }
            }
        }
        _ => r.push(Severity::Error, "No textures referenced", "FileReferences.Textures is empty.",
            "Re-export the model including its texture atlas."),
    }
    if !large.is_empty() {
        r.push(Severity::Info, "Large textures",
            format!("{} texture(s) are larger than 4096 px: {}.", large.len(), large.join(", ")),
            "Fine on dedicated GPUs with enough memory. Settings → Performance → Maximum texture size can downscale them on load.");
    }
    r.estimated_vram_mb = (vram * 10.0).round() / 10.0;
    if vram > 512.0 {
        r.push(Severity::Warning, "High video memory use",
            format!("Textures need about {vram:.0} MB of video memory."),
            if vram > 1500.0 { "This needs a GPU with plenty of free video memory (8 GB+ while gaming). Otherwise set Settings → Performance → Maximum texture size to 4096: textures are downscaled on load (sharpness loss is small at stream resolution)." } else { "Fine on dedicated GPUs. On laptops or while gaming, Settings → Performance → Maximum texture size can downscale textures on load." });
    }
    // Physics
    if let Some(p) = refs["Physics"].as_str() {
        if let Some(path) = rel_check(root, p, "physics file", r, false) {
            r.has_physics = json_file_ok(&path, "physics file", r);
        }
    } else {
        r.push(Severity::Info, "No physics", "The model has no physics3.json; hair and clothes will not sway.",
            "Physics are authored in Cubism Editor. Nothing to fix if the model is meant to be static.");
    }
    if let Some(p) = refs["Pose"].as_str() {
        if let Some(path) = rel_check(root, p, "pose file", r, false) {
            r.has_pose = json_file_ok(&path, "pose file", r);
        }
    }
    if let Some(list) = refs["Expressions"].as_array() {
        for e in list {
            let name = e["Name"].as_str().unwrap_or("").to_string();
            if let Some(f) = e["File"].as_str() {
                if let Some(path) = rel_check(root, f, "expression file", r, false) {
                    if json_file_ok(&path, "expression file", r) {
                        r.expressions.push(if name.is_empty() { f.to_string() } else { name });
                    }
                }
            }
        }
    }
    if let Some(groups) = refs["Motions"].as_object() {
        for (group, list) in groups {
            for (i, m) in list.as_array().cloned().unwrap_or_default().iter().enumerate() {
                if let Some(f) = m["File"].as_str() {
                    if let Some(path) = rel_check(root, f, "motion file", r, false) {
                        if json_file_ok(&path, "motion file", r) {
                            r.motions.push(format!("{group}/{i}:{f}"));
                        }
                    }
                }
            }
        }
    }
    // Loose expression/motion files that are not referenced (VTube Studio-style models keep them
    // next to the model instead of listing them in model3.json). Root folder + one level of sub-folders.
    let referenced = text.replace('\\', "/").to_lowercase();
    let mut loose: Vec<String> = vec![];
    let mut scan = |dir: &Path, prefix: &str| {
        if let Ok(rd) = fs::read_dir(dir) {
            let mut names: Vec<_> = rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
            names.sort();
            for n in names {
                let l = n.to_lowercase();
                if (l.ends_with(".exp3.json") || l.ends_with(".motion3.json")) && !referenced.contains(&format!("\"{}{}\"", prefix.to_lowercase(), l)) {
                    loose.push(format!("{prefix}{n}"));
                }
            }
        }
    };
    scan(root, "");
    if let Ok(rd) = fs::read_dir(root) {
        for e in rd.flatten() {
            if e.path().is_dir() {
                let sub = e.file_name().to_string_lossy().into_owned();
                scan(&e.path(), &format!("{sub}/"));
            }
        }
    }
    for f in loose {
        let ok = json_file_ok(&root.join(&f), "loose file", r);
        if !ok {
            continue;
        }
        if f.to_lowercase().ends_with(".exp3.json") {
            r.extra_expressions.push(f);
        } else {
            r.extra_motions.push(f);
        }
    }
    if !r.extra_expressions.is_empty() || !r.extra_motions.is_empty() {
        r.push(Severity::Info, "Extra files found",
            format!("{} expression(s) and {} animation(s) are in the folder but not listed in model3.json.", r.extra_expressions.len(), r.extra_motions.len()),
            "Nothing to do: Vriod loads them automatically, like VTube Studio does.");
    }
    if let Ok(rd) = fs::read_dir(root) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            if n.to_lowercase().ends_with(".vtube.json") {
                r.vtube_config = Some(n);
                break;
            }
        }
    }
    let groups = json["Groups"].as_array().cloned().unwrap_or_default();
    let has_group = |n: &str| groups.iter().any(|g| g["Name"].as_str() == Some(n));
    if !has_group("EyeBlink") {
        r.push(Severity::Info, "No EyeBlink group",
            "The model does not declare which parameters blink.",
            "Vriod falls back to ParamEyeLOpen/ParamEyeROpen when present; you can change it in Parameters.");
    }
    if !has_group("LipSync") {
        r.push(Severity::Info, "No LipSync group", "The model does not declare a mouth parameter group.",
            "Vriod falls back to ParamMouthOpenY when present.");
    }
}

fn json_file_ok(path: &Path, what: &str, r: &mut ModelReport) -> bool {
    match fs::read_to_string(path) {
        Ok(t) => match serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')) {
            Ok(_) => true,
            Err(e) => {
                r.push(Severity::Warning, &format!("Broken {what}"),
                    format!("{} is not valid JSON: {e}", path.file_name().unwrap().to_string_lossy()),
                    "It will be skipped. Re-export it from Cubism Editor.");
                false
            }
        },
        Err(e) => {
            r.push(Severity::Warning, &format!("Unreadable {what}"), e.to_string(), "Check file permissions.");
            false
        }
    }
}

fn inspect_vrm(entry: &Path, r: &mut ModelReport) {
    r.format = "vrm".into();
    r.name = entry.file_stem().unwrap().to_string_lossy().into_owned();
    let size = file_size(entry);
    r.total_size_mb = size as f64 / 1_048_576.0;
    let mut f = match fs::File::open(entry) {
        Ok(f) => f,
        Err(e) => {
            r.push(Severity::Error, "Cannot open VRM", e.to_string(), "Check file permissions.");
            return;
        }
    };
    let mut header = [0u8; 20];
    if f.read_exact(&mut header).is_err() || &header[0..4] != b"glTF" {
        r.push(Severity::Error, "Not a VRM/GLB file", "The file does not start with the glTF binary signature.",
            "Export the avatar again as .vrm from VRoid Studio, UniVRM or the Blender VRM add-on.");
        return;
    }
    let json_len = u32::from_le_bytes([header[12], header[13], header[14], header[15]]) as usize;
    if &header[16..20] != b"JSON" || json_len > 64 * 1024 * 1024 {
        r.push(Severity::Error, "Damaged VRM", "The glTF JSON chunk is missing or invalid.", "Re-export the avatar.");
        return;
    }
    let mut buf = vec![0u8; json_len];
    if f.read_exact(&mut buf).is_err() {
        r.push(Severity::Error, "Truncated VRM", "The file ends early.", "The download or copy was incomplete; get the file again.");
        return;
    }
    let json: Value = match serde_json::from_slice(&buf) {
        Ok(v) => v,
        Err(e) => {
            r.push(Severity::Error, "Damaged VRM", format!("glTF JSON is invalid: {e}"), "Re-export the avatar.");
            return;
        }
    };
    let ext = &json["extensions"];
    let (version, meta) = if ext.get("VRMC_vrm").is_some() {
        ("1.0", ext["VRMC_vrm"]["meta"].clone())
    } else if ext.get("VRM").is_some() {
        ("0.x", ext["VRM"]["meta"].clone())
    } else {
        r.push(Severity::Error, "Plain glTF, not VRM",
            "The file has no VRM extension, so it has no humanoid bone or expression information.",
            "Convert it to VRM with the Blender VRM add-on or UniVRM.");
        return;
    };
    r.meta.insert("vrmVersion".into(), Value::String(version.into()));
    if version == "1.0" {
        let url = meta["licenseUrl"].as_str().unwrap_or("");
        if url.trim_end_matches('/') != "https://vrm.dev/licenses/1.0" {
            r.push(Severity::Error, "Invalid VRM 1.0 license field",
                format!("meta.licenseUrl is \"{url}\", but VRM 1.0 requires \"https://vrm.dev/licenses/1.0/\" (other licenses go in otherLicenseUrl). VRM loaders reject the file."),
                "Re-export from VRoid Studio / UniVRM / the Blender VRM add-on, which fill this field correctly.");
        }
    }
    if let Some(m) = meta.as_object() {
        for k in ["name", "title", "version", "authors", "author", "licenseUrl", "licenseName", "avatarPermission",
            "allowedUserName", "commercialUsage", "commercialUssageName", "violentUsage", "violentUssageName",
            "sexualUsage", "sexualUssageName", "allowRedistribution", "modification", "otherLicenseUrl"] {
            if let Some(v) = m.get(k) {
                r.meta.insert(k.into(), v.clone());
            }
        }
        if let Some(n) = m.get("name").or(m.get("title")).and_then(|v| v.as_str()) {
            if !n.is_empty() {
                r.name = n.to_string();
            }
        }
    }
    if version == "0.x" {
        if let Some(groups) = ext["VRM"]["blendShapeMaster"]["blendShapeGroups"].as_array() {
            for g in groups {
                if let Some(n) = g["presetName"].as_str().filter(|s| !s.is_empty() && *s != "unknown").or(g["name"].as_str()) {
                    r.expressions.push(n.to_string());
                }
            }
        }
        r.has_physics = ext["VRM"]["secondaryAnimation"]["boneGroups"].as_array().map(|a| !a.is_empty()).unwrap_or(false);
    } else {
        for key in ["preset", "custom"] {
            if let Some(o) = ext["VRMC_vrm"]["expressions"][key].as_object() {
                r.expressions.extend(o.keys().cloned());
            }
        }
        r.has_physics = ext.get("VRMC_springBone").is_some();
    }
    let images = json["images"].as_array().map(|a| a.len()).unwrap_or(0);
    let meshes = json["meshes"].as_array().map(|a| a.len()).unwrap_or(0);
    let materials = json["materials"].as_array().map(|a| a.len()).unwrap_or(0);
    r.meta.insert("meshes".into(), meshes.into());
    r.meta.insert("materials".into(), materials.into());
    r.meta.insert("images".into(), images.into());
    if size > 150 * 1_048_576 {
        r.push(Severity::Warning, "Very large VRM", format!("The file is {:.0} MB.", r.total_size_mb),
            "Large avatars load slowly and use a lot of memory. Reduce texture sizes with VRoid's export options.");
    }
    if materials > 60 {
        r.push(Severity::Warning, "Many materials", format!("{materials} materials means many draw calls."),
            "Merge materials/atlas textures on export (VRoid: 'Reduce materials').");
    }
    if r.expressions.is_empty() {
        r.push(Severity::Warning, "No expressions", "The avatar defines no facial expressions; blinking and mouth movement will not work.",
            "Add blend shapes/expressions in VRoid Studio or the VRM add-on.");
    }
    if !r.has_physics {
        r.push(Severity::Info, "No spring bones", "Hair and clothes have no physics.", "Add spring bones in your VRM tool if you want sway.");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vriod-scan-{tag}-{}", crate::config::now_ms()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut v = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        v.extend_from_slice(&w.to_be_bytes());
        v.extend_from_slice(&h.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0]);
        v
    }

    #[test]
    fn missing_folder_is_reported() {
        let r = inspect(Path::new("Z:/definitely/not/here"));
        assert!(!r.ok);
        assert_eq!(r.issues[0].title, "Path not found");
    }

    #[test]
    fn live2d_missing_texture_and_bad_moc() {
        let d = tmp("l2d");
        fs::write(d.join("a.model3.json"), r#"{"Version":3,"FileReferences":{"Moc":"a.moc3","Textures":["t/tex.png","t/missing.png"],"Expressions":[{"Name":"Smile","File":"s.exp3.json"}]},"Groups":[{"Name":"EyeBlink","Ids":[]}]}"#).unwrap();
        fs::write(d.join("a.moc3"), b"NOPE0000").unwrap();
        fs::create_dir_all(d.join("t")).unwrap();
        fs::write(d.join("t/tex.png"), png(4096, 4096)).unwrap();
        fs::write(d.join("s.exp3.json"), r#"{"Type":"Live2D Expression","Parameters":[]}"#).unwrap();
        let r = inspect(&d);
        assert_eq!(r.format, "live2d");
        assert!(!r.ok);
        let titles: Vec<_> = r.issues.iter().map(|i| i.title.as_str()).collect();
        assert!(titles.contains(&"Invalid moc3 file"), "{titles:?}");
        assert!(titles.contains(&"Missing texture"), "{titles:?}");
        assert_eq!(r.textures[0].width, 4096);
        assert_eq!(r.expressions, vec!["Smile".to_string()]);
        assert!(r.estimated_vram_mb > 80.0);
    }

    #[test]
    fn loose_expressions_and_vts_config() {
        let d = tmp("loose");
        fs::write(d.join("m.model3.json"), r#"{"FileReferences":{"Moc":"m.moc3","Textures":["m.png"],"Expressions":[{"Name":"a","File":"a.exp3.json"}]},"Groups":[]}"#).unwrap();
        fs::write(d.join("m.moc3"), b"MOC3\x05\0\0\0").unwrap();
        fs::write(d.join("m.png"), png(1024, 1024)).unwrap();
        for f in ["a.exp3.json", "b.exp3.json"] { fs::write(d.join(f), "{}").unwrap(); }
        fs::create_dir_all(d.join("motions")).unwrap();
        fs::write(d.join("motions/wave.motion3.json"), "{}").unwrap();
        fs::write(d.join("m.vtube.json"), "{}").unwrap();
        let r = inspect(&d);
        assert!(r.ok, "{:?}", r.issues);
        assert_eq!(r.extra_expressions, vec!["b.exp3.json".to_string()]);
        assert_eq!(r.extra_motions, vec!["motions/wave.motion3.json".to_string()]);
        assert_eq!(r.vtube_config.as_deref(), Some("m.vtube.json"));
    }

    #[test]
    fn live2d_valid() {
        let d = tmp("l2dok");
        fs::write(d.join("m.model3.json"), r#"{"FileReferences":{"Moc":"m.moc3","Textures":["m.png"]},"Groups":[]}"#).unwrap();
        fs::write(d.join("m.moc3"), b"MOC3\x05\0\0\0").unwrap();
        fs::write(d.join("m.png"), png(2048, 2048)).unwrap();
        let r = inspect(&d.join("m.model3.json"));
        assert!(r.ok, "{:?}", r.issues);
        assert_eq!(r.moc_version, Some(5));
    }

    #[test]
    fn vrm_header_checks() {
        let d = tmp("vrm");
        let json = br#"{"asset":{"version":"2.0"},"extensions":{"VRMC_vrm":{"meta":{"name":"Test","authors":["a"],"licenseUrl":"https://vrm.dev/licenses/1.0/"},"expressions":{"preset":{"blink":{},"aa":{}}}}},"materials":[{}]}"#;
        let mut pad = json.to_vec();
        while pad.len() % 4 != 0 { pad.push(b' '); }
        let mut glb = b"glTF".to_vec();
        glb.extend_from_slice(&2u32.to_le_bytes());
        glb.extend_from_slice(&((20 + pad.len()) as u32).to_le_bytes());
        glb.extend_from_slice(&(pad.len() as u32).to_le_bytes());
        glb.extend_from_slice(b"JSON");
        glb.extend_from_slice(&pad);
        fs::write(d.join("x.vrm"), &glb).unwrap();
        let r = inspect(&d.join("x.vrm"));
        assert!(r.ok, "{:?}", r.issues);
        assert_eq!(r.name, "Test");
        assert_eq!(r.expressions.len(), 2);
        fs::write(d.join("bad.vrm"), b"hello").unwrap();
        assert!(!inspect(&d.join("bad.vrm")).ok);
    }
}
