use reqwest::header;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::sync::Mutex as AsyncMutex;
use uuid::Uuid;

use crate::library::{make_track_id, TrackRecord};
use crate::server::BROWSER_UA;

pub const PUBLIC_SOURCE_IDS: &[&str] = &[
    "5sing",
    "audius",
    "ccmixter",
    "wikimedia",
    "jamendo",
    "fma",
    "archive",
];

const GD_MIRROR_ENDPOINT: &str = "https://music-api.gdstudio.xyz/api.php";
const NETEASE_PUBLIC_URL_API: &str = "https://music.163.com/api/song/enhance/player/url";
const NETEASE_OUTER_URL_PREFIX: &str = "https://music.163.com/song/media/outer/url?id=";
const KUWO_MOBI_ENDPOINT: &str = "https://mobi.kuwo.cn/mobi.s";
const WIKIMEDIA_UA: &str = "YoYoMusic/0.2.10 (https://github.com/yoyo-music)";

pub const GD_MIRROR_CACHE_TTL: Duration = Duration::from_secs(360);
const GD_BACKOFF_BASE_SECS: u64 = 15;
const GD_BACKOFF_MAX_SECS: u64 = 300;
const MAX_PLAYLIST_TRACKS: usize = 500;
const MAX_SEARCH_LIMIT: u32 = 50;

pub fn is_public_source(source: &str) -> bool {
    PUBLIC_SOURCE_IDS.contains(&source)
}

pub fn is_public_source_enabled_by_default(source: &str) -> bool {
    source != "archive"
}

pub fn public_source_label(source: &str) -> &'static str {
    match source {
        "5sing" => "5sing",
        "audius" => "Audius",
        "ccmixter" => "ccMixter",
        "wikimedia" => "Wikimedia Commons",
        "jamendo" => "Jamendo",
        "fma" => "Free Music Archive",
        "archive" => "Internet Archive",
        _ => "公开音源",
    }
}

pub fn public_sources_meta() -> Value {
    let items: Vec<Value> = PUBLIC_SOURCE_IDS
        .iter()
        .map(|id| {
            json!({
                "id": id,
                "label": public_source_label(id),
                "defaultEnabled": is_public_source_enabled_by_default(id),
                "needsLogin": false,
            })
        })
        .collect();
    Value::Array(items)
}

pub fn is_http_url(raw: &str) -> bool {
    let s = raw.trim();
    s.starts_with("https://") || s.starts_with("http://")
}

fn urlencode(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

/// Pure Rust FIPS 180-4 SHA-1 hex digest (no extra crate dependency).
pub fn sha1_hex(data: &[u8]) -> String {
    let mut h0: u32 = 0x67452301;
    let mut h1: u32 = 0xEFCDAB89;
    let mut h2: u32 = 0x98BADCFE;
    let mut h3: u32 = 0x10325476;
    let mut h4: u32 = 0xC3D2E1F0;

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(data.len() + 72);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 80];
    for chunk in msg.as_chunks::<64>().0 {
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }

        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    format!("{h0:08x}{h1:08x}{h2:08x}{h3:08x}{h4:08x}")
}

pub fn jamendo_x_jam_call(path: &str, rand: &str) -> String {
    let input = format!("{path}{rand}");
    format!("${}*{}~", sha1_hex(input.as_bytes()), rand)
}

fn jamendo_rand_token() -> String {
    let n = Uuid::new_v4().as_u128() % 1_000_000_000_000u128;
    format!("0.{n:012}")
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MirrorHit {
    pub url: String,
    pub quality: String,
    pub platform: String,
    pub source_tag: String,
}

#[derive(Default)]
pub struct MirrorCache {
    entries: HashMap<String, (MirrorHit, Instant)>,
    backoff_until: Option<Instant>,
    consecutive_failures: u32,
}

impl MirrorCache {
    pub fn get_fresh(&self, key: &str, now: Instant) -> Option<MirrorHit> {
        self.entries.get(key).and_then(|(hit, ts)| {
            if now.saturating_duration_since(*ts) < GD_MIRROR_CACHE_TTL {
                Some(hit.clone())
            } else {
                None
            }
        })
    }

    pub fn put(&mut self, key: String, hit: MirrorHit, now: Instant) {
        self.entries
            .retain(|_, (_, ts)| now.saturating_duration_since(*ts) < GD_MIRROR_CACHE_TTL);
        self.entries.insert(key, (hit, now));
    }

    pub fn is_backing_off(&self, now: Instant) -> bool {
        self.backoff_until.map(|until| now < until).unwrap_or(false)
    }

    pub fn record_rate_limit(
        &mut self,
        status: u16,
        retry_after_secs: Option<u64>,
        now: Instant,
    ) -> Option<Duration> {
        if status != 429 && status != 503 {
            return None;
        }
        let exp = self.consecutive_failures.min(5);
        let computed = GD_BACKOFF_BASE_SECS
            .saturating_mul(1u64 << exp)
            .min(GD_BACKOFF_MAX_SECS);
        let wait_secs = retry_after_secs
            .map(|r| r.clamp(1, GD_BACKOFF_MAX_SECS))
            .unwrap_or(computed);
        let wait = Duration::from_secs(wait_secs);
        self.consecutive_failures = self.consecutive_failures.saturating_add(1);
        self.backoff_until = Some(now + wait);
        Some(wait)
    }

    pub fn record_success(&mut self) {
        self.consecutive_failures = 0;
        self.backoff_until = None;
    }
}

pub struct PublicMirrorState {
    pub gd_lock: AsyncMutex<()>,
    pub cache: Mutex<MirrorCache>,
}

impl Default for PublicMirrorState {
    fn default() -> Self {
        Self {
            gd_lock: AsyncMutex::new(()),
            cache: Mutex::new(MirrorCache::default()),
        }
    }
}

fn gd_bitrates_for_quality(quality: Option<&str>) -> &'static [u32] {
    match quality
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "128k" | "128" | "standard" => &[128],
        "320k" | "320" | "hq" | "high" => &[320],
        _ => &[999, 320],
    }
}

fn kuwo_bitrates_for_quality(quality: Option<&str>) -> &'static [&'static str] {
    match quality
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "128k" | "128" | "standard" => &["128kmp3"],
        "320k" | "320" | "hq" | "high" => &["320kmp3", "128kmp3"],
        _ => &["2000kflac", "320kmp3", "128kmp3"],
    }
}

fn quality_label_from_br(br: u64) -> String {
    if br >= 740_000 || (740..=2_500).contains(&br) {
        "flac".to_string()
    } else if br >= 300_000 || (300..=320).contains(&br) {
        "320k".to_string()
    } else if br > 0 {
        "128k".to_string()
    } else {
        String::new()
    }
}

fn is_valid_audio_target_url(url: &str) -> bool {
    is_http_url(url) && !url.contains("/404")
}

fn parse_gd_mirror_response(val: &Value, requested_br: u32) -> Option<MirrorHit> {
    let url = val.get("url").and_then(|v| v.as_str())?.trim();
    if !is_valid_audio_target_url(url) {
        return None;
    }
    let br = val
        .get("br")
        .and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
        .unwrap_or(requested_br as u64);
    Some(MirrorHit {
        url: url.to_string(),
        quality: quality_label_from_br(br),
        platform: "wy".to_string(),
        source_tag: "gd_mirror".to_string(),
    })
}

fn parse_netease_public_response(val: &Value) -> Option<MirrorHit> {
    if val.get("code").and_then(|v| v.as_i64()) != Some(200) {
        return None;
    }
    let item = val.get("data")?.as_array()?.first()?;
    if item.get("freeTrialInfo").is_some_and(|v| !v.is_null()) {
        return None;
    }
    let url = item.get("url").and_then(|v| v.as_str())?.trim();
    if !is_valid_audio_target_url(url) {
        return None;
    }
    let br = item.get("br").and_then(|v| v.as_u64()).unwrap_or(320_000);
    Some(MirrorHit {
        url: url.to_string(),
        quality: quality_label_from_br(br),
        platform: "wy".to_string(),
        source_tag: "netease_public".to_string(),
    })
}

fn parse_kuwo_mobi_response(val: &Value) -> Option<MirrorHit> {
    if val.get("code").and_then(|v| v.as_i64()) != Some(200) {
        return None;
    }
    let data = val.get("data")?;
    let url = data.get("url").and_then(|v| v.as_str())?.trim();
    if !is_valid_audio_target_url(url) {
        return None;
    }
    let fmt = data
        .get("format")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let br = data
        .get("bitrate")
        .and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
        .unwrap_or(0);
    let quality = if fmt == "flac" || br >= 740 {
        "flac".to_string()
    } else if br >= 300 {
        "320k".to_string()
    } else {
        "128k".to_string()
    };
    Some(MirrorHit {
        url: url.to_string(),
        quality,
        platform: "kw".to_string(),
        source_tag: "kuwo_mobi".to_string(),
    })
}

fn parse_retry_after_secs(resp: &reqwest::Response) -> Option<u64> {
    resp.headers()
        .get(header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
}

async fn try_gd_mirror_with_base(
    http: &reqwest::Client,
    mirror: &PublicMirrorState,
    endpoint: &str,
    netease_id: &str,
    quality: Option<&str>,
) -> Option<MirrorHit> {
    let brs = gd_bitrates_for_quality(quality);
    for &br in brs {
        let key = format!("netease:{netease_id}:{br}");
        {
            let cache = mirror.cache.lock().unwrap();
            let now = Instant::now();
            if let Some(hit) = cache.get_fresh(&key, now) {
                return Some(hit);
            }
            if cache.is_backing_off(now) {
                return None;
            }
        }
        // Serialize outbound GD mirror calls globally to stay friendly with public rate limits.
        let _guard = mirror.gd_lock.lock().await;
        {
            let cache = mirror.cache.lock().unwrap();
            let now = Instant::now();
            if let Some(hit) = cache.get_fresh(&key, now) {
                return Some(hit);
            }
            if cache.is_backing_off(now) {
                return None;
            }
        }
        let url = format!("{endpoint}?types=url&source=netease&id={netease_id}&br={br}");
        let Ok(resp) = http
            .get(&url)
            .header(header::USER_AGENT, BROWSER_UA)
            .timeout(Duration::from_secs(10))
            .send()
            .await
        else {
            continue;
        };
        let status = resp.status().as_u16();
        if status == 429 || status == 503 {
            let retry_after = parse_retry_after_secs(&resp);
            mirror
                .cache
                .lock()
                .unwrap()
                .record_rate_limit(status, retry_after, Instant::now());
            return None;
        }
        if !resp.status().is_success() {
            continue;
        }
        let Ok(val) = resp.json::<Value>().await else {
            continue;
        };
        mirror.cache.lock().unwrap().record_success();
        if let Some(hit) = parse_gd_mirror_response(&val, br) {
            mirror
                .cache
                .lock()
                .unwrap()
                .put(key, hit.clone(), Instant::now());
            return Some(hit);
        }
    }
    None
}

async fn try_netease_public_320k(
    http: &reqwest::Client,
    endpoint: &str,
    netease_id: &str,
) -> Option<MirrorHit> {
    let id_enc = urlencode(&format!("[{netease_id}]"));
    let url = format!("{endpoint}?id={netease_id}&ids={id_enc}&br=320000");
    let resp = http
        .get(&url)
        .header(header::USER_AGENT, BROWSER_UA)
        .header(header::REFERER, "https://music.163.com/")
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val = resp.json::<Value>().await.ok()?;
    parse_netease_public_response(&val)
}

async fn try_netease_outer_128k(
    http: &reqwest::Client,
    prefix: &str,
    netease_id: &str,
) -> Option<MirrorHit> {
    let url = format!("{prefix}{netease_id}.mp3");
    let resp = http
        .get(&url)
        .header(header::USER_AGENT, BROWSER_UA)
        .header(header::REFERER, "https://music.163.com/")
        .header(header::RANGE, "bytes=0-0")
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .ok()?;
    let status = resp.status().as_u16();
    if status != 200 && status != 206 {
        return None;
    }
    if resp.url().as_str().contains("/404") {
        return None;
    }
    let ct = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ct.starts_with("text/") || ct.starts_with("application/json") {
        return None;
    }
    Some(MirrorHit {
        url,
        quality: "128k".to_string(),
        platform: "wy".to_string(),
        source_tag: "netease_outer".to_string(),
    })
}

async fn try_kuwo_mobi_with_base(
    http: &reqwest::Client,
    endpoint: &str,
    rid: &str,
    quality: Option<&str>,
) -> Option<MirrorHit> {
    for &br in kuwo_bitrates_for_quality(quality) {
        let url = format!(
            "{endpoint}?f=web&source=kwplayercar_ar_6.0.0.9_B_jiakong_vh.apk&type=convert_url_with_sign&br={br}&rid={rid}"
        );
        let Ok(resp) = http
            .get(&url)
            .header(header::USER_AGENT, BROWSER_UA)
            .header(header::REFERER, "https://www.kuwo.cn/")
            .timeout(Duration::from_secs(10))
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(val) = resp.json::<Value>().await else {
            continue;
        };
        if let Some(hit) = parse_kuwo_mobi_response(&val) {
            return Some(hit);
        }
    }
    None
}

pub async fn resolve_public_fallback(
    http: &reqwest::Client,
    mirror: &PublicMirrorState,
    enabled: bool,
    lx_platform: &str,
    native_id: &str,
    quality: Option<&str>,
) -> Option<MirrorHit> {
    resolve_public_fallback_with_endpoints(
        http,
        mirror,
        enabled,
        lx_platform,
        native_id,
        quality,
        &FallbackEndpoints::DEFAULT,
    )
    .await
}

struct FallbackEndpoints<'a> {
    gd: &'a str,
    netease_public: &'a str,
    netease_outer: &'a str,
    kuwo: &'a str,
}

impl FallbackEndpoints<'static> {
    const DEFAULT: Self = Self {
        gd: GD_MIRROR_ENDPOINT,
        netease_public: NETEASE_PUBLIC_URL_API,
        netease_outer: NETEASE_OUTER_URL_PREFIX,
        kuwo: KUWO_MOBI_ENDPOINT,
    };
}

async fn resolve_public_fallback_with_endpoints(
    http: &reqwest::Client,
    mirror: &PublicMirrorState,
    enabled: bool,
    lx_platform: &str,
    native_id: &str,
    quality: Option<&str>,
    endpoints: &FallbackEndpoints<'_>,
) -> Option<MirrorHit> {
    if !enabled || native_id.trim().is_empty() {
        return None;
    }
    match lx_platform {
        "wy" => {
            if let Some(hit) =
                try_gd_mirror_with_base(http, mirror, endpoints.gd, native_id, quality).await
            {
                return Some(hit);
            }
            if let Some(hit) =
                try_netease_public_320k(http, endpoints.netease_public, native_id).await
            {
                return Some(hit);
            }
            try_netease_outer_128k(http, endpoints.netease_outer, native_id).await
        }
        "kw" => try_kuwo_mobi_with_base(http, endpoints.kuwo, native_id, quality).await,
        _ => None,
    }
}

fn parse_duration_text(raw: &str) -> f64 {
    let s = raw.trim();
    if s.is_empty() {
        return 0.0;
    }
    if let Ok(sec) = s.parse::<f64>() {
        return sec.max(0.0);
    }
    let parts: Vec<&str> = s.split(':').collect();
    let mut total = 0.0;
    for p in parts {
        let Ok(v) = p.trim().parse::<f64>() else {
            return 0.0;
        };
        total = total * 60.0 + v;
    }
    total.max(0.0)
}

fn strip_html_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    html_unescape(&out).trim().to_string()
}

fn html_unescape(raw: &str) -> String {
    raw.replace("&quot;", "\"")
        .replace("&#34;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

fn json_str(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn json_duration(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0).max(0.0),
        Some(Value::String(s)) => parse_duration_text(s),
        _ => 0.0,
    }
}

fn make_public_track(
    (source, native_key): (&str, &str),
    title: String,
    artist: String,
    album: String,
    duration: f64,
    cover_url: String,
    meta: Value,
) -> TrackRecord {
    let cover = if is_http_url(&cover_url) {
        Some(cover_url)
    } else {
        None
    };
    TrackRecord {
        id: make_track_id(source, native_key),
        source: source.to_string(),
        title: if title.trim().is_empty() {
            "Untitled".to_string()
        } else {
            title.trim().to_string()
        },
        artist: artist.trim().to_string(),
        album: album.trim().to_string(),
        duration: duration.max(0.0),
        file_path: None,
        folder_root: None,
        remote_id: Some(native_key.to_string()),
        cover_art_id: None,
        cover_url: cover,
        meta: Some(meta),
        audio: None,
        has_lyrics: false,
    }
}

fn parse_5sing_search(val: &Value) -> Vec<TrackRecord> {
    let Some(arr) = val
        .pointer("/data/songArray")
        .or_else(|| val.pointer("/data/list"))
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let song_id = json_str(item.get("songId").or_else(|| item.get("id")));
            if song_id.is_empty() {
                return None;
            }
            let raw_type = json_str(item.get("songType").or_else(|| item.get("type")))
                .to_ascii_lowercase();
            let song_type = match raw_type.as_str() {
                "fc" | "bz" => raw_type,
                _ => "yc".to_string(),
            };
            let title = strip_html_tags(&json_str(
                item.get("songName").or_else(|| item.get("name")),
            ));
            let artist = strip_html_tags(&json_str(
                item.get("singer").or_else(|| item.get("nickName")),
            ));
            let cover = json_str(item.get("avatar").or_else(|| item.get("singerPic")));
            let key = format!("{song_type}:{song_id}");
            Some(make_public_track(
                ("5sing", &key),
                title,
                artist,
                String::new(),
                0.0,
                cover,
                json!({ "songId": song_id, "songType": song_type }),
            ))
        })
        .collect()
}

fn parse_5sing_audio(val: &Value) -> Option<MirrorHit> {
    let data = val.get("data")?;
    for (field, quality) in [
        ("squrl", "flac"),
        ("squrl_backup", "flac"),
        ("hqurl", "320k"),
        ("hqurl_backup", "320k"),
        ("lqurl", "128k"),
        ("lqurl_backup", "128k"),
    ] {
        if let Some(u) = data.get(field).and_then(|v| v.as_str()).map(str::trim) {
            if is_http_url(u) {
                return Some(MirrorHit {
                    url: u.to_string(),
                    quality: quality.to_string(),
                    platform: "5sing".to_string(),
                    source_tag: "5sing".to_string(),
                });
            }
        }
    }
    None
}

fn parse_audius_search(val: &Value) -> Vec<TrackRecord> {
    let Some(arr) = val.get("data").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            if item.get("is_streamable") == Some(&Value::Bool(false)) {
                return None;
            }
            let id = json_str(item.get("id"));
            if id.is_empty() {
                return None;
            }
            let title = json_str(item.get("title"));
            let artist = json_str(item.pointer("/user/name"));
            let cover = json_str(
                item.pointer("/artwork/480x480")
                    .or_else(|| item.pointer("/artwork/1000x1000"))
                    .or_else(|| item.pointer("/artwork/150x150")),
            );
            let duration = json_duration(item.get("duration"));
            let stream_url = format!(
                "https://api.audius.co/v1/tracks/{}/stream?app_name=YoYoMusic",
                urlencode(&id)
            );
            Some(make_public_track(
                ("audius", &id),
                title,
                artist,
                String::new(),
                duration,
                cover,
                json!({ "trackId": id, "streamUrl": stream_url }),
            ))
        })
        .collect()
}

fn parse_ccmixter_search(val: &Value) -> Vec<TrackRecord> {
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let id = json_str(item.get("upload_id"));
            if id.is_empty() {
                return None;
            }
            let files = item.get("files").and_then(|v| v.as_array())?;
            let best_file = files.iter().find(|f| {
                let fmt = json_str(f.pointer("/file_format_info/default-ext")).to_ascii_lowercase();
                let url = json_str(f.get("download_url"));
                is_http_url(&url) && matches!(fmt.as_str(), "flac" | "mp3" | "ogg")
            })?;
            let stream_url = json_str(best_file.get("download_url"));
            if !is_http_url(&stream_url) {
                return None;
            }
            let title = json_str(item.get("upload_name"));
            let artist = {
                let real = json_str(item.get("user_real_name"));
                if !real.is_empty() {
                    real
                } else {
                    json_str(item.get("user_name"))
                }
            };
            let duration = json_duration(best_file.pointer("/file_format_info/ps"));
            Some(make_public_track(
                ("ccmixter", &id),
                title,
                artist,
                String::new(),
                duration,
                String::new(),
                json!({ "uploadId": id, "streamUrl": stream_url }),
            ))
        })
        .collect()
}

fn parse_wikimedia_search(val: &Value) -> Vec<TrackRecord> {
    let Some(pages) = val.pointer("/query/pages").and_then(|v| v.as_object()) else {
        return Vec::new();
    };
    pages
        .values()
        .filter_map(|page| {
            let page_id = json_str(page.get("pageid"));
            let info = page.get("imageinfo")?.as_array()?.first()?;
            let mime = json_str(info.get("mime")).to_ascii_lowercase();
            if !mime.starts_with("audio/") && mime != "application/ogg" {
                return None;
            }
            let stream_url = json_str(info.get("url"));
            if !is_http_url(&stream_url) {
                return None;
            }
            let raw_title = json_str(page.get("title"));
            let stripped = raw_title.strip_prefix("File:").unwrap_or(&raw_title);
            let title = stripped
                .rsplit_once('.')
                .map(|(stem, _)| stem)
                .unwrap_or(stripped)
                .replace('_', " ");
            let artist = strip_html_tags(&json_str(info.pointer("/extmetadata/Artist/value")));
            let duration = json_duration(info.get("duration"));
            let key = if page_id.is_empty() {
                raw_title
            } else {
                page_id
            };
            Some(make_public_track(
                ("wikimedia", &key),
                title,
                artist,
                "Wikimedia Commons".to_string(),
                duration,
                String::new(),
                json!({ "streamUrl": stream_url, "mime": mime }),
            ))
        })
        .collect()
}

fn parse_jamendo_search(val: &Value) -> Vec<TrackRecord> {
    let arr = val
        .as_array()
        .or_else(|| val.get("results").and_then(|v| v.as_array()))
        .or_else(|| val.get("tracks").and_then(|v| v.as_array()));
    let Some(arr) = arr else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let id = json_str(item.get("id"));
            if id.is_empty() {
                return None;
            }
            let title = json_str(item.get("name").or_else(|| item.get("title")));
            let artist = json_str(
                item.get("artistName")
                    .or_else(|| item.get("artist_name"))
                    .or_else(|| item.pointer("/artist/name")),
            );
            let album = json_str(
                item.get("albumName")
                    .or_else(|| item.get("album_name"))
                    .or_else(|| item.pointer("/album/name")),
            );
            let cover = json_str(
                item.get("image")
                    .or_else(|| item.get("cover"))
                    .or_else(|| item.pointer("/album/image")),
            );
            let duration = json_duration(item.get("duration"));
            let stream_url = json_str(item.get("stream").or_else(|| item.get("audio")));
            Some(make_public_track(
                ("jamendo", &id),
                title,
                artist,
                album,
                duration,
                cover,
                json!({ "trackId": id, "streamUrl": stream_url }),
            ))
        })
        .collect()
}

fn parse_fma_html(html: &str, limit: usize) -> Vec<TrackRecord> {
    let marker = "data-track-info=\"";
    let mut out = Vec::new();
    let mut cursor = html;
    while out.len() < limit {
        let Some(pos) = cursor.find(marker) else {
            break;
        };
        let rest = &cursor[pos + marker.len()..];
        let Some(end) = rest.find('"') else {
            break;
        };
        let raw_json = html_unescape(&rest[..end]);
        cursor = &rest[end + 1..];
        let Ok(item) = serde_json::from_str::<Value>(&raw_json) else {
            continue;
        };
        let id = json_str(item.get("id"));
        let stream_url = json_str(
            item.get("playbackUrl")
                .or_else(|| item.get("fileUrl"))
                .or_else(|| item.get("downloadUrl")),
        );
        if id.is_empty() || !is_http_url(&stream_url) {
            continue;
        }
        let title = json_str(item.get("title"));
        let artist = json_str(item.get("artistName"));
        let album = json_str(item.get("albumTitle"));
        let cover = json_str(
            item.get("imageUrl")
                .or_else(|| item.get("track_image_file")),
        );
        let duration = json_duration(item.get("duration"));
        out.push(make_public_track(
            ("fma", &id),
            title,
            artist,
            album,
            duration,
            cover,
            json!({ "trackId": id, "streamUrl": stream_url }),
        ));
    }
    out
}

fn parse_archive_search(val: &Value) -> Vec<TrackRecord> {
    let Some(docs) = val.pointer("/response/docs").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    docs.iter()
        .filter_map(|doc| {
            let identifier = json_str(doc.get("identifier"));
            if identifier.is_empty() {
                return None;
            }
            let title = json_str(doc.get("title"));
            let artist = match doc.get("creator") {
                Some(Value::String(s)) => s.trim().to_string(),
                Some(Value::Array(arr)) => arr
                    .iter()
                    .filter_map(|x| x.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" / "),
                _ => String::new(),
            };
            let cover = format!("https://archive.org/services/img/{}", urlencode(&identifier));
            Some(make_public_track(
                ("archive", &identifier),
                if title.is_empty() {
                    identifier.clone()
                } else {
                    title
                },
                artist,
                "Internet Archive".to_string(),
                0.0,
                cover,
                json!({ "identifier": identifier }),
            ))
        })
        .collect()
}

fn parse_archive_audio_file(identifier: &str, val: &Value) -> Option<MirrorHit> {
    let files = val.get("files")?.as_array()?;
    let mut best: Option<(u8, String, &'static str, f64)> = None;
    for f in files {
        let name = json_str(f.get("name"));
        if name.is_empty() {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        if lower.contains("_spectrogram") || lower.contains("_essentia") || lower.contains("sample")
        {
            continue;
        }
        let fmt = json_str(f.get("format")).to_ascii_lowercase();
        let (rank, quality) = if lower.ends_with(".flac") || fmt == "flac" {
            (4, "flac")
        } else if lower.ends_with(".mp3") || fmt.contains("mp3") {
            (3, "320k")
        } else if lower.ends_with(".ogg") || fmt.contains("ogg") {
            (2, "128k")
        } else if lower.ends_with(".m4a") || fmt.contains("aac") {
            (1, "128k")
        } else {
            continue;
        };
        let dur = json_duration(f.get("length"));
        let replace = match &best {
            None => true,
            Some((best_rank, _, _, best_dur)) => {
                rank > *best_rank || (rank == *best_rank && dur > *best_dur)
            }
        };
        if replace {
            best = Some((rank, name, quality, dur));
        }
    }
    let (_, name, quality, _) = best?;
    let encoded_name = name
        .split('/')
        .map(urlencode)
        .collect::<Vec<_>>()
        .join("/");
    Some(MirrorHit {
        url: format!(
            "https://archive.org/download/{}/{encoded_name}",
            urlencode(identifier)
        ),
        quality: quality.to_string(),
        platform: "archive".to_string(),
        source_tag: "archive".to_string(),
    })
}

pub async fn search_public_source(
    http: &reqwest::Client,
    source: &str,
    query: &str,
    limit: u32,
    page: u32,
) -> Result<Vec<TrackRecord>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let lim = limit.clamp(1, MAX_SEARCH_LIMIT);
    let pg = page.max(1);
    let offset = (pg - 1) * lim;
    let q_enc = urlencode(q);

    let tracks = match source {
        "5sing" => {
            let url = format!(
                "http://goapi.5sing.kugou.com/search/search?k={q_enc}&t=0&filterType=1&sortType=0&ps={lim}&pn={pg}&version=6.6.72"
            );
            let val = http
                .get(&url)
                .header(header::USER_AGENT, BROWSER_UA)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("5sing 搜索失败: {e}"))?
                .json::<Value>()
                .await
                .map_err(|e| format!("5sing 响应解析失败: {e}"))?;
            parse_5sing_search(&val)
        }
        "audius" => {
            let url = format!(
                "https://api.audius.co/v1/tracks/search?query={q_enc}&limit={lim}&offset={offset}&app_name=YoYoMusic"
            );
            let val = http
                .get(&url)
                .header(header::USER_AGENT, BROWSER_UA)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("Audius 搜索失败: {e}"))?
                .json::<Value>()
                .await
                .map_err(|e| format!("Audius 响应解析失败: {e}"))?;
            parse_audius_search(&val)
        }
        "ccmixter" => {
            let url = format!(
                "https://ccmixter.org/api/query?search={q_enc}&limit={lim}&offset={offset}&f=json"
            );
            let val = http
                .get(&url)
                .header(header::USER_AGENT, BROWSER_UA)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("ccMixter 搜索失败: {e}"))?
                .json::<Value>()
                .await
                .map_err(|e| format!("ccMixter 响应解析失败: {e}"))?;
            parse_ccmixter_search(&val)
        }
        "wikimedia" => {
            let url = format!(
                "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrsearch={q_enc}+filetype:audio&gsrlimit={lim}&gsroffset={offset}&prop=imageinfo&iiprop=url|size|mime|extmetadata|metadata"
            );
            let val = http
                .get(&url)
                .header(header::USER_AGENT, WIKIMEDIA_UA)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("Wikimedia 搜索失败: {e}"))?
                .json::<Value>()
                .await
                .map_err(|e| format!("Wikimedia 响应解析失败: {e}"))?;
            parse_wikimedia_search(&val)
        }
        "jamendo" => {
            let path = "/api/tracks";
            let rand = jamendo_rand_token();
            let call_sig = jamendo_x_jam_call(path, &rand);
            let url = format!(
                "https://www.jamendo.com{path}?order=relevance&limit={lim}&offset={offset}&namesearch={q_enc}"
            );
            let val = http
                .get(&url)
                .header(header::USER_AGENT, BROWSER_UA)
                .header(header::REFERER, "https://www.jamendo.com/")
                .header("x-requested-with", "XMLHttpRequest")
                .header("x-jam-call", call_sig)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("Jamendo 搜索失败: {e}"))?
                .json::<Value>()
                .await
                .map_err(|e| format!("Jamendo 响应解析失败: {e}"))?;
            parse_jamendo_search(&val)
        }
        "fma" => {
            let url = format!("https://freemusicarchive.org/search?quicksearch={q_enc}&page={pg}");
            let html = http
                .get(&url)
                .header(header::USER_AGENT, BROWSER_UA)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("FMA 搜索失败: {e}"))?
                .text()
                .await
                .map_err(|e| format!("FMA 响应读取失败: {e}"))?;
            parse_fma_html(&html, lim as usize)
        }
        "archive" => {
            let q_expr = urlencode(&format!("({q}) AND mediatype:audio"));
            let url = format!(
                "https://archive.org/advancedsearch.php?q={q_expr}&fl[]=identifier&fl[]=title&fl[]=creator&rows={lim}&page={pg}&output=json"
            );
            let val = http
                .get(&url)
                .header(header::USER_AGENT, BROWSER_UA)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("Internet Archive 搜索失败: {e}"))?
                .json::<Value>()
                .await
                .map_err(|e| format!("Internet Archive 响应解析失败: {e}"))?;
            parse_archive_search(&val)
        }
        _ => return Err("不支持的公开音源".to_string()),
    };

    Ok(tracks)
}

pub async fn resolve_public_track_audio(
    http: &reqwest::Client,
    track: &TrackRecord,
) -> Result<MirrorHit, String> {
    let meta = track.meta.as_ref();
    let meta_str = |key: &str| json_str(meta.and_then(|m| m.get(key)));

    match track.source.as_str() {
        "5sing" => {
            let song_id = meta_str("songId");
            let song_type = {
                let t = meta_str("songType");
                if t.is_empty() {
                    "yc".to_string()
                } else {
                    t
                }
            };
            if song_id.is_empty() {
                return Err("5sing 缺少 songId".to_string());
            }
            let url = format!(
                "http://mobileapi.5sing.kugou.com/song/getSongUrl?songid={}&songtype={}&version=6.6.72",
                urlencode(&song_id),
                urlencode(&song_type)
            );
            let val = http
                .get(&url)
                .header(header::USER_AGENT, BROWSER_UA)
                .timeout(Duration::from_secs(10))
                .send()
                .await
                .map_err(|e| format!("5sing 播放地址请求失败: {e}"))?
                .json::<Value>()
                .await
                .map_err(|e| format!("5sing 响应解析失败: {e}"))?;
            parse_5sing_audio(&val).ok_or_else(|| "5sing 未返回有效播放地址".to_string())
        }
        "audius" => {
            let direct = meta_str("streamUrl");
            let url = if is_http_url(&direct) {
                direct
            } else {
                let tid = meta_str("trackId");
                if tid.is_empty() {
                    return Err("Audius 缺少 trackId".to_string());
                }
                format!(
                    "https://api.audius.co/v1/tracks/{}/stream?app_name=YoYoMusic",
                    urlencode(&tid)
                )
            };
            Ok(MirrorHit {
                url,
                quality: "320k".to_string(),
                platform: "audius".to_string(),
                source_tag: "audius".to_string(),
            })
        }
        "ccmixter" | "wikimedia" | "fma" => {
            let url = meta_str("streamUrl");
            if !is_http_url(&url) {
                return Err(format!("{} 缺少直链地址", public_source_label(&track.source)));
            }
            let quality = if url.to_ascii_lowercase().contains(".flac") {
                "flac"
            } else {
                "128k"
            };
            Ok(MirrorHit {
                url,
                quality: quality.to_string(),
                platform: track.source.clone(),
                source_tag: track.source.clone(),
            })
        }
        "jamendo" => {
            let cached_url = meta_str("streamUrl");
            if is_http_url(&cached_url) {
                return Ok(MirrorHit {
                    url: cached_url,
                    quality: "128k".to_string(),
                    platform: "jamendo".to_string(),
                    source_tag: "jamendo".to_string(),
                });
            }
            let tid = meta_str("trackId");
            if tid.is_empty() {
                return Err("Jamendo 缺少 trackId".to_string());
            }
            let path = "/api/tracks";
            let rand = jamendo_rand_token();
            let call_sig = jamendo_x_jam_call(path, &rand);
            let url = format!("https://www.jamendo.com{path}?id[]={}", urlencode(&tid));
            if let Ok(resp) = http
                .get(&url)
                .header(header::USER_AGENT, BROWSER_UA)
                .header(header::REFERER, "https://www.jamendo.com/")
                .header("x-requested-with", "XMLHttpRequest")
                .header("x-jam-call", call_sig)
                .timeout(Duration::from_secs(10))
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(val) = resp.json::<Value>().await {
                        let arr = val
                            .as_array()
                            .or_else(|| val.get("results").and_then(|v| v.as_array()))
                            .or_else(|| val.get("tracks").and_then(|v| v.as_array()));
                        if let Some(first) = arr.and_then(|a| a.first()) {
                            let u = json_str(first.get("stream").or_else(|| first.get("audio")));
                            if is_http_url(&u) {
                                return Ok(MirrorHit {
                                    url: u,
                                    quality: "128k".to_string(),
                                    platform: "jamendo".to_string(),
                                    source_tag: "jamendo".to_string(),
                                });
                            }
                        }
                    }
                }
            }
            Ok(MirrorHit {
                url: format!(
                    "https://mp3d.jamendo.com/?trackid={}&format=mp32",
                    urlencode(&tid)
                ),
                quality: "128k".to_string(),
                platform: "jamendo".to_string(),
                source_tag: "jamendo".to_string(),
            })
        }
        "archive" => {
            let identifier = meta_str("identifier");
            if identifier.is_empty() {
                return Err("Internet Archive 缺少 identifier".to_string());
            }
            let url = format!("https://archive.org/metadata/{}", urlencode(&identifier));
            let val = http
                .get(&url)
                .header(header::USER_AGENT, BROWSER_UA)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("Internet Archive 元数据获取失败: {e}"))?
                .json::<Value>()
                .await
                .map_err(|e| format!("Internet Archive 元数据解析失败: {e}"))?;
            parse_archive_audio_file(&identifier, &val)
                .ok_or_else(|| "Internet Archive 条目未包含可播放音频文件".to_string())
        }
        _ => Err("不支持的公开音源".to_string()),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlaylistTarget {
    pub provider: &'static str, // "netease" | "qq" | "bodian"
    pub id: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportedPlaylist {
    pub provider: &'static str,
    #[serde(rename = "playlistId")]
    pub playlist_id: String,
    pub title: String,
    pub cover_url: String,
    pub tracks: Vec<TrackRecord>,
    pub count: usize,
}

fn query_param(qs: &str, keys: &[&str]) -> Option<String> {
    for (k, v) in url::form_urlencoded::parse(qs.as_bytes()) {
        if keys.iter().any(|want| k.eq_ignore_ascii_case(want)) {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn extract_digits_prefix(raw: &str) -> Option<String> {
    let digits: String = raw.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        Some(digits)
    }
}

pub fn parse_playlist_url(raw: &str) -> Result<PlaylistTarget, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("歌单链接不能为空".to_string());
    }
    let parsed = url::Url::parse(trimmed).map_err(|_| "请输入有效的歌单链接（http/https）".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("仅支持 http/https 歌单链接".to_string());
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let query = parsed.query().unwrap_or("");
    let frag_query = parsed
        .fragment()
        .and_then(|f| f.split_once('?').map(|(_, q)| q))
        .unwrap_or("");
    let path = parsed.path();

    let is_domain = |d: &str| host == d || host.ends_with(&format!(".{d}"));

    if is_domain("163.com") {
        let id = query_param(frag_query, &["id"])
            .or_else(|| query_param(query, &["id"]))
            .or_else(|| {
                path.split('/')
                    .collect::<Vec<_>>()
                    .windows(2)
                    .find(|w| w[0] == "playlist")
                    .and_then(|w| extract_digits_prefix(w[1]))
            })
            .filter(|s| s.chars().all(|c| c.is_ascii_digit()))
            .ok_or_else(|| "无法从网易云链接提取歌单 ID".to_string())?;
        return Ok(PlaylistTarget {
            provider: "netease",
            id,
        });
    }

    if is_domain("qq.com") {
        let id = query_param(query, &["id", "disstid"])
            .or_else(|| query_param(frag_query, &["id", "disstid"]))
            .or_else(|| {
                path.split('/')
                    .collect::<Vec<_>>()
                    .windows(2)
                    .find(|w| w[0] == "playlist" || w[0] == "playsquare")
                    .and_then(|w| {
                        let clean = w[1].strip_suffix(".html").unwrap_or(w[1]);
                        extract_digits_prefix(clean)
                    })
            })
            .filter(|s| s.chars().all(|c| c.is_ascii_digit()))
            .ok_or_else(|| "无法从 QQ 音乐链接提取歌单 ID".to_string())?;
        return Ok(PlaylistTarget { provider: "qq", id });
    }

    if is_domain("kuwo.cn") {
        let id = query_param(query, &["pid", "id"])
            .or_else(|| query_param(frag_query, &["pid", "id"]))
            .or_else(|| {
                path.split('/')
                    .collect::<Vec<_>>()
                    .windows(2)
                    .find(|w| w[0] == "playlist_detail" || w[0] == "playlist")
                    .and_then(|w| extract_digits_prefix(w[1]))
            })
            .filter(|s| s.chars().all(|c| c.is_ascii_digit()))
            .ok_or_else(|| "无法从酷我链接提取歌单 ID".to_string())?;
        return Ok(PlaylistTarget {
            provider: "bodian",
            id,
        });
    }

    Err("目前仅支持网易云、QQ 音乐和酷我公开歌单链接".to_string())
}

fn strip_jsonp(body: &str) -> &str {
    let trimmed = body.trim();
    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        return trimmed;
    }
    if let (Some(l), Some(r)) = (trimmed.find('('), trimmed.rfind(')')) {
        if l < r {
            return trimmed[l + 1..r].trim();
        }
    }
    trimmed
}

fn normalize_netease_song(s: &Value) -> Option<TrackRecord> {
    let remote_id = json_str(s.get("id"));
    if remote_id.is_empty() || !remote_id.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let title = json_str(s.get("name"));
    let artist = s
        .get("ar")
        .or_else(|| s.get("artists"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                .map(str::trim)
                .filter(|x| !x.is_empty())
                .collect::<Vec<_>>()
                .join(" / ")
        })
        .unwrap_or_default();
    let album = json_str(s.pointer("/al/name").or_else(|| s.pointer("/album/name")));
    let cover_raw = json_str(
        s.pointer("/al/picUrl")
            .or_else(|| s.pointer("/album/picUrl")),
    );
    let cover = cover_raw.replace("http://", "https://");
    let duration = json_duration(s.get("dt").or_else(|| s.get("duration"))) / 1000.0;
    Some(TrackRecord {
        id: make_track_id("netease", &remote_id),
        source: "netease".to_string(),
        title: if title.is_empty() {
            "Untitled".to_string()
        } else {
            title
        },
        artist,
        album,
        duration,
        file_path: None,
        folder_root: None,
        remote_id: Some(remote_id.clone()),
        cover_art_id: None,
        cover_url: if is_http_url(&cover) { Some(cover) } else { None },
        meta: Some(json!({ "remoteId": remote_id })),
        audio: None,
        has_lyrics: true,
    })
}

fn normalize_qq_song(raw: &Value) -> Option<TrackRecord> {
    let songmid = json_str(raw.get("songmid").or_else(|| raw.get("mid")));
    let songid = json_str(raw.get("songid").or_else(|| raw.get("id")));
    let key = if !songmid.is_empty() {
        songmid.clone()
    } else {
        songid.clone()
    };
    if key.is_empty() {
        return None;
    }
    let title = json_str(
        raw.get("songname")
            .or_else(|| raw.get("title"))
            .or_else(|| raw.get("name")),
    );
    let artist = raw
        .get("singer")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| s.get("name").and_then(|n| n.as_str()))
                .map(str::trim)
                .filter(|x| !x.is_empty())
                .collect::<Vec<_>>()
                .join(" / ")
        })
        .unwrap_or_default();
    let album = json_str(
        raw.get("albumname")
            .or_else(|| raw.pointer("/album/name"))
            .or_else(|| raw.pointer("/album/title")),
    );
    let albummid = json_str(
        raw.get("albummid")
            .or_else(|| raw.pointer("/album/mid")),
    );
    let cover_url = if !albummid.is_empty() {
        Some(format!(
            "https://y.gtimg.cn/music/photo_new/T002R500x500M000{albummid}.jpg"
        ))
    } else {
        None
    };
    let duration = json_duration(raw.get("interval").or_else(|| raw.get("duration")));
    Some(TrackRecord {
        id: make_track_id("qq", &key),
        source: "qq".to_string(),
        title: if title.is_empty() {
            "Untitled".to_string()
        } else {
            title
        },
        artist,
        album,
        duration,
        file_path: None,
        folder_root: None,
        remote_id: Some(key),
        cover_art_id: None,
        cover_url,
        meta: Some(json!({ "songmid": songmid, "songid": songid, "albummid": albummid })),
        audio: None,
        has_lyrics: true,
    })
}

fn normalize_kuwo_song(raw: &Value) -> Option<TrackRecord> {
    let raw_id = json_str(raw.get("id").or_else(|| raw.get("rid")));
    let rid = if raw_id.len() > 6 && raw_id[..6].eq_ignore_ascii_case("music_") {
        raw_id[6..].trim().to_string()
    } else {
        raw_id
    };
    if rid.is_empty() || !rid.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let title = json_str(raw.get("name").or_else(|| raw.get("songName")));
    let artist = json_str(raw.get("artist"));
    let album = json_str(raw.get("album"));
    let cover = json_str(raw.get("pic").or_else(|| raw.get("albumpic")))
        .replace("http://", "https://");
    let duration = json_duration(raw.get("duration"));
    Some(TrackRecord {
        id: make_track_id("bodian", &rid),
        source: "bodian".to_string(),
        title: if title.is_empty() {
            "Untitled".to_string()
        } else {
            title
        },
        artist,
        album,
        duration,
        file_path: None,
        folder_root: None,
        remote_id: Some(rid.clone()),
        cover_art_id: None,
        cover_url: if is_http_url(&cover) { Some(cover) } else { None },
        meta: Some(json!({ "remoteId": rid, "rid": rid })),
        audio: None,
        has_lyrics: true,
    })
}

pub async fn import_public_playlist(
    http: &reqwest::Client,
    raw_url: &str,
) -> Result<ImportedPlaylist, String> {
    let target = parse_playlist_url(raw_url)?;
    match target.provider {
        "netease" => import_netease_playlist(http, &target.id).await,
        "qq" => import_qq_playlist(http, &target.id).await,
        "bodian" => import_kuwo_playlist(http, &target.id).await,
        _ => Err("不支持的歌单平台".to_string()),
    }
}

async fn import_netease_playlist(
    http: &reqwest::Client,
    playlist_id: &str,
) -> Result<ImportedPlaylist, String> {
    let url = format!("https://music.163.com/api/v6/playlist/detail?id={playlist_id}&n=1000");
    let val = http
        .get(&url)
        .header(header::USER_AGENT, BROWSER_UA)
        .header(header::REFERER, "https://music.163.com/")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("拉取网易云歌单失败: {e}"))?
        .json::<Value>()
        .await
        .map_err(|e| format!("解析网易云歌单响应失败: {e}"))?;
    let pl = val
        .get("playlist")
        .ok_or_else(|| "网易云歌单不存在或未公开".to_string())?;
    let title = json_str(pl.get("name"));
    let cover_url = json_str(pl.get("coverImgUrl")).replace("http://", "https://");
    let mut tracks: Vec<TrackRecord> = pl
        .get("tracks")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(normalize_netease_song).collect())
        .unwrap_or_default();

    // Unauthenticated playlist/detail sometimes truncates `tracks` while `trackIds` has the full list.
    if let Some(track_ids) = pl.get("trackIds").and_then(|v| v.as_array()) {
        if track_ids.len() > tracks.len() && tracks.len() < MAX_PLAYLIST_TRACKS {
            let have: std::collections::HashSet<String> = tracks
                .iter()
                .filter_map(|t| t.remote_id.clone())
                .collect();
            let missing: Vec<Value> = track_ids
                .iter()
                .filter_map(|x| x.get("id").and_then(|id| id.as_i64()))
                .filter(|id| !have.contains(&id.to_string()))
                .take(MAX_PLAYLIST_TRACKS.saturating_sub(tracks.len()))
                .map(|id| json!({ "id": id }))
                .collect();
            if !missing.is_empty() {
                let c_param = serde_json::to_string(&missing).unwrap_or_default();
                let form_body = format!("c={}", urlencode(&c_param));
                if let Ok(resp) = http
                    .post("https://music.163.com/api/v3/song/detail")
                    .header(header::USER_AGENT, BROWSER_UA)
                    .header(header::REFERER, "https://music.163.com/")
                    .header(
                        header::CONTENT_TYPE,
                        "application/x-www-form-urlencoded",
                    )
                    .body(form_body)
                    .timeout(Duration::from_secs(15))
                    .send()
                    .await
                {
                    if let Ok(detail) = resp.json::<Value>().await {
                        if let Some(songs) = detail.get("songs").and_then(|v| v.as_array()) {
                            tracks.extend(songs.iter().filter_map(normalize_netease_song));
                        }
                    }
                }
            }
        }
    }
    tracks.truncate(MAX_PLAYLIST_TRACKS);
    let count = tracks.len();
    Ok(ImportedPlaylist {
        provider: "netease",
        playlist_id: playlist_id.to_string(),
        title,
        cover_url,
        tracks,
        count,
    })
}

async fn import_qq_playlist(
    http: &reqwest::Client,
    playlist_id: &str,
) -> Result<ImportedPlaylist, String> {
    let url = format!(
        "https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid={playlist_id}&format=json"
    );
    let body = http
        .get(&url)
        .header(header::USER_AGENT, BROWSER_UA)
        .header(header::REFERER, "https://y.qq.com/")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("拉取 QQ 歌单失败: {e}"))?
        .text()
        .await
        .map_err(|e| format!("读取 QQ 歌单响应失败: {e}"))?;
    let val: Value = serde_json::from_str(strip_jsonp(&body))
        .map_err(|e| format!("解析 QQ 歌单响应失败: {e}"))?;
    let cd = val
        .get("cdlist")
        .and_then(|v| v.as_array())
        .and_then(|a| a.first())
        .ok_or_else(|| "QQ 歌单不存在或未公开".to_string())?;
    let title = json_str(cd.get("dissname"));
    let cover_url = json_str(cd.get("logo")).replace("http://", "https://");
    let mut tracks: Vec<TrackRecord> = cd
        .get("songlist")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(normalize_qq_song).collect())
        .unwrap_or_default();
    tracks.truncate(MAX_PLAYLIST_TRACKS);
    let count = tracks.len();
    Ok(ImportedPlaylist {
        provider: "qq",
        playlist_id: playlist_id.to_string(),
        title,
        cover_url,
        tracks,
        count,
    })
}

async fn import_kuwo_playlist(
    http: &reqwest::Client,
    playlist_id: &str,
) -> Result<ImportedPlaylist, String> {
    let url = format!(
        "https://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid={playlist_id}&pn=0&rn=200&encode=utf8&keyset=pl2012&vipver=MUSIC_9.1.1.2_BCS2&newver=1"
    );
    let val = http
        .get(&url)
        .header(header::USER_AGENT, BROWSER_UA)
        .header(header::REFERER, "https://www.kuwo.cn/")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("拉取酷我歌单失败: {e}"))?
        .json::<Value>()
        .await
        .map_err(|e| format!("解析酷我歌单响应失败: {e}"))?;
    let title = json_str(val.get("title"));
    let cover_url = json_str(val.get("pic")).replace("http://", "https://");
    let mut tracks: Vec<TrackRecord> = val
        .get("musiclist")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(normalize_kuwo_song).collect())
        .unwrap_or_default();
    if tracks.is_empty() && title.is_empty() {
        return Err("酷我歌单不存在或未公开".to_string());
    }
    tracks.truncate(MAX_PLAYLIST_TRACKS);
    let count = tracks.len();
    Ok(ImportedPlaylist {
        provider: "bodian",
        playlist_id: playlist_id.to_string(),
        title,
        cover_url,
        tracks,
        count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn spawn_mock_http<F>(handler: F) -> String
    where
        F: Fn(String, usize) -> (u16, &'static str, &'static str, String) + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let count = Arc::new(AtomicUsize::new(0));
        let handler = Arc::new(handler);
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let n = count.fetch_add(1, Ordering::SeqCst);
                let handler = handler.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let read = sock.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..read]).to_string();
                    let path = req
                        .lines()
                        .next()
                        .and_then(|l| l.split_whitespace().nth(1))
                        .unwrap_or("/")
                        .to_string();
                    let (status, ctype, extra_hdr, body) = handler(path, n);
                    let resp = format!(
                        "HTTP/1.1 {status} OK\r\nContent-Type: {ctype}\r\n{extra_hdr}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                });
            }
        });
        format!("http://{addr}")
    }

    #[test]
    fn sha1_and_jamendo_signature_match_vectors() {
        assert_eq!(sha1_hex(b""), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
        assert_eq!(sha1_hex(b"abc"), "a9993e364706816aba3e25717850c26c9cd0d89d");
        let expected_call = format!(
            "${}*0.123456~",
            sha1_hex(b"/api/tracks0.123456")
        );
        assert_eq!(jamendo_x_jam_call("/api/tracks", "0.123456"), expected_call);
    }

    #[test]
    fn playlist_url_parser_supports_netease_qq_kuwo_and_rejects_bad_urls() {
        assert_eq!(
            parse_playlist_url("https://music.163.com/#/playlist?id=3778678").unwrap(),
            PlaylistTarget {
                provider: "netease",
                id: "3778678".to_string()
            }
        );
        assert_eq!(
            parse_playlist_url("https://music.163.com/playlist/123456/").unwrap(),
            PlaylistTarget {
                provider: "netease",
                id: "123456".to_string()
            }
        );
        assert_eq!(
            parse_playlist_url("https://y.qq.com/n/ryqq/playlist/8801234567").unwrap(),
            PlaylistTarget {
                provider: "qq",
                id: "8801234567".to_string()
            }
        );
        assert_eq!(
            parse_playlist_url("https://i.y.qq.com/n2/m/share/details/taoge.html?id=998877")
                .unwrap(),
            PlaylistTarget {
                provider: "qq",
                id: "998877".to_string()
            }
        );
        assert_eq!(
            parse_playlist_url("https://www.kuwo.cn/playlist_detail/3291055346").unwrap(),
            PlaylistTarget {
                provider: "bodian",
                id: "3291055346".to_string()
            }
        );
        assert_eq!(
            parse_playlist_url("https://m.kuwo.cn/newh5app/playlist_detail/12345?from=app")
                .unwrap(),
            PlaylistTarget {
                provider: "bodian",
                id: "12345".to_string()
            }
        );
        assert!(parse_playlist_url("https://example.com/playlist?id=123").is_err());
        assert!(parse_playlist_url("javascript:alert(1)").is_err());
        assert!(parse_playlist_url("https://music.163.com/#/playlist?id=abc").is_err());
    }

    #[test]
    fn mirror_cache_ttl_and_backoff_work() {
        let mut cache = MirrorCache::default();
        let t0 = Instant::now();
        let hit = MirrorHit {
            url: "https://cdn.example/a.flac".to_string(),
            quality: "flac".to_string(),
            platform: "wy".to_string(),
            source_tag: "gd_mirror".to_string(),
        };
        cache.put("netease:1:999".to_string(), hit.clone(), t0);
        assert_eq!(
            cache.get_fresh("netease:1:999", t0 + Duration::from_secs(359)),
            Some(hit)
        );
        assert_eq!(
            cache.get_fresh("netease:1:999", t0 + Duration::from_secs(360)),
            None
        );

        assert!(!cache.is_backing_off(t0));
        assert_eq!(cache.record_rate_limit(500, None, t0), None);
        assert_eq!(
            cache.record_rate_limit(429, None, t0),
            Some(Duration::from_secs(15))
        );
        assert!(cache.is_backing_off(t0 + Duration::from_secs(14)));
        assert!(!cache.is_backing_off(t0 + Duration::from_secs(15)));
        assert_eq!(
            cache.record_rate_limit(503, None, t0),
            Some(Duration::from_secs(30))
        );
        assert_eq!(
            cache.record_rate_limit(429, Some(600), t0),
            Some(Duration::from_secs(300))
        );
        cache.record_success();
        assert!(!cache.is_backing_off(t0));
        assert_eq!(
            cache.record_rate_limit(429, None, t0),
            Some(Duration::from_secs(15))
        );
    }

    #[test]
    fn public_source_parsers_normalize_tracks_and_defaults() {
        assert!(!is_public_source_enabled_by_default("archive"));
        for src in ["5sing", "audius", "ccmixter", "wikimedia", "jamendo", "fma"] {
            assert!(is_public_source_enabled_by_default(src));
            assert!(is_public_source(src));
        }

        let s5 = parse_5sing_search(&json!({
            "data": { "songArray": [{ "songId": 101, "songName": "<em>风</em>", "singer": "张三", "songType": "yc", "avatar": "https://img/a.jpg" }] }
        }));
        assert_eq!(s5.len(), 1);
        assert_eq!(s5[0].title, "风");
        assert_eq!(s5[0].source, "5sing");
        assert_eq!(
            parse_5sing_audio(&json!({ "data": { "squrl": "https://cdn/1.flac", "lqurl": "https://cdn/1.mp3" } })).unwrap().quality,
            "flac"
        );

        let audius = parse_audius_search(&json!({
            "data": [
                { "id": "D7Wzz", "title": "Lo-Fi", "user": { "name": "Beat" }, "duration": 180, "is_streamable": true, "artwork": { "480x480": "https://img/b.jpg" } },
                { "id": "blocked", "title": "No", "is_streamable": false }
            ]
        }));
        assert_eq!(audius.len(), 1);
        assert_eq!(audius[0].duration, 180.0);

        let cc = parse_ccmixter_search(&json!([{
            "upload_id": "42",
            "upload_name": "Ambient",
            "user_real_name": "Alice",
            "files": [{ "download_url": "https://ccmixter.org/a.mp3", "file_format_info": { "default-ext": "mp3", "ps": "3:15" } }]
        }]));
        assert_eq!(cc.len(), 1);
        assert_eq!(cc[0].duration, 195.0);

        let wm = parse_wikimedia_search(&json!({
            "query": { "pages": { "9": { "pageid": 9, "title": "File:Gymnopedie_No_1.ogg", "imageinfo": [{ "mime": "audio/ogg", "url": "https://upload.wikimedia.org/g.ogg", "duration": 182.5, "extmetadata": { "Artist": { "value": "<a>Erik Satie</a>" } } }] } } }
        }));
        assert_eq!(wm.len(), 1);
        assert_eq!(wm[0].title, "Gymnopedie No 1");
        assert_eq!(wm[0].artist, "Erik Satie");

        let jm = parse_jamendo_search(&json!([{
            "id": "55", "name": "Sky", "artistName": "Luna", "duration": 200, "stream": "https://mp3d.jamendo.com/?trackid=55&format=mp32"
        }]));
        assert_eq!(jm.len(), 1);
        assert_eq!(jm[0].source, "jamendo");

        let fma_html = r#"<div data-track-info="{&quot;id&quot;:7,&quot;title&quot;:&quot;Dawn&quot;,&quot;artistName&quot;:&quot;Sol&quot;,&quot;playbackUrl&quot;:&quot;https://files.freemusicarchive.org/7.mp3&quot;,&quot;duration&quot;:&quot;2:05&quot;}"></div>"#;
        let fma = parse_fma_html(fma_html, 10);
        assert_eq!(fma.len(), 1);
        assert_eq!(fma[0].title, "Dawn");
        assert_eq!(fma[0].duration, 125.0);

        let ia = parse_archive_search(&json!({
            "response": { "docs": [{ "identifier": "ia-1", "title": "Old Tape", "creator": ["A", "B"] }] }
        }));
        assert_eq!(ia.len(), 1);
        assert_eq!(ia[0].artist, "A / B");
        let ia_hit = parse_archive_audio_file("ia-1", &json!({
            "files": [
                { "name": "track.mp3", "format": "VBR MP3", "length": "120" },
                { "name": "track.flac", "format": "Flac", "length": "120" }
            ]
        }))
        .unwrap();
        assert_eq!(ia_hit.quality, "flac");
        assert!(ia_hit.url.ends_with("/ia-1/track.flac"));
    }

    #[tokio::test]
    async fn public_fallback_respects_toggle_cache_backoff_and_chain() {
        let http = reqwest::Client::new();
        let mirror = PublicMirrorState::default();

        let gd_hits = Arc::new(AtomicUsize::new(0));
        let gd_hits_c = gd_hits.clone();
        let gd_base = spawn_mock_http(move |path, idx| {
            gd_hits_c.fetch_add(1, Ordering::SeqCst);
            if path.contains("id=429") {
                (429, "application/json", "Retry-After: 60\r\n", "{}".to_string())
            } else if idx == 0 {
                (
                    200,
                    "application/json",
                    "",
                    json!({ "url": "https://cdn.example/fl.flac", "br": 999 }).to_string(),
                )
            } else {
                (200, "application/json", "", "{}".to_string())
            }
        })
        .await;
        let wy_pub_base = spawn_mock_http(|_, _| {
            (
                200,
                "application/json",
                "",
                json!({ "code": 200, "data": [{ "url": "https://m7.music.126.net/320.mp3", "br": 320000, "freeTrialInfo": null }] }).to_string(),
            )
        })
        .await;
        let wy_outer_base = format!(
            "{}/",
            spawn_mock_http(|_, _| { (206, "audio/mpeg", "", "x".to_string()) }).await
        );
        let kw_base = spawn_mock_http(|_, _| {
            (
                200,
                "application/json",
                "",
                json!({ "code": 200, "data": { "url": "http://sycdn.kuwo.cn/a.flac", "format": "flac", "bitrate": 1411 } }).to_string(),
            )
        })
        .await;

        let endpoints = FallbackEndpoints {
            gd: &gd_base,
            netease_public: &wy_pub_base,
            netease_outer: &wy_outer_base,
            kuwo: &kw_base,
        };

        // Disabled toggle short-circuits before hitting any upstream.
        assert_eq!(
            resolve_public_fallback_with_endpoints(&http, &mirror, false, "wy", "100", None, &endpoints).await,
            None
        );
        assert_eq!(gd_hits.load(Ordering::SeqCst), 0);

        // First hit goes to GD mirror; second hit reuses the 6-minute cache.
        let first = resolve_public_fallback_with_endpoints(&http, &mirror, true, "wy", "100", None, &endpoints)
            .await
            .unwrap();
        let second = resolve_public_fallback_with_endpoints(&http, &mirror, true, "wy", "100", None, &endpoints)
            .await
            .unwrap();
        assert_eq!(first.source_tag, "gd_mirror");
        assert_eq!(first.quality, "flac");
        assert_eq!(second, first);
        assert_eq!(gd_hits.load(Ordering::SeqCst), 1);

        // 429 triggers backoff and falls back to Netease official public 320K.
        let fb = resolve_public_fallback_with_endpoints(&http, &mirror, true, "wy", "429", None, &endpoints)
            .await
            .unwrap();
        assert_eq!(fb.source_tag, "netease_public");
        assert_eq!(fb.quality, "320k");
        assert!(mirror.cache.lock().unwrap().is_backing_off(Instant::now()));

        // While backing off, GD mirror is skipped completely.
        let before = gd_hits.load(Ordering::SeqCst);
        let fb2 = resolve_public_fallback_with_endpoints(&http, &mirror, true, "wy", "999", None, &endpoints)
            .await
            .unwrap();
        assert_eq!(gd_hits.load(Ordering::SeqCst), before);
        assert_eq!(fb2.source_tag, "netease_public");

        // When official public returns freeTrialInfo, fall back to outer 128K link.
        let wy_trial_base = spawn_mock_http(|_, _| {
            (
                200,
                "application/json",
                "",
                json!({ "code": 200, "data": [{ "url": "https://m7.music.126.net/trial.mp3", "br": 128000, "freeTrialInfo": { "start": 0, "end": 30 } }] }).to_string(),
            )
        })
        .await;
        let trial_endpoints = FallbackEndpoints {
            netease_public: &wy_trial_base,
            ..endpoints
        };
        let outer = resolve_public_fallback_with_endpoints(&http, &mirror, true, "wy", "777", None, &trial_endpoints)
            .await
            .unwrap();
        assert_eq!(outer.source_tag, "netease_outer");
        assert_eq!(outer.quality, "128k");

        // Kuwo mobi.s fallback returns FLAC hit.
        let kw = resolve_public_fallback_with_endpoints(&http, &mirror, true, "kw", "324244", None, &endpoints)
            .await
            .unwrap();
        assert_eq!(kw.source_tag, "kuwo_mobi");
        assert_eq!(kw.quality, "flac");
    }
}
