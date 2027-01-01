use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;
use uuid::Uuid;

use crate::library::{make_track_id, TrackRecord};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NavidromeConfig {
    pub enabled: bool,
    pub url: String,
    pub username: String,
    pub password: String,
}

pub fn build_subsonic_url(
    cfg: &NavidromeConfig,
    endpoint: &str,
    extra: &[(&str, &str)],
) -> Result<String, String> {
    let base = cfg.url.trim().trim_end_matches('/');
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err("Navidrome 地址必须以 http:// 或 https:// 开头".to_string());
    }
    let full = format!("{base}/rest/{endpoint}.view");
    let mut url = Url::parse(&full).map_err(|e| format!("无效的 Navidrome 地址: {e}"))?;
    let salt = &Uuid::new_v4().simple().to_string()[..8];
    let token = format!("{:x}", md5::compute(format!("{}{}", cfg.password, salt).as_bytes()));
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("u", &cfg.username);
        q.append_pair("t", &token);
        q.append_pair("s", salt);
        q.append_pair("v", "1.16.1");
        q.append_pair("c", "YoYoMusic");
        q.append_pair("f", "json");
        for (k, v) in extra {
            q.append_pair(k, v);
        }
    }
    Ok(url.to_string())
}

pub async fn ping(client: &reqwest::Client, cfg: &NavidromeConfig) -> Result<(), String> {
    let url = build_subsonic_url(cfg, "ping", &[])?;
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("连接 Navidrome 失败: {e}"))?;
    let status = resp.status();
    let json: Value = resp
        .json()
        .await
        .map_err(|e| format!("Navidrome 返回格式错误 (HTTP {status}): {e}"))?;
    check_subsonic_ok(&json)
}

fn check_subsonic_ok(json: &Value) -> Result<(), String> {
    let sr = json
        .get("subsonic-response")
        .ok_or_else(|| "响应缺少 subsonic-response".to_string())?;
    if sr.get("status").and_then(|v| v.as_str()) == Some("ok") {
        return Ok(());
    }
    let msg = sr
        .get("error")
        .and_then(|e| e.get("message"))
        .and_then(|m| m.as_str())
        .unwrap_or("Navidrome 返回错误");
    Err(msg.to_string())
}

fn song_value_to_track(s: &Value) -> Option<TrackRecord> {
    let remote_id = s.get("id")?.as_str()?.to_string();
    let title = s
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Untitled")
        .to_string();
    let artist = s
        .get("artist")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let album = s
        .get("album")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let duration = s.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let cover_art_id = s
        .get("coverArt")
        .and_then(|v| v.as_str())
        .map(|v| v.to_string());
    Some(TrackRecord {
        id: make_track_id("navidrome", &remote_id),
        source: "navidrome".to_string(),
        title,
        artist,
        album,
        duration,
        file_path: None,
        folder_root: None,
        remote_id: Some(remote_id),
        cover_art_id,
        cover_url: None,
        meta: None,
        audio: None,
        has_lyrics: false,
    })
}

pub async fn fetch_songs(
    client: &reqwest::Client,
    cfg: &NavidromeConfig,
    query: &str,
    count: usize,
) -> Result<Vec<TrackRecord>, String> {
    let count_str = count.clamp(1, 500).to_string();
    let url = build_subsonic_url(
        cfg,
        "search3",
        &[
            ("query", query.trim()),
            ("songCount", &count_str),
            ("artistCount", "0"),
            ("albumCount", "0"),
        ],
    )?;
    let json: Value = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("查询 Navidrome 失败: {e}"))?
        .json()
        .await
        .map_err(|e| format!("解析 Navidrome 响应失败: {e}"))?;
    check_subsonic_ok(&json)?;

    let mut tracks: Vec<TrackRecord> = json
        .pointer("/subsonic-response/searchResult3/song")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(song_value_to_track).collect())
        .unwrap_or_default();

    // Fallback to random songs when blank search returns empty (older Subsonic servers)
    if tracks.is_empty() && query.trim().is_empty() {
        let rnd_url = build_subsonic_url(cfg, "getRandomSongs", &[("size", &count_str)])?;
        if let Ok(resp) = client.get(rnd_url).send().await {
            if let Ok(rjson) = resp.json::<Value>().await {
                if check_subsonic_ok(&rjson).is_ok() {
                    tracks = rjson
                        .pointer("/subsonic-response/randomSongs/song")
                        .and_then(|v| v.as_array())
                        .map(|arr| arr.iter().filter_map(song_value_to_track).collect())
                        .unwrap_or_default();
                }
            }
        }
    }
    Ok(tracks)
}

pub fn stream_url(cfg: &NavidromeConfig, remote_id: &str) -> Result<String, String> {
    build_subsonic_url(cfg, "stream", &[("id", remote_id)])
}

pub fn cover_art_url(cfg: &NavidromeConfig, cover_art_id: &str) -> Result<String, String> {
    build_subsonic_url(cfg, "getCoverArt", &[("id", cover_art_id), ("size", "600")])
}

pub async fn fetch_lyrics(
    client: &reqwest::Client,
    cfg: &NavidromeConfig,
    remote_id: &str,
) -> Option<String> {
    let url = build_subsonic_url(cfg, "getLyricsBySongId", &[("id", remote_id)]).ok()?;
    let json: Value = client.get(url).send().await.ok()?.json().await.ok()?;
    if check_subsonic_ok(&json).is_err() {
        return None;
    }
    let structured = json
        .pointer("/subsonic-response/lyricsList/structuredLyrics")
        .and_then(|v| v.as_array())?;
    let first = structured.first()?;
    let lines = first.get("line").and_then(|v| v.as_array())?;
    let mut out = String::new();
    for line in lines {
        let value = line.get("value").and_then(|v| v.as_str()).unwrap_or("");
        if let Some(start_ms) = line.get("start").and_then(|v| v.as_u64()) {
            let total_sec = start_ms / 1000;
            let mins = total_sec / 60;
            let secs = total_sec % 60;
            let centi = (start_ms % 1000) / 10;
            out.push_str(&format!("[{mins:02}:{secs:02}.{centi:02}]{value}\n"));
        } else {
            out.push_str(value);
            out.push('\n');
        }
    }
    if out.trim().is_empty() {
        None
    } else {
        Some(out)
    }
}
