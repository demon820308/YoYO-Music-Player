use axum::body::Bytes;
use axum::extract::Query;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use std::collections::HashMap;
use std::time::Duration;
use url::Url;

const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_REQ_BYTES: usize = 65_536;
const MAX_RESP_BYTES: usize = 2 * 1024 * 1024;

struct ProxyRule {
    origin: &'static str,
    path: &'static str,
    allow_get: bool,
    allow_post: bool,
    headers: &'static [(&'static str, &'static str)],
    passthrough: &'static [&'static str],
}

const RULES: &[ProxyRule] = &[
    ProxyRule {
        origin: "https://u.y.qq.com",
        path: "/cgi-bin/musicu.fcg",
        allow_get: false,
        allow_post: true,
        headers: &[
            ("Referer", "https://y.qq.com/"),
            ("User-Agent", BROWSER_UA),
            ("Content-Type", "application/json"),
        ],
        passthrough: &[],
    },
    ProxyRule {
        origin: "http://complexsearch.kugou.com",
        path: "/v2/search/song",
        allow_get: true,
        allow_post: false,
        headers: &[
            ("User-Agent", "Android14-1070-11070-201-0-SearchSong-wifi"),
            ("x-router", "complexsearch.kugou.com"),
        ],
        passthrough: &["kg-rec", "kg-rc", "kg-clienttimems", "mid"],
    },
    ProxyRule {
        origin: "http://mobilecdn.kugou.com",
        path: "/api/v3/search/song",
        allow_get: true,
        allow_post: false,
        headers: &[("User-Agent", BROWSER_UA)],
        passthrough: &[],
    },
    ProxyRule {
        origin: "https://krcs.kugou.com",
        path: "/search",
        allow_get: true,
        allow_post: false,
        headers: &[("User-Agent", BROWSER_UA)],
        passthrough: &[],
    },
    ProxyRule {
        origin: "https://lyrics.kugou.com",
        path: "/download",
        allow_get: true,
        allow_post: false,
        headers: &[("User-Agent", BROWSER_UA)],
        passthrough: &[],
    },
    ProxyRule {
        origin: "https://expendablekmr.kugou.com",
        path: "/v1/audio_climax/audio",
        allow_get: true,
        allow_post: false,
        headers: &[("User-Agent", BROWSER_UA)],
        passthrough: &[],
    },
    ProxyRule {
        origin: "https://music.163.com",
        path: "/api/cloudsearch/pc",
        allow_get: true,
        allow_post: false,
        headers: &[
            ("Referer", "https://music.163.com/"),
            ("User-Agent", BROWSER_UA),
        ],
        passthrough: &[],
    },
    ProxyRule {
        origin: "https://music.163.com",
        path: "/api/song/lyric/v1",
        allow_get: true,
        allow_post: false,
        headers: &[
            ("Referer", "https://music.163.com/"),
            ("User-Agent", BROWSER_UA),
        ],
        passthrough: &[],
    },
    ProxyRule {
        origin: "https://music.163.com",
        path: "/api/song/detail/",
        allow_get: true,
        allow_post: false,
        headers: &[
            ("Referer", "https://music.163.com/"),
            ("User-Agent", BROWSER_UA),
        ],
        passthrough: &[],
    },
    ProxyRule {
        origin: "https://music.163.com",
        path: "/api/song/chorus",
        allow_get: true,
        allow_post: false,
        headers: &[
            ("Referer", "https://music.163.com/"),
            ("User-Agent", BROWSER_UA),
        ],
        passthrough: &[],
    },
    ProxyRule {
        origin: "https://api.amll.dev",
        path: "/v1/lyrics/search",
        allow_get: true,
        allow_post: false,
        headers: &[("User-Agent", BROWSER_UA)],
        passthrough: &[],
    },
    ProxyRule {
        origin: "https://api.amll.dev",
        path: "/v1/lyrics/get",
        allow_get: true,
        allow_post: false,
        headers: &[("User-Agent", BROWSER_UA)],
        passthrough: &[],
    },
];

fn find_rule(target_url: &str, method: &Method) -> Option<&'static ProxyRule> {
    let parsed = Url::parse(target_url).ok()?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    let origin = match parsed.port() {
        Some(p) => format!("{}://{host}:{p}", parsed.scheme()),
        None => format!("{}://{host}", parsed.scheme()),
    };
    let path = parsed.path();
    RULES.iter().find(|r| {
        r.origin == origin
            && r.path == path
            && ((method == Method::GET && r.allow_get) || (method == Method::POST && r.allow_post))
    })
}

fn refused_response(status: StatusCode, msg: &'static str) -> Response {
    (
        status,
        [
            ("X-Folia-Relay", "refused"),
            ("Content-Type", "text/plain; charset=utf-8"),
        ],
        msg,
    )
        .into_response()
}

pub async fn handle_lyric_proxy(
    method: Method,
    Query(params): Query<HashMap<String, String>>,
    req_headers: HeaderMap,
    body: Bytes,
) -> Response {
    let target_url = params.get("url").map(|s| s.trim()).unwrap_or("");
    if target_url.is_empty() {
        return refused_response(StatusCode::FORBIDDEN, "Refused by local lyric proxy");
    }
    let Some(rule) = find_rule(target_url, &method) else {
        return refused_response(StatusCode::FORBIDDEN, "Refused by local lyric proxy");
    };
    if method == Method::POST && body.len() > MAX_REQ_BYTES {
        return refused_response(StatusCode::PAYLOAD_TOO_LARGE, "Request too large");
    }

    let client = match reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .build()
    {
        Ok(c) => c,
        Err(err) => {
            return (
                StatusCode::BAD_GATEWAY,
                [
                    ("X-Folia-Relay", "failed"),
                    ("Content-Type", "text/plain; charset=utf-8"),
                ],
                err.to_string(),
            )
                .into_response();
        }
    };

    let mut builder = client.request(
        if method == Method::POST {
            reqwest::Method::POST
        } else {
            reqwest::Method::GET
        },
        target_url,
    );
    for (k, v) in rule.headers {
        builder = builder.header(*k, *v);
    }
    for key in rule.passthrough {
        if let Some(val) = req_headers.get(*key) {
            if let Ok(s) = val.to_str() {
                builder = builder.header(*key, s);
            }
        }
    }
    if method == Method::POST {
        builder = builder.body(body);
    }

    match builder.send().await {
        Ok(resp) => {
            let status =
                StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
            let ctype = resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("text/plain; charset=utf-8")
                .to_string();
            let mut data = resp.bytes().await.unwrap_or_default();
            if data.len() > MAX_RESP_BYTES {
                data = data.slice(0..MAX_RESP_BYTES);
            }
            let mut out = (status, data).into_response();
            if let Ok(hv) = HeaderValue::from_str(&ctype) {
                out.headers_mut().insert("Content-Type", hv);
            }
            out.headers_mut()
                .insert("Cache-Control", HeaderValue::from_static("no-store"));
            out
        }
        Err(err) => {
            let msg: String = err.to_string().chars().take(200).collect();
            (
                StatusCode::BAD_GATEWAY,
                [
                    ("X-Folia-Relay", "failed"),
                    ("Content-Type", "text/plain; charset=utf-8"),
                ],
                msg,
            )
                .into_response()
        }
    }
}

pub fn strip_leading_track_num(s: &str) -> &str {
    let trimmed = s.trim_start();
    let bytes = trimmed.as_bytes();
    let mut digits = 0;
    while digits < bytes.len() && digits < 3 && bytes[digits].is_ascii_digit() {
        digits += 1;
    }
    if digits == 0 {
        return s;
    }
    let rest = &trimmed[digits..];
    let after = if let Some(r) = rest.strip_prefix(" - ") {
        r
    } else if let Some(r) = rest
        .strip_prefix('.')
        .or_else(|| rest.strip_prefix('、'))
        .or_else(|| rest.strip_prefix(')'))
        .or_else(|| rest.strip_prefix('）'))
        .or_else(|| rest.strip_prefix('_'))
    {
        r
    } else {
        return s;
    };
    let after = after.trim_start();
    if after.is_empty() {
        s
    } else {
        after
    }
}

fn strip_title_noise(s: &str) -> String {
    let s = strip_leading_track_num(s);
    let mut out = String::with_capacity(s.len());
    let mut stack: Vec<char> = Vec::new();
    for ch in s.chars() {
        match ch {
            '(' => stack.push(')'),
            '（' => stack.push('）'),
            '[' => stack.push(']'),
            '【' => stack.push('】'),
            ')' | '）' | ']' | '】' if stack.last() == Some(&ch) => {
                stack.pop();
            }
            _ if stack.is_empty() => out.push(ch),
            _ => {}
        }
    }
    let lower = out.to_lowercase();
    let mut cut_at = out.len();
    for marker in ["feat.", "ft."] {
        let mut search_from = 0;
        while let Some(pos) = lower[search_from..].find(marker) {
            let abs = search_from + pos;
            let prefix = out[..abs].trim();
            if !prefix.is_empty() {
                let prev = out[..abs].chars().last();
                if prev.map_or(true, |c| c.is_whitespace()) {
                    cut_at = cut_at.min(abs);
                    break;
                }
            }
            search_from = abs + marker.len();
        }
    }
    let cleaned = out[..cut_at].trim();
    if cleaned.is_empty() {
        s.trim().to_string()
    } else {
        cleaned.to_string()
    }
}

fn has_version_tag(s: &str) -> bool {
    let lower = s.to_lowercase();
    [
        "live",
        "remix",
        "dj",
        "伴奏",
        "纯音乐",
        "instrumental",
        "acappella",
        "cover",
        "翻唱",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
}

fn split_artist_tokens(s: &str) -> Vec<String> {
    s.split(|c: char| matches!(c, '/' | '、' | '&' | ',' | '，' | ';' | '；' | '+') || c.is_whitespace())
        .map(normalize_match_text)
        .filter(|t| !t.is_empty())
        .collect()
}

pub fn has_usable_lyrics(lrc: &str) -> bool {
    for raw_line in lrc.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let mut body = String::with_capacity(line.len());
        let mut in_bracket = false;
        for ch in line.chars() {
            if ch == '[' {
                in_bracket = true;
            } else if ch == ']' && in_bracket {
                in_bracket = false;
            } else if !in_bracket {
                body.push(ch);
            }
        }
        if !body.trim().is_empty() {
            return true;
        }
    }
    false
}

fn normalize_match_text(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

pub fn score_candidate(
    query_title: &str,
    query_artist: &str,
    query_dur_sec: f64,
    cand_title: &str,
    cand_artist: &str,
    cand_dur_sec: f64,
) -> i32 {
    let qt = normalize_match_text(query_title);
    let ct = normalize_match_text(cand_title);
    if qt.is_empty() || ct.is_empty() {
        return 0;
    }
    let qt_clean = normalize_match_text(&strip_title_noise(query_title));
    let ct_clean = normalize_match_text(&strip_title_noise(cand_title));

    let title_score = if qt == ct {
        60
    } else if !qt_clean.is_empty() && qt_clean == ct_clean {
        if has_version_tag(query_title) != has_version_tag(cand_title) {
            35
        } else {
            55
        }
    } else if (qt.chars().count() >= 2 && ct.chars().count() >= 2 && (ct.contains(&qt) || qt.contains(&ct)))
        || (qt_clean.chars().count() >= 2
            && ct_clean.chars().count() >= 2
            && (ct_clean.contains(&qt_clean) || qt_clean.contains(&ct_clean)))
    {
        35
    } else {
        return 0;
    };
    let mut score = title_score;

    let qa = normalize_match_text(query_artist);
    let ca = normalize_match_text(cand_artist);
    if !qa.is_empty() && !ca.is_empty() {
        if qa == ca {
            score += 30;
        } else if ca.contains(&qa) || qa.contains(&ca) {
            score += 20;
        } else {
            let qt_tokens = split_artist_tokens(query_artist);
            let ca_tokens = split_artist_tokens(cand_artist);
            let overlap = qt_tokens.iter().any(|qt_tok| {
                ca_tokens.iter().any(|ca_tok| {
                    qt_tok == ca_tok
                        || (qt_tok.chars().count() >= 2
                            && ca_tok.chars().count() >= 2
                            && (qt_tok.contains(ca_tok) || ca_tok.contains(qt_tok)))
                })
            });
            if overlap {
                score += 25;
            }
        }
    } else if qa.is_empty() && !ca.is_empty() && qt.contains(&ca) {
        score += 20;
        if title_score == 35 && !ct_clean.is_empty() && qt.contains(&ct_clean) {
            score += 10;
        }
    }

    if query_dur_sec > 0.0 && cand_dur_sec > 0.0 {
        let diff = (query_dur_sec - cand_dur_sec).abs();
        if diff <= 2.0 {
            score += 20;
        } else if diff <= 5.0 {
            score += 10;
        } else if diff <= 10.0 {
            score += 5;
        } else if diff > 15.0 {
            score -= 25;
        }
    }

    score
}

fn build_search_queries(title: &str, artist: &str) -> Vec<String> {
    let title = title.trim();
    let artist = artist.trim();
    if title.is_empty() {
        return Vec::new();
    }
    let make_q = |t: &str| {
        if artist.is_empty() {
            t.to_string()
        } else {
            format!("{t} {artist}")
        }
    };
    let mut queries = vec![make_q(title)];
    let clean_title = strip_title_noise(title);
    if !clean_title.is_empty() && clean_title != title {
        let clean_q = make_q(&clean_title);
        if !queries.contains(&clean_q) {
            queries.push(clean_q);
        }
    }
    queries
}

async fn auto_match_lyrics_netease(
    http: &reqwest::Client,
    title: &str,
    artist: &str,
    duration_sec: f64,
    queries: &[String],
) -> Option<String> {
    let mut candidates: Vec<(i32, i64)> = Vec::new();
    for query in queries {
        let encoded_q: String = url::form_urlencoded::byte_serialize(query.as_bytes()).collect();
        let search_url = format!(
            "https://music.163.com/api/cloudsearch/pc?s={encoded_q}&type=1&limit=8"
        );
        let Ok(resp) = http
            .get(&search_url)
            .header("Referer", "https://music.163.com/")
            .header("User-Agent", BROWSER_UA)
            .timeout(Duration::from_secs(6))
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(body) = resp.json::<serde_json::Value>().await else {
            continue;
        };
        let Some(songs) = body.pointer("/result/songs").and_then(|v| v.as_array()) else {
            continue;
        };
        for song in songs {
            let Some(song_id) = song.get("id").and_then(|v| v.as_i64()) else {
                continue;
            };
            let cand_title = song.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let cand_artist = song
                .get("ar")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_default();
            let cand_dur_sec = song.get("dt").and_then(|v| v.as_f64()).unwrap_or(0.0) / 1000.0;
            let score =
                score_candidate(title, artist, duration_sec, cand_title, &cand_artist, cand_dur_sec);
            if score >= 60 {
                if let Some(existing) = candidates.iter_mut().find(|(_, id)| *id == song_id) {
                    if score > existing.0 {
                        existing.0 = score;
                    }
                } else {
                    candidates.push((score, song_id));
                }
            }
        }
        if !candidates.is_empty() {
            break;
        }
    }

    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, song_id) in candidates.into_iter().take(3) {
        let lyric_url = format!(
            "https://music.163.com/api/song/lyric/v1?id={song_id}&lv=1&tv=-1&rv=-1"
        );
        let Ok(lresp) = http
            .get(&lyric_url)
            .header("Referer", "https://music.163.com/")
            .header("User-Agent", BROWSER_UA)
            .timeout(Duration::from_secs(6))
            .send()
            .await
        else {
            continue;
        };
        if !lresp.status().is_success() {
            continue;
        }
        let Ok(lbody) = lresp.json::<serde_json::Value>().await else {
            continue;
        };
        if let Some(lrc) = lbody.pointer("/lrc/lyric").and_then(|v| v.as_str()) {
            let trimmed = lrc.trim();
            if has_usable_lyrics(trimmed) {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

async fn auto_match_lyrics_kugou_public(
    http: &reqwest::Client,
    title: &str,
    artist: &str,
    duration_sec: f64,
    queries: &[String],
) -> Option<String> {
    use base64::Engine as _;

    let mut candidates: Vec<(i32, String, String, u64)> = Vec::new();
    for query in queries {
        let encoded_q: String = url::form_urlencoded::byte_serialize(query.as_bytes()).collect();
        let search_url = format!(
            "http://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword={encoded_q}&page=1&pagesize=8&showtype=1"
        );
        let Ok(resp) = http
            .get(&search_url)
            .header("User-Agent", BROWSER_UA)
            .timeout(Duration::from_secs(6))
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(body) = resp.json::<serde_json::Value>().await else {
            continue;
        };
        let Some(info) = body.pointer("/data/info").and_then(|v| v.as_array()) else {
            continue;
        };
        for item in info {
            let hash = item.get("hash").and_then(|v| v.as_str()).unwrap_or("").trim();
            if hash.is_empty() {
                continue;
            }
            let cand_title = item.get("songname").and_then(|v| v.as_str()).unwrap_or("");
            let cand_artist = item.get("singername").and_then(|v| v.as_str()).unwrap_or("");
            let cand_dur_sec = item.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let score =
                score_candidate(title, artist, duration_sec, cand_title, cand_artist, cand_dur_sec);
            if score >= 60 {
                let dur_ms = (cand_dur_sec * 1000.0).round().max(0.0) as u64;
                if let Some(existing) = candidates.iter_mut().find(|(_, h, _, _)| h == hash) {
                    if score > existing.0 {
                        existing.0 = score;
                    }
                } else {
                    candidates.push((score, hash.to_string(), cand_title.to_string(), dur_ms));
                }
            }
        }
        if !candidates.is_empty() {
            break;
        }
    }

    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, hash, cand_title, dur_ms) in candidates.into_iter().take(3) {
        let encoded_title: String =
            url::form_urlencoded::byte_serialize(cand_title.as_bytes()).collect();
        let encoded_hash: String =
            url::form_urlencoded::byte_serialize(hash.as_bytes()).collect();
        let krc_search_url = format!(
            "https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword={encoded_title}&duration={dur_ms}&hash={encoded_hash}"
        );
        let Ok(sresp) = http
            .get(&krc_search_url)
            .header("User-Agent", BROWSER_UA)
            .timeout(Duration::from_secs(6))
            .send()
            .await
        else {
            continue;
        };
        if !sresp.status().is_success() {
            continue;
        }
        let Ok(sbody) = sresp.json::<serde_json::Value>().await else {
            continue;
        };
        let Some(first) = sbody
            .get("candidates")
            .and_then(|v| v.as_array())
            .and_then(|a| a.first())
        else {
            continue;
        };
        let Some(id) = first.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(accesskey) = first
            .get("accesskey")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let download_url = format!(
            "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=lrc&charset=utf8",
            url::form_urlencoded::byte_serialize(id.as_bytes()).collect::<String>(),
            url::form_urlencoded::byte_serialize(accesskey.as_bytes()).collect::<String>()
        );
        let Ok(dresp) = http
            .get(&download_url)
            .header("User-Agent", BROWSER_UA)
            .timeout(Duration::from_secs(6))
            .send()
            .await
        else {
            continue;
        };
        if !dresp.status().is_success() {
            continue;
        }
        let Ok(dbody) = dresp.json::<serde_json::Value>().await else {
            continue;
        };
        let Some(encoded) = dbody.get("content").and_then(|v| v.as_str()) else {
            continue;
        };
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(encoded.trim()) else {
            continue;
        };
        let Ok(decoded) = String::from_utf8(bytes) else {
            continue;
        };
        let trimmed = decoded.trim();
        if has_usable_lyrics(trimmed) {
            return Some(trimmed.to_string());
        }
    }
    None
}

pub async fn auto_match_lyrics(
    http: &reqwest::Client,
    title: &str,
    artist: &str,
    duration_sec: f64,
) -> Option<String> {
    let queries = build_search_queries(title, artist);
    if queries.is_empty() {
        return None;
    }
    if let Some(lrc) =
        auto_match_lyrics_netease(http, title.trim(), artist.trim(), duration_sec, &queries).await
    {
        return Some(lrc);
    }
    auto_match_lyrics_kugou_public(http, title.trim(), artist.trim(), duration_sec, &queries).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlists_expected_lyric_providers() {
        assert!(find_rule("https://u.y.qq.com/cgi-bin/musicu.fcg", &Method::POST).is_some());
        assert!(find_rule("https://u.y.qq.com/cgi-bin/musicu.fcg", &Method::GET).is_none());
        assert!(
            find_rule("https://music.163.com/api/song/lyric/v1?id=123", &Method::GET).is_some()
        );
        assert!(find_rule("https://api.amll.dev/v1/lyrics/search?q=a", &Method::GET).is_some());
        assert!(find_rule("https://krcs.kugou.com/search?keyword=a", &Method::GET).is_some());
    }

    #[test]
    fn rejects_disallowed_hosts_and_paths() {
        assert!(find_rule("https://evil.example.com/api/song/lyric/v1", &Method::GET).is_none());
        assert!(find_rule("http://127.0.0.1:8080/secret", &Method::GET).is_none());
        assert!(find_rule("https://music.163.com/other/path", &Method::GET).is_none());
    }

    #[test]
    fn scores_lyric_candidates() {
        assert!(score_candidate("晴天", "周杰伦", 269.0, "晴天", "周杰伦", 269.5) >= 100);
        assert!(score_candidate("晴天", "周杰伦", 269.0, "七里香", "周杰伦", 299.0) == 0);
        assert!(score_candidate("晴天", "周杰伦", 269.0, "晴天 (Live)", "周杰伦", 310.0) < 60);
        assert!(score_candidate("01. 晴天 [FLAC]", "", 269.0, "晴天", "周杰伦", 269.0) >= 60);
        assert!(score_candidate("晴天 (高音质)", "", 269.0, "晴天", "周杰伦", 269.0) >= 60);
        assert!(
            score_candidate("千里之外", "周杰伦/费玉清", 256.0, "千里之外", "费玉清 周杰伦", 256.0)
                >= 100
        );
        assert!(score_candidate("周杰伦-晴天", "", 269.0, "晴天", "周杰伦", 269.0) >= 60);
    }

    #[test]
    fn checks_usable_lyrics_content() {
        assert!(!has_usable_lyrics(""));
        assert!(!has_usable_lyrics("   \n\t  "));
        assert!(!has_usable_lyrics("[ti:晴天]\n[ar:周杰伦]\n[00:01.00]   "));
        assert!(has_usable_lyrics("[ti:晴天]\n[00:01.00]故事的小黄花"));
        assert!(has_usable_lyrics("故事的小黄花\n从出生那年就飘着"));
    }
}
