use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};
use url::Url;

fn theme_json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "properties": {
            "light": theme_mode_schema("LIGHT", "dark"),
            "dark": theme_mode_schema("DARK", "light")
        },
        "required": ["light", "dark"]
    })
}

fn theme_mode_schema(bg_mode: &str, text_mode: &str) -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "properties": {
            "name": {"type": "string", "description": "Chinese theme name, <= 10 chars"},
            "description": {"type": "string", "description": "Chinese 1-sentence poetic mood description, 15-30 chars"},
            "backgroundColor": {"type": "string", "description": format!("Hex code for {bg_mode} background")},
            "primaryColor": {"type": "string", "description": format!("Hex code for main text ({text_mode})")},
            "accentColor": {"type": "string", "description": "Hex code for highlighted text/effects"},
            "secondaryColor": {"type": "string", "description": "Hex code for secondary elements"},
            "wordColors": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                        "word": {"type": "string"},
                        "color": {"type": "string"}
                    },
                    "required": ["word", "color"]
                }
            },
            "lyricsIcons": {"type": "array", "items": {"type": "string"}}
        },
        "required": [
            "name", "description", "backgroundColor", "primaryColor",
            "accentColor", "secondaryColor", "wordColors", "lyricsIcons"
        ]
    })
}

fn build_system_prompt() -> String {
    let schema = serde_json::to_string_pretty(&theme_json_schema()).unwrap_or_default();
    format!(
        "Analyze the mood of the provided song source text and generate TWO visual theme \
configurations for a music player - one for LIGHT mode and one for DARK mode.\n\n\
DUAL THEME REQUIREMENTS:\n\
1. Generate TWO complete themes: one optimized for LIGHT/DAYLIGHT mode, one for DARK/MIDNIGHT mode.\n\
2. Both themes must capture the same emotional essence with appropriate palettes for their modes.\n\
3. Theme names must be in Chinese and <= 10 characters, reflecting mood and mode (e.g. \"忧郁破晓\" / \"忧郁子夜\").\n\
4. Theme descriptions must be one brief poetic Chinese sentence (15-30 chars), first-person listener mood.\n\
5. LIGHT theme: rich light background (avoid pure #ffffff), dark coordinated primaryColor (avoid pure #000000), clear accentColor & secondaryColor.\n\
6. DARK theme: rich dark background (avoid pure #000000), soft bright primaryColor (avoid pure #ffffff), expressive accentColor & secondaryColor.\n\
7. wordColors: 10-20 exact emotional standalone words from the source snippet with harmonious hex colors. Same for both modes.\n\
8. lyricsIcons: 3-5 valid Lucide React icon names in PascalCase related to imagery in the song. Same for both modes.\n\n\
Response MUST be a valid JSON object only (no markdown fences).\n\n\
JSON Schema:\n{schema}"
    )
}

fn build_user_prompt(snippet: &str, is_pure_music: bool, song_title: &str) -> String {
    let title_line = if song_title.is_empty() {
        String::new()
    } else {
        format!("Song title: {song_title}\n")
    };
    let pure = if is_pure_music { "yes" } else { "no" };
    format!("Pure instrumental: {pure}\n{title_line}Source snippet:\n{snippet}")
}

fn is_local_host(hostname: &str) -> bool {
    let h = hostname.trim().to_ascii_lowercase();
    let h = h.trim_end_matches('.');
    matches!(h, "localhost" | "127.0.0.1" | "::1" | "[::1]")
}

fn validate_base_url(raw: &str) -> Result<(String, String), String> {
    let url = raw.trim().trim_end_matches('/');
    if url.is_empty() {
        return Err("请填写接口地址 (API URL)".to_string());
    }
    let parsed = Url::parse(url).map_err(|_| "接口地址必须以 http:// 或 https:// 开头".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("接口地址必须以 http:// 或 https:// 开头".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "接口地址缺少主机名".to_string())?
        .to_string();
    Ok((url.to_string(), host))
}

pub fn validate_request_config(payload: &Value) -> Result<(String, String, String, String), String> {
    let protocol = payload
        .get("protocol")
        .and_then(|v| v.as_str())
        .unwrap_or("openai")
        .trim()
        .to_ascii_lowercase();
    if !matches!(protocol.as_str(), "openai" | "gemini" | "anthropic") {
        return Err(format!("不支持的协议: {protocol}"));
    }
    let (api_url, host) =
        validate_base_url(payload.get("apiUrl").and_then(|v| v.as_str()).unwrap_or(""))?;
    let model = payload
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if model.is_empty() {
        return Err("请填写模型名称".to_string());
    }
    let api_key = payload
        .get("apiKey")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if api_key.is_empty() && !is_local_host(&host) {
        return Err("请填写 API Key".to_string());
    }
    Ok((protocol, api_url, api_key, model))
}

pub fn extract_json_object(text: &str) -> Result<Value, String> {
    let mut cleaned = text.trim();
    if cleaned.is_empty() {
        return Err("模型返回内容为空".to_string());
    }
    // Strip optional ```json ... ``` markdown fence
    if let Some(fence_start) = cleaned.find("```") {
        let after_open = &cleaned[fence_start + 3..];
        if let Some(nl) = after_open.find('\n') {
            let inner = &after_open[nl + 1..];
            if let Some(fence_end) = inner.find("```") {
                cleaned = inner[..fence_end].trim();
            }
        }
    }
    let start = cleaned
        .find('{')
        .ok_or_else(|| "模型返回内容不包含有效 JSON 对象".to_string())?;
    let end = cleaned
        .rfind('}')
        .ok_or_else(|| "模型返回内容不包含有效 JSON 对象".to_string())?;
    if end <= start {
        return Err("模型返回内容不包含有效 JSON 对象".to_string());
    }
    let val: Value =
        serde_json::from_str(&cleaned[start..=end]).map_err(|e| format!("JSON 解析失败: {e}"))?;
    if !val.is_object() {
        return Err("模型返回的 JSON 根节点不是对象".to_string());
    }
    Ok(val)
}

fn redact_key(msg: &str, api_key: &str) -> String {
    if !api_key.is_empty() && msg.contains(api_key) {
        msg.replace(api_key, "***")
    } else {
        msg.to_string()
    }
}

fn extract_error_detail(status: u16, raw: &str, api_key: &str) -> String {
    if let Ok(v) = serde_json::from_str::<Value>(raw) {
        if let Some(msg) = v
            .pointer("/error/message")
            .or_else(|| v.pointer("/error/status"))
            .or_else(|| v.get("error"))
            .and_then(|m| m.as_str())
        {
            let s: String = redact_key(msg, api_key).chars().take(240).collect();
            return format!("HTTP {status}: {s}");
        }
    }
    let s: String = redact_key(raw, api_key).chars().take(240).collect();
    format!("HTTP {status}: {s}")
}

fn build_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| e.to_string())
}

async fn call_provider(
    protocol: &str,
    api_url: &str,
    api_key: &str,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    expect_json: bool,
    timeout_secs: u64,
) -> Result<String, String> {
    let client = build_client(timeout_secs)?;
    match protocol {
        "openai" => {
            let endpoint = if api_url.ends_with("/chat/completions") {
                api_url.to_string()
            } else {
                format!("{api_url}/chat/completions")
            };
            let mut body = json!({
                "model": model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt}
                ],
                "temperature": 0.7
            });
            if expect_json {
                body["response_format"] = json!({"type": "json_object"});
            }
            let send = |payload: &Value| {
                let mut req = client
                    .post(&endpoint)
                    .header("Content-Type", "application/json")
                    .header("Accept", "application/json");
                if !api_key.is_empty() {
                    req = req.header("Authorization", format!("Bearer {api_key}"));
                }
                req.json(payload).send()
            };
            let mut resp = send(&body)
                .await
                .map_err(|e| format!("无法连接 AI 接口: {}", redact_key(&e.to_string(), api_key)))?;
            let mut status = resp.status().as_u16();
            let mut text = resp.text().await.unwrap_or_default();
            if status == 400 && expect_json && text.to_ascii_lowercase().contains("response_format") {
                if let Some(obj) = body.as_object_mut() {
                    obj.remove("response_format");
                }
                resp = send(&body)
                    .await
                    .map_err(|e| format!("无法连接 AI 接口: {}", redact_key(&e.to_string(), api_key)))?;
                status = resp.status().as_u16();
                text = resp.text().await.unwrap_or_default();
            }
            if status >= 400 {
                return Err(extract_error_detail(status, &text, api_key));
            }
            let v: Value =
                serde_json::from_str(&text).map_err(|_| "AI 接口返回的不是合法 JSON 响应".to_string())?;
            let content = v
                .pointer("/choices/0/message/content")
                .ok_or_else(|| "模型未返回 choices 内容".to_string())?;
            if let Some(s) = content.as_str() {
                Ok(s.to_string())
            } else if let Some(arr) = content.as_array() {
                Ok(arr
                    .iter()
                    .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                    .collect::<Vec<_>>()
                    .join(""))
            } else {
                Ok(String::new())
            }
        }
        "gemini" => {
            let model_id = model.strip_prefix("models/").unwrap_or(model);
            let endpoint = format!("{api_url}/models/{model_id}:generateContent");
            let mut body = json!({
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"role": "user", "parts": [{"text": user_prompt}]}]
            });
            if expect_json {
                body["generationConfig"] = json!({"responseMimeType": "application/json"});
            }
            let resp = client
                .post(&endpoint)
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .header("x-goog-api-key", api_key)
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("无法连接 AI 接口: {}", redact_key(&e.to_string(), api_key)))?;
            let status = resp.status().as_u16();
            let text = resp.text().await.unwrap_or_default();
            if status >= 400 {
                return Err(extract_error_detail(status, &text, api_key));
            }
            let v: Value =
                serde_json::from_str(&text).map_err(|_| "AI 接口返回的不是合法 JSON 响应".to_string())?;
            let parts = v
                .pointer("/candidates/0/content/parts")
                .and_then(|p| p.as_array())
                .ok_or_else(|| "Gemini 未返回 candidates 内容".to_string())?;
            Ok(parts
                .iter()
                .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                .collect::<Vec<_>>()
                .join(""))
        }
        "anthropic" => {
            let endpoint = if api_url.ends_with("/messages") {
                api_url.to_string()
            } else {
                format!("{api_url}/messages")
            };
            let body = json!({
                "model": model,
                "max_tokens": if expect_json { 4096 } else { 128 },
                "system": system_prompt,
                "messages": [{"role": "user", "content": user_prompt}]
            });
            let resp = client
                .post(&endpoint)
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("无法连接 AI 接口: {}", redact_key(&e.to_string(), api_key)))?;
            let status = resp.status().as_u16();
            let text = resp.text().await.unwrap_or_default();
            if status >= 400 {
                return Err(extract_error_detail(status, &text, api_key));
            }
            let v: Value =
                serde_json::from_str(&text).map_err(|_| "AI 接口返回的不是合法 JSON 响应".to_string())?;
            let blocks = v
                .get("content")
                .and_then(|b| b.as_array())
                .cloned()
                .unwrap_or_default();
            Ok(blocks
                .iter()
                .filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("text"))
                .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
                .collect::<Vec<_>>()
                .join(""))
        }
        _ => Err(format!("不支持的协议类型: {protocol}")),
    }
}

pub async fn generate_ai_theme(payload: &Value) -> Result<Value, String> {
    let (protocol, api_url, api_key, model) = validate_request_config(payload)?;
    let raw_lyrics = payload
        .get("lyricsText")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let lyrics_text: String = raw_lyrics.chars().take(2000).collect();
    let song_title: String = payload
        .get("songTitle")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(200)
        .collect();
    let is_pure_music = payload
        .get("isPureMusic")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || lyrics_text.trim().is_empty();
    let snippet = if !lyrics_text.trim().is_empty() {
        lyrics_text.trim()
    } else if !song_title.is_empty() {
        &song_title
    } else {
        "无标题音乐"
    };

    let raw = call_provider(
        &protocol,
        &api_url,
        &api_key,
        &model,
        &build_system_prompt(),
        &build_user_prompt(snippet, is_pure_music, &song_title),
        true,
        45,
    )
    .await?;
    let parsed = extract_json_object(&raw)?;
    if !parsed.get("light").map(|v| v.is_object()).unwrap_or(false)
        || !parsed.get("dark").map(|v| v.is_object()).unwrap_or(false)
    {
        return Err("模型返回缺少 light 或 dark 主题对象".to_string());
    }
    Ok(json!({ "ok": true, "theme": parsed, "provider": model }))
}

pub async fn test_ai_connection(payload: &Value) -> Result<Value, String> {
    let (protocol, api_url, api_key, model) = validate_request_config(payload)?;
    let t0 = Instant::now();
    let reply = call_provider(
        &protocol,
        &api_url,
        &api_key,
        &model,
        "Reply briefly.",
        "Reply with OK.",
        false,
        20,
    )
    .await?;
    let latency_ms = t0.elapsed().as_millis() as u64;
    let short: String = reply.trim().chars().take(80).collect();
    Ok(json!({ "ok": true, "latencyMs": latency_ms, "reply": short }))
}

pub async fn list_ai_models(payload: &Value) -> Result<Value, String> {
    let protocol = payload
        .get("protocol")
        .and_then(|v| v.as_str())
        .unwrap_or("openai")
        .trim()
        .to_ascii_lowercase();
    if !matches!(protocol.as_str(), "openai" | "gemini" | "anthropic") {
        return Err(format!("不支持的协议: {protocol}"));
    }
    let (api_url, host) =
        validate_base_url(payload.get("apiUrl").and_then(|v| v.as_str()).unwrap_or(""))?;
    let api_key = payload
        .get("apiKey")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if api_key.is_empty() && !is_local_host(&host) {
        return Err("请填写 API Key".to_string());
    }
    let client = build_client(15)?;
    let req = match protocol.as_str() {
        "openai" => {
            let base = api_url.trim_end_matches("/chat/completions").trim_end_matches('/');
            let ep = format!("{base}/models");
            let mut r = client.get(&ep).header("Accept", "application/json");
            if !api_key.is_empty() {
                r = r.header("Authorization", format!("Bearer {api_key}"));
            }
            r
        }
        "gemini" => {
            let ep = format!("{api_url}/models?pageSize=200");
            client
                .get(&ep)
                .header("Accept", "application/json")
                .header("x-goog-api-key", &api_key)
        }
        _ => {
            let ep = format!("{api_url}/models?limit=100");
            client
                .get(&ep)
                .header("Accept", "application/json")
                .header("x-api-key", &api_key)
                .header("anthropic-version", "2023-06-01")
        }
    };
    let resp = req
        .send()
        .await
        .map_err(|e| format!("无法连接 AI 接口: {}", redact_key(&e.to_string(), &api_key)))?;
    let status = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    if status >= 400 {
        return Err(extract_error_detail(status, &text, &api_key));
    }
    let v: Value =
        serde_json::from_str(&text).map_err(|_| "AI 接口返回的不是合法 JSON 响应".to_string())?;
    let mut set = BTreeSet::new();
    match protocol.as_str() {
        "openai" => {
            let rows = v
                .get("data")
                .and_then(|d| d.as_array())
                .or_else(|| v.get("models").and_then(|m| m.as_array()));
            if let Some(arr) = rows {
                for row in arr {
                    if let Some(s) = row.as_str() {
                        if !s.trim().is_empty() {
                            set.insert(s.trim().to_string());
                        }
                    } else if let Some(s) = row
                        .get("id")
                        .or_else(|| row.get("name"))
                        .and_then(|x| x.as_str())
                    {
                        if !s.trim().is_empty() {
                            set.insert(s.trim().to_string());
                        }
                    }
                }
            }
        }
        "gemini" => {
            if let Some(arr) = v.get("models").and_then(|m| m.as_array()) {
                for row in arr {
                    if let Some(methods) =
                        row.get("supportedGenerationMethods").and_then(|m| m.as_array())
                    {
                        if !methods.iter().any(|m| m.as_str() == Some("generateContent")) {
                            continue;
                        }
                    }
                    if let Some(name) = row.get("name").and_then(|n| n.as_str()) {
                        let id = name.strip_prefix("models/").unwrap_or(name).trim();
                        if !id.is_empty() {
                            set.insert(id.to_string());
                        }
                    }
                }
            }
        }
        _ => {
            if let Some(arr) = v.get("data").and_then(|m| m.as_array()) {
                for row in arr {
                    if let Some(id) = row.get("id").and_then(|n| n.as_str()) {
                        if !id.trim().is_empty() {
                            set.insert(id.trim().to_string());
                        }
                    }
                }
            }
        }
    }
    let models: Vec<String> = set.into_iter().take(300).collect();
    Ok(json!({ "ok": true, "models": models }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_json_from_markdown_fence() {
        let raw = "Sure!\n```json\n{\"light\":{\"name\":\"晨\"},\"dark\":{\"name\":\"夜\"}}\n```\n";
        let v = extract_json_object(raw).unwrap();
        assert_eq!(v.pointer("/light/name").and_then(|x| x.as_str()), Some("晨"));
        assert_eq!(v.pointer("/dark/name").and_then(|x| x.as_str()), Some("夜"));
    }

    #[test]
    fn allows_empty_key_only_for_local_hosts() {
        let local = json!({
            "protocol": "openai",
            "apiUrl": "http://127.0.0.1:11434/v1",
            "apiKey": "",
            "model": "qwen2.5"
        });
        assert!(validate_request_config(&local).is_ok());

        let remote = json!({
            "protocol": "openai",
            "apiUrl": "https://api.openai.com/v1",
            "apiKey": "",
            "model": "gpt-4o-mini"
        });
        assert!(validate_request_config(&remote).is_err());
    }

    #[test]
    fn truncates_multibyte_error_without_panicking() {
        let long_zh = "错误".repeat(150);
        let msg = extract_error_detail(500, &long_zh, "");
        assert!(msg.starts_with("HTTP 500: "));
        assert!(msg.chars().count() <= 250);
    }
}
