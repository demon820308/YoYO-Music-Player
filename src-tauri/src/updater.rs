use base64::Engine as _;
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;

use crate::library::app_data_dir;

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const REPO_OWNER: &str = "demon820308";
const REPO_NAME: &str = "YoYO-Music-Player";
const MANIFEST_BRANCH: &str = "update-manifest";

/// Build-time Ed25519 public key (raw 32 bytes, base64).
/// CI derives this automatically from `secrets.YOYO_UPDATE_SIGNING_KEY`.
const BUILD_PUBLIC_KEY_B64: Option<&str> = option_env!("YOYO_UPDATE_PUBLIC_KEY");

const DOWNLOAD_MIRRORS: &[(&str, Option<&str>)] = &[
    ("国内加速节点 1 (gh-proxy)", Some("https://gh-proxy.com/")),
    ("国内加速节点 2 (ghfast)", Some("https://ghfast.top/")),
    ("国内加速节点 3 (ghproxy)", Some("https://ghproxy.net/")),
    ("GitHub 直连", None),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateAsset {
    pub name: String,
    #[serde(default)]
    pub size: u64,
    pub sha256: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateManifest {
    pub version: String,
    #[serde(default)]
    pub pub_date: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub release_url: String,
    #[serde(default)]
    pub assets: HashMap<String, UpdateAsset>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub notes: String,
    pub pub_date: String,
    pub release_url: String,
    pub source_label: String,
    pub asset_key: String,
    pub is_portable: bool,
    pub asset: Option<UpdateAsset>,
    pub signature_configured: bool,
    pub signature_verified: bool,
    pub fallback_download_urls: Vec<DownloadLink>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DownloadLink {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateDownloadStatus {
    pub stage: String, // idle | downloading | verifying | ready | installing | error | cancelled
    pub version: String,
    pub asset_name: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub speed_bps: u64,
    pub source_label: String,
    pub file_path: String,
    pub is_portable: bool,
    pub error: String,
}

impl Default for UpdateDownloadStatus {
    fn default() -> Self {
        Self {
            stage: "idle".to_string(),
            version: String::new(),
            asset_name: String::new(),
            downloaded_bytes: 0,
            total_bytes: 0,
            percent: 0.0,
            speed_bps: 0,
            source_label: String::new(),
            file_path: String::new(),
            is_portable: false,
            error: String::new(),
        }
    }
}

#[derive(Debug, Clone)]
struct VerifiedCandidate {
    version: String,
    asset: UpdateAsset,
    is_portable: bool,
}

#[derive(Clone)]
pub struct UpdateManager {
    status: Arc<Mutex<UpdateDownloadStatus>>,
    cancel_flag: Arc<AtomicBool>,
    verified_candidate: Arc<Mutex<Option<VerifiedCandidate>>>,
    ready_file: Arc<Mutex<Option<(PathBuf, bool)>>>,
}

impl UpdateManager {
    pub fn new() -> Self {
        Self {
            status: Arc::new(Mutex::new(UpdateDownloadStatus::default())),
            cancel_flag: Arc::new(AtomicBool::new(false)),
            verified_candidate: Arc::new(Mutex::new(None)),
            ready_file: Arc::new(Mutex::new(None)),
        }
    }

    pub fn status(&self) -> UpdateDownloadStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn cancel(&self) -> UpdateDownloadStatus {
        self.cancel_flag.store(true, Ordering::SeqCst);
        let mut st = self.status.lock().unwrap();
        if st.stage == "downloading" || st.stage == "verifying" {
            st.stage = "cancelled".to_string();
            st.speed_bps = 0;
            st.error = "已取消下载".to_string();
        }
        st.clone()
    }

    pub async fn check_update(&self) -> Result<UpdateCheckResult, String> {
        let pubkey_b64 = configured_public_key();
        let signature_configured = !pubkey_b64.is_empty();

        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(8))
            .user_agent(format!("YoYO-Music/{CURRENT_VERSION}"))
            .build()
            .map_err(|e| format!("初始化更新检查客户端失败: {e}"))?;

        let sources = manifest_sources();
        let mut set = tokio::task::JoinSet::new();

        for (label, json_url, sig_url) in sources {
            let client = client.clone();
            let pubkey_b64 = pubkey_b64.clone();
            set.spawn(async move {
                fetch_manifest_from_source(&client, &label, &json_url, &sig_url, &pubkey_b64).await
            });
        }

        let mut last_err = String::from("所有更新源均连接失败");
        let mut winner: Option<(UpdateManifest, String, bool)> = None;

        while let Some(joined) = set.join_next().await {
            match joined {
                Ok(Ok(res)) => {
                    winner = Some(res);
                    set.abort_all();
                    break;
                }
                Ok(Err(e)) => {
                    last_err = e;
                }
                Err(e) => {
                    last_err = format!("更新源任务异常: {e}");
                }
            }
        }

        let (manifest, source_label, signature_verified) = winner.ok_or(last_err)?;

        let (asset_key, is_portable) = detect_platform_asset();
        let asset = manifest.assets.get(&asset_key).cloned().or_else(|| {
            // Fallback for Windows if only one bundle variant is present.
            if cfg!(target_os = "windows") {
                manifest
                    .assets
                    .get("windows-x64-nsis")
                    .or_else(|| manifest.assets.get("windows-x64-portable"))
                    .cloned()
            } else {
                None
            }
        });

        let has_update = is_newer_version(CURRENT_VERSION, &manifest.version);
        let release_url = if manifest.release_url.trim().is_empty() {
            format!(
                "https://github.com/{REPO_OWNER}/{REPO_NAME}/releases/tag/v{}",
                manifest.version.trim_start_matches('v')
            )
        } else {
            manifest.release_url.clone()
        };

        let fallback_download_urls = asset
            .as_ref()
            .map(|a| build_download_links(&a.url))
            .unwrap_or_default();

        if has_update && signature_verified {
            if let Some(ref a) = asset {
                *self.verified_candidate.lock().unwrap() = Some(VerifiedCandidate {
                    version: manifest.version.clone(),
                    asset: a.clone(),
                    is_portable: is_portable || a.name.to_ascii_lowercase().ends_with(".zip"),
                });
            }
        } else {
            *self.verified_candidate.lock().unwrap() = None;
        }

        Ok(UpdateCheckResult {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: manifest.version,
            has_update,
            notes: manifest.notes,
            pub_date: manifest.pub_date,
            release_url,
            source_label,
            asset_key,
            is_portable,
            asset,
            signature_configured,
            signature_verified,
            fallback_download_urls,
        })
    }

    pub fn start_download(&self) -> Result<UpdateDownloadStatus, String> {
        {
            let st = self.status.lock().unwrap();
            if st.stage == "downloading" || st.stage == "verifying" {
                return Ok(st.clone());
            }
        }

        let candidate = self
            .verified_candidate
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| {
                if configured_public_key().is_empty() {
                    "当前安装包未内置更新签名公钥，已拒绝自动下载安装（请点击下方链接前往浏览器手动下载）".to_string()
                } else {
                    "没有已通过签名验证的可下载更新，请先重新检查更新".to_string()
                }
            })?;

        validate_safe_filename(&candidate.asset.name)?;
        validate_sha256_hex(&candidate.asset.sha256)?;

        self.cancel_flag.store(false, Ordering::SeqCst);
        *self.ready_file.lock().unwrap() = None;

        let init_status = UpdateDownloadStatus {
            stage: "downloading".to_string(),
            version: candidate.version.clone(),
            asset_name: candidate.asset.name.clone(),
            downloaded_bytes: 0,
            total_bytes: candidate.asset.size,
            percent: 0.0,
            speed_bps: 0,
            source_label: "正在连接国内加速节点...".to_string(),
            file_path: String::new(),
            is_portable: candidate.is_portable,
            error: String::new(),
        };
        *self.status.lock().unwrap() = init_status.clone();

        let manager = self.clone();
        tokio::spawn(async move {
            manager.run_download_task(candidate).await;
        });

        Ok(init_status)
    }

    async fn run_download_task(&self, candidate: VerifiedCandidate) {
        let updates_dir = app_data_dir().join("updates");
        if let Err(e) = std::fs::create_dir_all(&updates_dir) {
            self.set_error(format!("创建更新缓存目录失败: {e}"));
            return;
        }

        let final_path = updates_dir.join(&candidate.asset.name);
        let part_path = updates_dir.join(format!("{}.part", candidate.asset.name));

        // Reuse already downloaded file only if its SHA-256 matches the signed manifest.
        if final_path.exists() {
            {
                let mut st = self.status.lock().unwrap();
                st.stage = "verifying".to_string();
                st.source_label = "本地缓存命中，正在校验 SHA-256...".to_string();
            }
            if let Ok(hash) = hash_file_sha256(&final_path) {
                if hash.eq_ignore_ascii_case(&candidate.asset.sha256) {
                    let size = std::fs::metadata(&final_path).map(|m| m.len()).unwrap_or(candidate.asset.size);
                    *self.ready_file.lock().unwrap() = Some((final_path.clone(), candidate.is_portable));
                    let mut st = self.status.lock().unwrap();
                    st.stage = "ready".to_string();
                    st.downloaded_bytes = size;
                    st.total_bytes = size;
                    st.percent = 100.0;
                    st.speed_bps = 0;
                    st.source_label = "本地缓存校验通过".to_string();
                    st.file_path = final_path.to_string_lossy().to_string();
                    st.error.clear();
                    return;
                }
            }
            let _ = std::fs::remove_file(&final_path);
        }

        let client = match reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(25))
            .user_agent(format!("YoYO-Music/{CURRENT_VERSION}"))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                self.set_error(format!("初始化下载客户端失败: {e}"));
                return;
            }
        };

        let links = build_download_links(&candidate.asset.url);
        let mut last_error = String::from("所有下载节点均失败");

        for link in links {
            if self.cancel_flag.load(Ordering::SeqCst) {
                let _ = std::fs::remove_file(&part_path);
                return;
            }

            {
                let mut st = self.status.lock().unwrap();
                st.stage = "downloading".to_string();
                st.downloaded_bytes = 0;
                st.total_bytes = candidate.asset.size;
                st.percent = 0.0;
                st.speed_bps = 0;
                st.source_label = link.label.clone();
                st.error.clear();
            }

            match self
                .download_from_single_url(&client, &link.url, &part_path, &candidate.asset)
                .await
            {
                Ok(actual_sha) => {
                    if self.cancel_flag.load(Ordering::SeqCst) {
                        let _ = std::fs::remove_file(&part_path);
                        return;
                    }
                    {
                        let mut st = self.status.lock().unwrap();
                        st.stage = "verifying".to_string();
                        st.speed_bps = 0;
                    }
                    if !actual_sha.eq_ignore_ascii_case(&candidate.asset.sha256) {
                        let _ = std::fs::remove_file(&part_path);
                        last_error = format!(
                            "{} SHA-256 校验失败，已自动丢弃并切换下一个节点",
                            link.label
                        );
                        continue;
                    }

                    if final_path.exists() {
                        let _ = std::fs::remove_file(&final_path);
                    }
                    if let Err(e) = std::fs::rename(&part_path, &final_path) {
                        let _ = std::fs::remove_file(&part_path);
                        self.set_error(format!("保存安装包失败: {e}"));
                        return;
                    }

                    #[cfg(target_os = "linux")]
                    if candidate.asset.name.to_ascii_lowercase().ends_with(".appimage") {
                        use std::os::unix::fs::PermissionsExt;
                        if let Ok(meta) = std::fs::metadata(&final_path) {
                            let mut perms = meta.permissions();
                            perms.set_mode(0o755);
                            let _ = std::fs::set_permissions(&final_path, perms);
                        }
                    }

                    let final_size = std::fs::metadata(&final_path)
                        .map(|m| m.len())
                        .unwrap_or(candidate.asset.size);
                    *self.ready_file.lock().unwrap() = Some((final_path.clone(), candidate.is_portable));
                    let mut st = self.status.lock().unwrap();
                    st.stage = "ready".to_string();
                    st.downloaded_bytes = final_size;
                    st.total_bytes = final_size;
                    st.percent = 100.0;
                    st.speed_bps = 0;
                    st.file_path = final_path.to_string_lossy().to_string();
                    st.error.clear();
                    return;
                }
                Err(err) => {
                    let _ = std::fs::remove_file(&part_path);
                    if self.cancel_flag.load(Ordering::SeqCst) {
                        return;
                    }
                    last_error = format!("{} 失败: {}", link.label, err);
                }
            }
        }

        self.set_error(last_error);
    }

    async fn download_from_single_url(
        &self,
        client: &reqwest::Client,
        url: &str,
        part_path: &Path,
        asset: &UpdateAsset,
    ) -> Result<String, String> {
        let mut resp = client
            .get(url)
            .send()
            .await
            .map_err(|e| format!("连接超时或被重置: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("HTTP {}", resp.status().as_u16()));
        }

        let total = resp.content_length().unwrap_or(asset.size);
        {
            let mut st = self.status.lock().unwrap();
            if total > 0 {
                st.total_bytes = total;
            }
        }

        let mut file = tokio::fs::File::create(part_path)
            .await
            .map_err(|e| format!("创建临时文件失败: {e}"))?;
        let mut hasher = Sha256::new();
        let mut downloaded: u64 = 0;
        let started = Instant::now();
        let mut last_tick = Instant::now();
        let mut tick_bytes: u64 = 0;

        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| format!("读取下载流中断: {e}"))?
        {
            if self.cancel_flag.load(Ordering::SeqCst) {
                return Err("cancelled".to_string());
            }
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("写入磁盘失败: {e}"))?;
            hasher.update(&chunk);
            let n = chunk.len() as u64;
            downloaded += n;
            tick_bytes += n;

            let now = Instant::now();
            if now.duration_since(last_tick) >= Duration::from_millis(200) || (total > 0 && downloaded >= total) {
                let elapsed_ms = now.duration_since(last_tick).as_millis().max(1) as u64;
                let speed = if elapsed_ms >= 150 {
                    tick_bytes.saturating_mul(1000) / elapsed_ms
                } else {
                    let total_ms = now.duration_since(started).as_millis().max(1) as u64;
                    downloaded.saturating_mul(1000) / total_ms
                };
                let pct = if total > 0 {
                    ((downloaded as f64 / total as f64) * 100.0).min(100.0)
                } else {
                    0.0
                };
                let mut st = self.status.lock().unwrap();
                st.downloaded_bytes = downloaded;
                if total > 0 {
                    st.total_bytes = total;
                }
                st.percent = (pct * 10.0).round() / 10.0;
                st.speed_bps = speed;
                last_tick = now;
                tick_bytes = 0;
            }
        }

        file.flush()
            .await
            .map_err(|e| format!("刷新磁盘缓存失败: {e}"))?;
        drop(file);

        Ok(bytes_to_hex(&hasher.finalize()))
    }

    pub fn install_ready_update(&self) -> Result<String, String> {
        let (path, is_portable) = self
            .ready_file
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| "尚未有校验通过的安装包可供安装".to_string())?;

        if !path.exists() {
            return Err("安装包文件已被移动或删除，请重新下载".to_string());
        }

        {
            let mut st = self.status.lock().unwrap();
            st.stage = "installing".to_string();
        }

        launch_installer(&path, is_portable)
    }

    fn set_error(&self, msg: String) {
        let mut st = self.status.lock().unwrap();
        st.stage = "error".to_string();
        st.speed_bps = 0;
        st.error = msg;
    }
}

fn configured_public_key() -> String {
    BUILD_PUBLIC_KEY_B64
        .unwrap_or("")
        .trim()
        .to_string()
}

fn manifest_sources() -> Vec<(String, String, String)> {
    let gh_base = format!(
        "https://github.com/{REPO_OWNER}/{REPO_NAME}/releases/latest/download"
    );
    let jsd_base = format!(
        "https://cdn.jsdelivr.net/gh/{REPO_OWNER}/{REPO_NAME}@{MANIFEST_BRANCH}"
    );
    let fastly_base = format!(
        "https://fastly.jsdelivr.net/gh/{REPO_OWNER}/{REPO_NAME}@{MANIFEST_BRANCH}"
    );
    vec![
        (
            "jsDelivr 国内 CDN".to_string(),
            format!("{jsd_base}/latest.json"),
            format!("{jsd_base}/latest.json.sig"),
        ),
        (
            "jsDelivr Fastly CDN".to_string(),
            format!("{fastly_base}/latest.json"),
            format!("{fastly_base}/latest.json.sig"),
        ),
        (
            "国内加速镜像 (gh-proxy)".to_string(),
            format!("https://gh-proxy.com/{gh_base}/latest.json"),
            format!("https://gh-proxy.com/{gh_base}/latest.json.sig"),
        ),
        (
            "GitHub Releases 直连".to_string(),
            format!("{gh_base}/latest.json"),
            format!("{gh_base}/latest.json.sig"),
        ),
    ]
}

async fn fetch_manifest_from_source(
    client: &reqwest::Client,
    label: &str,
    json_url: &str,
    sig_url: &str,
    pubkey_b64: &str,
) -> Result<(UpdateManifest, String, bool), String> {
    let json_resp = client
        .get(json_url)
        .send()
        .await
        .map_err(|e| format!("{label} 请求失败: {e}"))?;
    if !json_resp.status().is_success() {
        return Err(format!("{label} 返回 HTTP {}", json_resp.status().as_u16()));
    }
    let json_bytes = json_resp
        .bytes()
        .await
        .map_err(|e| format!("{label} 读取失败: {e}"))?;

    let manifest: UpdateManifest = serde_json::from_slice(&json_bytes)
        .map_err(|e| format!("{label} JSON 解析失败: {e}"))?;

    if manifest.version.trim().is_empty() {
        return Err(format!("{label} 返回空版本号"));
    }

    let signature_verified = if !pubkey_b64.is_empty() {
        let sig_resp = client
            .get(sig_url)
            .send()
            .await
            .map_err(|e| format!("{label} 获取签名失败: {e}"))?;
        if !sig_resp.status().is_success() {
            return Err(format!("{label} 签名文件 HTTP {}", sig_resp.status().as_u16()));
        }
        let sig_text = sig_resp
            .text()
            .await
            .map_err(|e| format!("{label} 读取签名失败: {e}"))?;
        verify_ed25519_signature(&json_bytes, sig_text.trim(), pubkey_b64)
            .map_err(|e| format!("{label} 签名校验失败: {e}"))?;
        true
    } else {
        false
    };

    Ok((manifest, label.to_string(), signature_verified))
}

pub fn verify_ed25519_signature(
    payload: &[u8],
    sig_b64: &str,
    pubkey_b64: &str,
) -> Result<(), String> {
    let pk_bytes = base64::engine::general_purpose::STANDARD
        .decode(pubkey_b64.trim())
        .map_err(|e| format!("公钥 Base64 格式错误: {e}"))?;
    let pk_arr: [u8; 32] = pk_bytes
        .try_into()
        .map_err(|_| "公钥长度必须为 32 字节".to_string())?;
    let verifying_key =
        VerifyingKey::from_bytes(&pk_arr).map_err(|e| format!("无效 Ed25519 公钥: {e}"))?;

    let sig_bytes = base64::engine::general_purpose::STANDARD
        .decode(sig_b64.trim())
        .map_err(|e| format!("签名 Base64 格式错误: {e}"))?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| "签名长度必须为 64 字节".to_string())?;
    let signature = Signature::from_bytes(&sig_arr);

    verifying_key
        .verify_strict(payload, &signature)
        .map_err(|_| "Ed25519 签名不匹配，文件内容可能已被篡改".to_string())
}

pub(crate) fn build_download_links(original_url: &str) -> Vec<DownloadLink> {
    DOWNLOAD_MIRRORS
        .iter()
        .map(|(label, prefix)| {
            let url = match prefix {
                Some(p) => format!("{p}{original_url}"),
                None => original_url.to_string(),
            };
            DownloadLink {
                label: (*label).to_string(),
                url,
            }
        })
        .collect()
}

fn detect_platform_asset() -> (String, bool) {
    #[cfg(target_os = "windows")]
    {
        // NSIS installer places uninstall.exe beside the main binary; portable zip bundles assets/immersive without uninstall.exe.
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()));
        if let Some(dir) = exe_dir {
            if dir.join("uninstall.exe").exists() {
                return ("windows-x64-nsis".to_string(), false);
            }
            if dir.join("assets").join("immersive").is_dir() {
                return ("windows-x64-portable".to_string(), true);
            }
        }
        ("windows-x64-nsis".to_string(), false)
    }

    #[cfg(target_os = "macos")]
    {
        ("macos-arm64-dmg".to_string(), false)
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if std::env::var_os("APPIMAGE").is_some() {
            ("linux-x64-appimage".to_string(), false)
        } else {
            ("linux-x64-deb".to_string(), false)
        }
    }
}

fn launch_installer(path: &Path, is_portable: bool) -> Result<String, String> {
    let lower = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    #[cfg(target_os = "windows")]
    {
        if is_portable || lower.ends_with(".zip") {
            std::process::Command::new("explorer.exe")
                .arg(format!("/select,{}", path.display()))
                .spawn()
                .map_err(|e| format!("打开下载目录失败: {e}"))?;
            return Ok("便携版压缩包校验通过，已在资源管理器中选中，请解压覆盖使用".to_string());
        }
        std::process::Command::new(path)
            .spawn()
            .map_err(|e| format!("启动安装程序失败: {e}"))?;
        return Ok("校验通过，已启动安装程序，请按向导完成更新".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        let _ = (is_portable, lower);
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("打开安装包失败: {e}"))?;
        return Ok("校验通过，已打开 DMG 镜像，请拖入应用程序完成更新".to_string());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = is_portable;
        let target = if lower.ends_with(".appimage") {
            path.parent().unwrap_or(path)
        } else {
            path
        };
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("打开安装包失败: {e}"))?;
        return Ok("校验通过，已打开安装包所在位置".to_string());
    }
}

pub fn validate_safe_filename(name: &str) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.starts_with('.')
    {
        return Err(format!("非法安装包文件名: {name}"));
    }
    Ok(())
}

pub fn validate_sha256_hex(hex: &str) -> Result<(), String> {
    let h = hex.trim();
    if h.len() != 64 || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("更新清单缺少合法的 SHA-256 校验值".to_string());
    }
    Ok(())
}

fn hash_file_sha256(path: &Path) -> Result<String, String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(bytes_to_hex(&hasher.finalize()))
}

pub(crate) fn bytes_to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    let Some((c_core, c_pre)) = parse_semver(current) else {
        return false;
    };
    let Some((n_core, n_pre)) = parse_semver(candidate) else {
        return false;
    };
    if n_core != c_core {
        return n_core > c_core;
    }
    match (c_pre, n_pre) {
        (Some(_), None) => true,
        (None, Some(_)) => false,
        (Some(a), Some(b)) => b > a,
        (None, None) => false,
    }
}

fn parse_semver(raw: &str) -> Option<([u64; 3], Option<String>)> {
    let s = raw.trim().trim_start_matches(['v', 'V']);
    let s = s.split('+').next()?;
    let (core, pre) = match s.split_once('-') {
        Some((c, p)) => (c, Some(p.to_string())),
        None => (s, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some(([major, minor, patch], pre))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn semver_comparison_handles_prefixes_and_prerelease() {
        assert!(is_newer_version("0.1.4", "0.1.5"));
        assert!(is_newer_version("v0.1.4", "v0.2.0"));
        assert!(is_newer_version("0.1.4-beta.1", "0.1.4"));
        assert!(!is_newer_version("0.1.4", "0.1.4"));
        assert!(!is_newer_version("0.1.5", "0.1.4"));
        assert!(!is_newer_version("0.1.4", "0.1.4-rc.1"));
    }

    #[test]
    fn ed25519_verification_rejects_tampering() {
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let pk_b64 = base64::engine::general_purpose::STANDARD.encode(sk.verifying_key().to_bytes());
        let payload = br#"{"version":"0.1.5","notes":"test"}"#;
        let sig = sk.sign(payload);
        let sig_b64 = base64::engine::general_purpose::STANDARD.encode(sig.to_bytes());

        assert!(verify_ed25519_signature(payload, &sig_b64, &pk_b64).is_ok());

        let tampered = br#"{"version":"0.1.6","notes":"test"}"#;
        assert!(verify_ed25519_signature(tampered, &sig_b64, &pk_b64).is_err());
    }

    #[test]
    fn filename_and_sha_validation_blocks_traversal() {
        assert!(validate_safe_filename("YoYO-Music_0.1.5_x64-setup.exe").is_ok());
        assert!(validate_safe_filename("../evil.exe").is_err());
        assert!(validate_safe_filename("a/b.exe").is_err());
        assert!(validate_sha256_hex("a".repeat(64).as_str()).is_ok());
        assert!(validate_sha256_hex("short").is_err());
    }
}
