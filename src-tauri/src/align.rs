use ort::session::Session;
use ort::value::Tensor;
use pinyin::ToPinyin;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use crate::library::{
    app_data_dir, save_local_lyrics, save_remote_lyrics, save_store, LibraryStore, TrackRecord,
};
use crate::sidecar::strip_verbatim_prefix;

const SAMPLE_RATE: u32 = 16_000;
const CHUNK_SECONDS: usize = 30;
const MODEL_FILENAME: &str = "mms_fa_int8.onnx";
const MODEL_DOWNLOAD_URL: &str =
    "https://github.com/demon820308/YoYO-Music-Player/releases/download/models-v1/mms_fa_int8.onnx";
const MODEL_SIZE_BYTES: u64 = 317_371_984;
const MODEL_SHA256: &str = "3539321af3745f6d7baaa604d5f24da4cfb00055fab4fcbed80763e2e02be411";
const DEFAULT_LABELS: [&str; 28] = [
    "-", "a", "i", "e", "n", "o", "u", "t", "s", "r", "m", "k", "l", "d", "g", "h", "y", "b", "p",
    "w", "c", "v", "j", "z", "f", "'", "q", "x",
];

#[derive(Debug, Clone, Serialize)]
pub struct AlignJobState {
    pub active: bool,
    pub track_id: String,
    pub device_mode: String,
    pub stage: String,
    pub error: String,
    pub download_percent: f64,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub source_label: String,
}

impl Default for AlignJobState {
    fn default() -> Self {
        Self {
            active: false,
            track_id: String::new(),
            device_mode: String::new(),
            stage: "idle".to_string(),
            error: String::new(),
            download_percent: 0.0,
            downloaded_bytes: 0,
            total_bytes: 0,
            source_label: String::new(),
        }
    }
}

struct AlignInner {
    state: AlignJobState,
    cancelled: Arc<AtomicBool>,
}

#[derive(Clone)]
pub struct AlignManager {
    inner: Arc<Mutex<AlignInner>>,
}

impl AlignManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(AlignInner {
                state: AlignJobState::default(),
                cancelled: Arc::new(AtomicBool::new(false)),
            })),
        }
    }

    pub fn status(&self) -> AlignJobState {
        self.inner.lock().unwrap().state.clone()
    }

    pub fn cancel(&self) -> bool {
        let mut guard = self.inner.lock().unwrap();
        if !guard.state.active {
            return false;
        }
        guard.cancelled.store(true, Ordering::SeqCst);
        guard.state.stage = "cancelling".to_string();
        true
    }

    pub fn start(
        &self,
        track: TrackRecord,
        raw_lyrics: String,
        sidecar_dir: PathBuf,
        store: Arc<Mutex<LibraryStore>>,
        http: reqwest::Client,
        listen_port: u16,
        audio_quality: Option<String>,
    ) -> Result<AlignJobState, String> {
        if raw_lyrics.trim().is_empty() {
            return Err("empty".to_string());
        }
        let existing_model = find_model(&sidecar_dir);
        let initial_stage = if existing_model.is_some() {
            "aligning"
        } else {
            "downloading"
        };

        let cancel_flag = Arc::new(AtomicBool::new(false));
        let snapshot = {
            let mut guard = self.inner.lock().unwrap();
            if guard.state.active {
                return Err("已有自动对齐任务正在运行".to_string());
            }
            guard.cancelled = cancel_flag.clone();
            guard.state = AlignJobState {
                active: true,
                track_id: track.id.clone(),
                device_mode: "onnx-cpu".to_string(),
                stage: initial_stage.to_string(),
                error: String::new(),
                download_percent: 0.0,
                downloaded_bytes: 0,
                total_bytes: if existing_model.is_some() {
                    0
                } else {
                    MODEL_SIZE_BYTES
                },
                source_label: String::new(),
            };
            guard.state.clone()
        };

        let mgr = self.clone();
        tokio::spawn(async move {
            let model_path = match existing_model {
                Some(p) => p,
                None => match download_model_with_mirrors(&mgr, &cancel_flag, &http).await {
                    Ok(p) => {
                        {
                            let mut guard = mgr.inner.lock().unwrap();
                            guard.state.stage = "aligning".to_string();
                            guard.state.download_percent = 100.0;
                        }
                        p
                    }
                    Err(err) => {
                        if cancel_flag.load(Ordering::SeqCst) {
                            mgr.finish("cancelled", String::new());
                        } else {
                            mgr.finish("error", err);
                        }
                        return;
                    }
                },
            };

            let result = run_align_task(
                cancel_flag.clone(),
                model_path,
                sidecar_dir,
                track.clone(),
                raw_lyrics,
                http,
                listen_port,
                audio_quality,
            )
            .await;

            match result {
                Ok(aligned_lrc) => {
                    let save_res = if track.source == "local" {
                        match track.file_path.as_deref() {
                            Some(fp) => save_local_lyrics(Path::new(fp), &aligned_lrc, ""),
                            None => Err("本地音频路径缺失".to_string()),
                        }
                    } else {
                        save_remote_lyrics(&track.id, &aligned_lrc, "")
                    };
                    if let Err(err) = save_res {
                        mgr.finish("error", err);
                        return;
                    }
                    {
                        let mut st = store.lock().unwrap();
                        if let Some(t) = st.tracks.iter_mut().find(|x| x.id == track.id) {
                            t.has_lyrics = true;
                        }
                        let _ = save_store(&st);
                    }
                    mgr.finish("done", String::new());
                }
                Err(err) => {
                    if cancel_flag.load(Ordering::SeqCst) {
                        mgr.finish("cancelled", String::new());
                    } else {
                        mgr.finish("error", err);
                    }
                }
            }
        });

        Ok(snapshot)
    }

    fn finish(&self, stage: &str, error: String) {
        let mut guard = self.inner.lock().unwrap();
        guard.state.active = false;
        guard.state.stage = stage.to_string();
        guard.state.error = error;
    }
}

fn find_model(sidecar_dir: &Path) -> Option<PathBuf> {
    if let Ok(env_model) = std::env::var("YOYO_ALIGN_MODEL") {
        let p = PathBuf::from(env_model.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    let candidates = [
        app_data_dir().join("models").join(MODEL_FILENAME),
        sidecar_dir.join("models").join(MODEL_FILENAME),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

async fn download_model_with_mirrors(
    mgr: &AlignManager,
    cancelled: &AtomicBool,
    http: &reqwest::Client,
) -> Result<PathBuf, String> {
    let models_dir = app_data_dir().join("models");
    std::fs::create_dir_all(&models_dir).map_err(|e| format!("创建模型目录失败: {e}"))?;
    let final_path = models_dir.join(MODEL_FILENAME);
    let part_path = models_dir.join(format!("{MODEL_FILENAME}.part"));

    let links = crate::updater::build_download_links(MODEL_DOWNLOAD_URL);
    let mut last_err = String::from("下载离线对齐模型失败");

    for link in links {
        if cancelled.load(Ordering::SeqCst) {
            return Err("cancelled".to_string());
        }
        {
            let mut guard = mgr.inner.lock().unwrap();
            guard.state.stage = "downloading".to_string();
            guard.state.source_label = link.label.clone();
            guard.state.downloaded_bytes = 0;
            guard.state.total_bytes = MODEL_SIZE_BYTES;
            guard.state.download_percent = 0.0;
        }
        match download_model_single(mgr, cancelled, http, &link.url, &part_path).await {
            Ok(actual_sha) => {
                if !actual_sha.eq_ignore_ascii_case(MODEL_SHA256) {
                    let _ = std::fs::remove_file(&part_path);
                    last_err = format!("{} 校验失败（SHA-256 不匹配）", link.label);
                    continue;
                }
                if final_path.exists() {
                    let _ = std::fs::remove_file(&final_path);
                }
                std::fs::rename(&part_path, &final_path)
                    .map_err(|e| format!("保存模型文件失败: {e}"))?;
                return Ok(final_path);
            }
            Err(err) => {
                let _ = std::fs::remove_file(&part_path);
                if cancelled.load(Ordering::SeqCst) {
                    return Err("cancelled".to_string());
                }
                last_err = format!("{} 失败: {err}", link.label);
            }
        }
    }

    Err(format!(
        "离线对齐模型下载失败（{last_err}）。可手动放置到 {}",
        models_dir.display()
    ))
}

async fn download_model_single(
    mgr: &AlignManager,
    cancelled: &AtomicBool,
    http: &reqwest::Client,
    url: &str,
    part_path: &Path,
) -> Result<String, String> {
    let mut resp = http
        .get(url)
        .timeout(Duration::from_secs(600))
        .send()
        .await
        .map_err(|e| format!("连接超时或被重置: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }

    let total = resp.content_length().unwrap_or(MODEL_SIZE_BYTES);
    let mut file = tokio::fs::File::create(part_path)
        .await
        .map_err(|e| format!("创建临时模型文件失败: {e}"))?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_tick = Instant::now();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取下载流中断: {e}"))?
    {
        if cancelled.load(Ordering::SeqCst) {
            return Err("cancelled".to_string());
        }
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("写入模型文件失败: {e}"))?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        let now = Instant::now();
        if now.duration_since(last_tick) >= Duration::from_millis(200)
            || (total > 0 && downloaded >= total)
        {
            let pct = if total > 0 {
                ((downloaded as f64 / total as f64) * 100.0).min(100.0)
            } else {
                0.0
            };
            let mut guard = mgr.inner.lock().unwrap();
            guard.state.downloaded_bytes = downloaded;
            if total > 0 {
                guard.state.total_bytes = total;
            }
            guard.state.download_percent = (pct * 10.0).round() / 10.0;
            last_tick = now;
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("刷新模型文件失败: {e}"))?;
    drop(file);

    Ok(crate::updater::bytes_to_hex(&hasher.finalize()))
}

struct Vocab {
    sample_rate: u32,
    blank_id: usize,
    char_to_id: HashMap<char, usize>,
}

fn load_vocab(model_path: &Path, sidecar_dir: &Path) -> Vocab {
    let vocab_path = [
        model_path.parent().map(|d| d.join("mms_fa_vocab.json")),
        Some(app_data_dir().join("models").join("mms_fa_vocab.json")),
        Some(sidecar_dir.join("models").join("mms_fa_vocab.json")),
    ]
    .into_iter()
    .flatten()
    .find(|p| p.is_file());
    let (sample_rate, blank_id, labels): (u32, usize, Vec<String>) = vocab_path
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|v| {
            let sr = v
                .get("sample_rate")
                .and_then(|x| x.as_u64())
                .unwrap_or(SAMPLE_RATE as u64) as u32;
            let blank = v.get("blank_id").and_then(|x| x.as_u64()).unwrap_or(0) as usize;
            let labs = v
                .get("labels")?
                .as_array()?
                .iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect::<Vec<_>>();
            if labs.is_empty() {
                None
            } else {
                Some((sr, blank, labs))
            }
        })
        .unwrap_or_else(|| {
            (
                SAMPLE_RATE,
                0,
                DEFAULT_LABELS.iter().map(|s| (*s).to_string()).collect(),
            )
        });

    let mut char_to_id = HashMap::new();
    for (idx, lab) in labels.iter().enumerate() {
        let mut chars = lab.chars();
        if let (Some(c), None) = (chars.next(), chars.next()) {
            char_to_id.insert(c, idx);
        }
    }
    Vocab {
        sample_rate,
        blank_id,
        char_to_id,
    }
}

struct TempAudioGuard(Option<PathBuf>);
impl Drop for TempAudioGuard {
    fn drop(&mut self) {
        if let Some(p) = self.0.take() {
            let _ = std::fs::remove_file(p);
        }
    }
}

async fn run_align_task(
    cancelled: Arc<AtomicBool>,
    model_path: PathBuf,
    sidecar_dir: PathBuf,
    track: TrackRecord,
    raw_lyrics: String,
    http: reqwest::Client,
    listen_port: u16,
    audio_quality: Option<String>,
) -> Result<String, String> {
    let mut temp_guard = TempAudioGuard(None);
    let audio_path = if let Some(fp) = track.file_path.as_deref() {
        let p = strip_verbatim_prefix(PathBuf::from(fp));
        if p.is_file() {
            p
        } else {
            return Err("本地音频文件不存在".to_string());
        }
    } else {
        if listen_port == 0 {
            return Err("无法获取远程音频流".to_string());
        }
        let encoded_id: String =
            url::form_urlencoded::byte_serialize(track.id.as_bytes()).collect();
        let mut url =
            format!("http://127.0.0.1:{listen_port}/api/library/tracks/{encoded_id}/audio");
        if let Some(q) = audio_quality.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let eq: String = url::form_urlencoded::byte_serialize(q.as_bytes()).collect();
            url.push_str(&format!("?quality={eq}"));
        }
        let resp = http
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("下载待对齐音频失败: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!(
                "下载待对齐音频失败 (HTTP {})",
                resp.status().as_u16()
            ));
        }
        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_lowercase();
        let ext = if ct.contains("flac") {
            "flac"
        } else if ct.contains("mp4") || ct.contains("m4a") || ct.contains("aac") {
            "m4a"
        } else if ct.contains("ogg") {
            "ogg"
        } else if ct.contains("wav") {
            "wav"
        } else {
            "mp3"
        };
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("读取待对齐音频失败: {e}"))?;
        if bytes.is_empty() {
            return Err("待对齐音频为空".to_string());
        }
        let tmp = std::env::temp_dir().join(format!("yoyo-align-{}.{ext}", uuid::Uuid::new_v4()));
        std::fs::write(&tmp, &bytes).map_err(|e| format!("写入临时音频失败: {e}"))?;
        temp_guard.0 = Some(tmp.clone());
        tmp
    };

    let res = tokio::task::spawn_blocking(move || {
        align_lyrics_onnx(&model_path, &sidecar_dir, &audio_path, &raw_lyrics, &cancelled)
    })
    .await
    .map_err(|e| format!("对齐任务异常中断: {e}"))?;

    drop(temp_guard);
    res
}

fn align_lyrics_onnx(
    model_path: &Path,
    sidecar_dir: &Path,
    audio_path: &Path,
    raw_lyrics: &str,
    cancelled: &AtomicBool,
) -> Result<String, String> {
    let (meta_lines, clean_lines) = parse_input_lines(raw_lyrics);
    if clean_lines.is_empty() {
        return Err("歌词为空，无法对齐".to_string());
    }

    let vocab = load_vocab(model_path, sidecar_dir);
    let mut wav = decode_audio_mono(audio_path, vocab.sample_rate)?;
    if wav.is_empty() {
        return Err("音频时长无效".to_string());
    }
    let duration_sec = wav.len() as f64 / vocab.sample_rate as f64;
    highpass_biquad(&mut wav, vocab.sample_rate as f32, 150.0, 0.707);
    peak_normalize(&mut wav);

    let mut tokens: Vec<usize> = Vec::new();
    let mut line_first_token: Vec<Option<usize>> = Vec::with_capacity(clean_lines.len());
    for line in &clean_lines {
        if is_tag_line(line) {
            line_first_token.push(None);
            continue;
        }
        let line_toks = text_to_token_ids(line, &vocab);
        if line_toks.is_empty() {
            line_first_token.push(None);
            continue;
        }
        line_first_token.push(Some(tokens.len()));
        tokens.extend(line_toks);
    }
    if tokens.is_empty() {
        return Err("未找到可对齐的中英文歌词内容".to_string());
    }

    if cancelled.load(Ordering::SeqCst) {
        return Err("cancelled".to_string());
    }

    let (emission, num_frames, num_labels) =
        infer_emission(model_path, sidecar_dir, &wav, vocab.sample_rate, cancelled)?;
    if num_frames == 0 || num_labels == 0 {
        return Err("模型推理输出为空".to_string());
    }

    let token_frames = ctc_forced_align(&emission, num_frames, num_labels, &tokens, vocab.blank_id)?;
    let frame_dur = duration_sec / num_frames as f64;

    let mut line_times: Vec<Option<f64>> = line_first_token
        .into_iter()
        .map(|opt| opt.map(|tok_idx| token_frames[tok_idx] as f64 * frame_dur))
        .collect();

    let mut last_t = 0.0f64;
    for i in 0..line_times.len() {
        if line_times[i].is_none() {
            let nxt = line_times[i + 1..].iter().find_map(|x| *x);
            line_times[i] = Some(match nxt {
                Some(nt) => (nt - 0.1).max(0.0),
                None => last_t,
            });
        }
        last_t = line_times[i].unwrap_or(last_t);
    }

    let mut out = meta_lines;
    for (t, text) in line_times.into_iter().zip(clean_lines.into_iter()) {
        out.push(format!("{}{}", fmt_lrc_time(t.unwrap_or(0.0)), text));
    }
    Ok(format!("{}\n", out.join("\n")))
}

fn decode_audio_mono(audio_path: &Path, target_sr: u32) -> Result<Vec<f32>, String> {
    let file = File::open(audio_path).map_err(|e| format!("无法打开音频文件: {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = audio_path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("无法识别音频格式: {e}"))?;
    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "音频文件中未找到可解码音轨".to_string())?;
    let track_id = track.id;
    let src_sr = track.codec_params.sample_rate.unwrap_or(target_sr);
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("无法初始化音频解码器: {e}"))?;

    let mut mono: Vec<f32> = Vec::new();
    let mut sample_buf: Option<SampleBuffer<f32>> = None;
    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                break;
            }
            Err(SymphoniaError::ResetRequired) => break,
            Err(e) => return Err(format!("读取音频包失败: {e}")),
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(e) => return Err(format!("解码音频失败: {e}")),
        };
        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let frames = decoded.capacity();
        let buf = sample_buf.get_or_insert_with(|| SampleBuffer::new(frames as u64, spec));
        buf.copy_interleaved_ref(decoded);
        let samples = buf.samples();
        mono.reserve(samples.len() / channels);
        for frame in samples.chunks(channels) {
            let sum: f32 = frame.iter().copied().sum();
            mono.push(sum / channels as f32);
        }
    }

    if src_sr == target_sr || mono.is_empty() {
        return Ok(mono);
    }
    Ok(resample_mono(&mono, src_sr, target_sr))
}

fn resample_mono(input: &[f32], src_sr: u32, target_sr: u32) -> Vec<f32> {
    let ratio = src_sr as f64 / target_sr as f64;
    let out_len = ((input.len() as f64) / ratio).round().max(1.0) as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        if ratio > 1.0 {
            let start = (i as f64 * ratio).floor() as usize;
            let end = (((i + 1) as f64) * ratio).ceil() as usize;
            let end = end.min(input.len()).max(start + 1);
            let slice = &input[start.min(input.len() - 1)..end];
            let sum: f32 = slice.iter().copied().sum();
            out.push(sum / slice.len() as f32);
        } else {
            let pos = i as f64 * ratio;
            let idx = pos.floor() as usize;
            let frac = (pos - idx as f64) as f32;
            let a = input[idx.min(input.len() - 1)];
            let b = input[(idx + 1).min(input.len() - 1)];
            out.push(a + (b - a) * frac);
        }
    }
    out
}

fn highpass_biquad(samples: &mut [f32], sample_rate: f32, cutoff_hz: f32, q: f32) {
    let w0 = 2.0 * std::f32::consts::PI * cutoff_hz / sample_rate;
    let cos_w0 = w0.cos();
    let alpha = w0.sin() / (2.0 * q);
    let a0 = 1.0 + alpha;
    let b0 = ((1.0 + cos_w0) * 0.5) / a0;
    let b1 = -(1.0 + cos_w0) / a0;
    let b2 = ((1.0 + cos_w0) * 0.5) / a0;
    let a1 = (-2.0 * cos_w0) / a0;
    let a2 = (1.0 - alpha) / a0;

    let (mut x1, mut x2, mut y1, mut y2) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
    for s in samples.iter_mut() {
        let x0 = *s;
        let y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = x0;
        y2 = y1;
        y1 = y0;
        *s = y0;
    }
}

fn peak_normalize(samples: &mut [f32]) {
    let peak = samples.iter().fold(0.0f32, |m, &s| m.max(s.abs()));
    if peak > 0.0 {
        let inv = 1.0 / peak;
        for s in samples.iter_mut() {
            *s *= inv;
        }
    }
}

fn ort_dylib_filename() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "onnxruntime.dll"
    }
    #[cfg(target_os = "macos")]
    {
        "libonnxruntime.dylib"
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        "libonnxruntime.so"
    }
}

fn ort_dylib_candidates(model_path: &Path, sidecar_dir: &Path) -> Vec<PathBuf> {
    let name = ort_dylib_filename();
    let mut candidates = Vec::new();
    if let Some(dir) = model_path.parent() {
        candidates.push(dir.join(name));
    }
    candidates.push(app_data_dir().join("models").join(name));
    candidates.push(sidecar_dir.join("runtime").join(name));
    candidates.push(sidecar_dir.join(name));
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join(name));
        }
    }
    candidates
}

fn find_ort_dylib(model_path: &Path, sidecar_dir: &Path) -> Option<PathBuf> {
    if let Ok(env_path) = std::env::var("ORT_DYLIB_PATH") {
        let p = PathBuf::from(env_path.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    ort_dylib_candidates(model_path, sidecar_dir)
        .into_iter()
        .find(|p| p.is_file())
}

fn ort_environment(
    model_path: &Path,
    sidecar_dir: &Path,
) -> Result<&'static ort::environment::Environment, String> {
    static ORT_ENV: std::sync::OnceLock<ort::environment::Environment> = std::sync::OnceLock::new();
    static ORT_INIT_LOCK: Mutex<()> = Mutex::new(());

    if let Some(env) = ORT_ENV.get() {
        return Ok(env);
    }
    let _guard = ORT_INIT_LOCK.lock().unwrap();
    if let Some(env) = ORT_ENV.get() {
        return Ok(env);
    }

    let dylib = find_ort_dylib(model_path, sidecar_dir).ok_or_else(|| {
        format!(
            "未找到 ONNX Runtime 动态库 {}（可设置 ORT_DYLIB_PATH 或放到 {}）",
            ort_dylib_filename(),
            app_data_dir().join("models").display()
        )
    })?;
    let env = ort::init_from(&dylib)
        .map_err(|e| format!("加载 ONNX Runtime ({}) 失败: {e}", dylib.display()))?
        .with_name("yoyo-music-align")
        .build()
        .map_err(|e| format!("初始化 ONNX Runtime 环境失败: {e}"))?;
    Ok(ORT_ENV.get_or_init(|| env))
}

fn infer_emission(
    model_path: &Path,
    sidecar_dir: &Path,
    wav: &[f32],
    sample_rate: u32,
    cancelled: &AtomicBool,
) -> Result<(Vec<f32>, usize, usize), String> {
    let env = ort_environment(model_path, sidecar_dir)?;
    let mut session = Session::builder(env)
        .map_err(|e| format!("初始化 ONNX Runtime 失败: {e}"))?
        .commit_from_file(model_path)
        .map_err(|e| format!("加载 ONNX 模型失败: {e}"))?;

    let chunk_len = CHUNK_SECONDS * sample_rate as usize;
    let mut all_emission: Vec<f32> = Vec::new();
    let mut total_frames = 0usize;
    let mut vocab_size = 0usize;

    for chunk in wav.chunks(chunk_len) {
        if cancelled.load(Ordering::SeqCst) {
            return Err("cancelled".to_string());
        }
        if chunk.len() < 400 {
            continue;
        }
        let input = Tensor::from_array(([1usize, chunk.len()], chunk.to_vec()))
            .map_err(|e| format!("构建推理输入失败: {e}"))?;
        let outputs = session
            .run(ort::inputs!["waveform" => input])
            .map_err(|e| format!("ONNX 推理失败: {e}"))?;
        let (shape, data) = outputs["log_probs"]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("解析推理输出失败: {e}"))?;
        if shape.len() != 3 {
            return Err(format!("意外的模型输出维度: {:?}", shape));
        }
        let frames = shape[1] as usize;
        let labels = shape[2] as usize;
        if vocab_size == 0 {
            vocab_size = labels;
        } else if vocab_size != labels {
            return Err("模型输出词表维度不一致".to_string());
        }
        total_frames += frames;
        all_emission.extend_from_slice(data);
    }

    Ok((all_emission, total_frames, vocab_size))
}

fn ctc_forced_align(
    emission: &[f32],
    num_frames: usize,
    num_labels: usize,
    tokens: &[usize],
    blank_id: usize,
) -> Result<Vec<usize>, String> {
    let l = tokens.len();
    if l == 0 {
        return Err("无可对齐词元".to_string());
    }
    if num_frames < l {
        return Err("音频过短，无法对齐全部歌词".to_string());
    }
    let s_len = 2 * l + 1;
    let mut target = vec![blank_id; s_len];
    for (i, &tok) in tokens.iter().enumerate() {
        target[2 * i + 1] = tok;
    }

    let neg_inf = f32::NEG_INFINITY;
    let mut prev = vec![neg_inf; s_len];
    let mut curr = vec![neg_inf; s_len];
    let mut back = vec![0u8; num_frames * s_len];

    prev[0] = emission[target[0]];
    if s_len > 1 {
        prev[1] = emission[target[1]];
    }

    for t in 1..num_frames {
        let em_row = &emission[t * num_labels..(t + 1) * num_labels];
        let back_row = &mut back[t * s_len..(t + 1) * s_len];
        for s in 0..s_len {
            let mut best = prev[s];
            let mut move_dir = 0u8;
            if s >= 1 && prev[s - 1] > best {
                best = prev[s - 1];
                move_dir = 1;
            }
            if s >= 2
                && target[s] != blank_id
                && target[s] != target[s - 2]
                && prev[s - 2] > best
            {
                best = prev[s - 2];
                move_dir = 2;
            }
            curr[s] = best + em_row[target[s]];
            back_row[s] = move_dir;
        }
        std::mem::swap(&mut prev, &mut curr);
    }

    let mut state = if prev[s_len - 1] >= prev[s_len - 2] {
        s_len - 1
    } else {
        s_len - 2
    };
    if !prev[state].is_finite() {
        return Err("强制对齐失败（未找到有效路径）".to_string());
    }

    let mut token_start = vec![0usize; l];
    for t in (0..num_frames).rev() {
        if state % 2 == 1 {
            token_start[(state - 1) / 2] = t;
        }
        if t > 0 {
            let step = back[t * s_len + state] as usize;
            state -= step;
        }
    }
    Ok(token_start)
}

fn is_cjk(c: char) -> bool {
    ('\u{4e00}'..='\u{9fff}').contains(&c)
}

fn text_to_token_ids(line: &str, vocab: &Vocab) -> Vec<usize> {
    let stripped = strip_inline_word_times(&strip_lrc_prefixes(line));
    let mut ids = Vec::new();
    for ch in stripped.chars() {
        if is_cjk(ch) {
            if let Some(py) = ch.to_pinyin() {
                for pc in py.plain().chars() {
                    if let Some(&id) = vocab.char_to_id.get(&pc) {
                        if id != vocab.blank_id {
                            ids.push(id);
                        }
                    }
                }
            }
        } else if ch.is_ascii_alphanumeric() || ch == '\'' {
            let lc = ch.to_ascii_lowercase();
            if let Some(&id) = vocab.char_to_id.get(&lc) {
                if id != vocab.blank_id {
                    ids.push(id);
                }
            }
        }
    }
    ids
}

fn is_meta_line(ln: &str) -> bool {
    if !(ln.starts_with('[') && ln.ends_with(']')) {
        return false;
    }
    let inner = &ln[1..ln.len() - 1];
    let Some((k, _)) = inner.split_once(':') else {
        return false;
    };
    matches!(
        k.to_ascii_lowercase().as_str(),
        "ti" | "ar" | "al" | "by" | "au" | "re" | "ve" | "length"
    )
}

fn is_offset_line(ln: &str) -> bool {
    ln.len() >= 9
        && ln.starts_with('[')
        && ln.ends_with(']')
        && ln[1..].to_ascii_lowercase().starts_with("offset:")
}

fn is_tag_line(ln: &str) -> bool {
    ln.starts_with('[') && ln.ends_with(']') && ln.len() > 2
}

fn parse_lrc_stamp(tag: &str) -> Option<f64> {
    let inner = tag.strip_prefix('[')?.strip_suffix(']')?;
    let (mm_s, rest) = inner.split_once(':')?;
    if !(mm_s.len() == 1 || mm_s.len() == 2) || !mm_s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (ss_s, frac_s) = match rest.split_once('.') {
        Some((a, b)) => (a, Some(b)),
        None => (rest, None),
    };
    if ss_s.len() != 2 || !ss_s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let frac = match frac_s {
        Some(f) if (1..=3).contains(&f.len()) && f.bytes().all(|b| b.is_ascii_digit()) => {
            format!("0.{f}").parse::<f64>().ok()?
        }
        None => 0.0,
        _ => return None,
    };
    let mm = mm_s.parse::<f64>().ok()?;
    let ss = ss_s.parse::<f64>().ok()?;
    Some(mm * 60.0 + ss + frac)
}

fn split_lrc_prefixes(ln: &str) -> (Vec<f64>, &str) {
    let mut stamps = Vec::new();
    let mut rest = ln;
    while rest.starts_with('[') {
        let Some(end) = rest.find(']') else { break };
        let tag = &rest[..=end];
        let Some(sec) = parse_lrc_stamp(tag) else {
            break;
        };
        stamps.push(sec);
        rest = rest[end + 1..].trim_start();
    }
    (stamps, rest)
}

fn strip_lrc_prefixes(ln: &str) -> &str {
    split_lrc_prefixes(ln).1
}

fn strip_inline_word_times(ln: &str) -> String {
    let mut out = String::with_capacity(ln.len());
    let mut rest = ln;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        if let Some(end) = after.find('>') {
            let candidate = format!("[{}]", &after[..end]);
            if parse_lrc_stamp(&candidate).is_some() {
                rest = &after[end + 1..];
                continue;
            }
        }
        out.push('<');
        rest = after;
    }
    out.push_str(rest);
    out
}

fn parse_input_lines(raw_lyrics: &str) -> (Vec<String>, Vec<String>) {
    let mut meta_lines = Vec::new();
    let mut timed: Vec<(f64, usize, String)> = Vec::new();
    let mut plain: Vec<(usize, String)> = Vec::new();

    for (idx, raw) in raw_lyrics.lines().enumerate() {
        let ln = raw.trim();
        if ln.is_empty() || is_offset_line(ln) {
            continue;
        }
        if is_meta_line(ln) {
            meta_lines.push(ln.to_string());
            continue;
        }
        let (stamps, body) = split_lrc_prefixes(ln);
        let text = strip_inline_word_times(body).trim().to_string();
        if text.is_empty() || is_json_meta_line(&text) {
            continue;
        }
        if !stamps.is_empty() {
            for s in stamps {
                timed.push((s, idx, text.clone()));
            }
        } else {
            plain.push((idx, text));
        }
    }

    if !timed.is_empty() && plain.is_empty() {
        timed.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        return (meta_lines, timed.into_iter().map(|t| t.2).collect());
    }
    let mut merged: Vec<(usize, String)> = timed.into_iter().map(|(_, i, t)| (i, t)).collect();
    merged.extend(plain);
    merged.sort_by_key(|x| x.0);
    (meta_lines, merged.into_iter().map(|x| x.1).collect())
}

fn is_json_meta_line(text: &str) -> bool {
    text.starts_with('{')
        && text.ends_with('}')
        && serde_json::from_str::<serde_json::Value>(text).is_ok()
}

fn fmt_lrc_time(sec: f64) -> String {
    let sec = sec.max(0.0);
    let m = (sec / 60.0).floor() as u64;
    let s = sec - m as f64 * 60.0;
    format!("[{m:02}:{s:05.2}]")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn align_manager_idle_and_empty_validation() {
        let mgr = AlignManager::new();
        assert!(!mgr.status().active);
        assert!(!mgr.cancel());
        let dummy = TrackRecord {
            id: "t1".into(),
            source: "local".into(),
            title: "Song".into(),
            artist: String::new(),
            album: String::new(),
            duration: 0.0,
            file_path: None,
            folder_root: None,
            remote_id: None,
            cover_art_id: None,
            cover_url: None,
            meta: None,
            audio: None,
            has_lyrics: false,
        };
        let err = mgr
            .start(
                dummy,
                "   ".into(),
                PathBuf::from("."),
                Arc::new(Mutex::new(LibraryStore::default())),
                reqwest::Client::new(),
                0,
                None,
            )
            .unwrap_err();
        assert_eq!(err, "empty");
    }

    #[test]
    fn parse_input_lines_skips_netease_json_meta() {
        let raw = "[ti:Test]\n[00:00.00]{\"t\":0,\"c\":[{\"tx\":\"作词: 张三\"}]}\n[00:05.00]第一句歌词\n";
        let (meta, lines) = parse_input_lines(raw);
        assert_eq!(meta, vec!["[ti:Test]"]);
        assert_eq!(lines, vec!["第一句歌词"]);
    }

    #[test]
    fn tokenizer_handles_chinese_and_english() {
        let vocab = load_vocab(Path::new("__nonexistent__.onnx"), Path::new("__none__"));
        let ids = text_to_token_ids("[00:12.34]<00:12.50>你好 Hello!", &vocab);
        assert!(!ids.is_empty());
        assert!(ids.iter().all(|&id| id != vocab.blank_id));
    }

    #[test]
    fn ctc_forced_align_finds_token_peaks() {
        // 6 frames, 4 labels (0=blank, 1='a', 2='i', 3='e')
        let num_frames = 6;
        let num_labels = 4;
        let mut em = vec![-5.0f32; num_frames * num_labels];
        // frame 0: blank, frame 1: 'a', frame 2: blank, frame 3: 'i', frame 4: blank, frame 5: 'e'
        em[0 * num_labels + 0] = 0.0;
        em[1 * num_labels + 1] = 0.0;
        em[2 * num_labels + 0] = 0.0;
        em[3 * num_labels + 2] = 0.0;
        em[4 * num_labels + 0] = 0.0;
        em[5 * num_labels + 3] = 0.0;

        let starts = ctc_forced_align(&em, num_frames, num_labels, &[1, 2, 3], 0).unwrap();
        assert_eq!(starts, vec![1, 3, 5]);
    }

    #[test]
    fn ort_dylib_candidates_include_bundled_sidecar_runtime() {
        let model = Path::new("/tmp/models/mms_fa_int8.onnx");
        let sidecar = Path::new("/tmp/app/sidecar");
        let cands = ort_dylib_candidates(model, sidecar);
        assert!(cands.contains(&sidecar.join("runtime").join(ort_dylib_filename())));
    }

    #[test]
    fn model_download_mirrors_and_sha_are_valid() {
        assert_eq!(MODEL_SHA256.len(), 64);
        assert!(MODEL_SHA256.bytes().all(|b| b.is_ascii_hexdigit()));
        let links = crate::updater::build_download_links(MODEL_DOWNLOAD_URL);
        assert!(links.len() >= 2);
        assert!(links.last().unwrap().url == MODEL_DOWNLOAD_URL);
    }
}
