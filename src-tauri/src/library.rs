use lofty::file::{AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use crate::navidrome::NavidromeConfig;
use crate::sidecar::{path_eq, strip_verbatim_prefix};

pub const AUDIO_EXTS: &[&str] = &["mp3", "flac", "wav", "m4a", "ogg", "opus", "aac", "wma"];
const LYRIC_EXTS: &[&str] = &["fia", "lrc", "ttml", "qrc", "yrc"];
const COVER_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp"];
const FOLDER_COVER_STEMS: &[&str] = &["cover", "folder", "front", "album"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AudioInfo {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bitrate: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sample_rate: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bit_depth: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackRecord {
    pub id: String,
    pub source: String, // "local" | "navidrome"
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_root: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_art_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio: Option<AudioInfo>,
    pub has_lyrics: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryStore {
    #[serde(default)]
    pub folders: Vec<String>,
    #[serde(default)]
    pub standalone_files: Vec<String>,
    #[serde(default)]
    pub tracks: Vec<TrackRecord>,
    #[serde(default)]
    pub liked_ids: HashSet<String>,
    #[serde(default)]
    pub navidrome: Option<NavidromeConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_dir: Option<String>,
    #[serde(default = "default_true")]
    pub public_mirror_enabled: bool,
}

impl Default for LibraryStore {
    fn default() -> Self {
        Self {
            folders: Vec::new(),
            standalone_files: Vec::new(),
            tracks: Vec::new(),
            liked_ids: HashSet::new(),
            navidrome: None,
            storage_dir: None,
            public_mirror_enabled: true,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct TrackView {
    #[serde(flatten)]
    pub track: TrackRecord,
    pub liked: bool,
}

#[derive(Debug, Serialize)]
pub struct NavidromePublicConfig {
    pub enabled: bool,
    pub url: String,
    pub username: String,
    pub has_password: bool,
}

#[derive(Debug, Serialize)]
pub struct LibraryStateView {
    pub folders: Vec<String>,
    pub tracks: Vec<TrackView>,
    pub navidrome: Option<NavidromePublicConfig>,
    pub storage_dir: Option<String>,
    pub default_storage_dir: String,
    pub public_mirror_enabled: bool,
}

pub fn default_storage_dir() -> PathBuf {
    dirs::audio_dir()
        .or_else(dirs::download_dir)
        .map(|d| d.join("YoYO Music"))
        .unwrap_or_else(|| app_data_dir().join("downloads"))
}

pub fn probe_audio_duration(path: &Path) -> Option<f64> {
    let tagged = Probe::open(path)
        .ok()?
        .guess_file_type()
        .ok()?
        .read()
        .ok()?;
    let dur = tagged.properties().duration().as_secs_f64();
    if dur > 0.0 {
        Some(dur)
    } else {
        None
    }
}

pub fn app_data_dir() -> PathBuf {
    let base = dirs::config_dir()
        .map(|d| d.join("YoYoMusic"))
        .unwrap_or_else(|| PathBuf::from("./data"));
    let _ = fs::create_dir_all(&base);
    base
}

pub fn store_path() -> PathBuf {
    app_data_dir().join("library.json")
}

pub fn remote_lyrics_dir() -> PathBuf {
    let dir = app_data_dir().join("lyrics");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn remote_covers_dir() -> PathBuf {
    let dir = app_data_dir().join("covers");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn load_store() -> LibraryStore {
    let path = store_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(store) = serde_json::from_str::<LibraryStore>(&raw) {
            return store;
        }
    }
    LibraryStore::default()
}

pub fn save_store(store: &LibraryStore) -> Result<(), String> {
    let path = store_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建数据目录: {e}"))?;
    }
    let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    let body = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    fs::write(&tmp, body).map_err(|e| format!("写入曲库失败: {e}"))?;
    let mut last_err = None;
    for attempt in 0..5 {
        match fs::rename(&tmp, &path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(e);
                std::thread::sleep(std::time::Duration::from_millis(20 * (attempt + 1)));
            }
        }
    }
    let _ = fs::remove_file(&tmp);
    let err = last_err.map(|e| e.to_string()).unwrap_or_default();
    eprintln!("save_store rename failed: {err}");
    Err(format!("保存曲库失败: {err}"))
}

pub fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXTS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn make_track_id(source: &str, key: &str) -> String {
    let digest = md5::compute(format!("{source}:{key}").as_bytes());
    format!("{source}_{digest:x}")
}

pub fn parse_filename_fallback(path: &Path) -> (String, String) {
    let raw_stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Unknown Title")
        .trim();
    let stripped = crate::lyric_proxy::strip_leading_track_num(raw_stem);
    let separators = [" - ", " – ", " — ", " － "];
    // Only keep stripping a leading "01 - " when another separator follows it.
    let stem = if stripped != raw_stem
        && raw_stem
            .strip_suffix(stripped)
            .map_or(false, |prefix| prefix.ends_with(" - "))
        && !separators.iter().any(|sep| stripped.contains(sep))
    {
        raw_stem
    } else {
        stripped
    };
    for sep in separators {
        if let Some((a, t)) = stem.split_once(sep) {
            let artist = a.trim();
            let title = t.trim();
            if !artist.is_empty() && !title.is_empty() {
                return (title.to_string(), artist.to_string());
            }
        }
    }
    if stem.matches('-').count() == 1 {
        if let Some((a, t)) = stem.split_once('-') {
            let artist = a.trim();
            let title = t.trim();
            if !artist.is_empty()
                && !title.is_empty()
                && (!artist.is_ascii() || !title.is_ascii())
            {
                return (title.to_string(), artist.to_string());
            }
        }
    }
    (stem.to_string(), String::new())
}

fn find_sidecar_lyric(audio_path: &Path, ext: &str) -> Option<PathBuf> {
    let candidate = audio_path.with_extension(ext);
    if candidate.is_file() {
        return Some(candidate);
    }
    None
}

pub fn has_sidecar_lyrics(audio_path: &Path) -> bool {
    LYRIC_EXTS
        .iter()
        .any(|ext| find_sidecar_lyric(audio_path, ext).is_some())
}

fn audio_info_from_props(
    path: &Path,
    props: &lofty::properties::FileProperties,
    duration: f64,
) -> AudioInfo {
    let format = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    let mut bitrate = props
        .audio_bitrate()
        .filter(|&b| b > 0)
        .or_else(|| props.overall_bitrate().filter(|&b| b > 0));
    if bitrate.is_none() && duration > 0.0 {
        if let Ok(meta) = fs::metadata(path) {
            let est = ((meta.len() as f64) * 8.0 / duration / 1000.0).round();
            if est > 0.0 && est.is_finite() {
                bitrate = Some(est as u32);
            }
        }
    }
    AudioInfo {
        format,
        bitrate,
        sample_rate: props.sample_rate().filter(|&s| s > 0),
        bit_depth: props.bit_depth().filter(|&b| b > 0),
    }
}

pub fn probe_audio_info(path: &Path, fallback_duration: f64) -> AudioInfo {
    if let Ok(tagged) = Probe::open(path).and_then(|p| p.read()) {
        let props = tagged.properties();
        let dur = props.duration().as_secs_f64();
        return audio_info_from_props(path, props, if dur > 0.0 { dur } else { fallback_duration });
    }
    AudioInfo {
        format: path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase()),
        bitrate: None,
        sample_rate: None,
        bit_depth: None,
    }
}

pub fn scan_single_file(path: &Path, folder_root: Option<&str>) -> Option<TrackRecord> {
    if !path.is_file() || !is_audio_file(path) {
        return None;
    }
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let clean_path = strip_verbatim_prefix(canonical.clone())
        .to_string_lossy()
        .to_string();

    let (fallback_title, fallback_artist) = parse_filename_fallback(&canonical);
    let mut title = fallback_title;
    let mut artist = fallback_artist;
    let mut album = String::new();
    let mut duration = 0.0;
    let mut has_embedded_lyrics = false;
    let mut audio = None;

    if let Ok(tagged) = Probe::open(&canonical).and_then(|p| p.read()) {
        let props = tagged.properties();
        duration = props.duration().as_secs_f64();
        audio = Some(audio_info_from_props(&canonical, props, duration));
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(t) = tag.title() {
                let s = t.trim();
                if !s.is_empty() {
                    title = s.to_string();
                }
            }
            if let Some(a) = tag.artist() {
                let s = a.trim();
                if !s.is_empty() {
                    artist = s.to_string();
                }
            }
            if let Some(al) = tag.album() {
                album = al.trim().to_string();
            }
            if tag.get_string(&ItemKey::Lyrics).is_some() {
                has_embedded_lyrics = true;
            }
        }
    }

    if audio.is_none() {
        audio = Some(AudioInfo {
            format: canonical
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase()),
            bitrate: None,
            sample_rate: None,
            bit_depth: None,
        });
    }

    let has_lyrics = has_sidecar_lyrics(&canonical) || has_embedded_lyrics;
    Some(TrackRecord {
        id: make_track_id("local", &clean_path.to_lowercase()),
        source: "local".to_string(),
        title,
        artist,
        album,
        duration,
        file_path: Some(clean_path),
        folder_root: folder_root.map(|s| s.to_string()),
        remote_id: None,
        cover_art_id: None,
        cover_url: None,
        meta: None,
        audio,
        has_lyrics,
    })
}

pub fn scan_folder(folder: &Path) -> Vec<TrackRecord> {
    if !folder.is_dir() {
        return Vec::new();
    }
    let root_str = folder.to_string_lossy().to_string();
    let mut out = Vec::new();
    for entry in WalkDir::new(folder)
        .follow_links(true)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            e.depth() == 0 || !name.starts_with('.')
        })
        .filter_map(|e| e.ok())
    {
        if entry.file_type().is_file() && is_audio_file(entry.path()) {
            if let Some(track) = scan_single_file(entry.path(), Some(&root_str)) {
                out.push(track);
            }
        }
    }
    out.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    out
}

pub fn read_local_cover(audio_path: &Path) -> Option<(Vec<u8>, String)> {
    // 1. Embedded cover via lofty
    if let Ok(tagged) = Probe::open(audio_path).and_then(|p| p.read()) {
        let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
        if let Some(pic) = tag.and_then(|t| t.pictures().first()) {
            let mime = pic
                .mime_type()
                .map(|m| m.as_str().to_string())
                .unwrap_or_else(|| "image/jpeg".to_string());
            return Some((pic.data().to_vec(), mime));
        }
    }

    // 2. Sidecar image with same stem
    for ext in COVER_EXTS {
        let cand = audio_path.with_extension(ext);
        if cand.is_file() {
            if let Ok(bytes) = fs::read(&cand) {
                let mime = mime_for_cover_ext(ext);
                return Some((bytes, mime.to_string()));
            }
        }
    }

    // 3. Common folder cover images
    if let Some(parent) = audio_path.parent() {
        for stem in FOLDER_COVER_STEMS {
            for ext in COVER_EXTS {
                let cand = parent.join(format!("{stem}.{ext}"));
                if cand.is_file() {
                    if let Ok(bytes) = fs::read(&cand) {
                        return Some((bytes, mime_for_cover_ext(ext).to_string()));
                    }
                }
            }
        }
    }
    None
}

fn mime_for_cover_ext(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "image/jpeg",
    }
}

pub fn read_local_lyrics(audio_path: &Path) -> (String, String) {
    let fia = find_sidecar_lyric(audio_path, "fia")
        .and_then(|p| fs::read(&p).ok())
        .map(|b| String::from_utf8_lossy(&b).to_string())
        .unwrap_or_default();

    let mut lyrics = String::new();
    for ext in &["lrc", "ttml", "qrc", "yrc"] {
        if let Some(p) = find_sidecar_lyric(audio_path, ext) {
            if let Ok(bytes) = fs::read(&p) {
                lyrics = String::from_utf8_lossy(&bytes).to_string();
                break;
            }
        }
    }

    if lyrics.is_empty() {
        if let Ok(tagged) = Probe::open(audio_path).and_then(|p| p.read()) {
            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                if let Some(s) = tag.get_string(&ItemKey::Lyrics) {
                    lyrics = s.to_string();
                }
            }
        }
    }

    (lyrics, fia)
}

pub fn save_local_lyrics(audio_path: &Path, lyrics: &str, fia: &str) -> Result<(), String> {
    let lrc_path = audio_path.with_extension("lrc");
    if lyrics.trim().is_empty() {
        if lrc_path.is_file() {
            let _ = fs::remove_file(&lrc_path);
        }
    } else {
        fs::write(&lrc_path, lyrics).map_err(|e| format!("保存 LRC 失败: {e}"))?;
    }

    let fia_path = audio_path.with_extension("fia");
    if fia.trim().is_empty() {
        if fia_path.is_file() {
            let _ = fs::remove_file(&fia_path);
        }
    } else {
        fs::write(&fia_path, fia).map_err(|e| format!("保存 FIA 失败: {e}"))?;
    }
    Ok(())
}

pub fn read_remote_lyrics(track_id: &str) -> (String, String) {
    let dir = remote_lyrics_dir();
    let lrc = fs::read_to_string(dir.join(format!("{track_id}.lrc"))).unwrap_or_default();
    let fia = fs::read_to_string(dir.join(format!("{track_id}.fia"))).unwrap_or_default();
    (lrc, fia)
}

pub fn save_remote_lyrics(track_id: &str, lyrics: &str, fia: &str) -> Result<(), String> {
    let dir = remote_lyrics_dir();
    let lrc_path = dir.join(format!("{track_id}.lrc"));
    if lyrics.trim().is_empty() {
        let _ = fs::remove_file(&lrc_path);
    } else {
        fs::write(&lrc_path, lyrics).map_err(|e| format!("保存 LRC 失败: {e}"))?;
    }
    let fia_path = dir.join(format!("{track_id}.fia"));
    if fia.trim().is_empty() {
        let _ = fs::remove_file(&fia_path);
    } else {
        fs::write(&fia_path, fia).map_err(|e| format!("保存 FIA 失败: {e}"))?;
    }
    Ok(())
}

pub fn read_remote_cover(track_id: &str) -> Option<(Vec<u8>, String)> {
    let dir = remote_covers_dir();
    for ext in COVER_EXTS {
        let path = dir.join(format!("{track_id}.{ext}"));
        if path.is_file() {
            if let Ok(bytes) = fs::read(&path) {
                if !bytes.is_empty() {
                    return Some((bytes, mime_for_cover_ext(ext).to_string()));
                }
            }
        }
    }
    None
}

pub fn save_remote_cover(track_id: &str, bytes: &[u8], mime: &str) -> Result<(), String> {
    if bytes.is_empty() {
        return Ok(());
    }
    let ext = if mime.contains("png") {
        "png"
    } else if mime.contains("webp") {
        "webp"
    } else {
        "jpg"
    };
    let dir = remote_covers_dir();
    let path = dir.join(format!("{track_id}.{ext}"));
    fs::write(&path, bytes).map_err(|e| format!("保存封面缓存失败: {e}"))
}

impl LibraryStore {
    pub fn to_view(&self) -> LibraryStateView {
        let tracks = self
            .tracks
            .iter()
            .cloned()
            .map(|t| {
                let liked = self.liked_ids.contains(&t.id);
                TrackView { track: t, liked }
            })
            .collect();
        let navidrome = self.navidrome.as_ref().map(|n| NavidromePublicConfig {
            enabled: n.enabled,
            url: n.url.clone(),
            username: n.username.clone(),
            has_password: !n.password.is_empty(),
        });
        LibraryStateView {
            folders: self.folders.clone(),
            tracks,
            navidrome,
            storage_dir: self.storage_dir.clone(),
            default_storage_dir: default_storage_dir().to_string_lossy().to_string(),
            public_mirror_enabled: self.public_mirror_enabled,
        }
    }

    pub fn upsert_tracks(&mut self, incoming: Vec<TrackRecord>) {
        let mut seen: HashSet<String> = self.tracks.iter().map(|t| t.id.clone()).collect();
        for mut t in incoming {
            // Keep the deepest containing folder_root so standalone_files or parent folders never overwrite it.
            if t.source == "local" {
                if let Some(ref fp) = t.file_path {
                    if let Some(best) = resolve_folder_root(fp, &self.folders) {
                        t.folder_root = Some(best);
                    }
                }
            }
            if seen.contains(&t.id) {
                if let Some(existing) = self.tracks.iter_mut().find(|x| x.id == t.id) {
                    *existing = t;
                }
            } else {
                seen.insert(t.id.clone());
                self.tracks.push(t);
            }
        }
    }

    pub fn rescan_local(&mut self) {
        let mut new_local = Vec::new();
        for file in &self.standalone_files {
            if let Some(t) = scan_single_file(Path::new(file), None) {
                new_local.push(t);
            }
        }
        for folder in &self.folders {
            new_local.extend(scan_folder(Path::new(folder)));
        }
        // Keep navidrome tracks and liked online tracks intact
        let remote: Vec<TrackRecord> = self
            .tracks
            .iter()
            .filter(|t| t.source == "navidrome" || (t.source != "local" && self.liked_ids.contains(&t.id)))
            .cloned()
            .collect();
        self.tracks = Vec::new();
        self.upsert_tracks(new_local);
        self.upsert_tracks(remote);
    }

    pub fn replace_navidrome_tracks(&mut self, incoming: Vec<TrackRecord>) {
        self.tracks.retain(|t| t.source != "navidrome");
        self.upsert_tracks(incoming);
    }

    pub fn replace_snapshot_source(
        &mut self,
        source: &str,
        snapshot_ids: &HashSet<String>,
        fresh: Vec<TrackRecord>,
    ) {
        self.tracks
            .retain(|t| !(t.source == source && snapshot_ids.contains(&t.id)));
        self.upsert_tracks(fresh);
    }
}

fn folder_depth_if_contains(folder: &str, file_path: &str) -> Option<usize> {
    let folder_comps: Vec<_> = Path::new(folder).components().collect();
    let file_comps: Vec<_> = Path::new(file_path).components().collect();
    if folder_comps.is_empty() || file_comps.len() <= folder_comps.len() {
        return None;
    }
    let matched = folder_comps.iter().zip(file_comps.iter()).all(|(a, b)| {
        path_eq(
            &a.as_os_str().to_string_lossy(),
            &b.as_os_str().to_string_lossy(),
        )
    });
    matched.then_some(folder_comps.len())
}

fn resolve_folder_root(file_path: &str, folders: &[String]) -> Option<String> {
    folders
        .iter()
        .filter_map(|f| folder_depth_if_contains(f, file_path).map(|depth| (depth, f)))
        .max_by_key(|(depth, _)| *depth)
        .map(|(_, f)| f.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("yoyo_music_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn filename_fallback_splits_artist_and_title() {
        let (title, artist) = parse_filename_fallback(Path::new("C:/music/周杰伦 - 晴天.mp3"));
        assert_eq!(artist, "周杰伦");
        assert_eq!(title, "晴天");

        let (title2, artist2) = parse_filename_fallback(Path::new("C:/music/Unlabeled.flac"));
        assert_eq!(title2, "Unlabeled");
        assert_eq!(artist2, "");

        let (t3, a3) = parse_filename_fallback(Path::new("C:/music/01. 周杰伦 - 晴天.flac"));
        assert_eq!((t3.as_str(), a3.as_str()), ("晴天", "周杰伦"));

        let (t4, a4) = parse_filename_fallback(Path::new("C:/music/周杰伦-晴天.mp3"));
        assert_eq!((t4.as_str(), a4.as_str()), ("晴天", "周杰伦"));

        let (t5, a5) = parse_filename_fallback(Path::new("C:/music/周杰伦 — 晴天.flac"));
        assert_eq!((t5.as_str(), a5.as_str()), ("晴天", "周杰伦"));

        let (t6, a6) = parse_filename_fallback(Path::new("C:/music/Self-Control.mp3"));
        assert_eq!((t6.as_str(), a6.as_str()), ("Self-Control", ""));

        let (t7, a7) = parse_filename_fallback(Path::new("C:/music/2002年的第一场雪.mp3"));
        assert_eq!((t7.as_str(), a7.as_str()), ("2002年的第一场雪", ""));
    }

    #[test]
    fn sidecar_lyrics_roundtrip_and_priority() {
        let dir = temp_dir("lyrics");
        let audio = dir.join("demo.mp3");
        fs::write(&audio, b"fake").unwrap();
        assert!(!has_sidecar_lyrics(&audio));

        save_local_lyrics(&audio, "[00:01.00]你好", "{\"lines\":[]}").unwrap();
        assert!(has_sidecar_lyrics(&audio));

        let (lrc, fia) = read_local_lyrics(&audio);
        assert_eq!(lrc, "[00:01.00]你好");
        assert_eq!(fia, "{\"lines\":[]}");

        save_local_lyrics(&audio, "", "").unwrap();
        assert!(!has_sidecar_lyrics(&audio));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn track_record_deserializes_without_online_fields() {
        let legacy = r#"{
            "id": "local_abc",
            "source": "local",
            "title": "Demo",
            "artist": "Artist",
            "album": "Album",
            "duration": 120.5,
            "file_path": "C:/music/demo.mp3",
            "has_lyrics": false
        }"#;
        let parsed: TrackRecord = serde_json::from_str(legacy).unwrap();
        assert_eq!(parsed.id, "local_abc");
        assert!(parsed.cover_url.is_none());
        assert!(parsed.meta.is_none());
        assert!(parsed.audio.is_none());
    }

    #[test]
    fn library_store_public_mirror_defaults_true_and_stays_compatible() {
        assert!(LibraryStore::default().public_mirror_enabled);
        let legacy: LibraryStore = serde_json::from_str(r#"{"folders":[],"tracks":[]}"#).unwrap();
        assert!(legacy.public_mirror_enabled);
        let disabled: LibraryStore =
            serde_json::from_str(r#"{"public_mirror_enabled":false}"#).unwrap();
        assert!(!disabled.public_mirror_enabled);
    }

    #[test]
    fn rescan_local_preserves_liked_online_tracks() {
        let mut store = LibraryStore::default();
        store.tracks.push(TrackRecord {
            id: "qq_1".to_string(),
            source: "qq".to_string(),
            title: "Liked".to_string(),
            artist: "A".to_string(),
            album: "".to_string(),
            duration: 180.0,
            file_path: None,
            folder_root: None,
            remote_id: None,
            cover_art_id: None,
            cover_url: None,
            meta: None,
            audio: None,
            has_lyrics: false,
        });
        store.liked_ids.insert("qq_1".to_string());
        store.rescan_local();
        assert!(store.tracks.iter().any(|t| t.id == "qq_1"));
    }

    #[test]
    fn replace_snapshot_preserves_concurrently_added_tracks() {
        let mut store = LibraryStore::default();
        let make = |id: &str| TrackRecord {
            id: id.to_string(),
            source: "local".to_string(),
            title: id.to_string(),
            artist: String::new(),
            album: String::new(),
            duration: 1.0,
            file_path: None,
            folder_root: None,
            remote_id: None,
            cover_art_id: None,
            cover_url: None,
            meta: None,
            audio: None,
            has_lyrics: false,
        };
        store.tracks.push(make("old"));
        let snapshot: HashSet<String> = ["old".to_string()].into_iter().collect();
        // Simulate concurrent add during blocking scan
        store.tracks.push(make("added_mid_scan"));
        store.replace_snapshot_source("local", &snapshot, vec![make("rescanned")]);
        let ids: HashSet<&str> = store.tracks.iter().map(|t| t.id.as_str()).collect();
        assert!(!ids.contains("old"));
        assert!(ids.contains("added_mid_scan"));
        assert!(ids.contains("rescanned"));
    }

    #[test]
    fn rescan_local_keeps_deepest_folder_over_parent_and_standalone() {
        let root = temp_dir("nested_rescan");
        let sub_before = root.join("online");
        let sub_after = root.join("lx");
        let sibling = temp_dir("nested_rescan_sibling");
        fs::create_dir_all(&sub_before).unwrap();
        fs::create_dir_all(&sub_after).unwrap();

        let root_song = root.join("a.mp3");
        let sub_before_song = sub_before.join("b.mp3");
        let sub_after_song = sub_after.join("c.flac");
        let standalone_only = sibling.join("d.mp3");
        for p in [&root_song, &sub_before_song, &sub_after_song, &standalone_only] {
            fs::write(p, b"not-a-real-mp3").unwrap();
        }

        let clean = |p: &Path| {
            strip_verbatim_prefix(fs::canonicalize(p).unwrap())
                .to_string_lossy()
                .to_string()
        };
        let root_s = clean(&root);
        let sub_before_s = clean(&sub_before);
        let sub_after_s = clean(&sub_after);

        let mut store = LibraryStore::default();
        // Deliberately place sub_before ahead of parent root, and include root_song in standalone_files.
        store.folders = vec![sub_before_s.clone(), root_s.clone(), sub_after_s.clone()];
        store.standalone_files = vec![clean(&root_song), clean(&standalone_only)];

        store.rescan_local();

        let by_title = |name: &str| {
            store
                .tracks
                .iter()
                .find(|t| t.title == name)
                .and_then(|t| t.folder_root.clone())
        };
        assert_eq!(by_title("a"), Some(root_s));
        assert_eq!(by_title("b"), Some(sub_before_s));
        assert_eq!(by_title("c"), Some(sub_after_s));
        assert_eq!(by_title("d"), None);

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&sibling);
    }
}
