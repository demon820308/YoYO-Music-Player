const $ = (id) => document.getElementById(id);

const audio = $("main-audio");
const frame = $("imm-frame");
const drawer = $("library-drawer");
const backdrop = $("drawer-backdrop");
const openDrawerBtn = $("btn-open-drawer");
const trackListEl = $("track-list");
const folderChipsEl = $("folder-chips");
const summaryEl = $("library-summary");
const navPanel = $("nav-panel");
const navStatus = $("nav-status");
const toastEl = $("toast");

const LOOP_KEY = "yoyo_music_loop";
const VOL_KEY = "yoyo_music_vol";
const LAST_TRACK_KEY = "yoyo_music_last_track";
const LOOP_MODES = ["all", "one", "shuffle"];
const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const FALLBACK_COVER = "/immersive/covers/vinyl.webp";

const PROVIDER_LABELS = {
  kugou: "酷狗音乐",
  qq: "QQ 音乐",
  bodian: "波点音乐",
  netease: "网易云音乐",
  lxmusic: "洛雪音源",
};

const PROVIDER_SHORT = {
  local: "本",
  navidrome: "云",
  kugou: "狗",
  qq: "Q",
  bodian: "波",
  netease: "网",
  lxmusic: "雪",
};

const state = {
  folders: [],
  tracks: [],
  navidrome: null,
  activeTab: "all",
  searchQuery: "",
  selectedTrackId: "",
  playingTrack: null,
  queue: [],
  queueCleared: false,
  loopMode: "all",
  lastVol: 0.9,
  lyricsCache: {},
  tlyricsCache: {},
  rlyricsCache: {},
  fiaCache: {},
  parsedLyrics: [],
  parsedTLyrics: [],
  drawerOpen: false,
  onlineProvider: "kugou",
  onlineTracks: [],
  onlinePlaylists: [],
  activePlaylistId: "",
  onlineLoadingText: "",
  onlineStatus: {},
  qrChannel: "qq",
  lxStatus: { activeId: "", activeScript: null, scripts: [] },
  lxPlatform: "wy",
  lxQuality: localStorage.getItem("yoyo_lx_quality") || "320k",
  downloadDir: localStorage.getItem("yoyo_download_dir") || "",
  downloads: {},
  alignJob: { active: false, track_id: "", device_mode: "", stage: "", error: "" },
};

let qrPollTimer = 0;
let qrSessionId = 0;
let searchDebounceTimer = 0;
let alignPollTimer = 0;
let onlinePlaylistSeq = 0;
let onlineTrackLoadSeq = 0;

const subscribers = new Set();
let audioCtx = null;
let analyser = null;
let freqData = null;
let eqFilters = [];
let eqEnabled = false;
let eqGains = new Array(10).fill(0);
let toastTimer = 0;
let lastMediaMetaKey = "";
let skipTimer = 0;
let consecutivePlayErrors = 0;
let lastFailedTrackId = "";

function showToast(msg, isError = false) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.toggle("error", Boolean(isError));
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, isError ? 4500 : 2400);
}

async function withBusy(btn, fn) {
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  try {
    await fn();
  } finally {
    btn.disabled = false;
  }
}

function fmtDur(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function coverUrlFor(track) {
  if (!track) return FALLBACK_COVER;
  return `/api/library/tracks/${encodeURIComponent(track.id)}/cover`;
}

function audioUrlFor(track) {
  const base = `/api/library/tracks/${encodeURIComponent(track.id)}/audio`;
  if (track.source === "lxmusic" && state.lxQuality) {
    return `${base}?quality=${encodeURIComponent(state.lxQuality)}`;
  }
  return base;
}

function parseLrc(text) {
  const out = [];
  if (!text) return out;
  const lines = String(text).split(/\r?\n/);
  const re = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of lines) {
    const matches = [...raw.matchAll(re)];
    if (!matches.length) continue;
    const content = raw.replace(re, "").trim();
    for (const m of matches) {
      const min = Number(m[1]) || 0;
      const sec = Number(m[2]) || 0;
      const fracStr = m[3] || "0";
      const frac = fracStr.length === 3 ? Number(fracStr) / 1000 : Number(fracStr) / Math.pow(10, fracStr.length);
      out.push({ t: min * 60 + sec + frac, text: content });
    }
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

function ensureAnalyser() {
  if (analyser) {
    if (audioCtx?.state === "suspended") audioCtx.resume().catch(() => {});
    return analyser;
  }
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    audioCtx = new AudioCtx();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.minDecibels = -75;
    analyser.maxDecibels = -12;
    analyser.smoothingTimeConstant = 0.52;
    const src = audioCtx.createMediaElementSource(audio);
    eqFilters = EQ_FREQS.map((freq, idx) => {
      const f = audioCtx.createBiquadFilter();
      f.type = idx === 0 ? "lowshelf" : idx === 9 ? "highshelf" : "peaking";
      f.frequency.value = freq;
      if (idx > 0 && idx < 9) f.Q.value = 1.4;
      f.gain.value = eqEnabled ? eqGains[idx] : 0;
      return f;
    });
    let node = src;
    eqFilters.forEach((f) => {
      node.connect(f);
      node = f;
    });
    node.connect(analyser);
    analyser.connect(audioCtx.destination);
    freqData = new Uint8Array(analyser.frequencyBinCount);
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  } catch {
    audioCtx = null;
    analyser = null;
    freqData = null;
  }
  return analyser;
}

function getAudioEnergy() {
  if (audio.paused || audio.ended || !analyser || !freqData) {
    return { power: 0, bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0, active: false, spectrum: null };
  }
  analyser.getByteFrequencyData(freqData);
  const avg = (start, end) => {
    let sum = 0;
    const hi = Math.min(end, freqData.length);
    for (let k = start; k < hi; k++) sum += freqData[k];
    return sum / (Math.max(1, hi - start) * 255);
  };
  const bass = avg(0, 4);
  const lowMid = avg(4, 11);
  const mid = avg(11, 29);
  const vocal = avg(29, 65);
  const treble = avg(65, 128);
  const power = Math.min(1, bass * 0.4 + lowMid * 0.25 + mid * 0.2 + vocal * 0.1 + treble * 0.05);
  return { power, bass, lowMid, mid, vocal, treble, active: bass + mid + vocal > 0.008, spectrum: freqData };
}

function setEqualizer(enabled, gains) {
  eqEnabled = Boolean(enabled);
  if (Array.isArray(gains) && gains.length === 10) {
    eqGains = gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
  }
  if (eqFilters.length === 10 && audioCtx) {
    const t = audioCtx.currentTime;
    eqFilters.forEach((f, i) => f.gain.setTargetAtTime(eqEnabled ? eqGains[i] : 0, t, 0.015));
  }
}

function getFilteredTracks() {
  if (state.activeTab === "online") {
    return state.onlineTracks;
  }
  const q = state.searchQuery.trim().toLowerCase();
  return state.tracks.filter((t) => {
    if (state.activeTab === "local" && t.source !== "local") return false;
    if (state.activeTab === "navidrome" && t.source !== "navidrome") return false;
    if (state.activeTab === "liked" && !t.liked) return false;
    if (q) {
      const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function currentTrack() {
  if (state.playingTrack && state.playingTrack.id === state.selectedTrackId) {
    return state.playingTrack;
  }
  return (
    state.tracks.find((t) => t.id === state.selectedTrackId) ||
    state.queue.find((t) => t.id === state.selectedTrackId) ||
    state.onlineTracks.find((t) => t.id === state.selectedTrackId) ||
    null
  );
}

function syncMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession;
  const t = currentTrack();
  if (t) {
    const cover = new URL(coverUrlFor(t), window.location.origin).href;
    const key = `${t.id}|${t.title}|${t.artist}|${cover}`;
    if (key !== lastMediaMetaKey && typeof MediaMetadata !== "undefined") {
      lastMediaMetaKey = key;
      try {
        ms.metadata = new MediaMetadata({
          title: t.title || "",
          artist: t.artist || "",
          album: t.album || "YoYO Music",
          artwork: [{ src: cover, sizes: "512x512" }],
        });
      } catch {}
    }
  }
  try {
    ms.playbackState = audio.paused || audio.ended ? "paused" : "playing";
  } catch {}
  if (typeof ms.setPositionState === "function" && Number.isFinite(audio.duration) && audio.duration > 0) {
    try {
      ms.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(Math.max(0, audio.currentTime || 0), audio.duration),
      });
    } catch {}
  }
}

function buildSnapshot() {
  const t = currentTrack();
  const list = state.queue.length ? state.queue : (state.queueCleared ? [] : state.tracks);
  return {
    open: true,
    lang: "zh-CN",
    trackId: t ? t.id : "",
    title: t ? t.title : "欢迎使用 YoYO Music",
    artist: t ? (t.artist || t.album || (t.source === "navidrome" ? "Navidrome" : "本地音乐")) : "点击左上角「曲库」或直接拖入音乐文件",
    album: t ? (t.album || "") : "",
    coverUrl: t ? coverUrlFor(t) : FALLBACK_COVER,
    liked: Boolean(t?.liked),
    paused: audio.paused || audio.ended,
    duration: Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number(t?.duration || 0),
    currentTime: Number(audio.currentTime || 0),
    volume: Number(audio.volume ?? 1),
    muted: audio.volume <= 0 || audio.muted,
    loopMode: LOOP_MODES.includes(state.loopMode) ? state.loopMode : "all",
    stemMode: "mix",
    stems: [],
    lyrics: state.parsedLyrics,
    tlyrics: state.parsedTLyrics,
    rawLyrics: t ? (state.lyricsCache[t.id] || "") : "",
    rawTLyrics: t ? (state.tlyricsCache[t.id] || "") : "",
    rawRLyrics: t ? (state.rlyricsCache[t.id] || "") : "",
    fiaLyrics: t ? (state.fiaCache[t.id] || "") : "",
    aligning: Boolean(state.alignJob?.active && t && state.alignJob.track_id === t.id),
    alignBusyOther: Boolean(state.alignJob?.active && (!t || state.alignJob.track_id !== t.id)),
    playlist: list.map((item) => ({
      id: item.id,
      title: item.title,
      artist: item.artist || item.album || (item.source === "navidrome" ? "Navidrome" : "本地音乐"),
      coverUrl: coverUrlFor(item),
      liked: Boolean(item.liked),
      duration: Number(item.duration || 0),
      source: item.source || "local",
    })),
  };
}

let lastIslandKey = "";

function getLyricLineAt(lines) {
  if (!Array.isArray(lines) || !lines.length) return "";
  const now = Number(audio.currentTime || 0) + 0.08;
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].t <= now) idx = i;
    else break;
  }
  return idx >= 0 ? String(lines[idx].text || "").trim() : "";
}

function getCurrentLyricText() {
  return getLyricLineAt(state.parsedLyrics);
}

function emitIslandState(force = false) {
  const emit = window.__TAURI__?.event?.emit;
  if (!emit) return;
  const t = currentTrack();
  const curSec = Number.isFinite(audio.currentTime) ? Math.max(0, Math.floor(audio.currentTime)) : 0;
  const durSec = Number.isFinite(audio.duration) && audio.duration > 0
    ? Math.floor(audio.duration)
    : Math.max(0, Math.floor(Number(t?.duration || 0)));
  const payload = {
    trackId: t ? t.id : "",
    title: t ? t.title : "YoYO Music",
    artist: t ? (t.artist || (t.source === "navidrome" ? "Navidrome" : "本地音乐")) : "",
    album: t ? (t.album || "") : "",
    currentTime: curSec,
    duration: durSec,
    coverUrl: t ? new URL(coverUrlFor(t), window.location.origin).href : FALLBACK_COVER,
    paused: audio.paused || audio.ended,
    volume: Number.isFinite(audio.volume) ? audio.volume : 0.9,
    muted: Boolean(audio.muted || audio.volume <= 0),
    hasLyrics: Array.isArray(state.parsedLyrics) && state.parsedLyrics.length > 0,
    lyric: getCurrentLyricText(),
    tlyric: getLyricLineAt(state.parsedTLyrics),
  };
  const key = `${payload.trackId}|${payload.paused}|${payload.currentTime}|${payload.duration}|${Math.round(payload.volume * 100)}|${payload.muted}|${payload.hasLyrics}|${payload.lyric}`;
  if (!force && key === lastIslandKey) return;
  lastIslandKey = key;
  void emit("island-state", payload).catch(() => {});
}

function notifySubscribers() {
  syncMediaSession();
  emitIslandState(false);
  if (!subscribers.size) return;
  const snap = buildSnapshot();
  subscribers.forEach((cb) => {
    try {
      cb(snap);
    } catch {}
  });
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadLyricsFor(trackId) {
  if (!trackId) {
    state.parsedLyrics = [];
    state.parsedTLyrics = [];
    return;
  }
  try {
    const res = await apiJson(`/api/library/tracks/${encodeURIComponent(trackId)}/lyrics`);
    state.lyricsCache[trackId] = res.lyrics || "";
    state.tlyricsCache[trackId] = res.tlyric || "";
    state.rlyricsCache[trackId] = res.rlyric || "";
    state.fiaCache[trackId] = res.fia || "";
    if (state.selectedTrackId === trackId) {
      state.parsedLyrics = parseLrc(res.lyrics || "");
      state.parsedTLyrics = parseLrc(res.tlyric || "");
      notifySubscribers();
    }
  } catch {
    if (state.selectedTrackId === trackId) {
      state.parsedLyrics = [];
      state.parsedTLyrics = [];
      notifySubscribers();
    }
  }
}

function syncActiveTrackRows() {
  const isPlaying = !audio.paused && !audio.ended;
  trackListEl.querySelectorAll(".track-row").forEach((row) => {
    const active = row.dataset.trackId === state.selectedTrackId;
    row.classList.toggle("active", active);
    const st = row.querySelector(".track-state");
    if (st) st.textContent = active ? (isPlaying ? "♪" : "⏸") : "";
  });
}

function handlePlayFailure(msg) {
  syncActiveTrackRows();
  notifySubscribers();
  const trackId = state.selectedTrackId;
  if (!trackId || trackId === lastFailedTrackId) return;
  lastFailedTrackId = trackId;
  const pool = state.queue.length ? state.queue : state.tracks;
  if (pool.length <= 1 || consecutivePlayErrors >= Math.min(pool.length - 1, 5)) {
    consecutivePlayErrors = 0;
    showToast(pool.length <= 1 ? msg : `${msg}，已停止自动跳过`, true);
    return;
  }
  consecutivePlayErrors += 1;
  showToast(`${msg}，即将跳过`, true);
  clearTimeout(skipTimer);
  skipTimer = setTimeout(() => {
    skipTimer = 0;
    if (state.selectedTrackId !== trackId) return;
    if (state.loopMode === "shuffle") shuffleTrack();
    else stepTrack(1);
  }, 500);
}

function playAudioWithFeedback() {
  audio.play().catch((err) => {
    if (err?.name === "AbortError") return;
    if (err?.name === "NotAllowedError") {
      showToast(`无法播放：${err?.message || "请点击播放按钮"}`, true);
      return;
    }
    handlePlayFailure(`无法播放：${err?.message || "请检查音源或网络"}`);
  });
}

async function selectTrack(trackId, autoPlay = true, nextQueue = null) {
  clearTimeout(skipTimer);
  skipTimer = 0;
  lastFailedTrackId = "";
  const track =
    (Array.isArray(nextQueue) ? nextQueue.find((t) => t.id === trackId) : null) ||
    state.queue.find((t) => t.id === trackId) ||
    state.tracks.find((t) => t.id === trackId) ||
    state.onlineTracks.find((t) => t.id === trackId);
  if (!track) return;
  if (Array.isArray(nextQueue) && nextQueue.length) {
    state.queue = nextQueue.slice();
    state.queueCleared = false;
  } else if (!state.queue.some((t) => t.id === track.id)) {
    state.queue = [track];
    state.queueCleared = false;
  }
  state.selectedTrackId = track.id;
  state.playingTrack = { ...track };
  try {
    localStorage.setItem(LAST_TRACK_KEY, track.id);
  } catch {}
  audio.src = audioUrlFor(track);
  if (autoPlay) ensureAnalyser();
  syncActiveTrackRows();
  state.parsedLyrics = parseLrc(state.lyricsCache[track.id] || "");
  state.parsedTLyrics = parseLrc(state.tlyricsCache[track.id] || "");
  notifySubscribers();
  void loadLyricsFor(track.id);
  if (autoPlay) {
    playAudioWithFeedback();
  }
}

function stepTrack(delta) {
  const pool = state.queue.length ? state.queue : state.tracks;
  if (!pool.length) return;
  const idx = pool.findIndex((t) => t.id === state.selectedTrackId);
  const nextIdx = idx < 0 ? 0 : (idx + delta + pool.length) % pool.length;
  void selectTrack(pool[nextIdx].id, true);
}

function shuffleTrack() {
  const pool = state.queue.length ? state.queue : state.tracks;
  if (!pool.length) return;
  const others = pool.length > 1 ? pool.filter((t) => t.id !== state.selectedTrackId) : pool;
  const pick = others[Math.floor(Math.random() * others.length)];
  if (pick) void selectTrack(pick.id, true);
}

function shuffleQueue() {
  const base = state.queue.length ? state.queue.slice() : (state.queueCleared ? [] : state.tracks.slice());
  if (base.length <= 1) return;
  const curIdx = base.findIndex((t) => t.id === state.selectedTrackId);
  const current = curIdx >= 0 ? base.splice(curIdx, 1)[0] : null;
  for (let i = base.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  state.queue = current ? [current, ...base] : base;
  state.queueCleared = false;
  notifySubscribers();
}

function removeFromQueue(trackId) {
  if (!trackId) return;
  const base = state.queue.length ? state.queue.slice() : (state.queueCleared ? [] : state.tracks.slice());
  const next = base.filter((t) => t.id !== trackId);
  state.queue = next;
  state.queueCleared = next.length === 0;
  notifySubscribers();
}

function clearQueue() {
  state.queue = [];
  state.queueCleared = true;
  notifySubscribers();
}

function playTrackNext(track) {
  if (!track) return;
  if (!state.selectedTrackId) {
    void selectTrack(track.id, true, [track]);
    return;
  }
  if (track.id === state.selectedTrackId) {
    showToast("当前正在播放此曲目");
    return;
  }
  const cur = currentTrack();
  const base = state.queue.length ? state.queue.slice() : (cur ? [cur] : []);
  const filtered = base.filter((t) => t.id !== track.id);
  const curIdx = filtered.findIndex((t) => t.id === state.selectedTrackId);
  const insertAt = curIdx >= 0 ? curIdx + 1 : 0;
  filtered.splice(insertAt, 0, track);
  state.queue = filtered;
  state.queueCleared = false;
  notifySubscribers();
  showToast(`已设为下一首播放：${track.title}`);
}

function enqueueTrack(track) {
  if (!track) return;
  if (!state.selectedTrackId) {
    void selectTrack(track.id, true, [track]);
    return;
  }
  const cur = currentTrack();
  const base = state.queue.length ? state.queue.slice() : (cur ? [cur] : []);
  if (base.some((t) => t.id === track.id)) {
    showToast("该曲目已在播放队列中");
    return;
  }
  base.push(track);
  state.queue = base;
  state.queueCleared = false;
  notifySubscribers();
  showToast(`已添加到播放队列：${track.title}`);
}

function togglePlay() {
  ensureAnalyser();
  if (!state.selectedTrackId) {
    const first = state.queue[0] || getFilteredTracks()[0] || state.tracks[0];
    if (first) void selectTrack(first.id, true, state.queue.length ? state.queue : getFilteredTracks());
    return;
  }
  if (audio.paused || audio.ended) {
    playAudioWithFeedback();
  } else {
    clearTimeout(skipTimer);
    skipTimer = 0;
    audio.pause();
  }
  notifySubscribers();
}

function setVolume(v) {
  const vol = Math.max(0, Math.min(1, Number(v) || 0));
  audio.muted = false;
  audio.volume = vol;
  if (vol > 0) state.lastVol = vol;
  try {
    localStorage.setItem(VOL_KEY, String(vol));
  } catch {}
  notifySubscribers();
}

function toggleMute() {
  if (audio.muted || audio.volume <= 0) {
    audio.muted = false;
    audio.volume = state.lastVol > 0 ? state.lastVol : 0.9;
  } else {
    state.lastVol = audio.volume;
    audio.muted = true;
  }
  notifySubscribers();
}

function cycleLoop() {
  const idx = LOOP_MODES.indexOf(state.loopMode);
  state.loopMode = LOOP_MODES[(idx + 1) % LOOP_MODES.length];
  try {
    localStorage.setItem(LOOP_KEY, state.loopMode);
  } catch {}
  notifySubscribers();
}

async function toggleLike(trackId = state.selectedTrackId) {
  if (!trackId) return;
  try {
    const res = await apiJson(`/api/library/tracks/${encodeURIComponent(trackId)}/like`, { method: "POST" });
    const liked = Boolean(res.liked);
    const localMatch = state.tracks.find((x) => x.id === trackId);
    const onlineMatch = state.onlineTracks.find((x) => x.id === trackId);
    if (onlineMatch) onlineMatch.liked = liked;
    const queueMatch = state.queue.find((x) => x.id === trackId);
    if (queueMatch) queueMatch.liked = liked;
    if (state.playingTrack && state.playingTrack.id === trackId) {
      state.playingTrack.liked = liked;
    }
    if (localMatch) {
      localMatch.liked = liked;
      if (!liked && localMatch.source !== "local" && localMatch.source !== "navidrome") {
        state.tracks = state.tracks.filter((x) => x.id !== trackId);
      }
    } else if (liked) {
      const srcTrack = onlineMatch || queueMatch || (state.playingTrack?.id === trackId ? state.playingTrack : null);
      if (srcTrack) state.tracks.push({ ...srcTrack, liked: true });
    }
    if (state.activeTab === "liked") {
      renderTracks();
    } else {
      trackListEl.querySelectorAll(".track-row").forEach((row) => {
        if (row.dataset.trackId !== trackId) return;
        const btn = row.querySelector(".like-btn");
        if (btn) {
          btn.classList.toggle("liked", liked);
          btn.textContent = liked ? "♥" : "♡";
        }
      });
    }
    notifySubscribers();
  } catch (err) {
    showToast(`操作失败：${err.message}`, true);
  }
}

function setDrawerOpen(open) {
  closeContextMenu();
  state.drawerOpen = Boolean(open);
  drawer.classList.toggle("open", state.drawerOpen);
  drawer.setAttribute("aria-hidden", String(!state.drawerOpen));
  backdrop.hidden = !state.drawerOpen;
  if (openDrawerBtn) openDrawerBtn.hidden = state.drawerOpen;
  if (!state.drawerOpen) {
    frame.contentWindow?.focus();
  }
}

function installBridge() {
  window.__YOYO_IMMERSIVE_BRIDGE__ = {
    getSnapshot: buildSnapshot,
    getFrame() {
      const energy = getAudioEnergy();
      return {
        currentTime: Number(audio.currentTime || 0),
        paused: audio.paused || audio.ended,
        power: energy.power,
        bass: energy.bass,
        lowMid: energy.lowMid,
        mid: energy.mid,
        vocal: energy.vocal,
        treble: energy.treble,
        spectrum: energy.spectrum,
      };
    },
    subscribe(cb) {
      if (typeof cb !== "function") return () => {};
      subscribers.add(cb);
      return () => subscribers.delete(cb);
    },
    close() {
      setDrawerOpen(!state.drawerOpen);
    },
    togglePlay,
    prev() {
      stepTrack(-1);
    },
    next() {
      stepTrack(1);
    },
    seek(sec) {
      const d = audio.duration || 0;
      const target = Math.max(0, Number(sec) || 0);
      audio.currentTime = d > 0 ? Math.min(d, target) : target;
      notifySubscribers();
    },
    setVolume,
    toggleMute,
    cycleLoop,
    setStem() {},
    toggleLike(id) {
      void toggleLike(id || state.selectedTrackId);
    },
    selectTrack(id) {
      if (id) void selectTrack(id, true);
    },
    setEqualizer,
    setSleepTimer,
    setAudioOutputDevice,
    shuffle: shuffleQueue,
    removeFromQueue,
    clearQueue,
    async saveLyrics(lrcText, fiaText) {
      const trackId = state.selectedTrackId;
      if (!trackId) return false;
      const lrc = String(lrcText || "");
      const fia = String(fiaText || "");
      await apiJson(`/api/library/tracks/${encodeURIComponent(trackId)}/lyrics`, {
        method: "POST",
        body: JSON.stringify({ lyrics: lrc, fia }),
      });
      state.lyricsCache[trackId] = lrc;
      state.fiaCache[trackId] = fia;
      const t = currentTrack();
      if (t) t.has_lyrics = Boolean(lrc.trim() || fia.trim());
      state.parsedLyrics = parseLrc(lrc);
      notifySubscribers();
      showToast("歌词已保存");
      return true;
    },
    async alignLyrics() {
      const id = state.selectedTrackId;
      if (!id) return { ok: false, error: "no_track" };
      if (state.alignJob?.active && state.alignJob.track_id === id) {
        try {
          await apiJson("/api/lyrics/align/cancel", { method: "POST" });
        } catch {}
        return { ok: true, status: "cancelled" };
      }
      const text = (state.lyricsCache[id] || "").trim();
      if (!text) return { ok: false, error: "empty" };
      try {
        const res = await apiJson(`/api/library/tracks/${encodeURIComponent(id)}/lyrics/align`, {
          method: "POST",
          body: JSON.stringify({ lyrics: text }),
        });
        state.alignJob = res.align_job || { active: true, track_id: id, device_mode: "auto", stage: "aligning", error: "" };
        notifySubscribers();
        startAlignPolling();
        return { ok: true, status: "started", device_mode: state.alignJob.device_mode || "auto" };
      } catch (err) {
        return { ok: false, error: err?.message || "failed" };
      }
    },
  };
}

function startAlignPolling() {
  if (alignPollTimer) clearInterval(alignPollTimer);
  alignPollTimer = setInterval(async () => {
    try {
      const res = await apiJson("/api/lyrics/align/status");
      const aj = res.align_job || {};
      if (aj.active) {
        state.alignJob = aj;
        return;
      }
      clearInterval(alignPollTimer);
      alignPollTimer = 0;
      const doneId = aj.track_id || state.alignJob?.track_id || "";
      if (aj.stage === "done" && doneId) {
        delete state.lyricsCache[doneId];
        delete state.fiaCache[doneId];
        const t = state.tracks.find((x) => x.id === doneId);
        if (t) t.has_lyrics = true;
        if (state.selectedTrackId === doneId) {
          await loadLyricsFor(doneId);
        }
      } else if (aj.stage === "error" && aj.error) {
        showToast(`自动对齐失败：${aj.error}`, true);
      }
      state.alignJob = aj;
      notifySubscribers();
    } catch {
      clearInterval(alignPollTimer);
      alignPollTimer = 0;
      state.alignJob = { active: false, track_id: "", device_mode: "", stage: "error", error: "" };
      notifySubscribers();
    }
  }, 800);
}

function applyLibraryState(data) {
  state.folders = Array.isArray(data.folders) ? data.folders : [];
  state.tracks = Array.isArray(data.tracks) ? data.tracks : [];
  const validIds = new Set(state.tracks.map((t) => t.id));
  if (state.queue.length) {
    state.queue = state.queue.filter(
      (t) => validIds.has(t.id) || (t.source && t.source !== "local" && t.source !== "navidrome")
    );
  }
  state.navidrome = data.navidrome || null;
  if (state.navidrome) {
    $("nav-url").value = state.navidrome.url || "";
    $("nav-user").value = state.navidrome.username || "";
    navStatus.textContent = state.navidrome.enabled ? "已连接" : "未连接";
  } else {
    navStatus.textContent = "";
  }
  renderFolders();
  renderTracks();
  notifySubscribers();
}

async function removeFolder(folder) {
  try {
    const data = await apiJson("/api/library/folders/remove", {
      method: "POST",
      body: JSON.stringify({ path: folder }),
    });
    applyLibraryState(data);
    showToast("已移除文件夹");
  } catch (err) {
    showToast(`移除失败：${err.message}`);
  }
}

async function rescanLibrary() {
  await withBusy($("btn-rescan"), async () => {
    showToast("正在重新扫描曲库…");
    try {
      const data = await apiJson("/api/library/rescan", { method: "POST" });
      applyLibraryState(data);
      showToast("曲库已刷新");
    } catch (err) {
      showToast(`刷新失败：${err.message}`, true);
    }
  });
}

function renderFolders() {
  folderChipsEl.innerHTML = "";
  for (const folder of state.folders) {
    const chip = document.createElement("div");
    chip.className = "folder-chip";
    const name = folder.split(/[\\/]/).filter(Boolean).pop() || folder;
    const label = document.createElement("span");
    label.textContent = name;
    label.title = folder;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.title = "移除文件夹";
    rm.addEventListener("click", () => void removeFolder(folder));
    chip.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFolderContextMenu(e.clientX, e.clientY, folder);
    });
    chip.append(label, rm);
    folderChipsEl.appendChild(chip);
  }
}

function renderTracks() {
  const list = getFilteredTracks();
  if (state.activeTab === "online") {
    summaryEl.textContent = `${PROVIDER_LABELS[state.onlineProvider]} · ${list.length} 首歌曲`;
  } else {
    summaryEl.textContent = `${list.length} / ${state.tracks.length} 首歌曲`;
  }
  trackListEl.innerHTML = "";

  if (state.activeTab === "online" && state.onlineLoadingText) {
    const loading = document.createElement("div");
    loading.className = "list-loading";
    loading.textContent = state.onlineLoadingText;
    trackListEl.appendChild(loading);
    return;
  }

  if (!list.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    if (state.activeTab === "online") {
      const provSt = state.onlineStatus[state.onlineProvider];
      empty.textContent = provSt?.loggedIn
        ? `在上方搜索「${PROVIDER_LABELS[state.onlineProvider]}」歌曲，或点击上方歌单收听`
        : `在上方搜索「${PROVIDER_LABELS[state.onlineProvider]}」歌曲，或扫码登录后打开「我的歌单」`;
    } else {
      empty.textContent = state.tracks.length
        ? "没有匹配的歌曲"
        : "曲库为空\n点击上方「+ 文件夹」或直接拖入音乐文件开始听歌";
    }
    empty.style.whiteSpace = "pre-line";
    trackListEl.appendChild(empty);
    return;
  }

  for (const t of list) {
    const isActive = t.id === state.selectedTrackId;
    const isPlaying = isActive && !audio.paused && !audio.ended;
    const row = document.createElement("div");
    row.className = `track-row${isActive ? " active" : ""}`;
    row.dataset.trackId = t.id;
    row.addEventListener("click", () => {
      void selectTrack(t.id, true, list);
      if (state.activeTab !== "online") setDrawerOpen(false);
    });
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openTrackContextMenu(e.clientX, e.clientY, t, list);
    });

    const stEl = document.createElement("span");
    stEl.className = "track-state";
    stEl.textContent = isActive ? (isPlaying ? "♪" : "⏸") : "";

    const img = document.createElement("img");
    img.className = "track-cover";
    img.src = coverUrlFor(t);
    img.loading = "lazy";
    img.onerror = () => {
      img.onerror = null;
      img.src = FALLBACK_COVER;
    };

    const meta = document.createElement("div");
    meta.className = "track-meta";
    const title = document.createElement("div");
    title.className = "track-title";
    title.textContent = t.title;
    const sub = document.createElement("div");
    sub.className = "track-sub";
    sub.textContent =
      [t.artist, t.album].filter(Boolean).join(" · ") ||
      PROVIDER_LABELS[t.source] ||
      (t.source === "navidrome" ? "Navidrome" : "本地文件");
    meta.append(title, sub);

    const badge = document.createElement("span");
    badge.className = "track-badge";
    badge.textContent = PROVIDER_SHORT[t.source] || "音";

    const dur = document.createElement("span");
    dur.className = "track-dur";
    dur.textContent = fmtDur(t.duration);

    row.append(stEl, img, meta);

    if (t.paid || t.vip) {
      const vipEl = document.createElement("span");
      const provSt = state.onlineStatus[t.source];
      const userIsVip = Boolean(provSt?.loggedIn && provSt.user?.isVip === true);
      if (t.paid) {
        vipEl.className = "track-vip-badge is-locked";
        vipEl.textContent = "付费";
        vipEl.title = "付费数字专辑/单曲，需单独购买后方可完整播放";
      } else {
        vipEl.className = `track-vip-badge ${userIsVip ? "is-unlocked" : "is-locked"}`;
        vipEl.textContent = "VIP";
        vipEl.title = userIsVip
          ? "VIP 歌曲（当前账号为会员，可正常播放）"
          : "VIP 歌曲（当前账号非会员，可能无法完整播放或仅支持试听）";
      }
      row.appendChild(vipEl);
    }

    row.append(badge, dur);

    if (t.source === "lxmusic") {
      const dl = document.createElement("button");
      dl.type = "button";
      dl.className = "dl-btn";
      dl.title = "下载到本地曲库";
      dl.setAttribute("aria-label", "下载到本地曲库");
      dl.innerHTML = DL_ICON_SVG;
      dl.addEventListener("click", (e) => {
        e.stopPropagation();
        void downloadLxTrack(t);
      });
      row.appendChild(dl);
      if (state.downloads[t.id]) {
        syncRowDownloadUI(row, state.downloads[t.id]);
      }
    }

    const like = document.createElement("button");
    like.type = "button";
    like.className = `like-btn${t.liked ? " liked" : ""}`;
    like.textContent = t.liked ? "♥" : "♡";
    like.addEventListener("click", (e) => {
      e.stopPropagation();
      void toggleLike(t.id);
    });

    row.appendChild(like);
    trackListEl.appendChild(row);
  }
}

const DL_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="M7 10.5l5 5 5-5"/><path d="M5 19h14"/></svg>';
const DL_SPIN_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 4a8 8 0 1 0 8 8"/></svg>';
const DL_DONE_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDownloadLabel(dlState) {
  if (dlState.stage === "resolving") return "解析中…";
  if (dlState.stage === "saving") return "写入曲库…";
  if (dlState.total > 0 && dlState.percent != null) {
    return `${dlState.percent}% · ${fmtBytes(dlState.loaded)} / ${fmtBytes(dlState.total)}`;
  }
  if (dlState.loaded > 0) return `已下载 ${fmtBytes(dlState.loaded)}`;
  return "准备下载…";
}

function syncRowDownloadUI(row, dlState) {
  const meta = row.querySelector(".track-meta");
  const btn = row.querySelector(".dl-btn");
  let prog = row.querySelector(".dl-progress");

  if (dlState?.status === "downloading") {
    if (meta && !prog) {
      prog = document.createElement("div");
      prog.className = "dl-progress";
      prog.innerHTML =
        '<div class="dl-progress-bar"><div class="dl-progress-fill"></div></div><span class="dl-progress-text"></span>';
      meta.appendChild(prog);
    }
    if (prog) {
      const fill = prog.querySelector(".dl-progress-fill");
      const text = prog.querySelector(".dl-progress-text");
      if (dlState.percent != null) {
        fill.classList.remove("indeterminate");
        fill.style.width = `${dlState.percent}%`;
      } else {
        fill.classList.add("indeterminate");
        fill.style.width = "";
      }
      text.textContent = formatDownloadLabel(dlState);
    }
    if (btn) {
      btn.disabled = true;
      btn.classList.remove("downloaded");
      if (!btn.classList.contains("loading")) {
        btn.classList.add("loading");
        btn.innerHTML = DL_SPIN_SVG;
      }
      btn.title = formatDownloadLabel(dlState);
    }
    return;
  }

  if (prog) prog.remove();
  if (!btn) return;
  if (dlState?.status === "done") {
    btn.disabled = true;
    btn.classList.remove("loading");
    btn.classList.add("downloaded");
    btn.innerHTML = DL_DONE_SVG;
    btn.title = "已下载到曲库";
  } else {
    btn.disabled = false;
    btn.classList.remove("loading", "downloaded");
    btn.innerHTML = DL_ICON_SVG;
    btn.title = "下载到本地曲库";
  }
}

function updateDownloadRowUI(trackId) {
  for (const row of trackListEl.children) {
    if (row.dataset?.trackId === trackId) {
      syncRowDownloadUI(row, state.downloads[trackId]);
    }
  }
}

async function downloadLxTrack(track) {
  const cur = state.downloads[track.id];
  if (cur?.status === "downloading" || cur?.status === "done") return;

  state.downloads[track.id] = {
    status: "downloading",
    stage: "resolving",
    loaded: 0,
    total: null,
    percent: null,
  };
  updateDownloadRowUI(track.id);

  try {
    const res = await fetch(`/api/library/tracks/${encodeURIComponent(track.id)}/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        quality: state.lxQuality,
        dir: state.downloadDir || undefined,
      }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }

    let doneRes = null;
    const handleEvent = (ev) => {
      if (!ev || typeof ev !== "object") return;
      if (ev.type === "progress") {
        state.downloads[track.id] = {
          status: "downloading",
          stage: ev.stage || "downloading",
          loaded: ev.loaded || 0,
          total: ev.total ?? null,
          percent: ev.percent ?? null,
        };
        updateDownloadRowUI(track.id);
      } else if (ev.type === "error") {
        throw new Error(ev.error || "下载失败");
      } else if (ev.type === "done" || ev.ok) {
        doneRes = ev;
      }
    };

    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) handleEvent(JSON.parse(line));
        }
      }
      const tail = (buf + decoder.decode()).trim();
      if (tail) handleEvent(JSON.parse(tail));
    } else {
      handleEvent(await res.json());
    }

    if (!doneRes) throw new Error("下载连接意外中断");

    state.downloads[track.id] = { status: "done" };
    updateDownloadRowUI(track.id);
    if (doneRes.track && !state.tracks.some((x) => x.id === doneRes.track.id)) {
      state.tracks.push(doneRes.track);
    }
    showToast(`已下载到曲库：${doneRes.path}`);
  } catch (err) {
    delete state.downloads[track.id];
    updateDownloadRowUI(track.id);
    showToast(`下载失败：${err.message || err}`, true);
  }
}

function updateLxUI() {
  const qSel = $("lx-quality-select");
  if (qSel && qSel.value !== state.lxQuality) {
    qSel.value = state.lxQuality;
  }
  const dirEl = $("lx-download-dir");
  const resetBtn = $("btn-lx-dir-reset");
  if (dirEl) {
    dirEl.textContent = state.downloadDir ? `下载目录：${state.downloadDir}` : "下载目录：默认";
    dirEl.title = state.downloadDir || "默认下载目录（系统音乐目录 / YoYO Music）";
  }
  if (resetBtn) {
    resetBtn.hidden = !state.downloadDir;
  }
  const sel = $("lx-script-select");
  const rmBtn = $("btn-lx-remove");
  const scripts = state.lxStatus?.scripts || [];
  sel.innerHTML = "";
  const fmtVer = (v) => (v ? (/^v/i.test(v) ? ` ${v}` : ` v${v}`) : "");
  if (!scripts.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "（尚未导入自定义源脚本）";
    sel.appendChild(opt);
    rmBtn.hidden = true;
  } else {
    for (const s of scripts) {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = `${s.name}${fmtVer(s.version)}`;
      if (s.id === state.lxStatus.activeId) opt.selected = true;
      sel.appendChild(opt);
    }
    rmBtn.hidden = false;
  }

  const supported = Object.keys(state.lxStatus?.activeScript?.sources || {});
  if (supported.length && !supported.includes(state.lxPlatform)) {
    const pick = ["wy", "tx", "kg", "kw"].find((p) => supported.includes(p));
    if (pick) state.lxPlatform = pick;
  }
  document.querySelectorAll(".lx-plat-btn").forEach((btn) => {
    const p = btn.dataset.plat || "";
    btn.classList.toggle("active", p === state.lxPlatform);
    btn.disabled = supported.length > 0 && !supported.includes(p);
  });
  updateLxSummary();
}

function updateLxSummary() {
  const el = $("lx-summary-label");
  if (!el) return;
  const platLabels = { wy: "网易云", tx: "QQ", kg: "酷狗", kw: "酷我" };
  const script = state.lxStatus?.activeScript;
  const ver = script?.version ? (/^v/i.test(script.version) ? ` ${script.version}` : ` v${script.version}`) : "";
  const scriptText = script ? `${script.name}${ver}` : "未导入脚本";
  const dirText = state.downloadDir || "默认目录";
  el.textContent = `${platLabels[state.lxPlatform] || "网易云"} · ${scriptText} · ${dirText}`;
}

function updateOnlineAccountUI() {
  const isLx = state.onlineProvider === "lxmusic";
  $("online-account-row").hidden = isLx;
  $("lx-panel").hidden = !isLx;
  const qSel = $("lx-quality-select");
  if (qSel) qSel.hidden = !isLx;
  if (isLx) {
    updateLxUI();
    return;
  }
  const st = state.onlineStatus[state.onlineProvider];
  const label = $("online-account-label");
  const vipBadge = $("online-vip-badge");
  const loginBtn = $("btn-online-login");
  const plBtn = $("btn-online-playlists");
  const logoutBtn = $("btn-online-logout");
  if (st?.loggedIn) {
    label.textContent = `${PROVIDER_LABELS[state.onlineProvider]}：${st.user?.nickname || "已登录"}`;
    const isVip = st.user?.isVip === true;
    if (vipBadge) {
      vipBadge.hidden = !isVip;
      if (isVip) {
        const txt = st.user?.vipLabel || "VIP";
        vipBadge.textContent = txt;
        vipBadge.title = `${PROVIDER_LABELS[state.onlineProvider]} ${txt} 会员`;
      }
    }
    loginBtn.textContent = "切换账号";
    loginBtn.classList.remove("primary");
    plBtn.classList.add("primary");
    logoutBtn.hidden = false;
  } else {
    label.textContent = `${PROVIDER_LABELS[state.onlineProvider]}：未登录`;
    if (vipBadge) vipBadge.hidden = true;
    loginBtn.textContent = "扫码登录";
    loginBtn.classList.add("primary");
    plBtn.classList.remove("primary");
    logoutBtn.hidden = true;
  }
}

async function refreshOnlineStatus(provider = state.onlineProvider, { autoLoadPlaylists = true } = {}) {
  if (provider === "lxmusic") {
    try {
      const res = await apiJson("/api/online/lxmusic/status");
      state.lxStatus = res;
    } catch (err) {
      showToast(`读取洛雪状态失败：${err.message}`);
    }
    updateOnlineAccountUI();
    return;
  }
  try {
    const res = await apiJson(`/api/online/${provider}/status`);
    state.onlineStatus[provider] = res;
  } catch (err) {
    state.onlineStatus[provider] = { loggedIn: false, error: err.message };
  }
  updateOnlineAccountUI();
  if (state.activeTab === "online" && provider === state.onlineProvider) {
    if (
      autoLoadPlaylists &&
      state.onlineStatus[provider]?.loggedIn &&
      !state.onlinePlaylists.length &&
      !state.onlineTracks.length
    ) {
      void loadOnlinePlaylists({ autoSelectFirst: true, silentEmpty: true });
    } else {
      renderTracks();
    }
  }
}

let onlineSearchSeq = 0;

async function runOnlineSearch() {
  const q = $("online-search-input").value.trim();
  if (!q) return;
  const seq = ++onlineSearchSeq;
  onlineTrackLoadSeq += 1;
  const provider = state.onlineProvider;
  const platform = state.lxPlatform;
  const btn = $("btn-online-search");
  state.activePlaylistId = "";
  $("online-playlists").querySelectorAll(".folder-chip.active").forEach((c) => c.classList.remove("active"));
  await withBusy(btn, async () => {
    const platLabels = { wy: "网易云", tx: "QQ", kg: "酷狗", kw: "酷我" };
    const label = provider === "lxmusic" ? (platLabels[platform] || PROVIDER_LABELS[provider]) : PROVIDER_LABELS[provider];
    state.onlineLoadingText = `正在搜索 ${label}…`;
    renderTracks();
    try {
      const platQs = provider === "lxmusic" ? `&platform=${encodeURIComponent(platform)}` : "";
      const res = await apiJson(
        `/api/online/${provider}/search?q=${encodeURIComponent(q)}&limit=30${platQs}`
      );
      if (seq !== onlineSearchSeq) return;
      state.onlineLoadingText = "";
      const likedIds = new Set(state.tracks.filter((t) => t.liked).map((t) => t.id));
      state.onlineTracks = (Array.isArray(res.tracks) ? res.tracks : []).map((t) => ({
        ...t,
        liked: likedIds.has(t.id),
      }));
      renderTracks();
      if (!state.onlineTracks.length) showToast("未找到匹配歌曲");
    } catch (err) {
      if (seq !== onlineSearchSeq) return;
      state.onlineLoadingText = "";
      renderTracks();
      showToast(`搜索失败：${err.message}`, true);
    }
  });
}

async function selectOnlinePlaylist(pl, provider = state.onlineProvider) {
  const seq = ++onlineTrackLoadSeq;
  state.activePlaylistId = String(pl.id);
  try {
    localStorage.setItem(`yoyo_last_playlist_${provider}`, String(pl.id));
  } catch {}
  const wrap = $("online-playlists");
  wrap.querySelectorAll(".folder-chip").forEach((c) => {
    const isThis = c.dataset.playlistId === String(pl.id);
    c.classList.toggle("active", isThis);
    c.classList.toggle("is-loading", isThis);
  });
  state.onlineLoadingText = `正在加载「${pl.name}」…`;
  renderTracks();
  try {
    const src = pl.meta?.source ?? "";
    const tr = await apiJson(
      `/api/online/${provider}/playlist/tracks?id=${encodeURIComponent(pl.id)}&source=${encodeURIComponent(src)}`
    );
    if (seq !== onlineTrackLoadSeq || provider !== state.onlineProvider) return;
    state.onlineLoadingText = "";
    const likedIds = new Set(state.tracks.filter((t) => t.liked).map((t) => t.id));
    state.onlineTracks = (Array.isArray(tr.tracks) ? tr.tracks : []).map((t) => ({
      ...t,
      liked: likedIds.has(t.id),
    }));
    renderTracks();
  } catch (err) {
    if (seq !== onlineTrackLoadSeq || provider !== state.onlineProvider) return;
    state.onlineLoadingText = "";
    renderTracks();
    showToast(`加载歌单失败：${err.message}`, true);
  } finally {
    if (seq === onlineTrackLoadSeq) {
      wrap.querySelectorAll(".folder-chip.is-loading").forEach((c) => c.classList.remove("is-loading"));
    }
  }
}

async function loadOnlinePlaylists({ autoSelectFirst = false, silentEmpty = false } = {}) {
  const provider = state.onlineProvider;
  if (provider === "lxmusic") return;
  const btn = $("btn-online-playlists");
  const wrap = $("online-playlists");
  if (btn && btn.disabled) return;
  const seq = ++onlinePlaylistSeq;
  await withBusy(btn, async () => {
    const origText = btn ? btn.textContent : "我的歌单";
    if (btn) {
      btn.classList.add("is-loading");
      btn.textContent = "加载中…";
    }
    if (!state.onlineTracks.length) {
      state.onlineLoadingText = `正在加载「${PROVIDER_LABELS[provider]}」歌单…`;
      renderTracks();
    }
    try {
      const res = await apiJson(`/api/online/${provider}/playlists`);
      if (seq !== onlinePlaylistSeq || provider !== state.onlineProvider) return;
      const list = Array.isArray(res.playlists) ? res.playlists : [];
      state.onlinePlaylists = list;
      wrap.innerHTML = "";
      if (!list.length) {
        state.onlineLoadingText = "";
        renderTracks();
        if (!silentEmpty) showToast("暂无歌单（请先扫码登录）");
        return;
      }
      for (const pl of list) {
        const chip = document.createElement("div");
        chip.className = "folder-chip clickable";
        chip.dataset.playlistId = String(pl.id);
        if (String(pl.id) === state.activePlaylistId) chip.classList.add("active");
        const label = document.createElement("span");
        label.textContent = pl.trackCount ? `${pl.name} (${pl.trackCount})` : pl.name;
        chip.appendChild(label);
        chip.addEventListener("click", () => void selectOnlinePlaylist(pl, provider));
        wrap.appendChild(chip);
      }
      if (autoSelectFirst) {
        let savedId = "";
        try {
          savedId = localStorage.getItem(`yoyo_last_playlist_${provider}`) || "";
        } catch {}
        const target = list.find((p) => String(p.id) === savedId) || list[0];
        if (target) {
          void selectOnlinePlaylist(target, provider);
          return;
        }
      }
      state.onlineLoadingText = "";
      renderTracks();
    } catch (err) {
      if (seq !== onlinePlaylistSeq || provider !== state.onlineProvider) return;
      state.onlineLoadingText = "";
      renderTracks();
      if (!silentEmpty) showToast(`获取歌单失败：${err.message}`, true);
    } finally {
      if (btn) {
        btn.classList.remove("is-loading");
        btn.textContent = origText;
      }
    }
  });
}

function stopQrLogin() {
  qrSessionId += 1;
  clearTimeout(qrPollTimer);
  qrPollTimer = 0;
  $("qr-modal").hidden = true;
}

async function startQrLogin() {
  const session = ++qrSessionId;
  clearTimeout(qrPollTimer);
  qrPollTimer = 0;
  const provider = state.onlineProvider;
  const modal = $("qr-modal");
  const frameEl = $("qr-frame");
  const img = $("qr-img");
  const placeholder = $("qr-placeholder");
  const overlay = $("qr-overlay");
  const overlayText = $("qr-overlay-text");
  const overlayRefresh = $("btn-qr-overlay-refresh");
  const statusEl = $("qr-status");
  const setOverlay = (text, showRefresh = false) => {
    if (!overlay) return;
    if (!text) {
      overlay.hidden = true;
      return;
    }
    overlayText.textContent = text;
    if (overlayRefresh) overlayRefresh.hidden = !showRefresh;
    overlay.hidden = false;
  };
  const showPlaceholder = () => {
    img.hidden = true;
    img.removeAttribute("src");
    placeholder.hidden = false;
    setOverlay("");
  };
  if (frameEl) {
    frameEl.dataset.channel = provider === "qq" ? state.qrChannel : provider;
  }
  $("qr-title").textContent = `${PROVIDER_LABELS[provider]} 扫码登录`;
  $("qr-channels").hidden = provider !== "qq";
  img.onload = () => {
    if (session !== qrSessionId) return;
    placeholder.hidden = true;
    img.hidden = false;
  };
  img.onerror = () => {
    if (session !== qrSessionId) return;
    showPlaceholder();
    statusEl.textContent = "二维码图片加载失败，请点击下方刷新重试";
  };
  showPlaceholder();
  statusEl.textContent = "正在生成二维码…";
  modal.hidden = false;

  try {
    const body = provider === "qq" ? { channel: state.qrChannel } : {};
    const res = await apiJson(`/api/online/${provider}/qr/start`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (session !== qrSessionId) return;
    if (!res.key || !res.qrImg) {
      showPlaceholder();
      statusEl.textContent = "未能获取二维码，请点击下方刷新重试";
      return;
    }
    img.src = res.qrImg.startsWith("data:") || res.qrImg.startsWith("http")
      ? res.qrImg
      : `data:image/png;base64,${res.qrImg}`;
    statusEl.textContent = `请使用手机扫码登录 ${PROVIDER_LABELS[provider]}`;

    const poll = async () => {
      if (session !== qrSessionId) return;
      try {
        const chk = await apiJson(`/api/online/${provider}/qr/check?key=${encodeURIComponent(res.key)}`);
        if (session !== qrSessionId) return;
        statusEl.textContent = chk.message || "等待扫码…";
        if (chk.status === "scanned") {
          setOverlay("已扫码，请在手机上确认", false);
        } else if (chk.status === "waiting") {
          setOverlay("");
        }
        if (chk.status === "confirmed") {
          stopQrLogin();
          showToast(`${PROVIDER_LABELS[provider]} 登录成功`);
          state.onlinePlaylists = [];
          state.onlineTracks = [];
          await refreshOnlineStatus(provider, { autoLoadPlaylists: false });
          void loadOnlinePlaylists({ autoSelectFirst: true });
          return;
        }
        if (chk.status === "expired") {
          qrPollTimer = 0;
          setOverlay("二维码已过期", true);
          return;
        }
      } catch {}
      if (session === qrSessionId) {
        qrPollTimer = setTimeout(() => void poll(), 2000);
      }
    };
    qrPollTimer = setTimeout(() => void poll(), 2000);
  } catch (err) {
    if (session === qrSessionId) {
      statusEl.textContent = `启动失败：${err.message}`;
    }
  }
}

function syncTabPanels() {
  const tab = state.activeTab;
  const isOnline = tab === "online";
  const isNav = tab === "navidrome";
  $("online-panel").hidden = !isOnline;
  navPanel.hidden = !isNav;
  $("local-toolbar").hidden = isOnline || isNav;
  folderChipsEl.hidden = isOnline || isNav;
}

function bindUI() {
  if (openDrawerBtn) {
    openDrawerBtn.addEventListener("click", () => setDrawerOpen(true));
  }
  $("btn-close-drawer").addEventListener("click", () => setDrawerOpen(false));
  backdrop.addEventListener("click", () => setDrawerOpen(false));

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.activeTab = btn.dataset.tab || "all";
      syncTabPanels();
      if (state.activeTab === "online") {
        void refreshOnlineStatus();
      }
      renderTracks();
    });
  });

  document.querySelectorAll(".provider-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".provider-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      onlineSearchSeq++;
      onlinePlaylistSeq++;
      onlineTrackLoadSeq++;
      state.onlineProvider = btn.dataset.provider || "kugou";
      state.onlineTracks = [];
      state.onlinePlaylists = [];
      state.activePlaylistId = "";
      state.onlineLoadingText = "";
      $("online-playlists").innerHTML = "";
      void refreshOnlineStatus();
      renderTracks();
    });
  });

  $("btn-online-search").addEventListener("click", () => void runOnlineSearch());
  $("online-search-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") void runOnlineSearch();
  });
  const lxModal = $("lx-settings-modal");
  let lxDiscovered = [];
  let lxCheckingAll = false;

  const formatProbeText = (r) => {
    if (!r) return "未检测";
    if (r.status === "checking") return "检测中…";
    if (r.status === "ok") return `可用 ${r.latencyMs || 0}ms`;
    if (r.status === "loaded") return `仅可加载 (${r.error || "无有效链接"})`;
    return `异常 (${r.error || "未知"})`;
  };

  const renderLxDiscoverList = () => {
    const list = $("lx-discover-list");
    const checkAllBtn = $("btn-lx-check-all");
    const importOkBtn = $("btn-lx-import-ok");
    const summary = $("lx-discover-summary");
    if (!list) return;
    checkAllBtn.disabled = !lxDiscovered.length || lxCheckingAll;
    const okItems = lxDiscovered.filter((x) => x.probe?.status === "ok");
    importOkBtn.disabled = !okItems.length || lxCheckingAll;
    const errCount = lxDiscovered.filter((x) => x.probe?.status === "error").length;
    const loadedCount = lxDiscovered.filter((x) => x.probe?.status === "loaded").length;
    summary.textContent = lxDiscovered.length
      ? `共 ${lxDiscovered.length} 个 · 可用 ${okItems.length} · 仅加载 ${loadedCount} · 异常 ${errCount}`
      : "";

    if (!lxDiscovered.length) {
      list.innerHTML = `<div class="lx-discover-empty">点击「批量获取链接」从来源仓库拉取音源列表</div>`;
      return;
    }
    list.innerHTML = "";
    const importedUrls = new Set((state.lxStatus?.scripts || []).map((s) => s.sourceUrl).filter(Boolean));
    for (const item of lxDiscovered) {
      const row = document.createElement("div");
      row.className = "lx-discover-row";

      const meta = document.createElement("div");
      meta.className = "lx-discover-meta";
      const nameEl = document.createElement("div");
      nameEl.className = "lx-discover-name";
      const plats = Array.isArray(item.probe?.sources) && item.probe.sources.length
        ? ` [${item.probe.sources.join("/")}]`
        : "";
      nameEl.textContent = `${item.name}${plats}`;
      const urlEl = document.createElement("div");
      urlEl.className = "lx-discover-url";
      urlEl.textContent = item.url;
      urlEl.title = item.url;
      meta.append(nameEl, urlEl);

      const badge = document.createElement("span");
      const st = item.probe?.status || "idle";
      badge.className = `lx-status-badge ${st === "idle" || st === "checking" ? "" : st}`;
      badge.textContent = formatProbeText(item.probe);
      badge.title = item.probe?.error || "";

      const chkBtn = document.createElement("button");
      chkBtn.type = "button";
      chkBtn.className = "pill-btn";
      chkBtn.textContent = "检测";
      chkBtn.disabled = lxCheckingAll || st === "checking";
      chkBtn.addEventListener("click", async () => {
        item.probe = { status: "checking" };
        renderLxDiscoverList();
        try {
          item.probe = await apiJson("/api/online/lxmusic/scripts/check", {
            method: "POST",
            body: JSON.stringify({ url: item.url, mirrors: item.mirrors || [] }),
          });
        } catch (err) {
          item.probe = { status: "error", error: err.message };
        }
        renderLxDiscoverList();
      });

      const impBtn = document.createElement("button");
      impBtn.type = "button";
      impBtn.className = "pill-btn primary";
      const already = importedUrls.has(item.url) || (item.probe?.url && importedUrls.has(item.probe.url));
      impBtn.textContent = already ? "更新" : "导入";
      impBtn.disabled = lxCheckingAll;
      impBtn.addEventListener("click", async () => {
        impBtn.disabled = true;
        try {
          const res = await apiJson("/api/online/lxmusic/scripts/import-url", {
            method: "POST",
            body: JSON.stringify({ url: item.url, mirrors: item.mirrors || [] }),
          });
          state.lxStatus = res;
          updateLxUI();
          renderLxDiscoverList();
          showToast(`已导入：${res.activeScript?.name || item.name}`);
        } catch (err) {
          showToast(`导入失败：${err.message}`, true);
          impBtn.disabled = false;
        }
      });

      row.append(meta, badge, chkBtn, impBtn);
      list.appendChild(row);
    }
  };

  $("btn-lx-settings").addEventListener("click", () => {
    lxModal.hidden = false;
    renderLxDiscoverList();
  });
  $("btn-lx-settings-close").addEventListener("click", () => {
    lxModal.hidden = true;
  });
  lxModal.addEventListener("click", (e) => {
    if (e.target === lxModal) lxModal.hidden = true;
  });

  $("btn-lx-upload").addEventListener("click", async () => {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!invoke) return showToast("请在桌面端窗口中导入脚本");
    try {
      const picked = await invoke("pick_lx_script");
      if (!picked || !picked.code) return;
      showToast("正在验证并导入脚本…");
      const res = await apiJson("/api/online/lxmusic/scripts/import", {
        method: "POST",
        body: JSON.stringify({ fileName: picked.fileName, code: picked.code }),
      });
      state.lxStatus = res;
      updateLxUI();
      showToast(`已导入：${res.activeScript?.name || picked.fileName}`);
    } catch (err) {
      showToast(`导入失败：${err?.message || err || "未知错误"}`, true);
    }
  });

  $("btn-lx-url-check").addEventListener("click", async () => {
    const url = $("lx-url-input").value.trim();
    const stEl = $("lx-url-status");
    if (!url) return showToast("请输入脚本链接");
    stEl.className = "lx-url-status";
    stEl.textContent = "正在下载并检测…";
    try {
      const r = await apiJson("/api/online/lxmusic/scripts/check", {
        method: "POST",
        body: JSON.stringify({ url }),
      });
      stEl.className = `lx-url-status ${r.status || ""}`;
      const plats = Array.isArray(r.sources) && r.sources.length ? ` · 平台: ${r.sources.join("/")}` : "";
      stEl.textContent = `${r.name ? r.name + " · " : ""}${formatProbeText(r)}${plats}`;
    } catch (err) {
      stEl.className = "lx-url-status error";
      stEl.textContent = `检测失败：${err.message}`;
    }
  });

  $("btn-lx-url-import").addEventListener("click", async () => {
    const url = $("lx-url-input").value.trim();
    const stEl = $("lx-url-status");
    if (!url) return showToast("请输入脚本链接");
    const btn = $("btn-lx-url-import");
    await withBusy(btn, async () => {
      stEl.className = "lx-url-status";
      stEl.textContent = "正在下载并导入…";
      try {
        const res = await apiJson("/api/online/lxmusic/scripts/import-url", {
          method: "POST",
          body: JSON.stringify({ url }),
        });
        state.lxStatus = res;
        updateLxUI();
        renderLxDiscoverList();
        stEl.className = "lx-url-status ok";
        stEl.textContent = `已导入：${res.activeScript?.name || url}`;
        showToast(`已导入：${res.activeScript?.name || url}`);
      } catch (err) {
        stEl.className = "lx-url-status error";
        stEl.textContent = `导入失败：${err.message}`;
        showToast(`导入失败：${err.message}`, true);
      }
    });
  });

  $("btn-lx-discover").addEventListener("click", async () => {
    const btn = $("btn-lx-discover");
    await withBusy(btn, async () => {
      try {
        const res = await apiJson("/api/online/lxmusic/sources/discover");
        const prev = new Map(lxDiscovered.map((x) => [x.slug, x.probe]));
        lxDiscovered = (Array.isArray(res.sources) ? res.sources : []).map((s) => ({
          ...s,
          probe: prev.get(s.slug) || null,
        }));
        renderLxDiscoverList();
        showToast(`已获取 ${lxDiscovered.length} 个音源链接`);
      } catch (err) {
        showToast(`获取失败：${err.message}`, true);
      }
    });
  });

  $("btn-lx-check-all").addEventListener("click", async () => {
    if (!lxDiscovered.length || lxCheckingAll) return;
    lxCheckingAll = true;
    for (const item of lxDiscovered) item.probe = { status: "checking" };
    renderLxDiscoverList();
    let idx = 0;
    const worker = async () => {
      while (idx < lxDiscovered.length) {
        const cur = lxDiscovered[idx++];
        try {
          cur.probe = await apiJson("/api/online/lxmusic/scripts/check", {
            method: "POST",
            body: JSON.stringify({ url: cur.url, mirrors: cur.mirrors || [] }),
          });
        } catch (err) {
          cur.probe = { status: "error", error: err.message };
        }
        renderLxDiscoverList();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    lxCheckingAll = false;
    renderLxDiscoverList();
    const okCount = lxDiscovered.filter((x) => x.probe?.status === "ok").length;
    showToast(`检测完成：${okCount}/${lxDiscovered.length} 个可用`);
  });

  $("btn-lx-import-ok").addEventListener("click", async () => {
    const okItems = lxDiscovered.filter((x) => x.probe?.status === "ok");
    if (!okItems.length) return;
    const btn = $("btn-lx-import-ok");
    await withBusy(btn, async () => {
      let ok = 0;
      for (const item of okItems) {
        try {
          const res = await apiJson("/api/online/lxmusic/scripts/import-url", {
            method: "POST",
            body: JSON.stringify({ url: item.probe?.url || item.url, mirrors: item.mirrors || [] }),
          });
          state.lxStatus = res;
          ok++;
        } catch {}
      }
      updateLxUI();
      renderLxDiscoverList();
      showToast(`已导入 ${ok}/${okItems.length} 个可用音源`);
    });
  });
  $("lx-script-select").addEventListener("change", async (e) => {
    const id = e.target.value;
    if (!id) return;
    const prevPlat = state.lxPlatform;
    try {
      const res = await apiJson("/api/online/lxmusic/scripts/select", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      state.lxStatus = res;
      updateLxUI();
      showToast(`已切换：${res.activeScript?.name || ""}`);
      if (state.lxPlatform !== prevPlat && $("online-search-input").value.trim()) {
        onlineSearchSeq++;
        state.onlineTracks = [];
        renderTracks();
        void runOnlineSearch();
      }
    } catch (err) {
      updateLxUI();
      showToast(`切换失败：${err.message}`);
    }
  });
  $("btn-lx-remove").addEventListener("click", async () => {
    const id = state.lxStatus?.activeId;
    if (!id) return;
    try {
      const res = await apiJson("/api/online/lxmusic/scripts/remove", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      state.lxStatus = res;
      updateLxUI();
      showToast("已删除脚本");
    } catch (err) {
      showToast(`删除失败：${err.message}`);
    }
  });
  const lxToggle = $("btn-lx-config-toggle");
  const lxDrawer = $("lx-config-drawer");
  if (lxToggle && lxDrawer) {
    lxToggle.addEventListener("click", () => {
      const open = lxDrawer.hidden;
      lxDrawer.hidden = !open;
      lxToggle.setAttribute("aria-expanded", String(open));
      lxToggle.textContent = open ? "收起 ▴" : "设置 ▾";
    });
  }
  document.querySelectorAll(".lx-plat-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.disabled) return;
      const nextPlat = btn.dataset.plat || "wy";
      if (nextPlat === state.lxPlatform) return;
      state.lxPlatform = nextPlat;
      document.querySelectorAll(".lx-plat-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      updateLxSummary();
      onlineSearchSeq++;
      state.onlineTracks = [];
      renderTracks();
      if ($("online-search-input").value.trim()) {
        void runOnlineSearch();
      }
    });
  });
  $("lx-quality-select").addEventListener("change", (e) => {
    state.lxQuality = e.target.value || "320k";
    localStorage.setItem("yoyo_lx_quality", state.lxQuality);
  });
  $("btn-lx-dir").addEventListener("click", async () => {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!invoke) return showToast("请在桌面端窗口中选择下载目录");
    const folder = await invoke("pick_folder");
    if (!folder) return;
    state.downloadDir = folder;
    localStorage.setItem("yoyo_download_dir", folder);
    updateLxUI();
    showToast(`下载目录已设为：${folder}`);
  });
  $("btn-lx-dir-reset").addEventListener("click", () => {
    state.downloadDir = "";
    localStorage.removeItem("yoyo_download_dir");
    updateLxUI();
    showToast("已恢复默认下载目录");
  });
  $("btn-online-login").addEventListener("click", () => void startQrLogin());
  $("btn-online-playlists").addEventListener("click", () =>
    void loadOnlinePlaylists({ autoSelectFirst: !state.onlineTracks.length })
  );
  $("btn-online-logout").addEventListener("click", async () => {
    try {
      await apiJson(`/api/online/${state.onlineProvider}/logout`, { method: "POST" });
      onlinePlaylistSeq++;
      onlineTrackLoadSeq++;
      state.onlinePlaylists = [];
      state.onlineTracks = [];
      state.activePlaylistId = "";
      state.onlineLoadingText = "";
      $("online-playlists").innerHTML = "";
      await refreshOnlineStatus(state.onlineProvider, { autoLoadPlaylists: false });
      renderTracks();
      showToast("已退出登录");
    } catch (err) {
      showToast(`退出失败：${err.message}`);
    }
  });
  $("btn-qr-close").addEventListener("click", stopQrLogin);
  $("btn-qr-refresh").addEventListener("click", () => void startQrLogin());
  const overlayRefreshBtn = $("btn-qr-overlay-refresh");
  if (overlayRefreshBtn) overlayRefreshBtn.addEventListener("click", () => void startQrLogin());
  $("qr-modal").addEventListener("click", (e) => {
    if (e.target === $("qr-modal")) stopQrLogin();
  });
  document.querySelectorAll(".qr-ch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".qr-ch-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.qrChannel = btn.dataset.ch || "qq";
      if (state.onlineProvider === "qq") void startQrLogin();
    });
  });

  $("search-input").addEventListener("input", (e) => {
    const val = e.target.value || "";
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      state.searchQuery = val;
      renderTracks();
    }, 150);
  });

  $("btn-add-folder").addEventListener("click", async () => {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!invoke) return showToast("请在桌面端窗口中使用文件夹选择");
    const folder = await invoke("pick_folder");
    if (!folder) return;
    showToast("正在扫描文件夹…");
    try {
      const data = await apiJson("/api/library/folders/add", {
        method: "POST",
        body: JSON.stringify({ path: folder }),
      });
      applyLibraryState(data);
      showToast(`扫描完成，共 ${data.tracks.length} 首歌曲`);
    } catch (err) {
      showToast(`扫描失败：${err.message}`);
    }
  });

  $("btn-add-files").addEventListener("click", async () => {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!invoke) return showToast("请在桌面端窗口中使用文件选择");
    const files = await invoke("pick_audio_files");
    if (!files || !files.length) return;
    try {
      const data = await apiJson("/api/library/files/add", {
        method: "POST",
        body: JSON.stringify({ paths: files }),
      });
      applyLibraryState(data);
      showToast(`已添加 ${files.length} 个文件`);
    } catch (err) {
      showToast(`添加失败：${err.message}`);
    }
  });

  $("btn-rescan").addEventListener("click", () => void rescanLibrary());

  const runNavSearch = async () => {
    const q = $("nav-search-input").value.trim();
    await withBusy($("btn-nav-search"), async () => {
      navStatus.textContent = q ? `正在搜索「${q}」…` : "正在刷新 Navidrome…";
      try {
        const data = await apiJson("/api/library/navidrome/search", {
          method: "POST",
          body: JSON.stringify({ query: q }),
        });
        applyLibraryState(data);
        navStatus.textContent = "搜索结果已合并到曲库";
      } catch (err) {
        navStatus.textContent = `搜索失败：${err.message}`;
      }
    });
  };
  $("btn-nav-search").addEventListener("click", () => void runNavSearch());
  $("nav-search-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") void runNavSearch();
  });

  $("btn-nav-connect").addEventListener("click", async () => {
    const url = $("nav-url").value.trim();
    const username = $("nav-user").value.trim();
    const password = $("nav-pass").value;
    if (!url || !username) {
      navStatus.textContent = "请填写服务器地址和用户名";
      return;
    }
    navStatus.textContent = "正在连接…";
    try {
      const data = await apiJson("/api/library/navidrome/config", {
        method: "POST",
        body: JSON.stringify({ enabled: true, url, username, password }),
      });
      applyLibraryState(data);
      navStatus.textContent = "连接成功，已同步歌曲";
      showToast("Navidrome 已连接");
    } catch (err) {
      navStatus.textContent = `连接失败：${err.message}`;
    }
  });

  $("btn-nav-disconnect").addEventListener("click", async () => {
    try {
      const data = await apiJson("/api/library/navidrome/config", {
        method: "POST",
        body: JSON.stringify({ enabled: false }),
      });
      applyLibraryState(data);
      navStatus.textContent = "已断开";
      showToast("已断开 Navidrome");
    } catch (err) {
      navStatus.textContent = `断开失败：${err.message}`;
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (isContextMenuOpen()) {
      closeContextMenu();
      return;
    }
    if (!$("qr-modal").hidden) {
      stopQrLogin();
      return;
    }
    if (!$("lx-settings-modal").hidden) {
      $("lx-settings-modal").hidden = true;
      return;
    }
    if (state.drawerOpen) {
      setDrawerOpen(false);
    }
  });

  audio.addEventListener("ended", () => {
    if (sleepStopAfterTrack) {
      clearSleepTimer(false);
      showToast("定时停止：当前曲目已播完");
      syncActiveTrackRows();
      notifySubscribers();
      return;
    }
    if (state.loopMode === "one") {
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    if (state.loopMode === "shuffle") {
      shuffleTrack();
      return;
    }
    stepTrack(1);
  });

  ["play", "playing", "pause", "volumechange", "durationchange", "seeked"].forEach((ev) => {
    audio.addEventListener(ev, () => {
      if (ev === "playing") {
        consecutivePlayErrors = 0;
        lastFailedTrackId = "";
      }
      if (ev === "play") ensureAnalyser();
      if (ev === "play" || ev === "pause") syncActiveTrackRows();
      notifySubscribers();
    });
  });

  audio.addEventListener("timeupdate", () => {
    emitIslandState(false);
  });

  const resumeAudioCtx = () => {
    if (audioCtx?.state === "suspended") audioCtx.resume().catch(() => {});
  };
  document.addEventListener("pointerdown", resumeAudioCtx, { passive: true });
  document.addEventListener("keydown", resumeAudioCtx, { passive: true });

  audio.addEventListener("error", () => {
    const code = audio.error?.code;
    const tr = currentTrack();
    const msg =
      tr?.source === "local" && (code === 4 || code === 2)
        ? "本地音频文件可能已移动、删除或格式不受支持，可点击「重新扫描」更新曲库"
        : code === 2
        ? "网络错误，音频加载失败"
        : code === 3
        ? "音频解码失败"
        : code === 4
        ? "不支持的音频格式或音源不可用（可能需要登录/VIP）"
        : "音频播放失败";
    handlePlayFailure(msg);
  });

  if ("mediaSession" in navigator) {
    const ms = navigator.mediaSession;
    const bind = (action, handler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {}
    };
    bind("play", () => audio.play().catch(() => {}));
    bind("pause", () => audio.pause());
    bind("previoustrack", () => stepTrack(-1));
    bind("nexttrack", () => stepTrack(1));
    bind("seekbackward", (d) => {
      audio.currentTime = Math.max(0, (audio.currentTime || 0) - (d?.seekOffset || 5));
    });
    bind("seekforward", (d) => {
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const target = (audio.currentTime || 0) + (d?.seekOffset || 5);
      audio.currentTime = dur > 0 ? Math.min(dur, target) : target;
    });
    bind("seekto", (d) => {
      if (typeof d?.seekTime === "number") audio.currentTime = d.seekTime;
    });
  }

  // Listen for Tauri native drag-and-drop imports
  const listen = window.__TAURI__?.event?.listen;
  if (listen) {
    void listen("library-dropped", async (event) => {
      try {
        const data = await apiJson("/api/library/state");
        applyLibraryState(data);
        const firstId = typeof event.payload === "string" ? event.payload : "";
        if (firstId) {
          void selectTrack(firstId, true);
          setDrawerOpen(false);
        }
        showToast("已导入拖入的音乐");
      } catch {}
    });
  }
}

let islandSupported = false;

function openIslandMode() {
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke || !islandSupported) return;
  emitIslandState(true);
  let pin = true;
  try {
    pin = localStorage.getItem("yoyo.island.pin") !== "0";
  } catch {}
  void invoke("open_island", { alwaysOnTop: pin }).catch((err) => {
    showToast(`灵动岛启动失败：${err}`);
  });
}

function bindWindowControls() {
  const getWin = () => window.__TAURI__?.window?.getCurrentWindow?.();
  const invoke = window.__TAURI__?.core?.invoke;
  const listen = window.__TAURI__?.event?.listen;
  const islandBtn = document.getElementById("btn-win-island");

  if (islandBtn && invoke) {
    void invoke("is_island_supported")
      .then((ok) => {
        islandSupported = Boolean(ok);
        if (!islandSupported) islandBtn.hidden = true;
      })
      .catch(() => {
        islandSupported = false;
      });
    islandBtn.addEventListener("click", openIslandMode);
  }

  if (listen) {
    void listen("island-cmd", (event) => {
      const cmd = event?.payload || {};
      switch (cmd.type) {
        case "toggle-play":
          togglePlay();
          emitIslandState(true);
          break;
        case "prev":
          stepTrack(-1);
          break;
        case "next":
          stepTrack(1);
          break;
        case "set-volume":
          setVolume(cmd.value);
          emitIslandState(true);
          break;
        case "toggle-mute":
          toggleMute();
          emitIslandState(true);
          break;
        case "restore":
          void invoke?.("close_island").catch(() => {});
          break;
        case "request-state":
          emitIslandState(true);
          break;
        default:
          break;
      }
    }).catch(() => {});
  }

  document.getElementById("btn-win-min")?.addEventListener("click", () => {
    void getWin()?.minimize?.();
  });
  document.getElementById("btn-win-max")?.addEventListener("click", () => {
    void getWin()?.toggleMaximize?.();
  });
  document.getElementById("btn-win-close")?.addEventListener("click", () => {
    void getWin()?.close?.();
  });
}

const AUDIO_SINK_KEY = "yoyo_audio_sink_id";
let sleepTimerInterval = 0;
let sleepStopAt = 0;
let sleepStopAfterTrack = false;

function updateSleepBadge() {
  const badge = $("sleep-timer-badge");
  if (!badge) return;
  if (sleepStopAfterTrack) {
    badge.textContent = "本曲后停";
    badge.hidden = false;
    return;
  }
  if (sleepStopAt > 0) {
    const rem = Math.max(0, Math.ceil((sleepStopAt - Date.now()) / 1000));
    const m = Math.floor(rem / 60);
    const s = rem % 60;
    badge.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    badge.hidden = false;
    return;
  }
  badge.hidden = true;
}

function clearSleepTimer(resetSelect = true) {
  if (sleepTimerInterval) {
    clearInterval(sleepTimerInterval);
    sleepTimerInterval = 0;
  }
  sleepStopAt = 0;
  sleepStopAfterTrack = false;
  if (resetSelect) {
    const sel = $("sleep-timer-select");
    if (sel) sel.value = "off";
  }
  updateSleepBadge();
}

function setSleepTimer(mode) {
  clearSleepTimer(false);
  const sel = $("sleep-timer-select");
  if (sel && sel.value !== String(mode)) sel.value = String(mode);
  if (!mode || mode === "off") {
    showToast("已关闭定时停止");
    return;
  }
  if (mode === "track") {
    sleepStopAfterTrack = true;
    updateSleepBadge();
    showToast("将在当前曲目播完后停止");
    return;
  }
  const mins = Number(mode);
  if (!Number.isFinite(mins) || mins <= 0) return;
  sleepStopAt = Date.now() + mins * 60 * 1000;
  updateSleepBadge();
  sleepTimerInterval = setInterval(() => {
    if (Date.now() >= sleepStopAt) {
      clearSleepTimer(true);
      audio.pause();
      showToast("定时时间到，已停止播放");
      return;
    }
    updateSleepBadge();
  }, 1000);
  showToast(`已开启定时停止：${mins} 分钟`);
}

async function setAudioOutputDevice(deviceId) {
  if (typeof audio.setSinkId !== "function") return false;
  const id = String(deviceId || "");
  try {
    await audio.setSinkId(id);
    try {
      localStorage.setItem(AUDIO_SINK_KEY, id);
    } catch {}
    if (audioCtx?.state === "suspended") audioCtx.resume().catch(() => {});
    return true;
  } catch (err) {
    showToast(`切换输出设备失败：${err?.message || "设备不可用"}`, true);
    return false;
  }
}

async function refreshAudioOutputDevices() {
  const sel = $("audio-sink-select");
  if (!sel || typeof audio.setSinkId !== "function" || !navigator.mediaDevices?.enumerateDevices) {
    return;
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter((d) => d.kind === "audiooutput");
    if (!outputs.length) {
      sel.hidden = true;
      return;
    }
    let saved = "";
    try {
      saved = localStorage.getItem(AUDIO_SINK_KEY) || "";
    } catch {}
    sel.innerHTML = "";
    outputs.forEach((dev, idx) => {
      const opt = document.createElement("option");
      opt.value = dev.deviceId;
      opt.textContent = dev.label || (dev.deviceId === "default" ? "系统默认输出" : `音频输出 ${idx + 1}`);
      sel.appendChild(opt);
    });
    if (saved && outputs.some((d) => d.deviceId === saved)) {
      sel.value = saved;
      void audio.setSinkId(saved).catch(() => {});
    }
    sel.hidden = false;
  } catch {
    sel.hidden = true;
  }
}

function bindAudioTools() {
  const sleepSel = $("sleep-timer-select");
  if (sleepSel) {
    sleepSel.addEventListener("change", () => setSleepTimer(sleepSel.value));
  }
  const sinkSel = $("audio-sink-select");
  if (sinkSel) {
    sinkSel.addEventListener("change", async () => {
      const ok = await setAudioOutputDevice(sinkSel.value);
      if (ok) {
        const label = sinkSel.options[sinkSel.selectedIndex]?.textContent || "默认输出";
        showToast(`输出设备已切换：${label}`);
      }
    });
  }
  void refreshAudioOutputDevices();
  if (navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", () => {
      void refreshAudioOutputDevices();
    });
  }
}

const VISUALIZER_MODES = [
  { mode: "tune", label: "调谐", sub: "Tune" },
  { mode: "sonnet", label: "商籁", sub: "Sonnet" },
  { mode: "tempera", label: "凝彩", sub: "Tempera" },
  { mode: "lumiere", label: "绘光", sub: "Lumiere" },
  { mode: "hanabi", label: "花火", sub: "Hanabi" },
  { mode: "machi", label: "町景", sub: "Machi" },
  { mode: "nebbia", label: "雾笺", sub: "Nebbia" },
  { mode: "classic", label: "流光", sub: "Luminous" },
  { mode: "cadenza", label: "心象", sub: "Mindscape" },
  { mode: "partita", label: "云阶", sub: "Partita" },
  { mode: "fume", label: "浮名", sub: "Fume" },
  { mode: "tilt", label: "倾诉", sub: "Tilt" },
  { mode: "claddagh", label: "回环", sub: "Claddagh" },
  { mode: "monet", label: "莫奈", sub: "Monet" },
  { mode: "pendolo", label: "擒纵", sub: "Pendolo" },
  { mode: "cappella", label: "群唱", sub: "Cappella" },
  { mode: "diorama", label: "镜台", sub: "Diorama" },
  { mode: "metaphor", label: "隐喻", sub: "Metaphor" },
  { mode: "still", label: "静止", sub: "Still" },
];

const LOOP_MODE_LABELS = {
  all: "列表循环",
  one: "单曲循环",
  shuffle: "随机播放",
};

const ctxMenuEl = $("context-menu");
const ctxSubmenuEl = $("context-submenu");
let ctxActiveSubBtn = null;

function isContextMenuOpen() {
  return Boolean(ctxMenuEl && !ctxMenuEl.hidden);
}

function closeContextSubmenu() {
  if (ctxSubmenuEl) {
    ctxSubmenuEl.hidden = true;
    ctxSubmenuEl.innerHTML = "";
  }
  if (ctxActiveSubBtn) {
    ctxActiveSubBtn.classList.remove("is-open");
    ctxActiveSubBtn = null;
  }
}

function closeContextMenu() {
  closeContextSubmenu();
  if (ctxMenuEl) {
    ctxMenuEl.hidden = true;
    ctxMenuEl.innerHTML = "";
  }
}

function isEditableOrSelectedTarget(target, win = window) {
  if (target instanceof Element) {
    if (target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")) {
      return true;
    }
  }
  try {
    const sel = win?.getSelection?.();
    if (sel && String(sel).trim().length > 0) return true;
  } catch {}
  return false;
}

function positionMenuEl(el, x, y, anchorRect = null) {
  const pad = 8;
  el.style.left = "0px";
  el.style.top = "0px";
  el.hidden = false;
  const rect = el.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = x;
  let top = y;
  if (anchorRect) {
    if (left + rect.width + pad > vw) {
      left = Math.max(pad, anchorRect.left - rect.width - 4);
    }
    if (top + rect.height + pad > vh) {
      top = Math.max(pad, vh - rect.height - pad);
    }
  } else {
    if (left + rect.width + pad > vw) left = Math.max(pad, vw - rect.width - pad);
    if (top + rect.height + pad > vh) top = Math.max(pad, vh - rect.height - pad);
  }
  el.style.left = `${Math.round(Math.max(pad, left))}px`;
  el.style.top = `${Math.round(Math.max(pad, top))}px`;
}

function buildMenuItems(container, items, isSub = false) {
  container.innerHTML = "";
  for (const item of items) {
    if (!item) continue;
    if (item.type === "sep") {
      const sep = document.createElement("div");
      sep.className = "ctx-sep";
      sep.setAttribute("role", "separator");
      container.appendChild(sep);
      continue;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ctx-item";
    btn.setAttribute("role", "menuitem");
    if (item.danger) btn.classList.add("danger");
    if (item.checked) btn.classList.add("is-active");
    if (item.disabled) btn.disabled = true;

    const labelEl = document.createElement("span");
    labelEl.className = "ctx-item-label";
    labelEl.textContent = item.label;
    btn.appendChild(labelEl);

    const hintText = item.submenu ? "›" : item.checked ? "✓" : (item.hint || "");
    if (hintText) {
      const hintEl = document.createElement("span");
      hintEl.className = "ctx-item-hint";
      hintEl.textContent = hintText;
      btn.appendChild(hintEl);
    }

    if (Array.isArray(item.submenu) && item.submenu.length && !isSub) {
      const openSub = () => {
        if (btn.disabled) return;
        closeContextSubmenu();
        ctxActiveSubBtn = btn;
        btn.classList.add("is-open");
        buildMenuItems(ctxSubmenuEl, item.submenu, true);
        const r = btn.getBoundingClientRect();
        positionMenuEl(ctxSubmenuEl, r.right + 4, r.top - 5, r);
      };
      btn.addEventListener("mouseenter", openSub);
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openSub();
      });
      btn._openSubmenu = openSub;
    } else {
      if (!isSub) {
        btn.addEventListener("mouseenter", () => closeContextSubmenu());
      }
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        closeContextMenu();
        try {
          item.onSelect?.();
        } catch (err) {
          showToast(`操作失败：${err?.message || err}`, true);
        }
      });
    }
    container.appendChild(btn);
  }
}

function openContextMenu(x, y, items) {
  if (!ctxMenuEl) return;
  const cleaned = items.filter((it, idx, arr) => {
    if (!it) return false;
    if (it.type !== "sep") return true;
    if (idx === 0 || idx === arr.length - 1) return false;
    return arr[idx - 1]?.type !== "sep";
  });
  if (!cleaned.length) return;
  closeContextSubmenu();
  buildMenuItems(ctxMenuEl, cleaned, false);
  positionMenuEl(ctxMenuEl, x, y);
}

async function revealPathInExplorer(filePath) {
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) return showToast("仅桌面端支持打开资源管理器");
  try {
    await invoke("reveal_in_explorer", { path: filePath });
  } catch (err) {
    showToast(`打开失败：${err?.message || err}`, true);
  }
}

async function copyTrackText(track) {
  const text = [track.title, track.artist].filter(Boolean).join(" - ");
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast(`已复制：${text}`);
  } catch {
    showToast("复制失败", true);
  }
}

function searchByArtist(track) {
  const artist = String(track?.artist || "").trim();
  if (!artist) return showToast("该曲目没有歌手信息");
  if (state.activeTab === "online") {
    const input = $("online-search-input");
    if (input) input.value = artist;
    void runOnlineSearch();
    return;
  }
  if (state.activeTab === "navidrome") {
    const input = $("nav-search-input");
    if (input) input.value = artist;
    $("btn-nav-search")?.click();
    return;
  }
  const input = $("search-input");
  if (input) input.value = artist;
  state.searchQuery = artist;
  renderTracks();
}

function getCurrentVisualizerMode() {
  try {
    const mode = frame.contentWindow?.__YOYO_VIS_STORE__?.getState?.()?.visualizerMode;
    if (mode) return mode;
  } catch {}
  try {
    return localStorage.getItem("visualizer_mode") || "classic";
  } catch {
    return "classic";
  }
}

function setVisualizerMode(mode) {
  if (!mode) return;
  const info = VISUALIZER_MODES.find((m) => m.mode === mode);
  const label = info ? info.label : mode;
  try {
    const setter = frame.contentWindow?.__YOYO_VIS_STORE__?.getState?.()?.handleSetVisualizerMode;
    if (typeof setter === "function") {
      setter(mode);
      showToast(`歌词样式：${label}`);
      return;
    }
  } catch {}
  try {
    localStorage.setItem("visualizer_mode", mode);
    frame.contentWindow?.location?.reload();
    showToast(`歌词样式：${label}`);
  } catch {
    showToast("切换歌词样式失败", true);
  }
}

function pickRandomVisualizerMode() {
  const cur = getCurrentVisualizerMode();
  const pool = VISUALIZER_MODES.filter((m) => m.mode !== cur);
  const pick = pool[Math.floor(Math.random() * pool.length)] || VISUALIZER_MODES[0];
  if (pick) setVisualizerMode(pick.mode);
}

function openTrackContextMenu(x, y, track, list) {
  const dlState = state.downloads[track.id];
  const isDownloading = dlState && (dlState.status === "queued" || dlState.status === "downloading");
  const items = [
    {
      label: "立即播放",
      onSelect: () => {
        void selectTrack(track.id, true, list);
        if (state.activeTab !== "online") setDrawerOpen(false);
      },
    },
    {
      label: "下一首播放",
      onSelect: () => playTrackNext(track),
    },
    {
      label: "添加到播放队列",
      onSelect: () => enqueueTrack(track),
    },
    { type: "sep" },
    {
      label: track.liked ? "取消收藏" : "收藏歌曲",
      onSelect: () => void toggleLike(track.id),
    },
    ...(track.source === "lxmusic"
      ? [
          {
            label: isDownloading ? "正在下载…" : "下载到本地曲库",
            disabled: Boolean(isDownloading),
            onSelect: () => void downloadLxTrack(track),
          },
        ]
      : []),
    { type: "sep" },
    {
      label: "复制歌名 - 歌手",
      onSelect: () => void copyTrackText(track),
    },
    ...(track.artist
      ? [
          {
            label: `搜索歌手：${track.artist}`,
            onSelect: () => searchByArtist(track),
          },
        ]
      : []),
    ...(track.source === "local" && track.file_path
      ? [
          {
            label: "在资源管理器中显示",
            onSelect: () => void revealPathInExplorer(track.file_path),
          },
        ]
      : []),
  ];
  openContextMenu(x, y, items);
}

function openFolderContextMenu(x, y, folder) {
  openContextMenu(x, y, [
    {
      label: "在资源管理器中打开",
      onSelect: () => void revealPathInExplorer(folder),
    },
    {
      label: "重新扫描曲库",
      onSelect: () => void rescanLibrary(),
    },
    { type: "sep" },
    {
      label: "移除此文件夹",
      danger: true,
      onSelect: () => void removeFolder(folder),
    },
  ]);
}

function openImmersiveContextMenu(x, y) {
  const curMode = getCurrentVisualizerMode();
  const isPlaying = Boolean(state.selectedTrackId && !audio.paused && !audio.ended);
  const styleSubmenu = [
    {
      label: "随机切换样式",
      hint: "↻",
      onSelect: () => pickRandomVisualizerMode(),
    },
    { type: "sep" },
    ...VISUALIZER_MODES.map((m) => ({
      label: `${m.label} · ${m.sub}`,
      checked: m.mode === curMode,
      onSelect: () => setVisualizerMode(m.mode),
    })),
  ];

  const items = [
    {
      label: isPlaying ? "暂停" : "播放",
      onSelect: () => togglePlay(),
    },
    {
      label: "上一首",
      disabled: !state.queue.length && !state.tracks.length,
      onSelect: () => stepTrack(-1),
    },
    {
      label: "下一首",
      disabled: !state.queue.length && !state.tracks.length,
      onSelect: () => stepTrack(1),
    },
    {
      label: "切换循环模式",
      hint: LOOP_MODE_LABELS[state.loopMode] || "列表循环",
      onSelect: () => {
        cycleLoop();
        showToast(`播放模式：${LOOP_MODE_LABELS[state.loopMode] || state.loopMode}`);
      },
    },
    { type: "sep" },
    {
      label: "切换歌词样式",
      submenu: styleSubmenu,
    },
    { type: "sep" },
    {
      label: state.drawerOpen ? "收起曲库" : "打开曲库",
      onSelect: () => setDrawerOpen(!state.drawerOpen),
    },
    ...(islandSupported
      ? [
          {
            label: "切换到灵动岛模式",
            onSelect: () => openIslandMode(),
          },
        ]
      : []),
  ];
  openContextMenu(x, y, items);
}

function attachImmersiveFrameHooks() {
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!win || !doc || doc.__yoyoCtxHooked) return;
  doc.__yoyoCtxHooked = true;

  // Bridge Folia's visualizer zustand store without hardcoding build hashes or minified export names.
  const storeLink = doc.querySelector('link[rel="modulepreload"][href*="useVisualizerSettingsStore-"]');
  if (storeLink) {
    const href = storeLink.getAttribute("href");
    if (href) {
      const s = doc.createElement("script");
      s.type = "module";
      s.textContent = `import * as m from ${JSON.stringify(href)}; const st = Object.values(m).find(v => typeof v === "function" && typeof v.getState === "function" && typeof v.getState()?.handleSetVisualizerMode === "function"); if (st) window.__YOYO_VIS_STORE__ = st;`;
      doc.head?.appendChild(s);
    }
  }

  doc.addEventListener("pointerdown", () => {
    if (isContextMenuOpen()) closeContextMenu();
  });

  doc.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isContextMenuOpen()) {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
    }
  });

  doc.addEventListener("contextmenu", (e) => {
    if (isEditableOrSelectedTarget(e.target, win)) return;
    if (e.target instanceof Element && e.target.closest("button, a, [role='dialog'], [role='menu']")) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    const rect = frame.getBoundingClientRect();
    openImmersiveContextMenu(rect.left + e.clientX, rect.top + e.clientY);
  });
}

function bindContextMenu() {
  document.addEventListener("contextmenu", (e) => {
    if (isEditableOrSelectedTarget(e.target, window)) return;
    e.preventDefault();
  });

  document.addEventListener("pointerdown", (e) => {
    if (!isContextMenuOpen()) return;
    if (ctxMenuEl?.contains(e.target) || ctxSubmenuEl?.contains(e.target)) return;
    closeContextMenu();
  });

  window.addEventListener("blur", closeContextMenu);
  window.addEventListener("resize", closeContextMenu);
  trackListEl?.addEventListener("scroll", closeContextMenu, { passive: true });
  frame.addEventListener("load", attachImmersiveFrameHooks);

  document.addEventListener("keydown", (e) => {
    if (!isContextMenuOpen()) return;
    const subOpen = Boolean(ctxSubmenuEl && !ctxSubmenuEl.hidden);
    const activeMenu = subOpen ? ctxSubmenuEl : ctxMenuEl;
    const items = Array.from(activeMenu.querySelectorAll(".ctx-item:not(:disabled)"));
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(idx + 1 + items.length) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "ArrowRight" && !subOpen && document.activeElement?._openSubmenu) {
      e.preventDefault();
      document.activeElement._openSubmenu();
      ctxSubmenuEl.querySelector(".ctx-item:not(:disabled)")?.focus();
    } else if (e.key === "ArrowLeft" && subOpen) {
      e.preventDefault();
      const parentBtn = ctxActiveSubBtn;
      closeContextSubmenu();
      parentBtn?.focus();
    }
  });
}

async function init() {
  if (window.location.protocol !== "http:" && window.location.protocol !== "https:") {
    return;
  }
  try {
    const savedLoop = localStorage.getItem(LOOP_KEY);
    if (savedLoop && LOOP_MODES.includes(savedLoop)) state.loopMode = savedLoop;
    const rawVol = localStorage.getItem(VOL_KEY);
    const savedVol = rawVol !== null && rawVol !== "" ? Number(rawVol) : NaN;
    if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 1) {
      audio.volume = savedVol;
      if (savedVol > 0) state.lastVol = savedVol;
    } else {
      audio.volume = state.lastVol;
    }
  } catch {}

  // Install bridge BEFORE loading Folia iframe
  installBridge();
  bindUI();
  bindAudioTools();
  bindWindowControls();
  bindContextMenu();
  frame.src = "/immersive/index.html";

  try {
    const data = await apiJson("/api/library/state");
    applyLibraryState(data);
    if (!state.tracks.length) {
      setDrawerOpen(true);
    } else {
      let lastId = "";
      try {
        lastId = localStorage.getItem(LAST_TRACK_KEY) || "";
      } catch {}
      const pick = state.tracks.find((t) => t.id === lastId) || state.tracks[0];
      if (pick) await selectTrack(pick.id, false, state.tracks);
    }
  } catch (err) {
    showToast(`读取曲库失败：${err.message}`);
    setDrawerOpen(true);
  }
}

void init();
