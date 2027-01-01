use crate::library::{
    default_storage_dir, probe_audio_duration, read_remote_cover, save_local_lyrics,
    save_remote_cover, save_store, scan_single_file, LibraryStateView, LibraryStore, TrackRecord,
};
use crate::lyric_proxy;
use crate::server::{
    evict_online_audio_cache, fetch_online_lyrics, referer_for_url, resolve_online_audio_info,
    send_online_audio_request, sidecar_request, ServerState, BROWSER_UA,
};
use crate::sidecar::{path_eq, strip_verbatim_prefix};
use axum::http::{header, Method};
use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, Tag, TagExt, TagType};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::VecDeque;
use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;
use tokio::sync::{broadcast, Semaphore};

pub const MIN_AUDIO_BYTES: u64 = 32 * 1024;
pub const MAX_COVER_BYTES: usize = 6 * 1024 * 1024;
pub const MAX_BATCH_ITEMS: usize = 100;
pub const MAX_RECENT_JOBS: usize = 30;
pub const DEFAULT_CONCURRENCY: usize = 2;

#[derive(Debug, Clone, Deserialize, Default)]
pub struct DownloadReq {
    pub quality: Option<String>,
    pub dir: Option<String>,
    #[serde(default)]
    pub subdir: Option<String>,
    #[serde(default)]
    pub allow_preview: bool,
    #[serde(default)]
    pub like_on_done: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EnqueueDownloadItem {
    pub id: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct EnqueueDownloadReq {
    #[serde(default)]
    pub items: Vec<EnqueueDownloadItem>,
    pub quality: Option<String>,
    pub dir: Option<String>,
    #[serde(default)]
    pub subdir: Option<String>,
    #[serde(default)]
    pub allow_preview: bool,
    #[serde(default)]
    pub like_on_done: bool,
}

#[derive(Debug, Clone)]
pub struct DownloadOptions {
    pub quality: Option<String>,
    pub dl_dir: PathBuf,
    pub subdir_name: &'static str,
    pub allow_preview: bool,
    pub like_on_done: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SniffedAudio {
    Format(&'static str),
    ErrorPage,
    Unknown,
}

#[derive(Debug, Clone, PartialEq)]
pub enum PreviewReason {
    Duration { actual_sec: f64, expected_sec: f64 },
    LowBitrate { kbps: f64 },
}

pub enum DownloadProgress<'a> {
    Stage(&'static str),
    Resolved {
        quality: &'a str,
        provider: &'a str,
    },
    Bytes {
        loaded: u64,
        total: Option<u64>,
        percent: Option<u8>,
        speed_bps: u64,
    },
}

pub struct DownloadDone {
    pub path: String,
    pub subdir: &'static str,
    pub state: Option<LibraryStateView>,
    pub track: Option<TrackRecord>,
    pub actual_quality: String,
    pub actual_provider: String,
}

pub enum DownloadOutcome {
    Done(Box<DownloadDone>),
    PreviewConfirm {
        reason: &'static str,
        actual_duration: Option<u64>,
        expected_duration: Option<u64>,
        message: String,
    },
    Cancelled,
    Failed(String),
}

/// RAII guard for partial download files so aborted/failed tasks leave no stray `.part.*` files.
pub struct TempDownloadFile {
    path: PathBuf,
    keep: bool,
}

impl TempDownloadFile {
    pub fn new(dir: &Path, ext: &str) -> Self {
        Self {
            path: dir.join(format!(".yoyo-dl-{}.part.{ext}", uuid::Uuid::new_v4())),
            keep: false,
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn disarm(&mut self) {
        self.keep = true;
    }
}

impl Drop for TempDownloadFile {
    fn drop(&mut self) {
        if !self.keep {
            let _ = fs::remove_file(&self.path);
        }
    }
}

pub fn storage_subdir_name(source: &str, subdir: Option<&str>) -> &'static str {
    match subdir.map(str::trim) {
        Some("liked") => "我的收藏",
        Some("lxmusic") => "洛雪下载",
        Some("online") => "在线下载",
        _ => {
            if source == "lxmusic" {
                "洛雪下载"
            } else {
                "在线下载"
            }
        }
    }
}

pub fn resolve_download_dir(
    store: &LibraryStore,
    req_dir: Option<&str>,
    source: &str,
    subdir: Option<&str>,
) -> Result<(PathBuf, &'static str), String> {
    let subdir_name = storage_subdir_name(source, subdir);
    let base_root = match req_dir
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| store.storage_dir.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    {
        Some(raw) => {
            let p = PathBuf::from(raw);
            if !p.is_absolute() {
                return Err("下载目录必须是绝对路径".to_string());
            }
            p
        }
        None => default_storage_dir(),
    };
    let dl_dir = base_root.join(subdir_name);
    fs::create_dir_all(&dl_dir).map_err(|e| format!("创建下载目录失败: {e}"))?;
    Ok((dl_dir, subdir_name))
}

pub fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => ' ',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']);
    if trimmed.is_empty() {
        return "track".to_string();
    }
    let stem = trimmed.split('.').next().unwrap_or(trimmed).to_ascii_lowercase();
    let is_windows_reserved = matches!(
        stem.as_str(),
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    );
    let safe = if is_windows_reserved {
        format!("_{trimmed}")
    } else {
        trimmed.to_string()
    };
    safe.chars().take(120).collect()
}

pub fn audio_ext_from_response(content_type: &str, url: &str) -> &'static str {
    let ct = content_type.to_ascii_lowercase();
    if ct.contains("flac") {
        return "flac";
    } else if ct.contains("mp4") || ct.contains("m4a") || ct.contains("aac") {
        return "m4a";
    } else if ct.contains("ogg") || ct.contains("opus") {
        return "ogg";
    } else if ct.contains("wav") {
        return "wav";
    } else if ct.contains("mpeg") || ct.contains("mp3") {
        return "mp3";
    }
    let path_part = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    for ext in ["flac", "m4a", "mp3", "ogg", "opus", "wav", "aac"] {
        if path_part.ends_with(&format!(".{ext}")) {
            return ext;
        }
    }
    "mp3"
}

pub fn calc_progress_percent(loaded: u64, total: Option<u64>) -> Option<u8> {
    let total = total.filter(|&t| t > 0)?;
    Some(((loaded.saturating_mul(100)) / total).min(100) as u8)
}

pub fn sniff_audio_magic(chunk: &[u8]) -> SniffedAudio {
    if chunk.len() >= 4 && &chunk[..4] == b"fLaC" {
        return SniffedAudio::Format("flac");
    }
    if (chunk.len() >= 3 && &chunk[..3] == b"ID3")
        || (chunk.len() >= 2 && chunk[0] == 0xFF && (chunk[1] & 0xE0) == 0xE0)
    {
        return SniffedAudio::Format("mp3");
    }
    if chunk.len() >= 4 && &chunk[..4] == b"OggS" {
        return SniffedAudio::Format("ogg");
    }
    if chunk.len() >= 8 && &chunk[4..8] == b"ftyp" {
        return SniffedAudio::Format("m4a");
    }
    if let Some(&b) = chunk.iter().find(|b| !b.is_ascii_whitespace()) {
        if matches!(b, b'<' | b'{' | b'[') {
            return SniffedAudio::ErrorPage;
        }
    }
    SniffedAudio::Unknown
}

pub fn resolve_ext_with_magic(response_ext: &'static str, sniffed: SniffedAudio) -> &'static str {
    match sniffed {
        SniffedAudio::Format("ogg") if response_ext == "opus" => "opus",
        SniffedAudio::Format(fmt) => fmt,
        _ => response_ext,
    }
}

pub fn validate_audio_size(size_bytes: u64) -> Result<(), String> {
    if size_bytes == 0 {
        return Err("下载到的音频为空".to_string());
    }
    if size_bytes < MIN_AUDIO_BYTES {
        return Err(format!(
            "音频文件过小（{} 字节），低于 32 KB 最低阈值",
            size_bytes
        ));
    }
    Ok(())
}

pub fn is_likely_preview_duration(expected_sec: f64, actual_sec: f64) -> bool {
    if expected_sec < 30.0 || actual_sec <= 0.0 {
        return false;
    }
    let threshold = (expected_sec * 0.6).min(expected_sec - 15.0);
    actual_sec < threshold
}

pub fn check_preview_audio(
    expected_sec: f64,
    actual_sec: Option<f64>,
    size_bytes: u64,
) -> Option<PreviewReason> {
    let dur = actual_sec.filter(|&d| d > 0.0)?;
    if is_likely_preview_duration(expected_sec, dur) {
        return Some(PreviewReason::Duration {
            actual_sec: dur,
            expected_sec,
        });
    }
    let kbps = (size_bytes as f64 * 8.0) / dur / 1000.0;
    if kbps < 48.0 {
        return Some(PreviewReason::LowBitrate { kbps });
    }
    None
}

pub fn upgrade_cover_url(url: &str) -> String {
    let trimmed = url.trim();
    if (trimmed.contains("126.net") || trimmed.contains("163.com")) && trimmed.contains("240y240") {
        trimmed.replace("240y240", "900y900")
    } else {
        trimmed.to_string()
    }
}

pub fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 3 && bytes[..3] == [0xFF, 0xD8, 0xFF] {
        Some("image/jpeg")
    } else if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        Some("image/png")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        Some("image/gif")
    } else {
        None
    }
}

fn target_tag_type(ext: &str) -> Option<TagType> {
    match ext.to_ascii_lowercase().as_str() {
        "mp3" => Some(TagType::Id3v2),
        "flac" | "ogg" | "opus" => Some(TagType::VorbisComments),
        "m4a" => Some(TagType::Mp4Ilst),
        _ => None,
    }
}

fn mime_to_lofty(mime: &str) -> MimeType {
    match mime {
        "image/png" => MimeType::Png,
        "image/gif" => MimeType::Gif,
        "image/webp" => MimeType::Unknown("image/webp".to_string()),
        _ => MimeType::Jpeg,
    }
}

/// Work around lofty 0.21.1 flac/write.rs writing at a wrong offset when no trailing PADDING block exists.
fn ensure_flac_trailing_padding(path: &Path) -> Result<(), String> {
    let mut data = fs::read(path).map_err(|e| format!("读取 FLAC 文件失败: {e}"))?;
    if data.len() < 8 || &data[..4] != b"fLaC" {
        return Ok(());
    }
    let mut pos = 4usize;
    loop {
        if pos + 4 > data.len() {
            return Ok(());
        }
        let header = data[pos];
        let is_last = (header & 0x80) != 0;
        let block_type = header & 0x7F;
        let block_len =
            u32::from_be_bytes([0, data[pos + 1], data[pos + 2], data[pos + 3]]) as usize;
        let next = match pos.checked_add(4).and_then(|v| v.checked_add(block_len)) {
            Some(n) if n <= data.len() => n,
            _ => return Ok(()),
        };
        if is_last {
            if block_type == 1 {
                return Ok(());
            }
            data[pos] &= 0x7F;
            data.splice(next..next, [0x81, 0x00, 0x00, 0x00]);
            let tmp = path.with_extension(format!("flac.{}.padtmp", uuid::Uuid::new_v4()));
            fs::write(&tmp, &data).map_err(|e| format!("写入 FLAC 填充块失败: {e}"))?;
            if let Err(e) = fs::rename(&tmp, path) {
                let _ = fs::remove_file(&tmp);
                return Err(format!("替换 FLAC 临时文件失败: {e}"));
            }
            return Ok(());
        }
        pos = next;
    }
}

pub fn write_audio_tags(
    path: &Path,
    ext: &str,
    title: &str,
    artist: &str,
    album: &str,
    cover: Option<(&[u8], &str)>,
    lyrics: &str,
) -> Result<(), String> {
    let Some(tag_type) = target_tag_type(ext) else {
        return Ok(());
    };
    if tag_type == TagType::VorbisComments && ext.eq_ignore_ascii_case("flac") {
        ensure_flac_trailing_padding(path)?;
    }
    let mut tagged = Probe::open(path)
        .map_err(|e| format!("打开音频文件失败: {e}"))?
        .guess_file_type()
        .map_err(|e| format!("识别音频格式失败: {e}"))?
        .read()
        .map_err(|e| format!("读取音频标签失败: {e}"))?;

    if tagged.tag(tag_type).is_none() {
        tagged.insert_tag(Tag::new(tag_type));
    }
    let tag = tagged
        .tag_mut(tag_type)
        .ok_or_else(|| "无法创建目标标签容器".to_string())?;

    if !title.trim().is_empty() {
        tag.set_title(title.trim().to_string());
    }
    if !artist.trim().is_empty() {
        tag.set_artist(artist.trim().to_string());
    }
    if !album.trim().is_empty() {
        tag.set_album(album.trim().to_string());
    }
    if !lyrics.trim().is_empty() {
        tag.insert_text(ItemKey::Lyrics, lyrics.to_string());
    }
    if let Some((bytes, mime)) = cover {
        if !bytes.is_empty() && bytes.len() <= MAX_COVER_BYTES {
            tag.remove_picture_type(PictureType::CoverFront);
            let pic = Picture::new_unchecked(
                PictureType::CoverFront,
                Some(mime_to_lofty(mime)),
                None,
                bytes.to_vec(),
            );
            tag.push_picture(pic);
        }
    }

    tag.save_to_path(path, WriteOptions::default())
        .map_err(|e| format!("写入音频标签失败: {e}"))
}

/// Hard-links `tmp_path` to a non-existing target in `dir`, appending ` (1)`, ` (2)` on audio or sidecar collisions.
pub fn commit_file_unique(
    tmp_path: &Path,
    dir: &Path,
    base_name: &str,
    ext: &str,
) -> Result<PathBuf, String> {
    let sidecar_conflict = |cand: &Path| -> bool {
        ["lrc", "fia", "jpg", "jpeg", "png", "webp"]
            .iter()
            .any(|e| cand.with_extension(e).exists())
    };
    for idx in 0..1000u32 {
        let stem = if idx == 0 {
            base_name.to_string()
        } else {
            format!("{base_name} ({idx})")
        };
        let cand = dir.join(format!("{stem}.{ext}"));
        if cand.exists() || sidecar_conflict(&cand) {
            continue;
        }
        match fs::hard_link(tmp_path, &cand) {
            Ok(()) => {
                let _ = fs::remove_file(tmp_path);
                return Ok(cand);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("保存文件失败: {e}")),
        }
    }
    Err("同名文件过多，无法生成可用文件名".to_string())
}

async fn fetch_image_checked(
    http: &reqwest::Client,
    url: &str,
) -> Option<(Vec<u8>, &'static str)> {
    let mut req = http.get(url).header(header::USER_AGENT, BROWSER_UA);
    if let Some(referer) = referer_for_url(url) {
        req = req.header(header::REFERER, referer);
    }
    let mut resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    if resp
        .content_length()
        .is_some_and(|len| len > MAX_COVER_BYTES as u64)
    {
        return None;
    }
    let mut buf = Vec::new();
    while let Some(chunk) = resp.chunk().await.ok()? {
        if buf.len().saturating_add(chunk.len()) > MAX_COVER_BYTES {
            return None;
        }
        buf.extend_from_slice(&chunk);
    }
    let mime = sniff_image_mime(&buf)?;
    Some((buf, mime))
}

async fn fetch_itunes_cover(
    http: &reqwest::Client,
    track: &TrackRecord,
) -> Option<(Vec<u8>, &'static str)> {
    let title = track.title.trim();
    if title.is_empty() {
        return None;
    }
    let artist = track.artist.trim();
    let q = if artist.is_empty() {
        title.to_string()
    } else {
        format!("{title} {artist}")
    };
    let encoded: String = url::form_urlencoded::byte_serialize(q.as_bytes()).collect();
    let api_url = format!("https://itunes.apple.com/search?term={encoded}&media=music&limit=3");
    let resp = http
        .get(&api_url)
        .header(header::USER_AGENT, BROWSER_UA)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val: serde_json::Value = resp.json().await.ok()?;
    let results = val.get("results")?.as_array()?;
    let mut best: Option<(i32, String)> = None;
    for item in results {
        let art = item
            .get("artworkUrl100")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if art.is_empty() {
            continue;
        }
        let cand_title = item.get("trackName").and_then(|v| v.as_str()).unwrap_or("");
        let cand_artist = item.get("artistName").and_then(|v| v.as_str()).unwrap_or("");
        let cand_dur = item
            .get("trackTimeMillis")
            .and_then(|v| v.as_f64())
            .map(|ms| ms / 1000.0)
            .unwrap_or(0.0);
        let score = lyric_proxy::score_candidate(
            title,
            artist,
            track.duration,
            cand_title,
            cand_artist,
            cand_dur,
        );
        if score >= 50 && best.as_ref().is_none_or(|(s, _)| score > *s) {
            best = Some((score, art.to_string()));
        }
    }
    let (_, raw_url) = best?;
    let hi_res = raw_url
        .replace("100x100bb", "600x600bb")
        .replace("100x100", "600x600");
    fetch_image_checked(http, &hi_res).await
}

async fn fetch_cover_bytes(state: &ServerState, track: &TrackRecord) -> Option<(Vec<u8>, &'static str)> {
    if let Some((bytes, _)) = read_remote_cover(&track.id) {
        if bytes.len() <= MAX_COVER_BYTES {
            if let Some(mime) = sniff_image_mime(&bytes) {
                return Some((bytes, mime));
            }
        }
    }
    if let Some(url) = track.cover_url.as_deref().filter(|u| !u.trim().is_empty()) {
        let upgraded = upgrade_cover_url(url);
        if let Some(hit) = fetch_image_checked(&state.http, &upgraded).await {
            let _ = save_remote_cover(&track.id, &hit.0, hit.1);
            return Some(hit);
        }
    }
    if track.source == "lxmusic" {
        let meta = track.meta.clone().unwrap_or_else(|| json!({}));
        if let Ok((st, val)) =
            sidecar_request(state, Method::POST, "/online/lxmusic/pic", Some(meta)).await
        {
            if st.is_success() {
                if let Some(pic_url) = val
                    .get("url")
                    .and_then(|v| v.as_str())
                    .filter(|u| !u.trim().is_empty())
                {
                    let upgraded = upgrade_cover_url(pic_url);
                    if let Some(hit) = fetch_image_checked(&state.http, &upgraded).await {
                        let _ = save_remote_cover(&track.id, &hit.0, hit.1);
                        return Some(hit);
                    }
                }
            }
        }
    }
    if let Some(hit) = fetch_itunes_cover(&state.http, track).await {
        let _ = save_remote_cover(&track.id, &hit.0, hit.1);
        return Some(hit);
    }
    None
}

fn is_cancelled(cancel: Option<&AtomicBool>) -> bool {
    cancel.is_some_and(|c| c.load(Ordering::Relaxed))
}

fn preview_message(reason: &PreviewReason) -> (&'static str, Option<u64>, Option<u64>, String) {
    match *reason {
        PreviewReason::Duration {
            actual_sec,
            expected_sec,
        } => {
            let actual = actual_sec.round() as u64;
            let expected = expected_sec.round() as u64;
            (
                "duration",
                Some(actual),
                Some(expected),
                format!("检测到该音频实际仅约 {actual} 秒（疑似试听版，预期约 {expected} 秒），已丢弃"),
            )
        }
        PreviewReason::LowBitrate { kbps } => (
            "bitrate",
            None,
            None,
            format!("检测到音频平均码率仅约 {kbps:.0} kbps（低于 48 kbps 阈值，疑似试听版），已丢弃"),
        ),
    }
}

pub async fn execute_download_pipeline<F>(
    state: &ServerState,
    track: &TrackRecord,
    opts: &DownloadOptions,
    cancel: Option<&AtomicBool>,
    mut on_progress: F,
) -> DownloadOutcome
where
    F: FnMut(DownloadProgress<'_>) + Send,
{
    if is_cancelled(cancel) {
        return DownloadOutcome::Cancelled;
    }
    on_progress(DownloadProgress::Stage("resolving"));

    let (mut info, from_cache) =
        match resolve_online_audio_info(state, track, opts.quality.as_deref()).await {
            Ok(res) => res,
            Err((_, msg)) => return DownloadOutcome::Failed(msg),
        };
    if is_cancelled(cancel) {
        return DownloadOutcome::Cancelled;
    }
    let mut actual_quality = if !info.quality.is_empty() {
        info.quality.clone()
    } else {
        opts.quality.clone().unwrap_or_default()
    };
    let mut actual_provider = if !info.platform.is_empty() {
        info.platform.clone()
    } else {
        track.source.clone()
    };
    on_progress(DownloadProgress::Resolved {
        quality: &actual_quality,
        provider: &actual_provider,
    });

    if info.is_preview && !opts.allow_preview {
        return DownloadOutcome::PreviewConfirm {
            reason: "api",
            actual_duration: None,
            expected_duration: None,
            message: "当前音源仅获取到试听版，是否仍要下载？".to_string(),
        };
    }

    let mut resp = match send_online_audio_request(state, &info.url, None).await {
        Ok(r) if r.status().is_success() => r,
        other => {
            evict_online_audio_cache(state, &track.id, opts.quality.as_deref());
            if from_cache {
                match resolve_online_audio_info(state, track, opts.quality.as_deref()).await {
                    Ok((fresh, _)) => {
                        actual_quality = if !fresh.quality.is_empty() {
                            fresh.quality.clone()
                        } else {
                            opts.quality.clone().unwrap_or_default()
                        };
                        actual_provider = if !fresh.platform.is_empty() {
                            fresh.platform.clone()
                        } else {
                            track.source.clone()
                        };
                        on_progress(DownloadProgress::Resolved {
                            quality: &actual_quality,
                            provider: &actual_provider,
                        });
                        if fresh.is_preview && !opts.allow_preview {
                            return DownloadOutcome::PreviewConfirm {
                                reason: "api",
                                actual_duration: None,
                                expected_duration: None,
                                message: "当前音源仅获取到试听版，是否仍要下载？".to_string(),
                            };
                        }
                        info = fresh;
                        match send_online_audio_request(state, &info.url, None).await {
                            Ok(r) if r.status().is_success() => r,
                            Ok(r) => {
                                evict_online_audio_cache(state, &track.id, opts.quality.as_deref());
                                return DownloadOutcome::Failed(format!(
                                    "下载失败 (HTTP {})",
                                    r.status().as_u16()
                                ));
                            }
                            Err(e) => {
                                evict_online_audio_cache(state, &track.id, opts.quality.as_deref());
                                return DownloadOutcome::Failed(format!("下载失败: {e}"));
                            }
                        }
                    }
                    Err(_) => {
                        return DownloadOutcome::Failed("重新获取下载地址失败".to_string());
                    }
                }
            } else {
                return match other {
                    Ok(r) => DownloadOutcome::Failed(format!(
                        "下载失败 (HTTP {})",
                        r.status().as_u16()
                    )),
                    Err(e) => DownloadOutcome::Failed(format!("下载失败: {e}")),
                };
            }
        }
    };

    if is_cancelled(cancel) {
        return DownloadOutcome::Cancelled;
    }

    let ct = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let response_ext = audio_ext_from_response(&ct, &info.url);
    let total = resp.content_length();
    let started_at = Instant::now();

    on_progress(DownloadProgress::Stage("downloading"));
    on_progress(DownloadProgress::Bytes {
        loaded: 0,
        total,
        percent: calc_progress_percent(0, total),
        speed_bps: 0,
    });

    let mut sniff_buf: Vec<u8> = Vec::new();
    let mut ext: &'static str = response_ext;
    let mut tmp_guard: Option<TempDownloadFile> = None;
    let mut out_file: Option<tokio::fs::File> = None;
    let mut written: u64 = 0;
    let mut last_emit = Instant::now();
    let mut last_emitted_bytes: u64 = 0;

    loop {
        if is_cancelled(cancel) {
            return DownloadOutcome::Cancelled;
        }
        let chunk = match resp.chunk().await {
            Ok(Some(c)) => c,
            Ok(None) => break,
            Err(e) => return DownloadOutcome::Failed(format!("读取音频失败: {e}")),
        };
        if out_file.is_none() {
            sniff_buf.extend_from_slice(&chunk);
            if sniff_buf.len() < 16 {
                continue;
            }
            let sniffed = sniff_audio_magic(&sniff_buf);
            if sniffed == SniffedAudio::ErrorPage {
                return DownloadOutcome::Failed("服务器返回了错误页面而非音频文件".to_string());
            }
            ext = resolve_ext_with_magic(response_ext, sniffed);
            let guard = TempDownloadFile::new(&opts.dl_dir, ext);
            let mut file = match tokio::fs::File::create(guard.path()).await {
                Ok(f) => f,
                Err(e) => return DownloadOutcome::Failed(format!("创建临时文件失败: {e}")),
            };
            if let Err(e) = file.write_all(&sniff_buf).await {
                return DownloadOutcome::Failed(format!("写入文件失败: {e}"));
            }
            written += sniff_buf.len() as u64;
            sniff_buf.clear();
            tmp_guard = Some(guard);
            out_file = Some(file);
        } else if let Some(ref mut file) = out_file {
            if let Err(e) = file.write_all(&chunk).await {
                return DownloadOutcome::Failed(format!("写入文件失败: {e}"));
            }
            written += chunk.len() as u64;
        }

        if last_emit.elapsed() >= Duration::from_millis(80)
            || written.saturating_sub(last_emitted_bytes) >= 65_536
            || total.is_some_and(|t| written >= t)
        {
            let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
            let speed_bps = (written as f64 / elapsed).round() as u64;
            on_progress(DownloadProgress::Bytes {
                loaded: written,
                total,
                percent: calc_progress_percent(written, total),
                speed_bps,
            });
            last_emit = Instant::now();
            last_emitted_bytes = written;
        }
    }

    if out_file.is_none() && !sniff_buf.is_empty() {
        if sniff_audio_magic(&sniff_buf) == SniffedAudio::ErrorPage {
            return DownloadOutcome::Failed("服务器返回了错误页面而非音频文件".to_string());
        }
        return match validate_audio_size(sniff_buf.len() as u64) {
            Ok(()) => DownloadOutcome::Failed("音频数据异常截断".to_string()),
            Err(msg) => DownloadOutcome::Failed(msg),
        };
    }

    let Some(mut file) = out_file else {
        return DownloadOutcome::Failed("下载到的音频为空".to_string());
    };
    let Some(mut tmp) = tmp_guard else {
        return DownloadOutcome::Failed("临时文件初始化失败".to_string());
    };

    if let Err(e) = file.flush().await {
        return DownloadOutcome::Failed(format!("刷新文件失败: {e}"));
    }
    drop(file);

    if is_cancelled(cancel) {
        return DownloadOutcome::Cancelled;
    }

    if let Err(msg) = validate_audio_size(written) {
        return DownloadOutcome::Failed(msg);
    }

    if !opts.allow_preview {
        let actual_dur = probe_audio_duration(tmp.path());
        if let Some(reason) = check_preview_audio(track.duration, actual_dur, written) {
            let (kind, actual_d, expected_d, message) = preview_message(&reason);
            return DownloadOutcome::PreviewConfirm {
                reason: kind,
                actual_duration: actual_d,
                expected_duration: expected_d,
                message,
            };
        }
    }

    if is_cancelled(cancel) {
        return DownloadOutcome::Cancelled;
    }

    on_progress(DownloadProgress::Stage("tagging"));

    let cover = fetch_cover_bytes(state, track).await;
    if is_cancelled(cancel) {
        return DownloadOutcome::Cancelled;
    }
    let (lrc, _, _, _, fia) = fetch_online_lyrics(state, track).await;
    if is_cancelled(cancel) {
        return DownloadOutcome::Cancelled;
    }

    let tmp_for_tag = tmp.path().to_path_buf();
    let title = track.title.clone();
    let artist = track.artist.clone();
    let album = track.album.clone();
    let lrc_for_tag = lrc.clone();
    let tag_res = tokio::task::spawn_blocking(move || {
        let cover_ref = cover.as_ref().map(|(b, m)| (b.as_slice(), *m));
        write_audio_tags(&tmp_for_tag, ext, &title, &artist, &album, cover_ref, &lrc_for_tag)
    })
    .await;
    if let Ok(Err(e)) = tag_res {
        eprintln!("write_audio_tags skipped for {}: {e}", track.id);
    }

    if is_cancelled(cancel) {
        return DownloadOutcome::Cancelled;
    }

    let base_name = if track.artist.trim().is_empty() {
        sanitize_filename(&track.title)
    } else {
        sanitize_filename(&format!("{} - {}", track.artist.trim(), track.title.trim()))
    };

    let dest = match commit_file_unique(tmp.path(), &opts.dl_dir, &base_name, ext) {
        Ok(p) => {
            tmp.disarm();
            p
        }
        Err(msg) => return DownloadOutcome::Failed(msg),
    };

    if !lrc.trim().is_empty() || !fia.trim().is_empty() {
        if let Err(e) = save_local_lyrics(&dest, &lrc, &fia) {
            eprintln!("save_local_lyrics failed for {}: {e}", dest.display());
        }
    }

    let dl_dir_clean = strip_verbatim_prefix(
        fs::canonicalize(&opts.dl_dir).unwrap_or_else(|_| opts.dl_dir.clone()),
    )
    .to_string_lossy()
    .to_string();
    let dest_str = strip_verbatim_prefix(fs::canonicalize(&dest).unwrap_or_else(|_| dest.clone()))
        .to_string_lossy()
        .to_string();
    let scanned = scan_single_file(&dest, Some(&dl_dir_clean));
    let library_state = if let Some(ref rec) = scanned {
        let mut store = state.store.lock().unwrap();
        if !store.folders.iter().any(|x| path_eq(x, &dl_dir_clean)) {
            store.folders.push(dl_dir_clean.clone());
        }
        let was_liked = store.liked_ids.contains(&track.id);
        if opts.like_on_done || was_liked {
            store.liked_ids.remove(&track.id);
            store.liked_ids.insert(rec.id.clone());
            store
                .tracks
                .retain(|t| !(t.id == track.id && crate::server::is_online_source(&t.source)));
        }
        store.upsert_tracks(vec![rec.clone()]);
        let _ = save_store(&store);
        Some(store.to_view())
    } else {
        None
    };

    DownloadOutcome::Done(Box::new(DownloadDone {
        path: dest_str,
        subdir: opts.subdir_name,
        state: library_state,
        track: scanned,
        actual_quality,
        actual_provider,
    }))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize)]
pub struct DownloadJobView {
    pub id: String,
    pub track_id: String,
    pub title: String,
    pub artist: String,
    pub source: String,
    pub status: &'static str,
    pub loaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
    pub speed_bps: u64,
    pub actual_quality: String,
    pub actual_provider: String,
    pub error: Option<String>,
    pub path: Option<String>,
    pub subdir: &'static str,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DownloadSnapshot {
    pub active: Vec<DownloadJobView>,
    pub recent: Vec<DownloadJobView>,
}

struct DownloadJobRecord {
    view: DownloadJobView,
    track: TrackRecord,
    opts: DownloadOptions,
    cancel_flag: Arc<AtomicBool>,
}

struct DownloadQueueInner {
    active: Vec<DownloadJobRecord>,
    recent: VecDeque<DownloadJobRecord>,
}

struct JobFinish {
    status: &'static str,
    path: Option<String>,
    error: Option<String>,
    actual_quality: Option<String>,
    actual_provider: Option<String>,
}

impl JobFinish {
    fn failed(msg: impl Into<String>) -> Self {
        Self {
            status: "failed",
            path: None,
            error: Some(msg.into()),
            actual_quality: None,
            actual_provider: None,
        }
    }

    fn cancelled() -> Self {
        Self {
            status: "cancelled",
            path: None,
            error: None,
            actual_quality: None,
            actual_provider: None,
        }
    }
}

pub struct DownloadManager {
    inner: Mutex<DownloadQueueInner>,
    semaphore: Arc<Semaphore>,
    events: broadcast::Sender<DownloadJobView>,
}

impl DownloadManager {
    pub fn new(concurrency: usize) -> Self {
        let limit = concurrency.clamp(1, 4);
        let (events, _) = broadcast::channel(256);
        Self {
            inner: Mutex::new(DownloadQueueInner {
                active: Vec::new(),
                recent: VecDeque::new(),
            }),
            semaphore: Arc::new(Semaphore::new(limit)),
            events,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<DownloadJobView> {
        self.events.subscribe()
    }

    pub fn snapshot(&self) -> DownloadSnapshot {
        let inner = self.inner.lock().unwrap();
        DownloadSnapshot {
            active: inner.active.iter().map(|r| r.view.clone()).collect(),
            recent: inner.recent.iter().map(|r| r.view.clone()).collect(),
        }
    }

    fn push_recent_locked(inner: &mut DownloadQueueInner, rec: DownloadJobRecord) {
        inner.recent.push_front(rec);
        while inner.recent.len() > MAX_RECENT_JOBS {
            inner.recent.pop_back();
        }
    }

    fn emit(&self, view: DownloadJobView) {
        let _ = self.events.send(view);
    }

    pub fn enqueue(
        self: &Arc<Self>,
        state: ServerState,
        track: TrackRecord,
        opts: DownloadOptions,
    ) -> DownloadJobView {
        self.enqueue_with(track, opts, move |track, opts, cancel, on_progress| {
            let state = state.clone();
            async move {
                execute_download_pipeline(&state, &track, &opts, Some(cancel.as_ref()), on_progress)
                    .await
            }
        })
    }

    pub fn enqueue_with<F, Fut>(
        self: &Arc<Self>,
        track: TrackRecord,
        opts: DownloadOptions,
        runner: F,
    ) -> DownloadJobView
    where
        F: FnOnce(TrackRecord, DownloadOptions, Arc<AtomicBool>, Box<dyn FnMut(DownloadProgress<'_>) + Send>) -> Fut
            + Send
            + 'static,
        Fut: Future<Output = DownloadOutcome> + Send + 'static,
    {
        let ts = now_ms();
        let job_id = uuid::Uuid::new_v4().to_string();
        let cancel_flag = Arc::new(AtomicBool::new(false));
        let view = DownloadJobView {
            id: job_id.clone(),
            track_id: track.id.clone(),
            title: track.title.clone(),
            artist: track.artist.clone(),
            source: track.source.clone(),
            status: "queued",
            loaded: 0,
            total: None,
            percent: None,
            speed_bps: 0,
            actual_quality: opts.quality.clone().unwrap_or_default(),
            actual_provider: track.source.clone(),
            error: None,
            path: None,
            subdir: opts.subdir_name,
            created_at_ms: ts,
            updated_at_ms: ts,
        };
        {
            let mut inner = self.inner.lock().unwrap();
            inner.active.push(DownloadJobRecord {
                view: view.clone(),
                track: track.clone(),
                opts: opts.clone(),
                cancel_flag: cancel_flag.clone(),
            });
        }
        self.emit(view.clone());
        self.spawn_worker(job_id, track, opts, cancel_flag, runner);
        view
    }

    fn spawn_worker<F, Fut>(
        self: &Arc<Self>,
        job_id: String,
        track: TrackRecord,
        opts: DownloadOptions,
        cancel_flag: Arc<AtomicBool>,
        runner: F,
    ) where
        F: FnOnce(TrackRecord, DownloadOptions, Arc<AtomicBool>, Box<dyn FnMut(DownloadProgress<'_>) + Send>) -> Fut
            + Send
            + 'static,
        Fut: Future<Output = DownloadOutcome> + Send + 'static,
    {
        let mgr = self.clone();
        let sem = self.semaphore.clone();
        tokio::spawn(async move {
            let Ok(_permit) = sem.acquire_owned().await else {
                mgr.finish_job(&job_id, &cancel_flag, JobFinish::failed("下载队列已关闭"));
                return;
            };
            if cancel_flag.load(Ordering::Relaxed) {
                mgr.finish_job(&job_id, &cancel_flag, JobFinish::cancelled());
                return;
            }

            let mgr_cb = mgr.clone();
            let job_id_cb = job_id.clone();
            let flag_cb = cancel_flag.clone();
            let progress_cb: Box<dyn FnMut(DownloadProgress<'_>) + Send> = Box::new(move |ev| {
                mgr_cb.apply_progress(&job_id_cb, &flag_cb, ev);
            });

            let outcome = runner(track, opts, cancel_flag.clone(), progress_cb).await;
            match outcome {
                DownloadOutcome::Done(done) => {
                    mgr.finish_job(
                        &job_id,
                        &cancel_flag,
                        JobFinish {
                            status: "done",
                            path: Some(done.path),
                            error: None,
                            actual_quality: Some(done.actual_quality),
                            actual_provider: Some(done.actual_provider),
                        },
                    );
                }
                DownloadOutcome::PreviewConfirm { message, .. } => {
                    mgr.finish_job(&job_id, &cancel_flag, JobFinish::failed(message));
                }
                DownloadOutcome::Cancelled => {
                    mgr.finish_job(&job_id, &cancel_flag, JobFinish::cancelled());
                }
                DownloadOutcome::Failed(msg) => {
                    mgr.finish_job(&job_id, &cancel_flag, JobFinish::failed(msg));
                }
            }
        });
    }

    fn apply_progress(&self, job_id: &str, flag: &Arc<AtomicBool>, ev: DownloadProgress<'_>) {
        let updated = {
            let mut inner = self.inner.lock().unwrap();
            let Some(rec) = inner
                .active
                .iter_mut()
                .find(|r| r.view.id == job_id && Arc::ptr_eq(&r.cancel_flag, flag))
            else {
                return;
            };
            match ev {
                DownloadProgress::Stage(stage) => rec.view.status = stage,
                DownloadProgress::Resolved { quality, provider } => {
                    rec.view.actual_quality = quality.to_string();
                    rec.view.actual_provider = provider.to_string();
                }
                DownloadProgress::Bytes {
                    loaded,
                    total,
                    percent,
                    speed_bps,
                } => {
                    rec.view.loaded = loaded;
                    rec.view.total = total;
                    rec.view.percent = percent;
                    rec.view.speed_bps = speed_bps;
                }
            }
            rec.view.updated_at_ms = now_ms();
            rec.view.clone()
        };
        self.emit(updated);
    }

    fn finish_job(&self, job_id: &str, flag: &Arc<AtomicBool>, finish: JobFinish) {
        let updated = {
            let mut inner = self.inner.lock().unwrap();
            let Some(idx) = inner
                .active
                .iter()
                .position(|r| r.view.id == job_id && Arc::ptr_eq(&r.cancel_flag, flag))
            else {
                return;
            };
            let mut rec = inner.active.remove(idx);
            rec.view.status = finish.status;
            if finish.status == "done" {
                rec.view.percent = Some(100);
                rec.view.speed_bps = 0;
                rec.view.path = finish.path;
                rec.view.error = None;
            } else {
                rec.view.speed_bps = 0;
                rec.view.error = finish.error;
            }
            if let Some(q) = finish.actual_quality {
                rec.view.actual_quality = q;
            }
            if let Some(p) = finish.actual_provider {
                rec.view.actual_provider = p;
            }
            rec.view.updated_at_ms = now_ms();
            let view = rec.view.clone();
            Self::push_recent_locked(&mut inner, rec);
            view
        };
        self.emit(updated);
    }

    pub fn cancel(&self, job_id: &str) -> Result<DownloadJobView, (axum::http::StatusCode, String)> {
        let updated = {
            let mut inner = self.inner.lock().unwrap();
            if let Some(idx) = inner.active.iter().position(|r| r.view.id == job_id) {
                let mut rec = inner.active.remove(idx);
                rec.cancel_flag.store(true, Ordering::Relaxed);
                rec.view.status = "cancelled";
                rec.view.speed_bps = 0;
                rec.view.error = None;
                rec.view.updated_at_ms = now_ms();
                let view = rec.view.clone();
                Self::push_recent_locked(&mut inner, rec);
                view
            } else if inner.recent.iter().any(|r| r.view.id == job_id) {
                return Err((
                    axum::http::StatusCode::CONFLICT,
                    "任务已结束，无法取消".to_string(),
                ));
            } else {
                return Err((
                    axum::http::StatusCode::NOT_FOUND,
                    "下载任务不存在".to_string(),
                ));
            }
        };
        self.emit(updated.clone());
        Ok(updated)
    }

    pub fn retry(
        self: &Arc<Self>,
        job_id: &str,
        state: ServerState,
    ) -> Result<DownloadJobView, (axum::http::StatusCode, String)> {
        self.retry_with(job_id, move |track, opts, cancel, on_progress| {
            let state = state.clone();
            async move {
                execute_download_pipeline(&state, &track, &opts, Some(cancel.as_ref()), on_progress)
                    .await
            }
        })
    }

    pub fn retry_with<F, Fut>(
        self: &Arc<Self>,
        job_id: &str,
        runner: F,
    ) -> Result<DownloadJobView, (axum::http::StatusCode, String)>
    where
        F: FnOnce(TrackRecord, DownloadOptions, Arc<AtomicBool>, Box<dyn FnMut(DownloadProgress<'_>) + Send>) -> Fut
            + Send
            + 'static,
        Fut: Future<Output = DownloadOutcome> + Send + 'static,
    {
        let (track, opts, new_flag, view) = {
            let mut inner = self.inner.lock().unwrap();
            let Some(pos) = inner.recent.iter().position(|r| r.view.id == job_id) else {
                if inner.active.iter().any(|r| r.view.id == job_id) {
                    return Err((
                        axum::http::StatusCode::CONFLICT,
                        "任务正在进行中".to_string(),
                    ));
                }
                return Err((
                    axum::http::StatusCode::NOT_FOUND,
                    "下载任务不存在".to_string(),
                ));
            };
            let status = inner.recent[pos].view.status;
            if !matches!(status, "failed" | "cancelled") {
                return Err((
                    axum::http::StatusCode::CONFLICT,
                    "仅支持重试失败或已取消的任务".to_string(),
                ));
            }
            let mut rec = inner.recent.remove(pos).unwrap();
            let new_flag = Arc::new(AtomicBool::new(false));
            rec.cancel_flag = new_flag.clone();
            rec.view.status = "queued";
            rec.view.loaded = 0;
            rec.view.total = None;
            rec.view.percent = None;
            rec.view.speed_bps = 0;
            rec.view.actual_quality = rec.opts.quality.clone().unwrap_or_default();
            rec.view.actual_provider = rec.track.source.clone();
            rec.view.error = None;
            rec.view.path = None;
            rec.view.updated_at_ms = now_ms();
            let track = rec.track.clone();
            let opts = rec.opts.clone();
            let view = rec.view.clone();
            inner.active.push(rec);
            (track, opts, new_flag, view)
        };
        self.emit(view.clone());
        self.spawn_worker(job_id.to_string(), track, opts, new_flag, runner);
        Ok(view)
    }
}

impl Default for DownloadManager {
    fn default() -> Self {
        Self::new(DEFAULT_CONCURRENCY)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("yoyo-dl-test-{label}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_track(id: &str, source: &str) -> TrackRecord {
        TrackRecord {
            id: id.to_string(),
            source: source.to_string(),
            title: "Test Song".to_string(),
            artist: "Test Artist".to_string(),
            album: "Test Album".to_string(),
            duration: 180.0,
            file_path: None,
            folder_root: None,
            remote_id: None,
            cover_art_id: None,
            cover_url: None,
            meta: None,
            audio: None,
            has_lyrics: false,
        }
    }

    fn make_minimal_mp3() -> Vec<u8> {
        // 4 MPEG-1 Layer III 128kbps 44.1kHz frames (417 bytes each)
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x00];
        frame.resize(417, 0x00);
        let mut out = Vec::with_capacity(417 * 4);
        for _ in 0..4 {
            out.extend_from_slice(&frame);
        }
        out
    }

    fn make_minimal_flac() -> Vec<u8> {
        // fLaC magic + last STREAMINFO block (34 bytes: 44.1kHz, 2ch, 16bps, 44100 samples)
        let mut out = Vec::from(&b"fLaC"[..]);
        out.extend_from_slice(&[0x80, 0x00, 0x00, 0x22]);
        let mut info = [0u8; 34];
        info[0..2].copy_from_slice(&4096u16.to_be_bytes());
        info[2..4].copy_from_slice(&4096u16.to_be_bytes());
        // sample rate (20 bits)=44100 (0x0AC44), ch-1 (3 bits)=1, bps-1 (5 bits)=15, total samples (36 bits)=44100
        info[10] = 0x0A;
        info[11] = 0xC4;
        info[12] = 0x42;
        info[13] = 0xF0;
        info[16] = 0xAC;
        info[17] = 0x44;
        out.extend_from_slice(&info);
        // Trailing sentinel payload confirms lofty does not overwrite audio frame bytes.
        out.extend_from_slice(&[0xDE, 0xAD, 0xBE, 0xEF, 0xAA, 0xBB, 0xCC, 0xDD]);
        out
    }

    fn make_minimal_jpeg() -> Vec<u8> {
        // Valid SOI + APP0 header magic bytes for sniffing/roundtrip storage
        vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0x00, 0x01, 0xFF, 0xD9]
    }

    #[test]
    fn sniff_audio_magic_detects_formats_and_blocks_error_pages() {
        assert_eq!(sniff_audio_magic(b"fLaC\x00\x00\x00\x22"), SniffedAudio::Format("flac"));
        assert_eq!(sniff_audio_magic(b"ID3\x03\x00\x00\x00\x00"), SniffedAudio::Format("mp3"));
        assert_eq!(sniff_audio_magic(&[0xFF, 0xFB, 0x90, 0x00]), SniffedAudio::Format("mp3"));
        assert_eq!(sniff_audio_magic(b"OggS\x00\x02\x00\x00"), SniffedAudio::Format("ogg"));
        assert_eq!(
            sniff_audio_magic(b"\x00\x00\x00\x18ftypM4A \x00\x00\x00\x00"),
            SniffedAudio::Format("m4a")
        );
        assert_eq!(sniff_audio_magic(b"  <!DOCTYPE html>"), SniffedAudio::ErrorPage);
        assert_eq!(sniff_audio_magic(b"\n{\"code\":403}"), SniffedAudio::ErrorPage);
        assert_eq!(sniff_audio_magic(b" [1,2,3]"), SniffedAudio::ErrorPage);
        assert_eq!(sniff_audio_magic(b"RIFF\x24\x00\x00\x00WAVE"), SniffedAudio::Unknown);
        assert_eq!(resolve_ext_with_magic("opus", SniffedAudio::Format("ogg")), "opus");
        assert_eq!(resolve_ext_with_magic("mp3", SniffedAudio::Format("flac")), "flac");
    }

    #[test]
    fn preview_duration_size_and_bitrate_boundaries() {
        assert!(validate_audio_size(0).is_err());
        assert!(validate_audio_size(MIN_AUDIO_BYTES - 1).is_err());
        assert!(validate_audio_size(MIN_AUDIO_BYTES).is_ok());

        // expected >= 30s -> threshold = min(expected * 0.6, expected - 15)
        assert!(!is_likely_preview_duration(25.0, 10.0));
        assert!(is_likely_preview_duration(240.0, 30.0));
        assert!(is_likely_preview_duration(180.0, 60.0));
        assert!(!is_likely_preview_duration(240.0, 238.0));
        assert!(!is_likely_preview_duration(50.0, 48.0));
        assert!(is_likely_preview_duration(50.0, 29.0));
        assert!(!is_likely_preview_duration(40.0, 25.0));
        assert!(is_likely_preview_duration(40.0, 23.0));

        assert_eq!(
            check_preview_audio(200.0, Some(30.0), 480_000),
            Some(PreviewReason::Duration {
                actual_sec: 30.0,
                expected_sec: 200.0
            })
        );
        // 32 KB over 10s = 26.2 kbps < 48 kbps
        assert!(matches!(
            check_preview_audio(10.0, Some(10.0), MIN_AUDIO_BYTES),
            Some(PreviewReason::LowBitrate { .. })
        ));
        // 1.5 MB over 180s = 66.7 kbps >= 48 kbps
        assert_eq!(check_preview_audio(180.0, Some(180.0), 1_500_000), None);
    }

    #[test]
    fn cover_url_upgrade_and_image_magic() {
        assert_eq!(
            upgrade_cover_url("https://p1.music.126.net/abc.jpg?param=240y240"),
            "https://p1.music.126.net/abc.jpg?param=900y900"
        );
        assert_eq!(
            upgrade_cover_url("https://y.gtimg.cn/a.jpg?param=240y240"),
            "https://y.gtimg.cn/a.jpg?param=240y240"
        );
        assert_eq!(sniff_image_mime(&make_minimal_jpeg()), Some("image/jpeg"));
        assert_eq!(sniff_image_mime(b"\x89PNG\r\n\x1a\nxxxx"), Some("image/png"));
        assert_eq!(sniff_image_mime(b"RIFF\x00\x00\x00\x00WEBP"), Some("image/webp"));
        assert_eq!(sniff_image_mime(b"GIF89a"), Some("image/gif"));
        assert_eq!(sniff_image_mime(b"<html>bad"), None);
    }

    #[test]
    fn lofty_roundtrip_writes_tags_cover_and_lyrics_mp3_and_flac() {
        let dir = temp_dir("lofty");
        let cover = make_minimal_jpeg();
        let lyrics = "[00:01.00]Hello world";

        for (ext, bytes, expected_tag) in [
            ("mp3", make_minimal_mp3(), TagType::Id3v2),
            ("flac", make_minimal_flac(), TagType::VorbisComments),
        ] {
            let path = dir.join(format!("sample.{ext}"));
            fs::write(&path, &bytes).unwrap();
            write_audio_tags(
                &path,
                ext,
                "夜曲",
                "周杰伦",
                "十一月的萧邦",
                Some((&cover, "image/jpeg")),
                lyrics,
            )
            .expect("write_audio_tags should succeed");

            let tagged = Probe::open(&path).unwrap().read().unwrap();
            let tag = tagged.tag(expected_tag).expect("expected tag type present");
            assert_eq!(tag.title().as_deref(), Some("夜曲"));
            assert_eq!(tag.artist().as_deref(), Some("周杰伦"));
            assert_eq!(tag.album().as_deref(), Some("十一月的萧邦"));
            assert_eq!(tag.get_string(&ItemKey::Lyrics), Some(lyrics));
            let pics = tag.pictures();
            assert_eq!(pics.len(), 1);
            assert_eq!(pics[0].pic_type(), PictureType::CoverFront);
            assert_eq!(pics[0].data(), cover.as_slice());
            if ext == "flac" {
                let raw = fs::read(&path).unwrap();
                assert!(raw.ends_with(&[0xDE, 0xAD, 0xBE, 0xEF, 0xAA, 0xBB, 0xCC, 0xDD]));
            }
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn commit_file_unique_uses_hard_link_and_avoids_audio_and_sidecar_collisions() {
        let dir = temp_dir("unique");
        let write_tmp = |name: &str, data: &[u8]| {
            let p = dir.join(name);
            fs::write(&p, data).unwrap();
            p
        };

        let t1 = write_tmp("tmp1.part.mp3", b"one");
        let d1 = commit_file_unique(&t1, &dir, "Artist - Song", "mp3").unwrap();
        assert_eq!(d1.file_name().unwrap().to_str().unwrap(), "Artist - Song.mp3");
        assert!(!t1.exists());

        // Second file avoids existing audio file
        let t2 = write_tmp("tmp2.part.mp3", b"two");
        let d2 = commit_file_unique(&t2, &dir, "Artist - Song", "mp3").unwrap();
        assert_eq!(d2.file_name().unwrap().to_str().unwrap(), "Artist - Song (1).mp3");

        // Sidecar conflict on (2) skips directly to (3)
        fs::write(dir.join("Artist - Song (2).lrc"), b"[00:00.00]old").unwrap();
        let t3 = write_tmp("tmp3.part.mp3", b"three");
        let d3 = commit_file_unique(&t3, &dir, "Artist - Song", "mp3").unwrap();
        assert_eq!(d3.file_name().unwrap().to_str().unwrap(), "Artist - Song (3).mp3");

        assert_eq!(fs::read(&d1).unwrap(), b"one");
        assert_eq!(fs::read(&d2).unwrap(), b"two");
        assert_eq!(fs::read(&d3).unwrap(), b"three");
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn download_manager_enforces_concurrency_cancel_and_retry() {
        let mgr = Arc::new(DownloadManager::new(2));
        let in_flight = Arc::new(AtomicUsize::new(0));
        let max_seen = Arc::new(AtomicUsize::new(0));
        let opts = DownloadOptions {
            quality: Some("320k".to_string()),
            dl_dir: std::env::temp_dir(),
            subdir_name: "在线下载",
            allow_preview: false,
            like_on_done: false,
        };

        let mut job_ids = Vec::new();
        for i in 0..4 {
            let cur = in_flight.clone();
            let peak = max_seen.clone();
            let job = mgr.enqueue_with(
                make_track(&format!("netease:{i}"), "netease"),
                opts.clone(),
                move |_t, _o, cancel, mut cb| async move {
                    cb(DownloadProgress::Stage("downloading"));
                    let n = cur.fetch_add(1, Ordering::SeqCst) + 1;
                    peak.fetch_max(n, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(80)).await;
                    cur.fetch_sub(1, Ordering::SeqCst);
                    if cancel.load(Ordering::Relaxed) {
                        return DownloadOutcome::Cancelled;
                    }
                    if i == 3 {
                        return DownloadOutcome::Failed("transient".to_string());
                    }
                    DownloadOutcome::Done(Box::new(DownloadDone {
                        path: format!("/tmp/{i}.mp3"),
                        subdir: "在线下载",
                        state: None,
                        track: None,
                        actual_quality: "320k".to_string(),
                        actual_provider: "wy".to_string(),
                    }))
                },
            );
            job_ids.push(job.id);
        }

        // Cancel the 3rd queued job before completion
        let cancelled = mgr.cancel(&job_ids[2]).expect("cancel should succeed");
        assert_eq!(cancelled.status, "cancelled");

        // Wait until all active jobs finish
        for _ in 0..100 {
            if mgr.snapshot().active.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
        let snap = mgr.snapshot();
        assert!(snap.active.is_empty());
        assert_eq!(max_seen.load(Ordering::SeqCst), 2);
        assert!(snap.recent.iter().any(|j| j.id == job_ids[0] && j.status == "done"));
        assert!(snap.recent.iter().any(|j| j.id == job_ids[1] && j.status == "done"));
        assert!(snap.recent.iter().any(|j| j.id == job_ids[2] && j.status == "cancelled"));
        assert!(snap.recent.iter().any(|j| j.id == job_ids[3] && j.status == "failed"));

        // Retry failed job -> transitions back to queued and finishes as done
        let retried = mgr
            .retry_with(&job_ids[3], |_t, _o, _c, _cb| async move {
                DownloadOutcome::Done(Box::new(DownloadDone {
                    path: "/tmp/3.mp3".to_string(),
                    subdir: "在线下载",
                    state: None,
                    track: None,
                    actual_quality: "flac".to_string(),
                    actual_provider: "wy".to_string(),
                }))
            })
            .expect("retry should succeed");
        assert_eq!(retried.status, "queued");
        for _ in 0..100 {
            if mgr.snapshot().active.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
        let final_snap = mgr.snapshot();
        assert!(final_snap
            .recent
            .iter()
            .any(|j| j.id == job_ids[3] && j.status == "done" && j.actual_quality == "flac"));
    }
}
