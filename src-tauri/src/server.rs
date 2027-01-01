use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Semaphore;
use tokio_util::io::ReaderStream;

pub(crate) const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ONLINE_AUDIO_CACHE_TTL: Duration = Duration::from_secs(300);
const COVER_MISS_CACHE_TTL: Duration = Duration::from_secs(86400);

pub(crate) fn referer_for_url(url: &str) -> Option<&'static str> {
    if url.contains("126.net") || url.contains("163.com") {
        Some("https://music.163.com/")
    } else if url.contains("qq.com") || url.contains("gtimg.cn") || url.contains("qpic.cn") {
        Some("https://y.qq.com/")
    } else if url.contains("kugou.com") {
        Some("https://www.kugou.com/")
    } else if url.contains("kuwo.cn") {
        Some("https://www.kuwo.cn/")
    } else if url.contains("migu.cn") || url.contains("migu.com") {
        Some("https://music.migu.cn/")
    } else if url.contains("jamendo.com") {
        Some("https://www.jamendo.com/")
    } else {
        None
    }
}

use crate::downloads::{
    audio_ext_from_response, execute_download_pipeline, resolve_download_dir, DownloadManager,
    DownloadOptions, DownloadOutcome, DownloadProgress, DownloadReq, EnqueueDownloadReq,
    MAX_BATCH_ITEMS,
};
#[cfg(test)]
use crate::downloads::{
    calc_progress_percent, is_likely_preview_duration, sanitize_filename, storage_subdir_name,
};
use crate::library::{
    app_data_dir, load_store, read_local_cover, read_local_lyrics, read_remote_cover,
    read_remote_lyrics, save_local_lyrics, save_remote_cover, save_remote_lyrics, save_store,
    scan_folder, scan_single_file, LibraryStore, TrackRecord,
};
use crate::align::AlignManager;
use crate::navidrome::{self, NavidromeConfig};
use crate::public_sources::{self, PublicMirrorState};
use crate::sidecar::{path_eq, start_sidecar, strip_verbatim_prefix, SidecarHandle};
use crate::updater::UpdateManager;
use crate::{ai_theme, lyric_proxy};

#[derive(Clone, Debug)]
pub struct CachedAudioInfo {
    pub url: String,
    pub is_preview: bool,
    pub quality: String,
    pub platform: String,
    pub fallback: bool,
    pub backup_script: String,
    pub cached_at: Instant,
}

#[derive(Clone)]
pub struct ServerState {
    pub frontend_dir: PathBuf,
    pub immersive_dir: PathBuf,
    pub sidecar_dir: PathBuf,
    pub store: Arc<Mutex<LibraryStore>>,
    pub online_tracks: Arc<Mutex<HashMap<String, TrackRecord>>>,
    pub online_audio_cache: Arc<Mutex<HashMap<String, CachedAudioInfo>>>,
    pub resolving_status: Arc<Mutex<HashMap<String, (String, Instant)>>>,
    pub last_audio_error: Arc<Mutex<HashMap<String, (String, Instant)>>>,
    pub cover_miss_cache: Arc<Mutex<HashMap<String, Instant>>>,
    pub cover_search_sem: Arc<Semaphore>,
    pub sidecar: Arc<Mutex<Option<SidecarHandle>>>,
    pub sidecar_restart_lock: Arc<tokio::sync::Mutex<()>>,
    pub listen_port: Arc<AtomicU16>,
    pub align_manager: AlignManager,
    pub update_manager: UpdateManager,
    pub download_manager: Arc<DownloadManager>,
    pub public_mirror: Arc<PublicMirrorState>,
    pub http: reqwest::Client,
    pub http_local: reqwest::Client,
    pub http_insecure: reqwest::Client,
}

pub async fn start_server(
    frontend_dir: PathBuf,
    immersive_dir: PathBuf,
    sidecar_dir: PathBuf,
    store: Arc<Mutex<LibraryStore>>,
    align_manager: AlignManager,
    sidecar: Arc<Mutex<Option<SidecarHandle>>>,
) -> Result<u16, String> {
    let listen_port = Arc::new(AtomicU16::new(0));
    let state = ServerState {
        frontend_dir,
        immersive_dir,
        sidecar_dir,
        store,
        online_tracks: Arc::new(Mutex::new(HashMap::new())),
        online_audio_cache: Arc::new(Mutex::new(HashMap::new())),
        resolving_status: Arc::new(Mutex::new(HashMap::new())),
        last_audio_error: Arc::new(Mutex::new(HashMap::new())),
        cover_miss_cache: Arc::new(Mutex::new(HashMap::new())),
        cover_search_sem: Arc::new(Semaphore::new(3)),
        sidecar,
        sidecar_restart_lock: Arc::new(tokio::sync::Mutex::new(())),
        listen_port: listen_port.clone(),
        align_manager,
        update_manager: UpdateManager::new(),
        download_manager: Arc::new(DownloadManager::default()),
        public_mirror: Arc::new(PublicMirrorState::default()),
        http: reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(12))
            .read_timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?,
        http_local: reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(5))
            .build()
            .map_err(|e| format!("初始化本地服务客户端失败: {e}"))?,
        http_insecure: reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .connect_timeout(Duration::from_secs(12))
            .read_timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| format!("初始化音频代理客户端失败: {e}"))?,
    };

    let app = Router::new()
        .route("/", get(serve_index))
        .route("/index.html", get(serve_index))
        .route("/island.html", get(serve_island))
        .route("/app.js", get(serve_app_js))
        .route("/matrix-oracle.js", get(serve_matrix_oracle_js))
        .route("/letterpress.js", get(serve_letterpress_js))
        .route("/app.css", get(serve_app_css))
        .route("/immersive", get(serve_immersive_root))
        .route("/immersive/", get(serve_immersive_root))
        .route("/immersive/*path", get(serve_immersive_asset))
        .route(
            "/api/lyric-proxy",
            get(lyric_proxy::handle_lyric_proxy).post(lyric_proxy::handle_lyric_proxy),
        )
        .route("/api/immersive/ai-theme", post(handle_ai_theme))
        .route("/api/immersive/ai-theme/test", post(handle_ai_theme_test))
        .route(
            "/api/immersive/ai-theme/models",
            post(handle_ai_theme_models),
        )
        .route("/api/library/state", get(get_library_state))
        .route("/api/library/folders/add", post(add_folder))
        .route("/api/library/folders/remove", post(remove_folder))
        .route("/api/library/files/add", post(add_files))
        .route("/api/library/rescan", post(rescan_library))
        .route("/api/library/storage-dir", post(set_storage_dir))
        .route("/api/library/navidrome/config", post(set_navidrome_config))
        .route("/api/library/navidrome/search", post(search_navidrome))
        .route("/api/library/tracks/:id/like", post(toggle_like))
        .route("/api/library/tracks/:id/audio", get(stream_track_audio))
        .route("/api/library/tracks/:id/audio-info", get(get_track_audio_info))
        .route("/api/library/tracks/:id/audio-error", get(get_track_audio_error))
        .route("/api/library/tracks/:id/prefetch", post(prefetch_track_audio))
        .route("/api/library/tracks/:id/download", post(download_track_audio))
        .route("/api/downloads", get(get_downloads).post(enqueue_downloads))
        .route("/api/downloads/events", get(downloads_events))
        .route("/api/downloads/:id", delete(cancel_download))
        .route("/api/downloads/:id/retry", post(retry_download))
        .route("/api/library/tracks/:id/cover", get(get_track_cover))
        .route(
            "/api/library/tracks/:id/lyrics",
            get(get_track_lyrics).post(save_track_lyrics),
        )
        .route(
            "/api/library/tracks/:id/lyrics/align",
            post(align_track_lyrics),
        )
        .route("/api/lyrics/align/status", get(align_lyrics_status))
        .route("/api/lyrics/align/cancel", post(align_lyrics_cancel))
        .route("/api/update/info", get(update_info))
        .route("/api/update/check", get(update_check))
        .route("/api/update/download", post(update_download))
        .route("/api/update/status", get(update_status))
        .route("/api/update/cancel", post(update_cancel))
        .route("/api/update/install", post(update_install))
        .route("/api/online/health", get(online_health))
        .route(
            "/api/online/public/settings",
            get(get_public_settings)
                .post(set_public_settings)
                .put(set_public_settings),
        )
        .route("/api/online/playlist/import", post(import_online_playlist))
        .route("/api/online/search/stream", get(online_search_stream))
        .route("/api/online/:provider/status", get(online_status))
        .route("/api/online/:provider/qr/start", post(online_qr_start))
        .route("/api/online/:provider/qr/check", get(online_qr_check))
        .route("/api/online/:provider/logout", post(online_logout))
        .route("/api/online/:provider/search", get(online_search))
        .route("/api/online/:provider/playlists", get(online_playlists))
        .route(
            "/api/online/:provider/playlist/tracks",
            get(online_playlist_tracks),
        )
        .route(
            "/api/online/lxmusic/scripts/import",
            post(lx_import_script),
        )
        .route(
            "/api/online/lxmusic/scripts/import-url",
            post(lx_import_url),
        )
        .route(
            "/api/online/lxmusic/sources/discover",
            get(lx_discover_sources),
        )
        .route(
            "/api/online/lxmusic/scripts/check",
            post(lx_check_script),
        )
        .route(
            "/api/online/lxmusic/scripts/select",
            post(lx_select_script),
        )
        .route(
            "/api/online/lxmusic/scripts/remove",
            post(lx_remove_script),
        )
        .layer(middleware::from_fn_with_state(
            listen_port.clone(),
            local_origin_guard,
        ))
        .with_state(state);

    // Fixed port keeps WebView2 origin stable so localStorage/IndexedDB persist across launches.
    const DEFAULT_PORT: u16 = 37821;
    let listener = match TcpListener::bind(("127.0.0.1", DEFAULT_PORT)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("绑定本地端口失败: {e}"))?,
    };
    let port = listener
        .local_addr()
        .map_err(|e| format!("读取本地端口失败: {e}"))?
        .port();
    listen_port.store(port, Ordering::Relaxed);

    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    Ok(port)
}

fn is_allowed_local_host(host: &str) -> bool {
    let h = host.trim();
    if h.eq_ignore_ascii_case("127.0.0.1") || h.eq_ignore_ascii_case("localhost") {
        return true;
    }
    if let Some((name, port)) = h.rsplit_once(':') {
        return (name.eq_ignore_ascii_case("127.0.0.1") || name.eq_ignore_ascii_case("localhost"))
            && port.chars().all(|c| c.is_ascii_digit());
    }
    false
}

fn is_allowed_origin(origin: &str, listen_port: u16) -> bool {
    let o = origin.trim();
    if o.is_empty() || o == "null" {
        return false;
    }
    if o.eq_ignore_ascii_case("tauri://localhost")
        || o.eq_ignore_ascii_case("http://tauri.localhost")
        || o.eq_ignore_ascii_case("https://tauri.localhost")
    {
        return true;
    }
    let Ok(u) = url::Url::parse(o) else {
        return false;
    };
    if u.scheme() != "http" {
        return false;
    }
    let host_ok = matches!(u.host_str(), Some("127.0.0.1") | Some("localhost"));
    host_ok && (listen_port == 0 || u.port() == Some(listen_port))
}

async fn local_origin_guard(
    State(listen_port): State<Arc<AtomicU16>>,
    req: Request,
    next: Next,
) -> Response {
    if let Some(host) = req.headers().get(header::HOST).and_then(|v| v.to_str().ok()) {
        if !is_allowed_local_host(host) {
            return (StatusCode::FORBIDDEN, "Forbidden host").into_response();
        }
    }
    if let Some(origin) = req.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        let port = listen_port.load(Ordering::Relaxed);
        if !is_allowed_origin(origin, port) {
            return (StatusCode::FORBIDDEN, "Forbidden origin").into_response();
        }
    }
    next.run(req).await
}

pub fn init_store() -> Arc<Mutex<LibraryStore>> {
    Arc::new(Mutex::new(load_store()))
}

fn static_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("wasm") => "application/wasm",
        Some("fpx") => "application/octet-stream",
        Some("woff2") => "font/woff2",
        Some("webp") => "image/webp",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        _ => "application/octet-stream",
    }
}

fn serve_file_bytes(path: &Path, cache: &'static str) -> Response {
    match fs::read(path) {
        Ok(bytes) => {
            let mut resp = (StatusCode::OK, bytes).into_response();
            let mime = static_mime(path);
            resp.headers_mut()
                .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
            resp.headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
            resp
        }
        Err(_) => (StatusCode::NOT_FOUND, "Not Found").into_response(),
    }
}

async fn serve_index(State(state): State<ServerState>) -> Response {
    serve_file_bytes(&state.frontend_dir.join("index.html"), "no-cache")
}

async fn serve_island(State(state): State<ServerState>) -> Response {
    serve_file_bytes(&state.frontend_dir.join("island.html"), "no-cache")
}

async fn serve_app_js(State(state): State<ServerState>) -> Response {
    serve_file_bytes(&state.frontend_dir.join("app.js"), "no-cache")
}

async fn serve_matrix_oracle_js(State(state): State<ServerState>) -> Response {
    serve_file_bytes(&state.frontend_dir.join("matrix-oracle.js"), "no-cache")
}

async fn serve_letterpress_js(State(state): State<ServerState>) -> Response {
    serve_file_bytes(&state.frontend_dir.join("letterpress.js"), "no-cache")
}

async fn serve_app_css(State(state): State<ServerState>) -> Response {
    serve_file_bytes(&state.frontend_dir.join("app.css"), "no-cache")
}

async fn serve_immersive_root(State(state): State<ServerState>) -> Response {
    serve_file_bytes(&state.immersive_dir.join("index.html"), "no-cache")
}

async fn serve_immersive_asset(
    State(state): State<ServerState>,
    AxumPath(rel): AxumPath<String>,
) -> Response {
    let rel_clean = rel.trim_start_matches('/');
    let rel_path = if rel_clean.is_empty() {
        "index.html"
    } else {
        rel_clean
    };
    let root = match fs::canonicalize(&state.immersive_dir) {
        Ok(p) => p,
        Err(_) => return (StatusCode::NOT_FOUND, "Immersive dir missing").into_response(),
    };
    let mut target = root.join(rel_path);
    if target.is_dir() {
        target = target.join("index.html");
    }
    let resolved = match fs::canonicalize(&target) {
        Ok(p) => p,
        Err(_) => return (StatusCode::NOT_FOUND, "Asset not found").into_response(),
    };
    if !resolved.starts_with(&root) || !resolved.is_file() {
        return (StatusCode::FORBIDDEN, "Forbidden").into_response();
    }
    let cache = if rel_path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else if rel_path.starts_with("covers/") {
        "public, max-age=86400"
    } else {
        "no-cache"
    };
    serve_file_bytes(&resolved, cache)
}

async fn handle_ai_theme(Json(body): Json<Value>) -> Response {
    match ai_theme::generate_ai_theme(&body).await {
        Ok(v) => (StatusCode::OK, Json(v)).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn handle_ai_theme_test(Json(body): Json<Value>) -> Response {
    match ai_theme::test_ai_connection(&body).await {
        Ok(v) => (StatusCode::OK, Json(v)).into_response(),
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": e })),
        )
            .into_response(),
    }
}

async fn handle_ai_theme_models(Json(body): Json<Value>) -> Response {
    match ai_theme::list_ai_models(&body).await {
        Ok(v) => (StatusCode::OK, Json(v)).into_response(),
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "models": [], "error": e })),
        )
            .into_response(),
    }
}

async fn get_library_state(State(state): State<ServerState>) -> Response {
    let view = state.store.lock().unwrap().to_view();
    (StatusCode::OK, Json(view)).into_response()
}

#[derive(Deserialize)]
struct PathReq {
    path: String,
}

async fn add_folder(State(state): State<ServerState>, Json(req): Json<PathReq>) -> Response {
    let raw = req.path.trim();
    if raw.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "目录不能为空" })),
        )
            .into_response();
    }
    let dir = PathBuf::from(raw);
    if !dir.is_dir() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "目录不存在" })),
        )
            .into_response();
    }
    let clean = strip_verbatim_prefix(fs::canonicalize(&dir).unwrap_or(dir.clone()))
        .to_string_lossy()
        .to_string();
    let scanned = tokio::task::spawn_blocking({
        let p = PathBuf::from(&clean);
        move || scan_folder(&p)
    })
    .await
    .unwrap_or_default();

    let view = {
        let mut store = state.store.lock().unwrap();
        if !store.folders.iter().any(|f| path_eq(f, &clean)) {
            store.folders.push(clean);
        }
        store.upsert_tracks(scanned);
        let _ = save_store(&store);
        store.to_view()
    };
    (StatusCode::OK, Json(view)).into_response()
}

async fn remove_folder(State(state): State<ServerState>, Json(req): Json<PathReq>) -> Response {
    let target = req.path.trim().to_string();
    let (snapshot, prev_local_ids) = {
        let mut store = state.store.lock().unwrap();
        store.folders.retain(|f| !path_eq(f, &target));
        let ids: std::collections::HashSet<String> = store
            .tracks
            .iter()
            .filter(|t| t.source == "local")
            .map(|t| t.id.clone())
            .collect();
        (store.clone(), ids)
    };
    let rescanned = tokio::task::spawn_blocking(move || {
        let mut s = snapshot;
        s.rescan_local();
        s
    })
    .await
    .unwrap_or_default();
    let fresh_local: Vec<TrackRecord> = rescanned
        .tracks
        .into_iter()
        .filter(|t| t.source == "local")
        .collect();
    let view = {
        let mut store = state.store.lock().unwrap();
        store.replace_snapshot_source("local", &prev_local_ids, fresh_local);
        let _ = save_store(&store);
        store.to_view()
    };
    (StatusCode::OK, Json(view)).into_response()
}

#[derive(Deserialize)]
struct PathsReq {
    paths: Vec<String>,
}

async fn add_files(State(state): State<ServerState>, Json(req): Json<PathsReq>) -> Response {
    let paths = req.paths;
    let scanned = tokio::task::spawn_blocking(move || {
        let mut tracks = Vec::new();
        let mut accepted_files = Vec::new();
        for p in paths {
            let path = PathBuf::from(p.trim());
            if path.is_file() {
                if let Some(t) = scan_single_file(&path, None) {
                    if let Some(fp) = &t.file_path {
                        accepted_files.push(fp.clone());
                    }
                    tracks.push(t);
                }
            }
        }
        (tracks, accepted_files)
    })
    .await
    .unwrap_or_default();

    let view = {
        let mut store = state.store.lock().unwrap();
        for f in scanned.1 {
            if !store.standalone_files.iter().any(|x| path_eq(x, &f)) {
                store.standalone_files.push(f);
            }
        }
        store.upsert_tracks(scanned.0);
        let _ = save_store(&store);
        store.to_view()
    };
    (StatusCode::OK, Json(view)).into_response()
}

async fn rescan_library(State(state): State<ServerState>) -> Response {
    let (store_snapshot, prev_local_ids, prev_nav_ids) = {
        let store = state.store.lock().unwrap();
        let local_ids: std::collections::HashSet<String> = store
            .tracks
            .iter()
            .filter(|t| t.source == "local")
            .map(|t| t.id.clone())
            .collect();
        let nav_ids: std::collections::HashSet<String> = store
            .tracks
            .iter()
            .filter(|t| t.source == "navidrome")
            .map(|t| t.id.clone())
            .collect();
        (store.clone(), local_ids, nav_ids)
    };
    let nav_cfg = store_snapshot.navidrome.clone().filter(|c| c.enabled);
    let updated = tokio::task::spawn_blocking(move || {
        let mut s = store_snapshot;
        s.rescan_local();
        s
    })
    .await
    .unwrap_or_default();
    let fresh_local: Vec<TrackRecord> = updated
        .tracks
        .into_iter()
        .filter(|t| t.source == "local")
        .collect();

    let fresh_nav = match nav_cfg {
        Some(cfg) => navidrome::fetch_songs(&state.http, &cfg, "", 200).await.ok(),
        None => None,
    };

    let view = {
        let mut store = state.store.lock().unwrap();
        store.replace_snapshot_source("local", &prev_local_ids, fresh_local);
        if let Some(songs) = fresh_nav {
            store.replace_snapshot_source("navidrome", &prev_nav_ids, songs);
        }
        let _ = save_store(&store);
        store.to_view()
    };
    (StatusCode::OK, Json(view)).into_response()
}

#[derive(Deserialize)]
struct NavidromeReq {
    enabled: bool,
    #[serde(default)]
    url: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    password: String,
}

async fn set_navidrome_config(
    State(state): State<ServerState>,
    Json(req): Json<NavidromeReq>,
) -> Response {
    if !req.enabled {
        let view = {
            let mut store = state.store.lock().unwrap();
            store.navidrome = None;
            store.tracks.retain(|t| t.source != "navidrome");
            let _ = save_store(&store);
            store.to_view()
        };
        return (StatusCode::OK, Json(view)).into_response();
    }

    let existing_pw = state
        .store
        .lock()
        .unwrap()
        .navidrome
        .as_ref()
        .map(|n| n.password.clone())
        .unwrap_or_default();
    let password = if req.password.is_empty() {
        existing_pw
    } else {
        req.password
    };
    let cfg = NavidromeConfig {
        enabled: true,
        url: req.url.trim().trim_end_matches('/').to_string(),
        username: req.username.trim().to_string(),
        password,
    };

    if let Err(err) = navidrome::ping(&state.http, &cfg).await {
        return (StatusCode::BAD_GATEWAY, Json(json!({ "error": err }))).into_response();
    }
    let songs = navidrome::fetch_songs(&state.http, &cfg, "", 200)
        .await
        .unwrap_or_default();

    let view = {
        let mut store = state.store.lock().unwrap();
        store.navidrome = Some(cfg);
        store.replace_navidrome_tracks(songs);
        let _ = save_store(&store);
        store.to_view()
    };
    (StatusCode::OK, Json(view)).into_response()
}

#[derive(Deserialize)]
struct SearchReq {
    #[serde(default)]
    query: String,
}

async fn search_navidrome(
    State(state): State<ServerState>,
    Json(req): Json<SearchReq>,
) -> Response {
    let cfg = state
        .store
        .lock()
        .unwrap()
        .navidrome
        .clone()
        .filter(|c| c.enabled);
    let Some(cfg) = cfg else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "尚未连接 Navidrome" })),
        )
            .into_response();
    };
    match navidrome::fetch_songs(&state.http, &cfg, &req.query, 200).await {
        Ok(songs) => {
            let view = {
                let mut store = state.store.lock().unwrap();
                store.upsert_tracks(songs);
                let _ = save_store(&store);
                store.to_view()
            };
            (StatusCode::OK, Json(view)).into_response()
        }
        Err(err) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": err }))).into_response(),
    }
}

#[derive(Deserialize)]
struct StorageDirReq {
    #[serde(default)]
    path: Option<String>,
}

async fn set_storage_dir(
    State(state): State<ServerState>,
    Json(req): Json<StorageDirReq>,
) -> Response {
    let next_dir = match req.path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => {
            let p = PathBuf::from(raw);
            if !p.is_absolute() {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "存储目录必须是绝对路径" })),
                )
                    .into_response();
            }
            if let Err(e) = fs::create_dir_all(&p) {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": format!("无法创建目录: {e}") })),
                )
                    .into_response();
            }
            let clean = strip_verbatim_prefix(fs::canonicalize(&p).unwrap_or(p))
                .to_string_lossy()
                .to_string();
            Some(clean)
        }
        None => None,
    };

    let view = {
        let mut store = state.store.lock().unwrap();
        store.storage_dir = next_dir;
        if let Err(e) = save_store(&store) {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e })),
            )
                .into_response();
        }
        store.to_view()
    };
    (StatusCode::OK, Json(view)).into_response()
}

async fn toggle_like(State(state): State<ServerState>, AxumPath(id): AxumPath<String>) -> Response {
    let online_cand = state.online_tracks.lock().unwrap().get(&id).cloned();
    let liked = {
        let mut store = state.store.lock().unwrap();
        let now_liked = if store.liked_ids.contains(&id) {
            store.liked_ids.remove(&id);
            store.tracks.retain(|t| !(t.id == id && is_online_source(&t.source)));
            false
        } else {
            store.liked_ids.insert(id.clone());
            if !store.tracks.iter().any(|t| t.id == id) {
                if let Some(t) = online_cand {
                    store.tracks.push(t);
                }
            }
            true
        };
        let _ = save_store(&store);
        now_liked
    };
    (StatusCode::OK, Json(json!({ "id": id, "liked": liked }))).into_response()
}

fn parse_byte_range(range_header: &str, total: u64) -> Option<(u64, u64)> {
    let s = range_header.strip_prefix("bytes=")?;
    let (start_s, end_s) = s.split_once('-')?;
    if start_s.is_empty() && end_s.is_empty() {
        return None;
    }
    if start_s.is_empty() {
        let suffix = end_s.parse::<u64>().ok()?;
        let start = total.saturating_sub(suffix);
        return Some((start, total.saturating_sub(1)));
    }
    let start = start_s.parse::<u64>().ok()?;
    let end = if end_s.is_empty() {
        total.saturating_sub(1)
    } else {
        end_s.parse::<u64>().ok()?.min(total.saturating_sub(1))
    };
    if start > end || start >= total {
        return None;
    }
    Some((start, end))
}

fn lookup_track(state: &ServerState, id: &str) -> (Option<TrackRecord>, Option<NavidromeConfig>) {
    let (mut t, nav_cfg) = {
        let store = state.store.lock().unwrap();
        let found = store.tracks.iter().find(|x| x.id == id).cloned();
        (found, store.navidrome.clone())
    };
    if t.is_none() {
        t = state.online_tracks.lock().unwrap().get(id).cloned();
    }
    (t, nav_cfg)
}

pub(crate) fn is_online_source(source: &str) -> bool {
    matches!(source, "kugou" | "qq" | "bodian" | "netease" | "lxmusic")
        || public_sources::is_public_source(source)
}

fn register_online_tracks(state: &ServerState, data: &Value) {
    if let Some(arr) = data.get("tracks").and_then(|v| v.as_array()) {
        let mut map = state.online_tracks.lock().unwrap();
        for item in arr {
            if let Ok(track) = serde_json::from_value::<TrackRecord>(item.clone()) {
                map.insert(track.id.clone(), track);
            }
        }
    }
}

async fn ensure_sidecar_port(state: &ServerState, force_restart: bool) -> Result<u16, String> {
    if !force_restart {
        if let Ok(guard) = state.sidecar.lock() {
            if let Some(handle) = guard.as_ref() {
                if handle.is_alive() && handle.port > 0 {
                    return Ok(handle.port);
                }
            }
        }
    }

    let _restart_guard = state.sidecar_restart_lock.lock().await;
    if !force_restart {
        if let Ok(guard) = state.sidecar.lock() {
            if let Some(handle) = guard.as_ref() {
                if handle.is_alive() && handle.port > 0 {
                    return Ok(handle.port);
                }
            }
        }
    }

    let script = state.sidecar_dir.join("music-bridge.cjs");
    let new_handle = start_sidecar(script, app_data_dir()).ok_or_else(|| {
        "在线音乐服务未启动（未找到 Node.js 运行时，请重新安装应用或安装 Node.js）".to_string()
    })?;
    let port = new_handle.port;
    {
        let mut guard = state.sidecar.lock().unwrap();
        if let Some(old) = guard.take() {
            old.stop();
        }
        *guard = Some(new_handle);
    }

    let health_url = format!("http://127.0.0.1:{port}/health");
    for _ in 0..30 {
        if state
            .http_local
            .get(&health_url)
            .timeout(Duration::from_millis(400))
            .send()
            .await
            .is_ok()
        {
            return Ok(port);
        }
        let alive = state
            .sidecar
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|h| h.is_alive()))
            .unwrap_or(false);
        if !alive {
            return Err("在线音乐服务启动后异常退出（详情见 sidecar.log）".to_string());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Ok(port)
}

async fn send_sidecar_once(
    state: &ServerState,
    port: u16,
    method: &Method,
    path_and_query: &str,
    body: Option<&Value>,
) -> Result<reqwest::Response, reqwest::Error> {
    let url = format!("http://127.0.0.1:{port}{path_and_query}");
    let mut req = if *method == Method::POST {
        state.http_local.post(&url)
    } else {
        state.http_local.get(&url)
    };
    if let Some(b) = body {
        req = req.json(b);
    }
    req.send().await
}

pub(crate) async fn sidecar_request(
    state: &ServerState,
    method: Method,
    path_and_query: &str,
    body: Option<Value>,
) -> Result<(StatusCode, Value), String> {
    let port = ensure_sidecar_port(state, false).await?;
    let resp = match send_sidecar_once(state, port, &method, path_and_query, body.as_ref()).await {
        Ok(r) => r,
        Err(first_err) => {
            let alive = state
                .sidecar
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|h| h.is_alive()))
                .unwrap_or(false);
            if !alive {
                let restarted_port = ensure_sidecar_port(state, true).await?;
                send_sidecar_once(state, restarted_port, &method, path_and_query, body.as_ref())
                    .await
                    .map_err(|e| format!("无法连接在线音乐服务: {e}"))?
            } else {
                return Err(format!("无法连接在线音乐服务: {first_err}"));
            }
        }
    };
    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let json = resp.json::<Value>().await.unwrap_or_else(|_| json!({}));
    Ok((status, json))
}

fn valid_provider(provider: &str) -> bool {
    matches!(provider, "kugou" | "qq" | "bodian" | "netease" | "lxmusic")
        || public_sources::is_public_source(provider)
}

#[derive(Deserialize)]
struct PublicSettingsReq {
    public_mirror_enabled: bool,
}

#[derive(Deserialize)]
struct PlaylistImportReq {
    url: String,
}

async fn get_public_settings(State(state): State<ServerState>) -> Response {
    let enabled = state.store.lock().unwrap().public_mirror_enabled;
    (
        StatusCode::OK,
        Json(json!({
            "public_mirror_enabled": enabled,
            "public_sources": public_sources::public_sources_meta(),
        })),
    )
        .into_response()
}

async fn set_public_settings(
    State(state): State<ServerState>,
    Json(req): Json<PublicSettingsReq>,
) -> Response {
    {
        let mut store = state.store.lock().unwrap();
        store.public_mirror_enabled = req.public_mirror_enabled;
        if let Err(e) = save_store(&store) {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e })),
            )
                .into_response();
        }
    }
    if !req.public_mirror_enabled {
        state.online_audio_cache.lock().unwrap().retain(|_, info| {
            !matches!(
                info.backup_script.as_str(),
                "gd_mirror" | "netease_public" | "netease_outer" | "kuwo_mobi"
            )
        });
    }
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "public_mirror_enabled": req.public_mirror_enabled,
            "public_sources": public_sources::public_sources_meta(),
        })),
    )
        .into_response()
}

async fn import_online_playlist(
    State(state): State<ServerState>,
    Json(req): Json<PlaylistImportReq>,
) -> Response {
    match public_sources::import_public_playlist(&state.http, &req.url).await {
        Ok(pl) => {
            let payload = json!({
                "ok": true,
                "provider": pl.provider,
                "playlistId": pl.playlist_id,
                "title": pl.title,
                "cover_url": pl.cover_url,
                "tracks": pl.tracks,
                "count": pl.count,
            });
            register_online_tracks(&state, &payload);
            (StatusCode::OK, Json(payload)).into_response()
        }
        Err(msg) => {
            let status = if msg.contains("链接") || msg.contains("支持") || msg.contains("提取") {
                StatusCode::BAD_REQUEST
            } else {
                StatusCode::BAD_GATEWAY
            };
            (status, Json(json!({ "error": msg }))).into_response()
        }
    }
}

fn clear_lx_audio_cache(state: &ServerState) {
    state
        .online_audio_cache
        .lock()
        .unwrap()
        .retain(|k, _| !k.starts_with("lxmusic_"));
}

pub(crate) fn evict_online_audio_cache(state: &ServerState, track_id: &str, quality: Option<&str>) {
    let cache_key = match quality {
        Some(q) if !q.is_empty() => format!("{track_id}|{q}"),
        _ => track_id.to_string(),
    };
    state.online_audio_cache.lock().unwrap().remove(&cache_key);
}

async fn lx_import_script(State(state): State<ServerState>, Json(body): Json<Value>) -> Response {
    match sidecar_request(&state, Method::POST, "/online/lxmusic/scripts/import", Some(body)).await {
        Ok((st, val)) => {
            if st.is_success() {
                clear_lx_audio_cache(&state);
            }
            (st, Json(val)).into_response()
        }
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lx_import_url(State(state): State<ServerState>, Json(body): Json<Value>) -> Response {
    match sidecar_request(&state, Method::POST, "/online/lxmusic/scripts/import-url", Some(body)).await {
        Ok((st, val)) => {
            if st.is_success() {
                clear_lx_audio_cache(&state);
            }
            (st, Json(val)).into_response()
        }
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lx_discover_sources(State(state): State<ServerState>) -> Response {
    match sidecar_request(&state, Method::GET, "/online/lxmusic/sources/discover", None).await {
        Ok((st, val)) => (st, Json(val)).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lx_check_script(State(state): State<ServerState>, Json(body): Json<Value>) -> Response {
    match sidecar_request(&state, Method::POST, "/online/lxmusic/scripts/check", Some(body)).await {
        Ok((st, val)) => (st, Json(val)).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lx_select_script(State(state): State<ServerState>, Json(body): Json<Value>) -> Response {
    match sidecar_request(&state, Method::POST, "/online/lxmusic/scripts/select", Some(body)).await {
        Ok((st, val)) => {
            if st.is_success() {
                clear_lx_audio_cache(&state);
            }
            (st, Json(val)).into_response()
        }
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lx_remove_script(State(state): State<ServerState>, Json(body): Json<Value>) -> Response {
    match sidecar_request(&state, Method::POST, "/online/lxmusic/scripts/remove", Some(body)).await {
        Ok((st, val)) => {
            if st.is_success() {
                clear_lx_audio_cache(&state);
            }
            (st, Json(val)).into_response()
        }
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn online_health(State(state): State<ServerState>) -> Response {
    match sidecar_request(&state, Method::GET, "/health", None).await {
        Ok((st, val)) => (st, Json(val)).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "ok": false, "error": e }))).into_response(),
    }
}

async fn online_status(
    State(state): State<ServerState>,
    AxumPath(provider): AxumPath<String>,
) -> Response {
    if !valid_provider(&provider) {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "不支持的音源" }))).into_response();
    }
    if public_sources::is_public_source(&provider) {
        return (
            StatusCode::OK,
            Json(json!({
                "loggedIn": true,
                "supportsQr": false,
                "public": true,
                "label": public_sources::public_source_label(&provider),
                "defaultEnabled": public_sources::is_public_source_enabled_by_default(&provider),
            })),
        )
            .into_response();
    }
    match sidecar_request(&state, Method::GET, &format!("/online/{provider}/status"), None).await {
        Ok((st, val)) => (st, Json(val)).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn online_qr_start(
    State(state): State<ServerState>,
    AxumPath(provider): AxumPath<String>,
    body: Option<Json<Value>>,
) -> Response {
    if !valid_provider(&provider) {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "不支持的音源" }))).into_response();
    }
    if public_sources::is_public_source(&provider) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "公开音源无需登录" }))).into_response();
    }
    let payload = body.map(|b| b.0).unwrap_or_else(|| json!({}));
    match sidecar_request(&state, Method::POST, &format!("/online/{provider}/qr/start"), Some(payload)).await {
        Ok((st, val)) => (st, Json(val)).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn online_qr_check(
    State(state): State<ServerState>,
    AxumPath(provider): AxumPath<String>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    if !valid_provider(&provider) {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "不支持的音源" }))).into_response();
    }
    if public_sources::is_public_source(&provider) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "公开音源无需登录" }))).into_response();
    }
    let key = params.get("key").cloned().unwrap_or_default();
    let path = format!("/online/{provider}/qr/check?key={}", url::form_urlencoded::byte_serialize(key.as_bytes()).collect::<String>());
    match sidecar_request(&state, Method::GET, &path, None).await {
        Ok((st, val)) => (st, Json(val)).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn online_logout(
    State(state): State<ServerState>,
    AxumPath(provider): AxumPath<String>,
) -> Response {
    if !valid_provider(&provider) {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "不支持的音源" }))).into_response();
    }
    if public_sources::is_public_source(&provider) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "公开音源无需登出" }))).into_response();
    }
    match sidecar_request(&state, Method::POST, &format!("/online/{provider}/logout"), Some(json!({}))).await {
        Ok((st, val)) => (st, Json(val)).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn online_search(
    State(state): State<ServerState>,
    AxumPath(provider): AxumPath<String>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    if !valid_provider(&provider) {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "不支持的音源" }))).into_response();
    }
    let q = params.get("q").cloned().unwrap_or_default();
    let limit = params.get("limit").cloned().unwrap_or_else(|| "30".to_string());
    let page: u32 = params.get("page").and_then(|s| s.parse::<u32>().ok()).unwrap_or(1).max(1);
    let lim = limit.parse::<u32>().unwrap_or(30);
    if public_sources::is_public_source(&provider) {
        if provider == "archive" {
            let enabled = params
                .get("enabled")
                .map(|s| s == "1" || s.eq_ignore_ascii_case("true"))
                .unwrap_or(false);
            if !enabled {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": "Internet Archive 默认关闭，请显式启用后搜索" })),
                )
                    .into_response();
            }
        }
        return match public_sources::search_public_source(&state.http, &provider, &q, lim, page)
            .await
        {
            Ok(tracks) => {
                let val = json!({
                    "tracks": tracks,
                    "provider": provider,
                    "public": true,
                });
                register_online_tracks(&state, &val);
                (StatusCode::OK, Json(val)).into_response()
            }
            Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
        };
    }
    let platform = params.get("platform").cloned().unwrap_or_default();
    let path = build_sidecar_search_path(&provider, &q, lim, page, &platform);
    match sidecar_request(&state, Method::GET, &path, None).await {
        Ok((st, val)) => {
            if st.is_success() {
                register_online_tracks(&state, &val);
            }
            (st, Json(val)).into_response()
        }
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

const AGGREGATE_DEFAULT_NATIVE: &[&str] = &["kugou", "qq", "bodian", "netease"];
const AGGREGATE_TIMEOUT_SECS: u64 = 12;
const AGGREGATE_DEFAULT_LIMIT: u32 = 20;
const AGGREGATE_MAX_LIMIT: u32 = 50;

fn build_sidecar_search_path(
    provider: &str,
    q: &str,
    limit: u32,
    page: u32,
    platform: &str,
) -> String {
    let q_enc: String = url::form_urlencoded::byte_serialize(q.as_bytes()).collect();
    if platform.is_empty() {
        format!("/online/{provider}/search?q={q_enc}&limit={limit}&page={page}")
    } else {
        let p_enc: String = url::form_urlencoded::byte_serialize(platform.as_bytes()).collect();
        format!("/online/{provider}/search?q={q_enc}&limit={limit}&page={page}&platform={p_enc}")
    }
}

fn source_display_label(source: &str) -> &'static str {
    match source {
        "kugou" => "酷狗音乐",
        "qq" => "QQ 音乐",
        "bodian" => "波点音乐",
        "netease" => "网易云音乐",
        "lxmusic" => "洛雪音源",
        other => public_sources::public_source_label(other),
    }
}

fn parse_aggregate_limit(raw: Option<&str>) -> u32 {
    raw.and_then(|s| s.trim().parse::<u32>().ok())
        .unwrap_or(AGGREGATE_DEFAULT_LIMIT)
        .clamp(1, AGGREGATE_MAX_LIMIT)
}

fn parse_aggregate_sources(raw: Option<&str>) -> (Vec<String>, Vec<String>) {
    let trimmed = raw.map(str::trim).unwrap_or("");
    if trimmed.is_empty() {
        let mut defaults: Vec<String> = AGGREGATE_DEFAULT_NATIVE
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        for id in public_sources::PUBLIC_SOURCE_IDS {
            if public_sources::is_public_source_enabled_by_default(id) {
                defaults.push((*id).to_string());
            }
        }
        return (defaults, Vec::new());
    }
    let mut valid = Vec::new();
    let mut skipped = Vec::new();
    for part in trimmed.split(',') {
        let src = part.trim().to_ascii_lowercase();
        if src.is_empty() {
            continue;
        }
        if valid.iter().any(|existing| existing == &src)
            || skipped.iter().any(|existing| existing == &src)
        {
            continue;
        }
        if valid_provider(&src) {
            valid.push(src);
        } else {
            skipped.push(src);
        }
    }
    (valid, skipped)
}

async fn fetch_single_search_source(
    state: &ServerState,
    source: &str,
    q: &str,
    limit: u32,
    page: u32,
    platform: &str,
) -> Result<Value, String> {
    if public_sources::is_public_source(source) {
        let tracks = public_sources::search_public_source(&state.http, source, q, limit, page).await?;
        return Ok(json!({
            "tracks": tracks,
            "provider": source,
            "public": true,
        }));
    }
    let plat = if source == "lxmusic" { platform } else { "" };
    let path = build_sidecar_search_path(source, q, limit, page, plat);
    let (st, val) = sidecar_request(state, Method::GET, &path, None).await?;
    if !st.is_success() {
        let msg = val
            .get("error")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| format!("HTTP {}", st.as_u16()));
        return Err(msg);
    }
    Ok(val)
}

struct AggregateSearchSpec<'a> {
    q: &'a str,
    limit: u32,
    sources: Vec<String>,
    skipped: Vec<String>,
    timeout_dur: Duration,
}

async fn stream_aggregate_search<F, Fut>(
    state: &ServerState,
    spec: AggregateSearchSpec<'_>,
    writer: &mut tokio::io::DuplexStream,
    fetcher: F,
) where
    F: Fn(String) -> Fut + Send + Sync + 'static,
    Fut: std::future::Future<Output = Result<Value, String>> + Send + 'static,
{
    let AggregateSearchSpec {
        q,
        limit,
        sources,
        skipped,
        timeout_dur,
    } = spec;
    let total = sources.len();
    let started = Instant::now();
    if !write_sse(
        writer,
        "start",
        &json!({
            "q": q,
            "sources": sources,
            "limit": limit,
            "total": total,
            "skipped": skipped,
        }),
    )
    .await
    {
        return;
    }

    let (tx, mut rx) = tokio::sync::mpsc::channel(total.max(1));
    let fetcher = Arc::new(fetcher);
    let mut handles = Vec::with_capacity(total);
    for source in sources {
        let tx = tx.clone();
        let fetcher = fetcher.clone();
        handles.push(tokio::spawn(async move {
            let src_started = Instant::now();
            let outcome = tokio::time::timeout(timeout_dur, fetcher(source.clone())).await;
            let elapsed_ms = src_started.elapsed().as_millis() as u64;
            let _ = tx.send((source, elapsed_ms, outcome)).await;
        }));
    }
    drop(tx);

    let mut succeeded: usize = 0;
    let mut failed: usize = 0;
    let mut total_tracks: usize = 0;

    while let Some((source, elapsed_ms, outcome)) = rx.recv().await {
        let label = source_display_label(&source);
        let ok = match outcome {
            Ok(Ok(val)) => {
                register_online_tracks(state, &val);
                let tracks = val
                    .get("tracks")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let count = tracks.len();
                succeeded += 1;
                total_tracks += count;
                write_sse(
                    writer,
                    "result",
                    &json!({
                        "source": source,
                        "label": label,
                        "ok": true,
                        "count": count,
                        "tracks": tracks,
                        "elapsedMs": elapsed_ms,
                    }),
                )
                .await
            }
            Ok(Err(err)) => {
                failed += 1;
                write_sse(
                    writer,
                    "source_error",
                    &json!({
                        "source": source,
                        "label": label,
                        "ok": false,
                        "timeout": false,
                        "error": err,
                        "elapsedMs": elapsed_ms,
                    }),
                )
                .await
            }
            Err(_) => {
                failed += 1;
                write_sse(
                    writer,
                    "source_error",
                    &json!({
                        "source": source,
                        "label": label,
                        "ok": false,
                        "timeout": true,
                        "error": format!("请求超时（>{}s）", timeout_dur.as_secs()),
                        "elapsedMs": elapsed_ms,
                    }),
                )
                .await
            }
        };
        if !ok {
            for h in handles {
                h.abort();
            }
            return;
        }
    }

    let _ = write_sse(
        writer,
        "done",
        &json!({
            "total": total,
            "succeeded": succeeded,
            "failed": failed,
            "totalTracks": total_tracks,
            "elapsedMs": started.elapsed().as_millis() as u64,
        }),
    )
    .await;
}

async fn online_search_stream(
    State(state): State<ServerState>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let q = params.get("q").map(|s| s.trim()).unwrap_or("").to_string();
    if q.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "搜索关键词不能为空" })),
        )
            .into_response();
    }
    let (sources, skipped) = parse_aggregate_sources(params.get("sources").map(|s| s.as_str()));
    if sources.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "没有可用的搜索音源", "skipped": skipped })),
        )
            .into_response();
    }
    let limit = parse_aggregate_limit(params.get("limit").map(|s| s.as_str()));
    let page: u32 = params
        .get("page")
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(1)
        .max(1);
    let platform = params
        .get("platform")
        .cloned()
        .unwrap_or_else(|| "wy".to_string());

    let (mut writer, reader) = tokio::io::duplex(64 * 1024);
    let state_task = state.clone();
    tokio::spawn(async move {
        let fetch_state = state_task.clone();
        let fetch_q = q.clone();
        let fetch_platform = platform.clone();
        stream_aggregate_search(
            &state_task,
            AggregateSearchSpec {
                q: &q,
                limit,
                sources,
                skipped,
                timeout_dur: Duration::from_secs(AGGREGATE_TIMEOUT_SECS),
            },
            &mut writer,
            move |source| {
                let s = fetch_state.clone();
                let q = fetch_q.clone();
                let p = fetch_platform.clone();
                async move { fetch_single_search_source(&s, &source, &q, limit, page, &p).await }
            },
        )
        .await;
    });

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-cache")
        .header("x-accel-buffering", "no")
        .body(Body::from_stream(ReaderStream::new(reader)))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn online_playlists(
    State(state): State<ServerState>,
    AxumPath(provider): AxumPath<String>,
) -> Response {
    if !valid_provider(&provider) {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "不支持的音源" }))).into_response();
    }
    if public_sources::is_public_source(&provider) {
        return (StatusCode::OK, Json(json!({ "playlists": [] }))).into_response();
    }
    match sidecar_request(&state, Method::GET, &format!("/online/{provider}/playlists"), None).await {
        Ok((st, val)) => (st, Json(val)).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn online_playlist_tracks(
    State(state): State<ServerState>,
    AxumPath(provider): AxumPath<String>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    if !valid_provider(&provider) {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "不支持的音源" }))).into_response();
    }
    if public_sources::is_public_source(&provider) {
        return (StatusCode::OK, Json(json!({ "tracks": [] }))).into_response();
    }
    let id = params.get("id").cloned().unwrap_or_default();
    let source = params.get("source").cloned().unwrap_or_default();
    let id_enc: String = url::form_urlencoded::byte_serialize(id.as_bytes()).collect();
    let src_enc: String = url::form_urlencoded::byte_serialize(source.as_bytes()).collect();
    let path = format!("/online/{provider}/playlist/tracks?id={id_enc}&source={src_enc}");
    match sidecar_request(&state, Method::GET, &path, None).await {
        Ok((st, val)) => {
            if st.is_success() {
                register_online_tracks(&state, &val);
            }
            (st, Json(val)).into_response()
        }
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

fn online_source_to_lx_platform(source: &str) -> Option<&'static str> {
    match source {
        "netease" => Some("wy"),
        "qq" => Some("tx"),
        "kugou" => Some("kg"),
        "bodian" => Some("kw"),
        _ => None,
    }
}

fn extract_lx_direct_target(track: &TrackRecord) -> Option<(&'static str, String, String)> {
    let meta_str = |key: &str| -> String {
        track
            .meta
            .as_ref()
            .and_then(|m| m.get(key))
            .and_then(|v| {
                v.as_str()
                    .map(|s| s.to_string())
                    .or_else(|| v.as_i64().map(|n| n.to_string()))
            })
            .unwrap_or_default()
            .trim()
            .to_string()
    };
    match track.source.as_str() {
        "qq" => {
            let native_id = {
                let s = meta_str("songmid");
                if !s.is_empty() {
                    s
                } else {
                    track.id.strip_prefix("qq:").unwrap_or("").trim().to_string()
                }
            };
            if native_id.is_empty() {
                None
            } else {
                Some(("tx", native_id, meta_str("songid")))
            }
        }
        "netease" => {
            let native_id = {
                let s = meta_str("id");
                if !s.is_empty() {
                    s
                } else {
                    let sid = meta_str("songid");
                    if !sid.is_empty() {
                        sid
                    } else {
                        let rid = meta_str("remoteId");
                        if !rid.is_empty() {
                            rid
                        } else {
                            track
                                .id
                                .strip_prefix("netease:")
                                .unwrap_or("")
                                .trim()
                                .to_string()
                        }
                    }
                }
            };
            if !native_id.is_empty() && native_id.chars().all(|c| c.is_ascii_digit()) {
                Some(("wy", native_id, String::new()))
            } else {
                None
            }
        }
        "kugou" => {
            let native_id = {
                let s = meta_str("hash");
                if !s.is_empty() {
                    s
                } else {
                    track
                        .id
                        .strip_prefix("kugou:")
                        .unwrap_or("")
                        .trim()
                        .to_string()
                }
            }
            .to_ascii_lowercase();
            if native_id.len() == 32 && native_id.chars().all(|c| c.is_ascii_hexdigit()) {
                Some(("kg", native_id, String::new()))
            } else {
                None
            }
        }
        "bodian" => {
            let raw = {
                let rid = meta_str("rid");
                if !rid.is_empty() {
                    rid
                } else {
                    let remote = meta_str("remoteId");
                    if !remote.is_empty() {
                        remote
                    } else {
                        track
                            .id
                            .strip_prefix("bodian:")
                            .unwrap_or("")
                            .trim()
                            .to_string()
                    }
                }
            };
            let native_id = if raw.len() > 6 && raw[..6].eq_ignore_ascii_case("music_") {
                raw[6..].trim()
            } else {
                raw.as_str()
            };
            if !native_id.is_empty() && native_id.chars().all(|c| c.is_ascii_digit()) {
                Some(("kw", native_id.to_string(), String::new()))
            } else {
                None
            }
        }
        _ => None,
    }
}

fn online_source_label(source: &str) -> &'static str {
    match source {
        "qq" => "QQ",
        "netease" => "网易云",
        "kugou" => "酷狗",
        "bodian" => "波点",
        "lxmusic" => "洛雪音源",
        other => public_sources::public_source_label(other),
    }
}

fn set_resolving_status(state: &ServerState, track_id: &str, msg: impl Into<String>) {
    state
        .resolving_status
        .lock()
        .unwrap()
        .insert(track_id.to_string(), (msg.into(), Instant::now()));
}

struct ResolvingGuard {
    map: Arc<Mutex<HashMap<String, (String, Instant)>>>,
    track_id: String,
}

impl ResolvingGuard {
    fn new(
        map: &Arc<Mutex<HashMap<String, (String, Instant)>>>,
        track_id: &str,
        initial: String,
    ) -> Self {
        map.lock()
            .unwrap()
            .insert(track_id.to_string(), (initial, Instant::now()));
        Self {
            map: map.clone(),
            track_id: track_id.to_string(),
        }
    }
}

impl Drop for ResolvingGuard {
    fn drop(&mut self) {
        self.map.lock().unwrap().remove(&self.track_id);
    }
}

async fn try_lx_fallback_audio(
    state: &ServerState,
    track: &TrackRecord,
    quality: Option<&str>,
) -> Option<CachedAudioInfo> {
    if let Some((plat, native_id, song_id)) = extract_lx_direct_target(track) {
        let payload = json!({
            "trackId": track.id,
            "platform": plat,
            "nativeId": native_id,
            "songmid": native_id,
            "songId": song_id,
            "hash": if plat == "kg" { native_id.as_str() } else { "" },
            "title": track.title,
            "artist": track.artist,
            "album": track.album,
            "duration": track.duration,
            "quality": quality.unwrap_or("320k"),
        });
        if let Ok((st, val)) =
            sidecar_request(state, Method::POST, "/online/lxmusic/audio", Some(payload)).await
        {
            if st.is_success() {
                let url = val.get("url").and_then(|v| v.as_str()).unwrap_or("").trim();
                if !url.is_empty() {
                    return Some(CachedAudioInfo {
                        url: url.to_string(),
                        is_preview: false,
                        quality: val.get("quality").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        platform: val.get("platform").and_then(|v| v.as_str()).unwrap_or(plat).to_string(),
                        fallback: true,
                        backup_script: val.get("backupScript").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        cached_at: Instant::now(),
                    });
                }
            }
        }
        // /online/lxmusic/audio already attempts cross-platform fallback and backups.
        return None;
    }
    if track.title.trim().is_empty() {
        return None;
    }
    let payload = json!({
        "trackId": track.id,
        "title": track.title,
        "artist": track.artist,
        "album": track.album,
        "duration": track.duration,
        "excludePlatform": online_source_to_lx_platform(&track.source).unwrap_or(""),
        "quality": quality.unwrap_or("320k"),
    });
    let Ok((st, val)) =
        sidecar_request(state, Method::POST, "/online/lxmusic/fallback-audio", Some(payload)).await
    else {
        return None;
    };
    if !st.is_success() {
        return None;
    }
    let url = val.get("url").and_then(|v| v.as_str()).unwrap_or("").trim();
    if url.is_empty() {
        None
    } else {
        Some(CachedAudioInfo {
            url: url.to_string(),
            is_preview: false,
            quality: val.get("quality").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            platform: val.get("platform").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            fallback: true,
            backup_script: val.get("backupScript").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            cached_at: Instant::now(),
        })
    }
}

pub(crate) async fn resolve_online_audio_info(
    state: &ServerState,
    track: &TrackRecord,
    quality: Option<&str>,
) -> Result<(CachedAudioInfo, bool), (StatusCode, String)> {
    let cache_key = match quality {
        Some(q) if !q.is_empty() => format!("{}|{q}", track.id),
        _ => track.id.clone(),
    };
    let cached = state
        .online_audio_cache
        .lock()
        .unwrap()
        .get(&cache_key)
        .and_then(|info| {
            if info.cached_at.elapsed() < ONLINE_AUDIO_CACHE_TTL {
                Some(info.clone())
            } else {
                None
            }
        });
    if let Some(info) = cached {
        return Ok((info, true));
    }
    let _guard = ResolvingGuard::new(
        &state.resolving_status,
        &track.id,
        format!("正在解析 {}…", online_source_label(&track.source)),
    );
    if public_sources::is_public_source(&track.source) {
        let hit = public_sources::resolve_public_track_audio(&state.http, track)
            .await
            .map_err(|msg| (StatusCode::BAD_GATEWAY, msg))?;
        let info = CachedAudioInfo {
            url: hit.url,
            is_preview: false,
            quality: hit.quality,
            platform: hit.platform,
            fallback: false,
            backup_script: hit.source_tag,
            cached_at: Instant::now(),
        };
        state
            .online_audio_cache
            .lock()
            .unwrap()
            .insert(cache_key, info.clone());
        return Ok((info, false));
    }
    let mut meta = track.meta.clone().unwrap_or_else(|| json!({}));
    if let Some(obj) = meta.as_object_mut() {
        obj.insert("trackId".to_string(), json!(track.id));
        if let Some(q) = quality {
            if !q.is_empty() {
                obj.insert("quality".to_string(), json!(q));
            }
        }
        obj.entry("title").or_insert_with(|| json!(track.title));
        obj.entry("artist").or_insert_with(|| json!(track.artist));
        obj.entry("album").or_insert_with(|| json!(track.album));
        obj.entry("duration").or_insert_with(|| json!(track.duration));
    }
    let res = sidecar_request(
        state,
        Method::POST,
        &format!("/online/{}/audio", track.source),
        Some(meta),
    )
    .await;

    let mut preview_url: Option<String> = None;
    let primary_err: Option<(StatusCode, String)> = match res {
        Ok((st, val)) if st.is_success() => {
            let u = val
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let is_preview = val
                .get("preview")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let res_quality = val.get("quality").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let res_platform = val.get("platform").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let res_fallback = val.get("fallback").and_then(|v| v.as_bool()).unwrap_or(false);
            let res_backup = val.get("backupScript").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if !u.is_empty() && !is_preview {
                let info = CachedAudioInfo {
                    url: u,
                    is_preview: false,
                    quality: res_quality,
                    platform: res_platform,
                    fallback: res_fallback,
                    backup_script: res_backup,
                    cached_at: Instant::now(),
                };
                state
                    .online_audio_cache
                    .lock()
                    .unwrap()
                    .insert(cache_key, info.clone());
                return Ok((info, false));
            }
            if !u.is_empty() {
                preview_url = Some(u);
                None
            } else {
                Some((StatusCode::BAD_GATEWAY, "播放地址为空".to_string()))
            }
        }
        Ok((_, val)) => {
            let msg = val
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("获取播放地址失败")
                .to_string();
            Some((StatusCode::BAD_GATEWAY, msg))
        }
        Err(e) => Some((StatusCode::BAD_GATEWAY, e)),
    };

    if track.source != "lxmusic" {
        set_resolving_status(state, &track.id, "主源不可用，正在尝试洛雪换源…");
        if let Some(fb_info) = try_lx_fallback_audio(state, track, quality).await {
            state
                .online_audio_cache
                .lock()
                .unwrap()
                .insert(cache_key, fb_info.clone());
            return Ok((fb_info, false));
        }

        let mirror_enabled = state.store.lock().unwrap().public_mirror_enabled;
        if mirror_enabled {
            if let Some((plat, native_id, _)) = extract_lx_direct_target(track) {
                if plat == "wy" || plat == "kw" {
                    set_resolving_status(state, &track.id, "正在尝试公开镜像兜底…");
                    if let Some(hit) = public_sources::resolve_public_fallback(
                        &state.http,
                        &state.public_mirror,
                        true,
                        plat,
                        &native_id,
                        quality,
                    )
                    .await
                    {
                        let info = CachedAudioInfo {
                            url: hit.url,
                            is_preview: false,
                            quality: hit.quality,
                            platform: hit.platform,
                            fallback: true,
                            backup_script: hit.source_tag,
                            cached_at: Instant::now(),
                        };
                        state
                            .online_audio_cache
                            .lock()
                            .unwrap()
                            .insert(cache_key, info.clone());
                        return Ok((info, false));
                    }
                }
            }
        }
    }

    if let Some(u) = preview_url {
        let info = CachedAudioInfo {
            url: u,
            is_preview: true,
            quality: String::new(),
            platform: String::new(),
            fallback: false,
            backup_script: String::new(),
            cached_at: Instant::now(),
        };
        state
            .online_audio_cache
            .lock()
            .unwrap()
            .insert(cache_key, info.clone());
        return Ok((info, false));
    }

    Err(primary_err.unwrap_or((StatusCode::BAD_GATEWAY, "获取播放地址失败".to_string())))
}

async fn resolve_online_audio_url(
    state: &ServerState,
    track: &TrackRecord,
    quality: Option<&str>,
) -> Result<(String, bool, bool), (StatusCode, String)> {
    let (info, from_cache) = resolve_online_audio_info(state, track, quality).await?;
    Ok((info.url, from_cache, info.is_preview))
}

async fn write_ndjson(w: &mut tokio::io::DuplexStream, val: Value) {
    if let Ok(mut line) = serde_json::to_string(&val) {
        line.push('\n');
        let _ = w.write_all(line.as_bytes()).await;
        let _ = w.flush().await;
    }
}

async fn write_sse(w: &mut tokio::io::DuplexStream, event: &str, data: &Value) -> bool {
    let Ok(payload) = serde_json::to_string(data) else {
        return true;
    };
    let chunk = format!("event: {event}\ndata: {payload}\n\n");
    w.write_all(chunk.as_bytes()).await.is_ok() && w.flush().await.is_ok()
}

fn dir_error_status(msg: &str) -> StatusCode {
    if msg.contains("绝对路径") {
        StatusCode::BAD_REQUEST
    } else {
        StatusCode::INTERNAL_SERVER_ERROR
    }
}

async fn download_track_audio(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
    body: Option<Json<DownloadReq>>,
) -> Response {
    let (track, _) = lookup_track(&state, &id);
    let Some(track) = track else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "歌曲不存在" }))).into_response();
    };
    if !is_online_source(&track.source) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "仅支持下载在线歌曲" })),
        )
            .into_response();
    }
    let req = body.map(|Json(r)| r).unwrap_or_default();
    let (dl_dir, subdir_name) = {
        let store = state.store.lock().unwrap();
        match resolve_download_dir(&store, req.dir.as_deref(), &track.source, req.subdir.as_deref()) {
            Ok(res) => res,
            Err(msg) => {
                return (dir_error_status(&msg), Json(json!({ "error": msg }))).into_response();
            }
        }
    };
    let opts = DownloadOptions {
        quality: req.quality,
        dl_dir,
        subdir_name,
        allow_preview: req.allow_preview,
        like_on_done: req.like_on_done,
    };

    let (mut writer, reader) = tokio::io::duplex(16 * 1024);
    tokio::spawn(async move {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Value>();
        let writer_task = tokio::spawn(async move {
            while let Some(ev) = rx.recv().await {
                write_ndjson(&mut writer, ev).await;
            }
            let _ = writer.shutdown().await;
        });

        let tx_cb = tx.clone();
        let outcome = execute_download_pipeline(&state, &track, &opts, None, move |ev| {
            let payload = match ev {
                DownloadProgress::Stage(stage) => json!({
                    "type": "progress",
                    "stage": if stage == "tagging" { "saving" } else { stage },
                    "loaded": 0,
                    "total": null,
                    "percent": if stage == "tagging" { json!(100) } else { Value::Null }
                }),
                DownloadProgress::Resolved { .. } => return,
                DownloadProgress::Bytes {
                    loaded,
                    total,
                    percent,
                    speed_bps,
                } => json!({
                    "type": "progress",
                    "stage": "downloading",
                    "loaded": loaded,
                    "total": total,
                    "percent": percent,
                    "speed_bps": speed_bps
                }),
            };
            let _ = tx_cb.send(payload);
        })
        .await;

        match outcome {
            DownloadOutcome::Done(done) => {
                let _ = tx.send(json!({
                    "type": "done",
                    "ok": true,
                    "path": done.path,
                    "subdir": done.subdir,
                    "state": done.state,
                    "track": done.track,
                    "quality": done.actual_quality,
                    "provider": done.actual_provider
                }));
            }
            DownloadOutcome::PreviewConfirm {
                reason,
                actual_duration,
                expected_duration,
                message,
            } => {
                let mut obj = json!({
                    "type": "preview_confirm",
                    "reason": reason,
                    "message": message
                });
                if let Some(a) = actual_duration {
                    obj["actual_duration"] = json!(a);
                }
                if let Some(e) = expected_duration {
                    obj["expected_duration"] = json!(e);
                }
                let _ = tx.send(obj);
            }
            DownloadOutcome::Cancelled => {
                let _ = tx.send(json!({ "type": "error", "error": "下载已取消" }));
            }
            DownloadOutcome::Failed(msg) => {
                let _ = tx.send(json!({ "type": "error", "error": msg }));
            }
        }
        drop(tx);
        let _ = writer_task.await;
    });

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-cache")
        .body(Body::from_stream(ReaderStream::new(reader)))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn enqueue_downloads(
    State(state): State<ServerState>,
    Json(req): Json<EnqueueDownloadReq>,
) -> Response {
    if req.items.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "下载列表不能为空" })),
        )
            .into_response();
    }
    if req.items.len() > MAX_BATCH_ITEMS {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("单次最多加入 {MAX_BATCH_ITEMS} 首下载任务") })),
        )
            .into_response();
    }

    let mut jobs = Vec::new();
    let mut skipped = Vec::new();
    for item in req.items {
        let id = item.id.trim();
        let (track, _) = lookup_track(&state, id);
        let Some(track) = track else {
            skipped.push(json!({ "id": id, "error": "歌曲不存在" }));
            continue;
        };
        if !is_online_source(&track.source) {
            skipped.push(json!({ "id": id, "error": "仅支持下载在线歌曲" }));
            continue;
        }
        let (dl_dir, subdir_name) = {
            let store = state.store.lock().unwrap();
            match resolve_download_dir(
                &store,
                req.dir.as_deref(),
                &track.source,
                req.subdir.as_deref(),
            ) {
                Ok(res) => res,
                Err(msg) => {
                    return (dir_error_status(&msg), Json(json!({ "error": msg }))).into_response();
                }
            }
        };
        let opts = DownloadOptions {
            quality: req.quality.clone(),
            dl_dir,
            subdir_name,
            allow_preview: req.allow_preview,
            like_on_done: req.like_on_done,
        };
        jobs.push(state.download_manager.enqueue(state.clone(), track, opts));
    }

    if jobs.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "没有可下载的在线歌曲", "skipped": skipped })),
        )
            .into_response();
    }
    (
        StatusCode::OK,
        Json(json!({ "ok": true, "jobs": jobs, "skipped": skipped })),
    )
        .into_response()
}

async fn get_downloads(State(state): State<ServerState>) -> Response {
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(state.download_manager.snapshot()),
    )
        .into_response()
}

async fn cancel_download(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.download_manager.cancel(&id) {
        Ok(job) => (StatusCode::OK, Json(json!({ "ok": true, "job": job }))).into_response(),
        Err((st, msg)) => (st, Json(json!({ "error": msg }))).into_response(),
    }
}

async fn retry_download(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.download_manager.retry(&id, state.clone()) {
        Ok(job) => (StatusCode::OK, Json(json!({ "ok": true, "job": job }))).into_response(),
        Err((st, msg)) => (st, Json(json!({ "error": msg }))).into_response(),
    }
}

async fn downloads_events(State(state): State<ServerState>) -> Response {
    let mgr = state.download_manager.clone();
    // Subscribe before snapshotting so no state transition falls between the snapshot and stream.
    let mut rx = mgr.subscribe();
    let (mut writer, reader) = tokio::io::duplex(32 * 1024);
    tokio::spawn(async move {
        if !write_sse(&mut writer, "snapshot", &json!(mgr.snapshot())).await {
            return;
        }
        let mut ping = tokio::time::interval(Duration::from_secs(15));
        ping.tick().await;
        loop {
            tokio::select! {
                recv = rx.recv() => match recv {
                    Ok(job) => {
                        if !write_sse(&mut writer, "job", &json!(job)).await {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                        if !write_sse(&mut writer, "snapshot", &json!(mgr.snapshot())).await {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                },
                _ = ping.tick() => {
                    if writer.write_all(b": ping\n\n").await.is_err() || writer.flush().await.is_err() {
                        break;
                    }
                }
            }
        }
    });

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-cache")
        .header("x-accel-buffering", "no")
        .body(Body::from_stream(ReaderStream::new(reader)))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

pub(crate) async fn send_online_audio_request(
    state: &ServerState,
    stream_url: &str,
    range: Option<&header::HeaderValue>,
) -> Result<reqwest::Response, reqwest::Error> {
    let use_insecure = url::Url::parse(stream_url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.eq_ignore_ascii_case("youthandroid2.kugou.com")))
        .unwrap_or(false);
    let client = if use_insecure {
        &state.http_insecure
    } else {
        &state.http
    };
    let mut req = client.get(stream_url).header(header::USER_AGENT, BROWSER_UA);
    if let Some(referer) = referer_for_url(stream_url) {
        req = req.header(header::REFERER, referer);
    }
    if let Some(r) = range {
        req = req.header(header::RANGE, r.clone());
    }
    req.send().await
}

fn is_non_audio_content_type(ct: &str) -> bool {
    let lower = ct.to_ascii_lowercase();
    lower.starts_with("text/")
        || lower.starts_with("application/json")
        || lower.starts_with("application/xml")
        || lower.starts_with("application/xhtml")
}

fn infer_audio_mime(content_type: Option<&str>, url: &str) -> Option<&'static str> {
    let ct = content_type.unwrap_or("").trim().to_ascii_lowercase();
    let needs_fix = ct.is_empty()
        || ct.starts_with("application/octet-stream")
        || ct.starts_with("binary/octet-stream");
    if !needs_fix {
        return None;
    }
    let ext = audio_ext_from_response(&ct, url);
    Some(match ext {
        "flac" => "audio/flac",
        "m4a" | "aac" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        _ => "audio/mpeg",
    })
}

fn record_audio_error(state: &ServerState, track_id: &str, msg: impl Into<String>) {
    if let Ok(mut map) = state.last_audio_error.lock() {
        let now = Instant::now();
        map.retain(|_, (_, ts)| ts.elapsed() < Duration::from_secs(60));
        map.insert(track_id.to_string(), (msg.into(), now));
    }
}

fn clear_audio_error(state: &ServerState, track_id: &str) {
    if let Ok(mut map) = state.last_audio_error.lock() {
        map.remove(track_id);
    }
}

async fn get_track_audio_error(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let error = state
        .last_audio_error
        .lock()
        .ok()
        .and_then(|map| {
            map.get(&id).and_then(|(msg, ts)| {
                if ts.elapsed() < Duration::from_secs(30) {
                    Some(msg.clone())
                } else {
                    None
                }
            })
        })
        .unwrap_or_default();
    (StatusCode::OK, Json(json!({ "error": error }))).into_response()
}

async fn get_track_audio_info(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let quality = query.get("quality").map(|s| s.as_str());
    let cache_key = match quality {
        Some(q) if !q.is_empty() => format!("{id}|{q}"),
        _ => id.clone(),
    };
    let info = state
        .online_audio_cache
        .lock()
        .unwrap()
        .get(&cache_key)
        .and_then(|item| {
            if item.cached_at.elapsed() < ONLINE_AUDIO_CACHE_TTL {
                Some(item.clone())
            } else {
                None
            }
        });
    let payload = match info {
        Some(item) => json!({
            "cached": true,
            "resolving": false,
            "status": "",
            "quality": item.quality,
            "platform": item.platform,
            "fallback": item.fallback,
            "backupScript": item.backup_script,
            "isPreview": item.is_preview,
        }),
        None => {
            let rust_status = state
                .resolving_status
                .lock()
                .unwrap()
                .get(&id)
                .and_then(|(msg, ts)| {
                    if ts.elapsed() < Duration::from_secs(30) {
                        Some(msg.clone())
                    } else {
                        None
                    }
                });
            let status = if let Some(base_msg) = rust_status {
                let encoded: String = url::form_urlencoded::byte_serialize(id.as_bytes()).collect();
                let path = format!("/online/lxmusic/audio-status?trackId={encoded}");
                match sidecar_request(&state, Method::GET, &path, None).await {
                    Ok((st, val)) if st.is_success() => val
                        .get("status")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                        .unwrap_or(base_msg),
                    _ => base_msg,
                }
            } else {
                String::new()
            };
            json!({
                "cached": false,
                "resolving": !status.is_empty(),
                "status": status,
                "quality": "",
                "platform": "",
                "fallback": false,
                "backupScript": "",
                "isPreview": false,
            })
        }
    };
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(payload),
    )
        .into_response()
}

async fn prefetch_track_audio(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let (track, _) = lookup_track(&state, &id);
    let Some(track) = track else {
        return (StatusCode::OK, Json(json!({ "ok": false }))).into_response();
    };
    if !is_online_source(&track.source) {
        return (StatusCode::OK, Json(json!({ "ok": false }))).into_response();
    }
    let quality = query.get("quality").map(|s| s.as_str());
    match resolve_online_audio_url(&state, &track, quality).await {
        Ok(_) => {
            let cache_key = match quality {
                Some(q) if !q.is_empty() => format!("{}|{q}", track.id),
                _ => track.id.clone(),
            };
            let info = state
                .online_audio_cache
                .lock()
                .unwrap()
                .get(&cache_key)
                .cloned();
            let payload = match info {
                Some(item) => json!({
                    "ok": true,
                    "quality": item.quality,
                    "platform": item.platform,
                    "fallback": item.fallback,
                }),
                None => json!({ "ok": true }),
            };
            (StatusCode::OK, Json(payload)).into_response()
        }
        Err(_) => (StatusCode::OK, Json(json!({ "ok": false }))).into_response(),
    }
}

fn build_audio_stream_response(resp: reqwest::Response, stream_url: &str) -> Response {
    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::OK);
    let mut builder = Response::builder().status(status);
    let raw_ct = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    let fixed_mime = if status.is_success() {
        infer_audio_mime(raw_ct, stream_url)
    } else {
        None
    };
    for name in [
        header::CONTENT_TYPE,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
    ] {
        if name == header::CONTENT_TYPE {
            if let Some(mime) = fixed_mime {
                builder = builder.header(header::CONTENT_TYPE, HeaderValue::from_static(mime));
                continue;
            }
        }
        if let Some(val) = resp.headers().get(&name) {
            builder = builder.header(name, val.clone());
        }
    }
    if fixed_mime.is_some() && resp.headers().get(header::CONTENT_TYPE).is_none() {
        if let Some(mime) = fixed_mime {
            builder = builder.header(header::CONTENT_TYPE, HeaderValue::from_static(mime));
        }
    }
    builder
        .body(Body::from_stream(resp.bytes_stream()))
        .unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Stream error").into_response())
}

fn upstream_response_invalid(resp: &reqwest::Response) -> Option<String> {
    if !resp.status().is_success() {
        return Some(format!("上游音频返回 HTTP {}", resp.status().as_u16()));
    }
    let ct = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if is_non_audio_content_type(ct) {
        return Some(format!("上游返回非音频内容 ({})", ct.split(';').next().unwrap_or(ct)));
    }
    None
}

async fn stream_track_audio(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
    req_headers: HeaderMap,
) -> Response {
    let (track, nav_cfg) = lookup_track(&state, &id);
    let Some(track) = track else {
        return (StatusCode::NOT_FOUND, "Track not found").into_response();
    };

    if is_online_source(&track.source) {
        let quality = query.get("quality").map(|s| s.as_str());
        let force_refresh = query.get("refresh").map(|s| s == "1").unwrap_or(false);
        if force_refresh {
            evict_online_audio_cache(&state, &track.id, quality);
        }
        let range = req_headers.get(header::RANGE);
        let (stream_url, from_cache, _) = match resolve_online_audio_url(&state, &track, quality).await
        {
            Ok(res) => res,
            Err((st, msg)) => {
                record_audio_error(&state, &track.id, msg.clone());
                return (st, msg).into_response();
            }
        };

        let first = send_online_audio_request(&state, &stream_url, range).await;
        let first_err = match &first {
            Ok(resp) => upstream_response_invalid(resp),
            Err(e) => Some(format!("音频拉取失败: {e}")),
        };
        if let Some(err_msg) = first_err {
            evict_online_audio_cache(&state, &track.id, quality);
            if from_cache {
                if let Ok((fresh_url, _, _)) = resolve_online_audio_url(&state, &track, quality).await
                {
                    return match send_online_audio_request(&state, &fresh_url, range).await {
                        Ok(resp) => {
                            if let Some(retry_err) = upstream_response_invalid(&resp) {
                                evict_online_audio_cache(&state, &track.id, quality);
                                record_audio_error(&state, &track.id, retry_err.clone());
                                return (StatusCode::BAD_GATEWAY, retry_err).into_response();
                            }
                            clear_audio_error(&state, &track.id);
                            build_audio_stream_response(resp, &fresh_url)
                        }
                        Err(err) => {
                            evict_online_audio_cache(&state, &track.id, quality);
                            let msg = format!("音频拉取失败: {err}");
                            record_audio_error(&state, &track.id, msg.clone());
                            (StatusCode::BAD_GATEWAY, msg).into_response()
                        }
                    };
                }
            }
            record_audio_error(&state, &track.id, err_msg.clone());
            return (StatusCode::BAD_GATEWAY, err_msg).into_response();
        }
        clear_audio_error(&state, &track.id);
        return match first {
            Ok(resp) => build_audio_stream_response(resp, &stream_url),
            Err(err) => {
                let msg = format!("音频拉取失败: {err}");
                record_audio_error(&state, &track.id, msg.clone());
                (StatusCode::BAD_GATEWAY, msg).into_response()
            }
        };
    }

    if track.source == "navidrome" {
        let (Some(cfg), Some(remote_id)) = (nav_cfg, track.remote_id) else {
            return (StatusCode::BAD_GATEWAY, "Navidrome not configured").into_response();
        };
        let Ok(url) = navidrome::stream_url(&cfg, &remote_id) else {
            return (StatusCode::BAD_GATEWAY, "Invalid stream URL").into_response();
        };
        let mut req = state.http.get(url);
        if let Some(r) = req_headers.get(header::RANGE) {
            req = req.header(header::RANGE, r.clone());
        }
        return match req.send().await {
            Ok(resp) => {
                let status =
                    StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::OK);
                let mut builder = Response::builder().status(status);
                for name in [
                    header::CONTENT_TYPE,
                    header::CONTENT_LENGTH,
                    header::CONTENT_RANGE,
                    header::ACCEPT_RANGES,
                ] {
                    if let Some(val) = resp.headers().get(&name) {
                        builder = builder.header(name, val.clone());
                    }
                }
                builder
                    .body(Body::from_stream(resp.bytes_stream()))
                    .unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Stream error").into_response())
            }
            Err(err) => (StatusCode::BAD_GATEWAY, err.to_string()).into_response(),
        };
    }

    let Some(fp) = track.file_path else {
        return (StatusCode::NOT_FOUND, "Audio path missing").into_response();
    };
    let path = PathBuf::from(&fp);
    let mut file = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(_) => return (StatusCode::NOT_FOUND, "Audio file missing").into_response(),
    };
    let total = match file.metadata().await {
        Ok(m) => m.len(),
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "Metadata error").into_response(),
    };
    let mut header = [0u8; 12];
    let n = file.read(&mut header).await.unwrap_or(0);
    let _ = file.seek(SeekFrom::Start(0)).await;
    let sniffed = match &header[..n] {
        [b'f', b'L', b'a', b'C', ..] => Some("audio/flac"),
        [b'O', b'g', b'g', b'S', ..] => Some("audio/ogg"),
        [b'R', b'I', b'F', b'F', ..] if n >= 12 && &header[8..12] == b"WAVE" => Some("audio/wav"),
        [b'I', b'D', b'3', ..] => Some("audio/mpeg"),
        h if n >= 8 && &h[4..8] == b"ftyp" => Some("audio/mp4"),
        _ => None,
    };
    let mime = sniffed
        .map(str::to_string)
        .unwrap_or_else(|| mime_guess::from_path(&path).first_or_octet_stream().to_string());
    let mime_hv =
        HeaderValue::from_str(&mime).unwrap_or(HeaderValue::from_static("audio/mpeg"));

    if let Some(range_val) = req_headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some((start, end)) = parse_byte_range(range_val, total) {
            let len = end - start + 1;
            if file.seek(SeekFrom::Start(start)).await.is_ok() {
                let stream = ReaderStream::new(file.take(len));
                let mut builder = Response::builder()
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(header::CONTENT_TYPE, mime_hv)
                    .header(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"))
                    .header(header::CONTENT_LENGTH, len.to_string());
                if let Ok(hv) = HeaderValue::from_str(&format!("bytes {start}-{end}/{total}")) {
                    builder = builder.header(header::CONTENT_RANGE, hv);
                }
                return builder
                    .body(Body::from_stream(stream))
                    .unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Stream error").into_response());
            }
        }
    }

    let stream = ReaderStream::new(file);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime_hv)
        .header(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"))
        .header(header::CONTENT_LENGTH, total.to_string())
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Stream error").into_response())
}

const COVER_GENRE_RULES: &[(&[&str], &[&str])] = &[
    (&["国风嘻哈", "国风说唱", "古风嘻哈", "古风说唱", "中式说唱", "侠客", "暗黑国风", "guofeng trap", "chinese trap"], &["guofeng_trap"]),
    (&["古风史诗", "国风史诗", "战鼓", "金戈", "沙场", "苍凉", "史诗国风", "guofeng epic", "wuxia"], &["guofeng_epic"]),
    (&["国风", "古风", "戏腔", "中国风", "民乐", "二胡", "古筝", "琵琶", "竹笛", "guofeng"], &["guofeng", "guofeng_2", "guofeng_3", "guofeng_4", "guofeng_5"]),
    (&["复古合成器", "合成器波", "synthwave", "retrowave", "vaporwave"], &["synthwave"]),
    (&["赛博朋克", "赛博", "cyberpunk", "darksynth"], &["cyberpunk"]),
    (&["电子", "电音", "舞曲", "electronic", "edm", "techno", "house", "trance", "dubstep", "dnb"], &["electronic"]),
    (&["说唱", "嘻哈", "饶舌", "hip-hop", "hiphop", "hip hop", "rap", "trap"], &["hiphop"]),
    (&["灵魂乐", "节奏布鲁斯", "r&b", "rnb", "soul"], &["rnb"]),
    (&["lo-fi", "lofi", "chillhop", "咖啡厅"], &["lofi"]),
    (&["爵士", "蓝调", "布鲁斯", "jazz", "blues", "bossa"], &["jazz"]),
    (&["华语抒情", "抒情", "伤感", "怀旧", "苦情", "慢歌", "ballad", "mandopop", "c-pop", "cpop"], &["ballad", "ballad_2", "ballad_3", "ballad_4"]),
    (&["日系", "日语", "二次元", "j-pop", "jpop", "anisong", "anime", "city pop", "citypop"], &["jpop", "jpop_2", "jpop_3", "jpop_4", "jpop_5"]),
    (&["韩流", "韩语", "女团", "男团", "k-pop", "kpop"], &["kpop"]),
    (&["乡村", "民谣", "folk", "country"], &["folk"]),
    (&["原声", "木吉他", "弹唱", "acoustic", "unplugged"], &["acoustic"]),
    (&["重金属", "金属", "朋克", "metal", "hardcore", "punk"], &["metal"]),
    (&["摇滚", "rock", "grunge"], &["rock"]),
    (&["钢琴", "piano", "neoclassical"], &["piano"]),
    (&["古典", "交响", "配乐", "管弦", "大提琴", "classical", "orchestral", "cinematic", "symphony", "soundtrack"], &["cinematic"]),
    (&["氛围", "纯音乐", "轻音乐", "治愈", "冥想", "睡眠", "白噪音", "ambient", "chillout", "instrumental"], &["ambient", "ambient_2", "ambient_3"]),
    (&["流行", "都市", "迪斯科", "放克", "pop", "disco", "funk"], &["pop", "pop_2", "pop_3"]),
];

const COVER_FALLBACK_ORDER: &[&str] = &[
    "vinyl", "vinyl_2", "vinyl_3", "pop", "pop_2", "pop_3",
    "ballad", "ballad_2", "ballad_3", "ballad_4",
    "jpop", "jpop_2", "jpop_3", "jpop_4", "jpop_5", "kpop",
    "electronic", "synthwave", "cyberpunk", "acoustic", "folk",
    "rock", "metal", "jazz", "lofi", "rnb",
    "guofeng", "guofeng_2", "guofeng_3", "guofeng_4", "guofeng_5",
    "guofeng_epic", "guofeng_trap", "cinematic", "piano",
    "ambient", "ambient_2", "ambient_3", "hiphop",
    "studio", "studio_2", "studio_3", "cassette", "cassette_2", "cassette_3",
];

fn fnv1a_hash(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn contains_keyword(haystack: &str, kw: &str) -> bool {
    if !kw.is_ascii() {
        return haystack.contains(kw);
    }
    let bytes = haystack.as_bytes();
    let mut start = 0;
    while let Some(pos) = haystack[start..].find(kw) {
        let abs = start + pos;
        let end = abs + kw.len();
        let left_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphabetic();
        let right_ok = end == bytes.len() || !bytes[end].is_ascii_alphabetic();
        if left_ok && right_ok {
            return true;
        }
        start = abs + 1;
    }
    false
}

fn pick_default_cover_name(track_id: &str, title: &str, artist: &str, album: &str) -> &'static str {
    let haystack = format!("{title} {artist} {album}").to_lowercase();
    let seed = fnv1a_hash(track_id) as usize;
    if !haystack.trim().is_empty() {
        for (keywords, variants) in COVER_GENRE_RULES {
            if keywords.iter().any(|kw| contains_keyword(&haystack, kw)) {
                return variants[seed % variants.len()];
            }
        }
    }
    COVER_FALLBACK_ORDER[seed % COVER_FALLBACK_ORDER.len()]
}

fn default_cover_response(immersive_dir: &Path, track: Option<&TrackRecord>) -> Response {
    let covers_dir = immersive_dir.join("covers");
    let stem = track
        .map(|t| pick_default_cover_name(&t.id, &t.title, &t.artist, &t.album))
        .unwrap_or("vinyl");
    let candidate = covers_dir.join(format!("{stem}.webp"));
    if candidate.is_file() {
        return serve_file_bytes(&candidate, "public, max-age=86400");
    }
    let vinyl = covers_dir.join("vinyl.webp");
    if vinyl.is_file() {
        return serve_file_bytes(&vinyl, "public, max-age=86400");
    }
    serve_file_bytes(&immersive_dir.join("icon.svg"), "no-cache")
}

fn clean_artist_for_search(artist: &str) -> &str {
    let a = artist.trim();
    if a.is_empty()
        || a.contains("本地")
        || a.contains("未知")
        || a.eq_ignore_ascii_case("unknown")
        || a.eq_ignore_ascii_case("local")
    {
        ""
    } else {
        a
    }
}

async fn try_fetch_and_cache_remote_cover(
    state: &ServerState,
    track: &TrackRecord,
) -> Option<(Vec<u8>, String)> {
    let title = track.title.trim();
    if title.is_empty() {
        return None;
    }
    {
        let miss = state.cover_miss_cache.lock().ok()?;
        if let Some(ts) = miss.get(&track.id) {
            if ts.elapsed() < COVER_MISS_CACHE_TTL {
                return None;
            }
        }
    }

    let _permit = state.cover_search_sem.acquire().await.ok()?;
    // Re-check disk cache after waiting on semaphore.
    if let Some(hit) = read_remote_cover(&track.id) {
        return Some(hit);
    }

    let artist = clean_artist_for_search(&track.artist);
    let q = if artist.is_empty() {
        title.to_string()
    } else {
        format!("{title} {artist}")
    };
    let encoded_q: String = url::form_urlencoded::byte_serialize(q.as_bytes()).collect();
    let search_qs = format!("/online/kugou/search?q={encoded_q}&limit=6");

    let mut found_url = String::new();
    if let Ok((st, val)) = sidecar_request(state, Method::GET, &search_qs, None).await {
        if st.is_success() {
            if let Some(tracks) = val.get("tracks").and_then(|v| v.as_array()) {
                let mut best: Option<(i32, String)> = None;
                for item in tracks {
                    let cover = item
                        .get("cover_url")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if cover.is_empty() {
                        continue;
                    }
                    let cand_title = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
                    let cand_artist = item.get("artist").and_then(|v| v.as_str()).unwrap_or("");
                    let cand_dur = item.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let score = lyric_proxy::score_candidate(
                        title,
                        artist,
                        track.duration,
                        cand_title,
                        cand_artist,
                        cand_dur,
                    );
                    if score >= 60 && best.as_ref().map_or(true, |(s, _)| score > *s) {
                        best = Some((score, cover.to_string()));
                    }
                }
                if let Some((_, url)) = best {
                    found_url = url;
                }
            }
        }
    }

    if !found_url.is_empty() {
        let mut req = state
            .http
            .get(&found_url)
            .header(header::USER_AGENT, BROWSER_UA);
        if let Some(referer) = referer_for_url(&found_url) {
            req = req.header(header::REFERER, referer);
        }
        if let Ok(resp) = req.send().await {
            if resp.status().is_success() {
                let ctype = resp
                    .headers()
                    .get(header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("image/jpeg")
                    .to_string();
                if ctype.starts_with("image/") {
                    if let Ok(bytes) = resp.bytes().await {
                        if !bytes.is_empty() {
                            let _ = save_remote_cover(&track.id, &bytes, &ctype);
                            return Some((bytes.to_vec(), ctype));
                        }
                    }
                }
            }
        }
    }

    if let Ok(mut miss) = state.cover_miss_cache.lock() {
        miss.insert(track.id.clone(), Instant::now());
    }
    None
}

async fn get_track_cover(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let (track, nav_cfg) = lookup_track(&state, &id);
    let Some(track) = track else {
        return default_cover_response(&state.immersive_dir, None);
    };
    let fallback_cover = || default_cover_response(&state.immersive_dir, Some(&track));

    if is_online_source(&track.source) {
        if let Some(url) = track.cover_url.as_deref().filter(|u| !u.is_empty()) {
            let mut req = state.http.get(url).header(header::USER_AGENT, BROWSER_UA);
            if let Some(referer) = referer_for_url(url) {
                req = req.header(header::REFERER, referer);
            }
            if let Ok(resp) = req.send().await {
                if resp.status().is_success() {
                    let ctype = resp
                        .headers()
                        .get(header::CONTENT_TYPE)
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("image/jpeg")
                        .to_string();
                    if let Ok(bytes) = resp.bytes().await {
                        let mut out = (StatusCode::OK, bytes).into_response();
                        if let Ok(hv) = HeaderValue::from_str(&ctype) {
                            out.headers_mut().insert(header::CONTENT_TYPE, hv);
                        }
                        out.headers_mut().insert(
                            header::CACHE_CONTROL,
                            HeaderValue::from_static("public, max-age=86400"),
                        );
                        return out;
                    }
                }
            }
        }
        if track.source == "lxmusic" {
            let meta = track.meta.clone().unwrap_or_else(|| json!({}));
            if let Ok((st, val)) =
                sidecar_request(&state, Method::POST, "/online/lxmusic/pic", Some(meta)).await
            {
                if st.is_success() {
                    if let Some(pic_url) = val.get("url").and_then(|v| v.as_str()).filter(|u| !u.is_empty()) {
                        let mut req = state.http.get(pic_url).header(header::USER_AGENT, BROWSER_UA);
                        if let Some(referer) = referer_for_url(pic_url) {
                            req = req.header(header::REFERER, referer);
                        }
                        if let Ok(resp) = req.send().await {
                            if resp.status().is_success() {
                                let ctype = resp
                                    .headers()
                                    .get(header::CONTENT_TYPE)
                                    .and_then(|v| v.to_str().ok())
                                    .unwrap_or("image/jpeg")
                                    .to_string();
                                if let Ok(bytes) = resp.bytes().await {
                                    let mut out = (StatusCode::OK, bytes).into_response();
                                    if let Ok(hv) = HeaderValue::from_str(&ctype) {
                                        out.headers_mut().insert(header::CONTENT_TYPE, hv);
                                    }
                                    out.headers_mut().insert(
                                        header::CACHE_CONTROL,
                                        HeaderValue::from_static("public, max-age=86400"),
                                    );
                                    return out;
                                }
                            }
                        }
                    }
                }
            }
        }
        return fallback_cover();
    }

    if track.source == "navidrome" {
        if let (Some(cfg), Some(art_id)) = (nav_cfg, track.cover_art_id.as_deref()) {
            if let Ok(url) = navidrome::cover_art_url(&cfg, art_id) {
                if let Ok(resp) = state.http.get(url).send().await {
                    if resp.status().is_success() {
                        let ctype = resp
                            .headers()
                            .get(header::CONTENT_TYPE)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("image/jpeg")
                            .to_string();
                        if let Ok(bytes) = resp.bytes().await {
                            let mut out = (StatusCode::OK, bytes).into_response();
                            if let Ok(hv) = HeaderValue::from_str(&ctype) {
                                out.headers_mut().insert(header::CONTENT_TYPE, hv);
                            }
                            out.headers_mut().insert(
                                header::CACHE_CONTROL,
                                HeaderValue::from_static("public, max-age=86400"),
                            );
                            return out;
                        }
                    }
                }
            }
        }
        return fallback_cover();
    }

    if let Some(fp) = track.file_path.as_deref() {
        if let Some((bytes, mime)) = read_local_cover(Path::new(fp)) {
            let mut out = (StatusCode::OK, bytes).into_response();
            if let Ok(hv) = HeaderValue::from_str(&mime) {
                out.headers_mut().insert(header::CONTENT_TYPE, hv);
            }
            out.headers_mut().insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=3600"),
            );
            return out;
        }
    }

    let cached = match read_remote_cover(&track.id) {
        Some(hit) => Some(hit),
        None => try_fetch_and_cache_remote_cover(&state, &track).await,
    };
    if let Some((bytes, mime)) = cached {
        let mut out = (StatusCode::OK, bytes).into_response();
        if let Ok(hv) = HeaderValue::from_str(&mime) {
            out.headers_mut().insert(header::CONTENT_TYPE, hv);
        }
        out.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=86400"),
        );
        return out;
    }

    fallback_cover()
}

async fn try_auto_match_and_cache(state: &ServerState, track: &TrackRecord) -> String {
    if let Some(lrc) =
        lyric_proxy::auto_match_lyrics(&state.http, &track.title, &track.artist, track.duration)
            .await
    {
        let _ = save_remote_lyrics(&track.id, &lrc, "");
        return lrc;
    }
    if track.source != "kugou" && !track.title.trim().is_empty() {
        let q = if track.artist.trim().is_empty() {
            track.title.trim().to_string()
        } else {
            format!("{} {}", track.title.trim(), track.artist.trim())
        };
        let encoded_q: String = url::form_urlencoded::byte_serialize(q.as_bytes()).collect();
        let search_qs = format!("/online/kugou/search?q={encoded_q}&limit=6");
        if let Ok((st, val)) = sidecar_request(state, Method::GET, &search_qs, None).await {
            if st.is_success() {
                if let Some(tracks) = val.get("tracks").and_then(|v| v.as_array()) {
                    let mut candidates: Vec<(i32, String, String)> = Vec::new();
                    for item in tracks {
                        let cand_title = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
                        let cand_artist = item.get("artist").and_then(|v| v.as_str()).unwrap_or("");
                        let cand_dur = item.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let hash = item
                            .pointer("/meta/hash")
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        if hash.is_empty() {
                            continue;
                        }
                        let score = lyric_proxy::score_candidate(
                            &track.title,
                            &track.artist,
                            track.duration,
                            cand_title,
                            cand_artist,
                            cand_dur,
                        );
                        if score >= 60 {
                            candidates.push((score, hash.to_string(), cand_title.to_string()));
                        }
                    }
                    candidates.sort_by(|a, b| b.0.cmp(&a.0));
                    for (_, hash, cand_title) in candidates.into_iter().take(3) {
                        let lqs = format!(
                            "/online/kugou/lyrics?hash={}&title={}",
                            url::form_urlencoded::byte_serialize(hash.as_bytes()).collect::<String>(),
                            url::form_urlencoded::byte_serialize(cand_title.as_bytes()).collect::<String>()
                        );
                        if let Ok((lst, lval)) = sidecar_request(state, Method::GET, &lqs, None).await {
                            if lst.is_success() {
                                let lrc = lval
                                    .get("lyrics")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .trim()
                                    .to_string();
                                if lyric_proxy::has_usable_lyrics(&lrc) {
                                    let _ = save_remote_lyrics(&track.id, &lrc, "");
                                    return lrc;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    String::new()
}

pub(crate) async fn fetch_online_lyrics(
    state: &ServerState,
    track: &TrackRecord,
) -> (String, String, String, String, String) {
    let (mut lrc, fia) = read_remote_lyrics(&track.id);
    let mut tlyric = String::new();
    let mut rlyric = String::new();
    let mut lxlyric = String::new();
    if lrc.is_empty() {
        let meta = track.meta.clone().unwrap_or_else(|| json!({}));
        let qs = match track.source.as_str() {
            "bodian" => format!(
                "/online/bodian/lyrics?id={}",
                url::form_urlencoded::byte_serialize(
                    meta.get("remoteId").and_then(|v| v.as_str()).unwrap_or("").as_bytes()
                )
                .collect::<String>()
            ),
            "netease" => format!(
                "/online/netease/lyrics?id={}",
                url::form_urlencoded::byte_serialize(
                    meta.get("remoteId").and_then(|v| v.as_str()).unwrap_or("").as_bytes()
                )
                .collect::<String>()
            ),
            "kugou" => format!(
                "/online/kugou/lyrics?hash={}&title={}",
                url::form_urlencoded::byte_serialize(
                    meta.get("hash").and_then(|v| v.as_str()).unwrap_or("").as_bytes()
                )
                .collect::<String>(),
                url::form_urlencoded::byte_serialize(track.title.as_bytes()).collect::<String>()
            ),
            "qq" => format!(
                "/online/qq/lyrics?songmid={}",
                url::form_urlencoded::byte_serialize(
                    meta.get("songmid").and_then(|v| v.as_str()).unwrap_or("").as_bytes()
                )
                .collect::<String>()
            ),
            _ => String::new(),
        };
        if !qs.is_empty() {
            if let Ok((st, val)) = sidecar_request(state, Method::GET, &qs, None).await {
                if st.is_success() {
                    if lrc.is_empty() {
                        lrc = val
                            .get("lyrics")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                    }
                    tlyric = val
                        .get("tlyric")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    rlyric = val
                        .get("rlyric")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                }
            }
        } else if track.source == "lxmusic" {
            if let Ok((st, val)) =
                sidecar_request(state, Method::POST, "/online/lxmusic/lyric", Some(meta)).await
            {
                if st.is_success() {
                    lrc = val
                        .get("lyrics")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    tlyric = val
                        .get("tlyric")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    rlyric = val
                        .get("rlyric")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    lxlyric = val
                        .get("lxlyric")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                }
            }
        }
    }
    if lrc.trim().is_empty() {
        lrc = try_auto_match_and_cache(state, track).await;
    }
    (lrc, tlyric, rlyric, lxlyric, fia)
}

async fn get_track_lyrics(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let (track, nav_cfg) = lookup_track(&state, &id);
    let Some(track) = track else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "lyrics": "", "fia": "" })),
        )
            .into_response();
    };
    if is_online_source(&track.source) {
        let (lrc, tlyric, rlyric, lxlyric, fia) = fetch_online_lyrics(&state, &track).await;
        return (
            StatusCode::OK,
            [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "lyrics": lrc, "tlyric": tlyric, "rlyric": rlyric, "lxlyric": lxlyric, "fia": fia })),
        )
            .into_response();
    }
    if track.source == "navidrome" {
        let (mut lrc, fia) = read_remote_lyrics(&track.id);
        if lrc.is_empty() {
            if let (Some(cfg), Some(remote_id)) = (nav_cfg, track.remote_id.clone()) {
                if let Some(fetched) = navidrome::fetch_lyrics(&state.http, &cfg, &remote_id).await
                {
                    lrc = fetched;
                }
            }
        }
        if lrc.trim().is_empty() {
            lrc = try_auto_match_and_cache(&state, &track).await;
        }
        return (
            StatusCode::OK,
            [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "lyrics": lrc, "fia": fia })),
        )
            .into_response();
    }
    if let Some(fp) = track.file_path.clone() {
        let (mut lyrics, mut fia) = read_local_lyrics(Path::new(&fp));
        if !lyric_proxy::has_usable_lyrics(&lyrics) && fia.trim().is_empty() {
            let (cached_lrc, cached_fia) = read_remote_lyrics(&track.id);
            lyrics = cached_lrc;
            fia = cached_fia;
        }
        if !lyric_proxy::has_usable_lyrics(&lyrics) && fia.trim().is_empty() {
            lyrics = try_auto_match_and_cache(&state, &track).await;
        }
        return (
            StatusCode::OK,
            [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({ "lyrics": lyrics, "fia": fia })),
        )
            .into_response();
    }
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({ "lyrics": "", "fia": "" })),
    )
        .into_response()
}

#[derive(Deserialize)]
struct LyricsReq {
    #[serde(default)]
    lyrics: String,
    #[serde(default)]
    fia: String,
}

async fn save_track_lyrics(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<LyricsReq>,
) -> Response {
    let (track, _) = lookup_track(&state, &id);
    let Some(track) = track else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Track not found" })),
        )
            .into_response();
    };

    let res = if track.source == "navidrome" || is_online_source(&track.source) {
        save_remote_lyrics(&track.id, &req.lyrics, &req.fia)
    } else if let Some(fp) = &track.file_path {
        save_local_lyrics(Path::new(fp), &req.lyrics, &req.fia)
    } else {
        Err("音频路径缺失".to_string())
    };
    if let Err(err) = res {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": err })),
        )
            .into_response();
    }

    {
        let mut store = state.store.lock().unwrap();
        if let Some(t) = store.tracks.iter_mut().find(|x| x.id == id) {
            t.has_lyrics = !req.lyrics.trim().is_empty() || !req.fia.trim().is_empty();
        }
        let _ = save_store(&store);
    }
    (StatusCode::OK, Json(json!({ "ok": true }))).into_response()
}

#[derive(Deserialize)]
struct AlignLyricsReq {
    #[serde(default)]
    lyrics: String,
    #[serde(default)]
    quality: String,
}

async fn align_track_lyrics(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
    body: Option<Json<AlignLyricsReq>>,
) -> Response {
    let (track, _) = lookup_track(&state, &id);
    let Some(track) = track else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "no_track" })),
        )
            .into_response();
    };
    let req = body.map(|b| b.0);
    let mut raw_lyrics = req.as_ref().map(|r| r.lyrics.clone()).unwrap_or_default();
    let audio_quality = req
        .and_then(|r| {
            let q = r.quality.trim().to_string();
            if q.is_empty() { None } else { Some(q) }
        });
    if raw_lyrics.trim().is_empty() {
        raw_lyrics = if track.source == "local" {
            track
                .file_path
                .as_deref()
                .map(|fp| read_local_lyrics(Path::new(fp)).0)
                .unwrap_or_default()
        } else {
            read_remote_lyrics(&track.id).0
        };
    }
    if raw_lyrics.trim().is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "empty" }))).into_response();
    }
    match state.align_manager.start(
        track,
        raw_lyrics,
        state.sidecar_dir.clone(),
        state.store.clone(),
        state.http_local.clone(),
        state.listen_port.load(Ordering::Relaxed),
        audio_quality,
    ) {
        Ok(job) => (StatusCode::OK, Json(json!({ "ok": true, "align_job": job }))).into_response(),
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

async fn align_lyrics_status(State(state): State<ServerState>) -> Response {
    (
        StatusCode::OK,
        Json(json!({ "align_job": state.align_manager.status() })),
    )
        .into_response()
}

async fn align_lyrics_cancel(State(state): State<ServerState>) -> Response {
    let cancelled = state.align_manager.cancel();
    (
        StatusCode::OK,
        Json(json!({ "ok": true, "cancelled": cancelled, "align_job": state.align_manager.status() })),
    )
        .into_response()
}

async fn update_info(State(state): State<ServerState>) -> Response {
    (
        StatusCode::OK,
        Json(json!({
            "current_version": crate::updater::CURRENT_VERSION,
            "download": state.update_manager.status(),
        })),
    )
        .into_response()
}

async fn update_check(State(state): State<ServerState>) -> Response {
    match state.update_manager.check_update().await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": err })),
        )
            .into_response(),
    }
}

async fn update_download(State(state): State<ServerState>) -> Response {
    match state.update_manager.start_download() {
        Ok(status) => (StatusCode::OK, Json(json!({ "ok": true, "download": status }))).into_response(),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": err })),
        )
            .into_response(),
    }
}

async fn update_status(State(state): State<ServerState>) -> Response {
    (
        StatusCode::OK,
        Json(json!({ "download": state.update_manager.status() })),
    )
        .into_response()
}

async fn update_cancel(State(state): State<ServerState>) -> Response {
    let status = state.update_manager.cancel();
    (
        StatusCode::OK,
        Json(json!({ "ok": true, "download": status })),
    )
        .into_response()
}

async fn update_install(State(state): State<ServerState>) -> Response {
    match state.update_manager.install_ready_update() {
        Ok(message) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "message": message, "download": state.update_manager.status() })),
        )
            .into_response(),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": err })),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_and_ext_helpers() {
        assert_eq!(sanitize_filename(r#"Jay: Song/1*?"<>|."#), "Jay_ Song_1______");
        assert_eq!(sanitize_filename("   ...  "), "track");
        assert_eq!(audio_ext_from_response("audio/flac", "https://x/a.mp3"), "flac");
        assert_eq!(audio_ext_from_response("application/octet-stream", "https://x/a.m4a?t=1"), "m4a");
        assert_eq!(audio_ext_from_response("", "https://x/stream"), "mp3");
        assert_eq!(calc_progress_percent(0, None), None);
        assert_eq!(calc_progress_percent(50, Some(0)), None);
        assert_eq!(calc_progress_percent(50, Some(200)), Some(25));
        assert_eq!(calc_progress_percent(250, Some(200)), Some(100));
    }

    #[test]
    fn cover_picker_and_artist_clean() {
        assert_eq!(clean_artist_for_search("本地音乐"), "");
        assert_eq!(clean_artist_for_search("未知歌手"), "");
        assert_eq!(clean_artist_for_search("  任然 "), "任然");
        let a = pick_default_cover_name("t1", "J-Pop精选", "本地音乐", "");
        assert!(a.starts_with("jpop"), "expected jpop cover, got {a}");
        assert_eq!(a, pick_default_cover_name("t1", "J-Pop精选", "本地音乐", ""));
        let b = pick_default_cover_name("t2", "古风战歌", "", "");
        assert!(b.starts_with("guofeng"), "expected guofeng cover, got {b}");
        let c = pick_default_cover_name("t3", "无人之岛", "任然", "");
        assert!(COVER_FALLBACK_ORDER.contains(&c));
    }

    #[test]
    fn local_origin_and_host_guards() {
        assert!(is_allowed_local_host("127.0.0.1:37821"));
        assert!(is_allowed_local_host("localhost:37821"));
        assert!(!is_allowed_local_host("evil.example:37821"));
        assert!(is_allowed_origin("http://127.0.0.1:37821", 37821));
        assert!(is_allowed_origin("tauri://localhost", 37821));
        assert!(!is_allowed_origin("https://evil.example", 37821));
        assert!(!is_allowed_origin("http://127.0.0.1:9999", 37821));
    }

    #[test]
    fn online_source_maps_to_lx_platform() {
        assert_eq!(online_source_to_lx_platform("netease"), Some("wy"));
        assert_eq!(online_source_to_lx_platform("qq"), Some("tx"));
        assert_eq!(online_source_to_lx_platform("kugou"), Some("kg"));
        assert_eq!(online_source_to_lx_platform("bodian"), Some("kw"));
        assert_eq!(online_source_to_lx_platform("lxmusic"), None);
        assert_eq!(online_source_to_lx_platform("local"), None);
    }

    #[test]
    fn storage_subdir_and_preview_duration_helpers() {
        assert_eq!(storage_subdir_name("lxmusic", None), "洛雪下载");
        assert_eq!(storage_subdir_name("netease", None), "在线下载");
        assert_eq!(storage_subdir_name("qq", Some("liked")), "我的收藏");
        assert!(is_likely_preview_duration(240.0, 30.0));
        assert!(is_likely_preview_duration(180.0, 60.0));
        assert!(!is_likely_preview_duration(240.0, 238.0));
        assert!(!is_likely_preview_duration(50.0, 48.0));
    }

    #[test]
    fn audio_stream_mime_and_referer_helpers() {
        assert_eq!(referer_for_url("https://freetyst.nf.migu.cn/a.flac"), Some("https://music.migu.cn/"));
        assert!(is_non_audio_content_type("text/html; charset=utf-8"));
        assert!(is_non_audio_content_type("application/json"));
        assert!(!is_non_audio_content_type("audio/flac"));
        assert_eq!(infer_audio_mime(Some("application/octet-stream"), "https://cdn.example/a.flac?k=1"), Some("audio/flac"));
        assert_eq!(infer_audio_mime(None, "https://cdn.example/a.m4a"), Some("audio/mp4"));
        assert_eq!(infer_audio_mime(Some("audio/mpeg"), "https://cdn.example/a.mp3"), None);
    }

    #[test]
    fn sanitize_filename_guards_windows_reserved_and_trailing_chars() {
        assert_eq!(sanitize_filename("CON"), "_CON");
        assert_eq!(sanitize_filename("nul.txt"), "_nul.txt");
        assert_eq!(sanitize_filename("com1"), "_com1");
        assert_eq!(sanitize_filename("song . . "), "song");
        assert_eq!(sanitize_filename("a/b:c*d"), "a_b_c_d");
    }

    #[test]
    fn extract_lx_direct_target_maps_native_ids() {
        let make = |id: &str, source: &str, meta: Option<serde_json::Value>| TrackRecord {
            id: id.to_string(),
            source: source.to_string(),
            title: "t".to_string(),
            artist: "a".to_string(),
            album: String::new(),
            duration: 180.0,
            file_path: None,
            folder_root: None,
            remote_id: None,
            cover_art_id: None,
            cover_url: None,
            meta,
            audio: None,
            has_lyrics: false,
        };
        assert_eq!(
            extract_lx_direct_target(&make("qq:001abc", "qq", Some(json!({ "songmid": "001abc", "songid": 99 })))),
            Some(("tx", "001abc".to_string(), "99".to_string()))
        );
        assert_eq!(
            extract_lx_direct_target(&make("netease:123456", "netease", None)),
            Some(("wy", "123456".to_string(), String::new()))
        );
        assert_eq!(
            extract_lx_direct_target(&make("netease:not-digits", "netease", None)),
            None
        );
        let hash = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";
        assert_eq!(
            extract_lx_direct_target(&make(&format!("kugou:{}", hash.to_uppercase()), "kugou", None)),
            Some(("kg", hash.to_string(), String::new()))
        );
        assert_eq!(extract_lx_direct_target(&make("kugou:short", "kugou", None)), None);
        assert_eq!(
            extract_lx_direct_target(&make("bodian:123", "bodian", None)),
            Some(("kw", "123".to_string(), String::new()))
        );
        assert_eq!(
            extract_lx_direct_target(&make("bodian:abc", "bodian", Some(json!({ "remoteId": "456" })))),
            Some(("kw", "456".to_string(), String::new()))
        );
        assert_eq!(
            extract_lx_direct_target(&make("bodian:x", "bodian", Some(json!({ "rid": "MUSIC_7890" })))),
            Some(("kw", "7890".to_string(), String::new()))
        );
        assert_eq!(
            extract_lx_direct_target(&make("netease_hash", "netease", Some(json!({ "remoteId": "654321" })))),
            Some(("wy", "654321".to_string(), String::new()))
        );
        assert_eq!(extract_lx_direct_target(&make("bodian:not-digits", "bodian", None)), None);
        assert!(is_online_source("audius"));
        assert!(valid_provider("jamendo"));
        assert!(is_online_source("archive"));
        assert_eq!(referer_for_url("https://www.jamendo.com/api/tracks"), Some("https://www.jamendo.com/"));
    }

    #[test]
    fn parse_aggregate_sources_and_limit_rules() {
        let (defaults, skipped) = parse_aggregate_sources(None);
        assert!(skipped.is_empty());
        assert!(defaults.contains(&"kugou".to_string()));
        assert!(defaults.contains(&"qq".to_string()));
        assert!(defaults.contains(&"bodian".to_string()));
        assert!(defaults.contains(&"netease".to_string()));
        assert!(defaults.contains(&"audius".to_string()));
        assert!(!defaults.contains(&"archive".to_string()));

        let (blank, _) = parse_aggregate_sources(Some("   "));
        assert_eq!(blank, defaults);

        let (valid, skipped) = parse_aggregate_sources(Some("QQ, qq, archive, unknown_x, , unknown_x"));
        assert_eq!(valid, vec!["qq".to_string(), "archive".to_string()]);
        assert_eq!(skipped, vec!["unknown_x".to_string()]);

        assert_eq!(parse_aggregate_limit(None), 20);
        assert_eq!(parse_aggregate_limit(Some("0")), 1);
        assert_eq!(parse_aggregate_limit(Some("999")), 50);
        assert_eq!(parse_aggregate_limit(Some("12")), 12);
        assert_eq!(parse_aggregate_limit(Some("bad")), 20);
    }

    fn make_test_server_state() -> ServerState {
        let tmp = std::env::temp_dir().join("yoyo-music-agg-test");
        ServerState {
            frontend_dir: tmp.clone(),
            immersive_dir: tmp.clone(),
            sidecar_dir: tmp,
            store: Arc::new(Mutex::new(LibraryStore::default())),
            online_tracks: Arc::new(Mutex::new(HashMap::new())),
            online_audio_cache: Arc::new(Mutex::new(HashMap::new())),
            resolving_status: Arc::new(Mutex::new(HashMap::new())),
            last_audio_error: Arc::new(Mutex::new(HashMap::new())),
            cover_miss_cache: Arc::new(Mutex::new(HashMap::new())),
            cover_search_sem: Arc::new(Semaphore::new(1)),
            sidecar: Arc::new(Mutex::new(None)),
            sidecar_restart_lock: Arc::new(tokio::sync::Mutex::new(())),
            listen_port: Arc::new(AtomicU16::new(0)),
            align_manager: AlignManager::new(),
            update_manager: UpdateManager::new(),
            download_manager: Arc::new(DownloadManager::default()),
            public_mirror: Arc::new(PublicMirrorState::default()),
            http: reqwest::Client::new(),
            http_local: reqwest::Client::new(),
            http_insecure: reqwest::Client::new(),
        }
    }

    fn parse_sse_events(raw: &str) -> Vec<(String, Value)> {
        let mut events = Vec::new();
        for block in raw.split("\n\n") {
            let mut ev = String::new();
            let mut data = String::new();
            for line in block.lines() {
                if let Some(rest) = line.strip_prefix("event: ") {
                    ev = rest.trim().to_string();
                } else if let Some(rest) = line.strip_prefix("data: ") {
                    data = rest.trim().to_string();
                }
            }
            if !ev.is_empty() && !data.is_empty() {
                events.push((ev, serde_json::from_str(&data).unwrap()));
            }
        }
        events
    }

    #[tokio::test]
    async fn aggregate_search_streams_fastest_first_handles_timeout_and_registers_tracks() {
        let state = make_test_server_state();
        let (mut writer, mut reader) = tokio::io::duplex(64 * 1024);
        let state_task = state.clone();
        let handle = tokio::spawn(async move {
            stream_aggregate_search(
                &state_task,
                AggregateSearchSpec {
                    q: "sky",
                    limit: 10,
                    sources: vec!["slow".to_string(), "fast".to_string(), "hang".to_string(), "fail".to_string()],
                    skipped: vec!["bogus".to_string()],
                    timeout_dur: Duration::from_millis(200),
                },
                &mut writer,
                |src| async move {
                    match src.as_str() {
                        "fast" => Ok(json!({
                            "tracks": [{
                                "id": "audius:fast-1",
                                "source": "audius",
                                "title": "Fast Song",
                                "artist": "A",
                                "album": "",
                                "duration": 120.0,
                                "has_lyrics": false
                            }]
                        })),
                        "slow" => {
                            tokio::time::sleep(Duration::from_millis(80)).await;
                            Ok(json!({
                                "tracks": [{
                                    "id": "5sing:slow-1",
                                    "source": "5sing",
                                    "title": "Slow Song",
                                    "artist": "B",
                                    "album": "",
                                    "duration": 150.0,
                                    "has_lyrics": false
                                }]
                            }))
                        }
                        "hang" => {
                            tokio::time::sleep(Duration::from_millis(1000)).await;
                            Ok(json!({ "tracks": [] }))
                        }
                        _ => Err("upstream boom".to_string()),
                    }
                },
            )
            .await;
        });

        let mut buf = Vec::new();
        reader.read_to_end(&mut buf).await.unwrap();
        handle.await.unwrap();
        let text = String::from_utf8(buf).unwrap();
        let events = parse_sse_events(&text);

        assert_eq!(events.first().unwrap().0, "start");
        assert_eq!(events.first().unwrap().1["skipped"], json!(["bogus"]));
        assert_eq!(events.last().unwrap().0, "done");
        assert_eq!(events.last().unwrap().1["succeeded"], json!(2));
        assert_eq!(events.last().unwrap().1["failed"], json!(2));
        assert_eq!(events.last().unwrap().1["totalTracks"], json!(2));

        let result_sources: Vec<&str> = events
            .iter()
            .filter(|(ev, _)| ev == "result")
            .map(|(_, val)| val["source"].as_str().unwrap())
            .collect();
        assert_eq!(result_sources, vec!["fast", "slow"]);

        let hang_err = events
            .iter()
            .find(|(ev, val)| ev == "source_error" && val["source"] == "hang")
            .unwrap();
        assert_eq!(hang_err.1["timeout"], json!(true));

        let fail_err = events
            .iter()
            .find(|(ev, val)| ev == "source_error" && val["source"] == "fail")
            .unwrap();
        assert_eq!(fail_err.1["timeout"], json!(false));
        assert_eq!(fail_err.1["error"], json!("upstream boom"));

        let registered = state.online_tracks.lock().unwrap();
        assert!(registered.contains_key("audius:fast-1"));
        assert!(registered.contains_key("5sing:slow-1"));
    }
}
