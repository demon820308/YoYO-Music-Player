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
    let mut score = if qt == ct {
        60
    } else if ct.contains(&qt) || qt.contains(&ct) {
        35
    } else {
        return 0;
    };

    let qa = normalize_match_text(query_artist);
    let ca = normalize_match_text(cand_artist);
    if !qa.is_empty() && !ca.is_empty() {
        if qa == ca {
            score += 30;
        } else if ca.contains(&qa) || qa.contains(&ca) {
            score += 20;
        }
    }

    if query_dur_sec > 0.0 && cand_dur_sec > 0.0 {
        let diff = (query_dur_sec - cand_dur_sec).abs();
        if diff <= 2.0 {
            score += 20;
        } else if diff <= 5.0 {
            score += 10;
        } else if diff > 15.0 {
            score -= 25;
        }
    }

    score
}

pub async fn auto_match_lyrics(
    http: &reqwest::Client,
    title: &str,
    artist: &str,
    duration_sec: f64,
) -> Option<String> {
    let title = title.trim();
    if title.is_empty() {
        return None;
    }
    let query = if artist.trim().is_empty() {
        title.to_string()
    } else {
        format!("{title} {}", artist.trim())
    };
    let encoded_q: String = url::form_urlencoded::byte_serialize(query.as_bytes()).collect();
    let search_url = format!(
        "https://music.163.com/api/cloudsearch/pc?s={encoded_q}&type=1&limit=8"
    );
    let resp = http
        .get(&search_url)
        .header("Referer", "https://music.163.com/")
        .header("User-Agent", BROWSER_UA)
        .timeout(Duration::from_secs(6))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: serde_json::Value = resp.json().await.ok()?;
    let songs = body.pointer("/result/songs")?.as_array()?;

    let mut best: Option<(i32, i64)> = None;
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
        let score = score_candidate(title, artist, duration_sec, cand_title, &cand_artist, cand_dur_sec);
        if score >= 60 && best.map_or(true, |(s, _)| score > s) {
            best = Some((score, song_id));
        }
    }

    let (_, song_id) = best?;
    let lyric_url = format!(
        "https://music.163.com/api/song/lyric/v1?id={song_id}&lv=1&tv=-1&rv=-1"
    );
    let lresp = http
        .get(&lyric_url)
        .header("Referer", "https://music.163.com/")
        .header("User-Agent", BROWSER_UA)
        .timeout(Duration::from_secs(6))
        .send()
        .await
        .ok()?;
    if !lresp.status().is_success() {
        return None;
    }
    let lbody: serde_json::Value = lresp.json().await.ok()?;
    let lrc = lbody.pointer("/lrc/lyric")?.as_str()?.trim();
    if lrc.is_empty() {
        None
    } else {
        Some(lrc.to_string())
    }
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
    }
}
