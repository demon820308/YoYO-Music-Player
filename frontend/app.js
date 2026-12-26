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
  fiaCache: {},
  parsedLyrics: [],
  drawerOpen: false,
  onlineProvider: "kugou",
  onlineTracks: [],
  onlinePlaylists: [],
  onlineStatus: {},
  qrChannel: "qq",
  lxStatus: { activeId: "", activeScript: null, scripts: [] },
  lxPlatform: "wy",
  lxQuality: localStorage.getItem("yoyo_lx_quality") || "320k",
  downloadDir: localStorage.getItem("yoyo_download_dir") || "",
  alignJob: { active: false, track_id: "", device_mode: "", stage: "", error: "" },
};

let qrPollTimer = 0;
let qrSessionId = 0;
let searchDebounceTimer = 0;
let alignPollTimer = 0;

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
    rawLyrics: t ? (state.lyricsCache[t.id] || "") : "",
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

function getCurrentLyricText() {
  const lines = state.parsedLyrics;
  if (!Array.isArray(lines) || !lines.length) return "";
  const now = Number(audio.currentTime || 0) + 0.08;
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].t <= now) idx = i;
    else break;
  }
  return idx >= 0 ? String(lines[idx].text || "").trim() : "";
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
    return;
  }
  try {
    const res = await apiJson(`/api/library/tracks/${encodeURIComponent(trackId)}/lyrics`);
    state.lyricsCache[trackId] = res.lyrics || "";
    state.fiaCache[trackId] = res.fia || "";
    if (state.selectedTrackId === trackId) {
      state.parsedLyrics = parseLrc(res.lyrics || "");
      notifySubscribers();
    }
  } catch {
    if (state.selectedTrackId === trackId) {
      state.parsedLyrics = [];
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
    rm.addEventListener("click", async () => {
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

  if (!list.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    if (state.activeTab === "online") {
      empty.textContent = `在上方搜索「${PROVIDER_LABELS[state.onlineProvider]}」歌曲，或扫码登录后打开「我的歌单」`;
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

    row.append(stEl, img, meta, badge, dur);

    if (t.source === "lxmusic") {
      const dl = document.createElement("button");
      dl.type = "button";
      dl.className = "dl-btn";
      dl.title = "下载到本地曲库";
      dl.setAttribute("aria-label", "下载到本地曲库");
      dl.innerHTML = DL_ICON_SVG;
      dl.addEventListener("click", (e) => {
        e.stopPropagation();
        void downloadLxTrack(t, dl);
      });
      row.appendChild(dl);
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

async function downloadLxTrack(track, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  btn.classList.add("loading");
  btn.innerHTML = DL_SPIN_SVG;
  try {
    const res = await apiJson(`/api/library/tracks/${encodeURIComponent(track.id)}/download`, {
      method: "POST",
      body: JSON.stringify({
        quality: state.lxQuality,
        dir: state.downloadDir || undefined,
      }),
    });
    btn.classList.remove("loading");
    btn.innerHTML = DL_DONE_SVG;
    btn.classList.add("downloaded");
    if (res.track && !state.tracks.some((x) => x.id === res.track.id)) {
      state.tracks.push(res.track);
    }
    showToast(`已下载到曲库：${res.path}`);
  } catch (err) {
    btn.classList.remove("loading");
    btn.innerHTML = DL_ICON_SVG;
    btn.disabled = false;
    showToast(`下载失败：${err.message || err}`);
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
      const ver = s.version ? ` v${s.version}` : "";
      opt.textContent = `${s.name}${ver}`;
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
  const scriptText = script ? `${script.name}${script.version ? ` v${script.version}` : ""}` : "未导入脚本";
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
  const logoutBtn = $("btn-online-logout");
  if (st?.loggedIn) {
    label.textContent = `${PROVIDER_LABELS[state.onlineProvider]}：${st.user?.nickname || "已登录"}`;
    logoutBtn.hidden = false;
  } else {
    label.textContent = `${PROVIDER_LABELS[state.onlineProvider]}：未登录`;
    logoutBtn.hidden = true;
  }
}

async function refreshOnlineStatus(provider = state.onlineProvider) {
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
}

async function runOnlineSearch() {
  const q = $("online-search-input").value.trim();
  if (!q) return;
  const btn = $("btn-online-search");
  await withBusy(btn, async () => {
    showToast(`正在搜索 ${PROVIDER_LABELS[state.onlineProvider]}…`);
    try {
      const platQs = state.onlineProvider === "lxmusic" ? `&platform=${encodeURIComponent(state.lxPlatform)}` : "";
      const res = await apiJson(
        `/api/online/${state.onlineProvider}/search?q=${encodeURIComponent(q)}&limit=30${platQs}`
      );
      const likedIds = new Set(state.tracks.filter((t) => t.liked).map((t) => t.id));
      state.onlineTracks = (Array.isArray(res.tracks) ? res.tracks : []).map((t) => ({
        ...t,
        liked: likedIds.has(t.id),
      }));
      renderTracks();
      if (!state.onlineTracks.length) showToast("未找到匹配歌曲");
    } catch (err) {
      showToast(`搜索失败：${err.message}`, true);
    }
  });
}

async function loadOnlinePlaylists() {
  const wrap = $("online-playlists");
  wrap.innerHTML = "";
  try {
    const res = await apiJson(`/api/online/${state.onlineProvider}/playlists`);
    const list = Array.isArray(res.playlists) ? res.playlists : [];
    state.onlinePlaylists = list;
    if (!list.length) {
      showToast("暂无歌单（请先扫码登录）");
      return;
    }
    for (const pl of list) {
      const chip = document.createElement("div");
      chip.className = "folder-chip";
      chip.style.cursor = "pointer";
      const label = document.createElement("span");
      label.textContent = pl.trackCount ? `${pl.name} (${pl.trackCount})` : pl.name;
      chip.appendChild(label);
      chip.addEventListener("click", async () => {
        showToast(`正在加载「${pl.name}」…`);
        try {
          const src = pl.meta?.source ?? "";
          const tr = await apiJson(
            `/api/online/${state.onlineProvider}/playlist/tracks?id=${encodeURIComponent(pl.id)}&source=${encodeURIComponent(src)}`
          );
          const likedIds = new Set(state.tracks.filter((t) => t.liked).map((t) => t.id));
          state.onlineTracks = (Array.isArray(tr.tracks) ? tr.tracks : []).map((t) => ({
            ...t,
            liked: likedIds.has(t.id),
          }));
          renderTracks();
        } catch (err) {
          showToast(`加载歌单失败：${err.message}`);
        }
      });
      wrap.appendChild(chip);
    }
  } catch (err) {
    showToast(`获取歌单失败：${err.message}`);
  }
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
  const img = $("qr-img");
  const placeholder = $("qr-placeholder");
  const statusEl = $("qr-status");
  const showPlaceholder = () => {
    img.hidden = true;
    img.removeAttribute("src");
    placeholder.hidden = false;
  };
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
        if (chk.status === "confirmed") {
          stopQrLogin();
          showToast(`${PROVIDER_LABELS[provider]} 登录成功`);
          await refreshOnlineStatus(provider);
          void loadOnlinePlaylists();
          return;
        }
        if (chk.status === "expired") {
          qrPollTimer = 0;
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
      state.onlineProvider = btn.dataset.provider || "kugou";
      state.onlineTracks = [];
      state.onlinePlaylists = [];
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
    try {
      const res = await apiJson("/api/online/lxmusic/scripts/select", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      state.lxStatus = res;
      updateLxUI();
      showToast(`已切换：${res.activeScript?.name || ""}`);
    } catch (err) {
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
      state.lxPlatform = btn.dataset.plat || "wy";
      document.querySelectorAll(".lx-plat-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      updateLxSummary();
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
  $("btn-online-playlists").addEventListener("click", () => void loadOnlinePlaylists());
  $("btn-online-logout").addEventListener("click", async () => {
    try {
      await apiJson(`/api/online/${state.onlineProvider}/logout`, { method: "POST" });
      state.onlinePlaylists = [];
      $("online-playlists").innerHTML = "";
      await refreshOnlineStatus();
      showToast("已退出登录");
    } catch (err) {
      showToast(`退出失败：${err.message}`);
    }
  });
  $("btn-qr-close").addEventListener("click", stopQrLogin);
  $("btn-qr-refresh").addEventListener("click", () => void startQrLogin());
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

  $("btn-rescan").addEventListener("click", async () => {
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
  });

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
    const msg =
      code === 2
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

function bindWindowControls() {
  const getWin = () => window.__TAURI__?.window?.getCurrentWindow?.();
  const invoke = window.__TAURI__?.core?.invoke;
  const listen = window.__TAURI__?.event?.listen;
  const islandBtn = document.getElementById("btn-win-island");

  if (islandBtn && invoke) {
    void invoke("is_island_supported")
      .then((ok) => {
        if (!ok) islandBtn.hidden = true;
      })
      .catch(() => {});
    islandBtn.addEventListener("click", () => {
      emitIslandState(true);
      let pin = true;
      try {
        pin = localStorage.getItem("yoyo.island.pin") !== "0";
      } catch {}
      void invoke("open_island", { alwaysOnTop: pin }).catch((err) => {
        showToast(`灵动岛启动失败：${err}`);
      });
    });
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

async function init() {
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
  bindWindowControls();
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
